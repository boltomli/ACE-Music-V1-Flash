"""Replaced sections, cuts and partial re-renders: token and audio positions, joins and resuming."""

import copy
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Lock
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

import numpy as np

from acemusic.engine import Executor
from acemusic.lm.contract import music_id_count
from acemusic.lm.stages import SECTION_RETRIES, LMStages
from acemusic.options import validate_options
from acemusic.pipeline import Pipeline
from acemusic.section import FADE, MARGIN, Section
from acemusic.timeline import CONTEXT, SAMPLES_PER_FRAME

FIRST, LAST = 1000, 1000 + 32767
FRAMES = 1000
PLAN = "<think>\nbpm: 120\ncaption: Folk\nduration: 40\n</think>"


class Audio:
    """An audio worker whose latents and samples name the frame they stand for."""

    ready = {}

    def __init__(self):
        self.requests = []

    def wait_ready(self):
        pass

    def call(self, request):
        self.requests.append(request)
        if "latent" in request:
            latent = np.load(request["latent"])
            np.save(request["out"], np.repeat(latent[:, :2], SAMPLES_PER_FRAME, axis=0))
            return {"seconds": 0.0}
        tokens = np.asarray(request["music_tokens"], np.float32)
        latent = np.repeat(tokens[:, None], 128, axis=1)
        reference, tail = np.load(request["reference"]), np.load(request.get("tail", request["reference"]))
        locked = len(reference) - request["redo"]
        latent[:locked] = reference[:locked]
        if "tail" in request and len(tail) > request["tail_redo"]:
            latent[len(latent) - len(tail) + request["tail_redo"] :] = tail[request["tail_redo"] :]
        np.save(request["out"], latent)
        return {"frames": len(tokens), "seconds": 0.0}


class Model(LMStages):
    """Writes token 9000 up to the limit; ``ends`` lists after how many tokens it stops early."""

    first, last, think_id, weight_precision = FIRST, LAST, 1, "test"

    def __init__(self, ends=()):
        self.ends, self.seeds, self.prompts = list(ends), [], []

    def encode(self, text):
        self.prompts.append(text)
        return [2, 3]

    def sample(self, state, *, seed, limit, cancel, emit):
        self.seeds.append(seed)
        count = limit - len(state["ids"])
        early = self.ends.pop(0) if self.ends else None
        for index in range(count if early is None else early):
            token = 9000 + index % 2
            state["ids"].append(FIRST + token)
            state["music_tokens"].append(token)
            emit("delta", stage="music", ids=[FIRST + token], music_tokens=[token])
        return ("length", None) if early is None else ("stop", 5)


class SectionTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        args = SimpleNamespace(
            out=root, models=root, decoder=None, audio_python=sys.executable, audio_device=None, fixed_window=False,
            commands=None,
        )  # fmt: skip
        self.executor = Executor(args, lambda _: None)
        self.executor.info.update(readiness="ready", audio_backend="pytorch")
        self.audio = Audio()
        self.pipeline = Pipeline.__new__(Pipeline)
        self.pipeline.__dict__.update(
            workers={"dit": self.audio, "decoder": self.audio}, warmup=False, staged=False, pause_lm=False
        )
        self.pipeline.audio = Lock()
        self.executor.pipeline = self.pipeline
        self.song = self.make_song()

    def make_song(self, short=0):
        """A finished song whose token, latent and samples all equal the frame's number."""
        options = {**validate_options({"caption": "Folk", "lyrics": "la la", "seed": 1}), "loop_depth": 2}
        song = self.executor.computation({"id": "a" * 32, "attempt": "b" * 32, "options": options})
        frames = np.arange(FRAMES, dtype=np.float32)
        song.pcm.unlink()
        song.pcm.touch()
        self.pcm = np.repeat(np.repeat(frames[:, None], 2, 1), SAMPLES_PER_FRAME, axis=0)[: FRAMES * 1920 - short]
        song.append(0, self.pcm)
        song.timeline.latent = np.repeat(frames[:, None], 128, axis=1)
        song.timeline.committed = len(self.pcm)
        ids = [FIRST + token for token in range(FRAMES)]
        ids.insert(500, 7)  # a separator that is no music token
        song.state = dict(
            stage="music", prefix=[2, 3], ids=ids, music_tokens=list(range(FRAMES)), music_id_range=[FIRST, LAST],
            lm_complete=True, plan=PLAN, metadata={"caption": "Folk"}, abc="X:1\n",
            condition=dict(caption="Folk", lyrics="la la", duration_seconds=40.0, bpm=120, vocal_language="en"),
        )  # fmt: skip
        song.status = "complete"
        song.save()
        return song

    def version(self, **data):
        """The version ``retake`` makes, read back from its checkpoint as the service does."""
        identity = {"id": uuid4().hex, "attempt": "d" * 32}
        (self.executor.root / identity["id"]).mkdir()
        source = dict(
            id=self.song.id, attempt="b" * 32, options=self.song.options, checkpoint=self.song.checkpoint.name
        )
        reply = self.executor.handle("retake", {**identity, "source": source, "seed": 5, **data})
        self.reply = reply
        return self.executor.computation({**identity, **reply})

    def write(self, version, model=None):
        """The language model's part of ``Pipeline.run``."""
        model = model or Model()
        job = {"options": version.options, "state": copy.deepcopy(version.state), "cancel": str(version.cancel)}
        states = []
        with patch("acemusic.lm.stages.contract.build_chat_prompt", side_effect=lambda text: text):
            result = model.run(job, lambda event, **f: states.append(json.dumps(f["state"])) if "state" in f else None)
        self.assertEqual(result["status"], "complete")
        version.state = json.loads(states[-1])
        return model

    def samples(self, version):
        return np.fromfile(version.pcm, "<f4").reshape(-1, 2)

    def test_a_section_is_replaced_and_everything_else_stays(self):
        version = self.version(seconds=12, until=20)
        self.assertEqual(self.reply["samples"], (300 - MARGIN) * SAMPLES_PER_FRAME)
        self.write(version)
        self.assertEqual(version.state["music_tokens"][:300], list(range(300)))
        self.assertEqual(set(version.state["music_tokens"][300:500]), {9000, 9001})
        self.assertEqual(version.state["music_tokens"][500:], list(range(500, FRAMES)))
        self.assertEqual(len(version.state["ids"]), FRAMES + 1)
        self.pipeline.render_ready(version, closed=True)
        dit = self.audio.requests[0]
        self.assertEqual(len(dit["music_tokens"]), CONTEXT + 200 + CONTEXT)
        self.assertEqual((dit["redo"], dit["tail_redo"]), (MARGIN, MARGIN))
        audio = self.samples(version)
        self.assertEqual(len(audio), len(self.pcm))
        low, high = (300 - MARGIN) * SAMPLES_PER_FRAME, (500 + MARGIN) * SAMPLES_PER_FRAME
        np.testing.assert_array_equal(audio[:low], self.pcm[:low])
        np.testing.assert_array_equal(audio[high:], self.pcm[high:])
        self.assertGreater(audio[300 * SAMPLES_PER_FRAME : 500 * SAMPLES_PER_FRAME].min(), 8999)
        self.assertEqual(audio[high - 1, 0], self.pcm[high - 1, 0])
        self.assertEqual(version.timeline.latent.shape, (FRAMES, 128))
        np.testing.assert_array_equal(version.timeline.latent[600:], self.song.timeline.latent[600:])
        self.assertNotIn("section", version.state)
        self.assertEqual(sorted(p.name for p in version.directory.glob("section*")), [])

    def test_the_new_part_goes_through_the_songs_filter(self):
        self.executor.info["hissyfilter"] = True
        for given, used in ((0.5, 0.5), (None, 0.25)):
            self.song.options["hissyfilter"] = 0.25
            version = self.version(seconds=12, until=20, **({} if given is None else {"hissyfilter": given}))
            self.write(version)
            self.pipeline.render_ready(version, closed=True)
            self.assertEqual(self.audio.requests[-1]["hissyfilter"], used)

    def test_music_is_inserted_and_a_part_is_cut_out(self):
        version = self.version(seconds=20, until=20, length=10)
        self.assertEqual(version.state["condition"]["duration_seconds"], 50)
        self.write(version)
        self.pipeline.render_ready(version, closed=True)
        self.assertEqual(len(self.samples(version)), 1250 * SAMPLES_PER_FRAME)
        self.assertEqual(version.state["music_tokens"][750:], list(range(500, FRAMES)))

        version = self.version(seconds=12, until=20, length=0)
        self.assertTrue(version.state["lm_complete"])
        self.pipeline.render_ready(version, closed=True)
        audio = self.samples(version)
        self.assertEqual(len(audio), 800 * SAMPLES_PER_FRAME)
        self.assertEqual(audio[(300 + MARGIN) * SAMPLES_PER_FRAME, 0], 500 + MARGIN)

    def test_cutting_an_edge_renders_nothing(self):
        for start, until, kept in ((0, 12, slice(300, None)), (12, 40, slice(0, 300))):
            version = self.version(seconds=start, until=until, length=0)
            self.pipeline.render_ready(version, closed=True)
            expected = self.pcm[kept.start * 1920 : kept.stop and kept.stop * 1920]
            audio = self.samples(version)
            self.assertEqual(len(audio), len(expected))
            np.testing.assert_array_equal(audio[FADE:-FADE], expected[FADE:-FADE])
            self.assertEqual(len(version.timeline.latent), len(version.state["music_tokens"]))
        self.assertEqual(self.audio.requests, [])

    def test_the_end_of_a_recording_inside_its_last_frame(self):
        self.song = self.make_song(short=700)
        for until in (39.8, 40):
            version = self.version(seconds=30, until=until)
            self.write(version)
            self.pipeline.render_ready(version, closed=True)
            self.assertEqual(len(self.samples(version)), FRAMES * SAMPLES_PER_FRAME)

    def test_an_early_ending_is_written_again_and_then_reported(self):
        version = self.version(seconds=12, until=20)
        model = self.write(version, Model(ends=[120, 0]))
        self.assertEqual(model.seeds, [6, 7, 8])
        self.assertEqual(len(version.state["music_tokens"]), FRAMES)
        self.assertEqual(version.state["music_tokens"][:300], list(range(300)))
        self.assertNotIn("section_retries", version._music_state())  # an edit of this one starts afresh
        self.assertNotIn("no_end", version.state)

    def test_a_model_that_only_wants_to_end_goes_on_without_its_end_tokens(self):
        # Issue 314: five new seeds ended the same way and the edit failed.
        allowed = []

        class Ending(Model):
            def sample(self, state, **values):
                allowed.append(not state.get("no_end"))
                self.ends = [4] if allowed[-1] else []
                return super().sample(state, **values)

        version = self.version(seconds=12, until=20)
        self.write(version, Ending())
        self.assertEqual(allowed, [True] * (SECTION_RETRIES + 1) + [False])
        self.assertEqual(len(version.state["music_tokens"]), FRAMES)
        self.assertNotIn("no_end", version.state)

    def test_new_lyrics_are_put_in_the_prompt_and_the_source_keeps_its_own(self):
        version = self.version(seconds=12, until=20, lyrics="new words", caption="Jazz")
        self.assertEqual((version.options["lyrics"], version.options["caption"]), ("new words", "Jazz"))
        self.assertFalse(version.options["abc"])
        self.assertEqual(version.state["condition"]["lyrics"], "new words")
        self.assertIn("caption: Jazz", version.state["plan"])
        self.assertIsNone(version.state["prefix"])
        model = self.write(version)
        self.assertTrue(any("new words" in text and "caption: Jazz" in text for text in model.prompts))
        self.assertEqual(self.song.options["lyrics"], "la la")

    def test_the_model_reads_what_follows_the_section_first(self):
        old, new = "[Verse]\none\ntwo\n\n[Chorus]\nthree", "[Verse]\none\nnew\n\n[Chorus]\nthree"
        self.song.options["lyrics"] = old
        version = self.version(seconds=12, until=20, lyrics=new)
        self.assertEqual(version.state["section"]["next_line"], 4)
        seen = []

        class Reader(Model):
            def sample(self, state, **values):
                seen.append(state["prefix"])
                return super().sample(state, **values)

        model = self.write(version, Reader())
        prompt = next(text for text in model.prompts if "duration: 60" in text)
        self.assertIn("# Lyric\n[Chorus]\nthree\n\n[Verse]\none\nnew\n", prompt)
        self.assertEqual(seen[0], [2, 3] + [FIRST + token for token in range(500, FRAMES)])
        # The song keeps its own prompt and plan.
        self.assertEqual(version.state["prefix"], [2, 3])
        self.assertIn("duration: 40", version.state["plan"])
        self.assertEqual(len(version.state["music_tokens"]), FRAMES)
        # New words that begin a verse are sung only if the model has not read what follows.
        first = old.replace("one", "new")
        self.assertIsNone(self.version(seconds=12, until=20, lyrics=first).state["section"]["next_line"])
        whole = old.replace("one\ntwo", "new\nwords")
        self.assertIsNone(self.version(seconds=12, until=20, lyrics=whole).state["section"]["next_line"])
        self.assertEqual(self.version(seconds=12, until=20, lyrics=first, next_line=3).state["section"]["next_line"], 3)
        # Without changed words the line has to be given.
        self.assertIsNone(self.version(seconds=12, until=20).state["section"]["next_line"])
        self.assertEqual(self.version(seconds=12, until=20, next_line=5).state["section"]["next_line"], 5)
        for bad in (-1, 1.5, 99, True):
            with self.assertRaises(ValueError):
                self.version(seconds=12, until=20, next_line=bad)

    def test_a_variation_starts_from_the_song(self):
        version = self.version(rerender=True, strength=0.4)
        self.assertEqual(self.pipeline.variation(version, 100, 300)["strength"], 0.4)
        np.testing.assert_array_equal(
            np.load(version.directory / "variation-window.npy"), self.song.timeline.latent[100:300]
        )
        # A later version of it is an ordinary one.
        self.assertNotIn("variation_strength", version._music_state())
        self.pipeline.drop_variation(version)
        self.assertEqual(list(version.directory.glob("variation*")), [])
        self.assertEqual(self.pipeline.variation(version, 0, 10), {})
        self.assertNotIn("variation_strength", self.version(rerender=True, strength=1).state)

    def test_what_is_refused(self):
        for data, message in (
            (dict(seconds=20, until=12), "ends before"), (dict(seconds=1, until=60), "after the song"),
            (dict(seconds=3, until=3), "at least 0.08"), (dict(seconds=0, until=40, length=0), "Nothing"),
            (dict(seconds=20, until=20, length=590), "longer than 600"), (dict(seconds=0, until=0, length=8), "before it"),
            (dict(seconds=0, until=5), "before it"), (dict(seconds=float("nan"), until=2), "zero"),
            (dict(rerender=True, strength=0), "above 0"),
        ):  # fmt: skip
            with self.subTest(data), self.assertRaisesRegex(ValueError, message):
                self.version(**data)
        self.executor.info["audio_backend"] = "cpp"
        with self.assertRaisesRegex(ValueError, "PyTorch or MLX"):
            self.version(seconds=1, until=2)
        del self.song.state["lm_complete"]
        self.song.save()
        self.executor.info["audio_backend"] = "mlx"
        with self.assertRaisesRegex(ValueError, "finished song"):
            self.version(seconds=1, until=2)

    def test_a_partial_start_ends_where_a_straight_flow_leads(self):
        try:
            import torch
        except ImportError:
            self.skipTest("needs PyTorch")
        from acemusic.backend.pytorch.dit_sampling import flow_sample

        base, noise, target = torch.randn(3, 6, 128)
        for sampler, steps in (("euler", 4), ("ab3", 5), ("midpoint", 8)):
            times = []

            def velocity(x0, eps, time):
                # The flow from ``target`` at 0 to the start state at 0.4.
                times.append(time)
                return (0.6 * base + 0.4 * noise - target) / 0.4

            with self.subTest(sampler):
                result = flow_sample(sampler, velocity, noise, steps, 1.0, base, 0.4)
                torch.testing.assert_close(result, target, atol=1e-4, rtol=0)
                self.assertEqual(len(times), steps)
                self.assertAlmostEqual(max(times), 0.4, places=6)

    def test_positions(self):
        self.assertEqual(Section.at(1.05, 2.0, None, 100, 1000), Section(26, 50, 24, 100))
        # Music added behind a song of odd length starts on a pair of frames.
        self.assertEqual(Section.at(4.04, 4.04, 2, 101, 1000), Section(100, 101, 51, 101))
        self.assertEqual(music_id_count([7, FIRST, 7, FIRST + 1], FIRST, LAST, 2), 4)


if __name__ == "__main__":
    unittest.main()
