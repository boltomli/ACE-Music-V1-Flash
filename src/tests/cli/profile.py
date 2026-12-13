"""Exercise the same benchmark through HTTP and the CLI, using isolated ports and outputs.

Run with the inference Python. ACEMUSIC_REAL_PROFILE=1 measures the first INT4 streaming
configuration, 2 or 4 continues through that AR level. The report stays in outputs/profile-validation/.
"""

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
BINARY = ROOT / "target/debug/acemusic"


def worker(kind):
    """Small deterministic model workers; the real pipeline still renders and exports PCM."""
    import numpy as np

    def send(data):
        print(json.dumps(data), flush=True)

    if kind == "lm":
        send(dict(event="ready", backend="fixture", weight_precision="fixture", max_batch=4))
    else:
        send(dict(ready="audio", backend="fixture", device="cpu"))
    for line in sys.stdin:
        request = json.loads(line)
        if kind == "lm":
            group = request.get("group", [request])
            for index, job in enumerate(group):
                tag = {"job": index} if "group" in request else {}
                opts = job["options"]
                large_warmup = opts["seed"] == 831001 and opts["duration"] > 50
                frames = 1280 if large_warmup else 8
                state = dict(stage="music", music_tokens=[], ids=[], condition={"duration_seconds": frames / 25})
                send(dict(event="checkpoint", state=state, **tag))
                send(dict(event="metadata", condition=state["condition"], **tag))
                for stage in ("plan", "abc", "music"):
                    start = time.perf_counter()
                    time.sleep(0.003)
                    end = time.perf_counter()
                    send(
                        dict(
                            event="stage_end",
                            stage=stage,
                            tokens=8,
                            seconds=end - start,
                            reason="stop",
                            started_at=start,
                            ended_at=end,
                            first_output_at=start,
                            first_output_tokens=1,
                            **tag,
                        )
                    )
                send(dict(event="delta", stage="music", ids=[1] * frames, music_tokens=[1] * frames, **tag))
                send(dict(event="result", status="complete", **tag))
            if "group" in request:
                send(dict(event="group_end"))
        elif "prefetch_condition" in request:
            # The fixture has no text encoder weights to read ahead.
            send(dict(result={"prefetch": False}))
        elif "prepare_condition" in request:
            send(dict(result=dict(seconds=0.001, finished_at=time.perf_counter())))
        elif "music_tokens" in request:
            np.save(request["out"], np.zeros((len(request["music_tokens"]), 128), dtype=np.float32))
            send(dict(result={"seconds": 0.001}))
        else:
            length = len(np.load(request["latent"])) * 1920
            start = request.get("pcm_start", 0)
            np.save(request["out"], np.zeros((length - start, 2), dtype=np.float32))
            send(dict(result=dict(seconds=0.001, pcm_start=start, codec_tail=0)))


