<a id="moore-threads-gpus-musa"></a>

# 摩尔线程 GPU（MUSA）

[English](../../../MUSA.md) · 简体中文 · [日本語](../../ja/docs/MUSA.md) · [한국어](../../ko/docs/MUSA.md)

MUSA 是摩尔线程的计算平台。本指南介绍如何在 Linux x86-64 的单卡 **MTT S5000（80 GB）** 上，使用预构建的 MUSA 容器镜像（`registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217`）与摩尔线程优化版 vLLM（[MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)，`v0.32.0_opt` 分支）部署并复现 ACE Music V1 Flash 的完整性能。

全部 MUSA 音频加速模块（`acemusic/backend/pytorch/musa/`）与 vLLM MUSA 适配均已原生内置在本仓库中，**无需额外打补丁或转换权重**——官方 Hugging Face 权重（`lm-fp8`、`lm-int4`、`lm`、`drafter`、`dit`、`decoder`）开箱即用。

服务不会替你自动准备 MUSA 环境：`acemusic setup` 安装的是锁定版本的 NVIDIA CUDA 环境，遇到摩尔线程显卡时会停止并指向本页；`acemusic hardware` 会显示该显卡并给出同样说明。请先按下文准备容器或 Python 环境，再将 `ACEMUSIC_PYTHON` 指向该解释器即可使用 Rust CLI / 服务。

<a id="measured-performance-on-mtt-s5000-single-gpu"></a>

## MTT S5000 单卡实测性能

