"""Studio mixdown through the model executor, with local PCM and encoded stems."""

import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf

from acemusic import stems
from acemusic.engine import Executor


class MixdownTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.engine = object.__new__(Executor)
        self.engine.root = self.root
        self.song = self.root / "song"
        self.song.mkdir()
        self.target = self.root / "version"
        self.target.mkdir()
        self.result = self.target / "audio.f32"
        self.rng = np.random.default_rng(42)

    def mix(self, tracks, length):
        return self.engine.media("mixdown", {"id": "song", "target": "version", "samples": length, "tracks": tracks})

    def check_mix(self, tracks, length):
        # Reference the previous whole-track implementation, including float32 rounding.
        expected = np.zeros((length, 2), dtype=np.float32)
        for part in tracks:
            audio = self.engine.track_audio(self.song, part["source"], length)
            expected += audio * np.float32(part["volume"])
        peak = round(float(np.abs(expected).max()), 4) if length else 0.0
        self.assertEqual(self.mix(tracks, length), {"samples": length, "peak": peak})
        self.assertEqual(self.result.read_bytes(), expected.astype("<f4").tobytes())

    def test_mono_padding_stereo_trimming_and_extra_channels(self):
        tracks = []
        for channels, length in [(1, 33000), (2, 250000), (4, 192001)]:
            path = self.song / f"{channels}.wav"
            sf.write(path, self.rng.uniform(-1, 1, (length, channels)), stems.RATE, subtype="FLOAT")
            tracks.append({"source": {"file": f"song/{path.name}", "scale": 0.6}, "volume": 0.81})
        self.check_mix(tracks, 220000)

    def test_empty_version(self):
        (self.song / "audio.f32").touch()
        self.check_mix([{"source": {"song": True}, "volume": 1}], 0)

    def test_late_read_failure_keeps_previous_output(self):
        class Broken:
            samplerate = stems.RATE
            channels = 2
            calls = 0

            def read(self, *, out):
                self.calls += 1
                if self.calls == 2:
                    raise OSError("interrupted decoder")
                out.fill(0)
                return out

        self.result.write_bytes(b"previous")
        with self.assertRaisesRegex(OSError, "interrupted"):
            stems.write_mix([(Broken(), 1, 1)], 48000 * 9, self.result)
        self.assertEqual(self.result.read_bytes(), b"previous")
        self.assertEqual(list(self.target.iterdir()), [self.result])

    def test_reject_bad_rate_and_outside_library_before_writing(self):
        sf.write(self.song / "bad.wav", np.zeros(16), 44100)
        for path, message in [("song/bad.wav", "48 kHz"), ("../outside.opus", "outside the library")]:
            with self.subTest(path=path), self.assertRaisesRegex(ValueError, message):
                self.mix([{"source": {"file": path}, "volume": 1}], 16)
            self.assertFalse(self.result.exists())

    def test_raw_mix_uses_only_committed_prefix(self):
        pcm = self.rng.uniform(-1, 1, (240100, 2)).astype("<f4")
        pcm[192001] = [-3, 0]
        pcm.tofile(self.song / "audio.f32")
        tracks = [{"source": {"song": True}, "volume": 0.5}]
        self.check_mix(tracks, 192002)
        with self.assertRaises(ValueError):
            self.mix(tracks, len(pcm) + 1)

    def test_maximum_track_count_reuses_one_source_at_different_volumes(self):
        pcm = self.rng.standard_normal((192013, 2), dtype=np.float32)
        sf.write(self.song / "stem.wav", pcm, stems.RATE, subtype="FLOAT")
        tracks = [
            {"source": {"file": "song/stem.wav", "scale": 0.85}, "volume": index / 16}
            for index in range(32)
        ]
        self.check_mix(tracks, len(pcm))

    def test_short_stem_does_not_leak_scratch_into_later_blocks(self):
        n = 48000 * 9
        pcm = self.rng.standard_normal((n, 2), dtype=np.float32)
        pcm.astype("<f4").tofile(self.song / "audio.f32")
        sf.write(self.song / "short.wav", pcm[:33, 0], stems.RATE, subtype="FLOAT")
        self.check_mix([
            {"source": {"song": True}, "volume": 1},
            {"source": {"file": "song/short.wav"}, "volume": 0.6},
        ], n)

    def test_memory_does_not_include_an_entire_mix(self):
        import tracemalloc

        if tracemalloc.is_tracing():
            self.skipTest("external profiler owns tracemalloc")
        samples = stems.RATE * 30
        with (self.song / "audio.f32").open("wb") as recording:
            recording.truncate(samples * 8)
        tracemalloc.start()
        try:
            self.mix([{"source": {"song": True}, "volume": 0.7}], samples)
            peak = tracemalloc.get_traced_memory()[1]
        finally:
            tracemalloc.stop()
        self.assertLess(peak, samples * 8)

    def test_mid_mix_raw_truncation_is_not_stem_padding(self):
        class Truncated:
            samplerate = stems.RATE
            channels = 2
            format = "RAW"

            def read(self, *, out):
                return out[:0]

        with self.assertRaisesRegex(ValueError, "Recording ended"):
            stems.write_mix([(Truncated(), 1, 1)], 10, self.result)
        self.assertFalse(self.result.exists())

    def test_original_mix_and_scaled_opus_in_request_order(self):
        n = 48000 * 5 + 37
        pcm = self.rng.uniform(-1.5, 1.5, (n, 2)).astype("<f4")
        pcm.tofile(self.song / "audio.f32")
        _, scale = stems.write({"first": pcm, "second": pcm[::-1]}, self.song)
        self.check_mix([
            {"source": {"file": "song/first.opus", "scale": scale}, "volume": 0.37},
            {"source": {"song": True}, "volume": 2},
            {"source": {"file": "song/second.opus", "scale": scale}, "volume": 1.2},
        ], n)
