"""Test the standalone SheetSage2 runner without installing model packages."""

import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, call, patch

from acemusic.cover import sheetsage2_runner as runner


class CoverMemoryTests(unittest.TestCase):
    def run_transcription(self, device):
        torch = Mock()
        torch.cuda.is_available.return_value = device == "cuda"
        torch.backends.mps.is_available.return_value = device == "mps"
        transformers = Mock()
        model = transformers.AutoModel.from_pretrained.return_value.eval.return_value.to.return_value

        def transcribe(audio, **options):
            if device == "mps":
                progress = options["progress"]
                progress({"stage": "encoding"})
                torch.mps.empty_cache.assert_not_called()
                for count in (64, 128):
                    progress({"stage": "decoding", "tokens": count})
                progress({"stage": "complete"})
            else:
                self.assertNotIn("progress", options)
            return {"abc": "X:1"}

        model.transcribe.side_effect = transcribe
        with TemporaryDirectory() as folder:
            args = [
                "runner",
                "--root",
                folder,
                "--audio",
                "song.flac",
                "--out",
                folder,
                "--result",
                str(Path(folder) / "result.json"),
            ]
            modules = {"torch": torch, "transformers": transformers}
            with (
                patch.dict(sys.modules, modules),
                patch.object(sys, "argv", args),
                patch.object(runner, "enable_musa"),
                patch.object(runner, "audio_seconds", return_value=275),
            ):
                runner.main()
        model.transcribe.assert_called_once()
        return torch.mps.method_calls

    def test_metal_releases_buffers_at_each_decoding_report(self):
        self.assertEqual(self.run_transcription("mps"), [call.synchronize(), call.empty_cache()] * 2)

    def test_other_devices_keep_existing_arguments(self):
        for device in ("cpu", "cuda"):
            with self.subTest(device=device):
                self.assertEqual(self.run_transcription(device), [])
