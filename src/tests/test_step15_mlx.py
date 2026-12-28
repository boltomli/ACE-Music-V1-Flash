"""ACE-Step 1.5 on MLX: the LM's precision and the windows of a streamed song, without weights."""

from types import SimpleNamespace
import unittest

import numpy as np

try:
    import mlx.core as mx
except ImportError as exc:
    raise unittest.SkipTest(f"MLX runtime required: {exc}") from exc

from acemusic.backend.step15.mlx import CodeModel, Decoder
from acemusic.backend.step15.streaming import FRAMES_PER_CODE, StepTimeline, stream
from acemusic.timeline import FRAME_RATE, SAMPLES_PER_FRAME


class CodeModelTest(unittest.TestCase):
    def precision(self, bits):
        model = CodeModel.__new__(CodeModel)
        model.prefix, model.quantized = "model.", {}
        model.w = {f"model.layers.{i}.mlp.down_proj.weight": mx.ones((64, 64)) for i in range(12)}
        model.quantize_ar(bits)
        return [model.quantized.get(f"model.layers.{i}.mlp.down_proj", (16,))[0] for i in range(12)]

    def test_the_first_layers_stay_at_8_bits_in_a_4_bit_model(self):
        self.assertEqual(self.precision(4), [8] * 6 + [4] * 6)
        self.assertEqual(self.precision(8), [8] * 12)
        self.assertEqual(self.precision(16), [16] * 12)


class WindowTest(unittest.TestCase):
    def render(self, song, **request):
        calls = []

        def unpack(codes):
            values = np.repeat(np.asarray(codes, np.float32), FRAMES_PER_CODE)
            return mx.array(np.broadcast_to(values[None, :, None], (1, len(values), 64)))

        def velocity(state, src, condition, t):
            calls.append(np.asarray(src[0, :, 0]))
            return mx.zeros_like(state)

        pipe = SimpleNamespace(
            w={"silence_latent": mx.full((1, 15000, 64), -1.0)},
            staged=False,
            condition=lambda request: None,
            unpack=unpack,
            velocity=velocity,
            vae=SimpleNamespace(decode=lambda z: np.zeros((len(z) * SAMPLES_PER_FRAME, 2), np.float32)),
        )
        params = dict(num_inference_steps=8, guidance_scale=1.0, shift=3.0)
        request = dict(metadata=dict(duration=40), seed=1, **request)
        stream(song, len(song), StepTimeline(), Decoder(pipe, params, request, None), lambda *args: None)
        self.assertEqual(len(calls), 3 * 8)
        return calls[::8]

    def test_every_window_is_made_at_the_length_of_the_song(self):
        codes = list(range(1, 201))
        for source, seconds in zip(self.render(codes), (14, 34, 40)):
            known = seconds * FRAME_RATE
            self.assertEqual(len(source), 1000)
            self.assertEqual(source[:known:FRAMES_PER_CODE].tolist(), codes[: known // FRAMES_PER_CODE])
            self.assertTrue((source[known:] == -1).all())

    def test_codes_that_are_already_known_are_used_after_the_window(self):
        codes = list(range(1, 201))
        for source in self.render(codes, codes=codes):
            self.assertEqual(source[::FRAMES_PER_CODE].tolist(), codes)


if __name__ == "__main__":
    unittest.main()
