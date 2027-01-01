"""The lyrics of a song in time with its singing: through the service and the command line. The
recognizer is a stand-in that hears "Hello" at 0.5 s and "again" at 65.25 s.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_timed_lyrics_service.py"
"""

import json
import subprocess
import sys
import unittest
import urllib.request

from tests.assistant_service import BINARY, ServiceTest

LYRICS = "[Verse]\nHello\n\n[Chorus]\nAgain!\n\n[Outro]\nNobody sang these words"


@unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
class TimedLyricsTest(ServiceTest):
    def setUp(self):
        self.prepare(ACEMUSIC_AUDIOCPP_SERVER=sys.executable)
        folder = self.models / "audio.cpp"
        folder.mkdir()
        for name, kind in (("htdemucs", "sep"), ("qwen3-asr", "asr")):
            (folder / name).mkdir()
            (folder / name / "aligner.gguf").touch()
            recipe = {"kind": kind, "family": name.replace("-", "_"), "backend": "cpu", "path": name}
            (folder / f"{name}.json").write_text(json.dumps({**recipe, "aligner": f"{name}/aligner.gguf"}))
        self.again()

    @property
    def address(self):
        return f"http://127.0.0.1:{self.port}"

    def again(self, **env):
        self.env.update({"FAKE_TRACK_SECONDS": "0", "FAKE_TRACK_FAIL": "", **env})
        self.serve("--models", str(self.models))

    def song(self, lyrics=LYRICS):
        song = self.call("/api/sessions", {"caption": "audible", "lyrics": lyrics, "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        return f"/api/sessions/{song}"

    def done(self, song):
        self.wait(lambda: self.call(f"{song}/timed-lyrics")["job"]["status"] != "running")
        return self.call(f"{song}/timed-lyrics")

    def test_a_song_is_heard_once_and_its_own_lyrics_get_the_times(self):
        song = self.song()
        before = self.call(f"{song}/timed-lyrics")
        self.assertEqual((before["lines"], before["sung"], before["source"], before["job"]), ([], 3, "mix", None))
        self.assertIn("error", self.call(f"{song}/timed-lyrics.lrc"))
        self.assertEqual(self.call(f"{song}/timed-lyrics", {})["job"]["status"], "running")
        after = self.done(song)
        self.assertEqual((after["track"], after["model"], after["language"]), ("mix", "qwen3-asr", "English"))
        self.assertEqual(
            [(line["row"], line["text"], line["start"], line["estimated"]) for line in after["lines"]],
            [(1, "Hello", 0.5, False), (4, "Again!", 65.25, False)],
        )
        with urllib.request.urlopen(self.address + f"{song}/timed-lyrics.lrc") as reply:
            self.assertRegex(reply.headers["Content-Disposition"], r'filename="acemusic-\w{8}\.lrc"')
            lines = reply.read().decode().splitlines()
        self.assertEqual(lines[1:], ["[00:00.50]Hello", "[00:02.00]", "[01:05.25]Again!", "[01:07.00]"])
        # The voice alone is better, when there is one, and what the editor heard counts as well.
        self.call(f"{song}/stems", {})
        self.wait(lambda: self.call(f"{song}/stems")["status"] == "complete")
        self.assertEqual(self.call(f"{song}/timed-lyrics")["source"], "vocals")
        self.assertEqual(self.call(f"{song}/timed-lyrics")["track"], "mix")
        self.call(f"{song}/stems/vocals/lyrics", {})
        self.assertEqual(self.done(song)["track"], "vocals")

    def test_what_cannot_be_heard_says_so(self):
        silent = self.song("[Instrumental]")
        self.assertEqual(self.call(f"{silent}/timed-lyrics")["sung"], 0)
        self.assertEqual(self.call(f"{silent}/timed-lyrics", {})["error"], "This song has no lyrics to sing")
        score = self.call("/api/sessions", {"caption": "No sound comes of this", "lyrics": LYRICS, "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{score}")["status"] == "complete")
        found = self.call(f"/api/sessions/{score}/timed-lyrics")
        self.assertEqual((found["sung"], found["source"]), (3, None))
        song = self.song()
        self.assertIn("separated voice", self.call(f"{song}/stems/mix/lyrics", {})["error"])
        self.end()
        self.again(FAKE_TRACK_FAIL="asr")
        self.call(f"{song}/timed-lyrics", {})
        failed = self.done(song)
        self.assertEqual((failed["job"]["status"], failed["lines"]), ("failed", []))
        self.assertIn("memory", failed["job"]["error"])
        self.end()
        self.again(FAKE_TRACK_SECONDS="30")
        self.call(f"{song}/timed-lyrics", {})
        self.assertTrue(self.call(f"{song}/stems/cancel", {})["cancelled"])
        self.assertEqual(self.done(song)["job"]["status"], "cancelled")

    def test_the_command_line_prints_or_saves_the_file(self):
        song = self.song().rsplit("/", 1)[1]

        def run(*args):
            command = [str(BINARY), "lyrics", song, *args]
            return subprocess.run(command, env={**self.env, "ACEMUSIC_HOST": self.address}, capture_output=True, text=True, encoding="utf-8")

        printed = run()
        self.assertEqual(printed.returncode, 0, printed.stderr)
        self.assertIn("[00:00.50]Hello\n", printed.stdout)
        self.assertIn("2 of 3 lines have a time, 0 of them estimated", printed.stderr)
        target = self.root / "words" / "song.lrc"
        saved = run("-o", str(target), "--json")
        self.assertEqual(saved.returncode, 0, saved.stderr)
        self.assertEqual(json.loads(saved.stdout)["file"], str(target.resolve()))
        self.assertNotIn("Listening", saved.stderr, "the song was heard already")
        self.assertIn("[01:05.25]Again!", target.read_text("utf-8"))
        self.assertIn("Listening", run("--again").stderr)


if __name__ == "__main__":
    unittest.main()
