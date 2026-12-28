"""Captions made of a recognizer's words."""

import unittest

from acemusic.captions import captions


def timed(text, start=0.0, each=0.3, gap=0.0):
    """Words one after the other, as the aligner gives them: without marks."""
    out, at = [], start
    for word in text.split():
        out.append({"word": word.strip(",.!?。，"), "start": round(at, 3), "end": round(at + each, 3)})
        at += each + gap
    return out


class CaptionsTest(unittest.TestCase):
    def test_lines_end_at_sentences_and_keep_their_marks(self):
        text = "We went to the harbour, didn't we? It was cold."
        lines = captions(text, timed(text))
        self.assertEqual([line["text"] for line in lines], ["We went to the harbour, didn't we?", "It was cold"])
        self.assertLessEqual(lines[0]["end"], lines[1]["start"])

    def test_a_long_sentence_is_cut_near_its_middle(self):
        text = "this is a very long sentence that nobody could read at once while it is being said"
        lines = captions(text, timed(text))
        self.assertGreater(len(lines), 1)
        for line in lines:
            self.assertLessEqual(len(line["text"]), 42)
            self.assertGreater(len(line["text"].split()), 1)
        self.assertEqual(" ".join(line["text"] for line in lines), text)

    def test_a_pause_ends_a_line(self):
        words = timed("one two three") + timed("four five six", start=4)
        lines = captions("one two three four five six", words)
        self.assertEqual([line["text"] for line in lines], ["one two three", "four five six"])
        self.assertAlmostEqual(lines[0]["end"], 1.15)

    def test_chinese_has_no_spaces_and_shorter_lines(self):
        text = "今天我们来聊一聊怎么剪辑视频，然后再把字幕加上去。"
        words = [{"word": c, "start": i * 0.2, "end": i * 0.2 + 0.2} for i, c in enumerate(c for c in text if c.isalnum())]
        lines = captions(text, words)
        self.assertEqual("".join(line["text"] for line in lines), text.replace("，", "").replace("。", ""))
        self.assertTrue(all(len(line["text"]) <= 18 for line in lines))

    def test_two_short_sentences_share_a_line_without_a_gap(self):
        words = [{"word": c, "start": i * 0.2, "end": i * 0.2 + 0.2} for i, c in enumerate("好的走吧")]
        self.assertEqual(captions("好的，走吧。", words)[0]["text"], "好的，走吧")

    def test_words_the_text_does_not_have_are_kept_as_they_are(self):
        self.assertEqual(captions("", timed("hello there")), [{"start": 0.0, "end": 0.85, "text": "hello there"}])
        self.assertEqual(captions("", []), [])


if __name__ == "__main__":
    unittest.main()
