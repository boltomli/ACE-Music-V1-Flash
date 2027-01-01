"""Native HTTP/state/lifecycle integration tests with a no-model executor.

Run after cargo build: python src/tests/cli/service.py
"""

from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, HTTPServer, ThreadingHTTPServer
import base64
import io
import json
import os
from pathlib import Path
import signal
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import unittest
import urllib.error
import urllib.request
import venv
import zipfile

ROOT = Path(__file__).resolve().parents[3]
BINARY = ROOT / "target/debug/acemusic"
FAKE = Path(__file__).with_name("fake_engine.py")


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class ShutdownTest(unittest.TestCase):
    def test_stop_waits_for_a_draining_listener_without_requiring_model_info(self):
        # Acknowledgement can arrive before the executor has finished shutting
        # down. The listener can still be bound while HTTP is no longer served.
        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(200 if self.path == "/api/shutdown" else 404)
                self.end_headers()
                self.wfile.write(b'{"shutting_down":true}')

        with HTTPServer(("127.0.0.1", 0), Handler) as server:
            host = f"http://127.0.0.1:{server.server_port}"
            server.timeout = 5
            child = subprocess.Popen(
                [str(BINARY), "service", "stop", "--json"],
                env=dict(os.environ, ACEMUSIC_HOST=host),
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            self.addCleanup(child.kill)
            server.handle_request()
            # Exceed the old /api/info timeout. Do not accept any further requests.
            time.sleep(3.6)
            premature = child.poll()
        output, error = child.communicate(timeout=10)
        self.assertIsNone(premature, error.decode())
        self.assertEqual(child.returncode, 0, error.decode())
        self.assertFalse(json.loads(output)["running"])


class NativeService(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        fake = self.root / "python"
        fake.write_text(
            f'#!{sys.executable}\nimport runpy,sys\nsys.argv=sys.argv[2:]\nrunpy.run_path({str(FAKE)!r},run_name="__main__")\n'
        )
        fake.chmod(0o755)
        self.port = free_port()
        self.env = dict(
            os.environ,
            ACEMUSIC_PYTHON=str(fake),
            ACEMUSIC_RUNTIME_DIR=str(self.root / "managed-runtime"),
            # Interpreter discovery regressions must fail without downloading uv
            # or creating an environment outside this test's temporary directory.
            ACEMUSIC_UV=str(self.root / "no-real-uv"),
            XDG_CONFIG_HOME=str(self.root / "config"),
        )
        self.start()
        self.addCleanup(self.stop)

    def start(self, *launch_flags):
        self.start_only(*launch_flags)
        self.wait(lambda: self.call("/api/info")["readiness"] == "ready")

    def start_only(self, *launch_flags):
        self.log = (self.root / "service.log").open("ab")
        self.process = subprocess.Popen(
            [
                str(BINARY),
                "serve",
                "--out",
                str(self.root / "audio"),
                "--port",
                str(self.port),
                *launch_flags,
            ],
            env=self.env,
            stdout=self.log,
            stderr=self.log,
        )

    def stop(self):
        if self.process.poll() is None:
            self.process.send_signal(signal.SIGTERM)
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
                self.fail("Service did not shut down")
        self.log.close()

    def call(self, path, data=None):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=None if data is None else json.dumps(data).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            return json.load(response)

    def wait(self, predicate, timeout=8):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                if predicate():
                    return
            except (OSError, urllib.error.URLError):
                pass
            time.sleep(0.03)
        self.fail((self.root / "service.log").read_text())

    def test_a_chosen_passage_is_told_apart_from_the_automatic_one(self):
        song = self.call("/api/sessions", {"caption": "audible", "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        route = f"/api/sessions/{song}/reference"
        self.call(route, {"kind": "style", "start": 12.5})
        self.assertEqual((12.5, True), tuple(self.call(route)["style"][key] for key in ("start", "chosen")))
        self.call(route, {"kind": "style"})
        self.assertNotIn("chosen", self.call(route)["style"])

    def test_an_uploaded_song_is_encoded_before_it_is_retaken(self):
        self.stop()
        # Three passes: an upload has no recorded depth, so any loaded model continues it.
        self.start("--loop-depth", "3")
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/library/upload", data=b"audio", headers={"X-Filename": "song.wav"}
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            song = json.load(response)
        self.assertNotIn("encoded", song["song"])
        path = f"/api/sessions/{song['id']}"
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.call(path + "/retake", {"seconds": 0, "seed": 3})
        self.assertIn("Encode the uploaded song first", refused.exception.read().decode())
        folder = self.root / "audio" / "versions" / song["id"]
        self.assertEqual(self.call(path + "/encode", {})["frames"], 50)
        first = {file.name for file in folder.glob("compute-*.npz")}
        self.call(path + "/encode", {})
        second = {file.name for file in folder.glob("compute-*.npz")}
        self.assertEqual((len(first), len(second)), (1, 1))
        self.assertNotEqual(first, second)
        self.assertTrue(self.call(path)["song"]["encoded"])
        branch = self.call(path + "/retake", {"rerender": True, "seed": 3})
        self.assertNotIn("encoded", branch["song"])
        self.wait(lambda: self.call(f"/api/sessions/{branch['id']}")["status"] == "complete")
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.call(f"/api/sessions/{branch['id']}/encode", {})
        self.assertIn("Only an uploaded song", refused.exception.read().decode())

    def test_a_language_model_on_this_computer_writes_and_edits(self):
        asked, answers = [], []

        class Ollama(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, *parts):
                self.send_response(200)
                self.end_headers()
                for part in parts:
                    self.wfile.write(json.dumps(part).encode() + b"\n")

            def do_GET(self):
                able = ["completion", "tools"]
                self.reply(
                    {
                        "models": [
                            {"name": "small", "capabilities": able, "details": {"context_length": 32768}},
                            {"name": "far:cloud", "capabilities": able, "remote_host": "https://example.com"},
                        ]
                    }
                )

            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path != "/api/chat" or not data.get("messages"):
                    return self.reply({})
                asked.append(data)
                message = answers.pop(0)
                self.reply({"message": message, "done": False}, {"message": {"content": ""}, "done": True})

        def call(name, **given):
            return {"content": "", "tool_calls": [{"function": {"name": name, "arguments": given}}]}

        ollama = ThreadingHTTPServer(("127.0.0.1", 0), Ollama)
        threading.Thread(target=ollama.serve_forever, daemon=True).start()
        self.addCleanup(ollama.server_close)
        self.addCleanup(ollama.shutdown)
        self.stop()
        self.env["OLLAMA_HOST"] = f"127.0.0.1:{ollama.server_port}"
        self.start()
        address = f"http://127.0.0.1:{ollama.server_port}"
        servers = self.call("/api/language")["servers"]
        found = next(one for one in servers if one["address"] == address)
        self.assertEqual([model["id"] for model in found["models"]], ["small"])  # nothing that runs elsewhere
        chosen = self.call("/api/language", {"server": address, "model": "small"})["chosen"]
        self.assertEqual(chosen["model"], "small")

        def talk(text, **more):
            id = self.call("/api/assistant", {"text": text, **more})["id"]
            self.wait(lambda: self.call(f"/api/assistant?talk={id}")["state"] == "", timeout=20)
            return self.call(f"/api/assistant?talk={id}")

        answers.append({"content": "Folk, 90 BPM.\n---\n[Verse]\nSnow"})
        said = self.write("a song about snow", caption="old words")
        self.assertIsNone(said["error"])
        self.assertEqual(said["messages"][-1]["text"], "Folk, 90 BPM.\n---\n[Verse]\nSnow")
        self.assertIn("old words", json.dumps(asked[-1]["messages"]))
        self.assertFalse(asked[-1].get("tools"))

        film = {"version": 1, "name": "Film", "width": 1920, "height": 1080, "fps": 30, "volume": 1,
                "tracks": [], "clips": []}
        project = self.call("/api/projects", {"project": film})["id"]
        answers += [
            call("place", kind="text", what="Hello", length=3),
            call("change", clips=["nothing"], length=5),
            {"content": "The title is there."},
        ]
        said = talk("add a title", sight={"project": project, "at": 1.5, "selected": [], "song": ""})
        self.assertIsNone(said["error"])
        steps = [(one["name"], one["state"]) for one in said["messages"] if one["role"] == "step"]
        self.assertEqual(steps, [("edit_project", "done"), ("edit_project", "failed")])
        self.assertEqual(said["messages"][-1]["text"], "The title is there.")
        # What went wrong is told to the model, and it never sees a field of another project, of money
        # or of the place of a file. A folder of models is the one the user wrote.
        self.assertIn("change has no 'length'", json.dumps(asked[-1]["messages"]))
        fields = [
            set(tool["function"]["parameters"]["properties"])
            for tool in asked[-1]["tools"]
            if tool["function"]["name"] != "use_model_folder"
        ]
        self.assertFalse(set().union(*fields) & {"project", "paid", "folder"})
        clips = self.call(f"/api/projects/{project}")["project"]["clips"]
        self.assertEqual([clip["source"].get("text") for clip in clips], ["Hello"])

        answers += [call("trim", clip="nothing", end=1)] * 6
        said = talk("again", talk=said["id"])
        self.assertIn("could not do this", said["error"])
        self.assertFalse(answers)
        self.assertEqual(self.call("/api/assistant", {"talk": said["id"], "delete": True})["talks"], [])
        for wrong in ("place=../secrets", "talk=../secrets", f"talk={said['id']}"):
            with self.assertRaises(urllib.error.HTTPError):
                self.call(f"/api/assistant?{wrong}")

    def write(self, text, **more):
        self.call("/api/assistant", {"place": "write", "text": text, **more})
        self.wait(lambda: self.call("/api/assistant?place=write")["state"] == "", timeout=20)
        return self.call("/api/assistant?place=write")

    def writing_engine(self, engine):
        """A model that is only as long as it should be, and a stand-in for llama-server at `engine`."""
        catalog = json.loads((ROOT / "src/crates/acemusic/assets/writers.json").read_text())
        weights = self.root / "models" / "llama.cpp"
        weights.mkdir(parents=True)
        file = catalog["models"]["qwen3.5-9b"]["files"][0]
        with (weights / file["path"].rsplit("/", 1)[-1]).open("wb") as weight:
            weight.truncate(file["size"])  # a hole: only its length is looked at
        started = self.root / "llama.jsonl"
        engine.parent.mkdir(parents=True, exist_ok=True)
        engine.write_text(f"""#!{sys.executable}
import json, os, sys, time
from http.server import BaseHTTPRequestHandler, HTTPServer
def note(**what):
    with open({str(started)!r}, "a") as log:
        log.write(json.dumps(what) + "\\n")
def hold(what):
    while os.path.exists({str(self.root)!r} + "/hold-" + what):
        time.sleep(0.02)
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b'{{"status": "ok"}}')
    def do_POST(self):
        allowed = self.headers["Authorization"] == "Bearer " + os.environ["LLAMA_API_KEY"]
        asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        note(asked=asked)
        hold("reply")
        self.send_response(200 if allowed else 401); self.end_headers()
        for part in ("Folk, 90 BPM.", "\\n---\\n[Verse]\\nSnow"):
            self.wfile.write(b"data: " + json.dumps(dict(choices=[dict(delta=dict(content=part))])).encode() + b"\\n\\n")
        self.wfile.write(b"data: [DONE]\\n\\n")
note(pid=os.getpid(), args=sys.argv[1:], setting=os.environ.get("LLAMA_ARG_CTX_SIZE"))
hold("load")
HTTPServer(("127.0.0.1", int(sys.argv[sys.argv.index("--port") + 1])), Handler).serve_forever()
""")
        engine.chmod(0o755)
        return started

    def test_a_graphics_driver_that_crashes_the_writing_engine_is_used_less(self):
        home = self.root / "home"
        pin = json.loads((ROOT / "src/crates/acemusic/assets/writers.json").read_text())["pin"]
        folder = home / ".local/share/acemusic/llamacpp" / pin
        started = self.writing_engine(folder / "server.py")
        (folder / "libggml-vulkan.so").touch()
        engine, starts = folder / "llama-server", self.root / "starts"

        def breaks(when):
            engine.write_text(f"""#!/bin/sh
here=$(dirname "$0")
echo "$(basename "$here") $GGML_VK_DISABLE_COOPMAT$GGML_VK_DISABLE_COOPMAT2" >> {starts}
echo "srv load_model: loading model" >&2
if {when}; then kill -SEGV $$; fi
exec "$here/server.py" "$@"
""")
            engine.chmod(0o755)
            starts.write_text("")
            shutil.rmtree(folder.with_name(f"{pin}-cpu"), ignore_errors=True)
            self.stop()
            self.start("--models", str(self.root / "models"))
            return self.write("a song about snow")

        self.stop()
        self.env.update(HOME=str(home), OLLAMA_HOST="127.0.0.1:9")
        self.env.pop("ACEMUSIC_LLAMA_SERVER", None)
        self.start("--models", str(self.root / "models"))

        # Only the matrix extensions are broken.
        self.assertIsNone(breaks('[ -z "$GGML_VK_DISABLE_COOPMAT" ]')["error"])
        self.assertEqual(starts.read_text().splitlines(), [f"{pin} ", f"{pin} 11"])
        # The whole driver is. The next model does not go through the crashes again.
        self.assertIsNone(breaks('[ -e "$here/libggml-vulkan.so" ]')["error"])
        os.kill([json.loads(line) for line in started.read_text().splitlines() if "pid" in line][-1]["pid"], 9)
        self.assertIsNone(self.write("warmer", want="caption", caption="Folk")["error"])
        self.assertEqual(starts.read_text().splitlines(), [f"{pin} ", f"{pin} 11", f"{pin}-cpu ", f"{pin}-cpu "])
        # It is not the driver: what happened is told, not the last thing the engine did.
        error = breaks("true")["error"]
        self.assertIn("could not be loaded: the engine ended with signal: 11", error)
        self.assertIn("loading model", (self.root / "service.log").read_text())

    def test_the_writing_engine_runs_a_downloaded_model_and_ends_with_the_service(self):
        engine = self.root / "llama-server"
        started = self.writing_engine(engine)
        self.stop()
        # Nothing of another program: neither its servers nor its settings.
        self.env.update(ACEMUSIC_LLAMA_SERVER=str(engine), LLAMA_ARG_CTX_SIZE="1", OLLAMA_HOST="127.0.0.1:9")
        self.start("--models", str(self.root / "models"))
        language = self.call("/api/language")
        self.assertEqual(language["chosen"]["model"], "qwen3.5-9b")
        here = [name for name, card in language["library"]["models"].items() if card["here"]]
        self.assertEqual(here, ["qwen3.5-9b"])
        self.assertFalse(started.exists())  # not before there is something to write
        said = self.write("a song about snow")
        self.assertIsNone(said["error"])
        self.assertEqual(said["messages"][-1]["text"], "Folk, 90 BPM.\n---\n[Verse]\nSnow")
        self.write("warmer", want="caption", caption="Folk")
        notes = [json.loads(line) for line in started.read_text().splitlines()]
        self.assertEqual(["pid" in note for note in notes], [True, False, False])  # one start for both
        self.assertIsNone(notes[0]["setting"])
        self.assertNotIn("0.0.0.0", notes[0]["args"])
        self.stop()

        def ended():
            try:
                os.kill(notes[0]["pid"], 0)
            except ProcessLookupError:
                return True
            return False

        self.wait(ended)

    def test_a_writing_model_and_the_music_models_take_turns(self):
        home = self.root / "home"
        pin = json.loads((ROOT / "src/crates/acemusic/assets/writers.json").read_text())["pin"]
        started = self.writing_engine(home / ".local/share/acemusic/llamacpp" / pin / "llama-server")
        self.env["HOME"] = str(home)
        self.stop()
        gate = self.root / "warm"
        self.env["FAKE_WARMUP_GATE"] = str(gate)
        gate.touch()
        self.start("--models", str(self.root / "models"))
        chosen = {"server": "own", "model": "qwen3.5-9b"}
        self.assertEqual(self.call("/api/language", chosen)["chosen"]["model"], "qwen3.5-9b")
        self.stop()
        gate.unlink()

        def notes(kind):
            lines = started.read_text().splitlines() if started.exists() else []
            return [one[kind] for one in map(json.loads, lines) if kind in one]

        def ask(text):
            self.call("/api/assistant", {"place": "write", "text": text})

        def state():
            return self.call("/api/assistant?place=write")["state"]

        def alive(pid):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return False
            return True

        # Nothing is loaded beside music models that are taking their memory.
        self.start_only("--models", str(self.root / "models"))
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        ask("first")
        self.wait(lambda: state() == "waiting")
        self.assertEqual(notes("pid"), [])
        gate.touch()
        self.wait(lambda: state() == "", timeout=20)
        self.assertIsNone(self.call("/api/assistant?place=write")["error"])

        # A song waits for the reply, and the model is gone when it begins.
        (self.root / "hold-reply").touch()
        ask("second")
        self.wait(lambda: len(notes("asked")) == 2)
        song = self.call("/api/sessions", {"caption": "Song", "duration": 0.1})["id"]
        time.sleep(0.5)
        self.assertEqual(self.call(f"/api/sessions/{song}")["status"], "queued")
        writer = notes("pid")[-1]
        self.assertTrue(alive(writer))
        (self.root / "hold-reply").unlink()
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        self.wait(lambda: state() == "")
        self.assertIsNone(self.call("/api/assistant?place=write")["error"])
        self.assertFalse(alive(writer))

        # One that is only loading makes way at once and writes afterwards.
        (self.root / "hold-load").touch()
        before = len(notes("pid"))
        ask("third")
        self.wait(lambda: len(notes("pid")) > before)
        song = self.call("/api/sessions", {"caption": "Song", "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        (self.root / "hold-load").unlink()
        self.wait(lambda: state() == "", timeout=20)
        said = self.call("/api/assistant?place=write")
        self.assertIsNone(said["error"])
        self.assertIn("Snow", said["messages"][-1]["text"])

    def test_a_model_of_ollama_leaves_before_a_song(self):
        loaded, order = {"small"}, []

        class Ollama(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, value):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(value).encode() + b"\n")

            def do_GET(self):
                able = dict(capabilities=["completion"], details=dict(context_length=32768))
                names = loaded if self.path == "/api/ps" else {"small"}
                self.reply({"models": [dict(name=name, **able) for name in names]})

            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if data.get("messages"):
                    loaded.add("small")
                    order.append("wrote")
                    return self.reply({"message": {"content": "Folk.\n---\n[Verse]\nSnow"}, "done": True})
                if data.get("keep_alive") == 0:
                    order.append("asked to leave")
                    # It answers at once and leaves a moment later.
                    threading.Timer(0.6, lambda: (loaded.clear(), order.append("left"))).start()
                self.reply({"capabilities": ["completion"]})

        server = ThreadingHTTPServer(("127.0.0.1", 0), Ollama)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.stop()
        self.env["OLLAMA_HOST"] = f"127.0.0.1:{server.server_port}"
        self.start()
        self.call("/api/language", {"server": f"http://127.0.0.1:{server.server_port}", "model": "small"})
        self.assertIsNone(self.write("a song about snow")["error"])
        song = self.call("/api/sessions", {"caption": "Song", "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] != "queued")
        self.assertEqual(order, ["wrote", "asked to leave", "left"])

        # One that an earlier run left there goes before the music models load.
        self.stop()
        loaded.add("small")
        order.clear()
        self.start()
        self.wait(lambda: order == ["asked to leave", "left"])

    def test_ace_step_writes_the_words_of_its_own_songs(self):
        self.stop()
        self.env.update(FAKE_MODEL="ace-step-1.5", OLLAMA_HOST="127.0.0.1:9")
        self.start()
        chosen = self.call("/api/language")["chosen"]
        self.assertEqual((chosen["model"], chosen["edits"], chosen["tools"]), ("ace-step-1.5", False, False))
        said = self.write("夏天的末班车", locale="zh")
        self.assertEqual(said["messages"][-1]["text"], "About 夏天的末班车, zh.\n---\n[Verse]\nWritten")
        said = self.write("shorter", want="lyrics", lyrics="[Verse]\nMine")
        self.assertIn("cannot change them", said["error"])

    def test_logs_are_read_and_exported_without_personal_facts(self):
        self.assertFalse(self.call("/api/logs")["available"])  # its log goes to this terminal
        self.stop()
        log = self.root / "service.log"
        with log.open("ab") as file:
            file.write(b"loading /Users/mona/models with hf_abcdefgh12345 for mona@example.com\n")
            file.write(b"Error: out of memory\n")
        self.env["ACEMUSIC_SERVICE_LOG"] = str(log)
        self.start()
        found = self.call("/api/logs")
        self.assertTrue(found["available"])
        self.assertEqual(found["system"][0][0], "ACE Music")
        faults = self.call("/api/logs?errors=1")["lines"]
        self.assertEqual([line["text"] for line in faults], ["Error: out of memory"])
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/logs/export", timeout=3) as response:
            self.assertIn("acemusic-log.txt", response.headers["Content-Disposition"])
            exported = response.read().decode()
        for text in (exported, json.dumps(found)):
            self.assertIn("out of memory", text)
            for secret in ("mona", "hf_abcdefgh", str(self.root)):
                self.assertNotIn(secret, text)

    def test_installed_models_rescans_only_the_active_directory(self):
        self.stop()
        models = self.root / "models"
        for folder in ("lm", "dit", "decoder", "drafter"):
            (models / folder).mkdir(parents=True)
            (models / folder / "config.json").write_text("{}")
        self.start("--models", str(models))
        initial = self.call("/api/models/installed")
        self.assertTrue(initial["flash"])
        self.assertFalse(initial["yue2"])
        self.assertEqual(initial["step15"], [])
        (models / "decoder" / "config.json").unlink()
        self.assertFalse(self.call("/api/models/installed")["flash"])

    def test_failed_model_switch_restores_the_previous_executor(self):
        # Sparse placeholders satisfy the size-only preflight. The fake peer
        # accepts import probes but deliberately fails to warm up native YuE2.
        models = self.root / "models"
        inventory = json.loads((ROOT / "acemusic/data/addons.json").read_text())
        for component in inventory:
            if component["id"] == "yue2":
                for item in component["files"]:
                    path = models / component["directory"] / item["path"]
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with path.open("wb") as stream:
                        stream.truncate(item["size"])
        fake = self.root / "python"
        fake.write_text(
            f"#!{sys.executable}\nimport runpy,sys\n"
            "if '-c' in sys.argv: sys.exit(0)\n"
            "sys.argv = sys.argv[2:]\n"
            f"runpy.run_path({str(FAKE)!r},run_name='__main__')\n"
        )
        (self.root / "fail-yue2").touch()
        audio = self.root / "audio"
        response = self.call("/api/settings", dict(models=str(models), audio=str(audio), launch={"model": "yue2"}))
        self.assertTrue(response["restarting"])
        starts = audio / "engine-starts.jsonl"
        self.wait(lambda: len(starts.read_text().splitlines()) >= 3, timeout=20)
        self.wait(lambda: self.call("/api/info")["readiness"] == "ready")
        restored = self.call("/api/launch")
        self.assertEqual(restored.get("model", "flash"), "flash")
        self.assertTrue(restored["model_restored"])
        saved = json.loads((self.root / "config/acemusic/settings.json").read_text())
        self.assertNotIn("pending_model", saved)
        self.assertNotIn("--yue2", json.loads((audio / "engine-args.json").read_text()))

    def test_lora_load_rollback_history_and_unload(self):
        models = self.root / "models"
        for folder in ("lm", "dit", "decoder"):
            (models / folder).mkdir(parents=True)
        settings = dict(models=str(models), audio=str(self.root / "audio"))
        adapter = self.root / "蓝 调.safetensors"
        broken = self.root / "broken.safetensors"
        for path in (adapter, broken):
            path.touch()

        def switch(path):
            launch = {"lora": str(path), "lora_scale": 0.75} if path else {"lora": None}
            self.assertTrue(self.call("/api/settings", dict(settings, launch=launch))["restarting"])

        def adapter_ready():
            # A poll can still reach the old listener during intentional shutdown.
            info = self.call("/api/info")
            self.assertIn(info["readiness"], ("warming", "ready"))
            if info["readiness"] == "ready":
                self.assertEqual(info["lora"]["scale"], 0.75)
                return True
            return False

        switch(adapter)
        self.wait(adapter_ready)
        self.assertEqual(self.call("/api/info")["lora"]["name"], adapter.stem)
        song = self.call("/api/sessions", {"caption": "Jazz", "duration": 0.1})
        self.assertNotIn(str(adapter), json.dumps(song, ensure_ascii=False))
        self.wait(lambda: self.call("/api/sessions")["sessions"][0]["status"] == "complete")
        switch(broken)
        self.wait(lambda: self.call("/api/launch").get("lora_error") == "Incompatible test adapter", timeout=20)
        self.assertNotIn("model_restored", self.call("/api/launch"))
        self.assertEqual(self.call("/api/info")["lora"]["name"], adapter.stem)
        adapter.unlink()
        switch(None)
        self.wait(lambda: "lora" not in self.call("/api/info"))
        self.assertEqual(
            self.call("/api/sessions?source=1")["sessions"][0]["source"]["lora"], {"name": adapter.stem, "scale": 0.75}
        )

    def test_lm_and_dit_loras_load_together_and_unload_separately(self):
        models = self.root / "models"
        for folder in ("lm", "dit", "decoder"):
            (models / folder).mkdir(parents=True)
        settings = dict(models=str(models), audio=str(self.root / "audio"))
        style, sound = self.root / "style.safetensors", self.root / "sound.safetensors"
        for path in (style, sound):
            path.touch()

        def switch(launch, **names):
            self.assertTrue(self.call("/api/settings", dict(settings, launch=launch))["restarting"])

            def applied():
                info = self.call("/api/info")
                loaded = {slot: info[slot]["name"] for slot in ("lora", "dit_lora") if slot in info}
                return info["readiness"] == "ready" and loaded == names

            self.wait(applied)

        switch(dict(lora=str(style), dit_lora=str(sound), dit_lora_scale=0.5), lora="style", dit_lora="sound")
        self.assertEqual(self.call("/api/info")["dit_lora"]["scale"], 0.5)
        self.call("/api/sessions", {"caption": "Jazz", "duration": 0.1})
        self.wait(lambda: self.call("/api/sessions")["sessions"][0]["status"] == "complete")
        # Naming one slot leaves the other as it is.
        switch(dict(lora=None), dit_lora="sound")
        switch(dict(dit_lora=None))
        source = self.call("/api/sessions?source=1")["sessions"][0]["source"]
        self.assertEqual(source["dit_lora"], {"name": "sound", "scale": 0.5})
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call("/api/settings", dict(settings, launch=dict(model="yue2", dit_lora=str(sound))))
        self.assertIn("requires Flash", error.exception.read().decode())

    def test_cli_lora_strength_must_match_to_resume(self):
        adapter = self.root / "style.safetensors"
        adapter.touch()
        self.stop()
        self.start("--lora", str(adapter))
        self.assertEqual(self.call("/api/info")["lora"]["scale"], 1)
        job = self.call("/api/sessions", dict(caption="Jazz", duration=10))
        path = "/api/sessions/" + job["id"]
        self.wait(lambda: self.call(path)["status"] == "running")
        self.call(path + "/pause", {})
        self.wait(lambda: self.call(path)["status"] == "paused" and not self.call("/api/info")["busy"])

        self.stop()
        self.start("--lora", str(adapter), "--lora-scale", "0.5")
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call(path + "/resume", {})
        self.assertIn("original LoRA", error.exception.read().decode())
        self.stop()
        self.start("--lora", str(adapter), "--lora-scale", "1.0")
        self.call(path + "/resume", {})
        self.wait(lambda: self.call(path)["status"] == "running")

    def test_loop_depth_reaches_worker_on_restart_and_explicit_overrides_win(self):
        """Exercise the settings API, saved choices, CLI and worker environment together."""
        def applied(depth, source):
            self.assertEqual(self.call("/api/launch")["loop_depth"], depth)
            self.assertEqual(self.call("/api/launch")["loop_depth_source"], source)
            starts = (self.root / "audio/engine-starts.jsonl").read_text().splitlines()
            self.assertEqual(json.loads(starts[-1])["loop_depth"], str(depth))

        applied(2, "default")
        models = self.root / "models"
        for folder in ("lm", "dit", "decoder"):
            (models / folder).mkdir(parents=True)
        settings = dict(models=str(models), audio=str(self.root / "audio"))
        for invalid in (0, 4, "3", 1.5, True):
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.call("/api/settings", dict(settings, launch={"mode": "auto", "loop_depth": invalid}))
            self.assertEqual(error.exception.code, 400)

        self.call("/api/settings", dict(settings, launch={"mode": "auto", "loop_depth": 3}))
        self.wait(lambda: self.call("/api/launch")["loop_depth"] == 3)
        applied(3, "settings")
        self.stop()
        self.env["ACEMUSIC_LOOP_DEPTH"] = "1"
        self.start()
        applied(1, "env")
        self.stop()
        self.start("--loop-depth", "2")
        applied(2, "cli")

    def test_applied_model_precision_is_saved_for_the_next_start(self):
        settings = self.root / "config/acemusic/settings.json"
        self.call("/api/desktop", {"minimized": "player"})
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/model/initialize",
            data=json.dumps({"weight_bits": 16}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            self.assertEqual(response.status, 202)
        self.wait(lambda: json.loads(settings.read_text()).get("mlx_bits") == 16)
        self.assertEqual(self.call("/api/info")["flash_precision"], "BF16")
        # Other saved settings are kept.
        self.assertEqual(json.loads(settings.read_text())["minimized"], "player")

    def test_the_source_of_downloads_is_kept(self):
        self.assertEqual(self.call("/api/downloads"), {"source": "auto"})
        for wrong in ({}, {"source": "https://example.org"}, {"source": None}):
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.call("/api/downloads", wrong)
            self.assertEqual(error.exception.code, 400)
        self.assertEqual(self.call("/api/downloads", {"source": "mirror"}), {"source": "mirror"})
        self.assertEqual(self.call("/api/downloads"), {"source": "mirror"})

    def test_a_pet_is_drawn_three_times_and_then_stays(self):
        def refused(data):
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.call("/api/desktop", data)
            self.assertEqual(error.exception.code, 400)
        self.assertEqual(self.call("/api/desktop"), {"minimized": "pet", "pet": None})
        look = {"size": "s", "colour": "mint"}
        for wrong in ({}, {"minimized": "tray"}, {"pet": "cat"}, {"pet": {"id": "cat"}}, {"pet": {"id": "../cat", "shiny": False, "look": look}},
                      {"pet": {"id": "cat", "shiny": 1, "look": look}}, {"pet": {"id": "cat", "shiny": False, "look": {"size": "<b>"}}}):
            refused(wrong)
        numbers = set()
        for left, name in ((2, "cat"), (1, "owl"), (0, "bat")):
            pet = self.call("/api/desktop", {"pet": {"id": name, "shiny": left == 1, "look": look, "number": "mine", "left": 9}})["pet"]
            self.assertEqual((pet["id"], pet["shiny"], pet["look"], pet["left"]), (name, left == 1, look, left))
            self.assertRegex(pet["number"], r"^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$")
            self.assertRegex(pet["born"], r"^20\d\d-\d\d-\d\dT")
            numbers.add(pet["number"])
        self.assertEqual(len(numbers), 3)
        refused({"pet": {"id": "cat", "shiny": True, "look": look}})
        self.stop()
        self.start()
        self.assertEqual(self.call("/api/desktop")["pet"], pet)

    def test_restart_preserves_queued_song_without_running_it_at_another_depth(self):
        jobs = self.call("/api/sessions", dict(caption="Same depth", duration=10, batch=2))
        running, waiting = jobs["batch"]
        self.wait(lambda: self.call("/api/info")["queued"] == [waiting])
        self.assertFalse(any(row.get("orphaned") for row in self.call("/api/sessions")["sessions"]))
        self.stop()
        self.env["FAKE_MISSING_SESSION"] = waiting
        self.start("--loop-depth", "1")
        # The library can identify a stranded song even though it cannot be opened.
        history = {row["id"]: row for row in self.call("/api/sessions")["sessions"]}
        self.assertEqual(history[waiting]["status"], "queued")
        self.assertTrue(history[waiting]["orphaned"])
        self.assertNotIn("orphaned", history[running])
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call("/api/sessions/" + waiting)
        self.assertEqual(error.exception.code, 404)
        self.assertEqual(self.call("/api/info")["queued"], [])
        self.assertFalse(self.call("/api/info")["busy"])
        self.assertEqual(self.call("/api/sessions/" + running)["status"], "paused")
        # It will never run, so it can be deleted (#39); a queued song in the queue cannot.
        self.call("/api/library", {"action": "delete_song", "id": waiting})
        self.assertNotIn(waiting, [song["id"] for song in self.call("/api/sessions")["sessions"]])

    def test_tunnel_reports_upstream_depth_and_keeps_settings_local(self):
        self.stop()
        self.start("--loop-depth", "3")
        upstream = self.port
        proxy_port = free_port()
        proxy = subprocess.Popen(
            [str(BINARY), "serve", "--port", str(proxy_port), "--upstream-port", str(upstream)],
            env=self.env, stdout=self.log, stderr=self.log,
        )
        try:
            self.port = proxy_port
            self.wait(lambda: self.call("/api/info")["loop_depth"] == 3)
            for path, body in (("/api/launch", None), ("/api/settings", {"launch": {"loop_depth": 1}})):
                with self.assertRaises(urllib.error.HTTPError) as error:
                    self.call(path, body)
                self.assertEqual(error.exception.code, 404)
        finally:
            self.port = upstream
            proxy.terminate()
            proxy.wait(timeout=5)
        self.assertEqual(self.call("/api/launch")["loop_depth"], 3)

    def test_loop_change_preserves_a_paused_song_and_refuses_an_active_song(self):
        models = self.root / "models"
        for folder in ("lm", "dit", "decoder"):
            (models / folder).mkdir(parents=True)
        settings = dict(models=str(models), audio=str(self.root / "audio"), launch={"loop_depth": 3})
        job = self.call("/api/sessions", dict(caption="Switch depth", duration=10))
        path = "/api/sessions/" + job["id"]
        self.wait(lambda: self.call(path)["status"] == "running")
        with self.assertRaises(urllib.error.HTTPError):
            self.call("/api/settings", settings)
        self.assertEqual(self.call("/api/launch")["loop_depth"], 2)
        self.call(path + "/pause", {})
        self.wait(lambda: self.call(path)["status"] == "paused" and not self.call("/api/info")["busy"])
        events = self.call(path + "/events")
        self.call("/api/settings", settings)
        self.wait(lambda: self.call("/api/info").get("loop_depth") == 3)
        self.assertEqual(self.call(path)["status"], "paused")
        self.assertEqual(self.call(path + "/events"), events)
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call(path + "/resume", {})
        self.assertIn("depth to 2", error.exception.read().decode())
        settings["launch"]["loop_depth"] = 2
        self.call("/api/settings", settings)
        self.wait(lambda: self.call("/api/info").get("loop_depth") == 2)
        self.call(path + "/resume", {})
        self.wait(lambda: self.call(path)["status"] == "running")

    def test_symlinked_installed_cli_finds_its_own_python(self):
        self.stop()
        # Use a real isolated interpreter. A script that always starts the fake
        # engine cannot answer the CLI's wheel version and module probes.
        environment = self.root / "environment"
        venv.create(environment, symlinks=True, with_pip=False)
        installed = environment / "bin"
        shutil.copy2(BINARY, installed / "acemusic")
        packages = Path(subprocess.check_output(
            [installed / "python", "-I", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"],
            text=True,
        ).strip())
        self.assertTrue(packages.resolve().is_relative_to(environment.resolve()))
        package = packages / "acemusic"
        package.mkdir()
        (package / "__init__.py").touch()
        shutil.copy2(FAKE, package / "engine.py")
        version = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
        metadata = packages / f"acemusic-{version}.dist-info"
        metadata.mkdir()
        (metadata / "METADATA").write_text(f"Metadata-Version: 2.1\nName: acemusic\nVersion: {version}\n")
        entry = self.root / "acemusic"
        entry.symlink_to(installed / "acemusic")
        env = dict(self.env)
        env.pop("ACEMUSIC_PYTHON", None)
        env.pop("VIRTUAL_ENV", None)
        self.log = (self.root / "service.log").open("ab")
        self.process = subprocess.Popen(
            [
                str(entry),
                "serve",
                "--out",
                str(self.root / "audio"),
                "--port",
                str(self.port),
            ],
            env=env,
            cwd=self.root,
            stdout=self.log,
            stderr=self.log,
        )
        self.wait(lambda: self.call("/api/info")["readiness"] == "ready")

    def test_queue_capacity_pause_confirmation_resume_and_stop(self):
        batch = self.call("/api/sessions", dict(caption="test", batch=4, concurrency=2, duration=2))
        ids = batch["batch"]
        self.wait(lambda: len(self.call("/api/info")["running"]) == 2)
        info = self.call("/api/info")
        self.assertEqual(len(info["queued"]), 2)
        self.assertTrue((self.root / "audio/versions" / ids[0] / "session.json").is_file())
        self.assertFalse((self.root / "audio/service.sqlite3").exists())
        self.call(f"/api/sessions/{ids[0]}/pause", {})
        self.wait(lambda: self.call(f"/api/sessions/{ids[0]}")["status"] == "paused")
        self.assertEqual(self.call(f"/api/sessions/{ids[1]}")["status"], "running")
        self.call(f"/api/sessions/{ids[2]}/stop", {})
        self.assertEqual(self.call(f"/api/sessions/{ids[2]}")["status"], "queued")
        self.wait(lambda: not self.call("/api/info")["running"])
        self.call(f"/api/sessions/{ids[0]}/resume", {})
        self.wait(
            lambda: all(self.call(f"/api/sessions/{key}")["status"] in ("complete", "stopped") for key in ids),
            10,
        )
        events = self.call(f"/api/sessions/{ids[0]}/events")["events"]
        self.assertEqual([e["seq"] for e in events], list(range(1, len(events) + 1)))
        statuses = [e["status"] for e in events if e["event"] == "status"]
        self.assertLess(statuses.index("pausing"), statuses.index("paused"))

    def test_delete_song_removes_files_and_memberships_across_restart(self):
        key, other = self.call("/api/sessions", dict(caption="Take", batch=2, duration=0.1))["batch"]
        self.wait(lambda: self.call(f"/api/sessions/{other}")["status"] == "complete")
        for name in ("Mix", "Favourites"):
            library = self.call("/api/library", dict(action="create_playlist", name=name))
            playlist = library["playlists"][-1]["id"]
            for song in (key, other):
                self.call("/api/library", dict(action="add_song", id=playlist, song=song))
        folder = self.root / "audio/versions" / key
        (folder / "audio.f32").write_bytes(b"audio")
        source = self.root / "audio/cover-sources" / key
        source.mkdir(parents=True)
        (source / "song.flac").write_bytes(b"transcription source")
        self.call("/api/library", dict(action="remove_song", id=playlist, song=key))
        self.assertTrue(folder.is_dir())
        self.call("/api/library", dict(action="add_song", id=playlist, song=key))

        library = self.call("/api/library", dict(action="delete_song", id=key))
        self.assertEqual([p["songs"] for p in library["playlists"]], [[other], [other]])
        self.assertFalse(folder.exists())
        self.assertFalse(source.exists())
        with self.assertRaises(urllib.error.HTTPError) as missing:
            self.call(f"/api/sessions/{key}")
        with missing.exception as response:
            self.assertEqual(response.code, 404)
        self.stop()
        self.start()
        self.assertEqual(self.call("/api/library"), library)
        self.assertEqual([s["id"] for s in self.call("/api/sessions")["sessions"]], [other])

    def test_music_video_arrives_in_pieces_and_is_downloaded_with_the_song(self):
        key = self.call("/api/sessions", dict(caption="Film", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        self.call(f"/api/sessions/{key}/song", dict(title="Night 夜"))
        base = f"http://127.0.0.1:{self.port}/api/sessions/{key}/video"

        def send(query, body=b""):
            headers = {"Content-Type": "application/octet-stream"}
            with urllib.request.urlopen(urllib.request.Request(f"{base}?{query}", body, headers), timeout=5) as reply:
                return json.load(reply)

        self.assertEqual(self.call(f"/api/sessions/{key}/video?info=1"), {"video": None})
        # Larger than a JSON request may be, and not JSON.
        piece = bytes(range(256)) * 1024
        self.assertEqual(send("at=0", piece), {"at": len(piece)})
        with self.assertRaises(urllib.error.HTTPError) as early:
            send(f"finish={len(piece) * 2}")
        with early.exception as reply:
            self.assertEqual(reply.code, 400)
            self.assertIn("incomplete", json.load(reply)["error"])
        send(f"at={len(piece)}", piece)
        self.assertEqual(send(f"finish={len(piece) * 2}"), {"video": len(piece) * 2})
        self.assertEqual(self.call(f"/api/sessions/{key}/video?info=1"), {"video": len(piece) * 2})
        with urllib.request.urlopen(base, timeout=5) as reply:
            self.assertEqual(reply.headers["Content-Type"], "video/mp4")
            self.assertIn("Night%20%E5%A4%9C.mp4", reply.headers["Content-Disposition"])
            self.assertEqual(reply.read(), piece * 2)

    def test_a_project_is_copied_renamed_and_its_sound_written(self):
        project = dict(version=1, name="Film 夜", width=1920, height=1080, fps=30, volume=1, clips=[],
                       tracks=[dict(id="p", kind="picture"), dict(id="s", kind="sound")])
        key, name = self.call("/api/projects", dict(project=project))["id"], "0b" * 16 + ".wav"

        def bare(path, body=None):
            request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", body)
            with urllib.request.urlopen(request, timeout=5) as reply:
                return reply.read()

        at, file = f"/api/projects/{key}", f"/api/projects/{key}/media?file={name}"
        for query, part in (("at=0", b"RIFFsound"), ("finish=9", b"")):
            bare(f"{file}&{query}", part)
        self.call(f"{at}/files", dict(file=name, kind="audio", name="sea.wav", length=96000))
        source = dict(kind="audio", url=file, length=96000)
        self.call(at, dict(base=1, clips=dict(a=dict(id="a", track="s", start=0, length=48000, source=source))))
        copied = self.call(f"{at}/copy", dict(name="Film 夜 copy"))["id"]
        there, own = f"/api/projects/{copied}", file.replace(key, copied)
        saved = self.call(there)
        self.assertEqual((saved["revision"], saved["project"]["name"]), (1, "Film 夜 copy"))
        self.assertEqual(saved["project"]["clips"][0]["source"]["url"], own)
        self.assertEqual([one["url"] for one in self.call(f"{there}/files")["files"]], [own])
        self.assertEqual(self.call(there, dict(base=1, set=dict(name="Sea")))["revision"], 2)
        # The first one is as it was, and when it is deleted the copy keeps its files.
        self.assertEqual(self.call(at)["project"]["name"], "Film 夜")
        self.call(f"{at}/delete", {})
        self.assertEqual(bare(own), b"RIFFsound")

        for query, part in (("at=0", b"RIFF"), ("at=4", b"mix"), ("finish=7", b"")):
            bare(f"{there}/sound?{query}", part)
        self.assertEqual(json.loads(bare(f"{there}/sound?format=mp3", b"")), dict(bytes=len(b"mp3 of RIFFmix")))
        self.assertEqual(bare(f"{there}/sound?format=mp3"), b"mp3 of RIFFmix")
        for query, reason in (("format=mp3", "Send the sound first"), ("format=exe", "Unknown format")):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                bare(f"{there}/sound?{query}", b"")
            with refused.exception as reply:
                self.assertEqual((reply.code, json.load(reply)["error"]), (400, reason))

    def test_a_project_is_changed_by_two_writers_and_keeps_its_files(self):
        project = dict(version=1, name="Film 夜", width=1920, height=1080, fps=30, volume=1, clips=[],
                       tracks=[dict(id="p", kind="picture"), dict(id="s", kind="sound")])
        key = self.call("/api/projects", dict(project=project))["id"]
        clip = lambda name, start: dict(id=name, track="p", start=start, length=48000, source=dict(kind="theme", id="x"))
        self.assertEqual(self.call(f"/api/projects/{key}", dict(base=1, by="agent", clips=dict(a=clip("a", 0))))["revision"], 2)
        # The page has not seen the agent's change; another clip is no conflict, the same one is.
        self.assertEqual(self.call(f"/api/projects/{key}", dict(base=1, clips=dict(b=clip("b", 48000)))), dict(revision=3, merged=True))
        with self.assertRaises(urllib.error.HTTPError) as late:
            self.call(f"/api/projects/{key}", dict(base=1, clips=dict(a=None)))
        with late.exception as reply:
            self.assertEqual(reply.code, 409)
            self.assertEqual(json.load(reply)["conflicts"], ["clips/a"])
        self.assertEqual([change["by"] for change in self.call(f"/api/projects/{key}/changes?since=1")["changes"]], ["agent", "page"])

        base = f"http://127.0.0.1:{self.port}/api/projects/{key}"
        name, piece = "0a" * 16 + ".mp4", bytes(range(256)) * 1024
        for query, body in (("at=0", piece), (f"finish={len(piece)}", b"")):
            urllib.request.urlopen(urllib.request.Request(f"{base}/media?file={name}&{query}", body), timeout=5).close()
        ask = lambda span: urllib.request.Request(f"{base}/media?file={name}", headers={"Range": span})
        with urllib.request.urlopen(ask("bytes=250-259"), timeout=5) as reply:
            self.assertEqual((reply.status, reply.headers["Content-Range"], reply.headers["Content-Length"]),
                             (206, f"bytes 250-259/{len(piece)}", "10"))
            self.assertEqual(reply.read(), piece[250:260])
        with self.assertRaises(urllib.error.HTTPError) as beyond:
            urllib.request.urlopen(ask(f"bytes={len(piece)}-"), timeout=5)
        with beyond.exception as reply:
            self.assertEqual(reply.code, 416)
        # The page has read the file; it is noted as it says, without a browser of the service's own.
        facts = dict(kind="video", name="Bridge.mp4", length=96000, width=640, height=360, sound=False)
        noted = self.call(f"/api/projects/{key}/files", dict(file=name, **facts))
        self.assertEqual(noted, dict(url=f"/api/projects/{key}/media?file={name}", **facts))
        self.assertEqual(self.call(f"/api/projects/{key}/files")["files"], [noted])
        self.assertEqual(self.call(f"/api/projects/{key}/files", dict(remove=noted["url"])), {"files": []})
        with urllib.request.urlopen(ask("bytes=0-0"), timeout=5) as reply:
            self.assertEqual(reply.status, 206, "a clip that is brought back still has its file")

        self.stop()
        self.start()
        saved = self.call("/api/projects")["projects"]
        self.assertEqual([(one["id"], one["name"], one["length"], one["clips"]) for one in saved], [(key, "Film 夜", 96000, 2)])
        self.assertEqual((saved[0]["face"]["kind"], saved[0]["face"]["id"]), ("theme", "x"))
        self.call(f"/api/projects/{key}/delete", {})
        self.assertEqual(self.call("/api/projects"), {"projects": []})

    @unittest.skipIf(sys.platform == "win32", "the stand-in for sd-cli is a script")
    def test_clips_are_made_on_the_timeline(self):
        self.with_picture_engine("flux2-klein")
        project = dict(version=1, name="Film", width=1080, height=1920, fps=30, volume=1, clips=[],
                       tracks=[dict(id="p", kind="picture"), dict(id="s", kind="sound")])
        key = self.call("/api/projects", dict(project=project))["id"]
        make, clips = f"/api/projects/{key}/make", lambda: {clip["id"]: clip for clip in self.call(f"/api/projects/{key}")["project"]["clips"]}
        jobs = lambda: self.call(make)["jobs"]
        can = self.call(make)
        self.assertEqual(([model["id"] for model in can["picture"]], can["speech"], can["music"]["ready"]), (["flux2-klein"], [], True))

        def refused(body):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                self.call(make, body)
            with caught.exception as error:
                return json.load(error)["error"]

        self.assertIn("Install a speech model", refused(dict(kind="speech", text="Hello")))
        self.assertIn("Unknown style", refused(dict(kind="picture", text="A ship", style="none")))
        self.assertIn("does not belong to a picture", refused(dict(kind="picture", text="A ship", voice="alba")))
        self.assertIn("Clip 2", refused(dict(items=[dict(kind="picture", text="A ship"), dict(kind="picture", text="")])))
        self.assertEqual(clips(), {}, "all of a request or none of it")

        # Both have their places at once, one after the other, and are filled in turn.
        hold = self.root / "hold"
        hold.touch()
        made = self.call(make, dict(by="Painter", items=[dict(kind="picture", text="A ship", start=2, seconds=3), dict(kind="picture", text="A gull")]))["clips"]
        waiting = [clips()[one] for one in made]
        self.assertEqual([(clip["start"], clip["length"], clip["source"]["kind"]) for clip in waiting], [(96000, 144000, "pending"), (240000, 240000, "pending")])
        self.wait(lambda: [job["state"] for job in jobs()] == ["making", "waiting"])
        self.wait(lambda: self.drawn())
        self.assertEqual({job["by"] for job in self.call(f"/api/projects/{key}/changes?since=0")["making"]}, {"Painter"})
        # The second is moved meanwhile, and one that is being drawn is stopped.
        self.call(f"/api/projects/{key}/edits", dict(by="Cutter", ops=[dict(op="move", clip=made[1], to=20)]))
        self.call(make, dict(cancel=made[0]))
        hold.unlink()
        self.wait(lambda: not jobs())
        self.assertEqual(list(clips()), [made[1]])
        clip = clips()[made[1]]
        self.assertEqual((clip["start"], clip["source"]["kind"], clip["source"]["name"], clip["source"]["made"]["model"]), (960000, "image", "A gull", "flux2-klein"))
        arguments = self.drawn()[-1]
        self.assertEqual(arguments[arguments.index("--prompt") + 1], "A gull", "words somebody wrote are drawn as they are")
        self.assertLess(int(arguments[arguments.index("--width") + 1]), int(arguments[arguments.index("--height") + 1]))
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{clip['source']['url']}") as reply:
            self.assertEqual(reply.read(), b"jpeg of A gull")

        # Another try stays beside the first; one that fails leaves what is there.
        self.call(make, dict(clip=made[1], text="A white gull"))
        self.wait(lambda: not jobs())
        files = self.call(f"/api/projects/{key}/files")["files"]
        self.assertEqual([(file["name"], file["group"]) for file in files], [("A gull", clip["source"]["group"]), ("A white gull (2)", clip["source"]["group"])])
        self.call(make, dict(clip=made[1], text="unlucky"))
        self.wait(lambda: [job["state"] for job in jobs()] == ["failed"])
        self.assertIn("out of memory", jobs()[0]["error"])
        self.assertEqual(clips()[made[1]]["source"]["name"], "A white gull (2)")
        done = self.call(f"/api/projects/{key}/edits", dict(ops=[dict(op="swap", clip=made[1], source=dict(kind="image", file="A gull"))]))
        self.assertEqual(done["changed"][0]["name"], "A gull")

        # Music is a song of the library, and takes the length it has.
        [song] = self.call(make, dict(kind="music", text="audible", seconds=0.5, start=0))["clips"]
        self.wait(lambda: clips()[song]["source"]["kind"] == "song")
        source = clips()[song]["source"]
        self.assertEqual(clips()[song]["length"], source["length"])
        self.assertEqual(self.call(f"/api/sessions/{source['id']}")["status"], "complete")

        # Begun before the service was started anew: its place waits, and it can be made then.
        hold.touch()
        [late] = self.call(make, dict(kind="picture", text="A lighthouse", start=40))["clips"]
        self.wait(lambda: jobs()[-1]["state"] == "making")
        self.stop()
        hold.unlink()
        self.start("--models", str(self.root / "models"))
        self.assertEqual((jobs(), clips()[late]["source"]["kind"]), ([], "pending"))
        self.call(make, dict(clip=late))
        self.wait(lambda: clips()[late]["source"]["kind"] == "image")

    def test_chosen_songs_download_as_one_archive(self):
        keys = [
            self.call("/api/sessions", dict(caption=caption, lyrics="", duration=0.1))["id"]
            for caption in ("audible", "audible", "silent")
        ]
        for key in keys:
            self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
            self.call(f"/api/sessions/{key}/song", {"title": "夏天/海"})
        packed = self.call("/api/archives", {"ids": keys, "format": "wav"})
        self.assertEqual((packed["songs"], packed["skipped"]), (2, 1))
        # The desktop app fetches it twice.
        for _ in range(2):
            with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{packed['url']}") as reply:
                self.assertEqual(reply.headers["Content-Type"], "application/zip")
                with zipfile.ZipFile(io.BytesIO(reply.read())) as archive:
                    self.assertEqual(archive.namelist(), ["夏天_海.wav", "夏天_海 (2).wav"])
                    self.assertEqual(archive.read("夏天_海.wav"), b"wav of 4800")
        self.assertFalse(list(self.root.rglob("export-*")))
        # One of them was deleted in another tab.
        packed = self.call("/api/archives", {"ids": [keys[0], "0" * 32], "format": "wav"})
        self.assertEqual((packed["songs"], packed["skipped"]), (1, 1))
        for path, data in (("/api/archives", {"ids": []}), ("/api/archives", {"ids": keys[2:]}), ("/api/archives", {"ids": keys, "format": "exe"}),
                           ("/api/archives/library.json", None), ("/api/archives/archive-..%2Fx.zip", None)):
            with self.assertRaises(urllib.error.HTTPError):
                self.call(path, data)

    def with_picture_engine(self, *installed):
        """Restart with a stand-in for sd-cli and sparse files in place of the weights."""
        self.stop()
        engine = self.root / "sd-cli"
        engine.write_text(
            f"#!{sys.executable}\n"
            "import json, pathlib, sys, time\n"
            "root = pathlib.Path(__file__).parent\n"
            "options = dict(zip(sys.argv[1::2], sys.argv[2::2]))\n"
            "with (root / 'drawn.jsonl').open('a') as log: log.write(json.dumps(sys.argv[1:]) + '\\n')\n"
            "steps = int(sys.argv[sys.argv.index('--steps') + 1])\n"
            "prompt = sys.argv[sys.argv.index('--prompt') + 1]\n"
            "print('  |####| 28/298 - 1.42GB/s', end='\\r', flush=True)\n"
            "for step in range(1, steps + 1):\n"
            "    print(f'  |==>  | {step}/{steps} - 3.2it/s', end='\\r', flush=True)\n"
            "    while (root / 'hold').exists() and step == 2: time.sleep(0.02)\n"
            "if 'unlucky' in prompt: sys.exit('[E] out of memory --- main.cpp:1')\n"
            "empty = 'overflow' in prompt and '--linear-scale' not in sys.argv\n"
            "pathlib.Path(sys.argv[sys.argv.index('--output') + 1]).write_bytes(\n"
            "    b'\\xff\\xd8' + bytes(9000) if empty else b'jpeg of ' + prompt.encode())\n"
        )
        engine.chmod(0o755)
        models = self.root / "models"
        (models / "sd.cpp").mkdir(parents=True, exist_ok=True)
        catalog = json.loads((ROOT / "src/crates/acemusic/assets/pictures.json").read_text())
        for name in installed:
            for item in catalog["models"][name]["files"].values():
                (models / "sd.cpp" / item).parent.mkdir(exist_ok=True)
                with (models / "sd.cpp" / item).open("wb") as stream:
                    stream.truncate(catalog["files"][item]["size"])
        self.env["ACEMUSIC_SD_CLI"] = str(engine)
        self.start("--models", str(models))

    def drawn(self):
        log = self.root / "drawn.jsonl"
        return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []

    def test_pictures_are_drawn_beside_the_cover_and_chosen(self):
        self.with_picture_engine("flux2-klein")
        overview = self.call("/api/pictures")
        self.assertEqual((overview["supported"], overview["model"]), (True, "flux2-klein"))
        installed = {model["id"]: model["installed"] for model in overview["models"]}
        self.assertEqual([name for name, there in installed.items() if there], ["flux2-klein"])
        self.assertGreater(len(installed), 50)
        self.assertEqual((overview["versions"], overview["version"]), (["external"], "external"))
        key = self.call("/api/sessions", dict(caption="民谣", lyrics="浪花打在沙滩上", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        first = self.call(base)
        self.assertEqual((first["status"], first["pictures"], first["custom"]), ("idle", [], False))
        self.assertEqual(first["suggestion"]["style"], "watercolor")
        self.assertNotEqual(self.call(base + "?turn=1")["suggestion"]["scene"], first["suggestion"]["scene"])

        self.call(base, dict(count=2, style="oil", scene="A ship\nat sea", seed=7, shape="wide"))
        self.wait(lambda: self.call(base)["status"] == "idle")
        state = self.call(base)
        self.assertEqual([picture["seed"] for picture in state["pictures"]], [8, 7])
        arguments = self.drawn()[0]
        self.assertEqual(arguments[arguments.index("--width") + 1], "1280")
        prompt = arguments[arguments.index("--prompt") + 1]
        self.assertIn("Oil painting", prompt)
        self.assertIn("A ship at sea.", prompt)
        self.assertNotIn("浪花", prompt)

        # The library lists them as one result of their own, with the model that drew them.
        (self.root / "audio/versions" / key / "video.mp4").write_bytes(b"film")
        rows = self.call("/api/sessions?media=1&source=1")
        self.assertEqual([row.get("media", "song") for row in rows["sessions"]], ["video", "image", "song"])
        image = rows["sessions"][1]
        self.assertEqual((len(image["pictures"]), image["model"], image["song"]["id"]), (2, "flux2-klein", key))
        self.assertEqual({model["key"] for model in rows["models"]}, {"flash", "flux2-klein"})
        for query, kinds in (
            ("kind=image", ["image"]),
            ("kind=video", ["video"]),
            ("kind=music", ["song"]),
            ("kind=tts", []),
            ("model=flux2-klein", ["image"]),
            ("model=flash", ["song"]),
        ):
            found = self.call(f"/api/sessions?media=1&{query}")["sessions"]
            self.assertEqual([row.get("media", "song") for row in found], kinds, query)
        self.assertEqual(len(self.call("/api/sessions")["sessions"]), 1, "other clients see songs only")

        # Drawing leaves the cover alone; choosing sets it; the drawn one can come back.
        cover = self.call(f"/api/sessions/{key}")["song"]["cover"]
        self.assertIn("v=final", cover)
        name = state["pictures"][0]["name"]
        self.assertTrue(self.call(f"{base}/{name}/use", {})["custom"])
        cover = self.call(f"/api/sessions/{key}")["song"]["cover"]
        self.assertIn("v=upload", cover)
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{cover}") as reply:
            self.assertTrue(reply.read().startswith(b"jpeg of"))
        self.call(f"{base}/{name}/delete", {})
        self.assertEqual(len(self.call(base)["pictures"]), 1)
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{cover}") as reply:
            self.assertEqual(reply.status, 200)
        self.assertFalse(self.call(f"{base}/original", {})["custom"])
        self.assertIn("v=final", self.call(f"/api/sessions/{key}")["song"]["cover"])

        for wrong in (dict(style="x"), dict(model="../x"), dict(model="z-image-turbo"), dict(count=9), dict(shape="x")):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.call(base, wrong)
            refused.exception.close()
            self.assertEqual(refused.exception.code, 400)
        self.call(base, dict(count=1, scene="unlucky"))
        self.wait(lambda: "out of memory" in self.call(base).get("error", ""))
        self.assertFalse(list((self.root / "audio/versions" / key / "pictures").glob("*.part.jpg")))

    @unittest.skipIf(sys.platform == "win32", "the stand-in engine is a script")
    def test_a_video_model_makes_clips_beside_the_pictures(self):
        self.with_picture_engine("flux2-klein", "fastwan-5b")
        overview = self.call("/api/pictures")
        # Each kind has its own model in use, and choosing one leaves the other.
        self.assertEqual((overview["model"], overview["video_model"]), ("flux2-klein", "fastwan-5b"))
        videos = {model["id"]: model["video"] for model in overview["models"] if model.get("video")}
        self.assertEqual((videos["fastwan-5b"]["width"], videos["fastwan-5b"]["seconds"]), (832, 81 / 16))
        chosen = self.call("/api/pictures", dict(model="fastwan-5b"))
        self.assertEqual((chosen["model"], chosen["video_model"]), ("flux2-klein", "fastwan-5b"))

        key = self.call("/api/sessions", dict(caption="民谣", lyrics="浪花打在沙滩上", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        self.call(base, dict(count=1, scene="A ship", seed=7, shape="wide"))
        self.wait(lambda: self.call(base)["status"] == "idle")
        picture = self.call(base)["pictures"][0]
        self.call(base, {"kind": "video", "count": 1, "scene": "A ship sails", "seed": 8, "from": [picture["name"]]})
        self.assertEqual(self.call(base)["kind"], "video")
        self.wait(lambda: self.call(base)["status"] == "idle")
        state = self.call(base)
        self.assertIsNone(state.get("error"))
        clip = state["pictures"][0]
        self.assertEqual((clip["kind"], clip["width"], clip["height"], clip["model"]), ("video", 832, 480, "fastwan-5b"))
        self.assertTrue(clip["url"].endswith(".webm"))
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{clip['url']}") as reply:
            self.assertEqual(reply.headers["Content-Type"], "video/webm")
        arguments = self.drawn()[-1]
        self.assertEqual(arguments[arguments.index("--mode") + 1], "vid_gen")
        self.assertTrue(arguments[arguments.index("--init-img") + 1].endswith(picture["name"] + ".jpg"))
        self.assertNotIn("浪花", arguments[arguments.index("--prompt") + 1])

        # In the library a clip is a video, and the picture stays a picture.
        for kind in ("video", "image"):
            rows = self.call(f"/api/sessions?media=1&kind={kind}")["sessions"]
            self.assertEqual([row["media"] for row in rows], [kind])
        self.call(f"{base}/{clip['name']}/delete", {})
        self.assertEqual(len(self.call(base)["pictures"]), 1)
        self.assertFalse(list((self.root / "audio/versions" / key / "pictures").glob("*.webm")))

    def test_clips_come_from_an_online_service_with_the_users_own_key(self):
        """Stand-ins for the providers, in the forms their documentation gives."""
        asked, held = [], threading.Event()

        class Service(BaseHTTPRequestHandler):
            def log_message(self, *_): pass

            def answer(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"null"
                body = len(body) if self.path == "/kept/picture" else json.loads(body)
                asked.append((self.command, self.path, self.headers.get("Authorization"), body))
                base, status = f"http://{self.headers['Host']}", 200
                if self.path == "/clip.mp4":
                    data = b"mp4 of a clip"
                elif self.path == "/kept/picture":
                    data = {}
                elif self.headers.get("Authorization") not in ("Key fal-secret", *(f"Bearer {name}-secret" for name in ("ark", "openrouter", "replicate", "wavespeed"))):
                    status, data = 401, {"detail": "bad key fal-wrong"}
                elif self.command in ("PUT", "DELETE"):
                    data = {}
                elif self.command == "POST" and "unlucky" in json.dumps(body):
                    status, data = 422, {"detail": [{"loc": ["body", "prompt"], "msg": "not allowed"}]}
                elif self.command == "POST" and "/contents/" in self.path:
                    data = {"id": "cgt-1"}
                elif self.path == "/videos":
                    data = {"id": "gen-vid-1", "status": "pending"}
                elif self.path == "/videos/gen-vid-1":
                    data = {"status": "completed", "unsigned_urls": [f"{base}/videos/gen-vid-1/content?index=0"]}
                elif self.path.startswith("/videos/gen-vid-1/content"):
                    data = b"mp4 of a clip"
                elif self.path.startswith("/models/"):
                    data = {"id": "rep1", "status": "starting"}
                elif self.path == "/predictions/rep1":
                    data = {"status": "succeeded", "output": base + "/clip.mp4"}
                elif self.path == "/media/uploads":
                    data = {"code": 200, "data": {"upload": {"url": base + "/kept/picture", "headers": {"X-Kept": "yes"}}, "download_url": "https://kept.example/1.jpg"}}
                elif self.path == "/predictions/ws_1/result":
                    data = {"code": 200, "data": {"status": "completed", "outputs": [base + "/clip.mp4"], "error": ""}}
                elif self.command == "POST" and self.headers["Authorization"] == "Bearer wavespeed-secret":
                    data = {"code": 200, "data": {"id": "ws_1", "status": "created"}}
                elif self.command == "POST":
                    data = {name + "_url": f"{base}/app/requests/1{end}" for name, end in (("response", ""), ("status", "/status"), ("cancel", "/cancel"))}
                elif self.path.endswith("/status"):
                    data = {"status": "IN_PROGRESS" if held.is_set() else "COMPLETED"}
                elif "/contents/" in self.path:
                    data = {"status": "succeeded", "content": {"video_url": base + "/clip.mp4"}}
                else:
                    data = {"video": {"url": base + "/clip.mp4"}}
                data = data if isinstance(data, bytes) else json.dumps(data).encode()
                self.send_response(status)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_PUT = do_DELETE = answer

        online = ThreadingHTTPServer(("127.0.0.1", 0), Service)
        threading.Thread(target=online.serve_forever, daemon=True).start()
        self.addCleanup(online.server_close)
        self.addCleanup(online.shutdown)
        self.with_picture_engine("flux2-klein")
        self.stop()
        for name in ("FAL_KEY", "ARK_API_KEY", "BYTEPLUS_ARK_API_KEY", "OPENROUTER_API_KEY", "REPLICATE_API_TOKEN", "WAVESPEED_API_KEY"):
            self.env.pop(name, None)
        self.env["ACEMUSIC_ONLINE_VIDEO"] = f"http://127.0.0.1:{online.server_port}"
        self.start("--models", str(self.root / "models"))

        def refused(path, body):
            with self.assertRaises(urllib.error.HTTPError) as caught:
                self.call(path, body)
            with caught.exception as error:
                return error.read().decode()

        flash, veo = "seedance-26-flash", "veo-31-fast"
        prefer = lambda provider: self.call("/api/pictures", dict(provider=provider, prefer=True))
        self.assertIn("API key", refused("/api/pictures", dict(model=flash)))
        self.assertIn("not an API key", refused("/api/pictures", dict(provider="fal", key="two words")))
        for provider, key in (("ark", "ark-secret"), ("fal", "fal-secret")):
            overview = self.call("/api/pictures", dict(provider=provider, key=key))
            self.assertNotIn(key, json.dumps(overview))
        self.assertEqual({row["id"] for row in overview["providers"] if row["key"]}, {"ark", "fal"})
        self.assertEqual([row["id"] for row in overview["providers"] if row["preferred"]], ["fal"], "the recommended one, until another is preferred")
        self.assertEqual({row["id"]: row["installed"] for row in overview["models"]}[flash], True)
        chosen = self.call("/api/pictures", dict(model=flash))
        self.assertEqual((chosen["model"], chosen["video_model"]), ("flux2-klein", flash))
        [keys] = self.root.rglob("keys.json")
        self.assertEqual(json.loads(keys.read_text()), {"fal": "fal-secret", "ark": "ark-secret"})
        if sys.platform != "win32":
            self.assertEqual(keys.stat().st_mode & 0o777, 0o600)

        key = self.call("/api/sessions", dict(caption="民谣", lyrics="浪花打在沙滩上", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        idle = lambda: self.call(base)["status"] == "idle"
        self.call(base, dict(kind="video", count=1, scene="A ship sails", shape="tall"))
        self.assertEqual(self.call(base)["status"], "drawing")
        self.wait(idle, 15)
        clip = self.call(base)["pictures"][0]
        self.assertEqual((clip["kind"], clip["model"], clip["width"], clip["height"], clip["seconds"]), ("video", flash, 720, 1280, 5))
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{clip['url']}") as reply:
            self.assertEqual((reply.headers["Content-Type"], reply.read()), ("video/mp4", b"mp4 of a clip"))
        method, path, sent, body = asked[0]
        self.assertEqual((method, path, sent), ("POST", "/bytedance/seedance-2.6/flash/text-to-video", "Key fal-secret"))
        self.assertEqual((body["aspect_ratio"], body["duration"], body["generate_audio"]), ("9:16", "5", False))
        self.assertEqual(body["prompt"], "A ship sails", "words somebody wrote are sent as they are")
        self.assertNotIn("浪花", json.dumps(asked, ensure_ascii=False))
        self.assertIsNone([entry for entry in asked if entry[1] == "/clip.mp4"][0][2], "the key goes to the service alone")

        # A picture of the song begins a clip, which takes its shape.
        if sys.platform != "win32":
            self.call(base, dict(count=1, scene="A ship", shape="square"))
            self.wait(idle)
            picture = self.call(base)["pictures"][0]
            asked.clear()
            self.assertEqual([row["id"] for row in prefer("ark")["providers"] if row["preferred"]], ["ark"])
            self.call(base, {"kind": "video", "count": 1, "model": flash, "from": [picture["name"]]})
            self.wait(idle, 15)
            clip = self.call(base)["pictures"][0]
            self.assertEqual((clip["model"], clip["width"], clip["height"]), (flash, 720, 720))
            body = asked[0][3]
            self.assertEqual((asked[0][1], asked[0][2], body["model"]), ("/contents/generations/tasks", "Bearer ark-secret", "doubao-seedance-2-6-flash-261215"))
            self.assertTrue(body["content"][1]["image_url"]["url"].startswith("data:image/jpeg;base64,"))
            self.assertNotIn("ratio", body)
            # Pictures sent with the request begin and end it, for as long as asked.
            frame = bytes.fromhex("ffd8 ffc0 0011 08 02d0 02d0 03 012200 021101 031101 ffd9")
            sent = "data:image/jpeg;base64," + base64.b64encode(frame).decode()
            for provider in ("ark", "fal"):
                asked.clear()
                prefer(provider)
                self.call(base, {"kind": "video", "count": 1, "model": flash, "seconds": 12, "from": [sent], "last": sent})
                self.wait(idle, 15)
                body, clip = asked[0][3], self.call(base)["pictures"][0]
                self.assertEqual((clip["model"], clip["seconds"]), (flash, 12))
                if provider == "ark":
                    self.assertEqual([part.get("role") for part in body["content"]], [None, "first_frame", "last_frame"])
                    self.assertEqual(body["duration"], 12)
                else:
                    self.assertEqual((asked[0][1], body["duration"]), ("/bytedance/seedance-2.6/flash/image-to-video", "12"))
                    self.assertEqual((body["image_url"], body["end_image_url"]), (sent, sent))
            # The others take the same clip, each in its own form.
            for provider in ("openrouter", "replicate", "wavespeed"):
                asked.clear()
                self.call("/api/pictures", dict(provider=provider, key=f"{provider}-secret"))
                prefer(provider)
                self.call(base, {"kind": "video", "count": 1, "model": flash, "seconds": 7, "from": [sent], "last": sent})
                self.wait(idle, 15)
                self.assertEqual((self.call(base).get("error"), self.call(base)["pictures"][0]["seconds"]), (None, 7))
                method, path, key_sent, body = [row for row in asked if row[0] == "POST"][-1]
                self.assertEqual(key_sent, f"Bearer {provider}-secret")
                if provider == "openrouter":
                    self.assertEqual((path, body["model"], body["duration"], body["generate_audio"]), ("/videos", "bytedance/seedance-2.6-flash", 7, False))
                    self.assertEqual([(part["type"], part["frame_type"], part["image_url"]["url"]) for part in body["frame_images"]],
                                     [("image_url", "first_frame", sent), ("image_url", "last_frame", sent)])
                    self.assertNotIn("aspect_ratio", body)
                    self.assertEqual(asked[-1][2], "Bearer openrouter-secret", "OpenRouter gives the clip for the key alone")
                    continue
                if provider == "replicate":
                    self.assertEqual(path, "/models/bytedance/seedance-2.6-flash/predictions")
                    body, first, last = body["input"], sent, sent
                    self.assertEqual((body["aspect_ratio"], body["last_frame_image"]), ("adaptive", last))
                else:
                    self.assertEqual(path, "/bytedance/seedance-2.6-flash/image-to-video")
                    first = "https://kept.example/1.jpg"
                    self.assertEqual(body["last_image"], first)
                    put = next(row for row in asked if row[0] == "PUT")
                    self.assertEqual((put[1], put[2], put[3]), ("/kept/picture", None, len(base64.b64decode(sent.split(",")[1]))))
                self.assertEqual((body["image"], body["duration"], body["generate_audio"]), (first, 7, False))
                self.assertIsNone(asked[-1][2], "the clip is fetched without the key")
            for provider in ("openrouter", "replicate", "wavespeed"):
                self.call("/api/pictures", dict(provider=provider, key=""))
            prefer("fal")
            self.assertEqual(list(self.root.rglob("*.sent.jpg")), [])
            self.assertIn("begin with", refused(base, dict(kind="video", last=picture["name"])))
            self.assertIn("cannot end", refused(base, {"kind": "video", "model": veo, "from": [picture["name"]], "last": picture["name"]}))
        self.assertIn("JPEG", refused(base, {"kind": "video", "from": ["data:image/jpeg;base64,AAAA"]}))
        self.assertIn("4, 6, 8 seconds", refused(base, dict(kind="video", model=veo, seconds=5)))

        # A refusal is told, and stopping stops it there as well.
        self.call(base, dict(kind="video", count=1, scene="unlucky"))
        self.wait(idle, 15)
        self.assertIn("not allowed", self.call(base)["error"])
        held.set()
        self.call(base, dict(kind="video", count=2, scene="A long way"))
        self.wait(lambda: any(path.endswith("/status") for _, path, *_ in asked[-1:]), 15)
        self.call(f"{base}/cancel", {})
        self.wait(idle, 15)
        self.wait(lambda: asked[-1][0] == "PUT" and asked[-1][1].endswith("/cancel"))
        self.assertIn("wide and tall", refused(base, dict(kind="video", model=veo, shape="square")))
        self.call("/api/pictures", dict(provider="fal", key="fal-wrong"))
        self.call(base, dict(kind="video", count=1, scene="A ship"))
        self.wait(idle, 15)
        error = self.call(base)["error"]
        self.assertIn("did not accept the API key", error)
        self.assertNotIn("fal-wrong", error)
        self.assertNotIn("fal-secret", (self.root / "service.log").read_text(errors="replace") if (self.root / "service.log").exists() else "")
        state = self.call("/api/pictures", dict(provider="fal", key=""))
        self.assertEqual(state["video_model"], flash, "ModelArk still runs it")
        state = self.call("/api/pictures", dict(provider="ark", key=""))
        self.assertNotEqual(state["video_model"], flash)
        self.assertIn("Unknown provider", refused("/api/pictures", dict(provider="nobody", key="x")))

    def test_picture_engines_stay_side_by_side_and_own_models_draw(self):
        self.with_picture_engine()
        self.stop()
        script = Path(self.env.pop("ACEMUSIC_SD_CLI")).read_text()
        home = self.root / "home"
        engines = home / ".local/share/acemusic/sdcpp"
        for name in ("master-5-aaaaaaa", "master-40-bbbbbbb"):
            (engines / name).mkdir(parents=True)
            program = engines / name / "sd-cli"
            program.write_text(script.replace("pathlib.Path(__file__).parent", f"pathlib.Path({str(self.root)!r})")
                               .replace("sys.argv[1:]", f"['{name}', *sys.argv[1:]]"))
            program.chmod(0o755)
        (engines / "unfinished").mkdir()
        own = self.root / "models/sd.cpp"
        (own / "mine.gguf").write_bytes(b"weights")
        (own / "mine.json").write_text(json.dumps(dict(
            name="Mine", files={"diffusion-model": "mine.gguf"}, steps=12, cfg=3.5, side=512,
            options={"flow-shift": "3"})))
        (own / "wrong.json").write_text(json.dumps(dict(
            files={"model": "mine.gguf"}, steps=12, cfg=1, options={"steps": "3"})))
        self.env["HOME"] = str(home)
        self.start("--models", str(self.root / "models"))

        overview = self.call("/api/pictures")
        self.assertEqual(overview["problems"], ['wrong.json: unknown option "steps"; known are sampling-method, '
            "scheduler, sigmas, flow-shift, guidance, extra-sample-args, linear-scale, attn-scale, "
            "high-noise-steps, high-noise-cfg-scale, vae-tile-size, vae-tile-overlap"])
        self.assertEqual(overview["versions"], ["master-40-bbbbbbb", "master-5-aaaaaaa"])
        self.assertEqual((overview["version"], overview["model"]), ("master-40-bbbbbbb", "mine"))
        key = self.call("/api/sessions", dict(caption="jazz", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        self.call(base, dict(count=1))
        self.wait(lambda: self.call(base)["status"] == "idle")
        # An older version is taken again without installing anything.
        self.assertEqual(self.call("/api/pictures", dict(version="master-5-aaaaaaa"))["version"], "master-5-aaaaaaa")
        self.call(base, dict(count=1, shape="wide"))
        self.wait(lambda: self.call(base)["status"] == "idle")
        first, second = self.drawn()
        self.assertEqual((first[0], second[0]), ("master-40-bbbbbbb", "master-5-aaaaaaa"))
        value = lambda name: second[second.index(name) + 1]
        self.assertEqual([value(name) for name in ("--steps", "--cfg-scale", "--flow-shift", "--width", "--height")],
                         ["12", "3.5", "3", "640", "368"])
        for wrong in (dict(version="../x"), dict(version="unfinished"), dict(model="../mine"), dict(install="mine")):
            with self.assertRaises(urllib.error.HTTPError) as refused:
                self.call("/api/pictures", wrong)
            refused.exception.close()
            self.assertEqual(refused.exception.code, 400)

    def test_an_empty_picture_is_drawn_again_with_the_guard(self):
        self.with_picture_engine("flux2-klein")
        key = self.call("/api/sessions", dict(caption="jazz", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        self.call(base, dict(count=2, scene="overflow"))
        self.wait(lambda: self.call(base)["status"] == "idle")
        # The second picture starts with it, instead of finding out again.
        self.assertEqual(["--linear-scale" in run for run in self.drawn()], [False, True, True])
        self.assertEqual(len(self.call(base)["pictures"]), 2)

    def test_the_picture_command_draws_saves_and_chooses(self):
        self.with_picture_engine("flux2-klein")
        env = {**self.env, "ACEMUSIC_HOST": f"127.0.0.1:{self.port}"}

        def picture(*arguments):
            command = [str(BINARY), "picture", *arguments, "--json", "--quiet"]
            return subprocess.run(command, env=env, capture_output=True, text=True, encoding="utf-8", timeout=30)

        key = self.call("/api/sessions", dict(caption="jazz", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        listed = json.loads(picture("--list").stdout)
        self.assertIn("oil", listed["styles"])
        self.assertEqual(json.loads(picture("--install", "flux2-klein").stdout)["model"], "flux2-klein")
        folder = self.root / "saved"
        reply = picture(key[:12], "--count", "2", "--seed", "5", "--style", "oil", "-o", str(folder), "--use")
        self.assertEqual(reply.returncode, 0, reply.stderr)
        drawn = json.loads(reply.stdout)["pictures"]
        self.assertEqual([item["seed"] for item in drawn], [5, 6])
        self.assertEqual(len(list(folder.glob("*.jpg"))), 2)
        self.assertTrue(self.call(f"/api/sessions/{key}/pictures")["custom"])
        self.assertEqual(self.call(f"/api/sessions/{key}/pictures")["used"], drawn[0]["name"])
        failed = picture(key, "--count", "1", "--scene", "unlucky")
        self.assertNotEqual(failed.returncode, 0)
        self.assertIn("out of memory", failed.stderr)
        self.assertNotEqual(picture().returncode, 0)

    def test_a_song_comes_before_a_picture(self):
        self.with_picture_engine("flux2-klein")
        key = self.call("/api/sessions", dict(caption="First", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        (self.root / "hold").touch()
        self.call(base, dict(count=1))
        self.wait(lambda: self.call(base).get("progress", 0) > 0.3)
        with self.assertRaises(urllib.error.HTTPError) as busy:
            self.call(base, dict(count=1))
        busy.exception.close()
        song = self.call("/api/sessions", dict(caption="Second", duration=1))["id"]
        self.assertEqual(self.call(base)["status"], "waiting")
        (self.root / "hold").unlink()
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        self.wait(lambda: self.call(base)["status"] == "idle")
        self.assertEqual(len(self.call(base)["pictures"]), 1)
        self.assertEqual(len(self.drawn()), 2)

        (self.root / "hold").touch()
        self.call(base, dict(count=3))
        self.wait(lambda: self.call(base).get("progress", 0) > 0.1)
        self.call(f"{base}/cancel", {})
        self.wait(lambda: self.call(base)["status"] == "idle")
        self.assertNotIn("error", self.call(base))
        self.assertEqual(len(self.call(base)["pictures"]), 1)
        # Closing the service does not wait for a picture.
        self.call(base, dict(count=1))
        self.wait(lambda: len(self.drawn()) == 4)
        self.stop()

    def test_a_transcription_comes_before_a_picture_and_a_deleted_song_stops_its_own(self):
        self.with_picture_engine("flux2-klein")
        keys = [self.call("/api/sessions", dict(caption="audible", duration=0.1))["id"] for _ in range(2)]
        for key in keys:
            self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base, other = (f"/api/sessions/{key}/pictures" for key in keys)
        (self.root / "audio" / "sheetsage2").touch()
        self.call("/api/cover/setup", dict(folder=str(self.root)))
        (self.root / "hold").touch()
        self.call(base, dict(count=2))
        self.wait(lambda: self.call(base).get("progress", 0) > 0.1)
        with ThreadPoolExecutor(1) as pool:
            score = pool.submit(self.call, f"/api/sessions/{keys[1]}/score", {})
            self.wait(lambda: self.call(base)["status"] == "waiting")
            self.assertEqual(score.result()["abc"], "X:1")
        self.wait(lambda: self.call(base)["status"] == "drawing")
        # The engine is still held at its second step: only stopping it lets the next song draw.
        self.call("/api/library", dict(action="delete_song", id=keys[0]))
        self.wait(lambda: self.call("/api/pictures")["drawing"] is None)
        (self.root / "hold").unlink()
        self.call(other, dict(count=1))
        self.wait(lambda: self.call(other)["status"] == "idle")
        self.assertEqual(len(self.call(other)["pictures"]), 1)
        self.assertFalse((self.root / "audio/versions" / keys[0]).exists())

    def test_a_studio_version_keeps_the_chosen_cover(self):
        self.with_picture_engine("flux2-klein")
        key = self.call("/api/sessions", dict(caption="audible", duration=0.1))["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        base = f"/api/sessions/{key}/pictures"
        self.call(base, dict(count=1))
        self.wait(lambda: self.call(base)["status"] == "idle")
        self.call(f"{base}/{self.call(base)['pictures'][0]['name']}/use", {})
        made = self.call(f"/api/sessions/{key}/stems/save", dict(tracks=[dict(name="mix")], title="Mine"))
        address = f"http://127.0.0.1:{self.port}{made['song']['cover']}"
        with urllib.request.urlopen(address) as reply:
            self.assertTrue(reply.read().startswith(b"jpeg of"))
        self.assertIsNone(self.call(f"/api/sessions/{made['id']}/pictures")["used"])
        # Versions saved before 0.4.0 lack the file: they show the drawn cover.
        folder = self.root / "audio/versions" / made["id"]
        (folder / "cover-upload.jpg").rename(folder / "cover-3.png")
        with urllib.request.urlopen(address) as reply:
            self.assertEqual(reply.status, 200)

    def test_delete_song_rejects_active_queued_and_unknown_songs(self):
        keys = self.call("/api/sessions", dict(caption="Busy", batch=2, duration=5))["batch"]
        self.wait(lambda: len(self.call("/api/info")["running"]) == 1)
        for key in [*keys, "../versions", "0" * 32]:
            with self.assertRaises(urllib.error.HTTPError) as error:
                self.call("/api/library", dict(action="delete_song", id=key))
            with error.exception as response:
                self.assertEqual(response.code, 400)
        self.assertCountEqual([s["id"] for s in self.call("/api/sessions")["sessions"]], keys)

    def test_live_progress_is_opt_in_and_not_replayed(self):
        key = self.call("/api/sessions", dict(caption="progress", duration=1))["id"]
        path = f"/api/sessions/{key}/events"
        self.wait(lambda: self.call(path + "?since=0&progress=1")["progress"])
        plain = self.call(path)
        self.assertNotIn("progress", plain)
        self.assertEqual([event["event"] for event in plain["events"]], ["status"])
        snapshot = self.call(path + "?since=1&progress=1")
        self.assertEqual(snapshot["events"], [])
        self.assertEqual(snapshot["progress"]["current"], 128)
        self.wait(lambda: self.call(path)["status"] == "complete")
        self.assertIsNone(self.call(path + "?progress=1")["progress"])

    def test_persistence_collections_prompts_and_restart(self):
        song = self.call("/api/sessions", dict(caption="Morning", duration=0.1))
        key = song["id"]
        self.wait(lambda: self.call(f"/api/sessions/{key}")["status"] == "complete")
        library = self.call("/api/library", dict(action="create_workspace", name="New"))
        workspace = library["workspaces"][-1]["id"]
        self.call(
            f"/api/sessions/{key}/song",
            dict(title="海边", rating=1, workspace=workspace),
        )
        prompt = self.call("/api/prompts", dict(action="save", caption="Morning", lyrics="Words"))
        self.assertEqual(
            self.call("/api/prompts", dict(action="save", caption="Morning", lyrics="Words")),
            prompt,
        )
        before = self.call(f"/api/sessions/{key}/events")
        self.stop()
        self.start()
        self.assertEqual(self.call(f"/api/sessions/{key}/events"), before)
        history = self.call("/api/sessions?q=%E6%B5%B7")["sessions"][0]
        self.assertEqual(history["title"], "海边")
        self.assertNotIn("source", history)
        sourced = self.call("/api/sessions?q=%E6%B5%B7&source=1")["sessions"][0]
        self.assertEqual(sourced.pop("source"), {"model": "flash"})
        self.assertEqual(sourced, history)
        self.assertEqual(len(self.call("/api/prompts")["prompts"]), 1)
        self.call("/api/library", dict(action="delete_workspace", id=workspace))
        self.assertEqual(self.call(f"/api/sessions/{key}")["song"]["workspace"], "default")

    def test_song_comment_survives_restart_and_older_songs_load_without_one(self):
        old, new = self.call("/api/sessions", dict(caption="Take", batch=2, duration=0.1))["batch"]
        self.wait(lambda: self.call(f"/api/sessions/{new}")["status"] == "complete")
        # A song saved before comments existed has no comment field at all.
        song_file = self.root / "audio/versions" / old / "song.json"
        saved = json.loads(song_file.read_text(encoding="utf-8"))
        saved.pop("comment", None)
        song_file.write_text(json.dumps(saved), encoding="utf-8")
        self.call(f"/api/sessions/{new}/song", dict(comment="  Keep the second chorus  "))
        self.stop()
        self.start()

        self.assertNotIn("comment", self.call(f"/api/sessions/{old}")["song"])
        self.assertEqual(self.call(f"/api/sessions/{new}")["song"]["comment"], "Keep the second chorus")
        rows = {row["id"]: row for row in self.call("/api/sessions")["sessions"]}
        self.assertEqual(set(rows), {old, new})
        self.assertNotIn("comment", rows[old])
        self.assertEqual(rows[new]["comment"], "Keep the second chorus")
        found = self.call("/api/sessions?q=second%20chorus")["sessions"]
        self.assertEqual([row["id"] for row in found], [new])

        # A comment can be added to the older song, and removing one leaves no field behind.
        self.call(f"/api/sessions/{old}/song", dict(comment="Slower intro"))
        self.call(f"/api/sessions/{new}/song", dict(comment=None))
        with self.assertRaises(urllib.error.HTTPError) as long:
            self.call(f"/api/sessions/{old}/song", dict(comment="x" * 4001))
        with long.exception as response:
            self.assertEqual(response.code, 400)
        self.stop()
        self.start()
        self.assertEqual(self.call(f"/api/sessions/{old}")["song"]["comment"], "Slower intro")
        self.assertNotIn("comment", self.call(f"/api/sessions/{new}")["song"])
        self.assertNotIn("comment", json.loads((self.root / "audio/versions" / new / "song.json").read_text(encoding="utf-8")))

    def test_duplicate_library_and_listener_do_not_start_executor(self):
        for port in (self.port, free_port()):
            result = subprocess.run(
                [
                    str(BINARY),
                    "serve",
                    "--out",
                    str(self.root / "audio"),
                    "--port",
                    str(port),
                ],
                env=self.env,
                capture_output=True,
                timeout=3,
            )
            self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.call("/api/info")["readiness"], "ready")

    def test_engine_crash_fails_inflight_without_retry(self):
        song = self.call("/api/sessions", dict(caption="crash"))
        self.wait(lambda: self.call("/api/info")["readiness"] == "failed")
        self.assertEqual(self.call(f"/api/sessions/{song['id']}")["status"], "failed")
        self.stop()
        self.start()
        self.assertFalse(self.call("/api/info")["running"])
        self.assertEqual(self.call(f"/api/sessions/{song['id']}")["status"], "failed")

    def test_shutdown_reaps_executor_and_saves_pause(self):
        song = self.call("/api/sessions", dict(caption="long", duration=20))
        self.wait(lambda: bool(self.call("/api/info")["running"]))
        pid = int((self.root / "audio/engine.pid").read_text())
        self.stop()
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)
        self.start()
        self.assertEqual(self.call(f"/api/sessions/{song['id']}")["status"], "paused")

    def test_cli_shutdown_waits_for_exit_and_does_not_start_an_absent_service(self):
        env = dict(
            self.env,
            ACEMUSIC_HOST=f"http://127.0.0.1:{self.port}",
            NO_PROXY="127.0.0.1,localhost",
            no_proxy="127.0.0.1,localhost",
        )
        pid = int((self.root / "audio/engine.pid").read_text())
        result = subprocess.run(
            [str(BINARY), "service", "stop", "--json", "--quiet"], env=env, capture_output=True, timeout=10
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(json.loads(result.stdout), {"running": False, "host": env["ACEMUSIC_HOST"]})
        self.assertEqual(result.stderr, b"")
        self.assertEqual(self.process.wait(timeout=5), 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)
        # Even an unusable model interpreter must not matter to shutdown while
        # the service is absent. A repeated shutdown is a successful no-op.
        env["ACEMUSIC_PYTHON"] = str(self.root / "missing-python")
        again = subprocess.run([str(BINARY), "service", "stop", "--json"], env=env, capture_output=True, timeout=5)
        self.assertEqual(again.returncode, 0, again.stderr.decode())
        self.assertEqual(json.loads(again.stdout)["running"], False)

    def cli(self, *arguments, env=None, timeout=12):
        return subprocess.run(
            [str(BINARY), *arguments],
            env=env or self.client_env(),
            capture_output=True,
            text=True,
            timeout=timeout,
        )

    def client_env(self):
        return dict(
            self.env,
            ACEMUSIC_HOST=f"http://127.0.0.1:{self.port}",
            NO_PROXY="127.0.0.1,localhost",
            no_proxy="127.0.0.1,localhost",
        )

    def background_setup(self):
        # Every detached service gets a cleanup even when an assertion fails.
        self.stop()
        self.addCleanup(lambda: self.cli("service", "stop", "--quiet"))
        return ["service", "start", "--out", str(self.root / "audio"), "--port", str(self.port), "--json", "--quiet"]

    def test_service_start_reuses_and_rejects_config_conflicts(self):
        pid = (self.root / "audio/engine.pid").read_text()
        for arguments in [[], ["--out", str(self.root / "audio"), "--bits", "4"]]:
            result = self.cli("service", "start", "--json", *arguments)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(
                json.loads(result.stdout),
                {
                    "running": True,
                    "readiness": "ready",
                    "host": f"http://127.0.0.1:{self.port}",
                },
            )
        conflict = self.cli("service", "start", "--bits", "8")
        self.assertEqual(conflict.returncode, 1)
        self.assertIn("service stop", conflict.stderr)
        self.assertEqual((self.root / "audio/engine.pid").read_text(), pid)
        self.assertEqual(self.cli("shutdown").returncode, 2)

    def test_background_start_forwards_options(self):
        arguments = self.background_setup()
        options = {
            "models": str(self.root / "models with spaces"),
            "bits": "8",
            "backend": "mlx",
            "lm-backend": "mlx",
            "audio-device": "cpu",
            "target": str(self.root / "target"),
            "drafter": str(self.root / "drafter"),
            "dit": str(self.root / "dit"),
            "decoder": str(self.root / "decoder"),
            "ar-python": str(self.root / "ar python"),
            "audio-python": str(self.root / "audio python"),
            "commands": str(self.root / "commands.json"),
            "kv-cache-memory-bytes": "1024",
            "gpu-memory-utilization": "0.5",
        }
        for name, value in options.items():
            arguments.extend(["--" + name, value])
        arguments.extend(["--staged", "--fixed-window"])
        # --port must win even when the client's default host points elsewhere.
        env = dict(self.client_env(), ACEMUSIC_HOST="http://127.0.0.1:1")
        result = self.cli(*arguments, env=env)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(json.loads(result.stdout)["running"])
        self.assertEqual(result.stderr, "")
        forwarded = json.loads((self.root / "audio/engine-args.json").read_text())
        for name, value in options.items():
            self.assertEqual(forwarded[forwarded.index("--" + name) + 1], value)
        self.assertIn("--staged", forwarded)
        engine_pid = int((self.root / "audio/engine.pid").read_text())
        self.assertEqual(self.cli("service", "stop").returncode, 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(engine_pid, 0)

    def test_background_service_names_its_log_for_the_page(self):
        # A foreground service writes wherever its caller sent stderr; it names no file.
        self.assertNotIn("log", self.call("/api/launch"))
        result = self.cli(*self.background_setup())
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.call("/api/launch")["log"], str(self.root / "config/acemusic/service.log"))

    def test_start_creates_output_under_symlinked_parent(self):
        arguments = self.background_setup()
        alias = self.root / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        output = alias / "new songs"
        arguments[arguments.index("--out") + 1] = str(output)
        result = self.cli(*arguments)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue((output / "engine.pid").exists())
        self.assertEqual(self.cli(*arguments).returncode, 0)
        self.assertEqual(len((output / "engine-starts.jsonl").read_text().splitlines()), 1)

    def test_start_waits_for_ready_and_ctrl_c_leaves_background_service(self):
        arguments = self.background_setup()
        gate = self.root / "warmup gate"
        env = dict(self.client_env(), FAKE_WARMUP_GATE=str(gate))
        process = subprocess.Popen([str(BINARY), *arguments], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        self.assertIsNone(process.poll())
        process.send_signal(signal.SIGINT)
        process.communicate(timeout=5)
        self.assertEqual(process.returncode, 130)
        self.assertEqual(self.call("/api/info")["readiness"], "warming")
        gate.touch()
        result = self.cli("service", "start", "--json")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)["readiness"], "ready")

    def test_service_stop_during_warmup(self):
        arguments = self.background_setup()
        env = dict(self.client_env(), FAKE_WARMUP_GATE=str(self.root / "never-ready"))
        process = subprocess.Popen([str(BINARY), *arguments], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        result = self.cli("service", "stop", "--json")
        self.assertEqual(result.returncode, 0, result.stderr)
        process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1)

    def test_start_reports_warmup_failure(self):
        arguments = self.background_setup()
        gate = self.root / "failed-gate"
        env = dict(self.client_env(), FAKE_WARMUP_GATE=str(gate), FAKE_WARMUP_FAIL="1")
        process = subprocess.Popen([str(BINARY), *arguments], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        gate.touch()
        stdout, stderr = process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1)
        self.assertEqual(stdout, b"")
        self.assertIn(b"could not load", stderr)

    def failing(self, *failures):
        (self.root / "warmup-failures.json").write_text(json.dumps(failures))

    def starts(self):
        return len((self.root / "audio/engine-starts.jsonl").read_text().splitlines())

    def engine_is_staged(self):
        return "--staged" in json.loads((self.root / "audio/engine-args.json").read_text())

    def test_models_that_do_not_fit_are_started_with_less_and_that_is_kept(self):
        self.env["ACEMUSIC_SIMULATE_VRAM_GIB"] = "64"
        arguments = self.background_setup()[:-1]
        self.assertFalse(self.engine_is_staged())
        full = "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 96.00 MiB."
        self.failing({"cause": full})
        before = self.starts()
        # One command waits through both starts and says what happened.
        started = self.cli(*arguments, env=self.client_env())
        self.assertEqual(started.returncode, 0, started.stderr)
        self.assertEqual(json.loads(started.stdout)["readiness"], "ready")
        self.assertIn("CUDA out of memory", started.stderr)
        self.assertEqual(self.starts(), before + 2)
        self.assertTrue(self.engine_is_staged())
        info = self.call("/api/info")
        # Apple silicon has one memory for everything.
        self.assertIn(info["smaller"]["kind"], ("graphics", "memory"))
        self.assertEqual(info["smaller"]["cause"], full)
        self.assertNotIn("failure", info)
        self.assertNotIn("cause", info)

        # The next start does not fail first.
        self.assertEqual(self.cli("service", "stop").returncode, 0)
        self.assertEqual(self.cli(*arguments, env=self.client_env()).returncode, 0)
        self.assertEqual(self.starts(), before + 3)
        self.assertTrue(self.engine_is_staged())
        self.assertIn("smaller", self.call("/api/info"))

        # Somebody wants to see whether the recommended one starts now.
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.call("/api/launch", {})
        refused.exception.close()
        self.assertTrue(self.call("/api/launch", {"recommended": True})["restarting"])
        self.wait(lambda: self.starts() == before + 4 and self.call("/api/info")["readiness"] == "ready", timeout=20)
        self.assertFalse(self.engine_is_staged())
        self.assertNotIn("smaller", self.call("/api/info"))
        self.assertNotIn("smaller", json.loads((self.root / "config/acemusic/settings.json").read_text()))

    def test_a_model_program_that_dies_says_why_when_nothing_smaller_helps(self):
        self.env["ACEMUSIC_SIMULATE_VRAM_GIB"] = "64"
        arguments = self.background_setup()
        dies = {"dies": "memory allocation of 49807360 bytes failed"}
        self.failing(dies, dies, dies, dies)
        before = self.starts()
        started = self.cli(*arguments, env=self.client_env())
        self.assertEqual(started.returncode, 1)
        self.assertIn("could not load its models: memory allocation of 49807360 bytes failed", started.stderr)
        # The models took turns the second time. There is nothing else to give up here.
        self.assertEqual(self.starts(), before + 2)
        info = self.call("/api/info")
        self.assertEqual(info["readiness"], "failed")
        self.assertEqual(info["failure"], {"cause": dies["dies"], "kind": "memory"})
        shown = json.loads(self.cli("ps", "--json", env=self.client_env()).stdout)
        self.assertEqual(shown["failure"], info["failure"])
        report = dict(self.call("/api/logs")["system"])
        self.assertEqual(report["Cause"], dies["dies"])
        with self.assertRaises(urllib.error.HTTPError) as refused:
            self.call("/api/sessions", {"caption": "x"})
        self.assertEqual(refused.exception.code, 503)
        self.assertIn("49807360", refused.exception.read().decode())

        # What a smaller configuration cannot help is told at once.
        self.failing({"cause": "FileNotFoundError: config.json"})
        started = self.cli(*arguments, env=self.client_env())
        self.assertIn("config.json", started.stderr)
        self.assertEqual(self.starts(), before + 3)
        self.assertEqual(self.call("/api/info")["failure"]["kind"], "other")

    def test_start_reports_each_model_and_keeps_json_clean(self):
        arguments = self.background_setup()
        arguments.remove("--quiet")
        gate = self.root / "startup-gate"
        env = dict(self.client_env(), FAKE_WARMUP_GATE=str(gate), FAKE_STARTUP_PROGRESS="1")
        process = subprocess.Popen([str(BINARY), *arguments], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        gate.touch()
        stdout, stderr = process.communicate(timeout=8)
        self.assertEqual(process.returncode, 0, stderr.decode())
        self.assertEqual(json.loads(stdout)["readiness"], "ready")
        log = stderr.decode()
        service_log = (self.root / "config/acemusic/service.log").read_text()
        models = [
            ("Language model", "1.25"),
            ("DSpark drafter", "0.75"),
            ("DiT", "2.50"),
            ("Audio decoder", "0.50"),
        ]
        for name, seconds in models:
            line = f"Loaded {name} [fixture] in {seconds} s"
            self.assertIn(name, log)
            self.assertIn(f"{seconds}s", log)
            self.assertIn(line, service_log)
        self.assertIn("✓ Ready · Startup", log)
        self.assertIn("warmup 4.20s", log)
        self.assertIn("warmup shared with LM", log)
        self.assertIn("Fixture GPU", log)
        self.assertIn("48.0 GiB total · 20.0 GiB available (est.)", log)
        self.assertNotIn("\x1b", log)
        self.assertNotIn("/fixture/Language model", log)
        self.assertEqual(len(self.call("/api/startup")["models"]), 4)

    def test_foreground_ctrl_c_closes_service(self):
        pid = int((self.root / "audio/engine.pid").read_text())
        self.process.send_signal(signal.SIGINT)
        self.assertEqual(self.process.wait(timeout=10), 0)
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)

    def test_http_shutdown_checkpoints_active_song(self):
        song = self.call("/api/sessions", dict(caption="long", duration=20))
        self.wait(lambda: bool(self.call("/api/info")["running"]))
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}/api/shutdown", data=b"{}", headers={"Content-Type": "application/json"}
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            self.assertEqual(response.status, 202)
            self.assertEqual(json.load(response), {"shutting_down": True})
        self.assertEqual(self.process.wait(timeout=10), 0)
        # Reopen the saved library to check the same checkpoint behavior as Ctrl-C.
        self.log.close()
        self.start()
        self.assertEqual(self.call(f"/api/sessions/{song['id']}")["status"], "paused")

    def test_pause_and_stop_do_not_start_an_absent_service(self):
        self.stop()
        env = dict(
            self.env,
            ACEMUSIC_HOST=f"http://127.0.0.1:{self.port}",
            ACEMUSIC_PYTHON=str(self.root / "missing-python"),
            NO_PROXY="127.0.0.1,localhost",
            no_proxy="127.0.0.1,localhost",
        )
        for command in ("pause", "stop"):
            with self.subTest(command=command):
                result = subprocess.run([str(BINARY), command], env=env, capture_output=True, timeout=5)
                self.assertEqual(result.returncode, 1)
                self.assertIn(b"no song was changed", result.stderr)
                self.assertEqual(result.stdout, b"")

    @unittest.skipUnless(
        os.environ.get("ACEMUSIC_TEST_PYTHON"),
        "Set ACEMUSIC_TEST_PYTHON for real executor supervision without models",
    )
    def test_killed_supervisor_reaps_real_executor_and_worker_group(self):
        self.stop()
        commands = self.root / "workers.json"
        sleeper = [
            os.environ["ACEMUSIC_TEST_PYTHON"],
            "-c",
            "import time; time.sleep(120)",
        ]
        commands.write_text(json.dumps({"lm": sleeper, "audio": sleeper}))
        self.env["ACEMUSIC_PYTHON"] = os.environ["ACEMUSIC_TEST_PYTHON"]
        self.log = (self.root / "service.log").open("ab")
        self.process = subprocess.Popen(
            [
                str(BINARY),
                "serve",
                "--out",
                str(self.root / "orphan"),
                "--port",
                str(self.port),
                "--commands",
                str(commands),
            ],
            env=self.env,
            stdout=self.log,
            stderr=self.log,
        )
        self.wait(lambda: self.call("/api/info")["readiness"] == "warming")
        rows = subprocess.check_output(["ps", "-axo", "pid,ppid"], text=True).splitlines()[1:]
        pairs = [tuple(map(int, row.split())) for row in rows]
        children = [pid for pid, parent in pairs if parent == self.process.pid]
        self.assertEqual(len(children), 1)
        descendants = children + [pid for pid, parent in pairs if parent in children]
        self.assertGreaterEqual(len(descendants), 3)
        self.process.kill()
        self.process.wait()

        def gone():
            for pid in descendants:
                try:
                    os.kill(pid, 0)
                    return False
                except ProcessLookupError:
                    pass
            return True

        self.wait(gone)

    def test_the_audio_encoder_is_downloaded_beside_the_running_service(self):
        self.stop()
        # Nothing answers there: the download goes on trying until it is stopped.
        self.env["HF_ENDPOINT"] = "http://127.0.0.1:9"
        self.start("--models", str(self.root / "models"))
        state = self.call("/api/encoder")
        self.assertFalse(state["installed"])
        self.assertGreater(state["download"], 4_000_000_000)
        self.assertIsNone(state["install"])
        for _ in range(2):  # a second page that asks follows the same download
            state = self.call("/api/encoder", dict(install=True))
            self.assertEqual(state["install"]["status"], "running")
        self.assertEqual(state["install"]["bytes"], state["download"])
        self.assertEqual(self.call("/api/info")["readiness"], "ready")
        self.call("/api/encoder", dict(cancel=True))
        self.wait(lambda: self.call("/api/encoder")["install"]["status"] == "cancelled")
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call("/api/encoder", {})
        self.assertEqual(error.exception.code, 400)

    def test_errors_limits_static_and_invalid_metrics(self):
        with self.assertRaises(urllib.error.HTTPError) as error:
            self.call("/api/sessions", dict(caption="test", batch=-1))
        self.assertEqual(error.exception.code, 400)
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/") as response:
            self.assertIn(b"<html", response.read())
        with self.assertRaises(urllib.error.HTTPError):
            self.call("/api/sessions?offset=-1")
        with self.assertRaises(urllib.error.HTTPError):
            self.call("/api/sessions", {})


if __name__ == "__main__":
    unittest.main(verbosity=2)
