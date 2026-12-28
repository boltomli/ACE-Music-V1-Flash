"""Locate decoder differences without model weights or a GPU."""

import json
import unittest

import numpy as np

from acemusic.timeline import SAMPLE_RATE
from src.tools.dev.check_pytorch_audio import compare


class DecoderComparisonTest(unittest.TestCase):
    def test_peak_uses_stereo_sample_time_and_first_absolute_maximum(self):
        reference = np.ones((SAMPLE_RATE, 2), dtype=np.float32)
        actual = reference.copy()
        actual[0, 0] += 0.25
        actual[SAMPLE_RATE // 2, 1] -= 0.75
        actual[-1, 0] += 0.75
        metrics = json.loads(json.dumps(compare(actual, reference, decoder=True)))
        self.assertEqual(metrics["peak_error"], {"sample": 24000, "seconds": 0.5, "channel": "right"})
        self.assertEqual(metrics["max_abs_error"], 0.75)
        self.assertAlmostEqual(metrics["snr_db"], 10 * np.log10(reference.size / (0.25**2 + 2 * 0.75**2)))

    def test_exact_match_has_no_peak(self):
        pcm = np.ones((2, 2), dtype=np.float32)
        self.assertIsNone(compare(pcm, pcm, decoder=True)["peak_error"])

    def test_latents_keep_existing_metrics(self):
        latent = np.ones((2, 128), dtype=np.float32)
        self.assertEqual(set(compare(latent, latent)), {"exact_match", "snr_db", "max_abs_error"})
