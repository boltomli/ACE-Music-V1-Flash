"""The second audio.cpp engine, for graphics cards: when it is used and what happens when it fails.

Both engines are small programs that answer like `audiocpp_server`, so the processes, their
crashes and the private socket are real. No model, network or graphics card.
"""

import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

from acemusic.backend import audiocpp as cpp

ENGINE = """#!%s
import base64, io, json, math, os, struct, sys, time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from socketserver import UnixStreamServer

here = Path(__file__).parent
act = json.loads((here / "act.json").read_text())
if "--list-devices" in sys.argv:
    if act.get("list") == "abort":
        os.abort()
    print(json.dumps({"devices": act["devices"]}))
    sys.exit()
config = json.loads(Path(sys.argv[sys.argv.index("--config") + 1]).read_text())
off = [os.environ.get(name) == "1" for name in ("GGML_VK_DISABLE_COOPMAT2", "GGML_VK_DISABLE_COOPMAT")]
plain = off[1]
with (here.parent / "starts").open("a") as log:
    log.write(json.dumps([here.name, config["backend"], config.get("device"), sum(off)]) + "\\n")
start = act.get("start", "ok")
if start == "abort" or start == "matrix" and not plain:
    os.abort()
if start == "exit":
    sys.exit(1)


def recording(value):
    data = struct.pack("<9600f", *[value] * 9600)
    head = b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 3, 2, 48000, 384000, 8, 32) + b"data" + struct.pack("<I", len(data))
    return base64.b64encode(b"RIFF" + struct.pack("<I", len(head) + len(data)) + head + data).decode()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        family = config["models"][0]["family"]
        self.reply(200, {"data": [{"id": "output", "family": family, "params": []}]})

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        run = act.get("run", "ok")
        if run == "abort":
            os.abort()
        if run == "wait":
            time.sleep(30)
        if isinstance(run, int):
            return self.reply(run, {"error": {"message": act.get("said", "no such thing"), "type": "server_error"}})
        self.reply(200, {"audio": recording(math.nan if run == "nan" else act["value"])})


class Server(UnixStreamServer):
    def get_request(self):
        return self.socket.accept()[0], ("", 0)


Server(config["host"][5:], Handler).serve_forever()
"""


def device(index, name, kind="gpu", size=8 << 30):
    return {"backend": "vulkan", "index": index, "description": name, "type": kind, "memory": {"total_bytes": size}}


CARDS = [device(0, "Built in", "igpu", 64 << 30), device(1, "Small"), device(2, "Large", size=24 << 30)]


