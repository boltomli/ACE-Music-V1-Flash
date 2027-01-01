"""What somebody made in the Studio outlives what goes wrong there: a task that fails, one that is
cancelled, and a service that ends in the middle of one. The models are stand-ins.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_stems_service.py"
"""

import json
import sys
import unittest

from tests.assistant_service import BINARY, ServiceTest


@unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
class StemsServiceTest(ServiceTest):
    def setUp(self):
        self.prepare(ACEMUSIC_AUDIOCPP_SERVER=sys.executable)
        folder = self.models / "audio.cpp"
        folder.mkdir()
        for name, kind in (("htdemucs", "sep"), ("rosvot", "midi"), ("soulx_svc", "svc")):
            (folder / name).mkdir()
            (folder / f"{name}.json").write_text(json.dumps({"kind": kind, "family": name, "backend": "cpu", "path": name}))
        self.again()
        song = self.call("/api/sessions", {"caption": "audible", "duration": 0.1})["id"]
        self.wait(lambda: self.call(f"/api/sessions/{song}")["status"] == "complete")
        self.stems = f"/api/sessions/{song}/stems"
        self.folder = self.root / "audio/versions" / song
        self.run_task("", status="complete")

    def again(self, **env):
        """The service once more, with a stand-in that behaves like this."""
        self.env.update({"FAKE_TRACK_SECONDS": "0", "FAKE_TRACK_FAIL": "", **env})
        self.serve("--models", str(self.models))

    def state(self):
        return self.call(self.stems)

    def run_task(self, path, status=None, **data):
        reply = self.call(self.stems + path, data)
        self.assertNotIn("error", reply)
        if status:
            self.wait(lambda: "running" not in ((now := self.state())["status"], now.get("job", {}).get("status")))
            found = self.state()
            self.assertEqual(found["job"]["status"] if path else found["status"], status, found)

    def end_at_once(self):
        """As if the computer went off."""
        self.service.kill()
        self.service.wait()

    def notes(self):
        reply = self.call(f"{self.stems}/vocals/notes")
        return [note for part in reply["parts"] for note in part["notes"]]

    def test_notes_as_the_model_wrote_them_outlive_a_transcription_that_fails(self):
        self.run_task("/vocals/notes", status="complete")
        written = self.notes()
        self.call(f"{self.stems}/vocals/notes", {"parts": [{"notes": [[1, 2, 72, 90]]}]})
        self.assertEqual(self.notes(), [[1, 2, 72, 90]])
        self.end()
        self.again(FAKE_TRACK_FAIL="midi")
        self.run_task("/vocals/notes", status="failed")
        self.assertEqual(self.notes(), [[1, 2, 72, 90]])
        self.end()
        self.again(FAKE_TRACK_SECONDS="30")
        self.run_task("/vocals/notes")
        self.call(f"{self.stems}/cancel", {})
        self.wait(lambda: self.state()["job"]["status"] == "cancelled")
        self.call(f"{self.stems}/vocals/notes", {"revert": True})
        self.assertEqual(self.notes(), written)
        # Notes that were written anew are what a later edit goes back to.
        self.call(f"{self.stems}/vocals/notes", {"parts": [{"notes": [[1, 2, 72, 90]]}]})
        self.end()
        self.again()
        self.run_task("/vocals/notes", status="complete")
        self.assertFalse(list(self.folder.glob("notes/*.original.*")))

    def test_stems_outlive_a_service_that_ends_while_they_are_separated_again(self):
        self.run_task("/vocals/convert", status="complete", reference={"song": self.folder.name, "track": "vocals"})
        before = self.state()
        self.end()
        self.again(FAKE_TRACK_SECONDS="30")
        self.run_task("")
        self.assertEqual(self.state()["status"], "running")
        (self.folder / "stems-partial").mkdir(exist_ok=True)
        self.end_at_once()
        self.again()
        now = self.state()
        self.assertEqual((now["status"], now["stems"]), ("complete", before["stems"]))
        self.assertEqual(now["last_attempt"]["status"], "failed")
        self.assertIn("stopped", now["last_attempt"]["error"])
        self.assertFalse((self.folder / "stems-partial").exists())
        self.run_task("", status="complete")
        self.assertNotIn("last_attempt", self.state())

    def test_a_song_can_be_worked_on_after_the_service_ended_in_a_task(self):
        self.end()
        self.again(FAKE_TRACK_SECONDS="30")
        self.run_task("/vocals/notes")
        self.end_at_once()
        self.again()
        self.assertEqual(self.state()["job"]["status"], "failed")
        self.run_task("/vocals/notes", status="complete")
        self.run_task("", status="complete")


if __name__ == "__main__":
    unittest.main()
