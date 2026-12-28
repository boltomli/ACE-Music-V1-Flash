"""Unit tests for MUSA S5000 acceleration hooks, vocab slicing, and audio selection.

All tests run without a GPU, MUSA driver, or model weights.
"""

import importlib.util
import os
import sys
import types
import unittest
from unittest import mock

HAVE_TORCH = importlib.util.find_spec("torch") is not None
HAVE_TRITON = importlib.util.find_spec("triton") is not None


class MusaPluginTests(unittest.TestCase):
    def _patch_vllm_kernels(self, mp31_types, triton_types=()):
        scalar_mod = types.ModuleType("vllm.scalar_type")
        scalar_mod.scalar_types = types.SimpleNamespace(uint4="uint4", uint4b8="uint4b8")
        mp31_mod = types.ModuleType("vllm.model_executor.kernels.linear.mixed_precision.musa_w4a16")
        mp31_mod.MusaMP31W4A16LinearKernel = types.SimpleNamespace(SUPPORTED_QUANT_TYPES=mp31_types)
        triton_mod = types.ModuleType("vllm.model_executor.kernels.linear.mixed_precision.triton_w4a16")
        triton_mod.TRITON_W4A16_SUPPORTED_QUANT_TYPES = triton_types
        return {
            "vllm": types.ModuleType("vllm"),
            "vllm.scalar_type": scalar_mod,
            "vllm.model_executor": types.ModuleType("vllm.model_executor"),
            "vllm.model_executor.kernels": types.ModuleType("vllm.model_executor.kernels"),
            "vllm.model_executor.kernels.linear": types.ModuleType("vllm.model_executor.kernels.linear"),
            "vllm.model_executor.kernels.linear.mixed_precision": types.ModuleType(
                "vllm.model_executor.kernels.linear.mixed_precision"
            ),
            "vllm.model_executor.kernels.linear.mixed_precision.musa_w4a16": mp31_mod,
            "vllm.model_executor.kernels.linear.mixed_precision.triton_w4a16": triton_mod,
        }

    def test_mp31_w4a16_kernel_satisfies_musa_int4_check(self):
        from acemusic.backend.pytorch import lm_plugin

        with mock.patch.dict(sys.modules, self._patch_vllm_kernels(("uint4", "uint4b8"))):
            self.assertTrue(lm_plugin._musa_w4a16_kernel_covers_int4())
        # Missing either zero-point form must not satisfy the check without a fallback kernel.
        with mock.patch.dict(sys.modules, self._patch_vllm_kernels(("uint4b8",))):
            self.assertFalse(lm_plugin._musa_w4a16_kernel_covers_int4())
        with mock.patch.dict(sys.modules, self._patch_vllm_kernels(("uint4",))):
            self.assertFalse(lm_plugin._musa_w4a16_kernel_covers_int4())


class MusaSamplingParamsTests(unittest.TestCase):
    def _worker(self, *, musa=False, vocab_slice=False, fast_abc=False):
        from acemusic.backend.pytorch.lm import AceMusicFlashLoopLM

        lm = object.__new__(AceMusicFlashLoopLM)
        recipe = {"temperature": 1.0, "top_k": 30, "top_p": 0.9, "penalty": 1.0, "window": 0}
        lm.sampling = {"plan": recipe, "abc": recipe, "music": recipe}
        lm.first, lm.last, lm.text_limit = 30, 57, 20
        lm.split_vocab = False
        lm.musa = musa
        lm._vocab_slice = vocab_slice
        lm.fast_abc = fast_abc
        lm.tokenizer = mock.Mock()
        lm.Sampling = dict
        return lm

    def test_musa_vocab_slice_blocks_text_prefix_in_music_stage(self):
        lm = self._worker(musa=True, vocab_slice=True, fast_abc=True)
        with (
            mock.patch("acemusic.lm.contract.cot_stop_token_ids", return_value={22}),
            mock.patch("acemusic.lm.contract.stop_token_ids", return_value={24, 25}),
        ):
            score = lm.sampling_params("abc", 1, 10)
            music = lm.sampling_params("music", 1, 10)
        self.assertFalse(score["detokenize"])
        self.assertNotIn("stop", score)
        self.assertEqual(music["extra_args"], {"ace_vocab_block": [0, 19]})

    def test_musa_vocab_slice_skips_block_when_stop_token_below_limit(self):
        lm = self._worker(musa=True, vocab_slice=True)
        with mock.patch("acemusic.lm.contract.stop_token_ids", return_value={5, 25}):
            music = lm.sampling_params("music", 1, 10)
        self.assertNotIn("extra_args", music)

    def test_a_section_that_may_not_end_blocks_everything_below_the_music_tokens(self):
        for sliced in (False, True):
            lm = self._worker(musa=sliced, vocab_slice=sliced)
            with mock.patch("acemusic.lm.contract.stop_token_ids", return_value={24, 25}):
                music = lm.sampling_params("music", 1, 10, no_end=True)
            self.assertEqual(music["extra_args"], {"ace_vocab_block": [0, 29]})


