"""Functional MLX layers that read original safetensors, without a conversion cache."""

from collections import Counter
import json
import math

import mlx.core as mx
import mlx.nn as nn
import numpy as np


def tensors(root):
    result = {}
    for path in sorted(root.glob("*.safetensors")):
        result.update(mx.load(str(path)))
    if not result:
        raise FileNotFoundError(f"No safetensors in {root}")
    return result


def sinusoid(time, width=256, period=10000):
    phase = mx.array(time, mx.float32).reshape(-1, 1)
    phase = phase * mx.exp(mx.arange(width // 2) * (-2 * math.log(period) / width))
    return mx.concatenate([mx.cos(phase), mx.sin(phase)], axis=-1)


def attend(q, k, v, mask=None, scale=None):
    y = mx.fast.scaled_dot_product_attention(q, k, v, scale=scale or q.shape[-1] ** -0.5, mask=mask)
    return y.transpose(0, 2, 1, 3).reshape(q.shape[0], q.shape[2], -1)


class Weights:
    def __init__(self, values):
        self.w = values
        self.quantized = {}

    def quantize(self, bits, eligible):
        if bits == 16:
            return
        if bits not in (4, 8):
            raise ValueError("Expected 4, 8 or 16 bits")
        for name in list(self.w):
            if name.endswith(".weight") and eligible(name) and self.w[name].ndim == 2:
                # Materialize each matrix before releasing the original on low-memory Macs.
                weight = self.w.pop(name)
                packed = mx.quantize(weight, bits=bits)
                mx.eval(*packed)
                self.quantized[name[:-7]] = bits, packed

    def linear(self, name, x):
        if name in self.quantized:
            bits, packed = self.quantized[name]
            y = mx.quantized_matmul(x, *packed, bits=bits)
        else:
            y = x @ self.w[name + ".weight"].T
        return y + self.w.get(name + ".bias", 0)

    def norm(self, name, x, eps=1e-6):
        return mx.fast.rms_norm(x, self.w[name + ".weight"], eps)

    def mlp(self, name, x):
        gated = nn.silu(self.linear(name + ".gate_proj", x)) * self.linear(name + ".up_proj", x)
        return self.linear(name + ".down_proj", gated)

    def attention(
        self, name, x, *, context=None, dim=128, base=1e6, mask=None, previous=None, cache=None, incremental=None
    ):
        def project(key, source):
            y = self.linear(f"{name}.{key}_proj", source)
            y = y.reshape(*source.shape[:2], -1, dim).transpose(0, 2, 1, 3)
            if key != "v":
                y = self.norm(f"{name}.{key}_norm", y)
                if base:
                    offset = previous[0].shape[2] if previous else incremental.offset if incremental else 0
                    y = mx.fast.rope(y, dim, traditional=False, base=base, scale=1.0, offset=offset)
            return y

        source = x if context is None else context
        q, k, v = project("q", x), project("k", source), project("v", source)
        if incremental is not None:
            k, v = incremental.update_and_fetch(k, v)
        elif previous:
            k = mx.concatenate([previous[0], k], axis=2)
            v = mx.concatenate([previous[1], v], axis=2)
        if cache is not None:
            cache.append((k, v))
        return self.linear(name + ".o_proj", attend(q, k, v, mask))


def penalize_window(scores, history, penalty):
    """YuE2 applies the penalty once per occurrence, including repeated IDs."""
    counts = Counter(history)
    if not counts or penalty == 1:
        return scores
    ids = mx.array(list(counts))
    factor = mx.power(float(penalty), mx.array(list(counts.values())))
    values = scores[ids]
    scores[ids] = mx.where(values < 0, values * factor, values / factor)
    return scores


class Qwen(Weights):
    """Shared causal tower for 5 Hz codes, text embeddings and YuE2 prefix K/V."""

    def __init__(self, root, bits=16):
        cfg = json.loads((root / "config.json").read_text())
        super().__init__(tensors(root))
        self.prefix = "model." if "model.embed_tokens.weight" in self.w else ""
        self.depth = cfg["num_hidden_layers"]
        self.base = cfg.get("rope_theta", 1e6)
        self.quantize_ar(bits)

    def quantize_ar(self, bits):
        self.quantize(bits, lambda key: ".nar_" not in key and (".layers." in key or key == "lm_head.weight"))

    def forward(self, ids, incremental=None):
        x = self.w[self.prefix + "embed_tokens.weight"][mx.array([ids])]
        cache = []
        for i in range(self.depth):
            p = f"{self.prefix}layers.{i}."
            h = self.norm(p + "input_layernorm", x)
            x = x + self.attention(
                p + "self_attn",
                h,
                base=self.base,
                mask="causal",
                incremental=incremental[i] if incremental else None,
                cache=None if incremental else cache,
            )
            x = x + self.mlp(p + "mlp", self.norm(p + "post_attention_layernorm", x))
        return self.norm(self.prefix + "norm", x), cache

    def sample(
        self,
        prompt,
        allowed,
        count,
        seed,
        settings,
        cancelled,
        *,
        stop=None,
        minimum=0,
        negative=None,
        guidance=1.0,
    ):
        # Keep a private RNG so interleaved acoustic windows cannot perturb the LM.
        rng = np.random.default_rng(seed)
        from mlx_lm.models.cache import KVCache

        # Grow in blocks instead of copying the complete song on every token.
        cache = [KVCache() for _ in range(self.depth)]
        # Only YuE2 direct generation uses the release's 1.01 text guidance.
        negative_cache = [KVCache() for _ in range(self.depth)] if negative is not None else None
        recent = []
        ids = prompt
        for i in range(count):
            if cancelled and cancelled():
                raise InterruptedError
            x, _ = self.forward(ids, cache)
            head = (
                "lm_head" if "lm_head.weight" in self.w or "lm_head" in self.quantized else self.prefix + "embed_tokens"
            )
            # Project only legal rows. ABC's stop token sits outside its text vocabulary.
            last = x[0, -1:]
            if negative_cache is not None:
                other, _ = self.forward(negative if i == 0 else ids, negative_cache)
                last = mx.concatenate([last, other[0, -1:]])
            rows = slice(allowed.start, allowed.stop)
            if head in self.quantized:
                bits, packed = self.quantized[head]
                scores = mx.quantized_matmul(last, *(w[rows] for w in packed), bits=bits)
            else:
                scores = last @ self.w[head + ".weight"][rows].T
            if stop is not None and i >= minimum:
                if head in self.quantized:
                    stop_score = mx.quantized_matmul(last, *(w[stop : stop + 1] for w in packed), bits=bits)
                else:
                    stop_score = last @ self.w[head + ".weight"][stop : stop + 1].T
                scores = mx.concatenate([scores, stop_score], axis=-1)
            if negative_cache is None:
                scores = scores[0]
            else:
                scores = scores[1] + guidance * (scores[0] - scores[1])
            scores = scores.astype(mx.float32)
            if recent and settings.get("repetition_penalty", 1) != 1:
                scores = penalize_window(scores, recent[-settings["penalty_window"] :], settings["repetition_penalty"])
            k = settings["top_k"]
            # ACE-Step samples over the full allowed vocabulary. Keep the sort and
            # cumulative sum on Metal, copying only the sampled index to the host.
            if k and k < scores.size:
                threshold = mx.partition(-scores, kth=k - 1)[k - 1]
                scores = mx.where(-scores <= threshold, scores, -mx.inf)
            order = mx.argsort(-scores)
            prob = mx.softmax(scores[order] / settings["temperature"], precise=True)
            cdf = mx.cumsum(prob)
            cutoff = mx.minimum(mx.sum(cdf <= settings["top_p"]), scores.size - 1)
            rank = mx.sum(cdf <= rng.random() * cdf[cutoff])
            index = int(order[mx.minimum(rank, cutoff)].item())
            if index == len(allowed):
                return
            recent.append(index)
            ids = [index + allowed.start]
            yield ids[0]
        # At the ABC budget the release keeps the exact truncated prefix.
        # token_prefixes closes it before the semantic phase.
