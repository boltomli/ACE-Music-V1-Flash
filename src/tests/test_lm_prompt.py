"""The language model's prompt holds the description and lyrics; values the request gives
(duration, tempo, key, metre) are written into the plan as the model writes it, and the model
writes the fields after each from there."""

from pathlib import Path
from tempfile import TemporaryDirectory
import copy
import unittest

from acemusic.lm import contract
from acemusic.lm.stages import LMStages, Paused
from acemusic.options import validate_options
from acemusic.session import Session


class Characters:
    """A tokenizer with one id per character, enough to drive the stage protocol."""

    def encode(self, text, add_special_tokens=False):
        return [ord(c) for c in text]

    def decode(self, ids, skip_special_tokens=False):
        return "".join(chr(i) for i in ids)


class ScriptedLM(LMStages):
    """Writes a fixed plan (going on after the fields already written) and three music
    tokens; records the prompt of each stage and the plan text each plan pass starts from."""

    PLAN = ["bpm: 176", "caption: A song", "duration: 55", "keyscale: E major", "language: en", "timesignature: 4"]

    def __init__(self):
        self.tokenizer = Characters()
        self.first, self.last = 100_000, 100_010
        self.think_id = ord(">")
        self.prompts = []
        self.starts = []

    def sample(self, state, *, seed, limit, cancel, emit):
        self.prompts.append(self.decode(state["prefix"]))
        if state["stage"] == "plan":
            written = self.decode(state["ids"]) or "<think>\n"
            self.starts.append(written)
            keys = [line.split(":")[0] for line in written.splitlines()[1:]]
            rest = self.PLAN[[line.split(":")[0] for line in self.PLAN].index(keys[-1]) + 1 :] if keys else self.PLAN
            state["ids"] = self.encode(written + "".join(line + "\n" for line in rest) + "</think>")
            return "stop", self.think_id
        state["music_tokens"].extend([1, 2, 3])
        state["ids"].extend([self.first + 1, self.first + 2, self.first + 3])
        return "stop", None


class ScoringLM(ScriptedLM):
    """Also writes a score: whole, with no complete bar, or paused half-way and resumed."""

    def __init__(self, score="X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|\n</abc>", pause=False):
        super().__init__()
        self.score, self.pause, self.saved = score, pause, None

    def sample(self, state, *, seed, limit, cancel, emit):
        if state["stage"] != "abc":
            return super().sample(state, seed=seed, limit=limit, cancel=cancel, emit=emit)
        self.prompts.append(self.decode(state["prefix"]))
        if self.pause and not state["ids"]:
            state["ids"] = self.encode(self.score[:12])
            self.saved = copy.deepcopy(state)
            raise Paused
        state["ids"] = self.encode(self.score)
        return ("stop", "</abc>") if self.score.endswith("</abc>") else ("length", None)


def run_job(lm, options, state=None):
    events = []
    with TemporaryDirectory() as path:
        job = {"options": options, "cancel": str(Path(path) / "cancel")}
        if state is not None:
            job["state"] = state
        lm.run(job, lambda event, **v: events.append((event, v)))
    return events


