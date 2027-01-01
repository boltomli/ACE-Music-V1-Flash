"""ACE-Step 1.5 writing a description and lyrics, without weights."""

from threading import Event, Lock, Thread
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from acemusic.backend.step15 import words
from acemusic.backend.step15.lm import plan_text
from acemusic.engine import Executor

END, CLOSE = 69_998, 69_999


class Letters:
    """One token for each letter."""

    def apply_chat_template(self, messages, **_):
        return "|".join(message["content"] for message in messages) + ">"

    def encode(self, text, **_):
        special = {"<|im_end|>": [END], "</think>": [CLOSE]}
        return special.get(text) or [ord(letter) for letter in text]

    def decode(self, ids):
        return "".join("" if token in (END, CLOSE) else chr(token) for token in ids)


class Model:
    """Answers with these texts, one after another, and remembers what it was asked."""

    def __init__(self, *answers):
        self.answers, self.asked, self.given = list(answers), [], []

    def sample(self, prompt, allowed, count, seed, settings, cancelled):
        self.asked.append("".join(map(chr, (token for token in prompt if token < END))))
        text, end = self.answers.pop(0)
        self.given.append(0)
        for token in [*map(ord, text), end]:
            if cancelled():
                break
            self.given[-1] += 1
            yield token

    def write(self, prompt, wanted, publish, cancelled):
        """The same answers as ``song_lm`` gives them in vLLM."""
        tokens = []
        for token in self.sample(prompt, wanted.allowed, wanted.max_tokens, wanted.seed, None, lambda: False):
            if cancelled():
                raise InterruptedError
            tokens.append(token)
            if publish is not None:
                publish([token])
        return tokens


def plan(
    caption="A slow folk song with a warm voice, soft guitar and brushes over a quiet double bass, ending on one chord",
):
    return f"bpm: 90\ncaption: {caption}\nduration: 120\nkeyscale: C major\nlanguage: zh\ntimesignature: 4\n", CLOSE


class WordsTest(unittest.TestCase):
    backend = "mlx"

    def write(self, model, **request):
        args = SimpleNamespace(backend=self.backend, seed=3)
        # Letters of every alphabet are tokens here, below the first audio code.
        return words.write_words(args, Letters(), model, range(70_000, 70_010), request, lambda: False)

    def test_an_idea_becomes_a_description_and_lyrics(self):
        model = Model(plan(), ("[Verse]\n雨落在屋檐\n", END))
        written = self.write(model, idea="下雨天，110 BPM", language="zh")
        self.assertTrue(written["caption"].startswith("A slow folk song"))
        self.assertTrue(written["caption"].endswith("110 BPM."))
        self.assertEqual(written["lyrics"], "[Verse]\n雨落在屋檐")
        self.assertIn(words.CREATE, model.asked[0])
        self.assertIn("instrumental: false", model.asked[0])
        self.assertTrue(model.asked[1].endswith("timesignature: 4\n</think>\n\n# Lyric\n"))

    def test_a_description_with_lyrics_is_made_more_detailed(self):
        model = Model(plan())
        written = self.write(model, want="caption", idea="民谣", caption="民谣", lyrics="[Verse]\n雨", language="zh")
        self.assertEqual(written["lyrics"], "")
        self.assertIn(f"{words.FORMAT}\n\n|# Caption\n民谣\n\n# Lyric\n[Verse]\n雨", model.asked[0])

    def test_a_line_in_another_language_is_written_again_and_the_lines_before_stay(self):
        good, bad = "[Verse]\n月光照着我的窗\n风从远方来\n", "月光 хох куру 静悄悄悄悄悄悄悄悄悄悄悄悄悄\n"
        model = Model(plan(), (good + bad + "多" * 200, END), ("星星不说话\n", END))
        written = self.write(model, idea="夜", language="zh")
        self.assertEqual(written["lyrics"], (good + "星星不说话").strip())
        self.assertTrue(model.asked[2].endswith("# Lyric\n" + good))
        self.assertLess(model.given[1], 80)  # it did not write on after the wrong line

    def test_lyrics_spelled_in_latin_letters_and_lyrics_in_circles_begin_anew(self):
        spelled = "[Verse]\n[zh] yue4 guang1 zhao4 zhe5 wo3 de5 chuang1\n"
        circles = "富士山的晨曦\n" * 30
        model = Model(plan(), (spelled, END), (circles, END), ("[Verse]\n月光\n", END))
        self.assertEqual(self.write(model, idea="夜", language="zh")["lyrics"], "[Verse]\n月光")

    def test_english_words_are_fine_in_any_lyrics(self):
        for text, language, fine in [
            ("夏夜的 magic", "zh", True),
            ("月光 thiết照", "zh", False),
            ("夏の終わり々ー", "ja", True),
            ("夏の終わり", "zh", False),
            ("L'été s'achève", "fr", True),
            ("비 오는 날", "ko", True),
            ("大声 غناء", None, True),
            ("[ja] natsu no", None, False),
        ]:
            self.assertEqual(words.unreadable(text, language) is None, fine, text)

    def test_a_field_the_model_left_out_is_begun_for_it(self):
        model = Model(("bpm: 90\nduration: 120\n", CLOSE), (plan()[0].partition("caption: A")[2], CLOSE))
        args = SimpleNamespace(backend=self.backend, seed=3)
        values, _, _ = plan_text(args, Letters(), model, range(70_000, 70_010), "chat>", {}, lambda: False, every=True)
        self.assertTrue(model.asked[1].endswith("bpm: 90\ncaption: A"))
        self.assertTrue(values["caption"].startswith("A slow folk song"))

    def test_an_instrumental_has_no_lyrics_and_a_phrase_is_no_description(self):
        model = Model(plan("Piano, soft."), plan())
        written = self.write(model, idea="lofi", instrumental=True)
        self.assertEqual((written["lyrics"], len(model.asked)), ("", 2))
        self.assertIn("instrumental: true", model.asked[0])

    def test_nothing_readable_is_said_so(self):
        with patch.object(words, "LYRIC_ATTEMPTS", 2):
            model = Model(plan(), ("[zh] yue4\n", END), ("[zh] yue4\n", END))
            with self.assertRaisesRegex(ValueError, "no readable lyrics"):
                self.write(model, idea="夜", language="zh")

    def test_a_stop_is_heard_while_a_song_has_the_model(self):
        asked = []
        host = SimpleNamespace(
            step_dit=True,
            shutting_down=Event(),
            device_lock=Lock(),
            info={"readiness": "ready"},
            pipeline=SimpleNamespace(write_words=lambda data, stop: asked.append(data) or {"caption": "slow folk"}),
        )
        cancelled, said = Event(), []
        host.device_lock.acquire()
        waiting = Thread(
            target=lambda: said.append(Executor.write_words(host, {"idea": "rain", "cancelled": cancelled}))
        )
        waiting.start()
        cancelled.set()
        waiting.join(5)
        self.assertEqual((said, asked), ([{"stopped": True}], []))
        # The song still has the model, and gives it back itself.
        self.assertFalse(host.device_lock.acquire(blocking=False))
        host.device_lock.release()
        # The next one starts with a stop of its own.
        written = Executor.write_words(host, {"idea": "rain", "seed": 7, "cancelled": Event()})
        self.assertEqual((written, asked), ({"caption": "slow folk"}, [{"idea": "rain", "seed": 7}]))
        self.assertTrue(host.device_lock.acquire(blocking=False))


class WordsInVllmTest(WordsTest):
    backend = "vllm"


if __name__ == "__main__":
    unittest.main()
