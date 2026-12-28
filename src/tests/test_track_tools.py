"""Track tools without models: MIDI files, windows, voice references and levels."""
from contextlib import contextmanager
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import unittest.mock

import numpy as np

from acemusic import midi, stems
from acemusic.backend import audiocpp


class MidiTest(unittest.TestCase):
    def test_written_parts_read_back_in_seconds(self):
        parts = [
            {"name": "Singing", "program": 0, "drums": False, "notes": [[0.5, 1.0, 60, 90], [1.25, 2.0, 64, 100]]},
            {"name": "Drums", "program": 0, "drums": True, "notes": [[0.0, 0.1, 36, 120]]},
        ]
        result = midi.read(midi.write(parts))
        self.assertEqual([p["name"] for p in result["parts"]], ["Singing", "Drums"])
        self.assertTrue(result["parts"][1]["drums"])
        for want, got in zip(parts[0]["notes"], result["parts"][0]["notes"]):
            self.assertAlmostEqual(want[0], got[0], places=2)
            self.assertAlmostEqual(want[1], got[1], places=2)
            self.assertEqual(want[2:], got[2:])
        self.assertAlmostEqual(result["duration"], 2.0, places=2)

    def test_fast_initial_tempo_overrides_the_default(self):
        notes = [[0.4, 1.2, 60, 90]]
        result = midi.read(midi.write([{"notes": notes}], tempo=150))
        self.assertEqual(result["parts"][0]["notes"], notes)
        self.assertEqual(result["duration"], 1.2)

    def test_tempo_changes_move_later_notes(self):
        # One quarter at 120 BPM (0.5 s), then a tempo change to 60 BPM: the next quarter lasts 1 s.
        track = bytes([0, 0xFF, 0x51, 3, 0x07, 0xA1, 0x20, 0, 0x90, 60, 100])
        track += bytes([0x83, 0x60, 0x80, 60, 0, 0, 0xFF, 0x51, 3, 0x0F, 0x42, 0x40])
        track += bytes([0, 0x90, 62, 100, 0x83, 0x60, 0x80, 62, 0, 0, 0xFF, 0x2F, 0])
        data = b"MThd" + (6).to_bytes(4, "big") + bytes([0, 0, 0, 1, 1, 0xE0])
        data += b"MTrk" + len(track).to_bytes(4, "big") + track
        notes = midi.read(data)["parts"][0]["notes"]
        self.assertEqual(notes, [[0.0, 0.5, 60, 100], [0.5, 1.5, 62, 100]])

    def test_rejects_other_files(self):
        with self.assertRaises(ValueError):
            midi.read(b"RIFF....WAVE")

    def test_windows_are_merged_with_their_offsets(self):
        first = {"parts": [{"name": "Singing", "program": 0, "drums": False, "notes": [[1.0, 2.0, 60, 100]]}]}
        second = {"parts": [{"name": "Singing", "program": 0, "drums": False, "notes": [[0.5, 1.0, 62, 100]]}]}
        merged = midi.merge([(0.0, first), (150.0, second)])
        self.assertEqual(merged["parts"][0]["notes"], [[1.0, 2.0, 60, 100], [150.5, 151.0, 62, 100]])


