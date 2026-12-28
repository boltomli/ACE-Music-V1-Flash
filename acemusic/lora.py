"""Local LoRAs: one per engine, plus one for the Flash DiT. Match physical layers before the Flash loop expands."""

from dataclasses import dataclass
import hashlib
import json
import math
import os
from pathlib import Path
import re

from safetensors import safe_open

# Child LM processes (including vLLM workers) must see the same bytes on every reload.
ENV = "ACEMUSIC_ENGINE_LORA"
# Flash runs its language model and its DiT in separate processes, and each takes its own adapter.
DIT_ENV = "ACEMUSIC_ENGINE_DIT_LORA"
FLASH_DIT = "flash-dit"
FILES = ("adapter_model.safetensors", "pytorch_lora_weights.safetensors")


def _env(model):
    return DIT_ENV if model == FLASH_DIT else ENV


def resolve(path):
    path = Path(path).expanduser().resolve(strict=True)
    if path.is_dir():
        candidates = list(path.glob("*.safetensors"))
        standard = [p for p in candidates if p.name in FILES]
        if len(standard or candidates) != 1:
            raise ValueError("Choose a single LoRA .safetensors file in this folder")
        path = (standard or candidates)[0]
    if path.suffix != ".safetensors" or not path.is_file():
        raise ValueError("LoRA requires a local .safetensors file or adapter folder")
    return path


def identity(path):
    config = path.with_name("adapter_config.json")
    raw = config.read_bytes() if path.name == FILES[0] and config.is_file() else b""
    with path.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256")
    # A change in alpha affects the sound even when the weight bytes stay the same.
    digest.update(raw)
    return digest.hexdigest(), json.loads(raw) if raw else {}


def configure(path, scale, model, dit=None):
    """Called once in the executor, before spawning any model processes."""
    os.environ.pop(_env(model), None)
    if path is None:
        return None
    if not 0 < scale <= 2:
        raise ValueError("LoRA strength must be above 0 and at most 2")
    path = resolve(path)
    digest, config = identity(path)
    if config.get("peft_type", "LORA") != "LORA" or any(
        config.get(k) for k in ("use_dora", "alpha_pattern", "fan_in_fan_out", "modules_to_save")
    ):
        raise ValueError("Only standard linear LoRA adapters are supported")
    with safe_open(str(path), framework="np") as file:
        metadata = file.metadata() or {}
        if not file.keys():
            raise ValueError("Empty LoRA file")
        for key in file.keys():
            tensor = file.get_slice(key)
            if tensor.get_dtype() not in {"BF16", "F16", "F32"} or 0 in tensor.get_shape():
                raise ValueError(f"Expected a nonempty floating-point LoRA matrix for {key}")
    base = str(config.get("base_model_name_or_path") or metadata.get("base_model") or "").lower()
    if dit:
        variant = re.search(r"acestep-v15-((?:xl-)?(?:turbo|sft))", base)
        if variant and variant[1] != dit:
            raise ValueError(f"LoRA is for {variant[1]}, selected DiT is {dit}")
    if model == "flash" and metadata.get("target", "").lower() == "dit":
        raise ValueError("This is a DiT LoRA. Load it as the DiT adapter (--dit-lora)")
    if model == FLASH_DIT and metadata.get("target", "").lower() == "lm":
        raise ValueError("This is an LM LoRA. Load it as the language model adapter (--lora)")
    for marker, expected in (("yue2", "yue2"), ("acestep-v15", "ace-step-1.5"), ("v1-flash", "flash")):
        if marker in base and expected != ("flash" if model == FLASH_DIT else model):
            raise ValueError(f"LoRA requires {expected}, selected {model}")
    name = path.parent.name if path.name in FILES else path.stem
    info = dict(name=name, scale=scale, sha256=digest)
    os.environ[_env(model)] = json.dumps(dict(path=str(path), model=model, **info))
    return info


