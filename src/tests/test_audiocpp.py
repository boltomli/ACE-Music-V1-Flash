"""Exercise the audio.cpp protocol without a GPU, server, network or playback."""

import base64
from contextlib import nullcontext
import hashlib
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np
import soundfile as sf

from acemusic.backend import audiocpp as cpp
from src.tools.audiocpp import install


def wave(data, rate=48000):
    stream = BytesIO()
    sf.write(stream, data, rate, format="WAV", subtype="FLOAT")
    return base64.b64encode(stream.getvalue()).decode("ascii")


class AudioCppTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.folder = self.root / "audio.cpp"
        self.folder.mkdir()
        (self.folder / "voice.gguf").touch()

    def pipeline(self, family, params, kind="music", mode="offline", **extra):
        config = dict(family=family, kind=kind, path="voice.gguf", backend="cpu", mode=mode, **extra)
        (self.folder / "test.json").write_text(json.dumps(config))
        server = Mock(**{"give_way.return_value": False})
        server.start.return_value = params
        server.child.poll.return_value = None
        with patch.object(cpp, "Server", return_value=server):
            return cpp.Pipeline(SimpleNamespace(audiocpp="test", models=self.root))

    def test_flash_uses_music_end_token_and_never_silently_shortens_a_song(self):
        pipe = self.pipeline(
            "ace_music",
            {
                "duration_sec": {"type": "float", "default": 30},
                "seed": {"type": "int"},
                "lyrics": {"type": "string"},
                "natural_duration": {"type": "bool"},
            },
            mode="streaming",
        )
        request = dict(caption="folk", lyrics="river", seed=0)
        options = pipe.normalize(request)["options"]
        self.assertEqual(pipe.request(options)["options"], {"lyrics": "river", "seed": 0, "natural_duration": True})
        self.assertTrue(options["streaming"])
        self.assertIsNone(pipe.describe()["duration_default"])
        del pipe.params["natural_duration"]
        with self.assertRaisesRegex(ValueError, "30 seconds"):
            pipe.normalize(request)
        fixed = pipe.normalize(dict(request, duration=210))["options"]
        self.assertEqual(pipe.request(fixed)["options"]["duration_sec"], 210)
        self.assertNotIn("natural_duration", pipe.request(fixed)["options"])

    def test_kokoro_uses_short_lived_dictionary_path_and_preserves_overrides(self):
        data = self.root / ("long-" * 32) / "espeak-ng-data"
        data.mkdir(parents=True)
        (data / "phontab").write_bytes(b"dictionary")
        loader = SimpleNamespace(get_library_path=lambda: "libespeak", get_data_path=lambda: str(data))
        with patch.dict("sys.modules", espeakng_loader=loader), patch.dict("os.environ", {}, clear=True):
            env = cpp.server_environment("kokoro_tts", self.folder)
            self.assertEqual(env["AUDIOCPP_ESPEAK_LIBRARY"], "libespeak")
            alias = Path(env["AUDIOCPP_ESPEAK_DATA"])
            self.assertEqual(alias, self.folder / "espeak-ng-data")
            self.assertEqual((alias / "phontab").read_bytes(), b"dictionary")
            self.assertNotIn("AUDIOCPP_ESPEAK_DATA", cpp.server_environment("supertonic", self.folder))
            with patch.dict("os.environ", AUDIOCPP_ESPEAK_DATA="custom"):
                self.assertEqual(cpp.server_environment("kokoro_tts", self.folder)["AUDIOCPP_ESPEAK_DATA"], "custom")

    def test_pocket_voice_is_a_task_field_and_must_ship_with_the_package(self):
        pipe = self.pipeline("pocket_tts", {}, kind="tts", voices=["alba", "lola"])
        request = dict(caption="Read this")
        options = pipe.normalize(request)["options"]
        self.assertEqual(pipe.request(options), {"text": "Read this", "voice_id": "alba", "options": {}})
        request["audiocpp_options"] = {"voice_id": "lola"}
        self.assertEqual(pipe.request(pipe.normalize(request)["options"])["voice_id"], "lola")
        with self.assertRaises(ValueError):
            pipe.normalize(dict(request, audiocpp_options={"voice_id": "../alba"}))

    def test_omnivoice_is_given_the_words_it_knows(self):
        # Issue 378: everything else was refused by the engine, after the model was loaded.
        params = {"instruct": {"type": "string"}}
        pipe = self.pipeline("omnivoice", params, kind="tts")
        groups = pipe.fields["instruct"]["words"]
        self.assertEqual(list(groups), ["voice", "age", "pitch", "delivery", "accent"])

        def tone(text):
            return pipe.normalize(dict(caption="Hello", audiocpp_options={"instruct": text}))["options"]["audiocpp_options"]["instruct"]

        self.assertEqual(tone("Female, young adult，whisper"), "female, young adult, whisper")
        # It knows the same words in Chinese.
        self.assertEqual(tone("女，低音调, 四川话"), "female, low pitch, 四川话")
        self.assertEqual(tone(""), "")
        for text in ("heavy industrial metal, male", "male, female", "british accent, 四川话"):
            with self.subTest(text=text), self.assertRaisesRegex(ValueError, "at most one of each group: female, male; child"):
                tone(text)
        # Another model is told anything.
        free = self.pipeline("qwen3_tts", params, kind="tts")
        self.assertNotIn("words", free.fields["instruct"])
        self.assertEqual(cpp.checked_options({"instruct": "like a pirate"}, free.fields), {"instruct": "like a pirate"})

    def test_qwen3_is_told_a_speaker_of_the_language_when_none_is_chosen(self):
        params = {"voice_id": {"type": "enum", "values": ["ono_anna", "ryan", "sohee", "vivian"]}}
        pipe = self.pipeline("qwen3_tts", params, kind="tts")
        for text, voice in (
            ("Hello", "ryan"),
            ("你好", "vivian"),
            ("こんにちは、世界", "ono_anna"),
            ("안녕하세요", "sohee"),
        ):
            options = pipe.normalize(dict(caption=text))["options"]
            self.assertEqual(pipe.request(options), {"text": text, "options": {"voice_id": voice}})
        options = pipe.normalize(dict(caption="Hello", audiocpp_options={"voice_id": "sohee"}))["options"]
        self.assertEqual(pipe.request(options)["options"], {"voice_id": "sohee"})
        # Another model chooses for itself.
        self.assertEqual(
            self.pipeline("ming3_audio", params, kind="tts").request(options | {"audiocpp_options": {}})["options"], {}
        )

    def test_a_line_for_the_editor_uses_what_the_model_knows_and_keeps_it_warm(self):
        server = Mock(**{"give_way.return_value": False})
        server.start.return_value = {"seed": {"type": "int"}, "speed": {"type": "float", "default": 1}}
        server.child.poll.return_value = None
        server.audio.side_effect = lambda request, streaming: iter([np.ones((480, 2), "float32")])
        config = dict(family="pocket_tts", kind="tts", path="voice.gguf", backend="cpu", voices=["alba", "lola"])
        voice, seen = cpp.Voice(), []
        self.addCleanup(voice.close)
        with patch.object(cpp, "Server", return_value=server) as begun:
            # A sound's options and a model without an instruction: what it does not know is left out.
            options = dict(voice_id="lola", seed=7, instruct="Whisper")
            self.assertEqual(voice.make(config, "server", "Read this", options, None, seen.append).shape, (480, 2))
            voice.make(config, "server", "And this", {})
            self.assertEqual(begun.call_count, 1)
            requests = [call.args[0] for call in server.audio.call_args_list]
            self.assertEqual(requests[0], {"text": "Read this", "voice_id": "lola", "options": {"seed": 7}})
            self.assertEqual(requests[1]["voice_id"], "alba")
            self.assertEqual(seen, [server])
            voice.make({**config, "path": "other.gguf"}, "server", "Another", {})
            self.assertEqual(begun.call_count, 2)
            with self.assertRaises(ValueError):
                voice.make({**config, "kind": "sep"}, "server", "x", {})
        # A song that begins has the memory of a voice that waits, and not of one that speaks.
        server.close.reset_mock()
        voice.leave()
        server.close.assert_called_once_with()
        voice.leave()
        server.close.assert_called_once_with()
        server.audio.side_effect = lambda request, streaming: [voice.leave(), np.ones((480, 2), "float32")][1:]
        with patch.object(cpp, "Server", return_value=server) as begun:
            voice.make(config, "server", "Again", {})
            begun.assert_called_once()
            server.close.assert_called_once_with()
            # Given up at the last moment, its server does not stay behind for good.
            with self.assertRaises(RuntimeError):
                voice.make(config, "server", "Never", {}, None, Mock(side_effect=RuntimeError("Cancelled")))
            self.assertEqual(server.close.call_count, 2)
        quiet = np.concatenate([np.zeros((48000, 2)), np.ones((4800, 2)), np.zeros((48000, 2))])
        self.assertEqual(len(cpp.quiet_ends(quiet)), 4800 + 2 * 3840)

    def test_a_cancel_before_the_process_exists_is_not_lost(self):
        binary = self.root / "audiocpp_server"
        binary.touch()
        server = cpp.Server(dict(family="htdemucs", kind="sep", path="split.gguf", backend="cpu"), binary)
        child = Mock(**{"poll.return_value": None})

        def begin(*args, **options):
            # While the configuration was written and the cards were listed.
            server.interrupt()
            return child

        with patch.object(cpp.subprocess, "Popen", side_effect=begin), patch.object(server, "request") as asked:
            with self.assertRaises(InterruptedError):
                server.start()
        asked.assert_not_called()
        child.kill.assert_called_once_with()
        self.assertIsNone(server.child)

    def test_language_control_follows_the_model_schema(self):
        for spec in ({"type": "string"}, {"type": "enum", "values": ["zh", "en"]}):
            pipe = self.pipeline("qwen3_tts", {"language": spec}, kind="tts")
            request = dict(caption="你好", audiocpp_options={"language": "zh"})
            options = pipe.normalize(request)["options"]
            self.assertEqual(pipe.request(options)["options"]["language"], "zh")
        with self.assertRaises(ValueError):
            pipe.normalize(dict(request, audiocpp_options={"language": "unknown"}))

    def test_voice_choices_are_claimed_by_the_server(self):
        pipe = self.pipeline(
            "supertonic",
            {
                "voice_id": {"type": "enum", "values": ["M1", "F1"]},
                "speed": {"type": "float", "min": 0.75},
                "voice_file": {"type": "string"},
                "stream_frames_per_event": {"type": "int"},
            },
            kind="tts",
        )
        self.assertEqual(set(pipe.fields), {"voice_id", "speed"})
        request = dict(caption="Read this", audiocpp_options={"voice_id": "F1", "speed": 1.25})
        result = pipe.normalize(request)
        self.assertEqual(result["model_revision"]["audio_kind"], "tts")
        self.assertEqual(pipe.request(result["options"]), {"text": "Read this", "options": request["audiocpp_options"]})
        for values in ({"speed": 0.6}, {"speed": True}, {"voice_id": "unknown"}, {"voice_file": "/tmp/x"}):
            with self.subTest(values=values), self.assertRaises(ValueError):
                pipe.normalize(dict(request, audiocpp_options=values))
        for extra in ({"duration": 90}, {"lyrics": "ignored"}, {"abc": True}, {"max_duration": 30}):
            with self.assertRaises(ValueError):
                pipe.normalize(dict(request, **extra))

    def test_effects_use_their_own_bounds_and_sampler(self):
        pipe = self.pipeline(
            "moss_soundeffect",
            {
                "num_steps": {"type": "int", "default": 100},
                "duration_sec": {"type": "float", "max": 30},
                "negative_prompt": {"type": "string"},
            },
            kind="sfx",
        )
        request = dict(caption="rain", audiocpp_options={"num_steps": 50, "negative_prompt": "voice"})
        options = pipe.normalize(request)["options"]
        self.assertEqual(options["steps"], 50)
        self.assertEqual(pipe.request(options)["options"], request["audiocpp_options"])
        self.assertFalse(pipe.describe()["supports_lyrics"])
        with self.assertRaises(ValueError):
            pipe.normalize(dict(request, duration=90))
        with self.assertRaises(ValueError):
            pipe.normalize(dict(request, audiocpp_options={"num_steps": 1.5}))

    def test_untrusted_selection_cannot_choose_files_or_executables(self):
        for name in ("", "../test", "a/b", "test.json", "x" * 65):
            with self.assertRaises(ValueError):
                cpp.recipe(self.root, name)
        with patch.dict("os.environ", ACEMUSIC_AUDIOCPP_SERVER="relative"):
            with self.assertRaises(ValueError):
                cpp.Server({})
        with self.assertRaises(ValueError):
            self.pipeline("../binary", {})
        with self.assertRaises(ValueError):
            self.pipeline("bad", {}, kind="asr")

    def test_stream_matches_float_pcm_and_skips_repeated_done_audio(self):
        reference = np.random.default_rng(42).uniform(-0.5, 0.5, size=(4096, 2)).astype("float32")
        events = [{"type": "task.stream.event", "event": {"audio": wave(chunk)}} for chunk in np.split(reference, 2)]
        events.append({"type": "task.stream.done", "audio": wave(reference)})
        body = b"".join(b"data: " + json.dumps(item).encode() + b"\n\n" for item in events)
        server = object.__new__(cpp.Server)
        server.request = Mock(return_value=nullcontext(BytesIO(body)))
        pcm = np.concatenate(list(server.audio({}, True)))
        np.testing.assert_array_equal(pcm, reference)
        server.request = Mock(return_value=nullcontext(BytesIO(body.split(b"\n")[0] + b"\n")))
        with self.assertRaisesRegex(RuntimeError, "before completion"):
            list(server.audio({}, True))

    def test_mono_resampling_and_invalid_samples(self):
        original = np.sin(np.arange(24000) * (2 * np.pi * 440 / 24000)).astype("float32")
        pcm = cpp.samples(wave(original, rate=24000))
        self.assertEqual(pcm.shape, (48000, 2))
        np.testing.assert_array_equal(pcm[:, 0], pcm[:, 1])
        ideal = np.sin(np.arange(48000) * (2 * np.pi * 440 / 48000))
        self.assertLess(np.sqrt(np.mean((ideal - pcm[:, 0]) ** 2)), 0.001)
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            cpp.samples(wave(np.array([np.nan])))

    def test_resume_publishes_only_after_exact_replay(self):
        pipe = self.pipeline("supertonic", {}, "tts")
        pcm = np.arange(32, dtype="<f4").reshape(-1, 2) / 32
        previous = self.root / "prev"
        previous.write_bytes(pcm[:7].tobytes())
        session = SimpleNamespace(
            options=pipe.normalize({"caption": "Hi"})["options"],
            timeline=SimpleNamespace(committed=7),
            cancelled=Event(),
            pcm=previous,
            append=Mock(),
            music_progress=Mock(),
        )
        pipe.server.audio.return_value = [pcm[:4], pcm[4:]]
        pipe.render(session)
        self.assertEqual(session.timeline.committed, 16)
        self.assertEqual(session.append.call_args.args[0], 7)
        np.testing.assert_array_equal(session.append.call_args.args[1], pcm[7:])
        pipe.server.audio.return_value = [pcm + 1]
        with self.assertRaisesRegex(ValueError, "differs"):
            pipe.render(session)
        session.append.assert_called_once()
        pipe.server.close.assert_called_once()
        session.options["recipe_hash"] = "changed"
        with self.assertRaisesRegex(ValueError, "original"):
            pipe.render(session)

    def test_optional_options_go_only_to_models_that_declare_them(self):
        sent = []

        class Fake:
            def __init__(self, params):
                self.params = params

            def start(self):
                return self.params

            def request(self, route, body):
                sent.append(body["request"])
                return nullcontext(BytesIO(b"{}"))

            def close(self):
                pass

        request = {"audio": "a.wav", "options": {"output_format": "midi", "pitch_shift": 2}}
        for params in ({"output_format": {}}, {"max_tokens": {}}):
            with patch.object(cpp, "Server", return_value=Fake(params)):
                cpp.run({}, None, request, optional=("output_format",))
        self.assertEqual(sent[0]["options"], {"output_format": "midi", "pitch_shift": 2})
        self.assertEqual(sent[1]["options"], {"pitch_shift": 2})
        self.assertEqual(request["options"]["output_format"], "midi")

    def test_lead_sheet_events_become_midi_parts(self):
        events = {"events": [
            {"time": 0.5, "notes": [{"pitch": 76, "track": 0, "end_time": 0.75}]},
            {"time": 1.0, "notes": [{"pitch": 64, "track": 1, "end_time": 1.5}, {"pitch": 78, "track": 0, "end_time": 1.25}]},
            {"time": 2.0, "notes": []},
        ]}
        payload = base64.b64encode(json.dumps(events).encode()).decode()
        result = {"artifacts": [
            {"id": "score", "meta": {"format": "abc"}, "payload": base64.b64encode(b"X:1").decode()},
            {"id": "events", "meta": {"format": "sheetsage2-events-json"}, "payload": payload},
        ]}
        parts = cpp.event_parts(result)
        self.assertEqual([p["name"] for p in parts], ["Vocal melody", "Instrument melody"])
        self.assertEqual(parts[0]["notes"], [[0.5, 0.75, 76, 100], [1.0, 1.25, 78, 100]])
        self.assertEqual(parts[1]["notes"], [[1.0, 1.5, 64, 100]])
        self.assertIsNone(cpp.event_parts({"artifacts": [result["artifacts"][0]]}))

    def test_installer_checks_hash_before_publishing_and_preserves_edits(self):
        item = dict(
            url="https://example.invalid/m.gguf",
            recipe={"family": "ace_music"},
            size=3,
            sha256=hashlib.sha256(b"abc").hexdigest(),
        )
        with patch.dict(install.CATALOG, demo=item), patch("urllib.request.urlopen") as get:
            get.return_value = BytesIO(b"bad")
            with self.assertRaisesRegex(SystemExit, "SHA-256"):
                install.add_model(self.root, "demo", "cpu")
            self.assertFalse((self.folder / "m.gguf").exists())
            recipe = self.folder / "demo.json"
            self.assertFalse(recipe.exists())
            get.return_value = BytesIO(b"abc")
            install.add_model(self.root, "demo", "cpu")
            self.assertEqual(cpp.recipe(self.root, "demo")["backend"], "cpu")
            with self.assertRaisesRegex(SystemExit, "Keeping"):
                install.add_model(self.root, "demo", "cuda")
            self.assertEqual(cpp.recipe(self.root, "demo")["backend"], "cpu")
