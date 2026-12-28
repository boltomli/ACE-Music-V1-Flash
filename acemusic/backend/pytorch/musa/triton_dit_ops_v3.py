"""V3 Ultra-fused Triton-MUSA kernels for ACE-Music-V1-Flash DiT.

Improvements over v2:
- _causal_conv1d_silu_l2norm_split_gates_kernel: num_warps=8 (52us vs 80us) + fuses
  GDN gating (ba -> g, beta) as an extra parallel CTA slice (0 extra launches!).
- _rmsnorm_gated_fp8_mt_kernel & _rmsnorm_gated_bf16_mt_kernel: multi-row BLOCK_T=4 (44.5us vs 57.5us).
- _silu_mul_fp8_block128_kernel: BLOCKS_PER_CTA=8, num_warps=4 (38.7us vs 51.7us).
- _qk_norm_rope_gate_bhtd_kernel: writes Q/K/V directly in BHTD layout for enable_gqa=True SDPA,
  plus optional q_start slice for Layer 23 audio-only Q/gate!
- _sigmoid_mul_bhtd_fp8_kernel & _sigmoid_mul_bhtd_bf16_kernel: reads BHTD SDPA output directly
  with zero transpose/contiguous copy!
"""

import torch
import triton
import triton.language as tl


@triton.jit
def _causal_conv1d_silu_l2norm_split_gates_kernel(
    x_ptr,          # [T, >= 2*KEY_DIM + VAL_DIM] bf16
    ba_ptr,         # [T, stride_ba] bf16 (may alias x_ptr in BF16 mode)
    w_ptr,          # [2*KEY_DIM + VAL_DIM, 4] bf16
    b_ptr,          # [2*KEY_DIM + VAL_DIM] bf16 (if HAS_BIAS)
    a_log_ptr,      # [NUM_V_HEADS] fp32
    dt_bias_ptr,    # [NUM_V_HEADS] fp32
    q_ptr,          # [T, NUM_K_HEADS, 128] bf16 (L2-normalized, scan order)
    k_ptr,          # [T, NUM_K_HEADS, 128] bf16 (L2-normalized, scan order)
    v_ptr,          # [T, NUM_V_HEADS, 128] bf16 (scan order)
    q_ref_ptr,      # [NUM_K_HEADS, AUDIO_LEN, 128] bf16 (UN-normalized, original order)
    g_ptr,          # [T, NUM_V_HEADS] fp32 (scan order)
    beta_ptr,       # [T, NUM_V_HEADS] fp32 (scan order)
    T,
    AUDIO_START,
    AUDIO_LEN,
    stride_t,
    stride_ba,
    B_OFFSET: tl.constexpr,
    A_OFFSET: tl.constexpr,
    NUM_K_HEADS: tl.constexpr,
    NUM_V_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,       # 128
    HAS_BIAS: tl.constexpr,
    REVERSE: tl.constexpr,
    EXTRACT_REFINER: tl.constexpr,
    DO_L2NORM: tl.constexpr,
    BLOCK_T: tl.constexpr,
    BLOCK_VH: tl.constexpr,       # next_power_of_2(NUM_V_HEADS) = 16
    INPUT_DTYPE: tl.constexpr,
):
    """One program per (t_tile, head). pid_h == 2*Hk + Hv computes GDN gates (g, beta) in parallel!"""
    pid_t = tl.program_id(0)
    pid_h = tl.program_id(1)
    total_heads = 2 * NUM_K_HEADS + NUM_V_HEADS

    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    t_mask = t_offs < T

    if pid_h == total_heads:
        # Fused GDN gating (g, beta) in scan order!
        h_offs = tl.arange(0, BLOCK_VH)
        h_mask = h_offs < NUM_V_HEADS
        src_t = (T - 1 - t_offs) if REVERSE else t_offs
        mask_2d = t_mask[:, None] & h_mask[None, :]

        b_vals = tl.load(
            ba_ptr + src_t[:, None].to(tl.int64) * stride_ba + B_OFFSET + h_offs[None, :],
            mask=mask_2d, other=0.0,
        ).to(tl.float32)
        a_vals = tl.load(
            ba_ptr + src_t[:, None].to(tl.int64) * stride_ba + A_OFFSET + h_offs[None, :],
            mask=mask_2d, other=0.0,
        ).to(tl.float32)
        a_log = tl.load(a_log_ptr + h_offs, mask=h_mask, other=0.0).to(tl.float32)
        dt_bias = tl.load(dt_bias_ptr + h_offs, mask=h_mask, other=0.0).to(tl.float32)

        beta = tl.sigmoid(b_vals)
        x_sp = a_vals + dt_bias[None, :]
        sp = tl.where(x_sp > 20.0, x_sp, tl.log(1.0 + tl.exp(x_sp)))
        g = -tl.exp(a_log[None, :]) * sp

        out_off = t_offs[:, None].to(tl.int64) * NUM_V_HEADS + h_offs[None, :]
        tl.store(g_ptr + out_off, g, mask=mask_2d)
        tl.store(beta_ptr + out_off, beta, mask=mask_2d)
        return

    d_offs = tl.arange(0, HEAD_DIM)
    d_global = pid_h * HEAD_DIM + d_offs

    w0 = tl.load(w_ptr + d_global * 4 + 0).to(tl.float32)
    w1 = tl.load(w_ptr + d_global * 4 + 1).to(tl.float32)
    w2 = tl.load(w_ptr + d_global * 4 + 2).to(tl.float32)
    w3 = tl.load(w_ptr + d_global * 4 + 3).to(tl.float32)
    if HAS_BIAS:
        acc = tl.load(b_ptr + d_global).to(tl.float32)[None, :]
    else:
        acc = tl.zeros((BLOCK_T, HEAD_DIM), dtype=tl.float32)

    for j in tl.static_range(4):
        scan_pos = t_offs + (j - 3)
        valid_t = (scan_pos >= 0) & (scan_pos < T) & t_mask
        src_t = (T - 1 - scan_pos) if REVERSE else scan_pos
        ptrs = x_ptr + src_t[:, None].to(tl.int64) * stride_t + d_global[None, :]
        vals = tl.load(ptrs, mask=valid_t[:, None], other=0.0).to(tl.float32)
        if j == 0:
            acc += vals * w0[None, :]
        elif j == 1:
            acc += vals * w1[None, :]
        elif j == 2:
            acc += vals * w2[None, :]
        else:
            acc += vals * w3[None, :]

    conv_out = acc.to(INPUT_DTYPE).to(tl.float32)
    y_f32 = conv_out * tl.sigmoid(conv_out)
    y_bf16 = y_f32.to(INPUT_DTYPE)

    is_q = pid_h < NUM_K_HEADS
    is_k = (pid_h >= NUM_K_HEADS) & (pid_h < 2 * NUM_K_HEADS)

    if EXTRACT_REFINER and is_q:
        orig_t = (T - 1 - t_offs) if REVERSE else t_offs
        aud_t = orig_t - AUDIO_START
        aud_mask = t_mask & (aud_t >= 0) & (aud_t < AUDIO_LEN)
        ref_ptrs = q_ref_ptr + (pid_h.to(tl.int64) * AUDIO_LEN + aud_t[:, None].to(tl.int64)) * HEAD_DIM + d_offs[None, :]
        tl.store(ref_ptrs, y_bf16, mask=aud_mask[:, None])

    if DO_L2NORM and (is_q or is_k):
        yf = y_bf16.to(tl.float32)
        inv = tl.rsqrt(tl.sum(yf * yf, axis=1) + 1e-6)
        y_store = (yf * inv[:, None]).to(INPUT_DTYPE)
    else:
        y_store = y_bf16

    if is_q:
        out_ptrs = q_ptr + (t_offs[:, None].to(tl.int64) * NUM_K_HEADS + pid_h) * HEAD_DIM + d_offs[None, :]
        tl.store(out_ptrs, y_store, mask=t_mask[:, None])
    elif is_k:
        kh = pid_h - NUM_K_HEADS
        out_ptrs = k_ptr + (t_offs[:, None].to(tl.int64) * NUM_K_HEADS + kh) * HEAD_DIM + d_offs[None, :]
        tl.store(out_ptrs, y_store, mask=t_mask[:, None])
    else:
        vh = pid_h - 2 * NUM_K_HEADS
        out_ptrs = v_ptr + (t_offs[:, None].to(tl.int64) * NUM_V_HEADS + vh) * HEAD_DIM + d_offs[None, :]
        tl.store(out_ptrs, y_store, mask=t_mask[:, None])


