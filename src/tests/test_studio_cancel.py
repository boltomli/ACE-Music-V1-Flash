"""Cancelling a Studio task stops its audio.cpp server mid-chunk. No models.

The real executor process runs with a fake audiocpp_server whose task never ends, as a
DeFormer window on a slow machine would. A cancel must be read while the task runs, kill
that server at once and leave nothing behind.
"""
import json
import os
from pathlib import Path
import select
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import textwrap
import time
import unittest

import numpy as np

ROOT = Path(__file__).resolve().parents[2]

FAKE_SERVER = textwrap.dedent(
    """
    import json, os, socket, sys, time
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from socketserver import ThreadingMixIn, UnixStreamServer

    config = json.loads(open(sys.argv[sys.argv.index("--config") + 1]).read())
    marker = os.environ["FAKE_MARKER"]

    class Handler(BaseHTTPRequestHandler):
        def address_string(self):
            return "local"

        def log_message(self, *args):
            pass

        def reply(self, status, body):
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path.startswith("/v1/models"):
                model = {"id": "output", "family": config["models"][0]["family"], "params": []}
                self.reply(200, {"data": [model]})
            elif self.path == "/v1/tasks/progress":
                self.reply(200, {"object": "list", "data": [{"model": "output", "stage": "separate", "done": 1, "total": 73}]})
            else:
                self.reply(404, {})

        def do_POST(self):
            self.rfile.read(int(self.headers["Content-Length"]))
            with open(marker, "w") as handle:
                handle.write(str(os.getpid()))
            time.sleep(600)  # One window that does not finish in this test.

    class Unix(ThreadingMixIn, UnixStreamServer):
        daemon_threads = True

        def get_request(self):
            request, _ = super().get_request()
            return request, ("local", 0)

    class Tcp(ThreadingMixIn, HTTPServer):
        daemon_threads = True

    host = config["host"]
    server = Unix(host[5:], Handler) if host.startswith("unix:") else Tcp((host, config["port"]), Handler)
    server.serve_forever()
    """
)


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


