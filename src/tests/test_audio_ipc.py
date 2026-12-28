"""Tests for fused audio RPC, POSIX shared-memory IPC, and polling-free Controls.hold."""

from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from time import perf_counter
import unittest
from unittest.mock import patch

import numpy as np

from acemusic.backend.audio import audio_handler, serve_requests
from acemusic.backend.audio_ipc import ShmBufferPool, ShmWorkerClient, fused_supported, shm_supported
from acemusic.lm.stages import Controls
from acemusic.options import validate_options
from acemusic.pipeline import Pipeline
from acemusic.session import Session
from acemusic.timeline import SAMPLES_PER_FRAME


class _FakeDiT:
    def __init__(self, *, accept_seed=False, accept_skip_sync=False, latent_dim=128):
        self.latent_dim = latent_dim
        self.prepared = []
        self.skip_sync_seen = []
        if accept_seed:
            self.prepare_condition = self._prepare_with_seed
        else:
            self.prepare_condition = self._prepare_plain
        if accept_skip_sync:
            self.generate = self._generate_with_skip_sync
        else:
            self.generate = self._generate_plain

    def _prepare_plain(self, condition):
        self.prepared.append((condition, None))
        return {"seconds": 0.01, "cache_hits": {"prompt": False, "lyric": False}}

    def _prepare_with_seed(self, condition, *, seed=None):
        self.prepared.append((condition, seed))
        return {"seconds": 0.01, "cache_hits": {"prompt": False, "lyric": False}}

    def _make_latent(self, tokens, reference, seed, redo):
        frames = len(tokens)
        base = np.arange(frames * self.latent_dim, dtype=np.float32).reshape(frames, self.latent_dim)
        scale = float((seed % 17) + 1) + 0.01 * float(redo)
        latent = base * 1e-3 + scale
        locked = max(0, len(reference) - redo)
        if locked:
            latent[:locked] = reference[:locked]
        return latent

    def _generate_plain(self, music_tokens, condition, reference, *, seed, redo, steps, scale, sampler, full_context):
        latent = self._make_latent(music_tokens, reference, seed, redo)
        return latent, {"frames": len(music_tokens), "steps": steps, "sampler": sampler, "seconds": 0.02}

    def _generate_with_skip_sync(
        self,
        music_tokens,
        condition,
        reference,
        *,
        seed,
        redo,
        steps,
        scale,
        sampler,
        full_context,
        skip_final_sync=False,
    ):
        self.skip_sync_seen.append(skip_final_sync)
        return self._generate_plain(
            music_tokens,
            condition,
            reference,
            seed=seed,
            redo=redo,
            steps=steps,
            scale=scale,
            sampler=sampler,
            full_context=full_context,
        )


class _FakeDecoder:
    def __init__(self, piece_frames=16):
        self.piece_frames = piece_frames

    def _render(self, latent, start_sample):
        frames = len(latent)
        total = frames * SAMPLES_PER_FRAME
        # Deterministic stereo float32 signal derived from latent rows.
        per_frame = np.repeat(latent[:, :2], SAMPLES_PER_FRAME, axis=0).astype(np.float32)
        return per_frame[start_sample:total]

    def iter_pcm(self, latent, *, start_sample=0):
        full = self._render(latent, start_sample)
        chunk = self.piece_frames * SAMPLES_PER_FRAME
        for offset in range(0, len(full), chunk):
            yield full[offset : offset + chunk]

    def decode(self, latent, *, start_sample=0):
        return self._render(latent, start_sample)


class _InProcessAudioWorker:
    """In-process Worker stand-in backed directly by ``audio_handler``."""

    def __init__(self, handler, *, fused=True, shm=False):
        self.handler = handler
        self.ready = {"ready": "audio", "backend": "fixture", "fused_audio": fused, "shm_ipc": shm}
        self.calls = []
        self.sent = []
        self.closed = False

    def wait_ready(self):
        return self.ready

    def send(self, request):
        self.sent.append(dict(request))
        self._last = self.handler(dict(request))

    def receive(self):
        return self._last

    def call(self, request):
        self.calls.append(dict(request))
        return self.handler(dict(request))

    def close(self):
        self.closed = True
        close = getattr(self.handler, "close", None)
        if close is not None:
            close()


