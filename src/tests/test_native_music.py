"""Cross-platform checks for the native adapters. No Metal runtime or models needed."""

from pathlib import Path
from threading import current_thread
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from acemusic.backend import step15
from acemusic.backend.whole_song import MetalOwner
from acemusic.engine import Executor


class NativeMusicTests(unittest.TestCase):
    def test_load_resume_and_close_share_the_metal_thread(self):
        calls = []

        class Adapter:
            staged = False

            def __init__(self):
                calls.append(current_thread())

            def run(self, session):
                calls.append(current_thread())
                if session == "pause":
                    raise InterruptedError

            def close(self):
                calls.append(current_thread())

        owner = MetalOwner(Adapter)
        try:
            with self.assertRaises(InterruptedError):
                owner.run("pause")
            owner.run("resume")
        finally:
            owner.close()
        self.assertEqual(len(calls), 4)
        self.assertEqual(len(set(calls)), 1)
        self.assertFalse(calls[0].is_alive())

    def test_native_lm_delivers_only_the_generated_ids(self):
        args = SimpleNamespace(backend="mlx", seed=13)
        model = Mock()
        model.sample.return_value = iter([102, 101])
        stream = Mock()
        allowed = range(100, 104)
        result = step15.sample(args, [5, 9], allowed, 2, model=model, streamer=stream)
        self.assertEqual(result, [102, 101])
        self.assertEqual([call.args[0] for call in stream.put_tokens.call_args_list], [[102], [101]])
        stream.end.assert_called_once()
        model.sample.assert_called_once_with([5, 9], allowed, 2, 13, step15.LM_SAMPLING, None)

    def test_bootstrap_reports_native_precision(self):
        from tempfile import TemporaryDirectory

        with TemporaryDirectory() as directory:
            args = SimpleNamespace(
                fixed_window=True, out=Path(directory), step_lm="4B", step_dit="xl-sft", backend="mlx", bits=8
            )
            executor = Executor(args, Mock())
            with (
                patch("acemusic.backend.step15.pipeline.StepPipeline") as factory,
                patch.object(executor, "report_hardware"),
            ):
                factory.return_value.staged = False
                executor.bootstrap()
                try:
                    info = executor.capabilities()
                    self.assertEqual(info["lm_backend"], "mlx")
                    self.assertEqual(info["audio_backend"], "mlx")
                    self.assertEqual(info["lm_precision"], "8-bit")
                    self.assertTrue(info["streaming"])
                finally:
                    executor.close()


class ReferenceSamplingTest(unittest.TestCase):
    def test_step10_only_guides_the_middle_half(self):
        from acemusic.backend.step10.pipeline import GUIDANCE, guidance_active

        self.assertEqual(GUIDANCE, 15)
        self.assertEqual([i for i in range(60) if guidance_active(i, 60)], list(range(15, 45)))

    def test_turbo_haar_on_even_and_odd_windows(self):
        import numpy as np
        from acemusic.backend.step15.audio import turbo_correction

        # Compute the Haar transform separately, including the odd tail.
        for frames in (25, 50):
            rng = np.random.default_rng(frames)
            state, delta = rng.standard_normal((2, 1, frames, 4))
            data = np.pad(delta, ((0, 0), (0, frames % 2), (0, 0)))
            low = (data[:, ::2] + data[:, 1::2]) / np.sqrt(2) * (0.05 * 0.75)
            high = (data[:, ::2] - data[:, 1::2]) / np.sqrt(2) * (0.02 * 0.25)
            correction = np.stack([low + high, low - high], axis=2).reshape(data.shape) / np.sqrt(2)
            np.testing.assert_allclose(turbo_correction(state, delta, 0.75), state + correction[:, :frames])

    def test_turbo_removes_velocity_hook_on_cancel_and_sft_skips_it(self):
        from acemusic.backend.step15.audio import run_diffusion

        pipe = Mock(side_effect=InterruptedError)
        for turbo in (True, False):
            pipe.reset_mock()
            with self.assertRaises(InterruptedError):
                run_diffusion(pipe, step15.sampling_params(turbo), None)
            register = pipe.transformer.register_forward_hook
            self.assertEqual(register.call_count, int(turbo))
            self.assertEqual(register.return_value.remove.call_count, int(turbo))
