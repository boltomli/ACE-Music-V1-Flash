"""Decode audio latents to 48 kHz stereo with the native PyTorch spectral model."""

import json
import os
from pathlib import Path

import torch
from safetensors import safe_open
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.parametrize import remove_parametrizations

from ...host.accelerator import is_gpu_type
from . import compiled
from .compiled import Compiled
from .audio_decoder_model import SnakeBeta1d, SnakeBeta2d, SpecDecoder, istft_center_true


class _FoldedSnake(nn.Module):
    """Apply the alpha and inverse-beta factors stored in the portable weight bundle."""

    def __init__(self, snake):
        super().__init__()
        self.register_buffer("alpha", torch.empty_like(snake.alpha))
        self.register_buffer("inverse_beta", torch.empty_like(snake.beta))
        self.shape = (1, -1, 1) if isinstance(snake, SnakeBeta1d) else (1, 1, 1, -1)

    def forward(self, x):
        alpha = self.alpha.view(self.shape)
        inverse_beta = self.inverse_beta.view(self.shape)
        # One in-place tensor instead of four elementwise results.
        y = x * alpha
        torch.sin(y, out=y)
        y.mul_(y).mul_(inverse_beta).add_(x)
        return y


def _load_folded(model, path):
    """Undo the bundle's convolution axis permutation without requantizing weights."""
    with safe_open(str(path), framework="pt", device="cpu") as weights:
        state = {name: weights.get_tensor(name) for name in weights.keys()}
    for name, module in list(model.named_modules()):
        if isinstance(module, (SnakeBeta1d, SnakeBeta2d)):
            model.set_submodule(name, _FoldedSnake(module))
        elif isinstance(module, (nn.Conv1d, nn.Conv2d, nn.ConvTranspose2d)):
            remove_parametrizations(module, "weight", leave_parametrized=True)
            key = name + ".weight"
            value = state[key]
            if value.ndim == 2:
                value = value.reshape(module.weight.shape)
            elif isinstance(module, nn.ConvTranspose2d):
                value = value.permute(3, 0, 1, 2)
            else:
                value = value.permute(0, 3, 1, 2)
            state[key] = value.contiguous()
    model.load_state_dict(state, assign=True)


def _overlap_add(frames, length):
    """Sum a standard decoder chunk in the same order as torch.istft(center=True)."""
    size = 4096 + (frames.shape[1] - 1) * 480
    summed = torch.ops.aten.unfold_backward(frames, [frames.shape[0], size], 1, 4096, 480)
    return summed[:, 2048 : 2048 + length]


def _cuda_istft(spectrum, window, envelope):
    frames = torch.fft.irfft(spectrum.transpose(1, 2), n=4096)
    return _overlap_add(frames * window, envelope.shape[1]) / envelope


