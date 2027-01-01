"""Songs made by the ACE Music API, against a stand-in service: nothing is sent or paid."""

import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, sleep
import unittest
from unittest.mock import patch

import numpy as np

from acemusic.backend import acemusic_api as online
from acemusic.engine import Computation
from tests.fake_song_api import KEY, SongApi, recording

BINARY = Path(__file__).resolve().parents[2] / "target/debug" / ("acemusic.exe" if os.name == "nt" else "acemusic")


class ApiTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.facts = []

    def service(self, **settings):
        api = SongApi(**settings)
        self.addCleanup(api.close)
        for change in (
            patch.dict(os.environ, {"ACE_API_BASE_URL": api.url, "ACE_API_KEY": KEY, "ACEMUSIC_KEYS": str(self.root / "keys.json")}),
            patch.object(online, "POLL", 0.05),
        ):
            change.start()
            self.addCleanup(change.stop)
        return api

    def song(self, pipeline, attempt=1, checkpoint=None, name="a", **values):
        options = pipeline.normalize(dict(dict(caption="Calm piano", lyrics="[Verse]\nHello"), **values))["options"]
        session = Computation(self.root, options, name * 32, attempt, self.facts.append)
        if checkpoint:
            session.load(checkpoint)
        return session

    def audio(self, session):
        return np.fromfile(session.pcm, "<f4").reshape(-1, 2)

    def events(self, name):
        return [f["data"] for f in self.facts if f["kind"] == "progress" and f["data"]["event"] == name]

    def test_request_fields(self):
        self.service()
        old, new = (online.Pipeline(version) for version in online.VERSIONS)
        body = old.body(old.normalize(dict(caption=" Pop ", lyrics="[Verse]\nHi", duration=60))["options"])
        self.assertEqual(body, {"capability": "song_generate", "params": {
            "model": "acemusic1.0", "caption": "Pop", "formats": ["flac"], "lyrics": "[Verse]\nHi",
            "duration_sec": 60, "stream": True}})
        plain = old.body(old.normalize(dict(caption="Pop", lyrics="[Instrumental]", streaming=False))["options"])["params"]
        self.assertEqual(plain, {"model": "acemusic1.0", "caption": "Pop", "formats": ["flac"], "instrumental": True})
        score = 'X:1\nM:4/4\nL:1/8\nK:C\n"C"CDEF GABc|'
        made = new.normalize(dict(caption="Pop", score=score, abc=True))["options"]
        self.assertEqual(made["score"], score)
        self.assertEqual(new.body(made)["params"]["abc"], online.two_voices(score))
        for wrong in (dict(score=score), dict(bpm=90), dict(keyscale="C"), dict(duration=20), dict(duration=361),
                      dict(max_duration=60), dict(caption="x" * 2001), dict(abc=True), dict(music=False)):
            with self.subTest(wrong), self.assertRaises(ValueError):
                old.normalize(dict(dict(caption="Pop"), **wrong))
        with patch.dict(os.environ, {"ACE_API_KEY": ""}), self.assertRaisesRegex(ValueError, "API key first"):
            old.normalize(dict(caption="Pop"))

    def test_a_saved_key_wins_and_is_read_again(self):
        self.service()
        self.assertEqual(online.api_key(), KEY)
        (self.root / "keys.json").write_text(json.dumps({"acemusic": "saved"}))
        self.assertEqual(online.api_key(), "saved")

    def test_only_https_or_this_computer(self):
        for base, right in (("http://example.com", False), ("https://example.com/", True), ("http://127.0.0.1:1", True)):
            with patch.dict(os.environ, {"ACE_API_BASE_URL": base}):
                if right:
                    self.assertEqual(online.address(), base.rstrip("/"))
                else:
                    self.assertRaises(ValueError, online.address)

    def test_a_song_is_played_while_it_is_made_and_ends_lossless(self):
        api = self.service(seconds=12, working=2.0)
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline)
        pipeline.run(session)
        self.assertEqual(session.status, "complete")
        heard = self.events("audio")
        self.assertGreater(len(heard), 2)
        for before, after in zip(heard, heard[1:-1]):
            self.assertEqual(before["end"], after["start"])
        self.assertEqual((heard[-1]["start"], heard[-1]["replaced"]), (0, True))
        self.assertGreaterEqual(heard[-1]["end"], heard[-2]["end"])
        import soundfile
        from io import BytesIO

        lossless = soundfile.read(BytesIO(api.flac), dtype="float32")[0]
        np.testing.assert_array_equal(self.audio(session)[: len(lossless)], lossless)
        self.assertEqual(session.pcm.stat().st_size, session.timeline.committed * 8)
        self.assertNotIn(KEY, (session.directory / "api-task.json").read_text() + json.dumps(self.facts))

    def test_a_piece_that_is_still_arriving_decodes_like_the_whole(self):
        data = recording(8, "MP3")
        whole = online.decode(data)
        part = online.decode(data[: len(data) // 2])[: -online.UNSETTLED]
        self.assertGreater(len(part), 48000)
        np.testing.assert_allclose(part, whole[: len(part)], atol=1e-6)
        self.assertIsNone(online.decode(b"\xff\xfb"))

    def test_waits_for_a_busy_service_and_submits_the_same_task(self):
        api = self.service(refusals=[(429, "busy", dict(retry_after_sec=0.05)), (502, "unsure", {}), (503, "later", {})])
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline, streaming=False)
        pipeline.run(session)
        self.assertEqual(session.status, "complete")
        self.assertEqual(len(api.tasks), 1)
        self.assertGreaterEqual(len(api.requests), 3)
        self.assertEqual(len({json.dumps(request) for request in api.requests}), 1)

    def test_an_ordinary_score_is_sent_with_the_two_voices(self):
        plain = 'T:Waltz\nM:3/4\nL:1/8\nQ:1/4=100\nK:G\nP:Verse\n"G"G2 B2 d2|"D/F#"d6||\nw:Snow falls down\n[P:Chorus]\nM:4/4\nc8|d8|]'
        self.assertEqual(online.two_voices(plain).splitlines(), [
            "X:1", "T:", "M:3/4", "L:1/8", "Q:1/4=100", "V: Vocal", "V: Ins", "K:G",
            "% verse", "V: Vocal", '"G"G2 B2 d2|"D/F#"d6|', "V: Ins", "Z2|",
            "% chorus", "V: Vocal", "M:4/4", "c8|d8|", "V: Ins", "M:4/4", "Z2|"])
        self.assertIn("M:4/4\nL:1/8\nV: Vocal", online.two_voices("M:C\nK:C\nC8|"))
        self.assertIn("L:1/16", online.two_voices("M:2/4\nK:C\nC8|"))
        two = "X:1\nM:4/4\nL:1/8\nV: Vocal\nV: Ins\nK:C\nV: Vocal\nC8|\nV: Ins\nZ|\n"
        self.assertEqual(online.two_voices(two), two)
        # A pasted melody often has no key line. It used to raise while unpacking the split.
        bare = online.two_voices("CDEF GABc|")
        self.assertIn("K:C\n", bare)
        self.assertIn("V: Vocal\nCDEF GABc|\n", bare)
        self.assertIn("V: Ins\nZ1|\n", bare)
        filed = online.two_voices("X:1\nT:Waltz\nM:3/4\nL:1/8\nCDEF|")
        self.assertIn("M:3/4\nL:1/8\n", filed)
        self.assertIn("K:C\n", filed)
        self.assertIn("V: Vocal\nCDEF|\n", filed)
        # L: and Q: after the key are the unit the notes were written in, not the 1/8 default.
        timed = online.two_voices("X:1\nM:4/4\nK:C\nL:1/16\nQ:1/4=90\nC16|")
        self.assertIn("L:1/16\nQ:1/4=90\nV: Vocal\nV: Ins\nK:C\n", timed)
        self.assertIn("V: Vocal\nC16|\n", timed)
        self.assertNotIn("L:1/8", timed)

    def test_a_refusal_fails_in_the_words_of_the_service_without_the_key(self):
        api = self.service(refusals=[(402, "Insufficient balance", {})])
        pipeline = online.Pipeline("acemusic1.0")
        with self.assertRaisesRegex(RuntimeError, "balance is too low"):
            pipeline.run(self.song(pipeline))
        self.assertEqual((len(api.requests), len(api.tasks)), (1, 0))
        with patch.dict(os.environ, {"ACE_API_KEY": "another"}), self.assertRaises(RuntimeError) as wrong:
            pipeline.run(self.song(pipeline))
        self.assertIn("does not accept this key", str(wrong.exception))
        self.assertNotIn("another", str(wrong.exception))

    def test_a_failed_task_is_tried_again_as_a_new_one(self):
        again = dict(message="hiccup", retryable=True)
        api = self.service(failures=[again])
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline, streaming=False)
        pipeline.run(session)
        self.assertEqual((session.status, len(api.tasks)), ("complete", 2))
        api.failures[:] = [dict(message="Lyrics too long", retryable=False)]
        with self.assertRaisesRegex(RuntimeError, "Lyrics too long"):
            pipeline.run(self.song(pipeline, name="b", streaming=False))

    def test_a_song_made_anew_is_not_played_after_the_beginning_of_the_first(self):
        api = self.service(seconds=12, working=3.0, failures=[dict(message="hiccup", retryable=True)])
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline)
        pipeline.run(session)
        self.assertEqual((session.status, len(api.tasks)), ("complete", 2))
        audio = self.events("audio")
        # Pieces of the first one, and then the finished second one in their place.
        self.assertGreater(len(audio), 1)
        self.assertLess(audio[-2]["end"], 12 * 48000)
        self.assertTrue(audio[-1]["replaced"])
        heard = json.loads((session.directory / "api-task.json").read_text())["after"]
        self.assertEqual(heard, audio[-2]["end"])

    def test_a_paused_song_goes_on_with_its_task(self):
        api = self.service(seconds=12, working=3.0)
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline)
        thread = Thread(target=pipeline.run, args=(session,))
        thread.start()
        deadline = monotonic() + 10
        while not session.timeline.committed and monotonic() < deadline:
            sleep(0.02)
        session.request_cancel()
        thread.join(5)
        self.assertEqual(session.status, "paused")
        self.assertTrue(session.timeline.committed)
        saved = [f for f in self.facts if f["kind"] == "checkpoint"]
        # Killed at any moment, the song would have come back paused.
        self.assertEqual({fact["status"] for fact in saved}, {"paused"})
        resumed = self.song(pipeline, attempt=2, checkpoint=saved[-1]["file"])
        self.assertEqual(resumed.timeline.committed, session.timeline.committed)
        pipeline.run(resumed)
        self.assertEqual((resumed.status, len(api.requests), len(api.tasks)), ("complete", 1, 1))

    def test_a_lost_connection_pauses_a_paid_song(self):
        api = self.service(working=60)
        pipeline = online.Pipeline("acemusic1.0")
        session = self.song(pipeline, streaming=False)
        with patch.object(online, "SILENCE", 0.2):
            thread = Thread(target=pipeline.run, args=(session,))
            thread.start()
            while not api.tasks:
                sleep(0.02)
            sleep(0.2)
            api.reachable = False
            thread.join(10)
        self.assertEqual(session.status, "paused")
        self.assertIn("could not be reached", self.events("error")[0]["message"])

    @unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
    def test_an_assistant_orders_nothing_before_the_user_agreed(self):
        (self.root / "acemusic").mkdir()
        for name in ("acemusic", "."):
            (self.root / name / "settings.json").write_text('{"launch": {"model": "acemusic-api"}}')
        call = {"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                "params": {"name": "make_song", "arguments": {"description": "Pop", "folder": str(self.root / "songs")}}}
        # Nothing listens on this port, so the saved model decides.
        env = dict(os.environ, HOME=str(self.root), USERPROFILE=str(self.root), XDG_CONFIG_HOME=str(self.root),
                   APPDATA=str(self.root), ACEMUSIC_HOST="http://127.0.0.1:9")
        with subprocess.Popen([BINARY, "mcp"], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as program:
            print(json.dumps(call), file=program.stdin, flush=True)
            result = json.loads(program.stdout.readline())["result"]
        self.assertTrue(result["isError"])
        self.assertIn("Nothing was ordered", result["content"][0]["text"])
        self.assertFalse((self.root / "songs").exists())


if __name__ == "__main__":
    unittest.main()