class VocalNotesTest(unittest.TestCase):
    """A vocal's transcription keeps the voice: its part, inside the passages that are sung."""

    def test_a_multi_instrument_transcription_keeps_the_voice_part(self):
        parts = [
            {"name": "voice", "program": 52, "drums": False, "notes": [[0, 1, 60, 90]]},
            {"name": "Drums", "program": 0, "drums": True, "notes": [[0, 0.1, 38, 90]]},
            {"name": "harp", "program": 46, "drums": False, "notes": [[0, 1, 72, 90], [1, 2, 74, 90]]},
        ]
        self.assertEqual([p["name"] for p in midi.voice_parts(parts)], ["voice"])

    def test_without_a_voice_part_the_busiest_pitched_part_stays(self):
        parts = [
            {"name": "Piano", "program": 0, "drums": False, "notes": [[0, 1, 60, 90]]},
            {"name": "harp", "program": 46, "drums": False, "notes": [[0, 1, 72, 90], [1, 2, 74, 90]]},
            {"name": "Drums", "program": 0, "drums": True, "notes": [[0, 1, 38, 90]] * 5},
        ]
        self.assertEqual([p["name"] for p in midi.voice_parts(parts)], ["harp"])
        self.assertEqual(midi.voice_parts(parts[:1]), parts[:1], "a single-part transcription is the voice")

    def test_notes_mostly_outside_sung_passages_are_dropped(self):
        sung = np.zeros(400, dtype=bool)
        sung[100:200] = True
        part = {"name": "Singing", "program": 0, "drums": False,
                "notes": [[1.0, 1.5, 60, 90], [1.8, 2.1, 62, 90], [2.5, 3.0, 64, 90], [0.0, 0.004, 65, 90]]}
        kept = midi.sung([part], sung)
        self.assertEqual([n[2] for n in kept[0]["notes"]], [60, 62])
        self.assertEqual(midi.sung([{**part, "notes": [[2.5, 3.0, 64, 90]]}], sung), [], "empty parts go")

    def test_without_a_vad_model_only_near_silence_is_not_sung(self):
        rate = 48000
        audio = np.zeros((rate * 3, 2), dtype="float32")
        audio[:rate] = 0.3                      # sung
        audio[rate : 2 * rate] = 0.3 * 10 ** (-30 / 20)  # quiet breath or bleed: still counted
        found, method = audiocpp.voiced(None, "/bin/server", audio, "/tmp")
        self.assertEqual(method, "level")
        self.assertTrue(found[:100].all() and found[100:200].all())
        self.assertFalse(found[200:].any())

    def test_vad_segments_and_loud_frames_count_as_sung(self):
        rate = 48000
        audio = np.full((rate * 4, 2), 0.3 * 10 ** (-30 / 20), dtype="float32")
        audio[3 * rate :] = 0.3
        reply = {"segments": [{"start_sample": 16000, "end_sample": 24000}]}
        with unittest.mock.patch.object(audiocpp, "run", return_value=reply) as run:
            found, method = audiocpp.voiced("/models/silero_vad", "/bin/server", audio, "/tmp")
        config, binary, request = run.call_args.args[:3]
        self.assertEqual((config["family"], config["kind"], request["options"]["threshold"]),
                         ("silero_vad", "vad", audiocpp.VAD_THRESHOLD))
        self.assertEqual(method, "silero_vad")
        self.assertFalse(found[:100].any())
        self.assertTrue(found[100:150].all(), "the VAD's segment, 1 s to 1.5 s")
        self.assertFalse(found[150:300].any(), "quiet and outside the segment")
        self.assertTrue(found[300:].all(), "loud frames count without the VAD")


class LyricsTest(unittest.TestCase):
    def test_lines_end_at_punctuation_pauses_and_length(self):
        from acemusic import lyrics

        words = [{"word": w, "start": s, "end": s + 0.3} for w, s in
                 [("Yo", 0.2), ("这", 1.0), ("是", 1.3), ("歌", 1.6), ("Hello", 5.0), ("world", 5.3), ("again", 5.6)]]
        lines = lyrics.lines("Yo，这是歌。 Hello world, again", words)
        self.assertEqual([line["text"] for line in lines], ["Yo", "这是歌", "Hello world", "again"])
        self.assertEqual(lines[1]["start"], 1.0)
        self.assertAlmostEqual(lines[1]["end"], 1.9)
        long = [{"word": "字", "start": i * 0.2, "end": i * 0.2 + 0.2} for i in range(30)]
        self.assertEqual([len(line["text"]) for line in lyrics.lines("字" * 30, long)], [24, 6])

    def test_recognized_words_come_back_in_seconds(self):
        reply = {"text": "Hi there.", "language": "English", "words": [
            {"word": "Hi", "start_sample": 8000, "end_sample": 12000}, {"word": " ", "start_sample": 0, "end_sample": 1}]}
        config = {"family": "qwen3_asr", "kind": "asr", "backend": "metal", "path": "/m/asr.gguf",
                  "session_options": {"qwen3_asr.forced_aligner_path": "/m/aligner.gguf"}}
        audio = np.zeros((48000, 2), dtype="float32")
        with TemporaryDirectory() as folder, unittest.mock.patch.object(audiocpp, "run", return_value=reply) as run:
            heard = audiocpp.lyrics(config, "/bin/server", audio, folder, vad="/e/silero_vad", language="English")
        sent, _, request = run.call_args.args[:3]
        self.assertEqual(sent["session_options"]["qwen3_asr.vad_model_path"], "/e/silero_vad")
        self.assertNotIn("qwen3_asr.vad_model_path", config["session_options"], "the recipe is not changed")
        self.assertEqual(request["options"], {"return_timestamps": True, "preserve_punctuation": True, "language": "English"})
        self.assertEqual(heard["words"], [{"word": "Hi", "start": 0.5, "end": 0.75}])
        with TemporaryDirectory() as folder, unittest.mock.patch.object(audiocpp, "run", return_value=reply) as run:
            audiocpp.lyrics(config, "/bin/server", audio, folder)
        self.assertEqual(run.call_args.args[2]["options"]["audio_chunk_mode"], "fixed", "no VAD: fixed windows")


