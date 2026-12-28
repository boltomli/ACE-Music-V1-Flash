"""Active-vocabulary-sliced vLLM logits processors for Moore Threads MUSA (vLLM-MT).

When running on a vLLM build whose ``LogitsProcessor`` interface implements
``get_active_vocab_range`` / ``apply_sliced`` (such as Moore Threads' ``vLLM-MT``),
these subclasses restrict the LM head projection and sampler to the active stage's
token range instead of materializing all 280k vocabulary logits every step, and use
the native MUSA sliding-window repetition penalty kernel when available.
"""

from __future__ import annotations

from ..lm_vocab_limit import TextVocabLimit
from ..lm_window_penalty import StageWindowPenalty


class SlicedTextVocabLimit(TextVocabLimit):
    """Expose ``TextVocabLimit`` masks through vLLM-MT's active-vocab-slice protocol."""

    def __init__(self, vllm_config, req_states):
        super().__init__(vllm_config, req_states)
        self.vocab_size = int(req_states.vocab_size)

    def get_active_vocab_range(self, idx_mapping_np):
        if idx_mapping_np.size == 0:
            return None
        rows = self.host[idx_mapping_np]
        lo = self.vocab_size
        hi = 0
        for first, last in rows:
            first_i, last_i = int(first), int(last)
            if last_i < first_i:
                return None
            if first_i <= 0 and last_i >= self.vocab_size - 1:
                return None
            if first_i <= 0:
                r_lo, r_hi = last_i + 1, self.vocab_size
            elif last_i >= self.vocab_size - 1:
                r_lo, r_hi = 0, first_i
            else:
                return None
            lo = min(lo, r_lo)
            hi = max(hi, r_hi)
        if lo >= hi or (lo <= 0 and hi >= self.vocab_size):
            return None
        return (lo, hi)

    def apply_sliced(self, logits, ctx, vocab_offset: int):
        import torch

        rows = self.host[ctx.idx_mapping_np]
        if not (rows[:, 1] >= rows[:, 0]).any():
            return logits
        v_end = vocab_offset + logits.shape[-1]
        any_overlap = False
        for first, last in rows:
            first_i, last_i = int(first), int(last)
            if last_i >= first_i and first_i < v_end and last_i >= vocab_offset:
                any_overlap = True
                break
        if not any_overlap:
            return logits
        blocks = self.blocks[ctx.expanded_idx_mapping]
        columns = torch.arange(vocab_offset, v_end, device=logits.device)
        mask = (columns[None, :] >= blocks[:, :1]) & (columns[None, :] <= blocks[:, 1:])
        logits.masked_fill_(mask, float("-inf"))
        return logits


class SlicedStageWindowPenalty(StageWindowPenalty):
    """Apply the stage repetition window on sliced or full logits via native MUSA ops."""

    def apply_sliced(self, logits, ctx, vocab_offset: int):
        import torch

        if not self.host[ctx.idx_mapping_np, 0].any():
            return logits
        try:
            from vllm import _musa_ops as musa_ops
        except ImportError:
            return None
        if not (
            logits.is_musa
            and logits.dtype == torch.float32
            and logits.is_contiguous()
            and musa_ops.is_mp31_available()
        ):
            return None
        musa_ops.sliding_window_penalty_inplace(
            logits,
            self.requests.all_token_ids.gpu,
            ctx.input_ids,
            ctx.expanded_idx_mapping,
            ctx.pos,
            ctx.expanded_local_pos,
            self.settings,
            self.factors,
            int(vocab_offset),
        )
        return logits

    def apply(self, logits, ctx):
        res = self.apply_sliced(logits, ctx, 0)
        return res if res is not None else super().apply(logits, ctx)
