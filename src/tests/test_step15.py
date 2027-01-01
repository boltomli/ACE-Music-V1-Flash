"""Check ACE-Step's LM/audio boundary without loading weights or starting vLLM."""

import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import numpy as np

from acemusic.backend import step15
from acemusic.backend.step15 import lm as step15_lm, weights as step15_weights


class Step15CodesTest(unittest.TestCase):
    def plan(self, answers, **given):
        """Write a plan with an LM that answers with these texts, one for each call."""
        from acemusic.backend.step15.lm import write_plan

        tokenizer = Mock()
        tokenizer.apply_chat_template.return_value = "song"
        end = 999
        tokenizer.encode.side_effect = lambda text, **_: [end] if text == "</think>" else list(map(ord, text))
        tokenizer.decode.side_effect = lambda ids: "".join(map(chr, ids))
        model = Mock()
        model.sample.side_effect = [
            iter([*map(ord, text.removesuffix("</think>")), *([end] if text.endswith("</think>") else [])])
            for text in answers
        ]
        self.calls = model.sample.call_args_list
        args = SimpleNamespace(backend="mlx", seed=7)
        return write_plan(args, tokenizer, model, range(1000, 1010), "Jazz", "My lyrics", given, lambda: False)[0]

    def prompt(self, call):
        return "".join(map(chr, self.calls[call].args[0]))

    PLAN = (
        "bpm: 92\ncaption: A slow piano piece\n  with brushes.\nduration: 152\n"
        "keyscale: F# minor\nlanguage: en\ntimesignature: 3\n</think>"
    )

    def test_lm_writes_the_whole_plan_before_the_codes(self):
        plan = self.plan([self.PLAN])
        self.assertEqual(
            plan,
            dict(
                bpm=92,
                caption="A slow piano piece with brushes.",
                duration=152,
                keyscale="F# minor",
                language="en",
                timesignature=3,
            ),
        )
        self.assertEqual(self.prompt(0), "song<think>\n")
        # Only text can be written in the plan, never an audio code.
        self.assertEqual(self.calls[0].args[1], range(1000))
        tokenizer = Mock()
        tokenizer.apply_chat_template.return_value = "song"
        step15.prompt_ids(tokenizer, "Jazz", "My lyrics", plan)
        self.assertEqual(
            tokenizer.encode.call_args.args[0],
            "song<think>\nbpm: 92\ncaption: A slow piano piece with brushes.\nduration: 152\n"
            "keyscale: F# minor\nlanguage: en\ntimesignature: 3\n</think>\n\n",
        )

    def test_given_values_stand_in_the_plan_and_the_rest_follows_them(self):
        rest = "keyscale: C major\nlanguage: en\ntimesignature: 4\n</think>"
        plan = self.plan([self.PLAN.split("\n", 1)[1], rest], bpm=120, duration=60)
        self.assertEqual((plan["bpm"], plan["duration"], plan["keyscale"]), (120, 60, "C major"))
        self.assertEqual(self.prompt(0), "song<think>\nbpm: 120\n")
        self.assertTrue(self.prompt(1).endswith("with brushes.\nduration: 60\n"))
        plan = self.plan([self.PLAN], timesignature=6)
        self.assertEqual((plan["timesignature"], len(self.calls)), (6, 1))

    def test_unusable_plan_fields_are_written_again(self):
        rest = self.PLAN[self.PLAN.index("keyscale") :]
        plan = self.plan([self.PLAN.replace("152", "9999"), "duration: 86\n" + rest])
        self.assertEqual((plan["duration"], len(self.calls)), (86, 2))
        self.assertTrue(self.prompt(1).endswith("with brushes.\n"))
        self.assertNotEqual(self.calls[0].args[3], self.calls[1].args[3])
        # An unfinished field is not read, and an unquoted colon does not spoil a description.
        plan = self.plan(["bpm: 92\ncaption: A slow", self.PLAN.split("\n", 1)[1].replace("A slow", "Mood: slow")])
        self.assertEqual(plan["caption"], "Mood: slow piano piece with brushes.")
        with self.assertRaisesRegex(ValueError, "usable plan .bpm"):
            self.plan(["bpm: N/A\n</think>"] * 8)

    def test_no_is_norwegian(self):
        self.assertEqual(self.plan([self.PLAN.replace("language: en", "language: no")])["language"], "no")

    def step_plan(self, written, **values):
        from acemusic.backend.step15 import pipeline

        options = pipeline.normalize({"caption": "Jazz", **values}, "4B", "xl-sft")["options"]
        pipe = pipeline.StepPipeline.__new__(pipeline.StepPipeline)
        pipe.device, pipe.tokenizer, pipe.lm, pipe.allowed = "gpu", Mock(), Mock(), range(1)
        session = SimpleNamespace(options=options, emit=Mock(), cancelled=Mock())
        with patch.object(pipeline, "write_plan", return_value=(dict(written), 9)) as write:
            return pipe.plan(session, options["lyrics"] or "[Instrumental]"), write

    def test_song_request_reaches_the_plan(self):
        written = dict(caption="Piano", duration=182, language="zxx")
        meta, write = self.step_plan(written, bpm="120", timesignature="3/4", keyscale="C major", max_duration=115)
        self.assertEqual(write.call_args.args[6], dict(bpm=120, timesignature=3, keyscale="C major"))
        self.assertIs(type(write.call_args.args[6]["bpm"]), int)
        self.assertEqual(meta, dict(caption="Piano", duration=115, language="unknown"))

    def test_without_thinking_the_dit_starts_from_the_plan_alone(self):
        from acemusic.backend.step15 import audio, pipeline

        values = dict(caption="Jazz", streaming=True, think=False)
        options = pipeline.normalize(values, "4B", "xl-sft")["options"]
        self.assertEqual((options["think"], options["streaming"]), (False, False))
        self.assertNotIn("think", pipeline.normalize(dict(values, think=True), "4B", "xl-sft")["options"])
        with (
            patch.object(pipeline, "source_seconds", return_value=60),
            self.assertRaisesRegex(ValueError, "cover"),
        ):
            pipeline.normalize(dict(values, reference_id="a" * 32), "4B", "xl-sft", "songs")

        adapter = pipeline.StepPipeline.__new__(pipeline.StepPipeline)
        adapter.device, adapter.pipe, adapter.params = "cuda", object(), {}
        adapter.lm = Mock(backend="vllm", leaves=False)
        adapter.plan = Mock(return_value=dict(caption="Smoky jazz", duration=12, bpm=90, language="en"))
        adapter.sample_codes = Mock(side_effect=AssertionError("No music tokens without thinking"))
        session = SimpleNamespace(
            options=dict(options, seed=3), state=None, emit=Mock(), save=Mock(), cancelled=Mock(), dit_progress=Mock()
        )
        with patch.object(step15, "decode", return_value="pcm") as decode:
            self.assertEqual(adapter.render(session), "pcm")
            # A resumed song goes straight to the DiT with the plan it has.
            adapter.render(session)
        adapter.plan.assert_called_once()
        data = decode.call_args.args[2]
        self.assertNotIn("codes", data)
        args = audio.audio_conditions(data, data.get("codes"))
        self.assertEqual(args["task_type"], "text2music")
        self.assertEqual(args["instruction"], "Fill the audio semantic mask based on the given conditions:")
        self.assertIsNone(args["audio_codes"])
        self.assertIn(args["instruction"], audio.cover_prompts(data)[0])

    def test_the_audio_models_leave_when_pytorch_takes_over_between_songs(self):
        from acemusic.backend.step15 import pipeline

        adapter = pipeline.StepPipeline.__new__(pipeline.StepPipeline)
        adapter.device, adapter.params, adapter.pipe = "cuda", {}, object()
        adapter.allowed, adapter.tokenizer, adapter.asked_staged = range(10), None, False
        adapter.lm = Mock(backend="vllm", leaves=False, away=False)
        adapter.collect = Mock()
        adapter.load_audio = lambda: setattr(adapter, "pipe", object())
        codes = list(range(10)) * 5
        adapter.plan = Mock(return_value=dict(caption="Piano", duration=10, language="en"))
        adapter.sample_codes = Mock(return_value=codes)
        options = pipeline.normalize(dict(caption="Piano"), "4B", "xl-sft")["options"]

        def song():
            session = SimpleNamespace(
                options=dict(options, seed=3), state=None, emit=Mock(), save=Mock(), cancelled=Mock(), dit_progress=Mock()
            )
            with patch.object(step15, "decode", return_value="pcm") as decode, patch.object(step15, "prompt_ids", return_value=[1, 2]):
                adapter.render(session)
                adapter.rest()
            return decode.call_args.kwargs["staged"]

        kept = adapter.pipe
        self.assertFalse(song())
        self.assertIs(adapter.pipe, kept)
        # The song's length is known before PyTorch has to take the card.
        adapter.lm.load.assert_called_with(2 + 50)
        # As SongLM says it from now on.
        adapter.lm.leaves, adapter.lm.backend = True, "transformers"
        self.assertTrue(song())
        self.assertIsNone(adapter.pipe)

    def test_repeating_codes_are_found_and_changing_ones_are_not(self):
        rng = np.random.default_rng(1)
        song = rng.integers(0, 64000, 1000).tolist()
        self.assertIsNone(step15_lm.repeat_start(song))
        # The same two codes for 20 seconds, then a 20-second passage played again and again.
        self.assertEqual(step15_lm.repeat_start(song[:300] + [7, 8] * 50), 300)
        self.assertEqual(step15_lm.repeat_start(song[:300] + song[200:300] * 2), 350)
        # A chorus that comes back with small differences is music.
        chorus = [code if i % 2 else 9 + i for i, code in enumerate(song[100:250])]
        self.assertIsNone(step15_lm.repeat_start(song[:300] + chorus))

    def test_codes_are_drawn_from_the_whole_codebook(self):
        # The release's engine drops its top_p, so a limit here is not the release's sampling.
        self.assertEqual(step15.LM_SAMPLING, dict(temperature=0.85, top_p=1.0, top_k=0))

    def test_a_stuck_song_goes_back_and_is_written_on(self):
        from acemusic.backend.step15.pipeline import StepPipeline

        fresh = np.random.default_rng(2).integers(0, 64000, (3, 600)).tolist()
        runs, stuck = [], 1

        def sample(args, prompt, allowed, count, *, streamer, **_):
            runs.append((args.seed, len(prompt) - 2, count))
            codes = fresh[len(runs) - 1][:count]
            if len(runs) <= stuck:
                codes[-70:] = [5] * 70
            for code in codes:
                streamer.put_tokens([allowed.start + code])

        adapter = StepPipeline.__new__(StepPipeline)
        adapter.device, adapter.allowed, adapter.lm = "gpu", range(1000, 65000), object()
        session = SimpleNamespace(
            options=dict(seed=3),
            state=dict(metadata=dict(duration=120)),
            music_progress=Mock(),
            emit=Mock(),
            cancelled=SimpleNamespace(is_set=lambda: False),
        )
        with patch.object(step15, "sample", side_effect=sample):
            stuck = 1
            codes = adapter.sample_codes(session, [1, 2], None)
            start = runs[1][1]
            self.assertGreater(start, 0)
            self.assertEqual(codes, fresh[0][:start] + fresh[1][: 600 - start])
            self.assertEqual([run[1:] for run in runs], [(0, 600), (start, 600 - start)])
            self.assertNotEqual(runs[0][0], runs[1][0])
            session.emit.assert_called_once_with("retry", stage="music", attempt=1)
            # Stuck again: the song starts over.
            runs.clear()
            stuck = 2
            self.assertEqual(adapter.sample_codes(session, [1, 2], None), fresh[2])
            self.assertEqual(runs[2][1:], (0, 600))
            # Audio that already played cannot be taken back.
            runs.clear()
            self.assertEqual(adapter.sample_codes(session, [1, 2], Mock(saved=[]))[-1], 5)
            self.assertEqual([run[1:] for run in runs], [(0, 600)])

    def test_community_vae_requires_an_explicit_selection_and_complete_weights(self):
        from acemusic.backend.step15.audio import vae_path

        with TemporaryDirectory() as path:
            root = Path(path)
            (root / "vae").mkdir()
            self.assertEqual(vae_path(root), root / "vae")
            folder = root / "scragvae"
            folder.mkdir()
            (folder / "config.json").write_bytes(b" " * 425)
            with (folder / "diffusion_pytorch_model.safetensors").open("wb") as model:
                model.truncate(100)
                self.assertEqual(vae_path(root), root / "vae")
                with self.assertRaises(FileNotFoundError):
                    vae_path(root, "scragvae")
                model.truncate(674_821_856)
                self.assertEqual(vae_path(root), root / "vae")
                self.assertEqual(vae_path(root, "scragvae"), folder)

    def test_music_metadata_is_optional_and_preserved(self):
        args = SimpleNamespace(
            caption="Piano", seconds=12, language="unknown", bpm=None, keyscale=None, timesignature=None
        )
        metadata = {"caption": "Piano", "duration": 12, "language": "unknown"}
        self.assertEqual(step15.conditioning(args), metadata)
        args.bpm, args.keyscale, args.timesignature = 120, "C major", 4
        self.assertEqual(step15.conditioning(args), dict(metadata, bpm=120, keyscale="C major", timesignature=4))

    def test_peak_normalization_does_not_mask_silence_or_dc(self):
        tone = np.sin(np.arange(step15.SAMPLE_RATE) * 0.1)
        stereo = np.column_stack((tone, -tone))
        step15.check_pcm(stereo, 1)
        biased = stereo * 0.002 + np.array([0.8, -0.8])
        for invalid in (biased, stereo * 0, stereo * np.nan, stereo[:-1], stereo[:, :1]):
            with self.assertRaises(ValueError):
                step15.check_pcm(invalid, 1)

    def test_codebook_is_smaller_than_the_lm_audio_vocabulary(self):
        vocab = {f"<|audio_code_{i}|>": 151669 + i for i in range(65535)}
        tokenizer = Mock()
        tokenizer.get_vocab.return_value = vocab
        allowed = step15.audio_ids(tokenizer)
        self.assertEqual(allowed, range(151669, 215669))
        scores = step15.AudioOnly(allowed)(None, np.zeros((1, 217204)))
        self.assertEqual(np.flatnonzero(np.isfinite(scores[0])).tolist(), list(allowed))
        vocab["<|audio_code_42|>"] = 0
        with self.assertRaisesRegex(ValueError, "contiguous"):
            step15.audio_ids(tokenizer)

    def test_the_shared_layer_gets_the_codebook_and_pytorch_writes_where_vllm_cannot(self):
        args, streamer = SimpleNamespace(backend="vllm", seed=1), Mock()
        model = Mock()
        model.write.return_value = [3, 4]
        self.assertEqual(step15.sample(args, [11, 22], range(3, 7), 2, model=model, streamer=streamer), [3, 4])
        prompt, wanted, publish, cancelled = model.write.call_args.args
        self.assertEqual((prompt, cancelled), ([11, 22], None))
        publish([3])
        streamer.put_tokens.assert_called_once_with([3])
        self.assertEqual((wanted.allowed, wanted.max_tokens, wanted.seed, wanted.end), (range(3, 7), 2, 1, None))
        self.assertEqual((wanted.temperature, wanted.top_p, wanted.top_k), (0.85, 1.0, 0))
        streamer.end.assert_called_once()
        model.pytorch.assert_not_called()

        # Stopped by its caller: what there is, as on the other runtimes. Any other end is an error.
        def stopped(prompt, wanted, publish, cancelled):
            publish([3])
            raise InterruptedError

        cut = Mock(write=stopped)
        self.assertEqual(step15.sample(args, [11], range(3, 7), 2, model=cut, cancelled=lambda: True), [3])
        with self.assertRaises(InterruptedError):
            step15.sample(args, [11], range(3, 7), 2, model=cut, cancelled=lambda: False)

        # None: this song does not fit into vLLM, or vLLM does not run here.
        model.write.return_value = None
        written = model.pytorch.return_value.generate
        written.return_value.__getitem__ = lambda self, key: SimpleNamespace(tolist=lambda: [5, 6])
        with patch.dict(sys.modules, torch=Mock()):
            self.assertEqual(step15.sample(args, [11, 22], range(3, 7), 2, model=model), [5, 6])
        self.assertEqual(written.call_args.kwargs["max_new_tokens"], 2)

    def test_formats_are_not_interchangeable_even_when_ids_fit(self):
        data = dict(format=step15.FORMAT, metadata={"duration": 12}, codes=[0, 63999] * 30)
        step15.validate(data)
        for invalid in [
            dict(format="yue2-native-25hz-v1"),
            dict(codes=[0] * 300),
            dict(codes=[1] * 59),
            *(dict(codes=[value] * 60) for value in [-1, 64000, True, 1.0]),
        ]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                step15.validate({**data, **invalid})


