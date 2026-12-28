"""Regression for disabling MLX proposals when the other stage still needs DSpark."""

import importlib.util
import unittest
from unittest.mock import Mock, patch


@unittest.skipUnless(importlib.util.find_spec("mlx_dspark"), "requires the MLX runtime")
class MlxDraftControls(unittest.TestCase):
    def test_zero_cap_sends_no_drafter_to_sampler(self):
        from acemusic.backend.mlx import batch_round
        from acemusic.backend.mlx.lm_runtime import LoopLMRuntime

        # A plain request must retain the music head, sampling recipe and resume history.
        runtime = Mock()
        result = object()
        with patch.object(batch_round, "batch_speculate", return_value=([result], 0.0)) as sample:
            actual = LoopLMRuntime.generate_one(
                runtime, "music", [2, 3], 8, 11, {"music": ((0.8, 30, 0.9), (1.2, 50))},
                0, history=[3],
            )
        self.assertIs(actual, result)
        self.assertIsNone(sample.call_args.args[2])
        self.assertIs(sample.call_args.kwargs["stage"], runtime.music_vocabulary.return_value)
        self.assertEqual(sample.call_args.kwargs["prior_history"], [[3]])
