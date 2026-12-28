"""ACE-Step 1.0 on Metal. Keep the released 44.1 kHz codec and CFG branches."""

from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import numpy as np

from .pipeline import OMEGA, RATE, STRIDE, guidance_active, lyrics_ids, resample
from ..mlx.weights import Weights, attend, sinusoid, tensors
from ..whole_song import WholeSong


def linear_attention(q, k, v):
    # ReLU feature map, with normalization computed in float32.
    query, key = nn.relu(q).astype(mx.float32), nn.relu(k).astype(mx.float32)
    values = mx.concatenate([v, mx.ones_like(v[..., :1])], axis=-1).astype(mx.float32)
    out = query @ (key.swapaxes(-1, -2) @ values)
    return (out[..., :-1] / (out[..., -1:] + 1e-15)).astype(v.dtype)


class Layers(Weights):
    def layer_norm(self, p, x, eps=1e-6):
        return mx.fast.layer_norm(x, self.w[p + ".weight"], self.w[p + ".bias"], eps)

    def conv(self, p, x, dilation=1, stride=1):
        w = self.w[p + ".weight"]
        if stride > 1:
            y = mx.conv_transpose1d(x, w.transpose(1, 2, 0), stride=stride, padding=stride // 2)
        elif w.ndim == 3:
            y = mx.conv1d(
                x,
                w.transpose(0, 2, 1),
                groups=x.shape[-1] // w.shape[1],
                dilation=dilation,
                padding=dilation * (w.shape[2] // 2),
            )
        else:
            y = mx.conv2d(x, w.transpose(0, 2, 3, 1), groups=x.shape[-1] // w.shape[1], padding=w.shape[2] // 2)
        return y + self.w.get(p + ".bias", 0)


def weaken(q):
    # ERG keeps the same text and lyrics, softening selected attention maps.
    return mx.concatenate([q[:1], q[1:] * 0.01]) if q.shape[0] == 2 else q


def apg(positive, negative, momentum, scale):
    axes = (1, 2)  # MLX layout is [batch, time, frequency, channel].
    pos = positive.astype(mx.float32)
    momentum = pos - negative.astype(mx.float32) - 0.75 * momentum
    norm = mx.sqrt(mx.sum(momentum ** 2, axis=axes, keepdims=True))
    delta = momentum * (2.5 / mx.maximum(norm, 2.5))
    unit = pos * mx.rsqrt(mx.maximum(mx.sum(pos ** 2, axis=axes, keepdims=True), 1e-24))
    delta = delta - mx.sum(delta * unit, axis=axes, keepdims=True) * unit
    return (pos + (scale - 1) * delta).astype(positive.dtype), momentum


class Text(Layers):
    def __call__(self, ids):
        # UMT5 learns separate relative attention biases at every layer.
        positions = np.arange(len(ids))
        delta = positions[None, :] - positions[:, None]
        n = np.abs(delta)
        far = 8 + np.log(np.maximum(n, 8) / 8) * (8 / np.log(16))
        buckets = mx.array(((delta > 0) * 16 + np.where(n < 8, n, np.minimum(far, 15))).astype(np.int32))
        x = self.w["shared.weight"][mx.array([ids])]
        for i in range(12):
            if i == 8:
                x = mx.concatenate([x, x])
            p = f"encoder.block.{i}.layer."
            h = self.norm(p + "0.layer_norm", x)
            name = p + "0.SelfAttention."
            bias = self.w[name + "relative_attention_bias.weight"][buckets].transpose(2, 0, 1)
            q, k, v = (self.linear(name + key, h).reshape(x.shape[0], -1, 12, 64).transpose(0, 2, 1, 3) for key in "qkv")
            if i in (8, 9):
                q = weaken(q)
            x = x + self.linear(name + "o", attend(q, k, v, bias[None], scale=1.0))
            h = self.norm(p + "1.layer_norm", x)
            name = p + "1.DenseReluDense."
            y = nn.gelu_approx(self.linear(name + "wi_0", h)) * self.linear(name + "wi_1", h)
            x = x + self.linear(name + "wo", y)
        return self.norm("encoder.final_layer_norm", x)


def rotate(x):
    # The original processor pairs adjacent coordinates but repeats the
    # *entire* frequency vector, unlike either of the usual RoPE layouts.
    phase = mx.arange(x.shape[2])[:, None] * (1e6 ** (-mx.arange(64) / 64))
    phase = mx.concatenate([phase, phase], axis=-1)
    paired = mx.stack([-x[..., 1::2], x[..., ::2]], axis=-1).reshape(x.shape)
    return (x * mx.cos(phase) + paired * mx.sin(phase)).astype(x.dtype)


class Transformer(Layers):
    def lyrics(self, ids):
        n = len(ids)
        x = self.w["lyric_embs.weight"][mx.array([ids, ids])]
        x = self.layer_norm("lyric_encoder.embed.out.1", self.linear("lyric_encoder.embed.out.0", x), 1e-5) * 32
        phase = mx.arange(n - 1, -n, -1)[:, None] * (10000.0 ** (-mx.arange(512) / 512))
        pos = mx.stack([mx.sin(phase), mx.cos(phase)], axis=-1).reshape(1, -1, 1024).astype(x.dtype)
        for i in range(6):
            p = f"lyric_encoder.encoders.{i}."
            h = self.layer_norm(p + "norm_mha", x, 1e-5)
            a = p + "self_attn."

            def heads(key, value):
                z = self.linear(a + "linear_" + key, value)
                return z.reshape(z.shape[0], -1, 16, 64).transpose(0, 2, 1, 3)

            q, k, v = (heads(key, h) for key in "qkv")
            if i in (4, 5):
                q = weaken(q)
            q_u = q + self.w[a + "pos_bias_u"][:, None]
            q_v = q + self.w[a + "pos_bias_v"][:, None]
            # ESPnet's relative shift maps a 2T-1 position table onto T keys.
            bd = q_v @ heads("pos", pos).swapaxes(-1, -2)
            padded = mx.pad(bd, [(0, 0), (0, 0), (0, 0), (1, 0)])
            bias = padded.reshape(2, 16, 2 * n, n)[:, :, 1:].reshape(bd.shape)[..., :n] / 8
            x = x + self.linear(a + "linear_out", attend(q_u, k, v, bias))
            h = self.layer_norm(p + "norm_ff", x, 1e-5)
            h = nn.silu(self.linear(p + "feed_forward.w_1", h))
            x = x + self.linear(p + "feed_forward.w_2", h)
        return self.linear("lyric_proj", self.layer_norm("lyric_encoder.after_norm", x, 1e-5))

    def condition(self, text, ids):
        speaker = self.linear("speaker_embedder", mx.zeros((2, 1, 512), text.dtype))
        genre = self.linear("genre_embedder", text)
        parts = [speaker, genre]
        if ids:
            parts.append(self.lyrics(ids))
        return mx.concatenate(parts, axis=1)

    def attention_block(self, p, x, context=None, *, erg=False):
        def project(key, h):
            y = self.linear(p + ".to_" + key, h)
            if erg and key == "q":
                y = weaken(y)
            return y.reshape(x.shape[0], -1, 20, 128).transpose(0, 2, 1, 3)

        src = x if context is None else context
        q, k, v = rotate(project("q", x)), rotate(project("k", src)), project("v", src)
        if context is None:
            h = linear_attention(q, k, v).transpose(0, 2, 1, 3).reshape(x.shape)
        else:
            h = attend(q, k, v)
        return self.linear(p + ".to_out.0", h)

    def velocity(self, latent, condition, t):
        p = "proj_in.early_conv_layers."
        # A single height-16 patch covers the entire frequency axis.
        w = self.w[p + "0.weight"].transpose(0, 2, 1, 3).reshape(2048, 128)
        h = latent.reshape(1, -1, 128) @ w.T + self.w.get(p + "0.bias", 0)
        groups = h.astype(mx.float32).reshape(1, -1, 32, 64)
        groups = (groups - mx.mean(groups, axis=(1, 3), keepdims=True)) * mx.rsqrt(
            mx.var(groups, axis=(1, 3), keepdims=True) + 1e-6
        )
        h = groups.reshape(h.shape).astype(h.dtype) * self.w[p + "1.weight"] + self.w[p + "1.bias"]
        x = h @ self.w[p + "2.weight"][:, :, 0, 0].T + self.w.get(p + "2.bias", 0)
        x = mx.broadcast_to(x, (condition.shape[0], *x.shape[1:]))
        ts = nn.silu(self.linear("timestep_embedder.linear_1", sinusoid(t).astype(x.dtype)))
        time = self.linear("timestep_embedder.linear_2", ts)
        proj = self.linear("t_block.1", nn.silu(time)).reshape(1, 6, -1)
        for i in range(24):
            p = f"transformer_blocks.{i}."
            a, b, c, d, e, f = mx.split(proj + self.w[p + "scale_shift_table"], 6, axis=1)
            y = mx.fast.rms_norm(x, None, 1e-6) * (1 + b) + a
            erg = 15 <= i < 20
            x = x + c * self.attention_block(p + "attn", y, erg=erg)
            x = x + self.attention_block(p + "cross_attn", x, condition, erg=erg)
            y = mx.fast.rms_norm(x, None, 1e-6) * (1 + e) + d
            y = nn.silu(self.conv(p + "ff.inverted_conv.conv", y))
            y, gate = mx.split(self.conv(p + "ff.depth_conv.conv", y), 2, axis=-1)
            x = x + f * self.conv(p + "ff.point_conv.conv", y * nn.silu(gate))
        shift, scale = mx.split(time[:, None] + self.w["final_layer.scale_shift_table"], 2, axis=1)
        y = mx.fast.rms_norm(x, None, 1e-6) * (1 + scale) + shift
        return self.linear("final_layer.linear", y).reshape(x.shape[0], -1, 16, 8)


class MusicDCAE(Layers):
    def norm(self, name, x, eps=1e-5):
        return super().norm(name, x, eps) + self.w.get(name + ".bias", 0)

    def vit(self, p, x):
        a = p + "attn."
        qkv = mx.concatenate([self.linear(a + "to_" + key, x) for key in "qkv"], axis=-1)
        proj = a + "to_qkv_multiscale.0."
        local = self.conv(proj + "proj_out", self.conv(proj + "proj_in", qkv))
        heads = mx.concatenate([qkv, local], axis=-1).reshape(1, -1, 64, 96).transpose(0, 2, 1, 3)
        h = linear_attention(*mx.split(heads, 3, axis=-1))
        h = h.transpose(0, 2, 1, 3).reshape(*x.shape[:-1], -1)
        x = x + self.norm(a + "norm_out", self.linear(a + "to_out", h))
        p += "conv_out."
        y = nn.silu(self.conv(p + "conv_inverted", x))
        y, gate = mx.split(self.conv(p + "conv_depth", y), 2, axis=-1)
        return x + self.norm(p + "norm", self.conv(p + "conv_point", y * nn.silu(gate)))

    def __call__(self, latent):
        x = latent.transpose(0, 2, 1, 3).astype(mx.float32) / 0.1786 - 1.9091
        x = self.conv("decoder.conv_in", x) + mx.repeat(x, 128, axis=-1)
        for i in reversed(range(4)):
            p = f"decoder.up_blocks.{i}."
            if i < 3:
                # Nearest upsampling plus the checkpoint's pixel-shuffle shortcut.
                b, h, w, c = x.shape
                shortcut = mx.repeat(x, 2, axis=-1).reshape(b, h, w, c // 2, 2, 2)
                shortcut = shortcut.transpose(0, 1, 4, 2, 5, 3).reshape(b, h * 2, w * 2, -1)
                x = self.conv(p + "0.conv", mx.repeat(mx.repeat(x, 2, axis=1), 2, axis=2)) + shortcut
            for j in range(3):
                name = p + str(j + int(i < 3)) + "."
                if i == 3:
                    x = self.vit(name, x)
                else:
                    y = self.conv(name + "conv2", nn.silu(self.conv(name + "conv1", x)))
                    x = x + self.norm(name + "norm", y)
            mx.eval(x)
        mel = self.conv("decoder.conv_out", nn.relu(self.norm("decoder.norm_out", x)))
        return mel[0].transpose(2, 1, 0) * 7 - 4


class Vocoder(Layers):
    def __init__(self, root):
        super().__init__(tensors(root))
        for name in list(self.w):
            if name.endswith(".weight_v"):
                v, g = self.w.pop(name), self.w.pop(name[:-1] + "g")
                self.w[name[:-2]] = v * g * mx.rsqrt(mx.sum(v * v, axis=(1, 2), keepdims=True))

    def __call__(self, x):
        for i, depth in enumerate((3, 3, 9, 3)):
            p = f"backbone.channel_layers.{i}."
            if i == 0:
                x = self.layer_norm(p + "1", self.conv(p + "0", x))
            else:
                x = self.conv(p + "1", self.layer_norm(p + "0", x))
            for j in range(depth):
                name = f"backbone.stages.{i}.{j}."
                y = self.layer_norm(name + "norm", self.conv(name + "dwconv", x))
                x = x + self.w[name + "gamma"] * self.linear(
                    name + "pwconv2", nn.gelu(self.linear(name + "pwconv1", y))
                )
        x = self.conv("head.conv_pre", self.layer_norm("backbone.norm", x))
        for i, stride in enumerate((4, 4, 2, 2, 2, 2, 2)):
            x = self.conv(f"head.ups.{i}", nn.silu(x), stride=stride)
            branches = []
            for j in range(4):
                p = f"head.resblocks.{4 * i + j}."
                y = x
                for k, dilation in enumerate((1, 3, 5)):
                    h = self.conv(p + f"convs1.{k}", nn.silu(y), dilation)
                    y = y + self.conv(p + f"convs2.{k}", nn.silu(h))
                branches.append(y)
            x = sum(branches) / 4
            mx.eval(x)
        return mx.tanh(self.conv("head.conv_post", nn.silu(x))[:, :, 0]).T


class Pipeline(WholeSong):
    backend = "mlx"
    device = "gpu"

    def __init__(self, args):
        from tokenizers import Tokenizer
        from transformers import AutoTokenizer

        mx.set_cache_limit(2 * 1024**3)
        root = args.models / "step10"
        self.text = AutoTokenizer.from_pretrained(root / "umt5-base", local_files_only=True)
        self.lyrics = Tokenizer.from_file(str(Path(__file__).with_name("vocab.json")))
        self.encoder = Text({k: w.astype(mx.bfloat16) for k, w in tensors(root / "umt5-base").items()})
        self.dit = Transformer({k: w.astype(mx.bfloat16) for k, w in tensors(root / "ace_step_transformer").items()})
        from ..mlx.lora import merge

        merge("ace-step-1.0", self.dit.w)
        self.dcae = MusicDCAE(
            {k: w.astype(mx.float32) for k, w in tensors(root / "music_dcae_f8c8").items() if k.startswith("decoder.")}
        )
        self.vocoder = Vocoder(root / "music_vocoder")

    def close(self):
        self.encoder = self.dit = self.dcae = self.vocoder = None
        mx.clear_cache()

    def conditions(self, options):
        ids = self.text.encode(options["caption"], truncation=True, max_length=256)
        lyrics = options["lyrics"] or ""
        return self.dit.condition(self.encoder(ids), lyrics_ids(self.lyrics, lyrics) if lyrics.strip() else [])

    def render(self, session):
        options = session.options
        seconds = options["duration"]
        session.emit("metadata", metadata=dict(caption=options["caption"], duration=seconds))
        condition = self.conditions(options)
        frames = (seconds * RATE + STRIDE - 1) // STRIDE
        noise = np.random.default_rng(options["seed"]).standard_normal((1, frames, 16, 8), dtype=np.float32)
        latent = mx.array(noise, mx.bfloat16)
        # Match the training scheduler's already-shifted minimum sigma.
        t = np.linspace(1, 3 / 1002, options["steps"])
        grid = np.append(3 * t / (1 + 2 * t), 0)
        momentum = 0
        for i, (start, end) in enumerate(zip(grid, grid[1:])):
            if session.cancelled.is_set():
                raise InterruptedError
            guided = guidance_active(i, options["steps"])
            branch = condition if guided else condition[:1]
            velocity = self.dit.velocity(latent, branch, float(start * 1000))
            if guided:
                velocity, momentum = apg(*mx.split(velocity, 2), momentum, options["cfg_scale"])
            delta = velocity.astype(mx.float32) * float(end - start)
            delta = delta + (delta - mx.mean(delta)) * float(OMEGA - 1)
            latent = (latent.astype(mx.float32) + delta).astype(mx.bfloat16)
            mx.eval(latent)
            session.dit_progress(i + 1, len(grid) - 1)
        mel = self.dcae(latent)
        pieces = []
        for start in range(0, mel.shape[1], 448):
            if session.cancelled.is_set():
                raise InterruptedError
            left = max(0, start - 32)
            pcm = self.vocoder(mel[:, left : start + 480])
            skip = (start - left) * 512
            pieces.append(np.asarray(pcm[skip : skip + 448 * 512]))
        return resample(np.concatenate(pieces), seconds)