class WindowTest(unittest.TestCase):
    def test_cuts_fall_in_quiet_moments_within_the_limit(self):
        rate = 1000
        pcm = np.full((rate * 400, 2), 0.5, dtype="float32")
        pcm[rate * 145 : rate * 146] = 0
        cuts = audiocpp.windows(pcm, 150, rate)
        self.assertEqual(cuts[0], 0)
        self.assertEqual(cuts[-1], len(pcm))
        self.assertTrue(rate * 145 <= cuts[1] < rate * 146)
        self.assertTrue(all(b - a <= 150 * rate for a, b in zip(cuts, cuts[1:])))

    def test_short_tracks_are_one_window(self):
        self.assertEqual(audiocpp.windows(np.zeros((100, 2), "float32"), 150, 10), [0, 100])


class ReferenceTest(unittest.TestCase):
    def test_takes_the_loudest_stretch(self):
        rate = 1000
        pcm = np.zeros((rate * 120, 2), dtype="float32")
        pcm[rate * 70 : rate * 100] = 0.3
        chosen = stems.reference(pcm, 30, rate)
        self.assertEqual(len(chosen), rate * 30)
        self.assertGreater(float(np.abs(chosen).mean()), 0.25)

    def test_short_references_stay_whole(self):
        pcm = np.ones((500, 2), dtype="float32")
        self.assertEqual(len(stems.reference(pcm, 30, 100)), 500)


class LevelTest(unittest.TestCase):
    def test_converted_vocal_sits_where_the_original_did(self):
        rate = 1000
        t = np.arange(rate * 10) / rate
        source = np.repeat((0.4 * np.sin(2 * np.pi * 5 * t))[:, None], 2, axis=1).astype("float32")
        voice = source * 0.5
        matched = stems.match_level(voice, source, rate)
        self.assertAlmostEqual(float(np.sqrt(np.mean(matched**2))), float(np.sqrt(np.mean(source**2))), places=3)

    def test_gain_is_bounded(self):
        rate = 1000
        source = np.full((rate * 2, 2), 0.5, dtype="float32")
        quiet = source * 0.001
        self.assertAlmostEqual(float(np.abs(stems.match_level(quiet, source, rate)).max()), 0.002, places=5)


if __name__ == "__main__":
    unittest.main()


