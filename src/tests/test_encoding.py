"""UTF-8 on pipes, redirects and terminals, whatever the machine's code page is."""

import io
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from acemusic.host.encoding import UTF8_ENVIRONMENT, child_environment, utf8_streams
from acemusic.host.tools import tool_path
from acemusic.process import Worker


class Streams(unittest.TestCase):
    def test_a_narrow_code_page_still_writes_every_character(self):
        raw = io.BytesIO()
        stream = io.TextIOWrapper(raw, encoding="gbk", newline="")
        with self.assertRaises(UnicodeEncodeError):
            stream.write("B♭ major")
        utf8_streams(stream)
        stream.write("B♭ major")
        stream.flush()
        self.assertEqual(raw.getvalue().decode("utf-8"), "B♭ major")

    def test_a_stream_without_reconfigure_is_left_alone(self):
        output = io.StringIO()
        utf8_streams(output)
        output.write("B♭ major")
        self.assertEqual(output.getvalue(), "B♭ major")

    def test_the_child_environment_adds_utf8_without_losing_anything(self):
        with patch("sys.platform", "linux"):
            environment = child_environment({"PATH": "/bin", "PYTHONIOENCODING": "gbk"})
        self.assertEqual(environment["PATH"], "/bin")
        for name, value in UTF8_ENVIRONMENT.items():
            self.assertEqual(environment[name], value)

    def test_the_child_environment_drops_tls_key_logging(self):
        # A relative key-log path left by a launcher would be opened in the worker's
        # working directory when vLLM's aiohttp builds an SSL context.
        environment = child_environment({"PATH": "/bin", "SSLKEYLOGFILE": "virtual_file.log"})
        self.assertNotIn("SSLKEYLOGFILE", environment)
        self.assertEqual(environment["PATH"], tool_path("/bin"))
        with patch.dict(os.environ, {"SSLKEYLOGFILE": "virtual_file.log"}):
            self.assertNotIn("SSLKEYLOGFILE", child_environment())


class WorkerEncoding(unittest.TestCase):
    """A plan holding any script reaches the coordinator through the worker's pipe."""

    # A stage protocol whose plan names a key with a flat sign: U+266D is outside gbk,
    # cp1252 and every other ANSI code page this code runs on.
    PLAN = """
import json
from pathlib import Path
from acemusic.lm.stages import serve

class Stub:
    weight_precision = "fixture"
    max_batch = 1

    def run(self, job, emit):
        emit("delta", stage="plan", ids=[1], text="keyscale: B♭ minor")
        emit("metadata", metadata={"keyscale": "B♭ minor"})
        return {"status": "complete"}

serve(lambda: Stub(), Path("."), backend="fixture")
"""

    def test_a_gbk_parent_still_reads_a_utf8_child(self):
        packet = {"ready": "lm", "backend": "fixture", "weight_precision": "B♭"}
        program = (
            "import json, sys; print(json.dumps(" + repr(packet) + ", ensure_ascii=False), "
            "flush=True); sys.stdin.read()"
        )
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"PYTHONIOENCODING": "gbk"}):
            worker = Worker([sys.executable, "-c", program], Path(folder) / "lm.log", quiet=True)
            try:
                worker.wait_ready()
                self.assertEqual(worker.ready, packet)
            finally:
                worker.close()

    def test_a_plan_with_a_flat_sign_crosses_a_gbk_parent(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"PYTHONIOENCODING": "gbk"}):
            worker = Worker([sys.executable, "-c", self.PLAN], Path(folder) / "lm.log", quiet=True)
            try:
                worker.wait_ready()
                worker.send({})
                events = []
                while (reply := worker.read()).get("event") not in ("result", "error"):
                    events.append(reply)
                self.assertNotIn("error", reply)
            finally:
                worker.close()
        metadata = next(event["metadata"] for event in events if event.get("event") == "metadata")
        self.assertEqual(metadata["keyscale"], "B♭ minor")

    def test_a_child_prints_a_plan_and_the_log_keeps_it(self):
        text = "keyscale: B♭ major"
        program = (
            "import json, sys; print(" + repr(text) + ", file=sys.stderr, flush=True); "
            "print(json.dumps({'ready': 'lm'}, ensure_ascii=False), flush=True); sys.stdin.read()"
        )
        with TemporaryDirectory() as folder:
            log = Path(folder) / "lm.log"
            worker = Worker([sys.executable, "-c", program], log, quiet=True)
            try:
                worker.wait_ready()
            finally:
                worker.close()
            self.assertIn(text, log.read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
