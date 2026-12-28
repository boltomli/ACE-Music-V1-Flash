"""Power-of-two constexpr vectorized Triton-MUSA kernels for ACE-Music-V1-Flash Audio Decoder."""

import torch
import triton
import triton.language as tl


@triton.jit
def _snake2d_nhwc_pow2_kernel(
    x_ptr,          # [B, T, F, C] fp16 contiguous
    alpha_ptr,      # [F] fp16
    inv_beta_ptr,   # [F] fp16
    out_ptr,        # [B, T, F, C] fp16 contiguous
    n_pixels,
    C_DIM: tl.constexpr,        # power of 2: 128, 256, 512, 1024, 2048
    F_DIM: tl.constexpr,        # power of 2: 8..2048
    BLOCK_P: tl.constexpr,      # e.g. 8 pixels
    BLOCK_C: tl.constexpr,      # e.g. 128 channels
):
    pid_p = tl.program_id(0)
    pid_c = tl.program_id(1)
    p_offs = pid_p * BLOCK_P + tl.arange(0, BLOCK_P)  # int32!
    p_mask = p_offs < n_pixels
    f_idx = p_offs & (F_DIM - 1)  # 1-cycle bitmask!
    a = tl.load(alpha_ptr + f_idx, mask=p_mask, other=0.0).to(tl.float32)      # [BLOCK_P]
    ib = tl.load(inv_beta_ptr + f_idx, mask=p_mask, other=0.0).to(tl.float32)  # [BLOCK_P]

    c_offs = pid_c * BLOCK_C + tl.arange(0, BLOCK_C)
    offs = p_offs[:, None].to(tl.int64) * C_DIM + c_offs[None, :]
    x = tl.load(x_ptr + offs, mask=p_mask[:, None], other=0.0).to(tl.float32)
    s = tl.sin(x * a[:, None])
    y = x + s * s * ib[:, None]
    tl.store(out_ptr + offs, y.to(out_ptr.dtype.element_ty), mask=p_mask[:, None])


