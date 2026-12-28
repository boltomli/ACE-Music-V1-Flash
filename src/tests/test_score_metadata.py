"""Parse score headers the same way as the song page."""

import unittest

from acemusic.options import score_metas


class ScoreMetasTest(unittest.TestCase):
    def test_key_mode_standing_apart(self):
        # The song page reads "K:D minor" and "K:A m"; the parser used to miss both.
        self.assertEqual(score_metas("K:D minor\n"), {"keyscale": "D minor"})
        self.assertEqual(score_metas("K:A m\n"), {"keyscale": "A minor"})
        self.assertEqual(score_metas("K:Bb min\n"), {"keyscale": "B♭ minor"})

    def test_tempo_forms(self):
        # A bare quarter-note tempo, as the song page reads it.
        self.assertEqual(score_metas("Q:60\n"), {"bpm": 60})
        self.assertEqual(score_metas("Q:1/4=120\n"), {"bpm": 120})
        # A named note value scales to quarter notes: 3/8 at 180 is 270 per minute.
        self.assertEqual(score_metas("Q:3/8=180\n"), {"bpm": 270})
        # Neither form matches "Q:1=C=90"; the tempo stays out, as undetermined.
        self.assertEqual(score_metas("Q:1=C=90\n"), {})

    def test_headers_together_and_undetermined_left_out(self):
        abc = "X:1\nT:Tune\nM:6/8\nQ:3/8=180\nK:D minor\nCDEF|"
        self.assertEqual(score_metas(abc), {"keyscale": "D minor", "timesignature": "6", "bpm": 270})
        # A mode the plan has no spelling for stays out, as before.
        self.assertEqual(score_metas("K:Ddor\n"), {})

    def test_a_cover_uses_the_aligned_headers(self):
        from acemusic.options import validate_options

        options = validate_options({"caption": "folk", "score": "X:1\nM:4/4\nQ:60\nK:D minor\nCDEF|"})
        self.assertEqual(options["bpm"], 60)
        self.assertEqual(options["keyscale"], "D minor")
        self.assertEqual(options["timesignature"], "4")
