"""Singing synthesis needs one more Python package, which is fetched when it is first used. The models
and uv are stand-ins.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_singing_service.py"
"""

import json
import os
import subprocess
import sys
import unittest

from tests.assistant_service import BINARY, ServiceTest
from tests.test_runtime_install import FAKE_UV

# The environment of the app: it has every package but pypinyin, until uv brings it.
PYTHON = """#!/bin/sh
case "$*" in *find_spec*) test -e "$FIXTURE_ROOT/pypinyin" ;; esac
"""
UV = f"""#!{sys.executable}
import os, pathlib, sys
if sys.argv[1] == "pip":
    root = pathlib.Path(os.environ["FIXTURE_ROOT"])
    if (root / "offline").exists():
        sys.exit("error: Failed to fetch pypinyin")
    (root / "pypinyin").touch()
    sys.exit(0)
"""


@unittest.skipUnless(BINARY.is_file() and os.name == "posix", "cargo build --locked first")
class SingingServiceTest(ServiceTest):
    def setUp(self):
        self.prepare(ACEMUSIC_AUDIOCPP_SERVER=sys.executable, ACEMUSIC_DOWNLOAD_SOURCE="official")
        gpu = self.root / "nvidia-smi"
        gpu.write_text("#!/bin/sh\necho '0, NVIDIA fixture, 24576, 24576, 580.0'\n")
        uv = self.root / "uv"
        uv.write_text(UV + FAKE_UV, encoding="utf-8")
        for program in (gpu, uv):
            program.chmod(0o755)
        self.env.update(
            PATH=f"{self.root}{os.pathsep}{os.environ['PATH']}", ACEMUSIC_UV=str(uv), FIXTURE_ROOT=str(self.root)
        )
        # Setup prepares its own environment when no other is named.
        own = {key: value for key, value in self.env.items() if key not in ("ACEMUSIC_PYTHON", "PYTHONPATH")}
        done = subprocess.run([str(BINARY), "setup", "--json"], env=own, cwd=self.root, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(json.loads(done.stdout)["python"], "w") as python:
            python.write(PYTHON)
        folder = self.models / "audio.cpp"
        folder.mkdir()
        for name, kind in (("htdemucs", "sep"), ("rosvot", "midi"), ("soulx_singer", "svs")):
            (folder / name).mkdir()
            recipe = {"kind": kind, "family": name, "backend": "cpu", "path": name}
            (folder / f"{name}.json").write_text(json.dumps(recipe))
        self.serve("--models", str(self.models))
        song = self.call("/api/sessions", {"caption": "audible", "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        self.song, self.stems = song, f"/api/sessions/{song}/stems"
        self.assertNotIn("error", self.call(self.stems, {}))
        self.wait(lambda: self.call(self.stems)["status"] == "complete")

    def sing(self):
        voice = {"song": self.song, "track": "vocals", "lyrics": "la"}
        reply = self.call(f"{self.stems}/vocals/sing", {"lyrics": "la", "reference": voice})
        self.assertNotIn("error", reply)
        return self.wait(lambda: None if (job := self.call(self.stems)["job"])["status"] == "running" else job)

    def test_a_first_time_without_a_network_is_made_up_for(self):
        offline = self.root / "offline"
        offline.touch()
        self.assertEqual(self.sing()["status"], "failed")
        self.assertFalse((self.root / "pypinyin").exists())
        offline.unlink()
        self.assertEqual(self.sing()["status"], "complete")
        self.assertTrue((self.root / "pypinyin").exists(), "the package is still missing")


if __name__ == "__main__":
    unittest.main()
