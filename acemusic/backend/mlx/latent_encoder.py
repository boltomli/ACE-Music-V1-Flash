"""MS2 latent encoder on MLX: the network of ``pytorch/latent_encoder.py``, which describes it.

Runs in float32 with the tensors in ``[batch, time, frequency, channels]`` order.
"""

from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import numpy as np

from .audio_decoder import STRIDES
from .spectral import istft, stft

FRAME = 1920
HOP = 480
WIDE = 2 * 4 * 1024
FINE = 16 * 7 * 2 * 2
NARROW = (8, 12, 12, 12, 12, 16, 24)
DILATIONS = (1, 2, 4, 1, 2, 4)


def _layers(path):
    """PyTorch weights in MLX's order: convolution kernels keep their input channels last."""
    return {
        name: mx.moveaxis(value, 1, -1) if value.ndim in (3, 4) else value for name, value in mx.load(str(path)).items()
    }


def _phasor(value, floor):
    return value / (mx.abs(value) + floor)


def _advance(unit):
    """Phase advance between adjacent hops as unit phasors, continuous through wraps."""
    return unit * mx.conj(mx.pad(unit[:, :-1], [(0, 0), (1, 0), (0, 0)]))


def _parts(value):
    return mx.stack((mx.real(value), mx.imag(value)), axis=-1)