@triton.jit
def _rmsnorm_fp8_block128_kernel(
    x_ptr,          # [T, H] bf16 (no residual add, used only for Layer 0!)
    w_ptr,          # [H] bf16 (zero-centered, we add 1.0)
    out_fp8_ptr,    # [T, H] fp8_e4m3fn
    out_scale_ptr,  # [T, H//128] fp32
    out_bf16_ptr,   # [T, H] bf16 (optional)
    WIDTH: tl.constexpr,
    N_BLOCKS: tl.constexpr,
    EPS: tl.constexpr,
    WRITE_BF16: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    row = tl.program_id(0).to(tl.int64)
    base = row * WIDTH
    cols = tl.arange(0, WIDTH)

    h = tl.load(x_ptr + base + cols).to(tl.float32)
    w = (tl.load(w_ptr + cols).to(tl.float32) + 1.0).to(INPUT_DTYPE).to(tl.float32)
    var = tl.sum(h * h, axis=0) / WIDTH
    inv = tl.rsqrt(var + EPS)
    normed_bf16 = (h * inv * w).to(INPUT_DTYPE)
    if WRITE_BF16:
        tl.store(out_bf16_ptr + base + cols, normed_bf16)

    normed_2d = tl.reshape(normed_bf16.to(tl.float32), (N_BLOCKS, 128))
    amax = tl.max(tl.abs(normed_2d), axis=1)
    scale = tl.maximum(amax, 1e-12) / 448.0
    q = tl.clamp(normed_2d / scale[:, None], -448.0, 448.0).to(tl.float8e4nv)
    tl.store(out_fp8_ptr + base + cols, tl.reshape(q, (WIDTH,)))
    tl.store(out_scale_ptr + row * N_BLOCKS + tl.arange(0, N_BLOCKS), scale)


@triton.jit
def _silu_mul_fp8_block128_kernel(
    gate_up_ptr,    # [T, 2*I] bf16
    out_fp8_ptr,    # [T, I] fp8_e4m3fn
    out_scale_ptr,  # [T, I//128] fp32
    stride_t,
    WIDTH: tl.constexpr,
    N_BLOCKS: tl.constexpr,
    BLOCKS_PER_CTA: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    row = tl.program_id(0).to(tl.int64)
    blk_start = tl.program_id(1) * BLOCKS_PER_CTA
    sub_b = tl.arange(0, BLOCKS_PER_CTA)
    sub_c = tl.arange(0, 128)
    cols = blk_start * 128 + (sub_b[:, None] * 128 + sub_c[None, :])

    base = row * stride_t
    g = tl.load(gate_up_ptr + base + cols).to(tl.float32)
    u = tl.load(gate_up_ptr + base + WIDTH + cols).to(tl.float32)
    sg = (g * tl.sigmoid(g)).to(INPUT_DTYPE).to(tl.float32)
    val = (sg * u).to(INPUT_DTYPE).to(tl.float32)

    amax = tl.max(tl.abs(val), axis=1)
    scale = tl.maximum(amax, 1e-12) / 448.0
    q = tl.clamp(val / scale[:, None], -448.0, 448.0).to(tl.float8e4nv)
    tl.store(out_fp8_ptr + row * WIDTH + cols, q)
    tl.store(out_scale_ptr + row * N_BLOCKS + blk_start + sub_b, scale)


@triton.jit
def _rmsnorm_gated_fp8_mt_kernel(
    y_ptr,          # [T, H, 128] bf16 (scan order)
    z_ptr,          # [T, stride_z] bf16 (original order)
    w_ptr,          # [128] bf16
    out_fp8_ptr,    # [T, H*128] fp8_e4m3fn (original order)
    out_scale_ptr,  # [T, H] fp32
    T,
    z_stride_t,
    Z_OFFSET: tl.constexpr,
    NUM_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,
    EPS: tl.constexpr,
    REVERSE_OUT: tl.constexpr,
    BLOCK_T: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    pid_t = tl.program_id(0)
    h = tl.program_id(1).to(tl.int64)
    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    t_mask = t_offs < T
    cols = tl.arange(0, HEAD_DIM)

    yt = (T - 1 - t_offs) if REVERSE_OUT else t_offs
    y_ptrs = y_ptr + (yt[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    z_ptrs = z_ptr + t_offs[:, None].to(tl.int64) * z_stride_t + Z_OFFSET + h * HEAD_DIM + cols[None, :]
    y = tl.load(y_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    z = tl.load(z_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    w = tl.load(w_ptr + cols).to(tl.float32)[None, :]

    var = tl.sum(y * y, axis=1) / HEAD_DIM
    inv = tl.rsqrt(var + EPS)[:, None]
    normed = (y * inv * w).to(INPUT_DTYPE).to(tl.float32)
    val = (normed * (z * tl.sigmoid(z))).to(INPUT_DTYPE).to(tl.float32)

    amax = tl.max(tl.abs(val), axis=1)
    scale = tl.maximum(amax, 1e-12) / 448.0
    q = tl.clamp(val / scale[:, None], -448.0, 448.0).to(tl.float8e4nv)
    out_ptrs = out_fp8_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    tl.store(out_ptrs, q, mask=t_mask[:, None])
    tl.store(out_scale_ptr + t_offs.to(tl.int64) * NUM_HEADS + h, scale, mask=t_mask)


@triton.jit
def _rmsnorm_gated_bf16_mt_kernel(
    y_ptr,          # [T, H, 128] bf16 (scan order)
    z_ptr,          # [T, stride_z] bf16 (original order)
    w_ptr,          # [128] bf16
    out_ptr,        # [T, H*128] bf16 (original order)
    T,
    z_stride_t,
    Z_OFFSET: tl.constexpr,
    NUM_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,
    EPS: tl.constexpr,
    REVERSE_OUT: tl.constexpr,
    BLOCK_T: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    pid_t = tl.program_id(0)
    h = tl.program_id(1).to(tl.int64)
    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    t_mask = t_offs < T
    cols = tl.arange(0, HEAD_DIM)

    yt = (T - 1 - t_offs) if REVERSE_OUT else t_offs
    y_ptrs = y_ptr + (yt[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    z_ptrs = z_ptr + t_offs[:, None].to(tl.int64) * z_stride_t + Z_OFFSET + h * HEAD_DIM + cols[None, :]
    y = tl.load(y_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    z = tl.load(z_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    w = tl.load(w_ptr + cols).to(tl.float32)[None, :]

    var = tl.sum(y * y, axis=1) / HEAD_DIM
    inv = tl.rsqrt(var + EPS)[:, None]
    normed = (y * inv * w).to(INPUT_DTYPE).to(tl.float32)
    val = (normed * (z * tl.sigmoid(z))).to(INPUT_DTYPE)
    out_ptrs = out_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    tl.store(out_ptrs, val, mask=t_mask[:, None])


@triton.jit
def _qk_norm_rope_gate_bhtd_kernel(
    qkv_ptr,        # [T, stride_t] bf16
    q_out_ptr,      # [NUM_Q_HEADS, Q_LEN, HEAD_DIM] bf16 (BHTD!)
    k_out_ptr,      # [NUM_KV_HEADS, T, HEAD_DIM] bf16 (BHTD!)
    v_out_ptr,      # [NUM_KV_HEADS, T, HEAD_DIM] bf16 (BHTD!)
    gate_out_ptr,   # [Q_LEN, NUM_Q_HEADS * HEAD_DIM] bf16
    q_w_ptr,        # [HEAD_DIM] bf16
    k_w_ptr,        # [HEAD_DIM] bf16
    cos_ptr,        # [T, cos_stride_t] bf16
    sin_ptr,        # [T, cos_stride_t] bf16
    T,
    Q_START,        # 0 normally, audio_start for Layer 23 audio-only!
    Q_LEN,          # T - Q_START
    stride_t,
    cos_stride_t,
    NUM_Q_HEADS: tl.constexpr,
    NUM_KV_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,       # 256
    ROTARY_DIM: tl.constexpr,     # 64
    HALF_ROT: tl.constexpr,       # 32
    EPS: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
    HEAD_BLOCK: tl.constexpr,     # 256
    ROT_BLOCK: tl.constexpr,      # 32
):
    """Fused QK RMSNorm(1+w) + partial RoPE + gate extraction + V copy directly into BHTD layout."""
    token = tl.program_id(0).to(tl.int64)
    head = tl.program_id(1)
    q_gate_dim = NUM_Q_HEADS * 2 * HEAD_DIM
    kv_dim = NUM_KV_HEADS * HEAD_DIM

    offs = tl.arange(0, HEAD_BLOCK)
    mask = offs < HEAD_DIM

    if head >= NUM_Q_HEADS + NUM_KV_HEADS:
        vh = (head - NUM_Q_HEADS - NUM_KV_HEADS).to(tl.int64)
        in_base = qkv_ptr + token * stride_t + q_gate_dim + kv_dim + vh * HEAD_DIM
        out_base = v_out_ptr + (vh * T + token) * HEAD_DIM
        v = tl.load(in_base + offs, mask=mask, other=0.0)
        tl.store(out_base + offs, v, mask=mask)
        return

    is_k = head >= NUM_Q_HEADS
    if is_k:
        lh = (head - NUM_Q_HEADS).to(tl.int64)
        in_base = qkv_ptr + token * stride_t + q_gate_dim + lh * HEAD_DIM
        w_ptr = k_w_ptr
        out_base = k_out_ptr + (lh * T + token) * HEAD_DIM
    else:
        if token < Q_START:
            return
        q_t = token - Q_START
        lh = head.to(tl.int64)
        in_base = qkv_ptr + token * stride_t + lh * 2 * HEAD_DIM
        w_ptr = q_w_ptr
        out_base = q_out_ptr + (lh * Q_LEN + q_t) * HEAD_DIM

    x = tl.load(in_base + offs, mask=mask, other=0.0).to(tl.float32)
    var = tl.sum(tl.where(mask, x * x, 0.0), axis=0) / HEAD_DIM
    inv = tl.rsqrt(var + EPS)

    w_all = (tl.load(w_ptr + offs, mask=mask, other=0.0).to(tl.float32) + 1.0).to(INPUT_DTYPE).to(tl.float32)
    x_pass = (x * inv * w_all).to(INPUT_DTYPE)
    tl.store(out_base + offs, x_pass, mask=mask & (offs >= ROTARY_DIM))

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
        q_t = token - Q_START
        lh = head.to(tl.int64)
        g_vals = tl.load(in_base + HEAD_DIM + offs, mask=mask, other=0.0)
        tl.store(gate_out_ptr + (q_t * NUM_Q_HEADS + lh) * HEAD_DIM + offs, g_vals, mask=mask)


@triton.jit
def _sigmoid_mul_bhtd_fp8_kernel(
    a_bhtd_ptr,     # [1, NUM_HEADS, T, HEAD_DIM] bf16 (arbitrary H/T strides!)
    gate_ptr,       # [T, NUM_HEADS * HEAD_DIM] bf16
    out_fp8_ptr,    # [T, NUM_HEADS * HEAD_DIM] fp8_e4m3fn
    out_scale_ptr,  # [T, (NUM_HEADS * HEAD_DIM)//128] fp32
    T,
    a_stride_h,
    a_stride_t,
    NUM_HEADS: tl.constexpr,      # 8
    HEAD_DIM: tl.constexpr,       # 256 (multiple of 128!)
    BLOCKS_PER_HEAD: tl.constexpr, # HEAD_DIM // 128 = 2
    BLOCK_T: tl.constexpr,        # 4
    INPUT_DTYPE: tl.constexpr,
):
    """Fused strided-SDPA-out + sigmoid(gate)*attn + 1x128 FP8 quant!"""
    pid_t = tl.program_id(0)
    h = tl.program_id(1).to(tl.int64)
    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    t_mask = t_offs < T

    for sub in tl.static_range(BLOCKS_PER_HEAD):
        cols = sub * 128 + tl.arange(0, 128)
        a_ptrs = a_bhtd_ptr + h * a_stride_h + t_offs[:, None].to(tl.int64) * a_stride_t + cols[None, :]
        g_ptrs = gate_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
        a = tl.load(a_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
        g = tl.load(g_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
        sig = tl.sigmoid(g).to(INPUT_DTYPE).to(tl.float32)
        val = (a * sig).to(INPUT_DTYPE).to(tl.float32)

        amax = tl.max(tl.abs(val), axis=1)
        scale = tl.maximum(amax, 1e-12) / 448.0
        q = tl.clamp(val / scale[:, None], -448.0, 448.0).to(tl.float8e4nv)
        out_ptrs = out_fp8_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
        tl.store(out_ptrs, q, mask=t_mask[:, None])
        sc_idx = t_offs.to(tl.int64) * (NUM_HEADS * BLOCKS_PER_HEAD) + h * BLOCKS_PER_HEAD + sub
        tl.store(out_scale_ptr + sc_idx, scale, mask=t_mask)


@triton.jit
def _sigmoid_mul_bhtd_bf16_kernel(
    a_bhtd_ptr,     # [1, NUM_HEADS, T, HEAD_DIM] bf16 (arbitrary H/T strides!)
    gate_ptr,       # [T, NUM_HEADS * HEAD_DIM] bf16
    out_ptr,        # [T, NUM_HEADS * HEAD_DIM] bf16
    T,
    a_stride_h,
    a_stride_t,
    NUM_HEADS: tl.constexpr,
    HEAD_DIM: tl.constexpr,
    BLOCK_T: tl.constexpr,
    INPUT_DTYPE: tl.constexpr,
):
    pid_t = tl.program_id(0)
    h = tl.program_id(1).to(tl.int64)
    t_offs = pid_t * BLOCK_T + tl.arange(0, BLOCK_T)
    t_mask = t_offs < T
    cols = tl.arange(0, HEAD_DIM)
    a_ptrs = a_bhtd_ptr + h * a_stride_h + t_offs[:, None].to(tl.int64) * a_stride_t + cols[None, :]
    g_ptrs = gate_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    a = tl.load(a_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    g = tl.load(g_ptrs, mask=t_mask[:, None], other=0.0).to(tl.float32)
    sig = tl.sigmoid(g).to(INPUT_DTYPE).to(tl.float32)
    val = (a * sig).to(INPUT_DTYPE)
    out_ptrs = out_ptr + (t_offs[:, None].to(tl.int64) * NUM_HEADS + h) * HEAD_DIM + cols[None, :]
    tl.store(out_ptrs, val, mask=t_mask[:, None])


def fused_causal_conv1d_silu_l2norm_split_gates(
    qkv_merged: torch.Tensor,
    ba_src: torch.Tensor,
    b_offset: int,
    a_offset: int,
    weight_d4: torch.Tensor,
    bias: torch.Tensor | None,
    a_log: torch.Tensor,
    dt_bias: torch.Tensor,
    num_k_heads: int,
    num_v_heads: int,
    head_dim: int,
    reverse: bool = False,
    do_l2norm: bool = True,
    audio_start: int | None = None,
):
    """Fused conv1d+silu+L2norm+split+refiner_Q+gdn_gates in ONE launch (num_warps=8)!"""
    T = qkv_merged.shape[1]
    device = qkv_merged.device
    dtype = qkv_merged.dtype
    q = torch.empty((1, T, num_k_heads, head_dim), dtype=dtype, device=device)
    k = torch.empty((1, T, num_k_heads, head_dim), dtype=dtype, device=device)
    v = torch.empty((1, T, num_v_heads, head_dim), dtype=dtype, device=device)
    g = torch.empty((1, T, num_v_heads), dtype=torch.float32, device=device)
    beta = torch.empty((1, T, num_v_heads), dtype=torch.float32, device=device)
    extract_ref = audio_start is not None
    audio_len = (T - audio_start) if extract_ref else 1
    q_ref = torch.empty((1, num_k_heads, audio_len, head_dim), dtype=dtype, device=device) if extract_ref else q

    BLOCK_T = 32
    total_heads = 2 * num_k_heads + num_v_heads
    grid = (triton.cdiv(T, BLOCK_T), total_heads + 1)
    _causal_conv1d_silu_l2norm_split_gates_kernel[grid](
        qkv_merged, ba_src, weight_d4, bias if bias is not None else weight_d4,
        a_log, dt_bias,
        q, k, v, q_ref, g, beta,
        T, audio_start if extract_ref else 0, audio_len,
        qkv_merged.stride(1), ba_src.stride(1),
        B_OFFSET=b_offset, A_OFFSET=a_offset,
        NUM_K_HEADS=num_k_heads,
        NUM_V_HEADS=num_v_heads,
        HEAD_DIM=head_dim,
        HAS_BIAS=bias is not None,
        REVERSE=reverse,
        EXTRACT_REFINER=extract_ref,
        DO_L2NORM=do_l2norm,
        BLOCK_T=BLOCK_T,
        BLOCK_VH=triton.next_power_of_2(num_v_heads),
        INPUT_DTYPE=tl.bfloat16 if dtype is torch.bfloat16 else tl.float16,
        num_warps=8,
    )
    return q, k, v, g, beta, (q_ref if extract_ref else None)


def fused_rmsnorm_fp8_only(x: torch.Tensor, weight: torch.Tensor, eps: float = 1e-6, write_bf16: bool = False):
    """Layer-0 no-residual RMSNorm(1+w) + 1x128 FP8 quant (+ optional bf16 out)."""
    width = x.shape[-1]
    rows = x.numel() // width
    n_blocks = width // 128
    out_fp8 = torch.empty((rows, width), dtype=torch.float8_e4m3fn, device=x.device)
    out_scale = torch.empty((rows, n_blocks), dtype=torch.float32, device=x.device)
    out_bf16 = torch.empty_like(x) if write_bf16 else x
    _rmsnorm_fp8_block128_kernel[(rows,)](
        x, weight, out_fp8, out_scale, out_bf16,
        WIDTH=width, N_BLOCKS=n_blocks, EPS=eps, WRITE_BF16=write_bf16,
        INPUT_DTYPE=tl.bfloat16 if x.dtype is torch.bfloat16 else tl.float16,
        num_warps=8,
    )
    return out_fp8, out_scale, (out_bf16 if write_bf16 else None)


def fused_silu_mul_fp8(gate_up: torch.Tensor):
    width = gate_up.shape[-1] // 2
    rows = gate_up.numel() // (2 * width)
    n_blocks = width // 128
    out_fp8 = torch.empty((rows, width), dtype=torch.float8_e4m3fn, device=gate_up.device)
    out_scale = torch.empty((rows, n_blocks), dtype=torch.float32, device=gate_up.device)
    b_per_cta = 8 if (n_blocks % 8 == 0) else 4
    _silu_mul_fp8_block128_kernel[(rows, n_blocks // b_per_cta)](
        gate_up, out_fp8, out_scale, gate_up.stride(-2),
        WIDTH=width, N_BLOCKS=n_blocks, BLOCKS_PER_CTA=b_per_cta,
        INPUT_DTYPE=tl.bfloat16 if gate_up.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out_fp8, out_scale


def fused_rmsnorm_gated_fp8(y: torch.Tensor, qkvz: torch.Tensor, z_offset: int, weight: torch.Tensor, eps: float = 1e-6, reverse_out: bool = False):
    _, T, H, D = y.shape
    out_fp8 = torch.empty((T, H * D), dtype=torch.float8_e4m3fn, device=y.device)
    out_scale = torch.empty((T, H), dtype=torch.float32, device=y.device)
    BLOCK_T = 4
    _rmsnorm_gated_fp8_mt_kernel[(triton.cdiv(T, BLOCK_T), H)](
        y, qkvz, weight, out_fp8, out_scale,
        T, qkvz.stride(1),
        Z_OFFSET=z_offset, NUM_HEADS=H, HEAD_DIM=D, EPS=eps,
        REVERSE_OUT=reverse_out, BLOCK_T=BLOCK_T,
        INPUT_DTYPE=tl.bfloat16 if y.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out_fp8, out_scale


def fused_rmsnorm_gated_bf16(y: torch.Tensor, qkvz: torch.Tensor, z_offset: int, weight: torch.Tensor, eps: float = 1e-6, reverse_out: bool = False):
    _, T, H, D = y.shape
    out = torch.empty((1, T, H * D), dtype=y.dtype, device=y.device)
    BLOCK_T = 4
    _rmsnorm_gated_bf16_mt_kernel[(triton.cdiv(T, BLOCK_T), H)](
        y, qkvz, weight, out,
        T, qkvz.stride(1),
        Z_OFFSET=z_offset, NUM_HEADS=H, HEAD_DIM=D, EPS=eps,
        REVERSE_OUT=reverse_out, BLOCK_T=BLOCK_T,
        INPUT_DTYPE=tl.bfloat16 if y.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out


def fused_qk_norm_rope_gate_bhtd(
    qkv: torch.Tensor,
    q_weight: torch.Tensor,
    k_weight: torch.Tensor,
    cos: torch.Tensor,
    sin: torch.Tensor,
    num_q_heads: int,
    num_kv_heads: int,
    head_dim: int,
    rotary_dim: int,
    eps: float = 1e-6,
    q_start: int = 0,
):
    """Returns q [1, Hq, Q_len, D], k [1, Hkv, T, D], v [1, Hkv, T, D], gate [1, Q_len, Hq*D]."""
    _, T, _ = qkv.shape
    q_len = T - q_start
    device = qkv.device
    dtype = qkv.dtype
    q = torch.empty((1, num_q_heads, q_len, head_dim), dtype=dtype, device=device)
    k = torch.empty((1, num_kv_heads, T, head_dim), dtype=dtype, device=device)
    v = torch.empty((1, num_kv_heads, T, head_dim), dtype=dtype, device=device)
    gate = torch.empty((1, q_len, num_q_heads * head_dim), dtype=dtype, device=device)

    half_rot = rotary_dim // 2
    grid = (T, num_q_heads + 2 * num_kv_heads)
    _qk_norm_rope_gate_bhtd_kernel[grid](
        qkv, q, k, v, gate,
        q_weight, k_weight, cos, sin,
        T, q_start, q_len,
        qkv.stride(1), cos.stride(1),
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


def fused_sigmoid_mul_bhtd_fp8(a_bhtd: torch.Tensor, gate: torch.Tensor):
    """a_bhtd: [1, H, T, D] (D%128==0, stride(-1)==1), gate: [1, T, H*D] -> (fp8 [T, H*D], scale [T, H*D//128])."""
    assert a_bhtd.stride(-1) == 1
    _, H, T, D = a_bhtd.shape
    width = H * D
    bph = D // 128
    out_fp8 = torch.empty((T, width), dtype=torch.float8_e4m3fn, device=a_bhtd.device)
    out_scale = torch.empty((T, H * bph), dtype=torch.float32, device=a_bhtd.device)
    BLOCK_T = 4
    _sigmoid_mul_bhtd_fp8_kernel[(triton.cdiv(T, BLOCK_T), H)](
        a_bhtd, gate, out_fp8, out_scale, T,
        a_bhtd.stride(1), a_bhtd.stride(2),
        NUM_HEADS=H, HEAD_DIM=D, BLOCKS_PER_HEAD=bph, BLOCK_T=BLOCK_T,
        INPUT_DTYPE=tl.bfloat16 if a_bhtd.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out_fp8, out_scale


def fused_sigmoid_mul_bhtd_bf16(a_bhtd: torch.Tensor, gate: torch.Tensor):
    """a_bhtd: [1, H, T, D] (stride(-1)==1), gate: [1, T, H*D] -> out [1, T, H*D]."""
    assert a_bhtd.stride(-1) == 1
    _, H, T, D = a_bhtd.shape
    out = torch.empty((1, T, H * D), dtype=a_bhtd.dtype, device=a_bhtd.device)
    BLOCK_T = 4
    _sigmoid_mul_bhtd_bf16_kernel[(triton.cdiv(T, BLOCK_T), H)](
        a_bhtd, gate, out, T,
        a_bhtd.stride(1), a_bhtd.stride(2),
        NUM_HEADS=H, HEAD_DIM=D, BLOCK_T=BLOCK_T,
        INPUT_DTYPE=tl.bfloat16 if a_bhtd.dtype is torch.bfloat16 else tl.float16,
        num_warps=4,
    )
    return out

