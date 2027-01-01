"""The acemusic command line against a deterministic HTTP service and the recorded reference.

These are protocol tests, not model-quality tests. Run after `cargo build`:
    python src/tests/cli/compatibility.py

Each `compare` checks the exit status, stdout and the HTTP writes of one invocation against
`golden/Compatibility.<method>.json`, recorded from the original Python command line before it was
removed (2026-11-29). JSON output is compared as JSON, other output by its SHA-256 and length.

Score-export references intentionally add score_file/score_format beside saved audio,
and file/format for `score -o --json`. Model requests and existing audio fields are unchanged.
"""

from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[3]
BINARY = ROOT / "target/debug" / ("acemusic.exe" if os.name == "nt" else "acemusic")
GOLDEN = Path(__file__).with_name("golden")
FIRST = "a" * 32
SECOND = "b" * 32
CREATED = "c" * 32
UPLOADED = "d" * 32
AUDIO = b"fLaC\x00\x01\x02test audio payload"
FIXTURE_UPDATED = 1700000000


class Fixture:
    """Own isolated state for one client's invocation; never load inference modules."""

    def __init__(self):
        self.writes = []
        self.status = "complete"
        self.title = "Morning light"
        self.lyrics = "[Verse]\nMorning light"
        self.caption = "Warm acoustic folk"
        self.ready = True
        self.long_events = False
        self.active = False
        self.error = None
        self.large_audio = False
        self.clips = {}
        self.stems = []

    def song(self, key):
        return {
            "id": key,
            "status": self.status,
            "options": {
                "caption": self.caption,
                "lyrics": self.lyrics,
                "seed": 42,
                "upload": key == UPLOADED,
            },
            "song": {"title": self.title, "workspace": "default", "rating": 0},
        }

    def events(self):
        events = [
            {
                "event": "metadata",
                "metadata": {
                    "bpm": 96,
                    "keyscale": "C major",
                    "timesignature": 4,
                    "duration": 30,
                },
            },
            {"event": "abc_final", "text": "X:1\nM:4/4\nK:C\nCDEF|"},
            {"event": "audio", "start": 0, "end": 1440000},
        ]
        if self.long_events:
            events = [{"event": "warning", "message": "fixture"}] * 256 + events
        return events

    def route(self, method, path, body):
        parsed = urlsplit(path)
        route = parsed.path
        query = parse_qs(parsed.query)
        if method == "POST":
            self.writes.append((route, body))
        if self.error and route != "/api/info":
            return 409, {"error": self.error}
        if route == "/api/info":
            return 200, {
                "readiness": "ready",
                "busy": self.active,
                "current": FIRST if self.active else None,
                "running": [FIRST, SECOND] if self.active else [],
                "queued": [SECOND] if self.active else [],
                "lm_backend": "mlx",
                "flash_precision": 4,
                "audio_backend": "mlx",
                "audio_device": "gpu",
            }
        if route == "/api/cover" or route == "/api/cover/setup":
            return 200, {
                "ready": self.ready,
                "folder": "/test/sheetsage2",
                "device": "mps",
                "error": None,
            }
        if route == "/api/prompts":
            prompt = {
                "id": "mfixture",
                "name": "My prompt",
                "caption": "Jazz trio",
                "lyrics": "",
                "language": "instrumental",
                "style": "jazz",
            }
            return 200, {"prompts": [prompt]} if method == "GET" else prompt
        if route == "/api/library/upload":
            return 200, self.song(UPLOADED)
        if route == "/api/sessions":
            if method == "POST":
                if body.get("duration", 1) > 600 or body.get("duration", 1) <= 0:
                    return 400, {"error": "duration must be between 0.08 and 600"}
                return 200, self.song(CREATED)
            offset = int(query.get("offset", [0])[0])
            keys = [FIRST, SECOND]
            page = [
                {
                    "id": key,
                    "title": self.title if key == FIRST else "Other song",
                    "seconds": 30,
                    "status": self.status,
                    "updated": FIXTURE_UPDATED,
                    "caption": self.caption,
                    "seed": 42,
                    "rating": 0,
                    "workspace": "default",
                }
                for key in keys[offset : offset + 1]
            ]
            return 200, {"sessions": page, "more": offset == 0}
        if route.startswith("/api/sessions/"):
            pieces = route.split("/")
            key = pieces[3]
            action = pieces[4] if len(pieces) > 4 else ""
            if action == "events":
                offset = int(query.get("since", [0])[0])
                return 200, {
                    "events": self.events()[offset : offset + 256],
                    "status": self.status,
                }
            if action in ("flac", "wav", "mp3"):
                return 200, AUDIO * (800000 if self.large_audio else 1)
            if action == "score":
                return 200, {
                    "abc": "X:1\nM:4/4\nK:C\nCDEF|",
                    "source": "song",
                    "seconds": 30,
                }
            if action == "reference":
                if method == "POST":
                    clip = {"start": 21.0, "end": 40.0, "seconds": 9.0}
                    self.clips[body["kind"]] = {**clip, "lyrics": "la la"} if body["kind"] == "voice" else clip
                return 200, self.clips
            if action == "stems":
                rest = pieces[5:]
                if method == "POST" and not rest:
                    self.stems = [{"name": "drums"}, {"name": "vocals", "lyrics": False}]
                elif method == "POST" and rest == ["vocals", "lyrics"]:
                    self.stems[1]["lyrics"] = True
                usable = {"available": True}
                return 200, {
                    "status": "complete" if self.stems else "none",
                    "stems": self.stems,
                    "models": {"bs-roformer": usable, "htdemucs": usable},
                    "tools": {"asr": {"qwen3-asr-small": usable}},
                    "job": {"status": "complete"},
                }
            if action in ("pause", "stop", "resume"):
                self.status = {
                    "pause": "paused",
                    "stop": "stopped",
                    "resume": "complete",
                }[action]
            if action == "retake":
                return 200, self.song(CREATED)
            if action == "song":
                self.title = body.get("title", self.title)
                self.lyrics = body.get("lyrics", self.lyrics)
                self.caption = body.get("caption", self.caption)
            return 200, self.song(key)
        return 404, {"error": "Unknown fixture route"}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def dispatch(self):
        payload = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        body = (
            json.loads(payload)
            if payload and self.headers.get("Content-Type", "").startswith("application/json")
            else payload.hex()
        )
        status, value = self.server.fixture.route(self.command, self.path, body)
        data = value if isinstance(value, bytes) else json.dumps(value).encode()
        self.send_response(status)
        self.send_header(
            "Content-Type",
            "application/octet-stream" if isinstance(value, bytes) else "application/json",
        )
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    do_GET = dispatch
    do_POST = dispatch