def _target(name, model):
    """Canonical names in the original checkpoint, relative to the selected component."""
    name = name.removeprefix("base_model.model.").removeprefix("diffusion_model.")
    if model == "flash":
        name = re.sub(r"^(?:model\.language_model|language_model\.model|model)\.", "", name)
        if not re.fullmatch(r"layers\.\d+\.(?:mlp|linear_attn|self_attn)\.\w+", name):
            raise ValueError(f"Unsupported Flash LM LoRA layer {name}")
    elif model == FLASH_DIT:
        name = re.sub(r"^(?:model\.)?(?:transformer\.)?", "", name)
        if not re.fullmatch(r"layers\.\d+\.(?:mlp|linear_attn|self_attn)\.\w+", name):
            raise ValueError(f"Unsupported Flash DiT LoRA layer {name}")
        name = "model.transformer." + name
    elif model == "yue2":
        if name.startswith("layers."):
            name = "model." + name
    elif model == "ace-step-1.5":
        from .backend.step15.weights import PROJECTIONS

        name = name.removeprefix("decoder.").removeprefix("transformer.")
        for src, dst in PROJECTIONS.items():
            if name.endswith("." + dst):
                name = name.removesuffix(dst) + src
                break
        name = "decoder." + name
    else:
        name = name.removeprefix("transformer.").removeprefix("ace_step_transformer.")
    return name + ".weight"


def _key(key, model):
    match = re.fullmatch(r"(.+)\.lora_([AB])(?:\.default)?(?:\.weight)?", key)
    if match:
        return _target(match[1], model), match[2]
    if model == FLASH_DIT:
        # ComfyUI and kohya trainers write down/up pairs and one alpha per module.
        match = re.fullmatch(r"(.+)\.(?:lora_(down|up)\.weight|(alpha))", key)
        if match:
            return _target(match[1], model), {"down": "A", "up": "B"}.get(match[2], "alpha")
    if model == "flash":
        match = re.fullmatch(r"(?:layers/)?(\d+)/(.+)/([AB])", key)
        if match:
            module = match[2].replace("/", ".")
            if "." not in module:
                if module in ("gate_proj", "up_proj", "down_proj"):
                    module = "mlp." + module
                elif module.startswith("in_proj") or module == "out_proj":
                    module = "linear_attn." + module
                else:
                    module = "self_attn." + module
            return _target(f"layers.{match[1]}.{module}", model), match[3]
    raise ValueError(f"Unsupported LoRA tensor {key}")


@dataclass
class Pair:
    a: object
    b: object
    factor: float

    def check(self, name, shape):
        expected = (self.b.shape[0], self.a.shape[1])
        if tuple(shape) != expected:
            raise ValueError(f"LoRA {name} needs {expected}, model has {tuple(shape)}")

    def torch_weight(self, name, weight):
        import torch

        self.check(name, weight.shape)
        if weight.dtype not in (torch.bfloat16, torch.float16, torch.float32):
            raise ValueError(f"Cannot merge LoRA into packed {name} ({weight.dtype})")
        with torch.no_grad():
            return torch.addmm(
                weight.float(), self.b.float().to(weight.device), self.a.float().to(weight.device), alpha=self.factor
            ).to(weight.dtype)


def _numpy_tensors(path):
    # NumPy alone does not provide BF16. Decode only validated safetensors
    # payloads so that the C++ runtime does not need PyTorch.
    import numpy as np
    from safetensors import deserialize

    result = {}
    for key, tensor in deserialize(path.read_bytes()):
        dtype = tensor["dtype"]
        if dtype == "BF16":
            bits = np.frombuffer(tensor["data"], "<u2").astype("<u4")
            array = (bits << 16).view("<f4")
        elif dtype in ("F16", "F32"):
            array = np.frombuffer(tensor["data"], "<f2" if dtype == "F16" else "<f4")
        else:
            raise ValueError(f"Unsupported LoRA dtype {dtype}")
        result[key] = array.reshape(tensor["shape"])
    return result


