"""Tests for MLX on-demand text encoders and post-request Metal cache release."""

import gc
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest import mock

try:
    import mlx.core as mx
    from mlx_lm.models.qwen3_5 import DecoderLayer, TextModelArgs
except ImportError as exc:
    raise unittest.SkipTest(f"MLX runtime required: {exc}") from exc

import numpy as np

from acemusic.backend.mlx import dit, worker


def _tiny_tower_config():
    return {
        "hidden_size": 64,
        "intermediate_size": 128,
        "num_hidden_layers": 2,
        "num_attention_heads": 4,
        "num_key_value_heads": 2,
        "head_dim": 16,
        "linear_num_key_heads": 2,
        "linear_num_value_heads": 2,
        "linear_key_head_dim": 32,
        "linear_value_head_dim": 32,
        "linear_conv_kernel_dim": 4,
        "max_position_embeddings": 256,
        "rms_norm_eps": 1e-6,
        "full_attention_interval": 2,
        "layer_types": ["linear_attention", "full_attention"],
        "rope_parameters": {
            "type": "default",
            "rope_theta": 10000.0,
            "partial_rotary_factor": 0.25,
        },
    }


def _flatten_module_weights(prefix, module, rng):
    weights = {}

    def walk(tree, path):
        if isinstance(tree, dict):
            for key, value in tree.items():
                walk(value, f"{path}.{key}" if path else key)
        elif isinstance(tree, list):
            for index, value in enumerate(tree):
                walk(value, f"{path}.{index}" if path else str(index))
        else:
            shape = tree.shape
            if path.endswith("conv1d.weight"):
                # Checkpoint stores (out, in, kernel); Tower swaps axes (1, 2) on load.
                shape = (shape[0], shape[2], shape[1])
            array = rng.normal(scale=0.05, size=shape).astype(np.float32)
            weights[f"{prefix}{path}"] = mx.array(array, dtype=mx.bfloat16)

    walk(module.parameters(), "")
    return weights


def _write_tiny_dit_checkpoint(directory: Path):
    rng = np.random.default_rng(7)
    tower_cfg = _tiny_tower_config()
    args = TextModelArgs.from_dict({"model_type": "qwen3_5", **tower_cfg})
    weights = {}
    for prefix in ("prompt_encoder", "lyrics_encoder"):
        for index in range(tower_cfg["num_hidden_layers"]):
            layer = DecoderLayer(args, index)
            weights.update(_flatten_module_weights(f"{prefix}.transformer.layers.{index}.", layer, rng))
        weights[f"{prefix}.norm.weight"] = mx.array(
            rng.normal(scale=0.05, size=(64,)).astype(np.float32), dtype=mx.bfloat16
        )
        weights[f"{prefix}.embed_tokens.weight"] = mx.array(
            rng.normal(scale=0.05, size=(32, 64)).astype(np.float32), dtype=mx.bfloat16
        )
    for index in range(tower_cfg["num_hidden_layers"]):
        layer = DecoderLayer(args, index)
        weights.update(_flatten_module_weights(f"model.transformer.layers.{index}.", layer, rng))
    weights["model.final_norm.weight"] = mx.array(
        rng.normal(scale=0.05, size=(64,)).astype(np.float32), dtype=mx.bfloat16
    )
    weights["model.proj_in.weight"] = mx.array(
        rng.normal(scale=0.05, size=(64, 16, 1)).astype(np.float32), dtype=mx.bfloat16
    )
    weights["model.proj_in.bias"] = mx.zeros((64,), dtype=mx.bfloat16)
    weights["prompt_null_emb"] = mx.zeros((1, 64), dtype=mx.bfloat16)
    weights["lyrics_null_emb"] = mx.zeros((1, 64), dtype=mx.bfloat16)
    weights["silence_latents"] = mx.zeros((1, 4, 16), dtype=mx.bfloat16)
    mx.save_safetensors(str(directory / "weights.safetensors"), weights)
    config = {
        "patch_size": 1,
        "tower": tower_cfg,
        "text_tower": tower_cfg,
        "sampler": {"num_steps": 15, "cfg_scale": 1.0, "shift": 1.0},
    }
    (directory / "config.json").write_text(json.dumps(config), encoding="utf-8")


class _StubTokenizer:
    def __call__(self, text, truncation=True, max_length=512):
        ids = [(ord(ch) % 31) + 1 for ch in text[:max_length]] or [1]
        return {"input_ids": ids}


