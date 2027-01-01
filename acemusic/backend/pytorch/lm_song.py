"""The language models of YuE2 and ACE-Step 1.5 in the vLLM worker of Flash.

The engine, the pause and cancel messages, the window penalty and the limits of the vocabulary are
those of ``lm.py``. A job brings its finished prompt and its sampling, for each of these models has
prompts of its own; it returns the tokens as they come. A job with ``sleep`` moves the weights to
the computer's memory, or back to the card, where the audio models take turns with this worker.
"""

import argparse
from contextlib import closing
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from uuid import uuid4

from .lm import VllmEngine, compute_dtype, configure_flashinfer_sampler, configure_vllm_cache, enable_plugin, serve
from ..song_checkpoint import Checkpoint
from ...lm.stages import Paused

# A prompt is read in pieces of this size, so a long one needs no more memory than a short one.
PREFILL = 2048


class SongLM(VllmEngine):
    def __init__(self, checkpoint, *, bits, context, kv_cache_memory_bytes, gpu_memory_utilization, sleeps=False):
        configure_vllm_cache()
        configure_flashinfer_sampler()
        if sys.platform == "win32":
            # The Windows build of vLLM has no FlashInfer sampler. The service says so for Flash alone.
            os.environ.setdefault("VLLM_USE_FLASHINFER_SAMPLER", "0")
        enable_plugin()
        os.environ.setdefault("VLLM_USE_V2_MODEL_RUNNER", "1")
        from vllm import SamplingParams
        from vllm.platforms import current_platform

        from .lm_plugin import register

        register()
        self.Sampling = SamplingParams
        self.weight_precision = {4: "4-bit", 8: "8-bit"}.get(bits, "BF16")
        # vLLM reads a configuration of the language model alone, beside the untouched checkpoint.
        self.folder = TemporaryDirectory(prefix="acemusic-lm-")
        Path(self.folder.name, "config.json").write_text(json.dumps(checkpoint.described(bits)), encoding="utf-8")
        self.open(
            dict(
                model=str(checkpoint.path),
                hf_config_path=self.folder.name,
                skip_tokenizer_init=True,
                generation_config="vllm",
                dtype=compute_dtype(current_platform),
                max_model_len=context,
                max_num_seqs=1,
                max_num_batched_tokens=min(PREFILL, context),
                enable_prefix_caching=False,
                enable_sleep_mode=sleeps,
                kv_cache_memory_bytes=kv_cache_memory_bytes,
                gpu_memory_utilization=gpu_memory_utilization,
                logits_processors=[
                    f"{__package__}.lm_vocab_limit:TextVocabLimit",
                    f"{__package__}.lm_upper_limit:UpperVocabLimit",
                    f"{__package__}.lm_window_penalty:StageWindowPenalty",
                ],
                # CUDA graphs alone write as fast as with torch.compile, and the engine starts in
                # half the time (YuE2 on an H100: 333 against 349 tokens/s, 21 against 42 seconds).
                compilation_config={"mode": 0},
                disable_log_stats=True,
            )
        )

    def run(self, job, emit):
        if "sleep" in job:
            self.call(self.engine.sleep(level=1) if job["sleep"] else self.engine.wake_up())
            return {"reason": "stop"}
        key, cancel = self.controls.register(job, touch=False)
        request_id, count = uuid4().hex, 0
        try:
            prompt = {"prompt_token_ids": job["prompt"]}
            with closing(self.outputs(request_id, prompt, self.sampling_params(job["sampling"]), cancel)) as outputs:
                for request in outputs:
                    if request.request_id != request_id or not request.outputs:
                        continue
                    output = request.outputs[0]
                    ids = list(output.token_ids[count:])
                    if ids:
                        count += len(ids)
                        emit("delta", ids=ids)
                    if request.finished:
                        return {"reason": output.finish_reason}
            raise RuntimeError("vLLM finished without a terminal output")
        except Paused:
            return {"reason": "cancelled"}
        finally:
            self.controls.release(key)

    def sampling_params(self, chosen):
        """vLLM's parameters for ``song_worker.Sampling``."""
        extra = {}
        if chosen["block"]:
            extra["ace_vocab_block"] = chosen["block"]
        if chosen["above"]:
            extra["ace_vocab_above"] = chosen["above"]
        if chosen["window"] and chosen["penalty"] != 1:
            extra.update(ace_penalty=chosen["penalty"], ace_window=chosen["window"])
        return self.Sampling(
            temperature=chosen["temperature"],
            top_p=chosen["top_p"],
            top_k=chosen["top_k"] or -1,
            min_tokens=chosen["min_tokens"],
            max_tokens=chosen["max_tokens"],
            seed=chosen["seed"],
            ignore_eos=True,
            stop_token_ids=None if chosen["end"] is None else [chosen["end"]],
            detokenize=False,
            extra_args=extra or None,
        )

    def close(self):
        # First, for a slow engine can cost this process its time to end by itself.
        try:
            self.folder.cleanup()
        finally:
            super().close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkpoint", required=True, type=Path)
    parser.add_argument("--model", required=True, help="the model's name in the settings")
    parser.add_argument("--bits", type=int, choices=(4, 8, 16), default=16)
    parser.add_argument("--careful", type=int, default=0)
    parser.add_argument("--context", required=True, type=int)
    parser.add_argument("--kv-cache-memory-bytes", required=True, type=int)
    parser.add_argument("--gpu-memory-utilization", required=True, type=float)
    parser.add_argument("--sleeps", action="store_true")
    args = parser.parse_args()
    checkpoint = Checkpoint(args.model, args.checkpoint, args.careful)
    serve(
        lambda: SongLM(
            checkpoint,
            bits=args.bits,
            context=args.context,
            kv_cache_memory_bytes=args.kv_cache_memory_bytes,
            gpu_memory_utilization=args.gpu_memory_utilization,
            sleeps=args.sleeps,
        ),
        args.checkpoint,
        backend="vllm",
    )


if __name__ == "__main__":
    main()