class AceMusicFlashAudioDecoder:
    """Native stereo decoder with the streaming player's chunk ownership convention.

    Pass the distributed decoder directory (config.json and weights.safetensors).
    """

    def __init__(self, assets: Path, device):
        assets = Path(assets)
        self.device = torch.device(device)
        config = json.loads((assets / "config.json").read_text())

        # Build shapes without allocating or initializing a second full decoder.
        with torch.device("meta"):
            self.model = SpecDecoder(C0=config["width"])
        _load_folded(self.model, assets / "weights.safetensors")
        self.window = torch.hann_window(config.get("fft_size", 4096)).to(self.device)
        self.model.requires_grad_(False).eval()
        # The network runs in float16 on CUDA (and Moore Threads' MUSA) and on Intel GPUs by
        # default. On CUDA that is about 2.5 times faster with half the weights and activations,
        # 54 dB from the float32 output on a test window; on an Intel Arc iGPU a 30 s song
        # decoded in 35 s instead of 51 s, 55 dB from the float32 output.
        # ACEMUSIC_DECODER_HALF=0 keeps it in float32. The inverse STFT stays float32.
        gpu = is_gpu_type(self.device.type) or self.device.type == "xpu"
        self.half = gpu and os.environ.get("ACEMUSIC_DECODER_HALF", "1") == "1"
        # Convert before the upload: converting on the GPU holds the float32 weights there
        # too, which put an 8 GB card over the low-VRAM cap of 3.5 GiB while it loaded.
        if self.half:
            self.model.half()
        self.model.to(self.device)
        self.chunk = config.get("chunk_frames", 128)
        # TorchInductor by default (compiled.py, ACEMUSIC_COMPILE=0 to turn it off). Every
        # chunk but a short song's only one has chunk_frames frames, so the network is
        # compiled for that shape alone.
        self.forward = (
            Compiled(self.model, "audio decoder", dynamic=False)
            if compiled.enabled(self.device, default=True)
            else self.model
        )
        self.overlap = config.get("chunk_overlap", 32)
        self.samples_per_latent = config.get("samples_per_latent", 1920)
        self._envelope = None

    def _istft(self, spectrum, length):
        # Only full-size CUDA chunks reuse the same Hann overlap. Leave short songs,
        # nonstandard configs and other accelerators on the reference implementation.
        if (
            self.window.device.type != "cuda"
            or not torch.version.cuda
            or self.window.shape != (4096,)
            or self.window.dtype != torch.float32
            or length != 128 * 1920
            or spectrum.shape != (2, 2049, 512)
            or self._envelope is False
            or not hasattr(torch.ops.aten, "unfold_backward")
        ):
            return istft_center_true(spectrum, 4096, 480, 4096, self.window, length)

        if self._envelope is None:
            # Check once against the actual CUDA build before reusing the envelope.
            reference = istft_center_true(spectrum, 4096, 480, 4096, self.window, length)
            try:
                envelope = _overlap_add(self.window.square().expand(1, 512, -1), length)
                candidate = _cuda_istft(spectrum, self.window, envelope)
                self._envelope = envelope if torch.equal(candidate, reference) else False
            except (NotImplementedError, TypeError):
                self._envelope = False
            return reference
        return _cuda_istft(spectrum, self.window, self._envelope)

    @torch.inference_mode()
    def _decode_chunk(self, latent):
        """Run the trained spectral head and the same centered inverse STFT as the reference."""
        features = latent.T.unsqueeze(0)
        network = self.forward if len(latent) == self.chunk else self.model
        left, right = network(features.half() if self.half else features)
        stereo = torch.cat((left, right), dim=0).float()
        spectrum = torch.complex(stereo[:, 0], stereo[:, 1]).transpose(1, 2)
        spectrum = F.pad(spectrum, (0, 0, 0, 1))  # the head omits the Nyquist bin
        waveforms = self._istft(spectrum, len(latent) * self.samples_per_latent)
        return waveforms.transpose(0, 1).contiguous()

    def iter_pcm(self, latent, *, start_sample=0):
        """Yield stable consecutive [samples, 2] tensors starting at a window-local offset."""
        latent = torch.as_tensor(latent, device=self.device, dtype=torch.float32)
        total = len(latent)
        spl = self.samples_per_latent
        if not 0 <= start_sample <= total * spl:
            raise ValueError("start_sample outside latent window")
        if start_sample == total * spl:
            return
        last = max(0, total - self.chunk)
        starts = list(range(0, last, self.chunk - self.overlap)) + [last]
        position = start_sample
        for start in starts:
            end = min(total, start + self.chunk)
            stable_end = end if start == last else end - self.overlap // 2
            if stable_end * spl <= position:
                continue
            # Once published, earlier samples remain owned by their original chunk,
            # including when the last chunk is aligned to the end of a short tail.
            audio = self._decode_chunk(latent[start:end])
            yield audio[position - start * spl : (stable_end - start) * spl]
            position = stable_end * spl

    def decode(self, latent, *, start_sample=0):
        """Render the requested suffix as one contiguous [samples, 2] tensor."""
        pieces = list(self.iter_pcm(latent, start_sample=start_sample))
        return torch.cat(pieces) if pieces else self.window.new_empty((0, 2))
