"""ACE-Step 1.5 on MLX. Read both official DiT layouts without importing torch."""

import json
import zipfile

import mlx.core as mx
import mlx.nn as nn
import numpy as np

from . import audio_path, recipe, check_pcm
from .audio import cover_prompts, turbo_correction, vae_path
from .cover import initial_state, schedule
from .streaming import FADE
from .weights import PROJECTIONS
from ..mlx.oobleck import Oobleck
from ..mlx.weights import Qwen, Weights, sinusoid, tensors


def load_weights(path):
    if (path / "model_index.json").is_file():
        reverse = {v: k for k, v in PROJECTIONS.items()}
        weights = {}
        for group, folder in (
            ("decoder", "transformer"),
            ("encoder", "condition_encoder"),
            ("tokenizer", "audio_tokenizer"),
            ("detokenizer", "audio_token_detokenizer"),
        ):
            for name, w in tensors(path / folder).items():
                for src, dst in reverse.items():
                    name = name.replace(f".{src}.", f".{dst}.")
                name = name.replace("proj_in_conv.", "proj_in.1.").replace("proj_out_conv.", "proj_out.1.")
                weights[name if name in ("null_condition_emb", "silence_latent") else group + "." + name] = w
        return weights, path / "transformer/config.json"

    weights = tensors(path)
    # The original release stores a single contiguous [1, 64, 15000] float
    # tensor. Read only the bounded data member, never unpickle checkpoint code.
    with zipfile.ZipFile(path / "silence_latent.pt") as archive:
        member = archive.getinfo("silence_latent/data/0")
        if member.file_size != 64 * 15000 * 4:
            raise ValueError("Unexpected silence latent storage size")
        silence = np.frombuffer(archive.read(member), dtype="<f4").reshape(1, 64, -1)
    weights["silence_latent"] = mx.array(silence.transpose(0, 2, 1))
    return weights, path / "config.json"


def local_mask(length):
    positions = mx.arange(length)
    return mx.abs(positions[:, None] - positions[None, :]) <= 128