4 首标准曲目流式基准（`suite-v3`、`ab3` 15 步、单卡、100% 官方未修改权重 + 官方 `drafter/`）。跨机型对比详见[评测结果](RESULTS.md#speed)与[后端 README](../acemusic/backend/README.md#run-the-pytorch-worker)。

| 官方权重 | 权重大小 | 首段音频（去乐谱） | 首段音频（含乐谱） | 整曲耗时（平均曲长） | RTF（去乐谱）↓ | RTF（含乐谱）↓ | 音乐 token/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lm-fp8` *（速度图配置）* | 2.49 GiB | **2.9 s** | **5.9 ± 0.7 s** | 21.5 ± 1.8 s（194 s） | **0.095** | **0.111 ± 0.004** | 276 |
| `lm-int4` | 1.96 GiB | **3.0 s** | **5.8 ± 0.9 s** | 21.4 ± 2.5 s（207 s） | **0.090** | **0.104 ± 0.004** | 293 |
| `lm`（BF16） | 3.95 GiB | 3.2 s | 6.0 ± 0.4 s | 22.1 ± 3.7 s（187 s） | 0.103 | 0.118 ± 0.006 | 255 |

使用默认 `midpoint` 16 步采样器时，官方 `lm-int4` 实测首段音频 **3.0 s**（去乐谱）/ **5.9 ± 0.6 s**（含乐谱）、**RTF 0.105 / 0.119**、**256 token/s**。

在 MTT S5000 上用 `src/tools/dev/check_pytorch_audio.py`（256 帧夹具）对比原版 PyTorch（`ACEMUSIC_MUSA_AUDIO_OPT=0`）的音频参考信噪比（SNR）：

- **`MusaFlashDiT`**：纯 BF16（`ACEMUSIC_DIT_FP8=none`）下 **41.20 dB**（`ab3`）/ **42.49 dB**（`midpoint`）；默认 FP8 MLP（`ACEMUSIC_DIT_FP8=mlp_only`）下 **31.11 dB**（`ab3`）/ **32.06 dB**（`midpoint`）。
- **`MusaFlashAudioDecoder`**：对比原版 FP16 为 **42.95 dB**（对比 FP32 为 **36.71 dB**）。

<a id="prerequisites"></a>

## 运行前准备

- Linux x86-64 主机 + MTT S5000（80 GB），已按摩尔线程[安装指南](https://docs.mthreads.com/musa-sdk/version-5.2.0/install_guide)安装驱动（`mthreads-gmi`）与 MUSA 容器运行时（`--runtime=mthreads`）。
- 预留约 15 GB 磁盘空间存放官方模型权重，另留出容器镜像与算子编译缓存空间。

<a id="1-start-the-s5000-container-and-install-vllm-mt"></a>

## 1. 启动 S5000 容器并安装 `vLLM-MT`

拉取预构建的 S5000 容器（已内置 MUSA SDK 5.2.0、`torch`/`torch_musa`、Triton 和 MATE），挂载工作目录、模型与缓存目录后进入容器：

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

在容器内安装 [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT) 的 `v0.32.0_opt` 分支，编译原生 MP31 W4A16、FP8、融合算子与分阶段 DSpark 内核（约 35 秒）：

```sh
git clone --branch v0.32.0_opt --single-branch https://gitee.com/MooreThreads/vLLM-MT.git /opt/vllm-mt
cd /opt/vllm-mt
pip install --no-deps --no-build-isolation -e .
rm -rf /usr/local/lib/python3.10/dist-packages/vllm
```

<a id="2-install-ace-music-v1-flash-and-download-official-weights"></a>

## 2. 安装本仓库并下载官方模型权重

在容器内以 `--no-deps` 安装本仓库（避免覆盖容器自带的 MUSA PyTorch 栈），补齐轻量依赖 `py3langid`，并下载官方模型权重：

```sh
cd /workspace/work
git clone https://github.com/ACE-Music/ACE-Music-V1-Flash.git
cd ACE-Music-V1-Flash
pip install --no-deps --no-build-isolation -e .
python3 -c "import py3langid" 2>/dev/null || pip install --no-deps py3langid

hf download ACE-Music/ACE-Music-V1-Flash --local-dir /models/ACE-Music-V1-Flash
```

验证 PyTorch 已识别 MUSA 显卡且 `vLLM-MT` 已加载原生 MP31 扩展：

```sh
python3 -c "import torch, torch_musa; print(torch.__version__, torch.musa.is_available(), torch.musa.get_device_name(0))"
python3 -c "import vllm; from vllm import _musa_ops as m; print(vllm.__file__, m.is_available(), m.is_mp31_available())"
```

预期 `torch.musa.is_available()` 与 `m.is_mp31_available()` 均输出 `True`。

<a id="3-generate-songs-or-reproduce-the-benchmark"></a>

## 3. 运行生成或复现 4 曲基准性能

直接从 Python 运行官方 `lm-fp8` 流式生成（将 `--target` 改为 `${MODELS}/lm-int4` 或 `${MODELS}/lm` 即可切换 INT4 或 BF16）：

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

如需运行完整 Rust CLI、网页工作台或 `acemusic profile` 官方 4 曲基准测试（见 [PROFILE.md](PROFILE.md)），用 Rust 编译 `acemusic` 并将 `ACEMUSIC_PYTHON` 指向容器内解释器即可：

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

`--gpu-memory-utilization 0.5` 和 `--kv-cache-memory-bytes 4294967296` 用于在 80 GB 显存中为常驻的 DiT 和音频解码器预留空间。服务在 MUSA 上会自动挂载 `drafter/`（设置 `ACEMUSIC_AUTO_CONFIG=0` 可关闭自动配置）。也可以直接运行 `/opt/vllm-mt/examples/ace_music_v1_flash/` 中附带的 4 曲一键评测与音频质检脚本。

<a id="4-precision-and-runtime-switches"></a>

## 4. 精度选择与 MUSA 开关

搭配 `vLLM-MT`（`v0.32.0_opt`）时，全部三份官方权重均无需转换即可直接运行：

- **FP8（`lm-fp8`，速度图采用配置）。** 高保真与高速度兼顾，权重占 2.49 GiB（去乐谱 `2.9 s` / 含乐谱 `5.9 s`，`RTF 0.095 / 0.111`，`276 tok/s`）。如需本地从 `lm/` 导出分块缩放 FP8，也可运行：

```sh
python3 src/tools/quantize_lm.py --source /models/ACE-Music-V1-Flash/lm --out /models/ACE-Music-V1-Flash/lm-fp8 --fp8-block
```

- **INT4（`lm-int4`）。** 走原生 MP31 W4A16 内核（`MusaMP31W4A16LinearKernel`），权重仅占 1.96 GiB（去乐谱 `3.0 s` / 含乐谱 `5.8 s`，`RTF 0.090 / 0.104`，`293 tok/s`）。在不含该原生内核的构建上会回退到 `TritonW4A16LinearKernel`（约 56 token/s）。
- **bfloat16（`lm`）。** 不依赖量化内核（权重 `3.95 GiB`；去乐谱 `3.2 s` / 含乐谱 `6.0 s`，`RTF 0.103 / 0.118`，`255 tok/s`）。

MUSA 可选环境变量（用于调优或 A/B 对照）：

| 环境变量 | MUSA 默认值 | 说明 |
| --- | --- | --- |
| `ACEMUSIC_MUSA_AUDIO_OPT` | `1` | 设为 `0` 退回原版 PyTorch DiT 和音频解码器 |
| `ACEMUSIC_DIT_FP8` | `mlp_only` | 设为 `none` 让 `MusaFlashDiT` MLP 保持纯 BF16（SNR 约 41–42 dB） |
| `ACEMUSIC_MUSA_VOCAB_SLICE` | `1` | 分阶段词表切片 LogitsProcessor 与 `VLLM_DSPARK_VOCAB_SLICES`（需 `vLLM-MT`） |
| `ACEMUSIC_MUSA_FAST_ABC` | `1` | 增量 ABC 乐谱解码；设为 `0` 退回每步全量重解 |
| `ACEMUSIC_COMPILE` | `0` | MUSA 上默认关闭 TorchInductor，设为 `1` 才启用 |
| `MUSA_VISIBLE_DEVICES` | *（继承）* | 指定 LM 与音频工作进程使用的卡号 |

<a id="5-what-the-code-does-on-this-card"></a>

## 5. 代码在 MUSA 上的适配说明

代码库仅在以下位置对 MUSA 做针对性处理，其余部分均与硬件无关：

- `acemusic/host/accelerator.py` 在纯 PyTorch 工作进程首次 `import torch` 之前导入 `torch_musa`（若已安装则同时加载 `torchada`）；未装 `torchada` 的容器由 `select_device()` 和 `gpu_api("musa")` 直接调用 `torch.musa`。
- `acemusic/backend/pytorch/worker.py` 在 `device.type == "musa"` 时自动选用 `acemusic/backend/pytorch/musa/` 中的 `MusaFlashDiT`（MATE `gdn_prefill`/`norm`、muDNN FP8 MLP、融合 Triton 算子）与 `MusaFlashAudioDecoder`（NHWC 立体声卷积、多相上采样、GEMM iRFFT + Triton OLA）。
- `acemusic/backend/pytorch/dit_tower.py` 在 MUSA 上选用 PyTorch SDPA，避免原版回退路径误触下载 CUDA `flash_attn` Hub 内核。
- `acemusic/backend/pytorch/lm_plugin.py` 将 vLLM 的 compressed-tensors 能力门槛降至 MUSA 上报架构号（MTT S5000 为 31），并优先识别 `MusaMP31W4A16LinearKernel`，不存在时再回退 `TritonW4A16LinearKernel`。
- `acemusic/backend/pytorch/lm.py` 在 MUSA 上应用专属引擎参数、分阶段词表切片、`VLLM_DSPARK_VOCAB_SLICES` 与增量 ABC 解码，并保持 `VLLM_PLUGINS` 不被覆盖。
- `daemon/launch.rs` 和 `acemusic/profile` 识别 MUSA 平台、默认挂载 `MODELS/drafter`、通过 `mthreads-gmi` 采集显存与驱动信息并遵循 `MUSA_VISIBLE_DEVICES`。

*裸机（非容器）安装参考*：按摩尔线程软件源（`https://dl.mthreads.com/repo/api/pypi/pypi/simple`）安装 MUSA SDK 5.2.0、配套 `torch`/`torch_musa`、Triton、`mate`/`mate-mubin`，再源码安装 [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)（`v0.32.0_opt`）或 [MooreThreads/vllm-musa](https://github.com/MooreThreads/vllm-musa)，之后执行上述第 2–3 步即可。

<a id="6-troubleshooting"></a>

## 6. 常见问题排查

- **首次运行偏慢（约 3–5 分钟）。** 首次生成时会为 MP31 编译 Triton 与 MATE 算子并缓存至 `/root/.cache`。建议在 `docker run` 中挂载 `-v /path/to/cache:/root/.cache`，后续运行即可秒进稳态。
- **出现 `Bus error` 或共享内存报错。** 请确认 `docker run` 包含 `--shm-size=16g`。
- **纯离线环境运行。** 导出 `HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1` 与 `USE_HUB_KERNELS=0`，并提前备好 `/models/ACE-Music-V1-Flash` 与 `py3langid`。
- **服务启动在错误的显卡上。** 在启动 `acemusic` 或 `python3 -m acemusic.generate` 的 shell 中导出 `MUSA_VISIBLE_DEVICES`，子进程会自动继承。
- **vLLM 找不到本项目插件。** 保持 `VLLM_PLUGINS` 未设置，以免把本项目插件或 MUSA 平台插件排除出白名单。
- **`acemusic hardware` 无推荐计划 / `acemusic setup` 拒绝执行。** 这是 MUSA 平台的预期行为：按本页准备好环境后，按第 3 步显式传入 `--gpu-memory-utilization` 和 `--kv-cache-memory-bytes` 即可。
