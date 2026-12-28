"""Bit-exactness test for batched stereo inverse STFT in ``AceMusicFlashAudioDecoder``."""

import importlib.util
import unittest
from unittest.mock import patch

if not importlib.util.find_spec("torch"):
    raise unittest.SkipTest("the PyTorch environment provides torch")

import torch  # noqa: E402
from torch.nn import functional as F  # noqa: E402

from acemusic.backend.pytorch.audio_decoder import AceMusicFlashAudioDecoder  # noqa: E402
from acemusic.backend.pytorch.audio_decoder_model import istft_center_true  # noqa: E402


class BatchedStereoIstftTest(unittest.TestCase):
    def cuda_decoder(self):
        decoder = object.__new__(AceMusicFlashAudioDecoder)
        decoder.window = torch.hann_window(4096).cuda()
        decoder._envelope = None
        return decoder

    @unittest.skipUnless(torch.cuda.is_available() and torch.version.cuda, "requires NVIDIA CUDA")
    def test_cuda_reuses_envelope_only_for_full_chunks(self):
        decoder = self.cuda_decoder()
        torch.manual_seed(123)
        for frames in (16, 128, 128, 127, 128):
            spectrum = torch.randn(2, 2049, frames * 4, device="cuda", dtype=torch.complex64)
            spectrum[:, -1] = 0
            length = frames * 1920
            previous = decoder._envelope
            expected = istft_center_true(spectrum, 4096, 480, 4096, decoder.window, length)
            self.assertTrue(torch.equal(decoder._istft(spectrum, length), expected))
            if frames == 128 and previous is None:
                self.assertIsInstance(decoder._envelope, torch.Tensor)
            else:
                self.assertIs(previous, decoder._envelope)

    @unittest.skipUnless(torch.cuda.is_available() and torch.version.cuda, "requires NVIDIA CUDA")
    def test_cuda_mismatch_keeps_reference_for_later_chunks(self):
        decoder = self.cuda_decoder()
        spectrum = torch.zeros(2, 2049, 512, device="cuda", dtype=torch.complex64)
        length = 128 * 1920
        mismatch = torch.ones(2, length, device="cuda")
        with patch("acemusic.backend.pytorch.audio_decoder._cuda_istft", return_value=mismatch) as fast:
            for _ in range(2):
                self.assertEqual(decoder._istft(spectrum, length).count_nonzero().item(), 0)
            fast.assert_called_once()

    def test_batched_stereo_istft_is_bit_identical_to_sequential_channels(self):
        torch.manual_seed(123)
        frames = 16
        spec_frames = frames * 4
        left = torch.randn(1, 2, spec_frames, 2048, dtype=torch.float32)
        right = torch.randn(1, 2, spec_frames, 2048, dtype=torch.float32)
        window = torch.hann_window(4096)

        decoder = object.__new__(AceMusicFlashAudioDecoder)
        decoder.device = torch.device("cpu")
        decoder.half = False
        decoder.chunk = 128
        decoder.samples_per_latent = 1920
        decoder.window = window
        decoder.model = lambda x: (left, right)
        decoder.forward = decoder.model

        latent = torch.zeros(frames, 128, dtype=torch.float32)
        actual = decoder._decode_chunk(latent)

        # Original sequential L/R channel reference.
        ref_channels = []
        for channel in (left, right):
            channel = channel.float()
            spectrum = torch.complex(channel[:, 0], channel[:, 1]).transpose(1, 2)
            spectrum = F.pad(spectrum, (0, 0, 0, 1))
            ref_channels.append(istft_center_true(spectrum, 4096, 480, 4096, window, frames * 1920)[0])
        expected = torch.stack(ref_channels, dim=1)

        self.assertTrue(actual.is_contiguous())
        self.assertEqual(actual.shape, expected.shape)
        self.assertTrue(torch.equal(actual, expected))


if __name__ == "__main__":
    unittest.main()