class SlicedVocabProcessorTests(unittest.TestCase):
    def setUp(self):
        interface = types.ModuleType("interface")
        interface.LogitsProcessor = object
        names = [
            "vllm",
            "vllm.v1",
            "vllm.v1.worker",
            "vllm.v1.worker.gpu",
            "vllm.v1.worker.gpu.sample",
            "vllm.v1.worker.gpu.sample.logits_processor",
        ]
        modules = {name: types.ModuleType(name) for name in names}
        modules["vllm.v1.worker.gpu.sample.logits_processor.interface"] = interface
        patcher = mock.patch.dict(sys.modules, modules)
        patcher.start()
        self.addCleanup(patcher.stop)
        for mod_name in (
            "acemusic.backend.pytorch.lm_vocab_limit",
            "acemusic.backend.pytorch.lm_window_penalty",
            "acemusic.backend.pytorch.musa.lm_processors",
        ):
            sys.modules.pop(mod_name, None)
            self.addCleanup(sys.modules.pop, mod_name, None)

    @unittest.skipUnless(HAVE_TORCH, "torch is not installed")
    def test_active_vocab_range_and_sliced_masking(self):
        import numpy as np
        import torch
        from acemusic.backend.pytorch.musa.lm_processors import SlicedTextVocabLimit

        states = types.SimpleNamespace(device="cpu", max_num_reqs=4, vocab_size=64)
        proc = SlicedTextVocabLimit(None, states)
        proc.add_request(0, types.SimpleNamespace(extra_args={"ace_vocab_limit": 20}))
        proc.add_request(1, types.SimpleNamespace(extra_args={"ace_vocab_block": [0, 19]}))
        proc.add_request(2, types.SimpleNamespace(extra_args={"ace_vocab_block": [30, 57]}))
        proc.apply_staged_writes()

        self.assertEqual(proc.get_active_vocab_range(np.array([0])), (0, 20))
        self.assertEqual(proc.get_active_vocab_range(np.array([1])), (20, 64))
        self.assertIsNone(proc.get_active_vocab_range(np.array([2])))
        self.assertIsNone(proc.get_active_vocab_range(np.array([0, 1])))

        # Music slice [20, 64) has no overlap with block [0, 19] -> no logits masked.
        ctx = types.SimpleNamespace(idx_mapping_np=np.array([1]), expanded_idx_mapping=torch.tensor([1]))
        logits = torch.zeros(1, 44)
        out = proc.apply_sliced(logits, ctx, vocab_offset=20)
        self.assertFalse(out.isinf().any())


@unittest.skipUnless(HAVE_TORCH, "torch is not installed")
class MusaSolverTimesTests(unittest.TestCase):
    @unittest.skipUnless(HAVE_TRITON, "triton is not installed")
    def test_solver_times_match_flow_sample_for_every_sampler(self):
        import torch
        from acemusic.backend.pytorch.dit_sampling import flow_sample
        from acemusic.backend.pytorch.musa.dit import _solver_times
        from acemusic.solver import evaluations

        for sampler, steps in (("ab3", 15), ("midpoint", 16), ("euler", 16)):
            with self.subTest(sampler=sampler, steps=steps):
                nfe = evaluations(sampler, steps)
                seen = []

                def predict(x0, eps, raw_t):
                    seen.append(raw_t)
                    return torch.zeros_like(x0)

                flow_sample(sampler, predict, torch.zeros(4, 2), nfe, shift=3.0)
                expected = _solver_times(sampler, nfe, shift=3.0)
                self.assertEqual(len(expected), len(seen))
                for got, ref in zip(expected, seen):
                    self.assertAlmostEqual(got, ref, places=6)

    def test_audio_classes_selection(self):
        import torch
        from acemusic.backend.pytorch.audio_decoder import AceMusicFlashAudioDecoder
        from acemusic.backend.pytorch.dit import AceMusicFlashDiT
        from acemusic.backend.pytorch.worker import audio_classes

        self.assertEqual(audio_classes(torch.device("cpu")), (AceMusicFlashDiT, AceMusicFlashAudioDecoder))
        fake_musa = types.SimpleNamespace(type="musa")
        with mock.patch.dict(os.environ, {"ACEMUSIC_MUSA_AUDIO_OPT": "0"}):
            self.assertEqual(audio_classes(fake_musa), (AceMusicFlashDiT, AceMusicFlashAudioDecoder))


if __name__ == "__main__":
    unittest.main()
