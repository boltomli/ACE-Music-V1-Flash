"""Reference routing and 1.5 task prompts, without model weights."""

from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

from acemusic.backend.step15 import audio, lm, pipeline
from acemusic.backend.step15.cover import encode_source, source_path
from acemusic.backend.yue2 import native
from acemusic.timeline import SAMPLE_RATE, SAMPLES_PER_FRAME


class ReferenceAudioTest(unittest.TestCase):
    def test_lm_chat_and_dit_cover_prompts(self):
        # The two upstream instructions currently share words but have
        # different roles, templates and metadata.
        tokenizer = Mock()
        tokenizer.apply_chat_template.return_value = "chat"
        instruction = "Generate audio semantic tokens based on the given conditions:"
        meta = dict(caption="Jazz", language="zh", duration=32, timesignature=4)
        lm.prompt_ids(tokenizer, "Jazz", "天亮了", meta)
        messages = tokenizer.apply_chat_template.call_args.args[0]
        self.assertEqual(messages[0], dict(role="system", content=f"# Instruction\n{instruction}\n\n"))
        self.assertEqual(messages[1], dict(role="user", content="# Caption\nJazz\n\n# Lyric\n天亮了\n"))
        data = dict(metadata=meta, lyrics="天亮了")
        args = audio.audio_conditions(data, [3, 77])
        self.assertEqual((args["task_type"], args["instruction"]), ("cover", instruction))
        self.assertEqual(args["audio_codes"], "<|audio_code_3|><|audio_code_77|>")
        self.assertEqual(audio.cover_prompts(data), (
            f"# Instruction\n{instruction}\n\n# Caption\nJazz\n\n# Metas\n"
            "- bpm: N/A\n- timesignature: 4\n- keyscale: N/A\n- duration: 32 seconds\n<|endoftext|>\n",
            "# Languages\nzh\n\n# Lyric\n天亮了<|endoftext|>",
        ))

    def test_cover_follows_recording_without_lm(self):
        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            key = "a" * 32
            (root / key).mkdir()
            with (root / key / "audio.f32").open("wb") as f:
                f.truncate((SAMPLE_RATE * 11 + 1) * 8)
            for invalid in ("../" + key, "b" * 32, None):
                with self.assertRaises(ValueError):
                    source_path(root, invalid)
            values = dict(caption="Jazz", reference_id=key)
            options = pipeline.normalize(values, "4B", "xl-sft", root)["options"]
            self.assertEqual(options["duration"], 12)
            with self.assertRaisesRegex(ValueError, "exceeds"):
                pipeline.normalize(dict(values, duration=13), "4B", "xl-sft", root)

            adapter = pipeline.StepPipeline.__new__(pipeline.StepPipeline)
            adapter.pipe = object()
            adapter.backend = "mlx"
            session = SimpleNamespace(options=options, state=None, emit=Mock(), save=Mock())
            with patch.object(pipeline, "cover_codes", return_value=list(range(60))) as encode:
                adapter.write_codes(session)
            encode.assert_called_once_with(session, adapter.pipe, "mlx")
            self.assertEqual(session.state["codes"], list(range(60)))
            session.save.assert_called_once()

    def test_encoding_preserves_tile_boundaries_and_pads_last_frame(self):
        frames = np.arange(275, dtype=np.float32)
        pcm = np.repeat(frames, SAMPLES_PER_FRAME)[:, None].repeat(2, axis=1)

        def encode(window):
            self.assertLessEqual(len(window), (250 + 32) * SAMPLES_PER_FRAME)
            return window[::SAMPLES_PER_FRAME, :1].repeat(128, axis=1)

        actual = encode_source(pcm[:-1], 11, encode, lambda: False)
        np.testing.assert_array_equal(actual[:, 0], frames)
        with self.assertRaises(InterruptedError):
            encode_source(pcm, 11, encode, lambda: True)
        with self.assertRaisesRegex(ValueError, "Silent"):
            encode_source(np.zeros_like(pcm), 11, encode, lambda: False)

    def test_yue2_accepts_input_score_without_requesting_output_score(self):
        abc = "X:1\nK:C\nCDEF|"
        options = native.normalize(dict(caption="Jazz", abc=True, score=abc))["options"]
        self.assertEqual(options["score"], abc)
        self.assertFalse(options["abc"])
        with self.assertRaisesRegex(ValueError, "complete bar"):
            native.normalize(dict(caption="Jazz", score="X:1\nK:C\n"))

    def test_cover_uses_exact_source_codes_and_resumes_with_the_same_latents(self):
        from acemusic.backend.step15.cover import saved_codes
        from acemusic.engine import Computation

        with TemporaryDirectory() as folder:
            root = Path(folder).resolve()
            options = pipeline.normalize(dict(caption="Folk", duration=108), "4B", "xl-sft")["options"]
            source = Computation(root, options, "a" * 32, "b" * 32, lambda _: None)
            source.state = dict(format=lm.FORMAT, metadata=dict(duration=108), codes=list(range(540)))
            source.status = "complete"
            source.save()

            request = dict(options, reference_id=source.id, reference_checkpoint=source.checkpoint.name,
                           cover_noise_strength=0.2)
            self.assertEqual(saved_codes(source.pcm, request), list(range(540)))
            self.assertEqual(saved_codes(source.pcm, dict(request, duration=90)), list(range(450)))
            self.assertIsNone(saved_codes(source.pcm, {}))
            with self.assertRaisesRegex(ValueError, "Invalid reference checkpoint"):
                saved_codes(source.pcm, dict(request, reference_checkpoint="../" + source.checkpoint.name))
            with self.assertRaisesRegex(ValueError, "Unexpected source"):
                saved_codes(source.pcm, dict(request, reference_id="d" * 32))

            cover = Computation(root, request, "c" * 32, "d" * 32, lambda _: None)
            cover.state = source.state
            cover.cover_latent = np.random.default_rng(1).standard_normal((2700, 64), dtype=np.float32)
            cover.status = "paused"
            cover.save()
            resumed = Computation(root, request, cover.id, "e" * 32, lambda _: None)
            resumed.load(cover.checkpoint.name)
            np.testing.assert_array_equal(pipeline.decode_request(resumed)["source_latent"], cover.cover_latent)
            self.assertNotIn("source_latent", resumed.state)
            resumed.status = "complete"
            resumed.save()
            with np.load(resumed.checkpoint, allow_pickle=False) as saved:
                self.assertNotIn("cover_latent", saved)

    def test_cover_renoise_matches_upstream_on_absolute_timeline(self):
        from acemusic.backend.step15.cover import initial_state, schedule

        for turbo in (False, True):
            params = audio.sampling_params(turbo)
            full = schedule(params)
            self.assertEqual(len(full), params["num_inference_steps"] + 1)
            shortened = schedule(params, 0.2)
            start = min(full[:-1], key=lambda t: abs(t - 0.8))
            self.assertAlmostEqual(shortened[0], start)
            self.assertEqual(shortened[-1], 0)
            self.assertLess(len(shortened), len(full))
            # Two overlapping windows must start with identical shared frames.
            source = np.random.default_rng(5).standard_normal((1, 2700, 64))
            noise = np.random.default_rng(9).standard_normal(source.shape)
            expected = start * noise + (1 - start) * source
            for span in (slice(0, 850), slice(650, 1500)):
                actual = initial_state(noise[:, span], source[:, span], shortened[0])
                np.testing.assert_array_equal(actual, expected[:, span])
