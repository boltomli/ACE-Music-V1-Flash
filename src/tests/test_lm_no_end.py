"""The end tokens withheld from a section of known length, on the runtimes that need no model here."""

import importlib.util
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from acemusic.backend.cpp.lm import AceMusicFlashLoopLM as CppLM
from acemusic.options import SAMPLING_DEFAULTS

HAVE_TORCH = importlib.util.find_spec("torch") is not None
FIRST, LAST, STOPS = 30, 57, [20, 25]


class NoEnd(unittest.TestCase):
    def test_the_cpp_program_is_told_no_end_token(self):
        for no_end in (False, True):
            lm = object.__new__(CppLM)
            lines = iter([f"token {FIRST}", "end length 0"])
            lm.program = SimpleNamespace(send=mock.Mock(), line=lambda: next(lines))
            lm.first, lm.last, lm.stops, lm.think_id, lm.text_limit = FIRST, LAST, STOPS, 22, 20
            lm.draft = {"music": 0}
            lm.sampling = SAMPLING_DEFAULTS
            state = {"stage": "music", "prefix": [1], "ids": [], "music_tokens": [], "no_end": no_end}
            cancel = SimpleNamespace(path=Path("cancel-that-is-not-there"))
            self.assertEqual(
                lm.sample(state, seed=1, limit=1, cancel=cancel, emit=lambda *_, **__: None), ("length", None)
            )
            sampled = lm.program.send.call_args[0][0].splitlines()[0].split()
            self.assertEqual(sampled[-1] if no_end else sampled[-3:], "0" if no_end else ["2", "20", "25"])

    @unittest.skipUnless(HAVE_TORCH, "torch is not installed")
    def test_the_pytorch_runtimes_leave_the_end_tokens_out(self):
        import torch

        from acemusic.backend.pytorch import lm_nanovllm, lm_transformers

        lm = object.__new__(next(v for v in vars(lm_transformers).values() if hasattr(v, "mask")))
        lm.config, lm.device, lm.masks = SimpleNamespace(vocab_size=60), torch.device("cpu"), {}
        lm.first, lm.last, lm.text_limit, lm.stops = FIRST, LAST, 20, STOPS
        music, endless = (torch.nonzero(~lm.mask(kind)).flatten().tolist() for kind in ("music", "endless"))
        self.assertEqual(music, [*STOPS, *range(FIRST, LAST + 1)])
        self.assertEqual(endless, list(range(FIRST, LAST + 1)))
        nano = object.__new__(next(v for v in vars(lm_nanovllm).values() if hasattr(v, "stage_ids")))
        nano.first, nano.last, nano.stops, nano.ids = FIRST, LAST, STOPS, {}
        self.assertEqual((nano.stage_ids("music"), nano.stage_ids("music", True)), (music, endless))


if __name__ == "__main__":
    unittest.main()