class LowDecoder:
    """The audio decoder's mid channel below about 375 Hz, from its lowest frequency bins only."""

    def __init__(self, assets):
        self.w = {
            name: value.astype(mx.float32) for name, value in mx.load(str(Path(assets) / "weights.safetensors")).items()
        }

    def linear(self, name, x):
        return x @ self.w[name + ".weight"].T + self.w[name + ".bias"]

    def snake(self, name, x):
        """The factors are per channel (1-D) or for the lowest bins (2-D)."""
        alpha, inverse_beta = self.w[name + ".alpha"], self.w[name + ".inverse_beta"]
        if x.ndim == 4:
            alpha, inverse_beta = (value[: x.shape[2], None] for value in (alpha, inverse_beta))
        return x + inverse_beta * mx.square(mx.sin(x * alpha))

    def block(self, name, x, stride):
        shortcut = self.linear(f"{name}.projection", x)
        for axis, step in enumerate(stride, 1):
            shortcut = mx.repeat(shortcut, step, axis=axis) if step > 1 else shortcut
        x = self.snake(f"{name}.act", x)
        x = mx.conv2d(x, self.w[f"{name}.conv1.weight"], padding=1) + self.w[f"{name}.conv1.bias"]
        x = self.snake(f"{name}.act", x)
        weight = self.w[f"{name}.transposed_conv.weight"]
        padding = tuple((size - step) // 2 for size, step in zip(weight.shape[1:3], stride, strict=True))
        x = mx.conv_transpose2d(x, weight, stride=stride, padding=padding) + self.w[f"{name}.transposed_conv.bias"]
        return x[:, : shortcut.shape[1], : shortcut.shape[2]] + shortcut

    def __call__(self, z):
        batch, frames, _ = z.shape
        name = "bottleneck_block"
        h = self.linear(f"{name}.conv1", self.snake(f"{name}.act", z))
        h = self.linear(f"{name}.conv2", self.snake(f"{name}.act2", h)) + self.linear(f"{name}.shortcut", z)
        h = self.block("pre_split_block", h.reshape(batch, frames, -1, 8).transpose(0, 1, 3, 2), (1, 1))
        h = mx.concatenate(mx.split(h, 2, axis=-1), axis=0)
        for index, (stride, bins) in enumerate(zip(STRIDES, NARROW, strict=True)):
            h = self.block(f"decoder_stream.{index}", h[:, :, :bins], stride)
        h = (mx.conv2d(h, self.w["output_conv.weight"], padding=3) + self.w["output_conv.bias"])[:, :, :32]
        left, right = mx.split(h[..., 0] + 1j * h[..., 1], 2)
        # One silent frame at the end, as the reference pads it.
        spectrum = mx.pad((left + right) * 0.5, [(0, 0), (0, 1), (0, 2049 - 32)])
        return istft(spectrum, 4096, HOP, frames * FRAME)


class LatentEncoder:
    def __init__(self, weights, decoder):
        self.w = _layers(weights)
        self.decoder = LowDecoder(decoder)

    def linear(self, name, x):
        return x @ self.w[name + ".weight"].T + self.w[name + ".bias"]

    def norm(self, name, x):
        return mx.fast.layer_norm(x, self.w[name + ".weight"], self.w[name + ".bias"], 1e-5)

    def conv(self, name, x, **options):
        return mx.conv_general(x, self.w[name + ".weight"], **options) + self.w[name + ".bias"]

    def group_norm(self, name, x):
        """Eight groups over all cells, as ``torch.nn.GroupNorm``."""
        batch, *cells, channels = x.shape
        y = x.reshape(batch, -1, 8, channels // 8).transpose(0, 2, 1, 3).reshape(batch, 8, -1)
        y = mx.fast.layer_norm(y, None, None, 1e-5)
        y = y.reshape(batch, 8, -1, channels // 8).transpose(0, 2, 1, 3).reshape(batch, *cells, channels)
        return y * self.w[name + ".weight"] + self.w[name + ".bias"]

    def down(self, name, x, stride):
        x = self.conv(f"{name}.down", x, stride=stride, padding=1)
        h = self.conv(f"{name}.local.2", nn.silu(self.group_norm(f"{name}.local.0", x)), padding=1)
        return x + self.conv(f"{name}.local.5", nn.silu(self.group_norm(f"{name}.local.3", h)))

    def time_block(self, name, x, dilation):
        a, b = mx.split(self.linear(f"{name}.expand", self.norm(f"{name}.pre", x)), 2, axis=-1)
        a = self.conv(f"{name}.conv", a, padding=2 * dilation, kernel_dilation=dilation, groups=a.shape[-1])
        return x + self.linear(f"{name}.out", nn.silu(a) * b)

    def trunk(self, x):
        """Audio [B, 2, T * 1920] to latent [B, T, 128]."""
        b, _, samples = x.shape
        t = samples // FRAME
        ms = mx.stack((x.mean(axis=1), (x[:, 0] - x[:, 1]) * 0.5), axis=1).reshape(2 * b, samples)
        spec = stft(ms, 4096, HOP)[:, : 4 * t, :2048]
        mag = mx.abs(spec)
        comp = spec / mx.power(mag + 1e-4, 0.7)
        low = _parts(comp[::2, :, :64]).reshape(b, t, -1)
        unit = spec / (mag + 1e-4)
        planes = mx.concatenate((_parts(comp), _parts(_advance(unit))), axis=-1)
        mm, sm = mag[0::2], mag[1::2]
        ratio = mx.log((sm + 1e-4) / (mm + 1e-4)) / 4
        stereo = mx.concatenate(
            (_parts(unit[1::2] * mx.conj(unit[0::2])), mx.stack((ratio, sm / (mm + sm + 1e-4)), axis=-1)), axis=-1
        )
        h = mx.concatenate((planes[0::2], planes[1::2], stereo), axis=-1).reshape(b, 4 * t, 512, 48)
        wide = mx.power(mag + 1e-4, 0.3).reshape(2 * b, 4 * t, 1024, 2).mean(axis=-1)
        wide = wide.reshape(b, 2, t, 4, 1024).transpose(0, 2, 1, 3, 4).reshape(b, t, WIDE)
        for name, stride in (("joint.0", (1, 4)), ("joint.1", (1, 4)), ("fuse.0", (2, 2)), ("fuse.1", (2, 2))):
            h = self.down(name, h, stride)
        h = h.transpose(0, 1, 3, 2).reshape(b, t, -1)
        h = self.linear("proj.1", self.norm("proj.0", h)) + self.linear("low", low)
        h = h + self.linear("wide.1", self.norm("wide.0", wide))
        for sequence in ("seq", "seq2"):
            for index, dilation in enumerate(DILATIONS):
                h = self.time_block(f"{sequence}.{index}", h, dilation)
        return self.w["mean"] + self.w["std"] * self.linear("head.1", self.norm("head.0", h))

    def patch_features(self, x, z):
        """Inputs of the bass patch, [B, T, 960]."""
        b, t, _ = z.shape
        mid = x.mean(axis=1)
        s = stft(mid, 4096, HOP)[:, :-1, :16]
        features = [
            (z - self.w["mean"]) / self.w["std"],
            _parts(s / mx.power(mx.abs(s) + 1e-4, 0.7)).reshape(b, t, 128),
        ]
        a = stft(mid, 16384, FRAME)[:, :-1, :32]
        a = mx.concatenate((a / mx.power(mx.abs(a) + 1e-4, 0.7), 3 * _advance(_phasor(a, 2))), axis=-1)
        features.append(_parts(a).reshape(b, t, 128))
        f = stft(mid, 2048, 120)[:, : 16 * t, :7]
        f = mx.concatenate((f / mx.power(mx.abs(f) + 1e-4, 0.7), _advance(_phasor(f, 1e-3))), axis=-1)
        features.append(_parts(f).reshape(b, t, FINE))
        p = stft(self.decoder(z), 4096, HOP)[:, :-1, :16]
        difference = (s - p) / mx.power(1 + mx.abs(s) + mx.abs(p), 0.65)
        features.append(2 * _parts(difference).reshape(b, t, 128))
        return mx.concatenate(features, axis=-1)

    def forward(self, x):
        z = self.trunk(x)
        h = nn.silu(self.conv("bass_patch.0", self.patch_features(x, z), padding=1))
        h = nn.silu(self.conv("bass_patch.2", h, padding=1))
        correction = self.conv("bass_patch.4", h)
        subspace = self.w["subspace"]
        return z + ((correction * self.w["std"]) @ subspace) @ subspace.T

    def __call__(self, audio, window=96, context=16):
        """NumPy audio [2, samples] at 48 kHz to latent [ceil(samples / 1920), 128], in windows."""
        audio = np.pad(audio, [(0, 0), (0, -audio.shape[-1] % FRAME)])
        total = audio.shape[-1] // FRAME
        out = []
        for start in range(0, total, window):
            left, right = max(0, start - context), min(total, start + window + context)
            z = self.forward(mx.array(audio[None, :, left * FRAME : right * FRAME]))[0]
            out.append(np.asarray(z[start - left : start - left + min(window, total - start)]))
        return np.concatenate(out)
