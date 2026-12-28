"""Small numerical checks for the extra MLX models, without downloaded weights."""

import unittest
from types import SimpleNamespace

import numpy as np

try:
    import mlx.core as mx
    from mlx_lm.models.cache import KVCache
except ImportError as exc:
    raise unittest.SkipTest(f"MLX runtime required: {exc}") from exc

from acemusic.backend.mlx.oobleck import Oobleck
from acemusic.backend.mlx.weights import Weights
from acemusic.backend.step10.mlx import linear_attention
from acemusic.backend.step15.mlx import Decoder
from acemusic.backend.step15.streaming import StepTimeline
from acemusic.backend.yue2 import TAIL
from acemusic.timeline import SAMPLES_PER_FRAME


class NativeMathTest(unittest.TestCase):
    def test_linear_attention_matches_explicit_normalized_matrix(self):
        rng = np.random.default_rng(12)
        q, k, v = rng.normal(size=(3, 1, 2, 6, 8)).astype(np.float32)
        scores = np.maximum(q, 0) @ np.maximum(k, 0).swapaxes(-1, -2)
        expected = (scores @ v) / (scores.sum(axis=-1, keepdims=True) + 1e-15)
        with mx.stream(mx.cpu):
            actual = linear_attention(mx.array(q), mx.array(k), mx.array(v))
            np.testing.assert_allclose(np.asarray(actual), expected, atol=2e-6)
        # Metal uses different reduction kernels for the two multiplication orders.
        actual = linear_attention(mx.array(q), mx.array(k), mx.array(v))
        self.assertLess(np.linalg.norm(np.asarray(actual) - expected) / np.linalg.norm(expected), 0.002)

    def test_incremental_grouped_attention_matches_causal_prefill(self):
        rng = np.random.default_rng(17)
        state = {}
        for name, size in (("q", 256), ("k", 128), ("v", 128), ("o", 256)):
            weight = rng.standard_normal((size, 256), dtype=np.float32) / 16
            state[f"attn.{name}_proj.weight"] = mx.array(weight)
        for name in ("q", "k"):
            state[f"attn.{name}_norm.weight"] = mx.ones((128,))
        x = mx.array(rng.standard_normal((1, 7, 256), dtype=np.float32))
        for device in (mx.cpu, mx.gpu):
            with self.subTest(device=device), mx.stream(device):
                self.check_cache(state, x, device)

    def check_cache(self, state, x, device):
        for bits in (16, 8, 4):
            layer = Weights(state.copy())
            layer.quantize(bits, lambda name: "proj" in name)
            full = layer.attention("attn", x, mask="causal")
            kv = KVCache()
            prefix = layer.attention("attn", x[:, :-1], mask="causal", incremental=kv)
            mx.eval(prefix)
            last = layer.attention("attn", x[:, -1:], mask="causal", incremental=kv)
            self.assertEqual(kv.offset, 7)
            expected = np.asarray(full[:, -1:])
            error = np.linalg.norm(np.asarray(last) - expected) / np.linalg.norm(expected)
            # Matrix-vector and prefill kernels differ in FP32 accumulation on Metal.
            self.assertLess(error, 0.002 if device == mx.gpu else 2e-5, bits)

    def test_decoder_tiles_preserve_full_audio_and_natural_tail(self):
        class Frames(Oobleck):
            def __init__(self, native):
                self.native = native

            def forward(self, latent):
                pcm = np.repeat(latent, SAMPLES_PER_FRAME, axis=0)
                return pcm[:-TAIL] if self.native else pcm

        latent = np.linspace(-1, 1, 300 * 2, dtype=np.float32).reshape(300, 2)
        for native in (False, True):
            decoder = Frames(native)
            expected = decoder.forward(latent)
            np.testing.assert_array_equal(decoder.decode(latent), expected)

    def test_overlap_reuses_solver_history_for_both_dit_variants(self):
        for turbo in (False, True):

            def predict(state, src, condition, t):
                # Use different velocities in each window to make a missing lock observable.
                # Only the first has silence after its codes.
                delta = mx.ones_like(state) * (1 if mx.any(src).item() else 2)
                return delta if turbo else mx.concatenate([delta, mx.zeros_like(delta)])

            pipe = SimpleNamespace(
                condition=lambda request: None,
                velocity=predict,
                unpack=lambda codes: mx.zeros((1, len(codes) * 5, 64)),
                w={"silence_latent": mx.ones((1, 15000, 64))},
                vae=SimpleNamespace(decode=lambda latent: latent),
            )
            params = dict(num_inference_steps=3, guidance_scale=1 if turbo else 7, shift=3)
            decode = Decoder(pipe, params, dict(metadata=dict(duration=32), seed=7), None)
            timeline = StepTimeline()
            first = timeline.next_window(70, False)
            old, _ = decode(first, [0] * 70)
            timeline.latent = old
            second = timeline.next_window(160, True)
            new, _ = decode(second, [0] * 160)
            np.testing.assert_array_equal(old[: second.locked], new[: second.locked])
            self.assertFalse(np.array_equal(old[-1], new[len(old) - 1]))

    def test_without_codes_the_dit_starts_from_the_silence_latent(self):
        silence = mx.arange(400 * 64).reshape(1, 400, 64)
        seen = []

        def predict(state, src, condition, t):
            seen.append(src)
            return mx.zeros_like(state)

        pipe = SimpleNamespace(
            condition=lambda request: None,
            velocity=predict,
            w={"silence_latent": silence},
            staged=False,
            vae=SimpleNamespace(decode=lambda latent: latent),
        )
        params = dict(num_inference_steps=1, guidance_scale=1, shift=3)
        Decoder(pipe, params, dict(metadata=dict(duration=12), seed=7), None)(None, None)
        np.testing.assert_array_equal(seen[0], silence[:, :300])


class ReferenceMathTest(unittest.TestCase):
    def test_yue_penalizes_each_occurrence_in_the_window(self):
        from acemusic.backend.mlx.weights import penalize_window

        scores = mx.array([2.0, -2.0, 9.0])
        actual = penalize_window(scores, [0, 1, 1, 0, 0], 2.0)
        np.testing.assert_allclose(np.asarray(actual), [0.25, -8.0, 9.0])

    def test_step10_apg_projects_time_frequency_per_channel(self):
        from acemusic.backend.step10.mlx import apg

        rng = np.random.default_rng(42)
        x, y = rng.standard_normal((2, 1, 8, 16, 8)).astype(np.float32)
        velocity, momentum = apg(mx.array(x), mx.array(y), 0, 15)
        diff = np.asarray(velocity) - x
        np.testing.assert_allclose(np.asarray(momentum), x - y, atol=1e-6)
        np.testing.assert_allclose(np.sum(diff * x, axis=(1, 2)), 0, atol=2e-4)
        self.assertLessEqual(np.linalg.norm(diff, axis=(1, 2)).max(), 14 * 2.5 + 1e-4)
