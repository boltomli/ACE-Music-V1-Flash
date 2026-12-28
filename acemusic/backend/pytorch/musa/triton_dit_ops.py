"""Fused Triton-MUSA kernels for ACE-Music-V1-Flash DiT (Qwen3.5 hybrid GDN + FullAttn)."""

import torch
import triton
import triton.language as tl


@triton.jit
def _rmsnorm_kernel(
    x_ptr,
    w_ptr,
    out_ptr,
    WIDTH: tl.constexpr,
    BLOCK: tl.constexpr,
    EPS: tl.constexpr,
    BETA: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    row = tl.program_id(0).to(tl.int64)
    cols = tl.arange(0, BLOCK)
    mask = cols < WIDTH
    base = row * WIDTH
    x = tl.load(x_ptr + base + cols, mask=mask, other=0.0).to(tl.float32)
    var = tl.sum(tl.where(mask, x * x, 0.0), axis=0) / WIDTH
    inv = tl.rsqrt(var + EPS)
    w = (tl.load(w_ptr + cols, mask=mask, other=0.0).to(tl.float32) + BETA).to(INPUT_DTYPE).to(tl.float32)
    tl.store(out_ptr + base + cols, (x * inv * w).to(INPUT_DTYPE), mask=mask)


@triton.jit
def _add_rmsnorm_kernel(
    res_ptr,
    x_ptr,
    w_ptr,
    out_res_ptr,
    out_norm_ptr,
    WIDTH: tl.constexpr,
    BLOCK: tl.constexpr,
    EPS: tl.constexpr,
    BETA: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    row = tl.program_id(0).to(tl.int64)
    cols = tl.arange(0, BLOCK)
    mask = cols < WIDTH
    base = row * WIDTH
    r = tl.load(res_ptr + base + cols, mask=mask, other=0.0).to(tl.float32)
    x = tl.load(x_ptr + base + cols, mask=mask, other=0.0).to(tl.float32)
    tot = (r + x).to(INPUT_DTYPE)
    tl.store(out_res_ptr + base + cols, tot, mask=mask)
    xf = tot.to(tl.float32)
    var = tl.sum(tl.where(mask, xf * xf, 0.0), axis=0) / WIDTH
    inv = tl.rsqrt(var + EPS)
    w = (tl.load(w_ptr + cols, mask=mask, other=0.0).to(tl.float32) + BETA).to(INPUT_DTYPE).to(tl.float32)
    tl.store(out_norm_ptr + base + cols, (xf * inv * w).to(INPUT_DTYPE), mask=mask)


@triton.jit
def _silu_mul_strided_kernel(
    gate_up_ptr,
    out_ptr,
    stride_t,
    WIDTH: tl.constexpr,
    BLOCK: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    row = tl.program_id(0).to(tl.int64)
    cols = tl.program_id(1) * BLOCK + tl.arange(0, BLOCK)
    mask = cols < WIDTH
    base = row * stride_t
    g = tl.load(gate_up_ptr + base + cols, mask=mask, other=0.0).to(tl.float32)
    u = tl.load(gate_up_ptr + base + WIDTH + cols, mask=mask, other=0.0).to(tl.float32)
    sg = (g * tl.sigmoid(g)).to(INPUT_DTYPE).to(tl.float32)
    tl.store(out_ptr + row * WIDTH + cols, (sg * u).to(INPUT_DTYPE), mask=mask)


@triton.jit
def _causal_conv1d_silu_k4_split_kernel(
    x_ptr,
    w_ptr,
    b_ptr,
    q_ptr,
    k_ptr,
    v_ptr,
    T,
    stride_t,
    KEY_DIM: tl.constexpr,
    VAL_DIM: tl.constexpr,
    HAS_BIAS: tl.constexpr,
    REVERSE: tl.constexpr,
    BLOCK_T: tl.constexpr,
    BLOCK_D: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    """Fused causal depthwise conv1d (k=4) + SiLU + optional time-reverse + Q/K/V split.

    Reads directly from strided [T, >=2*KEY_DIM+VAL_DIM] (e.g. merged QKVZBA projection),
    writes contiguous Q [T, KEY_DIM], K [T, KEY_DIM], V [T, VAL_DIM] in scan order.
    """
    pid_t = tl.program_id(0)
    pid_d = tl.program_id(1)
    D_TOTAL = 2 * KEY_DIM + VAL_DIM

    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)  # scan-order time [0..T-1]
    d_offs = pid_d * BLOCK_D + tl.arange(0, BLOCK_D)
    t_mask = t_offs < T
    d_mask = d_offs < D_TOTAL

    # Load 4 filter weights for these channels: w is [D_TOTAL, 4] contiguous
    w0 = tl.load(w_ptr + d_offs * 4 + 0, mask=d_mask, other=0.0).to(tl.float32)
    w1 = tl.load(w_ptr + d_offs * 4 + 1, mask=d_mask, other=0.0).to(tl.float32)
    w2 = tl.load(w_ptr + d_offs * 4 + 2, mask=d_mask, other=0.0).to(tl.float32)
    w3 = tl.load(w_ptr + d_offs * 4 + 3, mask=d_mask, other=0.0).to(tl.float32)
    if HAS_BIAS:
        acc = tl.load(b_ptr + d_offs, mask=d_mask, other=0.0).to(tl.float32)[None, :]
    else:
        acc = tl.zeros((BLOCK_T, BLOCK_D), dtype=tl.float32)

    # Causal taps: tap j in {0,1,2,3} reads scan position (t - 3 + j)
    # If REVERSE=False: src_t = t - 3 + j (valid if 0 <= src_t < T)
    # If REVERSE=True:  src_t = (T - 1) - (t - 3 + j) = T + 2 - j - t (valid if 0 <= (t - 3 + j) < T)
    for j in tl.static_range(4):
        scan_pos = t_offs + (j - 3)
        valid_t = (scan_pos >= 0) & (scan_pos < T) & t_mask
        src_t = (T - 1 - scan_pos) if REVERSE else scan_pos
        ptrs = x_ptr + src_t[:, None].to(tl.int64) * stride_t + d_offs[None, :]
        vals = tl.load(ptrs, mask=valid_t[:, None] & d_mask[None, :], other=0.0).to(tl.float32)
        if j == 0:
            acc += vals * w0[None, :]
        elif j == 1:
            acc += vals * w1[None, :]
        elif j == 2:
            acc += vals * w2[None, :]
        else:
            acc += vals * w3[None, :]

    # SiLU activation matching Transformers (F.silu on bf16 conv output)
    conv_out = acc.to(INPUT_DTYPE).to(tl.float32)
    y = (conv_out * tl.sigmoid(conv_out)).to(INPUT_DTYPE)

    # Store directly into Q, K, or V based on d_offs block (BLOCK_D divides KEY_DIM and VAL_DIM)
    block_d_start = pid_d * BLOCK_D
    if block_d_start < KEY_DIM:
        out_ptrs = q_ptr + t_offs[:, None].to(tl.int64) * KEY_DIM + d_offs[None, :]
        tl.store(out_ptrs, y, mask=t_mask[:, None] & d_mask[None, :])
    elif block_d_start < 2 * KEY_DIM:
        local_d = d_offs - KEY_DIM
        out_ptrs = k_ptr + t_offs[:, None].to(tl.int64) * KEY_DIM + local_d[None, :]
        tl.store(out_ptrs, y, mask=t_mask[:, None] & d_mask[None, :])
    else:
        local_d = d_offs - 2 * KEY_DIM
        out_ptrs = v_ptr + t_offs[:, None].to(tl.int64) * VAL_DIM + local_d[None, :]
        tl.store(out_ptrs, y, mask=t_mask[:, None] & d_mask[None, :])


@triton.jit
def _gdn_gates_kernel(
    ba_ptr,
    a_log_ptr,
    dt_bias_ptr,
    g_out_ptr,
    beta_out_ptr,
    T,
    stride_t,
    B_OFFSET: tl.constexpr,
    A_OFFSET: tl.constexpr,
    NUM_HEADS: tl.constexpr,
    REVERSE: tl.constexpr,
    BLOCK_T: tl.constexpr,
    BLOCK_H: tl.constexpr,
    BETA_DTYPE: tl.constexpr,
):
    pid_t = tl.program_id(0)
    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    h_offs = tl.arange(0, BLOCK_H)
    t_mask = t_offs < T
    h_mask = h_offs < NUM_HEADS
    src_t = (T - 1 - t_offs) if REVERSE else t_offs

    b_vals = tl.load(
        ba_ptr + src_t[:, None].to(tl.int64) * stride_t + B_OFFSET + h_offs[None, :],
        mask=t_mask[:, None] & h_mask[None, :],
        other=0.0,
    ).to(tl.float32)
    a_vals = tl.load(
        ba_ptr + src_t[:, None].to(tl.int64) * stride_t + A_OFFSET + h_offs[None, :],
        mask=t_mask[:, None] & h_mask[None, :],
        other=0.0,
    ).to(tl.float32)
    a_log = tl.load(a_log_ptr + h_offs, mask=h_mask, other=0.0).to(tl.float32)[None, :]
    dt_b = tl.load(dt_bias_ptr + h_offs, mask=h_mask, other=0.0).to(tl.float32)[None, :]

    x = a_vals + dt_b
    sp = tl.where(x > 20.0, x, tl.log(1.0 + tl.exp(x)))
    g = -tl.exp(a_log) * sp
    beta = tl.sigmoid(b_vals)

    out_offs = t_offs[:, None].to(tl.int64) * NUM_HEADS + h_offs[None, :]
    tl.store(g_out_ptr + out_offs, g, mask=t_mask[:, None] & h_mask[None, :])
    tl.store(beta_out_ptr + out_offs, beta.to(BETA_DTYPE), mask=t_mask[:, None] & h_mask[None, :])


@triton.jit
def _rmsnorm_gated_kernel(
    y_ptr,
    z_ptr,
    w_ptr,
    out_ptr,
    T,
    z_stride_t,
    Z_OFFSET: tl.constexpr,
    NUM_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,
    BLOCK_D: tl.constexpr,
    EPS: tl.constexpr,
    REVERSE_OUT: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    """Fused Qwen3_5RMSNormGated: weight * rms(y) * silu(z.float()), with optional un-reversing of y!

    y is [T, NUM_HEADS, HEAD_DIM] in scan order.
    z is strided [T, ...] in ORIGINAL order (at Z_OFFSET).
    out is [T, NUM_HEADS * HEAD_DIM] in ORIGINAL order.
    """
    t = tl.program_id(0).to(tl.int64)
    h = tl.program_id(1).to(tl.int64)
    cols = tl.arange(0, BLOCK_D)
    mask = cols < HEAD_DIM

    y_t = (T - 1 - t) if REVERSE_OUT else t
    y_base = (y_t * NUM_HEADS + h) * HEAD_DIM
    z_base = t * z_stride_t + Z_OFFSET + h * HEAD_DIM
    out_base = (t * NUM_HEADS + h) * HEAD_DIM

    y = tl.load(y_ptr + y_base + cols, mask=mask, other=0.0).to(tl.float32)
    z = tl.load(z_ptr + z_base + cols, mask=mask, other=0.0).to(tl.float32)
    w = tl.load(w_ptr + cols, mask=mask, other=0.0).to(tl.float32)

    var = tl.sum(tl.where(mask, y * y, 0.0), axis=0) / HEAD_DIM
    inv = tl.rsqrt(var + EPS)
    normed = (y * inv * w).to(INPUT_DTYPE).to(tl.float32)
    gate = z * tl.sigmoid(z)
    tl.store(out_ptr + out_base + cols, (normed * gate).to(INPUT_DTYPE), mask=mask)


@triton.jit
def _qk_norm_rope_gate_kernel(
    qkv_ptr,
    q_out_ptr,
    k_out_ptr,
    v_out_ptr,
    gate_out_ptr,
    q_w_ptr,
    k_w_ptr,
    cos_ptr,
    sin_ptr,
    stride_t,
    cos_stride_t,
    NUM_Q_HEADS: tl.constexpr,
    NUM_KV_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,
    ROTARY_DIM: tl.constexpr,
    HALF_ROT: tl.constexpr,
    EPS: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
    HEAD_BLOCK: tl.constexpr,
    ROT_BLOCK: tl.constexpr,
):
    """Fused QK RMSNorm (1+w) + partial RoPE + gate extraction + V copy from merged QKV projection."""
    token = tl.program_id(0).to(tl.int64)
    head = tl.program_id(1)
    q_gate_dim = NUM_Q_HEADS * 2 * HEAD_DIM
    kv_dim = NUM_KV_HEADS * HEAD_DIM

    offs = tl.arange(0, HEAD_BLOCK)
    mask = offs < HEAD_DIM

    if head >= NUM_Q_HEADS + NUM_KV_HEADS:
        # Copy V head into contiguous [T, NUM_KV_HEADS, HEAD_DIM]
        vh = head - NUM_Q_HEADS - NUM_KV_HEADS
        in_base = qkv_ptr + token * stride_t + q_gate_dim + kv_dim + vh * HEAD_DIM
        out_base = v_out_ptr + (token * NUM_KV_HEADS + vh) * HEAD_DIM
        v = tl.load(in_base + offs, mask=mask, other=0.0)
        tl.store(out_base + offs, v, mask=mask)
        return

    is_k = head >= NUM_Q_HEADS
    if is_k:
        lh = head - NUM_Q_HEADS
        in_base = qkv_ptr + token * stride_t + q_gate_dim + lh * HEAD_DIM
        w_ptr = k_w_ptr
        out_base = k_out_ptr + (token * NUM_KV_HEADS + lh) * HEAD_DIM
    else:
        lh = head
        in_base = qkv_ptr + token * stride_t + lh * 2 * HEAD_DIM
        w_ptr = q_w_ptr
        out_base = q_out_ptr + (token * NUM_Q_HEADS + lh) * HEAD_DIM

    x = tl.load(in_base + offs, mask=mask, other=0.0).to(tl.float32)
    var = tl.sum(tl.where(mask, x * x, 0.0), axis=0) / HEAD_DIM
    inv = tl.rsqrt(var + EPS)

    # Pass-through dimensions (>= ROTARY_DIM)
    w_all = (tl.load(w_ptr + offs, mask=mask, other=0.0).to(tl.float32) + 1.0).to(INPUT_DTYPE).to(tl.float32)
    x_pass = (x * inv * w_all).to(INPUT_DTYPE)
    tl.store(out_base + offs, x_pass, mask=mask & (offs >= ROTARY_DIM))

    # Rotated dimensions (0..ROTARY_DIM-1, half-split)
    rot = tl.arange(0, ROT_BLOCK)
    rmask = rot < HALF_ROT
    w1 = (tl.load(w_ptr + rot, mask=rmask, other=0.0).to(tl.float32) + 1.0).to(INPUT_DTYPE).to(tl.float32)
    w2 = (tl.load(w_ptr + HALF_ROT + rot, mask=rmask, other=0.0).to(tl.float32) + 1.0).to(INPUT_DTYPE).to(tl.float32)
    x1 = (tl.load(in_base + rot, mask=rmask, other=0.0).to(tl.float32) * inv * w1).to(INPUT_DTYPE).to(tl.float32)
    x2 = (tl.load(in_base + HALF_ROT + rot, mask=rmask, other=0.0).to(tl.float32) * inv * w2).to(INPUT_DTYPE).to(tl.float32)
    c = tl.load(cos_ptr + token * cos_stride_t + rot, mask=rmask, other=0.0).to(tl.float32)
    s = tl.load(sin_ptr + token * cos_stride_t + rot, mask=rmask, other=0.0).to(tl.float32)
    r1 = ((x1 * c).to(INPUT_DTYPE).to(tl.float32) - (x2 * s).to(INPUT_DTYPE).to(tl.float32)).to(INPUT_DTYPE)
    r2 = ((x2 * c).to(INPUT_DTYPE).to(tl.float32) + (x1 * s).to(INPUT_DTYPE).to(tl.float32)).to(INPUT_DTYPE)
    tl.store(out_base + rot, r1, mask=rmask)
    tl.store(out_base + HALF_ROT + rot, r2, mask=rmask)

    if not is_k:
        g_in = in_base + HEAD_DIM
        g_out = gate_out_ptr + (token * NUM_Q_HEADS + lh) * HEAD_DIM
        g = tl.load(g_in + offs, mask=mask, other=0.0)
        tl.store(g_out + offs, g, mask=mask)


@triton.jit
def _sigmoid_mul_kernel(
    a_ptr,
    g_ptr,
    out_ptr,
    n_elements,
    BLOCK: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    pid = tl.program_id(0).to(tl.int64)
    offs = pid * BLOCK + tl.arange(0, BLOCK)
    mask = offs < n_elements
    a = tl.load(a_ptr + offs, mask=mask, other=0.0).to(tl.float32)
    g = tl.load(g_ptr + offs, mask=mask, other=0.0).to(tl.float32)
    sg = tl.sigmoid(g).to(INPUT_DTYPE).to(tl.float32)
    tl.store(out_ptr + offs, (a * sg).to(INPUT_DTYPE), mask=mask)


def fused_rmsnorm(x: torch.Tensor, weight: torch.Tensor, eps: float = 1e-6, beta: float = 1.0) -> torch.Tensor:
    out = torch.empty_like(x)
    width = x.shape[-1]
    rows = x.numel() // width
    block = triton.next_power_of_2(width)
    _rmsnorm_kernel[(rows,)](
        x, weight, out,
        WIDTH=width, BLOCK=block, EPS=eps, BETA=beta,
        INPUT_DTYPE=tl.bfloat16 if x.dtype is torch.bfloat16 else tl.float16,
        num_warps=max(4, block // 256),
    )
    return out


def fused_add_rmsnorm(res: torch.Tensor, x: torch.Tensor, weight: torch.Tensor, eps: float = 1e-6, beta: float = 1.0):
    out_res = torch.empty_like(x)
    out_norm = torch.empty_like(x)
    width = x.shape[-1]
    rows = x.numel() // width
    block = triton.next_power_of_2(width)
    _add_rmsnorm_kernel[(rows,)](
        res, x, weight, out_res, out_norm,
        WIDTH=width, BLOCK=block, EPS=eps, BETA=beta,
        INPUT_DTYPE=tl.bfloat16 if x.dtype is torch.bfloat16 else tl.float16,
        num_warps=max(4, block // 256),
    )
    return out_res, out_norm


def fused_silu_mul_merged(gate_up: torch.Tensor) -> torch.Tensor:
    """gate_up: [..., 2*I] -> out: [..., I]"""
    width = gate_up.shape[-1] // 2
    rows = gate_up.numel() // (2 * width)
    out = torch.empty(gate_up.shape[:-1] + (width,), dtype=gate_up.dtype, device=gate_up.device)
    block = 1024
    _silu_mul_strided_kernel[(rows, triton.cdiv(width, block))](
        gate_up, out, gate_up.stride(-2),
        WIDTH=width, BLOCK=block,
        INPUT_DTYPE=tl.bfloat16 if gate_up.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out


def fused_causal_conv1d_silu_split(
    qkv_merged: torch.Tensor,
    weight_d4: torch.Tensor,
    bias: torch.Tensor | None,
    key_dim: int,
    val_dim: int,
    num_k_heads: int,
    num_v_heads: int,
    head_k_dim: int,
    head_v_dim: int,
    reverse: bool = False,
):
    """qkv_merged: [1, T, >= 2*key_dim + val_dim] -> q, k, v as [1, T, H, D] in scan order."""
    T = qkv_merged.shape[1]
    device = qkv_merged.device
    dtype = qkv_merged.dtype
    q = torch.empty((1, T, num_k_heads, head_k_dim), dtype=dtype, device=device)
    k = torch.empty((1, T, num_k_heads, head_k_dim), dtype=dtype, device=device)
    v = torch.empty((1, T, num_v_heads, head_v_dim), dtype=dtype, device=device)
    d_total = 2 * key_dim + val_dim
    BLOCK_T = 32
    BLOCK_D = 64
    grid = (triton.cdiv(T, BLOCK_T), triton.cdiv(d_total, BLOCK_D))
    _causal_conv1d_silu_k4_split_kernel[grid](
        qkv_merged,
        weight_d4,
        bias if bias is not None else weight_d4,
        q, k, v,
        T,
        qkv_merged.stride(1),
        KEY_DIM=key_dim,
        VAL_DIM=val_dim,
        HAS_BIAS=bias is not None,
        REVERSE=reverse,
        BLOCK_T=BLOCK_T,
        BLOCK_D=BLOCK_D,
        INPUT_DTYPE=tl.bfloat16 if dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return q, k, v


def fused_gdn_gates(
    qkvzba: torch.Tensor,
    b_offset: int,
    a_offset: int,
    a_log: torch.Tensor,
    dt_bias: torch.Tensor,
    num_v_heads: int,
    reverse: bool = False,
    beta_dtype: torch.dtype = torch.bfloat16,
):
    T = qkvzba.shape[1]
    device = qkvzba.device
    g = torch.empty((1, T, num_v_heads), dtype=torch.float32, device=device)
    beta = torch.empty((1, T, num_v_heads), dtype=beta_dtype, device=device)
    BLOCK_T = 64
    BLOCK_H = triton.next_power_of_2(num_v_heads)
    grid = (triton.cdiv(T, BLOCK_T),)
    _gdn_gates_kernel[grid](
        qkvzba, a_log, dt_bias, g, beta,
        T, qkvzba.stride(1),
        B_OFFSET=b_offset, A_OFFSET=a_offset,
        NUM_HEADS=num_v_heads,
        REVERSE=reverse,
        BLOCK_T=BLOCK_T, BLOCK_H=BLOCK_H,
        BETA_DTYPE=tl.float32 if beta_dtype is torch.float32 else tl.bfloat16,
        num_warps=4,
    )
    return g, beta


def fused_rmsnorm_gated(
    y: torch.Tensor,
    qkvzba: torch.Tensor,
    z_offset: int,
    weight: torch.Tensor,
    eps: float = 1e-6,
    reverse_out: bool = False,
) -> torch.Tensor:
    """y: [1, T, H, D] in scan order -> out: [1, T, H*D] in ORIGINAL order."""
    _, T, H, D = y.shape
    out = torch.empty((1, T, H * D), dtype=y.dtype, device=y.device)
    _rmsnorm_gated_kernel[(T, H)](
        y, qkvzba, weight, out,
        T, qkvzba.stride(1),
        Z_OFFSET=z_offset,
        NUM_HEADS=H,
        HEAD_DIM=D,
        BLOCK_D=triton.next_power_of_2(D),
        EPS=eps,
        REVERSE_OUT=reverse_out,
        INPUT_DTYPE=tl.bfloat16 if y.dtype is torch.bfloat16 else tl.float16,
        num_warps=max(2, triton.next_power_of_2(D) // 64),
    )
    return out


def fused_qk_norm_rope_gate_v(
    qkv: torch.Tensor,
    q_w: torch.Tensor,
    k_w: torch.Tensor,
    cos: torch.Tensor,
    sin: torch.Tensor,
    num_q_heads: int,
    num_kv_heads: int,
    head_dim: int,
    rotary_dim: int,
    eps: float = 1e-6,
):
    """qkv: [1, T, num_q*2*hd + 2*num_kv*hd] -> (q [1,T,Hq,D], k [1,T,Hkv,D], v [1,T,Hkv,D], gate [1,T,Hq*D])."""
    T = qkv.shape[1]
    device = qkv.device
    dtype = qkv.dtype
    q = torch.empty((1, T, num_q_heads, head_dim), dtype=dtype, device=device)
    k = torch.empty((1, T, num_kv_heads, head_dim), dtype=dtype, device=device)
    v = torch.empty((1, T, num_kv_heads, head_dim), dtype=dtype, device=device)
    gate = torch.empty((1, T, num_q_heads * head_dim), dtype=dtype, device=device)
    half_rot = rotary_dim // 2
    cos2 = cos.reshape(-1, cos.shape[-1])
    sin2 = sin.reshape(-1, sin.shape[-1])
    _qk_norm_rope_gate_kernel[(T, num_q_heads + 2 * num_kv_heads)](
        qkv, q, k, v, gate,
        q_w, k_w, cos2, sin2,
        qkv.stride(1), cos2.stride(0),
        NUM_Q_HEADS=num_q_heads,
        NUM_KV_HEADS=num_kv_heads,
        HEAD_DIM=head_dim,
        ROTARY_DIM=rotary_dim,
        HALF_ROT=half_rot,
        EPS=eps,
        INPUT_DTYPE=tl.bfloat16 if dtype is torch.bfloat16 else tl.float16,
        HEAD_BLOCK=triton.next_power_of_2(head_dim),
        ROT_BLOCK=triton.next_power_of_2(half_rot),
        num_warps=4,
    )
    return q, k, v, gate


def fused_sigmoid_mul(a: torch.Tensor, gate: torch.Tensor) -> torch.Tensor:
    out = torch.empty_like(a)
    n = a.numel()
    BLOCK = 1024
    _sigmoid_mul_kernel[(triton.cdiv(n, BLOCK),)](
        a, gate, out, n, BLOCK=BLOCK,
        INPUT_DTYPE=tl.bfloat16 if a.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out
