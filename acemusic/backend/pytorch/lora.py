"""Merge a Flash projection before the vLLM or nano-vLLM kernels repack it."""

import torch


def merge_packed(name, values, pair):
    """Keep the checkpoint's grouping and representation. Refit the affected scales."""
    rows, cols = pair.b.shape[0], pair.a.shape[1]
    scale = values.get("weight_scale")
    if scale is None or "weight_g_idx" in values:
        raise ValueError(f"Unsupported quantized LoRA projection {name}")
    if "weight_packed" in values:
        # Use the checkpoint codec directly. Importing the nano-vLLM runner
        # here would require Triton even on a CPU-only Transformers install.
        from compressed_tensors.compressors.pack_quantized.helpers import pack_to_int32, unpack_from_int32

        packed = values["weight_packed"]
        bits = packed.numel() * 32 // (rows * cols)
        if bits not in (4, 8) or tuple(packed.shape) != (rows, cols * bits // 32):
            raise ValueError(f"LoRA shape mismatch for packed {name}")
        group = cols // scale.shape[-1]
        codes = unpack_from_int32(packed, bits, torch.Size((rows, cols))).float().view(rows, -1, group)
        zero = values.get("weight_zero_point")
        if zero is not None:
            codes -= unpack_from_int32(zero, bits, scale.shape, packed_dim=0).float().unsqueeze(-1)
        weight = (codes * scale.float().unsqueeze(-1)).view(rows, cols)
        merged = pair.torch_weight(name, weight).view_as(codes)
        limit = 2 ** (bits - 1)
        if zero is None:
            new_scale = merged.abs().amax(-1).clamp_min(1e-10) / (limit - 1)
            offset = 0
        else:
            low = merged.amin(-1).clamp_max(0)
            high = merged.amax(-1).clamp_min(0)
            new_scale = (high - low).clamp_min(1e-10) / (2 * limit - 1)
            offset = (-limit - low / new_scale).round().clamp(-limit, limit - 1)
            values["weight_zero_point"] = pack_to_int32(offset.to(torch.int8), bits, packed_dim=0)
            offset = offset.unsqueeze(-1)
        values["weight_scale"] = new_scale.to(scale.dtype)
        codes = (merged / values["weight_scale"].float().unsqueeze(-1)).round() + offset
        codes = codes.clamp(-limit, limit - 1).view(rows, cols).to(torch.int8)
        values["weight_packed"] = pack_to_int32(codes, bits)
        return

    # Per-channel INT8 / FP8 and square block FP8 use one scale per tile.
    weight = values.get("weight")
    if weight is None or weight.dtype not in (torch.int8, torch.float8_e4m3fn):
        raise ValueError(f"Unsupported packed LoRA projection {name}")
    pair.check(name, weight.shape)
    scales = scale.reshape(scale.shape[0], -1)
    tile = (scales.shape[0], rows // scales.shape[0], scales.shape[1], cols // scales.shape[1])
    exponent = scale.dtype == torch.uint8
    if exponent and (weight.dtype != torch.float8_e4m3fn or tile[1::2] != (1, 32)):
        raise ValueError(f"Unsupported scale layout for {name}")
    factors = torch.exp2(scales.float() - 127) if exponent else scales.float()
    dense = weight.float().view(tile) * factors[:, None, :, None]
    merged = pair.torch_weight(name, dense.reshape(rows, cols)).view(tile)
    limit = 127 if weight.dtype == torch.int8 else 448
    factors = merged.abs().amax((1, 3)).clamp_min(1e-10) / limit
    if exponent:
        encoded = (factors.log2().ceil() + 127).clamp(0, 254)
        factors = torch.exp2(encoded - 127)
    values["weight_scale"] = (encoded if exponent else factors).reshape_as(scale).to(scale.dtype)
    quantized = merged / factors[:, None, :, None]
    if weight.dtype == torch.int8:
        quantized = quantized.round()
    values["weight"] = quantized.clamp(-limit, limit).reshape_as(weight).to(weight.dtype)
