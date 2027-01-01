"""The reason of a failed model process, read from its log (acemusic/host/failure.py)."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest

from acemusic.host.failure import cause, cause_in, told
from acemusic.pipeline import Pipeline
from acemusic.process import Worker

CORE = "(EngineCore pid=94640) ERROR 12-18 07:22:11 [core.py:1586] "
# As vLLM writes it: the traceback of its engine, then what its client makes of that.
DRAFTER = f"""\
(EngineCore pid=94640) INFO 12-18 07:21:02 [base_loader.py:82] Initializing model took 5.085386 seconds
{CORE}EngineCore encountered a fatal error.
{CORE}Traceback (most recent call last):
{CORE}  File "rejection_sampler_utils.py", line 1196, in rejection_sample
{CORE}  File "jit.py", line 779, in run
{CORE}RuntimeError: Triton Error [CUDA]: unspecified launch failure
(MainProcess pid=101052) ERROR 12-18 07:22:11 [async_llm.py:943] vllm.v1.engine.exceptions.EngineDeadError: EngineCore encountered an issue. See stack trace (above) for the root cause.
torch.AcceleratorError: CUDA error: unspecified launch failure
"""


class CauseTest(unittest.TestCase):
    def test_the_first_error_counts_not_what_follows_from_it(self):
        self.assertEqual(cause(DRAFTER), "RuntimeError: Triton Error [CUDA]: unspecified launch failure")

    def test_the_last_error_of_a_chain_says_what_was_being_done(self):
        text = (
            "Traceback (most recent call last):\nFileNotFoundError: tcc.exe\n\n"
            "During handling of the above exception, another exception occurred:\n\n"
            "Traceback (most recent call last):\nRuntimeError: Failed to find C compiler. Please specify via CC\n"
            "RuntimeError: Engine core initialization failed. See root cause above. Failed core proc(s): {'EngineCore': 1}\n"
        )
        self.assertEqual(cause(text), "RuntimeError: Failed to find C compiler. Please specify via CC")

    def test_memory_that_ran_out_is_the_reason_for_the_rest(self):
        text = (
            f"{CORE}torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB.\n"
            f"{CORE}AttributeError: 'Model' object has no attribute 'cache'\n"
        )
        self.assertEqual(cause(text), "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB.")

    def test_a_program_that_breaks_without_an_exception(self):
        for text, expected in (
            # Behind a progress bar, which ends without a new line.
            ("Loading weights:  60%|██████    | 240/398 [00:19<00:19,  8.23it/s]\r"
             "Loading weights:  61%|██████    | 242/398 [00:20<00:23,  6.56it/s]memory allocation of 49807360 bytes failed\n"
             "note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace\n",
             "memory allocation of 49807360 bytes failed"),
            ("Windows fatal exception: access violation\n\nCurrent thread 0x00\n", "Windows fatal exception: access violation"),
            ("terminate called after throwing an instance of 'std::bad_alloc'\n  what():  std::bad_alloc\n", "std::bad_alloc"),
        ):
            self.assertEqual(cause(text), expected)

    def test_a_message_on_the_next_line_is_taken_along(self):
        text = "pydantic_core.ValidationError: 1 validation error for ModelConfig\n  Value error, no config.json here\n"
        self.assertIn("Value error, no config.json here", cause(text))

    def test_nothing_is_made_up(self):
        for text in ("", "Loading weights: 100%|██████| 398/398 [00:20<00:00, 19.1it/s]\n", "INFO 12-18 07:21:02 [a.py:1] ready\n",
                     "RuntimeError: Engine core initialization failed. See root cause above.\n"):
            self.assertIsNone(cause(text))
        self.assertIsNone(cause_in("/nonexistent/lm.log"))
        self.assertLessEqual(len(cause("ValueError: " + "x" * 5000)), 400)

    def test_an_error_is_told_with_its_name_when_the_message_says_little(self):
        self.assertEqual(told(KeyError("mamba")), "KeyError: 'mamba'")
        self.assertEqual(told(RuntimeError("CUDA out of memory")), "CUDA out of memory")
        self.assertEqual(told(RuntimeError()), "RuntimeError")


class WorkerTest(unittest.TestCase):
    def test_a_worker_that_ends_tells_why_and_only_of_itself(self):
        with TemporaryDirectory() as folder:
            log = Path(folder) / "lm.log"
            log.write_text("torch.OutOfMemoryError: CUDA out of memory, last week\n")
            program = "import sys; sys.stderr.write('ValueError: no config.json here\\n'); sys.exit(1)"
            worker = Worker([sys.executable, "-c", program], log, quiet=True)
            self.addCleanup(worker.detach)
            with self.assertRaisesRegex(RuntimeError, r"worker exited: 1: ValueError: no config.json here \(see .*lm.log\)"):
                worker.read()
            pipeline = SimpleNamespace(workers={"lm": worker})
            # What the warm-up song says is only that the worker ended.
            self.assertEqual(Pipeline.why(pipeline, RuntimeError("model worker exited: 1")), "ValueError: no config.json here")
            self.assertEqual(Pipeline.why(pipeline, RuntimeError("wrong shape")), "wrong shape")


if __name__ == "__main__":
    unittest.main()
