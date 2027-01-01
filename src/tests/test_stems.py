"""Stem separation through audio.cpp, stored stems and section markers. No models."""

import base64
from contextlib import nullcontext
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

import numpy as np
import soundfile as sf

from acemusic import stems
from acemusic.backend import audiocpp as cpp
from acemusic.engine import timed_notes


def wave(data, rate=44100):
    stream = BytesIO()
    sf.write(stream, data, rate, format="WAV", subtype="PCM_16")
    return base64.b64encode(stream.getvalue()).decode("ascii")


class SeparationTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / "audio.cpp").mkdir()
        (self.root / "audio.cpp" / "split.gguf").touch()

    def write_recipe(self, **extra):
        config = dict(family="htdemucs", kind="sep", path="split.gguf", backend="cpu", **extra)
        (self.root / "audio.cpp" / "split.json").write_text(json.dumps(config))

    def run_separation(self, outputs, audio):
        config = cpp.recipe(self.root, "split", {cpp.SEPARATION})
        reply = json.dumps({"named_audio_outputs": outputs}).encode()
        server = Mock(**{"give_way.return_value": False})
        server.request.return_value = nullcontext(BytesIO(reply))
        started = Mock()
        with patch.object(cpp, "Server", return_value=server) as make:
            result = cpp.separate(config, "/bin/server", audio, self.root, started)
        make.assert_called_once_with(config, "/bin/server")
        started.assert_called_once_with(server)
        server.close.assert_called_once()
        route, body = server.request.call_args.args
        self.assertEqual(route, "/v1/tasks/run")
        self.assertEqual(body["model"], "output")
        self.assertFalse(Path(body["request"]["audio"]).exists(), "the mix handed to the server is removed")
        return result

    def test_separation_recipes_default_to_44k_and_never_count_as_generation(self):
        self.write_recipe()
        self.assertEqual(cpp.recipe(self.root, "split", {cpp.SEPARATION})["sample_rate"], 44100)
        with self.assertRaisesRegex(ValueError, "music, tts or sfx"):
            cpp.recipe(self.root, "split")
        self.write_recipe(sample_rate=100)
        with self.assertRaisesRegex(ValueError, "sample rate"):
            cpp.recipe(self.root, "split", {cpp.SEPARATION})

    def test_named_stems_return_at_48k_with_the_input_length(self):
        self.write_recipe()
        audio = np.zeros((48000, 2), dtype="float32")
        tone = 0.25 * np.sin(np.arange(44100) * (2 * np.pi * 220 / 44100)).astype("float32")
        result = self.run_separation(
            [
                {"id": "Vocals", "audio": wave(np.stack([tone, tone], 1))},
                # A short stem is padded with silence to the song's length.
                {"id": "drums", "audio": wave(np.stack([tone, tone], 1)[:22050])},
            ],
            audio,
        )
        self.assertEqual(list(result), ["vocals", "drums"])
        for pcm in result.values():
            self.assertEqual(pcm.shape, (48000, 2))
            self.assertEqual(pcm.dtype, np.float32)
        self.assertGreater(np.abs(result["vocals"][-100:]).max(), 0.1)
        self.assertEqual(np.abs(result["drums"][-100:]).max(), 0)

    def test_stem_names_cannot_name_files(self):
        self.write_recipe()
        audio = np.zeros((4800, 2), dtype="float32")
        silent = wave(np.zeros((4410, 2), dtype="float32"))
        for name in ("../mix", "a/b", "", ".hidden", "x" * 40):
            with self.assertRaises(ValueError):
                self.run_separation([{"id": name, "audio": silent}], audio)
        with self.assertRaisesRegex(ValueError, "repeated"):
            self.run_separation([{"id": "bass", "audio": silent}, {"id": "Bass", "audio": silent}], audio)
        with self.assertRaisesRegex(RuntimeError, "no stems"):
            self.run_separation([], audio)


