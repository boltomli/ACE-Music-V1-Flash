"""Accelerated spectral audio decoder for Moore Threads MUSA GPUs (MTT S5000).

Uses NHWC channels-last stereo B=2 convolutions, zero-copy polyphase 3x3
upsampling convolutions, fused Triton Snake / add-nearest / 7x7 output-head
kernels, and a 64x64 Cooley-Tukey GEMM iRFFT + Triton overlap-add iSTFT.

Environment knobs:
  ACEMUSIC_MUSA_AUDIO_OPT=1|0  Enable/disable MUSA audio acceleration (default: 1)
  ACEMUSIC_DEC_OPT=1|0         Enable/disable MUSA decoder optimization (default: 1)
  ACEMUSIC_DEC_GRAPH=0|1       Optional full-chunk MUSA Graph capture (default: 0)
  ACEMUSIC_DEC_WARMUP=1|0      Warm up 128-frame path in __init__ (default: 1)
  ACEMUSIC_DECODER_HALF=1|0    Setting 0 falls back to the stock FP32 decoder
"""

import json
import math
import os
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F
import triton
import triton.language as tl

from ..audio_decoder import AceMusicFlashAudioDecoder, _FoldedSnake, _load_folded
from ..audio_decoder_model import SpecDecoder
from .triton_decoder_ops import (
    fused_add_nearest,
    fused_output_conv7x7_to_complex_buf,
    fused_snake1d,
    fused_snake2d,
)


@triton.jit
def _istft_ola_kernel(
    frames_ptr,
    win_ptr,
    env_ptr,
    out_ptr,
    B,
    T,
    OUT_LEN,
    N_FFT: tl.constexpr,
    HOP: tl.constexpr,
    HALF_FFT: tl.constexpr,
    BLOCK_S: tl.constexpr,
):
    pid_s = tl.program_id(0)
    pid_b = tl.program_id(1)
    s_offs = pid_s * BLOCK_S + tl.arange(0, BLOCK_S)
    s_mask = s_offs < OUT_LEN
    p_base = pid_s * BLOCK_S + HALF_FFT
    k_start = (p_base - N_FFT + HOP) // HOP
    if k_start < 0:
        k_start = 0

    p_offs = s_offs + HALF_FFT
    acc = tl.zeros((BLOCK_S,), dtype=tl.float32)

    for dk in tl.static_range(10):
        k = k_start + dk
        k_valid = (k >= 0) & (k < T)
        idx_in_frame = p_offs - k * HOP
        valid = s_mask & k_valid & (idx_in_frame >= 0) & (idx_in_frame < N_FFT)
        w = tl.load(win_ptr + idx_in_frame, mask=valid, other=0.0)
        f_off = (pid_b.to(tl.int64) * T + k.to(tl.int64)) * N_FFT + idx_in_frame
        fv = tl.load(frames_ptr + f_off, mask=valid, other=0.0)
        acc += fv * w

    env = tl.load(env_ptr + p_offs, mask=s_mask, other=1.0)
    val = acc / env
    tl.store(out_ptr + s_offs.to(tl.int64) * B + pid_b, val, mask=s_mask)