class Step15WeightsTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.fsq = dict(fsq_input_levels=[8, 8, 8, 5, 5, 5], pool_window_size=5)

    def write(self, name, data):
        file = self.root / name
        file.parent.mkdir(exist_ok=True)
        file.write_text(json.dumps(data))

    def test_use_turbo_flag_instead_of_model_name(self):
        for turbo, steps, cfg in [(False, 50, 7), (True, 8, 1)]:
            self.write("config.json", dict(self.fsq, model_type="acestep", is_turbo=turbo))
            params = step15.recipe(self.root)
            self.assertEqual(params["num_inference_steps"], steps)
            self.assertEqual(params["guidance_scale"], cfg)

    def test_initial_recipe_is_4b_lm_with_4b_sft(self):
        release = step15.DIT_RELEASES[step15.DEFAULT_DIT]
        self.assertEqual(step15.DEFAULT_LM_SIZE, "4B")
        self.assertEqual((release["dit_size"], release["variant"]), ("4B", "sft"))

    def test_both_sizes_have_separate_turbo_and_sft_weights(self):
        variants = {"turbo", "sft", "xl-turbo", "xl-sft"}
        self.assertEqual(set(step15.DIT_RELEASES), variants)
        for key in variants:
            with self.subTest(key=key):
                item = step15.DIT_RELEASES[key]
                self.assertEqual(item["model"], "ace-step-1.5")
                self.assertEqual(item["dit_size"], "4B" if key.startswith("xl-") else "2B")
                turbo = key.endswith("turbo")
                self.assertEqual(item["variant"], "turbo" if turbo else "sft")
                config = dict(self.fsq, model_type="acestep", model_version="base", is_turbo=turbo)
                self.write("config.json", config)
                # Small fixtures keep this independent of the real model files.
                weights = key.encode()
                (self.root / "model.safetensors").write_bytes(weights)
                digest = hashlib.sha256(weights).hexdigest()
                with patch.dict(item["original"], sha256={"model.safetensors": digest}):
                    self.assertEqual(step15.recipe(self.root, key), step15.sampling_params(turbo))
                    self.write("config.json", dict(config, is_turbo=not turbo))
                    with self.assertRaisesRegex(ValueError, "incompatible"):
                        step15.recipe(self.root, key)

    def test_base_cannot_be_selected_as_sft(self):
        self.write("config.json", dict(self.fsq, model_type="acestep", is_turbo=False))
        (self.root / "model.safetensors").write_bytes(b"base")
        with self.assertRaisesRegex(ValueError, "do not match sft"):
            step15.recipe(self.root, "sft")
        with self.assertRaisesRegex(ValueError, "Unexpected DiT weight files"):
            step15.recipe(self.root, "xl-sft")

    def test_unknown_turbo_flag_never_enables_guidance(self):
        for flag in (None, 0, "false", "true"):
            self.write("config.json", dict(self.fsq, model_type="acestep", is_turbo=flag))
            with self.assertRaisesRegex(ValueError, "boolean is_turbo"):
                step15.recipe(self.root)

    def test_diffusers_requires_a_real_code_path(self):
        index = dict(_class_name="AceStepPipeline", audio_tokenizer=["ace_step", "AceStepAudioTokenizer"])
        self.write("model_index.json", index)
        with self.assertRaisesRegex(ValueError, "detokenizer"):
            step15.recipe(self.root)
        self.write(
            "model_index.json", dict(index, audio_token_detokenizer=["ace_step", "AceStepAudioTokenDetokenizer"])
        )
        self.write("transformer/config.json", dict(is_turbo=False))
        self.write("audio_tokenizer/config.json", self.fsq)
        self.assertEqual(step15.recipe(self.root)["guidance_scale"], 7)
        with self.assertRaisesRegex(ValueError, "incompatible"):
            step15.recipe(self.root, "xl-turbo")
        with self.assertRaisesRegex(ValueError, "No verified"):
            step15.recipe(self.root, "sft")
        with self.assertRaisesRegex(ValueError, "Unexpected DiT"):
            step15.recipe(self.root, "xl-sft")
        self.write("audio_tokenizer/config.json", dict(self.fsq, pool_window_size=4))
        with self.assertRaisesRegex(ValueError, "codebook"):
            step15.recipe(self.root)

    def test_original_checkpoint_mapping_and_shards(self):
        self.assertEqual(step15_weights.parameter("null_condition_emb"), ("encoder", "null_condition_emb"))
        self.assertEqual(step15_weights.parameter("decoder.proj_out.1.weight"), ("decoder", "proj_out_conv.weight"))
        self.assertEqual(step15_weights.parameter("encoder.a.o_proj.weight"), ("encoder", "a.to_out.0.weight"))
        self.assertEqual(step15_weights.shards(self.root), [self.root / "model.safetensors"])
        index = "model.safetensors.index.json"
        self.write(index, {"weight_map": {"a": "1.safetensors", "b": "1.safetensors"}})
        self.assertEqual(step15_weights.shards(self.root), [self.root / "1.safetensors"])
        self.write(index, {"weight_map": {"a": "../other.safetensors"}})
        with self.assertRaisesRegex(ValueError, "shard"):
            step15_weights.shards(self.root)


