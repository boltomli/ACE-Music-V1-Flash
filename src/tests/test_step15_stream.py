"""Exercise the 5 Hz -> 25 Hz boundary without downloading or loading a model."""

import importlib.util
from queue import SimpleQueue
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

from acemusic.timeline import FRAME_RATE, SAMPLE_RATE, SAMPLES_PER_FRAME
from acemusic.backend.step15 import FORMAT, RATE, sample, stream_vllm
from acemusic.backend.step15.streaming import Decoder
from src.tools.dev.step15_stream import FRAMES_PER_CODE, StepTimeline, live_codes, parse_request, stream
from src.tools.dev.step15_stream_lm import MusicEvents


class StepStreamTest(unittest.TestCase):
    def test_live_request_cannot_include_saved_music(self):
        meta = dict(caption="Folk", language="zh", duration=12)
        request = dict(metadata=meta, lyrics="春天", seed=73)
        saved = dict(request, codes=[1] * 60, format=FORMAT)
        self.assertEqual(parse_request(saved, replay=True), request)
        self.assertEqual(parse_request(request, replay=False), request)
        for invalid in (saved, {}, dict(request, seed=True), dict(request, metadata=dict(meta, duration=1))):
            with self.assertRaises(ValueError):
                parse_request(invalid, replay=False)

    @staticmethod
    def render(window, codes):
        values = np.repeat(np.asarray(codes, np.float32), FRAMES_PER_CODE)
        latent = np.broadcast_to(values[:, None], (len(values), 64))
        samples = np.repeat(values[window.skip :], SAMPLES_PER_FRAME)
        return latent, np.broadcast_to(samples[:, None], (len(samples), 2))

    def test_only_available_codes_are_read_and_each_sample_is_sent_once(self):
        for count in (49, 50, 51, 89, 90, 91, 160):
            with self.subTest(count=count):
                received = []
                offsets = []

                def source():
                    for i in range(count):
                        received.append(i)
                        yield i

                def publish(window, start, pcm):
                    # A consumer can use this packet immediately, before asking for another token.
                    self.assertEqual(len(received) * FRAMES_PER_CODE, window.end)
                    self.assertEqual(start, sum(offsets))
                    self.assertEqual(start + len(pcm), window.stable_pcm_end)
                    offsets.append(len(pcm))
                    stride = SAMPLE_RATE // RATE
                    expect = np.arange(start // stride, (start + len(pcm)) // stride)
                    np.testing.assert_allclose(pcm[::stride, 0], expect, rtol=1e-6)

                timeline = StepTimeline(10, 8, 6)
                self.assertEqual(stream(source(), count, timeline, self.render, publish), received)
                self.assertEqual(timeline.committed, count * SAMPLE_RATE // RATE)
                self.assertEqual(len(timeline.pending), 0)
                if count == 160:
                    self.assertEqual([n / SAMPLE_RATE for n in offsets], [4, 10, 18])

    def test_different_suffix_cannot_change_first_packet(self):
        def first(suffix):
            outputs = []
            stream(
                [7] * 50 + [suffix] * 10,
                60,
                StepTimeline(10, 8, 6),
                self.render,
                lambda w, s, p: outputs.append(p.copy()),
            )
            return outputs[0]

        np.testing.assert_array_equal(first(2), first(222))

    def test_windows_double_and_do_not_extend_the_vae_or_republish(self):
        windows = []

        def publish(window, start, pcm):
            span = window.start // FRAME_RATE, window.end // FRAME_RATE
            windows.append((*span, start // SAMPLE_RATE, len(pcm) // SAMPLE_RATE))
            # The VAE gets the retained overlap and the new frames, not the DiT's history.
            self.assertLessEqual(window.overlap - window.skip, 8 * FRAME_RATE)
            # Everything that is made again is still unpublished.
            self.assertLessEqual(window.redo, window.hold)

        stream(range(1000), 1000, StepTimeline(), self.render, publish)
        self.assertEqual(
            windows,
            [(0, 14, 0, 6), (0, 34, 6, 20), (0, 68, 26, 34), (0, 136, 60, 68), (0, 200, 128, 72)],
        )

    def decoder(self, request, calls):
        """The PyTorch decoder around a pipeline that returns its input codes as the latent."""
        import torch

        class Pipe:
            condition_encoder = SimpleNamespace(silence_latent=torch.full((1, 15000, 64), -1.0))
            transformer = SimpleNamespace(dtype=torch.float32, device=torch.device("cpu"))
            vae = None

            def prepare_latents(self, batch, seconds, dtype, device, generator):
                return torch.zeros(batch, seconds * FRAME_RATE, 64)

            def prepare_src_latents(self, codes):
                values = torch.tensor(codes, dtype=torch.float32).repeat_interleave(FRAMES_PER_CODE)
                return values[None, :, None].expand(1, -1, 64), len(values)

        def diffusion(pipe, params, callback, *, codes, latents, output_type):
            source, frames = pipe.prepare_src_latents(codes)
            calls.append(source[0, :, 0])
            self.assertEqual(latents.shape, source.shape)
            state = callback(pipe, 0, 0, dict(latents=source.clone()))["latents"]
            return SimpleNamespace(audios=state)

        patches = [
            patch("acemusic.backend.step15.streaming.run_diffusion", side_effect=diffusion),
            patch("acemusic.backend.step15.audio_conditions", side_effect=lambda data, codes: dict(codes=codes)),
            patch(
                "acemusic.backend.step15.streaming.decode_latents",
                side_effect=lambda vae, z, cancelled: np.zeros((z.shape[1] * SAMPLES_PER_FRAME, 2), np.float32),
            ),
        ]
        for item in patches:
            item.start()
            self.addCleanup(item.stop)
        return Decoder(Pipe(), dict(num_inference_steps=1), dict(request, seed=1))

    @unittest.skipUnless(importlib.util.find_spec("torch"), "requires PyTorch")
    def test_every_window_is_made_at_the_length_of_the_song(self):
        codes = list(range(1, 201))
        request = dict(metadata=dict(duration=40))
        calls = []
        stream(codes, 200, StepTimeline(), self.decoder(request, calls), lambda *args: None)
        # The text holds all lyrics and the song's length, so the DiT always gets that length.
        self.assertEqual([len(source) for source in calls], [1000] * 3)
        for source, seconds in zip(calls, (14, 34, 40)):
            known = seconds * FRAME_RATE
            self.assertEqual(source[:known:FRAMES_PER_CODE].tolist(), codes[: seconds * RATE])
            self.assertTrue((source[known:] == -1).all())

    @unittest.skipUnless(importlib.util.find_spec("torch"), "requires PyTorch")
    def test_codes_that_are_already_known_are_used_after_the_window(self):
        codes = list(range(1, 201))
        calls = []
        decoder = self.decoder(dict(metadata=dict(duration=40), codes=codes), calls)
        stream(codes, 200, StepTimeline(), decoder, lambda *args: None)
        for source in calls:
            self.assertEqual(source[::FRAMES_PER_CODE].tolist(), codes)

    def test_worker_protocol_excludes_prompt_and_preserves_order(self):
        worker = Mock()
        queue = SimpleQueue()
        worker.stream.return_value = queue, Mock()
        events = MusicEvents([1, 2], range(100, 200))
        with patch("src.tools.dev.step15_stream_lm.emit", side_effect=lambda **event: queue.put(event)):
            events.put(np.array([[1, 2]]))
            self.assertTrue(queue.empty())
            events.put(np.array([101, 199]))
            events.put(np.array([100]))
            with self.assertRaisesRegex(ValueError, "codebook"):
                events.put(np.array([200]))
            events.end()
        queue.put({"event": "result"})
        times = []
        self.assertEqual(list(live_codes(worker, {"seed": 73}, times)), [1, 99, 0])
        self.assertEqual(len(times), 3)
        self.assertEqual(sorted(times), times)

    def test_worker_failure_interrupts_the_consumer(self):
        worker = Mock()
        queue = SimpleQueue()
        worker.stream.return_value = queue, Mock()
        queue.put(RuntimeError("worker exited"))
        with self.assertRaisesRegex(RuntimeError, "worker exited"):
            list(live_codes(worker, {}, []))

    def test_vllm_cumulative_results_deliver_each_new_id_once(self):
        engine = Mock()
        model = SimpleNamespace(llm_engine=engine)
        args = SimpleNamespace(backend="vllm", seed=123)
        vllm = SimpleNamespace(SamplingParams=Mock())
        events = MusicEvents([42], range(100, 103))
        engine.has_unfinished_requests.side_effect = [True, True, True, False, False]
        updates = iter([[101], [101], [101, 102, 100]])

        def step():
            request_id = engine.add_request.call_args.args[0]
            output = SimpleNamespace(token_ids=next(updates))
            return [SimpleNamespace(request_id=request_id, outputs=[output])]

        engine.step.side_effect = step
        with patch.dict(sys.modules, vllm=vllm), patch("src.tools.dev.step15_stream_lm.emit") as emit:
            ids = sample(args, [42], events.allowed, 3, model=model, streamer=events)
        self.assertEqual(ids, [101, 102, 100])
        self.assertEqual(events.tokens, ids)
        self.assertEqual(engine.add_request.call_args.args[1], {"prompt_token_ids": [42]})
        self.assertEqual(vllm.SamplingParams.call_args.kwargs["max_tokens"], 3)
        self.assertEqual([item.kwargs.get("music_tokens") for item in emit.call_args_list], [[1], [2, 0], None])
        engine.abort_request.assert_not_called()

    def test_vllm_aborts_on_rewritten_prefix(self):
        engine = Mock()
        engine.has_unfinished_requests.return_value = True
        outputs = iter([[100], [101, 102]])

        def step():
            request_id = engine.add_request.call_args.args[0]
            return [SimpleNamespace(request_id=request_id, outputs=[SimpleNamespace(token_ids=next(outputs))])]

        engine.step.side_effect = step
        with self.assertRaisesRegex(ValueError, "prefix"):
            stream_vllm(engine, {}, Mock(), Mock())
        engine.abort_request.assert_called_once_with([engine.add_request.call_args.args[0]])

    def test_reject_missing_extra_and_invalid_music_codes(self):
        for codes in ([2], [1, 3, 4], [True], [-1], [64000], [4.5]):
            with self.subTest(codes=codes), self.assertRaises(ValueError):
                stream(codes, 2, StepTimeline(10, 8, 6), self.render, lambda *args: None)

    def test_bad_window_geometry_and_corrupt_locked_prefix(self):
        for sizes in [(10, 8, 10), (10, 1, 4), (10, 0, 4), (10, 8, 1)]:
            with self.assertRaises(ValueError):
                StepTimeline(*sizes)

        def broken(window, codes):
            latent, pcm = self.render(window, codes)
            return latent + int(bool(window.overlap)), pcm

        with self.assertRaisesRegex(ValueError, "locked prefix"):
            stream(range(51), 51, StepTimeline(10, 8, 6), broken, lambda *args: None)
