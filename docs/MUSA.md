# Moore Threads GPUs (MUSA)

English · [简体中文](i18n/zh/docs/MUSA.md) · [日本語](i18n/ja/docs/MUSA.md) · [한국어](i18n/ko/docs/MUSA.md)

MUSA is Moore Threads' compute platform. This guide sets up and benchmarks ACE Music V1 Flash on a single **MTT S5000 (80 GB)** under Linux x86-64 using the prebuilt MUSA container image (`registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217`) and Moore Threads' optimized vLLM build ([MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT), branch `v0.32.0_opt`).

All MUSA audio optimizations (`acemusic/backend/pytorch/musa/`) and vLLM MUSA hooks are built directly into this repository, so no external patches or weight conversions are needed—the official Hugging Face checkpoints (`lm-fp8`, `lm-int4`, `lm`, `drafter`, `dit`, `decoder`) run out of the box.

The service does not prepare a MUSA environment for you: `acemusic setup` installs the locked NVIDIA CUDA environment and stops on a Moore Threads card, naming this page; `acemusic hardware` shows the card and says the same. Prepare the container or Python environment below, then point `ACEMUSIC_PYTHON` at its interpreter if you launch the Rust CLI/service.

## Measured performance on MTT S5000 (single GPU)

Four-song streaming benchmark (`suite-v3`, `ab3` 15 steps, single card, official unmodified weights + released `drafter/`). See [Results](RESULTS.md#speed) and the [backend README](../acemusic/backend/README.md#run-the-pytorch-worker) for cross-machine comparisons and details.

| Official checkpoint | Weights | First audio (no score) | First audio (with score) | Whole song (avg length) | RTF (no score) ↓ | RTF (with score) ↓ | Music tokens/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lm-fp8` *(speed chart)* | 2.49 GiB | **2.9 s** | **5.9 ± 0.7 s** | 21.5 ± 1.8 s (194 s) | **0.095** | **0.111 ± 0.004** | 276 |
| `lm-int4` | 1.96 GiB | **3.0 s** | **5.8 ± 0.9 s** | 21.4 ± 2.5 s (207 s) | **0.090** | **0.104 ± 0.004** | 293 |
| `lm` (BF16) | 3.95 GiB | 3.2 s | 6.0 ± 0.4 s | 22.1 ± 3.7 s (187 s) | 0.103 | 0.118 ± 0.006 | 255 |

With the `midpoint` 16-step default sampler, official `lm-int4` measures **3.0 s** (no score) / **5.9 ± 0.6 s** (with score), **RTF 0.105 / 0.119**, and **256 music tokens/s**.

Audio fidelity checked with `src/tools/dev/check_pytorch_audio.py` against stock PyTorch (`ACEMUSIC_MUSA_AUDIO_OPT=0`) on MTT S5000 (256-frame fixture):

- **`MusaFlashDiT`**: **41.20 dB** (`ab3`) / **42.49 dB** (`midpoint`) in pure BF16 (`ACEMUSIC_DIT_FP8=none`); **31.11 dB** (`ab3`) / **32.06 dB** (`midpoint`) with default FP8 MLP (`ACEMUSIC_DIT_FP8=mlp_only`).
- **`MusaFlashAudioDecoder`**: **42.95 dB** vs stock FP16 (**36.71 dB** vs FP32).

## Prerequisites

- MTT S5000 (80 GB) on Linux x86-64 with Moore Threads driver (`mthreads-gmi`) and MUSA container runtime (`--runtime=mthreads`) installed per Moore Threads' [installation guide](https://docs.mthreads.com/musa-sdk/version-5.2.0/install_guide).
- About 15 GB of free disk space for the official model checkpoints, plus space for the container image and kernel cache.

## 1. Start the S5000 container and install `vLLM-MT`

Pull the prebuilt S5000 container (ships MUSA SDK 5.2.0, `torch`/`torch_musa`, Triton, and MATE) and start a shell with shared memory and a persistent cache mount:

```sh
docker pull registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217

docker run -it --rm \
  --runtime=mthreads \
  --shm-size=16g \
  -e MTHREADS_VISIBLE_DEVICES=0 \
  -v /path/to/work:/workspace/work \
  -v /path/to/models:/models \
  -v /path/to/cache:/root/.cache \
  registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217 \
  bash
```

Inside the container, install the `v0.32.0_opt` branch of [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT), which compiles the native MP31 W4A16, FP8, fused elementwise, and sliced DSpark kernels (about 35 s):

```sh
git clone --branch v0.32.0_opt --single-branch https://gitee.com/MooreThreads/vLLM-MT.git /opt/vllm-mt
cd /opt/vllm-mt
pip install --no-deps --no-build-isolation -e .
rm -rf /usr/local/lib/python3.10/dist-packages/vllm
```

## 2. Install ACE Music V1 Flash and download official weights

Inside the container, install this repository without overwriting the container's MUSA PyTorch stack, ensure `py3langid` is present, and download the official weights:

```sh
cd /workspace/work
git clone https://github.com/ACE-Music/ACE-Music-V1-Flash.git
cd ACE-Music-V1-Flash
pip install --no-deps --no-build-isolation -e .
python3 -c "import py3langid" 2>/dev/null || pip install --no-deps py3langid

hf download ACE-Music/ACE-Music-V1-Flash --local-dir /models/ACE-Music-V1-Flash
```

Verify that PyTorch sees the MUSA GPU and `vLLM-MT` has loaded its native MP31 extension:

```sh
python3 -c "import torch, torch_musa; print(torch.__version__, torch.musa.is_available(), torch.musa.get_device_name(0))"
python3 -c "import vllm; from vllm import _musa_ops as m; print(vllm.__file__, m.is_available(), m.is_mp31_available())"
```

Both `torch.musa.is_available()` and `m.is_mp31_available()` should print `True`.

## 3. Generate songs or reproduce the benchmark

Run streaming generation directly from Python using the official `lm-fp8` checkpoint (swap `--target` to `${MODELS}/lm-int4` or `${MODELS}/lm` for INT4 or BF16):

```sh
export MUSA_VISIBLE_DEVICES=0
export MODELS=/models/ACE-Music-V1-Flash

python3 -m acemusic.generate \
  --backend pytorch --lm-backend vllm \
  --models "${MODELS}" \
  --target "${MODELS}/lm-fp8" \
  --drafter "${MODELS}/drafter" \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296 \
  --caption "Warm acoustic indie folk song with guitar and soft vocals" \
  --abc --out /workspace/work/runs
```

To run the full Rust CLI, web workbench, or `acemusic profile` 4-song benchmark (see [PROFILE.md](PROFILE.md)), build `acemusic` with Rust and point `ACEMUSIC_PYTHON` at the container's Python interpreter:

```sh
cargo build --release --locked

export ACEMUSIC_PYTHON="$(which python3)"
export MUSA_VISIBLE_DEVICES=0

./target/release/acemusic service start \
  --models /models/ACE-Music-V1-Flash \
  --target /models/ACE-Music-V1-Flash/lm-fp8 \
  --out /workspace/work/songs \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296

./target/release/acemusic profile --yes -o /workspace/work/report.json
```

`--gpu-memory-utilization 0.5` and `--kv-cache-memory-bytes 4294967296` reserve headroom on the 80 GB card for the resident DiT and audio decoder. The service automatically attaches `drafter/` on MUSA (`ACEMUSIC_AUTO_CONFIG=0` disables automatic configuration). You can also run the turnkey 4-song benchmark and audio audit scripts bundled in `/opt/vllm-mt/examples/ace_music_v1_flash/`.

## 4. Precision and runtime switches

All three official checkpoints run without conversion on `vLLM-MT` (`v0.32.0_opt`):

- **FP8 (`lm-fp8`, shown in the speed chart).** High logit fidelity with 2.49 GiB of weights (`2.9 s` no-score / `5.9 s` with score, `RTF 0.095 / 0.111`, `276 tok/s`). You can also quantize `lm/` into block-scaled FP8 locally if needed:

```sh
python3 src/tools/quantize_lm.py --source /models/ACE-Music-V1-Flash/lm --out /models/ACE-Music-V1-Flash/lm-fp8 --fp8-block
```

- **INT4 (`lm-int4`).** Uses the native MP31 W4A16 kernel (`MusaMP31W4A16LinearKernel`) with 1.96 GiB of weights (`3.0 s` no-score / `5.8 s` with score, `RTF 0.090 / 0.104`, `293 tok/s`). On vLLM builds without `MusaMP31W4A16LinearKernel`, `lm-int4` falls back to `TritonW4A16LinearKernel` (~56 tok/s).
- **bfloat16 (`lm`).** Requires no quantized kernel support (`3.95 GiB` weights; `3.2 s` no-score / `6.0 s` with score, `RTF 0.103 / 0.118`, `255 tok/s`).

Optional environment variables for MUSA tuning or A/B verification:

| Environment variable | Default on MUSA | Purpose |
| --- | --- | --- |
| `ACEMUSIC_MUSA_AUDIO_OPT` | `1` | Set `0` to fall back to the stock PyTorch DiT and audio decoder |
| `ACEMUSIC_DIT_FP8` | `mlp_only` | Set `none` to keep the `MusaFlashDiT` MLP in pure BF16 (~41–42 dB SNR) |
| `ACEMUSIC_MUSA_VOCAB_SLICE` | `1` | Stage-sliced logits processors and `VLLM_DSPARK_VOCAB_SLICES` (requires `vLLM-MT`) |
| `ACEMUSIC_MUSA_FAST_ABC` | `1` | Incremental ABC score decoding; set `0` for full-history re-decode |
| `ACEMUSIC_COMPILE` | `0` | TorchInductor stays off on MUSA unless set to `1` |
| `MUSA_VISIBLE_DEVICES` | *(inherited)* | Select which card(s) the LM and audio workers use |

## 5. What the code does on this card

These are the places where this code base handles MUSA separately; everything else is device-agnostic:

- `acemusic/host/accelerator.py` imports `torch_musa` (and `torchada` when installed) before the first `import torch` in plain-PyTorch workers. In containers without `torchada`, `select_device()` and `gpu_api("musa")` use `torch.musa` directly.
- `acemusic/backend/pytorch/worker.py` selects `MusaFlashDiT` (MATE `gdn_prefill`/`norm`, muDNN FP8 MLP, fused Triton ops) and `MusaFlashAudioDecoder` (NHWC stereo convolutions, polyphase upsampling, GEMM iRFFT + Triton OLA) from `acemusic/backend/pytorch/musa/` when `device.type == "musa"`.
- `acemusic/backend/pytorch/dit_tower.py` uses PyTorch SDPA on MUSA so stock fallback paths do not try to fetch CUDA `flash_attn` Hub kernels.
- `acemusic/backend/pytorch/lm_plugin.py` lowers vLLM's compressed-tensors capability gate to the reported MUSA arch (31 on MTT S5000) and checks `MusaMP31W4A16LinearKernel` before `TritonW4A16LinearKernel`.
- `acemusic/backend/pytorch/lm.py` applies MUSA vLLM engine options, stage-sliced logits processors, `VLLM_DSPARK_VOCAB_SLICES`, and incremental ABC decoding when running on MUSA, and leaves `VLLM_PLUGINS` unset so this project's plugin is preserved.
- `daemon/launch.rs` and `acemusic/profile` recognise MUSA devices, attach `MODELS/drafter` by default, read driver/memory stats via `mthreads-gmi`, and respect `MUSA_VISIBLE_DEVICES`.

*Bare-metal (non-container) installs:* install MUSA SDK 5.2.0, matching `torch`/`torch_musa`, Triton, `mate`/`mate-mubin` from Moore Threads' PyPI index (`https://dl.mthreads.com/repo/api/pypi/pypi/simple`), and build [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT) (`v0.32.0_opt`) or [MooreThreads/vllm-musa](https://github.com/MooreThreads/vllm-musa), then run steps 2–3 above.

## 6. Troubleshooting

- **The first song is slow (~3–5 min).** The first run compiles Triton and MATE kernels for MP31 and caches them under `/root/.cache`. Mount `-v /path/to/cache:/root/.cache` in `docker run` so subsequent runs start in steady state.
- **`Bus error` or shared-memory errors.** Ensure `docker run` includes `--shm-size=16g`.
- **Offline / air-gapped hosts.** Export `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, and `USE_HUB_KERNELS=0`, and pre-populate `/models/ACE-Music-V1-Flash` and `py3langid`.
- **Wrong GPU selected.** Export `MUSA_VISIBLE_DEVICES` in the shell starting `acemusic` or `python3 -m acemusic.generate`; child workers inherit it.
- **vLLM cannot find this project's plugin.** Keep `VLLM_PLUGINS` unset so the worker appends its own plugin alongside the MUSA platform plugin.
- **`acemusic hardware` recommends no plan / `acemusic setup` refuses.** Intended on MUSA: prepare the environment with this guide and pass `--gpu-memory-utilization` and `--kv-cache-memory-bytes` from step 3.
