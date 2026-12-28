"""Expose the unmodified ACE-Step causal LM through Flash's music event protocol."""

import argparse
import json
from pathlib import Path
import sys
from time import perf_counter

from acemusic.host.accelerator import enable_gpu_compatibility
from acemusic.backend import step15
from acemusic.backend.step15.lm import MusicTokens


def emit(**fields):
    print(json.dumps(fields), flush=True)


class MusicEvents(MusicTokens):
    def on_codes(self, codes):
        emit(event="delta", stage="music", music_tokens=codes, produced_at=perf_counter())

    def end(self):
        emit(event="stage_end", stage="music")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lm", required=True, type=Path)
    parser.add_argument("--device")
    parser.add_argument("--vllm-context", type=int, help="Start vLLM with room for this prompt and song")
    args = parser.parse_args()
    if not args.vllm_context:
        enable_gpu_compatibility()
    tokenizer = step15.load_tokenizer(args.lm)
    allowed = step15.audio_ids(tokenizer)
    if args.vllm_context:
        import torch

        from acemusic.backend.vllm_budget import budget

        args.backend = "vllm"
        # vLLM shares the card with an already loaded DiT and VAE.
        cache, share = budget(torch.cuda.get_device_properties(0).total_memory)
        model = step15.load_vllm(args.lm, args.vllm_context, kv_cache_memory_bytes=cache, gpu_memory_utilization=share)
        device = torch.cuda.get_device_name(0)
    else:
        args.backend = "transformers"
        model = step15.load_lm(args.lm, args.device)
        device = str(model.device)
    emit(event="ready", backend=args.backend, device=device)
    for line in sys.stdin:
        request = json.loads(line)
        meta = request["metadata"]
        args.seed = request["seed"]
        prompt = step15.prompt_ids(tokenizer, meta["caption"], request["lyrics"], meta)
        events = MusicEvents(prompt, allowed)
        count = meta["duration"] * step15.RATE
        tokens = step15.sample(args, prompt, allowed, count, model=model, streamer=events)
        if events.tokens != tokens or len(tokens) != count:
            raise ValueError("Streamed codes differ from the LM result")
        emit(event="result", result={"count": len(tokens)})


if __name__ == "__main__":
    main()