class _FastISTFT4096(nn.Module):
    """Centered 4096-point iSTFT via 64x64 Cooley-Tukey GEMM iRFFT + Triton OLA."""

    def __init__(self, device, n_fft: int = 4096, hop: int = 480):
        super().__init__()
        assert n_fft == 4096 and hop == 480
        self.n_fft = n_fft
        self.hop = hop
        idx = torch.arange(64, device=device, dtype=torch.float32)
        ang = 2.0 * math.pi * (idx[:, None] * idx[None, :]) / 64.0
        self.register_buffer("C64", torch.cos(ang).contiguous())
        self.register_buffer("S64", torch.sin(ang).contiguous())
        tw_ang = 2.0 * math.pi * (idx[:, None] * idx[None, :]) / 4096.0
        self.register_buffer("tw_c", (torch.cos(tw_ang) / 4096.0).contiguous())
        self.register_buffer("tw_s", (torch.sin(tw_ang) / 4096.0).contiguous())
        self.register_buffer("window", torch.hann_window(n_fft, device=device, dtype=torch.float32))
        self._env_cache = {}

    def _get_env(self, frames: int) -> torch.Tensor:
        dev = self.window.device
        key = (frames, dev)
        env = self._env_cache.get(key)
        if env is None:
            total_len = (frames - 1) * self.hop + self.n_fft
            env = torch.zeros(total_len, dtype=torch.float32, device=dev)
            w2 = self.window * self.window
            for k in range(frames):
                env[k * self.hop : k * self.hop + self.n_fft] += w2
            env = env.clamp(min=1e-11).contiguous()
            self._env_cache[key] = env
        return env

    def forward(self, spec_buf_ri: torch.Tensor, orig_len: int) -> torch.Tensor:
        batch, frames, _, _ = spec_buf_ri.shape
        rows = batch * frames
        buf2 = spec_buf_ri.reshape(rows, 2049, 2)
        xr_pos = buf2[:, :, 0]
        xi_pos = buf2[:, :, 1]
        xr = (
            torch.cat([xr_pos, xr_pos[:, 1:2048].flip(1)], dim=1)
            .reshape(rows, 64, 64)
            .transpose(1, 2)
            .reshape(rows * 64, 64)
        )
        xi = (
            torch.cat([xi_pos, -xi_pos[:, 1:2048].flip(1)], dim=1)
            .reshape(rows, 64, 64)
            .transpose(1, 2)
            .reshape(rows * 64, 64)
        )

        ur = (torch.mm(xr, self.C64) - torch.mm(xi, self.S64)).reshape(rows, 64, 64)
        ui = (torch.mm(xr, self.S64) + torch.mm(xi, self.C64)).reshape(rows, 64, 64)

        vr = (ur * self.tw_c - ui * self.tw_s).transpose(1, 2).reshape(rows * 64, 64)
        vi = (ur * self.tw_s + ui * self.tw_c).transpose(1, 2).reshape(rows * 64, 64)

        time_frames = (
            (torch.mm(vr, self.C64) - torch.mm(vi, self.S64))
            .reshape(rows, 64, 64)
            .transpose(1, 2)
            .reshape(batch, frames, 4096)
            .contiguous()
        )
        env = self._get_env(frames)
        out = torch.empty((orig_len, batch), dtype=torch.float32, device=time_frames.device)
        block_s = 256
        _istft_ola_kernel[(triton.cdiv(orig_len, block_s), batch)](
            time_frames,
            self.window,
            env,
            out,
            batch,
            frames,
            orig_len,
            N_FFT=4096,
            HOP=480,
            HALF_FFT=2048,
            BLOCK_S=block_s,
            num_warps=4,
        )
        return out


class _TritonFoldedSnake(nn.Module):
    def __init__(self, folded: _FoldedSnake):
        super().__init__()
        self.register_buffer("alpha", folded.alpha.contiguous())
        self.register_buffer("inverse_beta", folded.inverse_beta.contiguous())
        self.is_1d = len(folded.shape) == 3

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        if self.is_1d:
            return fused_snake1d(x, self.alpha, self.inverse_beta, inplace=False)
        return fused_snake2d(x, self.alpha, self.inverse_beta, inplace=False)


def _tconv_to_zerocopy_nhwc_poly3x3(w_tconv: torch.Tensor, bias: torch.Tensor | None, sf: int):
    c_in, c_out, _, kf = w_tconv.shape
    pf = sf // 2
    w_t = w_tconv.flip(2)
    w_poly = torch.zeros((sf, c_out, c_in, 3, 3), dtype=w_tconv.dtype, device=w_tconv.device)
    for r in range(sf):
        for df in (-1, 0, 1):
            kf_idx = r + pf - sf * df
            if 0 <= kf_idx < kf:
                w_poly[r, :, :, :, df + 1] = w_t[:, :, :, kf_idx].transpose(0, 1)
    w_conv = w_poly.reshape(sf * c_out, c_in, 3, 3).contiguous(memory_format=torch.channels_last)
    b_conv = bias[None, :].expand(sf, c_out).reshape(sf * c_out).contiguous() if bias is not None else None
    return w_conv, b_conv


