"""YuE2 AR and acoustic flow on Metal, using the original joint checkpoint."""

from dataclasses import asdict

import mlx.core as mx
import mlx.nn as nn
import numpy as np

from . import TAIL, load_yue2
from .native import finish_codes, report_codes, semantic_sampling, song_request
from ..mlx.oobleck import Oobleck
from ..mlx.weights import Qwen, sinusoid
from ..whole_song import WholeSong
from ...solver import midpoint
from ...timeline import SAMPLES_PER_FRAME


def noise(seed, frames):
    return np.random.default_rng(seed).standard_normal((frames, 64), dtype=np.float32)


class AcousticModel(Qwen):
    def __init__(self, root, bits=16):
        load_yue2(root)
        from yue2.tokenization_yue2 import YuE2TextTokenizer

        from ..mlx.lora import merge

        super().__init__(root, 16)
        merge("yue2", self.w)
        self.quantize_ar(bits)
        self.tokenizer = YuE2TextTokenizer(root / "qwen.tiktoken")

    def velocity(self, state, t, cache):
        # NAR sees the entire causal prefix, then bidirectional latent frames.
        x = self.linear("vae2llm", mx.pad(state, [(1, 1), (0, 0)])[None])
        time = sinusoid(t).astype(x.dtype)
        time = self.linear("time_embedder.mlp.2", nn.silu(self.linear("time_embedder.mlp.0", time)))
        x = x + time + self.w["latent_pos_embed.pe"][: x.shape[1]].astype(x.dtype)
        for i, kv in enumerate(cache):
            p = f"model.layers.{i}.nar_"
            x = x + self.attention(p + "self_attn", self.norm(p + "input_layernorm", x), previous=kv)
            x = x + self.mlp(p + "mlp", self.norm(p + "pre_mlp_layernorm", x))
        return self.linear("llm2vae", self.norm("model.norm", x))[0, 1:-1]

    def chunk(self, prefix, codes, eps, steps, cancelled):
        from yue2.protocol import CODEC_OFFSET, MUSIC_END, CONTEXT

        ids = prefix + [CODEC_OFFSET + i for i in codes] + [MUSIC_END]
        if len(ids) + len(codes) + 2 > CONTEXT:
            raise ValueError("YuE2 chunk exceeds model context")
        _, cache = self.forward(ids)
        mx.eval(cache)
        initial = mx.array(eps, dtype=self.w["vae2llm.weight"].dtype)

        def velocity(state, t, index, middle):
            if cancelled and cancelled():
                raise InterruptedError
            return self.velocity(state, t, cache)

        def update(x, v, dt):
            result = x - v * dt
            mx.eval(result)
            return result

        grid = [1 - i / steps for i in range(steps + 1)]
        state = midpoint(initial, grid, velocity, update)
        result = np.array(state.astype(mx.float32))
        if not np.isfinite(result).all():
            raise FloatingPointError("Invalid YuE2 latents")
        return result


class Pipeline(WholeSong):
    backend = "mlx"
    device = "gpu"

    def __init__(self, args):
        root = args.models / "yue2"
        mx.set_cache_limit(2 * 1024**3)
        self.model = AcousticModel(root, args.bits or 4)
        self.decoder = Oobleck(root / "vae")

    def close(self):
        self.model = self.decoder = None
        mx.clear_cache()

    def synthesize(self, session):
        from yue2.protocol import chunk_ranges

        # Partition long songs to fit the model context, then decode the full latent.
        prefix = session.state["prefix"]
        codes = session.state["codes"]
        eps = noise(session.options["seed"], len(codes))
        chunks = [
            self.model.chunk(prefix, codes[start:end], eps[start:end], 16, session.cancelled.is_set)
            for start, end in chunk_ranges(len(codes), len(prefix))
        ]
        return np.concatenate(chunks)

    def render(self, session):
        from yue2.protocol import (
            ABC_END,
            EOD,
            CODEC_OFFSET,
            CODEC_SIZE,
            MUSIC_END,
            GenerationConfig,
            negative_prefix,
            token_prefixes,
        )

        options = session.options
        seed = options["seed"]
        settings = GenerationConfig()
        request = song_request(options)
        tokenizer = self.model.tokenizer
        cancelled = session.cancelled.is_set
        if not session.state:
            abc = settings.abc
            if request.cot == "off":
                ids = []
            elif request.abc:
                ids = tokenizer.encode(request.abc)
            else:
                ids = list(
                    self.model.sample(
                        token_prefixes(request, tokenizer),
                        range(EOD),
                        abc.max_tokens,
                        seed,
                        asdict(abc),
                        cancelled,
                        stop=ABC_END,
                        minimum=abc.min_tokens,
                    )
                )
            session.state = dict(
                prefix=token_prefixes(request, tokenizer, ids), abc_ids=ids, abc=tokenizer.decode(ids) if ids else None
            )
            session.state["abc_truncated"] = not request.abc and len(ids) == abc.max_tokens
            session.save()
        state = session.state
        sampling = semantic_sampling(options, settings.semantic, state["prefix"])
        if "codes" not in state:
            codes = []
            allowed = range(CODEC_OFFSET, CODEC_OFFSET + CODEC_SIZE)
            for token in self.model.sample(
                state["prefix"],
                allowed,
                sampling.max_tokens,
                seed,
                asdict(sampling),
                cancelled,
                stop=MUSIC_END,
                minimum=sampling.min_tokens,
                negative=negative_prefix(request, tokenizer) if request.guidance != 1 else None,
                guidance=request.guidance,
            ):
                codes.append(token - CODEC_OFFSET)
                report_codes(session, len(codes), sampling)
            finish_codes(session, codes, sampling)
        pcm = self.decoder.decode(self.synthesize(session))
        if pcm.shape != (len(state["codes"]) * SAMPLES_PER_FRAME - TAIL, 2) or not np.any(pcm):
            raise ValueError("Invalid YuE2 audio")
        return pcm