def _make_session(root: Path, *, tokens=1600, seed=42, streaming=True):
    session = Session(
        root,
        validate_options({"caption": "piano", "fixed_window": True, "seed": seed, "streaming": streaming}),
    )
    session.state = {
        "stage": "music",
        "music_tokens": list(range(tokens)),
        "ids": [2000 + i for i in range(tokens)],
        "music_id_range": [2000, 34767],
        "condition": {"caption": "piano"},
    }
    return session


class AudioIpcModeTests(unittest.TestCase):
    def test_env_modes_control_fused_and_shm_flags(self):
        for value, expect_fused, expect_shm_posix in (
            ("", True, True),
            ("auto", True, True),
            ("fused", True, False),
            ("file", False, False),
            ("0", False, False),
            ("off", False, False),
        ):
            with self.subTest(value=value), patch.dict(os.environ, {"ACEMUSIC_AUDIO_IPC": value}):
                self.assertEqual(fused_supported(), expect_fused)
                with patch("acemusic.backend.audio_ipc.os.name", "posix"):
                    self.assertEqual(shm_supported(), expect_shm_posix)
                with patch("acemusic.backend.audio_ipc.os.name", "nt"):
                    self.assertFalse(shm_supported())

    def test_shm_pool_degrades_gracefully_when_allocation_fails(self):
        with patch("acemusic.backend.audio_ipc.shared_memory.SharedMemory", side_effect=OSError("no /dev/shm")):
            pool = ShmBufferPool()
            self.assertIsNone(pool.slot_spec("pcm"))
            self.assertIsNone(pool.write("ref", np.ones((4, 64), dtype=np.float32)))
            pool.close()

    def test_shm_pool_roundtrip_and_bounds_fallback(self):
        pool = ShmBufferPool(slot_bytes={"ref": 256, "lat": 256, "pcm": 512})
        client = ShmWorkerClient()
        try:
            arr = np.arange(16, dtype=np.float32).reshape(4, 4)
            spec = pool.write("ref", arr)
            if spec is None:
                self.skipTest("SharedMemory allocation unavailable in this environment")
            got = client.read(spec)
            np.testing.assert_array_equal(got, arr)

            # Empty array round-trip succeeds without touching buffer views.
            empty = np.empty((0, 64), dtype=np.float32)
            empty_spec = pool.write("ref", empty)
            self.assertEqual(client.read(empty_spec).shape, (0, 64))

            # Oversized array returns None cleanly so callers fall back to .npy.
            big = np.zeros((100, 64), dtype=np.float32)
            self.assertIsNone(pool.write("ref", big))
            out_spec = pool.slot_spec("pcm")
            self.assertIsNone(client.write(out_spec, big))

            # Fits inside pcm slot -> returns shape and pool.read copies it cleanly.
            small_pcm = np.arange(32, dtype=np.float32).reshape(16, 2)
            shape = client.write(out_spec, small_pcm)
            self.assertEqual(shape, [16, 2])
            np.testing.assert_array_equal(pool.read("pcm", shape), small_pcm)
        finally:
            client.close()
            pool.close()