class MlxMemoryOptimizationTest(unittest.TestCase):
    def test_on_demand_text_encoders_match_resident_and_drop_weights(self):
        request = {
            "caption": "Warm solo piano",
            "lyrics": "[Instrumental]",
            "duration_seconds": 15.0,
            "bpm": 90,
            "keyscale": "C major",
            "timesignature": "4",
        }
        with TemporaryDirectory() as tmp:
            assets = Path(tmp)
            _write_tiny_dit_checkpoint(assets)
            for bits in ("16", "4"):
                with self.subTest(bits=bits):
                    with (
                        mock.patch.object(dit, "_refiner_constants", return_value={}),
                        mock.patch("transformers.AutoTokenizer.from_pretrained", return_value=_StubTokenizer()),
                    ):
                        with mock.patch.dict(
                            os.environ,
                            {"ACEMUSIC_WEIGHT_BITS": bits, "ACEMUSIC_MLX_ON_DEMAND_ENCODERS": "1"},
                            clear=False,
                        ):
                            on_demand = dit.AceMusicFlashDiT(assets)
                            self.assertIsNone(on_demand.prompt)
                            self.assertIsNone(on_demand.lyric)
                            self.assertIsNone(on_demand.embed)
                            self.assertFalse(
                                any(k.startswith(("prompt_encoder.", "lyrics_encoder.")) for k in on_demand.weights)
                            )
                            (od_prompt, od_lyric), hits1 = on_demand.conditions(request)
                            mx.eval(od_prompt, od_lyric)
                            self.assertEqual(hits1, {"prompt": False, "lyric": False})
                            # Cached song conditions skip reloading the text encoders on subsequent windows.
                            with mock.patch.object(on_demand, "_encode_on_demand") as encode:
                                (od_prompt2, od_lyric2), hits2 = on_demand.conditions(request)
                            encode.assert_not_called()
                            self.assertEqual(hits2, {"prompt": True, "lyric": True})
                            self.assertTrue(mx.array_equal(od_prompt, od_prompt2).item())
                            self.assertTrue(mx.array_equal(od_lyric, od_lyric2).item())
                            od_p_np = np.asarray(od_prompt.astype(mx.float32))
                            od_l_np = np.asarray(od_lyric.astype(mx.float32))
                            del on_demand, od_prompt, od_lyric, od_prompt2, od_lyric2
                            gc.collect()
                            mx.clear_cache()

                        with mock.patch.dict(
                            os.environ,
                            {"ACEMUSIC_WEIGHT_BITS": bits, "ACEMUSIC_MLX_ON_DEMAND_ENCODERS": "0"},
                            clear=False,
                        ):
                            resident = dit.AceMusicFlashDiT(assets)
                            self.assertIsNotNone(resident.prompt)
                            self.assertIsNotNone(resident.lyric)
                            (res_prompt, res_lyric), _ = resident.conditions(request)
                            mx.eval(res_prompt, res_lyric)
                            res_p_np = np.asarray(res_prompt.astype(mx.float32))
                            res_l_np = np.asarray(res_lyric.astype(mx.float32))
                            del resident, res_prompt, res_lyric
                            gc.collect()
                            mx.clear_cache()

                    np.testing.assert_array_equal(od_p_np, res_p_np)
                    np.testing.assert_array_equal(od_l_np, res_l_np)

    def test_tower_uncompiled_has_no_bound_method_cycle(self):
        cfg = _tiny_tower_config()
        args = TextModelArgs.from_dict({"model_type": "qwen3_5", **cfg})
        rng = np.random.default_rng(1)
        weights = {}
        for index in range(cfg["num_hidden_layers"]):
            weights.update(_flatten_module_weights(f"layers.{index}.", DecoderLayer(args, index), rng))
        tower = dit.Tower(
            cfg,
            weights,
            norm=mx.zeros((64,), dtype=mx.bfloat16),
            bidirectional=False,
            compile_forward=False,
        )
        self.assertIsNone(tower.compiled)

    def test_worker_memory_captures_peak_before_clearing_cache(self):
        events = []

        def fake_peak():
            events.append("peak")
            return 512 * 1024**2

        def fake_clear():
            events.append("clear")

        with (
            mock.patch.object(worker.mx, "get_peak_memory", side_effect=fake_peak),
            mock.patch.object(worker.mx, "clear_cache", side_effect=fake_clear),
            mock.patch.object(worker.mx, "get_active_memory", return_value=256 * 1024**2),
            mock.patch.object(worker.mx, "get_cache_memory", return_value=0),
        ):
            report = worker.memory()

        self.assertEqual(events, ["peak", "clear"])
        self.assertEqual(report, {"mlx_memory_mib": {"active": 256, "cache": 0, "peak": 512}})

    def test_lm_decode_rows_clears_cache_in_finally(self):
        from acemusic.backend.mlx.lm import AceMusicFlashLoopLM

        lm_instance = object.__new__(AceMusicFlashLoopLM)
        lm_instance.runtime = mock.Mock()
        lm_instance.runtime.generate_one.side_effect = RuntimeError("boom")
        lm_instance.draft = {"plan": 0, "abc": 0, "music": 0}
        request = {
            "stage": "plan",
            "ids": [1, 2],
            "limit": 4,
            "seed": 1,
            "stream": None,
            "history": [],
            "sampling": (0.8, 30, 0.9, 1.0, 0),
        }
        with mock.patch.object(mx, "clear_cache") as clear:
            with self.assertRaisesRegex(RuntimeError, "boom"):
                lm_instance.decode_rows([request])
        clear.assert_called_once()
        lm_instance.runtime.select_head.assert_called_once_with("plan", False)


if __name__ == "__main__":
    unittest.main()
