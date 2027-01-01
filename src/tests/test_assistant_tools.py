"""The assistant's tools for songs, voices, pictures and films, as a model uses them: what it is told,
what the user sees of it, and what it may not do. The model is only a script (fake_pi.mjs), and so is
the engine; no weights, no provider, no download. What is made online is ordered from stand-ins.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_assistant_tools.py"
"""

from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest

from tests.assistant_service import BINARY, ROOT, ServiceTest
from tests.fake_song_api import KEY, SongApi

# What draws a picture: it goes on as long as there is a file "hold" beside it.
DRAWS = """import pathlib, sys, time
print("  |==>  | 1/2 - 3.2it/s", end="\\r", flush=True)
while (pathlib.Path(__file__).parent / "hold").exists():
    time.sleep(0.02)
pathlib.Path(sys.argv[sys.argv.index("--output") + 1]).write_bytes(b"jpeg")
"""
# Models for tracks, by what they do.
TRACK_MODELS = {
    "htdemucs": ("sep", "htdemucs"),
    "a-roformer": ("sep", "mel_band_roformer"),
    "qwen3-asr": ("asr", "qwen3_asr"),
    "rosvot": ("midi", "rosvot"),
    "soulx-svc": ("svc", "soulx_svc"),
    "soulx-svs": ("svs", "soulx_svs"),
}


def hollow(path, size):
    """A file of this size that takes no room on the disk."""
    with path.open("wb") as file:
        if os.name != "nt":
            file.truncate(size)
            return
        import ctypes
        import msvcrt

        # Python would write it full of zeros there.
        system, handle = ctypes.windll.kernel32, ctypes.c_void_p(msvcrt.get_osfhandle(file.fileno()))
        set_sparse = 0x900C4
        system.DeviceIoControl(handle, set_sparse, None, 0, None, 0, ctypes.byref(ctypes.c_ulong()), None)
        system.SetFilePointerEx(handle, ctypes.c_longlong(size), None, 0)
        system.SetEndOfFile(handle)


@unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
@unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
class AssistantToolsTest(ServiceTest):
    def start(self, settings=None, keys=None, **more):
        self.prepare(**{"ACEMUSIC_ONLINE_VIDEO": "http://127.0.0.1:9", **more})
        (self.root / "Music").mkdir()
        (self.models / "audio.cpp").mkdir()
        for name, value in (("settings", settings), ("keys", keys)):
            if value:
                (self.config / f"{name}.json").write_text(json.dumps(value))
        self.serve("--models", str(self.models))
        self.far()

    def begin(self, *calls, **sight):
        """The model calls these tools one after the other, with this in front of the user."""
        turns = [{"calls": [[name, given]]} for name, given in calls] + [{"say": "Done."}]
        self.talk = self.call("/api/assistant", {"text": json.dumps({"turns": turns}), "sight": sight})["id"]

    def look(self):
        return self.call(f"/api/assistant?talk={self.talk}")

    def tell(self, **what):
        return self.call("/api/assistant", {"talk": self.talk, **what})

    def told(self):
        """What the model was told of each call, as it reads it."""
        self.wait(lambda: not self.look()["state"])
        lines = self.heard.read_text(encoding="utf-8").splitlines()
        self.heard.write_text("", encoding="utf-8")
        answers = [note["answer"] for note in map(json.loads, lines) if "answer" in note]
        return [json.loads(text) if text.startswith(("{", "[")) else text for text in answers]

    def use(self, *calls, **sight):
        self.begin(*calls, **sight)
        return self.told()

    def failed(self):
        """What the last call ended with, once the conversation has stopped."""
        self.wait(lambda: not self.look()["state"])
        return [one for one in self.look()["messages"] if one["role"] == "step"][-1]["error"]

    def cards(self):
        """What the user sees of each call."""
        return [one.get("card") for one in self.look()["messages"] if one["role"] == "step"]

    def asked(self):
        """The question to the user, once it is there."""
        return self.wait(lambda: self.look()["asking"])

    def answer(self, agree):
        """What the model is told after a yes or a no."""
        self.tell(agree=agree, ask=self.asked()["ask"])
        return self.told()

    def steps(self):
        return [one["state"] for one in self.look()["messages"] if one["role"] == "step"]

    def songs(self):
        return self.call("/api/sessions")["sessions"]

    def films(self):
        """A service that makes video clips for money, and the orders it was given."""
        orders = []

        class Films(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def do_POST(self):
                size = int(self.headers.get("Content-Length") or 0)
                orders.append((self.path, json.loads(self.rfile.read(size))))
                self.do_GET()

            def do_GET(self):
                here = f"http://127.0.0.1:{self.server.server_port}"
                body = b"mp4 of a clip"
                if self.path != "/clip.mp4":
                    known = {"status": "COMPLETED", "video": {"url": f"{here}/clip.mp4"}}
                    places = {f"{name}_url": f"{here}/{name}" for name in ("status", "response", "cancel")}
                    body = json.dumps(known | places).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

        return self.stand_in(Films), orders

    def draws(self):
        """A stand-in for the program that draws, and empty files in the place of its model."""
        folder = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(folder.cleanup)
        self.easel = Path(folder.name)
        program = self.easel / "draws.py"
        program.write_text(DRAWS)
        engine = self.easel / ("draws.cmd" if os.name == "nt" else "draws")
        line = f'@"{sys.executable}" "{program}" %*' if os.name == "nt" else f'#!/bin/sh\nexec "{sys.executable}" "{program}" "$@"'
        engine.write_text(line + "\n")
        engine.chmod(0o755)
        return str(engine)

    def picture_model(self, name):
        catalog = json.loads((ROOT / "src/crates/acemusic/assets/pictures.json").read_text(encoding="utf-8"))
        for item in catalog["models"][name]["files"].values():
            path = self.root / "models/sd.cpp" / item
            path.parent.mkdir(parents=True, exist_ok=True)
            hollow(path, catalog["files"][item]["size"])

    def track_models(self, *names):
        """Installed, as far as the service can tell. The engine that runs them is only a file."""
        folder = self.root / "models/audio.cpp"
        for name in names or TRACK_MODELS:
            kind, family = TRACK_MODELS[name]
            (folder / name).mkdir()
            (folder / name / "aligner.gguf").touch()
            recipe = {"kind": kind, "family": family, "backend": "cpu", "path": name}
            recipe["aligner"] = f"{name}/aligner.gguf"
            (folder / f"{name}.json").write_text(json.dumps(recipe))

    def test_songs_are_made_found_named_and_kept_as_files(self):
        self.start()
        song, other, found, named, file = self.use(
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"}),
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nRiver"}),
            ("list_songs", {"search": "hello audi"}),
            ("rename_song", {"song": "hello", "title": "-No = title"}),
            ("export_song", {"song": "-No = title", "format": "mp3"}),
        )
        self.assertEqual((song["title"], song["seconds"], len(song["id"])), ("Hello", 0.1, 8))
        self.assertEqual([one["id"] for one in found["songs"]], [song["id"]])
        self.assertEqual(named, {**song, "title": "-No = title"})
        self.assertEqual(file, {"file": "-No = title.mp3", "where": "ACE Music in the user's music folder"})
        self.assertTrue((self.root / "Music/ACE Music/-No = title.mp3").is_file())
        made, *_, exported = self.cards()
        (whole,) = [one["id"] for one in self.songs() if one["title"] == "-No = title"]
        self.assertEqual(made, {"songs": [{"id": whole, "title": "Hello", "seconds": 0.1}]})
        self.assertEqual(Path(exported["file"]).name, "-No = title.mp3")

        # Songs made for the library leave no file behind.
        self.assertEqual(len(list((self.root / "Music/ACE Music").iterdir())), 1)
        same, shown = self.use(
            ("rename_song", {"song": song["id"], "title": "River"}),
            ("show_song", {"song": "River"}),
        )
        self.assertIn(f"2 songs match 'River'. Use the id of one, newest first: {other['id']}", shown)
        (shown,) = self.use(("show_song", {"song": other["id"]}))
        self.assertEqual(
            shown,
            {**other, "status": "complete", "description": "audible", "lyrics": "[Verse]\nRiver"},
        )
        self.assertEqual(same["title"], "River")

    def test_a_model_gets_no_file_of_the_computer_and_no_word_that_is_not_its_own(self):
        self.start()
        outside = self.root / "outside"
        outside.mkdir()
        sound = outside / "private.wav"
        sound.write_bytes(b"RIFF")
        calls = [
            ("make_song", {"description": "folk", "cover": str(sound)}),
            ("make_song", {"description": "folk", "voice": str(sound)}),
            ("make_song", {"description": "folk", "paid": True}),
            ("remix_song", {"song": str(sound), "description": "rock"}),
            ("export_song", {"song": f"--output={outside}"}),
            ("export_song", {"song": "a", "folder": str(outside)}),
            ("edit_project", {"by": "Somebody", "ops": []}),
            ("read_project", {}),
        ]
        told = [
            "'cover' is a song of the library. No song matches",
            "'voice' is a song of the library. No song matches",
            "make_song has no 'paid'. Leave it out.",
            "No song matches",
            "No song matches '--output=",
            "export_song has no 'folder'. Leave it out.",
            "edit_project has no 'by'. Leave it out.",
            "No project is open. list_projects shows them",
        ]
        # After some errors in a row a conversation waits for the user.
        answers = self.use(*calls[:4])
        # The user reads what was wanted, and no folder of the computer.
        steps = [one for one in self.look()["messages"] if one["role"] == "step"]
        self.assertEqual(steps[1]["about"], "folk")
        self.assertNotIn(str(outside), json.dumps([one.get("error") for one in steps]))
        answers += self.use(*calls[4:])
        for answer, says in zip(answers, told, strict=True):
            self.assertIn(says, answer)
        self.assertEqual([path.name for path in outside.iterdir()], [sound.name])
        self.assertEqual(self.songs(), [])

    def test_a_film_is_built_with_songs_and_stems_by_their_titles(self):
        self.start(ACEMUSIC_AUDIOCPP_SERVER=sys.executable)
        self.track_models("htdemucs")
        song, film, empty, *_, opened = self.use(
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"}),
            ("new_project", {"name": "Film", "song": "Hello"}),
            ("new_project", {"name": "Empty"}),
            ("separate_song", {"song": "Hello"}),
            ("open_project", {"project": "film"}),
        )
        self.assertEqual((film["name"], len(film["id"])), ("Film", 8))
        self.assertEqual(opened["id"], film["id"])
        whole = self.cards()[-1]["project"]["id"]
        self.assertTrue(whole.startswith(film["id"]))
        stem = {"op": "place", "source": {"kind": "stem", "id": "hello", "stem": "drums"}, "start": 0, "as": "a"}
        words = {"op": "place", "source": {"kind": "text", "text": "Hi", "style": "title"}, "start": 0, "length": 2, "x": 0.1}
        changed, there, other, wrong, unknown, projects = self.use(
            ("edit_project", {"ops": [stem, words, {"op": "set", "clip": "$a", "volume": 0.5}]}),
            ("read_project", {}),
            ("read_project", {"project": empty["id"]}),
            ("edit_project", {"ops": [{**stem, "source": {**stem["source"], "id": "Snow"}}]}),
            ("edit_project", {"ops": [{**stem, "source": {"kind": "theme", "id": "sun"}}]}),
            ("list_projects", {}),
            project=whole,
        )
        self.assertNotIsInstance(changed, str)
        self.assertEqual(json.dumps(there).count('"drums"'), 1, there)
        self.assertEqual(other["name"], "Empty")
        self.assertIn("No song matches 'Snow'", wrong)
        self.assertIn("A theme is one of", unknown)
        self.assertEqual({one["id"] for one in projects}, {film["id"], empty["id"]})
        self.assertEqual(song["title"], "Hello")

    def test_voices_words_and_notes_are_taken_from_songs(self):
        self.start(ACEMUSIC_AUDIOCPP_SERVER=sys.executable)
        self.track_models()
        _, _, stems, words, notes, voice, sung = self.use(
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"}),
            ("make_song", {"description": "audible"}),
            ("separate_song", {"song": "Hello"}),
            ("transcribe_song", {"song": "Hello"}),
            ("transcribe_song", {"song": "Hello", "what": "notes"}),
            ("change_voice", {"song": "Hello", "voice": "audible", "pitch": 12}),
            ("sing_words", {"song": "Hello", "lyrics": "啦啦", "title": "La"}),
        )
        self.assertEqual(stems["stems"], ["vocals", "drums", "bass", "other"])
        self.assertEqual(words["words"], "0:00.5 Hello\n1:05.2 again")
        self.assertEqual(notes["parts"], [{"name": "Voice", "notes": 1}])
        self.assertTrue((self.root / "Music/ACE Music" / notes["file"]).is_file())
        self.assertEqual((voice["title"], sung["title"]), ("Hello (audible)", "La"))
        self.assertEqual([list(card) for card in self.cards() if card][2:], [["stems"], ["file"], ["songs"], ["songs"]])
        # New songs take their voice and their style from a song that was never prepared for it.
        like = {"description": "audible", "lyrics": "[Verse]\nLike it", "voice": "Hello", "style": "Hello", "title": "Late rain"}
        (like,) = self.use(("make_song", like))
        self.assertNotIsInstance(like, str, like)
        self.assertEqual(like["title"], "Late rain")
        # The song itself stays as it was, beside its new voices.
        (whole,) = [one["id"] for one in self.songs() if one["title"] == "Hello"]
        state = self.call(f"/api/sessions/{whole}/stems")
        self.assertEqual(state["model"], "htdemucs")
        made = {one["name"]: one["derived"]["kind"] for one in state["stems"] if "derived" in one}
        self.assertEqual(sorted(made.values()), ["svc", "svs"])
        order = json.loads((self.root / f"audio/versions/{whole}/stems/vocals-sung.opus").read_text(encoding="utf-8"))
        self.assertEqual((order["lyrics"], order["reference_lyrics"]), ("啦啦", "[Verse]\nHello"))

    def test_a_missing_or_failing_model_is_named(self):
        self.start(ACEMUSIC_AUDIOCPP_SERVER=sys.executable, FAKE_TRACK_FAIL="asr")
        song = ("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"})
        _, none, svc, drawn = self.use(
            song,
            ("separate_song", {"song": "Hello"}),
            ("change_voice", {"song": "Hello", "voice": "Hello"}),
            ("draw_artwork", {"song": "Hello"}),
        )
        self.assertRegex(drawn, "^Download .* first. list_models shows which there are, and install_model asks the user")
        self.assertIn("No model here splits songs into stems. list_models", none)
        self.assertIn("No model here changes the voice of a singer", svc)
        self.track_models("htdemucs", "a-roformer", "qwen3-asr")
        wrong, failed, guitar = self.use(
            ("separate_song", {"song": "Hello", "model": "best"}),
            ("transcribe_song", {"song": "Hello"}),
            ("transcribe_song", {"song": "Hello", "what": "notes", "track": "guitar"}),
        )
        self.assertIn("Hello has no stem 'guitar'. It has [\"vocals\",", guitar)
        self.assertIn("There is a-roformer, htdemucs", wrong)
        self.assertIn("The model ran out of memory", failed)

    def test_the_music_model_is_loaded_when_a_song_needs_it(self):
        self.start(ACEMUSIC_DEFER_MODELS="1")
        asleep, _, song, awake = self.use(
            ("status", {}),
            ("list_songs", {}),
            ("make_song", {"description": "audible"}),
            ("status", {}),
        )
        self.assertIn("not loaded", asleep["state"])
        self.assertEqual((song["title"], awake["state"]), ("audible", "ready"))

    def test_a_music_model_that_fails_says_what_helps_and_ends_nothing(self):
        self.start(ACEMUSIC_DEFER_MODELS="1", FAKE_WAKE_FAIL="The weights are damaged")
        with (self.root / "audio/engine.pid").open() as engine:
            before = engine.read()
        first, again, songs = self.use(
            ("make_song", {"description": "audible"}),
            ("make_song", {"description": "audible"}),
            ("list_songs", {}),
        )
        for told in (first, again):
            self.assertIn("The weights are damaged. Another model may work", told)
        self.assertEqual(songs, {"songs": []})
        # A command would have replaced the service, and the conversation with it.
        self.assertIsNone(self.service.poll())
        with (self.root / "audio/engine.pid").open() as engine:
            self.assertEqual(engine.read(), before)

    def test_a_song_that_the_user_stops_makes_room_for_another(self):
        self.start()
        song = {"description": "audible", "lyrics": "[Verse]\nRiver", "seconds": 30}
        self.begin(("make_song", song))
        self.wait(lambda: self.songs() and self.songs()[0]["status"] == "running")
        self.tell(stop=True)
        self.assertRegex(self.failed(), "The song [0-9a-f]{8} is paused and makes room for another. continue_song")
        self.wait(lambda: self.songs()[0]["status"] == "paused", 10)
        again, other = self.use(
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nRain"}),
            ("make_song", {"description": "audible", "lyrics": "[Verse]\nSnow", "seconds": 0.1}),
        )[-2:]
        self.assertEqual((again["title"], other["title"]), ("Rain", "Snow"))

        # One that still waits for its turn does not begin after all. What the user makes goes on.
        self.call("/api/sessions", {"caption": "audible", "lyrics": "[Verse]\nMine", "duration": 4})
        self.begin(("make_song", {**song, "lyrics": "[Verse]\nWind"}))
        self.wait(lambda: len(self.songs()) == 5)
        self.tell(stop=True)
        self.assertIn("is paused and makes room", self.failed())
        states = lambda: {one["title"]: one["status"] for one in self.songs()}
        self.wait(lambda: states()["Wind"] == "paused", 20)
        self.assertEqual(states()["Mine"], "complete")

    def test_what_the_user_does_to_a_song_by_hand_is_no_error(self):
        self.start()
        self.begin(("make_song", {"description": "audible", "seconds": 30}))
        self.wait(lambda: self.songs() and self.songs()[0]["status"] == "running")
        self.call(f"/api/sessions/{self.songs()[0]['id']}/pause", {})
        self.assertRegex(self.told()[0], "^The user paused the song [0-9a-f]{8}. continue_song goes on")
        self.assertEqual(self.steps(), ["done"])

    def test_stems_and_pictures_end_when_the_user_stops_them(self):
        self.start(
            ACEMUSIC_AUDIOCPP_SERVER=sys.executable, FAKE_TRACK_SECONDS="30", ACEMUSIC_SD_CLI=self.draws()
        )
        self.track_models("htdemucs")
        self.picture_model("flux2-klein")
        self.use(("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"}))
        song = f"/api/sessions/{self.songs()[0]['id']}"
        self.begin(("separate_song", {"song": "Hello"}))
        self.wait(lambda: self.call(f"{song}/stems")["status"] == "running")
        self.tell(stop=True)
        self.assertIn("This work was ended and made nothing", self.failed())
        self.wait(lambda: self.call(f"{song}/stems")["status"] == "cancelled", 10)

        self.call("/api/pictures", {"model": "flux2-klein"})
        drawn = self.use(("draw_artwork", {"song": "Hello", "count": 1}))[-1]
        self.assertNotIsInstance(drawn, str, drawn)
        self.assertEqual((drawn["title"], len(drawn["pictures"])), ("Hello", 1), drawn)
        (self.easel / "hold").touch()
        self.begin(("draw_artwork", {"song": "Hello", "count": 3}))
        self.wait(lambda: (self.look()["progress"] or {}).get("total") == 3)
        self.tell(stop=True)
        self.assertIn("No more of these are made; those that were finished stay", self.failed())
        (self.easel / "hold").unlink()
        self.wait(lambda: self.call(f"{song}/pictures")["status"] == "idle", 10)
        self.assertEqual(len(self.use(("show_song", {"song": "Hello"}))[-1]["pictures"]), 1)

        # The user can end it beside the song as well, and need not be told.
        (self.easel / "hold").touch()
        self.begin(("draw_artwork", {"song": "Hello", "count": 3}))
        self.wait(lambda: (self.look()["progress"] or {}).get("total") == 3)
        self.call(f"{song}/pictures/cancel", {})
        (self.easel / "hold").unlink()
        self.assertIn("The user ended the drawing", self.told()[-1])
        self.assertEqual(self.steps()[-1], "done")

    def test_a_song_that_broke_off_is_continued_and_not_ordered_again(self):
        self.start()
        lost, kept = self.use(("make_song", {"description": "lost"}), ("list_songs", {}))
        (song,) = kept["songs"]
        self.assertEqual(song["status"], "paused")
        self.assertIn("The connection was lost. The song is paused. Do not order it again", lost)
        self.assertIn(f"continue_song with {song['id']} goes on with it", lost)

    def test_the_user_agrees_to_what_is_ordered_or_nothing_is(self):
        place, orders = self.films()
        self.start(ACEMUSIC_ONLINE_VIDEO=place)
        self.call("/api/pictures", {"provider": "fal", "key": "of-nobody"})
        self.call("/api/pictures", {"model": "veo-31-fast"})
        self.use(("make_song", {"description": "audible", "lyrics": "[Verse]\nHello"}))
        clip = {"song": "Hello", "video": True, "scene": "A lake", "count": 2}
        self.begin(("draw_artwork", clip))
        asked = self.asked()
        self.assertEqual((asked["kind"], asked["name"]), ("pay", "Veo 3.1 Fast (fal.ai) · 2 clips · 12 s: A lake"))
        no = self.answer(False)
        self.assertEqual(no, ["The user said no. Nothing was ordered. Offer another way, and do not ask again unless they do"])
        self.assertEqual((self.steps(), orders), (["done"], []))

        # What cannot be made is refused before anybody is asked.
        long, unknown = self.use(
            ("draw_artwork", {**clip, "seconds": 5}), ("draw_artwork", {**clip, "from": ["12-3.jpg"]})
        )
        self.assertIn("Veo 3.1 Fast (fal.ai) makes no clips of 5 s. The nearest it makes is 6 s", long)
        self.assertIn("This song has no picture '12-3'. Draw some first", unknown)

        # The yes is for this model, whatever is chosen meanwhile.
        self.begin(("draw_artwork", {**clip, "seconds": 8}))
        self.assertIn("Veo 3.1 Fast (fal.ai) · 2 clips · 16 s", self.asked()["name"])
        self.call("/api/pictures", {"model": "seedance-26-flash"})
        (made,) = self.answer(True)
        self.assertEqual((made["title"], len(made["clips"])), ("Hello", 2), made)
        self.assertEqual(self.cards()[-1]["clips"]["names"], made["clips"])
        self.assertEqual([("veo3.1" in path, order["prompt"]) for path, order in orders], [(True, "A lake")] * 2)

        # In a film each clip can have another model, and one yes is for all of them.
        orders.clear()
        self.use(("new_project", {"name": "Film"}))
        film = self.cards()[-1]["project"]["id"]
        items = [
            {"kind": "video", "text": "A lake"},
            {"kind": "video", "text": "A hill", "model": "veo-31-fast", "seconds": 4},
            {"kind": "video", "text": "A town", "seconds": 5},
        ]
        self.begin(("make_for_project", {"items": items}), project=film)
        self.assertRegex(
            self.asked()["name"],
            r"^Seedance 2\.6 .*\(fal\.ai\) · 2 clips · 10 s \+ Veo 3\.1 Fast \(fal\.ai\) · 1 clip · 4 s: A lake · A hill · A town$",
        )
        self.call("/api/pictures", {"model": "veo-31-fast"})
        self.assertNotIsInstance(self.answer(True)[0], str)
        self.wait(lambda: len(orders) == 3)
        self.assertEqual(sorted((order["prompt"], "veo3.1" in path) for path, order in orders), [("A hill", True), ("A lake", False), ("A town", False)])

    def test_who_writes_while_a_song_is_made_is_heard_and_told_when_it_is_there(self):
        self.start()
        self.begin(("make_song", {"description": "audible", "lyrics": "[Verse]\nRiver", "seconds": 12}))
        self.wait(lambda: self.songs() and self.songs()[0]["status"] == "running")
        self.tell(text="And another later")
        self.wait(lambda: not self.look()["state"])
        self.assertTrue(self.look()["later"])
        self.assertEqual((self.songs()[0]["status"], self.steps()), ("running", ["done"]))
        self.assertEqual(self.cards()[0]["songs"][0]["title"], "River")
        self.wait(lambda: self.songs()[0]["status"] == "complete")
        self.wait(lambda: not self.look()["later"] and not self.look()["state"])
        (note,) = [one for one in self.look()["messages"] if one.get("kind") == "later"]
        self.assertIn("River", note["text"])

    def test_a_song_that_may_be_paid_for_is_never_ordered_twice(self):
        api = SongApi(seconds=12, working=2)
        self.addCleanup(api.close)
        launch = {"launch": {"model": "acemusic-api"}}
        self.start(launch, {"acemusic": KEY}, ACE_API_BASE_URL=api.url)
        song = ("make_song", {"description": "sea shanty", "lyrics": "[Verse]\nAhoy", "seconds": 30})
        self.begin(song)
        self.assertEqual(self.asked()["name"], "ACE Music V1 (ACE Music API) · 1 song · 30 s: sea shanty")
        self.assertIn("The user said no", self.answer(False)[0])
        self.assertEqual(api.requests, [])

        # Nobody knows whether the order has arrived.
        api.reachable = False
        self.begin(song)
        (lost,) = self.answer(True)
        self.assertIn("The song is paused. It may be paid for already. Do not order it again: continue_song", lost)
        (known,) = self.songs()
        api.reachable = True
        (made,) = self.use(("continue_song", {"song": known["id"][:8]}))
        self.assertNotIsInstance(made, str, made)
        self.assertEqual((made["title"], made["seconds"]), ("Ahoy", 12))
        self.assertEqual((len(api.tasks), len({key for key, _ in api.requests})), (1, 1))

        # What is ordered is not ended by a stop, because it can be paid for already.
        self.begin(song)
        self.tell(agree=True, ask=self.asked()["ask"])
        self.wait(lambda: len(api.tasks) == 2)
        self.wait(lambda: len(self.songs()) == 2)
        self.tell(stop=True)
        self.assertRegex(self.failed(), "is made online and goes on, as it may be paid for already. Do not order it again")
        self.wait(lambda: all(one["status"] == "complete" for one in self.songs()), 20)


if __name__ == "__main__":
    unittest.main()
