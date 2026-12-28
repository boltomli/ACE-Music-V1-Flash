"""Accelerated DiT implementation for Moore Threads MUSA GPUs (MTT S5000).

Uses MATE TileLang kernels (``mate.norm``, ``mate.gdn_prefill``), muDNN block-128
FP8 GEMMs (``mate.gemm``), and fused Triton kernels for RMSNorm, SiLU-Mul, causal
conv1d + L2-norm + GDN gating, and QK-norm + RoPE + attention gating.

Environment knobs:
  ACEMUSIC_MUSA_AUDIO_OPT=1|0   Enable/disable MUSA audio acceleration (default: 1)
  ACEMUSIC_DIT_FP8=mlp_only|none|all|keep_ends|keep_down|keep_out_ends
                                Block-128 FP8 policy for DiT linears (default: mlp_only)
  ACEMUSIC_DIT_GRAPH=0|1        Optional MUSA Graph capture for standalone DiT (default: 0)
  ACEMUSIC_DIT_PRECAPTURE=0|1   Optional graph precapture in prepare_condition (default: 0)
  ACEMUSIC_DIT_FAST_ENCODERS=1|0  Fused causal text encoders (default: 1)
"""

from collections import OrderedDict
import gc
import math
import os
from pathlib import Path
from time import perf_counter

import torch
from torch import nn
from torch.nn import functional as F

from ....solver import DEFAULT_SAMPLER, evaluations
from ....timeline import WINDOW_FRAMES
from ..dit import AceMusicFlashDiT
from ..dit_noise import seeded_noise
from ..dit_sampling import euler_times, flow_sample

try:
    import mate.gemm as _mate_gemm
    from mate.gdn_kernels.tilelang.gdn_kkt_solve import tilelang_kkt_solve as _tl_kkt_solve
    from mate.gdn_kernels.tilelang.gdn_prefill import tilelang_fused_chunk_gdn_prefill as _tl_gdn_prefill
    from mate.norm.tilelang.fused_add_rmsnorm import (
        _select_fp8_block_quant_schedule as _mate_sel_fp8_sched,
        _select_norm_schedule as _mate_sel_norm_sched,
        tilelang_fused_add_rmsnorm as _tl_fused_add_rmsnorm,
        tilelang_fused_add_rmsnorm_fp8_block_quant as _tl_fused_add_rmsnorm_fp8,
    )

    _MUDNN_BMM_CPP = _mate_gemm._get_bmm_module().get_function("bmm")
    _MATE_AVAILABLE = True
except Exception:
    _mate_gemm = None
    _tl_fused_add_rmsnorm = None
    _tl_fused_add_rmsnorm_fp8 = None
    _tl_kkt_solve = None
    _tl_gdn_prefill = None
    _MUDNN_BMM_CPP = None
    _MATE_AVAILABLE = False

from .triton_dit_ops import fused_rmsnorm, fused_silu_mul_merged
from .triton_dit_ops_v3 import (
    fused_causal_conv1d_silu_l2norm_split_gates,
    fused_qk_norm_rope_gate_bhtd,
    fused_rmsnorm_fp8_only,
    fused_rmsnorm_gated_bf16,
    fused_rmsnorm_gated_fp8,
    fused_sigmoid_mul_bhtd_bf16,
    fused_sigmoid_mul_bhtd_fp8,
    fused_silu_mul_fp8,
)

# Direct TileLang kernel and reusable scratch-tensor caches.
_TL_NORM_FP8_CACHE = {}
_TL_NORM_BF16_CACHE = {}
_TL_KKT_CACHE = {}
_TL_GDN_CACHE = {}
_DUMMY_ONE_CACHE = {}
_DUMMY_GDN_CACHE = {}


def _get_dummy_one(device: torch.device) -> torch.Tensor:
    tensor = _DUMMY_ONE_CACHE.get(device)
    if tensor is None:
        tensor = torch.ones(1, device=device, dtype=torch.float32)
        _DUMMY_ONE_CACHE[device] = tensor
    return tensor


def _get_dummy_gdn_tensors(device: torch.device, num_v_heads: int, head_dim: int):
    key = (device, num_v_heads, head_dim)
    entry = _DUMMY_GDN_CACHE.get(key)
    if entry is None:
        cu = torch.empty((2,), dtype=torch.int32, device=device)
        state = torch.empty((1, num_v_heads, head_dim, head_dim), dtype=torch.float32, device=device)
        entry = (cu, state)
        _DUMMY_GDN_CACHE[key] = entry
    return entry


def _get_eps(mod) -> float:
    return float(getattr(mod, "variance_epsilon", getattr(mod, "eps", 1e-6)))


