"""Voice and style clips: where they are cut, what the language model reads, and what is kept."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np

from acemusic import reference
from acemusic.lm.contract import SYSTEM_PROMPT, add_style, build_chat_prompt
from acemusic.lm.stages import LMStages
from acemusic.options import validate_options
from acemusic.timeline import SAMPLE_RATE, SAMPLES_PER_FRAME
from tests.test_sections import FIRST, LAST, SectionTests as Sections

SONG, OTHER = "a" * 32, "c" * 32
PLAN = "<think>\nbpm: 120\ncaption: Folk\nduration: 64\nlanguage: en\ntimesignature: '4'\n</think>"
SCORE = "X:1\nM:4/4\nL:1/8\nQ:1/4=120\nK:C\nCDEF GABc|\n</abc>"


def sung(*passages, seconds):
    """Stereo noise during the passages and silence elsewhere."""
    audio = np.zeros((int(seconds * SAMPLE_RATE), 2), np.float32)
    noise = np.random.default_rng(0)
    for begin, end in passages:
        a, b = int(begin * SAMPLE_RATE), int(end * SAMPLE_RATE)
        audio[a:b] = noise.normal(0, 0.1, (b - a, 2))
    return audio


class ClipTests(unittest.TestCase):
    def seconds(self, *arguments):
        return [sample / SAMPLE_RATE for sample in reference.window(*arguments)]

    def test_a_voice_clip_has_one_heading(self):
        for clip in ("old words", "[Verse]\nold words", "\n[Verse]\nold words\n"):
            self.assertEqual(reference.voice_lyrics(clip, "new words"), "[Verse]\nold words\n\nnew words")
        self.assertEqual(reference.voice_lyrics("[Chorus]\nold", "new"), "[Chorus]\nold\n\nnew")

    def test_a_voice_clip_ends_where_the_singing_pauses(self):
        audio = sung((2, 9), (10, 17.5), (19, 60), seconds=60)
        begin, end = self.seconds(audio, "voice", 2)
        self.assertEqual(begin, 2)
        self.assertAlmostEqual(end, 17.6, delta=0.09)
        # A clip that would have to stop inside a passage is refused.
        with self.assertRaisesRegex(ValueError, "does not pause"):
            reference.window(audio, "voice", 25)

    def test_without_a_start_the_most_singing_wins(self):
        begin, end = self.seconds(sung((1, 4), (30, 38), (39, 48), (55, 57), seconds=70), "voice")
        self.assertAlmostEqual(end, 48.1, delta=0.09)
        self.assertGreater(begin, 27)
        self.assertLessEqual(begin, 30.1)

    def test_without_a_start_the_words_have_to_be_known(self):
        audio = sung((1, 9), (30, 38), (39, 48), seconds=70)
        heard = {"lines": [], "words": [{"word": "la", "start": 1 + i, "end": 2 + i} for i in range(8)]}
        begin, end = self.seconds(audio, "voice", None, heard)
        self.assertLessEqual(begin, 1.1)
        self.assertAlmostEqual(end, 9.1, delta=0.09)
        # A given start stays where it is.
        self.assertGreaterEqual(self.seconds(audio, "voice", 30, heard)[0], 29.9)

    def test_a_style_clip_is_twenty_seconds_and_whole_pairs_of_frames(self):
        for start, seconds in ((None, 90), (3.33, 90), (80, 90), (None, 7.77)):
            begin, end = reference.window(sung((0, seconds), seconds=seconds), "style", start)
            self.assertLessEqual(end - begin, 20 * SAMPLE_RATE)
            self.assertEqual(begin % SAMPLES_PER_FRAME, 0)
            self.assertEqual((end - begin) % (2 * SAMPLES_PER_FRAME), 0)
            self.assertLessEqual(end, seconds * SAMPLE_RATE)

    def test_what_has_no_clip(self):
        for audio, kind, start in (
            (sung(seconds=30), "voice", None), (sung((0, 2), seconds=2), "style", None),
            (sung((5, 6), seconds=30), "voice", None), (sung((0, 30), seconds=30), "style", 28),
        ):  # fmt: skip
            with self.assertRaises(ValueError):
                reference.window(audio, kind, start)

    def test_a_second_of_silence_follows_the_clip(self):
        audio = sung((0, 10), seconds=10)
        clip = reference.clip(audio, 0, 4 * SAMPLE_RATE)
        self.assertEqual(len(clip), 4 * SAMPLE_RATE + 26 * SAMPLES_PER_FRAME)
        self.assertFalse(clip[4 * SAMPLE_RATE :].any())
        self.assertEqual(clip[0, 0], 0)
        self.assertTrue(np.array_equal(clip[SAMPLE_RATE : 2 * SAMPLE_RATE], audio[SAMPLE_RATE : 2 * SAMPLE_RATE]))

    def test_words_of_the_clip(self):
        words = [("one", 1, 2), ("two", 2, 3), ("three", 5, 6), ("four", 6, 7)]
        heard = {
            "lines": [{"start": 1, "end": 3, "text": "One two,"}, {"start": 5, "end": 7, "text": "three four"}],
            "words": [{"word": w, "start": a, "end": b} for w, a, b in words],
        }
        self.assertEqual(reference.words_between(heard, 0, 10), "One two,\nthree four")
        self.assertEqual(reference.words_between(heard, 0, 6.1), "One two,\nthree")
        self.assertEqual(reference.words_between(heard, 8, 10), "")


class PromptTests(unittest.TestCase):
    def test_the_style_stands_in_the_slot_an_earlier_turn_or_both(self):
        chat = build_chat_prompt("# Caption\nPop\n\n# Lyric\nla\n\n\n# Reference\nnone\nuse_abc: true")
        system = f"<|im_start|>system\n{SYSTEM_PROMPT.rstrip()}<|im_end|>\n"
        slot = add_style(chat, [5, 6], slot=True, turn=False)
        self.assertEqual(slot, chat.replace("# Reference\nnone", "# Reference\n<|00005|><|00006|>"))
        turn = add_style(chat, [5, 6], slot=False, turn=True)
        self.assertTrue(turn.startswith(system + "<|im_start|>user\n# Caption\nA song\n"))
        self.assertTrue(turn.endswith("<|00005|><|00006|><|im_end|>\n" + chat.removeprefix(system)))
        both = add_style(chat, [5, 6], slot=True, turn=True)
        self.assertEqual(both.count("<|00005|><|00006|>"), 2)
        self.assertTrue(both.endswith(slot.removeprefix(system)))


class OptionTests(unittest.TestCase):
    def options(self, **values):
        return validate_options({"caption": "Pop", "lyrics": "la la", "seed": 1, **values})

    def test_only_given_references_are_kept(self):
        self.assertFalse({"voice", "style", "style_slot", "style_turn"} & set(self.options()))
        options = self.options(voice=SONG, style=OTHER, style_turn=True, abc=False)
        self.assertEqual((options["voice"], options["style"]), (SONG, OTHER))
        self.assertTrue(options["style_slot"] and options["style_turn"] and options["abc"])

    def test_what_is_refused(self):
        for values in (
            {"voice": "../x"}, {"style": "abc"}, {"voice": SONG, "lyrics": "[Instrumental]"},
            {"voice": SONG, "score": SCORE.removesuffix("</abc>")}, {"voice": SONG, "music": False},
            {"style": SONG, "style_slot": False}, {"style": SONG, "style_turn": "yes"},
        ):  # fmt: skip
            with self.assertRaises(ValueError):
                self.options(**values)


class Model(LMStages):
    """Writes a fixed plan and score, then 40 music tokens; ``ends`` lists shorter first tries."""

    first, last, think_id, weight_precision = FIRST, LAST, 1, "test"

    def __init__(self, ends=()):
        self.texts, self.prefixes, self.ends, self.seeds = [], {}, list(ends), []

    def encode(self, text):
        self.texts.append(text)
        return [-len(self.texts)]

    def decode(self, ids):
        return "".join(self.texts[-token - 1] for token in ids)

    def sample(self, state, *, seed, limit, cancel, emit):
        self.prefixes[state["stage"]] = list(state["prefix"])
        if state["stage"] == "music":
            count = self.ends.pop(0) if self.ends else 40
            self.seeds.append(seed)
            state["ids"] = [FIRST + 9] * count
            state["music_tokens"] = [9] * count
            return "stop", 5
        text = PLAN if state["stage"] == "plan" else SCORE
        state["ids"] = self.encode(text)
        emit("delta", stage=state["stage"], ids=[], text=text)
        return "stop", 1 if state["stage"] == "plan" else "</abc>"


class SongTests(Sections):
    """The section fixture with clips; its own tests run in ``test_sections``."""

    def clip(self, song, kind, frames=100, **details):
        folder = self.executor.root / song
        folder.mkdir(exist_ok=True)
        tokens = np.arange(20000, 20000 + frames)
        reference.save(
            folder / reference.file_name(kind), kind, np.repeat(tokens[:, None], 128, 1), tokens, FIRST, details
        )

    def new_song(self, **values):
        options = {**validate_options({"caption": "Pop", "lyrics": "new words", "seed": 1, **values}), "loop_depth": 2}
        song = self.executor.computation({"id": "e" * 32, "attempt": "f" * 32, "options": options})
        for kind in reference.KINDS:
            if options.get(kind):
                self.clip(song.id, kind, **({"lyrics": "old words"} if kind == "voice" else {}))
        return song

    def compose(self, song, ends=()):
        model, events = Model(ends), []
        job = {"options": song.options, "state": song.state, "cancel": str(song.cancel)}
        job.update(reference.for_language_model(self.pipeline.clips(song), song.options))
        with patch("acemusic.lm.stages.given_plan_prefix", return_value=None):
            result = model.run(job, lambda event, **f: events.append((event, json.loads(json.dumps(f)))))
        self.assertEqual(result["status"], "complete")
        song.state = [f["state"] for event, f in events if event == "checkpoint"][-1]
        return model, events

    def test_the_song_goes_on_from_the_voice_and_keeps_none_of_it(self):
        song = self.new_song(voice=SONG)
        model, events = self.compose(song)
        text, *clip = model.prefixes["music"]
        self.assertEqual(clip, [FIRST + token for token in range(20000, 20100)])
        prompt = model.decode([text])
        self.assertIn("[Verse]\nold words\n\nnew words", prompt)
        self.assertTrue(prompt.endswith("</abc>\n\n"))
        self.assertEqual(song.state["music_tokens"], [9] * 40)
        # The plan's 64 s include the clip's 4 s; the score begins with the clip's bars.
        self.assertEqual(song.state["metadata"]["duration"], 60)
        self.assertNotIn("abc", song.state)
        self.assertEqual(song.options["lyrics"], "new words")

    def test_a_song_that_ends_right_after_the_voice_is_sampled_again(self):
        song = self.new_song(voice=SONG)
        model, _ = self.compose(song, ends=(1, 0))
        self.assertEqual(song.state["music_tokens"], [9] * 40)
        self.assertEqual([seed - model.seeds[0] for seed in model.seeds], [0, 1, 2])
        with self.assertRaisesRegex(RuntimeError, "right after the voice clip"):
            self.compose(self.new_song(voice=SONG), ends=[1] * 6)
        # Without a voice, a short song is what the model wrote.
        short = self.new_song()
        self.compose(short, ends=(1,))
        self.assertEqual(short.state["music_tokens"], [9])

    def test_the_audio_model_hears_the_clip_and_the_song_starts_after_it(self):
        song = self.new_song(voice=SONG, style=OTHER)
        self.compose(song)
        self.pipeline.render_ready(song, closed=True)
        dit, decoder = self.audio.requests
        self.assertEqual(dit["music_tokens"], [*range(20000, 20100), *[9] * 40])
        self.assertEqual((dit["redo"], dit["full_context"]), (0, True))
        self.assertEqual(song.timeline.committed, 40 * SAMPLES_PER_FRAME)
        self.assertTrue((song.timeline.latent == 9).all())
        self.assertTrue((self.samples(song) == 9).all())

    def test_the_style_is_read_for_the_plan_and_the_music(self):
        song = self.new_song(style=SONG, style_turn=True)
        model, _ = self.compose(song)
        clip = "<|20000|><|20001|>"
        counts = [model.decode(model.prefixes[stage]).count(clip) for stage in ("plan", "abc", "music")]
        self.assertEqual(counts, [2, 0, 2])
        self.assertIn("abc", song.state)

    def test_a_new_version_has_its_own_copy(self):
        self.song.options.update(style=OTHER, style_slot=True, style_turn=False)
        self.clip(self.song.id, "style")
        version = self.version(rerender=True)
        self.pipeline.render_ready(version, closed=True)
        self.assertEqual(self.audio.requests[0]["music_tokens"][:2], [20000, 20001])
        self.assertTrue((version.directory / "reference-style.npz").is_file())
        # Other lyrics are written from the song's own tokens, without the clip.
        words = self.version(seconds=20, lyrics="other words")
        self.assertNotIn("style", words.options)

    def test_a_song_must_be_prepared_first(self):
        values = {"caption": "Pop", "lyrics": "la", "seed": 1, "voice": OTHER}
        with self.assertRaisesRegex(ValueError, "Prepare this song as a voice"):
            self.executor.handle("normalize", values)
        self.clip(OTHER, "voice", lyrics="old")
        self.assertEqual(self.executor.handle("normalize", values)["options"]["voice"], OTHER)
        with self.assertRaisesRegex(ValueError, "4096"):
            self.executor.handle("normalize", {**values, "lyrics": "la " * 1355})
        self.executor.info["audio_backend"] = "cpp"
        with self.assertRaisesRegex(ValueError, "PyTorch or MLX"):
            self.executor.handle("normalize", values)

    def test_a_studio_voice_upload_keeps_its_own_operation(self):
        folder = self.executor.root / SONG / "references"
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "a.upload").write_bytes(b"audio")
        with patch("acemusic.cover.library.decode_audio", return_value=np.zeros((48000, 2), np.float32)):
            reply = self.executor.handle("reference", {"id": SONG, "file": "a"})
        self.assertEqual(reply, {"samples": 48000, "seconds": 1.0})

    def test_a_clip_is_encoded_and_saved_with_its_words(self):
        heard = {"lines": [{"start": 1, "end": 5, "text": "old words"}], "words": []}

        def encode(directory, path, samples, text):
            frames = samples // SAMPLES_PER_FRAME
            self.assertEqual(Path(path).stat().st_size, samples * 8)
            self.text = text
            with self.assertRaisesRegex(ValueError, "Wait until the song has been encoded"):
                self.executor.handle("initialize", {"weight_bits": 4})
            return dict(latent=np.zeros((frames, 128)), tokens=np.arange(frames), first=FIRST, seconds=[0, 0])

        with (
            patch.object(self.executor, "encode_audio", side_effect=encode),
            patch.object(self.executor, "track_audio", return_value=sung((1, 6), seconds=12)),
        ):
            task = {"id": SONG, "kind": "voice", "samples": 1, "source": {}, "heard": heard}
            reply = self.executor.handle("make_reference", task)
            with self.assertRaisesRegex(ValueError, "Give the words sung from"):
                self.executor.handle("make_reference", {**task, "heard": None})
        self.assertFalse(self.executor.encoding)
        self.assertEqual((reply["lyrics"], self.text["lyrics"]), ("old words", "old words"))
        clip = reference.load(self.executor.root / SONG, "voice")
        self.assertEqual(len(clip["tokens"]) % 2, 0)
        self.assertEqual(clip["lyrics"], "old words")


for name in dir(Sections):
    if name.startswith("test_"):
        setattr(SongTests, name, None)
del Sections, TemporaryDirectory

if __name__ == "__main__":
    unittest.main()
