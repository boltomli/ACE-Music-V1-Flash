"""Restrict the single ACE-Step 1.5 vLLM request to the 5 Hz audio codebook."""

from vllm.v1.worker.gpu.sample.logits_processor.interface import LogitsProcessor

from .lm import AudioOnly


class AudioCodebook(LogitsProcessor):
    mask = None

    def add_request(self, req_idx, sampling_params):
        # load_vllm sets max_num_seqs=1. A duration request uses its own
        # small allow-list and must clear the previous audio restriction.
        bounds = (sampling_params.extra_args or {}).get("ace_audio_range")
        self.mask = AudioOnly(range(*bounds)) if bounds else None
        return self.mask is not None

    def apply(self, logits, ctx):
        return self.mask(None, logits) if self.mask else logits
