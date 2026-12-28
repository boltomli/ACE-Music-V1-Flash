"""Read original 1.5 weights into Diffusers components without a converted checkpoint.

The parameter names follow the ACE-Step converter in huggingface/diffusers
(scripts/convert_ace_step_to_diffusers.py). No checkpoint Python code is run.
"""

import inspect
import json
from pathlib import Path

from .audio import vae_path

# Only rename the projection layers whose names differ between implementations.
PROJECTIONS = {
    "q_proj": "to_q",
    "k_proj": "to_k",
    "v_proj": "to_v",
    "o_proj": "to_out.0",
    "q_norm": "norm_q",
    "k_norm": "norm_k",
}


def parameter(key):
    if key == "null_condition_emb":
        return "encoder", key
    group, name = key.split(".", 1)
    if group == "decoder":
        name = name.replace("proj_in.1.", "proj_in_conv.").replace("proj_out.1.", "proj_out_conv.")
    return group, ".".join(PROJECTIONS.get(word, word) for word in name.split("."))


def shards(root):
    index = root / "model.safetensors.index.json"
    if not index.is_file():
        return [root / "model.safetensors"]
    names = sorted(set(json.loads(index.read_text())["weight_map"].values()))
    if not names or any(Path(name).name != name or not name.endswith(".safetensors") for name in names):
        raise ValueError("Invalid weight shard name")
    return [root / name for name in names]


def load_original(root, dtype, *, vae="official"):
    import torch
    from diffusers import (
        AceStepConditionEncoder,
        AceStepPipeline,
        AceStepTransformer1DModel,
        AutoencoderOobleck,
        FlowMatchEulerDiscreteScheduler,
    )
    from diffusers.pipelines.ace_step import (
        AceStepAudioTokenDetokenizer,
        AceStepAudioTokenizer,
    )
    from safetensors import safe_open
    from transformers import AutoModel, AutoTokenizer

    config = json.loads((root / "config.json").read_text())
    # XL widens the DiT, while the text/lyrics encoder and FSQ retain the original width.
    encoder = config.copy()
    for key in ("hidden_size", "intermediate_size", "num_attention_heads", "num_key_value_heads"):
        encoder[key] = config.get("encoder_" + key, config[key])
    config["encoder_hidden_size"] = encoder["hidden_size"]
    encoder["layer_types"] = None
    tokens = dict(encoder, layer_types=config["layer_types"][: config["num_attention_pooler_hidden_layers"]])

    groups = {key: {} for key in ("decoder", "encoder", "tokenizer", "detokenizer")}
    for path in shards(root):
        with safe_open(path, framework="pt") as state:
            for key in state.keys():
                group, name = parameter(key)
                if group not in groups or name in groups[group]:
                    raise ValueError(f"Unexpected or duplicate parameter {key}")
                groups[group][name] = state.get_tensor(key).to(dtype)
    silence = torch.load(root / "silence_latent.pt", map_location="cpu", weights_only=True)
    groups["encoder"]["silence_latent"] = silence.transpose(1, 2).contiguous().to(dtype)

    def build(cls, settings, group):
        args = {k: settings[k] for k in inspect.signature(cls.__init__).parameters if k in settings}
        # FSQ has small nonpersistent buffers which need their computed values.
        # The large DiT can be constructed on meta and assigned directly.
        with torch.device("meta" if group == "decoder" else "cpu"):
            module = cls(**args)
        module.load_state_dict(groups.pop(group), strict=True, assign=True)
        return module.eval().to(dtype)

    text = root.parent / "Qwen3-Embedding-0.6B"
    return AceStepPipeline(
        transformer=build(AceStepTransformer1DModel, config, "decoder"),
        condition_encoder=build(AceStepConditionEncoder, encoder, "encoder"),
        audio_tokenizer=build(AceStepAudioTokenizer, tokens, "tokenizer"),
        audio_token_detokenizer=build(AceStepAudioTokenDetokenizer, tokens, "detokenizer"),
        text_encoder=AutoModel.from_pretrained(text, dtype=dtype, local_files_only=True),
        tokenizer=AutoTokenizer.from_pretrained(text, local_files_only=True),
        vae=AutoencoderOobleck.from_pretrained(vae_path(root.parent, vae), torch_dtype=dtype, local_files_only=True),
        scheduler=FlowMatchEulerDiscreteScheduler(num_train_timesteps=1, shift=1.0),
    )
