"""Withhold stalled music tokens and retry from the last good position (#17)."""

from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from acemusic.lm import stages
from acemusic.lm.stages import LMStages, Paused
from acemusic.options import validate_options

FIRST, LAST = 100_000, 132_767
STUCK = FIRST + 754


class Characters:
    def encode(self, text, add_special_tokens=False):
        return [ord(c) for c in text]

    def decode(self, ids, skip_special_tokens=False):
        return "".join(chr(i) for i in ids)


def healthy(start, count):
    """Music ids in which no id comes more than twice in a row."""
    return [FIRST + (start + i) // 2 % 500 for i in range(count)]


class ScriptedLM(LMStages):
    """Writes a short plan, then music: ``attempts`` lists, per music sample call, the ids it
    writes after what the state already holds. ``"stuck"`` writes healthy ids, then STUCK forever."""

    def __init__(self, attempts, *, reads_cancel=True, chunk=4):
        self.tokenizer = Characters()
        self.first, self.last = FIRST, LAST
        self.think_id = ord(">")
        self.attempts = list(attempts)
        self.reads_cancel = reads_cancel
        self.chunk = chunk
        self.music_calls = []

    def sample(self, state, *, seed, limit, cancel, emit):
        if state["stage"] == "plan":
            # On a follow-up pass the planner has already fixed the requested duration.
            prefix = self.decode(state["ids"]) or "<think>\nbpm: 120\ncaption: A song\nduration: 30\n"
            state["ids"] = self.encode(prefix + "</think>")
            return "stop", self.think_id
        self.music_calls.append((seed, len(state["ids"])))
        plan = self.attempts.pop(0)
        if plan == "stuck":
            ids = healthy(len(state["ids"]), 40) + [STUCK] * (limit - len(state["ids"]) - 40)
        else:
            ids = plan
        for at in range(0, len(ids), self.chunk):
            if self.reads_cancel and cancel.exists():
                raise Paused
            part = ids[at : at + self.chunk]
            state["ids"].extend(part)
            codes = [i - FIRST for i in part if FIRST <= i <= LAST]
            state["music_tokens"].extend(codes)
            emit("delta", stage="music", ids=part, music_tokens=codes)
        return ("stop", None) if plan != "stuck" else ("length", None)


class Coordinator:
    """What pipeline.py keeps of the events: checkpoints replace the state, deltas extend it."""

    def __init__(self):
        self.state, self.events = None, []

    def __call__(self, event, **values):
        self.events.append((event, values))
        if event == "checkpoint":
            self.state = deepcopy(values["state"])
        elif event == "delta" and values["stage"] == "music":
            self.state["ids"].extend(values["ids"])
            self.state["music_tokens"].extend(values["music_tokens"])

    def music_ids(self):
        return [i for e, v in self.events if e == "delta" and v["stage"] == "music" for i in v["ids"]]

    def warnings(self):
        return [v["message"] for e, v in self.events if e == "warning"]


def run(lm, **changes):
    options = validate_options(
        {"caption": "A song", "lyrics": "[Verse]\nla la", "duration": 30, "abc": False, **changes}
    )
    coordinator = Coordinator()
    with TemporaryDirectory() as path:
        result = lm.run({"options": options, "cancel": str(Path(path) / "cancel")}, coordinator)
    return result, coordinator


class RepeatGuardTest(unittest.TestCase):
    def test_a_healthy_stage_reaches_the_coordinator_whole(self):
        ids = healthy(0, 101)
        result, coordinator = run(ScriptedLM([ids]))
        self.assertEqual(result["status"], "complete")
        self.assertEqual(coordinator.music_ids(), ids)
        self.assertEqual(coordinator.state["music_tokens"], [i - FIRST for i in ids])
        self.assertEqual(coordinator.warnings(), [])

    def test_a_stuck_run_is_withheld_and_the_stage_goes_on_from_before_it(self):
        rest = healthy(40, 60)
        lm = ScriptedLM(["stuck", rest])
        result, coordinator = run(lm, seed=7)
        self.assertEqual(result["status"], "complete")
        # The DiT never saw the stuck id; the second pass started from the 40 healthy ids.
        self.assertNotIn(STUCK, coordinator.music_ids())
        self.assertEqual(coordinator.music_ids(), healthy(0, 40) + rest)
        self.assertEqual(lm.music_calls, [(8, 0), (9, 40)])
        self.assertEqual(coordinator.state["ids"], healthy(0, 40) + rest)
        self.assertEqual(coordinator.state["music_tokens"], [i - FIRST for i in coordinator.state["ids"]])
        self.assertEqual(coordinator.state["repeat_recoveries"], 1)
        [warning] = coordinator.warnings()
        self.assertIn(f"token {STUCK}", warning)

    def test_a_runtime_that_ignores_the_stop_is_cut_back_after_it_returns(self):
        rest = healthy(40, 20)
        result, coordinator = run(ScriptedLM(["stuck", rest], reads_cancel=False))
        self.assertEqual(result["status"], "complete")
        self.assertEqual(coordinator.music_ids(), healthy(0, 40) + rest)
        self.assertEqual(coordinator.state["ids"], healthy(0, 40) + rest)

    def test_a_stage_that_keeps_getting_stuck_fails_the_song(self):
        lm = ScriptedLM(["stuck"] * (stages.REPEAT_RECOVERIES + 1))
        with self.assertRaisesRegex(RuntimeError, "times in a row.*staged"):
            run(lm)
        self.assertEqual(len(lm.music_calls), stages.REPEAT_RECOVERIES + 1)

    def test_without_a_penalty_a_longer_run_is_music(self):
        ids = healthy(0, 10) + [STUCK] * 40 + healthy(10, 10)
        _, coordinator = run(ScriptedLM([ids]), sampling={"music": {"penalty": 1.0}})
        self.assertEqual(coordinator.music_ids(), ids)
        self.assertEqual(coordinator.warnings(), [])

    def test_a_long_song_retries_from_the_good_prefix_across_delta_boundaries(self):
        prefix = healthy(0, 6400)
        suffix = healthy(6400, 1100)
        lm = ScriptedLM([prefix + [STUCK] * stages.REPEAT_LIMIT, suffix], chunk=17)
        result, coordinator = run(lm, seed=17, duration=300)
        self.assertEqual(result["music_frames"], 7500)
        self.assertEqual(lm.music_calls, [(18, 0), (19, len(prefix))])
        self.assertEqual(coordinator.music_ids(), prefix + suffix)

    def test_a_stage_that_ends_on_a_repeated_id_keeps_it(self):
        ids = healthy(0, 20) + [STUCK] * 2
        _, coordinator = run(ScriptedLM([ids], chunk=1))
        self.assertEqual(coordinator.music_ids(), ids)


if __name__ == "__main__":
    unittest.main()
