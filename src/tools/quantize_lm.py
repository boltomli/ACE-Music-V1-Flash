"""Quantize the looped language model for the vLLM worker.

Run in the vLLM environment (it provides compressed-tensors):

    python src/tools/quantize_lm.py --source WEIGHTS/lm --out WEIGHTS/lm-int4 --bits 4
    python src/tools/quantize_lm.py --source WEIGHTS/lm --out WEIGHTS/lm-int8 --bits 8
    python src/tools/quantize_lm.py --source WEIGHTS/lm --out WEIGHTS/lm-fp8-block --fp8-block

Pass the output directory to generate as --target. It holds the quantized
model.safetensors, a config.json with the compressed-tensors quantization_config,
copies of the tokenizer and loop files, and quantization.json with the error of
every projection.

No calibration data is used. Every Linear projection of the 24 decoder layers
(186 tensors) is rounded to integers in groups of 32 input columns, and each
group's clipping range is chosen by an MSE search. INT4 is asymmetric (zero
points) and INT8 is symmetric: those are the two layouts vLLM's Marlin kernel
implements. The embedding (tied output head), the norms, the GDN convolution
and the loop injection stay BF16.

With --fp8-block the projections are stored as float8_e4m3fn with one float32
scale per 128x128 tile and dynamic per-token activation scales over the same
128-wide group, the layout compressed-tensors calls ``float-quantized`` with a
``block`` weight strategy. That is what vLLM's block-scaled FP8 path reads (on
MUSA, DeepGEMM wants exactly weight blocks of 128x128 and activation groups of
1x128). The two GDN gate projections (``in_proj_a``/``in_proj_b``, 16 rows) are
smaller than one block row, so they stay BF16 and the config ignores them; vLLM
fuses them into a single ``in_proj_ba`` layer at runtime.
"""

import argparse
import json
from pathlib import Path
import shutil
from time import perf_counter

import torch
from compressed_tensors.compressors.pack_quantized.base import PackedQuantizationCompressor
from compressed_tensors.quantization import QuantizationArgs, QuantizationScheme
from compressed_tensors.quantization.utils import calculate_qparams
from safetensors import safe_open
from safetensors.torch import save_file

from acemusic.backend.quantize import SHRINKS, search_qparams

PROJECTIONS = (
    "linear_attn.in_proj_qkv",
    "linear_attn.in_proj_z",
    "linear_attn.in_proj_b",
    "linear_attn.in_proj_a",
    "linear_attn.out_proj",
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "mlp.gate_proj",
    "mlp.up_proj",
    "mlp.down_proj",
)


