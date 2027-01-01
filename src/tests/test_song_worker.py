"""The worker of YuE2 and ACE-Step 1.5 as a real process with Flash's protocol; only vLLM is missing."""

import sys
import tempfile
import textwrap
from threading import Thread
import time
import unittest
from pathlib import Path

from acemusic.backend.song_worker import Sampling, SongWorker

ROOT = Path(__file__).resolve().parents[2]
# Writes prompt[0], prompt[0] + 1 and so on, so that a token tells which job it belongs to.
MODEL = """
    import sys, time, types
    from pathlib import Path
    sys.path.insert(0, {root!r})
    from acemusic.lm.stages import LMStages, Paused, serve
    class Model(LMStages):
        weight_precision, dead, asleep = "BF16", False, False
        def run(self, job, emit):
            if "sleep" in job:
                if job["sleep"] is False and {broken_sleep}:
                    raise RuntimeError("out of memory")
                self.asleep = job["sleep"]
                return dict(reason="stop")
            key, cancel = self.controls.register(job, touch=False)
            try:
                for n in range(job["sampling"]["max_tokens"]):
                    if cancel.exists():
                        return dict(reason="cancelled")
                    if job["prompt"] == [666]:
                        self.dead = True
                        print("torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB.", file=sys.stderr, flush=True)
                        raise RuntimeError("EngineCore encountered an issue. See stack trace (above) for the root cause.")
                    emit("delta", ids=[job["prompt"][0] + n])
                    time.sleep(.002)
                return dict(reason="stop")
            finally:
                self.controls.release(key)
    if {fails}:
        raise SystemExit("torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB.")
    serve(Model, Path("."), backend="vllm")
"""


class SongWorkerTest(unittest.TestCase):
    def worker(self, *, fails=False, broken_sleep=False):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        script = Path(folder.name, "worker.py")
        script.write_text(textwrap.dedent(MODEL).format(root=str(ROOT), fails=fails, broken_sleep=broken_sleep))
        worker = SongWorker([sys.executable, str(script)], Path(folder.name, "logs", "lm.log"))
        self.addCleanup(worker.close)
        return worker

    def test_a_song_comes_in_order_and_the_same_process_writes_the_next(self):
        worker, seen = self.worker(), []
        worker.start()
        process = worker.process
        self.assertEqual(worker.write([1000], Sampling(range(9999), 50, 1), seen.extend), list(range(1000, 1050)))
        self.assertEqual(seen, list(range(1000, 1050)))
        self.assertEqual(worker.write([5000], Sampling(range(9999), 3, 1)), [5000, 5001, 5002])
        self.assertIs(worker.process, process)

    def test_no_token_of_an_abandoned_song_reaches_the_next(self):
        class Stuck(Exception):
            pass

        def abandon(error):
            seen = []

            def listen(ids):
                seen.extend(ids)
                if error is Stuck and len(seen) >= 20:
                    raise Stuck

            stop = lambda: error is InterruptedError and len(seen) >= 20  # noqa: E731
            with self.assertRaises(error):
                worker.write([1000], Sampling(range(9999), 100_000, 1), listen, stop)

        worker = self.worker()
        worker.start()
        for error in (Stuck, InterruptedError):
            with self.subTest(error=error):
                abandon(error)
                began = time.monotonic()
                self.assertEqual(worker.write([5000], Sampling(range(9999), 3, 1)), [5000, 5001, 5002])
                self.assertLess(time.monotonic() - began, 5)

    def test_a_song_cancelled_before_it_begins_costs_no_time(self):
        worker = self.worker()
        worker.start()
        for _ in range(5):
            # The message can reach the process before the job is registered there.
            began = time.monotonic()
            with self.assertRaises(InterruptedError):
                worker.write([1000], Sampling(range(9999), 100_000, 1), cancelled=lambda: True)
            self.assertLess(time.monotonic() - began, 5)
        self.assertEqual(worker.write([5000], Sampling(range(9999), 3, 1)), [5000, 5001, 5002])

    def test_a_dead_engine_ends_its_process_and_the_next_start_replaces_it(self):
        worker = self.worker()
        worker.start()
        process = worker.process.process
        # The person reads why it ended, not only that it did.
        with self.assertRaisesRegex(RuntimeError, "CUDA out of memory"):
            worker.write([666], Sampling(range(9999), 3, 1))
        self.assertFalse(worker.running)
        self.assertIsNotNone(process.poll())
        worker.start()
        self.assertEqual(worker.write([7], Sampling(range(9999), 2, 1)), [7, 8])

    def test_a_process_closed_or_killed_during_a_song_ends_the_song(self):
        for end in (lambda worker: worker.close(), lambda worker: worker.process.process.kill()):
            worker, seen = self.worker(), []
            worker.start()

            def cut(ids, worker=worker, seen=seen, end=end):
                seen.extend(ids)
                if len(seen) == 20:
                    Thread(target=end, args=(worker,)).start()

            with self.subTest(end=end), self.assertRaises((RuntimeError, ValueError, OSError)):
                worker.write([1000], Sampling(range(9999), 100_000, 1), cut)
            self.assertFalse(worker.running)

    def test_a_process_that_does_not_start_says_why_and_leaves_nothing(self):
        worker = self.worker(fails=True)
        # The bare line of the log, by which the page finds what stands before it there.
        with self.assertRaisesRegex(RuntimeError, r"^(torch\.OutOfMemoryError: )?CUDA out of memory"):
            worker.start()
        self.assertIsNone(worker.process)

    def test_it_sleeps_once_and_a_failed_wake_up_is_an_error(self):
        worker = self.worker()
        worker.start()
        worker.sleep(True)
        worker.sleep(True)
        self.assertTrue(worker.asleep)
        worker.sleep(False)
        self.assertEqual(worker.write([7], Sampling(range(9999), 2, 1)), [7, 8])
        worker = self.worker(broken_sleep=True)
        worker.start()
        worker.sleep(True)
        with self.assertRaisesRegex(RuntimeError, "out of memory"):
            worker.sleep(False)
        self.assertTrue(worker.asleep)

    def test_the_masks_leave_exactly_the_allowed_tokens_and_the_end(self):
        size = 40
        for allowed, end in (
            (range(10, 30), None),  # ACE-Step's codes
            (range(10), 9),  # ACE-Step's plan, which </think> ends
            (range(20, 35), 19),  # YuE2's music
            (range(10), 15),  # YuE2's score
        ):
            job = Sampling(allowed, 1, 1, end=end).job()
            low, high = job["block"] or (0, -1)
            left = {i for i in range(size) if not low <= i <= high and i < job["above"]}
            with self.subTest(allowed=allowed, end=end):
                self.assertEqual(left, set(allowed) | ({end} if end is not None else set()))
        with self.assertRaises(ValueError):
            Sampling(range(10, 20), 1, 1, end=30).job()


if __name__ == "__main__":
    unittest.main()