class SectionAnalysisTest(unittest.TestCase):
    @staticmethod
    def dense_novelty(data, half):
        # Reference: the original 2-D checkerboard on the full cosine matrix.
        unit = data / (np.linalg.norm(data, axis=1, keepdims=True) + 1e-9)
        padded = np.pad(unit @ unit.T, half, mode="edge")
        width = 2 * half
        taper = np.exp(-0.5 * np.linspace(-2, 2, width) ** 2)
        kernel = np.outer(taper, taper) * np.kron([[1, -1], [-1, 1]], np.ones((half, half)))
        return np.maximum([(padded[i : i + width, i : i + width] * kernel).sum() for i in range(len(data))], 0)

    def test_novelty_matches_dense_checkerboard(self):
        rng = np.random.default_rng(31)
        for length, half in [(8, 0), (1, 1), (9, 16), (129, 4), (513, 16)]:
            with self.subTest(length=length, half=half):
                data = rng.standard_normal((length, 44), dtype=np.float32)
                data[::7] = 0
                curve = stems.novelty(data, half)
                self.assertEqual(curve.shape, (length,))
                np.testing.assert_allclose(curve, self.dense_novelty(data, half), rtol=2e-6, atol=2e-6)


    def test_section_markers_match_dense_reference(self):
        # Repeated material, a silent passage and changes off the bar grid.
        rng = np.random.default_rng(83)
        a, b = rng.standard_normal((2, 44), dtype=np.float32)
        data = np.repeat([a, b, np.zeros_like(a), a, b], [81, 90, 47, 83, 91], axis=0)
        with patch.object(stems, "features", return_value=data):
            for bpm in (None, 113):
                audio = range(len(data) * 12000)
                with patch.object(stems, "novelty", self.dense_novelty):
                    expected = stems.sections(audio, bpm=bpm)
                self.assertGreater(len(expected), 2)
                self.assertEqual(stems.sections(audio, bpm=bpm), expected)


    def test_feature_batches_preserve_frame_positions(self):
        rng = np.random.default_rng(12)
        rate = 16000  # Overlapping frames, with a partial final batch.
        stereo = rng.standard_normal((8192 + 258 * 4000 + 33, 2), dtype=np.float32)
        mono = stereo.mean(axis=1)
        actual = stems.features(stereo, rate)
        self.assertEqual(actual.shape, (259, 44))
        np.testing.assert_array_equal(actual, stems.features(mono, rate))
        np.testing.assert_array_equal(actual, stems.features(stereo[:-33], rate))
        self.assertEqual(stems.features(stereo[:8191], rate).shape, (0, 44))


    def test_downmix_matches_float32_mean_on_strided_inputs(self):
        rng = np.random.default_rng(74)
        for channels in (1, 2, 3):
            audio = rng.integers(-32768, 32768, size=(120000, channels), dtype=np.int16)[::-1]
            mono = audio.astype(np.float32).mean(axis=1)
            np.testing.assert_array_equal(stems.features(audio), stems.features(mono))


    def test_peak_spacing_includes_exact_gap_and_rejects_neighbours(self):
        data = np.zeros((256, 44), dtype=np.float32)
        curve = np.zeros(len(data))
        curve[[31, 32, 63, 64, 96, 224, 225]] = [10, 9, 8, 7, 6, 5, 11]
        with patch.object(stems, "features", return_value=data), patch.object(stems, "novelty", return_value=curve):
            markers = stems.sections(range(64 * 48000))
        self.assertEqual([round(marker["start"]) for marker in markers], [0, 8, 16, 24, 56])


    def test_novelty_workspace_stays_below_one_dense_matrix(self):
        import tracemalloc

        if tracemalloc.is_tracing():
            self.skipTest("an external profiler owns tracemalloc")
        data = np.ones((2048, 44), dtype=np.float32)
        tracemalloc.start()
        try:
            stems.novelty(data, 16)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(peak, len(data) ** 2 * data.itemsize)


    def test_section_length_cutoff_respects_the_last_complete_frame(self):
        # At 48 kHz the 128th frame ends before the 32-second mark.
        end = 127 * 12000 + 8192
        audio = np.zeros(end, dtype=np.float32)
        with patch.object(stems, "novelty", wraps=stems.novelty) as score:
            self.assertEqual(stems.sections(audio[:0]), [])
            self.assertEqual(stems.sections(audio[:-1]), [{"start": 0.0, "label": "A"}])
            score.assert_not_called()
            stems.sections(audio)
            score.assert_called_once()


    def test_distinct_section_labels_saturate_at_z(self):
        # Orthogonal profiles cannot match one another. Repeat the first one
        # after exhausting the alphabet to check reuse still takes priority.
        profiles = np.eye(44, dtype=np.float32)[[*range(27), 0]]
        data = np.repeat(profiles, 32, axis=0)
        curve = np.zeros(len(data))
        curve[32::32] = 1
        with patch.object(stems, "features", return_value=data), patch.object(stems, "novelty", return_value=curve):
            markers = stems.sections(range(len(data) * 12000))
        self.assertEqual("".join(row["label"] for row in markers), stems.LETTERS + "ZA")