class ProfileTest(unittest.TestCase):
    def start(self, real=False, cold=True):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        self.host = f"http://127.0.0.1:{port}"
        self.env = dict(
            os.environ,
            ACEMUSIC_PYTHON=sys.executable,
            ACEMUSIC_HOST=self.host,
            ACEMUSIC_DEFER_MODELS=str(int(cold)),
            XDG_CONFIG_HOME=str(root / "config"),
            PYTHONPATH=str(ROOT),
            NO_PROXY="127.0.0.1",
            no_proxy="127.0.0.1",
        )
        self.out = ROOT / "outputs/profile-validation" / str(time.time_ns()) if real else root / "audio"
        self.out.mkdir(parents=True)
        args = [str(BINARY), "serve", "--port", str(port), "--out", str(self.out)]
        if not real:
            commands = root / "workers.json"
            commands.write_text(
                json.dumps({k: [sys.executable, str(Path(__file__).resolve()), k] for k in ("lm", "audio")})
            )
            args.extend(["--commands", str(commands)])
        self.log = (self.out / "service.log").open("wb")
        self.addCleanup(self.log.close)
        self.service = subprocess.Popen(args, cwd=ROOT, env=self.env, stdout=self.log, stderr=self.log)
        self.addCleanup(self.close)
        self.wait(lambda: self.api("/api/info")["readiness"] in ("cold", "ready"))

    def api(self, path, data=None):
        payload = None if data is None else json.dumps(data).encode()
        req = urllib.request.Request(self.host + path, data=payload, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10) as response:
            return json.load(response)

    def wait(self, check, timeout=45):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                value = check()
            except OSError:
                value = None
            if value:
                return value
            self.assertIsNone(self.service.poll(), "Test service exited")
            time.sleep(0.15)
        self.fail("Timed out waiting for the benchmark; see " + str(self.out / "service.log"))

    def close(self):
        if self.service.poll() is None:
            try:
                self.api("/api/shutdown", {})
            except OSError:
                self.service.terminate()
            self.service.wait(timeout=45)

    def cli(self, *args):
        return json.loads(
            subprocess.check_output([BINARY, "profile", *args, "--json", "--quiet"], cwd=ROOT, env=self.env, timeout=90)
        )

    def test_custom_selection_reaches_workers(self):
        self.start()
        catalog = self.api("/api/profile/options")
        self.assertEqual(catalog["defaults"], ["01", "03", "07", "10"])
        device = catalog["devices"][0]
        selected = dict(
            device=device["id"], samples=["02", "09"], bits=device["bits"], modes=["whole"], concurrency=[2]
        )
        with self.assertRaises(urllib.error.HTTPError):
            self.api("/api/profile", {"selection": dict(selected, samples=[])})
        self.api("/api/profile", {"selection": selected})
        report = self.cli()
        self.assertEqual(report["completed_samples"], 2)
        self.assertEqual(report["profile_mode"], "custom")
        self.assertEqual(len(report["rows"]), 1)
        row = report["rows"][0]
        self.assertEqual((row["mode"], row["groups"]), ("whole", [2]))
        self.assertEqual([s["id"] for s in row["samples"]], ["02", "09"])

    def test_cli_custom_selection(self):
        self.start()
        report = self.cli("--samples", "03,10", "--mode", "whole", "--concurrency", "2")
        self.assertEqual(report["completed_samples"], 2)
        self.assertEqual(report["rows"][0]["groups"], [2])

    def test_default_only_generates_four_songs(self):
        self.start()
        report = self.cli()
        self.assertEqual(report["profile_mode"], "quick")
        self.assertEqual(report["completed_samples"], 4)
        self.assertEqual(len(report["rows"]), 1)
        self.assertEqual(report["rows"][0]["groups"], [1, 1, 1, 1])
        # The CLI switch must reach the worker, too.
        comparison = self.cli("--full")
        self.assertEqual(comparison["profile_mode"], "full")
        self.assertEqual(comparison["completed_samples"], 24)

    def test_shared_report_and_real_groups(self):
        self.start(cold=False)
        run = self.api("/api/profile", {"full": True})
        self.assertTrue(run["created"])
        self.assertEqual(self.api("/api/profile", {}), {"id": run["id"], "created": False})
        with self.assertRaises(urllib.error.HTTPError):
            self.api("/api/sessions", {"caption": "busy"})
        report = self.cli()  # Attach through the other client, including its polling loop.
        self.assertEqual(report["id"], run["id"])
        self.assertEqual(report["status"], "complete", report.get("error"))
        self.assertEqual(self.api("/api/info")["readiness"], "ready")
        self.assertEqual(report["total_samples"], 24)
        for row in report["rows"]:
            self.assertEqual(row["status"], "ok", row.get("reason"))
            self.assertEqual([s["id"] for s in row["samples"]], ["01", "03", "07", "10"])
            self.assertEqual(row["summary"]["succeeded"], 4)
            self.assertGreater(row["summary"]["stages"]["music"]["tok_s"], 0)
            self.assertEqual(sum(row["groups"]), 4)
        self.assertEqual(report["rows"][2]["groups"], [4])
        self.assertEqual(report, self.cli("--show", run["id"]))
        compared = self.cli("--show", run["id"], "--compare", run["id"])
        self.assertTrue(compared["comparison"]["compatible"])
        self.assertEqual([r["delta_realtime_percent"] for r in compared["rows"]], [0.0] * 6)
        for row in compared["rows"]:
            self.assertEqual(row["delta_stage_tok_s"], dict.fromkeys(("plan", "abc", "music"), 0.0))
            for field in ("worker_rss_mib", "device_used_mib"):
                expected = 0.0 if row["memory"][field] is not None else None
                self.assertEqual(row["delta_" + field], expected)
        self.assertEqual(self.cli("--list")[0]["id"], run["id"])
        self.assertEqual(report, json.loads(Path(report["report_path"]).read_text()))
        # The report keeps the launch it measured, as GET /api/launch describes it.
        self.assertEqual(report["launch"], self.api("/api/launch"))
        self.assertNotIn("launch", self.api("/api/profile?compact=1&id=" + run["id"]))
        saved_json = self.out / "saved.json"
        self.cli("--show", run["id"], "--save", str(saved_json))
        self.assertEqual(json.loads(saved_json.read_text(encoding="utf-8")), report)
        self.assertEqual(report["suite"]["name"], "Reference songs (4)")
        self.assertEqual(report["rows"][0]["statistics"]["ar_stages"]["music"]["tokens"]["n"], 4)
        saved = Path(report["markdown_path"]).read_bytes()
        with urllib.request.urlopen(self.host + "/api/profile/report.md?id=" + run["id"]) as response:
            self.assertEqual(response.read(), saved)
        export = self.out / "export.md"
        self.cli("--show", run["id"], "-o", str(export))
        self.assertEqual(export.read_bytes(), saved)
        self.assertIn("各配置逐首记录", saved.decode())
        self.assertEqual(self.cli("--show", "reference"), self.api("/api/profile?id=reference"))
        self.assertEqual(self.api("/api/sessions")["sessions"], [])

    @unittest.skipUnless(os.environ.get("ACEMUSIC_REAL_PROFILE"), "opt-in local hardware run")
    def test_int4_streaming_on_device(self):
        self.start(real=True)
        run = self.api("/api/profile", {"full": True})
        target = (1, 2, 4).index(int(os.environ["ACEMUSIC_REAL_PROFILE"]))

        def measured_group():
            state = self.api("/api/profile?compact=1")
            if state["rows"] and state["rows"][target]["status"] not in ("pending", "running"):
                return state["rows"][target]
            self.assertEqual(state["status"], "running", state.get("error"))
            return None

        row = self.wait(measured_group, timeout=1800)
        self.api("/api/profile/stop", {"id": run["id"]})
        self.wait(lambda: self.api("/api/profile?compact=1")["status"] != "running", timeout=180)
        self.assertEqual(row["status"], "ok", row.get("reason"))
        report = self.cli("--show", run["id"])
        for measured in report["rows"][: target + 1]:
            self.assertEqual(measured["summary"]["succeeded"], 4)
            for stage in ("plan", "abc", "music"):
                self.assertGreater(measured["summary"]["stages"][stage]["tok_s"], 0)
        print(report["report_path"], flush=True)


if __name__ == "__main__":
    if sys.argv[-1] in ("lm", "audio"):
        worker(sys.argv[-1])
    else:
        unittest.main(verbosity=2)