def read(model, framework):
    """Return A/B matrices keyed by physical weight. Reject partial and ambiguous adapters."""
    if _env(model) not in os.environ:
        return {}
    spec = json.loads(os.environ[_env(model)])
    if spec["model"] != model:
        raise ValueError(f"Expected a {model} LoRA")
    path = Path(spec["path"])
    digest, config = identity(path)
    if spec["sha256"] != digest:
        raise ValueError("LoRA changed on disk. Reload the adapter before generating.")
    if framework == "mlx":
        import mlx.core as mx

        tensors, meta = mx.load(str(path), return_metadata=True)
    elif framework == "np":
        with safe_open(str(path), framework="np") as file:
            meta = file.metadata() or {}
        tensors = _numpy_tensors(path)
    else:
        with safe_open(str(path), framework=framework) as file:
            meta = file.metadata() or {}
            tensors = {k: file.get_tensor(k) for k in file.keys()}
    # Reject corrupt weights during loading, before they can poison a song.
    if framework == "mlx":
        finite = mx.all(mx.stack([mx.all(mx.isfinite(v)) for v in tensors.values()]))
    elif framework == "np":
        import numpy as np

        finite = all(np.isfinite(v).all() for v in tensors.values())
    else:
        import torch

        finite = all(torch.isfinite(v).all() for v in tensors.values())
    if not finite:
        raise ValueError("LoRA contains non-finite weights")

    parts = {}
    for key, value in tensors.items():
        name, side = _key(key, model)
        group = parts.setdefault(name, {})
        # Per-module alphas are scalars, stored with zero or one dimension.
        valid = math.prod(value.shape) == 1 if side == "alpha" else value.ndim == 2
        if side in group or not valid:
            raise ValueError(f"Invalid LoRA matrix {key}")
        group[side] = value
    result = {}
    for name, group in parts.items():
        module_alpha = group.pop("alpha", None)
        if group.keys() != {"A", "B"}:
            raise ValueError(f"Incomplete LoRA pair for {name}")
        a, b = group["A"], group["B"]
        rank = a.shape[0]
        if not rank or rank != b.shape[1]:
            raise ValueError(f"Invalid LoRA rank for {name}")
        alpha = config.get("lora_alpha", meta.get("alpha", meta.get("lora_alpha")))
        if module_alpha is not None:
            alpha = module_alpha.item()
        divisor = math.sqrt(rank) if config.get("use_rslora") else rank
        factor = float(alpha) / divisor if alpha is not None else float(meta.get("lora_scale", 1))
        if not math.isfinite(factor) or factor <= 0:
            raise ValueError(f"Invalid LoRA multiplier for {name}")
        result[name] = Pair(a, b, factor * spec["scale"])
    if not result:
        raise ValueError("No LoRA weights found")
    return result


def merge_torch(model, module):
    """Apply to the fresh component only, before compilation or device offload."""
    pairs = read(model, "pt")
    if not pairs:
        return
    import torch

    parameters = dict(module.named_parameters())
    for name, pair in pairs.items():
        if model == "ace-step-1.5":
            from .backend.step15.weights import parameter

            _, name = parameter(name)
        if name not in parameters:
            raise ValueError(f"{model} has no LoRA target {name}")
        weight = parameters[name]
        # Transfer storage rather than writing through a possibly memory-mapped tensor.
        with torch.no_grad():
            weight.set_(pair.torch_weight(name, weight))


def merge_flash_dit(tensors):
    """Merge the DiT adapter into the checkpoint tensors before any backend builds, packs or offloads them."""
    pairs = read(FLASH_DIT, "pt")
    for name, pair in pairs.items():
        if name not in tensors:
            raise ValueError(f"Flash DiT has no LoRA target {name}")
        tensors[name] = pair.torch_weight(name, tensors[name])
    return len(pairs)


def flash_weights(weights):
    """Transform the checkpoint stream shared by Transformers, nano-vLLM and vLLM."""
    pairs = read("flash", "pt")
    if not pairs:
        yield from weights
        return
    import torch

    # Weight scales and zero points can precede or follow the packed matrix.
    # Only buffer quantized projections changed by this adapter.
    packed = {}
    for name, weight in weights:
        prefix, _, part = name.rpartition(".")
        key = prefix.removeprefix("model.language_model.") + ".weight"
        if key not in pairs:
            yield name, weight
        elif part == "weight" and weight.dtype in (torch.bfloat16, torch.float16, torch.float32):
            yield name, pairs.pop(key).torch_weight(name, weight)
        else:
            packed.setdefault(prefix, {})[part] = weight

    for prefix in list(packed):
        from .backend.pytorch.lora import merge_packed

        pair = pairs.pop(prefix.removeprefix("model.language_model.") + ".weight")
        values = packed.pop(prefix)
        merge_packed(prefix, values, pair)
        for part, value in values.items():
            yield f"{prefix}.{part}", value
    if pairs:
        raise ValueError(f"Flash has no LoRA target {next(iter(pairs))}")
