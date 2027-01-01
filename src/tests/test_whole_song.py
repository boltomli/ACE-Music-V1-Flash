"""Whole-song service contracts, without model files, CUDA or a vLLM installation."""

from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from types import SimpleNamespace

import numpy as np

from acemusic.backend.step15 import pipeline as step15_pipeline
from acemusic.backend.whole_song import WholeSong
from acemusic.backend.yue2 import native
from acemusic.engine import Computation, Executor
from acemusic.options import validate_options


class WholeSongTest(unittest.TestCase):
    def test_automatic_duration_and_caps(self):
        from acemusic.backend.step10.pipeline import normalize as step10

        for value in (None, "", -1, "-1", "-1.0"):
            args = dict(caption="Guitar", duration=value, seed=86, max_duration=115)
            for result in (native.normalize(args), step15_pipeline.normalize(args, "4B", "xl-sft")):
                self.assertIsNone(result["options"]["duration"])
                self.assertEqual(result["options"]["max_duration"], 115)
            draw = step10(args)["options"]["duration"]
            self.assertTrue(30 <= draw <= 115)
            self.assertEqual(draw, step10(dict(args, duration=-1))["options"]["duration"])
            self.assertEqual(step10(dict(args, max_duration=15))["options"]["duration"], 15)

    def test_yue2_score_modes_and_semantic_limits(self):
        from collections import namedtuple
        from dataclasses import make_dataclass
        import sys

        protocol = SimpleNamespace(CONTEXT=24576, SongRequest=namedtuple("Request", "style lyrics seed cot abc"))
        defaults = make_dataclass("Sampling", ["min_tokens", "max_tokens"])(200, 9000)
        args = dict(caption="Guitar", score='X:1\nK:C\n"Am"ABcd|')
        with patch.dict(sys.modules, {"yue2.protocol": protocol}):
            cover = native.song_request(native.normalize(args)["options"])
            self.assertEqual((cover.cot, cover.abc), ("melody", "X:1\nK:C\nABcd|"))
            full = native.song_request(native.normalize(dict(args, yue2_cot="full"))["options"])
            self.assertEqual(full.abc, args["score"])
            with self.assertRaises(ValueError):
                native.normalize(dict(args, yue2_cot="off"))
            direct = native.normalize(dict(caption="Folk", yue2_cot="off", max_duration=108))["options"]
            self.assertEqual(native.song_request(direct).cot, "off")
            auto = native.semantic_sampling(direct, defaults, [])
            self.assertEqual((auto.min_tokens, auto.max_tokens), (200, 2700))
            fixed = native.semantic_sampling(dict(direct, duration=90), defaults, [])
            self.assertEqual((fixed.min_tokens, fixed.max_tokens), (2250, 2250))

    def test_batch_duration_uses_each_songs_final_seed(self):
        executor = object.__new__(Executor)
        executor.step10 = True
        values = dict(caption="Piano", duration=-1, batch=2, seed=42)

        def second(seed):
            request = dict(input=dict(values, seed=seed), first_seed=seed, index=1)
            return executor.handle("normalize_next", request)["options"]

        replay = executor.normalize(dict(values, batch=1, seed=43))["options"]
        self.assertEqual(second(42), replay)
        with self.assertRaisesRegex(ValueError, "Seed"):
            second(2**63 - 1)
        with patch("secrets.randbits", return_value=91):
            self.assertEqual(second(-1)["seed"], 91)
            collision = dict(input=dict(values, seed=None), first_seed=91, index=1)
            self.assertEqual(executor.handle("normalize_next", collision)["options"]["seed"], 92)

    def test_yue2_uses_the_closed_abc_prefix_even_at_the_budget(self):
        import sys

        # Stop at the semantic boundary. Neither the wheel nor a GPU is needed.
        pipeline = object.__new__(native.NativePipeline)
        pipeline.pipe = Mock()
        plan_type = Mock()
        module = SimpleNamespace(SymbolicPlan=plan_type, SemanticResult=Mock())
        with (
            patch.dict(sys.modules, {"yue2.pipeline": module}),
            patch.object(native, "song_request", return_value="request"),
            patch.object(native, "semantic_sampling"),
        ):
            for truncated in (False, True):
                pipeline.pipe.plan.return_value = SimpleNamespace(
                    abc="K:C", abc_ids=[1], prefix=[1, 2], truncated=truncated
                )
                session = Mock(options={}, state=None)
                session.cancelled.is_set.return_value = True
                pipeline.pipe.generate_semantic.side_effect = InterruptedError
                with patch.dict(sys.modules, {"yue2.protocol": Mock()}), self.assertRaises(InterruptedError):
                    pipeline.render(session)
                plan_type.assert_called_with("request", "K:C", [1], [1, 2], truncated=truncated)
                self.assertEqual(session.state["abc_truncated"], truncated)

    def test_yue2_returns_one_complete_song(self):
        request = native.normalize(dict(caption="Guitar", streaming=True))
        self.assertFalse(request["options"]["streaming"])

    def test_whole_audio_still_uses_the_live_service_protocol(self):
        with TemporaryDirectory() as folder:
            for use_native in (True, False):
                args = SimpleNamespace(
                    fixed_window=True,
                    out=Path(folder),
                    step_lm="4B",
                    step_dit=None if use_native else "xl-sft",
                    yue2=use_native,
                )
                adapter = native if use_native else step15_pipeline
                name = "NativePipeline" if use_native else "StepPipeline"
                executor = Executor(args, Mock())
                with patch.object(adapter, name) as factory, patch.object(executor, "report_hardware"):
                    factory.return_value = SimpleNamespace(
                        backend="pytorch", bits=8, staged=not use_native, device="cpu"
                    )
                    executor.bootstrap()
                info = executor.capabilities()
                self.assertEqual((info["mode"], info["readiness"], info["model"]), ("live", "ready", adapter.MODEL))
                self.assertEqual(info["lm_precision"], "8-bit")
                self.assertEqual(info["streaming"], not use_native)
                self.assertEqual(info["staged"], not use_native)
                self.assertIsNone(info["dit_window_frames"])

    def test_uses_selected_recipe_and_one_queue_slot(self):
        keys = set()
        for lm in ("0.6B", "4B"):
            for dit in ("turbo", "sft", "xl-sft", "xl-turbo"):
                turbo = dit.endswith("turbo")
                result = step15_pipeline.normalize({"caption": "Piano", "concurrency": 3, "batch": 2}, lm, dit)
                options = result["options"]
                self.assertEqual((result["batch_count"], result["capacity"]), (2, 1))
                self.assertFalse(options["abc"] or options["streaming"])
                self.assertEqual((options["step_lm"], options["step_dit"]), (lm, dit))
                self.assertEqual((options["steps"], options["cfg_scale"]), (8, 1) if turbo else (50, 7))
                self.assertIsNone(options["duration"])
                keys.add(result["group_key"])
        self.assertEqual(len(keys), 8)

    def test_audio_only_and_duration_boundaries(self):
        for normalize, minimum, maximum in [
            (native.normalize, 1, 360),
            (lambda values: step15_pipeline.normalize(values, "4B", "xl-sft"), 10, 600),
        ]:
            for duration in (minimum, maximum):
                options = normalize(dict(caption="Piano", duration=duration))["options"]
                self.assertEqual(options["duration"], duration)
            for invalid in (
                dict(duration=0),
                dict(duration=minimum - 0.1),
                dict(duration=12.5),
                dict(abc=True),
                dict(music=False),
                dict(score="K:C"),
            ):
                with self.assertRaises(ValueError):
                    normalize(dict(caption="Piano", **invalid))
        options = native.normalize(dict(caption="Piano"))["options"]
        self.assertEqual((options["model"], options["sampler"], options["steps"]), ("yue2", "midpoint", 16))

    def test_pause_restart_and_complete_without_a_flash_latent(self):
        class Render(WholeSong):
            def render(self, session):
                if not session.state:
                    session.state = {"prefix": [1, 2], "abc_ids": [2], "codes": [3, 4, 5]}
                    session.request_cancel()
                    raise InterruptedError
                return np.ones((8, 2), dtype=np.float32)

        options = native.normalize({"caption": "Piano"})["options"]
        with TemporaryDirectory() as folder:
            events = []

            def attempt(number):
                return Computation(Path(folder), options, "song", str(number), events.append)

            pipeline = Render()
            first = attempt(1)
            pipeline.run(first)
            self.assertEqual(first.status, "paused")
            self.assertEqual(first.pcm.stat().st_size, 0)
            resumed = attempt(2)
            resumed.load(first.checkpoint.name)
            self.assertEqual(resumed.state, first.state)
            pipeline.run(resumed)
            self.assertEqual(resumed.status, "complete")
            self.assertEqual(resumed.pcm.stat().st_size, 8 * 8)
            final = attempt(3)
            final.load(resumed.checkpoint.name)
            self.assertEqual(final.timeline.committed, 8)
            self.assertEqual([e["outcome"] for e in events if e["kind"] == "finished"], ["paused", "complete"])
            final.pcm.write_bytes(b"")
            with self.assertRaisesRegex(ValueError, "PCM length"):
                final.load(resumed.checkpoint.name)

    def test_a_song_that_fails_keeps_what_was_heard(self):
        class Breaks(WholeSong):
            staged = True
            close = Mock()

            def render(self, session):
                session.append(0, np.ones((8, 2), dtype=np.float32))
                session.timeline.committed = 8
                raise error

        options = native.normalize({"caption": "Piano"})["options"]
        # The second is a model that was interrupted though nobody paused the song.
        for error in (RuntimeError("the model ended"), InterruptedError()):
            with TemporaryDirectory() as folder:
                events = []
                song = Computation(Path(folder), options, "song", "1", events.append)
                with self.assertRaises(type(error)):
                    Breaks().run(song)
                Breaks.close.assert_called()
                saved = [event for event in events if event["kind"] == "checkpoint"]
                self.assertEqual([(event["samples"], event["status"]) for event in saved], [(8, "failed")])
                # The engine says why before it says that the song is over.
                self.assertFalse([event for event in events if event["kind"] == "finished"])
                again = Computation(Path(folder), options, "song", "2", events.append)
                again.load(song.checkpoint.name)
                self.assertEqual(again.timeline.committed, 8)

    def test_yue2_covers_are_sung_in_the_chosen_range(self):
        score = 'X:1\nL:1/8\nV: Vocal\nV: Ins\nK:C\nV: Vocal\n"C"C2 E2 G4|\nV: Ins\n"C"C,2 E,2 G,4|'
        flash = lambda **shift: validate_options(dict(caption="Pop", score=score, **shift))["score"].strip()  # noqa: E731
        for shift in (dict(score_octaves=1), dict(score_semitones=5), dict(score_semitones="-3", score_octaves="1")):
            moved = native.normalize(dict(caption="Pop", score=score, **shift))["options"]["score"]
            self.assertNotEqual(moved, score)
            self.assertEqual(moved, flash(**shift))
        self.assertEqual(native.normalize(dict(caption="Pop", score=score, score_octaves=0))["options"]["score"], score)
        for wrong in (dict(score_octaves=3), dict(score_semitones=13), dict(score_semitones=0.5)):
            with self.assertRaisesRegex(ValueError, "whole number"):
                native.normalize(dict(caption="Pop", score=score, **wrong))

    def test_explicit_streaming_and_replay(self):
        from acemusic.backend.step15.streaming import LiveCodes

        class Packets(LiveCodes):
            def consume(self, code):
                if len(self.codes) % 2 == 0:
                    pcm = np.full((2, 2), code, dtype=np.float32)
                    self.publish(len(self.codes) - 2, pcm)

        for variant in ("xl-sft", "turbo"):
            options = step15_pipeline.normalize({"caption": "Piano", "streaming": True}, "4B", variant)["options"]
            self.assertTrue(options["streaming"])
            with TemporaryDirectory() as folder:
                events = []
                first = Computation(Path(folder), options, "song", "first", events.append)
                first.state = {"prefix": [42]}
                live = Packets(first, 4)
                live.push(1)
                live.push(2)
                self.assertEqual(first.timeline.committed, 2)
                first.request_cancel()
                with self.assertRaises(InterruptedError):
                    live.push(3)
                second = Computation(Path(folder), options, "song", "second", events.append)
                second.load(first.checkpoint.name)
                with self.assertRaisesRegex(ValueError, "prefix"):
                    Packets(second, 4).push(0)
                resumed = Packets(second, 4)
                for code in [1, 2, 3, 4]:
                    resumed.push(code)
                self.assertEqual(second.timeline.committed, 2)
                resumed.finish([1, 2, 3, 4])
                pcm = np.fromfile(second.pcm, np.float32).reshape(-1, 2)
                np.testing.assert_array_equal(pcm[:, 0], [2, 2, 4, 4])
                audio = [e["data"] for e in events if e.get("data", {}).get("event") == "audio"]
                self.assertEqual([(e["start"], e["end"]) for e in audio], [(0, 2), (2, 4)])

    def test_step10_is_whole_song_only(self):
        from acemusic.backend.step10.pipeline import lyrics_ids, normalize, resample

        opts = normalize(dict(caption="Piano", streaming=True))["options"]
        self.assertEqual((opts["model"], opts["streaming"]), ("ace-step-1.0", False))
        self.assertNotIn("step_lm", opts)
        self.assertEqual(lyrics_ids(None, ""), [0])
        with self.assertRaises(ValueError):
            normalize(dict(caption="Piano", duration=241))
        stereo = np.ones((44100, 2), np.float32)
        self.assertEqual(resample(stereo, 1).shape, (48000, 2))
        with self.assertRaisesRegex(ValueError, "audio"):
            resample(stereo[:-10], 1)
