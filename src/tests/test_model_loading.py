"""Loader events report actual durations and remain outside generation replies."""

from importlib.util import find_spec
from io import StringIO
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from types import SimpleNamespace

from acemusic.backend import worker_commands
from acemusic.host.loading import WarmupTimer, model_load, report_model_loads
from acemusic.process import Worker


class ModelLoading(unittest.TestCase):
    def test_mlx_precision_switch_reaches_resident_and_staged_audio(self):
        from unittest.mock import Mock
        from acemusic.pipeline import Pipeline

        commands = {"lm": ["acemusic.backend.mlx.lm"], "audio": ["acemusic.backend.mlx.worker"]}

        def worker(command, *args, **kwargs):
            bits = int(os.environ["ACEMUSIC_WEIGHT_BITS"])
            return Mock(
                ready={"text_encoder_bits": bits}
                if command == commands["audio"]
                else {"weight_precision": f"{bits}-bit"}
            )

        with (
            TemporaryDirectory() as folder,
            patch.dict(os.environ, ACEMUSIC_WEIGHT_BITS="4"),
            patch("acemusic.pipeline.Worker", side_effect=worker),
        ):
            for staged in (False, True):
                with self.subTest(staged=staged):
                    os.environ["ACEMUSIC_WEIGHT_BITS"] = "4"
                    pipeline = Pipeline(commands, Path(folder), staged=staged)
                    if staged:
                        pipeline.take_stage("audio")
                    previous = pipeline.workers["dit"]
                    pipeline.stop("lm")
                    pipeline.workers["lm"] = pipeline.open_lm(8)
                    previous.close.assert_called_once()
                    self.assertEqual(pipeline.workers["lm"].ready["weight_precision"], "8-bit")
                    if staged:
                        self.assertNotIn("dit", pipeline.workers)
                        pipeline.take_stage("audio")
                    self.assertEqual(pipeline.workers["dit"].ready["text_encoder_bits"], 8)
                    self.assertIs(pipeline.workers["dit"], pipeline.workers["decoder"])
                    pipeline.close()

    def test_duration_is_measured_in_loader(self):
        output = StringIO()
        with patch("acemusic.host.loading.perf_counter", side_effect=[10.0, 11.25]):
            with report_model_loads(output, "mlx"):
                with model_load("DiT", "/models/dit"):
                    pass
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([row["status"] for row in events], ["loading", "loaded"])
        self.assertNotIn("seconds", events[0])
        self.assertEqual(events[1]["seconds"], 1.25)
        self.assertEqual(events[1]["path"], "/models/dit")

    def test_same_events_reach_in_process_executor(self):
        events = []
        with report_model_loads(events.append, "pytorch"), model_load("DiT + decoder", "/models/step15"):
            pass
        self.assertEqual([event["status"] for event in events], ["loading", "loaded"])
        self.assertEqual(events[-1]["backend"], "pytorch")

    def test_failure_is_reported_and_propagated(self):
        output = StringIO()
        with report_model_loads(output, "mlx"):
            with self.assertRaisesRegex(ValueError, "missing weights"):
                with model_load("Audio decoder", "/models/decoder"):
                    raise ValueError("missing weights")
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(events[-1]["status"], "failed")
        self.assertIn("missing weights", events[-1]["error"])
        self.assertGreaterEqual(events[-1]["seconds"], 0)

    def test_warmup_accumulates_requests_and_excludes_disabled_calls(self):
        output = StringIO()
        timer = WarmupTimer(output)
        with patch("acemusic.host.loading.perf_counter", side_effect=[1.0, 3.0, 5.0, 8.0]):
            with timer.measure("dit", True):
                pass
            with timer.measure("dit", False):
                pass
            with timer.measure("dit", True):
                pass
        events = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual([row["status"] for row in events], ["warming", "warmed"] * 2)
        self.assertEqual(events[-1]["seconds"], 5.0)

    def test_audio_protocol_marks_only_warmup_requests(self):
        from acemusic.backend.audio import serve_requests

        output = StringIO()
        requests = [
            dict(prepare_condition="text", _warmup=True),
            dict(latent="fixture", _warmup=True),
            dict(latent="song"),
        ]
        seen = []

        def handle(request):
            seen.append(request)
            return {"seconds": 0.25}

        with patch("sys.stdin", StringIO("\n".join(map(json.dumps, requests)))):
            serve_requests(output, {"ready": "audio"}, handle)
        packets = [json.loads(line) for line in output.getvalue().splitlines()]
        timings = [row for row in packets if row.get("event") == "model_warmup"]
        self.assertEqual([row["component"] for row in timings], ["dit", "dit", "decoder", "decoder"])
        self.assertEqual(len([row for row in packets if "result" in row]), 3)
        self.assertTrue(all("_warmup" not in request for request in seen))

    def test_lm_protocol_reports_shared_warmup_before_result(self):
        from acemusic.lm.stages import serve
        from unittest.mock import Mock

        output = StringIO()
        model = Mock(weight_precision="4-bit", max_batch=1, loop_depth=3)
        model.run.return_value = {"status": "complete"}
        request = dict(_warmup=True)
        with TemporaryDirectory() as folder:
            with (
                patch("sys.stdout", output),
                patch("sys.stderr", StringIO()),
                patch("sys.stdin", StringIO(json.dumps(request))),
            ):
                serve(lambda: model, checkpoint=Path(folder), backend="fixture", apc=False)
        packets = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(packets[-2]["event"], "model_warmup")
        self.assertEqual(packets[-2]["status"], "warmed")
        self.assertEqual(next(p for p in packets if p["event"] == "ready")["loop_depth"], 3)
        self.assertEqual(packets[-1]["event"], "result")
        self.assertNotIn("_warmup", model.run.call_args.args[0])

    def test_worker_drains_loader_events_before_ready(self):
        events = []
        packets = [
            dict(event="model_load", name="DiT", status="loading"),
            dict(event="model_load", name="DiT", status="loaded", seconds=1.25),
            dict(ready="audio", backend="fixture"),
        ]
        program = (
            "import sys; print("
            + repr("\n".join(json.dumps(row) for row in packets))
            + ", flush=True); sys.stdin.read()"
        )
        with TemporaryDirectory() as folder:
            worker = Worker([sys.executable, "-c", program], Path(folder) / "worker.log", on_load=events.append)
            try:
                worker.wait_ready()
                self.assertEqual(worker.ready, packets[-1])
                self.assertEqual(events, packets[:-1])
                # A second readiness check must not replay or consume generation messages.
                worker.wait_ready()
                self.assertEqual(len(events), 2)
            finally:
                worker.close()

    @unittest.skipUnless(find_spec("psutil"), "requires psutil")
    def test_closing_a_worker_ends_the_processes_it_started(self):
        import psutil

        program = """
import json, subprocess, sys

engine = subprocess.Popen([sys.executable, "-c", sys.argv[1]], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
engine.stdout.readline()
print(json.dumps(dict(ready="lm", engine=engine.pid)), flush=True)
sys.stdin.read()
"""

        def stop_if_running(child):
            if child.is_running():
                child.kill()
                child.wait(timeout=5)

        for ignore_term in (False, True):
            engine = "import signal, time; "
            if ignore_term:
                engine += "signal.signal(signal.SIGTERM, signal.SIG_IGN); "
            engine += "print(flush=True); time.sleep(60)"
            with self.subTest(ignore_term=ignore_term), TemporaryDirectory() as folder:
                worker = Worker([sys.executable, "-c", program, engine], Path(folder) / "worker.log", quiet=True)
                try:
                    worker.wait_ready()
                    child = psutil.Process(worker.ready["engine"])
                    self.addCleanup(stop_if_running, child)
                finally:
                    worker.close()
                self.assertEqual(worker.process.returncode, 0)
                self.assertFalse(child.is_running())


class MissingModels(unittest.TestCase):
    def test_an_empty_models_folder_is_named_before_any_worker_starts(self):
        with TemporaryDirectory() as folder:
            args = SimpleNamespace(
                models=Path(folder),
                backend="pytorch",
                lm_backend="vllm",
                target=None,
                drafter=None,
                dit=None,
                decoder=None,
                bits=None,
                ar_python=sys.executable,
                audio_python=sys.executable,
                audio_device=None,
            )
            with self.assertRaises(FileNotFoundError) as caught:
                worker_commands(args)
            message = str(caught.exception)
            for name in ("lm", "dit", "decoder"):
                self.assertIn(str(Path(folder) / name), message)
            self.assertIn("--models", message)


if __name__ == "__main__":
    unittest.main()
