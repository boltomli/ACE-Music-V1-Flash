"""Hissyfilter: an optional filter after the Flash audio decoder.

The network reads the decoder output's STFT on the decoder's own grid and returns a complex gain
for every cell of mid and side. A strength ``s`` scales the gain in polar form, so 0.5 is a half
strength filter and not a dry/wet mix, which would comb where the two differ in phase.

Weights: ``hissyfilter.safetensors`` (ACE Music v1 Flash Community License). The network is a port
of the release's ``model.py`` (Apache-2.0) with the same parameter names.
"""

import torch
from safetensors.torch import load_file
from torch import nn
from torch.nn import functional as F

from ..post_filter import CHUNK, FADE, MARGIN, lazy, spans


class ChannelNorm(nn.Module):
    """Layer norm over the channels of each cell, so the output is independent of the length."""

    def __init__(self, channels):
        super().__init__()
        self.norm = nn.LayerNorm(channels)

    def forward(self, h):
        return self.norm(h.permute(0, 2, 3, 1)).permute(0, 3, 1, 2)


class Block(nn.Module):
    def __init__(self, channels, time, frequency):
        super().__init__()
        self.conv = nn.Conv2d(channels, channels, 3, padding=(frequency, time), dilation=(frequency, time))
        self.mix = nn.Conv2d(channels, channels, 1)
        self.norm = ChannelNorm(channels)

    def forward(self, h):
        return h + self.mix(F.gelu(self.conv(self.norm(h))))


class Hissyfilter(nn.Module):
    def __init__(self, channels=48):
        super().__init__()
        self.inp = nn.Conv2d(6, channels, 3, padding=1)
        dilations = ((1, 1), (2, 1), (4, 2), (8, 1), (16, 4), (1, 2), (2, 1), (4, 1), (8, 2), (16, 1))
        self.blocks = nn.Sequential(*(Block(channels, time, frequency) for time, frequency in dilations))
        self.out = nn.Conv2d(channels, 4, 3, padding=1)
        self.register_buffer("window", torch.hann_window(4096), persistent=False)

    def gain(self, spectrum, strength):
        magnitude = spectrum.abs()
        compressed = spectrum / (magnitude + 1e-5).pow(0.7)
        x = torch.cat((compressed.real, compressed.imag, (magnitude + 1e-5).log() * 0.2), 1)
        with torch.autocast("cuda", dtype=torch.bfloat16, enabled=x.is_cuda):
            out = self.out(self.blocks(self.inp(x))).float()
        gain = 1 + torch.complex(out[:, 0:2], out[:, 2:4])
        if strength != 1:
            gain = torch.polar((gain.abs() + 1e-8).pow(strength), gain.angle() * strength)
        return gain

    def once(self, audio, strength):
        """[2, samples] in one pass."""
        mid_side = torch.stack((audio.mean(0), (audio[0] - audio[1]) * 0.5))
        spectrum = torch.stft(mid_side, 4096, 480, window=self.window, return_complex=True)
        spectrum = spectrum * self.gain(spectrum[None], strength)[0]
        mid, side = torch.istft(spectrum, 4096, 480, window=self.window, length=audio.shape[-1])
        return torch.stack((mid + side, mid - side))

    @torch.inference_mode()
    def apply_filter(self, audio, strength):
        """Filter [samples, 2] of any length; returns the same shape on the model's device."""
        audio = torch.as_tensor(audio, device=self.window.device, dtype=torch.float32).T
        total = audio.shape[-1]
        if total <= 2048:  # shorter than the STFT's own padding
            return audio.T
        if total <= CHUNK:
            return self.once(audio, strength).T
        ramp = torch.linspace(0, 1, FADE, device=audio.device)
        out, weights = torch.zeros_like(audio), audio.new_zeros(total)
        for start, end in spans(total):
            weight = audio.new_ones(end - start)
            if start > 0:
                weight[:MARGIN] = 0
                weight[MARGIN : MARGIN + FADE] = ramp
            if end < total:
                weight[-MARGIN:] = 0
                weight[-MARGIN - FADE : -MARGIN] = ramp.flip(0)
            out[:, start:end] += self.once(audio[:, start:end], strength) * weight
            weights[start:end] += weight
        return (out / weights.clamp_min(1e-6)).T

    join = staticmethod(torch.cat)


def loader(path, device):
    """A function from ``(decoder, strength)`` to a filtered decoder; loads the weights once."""

    def load():
        model = Hissyfilter()
        model.load_state_dict(load_file(str(path)))
        return model.to(device).eval().requires_grad_(False)

    return lazy(load)
