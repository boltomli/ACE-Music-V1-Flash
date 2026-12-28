"""Stream ACE-Step 1.5 from a live causal LM or replay saved codes one at a time.

Only a committed PCM prefix leaves the decoder. Neither future music codes nor
the final audio peak are needed. Run with python -m src.tools.dev.step15_stream.
"""

import argparse
from bisect import bisect_right
from contextlib import ExitStack
import json
from pathlib import Path
import sys
from time import perf_counter

import numpy as np
import soundfile as sf

from acemusic.process import Worker
from acemusic.timeline import FRAME_RATE, SAMPLE_RATE
from acemusic.backend import step15

from acemusic.backend.step15.streaming import (
    CONTEXT,
    FIRST,
    FRAMES_PER_CODE,
    HISTORY,
    HOP,
    OUTPUT_GAIN,
    Decoder,
    StepTimeline,
    stream,
)


def live_codes(worker, request, times):
    """Let the standard Flash worker drain the LM while the GPU renders each window."""
    worker.send(request)
    queue, reader = worker.stream()
    while True:
        message = queue.get()
        if isinstance(message, Exception):
            raise message
        if message["event"] == "result":
            reader.join()
            return
        if message["event"] == "error":
            raise RuntimeError(message["error"])
        if message["event"] == "delta":
            for code in message["music_tokens"]:
                times.append(message["produced_at"])
                yield code


def snr(reference, actual):
    error = np.mean((reference - actual) ** 2, dtype=np.float64)
    return None if error == 0 else float(10 * np.log10(np.mean(reference**2, dtype=np.float64) / error))


def compare(decoder, timeline, codes, joined, folder):
    """Separate VAE stitching error from the effect of changing DiT context."""
    import torch

    z = torch.as_tensor(timeline.latent, device=decoder.noise.device, dtype=decoder.noise.dtype)
    once = decoder.decode(z[None])
    # Independent whole-song call. No carry-over or forced prefix.
    full = decoder.pipe(
        **step15.audio_conditions(decoder.request, codes),
        **decoder.params,
        generator=torch.Generator(device="cpu").manual_seed(decoder.request["seed"]),
        output_type="latent",
    ).audios
    reference = decoder.decode(full)
    for pcm in (once, reference):
        step15.check_pcm(pcm, decoder.request["metadata"]["duration"])
    sf.write(folder / "full.wav", reference * OUTPUT_GAIN, SAMPLE_RATE, subtype="FLOAT")
    return dict(
        vae_max_error=float(np.max(np.abs(once - joined))),
        vae_snr_db=snr(once, joined),
        full_latent_snr_db=snr(full[0].float().cpu().numpy(), timeline.latent),
        full_pcm_snr_db=snr(reference, joined),
    )


def parse_request(data, *, replay):
    """Validate the LM input before loading weights or creating the output directory."""
    if not isinstance(data, dict) or not isinstance(data.get("metadata"), dict):
        raise ValueError("Expected a song request with metadata")
    meta = data["metadata"]
    duration = meta.get("duration")
    if type(duration) is not int or not 10 <= duration <= 600:
        raise ValueError("Expected an integer duration in 10–600 seconds")
    if not all(isinstance(meta.get(key), str) for key in ("caption", "language")):
        raise ValueError("Expected caption and language in metadata")
    if not isinstance(data.get("lyrics"), str) or type(data.get("seed")) is not int:
        raise ValueError("Expected lyrics and an integer seed")
    if replay:
        step15.validate(data)
    elif "codes" in data:
        raise ValueError("Live requests must not contain prerecorded codes")
    return {key: data[key] for key in ("metadata", "lyrics", "seed")}