def _patch_decoder_block(block):
    stride = block.stride
    has_sc = block.has_shortcut

    block._use_poly = False
    block._poly_sf = 1
    if stride[0] == 1 and stride[1] in (2, 4):
        sf = stride[1]
        tc = block.transposed_conv
        if tc.weight.shape[2] == 3 and tc.weight.shape[3] == 2 * sf:
            poly_w, poly_b = _tconv_to_zerocopy_nhwc_poly3x3(
                tc.weight.detach(), tc.bias.detach() if tc.bias is not None else None, sf
            )
            block.register_buffer("_poly_w", poly_w)
            block.register_buffer("_poly_b", poly_b)
            block._use_poly = True
            block._poly_sf = sf
            block.transposed_conv = nn.Identity()

    block._use_proj_lin = False
    if has_sc and isinstance(block.projection, nn.Conv2d) and block.projection.kernel_size == (1, 1):
        proj_w = block.projection.weight.detach().reshape(
            block.projection.out_channels, block.projection.in_channels
        ).contiguous()
        proj_b = block.projection.bias.detach().contiguous() if block.projection.bias is not None else None
        block.register_buffer("_proj_w", proj_w)
        block.register_buffer("_proj_b", proj_b)
        block._use_proj_lin = True
        block.projection = nn.Identity()

    def fast_forward(x: torch.Tensor) -> torch.Tensor:
        if has_sc:
            if block._use_proj_lin:
                shortcut = F.linear(x.permute(0, 2, 3, 1), block._proj_w, block._proj_b).permute(0, 3, 1, 2)
            else:
                shortcut = block.projection(x)
        else:
            shortcut = x

        h = block.conv1(block.act(x))
        h = block.act(h)
        if block._use_poly:
            batch, ch, t_dim, f_in = h.shape
            y = F.conv2d(h, block._poly_w, block._poly_b, padding=(1, 1))
            h = y.permute(0, 2, 3, 1).view(batch, t_dim, f_in * block._poly_sf, ch).permute(0, 3, 1, 2)
        else:
            h = block.transposed_conv(h)

        if stride == (1, 1):
            return h.add_(shortcut)
        return fused_add_nearest(h, shortcut, stride, inplace=True)

    block.forward = fast_forward


class _MusaSpecDecoder(nn.Module):
    def __init__(self, base: SpecDecoder, istft: _FastISTFT4096):
        super().__init__()
        self.base = base
        self.istft = istft
        w = base.output_conv.weight.detach()
        b = base.output_conv.bias.detach()
        self.register_buffer("out_w_mat", w.permute(2, 3, 0, 1).reshape(98, w.shape[1]).contiguous())
        self.register_buffer("out_b", b.contiguous())
        base.output_conv = nn.Identity()

    def forward(self, embedding: torch.Tensor, orig_len: int) -> torch.Tensor:
        z = self.base.bottleneck_block(embedding)
        batch, _, t_out = z.shape
        z = (
            z.reshape(batch, 8 * self.base.C0, 8, t_out)
            .permute(0, 1, 3, 2)
            .contiguous(memory_format=torch.channels_last)
        )
        z = self.base.pre_split_block(z)
        z_left, z_right = torch.chunk(z, 2, dim=1)
        z_lr = torch.cat((z_left, z_right), dim=0).contiguous(memory_format=torch.channels_last)
        for blk in self.base.decoder_stream:
            z_lr = blk(z_lr)
        spec_buf = fused_output_conv7x7_to_complex_buf(z_lr, self.out_w_mat, self.out_b)
        return self.istft(spec_buf, orig_len)