class SingingTest(unittest.TestCase):
    def setUp(self):
        try:
            import pypinyin  # noqa: F401
        except ImportError:
            self.skipTest("pypinyin is not installed")
        from acemusic import singing

        self.singing = singing

    def test_lyrics_become_known_tokens(self):
        lines = self.singing.syllables("[Verse]\n不要说谁的错\nWoah-oh-oh\n(和声)\n女儿")
        tokens = [token for line in lines for _, token in line]
        self.assertEqual(tokens[:2], ["zh_bu4", "zh_yao4"])  # 不 bu2 is not in the phone set
        self.assertIn("zh_shei2", tokens)
        self.assertEqual(tokens[6:9], ["en_W-OW1", "en_OW1", "en_OW1"])
        self.assertEqual(tokens[-2], "zh_nu:3")
        self.assertEqual(len(lines), 3)

    def test_other_english_words_are_named(self):
        with self.assertRaisesRegex(ValueError, "hello, world"):
            self.singing.syllables("hello world 你好")

    def notes(self, *words):
        out, t = [], 0.0
        for index, count in enumerate(words, 1):
            for _ in range(count):
                out.append({"pitch": 60, "start": t, "end": t + 0.4, "word_index": index})
                t += 0.4
        return out

    def test_syllables_land_on_words(self):
        lines = [[("一", "zh_yi1"), ("二", "zh_er4")]]
        placed = self.singing.align(self.notes(1, 2), lines)
        self.assertEqual([(p[3], p[4]) for p in placed], [("zh_yi1", 2), ("zh_er4", 2), ("zh_er4", 3)])
        # More syllables than words: the longest note is split so every syllable is sung.
        three = [[("一", "zh_yi1"), ("二", "zh_er4"), ("三", "zh_san1")]]
        placed = self.singing.align(self.notes(2), three)
        self.assertEqual([p[3] for p in placed], ["zh_yi1", "zh_er4", "zh_san1"])
        # Fewer: the extra word holds the previous syllable.
        placed = self.singing.align(self.notes(1, 1, 1), lines)
        self.assertEqual([p[4] for p in placed], [2, 2, 3])

    def test_segments_cover_the_song_timeline(self):
        lines = [[("一", "zh_yi1"), ("二", "zh_er4")]]
        notes = self.notes(1, 1) + [{"pitch": 62, "start": 20.0, "end": 20.5, "word_index": 3}]
        placed = self.singing.align(notes, [[("一", "zh_yi1"), ("二", "zh_er4"), ("三", "zh_san1")]])
        segments = self.singing.segments(placed, 30.0)
        self.assertEqual(len(segments), 2)
        for segment in segments:
            durations = [float(d) for d in segment["duration"].split()]
            self.assertEqual(len(durations), len(segment["phoneme"].split()))
            self.assertAlmostEqual(sum(durations), (segment["time"][1] - segment["time"][0]) / 1000, places=2)
            self.assertTrue(all(d >= 0.02 for d in durations))
        self.assertEqual(segments[0]["phoneme"].split()[0], "<SP>")
        self.assertLess(segments[0]["time"][1], segments[1]["time"][0] + 1)

    def test_short_notes_are_folded_into_neighbours(self):
        tokens, pitches, types, durations = self.singing._settle(
            ["<SP>", "zh_a1", "zh_a1", "zh_b1"], [0, 60, 62, 64], [1, 2, 3, 2], [0.1, 0.01, 0.3, 0.2]
        )
        self.assertEqual(tokens, ["<SP>", "zh_a1", "zh_b1"])
        self.assertAlmostEqual(sum(durations), 0.61)
        self.assertTrue(all(d >= 0.04 for d in durations))

    def test_reference_is_a_sung_segment_starting_at_zero(self):
        lines = [[("一", "zh_yi1"), ("二", "zh_er4")]]
        notes = [{"pitch": 60, "start": 10 + i * 0.5, "end": 10.4 + i * 0.5, "word_index": i + 1} for i in range(16)]
        segments = self.singing.segments(self.singing.align(notes, lines), 40.0)
        prompt, start, end = self.singing.reference(segments)
        self.assertEqual(prompt["time"][0], 0)
        self.assertAlmostEqual(prompt["time"][1] / 1000, end - start, places=2)
        self.assertGreater(start, 9)