def run(args):
    data = json.loads((args.request or args.codes).read_text(encoding="utf-8"))
    request = parse_request(data, replay=bool(args.codes))
    duration = request["metadata"]["duration"]
    total = duration * step15.RATE
    timeline = StepTimeline(args.first, args.hop, args.context, args.history)
    args.out.mkdir(parents=True, exist_ok=False)
    load_start = perf_counter()
    pipe, params = step15.load_audio(args.audio, args.dit, args.device)
    pipe.set_progress_bar_config(disable=True)
    import torch

    times = []
    packets, pieces = [], []

    def publish(window, offset, pcm):
        if not len(pcm):
            raise RuntimeError("Empty packet")
        filename = f"packet-{len(packets):03d}.wav"
        sf.write(args.out / filename, pcm * OUTPUT_GAIN, SAMPLE_RATE, subtype="FLOAT")
        event = dict(
            file=filename,
            codes_used=window.end // FRAMES_PER_CODE,
            window_start=window.start / FRAME_RATE,
            start=offset / SAMPLE_RATE,
            samples=len(pcm),
            ready_s=perf_counter() - start,
        )
        packets.append(event)
        pieces.append(pcm)
        print(json.dumps(event), flush=True)

    with ExitStack() as stack, torch.inference_mode():
        if args.lm:
            command = [sys.executable, "-m", "src.tools.dev.step15_stream_lm", "--lm", str(args.lm)]
            if args.backend == "vllm":
                # Size the resident engine before starting the timed run. Only
                # the audio worker uses --device, vLLM takes its visible GPU.
                tokenizer = step15.load_tokenizer(args.lm)
                meta = request["metadata"]
                prompt = step15.prompt_ids(tokenizer, meta["caption"], request["lyrics"], meta)
                command.extend(["--vllm-context", str(len(prompt) + total)])
            elif args.device:
                command.extend(["--device", args.device])
            worker = Worker(command, args.out / "lm.log", name="step15-lm")
            stack.callback(worker.close)
            worker.wait_ready()
            source = live_codes(worker, request, times)
        else:
            source = data["codes"]
        start = perf_counter()
        decoder = Decoder(pipe, params, request)
        codes = stream(source, total, timeline, decoder, publish)
        elapsed = perf_counter() - start
        joined = np.concatenate(pieces)
        step15.check_pcm(joined, duration)
        sf.write(args.out / "stream.wav", joined * OUTPUT_GAIN, SAMPLE_RATE, subtype="FLOAT")
        if args.lm:
            data.update(format=step15.FORMAT, lm=args.lm.name, backend=args.backend, codes=codes)
            for packet in packets:
                packet["lm_produced"] = bisect_right(times, start + packet["ready_s"])
                packet["input_ready_s"] = times[packet["codes_used"] - 1] - start
        (args.out / "codes.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        first = packets[0]["ready_s"]
        report = dict(
            mode="live" if args.lm else "replay",
            dit=args.dit or args.audio.name,
            duration=duration,
            lm=data.get("lm"),
            backend=data.get("backend"),
            window=dict(first=args.first, hop=args.hop, context=args.context, history=args.history),
            load_s=start - load_start,
            first_s=first,
            lm_done_s=times[-1] - start if times else None,
            elapsed_s=elapsed,
            extra_buffer_s=max(packet["ready_s"] - first - packet["start"] for packet in packets),
            gain=OUTPUT_GAIN,
            peak=float(np.max(np.abs(joined)) * OUTPUT_GAIN),
            packets=packets,
        )
        if args.compare:
            report["comparison"] = compare(decoder, timeline, codes, joined, args.out)
        (args.out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print({k: v for k, v in report.items() if k != "packets"}, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--codes", type=Path, help="Replay an existing ACE-Step codes JSON")
    source.add_argument("--request", type=Path, help="Generate live from metadata, lyrics and seed only")
    parser.add_argument("--lm", type=Path)
    parser.add_argument("--backend", choices=("transformers", "vllm"), help="Live LM only. Defaults to Transformers")
    parser.add_argument("--audio", required=True, type=Path)
    parser.add_argument("--dit", choices=step15.DIT_RELEASES)
    parser.add_argument("--device")
    parser.add_argument("--first", type=int, default=FIRST, help="First window length, in seconds")
    parser.add_argument("--hop", type=int, default=HOP, help="New audio per subsequent window, in seconds")
    parser.add_argument("--context", type=int, default=CONTEXT, help="Retained overlap, in seconds")
    parser.add_argument("--history", type=int, default=HISTORY, help="Maximum previous DiT context, in seconds")
    parser.add_argument("--compare", action="store_true", help="Run whole-song references after the last packet")
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    if bool(args.request) != bool(args.lm):
        parser.error("Use --request with --lm, or --codes alone")
    if args.backend and not args.lm:
        parser.error("--backend only applies to live requests")
    args.backend = args.backend or "transformers"
    run(args)


if __name__ == "__main__":
    main()
