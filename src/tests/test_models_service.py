"""The service's one list of models: what it lists, how it installs a model and how it takes one into
use, by the page's routes and by the assistant's tools. The hub, the engines and pi are stand-ins, and
a model is a few bytes.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_models_service.py"
"""

import hashlib
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import shutil
import sys
import threading
import unittest
import urllib.request

from tests.assistant_service import BINARY, ROOT, ServiceTest

PIN = "b677fc9b7517"

def family(name, title, task, *packages, gated=False):
    """A model family as audio.cpp describes it, with packages of one file."""
    return {
        "family": name,
        "display_name": title,
        "description": f"{title} of nobody",
        "tasks": [task],
        "modes": ["offline"],
        "package_defaults": {
            "download": {"kind": "huggingface_snapshot", "repo": f"test/{name}", "gated": gated}
        },
        "packages": [
            {"id": one, "display_name": one, "files": [f"{one}.gguf"], "target_directory": one, "format": "gguf"}
            for one in packages
        ],
    }


FAMILIES = [
    family("htdemucs", "Splitter", "sep", "split_a", "split_b"),
    family("heartmula", "Tunes", "music", "tunes"),
    family("rosvot", "Notes", "midi", "closed", gated=True),
]


WRITERS = json.loads((ROOT / "src/crates/acemusic/assets/writers.json").read_text(encoding="utf-8"))["models"]
# One that is small enough for every computer.
WRITER_ID, WRITER = min(WRITERS.items(), key=lambda one: one[1]["files"][0]["size"])


