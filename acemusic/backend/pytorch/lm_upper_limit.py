"""A second masked range for ``lm_vocab_limit``: every id from ``ace_vocab_above`` up.

YuE2 and ACE-Step 1.5 write music tokens from the middle of their vocabulary, so a request masks
the ids below them with ``ace_vocab_block`` and those above them with this.
"""

from .lm_vocab_limit import END, TextVocabLimit

KEY = "ace_vocab_above"


class UpperVocabLimit(TextVocabLimit):
    @classmethod
    def validate_params(cls, sampling_params) -> None:
        if int((sampling_params.extra_args or {}).get(KEY, 0) or 0) < 0:
            raise ValueError(f"{KEY} must be a positive token id limit")

    def add_request(self, req_idx: int, sampling_params) -> bool:
        first = int((sampling_params.extra_args or {}).get(KEY, 0) or 0)
        self.host[req_idx] = (first, END) if first > 0 else (0, -1)
        self.dirty = True
        return first > 0