class MusaFlashAudioDecoder(AceMusicFlashAudioDecoder):
    """MUSA-accelerated spectral stereo decoder with polyphase convolutions and GEMM iRFFT."""

    def __init__(self, assets: Path, device):
        dev = torch.device(device)
        assets = Path(assets)
        config = json.loads((assets / "config.json").read_text())
        fft_size = config.get("fft_size", 4096)
        hop_size = config.get("hop_size", 480)
        half_req = os.environ.get("ACEMUSIC_DECODER_HALF", "1") == "1"
        enabled = (
            dev.type == "musa"
            and half_req
            and fft_size == 4096
            and hop_size == 480
            and os.environ.get("ACEMUSIC_MUSA_AUDIO_OPT", "1") != "0"
            and os.environ.get("ACEMUSIC_DEC_OPT", "1") != "0"
        )
        self._fast_enabled = enabled
        if not enabled:
            super().__init__(assets, device)
            return

        self.device = dev
        self.use_graph = os.environ.get("ACEMUSIC_DEC_GRAPH", "0") == "1"
        self.dtype = torch.float16
        self.half = True

        if hasattr(torch.backends, "mudnn"):
            torch.backends.mudnn.benchmark = True

        with torch.device("meta"):
            base_model = SpecDecoder(C0=config["width"])
        _load_folded(base_model, assets / "weights.safetensors")
        base_model.requires_grad_(False).eval()

        for name, module in list(base_model.named_modules()):
            if isinstance(module, _FoldedSnake):
                base_model.set_submodule(name, _TritonFoldedSnake(module))

        base_model.to(dtype=self.dtype, device=self.device)
        base_model.pre_split_block.to(memory_format=torch.channels_last)
        base_model.decoder_stream.to(memory_format=torch.channels_last)
        base_model.output_conv.to(memory_format=torch.channels_last)

        _patch_decoder_block(base_model.pre_split_block)
        for blk in base_model.decoder_stream:
            _patch_decoder_block(blk)

        self.istft = _FastISTFT4096(self.device, fft_size, hop_size)
        self.window = self.istft.window
        self.model = _MusaSpecDecoder(base_model, self.istft).to(self.device)
        self.forward = self.model
        self.chunk = config.get("chunk_frames", 128)
        self.overlap = config.get("chunk_overlap", 32)
        self.samples_per_latent = config.get("samples_per_latent", 1920)
        self._chunk_graph = None

        if os.environ.get("ACEMUSIC_DEC_WARMUP", "1") != "0":
            with torch.inference_mode():
                dummy = torch.zeros((self.chunk, 128), dtype=torch.float32, device=self.device)
                _ = self._decode_chunk(dummy)
                _ = self._decode_chunk(dummy)
            torch.musa.synchronize()

    def _get_chunk_graph(self, sample_in: torch.Tensor):
        if self._chunk_graph is not None:
            return self._chunk_graph
        orig_len = self.chunk * self.samples_per_latent
        s_in = sample_in.clone()
        stream = torch.musa.Stream()
        cur = torch.musa.current_stream()
        stream.wait_stream(cur)
        with torch.musa.stream(stream):
            for _ in range(2):
                _ = self.model(s_in, orig_len)
        cur.wait_stream(stream)
        torch.musa.synchronize()
        graph = torch.musa.MUSAGraph()
        with torch.musa.graph(graph):
            s_out = self.model(s_in, orig_len)
        torch.musa.synchronize()
        self._chunk_graph = (graph, s_in, s_out)
        return self._chunk_graph

    @torch.inference_mode()
    def _decode_chunk(self, latent: torch.Tensor) -> torch.Tensor:
        if not self._fast_enabled:
            return super()._decode_chunk(latent)
        frames = len(latent)
        features = latent.T.unsqueeze(0).to(dtype=self.dtype).contiguous()
        if frames == self.chunk:
            if self.use_graph:
                graph, s_in, s_out = self._get_chunk_graph(features)
                s_in.copy_(features)
                graph.replay()
                return s_out.clone()
            return self.model(features, frames * self.samples_per_latent)
        # Short tail clips bypass mudnn.benchmark so one-off shapes do not stall autotuning.
        has_mudnn = hasattr(torch.backends, "mudnn")
        prev_bench = torch.backends.mudnn.benchmark if has_mudnn else False
        if has_mudnn and prev_bench:
            torch.backends.mudnn.benchmark = False
        try:
            return self.model(features, frames * self.samples_per_latent)
        finally:
            if has_mudnn and prev_bench:
                torch.backends.mudnn.benchmark = True
