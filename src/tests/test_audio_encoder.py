"""Encoded uploads: the state made from tokens, versions made from it, and the Hissyfilter's seams."""

from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np

from acemusic.backend import AUDIO_ENCODER, ENCODER_FILES
from acemusic.cover.encoded import describe, encoded_state
from acemusic.engine import Executor
from acemusic.lm.contract import parse_cot_metadata
from acemusic.lm.stages import LMStages
from acemusic.options import validate_options
from acemusic.timeline import SAMPLES_PER_FRAME

FIRST = 248077
FRAMES = 300
SAMPLES = FRAMES * SAMPLES_PER_FRAME - 700  # a recording does not end on a frame

ENCODER = """
import json, sys
import numpy as np
from pathlib import Path
arguments = dict(zip(sys.argv[1::2], sys.argv[2::2]))
marker = Path(arguments["--encoder"]) / "full"
if marker.exists():
    marker.unlink()
    print("no memory", file=sys.stderr)
    sys.exit(75)
text = json.loads(Path(arguments["--text"]).read_text())
assert text == {"caption": "Folk", "lyrics": "la la"}, text
frames = -(-Path(arguments["--audio"]).stat().st_size // 8 // 1920)
np.savez(arguments["--out"], latent=np.full((frames, 128), 0.5, np.float32),
         tokens=np.arange(frames, dtype=np.int32), first=248077, seconds=(0.1, 0.2))
"""


class FakePipeline:
    def __init__(self):
        self.workers = {"lm": self, "dit": self}
        self.calls = []

    def wait_ready(self):
        self.calls.append("ready")

    def stop(self, *names):
        self.calls.append(("stop", *names))
        self.workers = {}

    def start(self, *names):
        self.calls.append(("start", *names))
        self.workers = dict.fromkeys(names, self)


class EncodedUploadTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        models = self.root / "models"
        for name in (*(Path(AUDIO_ENCODER) / file for file in ENCODER_FILES), "lm/model.safetensors",
                     "lm/loop/weights.safetensors"):  # fmt: skip
            (models / name).parent.mkdir(parents=True, exist_ok=True)
            (models / name).touch()
        args = SimpleNamespace(
            out=self.root / "out", models=models, decoder=None, audio_python=sys.executable, audio_device=None,
            fixed_window=False, commands=None,
        )  # fmt: skip
        self.executor = Executor(args, lambda _: None)
        self.executor.info.update(readiness="ready", loop_depth=3, flash_precision="4-bit")
        self.pipeline = self.executor.pipeline = FakePipeline()
        self.id = "a" * 32
        folder = self.executor.root / self.id
        folder.mkdir()
        np.zeros((SAMPLES, 2), "<f4").tofile(folder / "audio.f32")
        self.options = {
            **validate_options({"caption": "x"}),
            "upload": "song.wav",
            "caption": "Folk",
            "lyrics": "la la",
        }

    def encode(self):
        script = self.root / "encoder.py"
        script.write_text(ENCODER)
        run = self.executor.run_encoder

        def replaced(command):
            run([command[0], str(script), *command[5:]])

        with (
            patch.object(self.executor, "run_encoder", replaced),
            patch("acemusic.backend.encoder_backend", return_value="pytorch"),
        ):
            return self.executor.handle(
                "encode", {"id": self.id, "attempt": "b" * 32, "options": self.options, "samples": SAMPLES}
            )

    def retake(self, checkpoint, **data):
        source = {"id": self.id, "attempt": "", "options": self.options, "checkpoint": checkpoint}
        identity = {"id": "c" * 32, "attempt": "d" * 32}
        (self.executor.root / identity["id"]).mkdir(exist_ok=True)
        reply = self.executor.handle("retake", {**identity, "source": source, **data})
        return reply, self.executor.computation({**identity, **reply})

    def test_an_encoded_upload_can_be_cut_and_continued(self):
        encoded = self.encode()
        self.assertEqual(encoded["frames"], FRAMES)
        self.assertEqual(self.pipeline.calls, [])
        reply, branch = self.retake(encoded["checkpoint"], seed=7, seconds=4)
        self.assertEqual(reply["samples"], 100 * SAMPLES_PER_FRAME)
        self.assertEqual(branch.state["ids"], [FIRST + token for token in range(100)])
        self.assertNotIn("lm_complete", branch.state)
        self.assertEqual(branch.timeline.latent.shape, (100, 128))
        # The version is a generated song now: it has the loaded model's settings.
        self.assertNotIn("upload", reply["options"])
        self.assertEqual(reply["options"]["loop_depth"], 3)
        self.assertFalse(reply["options"]["abc"])
        self.assertEqual(branch.state["condition"]["duration_seconds"], FRAMES / 25)

    def test_rendering_again_keeps_every_token_and_no_audio(self):
        checkpoint = self.encode()["checkpoint"]
        self.options["caption"] = "Jazz"  # described again after the encoding
        self.executor.info["hissyfilter"] = True
        reply, branch = self.retake(checkpoint, seed=7, rerender=True, hissyfilter=0.5)
        self.assertEqual(reply["samples"], 0)
        self.assertEqual(reply["options"]["hissyfilter"], 0.5)
        self.assertTrue(branch.state["lm_complete"])
        self.assertEqual(len(branch.state["music_tokens"]), FRAMES)
        self.assertEqual(branch.state["condition"]["caption"], "Jazz")

    def test_what_a_new_version_needs(self):
        with self.assertRaisesRegex(ValueError, "Encode the uploaded song first"):
            self.retake(None, seed=1, seconds=0)
        checkpoint = self.encode()["checkpoint"]
        with self.assertRaisesRegex(ValueError, "acemusic setup --audio-encoder"):
            self.retake(checkpoint, seed=1, rerender=True, hissyfilter=1)
        self.options["caption"] = " "
        with self.assertRaisesRegex(ValueError, "Describe the uploaded song first"):
            self.retake(checkpoint, seed=1, rerender=True)

    def test_a_full_gpu_unloads_the_models_and_loads_them_again(self):
        (self.executor.args.models / AUDIO_ENCODER / "full").touch()
        self.assertEqual(self.encode()["frames"], FRAMES)
        self.assertEqual(self.pipeline.calls, [("stop", "lm", "dit"), ("start", "lm", "dit"), "ready"])

    def test_the_models_cannot_be_replaced_until_they_are_loaded_again(self):
        (self.executor.args.models / AUDIO_ENCODER / "full").touch()
        refused = []

        def reloading():
            self.assertIsNone(self.executor.encoder)
            for op in ("initialize", "profile"):
                with self.assertRaisesRegex(ValueError, "Wait until the song has been encoded"):
                    self.executor.handle(op, {"weight_bits": 4, "id": "p"})
                refused.append(op)

        with patch.object(self.pipeline, "wait_ready", reloading):
            self.encode()
        self.assertEqual(refused, ["initialize", "profile"])
        self.assertFalse(self.executor.encoding)

    def test_a_version_records_both_loras(self):
        checkpoint = self.encode()["checkpoint"]
        loras = {slot: {"name": slot, "sha256": "0" * 64, "scale": 0.5} for slot in ("lora", "dit_lora")}
        self.executor.info.update(loras)
        reply, _ = self.retake(checkpoint, seed=7, rerender=True)
        self.assertEqual({slot: reply["options"].get(slot) for slot in loras}, loras)

    def test_missing_weights_name_the_command(self):
        (self.executor.args.models / AUDIO_ENCODER / ENCODER_FILES[0]).unlink()
        with self.assertRaisesRegex(ValueError, "acemusic setup --audio-encoder.*ms2_latent_encoder"):
            self.encode()