class _FakeTensor:
    """Minimal tensor stand-in supporting transpose, slicing, and CPU conversion."""

    def __init__(self, array):
        self.array = np.asarray(array, dtype=np.float32)

    @property
    def shape(self):
        return self.array.shape

    def __getitem__(self, item):
        return _FakeTensor(self.array[item])

    @property
    def T(self):
        return _FakeTensor(self.array.T)

    def transpose(self, dim0, dim1):
        return _FakeTensor(np.swapaxes(self.array, dim0, dim1))

    def float(self):
        return self

    def cpu(self):
        return self

    def numpy(self):
        return self.array


class Step15DecodeMemoryTest(unittest.TestCase):
    @staticmethod
    def _fake_torch():
        from contextlib import nullcontext

        cuda = SimpleNamespace(is_available=Mock(return_value=True), empty_cache=Mock())
        mps = SimpleNamespace(is_available=Mock(return_value=False))
        generator = Mock()
        generator.manual_seed.return_value = generator
        return SimpleNamespace(
            inference_mode=nullcontext,
            Generator=Mock(return_value=generator),
            cuda=cuda,
            backends=SimpleNamespace(mps=mps),
        )

    @staticmethod
    def _conv_vae(calls=None):
        """3-frame convolutional decoder whose boundary depends on +-1 neighbour frames."""
        from acemusic.timeline import SAMPLES_PER_FRAME

        def decode(chunk):
            # chunk has shape (1, C, T)
            arr = chunk.array[0]  # (C, T)
            if calls is not None:
                calls.append(arr.shape[1])
            padded = np.pad(arr, ((0, 0), (1, 1)), mode="constant")
            mixed = 0.25 * padded[:, :-2] + 0.5 * padded[:, 1:-1] + 0.25 * padded[:, 2:]
            # Upsample each frame to SAMPLES_PER_FRAME stereo samples with non-zero AC signal.
            wave = np.sin(np.linspace(0, 2 * np.pi, SAMPLES_PER_FRAME, endpoint=False, dtype=np.float32))
            left = (mixed[0, :, None] * wave[None, :]).reshape(-1)
            right = (mixed[1, :, None] * -wave[None, :]).reshape(-1)
            return SimpleNamespace(sample=_FakeTensor(np.stack([left, right], axis=0)[None]))

        return SimpleNamespace(decode=decode)

    def test_tiled_vae_decode_matches_full_pass_and_respects_cancel(self):
        from acemusic.backend.step15.audio import decode_latents

        rng = np.random.default_rng(7)
        latent = _FakeTensor(rng.standard_normal((1, 11, 64)).astype(np.float32))
        torch = self._fake_torch()
        with patch.dict(sys.modules, torch=torch):
            full = decode_latents(self._conv_vae(), latent, tile=32, halo=2)
            calls = []
            tiled = decode_latents(self._conv_vae(calls), latent, tile=4, halo=2)
        np.testing.assert_allclose(tiled, full, rtol=1e-6, atol=1e-6)
        self.assertEqual(calls, [6, 8, 5])
        self.assertTrue(all(width <= 4 + 2 * 2 for width in calls))

        calls = []
        with patch.dict(sys.modules, torch=torch), self.assertRaises(InterruptedError):
            decode_latents(self._conv_vae(calls), latent, cancelled=lambda: len(calls) >= 1, tile=4, halo=2)
        self.assertEqual(len(calls), 1)

    def test_staged_offline_decode_frees_diffusion_before_vae_and_normalizes_peak(self):
        from acemusic.timeline import FRAME_RATE, SAMPLE_RATE

        duration = 12
        latent = _FakeTensor(np.linspace(0.5, 2.5, duration * FRAME_RATE * 64, dtype=np.float32).reshape(1, -1, 64))
        torch = self._fake_torch()
        seen_before_vae = {}
        inner_vae = self._conv_vae()

        class FakePipe:
            def __init__(self):
                self.transformer = object()
                self.text_encoder = object()
                self.condition_encoder = object()
                self.audio_tokenizer = object()
                self.audio_token_detokenizer = object()
                self.vae = SimpleNamespace(decode=self._decode)
                self.call_kwargs = None

            def __call__(self, **kwargs):
                self.call_kwargs = kwargs
                return SimpleNamespace(audios=latent)

            def _decode(self, chunk):
                seen_before_vae["released"] = all(
                    getattr(self, name) is None
                    for name in (
                        "transformer",
                        "text_encoder",
                        "condition_encoder",
                        "audio_tokenizer",
                        "audio_token_detokenizer",
                    )
                )
                seen_before_vae["emptied"] = torch.cuda.empty_cache.called
                return inner_vae.decode(chunk)

        pipe = FakePipe()
        data = dict(
            format=step15.FORMAT,
            metadata={"caption": "Piano", "duration": duration, "language": "en"},
            lyrics="[Instrumental]",
            codes=[1] * (duration * step15.RATE),
        )
        params = step15.sampling_params(False)
        with patch.dict(sys.modules, torch=torch):
            pcm = step15.decode(pipe, params, data, seed=11, staged=True)

        self.assertEqual(pipe.call_kwargs["output_type"], "latent")
        self.assertTrue(seen_before_vae["released"])
        self.assertTrue(seen_before_vae["emptied"])
        self.assertEqual(pcm.dtype, np.float32)
        self.assertEqual(pcm.shape, (duration * SAMPLE_RATE, 2))
        self.assertAlmostEqual(float(np.max(np.abs(pcm))), 10.0 ** (-1.0 / 20.0), places=5)

        # Non-staged calls keep the pipeline reusable for later songs.
        reusable = FakePipe()
        torch.cuda.empty_cache.reset_mock()
        with patch.dict(sys.modules, torch=torch):
            step15.decode(reusable, params, data, seed=11, staged=False)
        self.assertFalse(seen_before_vae["released"])
        self.assertIsNotNone(reusable.transformer)
        self.assertIsNotNone(reusable.text_encoder)
        torch.cuda.empty_cache.assert_not_called()

    def test_pipeline_forwards_staged_and_streaming_uses_tiled_decode(self):
        from acemusic.backend.step15.pipeline import StepPipeline
        from acemusic.backend.step15.streaming import Decoder

        session = SimpleNamespace(
            state={"codes": [1] * 50, "metadata": {"duration": 10}},
            options={"streaming": False, "seed": 5},
            cancelled=SimpleNamespace(is_set=lambda: False),
            dit_progress=Mock(),
        )
        pipeline = StepPipeline.__new__(StepPipeline)
        pipeline.device = "cuda"
        pipeline.lm = Mock(backend="transformers", leaves=True)
        pipeline.pipe = object()
        pipeline.params = step15.sampling_params(True)
        with patch("acemusic.backend.step15.decode", return_value="pcm") as decode_mock:
            self.assertEqual(pipeline.render(session), "pcm")
        self.assertTrue(decode_mock.call_args.kwargs["staged"])

        calls = []
        decoder = Decoder.__new__(Decoder)
        decoder.pipe = SimpleNamespace(vae=self._conv_vae(calls))
        decoder.cancelled = lambda: False
        latent = _FakeTensor(np.ones((1, 520, 64), dtype=np.float32))
        with patch.dict(sys.modules, torch=self._fake_torch()):
            pcm = decoder.decode(latent)
        self.assertEqual(len(calls), 3)
        self.assertEqual(pcm.shape[1], 2)