class StoredStemsTest(unittest.TestCase):
    def test_loud_stems_share_one_scale_and_read_back_at_the_song_level(self):
        t = np.arange(48000) / 48000
        loud = np.stack([1.2 * np.sin(2 * np.pi * 220 * t)] * 2, 1).astype("float32")
        quiet = np.stack([0.3 * np.sin(2 * np.pi * 330 * t)] * 2, 1).astype("float32")
        with TemporaryDirectory() as folder:
            written, scale = stems.write({"drums": loud, "bass": quiet}, Path(folder))
            self.assertAlmostEqual(scale, 0.999 / 1.2, places=4)
            self.assertEqual([item["file"] for item in written], ["drums.opus", "bass.opus"])
            self.assertEqual((Path(folder) / "drums.opus").read_bytes()[:4], b"OggS")
            restored = [stems.read(Path(folder) / item["file"], scale, len(loud)) for item in written]
        for original, back in zip((loud, quiet), restored):
            self.assertEqual(back.shape, original.shape)
            middle = slice(4800, -4800)
            level = 20 * np.log10(np.sqrt(np.mean(back[middle] ** 2)) / np.sqrt(np.mean(original[middle] ** 2)))
            self.assertLess(abs(level), 0.1)
            # A lossy codec, so compare the waveform loosely: 192 kbps keeps a pure tone well above 30 dB.
            error = np.mean((back[middle] - original[middle]) ** 2)
            self.assertGreater(10 * np.log10(np.mean(original[middle] ** 2) / error), 30)

    def test_quiet_stems_are_stored_as_they_are(self):
        with TemporaryDirectory() as folder:
            _, scale = stems.write({"other": np.full((480, 2), 0.5, dtype="float32")}, Path(folder))
        self.assertEqual(scale, 1)

    def test_sections_find_a_change_of_material(self):
        rate = 48000
        rng = np.random.default_rng(3)

        def part(seconds, low):
            t = np.arange(int(seconds * rate)) / rate
            tone = np.sin(2 * np.pi * (110 if low else 1760) * t)
            return (0.4 * tone + 0.02 * rng.standard_normal(t.size)).astype("float32")

        mono = np.concatenate([part(16, True), part(16, False), part(16, True), part(16, False)])
        result = stems.sections(np.stack([mono, mono], 1), rate)
        starts = [round(item["start"]) for item in result]
        self.assertEqual(starts[0], 0)
        for expected in (16, 32, 48):
            self.assertTrue(any(abs(start - expected) <= 1 for start in starts), (expected, starts))
        labels = [item["label"] for item in result]
        self.assertEqual(labels[0], labels[2])
        self.assertNotEqual(labels[0], labels[1])

    def test_timed_notes_skip_malformed_lines(self):
        with TemporaryDirectory() as folder:
            path = Path(folder) / "melody_full.lab"
            path.write_text("0.5 1.0 60\nbad line\n2.0 1.0 62\n1.0 1.5 200\n1.5 2.25 64.0\n")
            self.assertEqual(timed_notes(path), [[0.5, 1.0, 60], [1.5, 2.25, 64]])
            self.assertEqual(timed_notes(Path(folder) / "missing.lab"), [])


if __name__ == "__main__":
    unittest.main()


class StudioVersionTest(unittest.TestCase):
    def test_a_saved_studio_version_opens_after_a_restart(self):
        from acemusic.engine import Executor

        with TemporaryDirectory() as directory:
            engine = object.__new__(Executor)
            engine.root = Path(directory)
            (engine.root / "a").mkdir()
            np.zeros((10, 2), dtype=np.float32).tofile(engine.root / "a" / "audio.f32")
            # The version keeps the generated song's options, which name no upload and no checkpoint.
            song = dict(id="a", attempt="", options={"model": "flash"}, checkpoint=None, samples=10)
            self.assertEqual(engine.handle("validate", song), {"missing": True})
            self.assertEqual(engine.handle("validate", dict(song, audio_only=True)), {"missing": False})
            with self.assertRaises(ValueError):
                engine.handle("validate", dict(song, audio_only=True, samples=11))