class Hub(BaseHTTPRequestHandler):
    """A repository for each family. The file of `split_b` stops half way until the gate opens."""

    gate = threading.Event()
    # Whether whoever fetched a writing model has hung up.
    left = threading.Event()

    def log_message(self, *_):
        pass

    @staticmethod
    def weights(name):
        return name.encode() * 4000

    def do_GET(self):
        if "rosvot" in self.path:
            return self.send_error(401)
        if self.path.startswith("/api/models/"):
            one = next(one for one in FAMILIES if f"/{one['family']}/" in self.path)
            files = []
            for package in one["packages"]:
                data = self.weights(package["files"][0])
                digest = hashlib.sha256(data).hexdigest()
                files.append(
                    {
                        "type": "file",
                        "path": package["files"][0],
                        "size": len(data),
                        "lfs": {"oid": digest, "size": len(data)},
                    }
                )
            return self.send(json.dumps(files).encode())
        name = urllib.request.unquote(self.path.split("?")[0].rsplit("/", 1)[1])
        if name == WRITER["files"][0]["path"]:
            return self.send_for_ever(WRITER["files"][0]["size"])
        data = self.weights(name)
        begin = 0
        if (span := self.headers.get("Range", "")).startswith("bytes="):
            begin = int(span[6:].split("-")[0])
        self.send(data, begin, slow=name == "split_b.gguf")

    def send_for_ever(self, size):
        """Gigabytes at the pace of a slow line."""
        self.send_response(200)
        self.send_header("Content-Length", str(size))
        self.end_headers()
        try:
            while not self.gate.wait(0.05):
                self.wfile.write(bytes(100_000))
        except OSError:
            self.left.set()

    def send(self, data, begin=0, slow=False):
        self.send_response(206 if begin else 200)
        if begin:
            self.send_header("Content-Range", f"bytes {begin}-{len(data) - 1}/{len(data)}")
        self.send_header("Content-Length", str(len(data) - begin))
        self.end_headers()
        half = max(begin, len(data) // 2) if slow else len(data)
        try:
            self.wfile.write(data[begin:half])
            self.wfile.flush()
            if slow:
                self.gate.wait(30)
                self.wfile.write(data[half:])
        except OSError:
            pass  # The download was stopped.


@unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
class ModelsServiceTest(ServiceTest):
    def setUp(self):
        Hub.gate.clear()
        Hub.left.clear()
        self.addCleanup(Hub.gate.set)
        self.prepare(
            ACEMUSIC_DOWNLOAD_SOURCE="official",
            HF_ENDPOINT=self.stand_in(Hub),
            ACE_API_BASE_URL="http://127.0.0.1:9",
            # An engine is there already; nobody starts it here.
            ACEMUSIC_LLAMA_SERVER=sys.executable,
        )
        self.env.pop("HF_TOKEN", None)
        self.install_engine()
        self.serve("--models", str(self.models))
        self.ready()

    def install_engine(self):
        """An audio.cpp of the wanted revision, which nobody starts here."""
        engine = self.root / ".local/share/acemusic/audiocpp" / PIN
        (engine / "model_specs").mkdir(parents=True)
        (engine / ("audiocpp_server.exe" if os.name == "nt" else "audiocpp_server")).write_bytes(b"")
        names = ",".join(one["family"] for one in FAMILIES)
        build = {"revision": PIN, "backend": "cpu", "families": names}
        (engine / "build.json").write_text(json.dumps(build))
        for one in FAMILIES:
            (engine / "model_specs" / f"{one['family']}.json").write_text(json.dumps(one))

    def ready(self):
        self.wait(lambda: (self.info() or {}).get("readiness") == "ready")

    def model(self, name):
        (found,) = [one for one in self.call("/api/models")["models"] if one["id"] == name]
        return found

    def installing(self, name):
        return next((one for one in self.call("/api/models")["installs"] if one["id"] == name), None)

    def settings(self):
        return json.loads((self.config / "settings.json").read_text(encoding="utf-8"))

    def test_one_list_holds_the_models_of_every_part_of_the_program(self):
        models = self.call("/api/models")["models"]
        by_id = {one["id"]: one for one in models}
        self.assertEqual(len(by_id), len(models))
        kinds = {one["kind"] for one in models}
        for kind in ("music", "picture", "video", "stems", "notes", "cover", "encoder", "writing"):
            self.assertIn(kind, kinds)
        self.assertTrue(by_id["flash"]["used"])
        self.assertFalse(by_id["flash"]["installed"])
        self.assertIsNone(by_id["flash"]["download"], "only the hub knows its size")
        self.assertEqual((by_id["yue2"]["license"], by_id["yue2"]["commercial"]), ("CC-BY-NC-4.0", "no"))
        self.assertGreater(by_id["yue2"]["download"], 10**9)
        self.assertTrue(by_id["acemusic1.0"]["online"])
        self.assertTrue(by_id["cpp-midi-closed"]["gated"])
        # For somebody who needs a smaller one: what a model of audio.cpp weighs, where that is known.
        self.assertEqual((by_id["cpp-sep-split_a"]["family"], by_id["cpp-sep-split_a"]["size"]), ("htdemucs", None))
        self.assertGreater(max(one["size"] or 0 for one in models), 10**8)
        self.assertEqual((by_id["yue2"]["family"], by_id["yue2"]["size"]), ("", None))
        steps = [one for one in models if one["id"].startswith("ace-step-1.5-")]
        self.assertEqual([one["id"] for one in steps if one["recommended"]], ["ace-step-1.5-4b-xl-sft"])
        self.assertEqual(self.call("/api/models")["installs"], [])

    def test_a_model_is_downloaded_beside_the_running_service_and_then_used(self):
        answer = self.call("/api/models", {"install": "cpp-sep-split_a"})
        self.assertNotIn("error", answer)
        self.wait(lambda: self.installing("cpp-sep-split_a")["status"] != "running")
        done = self.installing("cpp-sep-split_a")
        self.assertEqual((done["status"], done["error"]), ("complete", None))
        self.assertEqual((done["bytes"], done["bytes_done"]), (len(Hub.weights("split_a.gguf")),) * 2)
        self.assertTrue((self.models / "audio.cpp/packages/split_a/split_a.gguf").is_file())
        one = self.model("cpp-sep-split_a")
        self.assertTrue(one["installed"] and one["used"])
        self.assertEqual(self.settings()["audio_tools"], {"sep": "cpp-sep-split_a"})

        # The second waits half way: it is followed, another has to wait, and it can be stopped.
        self.call("/api/models", {"install": "cpp-sep-split_b"})
        self.wait(lambda: self.installing("cpp-sep-split_b")["bytes_done"])
        self.assertNotIn("error", self.call("/api/models", {"install": "cpp-sep-split_b"}))
        refused = self.call("/api/models", {"install": "cpp-music-tunes"})
        self.assertIn("still being downloaded", refused["error"])
        self.assertIsNone(self.installing("cpp-music-tunes"))
        self.assertNotIn("error", self.call("/api/models", {"cancel": "cpp-sep-split_b"}))
        self.wait(lambda: self.installing("cpp-sep-split_b")["status"] == "cancelled")
        self.assertFalse(self.model("cpp-sep-split_b")["installed"])
        self.assertIn("not being downloaded", self.call("/api/models", {"cancel": "cpp-sep-split_b"})["error"])

        # What arrived is kept. The one that came last is used, until the user chooses the other.
        Hub.gate.set()
        self.call("/api/models", {"install": "cpp-sep-split_b"})
        self.wait(lambda: self.installing("cpp-sep-split_b")["status"] == "complete")
        self.assertTrue(self.model("cpp-sep-split_b")["used"])
        self.assertNotIn("error", self.call("/api/models", {"use": "cpp-sep-split_a"}))
        self.assertEqual(self.settings()["audio_tools"], {"sep": "cpp-sep-split_a"})
        self.assertFalse(self.model("cpp-sep-split_b")["used"])

    def test_a_model_that_is_not_given_away_sends_the_user_to_setup(self):
        self.call("/api/models", {"install": "cpp-midi-closed"})
        self.wait(lambda: self.installing("cpp-midi-closed")["status"] != "running")
        failed = self.installing("cpp-midi-closed")
        self.assertEqual(failed["status"], "failed")
        self.assertIn("Setup", failed["error"])
        self.assertIn("https://huggingface.co/test/rosvot", failed["error"])
        for wish in ({"use": "cpp-midi-closed"}, {"use": "acemusic1.0"}, {"install": "acemusic1.0"}):
            self.assertIn("error", self.call("/api/models", wish))
        self.assertIn("no model", self.call("/api/models", {"use": "suno"})["error"])

    def test_another_music_model_starts_the_service_again_once(self):
        starts = self.root / "audio/engine-starts.jsonl"
        count = len(starts.read_text().splitlines())
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        self.assertFalse(self.model("cpp-music-tunes")["used"], "a music model is chosen, not taken")
        self.assertEqual(self.call("/api/models", {"use": "cpp-music-tunes"}), {"restarting": True})
        self.wait(lambda: len(starts.read_text().splitlines()) > count)
        self.ready()
        self.assertTrue(self.model("cpp-music-tunes")["used"])
        self.assertEqual(self.settings()["launch"]["audiocpp"], "cpp-music-tunes")
        # The same choice again changes nothing.
        count = len(starts.read_text().splitlines())
        self.assertIn("models", self.call("/api/models", {"use": "cpp-music-tunes"}))
        self.assertEqual(self.call("/api/info")["readiness"], "ready")
        self.assertEqual(len(starts.read_text().splitlines()), count)

    def test_a_writing_model_is_not_fetched_by_a_service_that_has_ended(self):
        starts = self.root / "audio/engine-starts.jsonl"
        count = len(starts.read_text().splitlines())
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        self.assertNotIn("error", self.call("/api/language", {"pull": WRITER_ID}))
        self.wait(lambda: self.call("/api/language")["pull"]["done"])
        # The settings of the page do not wait for a download, as the list of models does.
        change = {"models": str(self.models), "audio": str(self.root / "audio")}
        change["launch"] = {"model": "audiocpp", "audiocpp": "cpp-music-tunes"}
        self.assertEqual(self.call("/api/settings", change), {"restarting": True})
        self.wait(lambda: len(starts.read_text().splitlines()) > count)
        self.ready()
        self.assertTrue(Hub.left.wait(10), "two services would write one file")
        # What arrived is there for the next one.
        self.assertIsNone(self.call("/api/language")["pull"])
        self.assertNotIn("error", self.call("/api/language", {"pull": WRITER_ID}))
        self.wait(lambda: self.call("/api/language")["pull"]["done"])

    def test_another_music_model_waits_for_what_a_restart_would_end(self):
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        change = lambda: self.call("/api/models", {"use": "cpp-music-tunes"}).get("error", "")

        # The first clip is being made, and the second waits for it.
        project = {"version": 1, "name": "Film", "width": 1920, "height": 1080, "fps": 30, "volume": 1}
        project |= {"tracks": [{"id": "sound", "kind": "sound"}], "clips": []}
        place = f"/api/projects/{self.call('/api/projects', {'project': project})['id']}/make"
        clip = {"kind": "music", "text": "slow waltz", "seconds": 60}
        self.assertNotIn("error", self.call(place, {"items": [clip, clip]}))
        self.assertIn("Clips for a project are still being made (2)", change())
        for job in self.call(place)["jobs"]:
            self.assertNotIn("error", self.call(place, {"cancel": job["clip"]}))
        self.wait(lambda: "Clips" not in change() and "song" not in change())

        # Nothing but the choice itself: the service has begun anew for it.
        self.wait(self.gone)

    def gone(self):
        try:
            return self.call("/api/launch").get("audiocpp") == "cpp-music-tunes"
        except OSError:
            return False

    # The assistant's tools

    def say(self, *turns):
        """Begin a conversation in which the model does this."""
        self.far()
        return self.call("/api/assistant", {"text": json.dumps({"turns": turns})})["id"]

    def answers(self):
        """What the tools told the model."""
        lines = self.heard.read_text(encoding="utf-8").splitlines()
        return [note["answer"] for note in map(json.loads, lines) if "answer" in note]

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_the_assistant_installs_only_what_the_user_agrees_to(self):
        install = ["install_model", {"id": "cpp-sep-split_a"}]
        talk = self.say(
            {"calls": [["list_models", {}], ["list_models", {"kind": "stems"}]]},
            {"calls": [install]},
            {"calls": [install]},
            {"calls": [install, ["use_model", {"id": "cpp-sep-split_a"}], ["use_model", {"id": "yue2"}]]},
            {"say": "Done."},
        )
        for agree in (False, True):
            asking = self.wait(lambda: self.see(talk)["asking"])
            self.assertEqual((asking["kind"], asking["bytes"]), ("install", len(Hub.weights("split_a.gguf"))))
            self.assertIn("Splitter", asking["name"])
            self.assertEqual(asking["license"], "MIT (Meta Demucs)")
            self.assertFalse((self.models / "audio.cpp/packages").exists())
            self.call("/api/assistant", {"talk": talk, "agree": agree, "ask": asking["ask"]})
            self.wait(lambda: (self.see(talk)["asking"] or {}).get("ask") != asking["ask"])
        view = self.settled(talk)
        self.assertIsNone(view["error"])
        outline, stems, declined, installed, again, used, missing = self.answers()
        self.assertIn("music (songs): in use flash", outline)
        self.assertIn("cpp-sep-split_a | Splitter", stems)
        self.assertIn("does not want", declined)
        self.assertIn("is installed", installed)
        self.assertIn("ready already", again)
        self.assertIn("in use for", used)
        self.assertIn("not installed", missing)
        self.assertIn("without use_model", installed)
        cards = [message["card"]["models"] for message in view["messages"] if message.get("card")]
        self.assertEqual(cards[-1][0]["id"], "cpp-sep-split_a")
        self.assertTrue(cards[-1][0]["used"])

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_the_assistant_takes_a_folder_with_models_the_user_has(self):
        mine = self.root / "mine/Flash"
        for part in ("lm-int4", "dit", "decoder"):
            (mine / part).mkdir(parents=True)
            (mine / part / "config.json").write_text("{}")
        (self.root / "empty").mkdir()
        use = lambda path: ["use_model_folder", {"folder": str(path)}]
        talk = self.say(
            {"calls": [use(self.root / "empty"), use("//computer/share"), use("mine")]},
            # The folder around it is what people name.
            {"calls": [use(mine.parent)]},
            {"calls": [use(mine.parent)]},
            {"say": "Done."},
        )
        for agree in (False, True):
            asking = self.wait(lambda: self.see(talk)["asking"])
            self.assertEqual(asking["kind"], "folder")
            self.assertTrue(Path(asking["name"]).samefile(mine))
            self.assertNotIn("mine", str(self.settings().get("models")))
            self.call("/api/assistant", {"talk": talk, "agree": agree, "ask": asking["ask"]})
            self.wait(lambda: agree or (self.see(talk)["asking"] or {}).get("ask") != asking["ask"])

        def moved():
            try:
                return self.settings().get("models") and not self.see(talk)["state"]
            except (OSError, KeyError):
                return False

        self.wait(moved)
        self.assertTrue(Path(self.settings()["models"]).samefile(mine))
        empty, network, relative, declined = self.answers()[:4]
        self.assertIn("No models that ACE Music can use", empty)
        self.assertIn("full path", network)
        self.assertIn("full path", relative)
        self.assertIn("does not want", declined)
        self.assertIsNone(self.see(talk)["error"])

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_a_download_goes_on_when_nobody_waits_for_it(self):
        talk = self.say({"calls": [["install_model", {"id": "cpp-sep-split_b"}]]}, {"say": "Done."})
        asking = self.wait(lambda: self.see(talk)["asking"])
        self.call("/api/assistant", {"talk": talk, "agree": True, "ask": asking["ask"]})
        progress = self.wait(lambda: (now := self.see(talk)["progress"]) and now["done"] and now)
        self.assertEqual(progress["total"], len(Hub.weights("split_b.gguf")))
        self.call("/api/assistant", {"talk": talk, "stop": True})
        self.settled(talk)
        self.assertEqual(self.installing("cpp-sep-split_b")["status"], "running")
        Hub.gate.set()
        self.wait(lambda: self.model("cpp-sep-split_b")["installed"])

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_what_costs_money_from_now_on_is_asked_first(self):
        # Entered in the page they would be tried at the provider.
        (self.config / "keys.json").write_text(json.dumps({"fal": "of-nobody", "acemusic": "of-nobody"}))
        clips, songs = "seedance-26-flash", "acemusic1.0"
        use = lambda id: ["use_model", {"id": id}]
        # The last one is in use by then, and nobody is asked again.
        talk = self.say({"calls": [use(songs)]}, {"calls": [use(clips)]}, {"calls": [use(clips)]}, {"say": "Done."})
        for name, agree in (("ACE Music V1 · ACE Music API", False), ("Seedance 2.6 Flash · fal.ai", True)):
            asking = self.wait(lambda: self.see(talk)["asking"])
            self.assertEqual((asking["kind"], asking["from_now_on"], asking["name"]), ("pay", True, name))
            self.call("/api/assistant", {"talk": talk, "agree": agree, "ask": asking["ask"]})
            self.wait(lambda: (self.see(talk)["asking"] or {}).get("ask") != asking["ask"])
        view = self.settled(talk)
        self.assertEqual([one["state"] for one in view["messages"] if one["role"] == "step"], ["done"] * 3)
        declined, used, again = self.answers()
        self.assertIn("does not want to pay", declined)
        self.assertIn("from now on", used)
        self.assertIn("in use for", again)
        self.assertTrue(self.model("flash")["used"])
        self.assertTrue(self.model(clips)["used"])

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_a_conversation_does_not_end_the_work_of_others(self):
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        self.call("/api/models", {"install": "cpp-sep-split_b"})
        self.wait(lambda: self.installing("cpp-sep-split_b")["bytes_done"])
        view = self.settled(self.say({"calls": [["use_model", {"id": "cpp-music-tunes"}]]}, {"say": "Later."}))
        (step,) = [one for one in view["messages"] if one["role"] == "step"]
        self.assertEqual(step["state"], "failed")
        self.assertIn("cpp-sep-split_b is still being downloaded", step["error"])
        self.assertIn("do not try again now", step["error"])
        self.assertTrue(self.model("flash")["used"])

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_an_answer_that_is_being_written_is_not_cut_off_by_another_conversation(self):
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        writes = self.say({"say": "Once upon a time", "slow": 60})
        self.wait(lambda: self.see(writes)["draft"])
        view = self.settled(self.say({"calls": [["use_model", {"id": "cpp-music-tunes"}]]}, {"say": "Later."}))
        (step,) = [one for one in view["messages"] if one["role"] == "step"]
        self.assertIn("Another conversation is being answered", step["error"])
        self.assertEqual(self.see(writes)["state"], "writing")

    @unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
    def test_the_conversation_goes_on_with_another_music_model(self):
        starts = self.root / "audio/engine-starts.jsonl"
        count = len(starts.read_text().splitlines())
        self.call("/api/models", {"install": "cpp-music-tunes"})
        self.wait(lambda: self.installing("cpp-music-tunes")["status"] == "complete")
        talk = self.say({"calls": [["use_model", {"id": "cpp-music-tunes"}]]}, {"say": "Never said."})
        self.wait(lambda: len(starts.read_text().splitlines()) > count)
        self.ready()
        messages = self.settled(talk)["messages"]
        (note,) = [one for one in messages if one["role"] == "note"]
        self.assertEqual((note["kind"], note["name"]), ("model_ready", "Tunes · tunes"))
        self.assertTrue(self.model("cpp-music-tunes")["used"])
        self.assertEqual(len(starts.read_text().splitlines()), count + 1)


if __name__ == "__main__":
    unittest.main()
