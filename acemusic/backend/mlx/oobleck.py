"""MLX stereo Oobleck decoder for both original YuE2 and Diffusers ACE-Step VAEs."""

import mlx.core as mx
import numpy as np

from .weights import tensors
from ...timeline import SAMPLES_PER_FRAME
from ..yue2 import HALO, TILE


class Oobleck:
    def __init__(self, root, *, prefix="decoder."):
        self.root = root
        self.w = {k: v.astype(mx.float32) for k, v in tensors(root).items() if k.startswith(prefix)}
        self.native = "decoder.layers.0.weight_v" in self.w
        for key in list(self.w):
            if key.endswith(".weight_v"):
                v = self.w.pop(key)
                g = self.w.pop(key[:-1] + "g")
                self.w[key[:-2]] = v * g * mx.rsqrt(mx.sum(v * v, axis=(1, 2), keepdims=True))
            elif key.endswith((".alpha", ".beta")):
                self.w[key] = mx.exp(self.w[key].reshape(-1))
        mx.eval(self.w)

    def conv(self, x, key, dilation=1, stride=1):
        w = self.w[key + ".weight"]
        if stride > 1:
            y = mx.conv_transpose1d(x, w.transpose(1, 2, 0), stride=stride, padding=(stride + 1) // 2)
        else:
            y = mx.conv1d(x, w.transpose(0, 2, 1), dilation=dilation, padding=dilation * (w.shape[-1] // 2))
        return y + self.w.get(key + ".bias", 0)

    def snake(self, x, key):
        return x + mx.sin(x * self.w[key + ".alpha"]) ** 2 / (self.w[key + ".beta"] + 1e-9)

    def forward(self, latent):
        x = self.conv(mx.array(latent, mx.float32)[None], "decoder.layers.0" if self.native else "decoder.conv1")
        strides = (6, 5, 4, 4, 2, 2) if self.native else (10, 6, 4, 4, 2)
        for i, stride in enumerate(strides):
            block = f"decoder.layers.{i + 1}.layers." if self.native else f"decoder.block.{i}."
            x = self.snake(x, block + ("0" if self.native else "snake1"))
            x = self.conv(x, block + ("1" if self.native else "conv_t1"), stride=stride)
            # Bound the lifetime of the upsampling graph before the high-rate
            # residual blocks. No filter coefficients or receptive fields change.
            if i >= 3:
                mx.eval(x)
            for j, dilation in enumerate((1, 3, 9)):
                prefix = block + (f"{j + 2}.layers." if self.native else f"res_unit{j + 1}.")
                a, b, c, d = ("0", "1", "2", "3") if self.native else ("snake1", "conv1", "snake2", "conv2")
                y = self.conv(self.snake(x, prefix + a), prefix + b, dilation)
                x = x + self.conv(self.snake(y, prefix + c), prefix + d)
        x = self.snake(x, "decoder.layers.7" if self.native else "decoder.snake1")
        return self.conv(x, "decoder.layers.8" if self.native else "decoder.conv2")[0]

    def decode(self, latent, *, core=TILE // 2):
        # Bound temporary activations. Only the final YuE2 tile loses 64 samples.
        parts = []
        for start in range(0, len(latent), core):
            left = max(0, start - HALO)
            tile = self.forward(latent[left : start + core + HALO])
            offset = (start - left) * SAMPLES_PER_FRAME
            parts.append(np.asarray(tile[offset : offset + core * SAMPLES_PER_FRAME]))
        audio = np.concatenate(parts)
        if not np.isfinite(audio).all():
            raise FloatingPointError("Invalid VAE output")
        return np.clip(audio, -1, 1) if self.native else audio
