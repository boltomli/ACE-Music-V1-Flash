"""Flash audio latents to music tokens, with the looped language model as the tokenizer.

``lm/audio_prompt.py`` describes the model and its prompt.

Weights: ``flash-audiotok-lm-lora.safetensors`` and ``flash-audiotok-lm-projector.safetensors``
(ACE Music v1 Flash Community License). The prompt and the window blending follow the release's
``flash_tokenize.py``.
"""

import torch
from safetensors.torch import load_file
from torch import nn
from torch.nn import functional as F

from ...lm import contract
from ...lm.audio_prompt import ALPHA, EDGE, LOOP_DEPTH, TARGETS, WINDOW, prompt, windows


class LoRALinear(nn.Module):
    def __init__(self, base, down, up, scale):
        super().__init__()
        self.base, self.down, self.up, self.scale = base, down, up, scale

    def forward(self, x):
        return self.base(x) + F.linear(F.linear(x, self.down.to(x.dtype)), self.up.to(x.dtype)) * self.scale


def add_lora(model, state, layout):
    """Wrap the adapted linears. ``layout`` names the physical layer behind each logical one."""
    rank = state["0/linear_attn/in_proj_qkv/A"].shape[0]
    used = set()
    for physical, layer in zip(layout, model.model.layers, strict=True):
        inner = getattr(layer, "layer", layer)
        for name in TARGETS:
            key = f"{physical}/{name.replace('.', '/')}"
            if key + "/A" not in state:
                continue
            used.update((key + "/A", key + "/B"))
            base = inner.get_submodule(name)
            down, up = (state[key + part].to(base.weight.device) for part in ("/A", "/B"))
            state[key + "/A"], state[key + "/B"] = down, up  # one device copy for every visit
            parent, _, leaf = name.rpartition(".")
            setattr(inner.get_submodule(parent), leaf, LoRALinear(base, down, up, ALPHA / rank))
    if used != set(state):
        raise ValueError(f"the tokenizer LoRA has weights for unknown layers: {sorted(set(state) - used)[:4]}")


class Projector(nn.Module):
    """One latent frame to one language-model input row; ``slot`` marks the rows to answer."""

    def __init__(self, width):
        super().__init__()
        self.register_buffer("mean", torch.zeros(128))
        self.register_buffer("std", torch.ones(128))
        self.net = nn.Sequential(
            nn.Linear(128, width), nn.GELU(), nn.Linear(width, width), nn.GELU(), nn.Linear(width, width)
        )
        self.slot = nn.Parameter(torch.zeros(width))

    def forward(self, latent):
        return self.net((latent - self.mean) / self.std)


@torch.inference_mode()
def tokenize(latent, checkpoint, lora, projector, caption="", lyrics="", *, device, progress=None):
    """Latent [frames, 128] to ``(tokens, first_id)``, tokens in 0..32767, one per frame.

    The caller sets ``ACEMUSIC_LOOP_DEPTH`` to ``LOOP_DEPTH`` first; another depth is refused.
    """
    from transformers import AutoTokenizer

    from ...lm.loop_config import loop_depth
    from .lm_transformers import load_looped_model, logical_layout

    if loop_depth() != LOOP_DEPTH:
        raise ValueError(f"the audio tokenizer needs a loop depth of {LOOP_DEPTH}")
    device = torch.device(device)
    text = AutoTokenizer.from_pretrained(checkpoint)
    first, last = contract.validate_music_tokenizer(text)
    model, config = load_looped_model(checkpoint, device=device, dtype=torch.bfloat16)
    model.loop_injection.to(device)
    add_lora(model, load_file(str(lora)), logical_layout(LOOP_DEPTH))
    project = Projector(config.hidden_size)
    project.load_state_dict(load_file(str(projector)))
    project.to(device)
    embed = model.model.embed_tokens

    def rows(part):
        return embed(torch.tensor(text(part, add_special_tokens=False)["input_ids"], device=device))

    head, tail = (rows(part) for part in prompt(caption.strip(), lyrics.strip()))
    table = embed.weight[first : last + 1].float()
    latent = latent.to(device=device, dtype=torch.float32)
    frames = len(latent)
    starts = windows(frames)
    # The vote of every token for every frame: 2 GB for a 10-minute song in float32, so
    # finished frames are resolved and only the overlap is carried.
    tokens = torch.empty(frames, dtype=torch.int32)
    carried = None
    for index, start in enumerate(starts):
        chunk = latent[start : start + WINDOW]
        count = len(chunk)
        with torch.autocast(device.type, dtype=torch.bfloat16):
            audio = project(chunk).to(torch.bfloat16)
        inputs = torch.cat([head, audio, tail, audio + project.slot.to(audio.dtype)])[None]
        hidden = model.model(inputs_embeds=inputs, use_cache=False).last_hidden_state[0, -count:]
        model.loop_injection.write = None
        votes = torch.log_softmax(hidden.float() @ table.T, -1)
        position = torch.arange(count, device=device).float()
        votes *= torch.minimum(position + 1, count - position).clamp(max=EDGE)[:, None]
        if carried is not None:
            votes[: len(carried)] += carried
        done = starts[index + 1] - start if index + 1 < len(starts) else count
        tokens[start : start + done] = votes[:done].argmax(-1).int().cpu()
        carried = votes[done:].clone() if done < count else None
        del votes
        if progress is not None:
            progress(index + 1, len(starts))
    return tokens, first
