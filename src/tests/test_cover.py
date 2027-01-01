"""A given score (a cover): option checks, the score's header in the plan's spelling, plan edits."""

import unittest

from acemusic.lm import contract
from acemusic.options import score_metas, validate_options

SCORE = """X:1
T:
M:4/4
L:1/16
Q:1/4=120
V: Vocal clef=treble name="Vocal Melody" snm="Vocal"
V: Ins clef=treble name="Ins Melody" snm="Inst."
K:Bb
% verse
V: Vocal
"Bb"B2c2c2c2c4E2F2-|"Eb"F2d4d6z4|
V: Ins
Z|z12z2d2|
"""


class CoverTest(unittest.TestCase):
    def test_score_header_in_plan_spelling(self):
        self.assertEqual(score_metas(SCORE), {"keyscale": "B♭ major", "timesignature": "4", "bpm": 120})
        self.assertEqual(
            score_metas("M:6/8\nQ:3/8=60\nK:F#m\n"), {"keyscale": "F# minor", "timesignature": "6", "bpm": 90}
        )
        self.assertEqual(score_metas("K:Ddor\n"), {})

    def test_score_option(self):
        options = validate_options({"caption": "folk", "score": SCORE, "abc": False})
        self.assertTrue(options["abc"])
        self.assertTrue(options["score"].endswith("z2d2|"))
        self.assertEqual(options["keyscale"], "B♭ major")
        # Values the request gives itself win over the score's header.
        options = validate_options({"caption": "folk", "score": SCORE, "bpm": 96})
        self.assertEqual(options["bpm"], 96.0)
        self.assertIn("\nQ:1/4=96\n", options["score"])
        self.assertEqual(validate_options(options)["score"], options["score"])
        with self.assertRaises(ValueError):
            validate_options({"caption": "folk", "score": "X:1\nT:\n"})

    def test_every_tempo_of_a_score_moves_with_the_first(self):
        # Issue 319: the plan had the asked tempo and the music followed the score's.
        from acemusic.options import with_tempo

        score = "X:1\nM:6/8\nQ:3/8=60\nK:C\nCDE FGA|[Q:3/8=80]CDE FGA|\n"
        moved = with_tempo(score, 45)
        self.assertEqual(moved, score.replace("=60", "=30").replace("=80", "=40"))
        self.assertEqual(score_metas(moved)["bpm"], 45)
        self.assertEqual(with_tempo("X:1\nM:4/4\nK:C\nCDEF|\n", 88), "X:1\nM:4/4\nQ:1/4=88\nK:C\nCDEF|\n")
        self.assertEqual(with_tempo("Q:Allegro\nK:C\nC|\n", 88), "Q:Allegro\nK:C\nC|\n")

    def test_a_remix_has_its_own_tempo_and_chords(self):
        options = validate_options({"caption": "house", "score": SCORE, "score_bpm": 150, "duration": 60, "bpm": 90})
        self.assertIn("Q:1/4=150\n", options["score"])
        self.assertEqual((options["bpm"], options["duration"]), (150, 48))
        self.assertNotIn("score_bpm", options)
        # 120 to 65: the melody goes at 130, counted in bars of half as many beats.
        options = validate_options({"caption": "trap", "score": SCORE, "score_bpm": 65, "duration": 65})
        for line in ("M:2/4", "L:1/32", "Q:1/4=65"):
            self.assertIn(line + "\n", options["score"])
        self.assertEqual((options["timesignature"], options["duration"]), ("2", 60))
        # Drum and bass at 174 from a rock song counted at 74.
        slow = SCORE.replace("M:4/4", "M:2/4").replace("L:1/16", "L:1/32").replace("=120", "=74")
        options = validate_options({"caption": "drum and bass", "score": slow, "score_bpm": 174, "duration": 60})
        for line in ("M:4/4", "L:1/16", "Q:1/4=174"):
            self.assertIn(line + "\n", options["score"])
        self.assertAlmostEqual(options["duration"], 60 * 74 / 87, delta=0.01)
        # Bars of four beats become two bars, and the notes sound where they sounded.
        slow = SCORE.replace("=120", "=74").replace("B2c2c2c2c4E2F2-", "B2^c2c2c1c5E2F2-")
        options = validate_options({"caption": "a", "score": slow, "score_bpm": 148, "duration": 60})
        self.assertEqual((options["bpm"], options["timesignature"], options["duration"]), (148, "4", 60))
        self.assertIn("M:4/4\nL:1/16\nQ:1/4=148\n", options["score"])
        self.assertIn(
            '% verse\nV: Vocal\n"Bb"B4^c4c4c2c2-|"Bb"^c8E4F4-|"Eb"F4d8d4-|"Eb"d8z8|\nV: Ins\nZ2|z16|z8z4d4|',
            options["score"],
        )

        # Issue 302: an instrument plays the sung melody, and nothing is left to sing.
        sung = SCORE.replace("|\nV: Ins\n", "|\nw: la la\nV: Ins\n").replace('|"Eb"', '|[V:Vocal]"Eb"')
        options = validate_options({"caption": "piano", "score": sung, "lyrics": "la la", "score_instrumental": True})
        self.assertEqual(options["lyrics"], "[Instrumental]")
        self.assertNotIn("score_instrumental", options)
        self.assertNotIn("ocal", options["score"])
        self.assertNotIn("la la", options["score"])
        self.assertIn('V: Ins2 clef=treble name="Ins2 Melody" snm="Ins2."\nV: Ins clef=treble', options["score"])
        self.assertIn('% verse\nV: Ins2\n"Bb"B2c2c2c2c4E2F2-|[V:Ins2]"Eb"F2d4d6z4|\nV: Ins\n', options["score"])
        self.assertEqual(validate_options(options)["score"], options["score"])
        # A score in which nobody sings stays as it is.
        self.assertIn(
            "V: Ins\n",
            validate_options({"caption": "a", "score": SCORE.replace("Vocal", "Flute"), "score_instrumental": True})[
                "score"
            ],
        )
        self.assertIn(
            "V: Flute\n",
            validate_options({"caption": "a", "score": SCORE.replace("Vocal", "Flute"), "score_instrumental": True})[
                "score"
            ],
        )

        free = validate_options({"caption": "house", "score": SCORE, "score_chords": False})["score"]
        self.assertIn("\nB2c2c2c2c4E2F2-|F2d4d6z4|", free)
        self.assertIn('name="Vocal Melody"', free)
        # A speed changes the tempo by exactly that much.
        options = validate_options({"caption": "house", "score": SCORE, "score_speed": 1.5, "duration": 60})
        self.assertIn("Q:1/4=180\n", options["score"])
        self.assertEqual((options["bpm"], options["duration"]), (180, 40))
        options = validate_options({"caption": "house", "score": SCORE, "score_speed": 0.5, "duration": 60})
        self.assertEqual((options["bpm"], options["duration"]), (60, 120))
        self.assertNotIn("score_speed", options)
        # A tempo change inside the score moves with the first tempo.
        changing = SCORE.replace('|"Eb"F2d4', '|[Q:1/4=80]"Eb"F2d4', 1)
        self.assertNotEqual(changing, SCORE)
        for asked, first, later in (({"score_speed": 1.5}, 180, 120), ({"score_bpm": 150}, 150, 100)):
            moved = validate_options({"caption": "house", "score": changing, **asked})["score"]
            self.assertIn(f"Q:1/4={first}\n", moved)
            self.assertIn(f"[Q:1/4={later}]", moved)
        for bad in (
            {"score_speed": 3},
            {"score_speed": 1.2, "score_bpm": 120},
            {"score_bpm": 10},
            {"score_bpm": 120, "score": SCORE.replace("Q:1/4=120\n", "")},
        ):
            with self.assertRaises(ValueError):
                validate_options({"caption": "house", "score": SCORE, **bad})

    def test_a_score_counted_in_twice_as_many_beats(self):
        from acemusic.cover.transpose import retime

        def counted(body, metre="4/4", unit=32, bpm=70):
            return retime(f"X:1\nM:{metre}\nL:1/{unit}\nQ:1/4={bpm}\nK:C\n{body}\n", bpm * 2)[0]

        # Thirty-seconds become sixteenths of the same number; lines have at most four bars, the
        # voices take turns, and a change of metre stays before its bar.
        self.assertEqual(
            counted(
                '% a\nV: Vocal\nZ|"C"c32|"F"z16"G"g16|\nM:3/4\n"C"c24|\nV: Ins\nZ3|\nM:3/4\nZ|\n% b\nV: Vocal\nc24|'
            ),
            "X:1\nM:4/4\nL:1/16\nQ:1/4=140\nK:C\n"
            '% a\nV: Vocal\nZ2|"C"c16-|"C"c16|\nV: Ins\nZ4|\n'
            'V: Vocal\n"F"z16|"G"g16|\nM:3/4\n"C"c12-|"C"c12|\nV: Ins\nZ2|\nM:3/4\nZ2|\n'
            "% b\nV: Vocal\nc12-|c12|\n",
        )
        # Bars of two beats become bars of four, in the units the model writes.
        self.assertIn('M:4/4\nL:1/16\nQ:1/4=140\nK:C\nZ2|"C"c16|^c8c8|\n', counted('Z2|"C"c8|^c4c4|', "2/4", 16))
        # Three eighths divide in the middle of the second one.
        self.assertIn("L:1/8\nQ:1/4=140\nK:C\nc2d-|de2|\n", counted("cde|", "3/8", 8))
        # An upbeat keeps its place before the first full bar, a short last bar its own.
        self.assertIn("\nz16|z12c4|c16-|c16|\nc16|z16|\n", counted("c4|c32|c16|"))
        # What this does not read is left as it is, at half the tempo.
        for body in ("(3c8d8e8 c16|", "c16>d16|", "[K:G]c32|", "c32|\nw: la|"):
            self.assertIn(f"L:1/32\nQ:1/4=70\nK:C\n{body}\n", counted(body))

    def test_vocal_octave_shift(self):
        from acemusic.cover.transpose import shift_vocal, vocal_voice

        self.assertEqual(vocal_voice(SCORE), "Vocal")
        up = shift_vocal(SCORE, 1)
        # The vocal line moves up an octave; chord names, header and the other voice stay.
        self.assertIn("V: Vocal\n\"Bb\"b2c'2c'2c'2c'4e2f2-|\"Eb\"f2d'4d'6z4|\nV: Ins\nZ|z12z2d2|", up)
        self.assertEqual(up.split("% verse")[0], SCORE.split("% verse")[0])
        self.assertEqual(shift_vocal(up, -1), SCORE)
        down = shift_vocal("X:1\nL:1/8\nK:C\n^C,=D_E [CEG]c' {g}a z2|\n", -1)
        self.assertEqual(down, "X:1\nL:1/8\nK:C\n^C,,=D,_E, [C,E,G,]c {G}A z2|\n")
        # Inline fields, decorations and comments keep their letters.
        self.assertEqual(shift_vocal("K:C\n[K:G]!trill!B c % Bb\n", 1), "K:C\n[K:G]!trill!b c' % Bb\n")
        # Notes before the first V: line of the body belong to the first declared voice.
        two = 'V:1 name="Vocal"\nV:2 name="Inst"\nK:C\nC D|\nV:2\nC D|\n'
        self.assertEqual(shift_vocal(two, 1), 'V:1 name="Vocal"\nV:2 name="Inst"\nK:C\nc d|\nV:2\nC D|\n')

    def test_vocal_octave_shift_inline_voices(self):
        from acemusic.cover.transpose import shift_vocal, vocal_voice

        inline = 'V:1 name="Vocal"\nV:2 name="Piano"\nK:C\n[V:1] C D|\n[V:2] C, G,|\nD, A,|\n[V:1] E F | [V:2] G,2|\n'
        self.assertEqual(
            shift_vocal(inline, 1),
            'V:1 name="Vocal"\nV:2 name="Piano"\nK:C\n[V:1] c d|\n[V:2] C, G,|\nD, A,|\n[V:1] e f | [V:2] G,2|\n',
        )
        body_only = 'T:Duet [V:1]\nK:C\n[V:1 name="Piano"] C, G,|\n[V:2 name="Vocal"] C D| % [V:1]\n'
        self.assertEqual(vocal_voice(body_only), "2")
        self.assertEqual(
            shift_vocal(body_only, 1),
            'T:Duet [V:1]\nK:C\n[V:1 name="Piano"] C, G,|\n[V:2 name="Vocal"] c d| % [V:1]\n',
        )

    def test_transpose(self):
        from acemusic.cover import transpose as T

        def pitches(abc):
            """Sounding pitch of every note, in semitones from middle C."""
            out, key = [], None
            for line, music, _ in T._lines_by_voice(abc):
                field = T._FIELD.match(line)
                if field and field[1] == "K":
                    key = T.Key(field[2])
                elif music:
                    bar = {}
                    for m in T._TOKEN.finditer(line.partition("%")[0]):
                        if m["bar"]:
                            bar = {}
                        if m["field"] == "K":
                            key, bar = T.Key(m["value"]), {}
                        if m["letter"] is None:
                            continue
                        letter, height = m["letter"].upper(), T._height(m["letter"], m["marks"])
                        if m["acc"]:
                            bar[letter, height] = T.ACCIDENTAL[m["acc"]]
                        accidental = bar.get((letter, height), key.signature().get(letter, 0))
                        out.append(12 * height + T.NATURAL[letter] + accidental)
            return out

        up = T.transpose(SCORE, 5)
        # B♭ major up a fourth is E♭ major: key, notes and chord names move together.
        self.assertIn("K:Eb\n", up)
        self.assertIn('V: Vocal\n"Eb"e2f2f2f2f4A2B2-|"Ab"B2g4g6z4|\nV: Ins\nZ|z12z2g2|', up)
        chromatic = 'K:Bb\n_E ^F =B c\' C,|^c c d|[K:Am]"F#m7/C#"^G A|\n'
        for source in (SCORE, chromatic):
            for semitones in range(-12, 13):
                moved = T.transpose(source, semitones)
                self.assertEqual(pitches(moved), [p + semitones for p in pitches(source)], semitones)
        self.assertEqual(T.Key("F#m").moved(1).value(), "Gm")
        self.assertEqual(T.transpose('K:F\nB ^A c|"Gm7/D"d|\n', -1), 'K:E\nA A B|"F#m7/C#"c|\n')

    def test_transpose_chords_key_modifiers_and_repeat_bars(self):
        import re

        from acemusic.cover import transpose as T

        self.assertEqual(T.transpose('K:Gm\n"D/F#"D2 "F#dim"^F2|\n', 1), 'K:G#m\n"D#/G"D2 "Gdim"=G2|\n')
        self.assertEqual(T.transpose('K:B\n"Bb"_B2 "Eb"_E2|\n', -1), 'K:Bb\n"A"A2 "D"D2|\n')
        keys = ("C", "G", "D", "A", "E", "B", "F#", "Db", "Ab", "Eb", "Bb", "F", "Am", "Dm", "Gm", "Cm", "Fm", "Bbm")
        roots = ("C", "C#", "Db", "D", "D#", "Eb", "E", "F", "F#", "Gb", "G", "G#", "Ab", "A", "A#", "Bb", "B")
        acc = {"#": 1, "b": -1, "": 0}
        for key in keys:
            for root in roots:
                expected_base = T.NATURAL[root[0]] + acc[root[1:]]
                for semitones in range(-12, 13):
                    moved = T.transpose(f'K:{key}\n"{root}m7"C4|\n', semitones)
                    match = re.fullmatch(r"([A-G])([#b]?)m7", re.search(r'"([^"]+)"', moved)[1])
                    self.assertIsNotNone(match, (key, root, semitones, moved))
                    actual = (T.NATURAL[match[1]] + acc[match[2]]) % 12
                    self.assertEqual(actual, (expected_base + semitones) % 12, (key, root, semitones))

        # Non-mode K: modifiers keep their separating whitespace and round-trip cleanly.
        self.assertEqual(T.transpose("K:A bass\nA, B, C D|\n", 2), "K:B bass\nB, C D E|\n")
        bass = "K:C bass\nC, D, E, F,|\n"
        self.assertEqual(T.transpose(bass, 2), "K:D bass\nD, E, F, G,|\n")
        self.assertEqual(T.transpose(T.transpose(bass, 2), -2), bass)
        self.assertEqual(T.transpose("K:C clef=bass\nC, D,|\n", 2), "K:D clef=bass\nD, E,|\n")
        self.assertEqual(T.transpose("K:D minor clef=bass\nD, E, F, G,|\n", 2), "K:E minor clef=bass\nE, F, G, A,|\n")

        # Double-colon repeat bars reset bar accidentals, while (3::2 tuplets do not.
        self.assertEqual(T.transpose("K:B\n_B B :: B B|\n", -1), "K:Bb\nA A :: B B|\n")
        self.assertEqual(T.transpose("K:C\n^F (3::2 F G A|\n", 1), "K:Db\n=G (3::2 G A B|\n")

    def test_score_octaves_option(self):
        options = validate_options({"caption": "folk", "score": SCORE, "score_semitones": 5})
        self.assertEqual(options["keyscale"], "E♭ major")
        self.assertNotIn("score_semitones", options)
        self.assertEqual(validate_options(options)["score"], options["score"])
        with self.assertRaises(ValueError):
            validate_options({"caption": "folk", "score": SCORE, "score_semitones": 13})
        options = validate_options({"caption": "folk", "score": SCORE, "score_octaves": 1})
        self.assertIn('"Bb"b2c\'2', options["score"])
        self.assertNotIn("score_octaves", options)
        # The stored options hold the moved score, so validating them again moves nothing.
        self.assertEqual(validate_options(options)["score"], options["score"])
        for bad in (3, 0.5):
            with self.assertRaises(ValueError):
                validate_options({"caption": "folk", "score": SCORE, "score_octaves": bad})

    def test_plan_field_replacement(self):
        plan = "<think>\nbpm: 176\ncaption: A song\n  that wraps.\nduration: 55\nkeyscale: E major\ntimesignature: 4\n</think>"
        plan = contract.replace_cot_field(plan, "keyscale", "B♭ major")
        plan = contract.replace_cot_field(plan, "bpm", "120")
        self.assertEqual(
            contract.parse_cot_metadata(plan),
            {"caption": "A song that wraps.", "bpm": 120, "keyscale": "B♭ major", "timesignature": "4", "duration": 55},
        )
        self.assertIn("caption: A song\n  that wraps.\n", plan)


