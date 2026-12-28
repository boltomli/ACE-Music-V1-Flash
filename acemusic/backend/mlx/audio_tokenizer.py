"""Flash audio latents to music tokens on MLX; ``lm/audio_prompt.py`` describes the model and its prompt."""

from pathlib import Path

import mlx.core as mx
import mlx.nn as nn
import numpy as np

from ...lm import contract
from ...lm.audio_prompt import ALPHA, EDGE, LOOP_DEPTH, TARGETS, WINDOW, prompt, windows
from ...lm.loop_config import loop_depth


class LoRALinear(nn.Module):
    def __init__(self, base, down, up, scale):
        super().__init__()
        self.base, self.down, self.up, self.scale = base, down, up, scale

    def __call__(self, x):
        return self.base(x) + ((x @ self.down.T) @ self.up.T) * self.scale


def add_lora(layers, state):
    """Wrap the adapted linears of the physical layers; the loop's visits share those objects."""
    rank = state["0/linear_attn/in_proj_qkv/A"].shape[0]
    for index, layer in enumerate(layers):
        for name in TARGETS:
            key = f"{index}/{name.replace('.', '/')}"
            if key + "/A" not in state:
                continue
            block, leaf = name.split(".")
            module = getattr(layer, block)
            base = getattr(module, leaf)
            down, up = (state.pop(key + part).astype(base.weight.dtype) for part in ("/A", "/B"))
            setattr(module, leaf, LoRALinear(base, down, up, ALPHA / rank))
    if state:
        raise ValueError(f"the tokenizer LoRA has weights for unknown layers: {sorted(state)[:4]}")


def physical_layers(tower):
    """The checkpoint's 24 layers behind the loop's visits, in order."""
    unique = {}
    for layer in tower.layers:
        inner = layer["layer"] if "layer" in layer else layer
        unique.setdefault(id(inner), inner)
    return list(unique.values())


def load_model(checkpoint):
    """The BF16 looped model as ``lm_runtime.py`` loads it, without the draft model."""
    from mlx_lm import load

    from ...lm import flash_loop

    return load(
        str(checkpoint),
        trust_remote_code=True,
        model_config={"model_file": str(Path(flash_loop.__file__)), "checkpoint": str(checkpoint)},
    )


def tokenize(latent, checkpoint, lora, projector, caption="", lyrics="", *, dtype=None):
    """Latent [frames, 128] to ``(tokens, first_id)``, tokens in 0..32767, one per frame.

    ``dtype`` replaces the checkpoint's BF16, for comparisons.
    """
    if loop_depth() != LOOP_DEPTH:
        raise ValueError(f"the audio tokenizer needs a loop depth of {LOOP_DEPTH}")
    model, text = load_model(checkpoint)
    first, last = contract.validate_music_tokenizer(text)
    if dtype is not None:
        model.set_dtype(dtype)
    tower = model.language_model.model
    add_lora(physical_layers(tower), mx.load(str(lora)))
    weights = mx.load(str(projector))
    embed = tower.embed_tokens.table
    kind = embed.weight.dtype

    def project(rows):
        h = (rows - weights["mean"]) / weights["std"]
        for index in (0, 2, 4):
            h = (nn.gelu(h) if index else h) @ weights[f"net.{index}.weight"].T + weights[f"net.{index}.bias"]
        return h.astype(kind)

    def rows(part):
        return embed(mx.array(text.encode(part, add_special_tokens=False)))

    head, tail = (rows(part) for part in prompt(caption.strip(), lyrics.strip()))
    table = embed.weight[first : last + 1].astype(mx.float32)
    latent = mx.array(np.asarray(latent, dtype=np.float32))
    frames = len(latent)
    starts = windows(frames)
    tokens = np.empty(frames, dtype=np.int32)
    carried = None
    for index, start in enumerate(starts):
        audio = project(latent[start : start + WINDOW])
        count = len(audio)
        inputs = mx.concatenate([head, audio, tail, audio + weights["slot"].astype(kind)])[None]
        hidden = tower(None, input_embeddings=inputs)[0, -count:].astype(mx.float32)
        mx.eval(hidden)
        votes = hidden @ table.T
        votes = votes - mx.logsumexp(votes, axis=-1, keepdims=True)
        position = mx.arange(count, dtype=mx.float32)
        votes = votes * mx.minimum(mx.minimum(position + 1, count - position), EDGE)[:, None]
        if carried is not None:
            votes[: len(carried)] += carried
        done = starts[index + 1] - start if index + 1 < len(starts) else count
        tokens[start : start + done] = np.asarray(mx.argmax(votes[:done], axis=-1))
        carried = mx.contiguous(votes[done:]) if done < count else None
        mx.eval(carried)
        del votes, hidden
        mx.clear_cache()
    return tokens, first
