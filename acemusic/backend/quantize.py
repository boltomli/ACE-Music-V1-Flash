"""Integer weights for vLLM's language models, in the layout of compressed-tensors.

Groups of 32 weights share a scale and a clipping range that is searched for: INT8 is symmetric,
INT4 has zero points. No calibration data is used. ``src/tools/quantize_lm.py`` writes Flash's
checkpoints with this, ``song_qwen`` packs the other models in the same way while they are loaded.
"""

import re

GROUP = 32
# The clipping ranges that are tried for every group, as parts of its whole range.
SHRINKS = tuple(1 - 0.02 * step for step in range(21))
# How many weights are searched at once. The search needs about 24 bytes for each of them.
PIECE = 2**22
# The matrices that are packed. The embedding, the norms and the output head keep 16 bits.
PACKED = re.compile(r"\.layers\.(\d+)\.(?:self_attn|mlp)\.\w+_proj\.weight$")


def width(name, bits, careful=0):
    """The bits of the weight ``name``. The first ``careful`` layers of an INT4 model are INT8."""
    layer = PACKED.search(name)
    if bits == 16 or layer is None:
        return 16
    return 8 if int(layer[1]) < careful else bits


def fake_quantize(weight, scale, zero_point, low, high):
    import torch

    return (torch.clamp(torch.round(weight / scale + zero_point), low, high) - zero_point) * scale


def search_qparams(weight, args, shrinks, norm=2.4):
    """Per-group min/max clipping that minimises the |error|^norm of the dequantized weight."""
    from compressed_tensors.quantization.utils import calculate_qparams
    import torch

    rows, columns = weight.shape
    groups = weight.reshape(rows, columns // args.group_size, args.group_size)
    low, high = -(2 ** (args.num_bits - 1)), 2 ** (args.num_bits - 1) - 1
    minimum, maximum = groups.amin(-1), groups.amax(-1)
    best_error = torch.full_like(minimum, float("inf"))
    best_scale = torch.empty_like(minimum)
    best_zero = torch.empty_like(minimum)
    for shrink in shrinks:
        scale, zero = calculate_qparams(minimum * shrink, maximum * shrink, args)
        # The checkpoint stores BF16 scales; search with the values the kernel will read.
        scale = scale.to(torch.bfloat16).float()
        zero = zero.float()
        restored = fake_quantize(groups, scale[..., None], zero[..., None], low, high)
        error = (restored - groups).abs().pow(norm).sum(-1)
        better = error < best_error
        best_error = torch.where(better, error, best_error)
        best_scale = torch.where(better, scale, best_scale)
        best_zero = torch.where(better, zero, best_zero)
    return best_scale, best_zero


def packed_size(count, bits):
    """The bytes of ``count`` packed weights, with the scale and zero point of every group."""
    if bits == 16:
        return 2 * count
    return count * bits // 8 + count // GROUP * 2 + (count // GROUP * bits // 8 if bits == 4 else 0)


def configuration(bits, careful=0):
    """The ``quantization_config`` with which vLLM reads what ``pack`` returns."""

    def group(bits, target):
        weights = dict(
            num_bits=bits,
            type="int",
            symmetric=bits == 8,
            strategy="group",
            group_size=GROUP,
            dynamic=False,
            observer="mse",
            observer_kwargs={},
            zp_dtype=None if bits == 8 else "torch.int8",
        )
        return dict(targets=[target], weights=weights, format="pack-quantized")

    groups = dict(group_0=group(bits, "Linear"))
    if bits == 4 and careful:
        # vLLM looks for a layer's name before its class.
        groups["group_1"] = group(8, rf"re:.*\.layers\.({'|'.join(map(str, range(careful)))})\..*")
    return dict(
        quant_method="compressed-tensors",
        format="pack-quantized",
        quantization_status="compressed",
        config_groups=groups,
        ignore=["lm_head"],
    )


def pack(weight, bits):
    """The tensors that take the place of ``weight``, by the last part of their name.

    A few rows at a time: a whole matrix would need several times its own memory on the card.
    """
    from compressed_tensors.compressors.pack_quantized.helpers import pack_to_int32
    from compressed_tensors.quantization import QuantizationArgs
    import torch

    args = QuantizationArgs(num_bits=bits, type="int", symmetric=bits == 8, strategy="group", group_size=GROUP)
    limit = 2 ** (bits - 1)
    packed, scales, zeros = [], [], []
    for rows in weight.split(max(1, PIECE // weight.shape[1])):
        rows = rows.float()
        scale, zero = search_qparams(rows, args, SHRINKS)
        codes = torch.round(rows.reshape(*scale.shape, GROUP) / scale[..., None] + zero[..., None])
        codes = codes.clamp(-limit, limit - 1).to(torch.int8).reshape(rows.shape)
        packed.append(pack_to_int32(codes, bits))
        scales.append(scale.to(torch.bfloat16))
        zeros.append(zero.to(torch.int8))
    parts = dict(weight_packed=torch.cat(packed), weight_scale=torch.cat(scales))
    if bits == 4:
        # The zero points are packed along the rows, so only when all of them are there.
        parts["weight_zero_point"] = pack_to_int32(torch.cat(zeros), bits, packed_dim=0)
    return parts
