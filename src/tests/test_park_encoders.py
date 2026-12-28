"""Unit tests for lossless BF16 text-encoder parking (``ACEMUSIC_PARK_ENCODERS``)."""

from collections import OrderedDict
import importlib.util
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

if not importlib.util.find_spec("torch"):
    raise unittest.SkipTest("the PyTorch environment provides torch")

import torch  # noqa: E402
from torch import nn  # noqa: E402

from acemusic.backend.pytorch.dit import AceMusicFlashDiT  # noqa: E402
from acemusic.backend.pytorch.residency import Resident  # noqa: E402


class _TinyTower(nn.Module):
    def __init__(self, width=16):
        super().__init__()
        self.proj = nn.Linear(width, width, bias=False)

    def positions(self, length, dtype):
        return torch.arange(length, dtype=dtype)

    def forward(self, tokens, positions):
        return self.proj(tokens)


class _TinyTokenizer:
    def __call__(self, text, **kwargs):
        ids = [((ord(ch) % 29) + 1) for ch in text[:8]] or [1]
        return SimpleNamespace(input_ids=torch.tensor([ids], dtype=torch.long))


class ParkEncodersTest(unittest.TestCase):
    def _build_stub(self, *, park_encoders: bool, low_vram: bool):
        torch.manual_seed(7)
        dit = object.__new__(AceMusicFlashDiT)
        dit.device = torch.device("cpu")
        dit.shared = False
        dit.low_vram = low_vram
        dit.park_encoders = park_encoders
        dit.tokenizer = _TinyTokenizer()
        dit.text_cache = {"prompt": OrderedDict(), "lyric": OrderedDict()}
        dit.model = nn.Linear(16, 16)
        dit.model.to = Mock(wraps=dit.model.to)
        dit.encoders = {}
        dit._residents = {}
        for name in ("prompt", "lyric"):
            emb = nn.Embedding(32, 16).to(torch.bfloat16)
            tower = _TinyTower(16).to(torch.bfloat16)
            dit.encoders[name] = (emb, tower)
            if park_encoders:
                dit._residents[name] = Resident(tower, dit.device, pin=False)
        return dit

    def test_park_encoders_is_bit_identical_and_keeps_dit_backbone_resident(self):
        request = {"caption": "warm piano ballad", "lyrics": "hello world", "duration_seconds": 30}
        resident_dit = self._build_stub(park_encoders=False, low_vram=False)
        parked_dit = self._build_stub(park_encoders=True, low_vram=False)

        park_calls = []
        orig_park = parked_dit._park

        def spy_park(name, target):
            park_calls.append((name, str(target)))
            return orig_park(name, target)

        parked_dit._park = spy_park

        with torch.inference_mode():
            ref_hidden, ref_hits = resident_dit._conditions(request)
            got_hidden, got_hits = parked_dit._conditions(request)

        self.assertEqual(ref_hits, {"prompt": False, "lyric": False})
        self.assertEqual(got_hits, {"prompt": False, "lyric": False})
        for ref_t, got_t in zip(ref_hidden, got_hidden):
            self.assertTrue(torch.equal(ref_t, got_t))
        # Each encoder visits the device once and parks immediately afterward.
        self.assertEqual(
            park_calls,
            [("prompt", "cpu"), ("prompt", "cpu"), ("lyric", "cpu"), ("lyric", "cpu")],
        )
        # Unlike low_vram mode, parking encoders alone never moves the DiT backbone off GPU.
        parked_dit.model.to.assert_not_called()

        # Second call hits text_cache without touching encoders again.
        park_calls.clear()
        with torch.inference_mode():
            _, second_hits = parked_dit._conditions(request)
        self.assertEqual(second_hits, {"prompt": True, "lyric": True})
        self.assertEqual(park_calls, [])

    def test_low_vram_still_moves_dit_backbone_during_condition_encode(self):
        low_dit = self._build_stub(park_encoders=True, low_vram=True)
        with torch.inference_mode():
            low_dit._conditions({"caption": "rock", "lyrics": "test", "duration_seconds": 30})
        self.assertGreaterEqual(low_dit.model.to.call_count, 2)

    def test_audio_expandable_segments_is_opt_in_and_respects_user_alloc_conf(self):
        from acemusic.backend.pytorch.worker import _configure_allocator

        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("ACEMUSIC_AUDIO_EXPANDABLE_SEGMENTS", None)
            os.environ.pop("PYTORCH_ALLOC_CONF", None)
            _configure_allocator()
            self.assertNotIn("PYTORCH_ALLOC_CONF", os.environ)

        with patch.dict(os.environ, {"ACEMUSIC_AUDIO_EXPANDABLE_SEGMENTS": "1"}, clear=False):
            os.environ.pop("PYTORCH_ALLOC_CONF", None)
            _configure_allocator()
            self.assertEqual(os.environ.get("PYTORCH_ALLOC_CONF"), "expandable_segments:True")

        with patch.dict(
            os.environ,
            {"ACEMUSIC_AUDIO_EXPANDABLE_SEGMENTS": "1", "PYTORCH_ALLOC_CONF": "max_split_size_mb:128"},
            clear=False,
        ):
            _configure_allocator()
            self.assertEqual(os.environ.get("PYTORCH_ALLOC_CONF"), "max_split_size_mb:128")


if __name__ == "__main__":
    unittest.main()
