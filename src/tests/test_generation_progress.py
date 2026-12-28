"""Generation counters use the model's clock and respect stream boundaries."""

from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from acemusic.backend.step15.pipeline import LiveMusic
from acemusic.backend.yue2.native import report_codes
from acemusic.engine import Computation
from acemusic.pipeline import report_music


class GenerationProgressTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.events = []
        self.job = Computation(
            Path(folder.name),
            dict(redo=16, streaming=True, duration=None),
            "song",
            "attempt",
            lambda fact: self.events.append(fact["data"]),
        )

    def test_flash_uses_planned_duration_or_actual_first_window(self):
        self.job.state = dict(music_tokens=[1] * 800, condition=dict(duration_seconds=60))
        report_music(self.job)
        self.assertEqual(self.events[-1]["current"], 256)
        self.job.timeline.fixed_window = True
        report_music(self.job)
        self.assertEqual(self.events[-1]["total"], 768)
        self.job.options["streaming"] = False
        report_music(self.job)
        self.assertEqual(self.events[-1]["current"], 800)
        self.assertEqual(self.events[-1]["total"], 1500)
        report_music(self.job, finished=True)
        self.assertEqual(self.events[-1]["total"], 800)

    def test_yue2_auto_stops_at_eos_without_using_the_cap_as_a_prediction(self):
        sampling = SimpleNamespace(max_tokens=9000)
        self.job.options["streaming"] = False
        report_codes(self.job, 520, sampling)
        self.assertIsNone(self.events[-1]["total"])
        report_codes(self.job, 520, sampling, finished=True)
        self.assertEqual(self.events[-1]["total"], 520)

    def test_step_lm_and_shortened_dit_restart_on_each_window(self):
        self.job.state = dict(metadata=dict(duration=60))
        listener = LiveMusic([], range(100), None, self.job)
        listener.put_tokens([7] * 35)
        self.assertEqual(self.events[-1]["total"], 70)
        self.job.options["streaming"] = False
        listener.put_tokens([7] * 35)
        self.assertEqual(self.events[-1]["total"], 300)
        for step in (1, 8, 1):
            self.job.dit_progress(step, 8)
            update = self.events[-1]
            self.assertEqual((update["stage"], update["current"], update["total"]), ("dit", step, 8))