@unittest.skipIf(os.name == "nt", "The stand-in engine needs a Unix socket")
class GraphicsTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        for name in ("first", "graphics"):
            (self.root / name).mkdir()
            program = self.root / name / "audiocpp_server"
            program.write_text(ENGINE % sys.executable)
            program.chmod(0o700)
        self.act("first", value=0.25)
        self.act("graphics", value=0.5, devices=CARDS)
        self.config = dict(
            family="htdemucs", kind="sep", backend="cpu", path="/m.gguf", sample_rate=44100,
            graphics=str(self.root / "graphics/audiocpp_server"),
        )
        self.binary = self.root / "first/audiocpp_server"
        cpp.crashes.clear()
        cpp.graphics_card.cache_clear()
        self.addCleanup(cpp.crashes.clear)
        self.addCleanup(cpp.graphics_card.cache_clear)

    def act(self, name, **how):
        (self.root / name / "act.json").write_text(json.dumps(how))

    def starts(self):
        """The engines started since the last look: [folder, backend, device index, matrix extensions left out]."""
        log = self.root / "starts"
        lines = [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []
        log.unlink(missing_ok=True)
        return lines

    def separate(self, **config):
        """One separation; tells which engine made it."""
        stems = cpp.separate({**self.config, **config}, self.binary, np.zeros((9600, 2), "float32"), self.root)
        return {0.5: "graphics", 0.25: "first"}[round(float(stems["output"][2000, 0]), 3)]

    def test_the_card_with_the_most_memory_makes_it(self):
        self.assertEqual(self.separate(), "graphics")
        self.assertEqual(self.starts(), [["graphics", "vulkan", 2, 1]])
        # A recipe without that engine, and a computer without a card of its own.
        self.assertEqual(self.separate(graphics=None), "first")
        self.act("graphics", devices=CARDS[:1])
        cpp.graphics_card.cache_clear()
        self.assertEqual(self.separate(), "first")
        self.assertEqual(self.starts(), [["first", "cpu", None, 0]] * 2)

    def test_a_driver_that_crashes_costs_the_matrix_extensions_first(self):
        self.act("graphics", value=0.5, devices=CARDS, start="matrix")
        self.assertEqual(self.separate(), "graphics")
        self.assertEqual(self.starts(), [["graphics", "vulkan", 2, 1], ["graphics", "vulkan", 2, 2]])
        # Remembered for the next task; another model begins with all of the card.
        self.assertEqual(self.separate(), "graphics")
        self.assertEqual(self.starts(), [["graphics", "vulkan", 2, 2]])
        self.act("graphics", value=0.5, devices=CARDS)
        self.assertEqual(self.separate(family="dbs"), "graphics")
        self.assertEqual(self.starts(), [["graphics", "vulkan", 2, 1]])

    def test_a_driver_that_goes_on_crashing_leaves_the_processor(self):
        for how in ({"start": "abort"}, {"run": "abort"}):
            with self.subTest(how=how):
                cpp.crashes.clear()
                self.act("graphics", value=0.5, devices=CARDS, **how)
                self.assertEqual(self.separate(), "first")
                self.assertEqual([start[0] for start in self.starts()], ["graphics", "graphics", "first"])
                self.assertEqual(self.separate(), "first")
                self.assertEqual([start[0] for start in self.starts()], ["first"])
        # One that crashes when it is only asked for its cards is not started at all.
        self.act("graphics", list="abort")
        cpp.graphics_card.cache_clear()
        self.assertEqual(self.separate(family="dbs"), "first")
        self.assertEqual([start[0] for start in self.starts()], ["first"])

    def test_a_failure_without_a_crash_moves_one_task(self):
        # Too little memory at the start or later, and samples that are no numbers.
        for how in ({"start": "exit"}, {"run": 500}, {"run": "nan"}):
            with self.subTest(how=how):
                self.act("graphics", value=0.5, devices=CARDS, **how)
                self.assertEqual(self.separate(), "first")
                self.assertEqual([start[0] for start in self.starts()], ["graphics", "first"])
        self.act("graphics", value=0.5, devices=CARDS)
        self.assertEqual(self.separate(), "graphics")

    def test_memory_that_runs_out_is_told_in_words(self):
        # Issue 374: all that was shown was "bad allocation". The others are ggml's with Vulkan and audio.cpp's own.
        for said in ("bad allocation", "std::bad_alloc", "vk::Device::allocateMemory: ErrorOutOfDeviceMemory",
                     "failed to allocate OmniVoice step graph buffer"):
            with self.subTest(said=said):
                for name in ("graphics", "first"):
                    self.act(name, devices=CARDS, run=500, said=said)
                with self.assertRaises(RuntimeError) as caught:
                    self.separate()
                self.assertEqual(str(caught.exception), cpp.NO_ROOM)
                self.assertEqual([start[0] for start in self.starts()], ["graphics", "first"])
        self.act("first", run=500)
        with self.assertRaisesRegex(RuntimeError, "HTTP 500.*no such thing"):
            self.separate()

    def test_what_the_processor_would_refuse_as_well_is_told_at_once(self):
        self.act("graphics", devices=CARDS, run=400)
        with self.assertRaisesRegex(RuntimeError, "HTTP 400"):
            self.separate()
        self.assertEqual([start[0] for start in self.starts()], ["graphics"])

    def test_a_cancelled_task_does_not_begin_again_on_the_processor(self):
        self.act("graphics", devices=CARDS, run="wait")
        servers = []

        def started(server):
            servers.append(server)
            timer = threading.Timer(1, server.interrupt)
            self.addCleanup(timer.cancel)
            timer.start()

        with self.assertRaises(Exception):
            cpp.run(self.config, self.binary, {"audio": "a.wav"}, started)
        self.assertTrue(servers[0].interrupted)
        self.assertEqual([start[0] for start in self.starts()], ["graphics"])
        # Nor when the cancel arrives between the failure and the new start.
        self.act("graphics", devices=CARDS, start="exit")
        give_way = cpp.Server.give_way

        def cancelled(server, error):
            again = give_way(server, error)
            server.interrupt()
            return again

        with patch.object(cpp.Server, "give_way", cancelled), self.assertRaises(InterruptedError):
            cpp.run(self.config, self.binary, {"audio": "a.wav"})
        self.assertEqual([start[0] for start in self.starts()], ["graphics"])

    def test_the_end_of_patience_says_what_to_do(self):
        slow = dict(value=0.5, devices=CARDS, run="wait")
        self.act("graphics", **slow)
        self.act("first", **slow)
        with patch.object(cpp, "PATIENCE", 0.3):
            for config, how, message in (
                ({}, {}, cpp.SLOW),
                ({}, {"start": "exit"}, cpp.SLOW_WITHOUT_CARD),
                ({"graphics": None}, {}, cpp.SLOW_PROCESSOR),
            ):
                with self.subTest(message=message):
                    self.act("graphics", **slow, **how)
                    with self.assertRaises(cpp.TooSlow) as caught:
                        self.separate(**config)
                    self.assertEqual(str(caught.exception), message)

    def test_the_resident_model_moves_only_before_its_first_sound(self):
        folder = self.root / "audio.cpp"
        folder.mkdir()
        (folder / "m.gguf").touch()
        (folder / "rain.json").write_text(
            json.dumps(dict(family="moss_soundeffect", kind="sfx", backend="cpu", path="m.gguf"))
        )
        engines = dict(
            ACEMUSIC_AUDIOCPP_SERVER=str(self.binary), ACEMUSIC_AUDIOCPP_GRAPHICS=self.config["graphics"]
        )
        saved = self.root / "saved"
        saved.touch()

        def song(pipe, committed=0):
            return SimpleNamespace(
                options=pipe.normalize({"caption": "Rain"})["options"], timeline=SimpleNamespace(committed=committed),
                cancelled=threading.Event(), pcm=saved, append=Mock(), music_progress=Mock(),
            )

        with patch.dict("os.environ", engines):
            pipe = cpp.Pipeline(SimpleNamespace(audiocpp="rain", models=self.root))
        self.addCleanup(pipe.close)
        self.assertEqual(pipe.device, "vulkan")
        pipe.render(song(pipe))
        self.act("graphics", value=0.5, devices=CARDS, run=500)
        pipe.close()
        with self.assertRaisesRegex(RuntimeError, "HTTP 500"):
            pipe.render(song(pipe, committed=480))
        self.starts()
        rain = song(pipe)
        pipe.render(rain)
        self.assertEqual([start[0] for start in self.starts()], ["graphics", "first"])
        self.assertEqual(pipe.device, "cpu")
        self.assertAlmostEqual(float(rain.append.call_args.args[1][0, 0]), 0.25)


if __name__ == "__main__":
    unittest.main()