def _quant_weight_block128(w: torch.Tensor):
    n_out, k_in = w.shape
    assert n_out % 128 == 0 and k_in % 128 == 0, f"block128 requires dims /128, got {w.shape}"
    wf = w.detach().float().reshape(n_out // 128, 128, k_in // 128, 128)
    scale = (wf.abs().amax(dim=(1, 3)).clamp(min=1e-12) / 448.0).contiguous()
    wq = (wf / scale[:, None, :, None]).clamp(-448.0, 448.0).reshape(n_out, k_in).to(torch.float8_e4m3fn).contiguous()
    return wq, scale


def _fp8_mm(
    x_fp8: torch.Tensor,
    x_sc: torch.Tensor,
    w_fp8: torch.Tensor,
    w_sc: torch.Tensor,
    out_dtype: torch.dtype,
) -> torch.Tensor:
    out = torch.empty((x_fp8.shape[0], w_fp8.shape[0]), dtype=out_dtype, device=x_fp8.device)
    _MUDNN_BMM_CPP(
        x_fp8.unsqueeze(0),
        w_fp8.unsqueeze(0),
        out.unsqueeze(0),
        None,
        x_sc.unsqueeze(0),
        w_sc.unsqueeze(0),
        (1, 128),
        (128, 128),
        False,
        True,
        False,
    )
    return out


def _mate_add_rmsnorm_fp8(hidden: torch.Tensor, prev: torch.Tensor, w_plus_1: torch.Tensor, eps: float):
    seq_len, width = hidden.shape[1], hidden.shape[2]
    dtype = hidden.dtype
    dev = hidden.device
    out_fp8 = torch.empty((seq_len, width), dtype=torch.float8_e4m3fn, device=dev)
    out_sc = torch.empty((seq_len, width // 128), dtype=torch.float32, device=dev)
    norm_bf16 = torch.empty((seq_len, width), dtype=dtype, device=dev)
    rpb, tpr, vpt = _mate_sel_fp8_sched(width, seq_len)
    key = (dtype, width, rpb, tpr, vpt)
    kern = _TL_NORM_FP8_CACHE.get(key)
    if kern is None:
        kern = _tl_fused_add_rmsnorm_fp8(
            input_dtype=dtype,
            rows_per_block=rpb,
            threads_per_row=tpr,
            values_per_thread=vpt,
            hidden_size_static=width,
        )
        _TL_NORM_FP8_CACHE[key] = kern
    kern(prev.view(seq_len, width), hidden.view(seq_len, width), w_plus_1, out_fp8, out_sc, norm_bf16, eps)
    return hidden, out_fp8, out_sc, norm_bf16.unsqueeze(0)


def _mate_add_rmsnorm_bf16(hidden: torch.Tensor, prev: torch.Tensor, w: torch.Tensor, eps: float):
    seq_len, width = hidden.shape[1], hidden.shape[2]
    dtype = hidden.dtype
    rpb, tpr, vpt = _mate_sel_norm_sched(width, seq_len, is_quant=False)
    key = (dtype, width, rpb, tpr, vpt)
    kern = _TL_NORM_BF16_CACHE.get(key)
    if kern is None:
        kern = _tl_fused_add_rmsnorm(
            input_dtype=dtype,
            weight_bias=1.0,
            is_quant=False,
            rows_per_block=rpb,
            threads_per_row=tpr,
            values_per_thread=vpt,
            hidden_size_static=width,
        )
        _TL_NORM_BF16_CACHE[key] = kern
    p2 = prev.view(seq_len, width)
    kern(p2, hidden.view(seq_len, width), w, p2, _get_dummy_one(hidden.device), eps)
    return hidden, prev


def _direct_gdn_prefill(
    q: torch.Tensor,
    k: torch.Tensor,
    v: torch.Tensor,
    g: torch.Tensor,
    beta: torch.Tensor,
    scale: float,
) -> torch.Tensor:
    """Direct cached TileLang kkt_solve + fused_chunk_gdn_prefill."""
    _, seq_len, num_k_heads, head_dim = k.shape
    num_v_heads = v.shape[2]
    dev = k.device
    dtype = k.dtype

    kkt_key = (num_v_heads, num_k_heads, head_dim, dtype)
    kkt_kern = _TL_KKT_CACHE.get(kkt_key)
    if kkt_kern is None:
        kkt_kern = _tl_kkt_solve(
            num_v_heads,
            num_k_heads,
            head_dim,
            64,
            qkva_dtype=dtype,
            b_dtype=torch.float32,
            seqlen_dtype="int32",
            accum_dtype="float32",
            is_varlen=False,
        )
        _TL_KKT_CACHE[kkt_key] = kkt_kern

    a_kkt = torch.empty((1, seq_len, num_v_heads, 64), dtype=dtype, device=dev)
    kkt_kern(k, beta, a_kkt, (seq_len + 63) // 64)

    gdn_key = (num_v_heads, num_k_heads, head_dim, dtype, scale)
    gdn_kern = _TL_GDN_CACHE.get(gdn_key)
    if gdn_kern is None:
        gdn_kern = _tl_gdn_prefill(
            num_v_heads,
            num_k_heads,
            head_dim,
            head_dim,
            64,
            scale,
            qkva_dtype=dtype,
            g_dtype=torch.float32,
            b_dtype=torch.float32,
            h0_dtype=torch.float32,
            ht_dtype=torch.float32,
            o_dtype=dtype,
            seqlen_dtype=torch.int32,
            accum_dtype="float32",
            use_initial_state=False,
            store_final_state=False,
            is_varlen=False,
            is_log_space=True,
            contiguous_states=True,
            dense_state_blocks=False,
            use_state_indices=False,
            use_initial_state_mask=False,
            state_indices_dtype=None,
        )
        _TL_GDN_CACHE[gdn_key] = gdn_kern

    cu, dummy_st = _get_dummy_gdn_tensors(dev, num_v_heads, head_dim)
    out = torch.empty_like(v)
    gdn_kern(q, k, v, a_kkt, g, beta, dummy_st, cu, out, dummy_st, cu, cu)
    return out


class _MusaGDNLayer(nn.Module):
    def __init__(
        self,
        hf_layer,
        index: int,
        bidirectional: bool,
        fp8_qkvz: bool,
        fp8_out: bool,
        fp8_gu: bool,
        fp8_down: bool,
    ):
        super().__init__()
        self.index = index
        self.reverse = bidirectional and (index % 2 == 1)
        self.fp8_qkvz = fp8_qkvz
        self.fp8_out = fp8_out
        self.fp8_gu = fp8_gu
        self.fp8_down = fp8_down

        gdn = hf_layer.linear_attn
        self.eps = _get_eps(hf_layer.input_layernorm)
        self.norm_eps = _get_eps(gdn.norm)
        in_w = hf_layer.input_layernorm.weight.detach().contiguous()
        post_w = hf_layer.post_attention_layernorm.weight.detach().contiguous()
        self.register_buffer("in_norm_w", in_w)
        self.register_buffer("in_norm_w1", (in_w.float() + 1.0).to(in_w.dtype).contiguous())
        self.register_buffer("post_norm_w", post_w)
        self.register_buffer("post_norm_w1", (post_w.float() + 1.0).to(post_w.dtype).contiguous())

        self.num_k_heads = gdn.num_k_heads
        self.num_v_heads = gdn.num_v_heads
        self.head_k_dim = gdn.head_k_dim
        self.head_v_dim = gdn.head_v_dim
        self.qkv_dim = gdn.in_proj_qkv.weight.shape[0]
        self.z_offset = self.qkv_dim
        self.scale = float(self.head_k_dim) ** -0.5

        w_qkvz = torch.cat([gdn.in_proj_qkv.weight.detach(), gdn.in_proj_z.weight.detach()], dim=0).contiguous()
        w_ba = torch.cat([gdn.in_proj_b.weight.detach(), gdn.in_proj_a.weight.detach()], dim=0).contiguous()
        self.b_offset = 0
        self.a_offset = gdn.in_proj_b.weight.shape[0]

        if fp8_qkvz:
            wq, ws = _quant_weight_block128(w_qkvz)
            self.register_buffer("w_qkvz_fp8", wq)
            self.register_buffer("w_qkvz_sc", ws)
            self.register_buffer("w_ba", w_ba)
        else:
            self.b_offset = w_qkvz.shape[0]
            self.a_offset = self.b_offset + gdn.in_proj_b.weight.shape[0]
            self.register_buffer("w_qkvzba", torch.cat([w_qkvz, w_ba], dim=0).contiguous())

        if fp8_out:
            wq, ws = _quant_weight_block128(gdn.out_proj.weight)
            self.register_buffer("w_out_fp8", wq)
            self.register_buffer("w_out_sc", ws)
        else:
            self.register_buffer("w_out", gdn.out_proj.weight.detach().contiguous())

        self.register_buffer("conv_w", gdn.conv1d.weight.detach()[:, 0, :].contiguous())
        self.register_buffer("conv_b", gdn.conv1d.bias.detach().contiguous() if gdn.conv1d.bias is not None else None)
        self.register_buffer("a_log", gdn.A_log.detach().float().contiguous())
        self.register_buffer("dt_bias", gdn.dt_bias.detach().float().contiguous())
        self.register_buffer("gdn_norm_w", gdn.norm.weight.detach().contiguous())

        mlp = hf_layer.mlp
        w_gu = torch.cat([mlp.gate_proj.weight.detach(), mlp.up_proj.weight.detach()], dim=0).contiguous()
        if fp8_gu:
            wq, ws = _quant_weight_block128(w_gu)
            self.register_buffer("w_gu_fp8", wq)
            self.register_buffer("w_gu_sc", ws)
        else:
            self.register_buffer("w_gu", w_gu)
        if fp8_down:
            wq, ws = _quant_weight_block128(mlp.down_proj.weight)
            self.register_buffer("w_down_fp8", wq)
            self.register_buffer("w_down_sc", ws)
        else:
            self.register_buffer("w_down", mlp.down_proj.weight.detach().contiguous())

        self.has_refiner = hasattr(hf_layer, "refiner_key")
        if self.has_refiner:
            rk = (
                hf_layer.refiner_key.detach()
                .unflatten(-1, (self.num_k_heads, self.head_k_dim))
                .transpose(0, 1)
                .unsqueeze(0)
                .contiguous()
            )
            rv = (
                hf_layer.refiner_value.detach()
                .unflatten(-1, (self.num_k_heads, self.head_k_dim))
                .transpose(0, 1)
                .unsqueeze(0)
                .contiguous()
            )
            self.register_buffer("refiner_k", rk)
            self.register_buffer("refiner_v", rv)
            self.register_buffer("refiner_scale", hf_layer.refiner_scale.detach().clone())

    def forward(self, hidden: torch.Tensor, prev_mlp: torch.Tensor | None, audio_start: int | None):
        dtype = hidden.dtype
        if self.fp8_qkvz:
            if prev_mlp is not None:
                hidden, x_fp8, x_sc, x_bf16 = _mate_add_rmsnorm_fp8(hidden, prev_mlp, self.in_norm_w1, self.eps)
            else:
                x_fp8, x_sc, x_bf16 = fused_rmsnorm_fp8_only(hidden, self.in_norm_w, self.eps, write_bf16=True)
            qkvz = _fp8_mm(x_fp8, x_sc, self.w_qkvz_fp8, self.w_qkvz_sc, dtype).unsqueeze(0)
            ba_src = F.linear(x_bf16, self.w_ba)
        else:
            if prev_mlp is not None:
                hidden, normed = _mate_add_rmsnorm_bf16(hidden, prev_mlp, self.in_norm_w, self.eps)
            else:
                normed = fused_rmsnorm(hidden, self.in_norm_w, self.eps, beta=1.0)
            qkvz = F.linear(normed, self.w_qkvzba)
            ba_src = qkvz

        q, k, v, g, beta, q_ref = fused_causal_conv1d_silu_l2norm_split_gates(
            qkvz,
            ba_src,
            self.b_offset,
            self.a_offset,
            self.conv_w,
            self.conv_b,
            self.a_log,
            self.dt_bias,
            self.num_k_heads,
            self.num_v_heads,
            self.head_k_dim,
            reverse=self.reverse,
            do_l2norm=True,
            audio_start=(audio_start if self.has_refiner else None),
        )
        y = _direct_gdn_prefill(q, k, v, g, beta, self.scale)

        if self.fp8_out:
            g_fp8, g_sc = fused_rmsnorm_gated_fp8(
                y, qkvz, self.z_offset, self.gdn_norm_w, self.norm_eps, reverse_out=self.reverse
            )
            mixed = _fp8_mm(g_fp8, g_sc, self.w_out_fp8, self.w_out_sc, dtype).unsqueeze(0)
        else:
            gated = fused_rmsnorm_gated_bf16(
                y, qkvz, self.z_offset, self.gdn_norm_w, self.norm_eps, reverse_out=self.reverse
            )
            mixed = F.linear(gated, self.w_out)

        if self.has_refiner and audio_start is not None:
            upd = F.scaled_dot_product_attention(q_ref, self.refiner_k, self.refiner_v)
            upd = upd.transpose(1, 2).flatten(2)
            mixed[:, audio_start:].add_((self.refiner_scale * upd).to(dtype))

        if self.fp8_gu:
            hidden, p_fp8, p_sc, _ = _mate_add_rmsnorm_fp8(hidden, mixed, self.post_norm_w1, self.eps)
            gu = _fp8_mm(p_fp8, p_sc, self.w_gu_fp8, self.w_gu_sc, dtype).unsqueeze(0)
        else:
            hidden, post_norm = _mate_add_rmsnorm_bf16(hidden, mixed, self.post_norm_w, self.eps)
            gu = F.linear(post_norm, self.w_gu)

        if self.fp8_down:
            m_fp8, m_sc = fused_silu_mul_fp8(gu)
            mlp_out = _fp8_mm(m_fp8, m_sc, self.w_down_fp8, self.w_down_sc, dtype).unsqueeze(0)
        else:
            mlp_out = F.linear(fused_silu_mul_merged(gu), self.w_down)
        return hidden, mlp_out


class _MusaAttnLayer(nn.Module):
    def __init__(
        self,
        hf_layer,
        index: int,
        bidirectional: bool,
        fp8_qkv: bool,
        fp8_o: bool,
        fp8_gu: bool,
        fp8_down: bool,
        is_last_audio_only: bool = False,
    ):
        super().__init__()
        self.index = index
        self.is_causal = not bidirectional
        self.is_last_audio_only = is_last_audio_only
        self.fp8_qkv = fp8_qkv
        self.fp8_o = fp8_o
        self.fp8_gu = fp8_gu
        self.fp8_down = fp8_down

        attn = hf_layer.self_attn
        self.head_dim = attn.head_dim
        self.num_q_heads = attn.q_proj.weight.shape[0] // (2 * self.head_dim)
        self.num_kv_heads = attn.k_proj.weight.shape[0] // self.head_dim
        self.rotary_dim = 64
        self.eps = _get_eps(hf_layer.input_layernorm)

        in_w = hf_layer.input_layernorm.weight.detach().contiguous()
        post_w = hf_layer.post_attention_layernorm.weight.detach().contiguous()
        self.register_buffer("in_norm_w", in_w)
        self.register_buffer("in_norm_w1", (in_w.float() + 1.0).to(in_w.dtype).contiguous())
        self.register_buffer("post_norm_w", post_w)
        self.register_buffer("post_norm_w1", (post_w.float() + 1.0).to(post_w.dtype).contiguous())
        self.register_buffer("q_norm_w", attn.q_norm.weight.detach().contiguous())
        self.register_buffer("k_norm_w", attn.k_norm.weight.detach().contiguous())

        w_qkv = torch.cat(
            [attn.q_proj.weight.detach(), attn.k_proj.weight.detach(), attn.v_proj.weight.detach()], dim=0
        ).contiguous()
        if fp8_qkv:
            wq, ws = _quant_weight_block128(w_qkv)
            self.register_buffer("w_qkv_fp8", wq)
            self.register_buffer("w_qkv_sc", ws)
        else:
            self.register_buffer("w_qkv", w_qkv)

        if fp8_o:
            wq, ws = _quant_weight_block128(attn.o_proj.weight)
            self.register_buffer("w_o_fp8", wq)
            self.register_buffer("w_o_sc", ws)
        else:
            self.register_buffer("w_o", attn.o_proj.weight.detach().contiguous())

        mlp = hf_layer.mlp
        w_gu = torch.cat([mlp.gate_proj.weight.detach(), mlp.up_proj.weight.detach()], dim=0).contiguous()
        if fp8_gu:
            wq, ws = _quant_weight_block128(w_gu)
            self.register_buffer("w_gu_fp8", wq)
            self.register_buffer("w_gu_sc", ws)
        else:
            self.register_buffer("w_gu", w_gu)

        if fp8_down:
            wq, ws = _quant_weight_block128(mlp.down_proj.weight)
            self.register_buffer("w_down_fp8", wq)
            self.register_buffer("w_down_sc", ws)
        else:
            self.register_buffer("w_down", mlp.down_proj.weight.detach().contiguous())

        self.has_refiner = hasattr(hf_layer, "refiner_key")
        if self.has_refiner:
            rk = (
                hf_layer.refiner_key.detach()
                .unflatten(-1, (self.num_q_heads, self.head_dim))
                .transpose(0, 1)
                .unsqueeze(0)
                .contiguous()
            )
            rv = (
                hf_layer.refiner_value.detach()
                .unflatten(-1, (self.num_q_heads, self.head_dim))
                .transpose(0, 1)
                .unsqueeze(0)
                .contiguous()
            )
            self.register_buffer("refiner_k", rk)
            self.register_buffer("refiner_v", rv)
            self.register_buffer("refiner_scale", hf_layer.refiner_scale.detach().clone())

    def forward(
        self,
        hidden: torch.Tensor,
        prev_mlp: torch.Tensor | None,
        cos: torch.Tensor,
        sin: torch.Tensor,
        audio_start: int | None,
    ):
        dtype = hidden.dtype
        if self.fp8_qkv:
            if prev_mlp is not None:
                hidden, x_fp8, x_sc, _ = _mate_add_rmsnorm_fp8(hidden, prev_mlp, self.in_norm_w1, self.eps)
            else:
                x_fp8, x_sc, _ = fused_rmsnorm_fp8_only(hidden, self.in_norm_w, self.eps, write_bf16=False)
            qkv = _fp8_mm(x_fp8, x_sc, self.w_qkv_fp8, self.w_qkv_sc, dtype).unsqueeze(0)
        else:
            if prev_mlp is not None:
                hidden, normed = _mate_add_rmsnorm_bf16(hidden, prev_mlp, self.in_norm_w, self.eps)
            else:
                normed = fused_rmsnorm(hidden, self.in_norm_w, self.eps, beta=1.0)
            qkv = F.linear(normed, self.w_qkv)

        audio_only = self.is_last_audio_only and audio_start is not None and not self.is_causal
        q_start = audio_start if audio_only else 0
        q, k, v, gate = fused_qk_norm_rope_gate_bhtd(
            qkv,
            self.q_norm_w,
            self.k_norm_w,
            cos,
            sin,
            self.num_q_heads,
            self.num_kv_heads,
            self.head_dim,
            self.rotary_dim,
            self.eps,
            q_start=q_start,
        )

        attn_bhtd = F.scaled_dot_product_attention(
            q, k, v, is_causal=self.is_causal, enable_gqa=(self.num_kv_heads != self.num_q_heads)
        )

        if self.fp8_o:
            a_fp8, a_sc = fused_sigmoid_mul_bhtd_fp8(attn_bhtd, gate)
            mixed = _fp8_mm(a_fp8, a_sc, self.w_o_fp8, self.w_o_sc, dtype).unsqueeze(0)
        else:
            mixed = F.linear(fused_sigmoid_mul_bhtd_bf16(attn_bhtd, gate), self.w_o)

        if self.has_refiner and audio_start is not None:
            q_ref = q if audio_only else q[:, :, audio_start:].contiguous()
            upd = F.scaled_dot_product_attention(q_ref, self.refiner_k, self.refiner_v)
            upd = upd.transpose(1, 2).flatten(2)
            if audio_only:
                mixed.add_((self.refiner_scale * upd).to(dtype))
            else:
                mixed[:, audio_start:].add_((self.refiner_scale * upd).to(dtype))

        res_in = hidden[:, audio_start:].contiguous() if audio_only else hidden

        if self.fp8_gu:
            res_in, p_fp8, p_sc, _ = _mate_add_rmsnorm_fp8(res_in, mixed, self.post_norm_w1, self.eps)
            gu = _fp8_mm(p_fp8, p_sc, self.w_gu_fp8, self.w_gu_sc, dtype).unsqueeze(0)
        else:
            res_in, post_norm = _mate_add_rmsnorm_bf16(res_in, mixed, self.post_norm_w, self.eps)
            gu = F.linear(post_norm, self.w_gu)

        if self.fp8_down:
            m_fp8, m_sc = fused_silu_mul_fp8(gu)
            mlp_out = _fp8_mm(m_fp8, m_sc, self.w_down_fp8, self.w_down_sc, dtype).unsqueeze(0)
        else:
            mlp_out = F.linear(fused_silu_mul_merged(gu), self.w_down)
        return res_in, mlp_out


class _MusaCausalTextTower(nn.Module):
    def __init__(self, hf_tower):
        super().__init__()
        self.rotary = hf_tower.rotary
        self.register_buffer("final_norm_w", hf_tower.norm.weight.detach().contiguous())
        self.final_norm_eps = _get_eps(hf_tower.norm)
        layers = []
        self._is_gdn = []
        for i, hf_l in enumerate(hf_tower.layers):
            if hasattr(hf_l, "self_attn"):
                layers.append(
                    _MusaAttnLayer(
                        hf_l, i, bidirectional=False, fp8_qkv=False, fp8_o=False, fp8_gu=False, fp8_down=False
                    )
                )
                self._is_gdn.append(False)
            else:
                layers.append(
                    _MusaGDNLayer(
                        hf_l, i, bidirectional=False, fp8_qkvz=False, fp8_out=False, fp8_gu=False, fp8_down=False
                    )
                )
                self._is_gdn.append(True)
        self.layers = nn.ModuleList(layers)

    def positions(self, length, dtype):
        device = self.rotary.inv_freq.device
        ids = torch.arange(length, device=device)[None, :]
        cos_full, sin_full = self.rotary(torch.empty(0, device=device, dtype=dtype), ids)
        half = cos_full.shape[-1] // 2
        return cos_full[..., :half].contiguous(), sin_full[..., :half].contiguous()

    def forward(self, hidden: torch.Tensor, positions):
        cos, sin = positions
        h = hidden.clone()
        prev_mlp = None
        for is_gdn, layer in zip(self._is_gdn, self.layers):
            if is_gdn:
                h, prev_mlp = layer(h, prev_mlp, None)
            else:
                h, prev_mlp = layer(h, prev_mlp, cos, sin, None)
        _, out = _mate_add_rmsnorm_bf16(h, prev_mlp, self.final_norm_w, self.final_norm_eps)
        return out


class _MusaDiTStep(nn.Module):
    def __init__(self, base_model, fp8_policy: str):
        super().__init__()
        self.dtype = base_model.proj_in.weight.dtype
        self.hidden_size = base_model.target_proj.out_features
        width = self.hidden_size
        w_in = base_model.proj_in.weight.detach()[:, :, 0]
        w_in0 = w_in[:, :width].float()
        w_tgt = base_model.target_proj.weight.detach().float()
        b_tgt = base_model.target_proj.bias.detach().float()
        self.register_buffer("w_tgt_folded", (w_in0 @ w_tgt).to(self.dtype).contiguous())
        self.register_buffer("b_tgt_folded", (w_in0 @ b_tgt).to(self.dtype).contiguous())
        self.register_buffer("w_in_rest", w_in[:, width:].contiguous())
        self.register_buffer("b_in", base_model.proj_in.bias.detach().contiguous())

        w_po = base_model.proj_out.weight.detach()[:, :, 0].T.float()
        b_po = base_model.proj_out.bias.detach().float()
        w_fh = base_model.flow_head.weight.detach().float()
        b_fh = base_model.flow_head.bias.detach().float()
        self.register_buffer("w_out_folded", (w_fh @ w_po).to(self.dtype).contiguous())
        self.register_buffer("b_out_folded", (w_fh @ b_po + b_fh).to(self.dtype).contiguous())

        self.src_proj = base_model.src_proj
        self.prompt_proj = base_model.prompt_proj
        self.lyric_proj = base_model.lyric_proj
        self.t_embed = base_model.t_embed
        self.embeddings = base_model.embeddings
        self.register_buffer("vocal_null", base_model.vocal_ref_encoder.null_token.detach().to(self.dtype).contiguous())
        self.rotary = base_model.transformer.rotary
        self.register_buffer("final_norm_w", base_model.transformer.norm.weight.detach().contiguous())
        self.final_norm_eps = _get_eps(base_model.transformer.norm)

        hf_layers = base_model.transformer.layers
        n_layers = len(hf_layers)
        layers = []
        self._is_gdn = []
        for i, hf_l in enumerate(hf_layers):
            if fp8_policy == "all":
                fq = fo = fg = fd = True
            elif fp8_policy == "keep_ends":
                u = 0 < i < n_layers - 1
                fq = fo = fg = fd = u
            elif fp8_policy == "keep_down":
                fq, fo, fg, fd = True, True, True, False
            elif fp8_policy == "mlp_only":
                fq, fo, fg, fd = False, False, True, True
            elif fp8_policy == "keep_out_ends":
                u = 0 < i < n_layers - 1
                fq, fo, fg, fd = u, False, u, u
            else:
                fq = fo = fg = fd = False

            if hasattr(hf_l, "self_attn"):
                is_last = i == n_layers - 1
                layers.append(_MusaAttnLayer(hf_l, i, True, fq, fo, fg, fd, is_last_audio_only=is_last))
                self._is_gdn.append(False)
            else:
                layers.append(_MusaGDNLayer(hf_l, i, True, fq, fo, fg, fd))
                self._is_gdn.append(True)
        self.layers = nn.ModuleList(layers)
        self.register_buffer("t_freqs", self.t_embed.freqs(self.w_tgt_folded.device).clone())

    def embed_times(self, times_f32: torch.Tensor) -> torch.Tensor:
        args = times_f32[:, None] * self.t_freqs[None, :]
        emb = torch.cat([torch.cos(args), torch.sin(args)], dim=-1).to(self.dtype)
        return self.t_embed.mlp(emb)

    def rotary_cos_sin(self, total_len: int, device):
        ids = torch.arange(total_len, device=device)[None, :]
        cos_full, sin_full = self.rotary(torch.empty(0, device=device, dtype=self.dtype), ids)
        half_rot = cos_full.shape[-1] // 2
        return cos_full[..., :half_rot].contiguous(), sin_full[..., :half_rot].contiguous()

    def precompute_window(self, source, chunk_mask, music_tokens, prompt, lyric):
        length = len(source)
        device = source.device
        pos = torch.arange(length, device=device)
        table = self.embeddings.time_embed
        marks = torch.where(pos % 5 == 0, (pos // 5 + 1).clamp_max(table.num_embeddings - 1), 0)
        src_emb = self.src_proj(source.to(self.dtype))
        mask_emb = self.embeddings.mask_embed(chunk_mask)
        time_emb = table(marks)
        rest_cat = torch.cat([src_emb, mask_emb, time_emb], dim=-1)
        base_audio_h = F.linear(rest_cat, self.w_in_rest, self.b_in) + self.b_tgt_folded
        music_h = self.embeddings.ace_music_token_proj(self.embeddings.ace_music_token_embed(music_tokens))
        base_audio_h = (base_audio_h + music_h).contiguous()

        prompt_h = self.prompt_proj(prompt)
        lyric_h = self.lyric_proj(lyric)
        prefix = torch.cat([prompt_h, lyric_h, self.vocal_null], dim=1).contiguous()
        t_idx = prefix.shape[1]
        audio_start = t_idx + 1
        total_len = audio_start + length
        cos_half, sin_half = self.rotary_cos_sin(total_len, device)
        return prefix, base_audio_h, cos_half, sin_half, audio_start, total_len

    def forward_step(self, value_f32, time_h, prefix, base_audio_h, cos, sin, audio_start: int) -> torch.Tensor:
        audio_h = F.linear(value_f32.to(self.dtype), self.w_tgt_folded) + base_audio_h
        hidden = torch.cat([prefix, time_h, audio_h.unsqueeze(0)], dim=1)
        prev_mlp = None
        for is_gdn, layer in zip(self._is_gdn, self.layers):
            if is_gdn:
                hidden, prev_mlp = layer(hidden, prev_mlp, audio_start)
            else:
                hidden, prev_mlp = layer(hidden, prev_mlp, cos, sin, audio_start)
        _, audio_normed = _mate_add_rmsnorm_bf16(hidden, prev_mlp, self.final_norm_w, self.final_norm_eps)
        return F.linear(audio_normed[0, -value_f32.shape[0] :], self.w_out_folded, self.b_out_folded).float()


def _solver_times(native_sampler: str, nfe: int, shift: float) -> list[float]:
    """Match the exact sequence of raw time values passed by ``flow_sample``."""
    if native_sampler == "ab3":
        grid = euler_times(nfe - 1, shift).tolist()
        return [grid[0], grid[0] - (grid[0] - grid[1]) / 2.0] + grid[1:-1]
    if native_sampler == "midpoint":
        grid = euler_times(nfe // 2, shift).tolist()
        return [t for start, end in zip(grid, grid[1:]) for t in (start, (start + end) / 2.0)]
    grid = euler_times(nfe, shift).tolist()
    return grid[:-1]


class MusaFlashDiT(AceMusicFlashDiT):
    """MUSA-accelerated Flash DiT backed by MATE TileLang and Triton kernels."""

    def __init__(self, assets: Path, device):
        super().__init__(assets, device)
        enabled = (
            _MATE_AVAILABLE
            and self.device.type == "musa"
            and not self.low_vram
            and os.environ.get("ACEMUSIC_MUSA_AUDIO_OPT", "1") != "0"
            and os.environ.get("ACEMUSIC_DIT_OPT", "1") != "0"
        )
        self._fast_enabled = enabled
        if not enabled:
            return

        self.fp8_policy = os.environ.get("ACEMUSIC_DIT_FP8", "mlp_only")
        # Default graph capture off to avoid cross-process MUSA Graph contention with vLLM.
        self.use_graph = os.environ.get("ACEMUSIC_DIT_GRAPH", "0") == "1"
        self.precapture = os.environ.get("ACEMUSIC_DIT_PRECAPTURE", "0") == "1"
        self.fast_encoders = os.environ.get("ACEMUSIC_DIT_FAST_ENCODERS", "1") != "0" and not self.park_encoders

        if self.fast_encoders:
            for name in ("prompt", "lyric"):
                embed, hf_tower = self.encoders[name]
                fast_tower = _MusaCausalTextTower(hf_tower).to(self.device).eval().requires_grad_(False)
                self.encoders[name] = (embed, fast_tower)
                del hf_tower

        self.fast_step = _MusaDiTStep(self.model, fp8_policy=self.fp8_policy).to(self.device).eval().requires_grad_(False)
        old_model = self.model
        self.model = self.fast_step
        self.forward = self.fast_step
        del old_model
        gc.collect()
        torch.musa.empty_cache()

        self.gdn_backend = f"mate_tilelang_c64(fp8={self.fp8_policy},graph={int(self.use_graph)})"
        self.conv_backend = "triton_conv1d_silu_l2norm_gates"
        self._noise_cache = OrderedDict()
        self._step_graphs = OrderedDict()

    def _get_noise(self, rows: int, seed: int) -> torch.Tensor:
        key = (rows, seed)
        tensor = self._noise_cache.get(key)
        if tensor is None:
            tensor = seeded_noise(rows, seed).to(self.device)
            self._noise_cache[key] = tensor
            if len(self._noise_cache) > 8:
                self._noise_cache.popitem(last=False)
        return tensor

    def _get_or_capture_step_graph(self, total_len, audio_start, length, prefix, base_audio_h, cos, sin):
        key = (total_len, audio_start, length)
        entry = self._step_graphs.get(key)
        if entry is not None:
            return entry
        while self._step_graphs:
            _, old = self._step_graphs.popitem(last=False)
            try:
                old[0].reset()
            except Exception:
                pass
            del old
        torch.musa.empty_cache()

        width = self.fast_step.hidden_size
        s_val = torch.zeros((length, 128), dtype=torch.float32, device=self.device)
        s_th = torch.zeros((1, 1, width), dtype=self.fast_step.dtype, device=self.device)
        s_pref = (
            prefix.clone()
            if prefix is not None
            else torch.zeros((1, audio_start - 1, width), dtype=self.fast_step.dtype, device=self.device)
        )
        s_base = (
            base_audio_h.clone()
            if base_audio_h is not None
            else torch.zeros((length, width), dtype=self.fast_step.dtype, device=self.device)
        )
        s_cos, s_sin = cos.clone(), sin.clone()

        stream = torch.musa.Stream()
        cur = torch.musa.current_stream()
        stream.wait_stream(cur)
        with torch.musa.stream(stream):
            _ = self.fast_step.forward_step(s_val, s_th, s_pref, s_base, s_cos, s_sin, audio_start)
        cur.wait_stream(stream)
        torch.musa.synchronize()
        graph = torch.musa.MUSAGraph()
        with torch.musa.graph(graph):
            s_out = self.fast_step.forward_step(s_val, s_th, s_pref, s_base, s_cos, s_sin, audio_start)
        torch.musa.synchronize()
        entry = (graph, s_val, s_th, s_pref, s_base, s_cos, s_sin, s_out)
        self._step_graphs[key] = entry
        return entry

    @torch.inference_mode()
    def prepare_condition(self, condition, *, seed=None):
        if not self._fast_enabled:
            return super().prepare_condition(condition)
        started = perf_counter()
        (prompt, lyric), hits = self._conditions(condition)
        if seed is not None:
            self._get_noise(WINDOW_FRAMES, seed)
        if self.use_graph and self.precapture:
            prefix_len = prompt.shape[1] + lyric.shape[1] + self.fast_step.vocal_null.shape[1]
            audio_start = prefix_len + 1
            total_len = audio_start + WINDOW_FRAMES
            if (total_len, audio_start, WINDOW_FRAMES) not in self._step_graphs:
                cos_half, sin_half = self.fast_step.rotary_cos_sin(total_len, self.device)
                self._get_or_capture_step_graph(total_len, audio_start, WINDOW_FRAMES, None, None, cos_half, sin_half)
        self._sync()
        finished = perf_counter()
        result = {"seconds": finished - started, "finished_at": finished, "cache_hits": hits}
        if self.condition_phases:
            result["phases"] = self.condition_phases
        return result

    @torch.inference_mode()
    def generate(
        self,
        music_tokens,
        condition,
        reference,
        *,
        seed=None,
        redo=0,
        steps=16,
        scale=1.0,
        sampler=DEFAULT_SAMPLER,
        full_context=False,
        noise=None,
        skip_final_sync=False,
        **edit,
    ):
        # A replaced section or a partial re-render (``edit``) runs the shared path.
        if edit or not self._fast_enabled:
            return super().generate(
                music_tokens,
                condition,
                reference,
                seed=seed,
                redo=redo,
                steps=steps,
                scale=scale,
                sampler=sampler,
                full_context=full_context,
                noise=noise,
                **edit,
            )
        started = perf_counter()
        device = self.device
        frames = len(music_tokens)
        reference = torch.as_tensor(reference, device=device, dtype=torch.float32)
        if reference.ndim != 2 or reference.shape[1] != 128 or not 0 <= redo <= len(reference) < frames:
            raise ValueError("Invalid reference or overlap for DiT generation")
        if not full_context and frames > WINDOW_FRAMES:
            raise ValueError("music-token input exceeds one streaming window")
        if scale != 1.0:
            raise ValueError("The evaluated Flash DiT recipe uses guidance scale one")

        (prompt, lyric), hits = self._conditions(condition)
        condition_seconds = perf_counter() - started

        padded = frames + (frames % 2 if full_context else 0)
        source = self.silence.repeat(math.ceil(padded / len(self.silence)), 1)[:padded]
        codes = torch.as_tensor(music_tokens, dtype=torch.long, device=device)
        if padded > frames:
            codes = torch.cat((codes, codes[-1:].expand(padded - frames)))
        if noise is None:
            rows = frames if full_context else WINDOW_FRAMES
            if seed is None:
                noise = torch.randn((rows, 128), device=device)[:frames]
            else:
                noise = self._get_noise(rows, seed)[:frames]
        else:
            noise = torch.as_tensor(noise, dtype=torch.float32, device=device)
            if not full_context and noise.shape == (WINDOW_FRAMES, 128):
                noise = noise[:frames]
            if noise.shape != (frames, 128):
                raise ValueError("Expected one row of noise per music-token frame")
        initial = torch.cat((noise, source[frames:])) if padded > frames else noise
        need_mask = padded > frames
        mask = (torch.arange(padded, device=device) < frames) if need_mask else None
        chunk_mask = mask.long() if need_mask else torch.ones(padded, dtype=torch.long, device=device)
        locked = len(reference) - redo

        prefix, base_audio_h, cos, sin, audio_start, total_len = self.fast_step.precompute_window(
            source, chunk_mask, codes, prompt, lyric
        )
        nfe = evaluations(sampler, steps)
        native_sampler = "euler" if sampler in ("euler16", "euler50") else sampler
        shift = self.settings["shift"]

        t_list = _solver_times(native_sampler, nfe, shift)
        t_embs = self.fast_step.embed_times(torch.tensor(t_list, dtype=torch.float32, device=device))

        use_graph_now = self.use_graph and (not full_context) and (padded == WINDOW_FRAMES)
        if use_graph_now:
            graph, s_val, s_th, s_pref, s_base, s_cos, s_sin, s_out = self._get_or_capture_step_graph(
                total_len, audio_start, padded, prefix, base_audio_h, cos, sin
            )
            s_pref.copy_(prefix)
            s_base.copy_(base_audio_h)
            s_cos.copy_(cos)
            s_sin.copy_(sin)
            step_counter = [0]

            def velocity(x0, eps, raw_t):
                idx = step_counter[0]
                step_counter[0] = idx + 1
                state = (1.0 - raw_t) * x0 + raw_t * eps
                if locked:
                    state[:locked] = (1.0 - raw_t) * reference[:locked] + raw_t * noise[:locked]
                value = torch.where(mask[:, None], state, source) if need_mask else state
                s_val.copy_(value)
                s_th.copy_(t_embs[idx].view(1, 1, -1))
                graph.replay()
                return s_out.clone()

            result = flow_sample(native_sampler, velocity, initial, nfe, shift)[:frames]
        else:
            step_counter = [0]

            def velocity(x0, eps, raw_t):
                idx = step_counter[0]
                step_counter[0] = idx + 1
                state = (1.0 - raw_t) * x0 + raw_t * eps
                if locked:
                    state[:locked] = (1.0 - raw_t) * reference[:locked] + raw_t * noise[:locked]
                value = torch.where(mask[:, None], state, source) if need_mask else state
                return self.fast_step.forward_step(
                    value, t_embs[idx].view(1, 1, -1), prefix, base_audio_h, cos, sin, audio_start
                )

            result = flow_sample(native_sampler, velocity, initial, nfe, shift)[:frames]

        if locked:
            result[:locked] = reference[:locked]
        if redo:
            blend = torch.linspace(0, 1, redo, device=device)[:, None]
            result[locked : len(reference)] = torch.lerp(reference[locked:], result[locked : len(reference)], blend)
        if not skip_final_sync:
            self._sync()
        return result, {
            "frames": frames,
            "model_frames": padded,
            "steps": steps,
            "nfe": nfe,
            "sampler": sampler,
            "condition_cache_hit": all(hits.values()),
            "condition_seconds": condition_seconds,
            "seconds": perf_counter() - started,
            "gdn_backend": self.gdn_backend,
            "conv_backend": self.conv_backend,
            "shift": shift,
            "guidance": "none",
            "cfg_scale": scale,
        }
