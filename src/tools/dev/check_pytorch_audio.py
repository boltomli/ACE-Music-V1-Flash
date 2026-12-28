"""Replay one PyTorch audio stage from frozen inputs and compare its float32 output."""

import argparse
import json
from pathlib import Path

import numpy as np

from acemusic.timeline import SAMPLE_RATE, SAMPLES_PER_FRAME


def compare(actual, reference, *, decoder=False):
    """Measure sample-aligned error in float64, before clipping or WAV encoding."""
    if actual.shape != reference.shape or not np.isfinite(reference).all():
        raise ValueError("Reference must be finite and have the same shape as the output")
    delta = actual.astype(np.float64) - reference
    error = np.linalg.norm(delta)
    signal = np.linalg.norm(reference.astype(np.float64))
    if signal == 0:
        raise ValueError("A silent reference cannot establish a signal-to-noise ratio")
    np.abs(delta, out=delta)
    metrics = {
        "exact_match": bool(error == 0),
        "snr_db": float(20 * np.log10(signal / error)) if error else None,
        "max_abs_error": float(delta.max()),
    }
    if decoder:
        metrics["peak_error"] = None
        if error:
            sample, channel = divmod(int(delta.argmax()), 2)
            metrics["peak_error"] = {
                "sample": sample,
                "seconds": sample / SAMPLE_RATE,
                "channel": ("left", "right")[channel],
            }
    return metrics


def main():
    """Load only the selected model so each comparison isolates a single stage."""
    parser = argparse.ArgumentParser(description=__doc__)
    stages = parser.add_subparsers(dest="stage", required=True)
    dit = stages.add_parser("dit", help="compare music tokens and text to the full-song latent")
    dit.add_argument("--request", type=Path, required=True, help="JSON with music_tokens, condition and seed")
    dit.add_argument("--noise", type=Path, required=True, help="frozen initial noise [frames, 128]")
    decoder = stages.add_parser("decoder", help="compare a frozen latent to stereo PCM")
    decoder.add_argument("--latent", type=Path, required=True)
    for stage in (dit, decoder):
        stage.add_argument("--assets", type=Path, required=True)
        stage.add_argument("--reference", type=Path, required=True, help="reference .npy")
        stage.add_argument("--out", type=Path, required=True, help="actual output .npy")
        stage.add_argument("--device")
        stage.add_argument("--min-snr-db", type=float, help="fail below this reference-specific SNR")
    args = parser.parse_args()
    from acemusic.backend.pytorch.worker import audio_classes, select_device

    device = select_device(args.device)
    dit_cls, decoder_cls = audio_classes(device)
    details = {}
    if args.stage == "dit":
        import torch

        request = json.loads(args.request.read_text())
        music_tokens = request["music_tokens"]
        sampler = request.get("sampler", "ab3")
        from acemusic.solver import default_steps

        model = dit_cls(args.assets, device)
        result, details = model.generate(
            music_tokens,
            request["condition"],
            torch.empty(0, 128),
            seed=request["seed"],
            redo=0,
            steps=request.get("steps") or default_steps(sampler),
            sampler=sampler,
            scale=1.0,
            full_context=True,
            noise=np.load(args.noise, allow_pickle=False),
        )
        shape = (len(music_tokens), 128)
    else:
        latent = np.load(args.latent, allow_pickle=False)
        model = decoder_cls(args.assets, device)
        result = model.decode(latent)
        shape = (len(latent) * SAMPLES_PER_FRAME, 2)
    actual = result.float().cpu().numpy()
    if actual.shape != shape or not np.isfinite(actual).all():
        raise ValueError(f"Expected a finite {shape} output, got {actual.shape}")
    metrics = compare(actual, np.load(args.reference, allow_pickle=False), decoder=args.stage == "decoder")
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("wb") as output:
        np.save(output, actual, allow_pickle=False)
    print(json.dumps(dict(stage=args.stage, device=str(device), shape=shape, **details, **metrics)))
    if args.min_snr_db is not None and not metrics["exact_match"] and metrics["snr_db"] < args.min_snr_db:
        raise SystemExit(f"Signal-to-noise ratio fell below {args.min_snr_db} dB")


if __name__ == "__main__":
    main()
