"""Numerical checks for the MLX side of the audio encoder and the Hissyfilter, without weights."""

import unittest

import numpy as np

try:
    import mlx.core as mx
except ImportError as exc:
    raise unittest.SkipTest(f"MLX runtime required: {exc}") from exc

from acemusic.backend.mlx.hissyfilter import DILATIONS, Hissyfilter
from acemusic.backend.mlx.spectral import istft, stft
from acemusic.backend.post_filter import CHUNK, FRAME, FilteredDecoder, spans


def filter_weights(channels=8):
    rng = np.random.default_rng(3)
    weights = {}

    def conv(name, out, into, size):
        weights[name + ".weight"] = rng.normal(size=(out, into, size, size)) / (into * size * size) ** 0.5
        weights[name + ".bias"] = np.zeros(out)

    conv("inp", channels, 6, 3)
    for index in range(len(DILATIONS)):
        conv(f"blocks.{index}.conv", channels, channels, 3)
        conv(f"blocks.{index}.mix", channels, channels, 1)
        weights[f"blocks.{index}.norm.norm.weight"] = np.ones(channels)
        weights[f"blocks.{index}.norm.norm.bias"] = np.zeros(channels)
    conv("out", 4, channels, 3)
    return {name: mx.array(value.astype(np.float32)) for name, value in weights.items()}


class SpectralTests(unittest.TestCase):
    def setUp(self):
        self.audio = np.random.default_rng(1).normal(size=(2, 9600)).astype(np.float32)

    def test_the_stft_matches_numpy(self):
        for reflect, mode in ((False, "constant"), (True, "reflect")):
            padded = np.pad(self.audio, [(0, 0), (512, 512)], mode=mode)
            window = np.hanning(1025)[:-1]
            expected = np.fft.rfft(padded[:, 3 * 120 : 3 * 120 + 1024] * window)
            actual = np.asarray(stft(mx.array(self.audio), 1024, 120, reflect=reflect))
            self.assertEqual(actual.shape, (2, 81, 513))
            np.testing.assert_allclose(actual[:, 3], expected, atol=1e-3)

    def test_the_inverse_returns_the_audio_and_ignores_an_impossible_edge(self):
        spectrum = stft(mx.array(self.audio), 1024, 120)
        np.testing.assert_allclose(np.asarray(istft(spectrum, 1024, 120, 9600)), self.audio, atol=1e-5)
        edge = np.zeros(spectrum.shape, np.complex64)
        edge[..., 0] = edge[..., -1] = 5j
        same = istft(spectrum + mx.array(edge), 1024, 120, 9600)
        np.testing.assert_allclose(np.asarray(same), self.audio, atol=1e-5)


class FilterTests(unittest.TestCase):
    def test_passes_cover_a_long_song(self):
        self.assertEqual(spans(CHUNK + 5), [(0, CHUNK), (5, CHUNK + 5)])
        passes = spans(CHUNK * 3)
        self.assertEqual((passes[0][0], passes[-1][1]), (0, CHUNK * 3))
        self.assertTrue(all(b[0] < a[1] for a, b in zip(passes, passes[1:])))

    def test_the_streamed_filter_equals_the_whole_song(self):
        audio = mx.array(np.random.default_rng(2).normal(size=(75 * FRAME, 2)).astype(np.float32) * 0.1)

        class Decoder:
            def iter_pcm(self, latent, *, start_sample=0):
                for start in range(0, len(audio), 56 * FRAME):
                    piece = audio[max(start, start_sample) : start + 56 * FRAME]
                    if len(piece):
                        yield piece

            def decode(self, latent, *, start_sample=0):
                return audio[start_sample:]

        model = Hissyfilter(filter_weights(), mx.float32)
        decoder, latent = FilteredDecoder(Decoder(), model, 0.5), mx.zeros((75, 128))
        whole = decoder.decode(latent)
        first = next(decoder.iter_pcm(latent))
        self.assertEqual(len(first) % FRAME, 0)
        joined = mx.concatenate([first, decoder.decode(latent, start_sample=len(first))])
        self.assertEqual(joined.shape, audio.shape)
        self.assertGreater(float(mx.abs(whole - audio).max()), 1e-3)
        self.assertLess(float(mx.abs(joined - whole).max()), 1e-4)


if __name__ == "__main__":
    unittest.main()