class PromptTest(unittest.TestCase):
    def test_audio_retake_rewrites_duration_without_replanning(self):
        lm = ScriptedLM()
        options = validate_options({"caption": "A song", "duration": 80, "abc": False})
        old_plan = "<think>\nbpm: 176\ncaption: A song\nduration: 55\nkeyscale: E major\n</think>"
        old_prefix = "legacy chat\n" + old_plan + "\n\n"
        state = {
            "stage": "music",
            "plan": old_plan,
            "prefix": lm.encode(old_prefix),
            "metadata": contract.parse_cot_metadata(old_plan),
            "condition": {"duration_seconds": 55},
            "ids": [lm.first + 4],
            "music_tokens": [4],
            "retake_plan_duration": 80,
        }
        run_job(lm, options, state)
        self.assertEqual(lm.prompts, [old_prefix.replace("duration: 55", "duration: 80")])
        self.assertEqual(lm.starts, [])
        self.assertEqual(state["music_tokens"], [4, 1, 2, 3])
        self.assertEqual(state["ids"], [lm.first + i for i in (4, 1, 2, 3)])
        self.assertEqual(state["metadata"]["duration"], 80)
        self.assertEqual(state["condition"]["duration_seconds"], 55)
        self.assertNotIn("retake_plan_duration", state)
        self.assertEqual(state["music_limit"], 80 * 25)

    def test_preview_stops_before_music_and_round_trips_all_plan_fields(self):
        preview = validate_options({"caption": "Brief", "abc": False, "music": False})
        events = run_job(ScriptedLM(), preview)
        self.assertEqual([v["stage"] for e, v in events if e == "stage_end"], ["plan"])
        plan = next(v["metadata"] for e, v in events if e == "metadata")
        edited = dict(plan, bpm=99.5, caption="Soft guitar", language="zh", duration=16,
                      keyscale="A minor", timesignature="3")
        options = dict(edited, caption="Brief", plan_caption=edited["caption"], abc=False, music=True)
        events = run_job(ScriptedLM(), validate_options(options))
        final = next(v for e, v in events if e == "metadata")
        self.assertEqual(final["metadata"], edited)
        self.assertEqual(final["condition"]["caption_source"], "given")

    def test_reject_multiple_lines_and_model_markers_in_plan_fields(self):
        for key in ("keyscale", "timesignature"):
            for value in ("4\nbpm: 1", "</think>", "<|im_end|>"):
                with self.subTest(key=key, value=value), self.assertRaisesRegex(ValueError, key):
                    validate_options({"caption": "Brief", key: value})

    def test_a_preview_cannot_start_a_whole_song_on_another_model(self):
        from types import SimpleNamespace

        from acemusic.engine import Executor

        for model in ("step10", "step_dit", "yue2"):
            session = SimpleNamespace(step10=False, step_dit=None, yue2=False)
            setattr(session, model, True)
            for values in ({"abc": False, "music": False}, {"plan_caption": "Guitar"}):
                with self.subTest(model=model, values=values), self.assertRaisesRegex(ValueError, "Flash"):
                    Executor._normalize(session, values)

    def test_hissyfilter_is_refused_when_the_flash_decoder_does_not_run(self):
        import re
        from types import SimpleNamespace

        from acemusic.engine import NO_HISSYFILTER, Executor

        song = {"caption": "Guitar", "hissyfilter": 0.4}
        for model in ("step10", "step_dit", "yue2", "audiocpp"):
            session = SimpleNamespace(step10=False, step_dit=None, yue2=False, audiocpp=None)
            setattr(session, model, True)
            with self.subTest(model=model), self.assertRaisesRegex(ValueError, "only on Flash"):
                Executor._normalize(session, song)
        flash = SimpleNamespace(step10=False, step_dit=None, yue2=False)
        with self.assertRaisesRegex(ValueError, re.escape(NO_HISSYFILTER)):
            Executor._normalize(flash, song)
        # Zero is off. The request is still a plan, so that error stays.
        preview = SimpleNamespace(step10=False, step_dit=True, yue2=False)
        with self.assertRaisesRegex(ValueError, "Plan editing requires Flash"):
            Executor._normalize(preview, {"abc": False, "music": False, "hissyfilter": 0})
        out_of_range = SimpleNamespace(step10=True, step_dit=None, yue2=False)
        with self.assertRaisesRegex(ValueError, "between 0 and 1"):
            Executor._normalize(out_of_range, {"caption": "Guitar", "hissyfilter": 2})
        ready = SimpleNamespace(
            step10=False,
            step_dit=None,
            yue2=False,
            args=SimpleNamespace(fixed_window=False, commands=True),
            info={"hissyfilter": True, "max_batch": 1},
        )
        kept = Executor._normalize(ready, song)
        self.assertEqual(kept["options"]["hissyfilter"], 0.4)

    def test_a_planner_that_ignores_the_edited_prefix_stops_retrying(self):
        class IgnoresPrefix(ScriptedLM):
            def sample(self, state, **args):
                state["ids"] = []
                return super().sample(state, **args)

        options = validate_options({"caption": "Brief", "duration": 16, "abc": False, "music": False})
        with self.assertRaisesRegex(ValueError, "retain the requested plan"):
            run_job(IgnoresPrefix(), options)

    def test_requested_values_set_the_plan(self):
        lm, events = ScriptedLM(), []
        options = validate_options(
            {
                "caption": "A song",
                "lyrics": "[Verse]\nla la",
                "duration": 30,
                "bpm": 120,
                "keyscale": "C major",
                "timesignature": 3,
                "abc": False,
            }
        )
        with TemporaryDirectory() as path:
            lm.run(
                {"options": options, "cancel": str(Path(path) / "cancel")}, lambda event, **v: events.append((event, v))
            )
        user = contract.prepare_user_prompt("A song", "[Verse]\nla la") + "\n\n# Reference\nnone\nuse_abc: false"
        self.assertEqual(lm.prompts[0], contract.build_chat_prompt(user))
        plan = next(v["metadata"] for e, v in events if e == "metadata")
        self.assertEqual(
            (plan["duration"], plan["bpm"], plan["keyscale"], str(plan["timesignature"])), (30, 120, "C major", "3")
        )
        # Each given value is in the plan before the model writes the fields after it.
        self.assertEqual(
            lm.starts,
            [
                "<think>\nbpm: 120\n",
                "<think>\nbpm: 120\ncaption: A song\nduration: 30\n",
                "<think>\nbpm: 120\ncaption: A song\nduration: 30\nkeyscale: C major\n",
                "<think>\nbpm: 120\ncaption: A song\nduration: 30\nkeyscale: C major\nlanguage: en\ntimesignature: 3\n",
            ],
        )
        # The music stage reads the plan with those values.
        self.assertIn("bpm: 120", lm.prompts[-1])

    def test_the_plan_follows_the_metre_tempo_and_key_of_its_own_score(self):
        """Issue #188: the model writes the plan before the score and the two can disagree.
        Values the request left to the model follow the score's header; a given value stays."""
        score = "X:1\nM:2/4\nQ:1/4=86\nL:1/8\nK:Bb\nCDEF|\n</abc>"
        cases = (
            ({}, {"bpm": 86, "keyscale": "B♭ major", "timesignature": "2"}),
            ({"bpm": 120}, {"bpm": 120, "keyscale": "B♭ major", "timesignature": "2"}),
        )
        for given, wanted in cases:
            lm = ScoringLM(score=score)
            events = run_job(lm, validate_options({"caption": "A song", "abc": True, **given}))
            metadata = [v for e, v in events if e == "metadata"]
            self.assertEqual(len(metadata), 2, given)
            self.assertNotIn("source", metadata[0])
            self.assertEqual(metadata[1]["source"], "score")
            for key, value in wanted.items():
                self.assertEqual(str(metadata[1]["metadata"][key]), str(value), (given, key))
                self.assertEqual(str(metadata[1]["condition"][key]), str(value), (given, key))
            # The music stage reads the corrected plan, and the saved state holds it.
            for key, value in wanted.items():
                self.assertIn(f"{key}: {value}\n", lm.prompts[-1])
            state = [v["state"] for e, v in events if e == "checkpoint"][-1]
            self.assertEqual(state["condition"]["bpm"], wanted["bpm"])
            self.assertIn("caption: A song", state["plan"])

    def test_the_request_s_metre_tempo_and_key_open_the_score(self):
        """Issue #287: the score followed the style's usual metre, whatever was asked for."""

        class Opening(ScriptedLM):
            """Writes the header lines it is left, a few at a time, then the notes."""

            def __init__(self):
                super().__init__()
                self.openings = []

            def sample(self, state, *, seed, limit, cancel, emit):
                if state["stage"] != "abc":
                    return super().sample(state, seed=seed, limit=limit, cancel=cancel, emit=emit)
                text = self.decode(state["ids"])
                self.openings.append(text)
                lines = "" if "\nK:" in text else "K:C\n"
                for name, line in (("Q", "Q:1/4=80\n"), ("L", "L:1/32\n"), ("M", "M:4/4\n")):
                    if f"\n{name}:" not in text:
                        lines = line + lines
                whole = text + lines + "CDEF GABc|\n</abc>"
                state["ids"] = self.encode(whole[:limit])
                return ("length", None) if len(whole) > limit else ("stop", "</abc>")

        voices = 'V: Vocal clef=treble name="Vocal Melody" snm="Vocal"\nV: Ins clef=treble name="Ins Melody" snm="Inst."\n'
        cases = (
            ({"timesignature": "3/4"}, "X:1\nT:\nM:3/4\n", {"timesignature": "3"}),
            ({"timesignature": "6"}, "X:1\nT:\nM:6/8\n", {"timesignature": "6"}),
            ({"bpm": 150}, "X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=150\n", {"bpm": "150"}),
            (
                {"keyscale": "F# minor"},
                f"X:1\nT:\nM:4/4\nL:1/32\nQ:1/4=80\n{voices}K:F#m\n",
                {"keyscale": "F# minor", "bpm": "80"},
            ),
            (
                {"timesignature": "3/4", "bpm": 92.5, "keyscale": "B♭ major"},
                f"X:1\nT:\nM:3/4\nL:1/32\nQ:1/4=92.5\n{voices}K:Bb\n",
                {"timesignature": "3", "bpm": "92.5", "keyscale": "B♭ major"},
            ),
        )
        for given, opening, plan in cases:
            lm = Opening()
            events = run_job(lm, validate_options({"caption": "A song", "abc": True, **given}))
            self.assertEqual(lm.openings[-1], opening, given)
            state = [v["state"] for e, v in events if e == "checkpoint"][-1]
            self.assertTrue(state["abc"].startswith(opening), given)
            for key, value in plan.items():
                self.assertEqual(str(state["metadata"][key]), value, given)
            # The page is told of one score, not of each header line that was sampled.
            self.assertEqual([v["stage"] for e, v in events if e == "stage_end"].count("abc"), 1)

    def test_a_score_that_agrees_with_the_plan_leaves_it_alone(self):
        lm = ScoringLM(score="X:1\nM:4/4\nQ:1/4=176\nL:1/8\nK:E\nCDEF GABc|\n</abc>")
        events = run_job(lm, validate_options({"caption": "A song", "abc": True}))
        self.assertEqual([e for e, _ in events].count("metadata"), 1)

    def test_a_requested_length_under_30_seconds_stays_in_the_plan(self):
        """The DiT is told the length it renders: 20 s requested is 20 s in the plan and the condition."""
        lm, events = ScriptedLM(), []
        options = validate_options({"caption": "A song", "lyrics": "[Verse]\nla la", "duration": 20, "abc": False})
        with TemporaryDirectory() as path:
            lm.run(
                {"options": options, "cancel": str(Path(path) / "cancel")}, lambda event, **v: events.append((event, v))
            )
        metadata = next(v for e, v in events if e == "metadata")
        self.assertEqual(metadata["metadata"]["duration"], 20)
        self.assertEqual(metadata["condition"]["duration_seconds"], 20)

    def test_a_chosen_length_keeps_the_automatic_floor(self):
        """Without a requested length, a plan under 30 s is still raised to 30 s, as before."""
        lm, events = ScriptedLM(), []
        lm.PLAN = [line if not line.startswith("duration") else "duration: 12" for line in ScriptedLM.PLAN]
        options = validate_options({"caption": "A song", "lyrics": "[Verse]\nla la", "abc": False})
        with TemporaryDirectory() as path:
            lm.run(
                {"options": options, "cancel": str(Path(path) / "cancel")}, lambda event, **v: events.append((event, v))
            )
        metadata = next(v for e, v in events if e == "metadata")
        self.assertEqual(metadata["condition"]["duration_seconds"], 30)

    def test_a_given_language_is_written_into_the_plan(self):
        lm, events = ScriptedLM(), []
        options = validate_options({"caption": "A song", "lyrics": "[Verse]\nla la", "language": "KO", "abc": False})
        with TemporaryDirectory() as path:
            lm.run(
                {"options": options, "cancel": str(Path(path) / "cancel")}, lambda event, **v: events.append((event, v))
            )
        self.assertIn("\nlanguage: ko\n", lm.starts[-1])
        self.assertEqual(next(v for e, v in events if e == "metadata")["condition"]["vocal_language"], "ko")
        with self.assertRaises(ValueError):
            validate_options({"caption": "A song", "language": "en, ko"})

    def test_the_given_description_can_replace_the_prompt_after_the_plan(self):
        """The plan is written from the user's caption; with plan_caption_prompt, the stages after
        it read the given description in the prompt as well as in the plan."""
        for prompt, abc in ((False, False), (True, False), (True, True)):
            lm = ScriptedLM()
            values = {"caption": "Old words", "lyrics": "[Verse]\nla la", "plan_caption": "New words", "abc": abc}
            if prompt:
                values["plan_caption_prompt"] = True
            if abc:
                values["score"] = "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|"
            with TemporaryDirectory() as path:
                lm.run({"options": validate_options(values), "cancel": str(Path(path) / "cancel")}, lambda *a, **v: None)
            self.assertIn("# Caption\nOld words\n", lm.prompts[0])
            music = lm.prompts[-1]
            self.assertIn("caption: New words", music)
            self.assertEqual("# Caption\nNew words\n" in music, prompt)
            self.assertEqual("Old words" in music, not prompt)
        with self.assertRaises(ValueError):
            validate_options({"caption": "A song", "plan_caption_prompt": True})

    def test_a_generated_score_its_fallback_and_a_resume_read_the_given_description(self):
        """Every stage after the plan, including a resumed score and the no-score fallback,
        reads the given description in the prompt when plan_caption_prompt is on."""
        values = {"caption": "Old words", "lyrics": "[Verse]\nla la", "plan_caption": "New words", "abc": True}
        for prompt in (False, True):
            options = validate_options({**values, "plan_caption_prompt": prompt})
            for case in ("whole", "no bar", "resumed"):
                if case == "no bar":
                    lm = ScoringLM(score="X:1\nK:C\nCD")
                else:
                    lm = ScoringLM(pause=case == "resumed")
                run_job(lm, options)
                if case == "resumed":
                    # A new process resumes from the checkpoint saved half-way through the score.
                    self.assertIsNotNone(lm.saved)
                    saved, first = lm.saved, lm.prompts[0]
                    lm = ScoringLM()
                    run_job(lm, options, copy.deepcopy(saved))
                    self.assertEqual(lm.starts, [])
                    lm.prompts.insert(0, first)
                later = lm.prompts[1:]
                self.assertIn("# Caption\nOld words\n", lm.prompts[0])
                self.assertTrue(later)
                for text in later:
                    self.assertIn("caption: New words", text)
                    self.assertEqual("# Caption\nNew words\n" in text, prompt, (case, text))
                    self.assertEqual("Old words" in text, not prompt, (case, text))
                if case == "no bar":
                    self.assertIn("use_abc: false", later[-1])

    def test_given_language_and_prompt_option_are_checked(self):
        # "no" (Norwegian) must reach the plan as a string, not YAML's False.
        lm = ScriptedLM()
        events = run_job(lm, validate_options({"caption": "A song", "lyrics": "[Verse]\nla la", "language": "no", "abc": False}))
        self.assertIn("\nlanguage: 'no'\n", lm.starts[-1])
        self.assertEqual(next(v for e, v in events if e == "metadata")["condition"]["vocal_language"], "no")
        for wrong in ("false", 1):
            with self.assertRaises(ValueError):
                validate_options({"caption": "A song", "plan_caption": "B", "plan_caption_prompt": wrong})
        # The whole prompt, headings included, must fit, or lyrics would be cut.
        with self.assertRaises(ValueError):
            validate_options({"caption": "A", "lyrics": "y" * 2048, "plan_caption": "x" * 2048, "plan_caption_prompt": True})

    def test_the_given_description_conditions_the_dit(self):
        """The DiT reads the given description, and the condition says where it came from."""
        for given in (None, "New words"):
            values = {"caption": "Old words", "lyrics": "[Verse]\nla la", "abc": False}
            if given:
                values["plan_caption"] = given
            events = run_job(ScriptedLM(), validate_options(values))
            condition = next(v for e, v in events if e == "metadata")["condition"]
            self.assertEqual(condition["caption"], given or "A song")
            self.assertEqual(condition["caption_source"] == "given", bool(given))

    def test_placeholders_markers_and_the_prompt_limit(self):
        for wrong in ("N/A", "null", "None", "a </think> b", "x <|im_end|>"):
            with self.assertRaises(ValueError, msg=wrong):
                validate_options({"caption": "A song", "plan_caption": wrong})
        # The formatted prompt is "# Caption\n{caption}\n\n# Lyric\n{lyrics}\n": 21 characters
        # around the two texts. Exactly 4096 fits; one more would cut a lyric character.
        for lyrics, fits in ((4096 - 21 - 2048, True), (4096 - 21 - 2048 + 1, False)):
            values = {"caption": "A", "lyrics": "y" * lyrics, "plan_caption": "x" * 2048, "plan_caption_prompt": True}
            if fits:
                validate_options(values)
            else:
                with self.assertRaises(ValueError):
                    validate_options(values)

    def test_a_long_description_is_not_reported_missing(self):
        """A description that is present and too long says so. A blank one keeps the old refusal."""
        with self.assertRaises(ValueError) as too_long:
            validate_options({"caption": "A song", "lyrics": "y" * 4091})
        self.assertEqual(str(too_long.exception), "The description and lyrics must fit 4096 characters together")
        with self.assertRaises(ValueError) as missing:
            validate_options({"caption": "   ", "lyrics": "words"})
        self.assertEqual(str(missing.exception), "caption is required and combined text must fit 4096 characters")
        validate_options({"caption": "A song", "lyrics": "y" * (4096 - len("A song"))})

    def test_the_caption_splice_keeps_the_plan_valid(self):
        """The given description replaces the model's whatever form it wrote it in."""
        new = "New: words #1, 'quoted'"
        for caption in ("A song", "", "|\n  wrapped\n  block", '"q: x"', "A long\n  wrapped line"):
            plan = f"<think>\nbpm: 90\ncaption: {caption}\nduration: 30\n</think>"
            meta = contract.parse_cot_metadata(contract.replace_cot_caption(plan, new))
            self.assertEqual(meta, {"caption": new, "bpm": 90, "duration": 30}, caption)
        meta = contract.parse_cot_metadata(contract.replace_cot_caption("<think>\nbpm: 90\n</think>", new))
        self.assertEqual(meta, {"caption": new, "bpm": 90})
        # Broken YAML is a ValueError, which the plan stage retries.
        with self.assertRaises(ValueError):
            contract.replace_cot_caption("<think>\nbpm: [90\ncaption: a\n</think>", new)

    def test_retakes_keep_the_given_description(self):
        """An audio retake copies the music prefix; a score retake samples the score again from
        the saved score prompt. Neither brings the original description back."""
        score = "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|"
        options = validate_options(
            {"caption": "Old words", "lyrics": "[Verse]\nla la", "plan_caption": "New words",
             "plan_caption_prompt": True, "abc": True}
        )
        lm = ScoringLM(score=score + "\n</abc>")
        events = run_job(lm, options)
        state = [v["state"] for e, v in events if e == "checkpoint"][-1]
        for ids in (state["prefix"], state["abc_prompt_ids"]):
            self.assertIn("# Caption\nNew words\n", lm.decode(ids))
            self.assertNotIn("Old words", lm.decode(ids))
        with TemporaryDirectory() as path:
            parent = Session(Path(path), options)
            parent.state = copy.deepcopy(state)
            branch = parent.fork_score(Path(path), 2, score)
            retake = ScoringLM(score=score + "\n</abc>")
            run_job(retake, branch.options, branch.state)
        self.assertTrue(retake.prompts)
        for text in retake.prompts:
            self.assertIn("# Caption\nNew words\n", text)
            self.assertNotIn("Old words", text)

    def test_system_message_as_trained(self):
        # Training strips trailing whitespace from the system message (Swift qwen3_5 template).
        self.assertTrue(
            contract.build_chat_prompt("u").startswith(
                "<|im_start|>system\n# Instruction\nGenerate audio semantic tokens based on the given conditions:"
                "<|im_end|>\n<|im_start|>user\nu<|im_end|>\n"
            )
        )


if __name__ == "__main__":
    unittest.main()