@triton.jit
def _add_nearest_nhwc_pow2_kernel(
    x_ptr,          # [B, T_out, F_out, C] fp16
    sh_ptr,         # [B, T_in, F_in, C] fp16
    out_ptr,        # [B, T_out, F_out, C] fp16 (aliases x_ptr!)
    n_pixels,
    C_DIM: tl.constexpr,
    T_OUT: tl.constexpr,
    F_OUT: tl.constexpr,
    T_IN: tl.constexpr,
    F_IN: tl.constexpr,
    ST: tl.constexpr,
    SF: tl.constexpr,
    BLOCK_P: tl.constexpr,
    BLOCK_C: tl.constexpr,
):
    pid_p = tl.program_id(0)
    pid_c = tl.program_id(1)
    p_offs = pid_p * BLOCK_P + tl.arange(0, BLOCK_P)  # int32!
    p_mask = p_offs < n_pixels
    # All powers of 2 -> single-cycle shifts & masks!
    f_out = p_offs & (F_OUT - 1)
    tmp = p_offs // F_OUT
    t_out = tmp & (T_OUT - 1)
    b = tmp // T_OUT
    sh_pix = (b * T_IN + (t_out // ST)) * F_IN + (f_out // SF)

    c_offs = pid_c * BLOCK_C + tl.arange(0, BLOCK_C)
    x_offs = p_offs[:, None].to(tl.int64) * C_DIM + c_offs[None, :]
    sh_offs = sh_pix[:, None].to(tl.int64) * C_DIM + c_offs[None, :]
    xv = tl.load(x_ptr + x_offs, mask=p_mask[:, None], other=0.0).to(tl.float32)
    sv = tl.load(sh_ptr + sh_offs, mask=p_mask[:, None], other=0.0).to(tl.float32)
    tl.store(out_ptr + x_offs, (xv + sv).to(out_ptr.dtype.element_ty), mask=p_mask[:, None])


@triton.jit
def _snake1d_nct_kernel(
    x_ptr, alpha_ptr, inv_beta_ptr, out_ptr,
    C_dim, T_dim, n_elements, BLOCK_SIZE: tl.constexpr,
):
    pid = tl.program_id(0).to(tl.int64)
    offs = pid * BLOCK_SIZE + tl.arange(0, BLOCK_SIZE)
    mask = offs < n_elements
    c_idx = (offs // T_dim) % C_dim
    x = tl.load(x_ptr + offs, mask=mask, other=0.0).to(tl.float32)
    a = tl.load(alpha_ptr + c_idx, mask=mask, other=0.0).to(tl.float32)
    ib = tl.load(inv_beta_ptr + c_idx, mask=mask, other=0.0).to(tl.float32)
    s = tl.sin(x * a)
    y = x + s * s * ib
    tl.store(out_ptr + offs, y.to(out_ptr.dtype.element_ty), mask=mask)


@triton.jit
def _shift_reduce_7x7_complex_kernel(
    p_ptr, b_ptr, out_ptr,
    T, F_dim, BTF,
    BLOCK_F: tl.constexpr,
):
    pid_f = tl.program_id(0)
    pid_bt = tl.program_id(1).to(tl.int64)
    b = pid_bt // T
    t = pid_bt % T
    f_offs = pid_f * BLOCK_F + tl.arange(0, BLOCK_F)
    f_mask = f_offs < F_dim

    acc0 = tl.full((BLOCK_F,), tl.load(b_ptr + 0).to(tl.float32), dtype=tl.float32)
    acc1 = tl.full((BLOCK_F,), tl.load(b_ptr + 1).to(tl.float32), dtype=tl.float32)

    for dt in tl.static_range(7):
        ti = t + dt - 3
        t_valid = (ti >= 0) & (ti < T)
        row_base = (b * T + ti) * F_dim
        for df in tl.static_range(7):
            fi = f_offs + df - 3
            valid = t_valid & (fi >= 0) & (fi < F_dim) & f_mask
            k = dt * 7 + df
            off0 = (k * 2 + 0).to(tl.int64) * BTF + row_base + fi
            off1 = (k * 2 + 1).to(tl.int64) * BTF + row_base + fi
            acc0 += tl.load(p_ptr + off0, mask=valid, other=0.0).to(tl.float32)
            acc1 += tl.load(p_ptr + off1, mask=valid, other=0.0).to(tl.float32)

    F_pad = F_dim + 1
    out_base = (pid_bt * F_pad + f_offs) * 2
    tl.store(out_ptr + out_base + 0, acc0, mask=f_mask)
    tl.store(out_ptr + out_base + 1, acc1, mask=f_mask)
    if pid_f == 0:
        nyq_base = (pid_bt * F_pad + F_dim) * 2
        tl.store(out_ptr + nyq_base + 0, 0.0)
        tl.store(out_ptr + nyq_base + 1, 0.0)


def _is_pow2(n: int) -> bool:
    return n > 0 and (n & (n - 1)) == 0


def fused_snake2d(x: torch.Tensor, alpha: torch.Tensor, inv_beta: torch.Tensor, inplace: bool = False) -> torch.Tensor:
    B, C, T, F_dim = x.shape
    if x.is_contiguous(memory_format=torch.channels_last) and _is_pow2(C) and _is_pow2(F_dim):
        out = x if inplace else torch.empty_like(x)
        n_pixels = B * T * F_dim
        BLOCK_C = min(128, C)
        BLOCK_P = 8 if BLOCK_C == 128 else 16
        grid = (triton.cdiv(n_pixels, BLOCK_P), C // BLOCK_C)
        _snake2d_nhwc_pow2_kernel[grid](
            x, alpha, inv_beta, out, n_pixels,
            C_DIM=C, F_DIM=F_dim, BLOCK_P=BLOCK_P, BLOCK_C=BLOCK_C, num_warps=4,
        )
        return out
    # Fallback for non-pow2 shapes (e.g. short tail chunk)
    a = alpha.view(1, 1, 1, -1)
    ib = inv_beta.view(1, 1, 1, -1)
    y = x * a
    torch.sin(y, out=y)
    y.mul_(y).mul_(ib).add_(x)
    return y


def fused_snake1d(x: torch.Tensor, alpha: torch.Tensor, inv_beta: torch.Tensor, inplace: bool = False) -> torch.Tensor:
    if not x.is_contiguous():
        x = x.contiguous()
    out = x if inplace else torch.empty_like(x)
    B, C, T = x.shape
    n = x.numel()
    BLOCK_SIZE = 1024
    _snake1d_nct_kernel[(triton.cdiv(n, BLOCK_SIZE),)](x, alpha, inv_beta, out, C, T, n, BLOCK_SIZE=BLOCK_SIZE, num_warps=4)
    return out


def fused_add_nearest(x: torch.Tensor, shortcut: torch.Tensor, stride: tuple[int, int], inplace: bool = True) -> torch.Tensor:
    st, sf = stride
    B, C, T_out, F_out = x.shape
    _, _, T_in, F_in = shortcut.shape
    if (
        x.is_contiguous(memory_format=torch.channels_last)
        and shortcut.is_contiguous(memory_format=torch.channels_last)
        and _is_pow2(C) and _is_pow2(T_out) and _is_pow2(F_out) and _is_pow2(T_in) and _is_pow2(F_in)
    ):
        out = x if inplace else torch.empty_like(x)
        n_pixels = B * T_out * F_out
        BLOCK_C = min(128, C)
        BLOCK_P = 8 if BLOCK_C == 128 else 16
        grid = (triton.cdiv(n_pixels, BLOCK_P), C // BLOCK_C)
        _add_nearest_nhwc_pow2_kernel[grid](
            x, shortcut, out, n_pixels,
            C_DIM=C, T_OUT=T_out, F_OUT=F_out, T_IN=T_in, F_IN=F_in,
            ST=st, SF=sf, BLOCK_P=BLOCK_P, BLOCK_C=BLOCK_C, num_warps=4,
        )
        return out
    sh_up = torch.nn.functional.interpolate(shortcut, scale_factor=stride, mode="nearest")
    return x.add_(sh_up) if inplace else (x + sh_up)


def fused_output_conv7x7_to_complex_buf(x_nhwc: torch.Tensor, w_mat_98x128: torch.Tensor, bias_2: torch.Tensor) -> torch.Tensor:
    B, C, T, F_dim = x_nhwc.shape
    x_T = x_nhwc.permute(0, 2, 3, 1).reshape(B * T * F_dim, C).T
    P = torch.mm(w_mat_98x128, x_T)
    out = torch.empty((B, T, F_dim + 1, 2), dtype=torch.float32, device=x_nhwc.device)
    BLOCK_F = 128
    _shift_reduce_7x7_complex_kernel[(triton.cdiv(F_dim, BLOCK_F), B * T)](
        P, bias_2, out, T, F_dim, B * T * F_dim, BLOCK_F=BLOCK_F, num_warps=4
    )
    return out