class Compatibility(unittest.TestCase):
    comparisons = 0

    @classmethod
    def setUpClass(cls):
        if not BINARY.exists():
            raise RuntimeError("Run cargo build before the compatibility suite")
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        print(f"\nCompared {cls.comparisons} invocations against the recorded reference.")

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.env = dict(
            os.environ,
            ACEMUSIC_HOST=f"http://127.0.0.1:{self.server.server_port}",
            PYTHONPATH=str(ROOT),
        )
        self.env["NO_PROXY"] = "127.0.0.1,localhost"
        self.env["no_proxy"] = "127.0.0.1,localhost"
        (self.folder / "lyrics.txt").write_text("[Verse]\n清晨的光", encoding="utf-8")
        (self.folder / "windows-lyrics.txt").write_bytes("[Verse]\r\n清晨的光\r\n".encode())
        (self.folder / "song.abc").write_text("X:1\nM:4/4\nK:C\nCDEF|", encoding="utf-8")
        (self.folder / "原曲.flac").write_bytes(AUDIO)
        self.golden = GOLDEN / f"Compatibility.{self._testMethodName}.json"
        self.calls = 0
        # A test of later commands, which the original did not have, states its expectations itself.
        self.reference = json.loads(self.golden.read_text()) if self.golden.exists() else []

    def invoke(self, args, data=b"", setup=None, env=None):
        fixture = Fixture()
        if setup:
            setup(fixture)
        self.server.fixture = fixture
        result = subprocess.run(
            [str(BINARY)] + args,
            cwd=self.folder,
            env=env or self.env,
            input=data,
            capture_output=True,
            timeout=15,
        )
        return result, fixture.writes

    def outcome(self, args, expected, result, writes):
        """One invocation as stored in a reference file: status, stdout, HTTP writes.

        The per-test folder and the fixture server's port differ on every run; they are replaced by
        <folder> and <port> before comparison.
        """

        def portable(text):
            for folder in (str(self.folder.resolve()), str(self.folder)):
                if os.name == "nt":
                    # The references hold POSIX paths. A Windows path below the folder also
                    # appears with its backslashes doubled, inside JSON text.
                    for written in (folder.replace("\\", "\\\\"), folder):
                        text = re.sub(
                            re.escape(written) + r'((?:(?:\\\\|\\|/)[^\\/"\s]+)*)',
                            lambda found: "<folder>" + re.sub(r"\\+", "/", found.group(1)),
                            text,
                        )
                else:
                    text = text.replace(folder, "<folder>")
            return text.replace(f":{self.server.server_port}", ":<port>")

        if "--json" in args and expected == 0 and result.stdout:
            stdout = json.loads(portable(result.stdout.decode()))
        else:
            data = (
                portable(result.stdout.decode()).encode()
                if b"\0" not in result.stdout and self.utf8(result.stdout)
                else result.stdout
            )
            if args == ["list"] and expected == 0:
                # The recorded Python CLI reference used UTC+8. The real CLI displays
                # local time; verify that first, then compare the rest of the exact output
                # against the unchanged historical reference on every runner.
                fmt = "%Y-%m-%d %H:%M"
                local_stamp = datetime.fromtimestamp(FIXTURE_UPDATED).strftime(fmt)
                reference_stamp = datetime.fromtimestamp(
                    FIXTURE_UPDATED, timezone(timedelta(hours=8))
                ).strftime(fmt)
                lines = data.decode().splitlines(keepends=True)
                self.assertEqual(len(lines), 3)
                for index in (1, 2):
                    self.assertTrue(lines[index].endswith(local_stamp + "\n"), lines[index])
                    lines[index] = lines[index][: -len(local_stamp + "\n")] + reference_stamp + "\n"
                data = "".join(lines).encode()
            stdout = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
        return dict(
            args=args,
            returncode=result.returncode,
            stdout=stdout,
            writes=json.loads(portable(json.dumps(writes, ensure_ascii=False))),
        )

    def stand_in_python(self, name, body):
        """A program for ACEMUSIC_PYTHON that runs ``body`` with this interpreter."""
        if os.name != "nt":
            fake = self.folder / name
            fake.write_text(f"#!{sys.executable}\n{body}")
            fake.chmod(0o755)
            return fake
        # Windows starts no script by its first line; a command file hands it to Python.
        script = self.folder / f"{name}.py"
        script.write_text(body)
        fake = self.folder / f"{name}.cmd"
        fake.write_text(f'@"{sys.executable}" "{script}" %*\n')
        return fake

    @staticmethod
    def utf8(data):
        try:
            data.decode()
            return True
        except UnicodeDecodeError:
            return False

    def compare(self, args, data=b"", setup=None, expected=0):
        type(self).comparisons += 1
        result, writes = self.invoke(args, data, setup)
        self.assertEqual(result.returncode, expected, result.stderr.decode())
        self.assertNotIn(b"panicked", result.stderr)
        self.assertEqual(self.reference[self.calls], self.outcome(args, expected, result, writes))
        self.calls += 1
        return result

    def test_offline_examples_and_filters(self):
        for flags in (
            [],
            ["--language", "ja"],
            ["--style", "jazz"],
            ["--language", "missing"],
        ):
            with self.subTest(flags=flags):
                self.compare(["examples", *flags, "--json"])
        self.compare(["examples", "--language", "ja"])

    def test_library_pagination_and_details(self):
        for limit in ("0", "1", "20"):
            self.compare(["list", "--limit", limit, "--json"])
        self.compare(["list"])
        for reference in (FIRST, FIRST[:8], "Morning light", "MORNING LIGHT"):
            self.compare(["show", reference, "--json"])
        for field in ("--lyrics", "--score", "--caption"):
            self.compare(["show", FIRST, field])
            self.compare(["show", FIRST, field, "--json"])
        self.compare(["show", FIRST, "--json"], setup=lambda f: setattr(f, "long_events", True))
        self.compare(["show", FIRST])
        self.compare(["show", "STRASSE", "--json"], setup=lambda f: setattr(f, "title", "Straße"))

    def test_run_modes(self):
        base = ["run", "Folk", "--seed", "42", "-o", "song.flac", "--json", "--quiet"]
        for flags in (
            [],
            ["--abc"],
            ["--whole-song"],
            ["--concurrency", "2"],
            ["--lyrics-file", "lyrics.txt"],
            ["--lyrics-file", "windows-lyrics.txt"],
            ["--score", "song.abc"],
            ["--cover", FIRST],
            ["--cover", "原曲.flac"],
        ):
            with self.subTest(flags=flags):
                # Earlier invocations now export song.abc beside song.flac. Restore
                # this input fixture so its original request contract stays fixed.
                if "--score" in flags:
                    (self.folder / "song.abc").write_text("X:1\nM:4/4\nK:C\nCDEF|", encoding="utf-8")
                result = self.compare(base + flags)
                self.assertEqual(result.stderr, b"")
                self.assertEqual((self.folder / "song.flac").read_bytes(), AUDIO)
        self.compare(base, data=b"[Verse]\nPiped words")
        self.compare(base + ["--lyrics-file", "-"], data=b"Explicit stdin")
        self.compare(["run", "--example", "042", "-o", "song.flac", "--json"])
        self.compare(["run", "--example", "mfixture", "-o", "song.flac", "--json"])
        self.compare(
            [
                "run",
                "Folk",
                "--seed",
                "-1",
                "--duration",
                "12",
                "-o",
                "song.flac",
                "--json",
            ]
        )

        result, writes = self.invoke(["run", "Folk", "--duration", "601", "--json"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(writes[0][1]["duration"], 600)

    def test_outputs(self):
        for extension in ("flac", "mp3", "wav"):
            self.compare(["export", FIRST, "-o", f"nested/song.{extension}", "--json"])
        self.compare(["export", FIRST, "--format", "flac"])
        self.compare(
            ["export", FIRST, "--format", "flac"],
            setup=lambda f: setattr(f, "large_audio", True),
        )
        self.compare(["score", FIRST, "-o", "score.abc", "--json"])
        self.compare(["score", FIRST])
        self.compare(["run", "Folk"])

    def test_controls(self):
        self.compare(["ps", "--json"], setup=lambda f: setattr(f, "active", True))
        self.compare(["pause", FIRST, "--json"])
        self.compare(["stop", FIRST, "--json"])
        self.compare(["resume", FIRST, "-o", "song.flac", "--json"])
        self.compare(["retake", FIRST, "--at", "12", "--seed", "43", "-o", "song.flac", "--json"])
        self.compare(["pause", "--json"], setup=lambda f: setattr(f, "active", True))
        self.compare(
            ["run", "Folk", "--json"],
            setup=lambda f: setattr(f, "status", "paused"),
            expected=1,
        )
        self.compare(
            ["run", "Folk", "--json"],
            setup=lambda f: setattr(f, "status", "stopped"),
            expected=1,
        )

    def test_replacing_a_section_and_variation_strength(self):
        for args, body in (
            (["replace", "--from", "28.5", "--to", "33", "--lyrics-file", "lyrics.txt"], dict(seconds=28.5, until=33)),
            (["replace", "--from", "46", "--to", "46", "--length", "8"], dict(seconds=46, until=46, length=8)),
            (["replace", "--from", "30", "--to", "46", "--length", "0"], dict(seconds=30, until=46, length=0)),
            (["retake", "--at", "12", "--description", "Jazz"], dict(seconds=12, caption="Jazz")),
            (["rerender", "--strength", "0.3"], dict(rerender=True, strength=0.3)),
        ):
            with self.subTest(args):
                result, writes = self.invoke([args[0], FIRST, *args[1:], "--seed", "43", "-o", "song.flac", "--json"], b"")
                self.assertEqual(result.returncode, 0, result.stderr.decode())
                sent = next(body for route, body in writes if route.endswith("/retake"))
                self.assertEqual("lyrics" in sent, "--lyrics-file" in args)
                sent.pop("lyrics", None)
                self.assertEqual(sent, {**body, "seed": 43})
        for args, message in (
            (["replace", "--from", "5", "--to", "2"], b"ends before it starts"),
            (["replace", "--from", "0", "--to", "0", "--length", "8"], b"needs some of the song before it"),
            (["replace", "--from", "nan", "--to", "2"], b"zero or more seconds"),
            (["rerender", "--strength", "0"], b"above 0"),
        ):
            with self.subTest(args):
                result, writes = self.invoke([args[0], FIRST, *args[1:]], b"")
                self.assertEqual(result.returncode, 1)
                self.assertIn(message, result.stderr)
                self.assertFalse(writes)

    def test_remix(self):
        result, writes = self.invoke(
            ["remix", FIRST, " Deep house ", "--bpm", "124", "--melody-only", "--seed", "43", "-o", "song.flac", "--json"], b""
        )
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertTrue(any(route.endswith("/score") for route, _ in writes))
        sent = next(body for route, body in writes if route == "/api/sessions")
        self.assertEqual((sent["caption"], sent["plan_caption"]), ("Deep house", "Deep house"))
        self.assertEqual((sent["score_bpm"], sent["score_chords"], sent["seed"], sent["abc"]), (124, False, 43, True))
        self.assertTrue(sent["score"])
        self.assertGreater(sent["duration"], 0)
        result, writes = self.invoke(["remix", FIRST, "Solo piano", "--instrumental", "--json"], b"")
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        sent = next(body for route, body in writes if route == "/api/sessions")
        self.assertEqual((sent["score_instrumental"], sent["lyrics"]), (True, "[Instrumental]"))
        for args, message in ((["Jazz", "--bpm", "20"], b"between 30 and 300"), (["Jazz", "--speed", "3"], b"between 0.5 and 2"), ([" "], b"Describe the new style")):
            result, writes = self.invoke(["remix", FIRST, *args], b"")
            self.assertEqual(result.returncode, 1)
            self.assertIn(message, result.stderr)
            self.assertFalse(writes)

    def test_voice_and_style_references(self):
        # A voice is separated and its words are read before its clip is made; a style needs neither.
        args = ["run", "Jazz", "--lyrics", "new", "--voice", FIRST, "--style", FIRST, "--style-as", "both", "--json"]
        result, writes = self.invoke([*args, "-o", "song.flac"], b"")
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        song = f"/api/sessions/{FIRST}"
        self.assertEqual(
            writes[:4],
            [
                (f"{song}/stems", {"model": "htdemucs"}),
                (f"{song}/stems/vocals/lyrics", {"model": "qwen3-asr-small"}),
                (f"{song}/reference", {"kind": "voice"}),
                (f"{song}/reference", {"kind": "style"}),
            ],
        )
        sent = next(body for route, body in writes if route == "/api/sessions")
        self.assertEqual((sent["voice"], sent["style"], sent["style_slot"], sent["style_turn"]), (FIRST, FIRST, True, True))
        # Given words are used as they are, and a clip can start elsewhere.
        result, writes = self.invoke(["reference", FIRST, "--as", "voice", "--start", "12", "--lyrics", "mine", "--json"], b"")
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(json.loads(result.stdout)["start"], 21.0)
        self.assertEqual(writes[-1], (f"{song}/reference", {"kind": "voice", "start": 12.0, "lyrics": "mine"}))
        self.assertFalse(any(route.endswith("/lyrics") for route, _ in writes))
        # A remix can take its style from another song; a song without references sends none.
        _, writes = self.invoke(["remix", FIRST, "Jazz", "--style", SECOND, "-o", "song.flac"], b"")
        sent = next(body for route, body in writes if route == "/api/sessions")
        self.assertEqual((sent["style"], sent["style_slot"], sent["style_turn"]), (SECOND, True, False))
        _, writes = self.invoke(["run", "Jazz", "-o", "song.flac"], b"")
        self.assertFalse({"voice", "style", "style_slot"} & set(writes[-1][1]))
        result, writes = self.invoke(["reference", FIRST, "--as", "style", "--lyrics", "la"], b"")
        self.assertEqual(result.returncode, 1)
        self.assertIn(b"Only a voice needs the words", result.stderr)
        self.assertFalse(writes)

    def test_prompts_upload_edit_and_transcription(self):
        for args in (
            [
                "prompt",
                "save",
                "Jazz",
                "--lyrics-file",
                "lyrics.txt",
                "--name",
                "Evening",
            ],
            ["prompt", "rm", "mfixture"],
            ["examples", "--mine"],
            ["upload", "原曲.flac"],
            [
                "edit",
                UPLOADED,
                "--title",
                "新歌",
                "--description",
                "Jazz",
                "--lyrics-file",
                "lyrics.txt",
            ],
            ["sheetsage2"],
            ["sheetsage2", "."],
        ):
            self.compare([*args, "--json"])
        self.compare(["sheetsage2", "--json"], setup=lambda f: setattr(f, "ready", False))
        self.compare(["sheetsage2"], setup=lambda f: setattr(f, "ready", False), expected=1)

    def test_errors(self):
        for args, code in (
            (["run", "--example", "999", "--json"], 1),
            (["run", "Folk", "--duration", "-1", "--json"], 1),
            (["run", "Folk", "--lyrics-file", "absent.txt", "--json"], 1),
            (["upload", "absent.wav", "--json"], 1),
            (["show"], 2),
            (["run", "Folk", "--concurrency", "5"], 2),
            (["show", FIRST, "--lyrics", "--score"], 2),
            (["edit", FIRST], 1),
        ):
            with self.subTest(args=args):
                self.compare(args, expected=code)
        result = self.compare(
            ["show", FIRST, "--json"],
            setup=lambda f: setattr(f, "error", "fixture conflict"),
            expected=1,
        )
        self.assertIn(b"fixture conflict", result.stderr)

    def test_ctrl_c_stops_own_song(self):
        fixture = Fixture()
        fixture.status = "running"
        self.server.fixture = fixture
        process = subprocess.Popen(
            [str(BINARY), "run", "Folk", "--json"],
            cwd=self.folder,
            env=self.env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            # Windows delivers a console interrupt to a process group of its own only.
            creationflags=subprocess.CREATE_NEW_PROCESS_GROUP if os.name == "nt" else 0,
        )
        try:
            deadline = time.monotonic() + 5
            while not fixture.writes and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertTrue(fixture.writes, "No song submitted")
            time.sleep(0.1)
            process.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGINT)
            stdout, stderr = process.communicate(timeout=5)
            self.assertEqual(process.returncode, 130, stderr)
            self.assertEqual(stdout, b"")
            self.assertIn((f"/api/sessions/{CREATED}/stop", {}), fixture.writes)
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()

    def test_serve_forwards_model_options_and_help(self):
        # Intercept only the Python executable boundary, without starting any models.
        capture = self.folder / "args.json"
        fake = self.stand_in_python(
            "fake-python",
            f"import json,sys\nopen({str(capture)!r},'w').write(json.dumps(sys.argv[1:]))\n",
        )
        # A private HOME too: the user's real settings (and a running service's library lock) must
        # not reach this test.
        env = dict(
            self.env,
            ACEMUSIC_PYTHON=str(fake),
            HOME=str(self.folder / "home"),
            XDG_CONFIG_HOME=str(self.folder / "config"),
            XDG_DATA_HOME=str(self.folder / "data"),
        )
        args = [
            "serve",
            "--models",
            "/models with spaces",
            "--bits",
            "8",
            "--backend",
            "mlx",
            "--target",
            "/lm",
            "--port",
            "8776",
        ]
        result, _ = self.invoke(args, env=env)
        self.assertEqual(result.returncode, 1, result.stderr)  # The capture-only executor exits before handshake.
        forwarded = json.loads(capture.read_text())
        self.assertEqual(forwarded[:2], ["-m", "acemusic.engine"])

        def given(value):
            # Windows resolves a rooted path against the program's current drive.
            return re.sub("^[A-Za-z]:", "", value.replace(chr(92), "/")) if os.name == "nt" else value

        for name in ("models", "bits", "backend", "target"):
            self.assertEqual(
                given(forwarded[forwarded.index("--" + name) + 1]),
                given(args[args.index("--" + name) + 1]),
            )
        self.assertNotIn("--port", forwarded)
        help_result, _ = self.invoke(["serve", "--help"])
        for option in (
            "--models",
            "--target",
            "--drafter",
            "--dit",
            "--decoder",
            "--bits",
            "--staged",
        ):
            self.assertIn(option.encode(), help_result.stdout)

    def test_host_and_idle_pipe(self):
        # ACEMUSIC_HOST selects the service, and ps never starts a service.
        result, _ = self.invoke(["ps", "--json"], env=self.env)
        self.assertEqual(json.loads(result.stdout)["host"], self.env["ACEMUSIC_HOST"])
        self.assertTrue(json.loads(result.stdout)["running"])
        self.server.fixture = Fixture()
        process = subprocess.Popen(
            [str(BINARY), "run", "Folk", "-o", "idle.flac", "--json"],
            cwd=self.folder,
            env=self.env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        try:
            # Keep stdin open without bytes, as an agent tool may do.
            process.wait(timeout=5)
            self.assertEqual(process.returncode, 0, process.stderr.read())
        finally:
            if process.poll() is None:
                process.kill()
                process.wait()
            process.stdin.close()
            process.stdout.close()
            process.stderr.close()

    def test_startup_failure_is_prompt_and_ps_does_not_start(self):
        import socket

        with socket.socket() as vacant:
            vacant.bind(("127.0.0.1", 0))
            port = vacant.getsockname()[1]
        marker = self.folder / "started"
        fake = self.stand_in_python(
            "failed-python",
            f"from pathlib import Path\nPath({str(marker)!r}).touch()\nraise SystemExit(7)\n",
        )
        env = dict(
            self.env,
            ACEMUSIC_HOST=f"http://127.0.0.1:{port}",
            ACEMUSIC_PYTHON=str(fake),
            HOME=str(self.folder / "home"),
            XDG_CONFIG_HOME=str(self.folder / "config"),
            XDG_DATA_HOME=str(self.folder / "data"),
        )
        result, _ = self.invoke(["ps", "--json"], env=env)
        self.assertFalse(json.loads(result.stdout)["running"])
        self.assertFalse(marker.exists())
        started = time.monotonic()
        result, _ = self.invoke(["run", "Folk", "--json"], env=env)
        self.assertEqual(result.returncode, 1)
        self.assertIn(b"exited before starting", result.stderr)
        self.assertLess(time.monotonic() - started, 5)
        self.assertTrue(marker.exists())

    def test_failed_export_preserves_existing_file(self):
        path = self.folder / "keep.flac"
        path.write_bytes(b"keep existing data")
        fixture = Fixture()
        route = fixture.route

        def failed_audio(method, target, body):
            if target.endswith("/flac"):
                return 500, {"error": "export failed"}
            return route(method, target, body)

        fixture.route = failed_audio
        self.server.fixture = fixture
        result = subprocess.run(
            [str(BINARY), "export", FIRST, "-o", str(path), "--json"],
            cwd=self.folder,
            env=self.env,
            capture_output=True,
            timeout=5,
        )
        self.assertEqual(result.returncode, 1)
        self.assertEqual(path.read_bytes(), b"keep existing data")
        self.assertFalse(list(self.folder.glob(".*.tmp")))

    def test_non_finite_time_never_becomes_an_unspecified_duration(self):
        for value in ("NaN", "inf", "-inf"):
            result, writes = self.invoke(["run", "Folk", "--duration", value, "--json"])
            # Both parsers treat bare -inf as an option, so its argument-error code is 2.
            self.assertEqual(result.returncode, 2 if value == "-inf" else 1)
            self.assertEqual(writes, [])
            if value != "-inf":
                self.assertIn(b"finite", result.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