class FusedAudioPipelineTests(unittest.TestCase):
    def _run_streaming(self, mode: str, *, tokens=1600, seed=42, slot_bytes=None):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"ACEMUSIC_AUDIO_IPC": mode}):
            root = Path(folder)
            dit = _FakeDiT(accept_seed=True, accept_skip_sync=True)
            decoder = _FakeDecoder()
            measured_calls = []
            handler = audio_handler(
                dit,
                decoder,
                backend="fixture",
                to_array=lambda x: x,
                to_numpy=lambda x: np.asarray(x, dtype=np.float32),
                measure=lambda: (measured_calls.append(1) or {"mem_mib": len(measured_calls)}),
            )
            worker = _InProcessAudioWorker(handler, fused=fused_supported(), shm=shm_supported())
            pipeline = Pipeline({}, root / "logs")
            pipeline.workers["dit"] = pipeline.workers["decoder"] = worker
            if slot_bytes is not None and shm_supported():
                pipeline._shm_pool = ShmBufferPool(slot_bytes=slot_bytes)
            try:
                session = _make_session(root, tokens=tokens, seed=seed, streaming=True)
                pipeline.render_ready(session, closed=True)
                pcm_bytes = session.pcm.read_bytes()
                latent = session.timeline.latent.copy()
                first_lat = session.timeline.first_packet_latent.copy()
                npy_files = sorted(p.name for p in session.directory.glob("*.npy"))
                dit_events = [e for e in session.events if e["event"] == "dit"]
                dec_events = [e for e in session.events if e["event"] == "decoder"]
                return pcm_bytes, latent, first_lat, npy_files, worker.calls, dit_events, dec_events, dit.skip_sync_seen
            finally:
                pipeline.close()

    def test_fused_streaming_matches_classic_file_protocol_bit_for_bit(self):
        ref_pcm, ref_lat, ref_fp, ref_npys, ref_calls, ref_dit, ref_dec, _ = self._run_streaming("file")
        self.assertTrue(ref_npys)

        for mode in ("fused", "auto"):
            with self.subTest(mode=mode):
                pcm, lat, fp, npys, calls, dit_ev, dec_ev, skip_sync = self._run_streaming(mode)
                self.assertEqual(pcm, ref_pcm)
                np.testing.assert_array_equal(lat, ref_lat)
                np.testing.assert_array_equal(fp, ref_fp)
                # Fewer RPCs: W0 is 2 calls (fused_first_piece + cached full decode), W1..N are 1 call each.
                self.assertLess(len(calls), len(ref_calls))
                self.assertTrue(all(skip_sync))
                # Event schemas remain free of internal shm_shape transport fields.
                self.assertEqual(len(dit_ev), len(ref_dit))
                self.assertEqual(len(dec_ev), len(ref_dec))
                for ev in (*dit_ev, *dec_ev):
                    self.assertNotIn("pcm_shape", ev)
                    self.assertNotIn("lat_shape", ev)
                    self.assertIn("mem_mib", ev)
                if mode == "auto" and os.name == "posix":
                    self.assertEqual(npys, [])

    def test_oversized_buffers_fall_back_to_npy_cleanly(self):
        ref_pcm, ref_lat, ref_fp, *_ = self._run_streaming("file")
        pcm, lat, fp, npys, *_ = self._run_streaming("auto", slot_bytes={"ref": 64, "lat": 64, "pcm": 64})
        self.assertEqual(pcm, ref_pcm)
        np.testing.assert_array_equal(lat, ref_lat)
        np.testing.assert_array_equal(fp, ref_fp)
        self.assertTrue(npys)

    def test_fused_whole_song_matches_classic_file_protocol(self):
        results = {}
        for mode in ("file", "auto"):
            with TemporaryDirectory() as folder, patch.dict(os.environ, {"ACEMUSIC_AUDIO_IPC": mode}):
                root = Path(folder)
                handler = audio_handler(
                    _FakeDiT(),
                    _FakeDecoder(),
                    backend="fixture",
                    to_array=lambda x: x,
                    to_numpy=lambda x: np.asarray(x, dtype=np.float32),
                )
                worker = _InProcessAudioWorker(handler, fused=fused_supported(), shm=shm_supported())
                pipeline = Pipeline({}, root / "logs")
                pipeline.workers["dit"] = pipeline.workers["decoder"] = worker
                try:
                    session = _make_session(root, tokens=120, seed=7, streaming=False)
                    pipeline.render_ready(session, closed=True)
                    results[mode] = (session.pcm.read_bytes(), session.timeline.latent.copy(), len(worker.calls))
                finally:
                    pipeline.close()
        self.assertEqual(results["auto"][0], results["file"][0])
        np.testing.assert_array_equal(results["auto"][1], results["file"][1])
        self.assertEqual(results["auto"][2], 1)
        self.assertEqual(results["file"][2], 2)

    def test_concurrent_sessions_isolate_shm_and_cached_latents(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"ACEMUSIC_AUDIO_IPC": "auto"}):
            root = Path(folder)
            handler = audio_handler(
                _FakeDiT(),
                _FakeDecoder(),
                backend="fixture",
                to_array=lambda x: x,
                to_numpy=lambda x: np.asarray(x, dtype=np.float32),
            )
            worker = _InProcessAudioWorker(handler, fused=True, shm=shm_supported())
            pipeline = Pipeline({}, root / "logs")
            pipeline.workers["dit"] = pipeline.workers["decoder"] = worker
            try:
                sessions = [_make_session(root, tokens=1600, seed=10 + i, streaming=True) for i in range(3)]
                errors = []

                def run_one(sess):
                    try:
                        pipeline.render_ready(sess, closed=True)
                    except Exception as exc:
                        errors.append(exc)

                threads = [Thread(target=run_one, args=(s,)) for s in sessions]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10)
                self.assertEqual(errors, [])
                for i, sess in enumerate(sessions):
                    ref_pcm, ref_lat, *_ = self._run_streaming("file", tokens=1600, seed=10 + i)
                    self.assertEqual(sess.pcm.read_bytes(), ref_pcm)
                    np.testing.assert_array_equal(sess.timeline.latent, ref_lat)
            finally:
                pipeline.close()

    def test_cancel_after_first_packet_drops_cached_latent(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {"ACEMUSIC_AUDIO_IPC": "auto"}):
            root = Path(folder)
            handler = audio_handler(
                _FakeDiT(),
                _FakeDecoder(),
                backend="fixture",
                to_array=lambda x: x,
                to_numpy=lambda x: np.asarray(x, dtype=np.float32),
            )
            worker = _InProcessAudioWorker(handler, fused=True, shm=shm_supported())
            pipeline = Pipeline({}, root / "logs")
            pipeline.workers["dit"] = pipeline.workers["decoder"] = worker
            try:
                session = _make_session(root, tokens=900, seed=5, streaming=True)
                orig_emit = session.emit

                def cancel_on_dit(event, **values):
                    orig_emit(event, **values)
                    if event == "dit":
                        session.request_cancel()

                session.emit = cancel_on_dit
                pipeline.render_ready(session, closed=False)
                self.assertTrue(any("drop_cached_latent" in call for call in worker.calls))
            finally:
                pipeline.close()

    def test_prepare_condition_forwards_seed_only_when_supported(self):
        for accept_seed in (False, True):
            with self.subTest(accept_seed=accept_seed):
                dit = _FakeDiT(accept_seed=accept_seed)
                handler = audio_handler(
                    dit,
                    _FakeDecoder(),
                    backend="fixture",
                    to_array=lambda x: x,
                    to_numpy=lambda x: np.asarray(x, dtype=np.float32),
                )
                handler({"prepare_condition": {"caption": "jazz"}, "seed": 123})
                self.assertEqual(dit.prepared, [({"caption": "jazz"}, 123 if accept_seed else None)])

    def test_serve_requests_advertises_capabilities_and_closes_shm(self):
        output = StringIO()
        closed = []

        def handle(request):
            return {"ok": True}

        handle.close = lambda: closed.append(True)
        requests = [dict(use_cached_latent="k1", _warmup=True)]
        with patch("sys.stdin", StringIO("\n".join(map(json.dumps, requests)))):
            serve_requests(output, {"ready": "audio", "backend": "fixture"}, handle)
        packets = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertIn("fused_audio", packets[0])
        self.assertIn("shm_ipc", packets[0])
        timings = [row for row in packets if row.get("event") == "model_warmup"]
        self.assertEqual([row["component"] for row in timings], ["decoder", "decoder"])
        self.assertEqual(closed, [True])


class HoldEventTests(unittest.TestCase):
    def test_wait_clear_returns_immediately_when_unset(self):
        controls = Controls()
        self.assertTrue(controls.hold.wait_clear(timeout=0.05))

    def test_wait_clear_wakes_immediately_on_clear_and_resume(self):
        for release in ("clear", "resume"):
            with self.subTest(release=release):
                controls = Controls()
                controls.apply({"control": "pause"})
                self.assertTrue(controls.hold.is_set())
                self.assertFalse(controls.hold.wait_clear(timeout=0.01))

                def wake():
                    if release == "clear":
                        controls.hold.clear()
                    else:
                        controls.apply({"control": "resume"})

                started = perf_counter()
                thread = Thread(target=wake)
                thread.start()
                self.assertTrue(controls.hold.wait_clear(timeout=2.0))
                elapsed = perf_counter() - started
                thread.join(timeout=2.0)
                self.assertLess(elapsed, 0.5)
                self.assertFalse(controls.hold.is_set())


if __name__ == "__main__":
    unittest.main()