class EncodedStateTests(unittest.TestCase):
    def test_the_plan_reads_back_as_the_model_writes_it(self):
        state = describe(encoded_state(range(500), FIRST), {"caption": "Slow: a waltz", "lyrics": ""})
        self.assertEqual(
            parse_cot_metadata(state["plan"]), {"caption": "Slow: a waltz", "duration": 20, "language": "zxx"}
        )

    def test_the_language_model_writes_the_missing_prompt(self):
        class Model(LMStages):
            first, last = FIRST, FIRST + 32767
            cancel_file_watched = False

            def __init__(self):
                pass

            def encode(self, text):
                self.text = text
                return [1, 2]

            def sample(self, state, **_):
                state["ids"].append(FIRST)
                state["music_tokens"].append(0)
                return "stop", None

        model, events = Model(), []
        options = validate_options({"caption": "Folk", "lyrics": "la", "abc": False, "seed": 1})
        state = describe(encoded_state([5, 6], FIRST), options)
        state.pop("lm_complete")
        cancel = SimpleNamespace(exists=lambda: False)
        result = model.run_stages({"options": options, "state": state}, cancel, lambda *a, **k: events.append((a, k)))
        self.assertEqual(result, {"status": "complete", "music_frames": 3})
        self.assertEqual(state["prefix"], [1, 2])
        self.assertTrue(model.text.endswith(state["plan"] + "\n\n"))
        self.assertIn("use_abc: false", model.text)

    def test_hissyfilter_is_stored_only_when_on(self):
        for value in (None, "", False, 0):
            self.assertNotIn("hissyfilter", validate_options({"caption": "x", "hissyfilter": value}))
        self.assertEqual(validate_options({"caption": "x", "hissyfilter": "1"})["hissyfilter"], 1.0)
        for value in (-0.1, 1.1, float("nan")):
            with self.assertRaisesRegex(ValueError, "between 0 and 1"):
                validate_options({"caption": "x", "hissyfilter": value})


class TorchTests(unittest.TestCase):
    def setUp(self):
        try:
            import torch
        except ImportError:
            self.skipTest("PyTorch is not installed")
        self.torch = torch

    def test_tokenizer_windows_cover_the_song_once(self):
        from acemusic.backend.pytorch.audio_tokenizer import prompt, windows

        self.assertEqual(windows(10), [0])
        self.assertEqual(windows(5000), [0])
        self.assertEqual(windows(5001), [0, 1])
        self.assertEqual(windows(9100), [0, 4000, 4100])
        before, after = prompt("Folk", "")
        self.assertTrue(before.endswith("<|im_start|>user\n# Caption\nFolk\n\n# Audio\n"))
        self.assertEqual(after, "<|im_end|>\n<|im_start|>assistant\n\n")

    def test_the_streamed_filter_equals_the_whole_song(self):
        from acemusic.backend.post_filter import FRAME, FilteredDecoder
        from acemusic.backend.pytorch.hissyfilter import Hissyfilter

        torch = self.torch
        torch.manual_seed(1)
        model = Hissyfilter(8).eval().requires_grad_(False)
        audio = torch.randn(150 * FRAME, 2) * 0.1

        class Decoder:
            def iter_pcm(self, latent, *, start_sample=0):
                for start in range(0, len(audio), 112 * FRAME):
                    piece = audio[max(start, start_sample) : start + 112 * FRAME]
                    if len(piece):
                        yield piece

            def decode(self, latent, *, start_sample=0):
                return audio[start_sample:]

        decoder = FilteredDecoder(Decoder(), model, 0.5)
        latent = torch.zeros(150, 128)
        whole = decoder.decode(latent)
        first = next(decoder.iter_pcm(latent))
        self.assertEqual(len(first) % FRAME, 0)
        joined = torch.cat([first, decoder.decode(latent, start_sample=len(first))])
        self.assertEqual(joined.shape, audio.shape)
        self.assertGreater(float((whole - audio).abs().max()), 1e-3)
        self.assertLess(float((joined - whole).abs().max()), 1e-5)
        self.assertEqual(len(decoder.decode(latent, start_sample=len(audio))), 0)


if __name__ == "__main__":
    unittest.main()