class ProgressTest(unittest.TestCase):
    def test_the_count_says_its_unit_and_when_it_last_moved(self):
        from unittest import mock
        from acemusic import progress

        with TemporaryDirectory() as folder:
            clock = iter(range(100, 200))
            with mock.patch.object(progress.time, "time", lambda: next(clock)):
                tracked = progress.Progress(Path(folder) / "p.json", "svs", [("notes", 1)])
                tracked.step("notes")
                tracked.chunks(0, 4, "transcribe", "phase")
                moved = tracked.advanced
                # The watcher asks twice a second; an unchanged count is not progress.
                tracked.chunks(0, 4, "transcribe", "phase")
                tracked.chunks(0, 4, "transcribe", "phase")
                self.assertEqual(tracked.advanced, moved)
                snapshot = tracked.snapshot()
                self.assertEqual(snapshot["unit"], "phase")
                self.assertGreater(snapshot["updated"], snapshot["advanced"])
                tracked.chunks(1, 4, "transcribe", "phase")
                self.assertGreater(tracked.advanced, moved)
                tracked.chunks(2, 30, "sing")
                self.assertEqual(tracked.snapshot()["unit"], "chunk")

    def test_rosvot_counts_phases_and_other_models_count_chunks(self):
        from acemusic.backend import audiocpp

        self.assertIn("rosvot", audiocpp.PHASED)
        for family in ("htdemucs", "deformer", "muscriptor", "seed_vc", "soulx_singer", "qwen3_asr"):
            self.assertNotIn(family, audiocpp.PHASED)

    def test_steps_share_the_bar_and_the_file_goes_when_the_task_ends(self):
        import json
        from acemusic import progress

        with TemporaryDirectory() as folder:
            path = Path(folder) / progress.FILE
            with progress.track(folder, "midi", [("transcribe", 9), ("filter", 1)]) as tracked:
                self.assertIs(progress.current(), tracked)
                tracked.step("transcribe")
                self.assertIsNone(json.loads(path.read_text())["fraction"], "no count yet: no percentage")
                tracked.chunks(3, 6, "transcribe")
                snap = json.loads(path.read_text())
                self.assertEqual((snap["done"], snap["total"], snap["fraction"]), (3, 6, 0.45))
                tracked.step("filter")
                self.assertEqual(json.loads(path.read_text())["fraction"], 0.9)
                tracked.chunks(5, 5)
                self.assertEqual(json.loads(path.read_text())["fraction"], 1.0)
            self.assertFalse(path.exists())
            self.assertIsNone(progress.current())

    def test_pieces_and_a_leading_stage_never_move_the_bar_back(self):
        from acemusic import progress

        with TemporaryDirectory() as folder, progress.track(folder, "asr", [("lyrics", 1)]) as tracked:
            tracked.step("lyrics", lead=("vad", 0.1))
            tracked.chunks(50, 50, "vad")
            self.assertAlmostEqual(tracked.fraction(), 0.1)
            tracked.chunks(0, 8, "transcribe")
            self.assertAlmostEqual(tracked.fraction(), 0.1)
            tracked.chunks(4, 8, "transcribe")
            self.assertAlmostEqual(tracked.fraction(), 0.55)
            tracked.step("lyrics")
            tracked.pieces(1, 2)
            self.assertAlmostEqual(tracked.fraction(), 0.5, msg="a later piece counts the earlier ones")
            tracked.chunks(2, 4)
            self.assertAlmostEqual(tracked.fraction(), 0.75)

    def test_the_server_counter_reaches_the_task(self):
        from acemusic import progress

        replies = iter([{"data": [{"model": "output", "stage": "separate", "done": 2, "total": 6}]}])

        class Server:
            @contextmanager
            def request(self, route):
                assert route == "/v1/tasks/progress"
                try:
                    body = json.dumps(next(replies)).encode()
                except StopIteration:
                    raise RuntimeError("audio.cpp HTTP 404: no route")
                yield BytesIO(body)

        with TemporaryDirectory() as folder, progress.track(folder, "sep", [("separate", 1)]) as tracked:
            tracked.step("separate")
            watcher = audiocpp.Watcher(Server(), tracked, every=0.01)
            watcher.start()
            watcher.join(timeout=2)
            self.assertFalse(watcher.is_alive(), "a 404 stops the watcher")
            self.assertEqual((tracked.done, tracked.total, tracked.stage), (2, 6, "separate"))