@unittest.skipIf(os.name == "nt", "the executor's supervisor handshake differs on Windows")
class StudioCancelTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.song = "a" * 32
        self.other = "b" * 32
        self.folder = self.root / "versions" / self.song
        for folder in (self.folder, self.root / "versions" / self.other):
            folder.mkdir(parents=True)
            np.zeros((48000 * 4, 2), dtype="<f4").tofile(folder / "audio.f32")
        self.server = self.root / "bin" / "audiocpp_server"
        self.server.parent.mkdir()
        self.server.write_text(f"#!{sys.executable}\n{FAKE_SERVER}")
        self.server.chmod(0o755)
        (self.root / "split.gguf").write_bytes(b"")
        self.marker = self.root / "running"
        env = dict(
            os.environ,
            ACEMUSIC_SUPERVISOR_PID=str(os.getpid()),
            ACEMUSIC_DEFER_MODELS="1",
            FAKE_MARKER=str(self.marker),
            PYTHONPATH=str(ROOT),
        )
        self.engine = subprocess.Popen(
            [sys.executable, "-m", "acemusic.engine", "--out", str(self.root)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=env,
            cwd=self.root,
            # Its own process group, so a failed test still stops every server it started.
            start_new_session=True,
        )
        self.addCleanup(self.stop)
        self.replies = {}

    def stop(self):
        try:
            os.killpg(self.engine.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        self.engine.wait()
        for stream in (self.engine.stdin, self.engine.stdout):
            stream.close()

    def send(self, request, op, data=None):
        line = json.dumps({"version": 1, "request": request, "op": op, "data": data or {}})
        self.engine.stdin.write(line.encode() + b"\n")
        self.engine.stdin.flush()

    def task(self, job, song=None):
        recipe = {"family": "htdemucs", "kind": "sep", "mode": "offline", "backend": "cpu", "sample_rate": 44100, "path": str(self.root / "split.gguf")}
        return {"job": job, "id": song or self.song, "samples": 48000 * 4, "folder": "stems-partial",
                "recipe": recipe, "server": str(self.server), "metadata": {}}

    def started(self, request):
        """The process of the fake server, once it works on this task."""
        until = time.monotonic() + 30
        while not self.marker.exists() and time.monotonic() < until:
            time.sleep(0.05)
        if not self.marker.exists():
            self.fail(f"the fake server never received the task: {self.reply(request, within=1)}")
        time.sleep(0.2)
        pid = int(self.marker.read_text())
        self.marker.unlink()
        self.assertTrue(alive(pid))
        return pid

    def reply(self, request, within):
        until = time.monotonic() + within
        while request not in self.replies:
            left = until - time.monotonic()
            if left <= 0 or not select.select([self.engine.stdout], [], [], left)[0]:
                self.fail(f"no reply to request {request} within {within} s")
            line = self.engine.stdout.readline()
            if not line:
                self.fail("the executor exited")
            message = json.loads(line)
            if "request" in message:
                self.replies[message["request"]] = message
        return self.replies.pop(request)

    def test_cancel_kills_the_server_mid_chunk_and_leaves_nothing(self):
        self.send(1, "separate", self.task("one"))
        pid = self.started(1)

        asked = time.monotonic()
        self.send(2, "separate_cancel", {"job": "one"})
        self.assertEqual(self.reply(2, within=2)["result"], {"cancelled": True}, "a cancel is read while the task runs")
        failed = self.reply(1, within=5)
        self.assertIn("error", failed, "the cancelled separation does not return stems")
        self.assertLess(time.monotonic() - asked, 3, "the task ends within seconds of the cancel")
        self.assertFalse(alive(pid), "no model process is left behind")
        self.assertFalse((self.folder / "progress.json").exists())
        self.assertFalse((self.folder / "stems-partial").exists())

        # The next task runs normally: the cancel does not stick.
        self.send(3, "separate", self.task("two"))
        second = self.started(3)

        # Quitting stops a running task's server too, without waiting for it, and begins none that waits.
        self.send(4, "separate", self.task("three", self.other))
        quitting = time.monotonic()
        self.send(0, "shutdown")
        self.engine.wait(timeout=10)
        self.assertLess(time.monotonic() - quitting, 5)
        self.assertFalse(alive(second), "quitting leaves no model process")
        self.assertFalse(self.marker.exists(), "a task that waited is not begun")

    def test_a_cancel_stops_the_song_it_names(self):
        self.send(1, "separate", self.task("first"))
        running = self.started(1)
        self.send(2, "separate", self.task("waits", self.other))
        self.send(3, "separate_cancel", {"job": "waits"})
        self.assertEqual(self.reply(3, within=2)["result"], {"cancelled": False})
        time.sleep(0.5)
        self.assertTrue(alive(running), "the other song goes on")
        self.assertNotIn(1, self.replies)
        # The one that waited is not begun when its turn comes.
        self.send(4, "separate_cancel", {"job": "first"})
        self.assertIn("error", self.reply(1, within=5))
        self.assertIn("error", self.reply(2, within=5))
        self.assertFalse(self.marker.exists())
        # Its next separation is another task.
        self.send(5, "separate", self.task("again", self.other))
        self.assertTrue(alive(self.started(5)))

    def test_a_cancel_between_pieces_starts_no_new_server(self):
        from threading import Event, Lock
        from unittest.mock import Mock
        from acemusic.engine import Executor

        engine = object.__new__(Executor)
        engine.separation_lock, engine.shutting_down, engine.unwanted = Lock(), Event(), set()
        engine.working = engine.separation_server = engine.voice = None
        first = Mock()
        with self.assertRaisesRegex(RuntimeError, "Cancelled"), engine.tool("job"):
            engine.remember_tool(first)
            self.assertIs(engine.separation_server, first)
            engine.separation_server = None  # The first piece finished.
            self.assertFalse(engine.cancel_tool("job"))
            engine.remember_tool(Mock())
        first.interrupt.assert_not_called()
        self.assertEqual((engine.working, engine.unwanted), (None, set()))


if __name__ == "__main__":
    unittest.main()
