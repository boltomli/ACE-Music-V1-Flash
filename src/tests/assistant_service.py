"""What the tests of the assistant and of the models share: a real service in a folder of its own, with
a script in the place of the models (cli/fake_engine.py) and one in the place of pi (fake_pi.mjs).
"""

from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
BINARY = ROOT / "target/debug" / ("acemusic.exe" if os.name == "nt" else "acemusic")
# Python runs this at its start, on every system alike, and it takes the place of the models. Songs
# that are made online have the real engine, which loads none.
ENGINE = f"""import os, runpy, sys
if "--api-model" in sys.orig_argv:
    import acemusic.backend.acemusic_api as online
    online.POLL, online.SILENCE = 0.05, 2
elif "acemusic.engine" in sys.orig_argv:
    sys.argv = sys.orig_argv[sys.orig_argv.index("acemusic.engine"):]
    if os.name == "nt":
        sys.stdin.readline()  # The service greets the program only there.
    runpy.run_path({str(ROOT / "src/tests/cli/fake_engine.py")!r}, run_name="__main__")
    raise SystemExit
"""


class ServiceTest(unittest.TestCase):
    def prepare(self, **more):
        """The folder of a test and what the service finds in its environment."""
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.config = self.root / "config/acemusic"
        self.models = self.root / "models"
        self.heard = self.root / "pi.jsonl"
        for place in (self.root / "engine", self.config, self.models):
            place.mkdir(parents=True)
        (self.root / "engine/sitecustomize.py").write_text(ENGINE, encoding="utf-8")
        with socket.socket() as free:
            free.bind(("127.0.0.1", 0))
            self.port = free.getsockname()[1]
        self.env = dict(
            os.environ,
            PYTHONPATH=os.pathsep.join([str(self.root / "engine"), str(ROOT)]),
            ACEMUSIC_PYTHON=sys.executable,
            ACEMUSIC_RUNTIME_DIR=str(self.root / "runtime"),
            ACEMUSIC_UV=str(self.root / "no-uv"),
            ACEMUSIC_PI=str(ROOT / "src/tests/fake_pi.mjs"),
            FAKE_PI_LOG=str(self.heard),
            XDG_CONFIG_HOME=str(self.root / "config"),
            HOME=str(self.root),
            USERPROFILE=str(self.root),
        )
        self.env.update(more)
        self.log = (self.root / "service.log").open("wb")
        self.addCleanup(self.log.close)

    def serve(self, *more):
        """Start the service, also once more in the same test."""
        self.service = subprocess.Popen(
            [str(BINARY), "serve", "--out", str(self.root / "audio"), "--port", str(self.port), *more],
            env=self.env,
            cwd=self.root,
            stdout=self.log,
            stderr=self.log,
        )
        self.addCleanup(self.end)
        self.wait(self.info)

    def end(self):
        if self.service.poll() is None:
            try:
                self.call("/api/shutdown", {})
            except OSError:
                pass  # It can be gone before its answer is here.
            try:
                self.service.wait(timeout=30)
            except subprocess.TimeoutExpired:
                self.service.kill()
                self.service.wait()

    def stand_in(self, handler):
        """The address of a server of this test."""
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        return f"http://127.0.0.1:{server.server_port}"

    def info(self):
        """How the service is, or nothing while it does not answer."""
        try:
            return self.call("/api/info")
        except OSError:
            self.assertIsNone(self.service.poll(), self.said())
            return None

    def said(self):
        return (self.root / "service.log").read_text(encoding="utf-8", errors="replace")

    def call(self, path, data=None):
        body = None if data is None else json.dumps(data).encode()
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", body, {"Content-Type": "application/json"}
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as reply:
                return json.load(reply)
        except urllib.error.HTTPError as error:
            with error:
                return json.load(error)

    def wait(self, done, seconds=60):
        until = time.monotonic() + seconds
        while not (found := done()):
            self.assertLess(time.monotonic(), until, self.said()[-3000:])
            time.sleep(0.05)
        return found

    def far(self, key="of-nobody", **known):
        """Set up a provider and choose its model, of which this is `known`; its id comes back."""
        # Nobody answers at this address, and the stand-in for pi asks nobody.
        wish = {"name": "Far", "url": "http://127.0.0.1:9/v1", "key": key, "models": [{"id": "team/one", **known}]}
        provider = self.call("/api/language/providers", {"save": wish})["saved"]
        self.assertNotIn("error", self.call("/api/language", {"server": "pi", "model": f"{provider}/team/one"}))
        return provider

    def see(self, talk):
        return self.call(f"/api/assistant?talk={talk}")

    def settled(self, talk):
        return self.wait(lambda: None if (view := self.see(talk))["state"] else view)
