"""The service with a pi that is only a script (fake_pi.mjs): what pi is started with, which tools
and rules a request gets, and how the conversations of the assistant go on, with pi and with a
model of this computer. No model, no provider, no download.

Run after `cargo build --locked`:
    python -m unittest discover -s src/tests -t src -p "test_pi_service.py"
"""

import base64
from http.server import BaseHTTPRequestHandler
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import threading
import time
import unittest
import urllib.error
import urllib.request

from tests.assistant_service import BINARY, ServiceTest

KEY = "test-key-of-nobody"
# One gray point.
JPEG = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDACgcHiMeGSgjISMtKygwPGRBPDc3PHtYXUlkkYCZlo+AjIqgtObDoKrarYqMyP/L"
    "2u71////m8H////6/+b9//j/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAA"
    "AAD/2gAIAQEAAD8AP//Z"
)

@unittest.skipUnless(BINARY.is_file(), "cargo build --locked first")
@unittest.skipUnless(shutil.which("node"), "Node.js runs the stand-in for pi")
class PiServiceTest(ServiceTest):
    def setUp(self):
        self.prepare(
            # Somebody else's, which pi must not see.
            OPENAI_API_KEY="of-another-program",
            ACEMUSIC_ONLINE_VIDEO=self.films(),
            # Not one that runs on this computer.
            OLLAMA_HOST="127.0.0.1:9",
        )
        self.start()

    def start(self):
        self.serve()

    def films(self):
        """A service that makes video clips for money. It writes down what is ordered, and that is all."""
        self.orders = orders = []

        class Films(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def answer(self):
                size = int(self.headers.get("Content-Length") or 0)
                if self.command == "POST":
                    orders.append(json.loads(self.rfile.read(size)))
                here = f"http://127.0.0.1:{self.server.server_port}"
                places = {name: f"{here}/{name}" for name in ("status_url", "response_url", "cancel_url")}
                body = json.dumps({"request_id": "1", "status": "IN_PROGRESS", **places}).encode()
                self.send_response(200)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            do_GET = do_POST = do_PUT = answer

        return self.stand_in(Films)

    def notes(self, field):
        """What pi wrote down with this field."""
        if not self.heard.exists():
            return []
        lines = self.heard.read_text(encoding="utf-8").splitlines(keepends=True)
        notes = [json.loads(line) for line in lines if line.endswith("\n")]
        return [note for note in notes if field in note]

    def provider(self, **known):
        self.id = self.far(KEY, **known)

    def say(self, talk, *turns, **more):
        """Tell the model of a conversation what to do. Without one a new one begins."""
        data = {"text": json.dumps({"turns": turns}), **({"talk": talk} if talk else {}), **more}
        return self.call("/api/assistant", data)["id"]

    def tell(self, talk, **data):
        return self.call("/api/assistant", {"talk": talk, **data})

    def ask(self, talk, *turns, **more):
        return self.settled(self.say(talk, *turns, **more))

    def project(self):
        project = {"version": 1, "name": "Film", "width": 1920, "height": 1080, "fps": 30, "volume": 1}
        return self.call("/api/projects", {"project": {**project, "tracks": [], "clips": []}})["id"]

    def song(self, caption):
        return self.call("/api/sessions", {"caption": caption, "duration": 0.1})["id"]

    def folder(self, talk):
        return self.root / "audio/assistant" / talk

    def kept(self, talk):
        """The files of pi in a conversation."""
        return sorted(self.folder(talk).glob("pi-*.jsonl"))

    def roles(self, view):
        return [one.get("kind") or one.get("state") or one["role"] for one in view["messages"]]

    def ollama(self):
        """A model of this computer, which says what stands in the list and writes down what it is asked."""
        self.asked, self.offered, self.replies = asked, offered, replies = [], [], []
        self.gate = gate = threading.Event()
        gate.set()

        class Ollama(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def reply(self, *parts):
                self.send_response(200)
                self.end_headers()
                for part in parts:
                    self.wfile.write(json.dumps(part).encode() + b"\n")

            def do_GET(self):
                able = {"capabilities": ["completion", "tools"], "details": {"context_length": 32768}}
                self.reply({"models": [{"name": "small", **able}]})

            def do_POST(self):
                data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                if self.path != "/api/chat" or not data.get("messages"):
                    return self.reply({})
                asked.append(data["messages"])
                offered.append([tool["function"]["name"] for tool in data["tools"]])
                gate.wait(30)
                self.reply({"message": replies.pop(0), "done": False}, {"message": {"content": ""}, "done": True})

        place = self.stand_in(Ollama)
        self.end()
        self.env["OLLAMA_HOST"] = place.removeprefix("http://")
        self.start()
        self.small = {"server": place, "model": "small"}
        self.assertEqual(self.call("/api/language", self.small)["chosen"]["model"], "small")

    @staticmethod
    def calls(name, /, **given):
        return {"content": "", "tool_calls": [{"function": {"name": name, "arguments": given}}]}

    def test_pi_waits_for_a_provider_and_gets_no_files_no_shell_and_no_foreign_key(self):
        self.call("/api/language", {"server": "pi", "model": "far/one"})
        for path in ("/api/language", "/api/language/providers", "/api/assistant/talks"):
            self.call(path)
        self.assertIn("is not available now", self.ask(None, {"say": "Hello"})["error"])
        self.assertEqual(self.notes("argv"), [])

        self.provider()
        self.assertIsNone(self.ask(None, {"say": "Hello"})["error"])
        # One before it can have told the list of models and ended when none was chosen yet.
        *_, start = self.notes("argv")
        own = self.config / "pi" / str(self.port)
        given = start["argv"]
        self.assertEqual(given[:2], ["--mode", "rpc"])
        for option in (
            "--offline",
            "--no-approve",
            "--no-builtin-tools",
            "--no-extensions",
            "--no-skills",
            "--no-prompt-templates",
            "--no-themes",
            "--no-context-files",
        ):
            self.assertIn(option, given)
        self.assertEqual(given.count("--extension"), 1)
        places = {"--extension": own / "bridge.mjs", "--agent-dir": own, "--session-dir": own / "talks"}
        for option, place in places.items():
            self.assertEqual(Path(given[given.index(option) + 1]), place)
        self.assertTrue(Path(start["cwd"]).samefile(own.parent))
        if os.name != "nt":
            self.assertEqual(stat.S_IMODE(own.stat().st_mode), 0o700)
        # The key is a variable of the process, which models.json names, and nowhere else.
        (name,) = [name for name, value in start["env"].items() if value == KEY]
        self.assertEqual(start["models"]["providers"][self.id]["apiKey"], f"${name}")
        self.assertNotIn(KEY, json.dumps(given))
        self.assertNotIn("OPENAI_API_KEY", start["env"])
        # Nothing is sent while nobody writes, and there is room for a reply.
        for settings in (start["settings"], self.notes("asked")[0]["settings"]):
            self.assertEqual(settings["cacheWarming"], "off")
        sizes = settings["compaction"]["modelOverrides"][f"{self.id}/team/one"]
        self.assertEqual(sorted(sizes), ["keepRecentTokens", "reserveTokens"])

    def test_each_request_has_its_tools_and_rules_and_a_conversation_goes_with_its_end(self):
        self.provider()
        sight = {"project": self.project(), "at": 1.5, "selected": [], "song": ""}
        page = self.ask(None, {"say": "Hello"})["id"]
        words = {"op": "place", "source": {"kind": "text", "text": "Title", "style": "title"}, "start": 0, "length": 2}
        edit = ["edit_project", {"ops": [words]}]
        view = self.ask(None, {"calls": [edit]}, {"say": "Done."}, sight=sight)
        film = view["id"]
        self.call("/api/assistant", {"place": "write", "text": json.dumps({"turns": [{"say": "A song"}]})})
        words = self.wait(
            lambda: (now := self.call("/api/assistant?place=write"))["state"] == "" and now["messages"]
        )
        self.assertEqual(words[-1]["text"], "A song")
        first, editor, form = self.notes("asked")
        # They are the same whatever is open, so that a provider keeps them in mind.
        self.assertIn("make_song", first["tools"])
        self.assertEqual(first["tools"], editor["tools"])
        self.assertEqual(form["tools"], [])
        # What is open is told with the message, and the user sees only their own words.
        self.assertIn(" 1.5", editor["asked"])
        self.assertEqual(self.roles(view), ["user", "done", "assistant"])
        self.assertEqual(json.loads(view["messages"][0]["text"])["turns"][1], {"say": "Done."})
        self.assertEqual((view["messages"][1]["name"], view["messages"][1]["about"]), ("edit_project", "Title"))
        (made,) = self.call(f"/api/projects/{sight['project']}")["project"]["clips"]
        calls = [
            ["edit_project", {"ops": [{"op": "trim", "clip": made["id"], "end": 3}]}],
            ["read_skill", {"name": "music-video"}],
            ["list_models", {"kind": "voice"}],
            ["list_models", {}],
        ]
        view = self.ask(film, {"calls": calls}, {"say": "Done."}, sight=sight)
        steps = [one.get("about") for one in view["messages"] if one["role"] == "step"][1:]
        self.assertEqual(steps, ["Title", "Music videos", "voice", None])

        # A tool that is not there is refused, and the user sees it.
        view = self.ask(page, {"calls": [["bash", {"command": "ls"}]]}, {"say": "I cannot."})
        self.assertEqual(view["messages"][-2]["state"], "failed")

        # Stopped, it is soon at the user's service again, with the same process.
        self.say(film, {"say": "Once upon a time", "slow": 60})
        self.wait(lambda: self.see(film)["draft"])
        self.tell(film, stop=True)
        since = time.monotonic()
        view = self.settled(film)
        self.assertLess(time.monotonic() - since, 10)
        self.assertIsNone(view["error"])
        self.assertEqual(view["messages"][-1]["text"], "Once upon a time")
        # pi itself leaves out words that were stopped, and the user still sees them.
        self.assertIsNone(self.ask(film, {"say": "Hello"})["error"])
        self.assertIn("Assistant: Once upon a time\n", self.notes("asked")[-1]["asked"])
        self.assertEqual(len({note["pid"] for note in self.notes("asked")}), 1)

        # What a provider says of the key is not kept, and what was said goes with the conversation.
        view = self.ask(film, {"error": "401: Incorrect API key provided: <key>"})
        self.assertIn("Incorrect API key provided: …", view["error"])
        self.assertNotIn(KEY, json.dumps(view))
        (file,) = self.kept(film)
        self.assertIn("provided: …", file.read_text(encoding="utf-8"))
        for path in self.folder(film).iterdir():
            self.assertNotIn(KEY, path.read_text(encoding="utf-8"))
        left = self.tell(film, delete=True)["talks"]
        self.assertEqual([talk["id"] for talk in left], [page])
        self.assertFalse(self.folder(film).exists())
        # Nothing is left of the words for the form.
        self.assertEqual(list((self.config / "pi" / str(self.port)).glob("talks/*")), [])

    def asked_to_pay(self, talk):
        """The number of the question, once it is there."""
        question = self.wait(lambda: self.see(talk)["asking"])
        self.assertEqual((self.see(talk)["state"], question["kind"]), ("asking", "pay"))
        return question["ask"]

    def test_only_the_user_agrees_to_pay(self):
        self.provider()
        sight = {"project": self.project()}
        # Words are not a reason to ask: only something that costs money is.
        view = self.ask(None, {"calls": [["show_song", {"song": "paid holiday"}]]}, {"say": "None."})
        self.assertIsNone(view["error"])
        page = view["id"]
        self.call("/api/pictures", {"provider": "fal", "key": "of-nobody"})
        self.call("/api/pictures", {"model": "veo-31-fast"})

        clip = ["make_for_project", {"items": [{"kind": "video", "text": "A lake"}]}]
        film = self.ask(None, {"say": "Hello"}, sight=sight)["id"]
        for talk, call, more in (
            (page, ["draw_artwork", {"song": self.song("Snow"), "video": True, "count": 8}], {}),
            (film, clip, {"sight": sight}),
        ):
            self.say(talk, {"calls": [call]}, {"say": "Well."}, **more)
            ask = self.asked_to_pay(talk)
            self.tell(talk, agree=False, ask=ask)
            self.assertEqual(self.settled(talk)["messages"][-2]["state"], "done")
            self.assertIn("The user said no. Nothing was ordered", self.notes("answer")[-1]["answer"])
            # Who stops it has not agreed either.
            self.say(talk, {"calls": [call]}, {"say": "Well."}, **more)
            self.assertGreater(self.asked_to_pay(talk), ask)
            self.tell(talk, stop=True)
            self.settled(talk)

        # A model that is gone would order the same again.
        self.say(film, {"calls": [clip]}, {"say": "Well."}, sight=sight)
        ask = self.asked_to_pay(film)
        os.kill(self.notes("asked")[-1]["pid"], signal.SIGTERM)
        self.assertIn("pi ended", self.settled(film)["error"])
        self.tell(film, agree=True, ask=ask)
        self.assertEqual(self.orders, [])

        # One yes is for one call, and for the question that was asked.
        self.say(film, {"calls": [clip, clip]}, {"say": "Well."}, sight=sight)
        first = self.asked_to_pay(film)
        self.tell(film, agree=True, ask=ask)
        self.tell(film, agree=True)
        time.sleep(0.5)
        self.assertEqual((self.orders, self.asked_to_pay(film)), ([], first))
        self.tell(film, agree=True, ask=first)
        self.wait(lambda: self.orders)
        second = self.wait(lambda: (one := self.see(film)["asking"]) and one["ask"] != first and one["ask"])
        self.tell(film, agree=False, ask=second)
        view = self.settled(film)
        self.assertEqual(self.roles(view)[-3:], ["done", "done", "assistant"])
        self.assertEqual(view["messages"][-2]["about"], "A lake")
        self.assertEqual([order["prompt"] for order in self.orders], ["A lake"])

    def test_no_pi_keeps_the_key_of_a_provider_that_is_gone(self):
        self.provider()
        self.assertIsNone(self.ask(None, {"say": "Hello"})["error"])
        pid = self.notes("asked")[-1]["pid"]
        self.assertNotIn(pid, [note["pid"] for note in self.notes("ended")])
        self.call("/api/language/providers", {"remove": self.id})
        self.wait(lambda: pid in [note["pid"] for note in self.notes("ended")], 20)
        self.assertNotIn(KEY, (self.config / "keys.json").read_text(encoding="utf-8"))

    def test_conversations_last_longer_than_the_service(self):
        self.provider()
        song = self.song("Snow")
        self.add_skill()
        picture = {"title": "Snow.png", "data": base64.b64encode(JPEG).decode()}
        first = self.ask(None, {"calls": [["list_songs", {}]]}, {"say": "One song."}, songs=[song], pictures=[picture], skills=["lofi-beats"])
        self.assertEqual((len(first["messages"][0]["pictures"]), first["messages"][0]["skills"]), (1, ["lofi-beats"]))
        attached = first["messages"][0]["songs"]
        self.assertEqual([one["id"] for one in attached], [song])
        self.assertIn(song, self.notes("asked")[0]["asked"])
        self.tell(first["id"], title="  My\nfolk  songs ")
        time.sleep(1.1)
        second = self.ask(None, {"say": "Hello"})
        self.end()
        self.start()
        talks = self.call("/api/assistant/talks")["talks"]
        self.assertEqual([talk["id"] for talk in talks], [second["id"], first["id"]])
        self.assertEqual((talks[1]["title"], talks[1]["state"]), ("My folk songs", ""))
        self.assertEqual(self.see(first["id"])["messages"], first["messages"])

        # pi goes on in its own file and is told nothing twice.
        (file,) = self.kept(first["id"])
        view = self.ask(first["id"], {"say": "And on."})
        self.assertEqual(self.roles(view), ["user", "done", "assistant", "user", "assistant"])
        self.assertEqual(self.kept(first["id"]), [file])
        self.assertIn("One song.", self.notes("opened")[-1]["known"])
        self.assertNotIn("One song.", self.notes("asked")[-1]["asked"])
        self.assertNotIn("error", self.call("/api/assistant/talks"))
        self.assertIn("not there", self.call("/api/assistant?talk=../versions")["error"])

    def test_a_turn_that_was_cut_off_is_not_taken_again_by_itself(self):
        self.provider()
        # The program is killed in the middle of a reply.
        killed = self.say(None, {"say": "Once", "slow": 60})
        self.wait(lambda: self.see(killed)["draft"])
        self.tell(killed, text="And then?")
        self.service.kill()
        self.service.wait()
        self.start()
        view = self.see(killed)
        self.assertEqual((view["state"], self.roles(view)), ("", ["user", "interrupted", "user"]))
        self.assertEqual(view["queued"], [])
        time.sleep(1)
        self.assertEqual(len(self.notes("asked")), 1)
        # Nobody knows how much pi has, so it hears everything in a new file.
        self.ask(killed, {"say": "The end."})
        self.assertIn("And then?", self.notes("asked")[-1]["asked"])
        self.assertIsNone(self.notes("opened")[-1]["known"])
        self.assertEqual(len(self.kept(killed)), 1)

        # Closed as usual it writes down how far it came.
        closed = self.say(None, {"say": "Once", "slow": 60})
        self.wait(lambda: self.see(closed)["draft"])
        since = time.monotonic()
        self.end()
        self.assertLess(time.monotonic() - since, 15)
        self.start()
        self.assertEqual(self.roles(self.see(closed)), ["user", "assistant", "interrupted"])
        self.assertEqual(self.see(killed)["messages"][-1]["text"], "The end.")

    def test_what_is_said_meanwhile_reaches_the_model_with_the_next_step(self):
        self.provider()
        self.call("/api/pictures", {"provider": "fal", "key": "of-nobody"})
        self.call("/api/pictures", {"model": "veo-31-fast"})
        clip = ["draw_artwork", {"song": self.song("Snow"), "video": True, "count": 8}]
        talk = self.say(None, {"calls": [clip, clip]}, {"say": "Well."})
        self.asked_to_pay(talk)
        view = self.tell(talk, text="Not that one")
        self.assertEqual((view["queued"], self.roles(view)), (["Not that one"], ["user", "working"]))
        # It is no yes, neither to this question nor to the next one of the same reply.
        view = self.settled(talk)
        self.assertEqual(self.roles(view), ["user", "done", "done", "user", "assistant"])
        self.assertTrue(all(step["declined"] for step in view["messages"][1:3]))
        self.assertEqual(view["messages"][3]["text"], "Not that one")
        for note in self.notes("answer"):
            self.assertIn("wrote something instead of yes or no", note["answer"])
        (steered,) = self.notes("steered")
        self.assertIn("Not that one", steered["steered"])
        self.assertEqual((len(self.notes("asked")), self.orders), (1, []))

        # Without another step it begins the next turn.
        self.say(talk, {"say": "One moment", "slow": 2})
        self.wait(lambda: self.see(talk)["draft"])
        self.say(talk, {"say": "Here it is."})
        view = self.settled(talk)
        self.assertEqual(self.roles(view)[-4:], ["user", "assistant", "user", "assistant"])
        self.assertEqual(view["messages"][-1]["text"], "Here it is.")

        # Stopped, it is given back and not said.
        self.say(talk, {"say": "One moment", "slow": 60})
        self.wait(lambda: self.see(talk)["draft"])
        self.tell(talk, text="Louder")
        count = len(self.notes("asked"))
        self.assertEqual(self.tell(talk, stop=True)["unsaid"], ["Louder"])
        self.tell(talk, text="Something else")
        view = self.settled(talk)
        self.assertEqual([one["text"] for one in view["messages"][-2:]], ["Something else", "I go on."])
        self.assertEqual(len(self.notes("asked")), count + 1)
        self.assertNotIn("Louder", (self.folder(talk) / "talk.json").read_text(encoding="utf-8"))

    def test_the_calls_of_a_reply_stay_with_the_project_that_was_open(self):
        self.provider()
        self.call("/api/pictures", {"provider": "fal", "key": "of-nobody"})
        self.call("/api/pictures", {"model": "veo-31-fast"})
        clip = ["draw_artwork", {"song": self.song("Snow"), "video": True, "count": 8}]

        def title(text):
            source = {"kind": "text", "text": text, "style": "title"}
            return ["edit_project", {"ops": [{"op": "place", "source": source, "start": 0, "length": 2}]}]

        def titles(project):
            return [clip["source"]["text"] for clip in self.call(f"/api/projects/{project}")["project"]["clips"]]

        first, second = self.project(), self.project()
        turns = [{"calls": [clip, title("One")]}, {"calls": [title("Two"), clip, title("Three")]}, {"calls": [title("Four")]}]
        talk = self.say(None, *turns, {"say": "Done."}, sight={"project": first})
        self.asked_to_pay(talk)
        self.tell(talk, text="This one too", sight={"project": second})
        self.wait(lambda: self.see(talk)["asking"] and titles(second))
        # The page may not show yet what the work is about, and takes nothing away.
        self.tell(talk, text="Go on", sight={"project": ""})
        view = self.settled(talk)
        self.assertEqual(view["error"], None)
        self.assertEqual((titles(first), titles(second)), (["One"], ["Two", "Three", "Four"]))
        for note in self.notes("steered"):
            self.assertIn(f"The project {second} is open", note["steered"])
        self.assertEqual(len(self.notes("steered")), 2)
        # When the user speaks next, what they have open counts alone.
        self.ask(talk, {"say": "None."}, sight={"project": ""})
        self.assertIn("No song and no project is open", self.notes("asked")[-1]["asked"])

    def test_names_are_told_as_they_are_and_folders_are_not(self):
        self.provider()
        # The folder of the user has the name of the account.
        name, folder = f"Hello {self.root.name}, come home", str(self.root / "models" / "lm")
        self.end()
        (self.root / "warmup-failures.json").write_text(json.dumps([{"cause": f"{folder} is broken"}] * 9))
        self.start()
        self.wait(lambda: self.call("/api/info")["readiness"] == "failed")
        project = {"version": 1, "name": name, "width": 1920, "height": 1080, "fps": 30, "volume": 1}
        film = self.call("/api/projects", {"project": {**project, "tracks": [], "clips": []}})["id"]
        view = self.ask(None, {"calls": [["status", {}]]}, {"say": "It is broken."}, sight={"project": film})
        self.assertEqual(self.roles(view), ["user", "done", "assistant"])
        asked, answer = self.notes("asked")[-1]["asked"], self.notes("answer")[-1]["answer"]
        self.assertIn(name, asked)
        for text in (asked, answer):
            self.assertIn("is broken", text)
            self.assertNotIn(str(self.root), text.replace("\\\\", "\\"))

    def test_what_a_tool_did_is_told_when_pi_dies_beside_it(self):
        self.provider()
        song = ["make_song", {"description": "audible", "seconds": 4}]
        talk = self.say(None, {"calls": [song]}, {"say": "It is made."})
        self.wait(lambda: self.see(talk)["state"] == "working")
        os.kill(self.notes("asked")[-1]["pid"], signal.SIGTERM)
        view = self.settled(talk)
        self.assertIn("What is done stays", view["error"])
        self.assertEqual(self.roles(view), ["user", "done"])
        (made,) = view["messages"][1]["card"]["songs"]
        self.tell(talk, again=True)
        self.assertIsNone(self.settled(talk)["error"])
        asked = self.notes("asked")[-1]["asked"]
        self.assertIn("make_song answered: ", asked)
        self.assertIn(f'"{made["id"][:8]}"', asked)

    def test_an_answer_is_there_as_soon_as_the_model_has_ended_it(self):
        self.provider()
        # What came to the limit of the model stays, and is not asked for again.
        view = self.ask(None, {"say": "Verse one", "cut": True})
        self.assertEqual((view["error"], self.roles(view)), (None, ["user", "assistant", "cut"]))
        talk = view["id"]
        self.assertIn("its limit for one answer", self.ask(talk, {"cut": True})["error"])

        # The summary after it can take long. What is said meanwhile waits, and a stop ends it.
        self.say(talk, {"say": "Done.", "shortens": 60})
        view = self.wait(lambda: (now := self.see(talk))["state"] == "shortening" and now)
        self.assertEqual((view["messages"][-1]["text"], view["draft"]), ("Done.", ""))
        self.assertEqual(self.tell(talk, text="More")["queued"], ["More"])
        self.tell(talk, stop=True)
        self.assertEqual(self.settled(talk)["messages"][-1]["text"], "Done.")

        # A pi that dies there has done its work.
        self.say(talk, {"say": "Done again.", "shortens": 60})
        self.wait(lambda: self.see(talk)["state"] == "shortening")
        self.tell(talk, text="More")
        os.kill(self.notes("asked")[-1]["pid"], signal.SIGTERM)
        view = self.settled(talk)
        self.assertIsNone(view["error"])
        self.assertEqual([one["text"] for one in view["messages"][-3:]], ["Done again.", "More", "I go on."])
        self.assertIn("Assistant: Done again.", self.notes("asked")[-1]["asked"])

    def test_a_conversation_that_does_not_fit_any_more_is_told_anew(self):
        far = [{"id": "large", "context": 200_000}, {"id": "small", "context": 32_000}]
        wish = {"name": "Far", "url": "http://127.0.0.1:9/v1", "key": KEY, "models": far}
        id = self.call("/api/language/providers", {"save": wish})["saved"]
        choose = lambda model: self.call("/api/language", {"server": "pi", "model": f"{id}/{model}"})
        choose("large")
        talk = self.ask(None, {"say": "A long story."})["id"]
        for model, goes_on in (("large", True), ("small", False), ("small", True), ("large", True)):
            choose(model)
            self.assertIsNone(self.ask(talk, {"say": "And on."})["error"])
            self.assertEqual(self.notes("opened")[-1]["known"] is not None, goes_on, model)
            self.assertEqual("Assistant: A long story." in self.notes("asked")[-1]["asked"], not goes_on)
        # When pi cannot shorten it, everything after that would fail as well.
        view = self.ask(talk, {"say": "Done.", "shortens": 0.1, "refused": "The summary is too long"})
        self.assertEqual((view["error"], view["messages"][-1]["text"]), (None, "Done."))
        self.ask(talk, {"say": "Hello again."})
        self.assertIsNone(self.notes("opened")[-1]["known"])
        self.assertIn("Assistant: Done.", self.notes("asked")[-1]["asked"])
        self.assertEqual(len(self.kept(talk)), 1)

    def test_a_model_without_room_for_a_reply_is_refused_with_a_reason(self):
        self.provider(context=8192)
        view = self.ask(None, {"say": "Hello"})
        self.assertIn("can keep only 8192 tokens in mind", view["error"])
        self.assertEqual(self.notes("asked"), [])
        # For a few words in the form it is large enough.
        self.call("/api/assistant", {"place": "write", "text": json.dumps({"turns": [{"say": "A song"}]})})
        self.wait(lambda: self.notes("asked"))

    def test_what_went_wrong_is_tried_again_only_when_the_user_says_so(self):
        self.provider()
        view = self.ask(None, {"error": "529: overloaded"})
        self.assertIn("overloaded", view["error"])
        self.end()
        self.start()
        talk = view["id"]
        self.assertIn("overloaded", self.see(talk)["error"])
        self.tell(talk, again=True)
        view = self.settled(talk)
        self.assertEqual((view["error"], self.roles(view)), (None, ["user", "assistant"]))
        self.assertIn("broke off", self.notes("asked")[-1]["asked"])
        self.assertIn("nothing to try again", self.tell(talk, again=True)["error"])

    def test_two_conversations_work_at_once_and_one_can_be_removed(self):
        self.provider()
        one = self.say(None, {"say": "One", "slow": 60})
        other = self.say(None, {"say": "Two", "slow": 3}, {"say": "!"})
        for talk in (one, other):
            self.wait(lambda: self.see(talk)["draft"])
        states = [talk["state"] for talk in self.call("/api/assistant/talks")["talks"]]
        self.assertEqual(states, ["writing", "writing"])
        self.assertEqual(len({note["pid"] for note in self.notes("asked")}), 2)
        self.assertEqual([talk["id"] for talk in self.tell(one, delete=True)["talks"]], [other])
        self.assertIn("not there", self.see(one)["error"])
        self.wait(lambda: not self.folder(one).exists())
        view = self.settled(other)
        self.assertEqual((view["error"], view["messages"][-1]["text"]), (None, "!"))
        time.sleep(1)
        self.assertFalse(self.folder(one).exists())
        self.assertEqual(len(self.call("/api/assistant/talks")["talks"]), 1)

    def test_a_conversation_goes_on_with_another_model(self):
        self.ollama()
        self.replies += [self.calls("list_songs"), {"content": "There is none."}]
        # What is said meanwhile is told with the next step here too.
        self.gate.clear()
        talk = self.call("/api/assistant", {"text": "Which songs do I have?"})["id"]
        self.wait(lambda: self.asked)
        self.tell(talk, text="Only the new ones")
        self.gate.set()
        view = self.settled(talk)
        self.assertEqual(self.roles(view), ["user", "done", "user", "assistant"])
        self.assertEqual([one["role"] for one in self.asked[-1]], ["system", "user", "assistant", "tool", "user"])

        self.provider()
        self.ask(talk, {"calls": [["show_song", {"song": "Snow"}]]}, {"say": "Not there."})
        asked = self.notes("asked")[-1]["asked"]
        for part in ("Which songs do I have?", "list_songs answered: ", "Only the new ones", "There is none."):
            self.assertIn(part, asked)
        self.ask(talk, {"say": "Yes."})
        self.assertNotIn("There is none.", self.notes("asked")[-1]["asked"])

        # And back: what pi did is known here, each call with its answer.
        self.call("/api/language", self.small)
        self.replies.append({"content": "As I said."})
        self.tell(talk, text="Really?")
        self.assertEqual(self.settled(talk)["messages"][-1]["text"], "As I said.")
        roles = [one["role"] for one in self.asked[-1]]
        turns = ["user", "assistant", "tool", "user", "assistant", "user", "assistant", "tool", "assistant"]
        self.assertEqual(roles, ["system", *turns, "user", "assistant", "user"])
        self.assertIn("No song matches 'Snow'", self.asked[-1][8]["content"])

        # Of a conversation that is too long the oldest part goes, and the user is told once.
        for turn in range(3):
            self.replies.append({"content": "Long."})
            self.tell(talk, text=f"{turn} " + "雪" * 5_000)
            view = self.settled(talk)
            self.assertIsNone(view["error"])
        self.assertEqual(self.roles(view).count("shortened"), 1)
        self.assertNotIn("Which songs", json.dumps(self.asked[-1]))
        self.assertTrue(self.asked[-1][-1]["content"].startswith("2 "))

    def test_a_model_of_this_computer_gets_the_tools_for_the_project_it_opened(self):
        self.ollama()
        self.replies += [self.calls("new_project", name="Snow"), {"content": "It is open."}, {"content": "Yes."}]
        view = self.settled(self.call("/api/assistant", {"text": "Begin a film"})["id"])
        self.assertEqual((view["error"], self.roles(view)), (None, ["user", "done", "assistant"]))
        made = view["messages"][1]["card"]["project"]["id"]
        self.assertEqual([("place" in names) for names in self.offered], [False, True])
        self.assertNotIn(made, self.asked[0][1]["content"])
        self.assertIn(made, self.asked[1][1]["content"])
        # What the user has open when they speak next counts again.
        self.tell(view["id"], text="Where are we?", sight={"project": "", "selected": [], "song": ""})
        self.settled(view["id"])
        self.assertNotIn("place", self.offered[2])

    def add_skill(self, name="lofi-beats"):
        text = f"---\nname: {name}\ndescription: Slow beats for {name}\n---\nKeep to 74 BPM."
        files = {f"mine/{name}/SKILL.md": text, f"mine/{name}/references/drums.md": "Brushes only."}
        sent = [{"path": path, "data": base64.b64encode(text.encode()).decode()} for path, text in files.items()]
        return self.call("/api/assistant/skills", {"files": sent})

    def test_a_skill_of_the_user_is_registered_with_pi_and_read_only_when_needed(self):
        self.provider()
        self.ask(None, {"say": "Hello"})
        self.assertNotIn("# Skills the user has added", self.notes("asked")[-1]["rules"])
        self.assertEqual(self.add_skill()["added"], ["lofi-beats"])
        self.assertTrue((self.config / "skills/lofi-beats/references/drums.md").is_file())
        # pi that runs already knows it with the next request, and only what it is for.
        drums = {"name": "lofi-beats", "file": "references/drums.md"}
        read = [["read_skill", {"name": "lofi-beats"}], ["read_skill", drums]]
        out = ["read_skill", {"name": "lofi-beats", "file": "../../settings.json"}]
        view = self.ask(None, {"calls": [*read, out]}, {"say": "Done."}, skills=["lofi-beats"])
        last = self.notes("asked")[-1]
        self.assertEqual(len({note["pid"] for note in self.notes("asked")}), 1)
        self.assertIn("- lofi-beats: Slow beats for lofi-beats", last["rules"])
        self.assertNotIn("74 BPM", last["rules"] + last["asked"])
        self.assertIn("Chosen skill: lofi-beats", last["asked"])
        text, drums, refused = self.notes("answer")
        self.assertIn("Keep to 74 BPM.", text["answer"])
        self.assertIn("references/drums.md", text["answer"])
        self.assertEqual(drums["answer"], "Brushes only.")
        self.assertTrue(refused["isError"])
        self.assertEqual(view["messages"][0]["skills"], ["lofi-beats"])
        self.assertEqual(view["messages"][1]["about"], "lofi-beats")

        self.assertEqual(self.call("/api/assistant/skills", {"remove": "lofi-beats"})["skills"], [])
        self.assertIn("error", self.call("/api/assistant", {"text": "Hello", "skills": ["lofi-beats"]}))
        self.ask(None, {"say": "Hello"})
        self.assertNotIn("lofi", self.notes("asked")[-1]["rules"])
        wrong = {"files": [{"path": "../SKILL.md", "data": ""}]}
        self.assertIn("error", self.call("/api/assistant/skills", wrong))

    def test_a_model_of_this_computer_reads_a_skill_when_it_needs_it(self):
        self.ollama()
        self.add_skill()
        self.replies += [self.calls("read_skill", name="lofi-beats"), {"content": "Done."}]
        self.settled(self.call("/api/assistant", {"text": "A song"})["id"])
        first, second = self.asked
        self.assertIn("- lofi-beats: Slow beats for lofi-beats", first[0]["content"])
        self.assertNotIn("74 BPM", json.dumps(first))
        self.assertIn("Keep to 74 BPM.", second[-1]["content"])

    def test_a_picture_is_shown_to_a_model_that_sees_and_becomes_a_cover(self):
        self.provider(vision=True)
        song = self.song("Snow")
        picture = {"title": "Snow.png", "data": base64.b64encode(JPEG).decode()}
        use = lambda **more: ["use_picture", {"picture": "Snow.png", **more}]
        view = self.ask(None, {"calls": [use(song=song)]}, {"say": "Done."}, pictures=[picture])
        self.assertIsNone(view["error"])
        self.assertEqual(self.roles(view), ["user", "done", "assistant"], self.notes("answer"))
        (sent,) = self.notes("asked")[-1]["images"]
        self.assertEqual((sent["data"], sent["mimeType"]), (picture["data"], "image/jpeg"))
        (kept,) = view["messages"][0]["pictures"]
        self.assertEqual(kept["title"], "Snow.png")
        place = f"/api/assistant/picture?talk={view['id']}&name={kept['file']}"
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}{place}", timeout=30) as reply:
            self.assertEqual((reply.read(), reply.headers["Content-Type"]), (JPEG, "image/jpeg"))
        other = f"http://127.0.0.1:{self.port}/api/assistant/picture?talk={view['id']}&name=talk.json"
        with self.assertRaises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(other, timeout=30)
        refused.exception.close()
        broken = {"title": "x", "data": "QUJD"}
        self.assertIn("error", self.call("/api/assistant", {"text": "No", "pictures": [broken]}))
        # What is said meanwhile brings its picture too.
        talk = view["id"]
        self.say(talk, {"say": "One moment", "slow": 2, "calls": [["list_models", {}]]}, {"say": "Yes."})
        self.wait(lambda: self.see(talk)["draft"])
        self.tell(talk, text="And this", pictures=[picture])
        self.settled(talk)
        self.assertEqual(len(self.notes("steered")[-1]["images"]), 1)
        self.tell(talk, delete=True)
        self.assertFalse(self.folder(talk).exists())

    def test_a_model_that_does_not_see_is_told_so_and_can_use_the_picture(self):
        self.provider(vision=False, context=100000)
        project = self.project()
        picture = {"title": "Snow.png", "data": base64.b64encode(JPEG).decode()}
        sight = {"project": project, "at": 0, "selected": [], "song": ""}
        use = {"calls": [["use_picture", {"picture": "Snow.png"}]]}
        view = self.ask(None, use, {"say": "Done."}, pictures=[picture], sight=sight)
        self.assertEqual(self.roles(view), ["user", "done", "assistant"], self.notes("answer"))
        asked = self.notes("asked")[-1]
        self.assertEqual(asked["images"], [])
        self.assertIn("you cannot see the attached picture", asked["asked"])

    def leave(self, talk, name):
        """As if a tool had begun the change to another music model just before the service ended."""
        self.end()
        file = self.folder(talk) / "talk.json"
        kept = json.loads(file.read_text(encoding="utf-8"))
        file.write_text(json.dumps({**kept, "leaving": {"id": "x", "name": name}}), encoding="utf-8")

    def test_the_form_for_a_song_is_no_conversation(self):
        self.provider()
        self.assertIn("error", self.tell("write", text="Hello"))
        self.assertEqual(self.notes("asked"), [])

    def test_a_conversation_goes_on_by_itself_when_the_music_model_has_changed(self):
        self.provider()
        talk = self.ask(None, {"say": "I change the model."})["id"]
        self.leave(talk, "YuE2")
        self.start()
        self.wait(lambda: len(self.notes("asked")) == 2)
        view = self.settled(talk)
        self.assertEqual(self.roles(view), ["user", "assistant", "model_ready", "assistant"])
        self.assertEqual(view["messages"][2]["name"], "YuE2")
        self.assertIn("YuE2 is the music model now.", self.notes("asked")[-1]["asked"])

        self.leave(talk, "YuE2")
        (self.root / "warmup-failures.json").write_text(json.dumps([{"cause": "The file is broken"}] * 9))
        self.start()
        self.wait(lambda: len(self.notes("asked")) == 3)
        view = self.settled(talk)
        self.assertEqual(self.roles(view)[-2:], ["model_failed", "assistant"])
        self.assertIn("broken", view["messages"][-2]["error"])
        self.assertIn("could not be loaded", self.notes("asked")[-1]["asked"])
        # It happened once.
        self.end()
        self.start()
        time.sleep(2)
        self.assertEqual(self.see(talk)["messages"], view["messages"])


if __name__ == "__main__":
    unittest.main()
