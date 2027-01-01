"""Check YuE2's native backend selection without loading weights or requiring a GPU."""

from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from acemusic.backend.yue2 import native


class Yue2BackendTests(unittest.TestCase):
    def pipeline(self, device, *, cuda, flash, gib=24, **args):
        # A build can register the ATen operator even when its CUDA kernel is absent.
        torch = Mock()
        torch.cuda.is_available.return_value = cuda
        torch.cuda.get_device_properties.return_value.total_memory = int(gib * 2**30)
        torch.backends.cuda.is_flash_attention_available.return_value = flash
        modules = {"torch": torch, "yue2.protocol": SimpleNamespace(GenerationConfig=Mock())}
        given = dict(lm_backend=None, bits=None, kv_cache_memory_bytes=None, gpu_memory_utilization=None)
        args = SimpleNamespace(models=Path("models"), out=Path("out"), audio_device=device, **{**given, **args})
        self.package = Mock()
        with (
            patch.dict(sys.modules, modules),
            patch.object(native, "load_yue2"),
            patch.object(native, "checkpoint"),
            patch.object(native, "SongLM") as language,
            patch.object(native, "song_pipeline", return_value=self.package) as song_pipeline,
        ):
            language.return_value.leaves = gib < 18
            native.NativePipeline(args)
        self.language = language
        self.staged = song_pipeline.call_args.kwargs["staged"]
        self.share = torch.cuda.set_per_process_memory_fraction
        kwargs = self.package.call_args.kwargs
        self.assertEqual(kwargs["device"], device or "auto")
        return kwargs.get("backend", "torch")

    def test_cuda_without_flash_attention_uses_eager_on_the_same_device(self):
        for device in (None, "auto", "cuda", "cuda:1"):
            with self.subTest(device=device):
                self.assertEqual(self.pipeline(device, cuda=True, flash=False), "torch-eager")

    def test_keep_default_backend_on_supported_cuda_and_non_cuda(self):
        for device, cuda, flash in (
            (None, True, True),
            ("cuda:1", True, True),
            (None, False, False),
            ("cpu", True, False),
            ("mps", False, False),
        ):
            with self.subTest(device=device):
                self.assertEqual(self.pipeline(device, cuda=cuda, flash=flash), "torch")

    def test_a_small_card_takes_the_two_models_in_turn(self):
        self.pipeline(None, cuda=True, flash=True, gib=8188 / 1024)
        self.assertTrue(self.staged)
        self.assertAlmostEqual(self.package.call_args.kwargs["memory_budget_gib"], 7.996, places=2)
        # 1 GiB of the card is left to the desktop and the driver.
        self.assertAlmostEqual(self.share.call_args.args[0] * 8188 / 1024, 6.996, places=2)

    def test_a_card_with_room_for_both_keeps_them_together(self):
        self.pipeline(None, cuda=True, flash=True, gib=11.99)
        self.assertFalse(self.staged)
        self.share.assert_not_called()
        self.pipeline("cpu", cuda=True, flash=True, gib=6)
        self.assertFalse(self.staged)

    def test_the_language_model_loads_at_start_where_it_stays_on_the_card(self):
        self.pipeline(None, cuda=True, flash=True)
        self.language.return_value.load.assert_called_once_with()
        self.package.return_value._load_model.assert_not_called()
        # An adapter that does not fit has to fail before the switch to it is confirmed.
        self.pipeline(None, cuda=True, flash=True, gib=12, lora="adapter", lm_backend="vllm")
        self.language.return_value.load.assert_not_called()
        self.package.return_value._load_model.assert_called_once_with()
        self.assertEqual(self.language.call_args.kwargs["runtime"], "vllm")

    def test_a_card_too_small_for_either_is_refused_before_loading(self):
        with self.assertRaisesRegex(RuntimeError, "at least 8 GB of memory; this one has 6.0 GB"):
            self.pipeline(None, cuda=True, flash=True, gib=6)

    def test_each_stage_has_its_own_weights_and_the_shared_ones(self):
        class Module:
            def __init__(self, weights=True):
                self._parameters, self._buffers, self.device = ({"weight": 1} if weights else {}), {}, "cpu"

            def to(self, device):
                self.device = str(device)

        names = {
            "ar": ["model.embed_tokens", "lm_head", "model.layers.0.input_layernorm", "model.layers.0.mlp.up_proj"],
            "nar": ["model.layers.0.nar_mlp.up_proj", "model.layers.0.nar_input_layernorm"],
            "both": ["model.norm", "model.rotary_emb", "vae2llm", "llm2vae", "time_embedder.mlp.0"],
        }
        modules = {name: Module() for group in names.values() for name in group}
        modules["model.layers.0"] = Module(weights=False)
        model = SimpleNamespace(named_modules=modules.items)
        gpu = type("Device", (), {"type": "gpu", "__str__": lambda self: "gpu"})()
        for stage in ("ar", "nar", "ar"):
            native.place(model, gpu, stage)
            loaded = {name for name, module in modules.items() if module.device == "gpu"}
            self.assertEqual(loaded, {*names[stage], *names["both"]})