class SourceEncoder(Oobleck):
    """Oobleck encoder loaded only while a cover is being prepared."""

    def __init__(self, root):
        super().__init__(root, prefix="encoder.")

    def __call__(self, pcm):
        x = self.conv(mx.array(pcm)[None], "encoder.conv1")
        for i, stride in enumerate((2, 4, 4, 6, 10)):
            block = f"encoder.block.{i}."
            for j, dilation in enumerate((1, 3, 9)):
                prefix = block + f"res_unit{j + 1}."
                y = self.conv(self.snake(x, prefix + "snake1"), prefix + "conv1", dilation)
                x = x + self.conv(self.snake(y, prefix + "snake2"), prefix + "conv2")
                mx.eval(x)
            x = self.snake(x, block + "snake1")
            kernel = self.w[block + "conv1.weight"].transpose(0, 2, 1)
            x = mx.conv1d(x, kernel, stride=stride, padding=stride // 2) + self.w[block + "conv1.bias"]
        x = self.conv(self.snake(x, "encoder.snake1"), "encoder.conv2")
        return np.asarray(x[0])


class CodeModel(Qwen):
    """The LM that writes the 5 Hz codes.

    With 4-bit weights in the first layers its codes have little to do with the prompt: the
    4B LM gives its own 16-bit codes a loss of 10.0 to 12.5 instead of 3.5 to 8.4, where
    chance is 11.1. With 8 bits in six layers the loss is within 0.2 of 16-bit, for 0.3 GB.
    """

    CAREFUL = 6

    def quantize_ar(self, bits):
        if bits == 4:
            first = tuple(f"{self.prefix}layers.{i}." for i in range(self.CAREFUL))
            self.quantize(8, lambda key: key.startswith(first))
        super().quantize_ar(bits)


class Audio(Weights):
    def __init__(self, root, dit, *, staged=False, vae="official"):
        self.staged = staged
        from transformers import AutoTokenizer

        path = audio_path(root, dit)
        self.decoder_class = Decoder
        self.params = recipe(path, dit)
        values, config = load_weights(path)
        super().__init__({key: w.astype(mx.bfloat16) for key, w in values.items()})
        from ..mlx.lora import merge

        merge("ace-step-1.5", self.w)
        self.layers = json.loads(config.read_text())["layer_types"]
        text = root / "Qwen3-Embedding-0.6B"
        self.tokenizer = AutoTokenizer.from_pretrained(text, local_files_only=True)
        self.text = Qwen(text)
        self.vae = Oobleck(vae_path(root, vae))

    def encode(self, name, x, depth):
        mask = local_mask(x.shape[1])
        for i in range(depth):
            p = f"{name}.layers.{i}."
            h = self.norm(p + "input_layernorm", x)
            x = x + self.attention(p + "self_attn", h, mask=None if i % 2 else mask)
            x = x + self.mlp(p + "mlp", self.norm(p + "post_attention_layernorm", x))
        return self.norm(name + ".norm", x)

    def condition(self, data):
        caption, lyrics = cover_prompts(data)
        text, _ = self.text.forward(self.tokenizer.encode(caption)[:256])
        text = self.linear("encoder.text_projector", text)
        ids = mx.array([self.tokenizer.encode(lyrics)[:2048]])
        words = self.text.w[self.text.prefix + "embed_tokens.weight"][ids]
        words = self.encode("encoder.lyric_encoder", self.linear("encoder.lyric_encoder.embed_tokens", words), 8)
        ref = self.linear("encoder.timbre_encoder.embed_tokens", self.w["silence_latent"][:, :750])
        timbre = self.encode("encoder.timbre_encoder", ref, 4)[:, :1]
        condition = mx.concatenate([words, timbre, text], axis=1)
        if self.params["guidance_scale"] > 1:
            null = mx.broadcast_to(self.w["null_condition_emb"], condition.shape)
            condition = mx.concatenate([condition, null])
        encoded = self.linear("decoder.condition_embedder", condition)
        mx.eval(encoded)
        if self.staged:
            # One decoder owns all windows in this assignment. The text tower
            # and condition encoders are no longer needed after this point.
            self.text = None
            self.w = {k: w for k, w in self.w.items() if not k.startswith("encoder.")}
            mx.clear_cache()
        return encoded

    def source_tokens(self, latent):
        """Pool five VAE frames per code, then apply the release's single FSQ."""
        # BFloat16 activations can cross an FSQ bin boundary. Keep this short
        # source-only pass in float32 without expanding resident DiT weights.
        x = mx.array(latent, mx.float32).reshape(-1, 5, 64)
        x = self.linear("tokenizer.audio_acoustic_proj", x)
        name = "tokenizer.attention_pooler"
        x = self.linear(name + ".embed_tokens", x)
        special = self.w[name + ".special_token"].reshape(1, 1, -1)
        x = mx.concatenate([mx.broadcast_to(special, (len(x), 1, x.shape[-1])), x], axis=1)
        x = self.encode(name, x, 2)[:, 0].astype(mx.float32)
        x = self.linear("tokenizer.quantizer.project_in", x)
        levels = mx.array([8, 8, 8, 5, 5, 5], mx.float32)
        limit = 1 + 1 / (levels - 1)
        bounded = mx.clip(mx.tanh(x / limit) * limit, -1, 1)
        digits = mx.floor((bounded + 1) * (levels - 1) / 2 + 0.5).astype(mx.int32)
        return mx.sum(digits * mx.array([1, 8, 64, 512, 2560, 12800]), axis=1).tolist()

    def unpack(self, codes):
        # Residual FSQ has one six-dimensional code per five acoustic frames.
        levels = np.array([8, 8, 8, 5, 5, 5])
        digits = (np.asarray(codes)[:, None] // np.cumprod([1, *levels[:-1]])) % levels
        values = mx.array(digits * (2 / (levels - 1)) - 1, mx.bfloat16)
        z = self.linear("tokenizer.quantizer.project_out", values)
        z = self.linear("detokenizer.embed_tokens", z)[:, None, :] + self.w["detokenizer.special_tokens"]
        z = self.encode("detokenizer", z, 2)
        return self.linear("detokenizer.proj_out", z).reshape(1, -1, 64)

    def time(self, key, t):
        x = self.linear(key + ".linear_1", sinusoid(t * 1000).astype(mx.bfloat16))
        x = self.linear(key + ".linear_2", nn.silu(x))
        return x[:, None], self.linear(key + ".time_proj", nn.silu(x)).reshape(1, 6, -1)

    def velocity(self, x, src, condition, t):
        frames = x.shape[1]
        h = mx.concatenate([src, mx.ones_like(src), x], axis=-1)
        if frames % 2:
            h = mx.pad(h, [(0, 0), (0, 1), (0, 0)])
        h = mx.conv1d(h, self.w["decoder.proj_in.1.weight"].transpose(0, 2, 1), stride=2)
        h = h + self.w["decoder.proj_in.1.bias"]
        h = mx.broadcast_to(h, (condition.shape[0], *h.shape[1:]))
        time, proj = self.time("decoder.time_embed", t)
        delta, extra = self.time("decoder.time_embed_r", 0)
        mask = local_mask(h.shape[1])
        for i, kind in enumerate(self.layers):
            p = f"decoder.layers.{i}."
            a, b, c, d, e, f = mx.split(self.w[p + "scale_shift_table"] + (proj + extra), 6, axis=1)
            y = self.norm(p + "self_attn_norm", h) * (1 + b) + a
            h = h + c * self.attention(p + "self_attn", y, mask=mask if kind == "sliding_attention" else None)
            y = self.norm(p + "cross_attn_norm", h)
            h = h + self.attention(p + "cross_attn", y, context=condition, base=None)
            y = self.norm(p + "mlp_norm", h) * (1 + e) + d
            h = h + f * self.mlp(p + "mlp", y)
        shift, scale = mx.split(self.w["decoder.scale_shift_table"] + (time + delta), 2, axis=1)
        h = self.norm("decoder.norm_out", h) * (1 + scale) + shift
        out = mx.conv_transpose1d(h, self.w["decoder.proj_out.1.weight"].transpose(1, 2, 0), stride=2)
        return out[:, :frames] + self.w["decoder.proj_out.1.bias"]

    def offline(self, data, seed, cancelled, *, progress=None):
        decoder = Decoder(self, self.params, dict(data, seed=seed), cancelled, progress=progress)
        _, pcm = decoder(None, data.get("codes"))
        check_pcm(pcm, data["metadata"]["duration"])
        return pcm * (10 ** (-1 / 20) / np.max(np.abs(pcm)))


class Decoder:
    """Use the same absolute noise and per-step overlap history as the torch decoder."""

    def __init__(self, pipe, params, request, cancelled, *, progress=None):
        self.progress = progress
        self.pipe, self.params, self.cancelled = pipe, params, cancelled
        self.condition = pipe.condition(request)
        self.source = request.get("source_latent")
        # Codes after the window, when the whole song's codes are known before the first one.
        self.codes = request.get("codes")
        self.grid = schedule(params, request.get("cover_noise_strength", 0))
        frames = request["metadata"]["duration"] * 25
        self.noise = np.random.default_rng(request["seed"]).standard_normal((1, frames, 64), dtype=np.float32)
        self.history = []

    def __call__(self, window, codes):
        # A window is made as part of the whole song, with silence where codes are still
        # missing. See streaming.Decoder.
        span = slice(window.start if window else 0, None)
        state = mx.array(self.noise[:, span], mx.bfloat16)
        length = window.end - window.start if window else state.shape[1]
        silence = self.pipe.w["silence_latent"][:, : state.shape[1]]
        src = silence if codes is None else self.pipe.unpack(codes)
        if src.shape != (1, length, state.shape[2]):
            raise ValueError("Music codes do not cover the window")
        if length < state.shape[1]:
            ahead = self.pipe.unpack(self.codes[window.end // 5 :]) if self.codes else silence[:, length:]
            src = mx.concatenate([src, ahead], axis=1)
        grid = self.grid
        if self.source is not None:
            clean = mx.array(self.source[None, span])
            state = initial_state(state.astype(mx.float32), clean, grid[0]).astype(mx.bfloat16)
        following = []
        momentum = 0
        for index, (t, end) in enumerate(zip(grid, grid[1:])):
            if self.cancelled and self.cancelled():
                raise InterruptedError
            v = self.pipe.velocity(state, src, self.condition, float(t))
            if self.params["guidance_scale"] > 1:
                # APG projects across time separately for each channel.
                pos, neg = mx.split(v, 2)
                momentum = (pos - neg) - 0.75 * momentum
                norm = mx.linalg.norm(momentum.astype(mx.float32), axis=1, keepdims=True)
                diff = momentum * mx.minimum(1, 2.5 / mx.maximum(norm, 1e-12))
                unit = pos / mx.maximum(mx.linalg.norm(pos.astype(mx.float32), axis=1, keepdims=True), 1e-12)
                diff = diff - mx.sum(diff * unit, axis=1, keepdims=True) * unit
                v = (pos + (self.params["guidance_scale"] - 1) * diff).astype(mx.bfloat16)
            state = state.astype(mx.float32) - float(t - end) * v
            if self.params["guidance_scale"] == 1 and end:
                state = turbo_correction(state, v.astype(mx.float32) * float(end), float(t))
            state = state.astype(mx.bfloat16)
            if window and window.overlap:
                old = self.history[index]
                state[:, : window.locked] = old[:, : window.locked]
                if end == 0:
                    tail = slice(window.locked, min(window.overlap, window.locked + FADE))
                    fade = mx.linspace(0, 1, tail.stop - tail.start)[:, None]
                    state[:, tail] = (1 - fade) * old[:, tail] + fade * state[:, tail]
            if window and not window.final:
                following.append(mx.contiguous(state[:, max(0, length - window.history) : length]))
            mx.eval(state)
            if self.progress:
                self.progress(index + 1, len(grid) - 1)
        self.history = following
        latent = np.asarray(state[0, :length].astype(mx.float32))
        if window is None and self.pipe.staged:
            # Offline decode has no later windows. Free the DiT before upsampling.
            self.pipe.w.clear()
            mx.clear_cache()
        return latent, self.pipe.vae.decode(latent[window.skip if window else 0 :])
