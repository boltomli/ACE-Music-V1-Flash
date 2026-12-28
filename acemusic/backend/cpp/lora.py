"""Translate a Flash adapter for the looped GGUF without rewriting the base model."""

from pathlib import Path
from tempfile import TemporaryDirectory

from ...lora import read

# The Flash 2B tower has equal numbers of linear key and value heads, so the
# llama.cpp converter leaves the V rows in their original order.
NAMES = {
    "mlp.up_proj": "ffn_up",
    "mlp.down_proj": "ffn_down",
    "mlp.gate_proj": "ffn_gate",
    "self_attn.q_proj": "attn_q",
    "self_attn.k_proj": "attn_k",
    "self_attn.v_proj": "attn_v",
    "self_attn.o_proj": "attn_output",
    "linear_attn.in_proj_qkv": "attn_qkv",
    "linear_attn.in_proj_z": "attn_gate",
    "linear_attn.in_proj_a": "ssm_alpha",
    "linear_attn.in_proj_b": "ssm_beta",
    "linear_attn.out_proj": "ssm_out",
}
# Some converters concatenate projections with a shared input. Zero-pad the
# missing rows and concatenate ranks to preserve independent A/B factors.
FUSED = {
    "attn_qkv": ("attn_qkv_gate", 0, 8192),
    "attn_gate": ("attn_qkv_gate", 6144, 8192),
    "ssm_beta": ("ssm_beta_alpha", 0, 32),
    "ssm_alpha": ("ssm_beta_alpha", 16, 32),
}


def translate(pairs, shapes):
    import numpy as np

    grouped = {}
    for key, pair in pairs.items():
        _, index, block, projection, _ = key.split(".")
        # convert_lm.py reserves two extra eight-layer visits before the coda.
        layer = int(index)
        prefix = f"blk.{layer if layer < 16 else layer + 16}."
        name = NAMES[block + "." + projection]
        target = prefix + name + ".weight"
        offset = 0
        if target not in shapes and name in FUSED:
            fused, offset, rows = FUSED[name]
            target = prefix + fused + ".weight"
            if target not in shapes or shapes[target][0] != rows:
                raise ValueError(f"Incompatible GGUF target {target}")
            expected = {"attn_qkv": 6144, "attn_gate": 2048}.get(name, 16)
            pair.check(key, (expected, shapes[target][1]))
        elif target in shapes:
            pair.check(key, shapes[target])
        else:
            raise ValueError(f"GGUF has no LoRA target {target}")
        grouped.setdefault(target, []).append((offset, pair))
    for target, entries in grouped.items():
        a = np.concatenate([pair.a for _, pair in entries])
        b = np.zeros((shapes[target][0], len(a)), dtype=np.float32)
        start = 0
        for offset, pair in entries:
            end = start + pair.a.shape[0]
            b[offset : offset + len(pair.b), start:end] = pair.b.astype(np.float32) * pair.factor
            start = end
        yield target, a.astype(np.float32), b


def start(program, command, model):
    pairs = read("flash", "np")
    if not pairs:
        return program(command)
    try:
        import gguf
    except ImportError as exc:
        raise RuntimeError("Flash C++ LoRA needs the gguf Python package used by convert_lm.py") from exc

    shapes = {t.name: tuple(reversed(t.shape)) for t in gguf.GGUFReader(model).tensors}
    with TemporaryDirectory(prefix="ace-lora-") as directory:
        path = Path(directory) / "adapter.gguf"
        writer = gguf.GGUFWriter(path, "qwen35")
        writer.add_type("adapter")
        writer.add_string("adapter.type", "lora")
        writer.add_float32("adapter.lora.alpha", 0.0)  # strength is already in B
        for name, a, b in translate(pairs, shapes):
            writer.add_tensor(name + ".lora_a", a)
            writer.add_tensor(name + ".lora_b", b)
        writer.write_header_to_file()
        writer.write_kv_data_to_file()
        writer.write_tensors_to_file()
        writer.close()
        worker = program([*command, "--lora", path])
        if "lora-loaded" not in worker.ready:
            worker.close()
            raise RuntimeError("Update acemusic-lm to use a Flash LoRA")
        worker.ready.remove("lora-loaded")
        return worker