class UploadedSongTest(unittest.TestCase):
    def test_reloads_without_latent(self):
        """An uploaded song has audio but no DiT latent; it must open again after a restart."""
        import tempfile
        from pathlib import Path
        import numpy as np
        from acemusic.session import Session

        with tempfile.TemporaryDirectory() as folder:
            options = validate_options({"caption": "upload"})
            options.update(caption="", upload="song.flac")
            session = Session(Path(folder), options)
            audio = np.zeros((48_000, 2), np.float32)
            session.timeline.committed = len(audio)
            session.append(0, audio, retained=True)
            session.status = "complete"
            session.save()
            restored = Session.restore(Path(folder), session.id)
            self.assertEqual(restored.timeline.committed, len(audio))
            self.assertEqual(restored.status, "complete")


class EncoderRevisionTest(unittest.TestCase):
    """The installation check names an encoder that SheetSage2's integrity check would refuse."""

    def folder(self, encoder_code):
        import hashlib
        import json
        import tempfile
        from pathlib import Path

        root = Path(tempfile.mkdtemp())
        self.addCleanup(__import__("shutil").rmtree, root)
        (root / "SheetSage2").mkdir()
        (root / "SheetSage2" / "config.json").write_text(
            json.dumps({"base_model_name_or_path": "m-a-p/MERT-v2-FullSong", "base_model_revision": "ef3b0e44"})
        )
        expected = hashlib.sha256(b"checked code").hexdigest()
        (root / "SheetSage2" / "modeling_sheetsage2.py").write_text(
            f'BASE_CODE_HASHES = {{\n    "modeling_mert2.py": "{expected}",\n}}\n'
        )
        if encoder_code is not None:
            (root / "MERT-v2-FullSong").mkdir()
            (root / "MERT-v2-FullSong" / "modeling_mert2.py").write_bytes(encoder_code)
        return root

    def mismatch(self, root):
        from acemusic.cover.sheetsage2_runner import encoder_mismatch

        return encoder_mismatch(root / "SheetSage2", root / "MERT-v2-FullSong")

    def test_the_checked_revision_passes(self):
        self.assertIsNone(self.mismatch(self.folder(b"checked code")))

    def test_another_revision_names_the_one_to_download(self):
        message = self.mismatch(self.folder(b"code from main"))
        self.assertIn("modeling_mert2.py", message)
        self.assertIn("hf download m-a-p/MERT-v2-FullSong --revision ef3b0e44", message)

    def test_an_encoder_from_the_hub_cache_is_not_checked_here(self):
        self.assertIsNone(self.mismatch(self.folder(None)))

    def test_manual_install_steps_name_the_revisions_the_installer_takes(self):
        import json
        from pathlib import Path

        root = Path(__file__).resolve().parents[2]
        addons = json.loads((root / "acemusic/data/addons.json").read_text(encoding="utf-8"))
        wanted = {"m-a-p/SheetSage2", "m-a-p/MERT-v2-FullSong"}
        revisions = {item["repository"]: item["revision"] for item in addons if item["repository"] in wanted}
        self.assertEqual(set(revisions), wanted)
        guides = ["src/crates/acemusic/assets/sheetsage2.txt", "src/web/index.html", "docs/COVER.md"]
        guides += [f"docs/i18n/{language}/docs/COVER.md" for language in ("zh", "ja", "ko")]
        for guide in guides:
            text = (root / guide).read_text(encoding="utf-8")
            for repository, revision in revisions.items():
                with self.subTest(guide=guide, repository=repository):
                    self.assertIn(f"hf download {repository} --revision {revision} ", text)


if __name__ == "__main__":
    unittest.main()
