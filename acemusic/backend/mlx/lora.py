"""Apply local adapters before quantization, or alongside pre-quantized MLX layers."""

import mlx.core as mx
import mlx.nn as nn

from ...lora import read


def _merge(name, weight, pair):
    pair.check(name, weight.shape)
    delta = pair.b.astype(mx.float32) @ pair.a.astype(mx.float32)
    merged = (weight.astype(mx.float32) + pair.factor * delta).astype(weight.dtype)
    # Do not retain a second complete set of weights in the lazy graph.
    mx.eval(merged)
    return merged


def merge(model, weights):
    for name, pair in read(model, "mlx").items():
        if name not in weights:
            raise ValueError(f"{model} has no LoRA target {name}")
        weights[name] = _merge(name, weights[name], pair)


class AdaptedLinear(nn.Module):
    """Leave the original packed weights and scales untouched."""

    def __init__(self, base, pair):
        super().__init__()
        self.base = base
        self.a = pair.a.astype(base.scales.dtype)
        self.b = (pair.b * pair.factor).astype(base.scales.dtype)

    def __call__(self, x):
        return self.base(x) + (x @ self.a.T) @ self.b.T


def flash(tower):
    for name, pair in read("flash", "mlx").items():
        _, index, block, projection, _ = name.split(".")
        module = getattr(tower.layers[int(index)], block)
        linear = getattr(module, projection)
        if isinstance(linear, nn.QuantizedLinear):
            pair.check(name, (linear.weight.shape[0], linear.scales.shape[1] * linear.group_size))
            setattr(module, projection, AdaptedLinear(linear, pair))
        else:
            linear.weight = _merge(name, linear.weight, pair)
