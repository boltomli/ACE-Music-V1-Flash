"""Hissyfilter on MLX: the network of ``pytorch/hissyfilter.py``, which describes it.

The convolutions run in float16, the spectra and the gain in float32.
"""

import mlx.core as mx
import mlx.nn as nn

from ..post_filter import CHUNK, FADE, MARGIN, lazy, spans
from .spectral import istft, stft

DILATIONS = ((1, 1), (2, 1), (4, 2), (8, 1), (16, 4), (1, 2), (2, 1), (4, 1), (8, 2), (16, 1))  # time, frequency


class Hissyfilter:
    def __init__(self, weights, dtype=mx.float16):
        self.dtype = dtype
        # The network's kernels are [frequency, time]; the tensors here are [batch, frequency, time, channels].
        self.w = {
            name: (mx.moveaxis(value, 1, -1) if value.ndim == 4 else value).astype(dtype)
            for name, value in weights.items()
        }

    def conv(self, name, x, **options):
        return mx.conv_general(x, self.w[name + ".weight"], **options) + self.w[name + ".bias"]

    def gain(self, spectrum, strength):
        """Complex [2, time, frequency] to its complex gain."""
        magnitude = mx.abs(spectrum)
        compressed = spectrum / mx.power(magnitude + 1e-5, 0.7)
        x = mx.concatenate((mx.real(compressed), mx.imag(compressed), mx.log(magnitude + 1e-5) * 0.2))
        h = self.conv("inp", x.transpose(2, 1, 0)[None].astype(self.dtype), padding=1)
        for index, (time, frequency) in enumerate(DILATIONS):
            name = f"blocks.{index}"
            y = mx.fast.layer_norm(h, self.w[f"{name}.norm.norm.weight"], self.w[f"{name}.norm.norm.bias"], 1e-5)
            dilation = (frequency, time)
            y = nn.gelu(self.conv(f"{name}.conv", y, padding=dilation, kernel_dilation=dilation))
            h = h + self.conv(f"{name}.mix", y)
            mx.eval(h)  # the feature maps are large: release each block's before the next
        out = self.conv("out", h, padding=1)[0].astype(mx.float32).transpose(2, 1, 0)
        gain = 1 + out[0:2] + 1j * out[2:4]
        if strength != 1:
            size = mx.power(mx.abs(gain) + 1e-8, strength)
            angle = mx.arctan2(mx.imag(gain), mx.real(gain)) * strength
            gain = size * mx.cos(angle) + 1j * (size * mx.sin(angle))
        return gain

    def once(self, audio, strength):
        """[2, samples] in one pass."""
        mid_side = mx.stack((audio.mean(axis=0), (audio[0] - audio[1]) * 0.5))
        spectrum = stft(mid_side, 4096, 480, reflect=True)
        mid, side = istft(spectrum * self.gain(spectrum, strength), 4096, 480, audio.shape[-1])
        return mx.stack((mid + side, mid - side))

    def apply_filter(self, audio, strength):
        """Filter [samples, 2] of any length; returns the same shape."""
        audio = mx.array(audio).astype(mx.float32).T
        total = audio.shape[-1]
        if total <= 2048:  # shorter than the STFT's own padding
            return audio.T
        if total <= CHUNK:
            return self.once(audio, strength).T
        ramp = mx.linspace(0, 1, FADE)
        out, weights = mx.zeros_like(audio), mx.zeros((total,))
        for start, end in spans(total):
            weight = mx.ones((end - start,))
            if start > 0:
                weight[:MARGIN] = 0
                weight[MARGIN : MARGIN + FADE] = ramp
            if end < total:
                weight[-MARGIN:] = 0
                weight[-MARGIN - FADE : -MARGIN] = ramp[::-1]
            out[:, start:end] += self.once(audio[:, start:end], strength) * weight
            weights[start:end] += weight
            mx.eval(out, weights)
        return (out / mx.maximum(weights, 1e-6)).T

    join = staticmethod(mx.concatenate)


def loader(path):
    """A function from ``(decoder, strength)`` to a filtered decoder; loads the weights once."""
    return lazy(lambda: Hissyfilter(mx.load(str(path))))
