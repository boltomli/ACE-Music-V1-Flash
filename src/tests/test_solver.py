"""Check the DiT flow integrator."""

from importlib.util import find_spec
import unittest

from acemusic.solver import ab3, ab_weights, evaluations, midpoint


class SolverTests(unittest.TestCase):
    def test_midpoint_integrates_linear_time_on_shifted_grid(self):
        times = []
        grid = [3 * u / (1 + 2 * u) for u in (1 - k / 16 for k in range(17))]

        def velocity(state, time, index, middle):
            times.append(time)
            return 2 * time + 1

        result = midpoint(0, grid, velocity, lambda state, value, h: state - value * h)
        self.assertAlmostEqual(result, -2)
        self.assertEqual(len(times), evaluations("midpoint", 16))
        self.assertEqual(len(times), 32)
        for i, (a, b) in enumerate(zip(grid, grid[1:])):
            self.assertAlmostEqual(times[2 * i + 1], (a + b) / 2)

    @unittest.skipUnless(find_spec("torch"), "PyTorch is optional")
    def test_midpoint_torch_matches_reference_on_state_dependent_velocity(self):
        import torch
        from acemusic.backend.pytorch.dit_sampling import flow_sample, euler_times

        noise = torch.tensor([[0.25, 1.5]])
        times = euler_times(16, 3.0).tolist()
        expected = midpoint(noise, times, lambda state, t, *_: state * t + 1, lambda state, v, h: state - v * h)

        def predict(x0, eps, t):
            return ((1 - t) * x0 + t * eps) * t + 1

        actual = flow_sample("midpoint", predict, noise, 32, 3.0)
        torch.testing.assert_close(actual, expected, rtol=1e-6, atol=1e-6)

    def test_uniform_ab3_coefficients(self):
        for actual, wanted in zip(ab_weights([0.5, 0.6, 0.7], 0.5, 0.4), [23 / 12, -16 / 12, 5 / 12], strict=True):
            self.assertAlmostEqual(actual, wanted)

    def test_shifted_grid_uses_sixteen_calls(self):
        calls = []
        grid = [3 * u / (1 + 2 * u) for u in (1 - k / 15 for k in range(16))]

        def velocity(_state, time, index, midpoint):
            calls.append((time, index, midpoint))
            return 2 * time + 1

        result = ab3(0, grid, velocity, lambda state, value, h: state - value * h)
        self.assertAlmostEqual(result, -2)
        self.assertEqual(len(calls), 16)
        self.assertEqual(sum(midpoint for _, _, midpoint in calls), 1)