def block_qparams(weight, block, args):
    """One min/max scale per ``block x block`` tile, in the checkpoint's [rows, cols] layout."""
    rows, columns = weight.shape
    tiles = weight.reshape(rows // block, block, columns // block, block).transpose(1, 2)
    minimum, maximum = tiles.amin(dim=(-2, -1)), tiles.amax(dim=(-2, -1))
    scale, _ = calculate_qparams(minimum, maximum, args)
    return scale


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True, help="BF16 language model directory")
    parser.add_argument("--out", type=Path, required=True, help="directory for the quantized checkpoint")
    parser.add_argument("--bits", type=int, default=4, choices=(4, 8))
    parser.add_argument("--group-size", type=int, default=32, choices=(32, 64, 128))
    parser.add_argument(
        "--symmetric",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="default: symmetric for 8 bits, asymmetric for 4 bits (what Marlin supports)",
    )
    parser.add_argument("--no-search", action="store_true", help="plain min/max rounding without the clipping search")
    parser.add_argument(
        "--w8a8",
        action="store_true",
        help="INT8 weights with dynamic per-token INT8 activations (int-quantized) "
        "instead of a packed weight-only scheme",
    )
    parser.add_argument(
        "--fp8-block",
        action="store_true",
        help="FP8 weights with one scale per 128x128 tile and dynamic per-token FP8 "
        "activations (float-quantized, block strategy); projections smaller than one "
        "block row stay BF16",
    )
    parser.add_argument("--block-size", type=int, default=128, choices=(32, 64, 128), help="--fp8-block tile")
    # On a GPU, compressed-tensors rounds with a Triton kernel written for CUDA; under ROCm it
    # fails to compile (`__nv_rintf`), so an AMD card quantizes on the CPU (about three minutes).
    nvidia = torch.cuda.is_available() and not torch.version.hip
    parser.add_argument("--device", default="cuda" if nvidia else "cpu")
    args = parser.parse_args()
    if args.w8a8 and args.fp8_block:
        parser.error("--w8a8 and --fp8-block are different checkpoint formats; choose one")
    if args.w8a8:
        from compressed_tensors.compressors.naive_quantized.base import IntQuantizationCompressor

        symmetric, fmt = True, "int-quantized"
        weights = QuantizationArgs(num_bits=8, type="int", symmetric=True, strategy="channel", dynamic=False)
        activations = QuantizationArgs(num_bits=8, type="int", symmetric=True, strategy="token", dynamic=True)
        scheme = QuantizationScheme(targets=["Linear"], weights=weights, input_activations=activations, format=fmt)
        compressor = IntQuantizationCompressor
    elif args.fp8_block:
        from compressed_tensors.compressors.naive_quantized.base import FloatQuantizationCompressor

        symmetric, fmt = True, "float-quantized"
        weights = QuantizationArgs(
            num_bits=8,
            type="float",
            symmetric=True,
            strategy="block",
            block_structure=[args.block_size, args.block_size],
            observer="minmax",
        )
        activations = QuantizationArgs(num_bits=8, type="float", symmetric=True, strategy="token", dynamic=True)
        scheme = QuantizationScheme(targets=["Linear"], weights=weights, input_activations=activations, format=fmt)
        compressor = FloatQuantizationCompressor
    else:
        symmetric = args.bits == 8 if args.symmetric is None else args.symmetric
        fmt = "pack-quantized"
        weights = QuantizationArgs(
            num_bits=args.bits,
            type="int",
            symmetric=symmetric,
            strategy="group",
            group_size=args.group_size,
            observer="minmax" if args.no_search else "mse",
        )
        activations = None
        scheme = QuantizationScheme(targets=["Linear"], weights=weights, format=fmt)
        compressor = PackedQuantizationCompressor
    shrinks = [1.0] if args.no_search else SHRINKS

    args.out.mkdir(parents=True, exist_ok=True)
    started = perf_counter()
    output, report, projections, unquantized = {}, [], [], []
    with safe_open(str(args.source / "model.safetensors"), framework="pt", device="cpu") as archive:
        names = list(archive.keys())
        for index, name in enumerate(names):
            tensor = archive.get_tensor(name)
            module = name.removesuffix(".weight")
            if not (name.endswith(".weight") and module.endswith(PROJECTIONS) and ".layers." in name):
                output[name] = tensor
                continue
            projections.append(module)
            if tensor.ndim != 2:
                raise ValueError(f"{name}: unexpected projection shape {tuple(tensor.shape)}")
            if args.fp8_block:
                # A block tile spans both dimensions, so a projection shorter than one block
                # row cannot be stored this way; vLLM fuses in_proj_a/in_proj_b into a
                # 32-row in_proj_ba, which a 128-wide tile cannot cover either.
                if tensor.shape[0] % args.block_size or tensor.shape[1] % args.block_size:
                    output[name] = tensor
                    unquantized.append(module)
                    continue
            elif tensor.shape[1] % args.group_size:
                raise ValueError(f"{name}: unexpected projection shape {tuple(tensor.shape)}")
            weight = tensor.to(args.device, torch.float32)
            if args.w8a8:
                # The W8A8 preset: one scale per output channel, activations per token at
                # inference time, so no calibration data is needed here.
                scale = weight.abs().amax(dim=1, keepdim=True).clamp_min(1e-8) / 127.0
                state = compressor.compress({"weight": weight, "weight_scale": scale}, scheme)
            elif args.fp8_block:
                scale = block_qparams(weight, args.block_size, weights)
                state = compressor.compress({"weight": weight, "weight_scale": scale}, scheme)
            else:
                scale, zero = search_qparams(weight, weights, shrinks)
                state = compressor.compress(
                    {"weight": weight, "weight_scale": scale, "weight_zero_point": zero.to(torch.int8)}, scheme
                )
            # Packed integer checkpoints store BF16 scales; float8 block scales stay FP32,
            # which is the dtype vLLM's block-scaled kernels read.
            if not args.fp8_block:
                state["weight_scale"] = state["weight_scale"].to(torch.bfloat16)
            restored = compressor.decompress(
                {key: value.float() if key == "weight_scale" else value for key, value in state.items()}, scheme
            )["weight"]
            relative = float((restored - weight).norm() / weight.norm())
            report.append({"name": module, "shape": list(tensor.shape), "relative_error": relative})
            for key, value in state.items():
                output[f"{module}.{key}"] = value.cpu().contiguous()
            if index % 40 == 0:
                print(f"{index}/{len(names)} {module} rel_err={relative:.4f}", flush=True)
    if len(projections) != 186:
        raise ValueError(f"expected 186 projections, found {len(projections)}")
    if len(report) != len(projections) - len(unquantized):
        raise ValueError(f"expected {len(projections) - len(unquantized)} quantized projections, found {len(report)}")
    save_file(output, str(args.out / "model.safetensors"), metadata={"format": "pt"})

    config = json.loads((args.source / "config.json").read_text(encoding="utf-8"))
    import compressed_tensors

    # vLLM fuses in_proj_a/in_proj_b into in_proj_ba on Qwen3.5, so a 128-wide block has to
    # leave that projection out; the regexes cover the saved shards and the fused layer.
    ignore = ["lm_head"]
    if args.fp8_block:
        ignore += [r"re:.*\.in_proj_ba$", r"re:.*\.in_proj_[ab]$"]
    config["quantization_config"] = {
        "config_groups": {
            "group_0": {
                "format": fmt,
                "input_activations": None
                if activations is None
                else {
                    "actorder": None,
                    "block_structure": None,
                    "dynamic": True,
                    "group_size": None,
                    "num_bits": 8,
                    "observer": None,
                    "observer_kwargs": {},
                    "scale_dtype": None,
                    "strategy": "token",
                    "symmetric": True,
                    "type": "float" if args.fp8_block else "int",
                    "zp_dtype": None,
                },
                "output_activations": None,
                "targets": ["Linear"],
                "weights": {
                    "actorder": None,
                    "block_structure": [args.block_size, args.block_size] if args.fp8_block else None,
                    "dynamic": False,
                    "group_size": None if (args.w8a8 or args.fp8_block) else args.group_size,
                    "num_bits": 8 if (args.w8a8 or args.fp8_block) else args.bits,
                    "observer": "minmax" if (args.w8a8 or args.fp8_block) else weights.observer,
                    "observer_kwargs": {},
                    "scale_dtype": None,
                    "strategy": "block" if args.fp8_block else ("channel" if args.w8a8 else "group"),
                    "symmetric": True if (args.w8a8 or args.fp8_block) else symmetric,
                    "type": "float" if args.fp8_block else "int",
                    "zp_dtype": None if (args.w8a8 or symmetric) else "torch.int8",
                },
            }
        },
        "format": fmt,
        "global_compression_ratio": None,
        "ignore": ignore,
        "kv_cache_scheme": None,
        "quant_method": "compressed-tensors",
        "quantization_status": "compressed",
        "sparsity_config": {},
        "transform_config": {},
        "version": compressed_tensors.__version__,
    }
    (args.out / "config.json").write_text(json.dumps(config, indent=2), encoding="utf-8")
    for path in args.source.iterdir():
        if path.name in ("model.safetensors", "config.json"):
            continue
        target = args.out / path.name
        if path.is_dir():
            shutil.copytree(path, target, dirs_exist_ok=True)
        else:
            shutil.copy2(path, target)

    errors = [row["relative_error"] for row in report]
    summary = {
        "source": args.source.name,
        "scheme": "FP8_BLOCK" if args.fp8_block else ("W8A8" if args.w8a8 else f"W{args.bits}A16"),
        "bits": 8 if (args.w8a8 or args.fp8_block) else args.bits,
        "block_size": [args.block_size, args.block_size] if args.fp8_block else None,
        "group_size": None if (args.w8a8 or args.fp8_block) else args.group_size,
        "symmetric": True if (args.w8a8 or args.fp8_block) else symmetric,
        "method": "rtn-minmax" if (args.w8a8 or args.no_search or args.fp8_block) else "rtn-mse-clip",
        "projections": len(report),
        "unquantized": unquantized,
        "mean_relative_error": sum(errors) / len(errors),
        "max_relative_error": max(errors),
        "bytes": (args.out / "model.safetensors").stat().st_size,
        "seconds": perf_counter() - started,
    }
    (args.out / "quantization.json").write_text(json.dumps({**summary, "layers": report}, indent=1), encoding="utf-8")
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
