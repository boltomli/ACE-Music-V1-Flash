<a id="flash-inference-backends"></a>

# Flash 推理后端

[English](../../../../../acemusic/backend/README.md) · 简体中文 · [日本語](../../../ja/acemusic/backend/README.md) · [한국어](../../../ko/acemusic/backend/README.md)

命令行和 Web 服务共用同一个会话协调器。它负责音乐 token 时间线、固定窗口流式生成、整曲渲染和音频发布。选择后端，就是选择响应这些请求的常驻模型。

| 目录 | 语言模型 | 音乐 token → 潜在表示 → PCM |
| --- | --- | --- |
| `mlx/` | 带 DSpark 草稿模型的循环语言模型 | MLX DiT 和音频解码器 |
| `pytorch/` | 在 Linux vLLM 工作进程、原版 Transformers（`--lm-backend transformers`）或图捕获运行时（`--lm-backend nanovllm`）中运行的循环语言模型 | PyTorch DiT 和音频解码器 |
| `src/cpp/` | 在 llama.cpp 上运行的循环语言模型；完成转换后可使用 DSpark 草稿模型 | 基于 llama.cpp 的 ggml 运行的 DiT 和音频解码器 |

在 Apple 芯片的 Mac 上，Flash、ACE-Step 1.0、1.5 和 YuE2 共用 MLX 环境。从源码安装时选用 `mlx` 可选依赖组即可，下文各模型的 Torch 依赖仅用于 PyTorch 路径。切换后端直接复用原版权重，无需转换或重复下载。SheetSage2 继续使用独立环境。

在 MLX 自动模式下，ACE-Step 1.5 的 0.6B 语言模型始终使用 8 位投影层，内存至少 24 GiB 的 Mac 上其他语言模型也用 8 位。内存低于 24 GiB 时，1.5 分阶段运行。分阶段运行的 4B 语言模型和 YuE2 在至少 16 GiB 时使用 8 位，否则使用 4 位。内存分界为估算值。可用 `--bits 4`、`--bits 8` 或 `--bits 16` 手动指定。量化在内存中完成，音频模型和磁盘文件保持原样。ACE-Step 1.0 没有音乐语言模型。用 `--backend pytorch` 可指定 PyTorch。在 NVIDIA 显卡上，ACE-Step 1.5 和 YuE2 的语言模型用 vLLM 运行，安装模型时会一并装好；vLLM 无法运行时改用 Transformers。权重保持 16 位，或改用 8 位，只要这样能和音频模型一起留在显卡上。显卡较小时两者轮流使用，语言模型用 8 位，8 位放不下时用 4 位。这里同样可用 `--bits` 指定位宽，磁盘文件也保持原样。C++ 和 GGUF 仍限 Flash 使用。

<a id="check-the-pytorch-audio-models-independently"></a>

## 独立检查 PyTorch 音频模型

常驻工作进程加载 `pytorch/dit.py` 和 `pytorch/audio_decoder.py`。DiT 使用发布版的权重目录和原生流采样器。解码器接收 128 通道的 float32 潜在表示，输出 48 kHz 立体声。每条命令只加载所选的音频模型。本地 MPS 重放使用了 PyTorch 2.15.0 和 Transformers 5.12.1。

重放包含 `music_tokens`、`condition` 和 `seed` 的已有请求 JSON，并提供参考生成过程中保存的初始噪声和潜在表示。然后，用该**参考潜在表示**运行解码器，单独比较解码器的结果。两条命令都会输出逐采样点对齐的指标，并保存实际的 float32 输出。添加 `--min-snr-db`，设为测试样例已确定的容差阈值，即可让命令在发生回归时返回失败。

```sh
PYTHONPATH=. python src/tools/dev/check_pytorch_audio.py dit \
  --assets "$DIT_DIR" --request request.json --noise noise.npy \
  --reference reference-latent.npy --out replay/latent.npy
PYTHONPATH=. python src/tools/dev/check_pytorch_audio.py decoder \
  --assets "$DECODER_DIR" --latent reference-latent.npy \
  --reference reference-pcm.npy --out replay/pcm.npy
```

比较解码器时，`peak_error` 给出第一处最大绝对误差的位置：从 0 开始的立体声采样序号、以秒计的时间和所在声道；完全一致时为 `null`。可据此找到需要检查的段落，但不要把它当作听感质量的度量。

<a id="run-the-pytorch-worker"></a>

## 运行 PyTorch 工作进程

在仓库根目录下运行。所有后端读取同一个模型目录，默认为仓库中的 `models/`，也可通过 `--models` 指定其他目录：

| 目录 | 内容 |
| --- | --- |
| `lm/` | 语言模型检查点：`model.safetensors`、`config.json`、分词器文件和 `loop/`（`config.json`、`weights.safetensors`） |
| `drafter/` | DSpark 草稿模型：`model.safetensors`、`config.json`。供 MLX 语言模型使用；vLLM 支持显式指定 `--drafter`，也支持使用 `acemusic setup --with-drafter` 准备的本地缓存 |
| `dit/` | `weights.safetensors`、`config.json` 和 `tokenizer/` |
| `decoder/` | `weights.safetensors` 和 `config.json` |

`--target`、`--drafter`、`--dit` 和 `--decoder` 分别覆盖这四个模型的位置。

音频环境需要适合当前平台的 PyTorch 构建，以及 NumPy、Transformers 和 safetensors。发布版 PyTorch DiT 只进行有条件预测。默认的中点法（midpoint）求解器执行 16 步。在 CUDA 和 ROCm 上，DiT 可以使用已安装的 causal-conv1d 和 flash-linear-attention 内核。`pytorch` 可选依赖组会安装 flash-linear-attention；缺少它时，Transformers 会用 PyTorch 运行门控 delta 规则，在 RTX 3080 上处理一个 768 帧窗口的耗时会从 1.35 s 增至 2.1 s。DiT 的 `generate` 指标通过 `gdn_backend` 和 `conv_backend` 标明实际使用的内核。LM 环境需要支持 Model Runner V2 logits 处理器 API 的 vLLM。参考 ROCm 构建为 `0.34.0rc1.dev1108+gf8b29fab4`。DSpark 需要支持其推测解码方法的构建。传入 `--drafter`，即可在 vLLM 中使用草稿模型。

```sh
python -m acemusic.generate \
  --backend pytorch --lm-backend vllm \
  --models "$MODELS" \
  --ar-python "$VLLM_PYTHON" --audio-python "$TORCH_PYTHON" \
  --caption "$CAPTION" --lyrics "$LYRICS" --abc --out runs
```

协调器在所有平台上都使用 NumPy 和 SciPy。每个已完成的会话都会将解码器输出的原始 48 kHz 立体声音频保存到 `audio.f32`。CLI 导出和工作台下载会先按 BS.1770 综合响度施加统一增益，以 −16 LUFS 为目标，再进行 4× 过采样软削波（拐点 −2 dB，阈值 −0.01 dB），最后写出 24 位立体声 WAV。削波器可能略微改变最终响度。实时播放直接传输解码器输出的原始浮点采样。打开或重播已完成的版本时，整条音轨使用同一个增益。CLI 默认采用流式生成。添加 `--whole-song`，可在最后一个音乐 token 生成后一次性渲染。省略 `--seed` 会生成新的歌曲随机种子。两个工作进程共用 GPU 时，vLLM 的 KV 缓存和显存占比会按显卡容量设置：10 GB 显卡为 512 MiB 和 0.3，超过 22 GB 时为 4 GiB 和 0.6。可用 `--kv-cache-memory-bytes` 和 `--gpu-memory-utilization` 调整。

循环深度在语言模型启动时确定。将 `ACEMUSIC_LOOP_DEPTH` 设为 `1`、`2`（默认）或 `3`。每一遍经过核心层 8–15 时共用权重，但各自拥有独立缓存。模型支持全部三种深度，其 `loop/config.json` 指定每次经过核心层时使用正交注入。

MLX 和 PyTorch 工作进程读取同一份循环配置。通过 `src/cpp/convert/convert_lm.py` 转换的新 GGUF 会预留三遍的槽位，同一个文件可按请求运行相应遍数。启动时，它会检查 GGUF 与所选检查点的注入配置是否一致。DSpark 草稿模型通过 `target_layer_ids_by_depth` 声明各深度对应的特征索引。MLX 和 vLLM 在打开草稿模型时选择相应索引，所有深度共用同一组权重文件。打过补丁的 GGUF 转换器会将这三组索引写入草稿模型 GGUF，C++ 工作进程在加载时选择其中一组。没有匹配的草稿模型时，这三个后端都只使用目标模型采样。

服务工作进程加载 BF16 权重，分别处理两个提示词。在深度 1、2、3 下，贪婪解码产生的全部 48 个 token 及其对数概率均一致。对于第一个提示词，三个深度分别对应的 24、32、40 个逻辑层，其预填充激活也全部一致。

MLX 和 C++ 运行时检查使用已安装的发布版 LM 作为短生成测试样例，并在三种深度下均启用正交注入。MLX 覆盖了批大小为一和二时的构思、乐谱、音乐阶段。C++ 检查在全部三种深度下加载同一个转换后的 GGUF。这些冒烟检查用于验证推理机制。

在 Apple 芯片上，LM 和音频后端默认均为 MLX。要在 Metal 上运行 PyTorch 音频模型，请传入 `--backend pytorch --audio-device mps --lm-backend mlx`；也可在模型目录中放置兼容的 `drafter/`。每个工作进程可以使用各自的 Python 环境。在 Linux 上，无论使用 CUDA 还是 ROCm，PyTorch 的设备名均为 `cuda`。

在摩尔线程 GPU 上，安装对应的 PyTorch MUSA 构建、配套的 `torch_musa`、MATE（`mate` / `mate-mubin`）以及 vLLM 的 MUSA 构建后，可直接使用同样的命令。`acemusic/host/accelerator.py` 会在每个工作进程中于第一次 `import torch` 之前导入 `torch_musa`（以及已安装时的 `torchada`）；在未安装 `torchada` 的环境中，`select_device()` 和 `gpu_api("musa")` 会直接回退到原生 `torch.musa`。在 `musa` 设备上，`worker.py` 默认加载 `acemusic/backend/pytorch/musa/`（`MusaFlashDiT` 使用 MATE `gdn_prefill`/`norm`、muDNN FP8 MLP 和融合 Triton 算子，`MusaFlashAudioDecoder` 使用 NHWC 立体声卷积、多相上采样与 GEMM iRFFT + Triton OLA；设置 `ACEMUSIC_MUSA_AUDIO_OPT=0` 可退回原版 PyTorch 模块，`ACEMUSIC_DIT_FP8=none` 可让 DiT MLP 保持纯 BF16）。`lm_plugin.py` 中的 `allow_musa_quantization` 会将 vLLM 的 compressed-tensors 能力门槛降至 MUSA 上报的架构号（MTT S5000 上为 31），覆盖 FP8/INT8 以及在具备原生 `MusaMP31W4A16LinearKernel` 或 `TritonW4A16LinearKernel` 时的 W4A16；若 vLLM 构建支持分阶段词表切片（`MooreThreads/vLLM-MT` `v0.32.0_opt`），LM 工作进程还会启用分阶段词表掩码与 `VLLM_DSPARK_VOCAB_SLICES`。TorchInductor 在 MUSA 上默认关闭，除非设置 `ACEMUSIC_COMPILE=1`。服务在这张卡上默认使用 `drafter/` 中发布的 DSpark 草稿模型，`--drafter DIR` 可指定其他草稿模型。

在 MTT S5000（80 GB、`MooreThreads/vLLM-MT` `v0.32.0_opt`、同卡运行 PyTorch 音频，4 首 `suite-v3` 流式实测，使用官方发布的 `drafter/`、`ab3` 15 步）上：官方 `lm-int4`（1.96 GiB 权重）首段音频 **5.8 ± 0.9 s**（去乐谱 3.0 s）、**RTF 0.104 ± 0.004**（去乐谱 0.090）、音乐吞吐 **293 token/s**（`midpoint` 16 步为 5.9 s、RTF 0.119、256 token/s）；官方 `lm-fp8`（2.49 GiB）首段音频 **5.9 ± 0.7 s**（去乐谱 2.9 s）、**RTF 0.111 ± 0.004**（去乐谱 0.095）、**276 token/s**；官方 `lm` BF16（3.95 GiB）首段音频 **6.0 ± 0.4 s**（去乐谱 3.2 s）、**RTF 0.118 ± 0.006**（去乐谱 0.103）、**255 token/s**。使用 `src/tools/dev/check_pytorch_audio.py`（256 帧夹具）与 MTT S5000 上原版 PyTorch（`ACEMUSIC_MUSA_AUDIO_OPT=0`）做参考 SNR 校验：`MusaFlashDiT` 在 `ACEMUSIC_DIT_FP8=none` 下达到 **41.20 dB**（`ab3`）/ **42.49 dB**（`midpoint`），在默认 `ACEMUSIC_DIT_FP8=mlp_only` 下达到 **31.11 dB**（`ab3`）/ **32.06 dB**（`midpoint`）；`MusaFlashAudioDecoder` 对比原版 FP16 为 **42.95 dB**（对比 FP32 为 **36.71 dB**）。若缺少原生 MP31 W4A16 内核，`lm-int4` 会回退至 `TritonW4A16LinearKernel`（约 56 token/s）。

<a id="several-songs-at-once"></a>

### 同时生成多首歌曲

请求 `concurrency` 为 2–4 且采样设置相同的歌曲，会作为一组运行。vLLM 工作进程报告的 `max_batch` 为 4，即它的 `max_num_seqs`：组内每首歌曲在各自线程中运行阶段协议，将请求提交给同一个 AsyncLLM。AsyncLLM 的事件循环在独立线程上运行，vLLM 调度器会一起解码当前正在处理的请求，无论它们处于哪个阶段。随机种子、采样参数及 logits 处理器设置（窗口惩罚、ABC 词表限制）均按请求独立保留。取消操作只中止对应请求，低显存暂停则对整组统一暂停引擎。`ACEMUSIC_SPLIT_VOCAB=1` 会限制为一次生成一首，因为它的嵌入表会随最后接纳的请求所在阶段而变化。

多首歌曲一起生成能提高吞吐量，但第一首会更晚完成，因为几首歌曲一直共用 GPU 到结束。`concurrency` 为 1 时，相同随机种子每次都会生成相同歌曲。组内生成则无法保证，两组生成的结果也可能不同：每个请求的随机种子固定了随机抽样，但四请求批次的 logits 与单请求结果在 BF16 的最低几位上存在差异。一旦概率接近的 token 被抽成不同结果，歌曲便会产生分歧。

<a id="portable-transformers-baseline"></a>

## 可移植的 Transformers 基线

`pytorch/lm_transformers.py` 使用原版 Transformers 运行同一份发布版检查点。它为没有 vLLM 或 MLX 的平台提供基线，支持 CUDA、ROCm、Metal 或 CPU。用 `--lm-backend transformers` 选择此后端，用 `--lm-device` 选择设备（默认依次尝试 `cuda`、`mps`、`cpu`）。它通过 `--target` 接收 BF16 检查点；`--bits`、`--drafter` 和 `--kv-cache-memory-bytes` 不适用。

```sh
python -m acemusic.generate --backend pytorch --lm-backend transformers \
  --models "$MODELS" --caption "$CAPTION" --abc --out runs
```

运行时根据检查点的文本配置构建 `Qwen3_5ForCausalLM`，将 24 个物理层展开为循环的逻辑层序列（`8, 8-15 twice, 16-23`），并像 `flash_loop.py` 一样，在每次进入核心层时应用学习到的注入。Transformers 与运行其他模型时一样，自行按设备选择注意力后端，不固定使用某个内核。解码通过 Transformers 缓存逐 token 进行，使用发布版的窗口惩罚、top-k、top-p 采样方案和相同的阶段词表限制，使文本与音乐 token 的生成方式与其他运行时保持一致。它不使用推测解码草稿模型，也不支持批处理，用于验证正确性和可移植性，不以速度为基准。

<a id="the-captured-graph-runtime---lm-backend-nanovllm"></a>

## 图捕获运行时（`--lm-backend nanovllm`）

`pytorch/lm_nanovllm.py` 通过 `pytorch/nanovllm/` 中手写的 Qwen3.5 主干运行同一份检查点。它面向使用 ROCm 的 AMD 平台：Windows 上没有可用的 vLLM 构建，MLX 也无法运行。它实现了可移植基线不具备的能力：整个解码步是**一个捕获的 HIP 图**。32 次层计算、8 个全注意力层、24 个门控 delta 规则层、循环注入及输出头，均通过一次启动重放。

在 Windows 上，未指定 `--lm-backend` 时，它就是 AMD GPU 使用的语言模型运行时。服务传入 `--backend pytorch --lm-backend nanovllm`，因此只需发布版权重、PyTorch 和 Triton 即可启动，无需构建 C++ 程序的 HIP 版本，也无需转换 GGUF。在 Linux 的同类硬件上默认运行 ROCm 版 vLLM，也仍可使用 `--lm-backend nanovllm`。

```sh
python -m acemusic.generate --backend pytorch --lm-backend nanovllm \
  --models "$MODELS" --caption "$CAPTION" --abc --out runs
```

该运行时只需 ROCm 版 PyTorch、Triton 和发布版检查点，无需仓库中的其他依赖。`acemusic setup` 无法为它准备环境：托管环境面向 NVIDIA CUDA（Windows 上使用 CPython 3.13），因此安装程序遇到 AMD 显卡时会停止，提示使用 `ACEMUSIC_PYTHON`，避免安装数 GB 无法使用的内容。Windows 路径验证时使用的组合为：`torch 2.14.0+rocm10.1.0`、同一 ROCm 版本的 `torchvision`/`torchaudio`、`rocm-sdk-*` 10.1.0 wheel 包、CPython 3.14 x64 和 `triton-windows 3.9.0.post30`。DiT 还需要 `flash-linear-attention`（`pytorch` 可选依赖组），安装 `causal_conv1d` 后也会使用它（`src/tools/install_causal_conv1d_rocm_win.py` 会基于环境中的 ROCm SDK 构建）。README.md 中有相应命令。仅支持 CPU 或 CUDA 的 PyTorch 会在首次解码时因找不到设备而失败，因此生成歌曲前请先检查解释器：`python -c "import torch; print(torch.version.hip, torch.cuda.get_device_name(0))"`。

它支持 `--target`、`--lm-device` 和 `--bits`；`--drafter` 和 `--kv-cache-memory-bytes` 不适用。LLM Compressor 写出的 compressed-tensors 检查点（`pack-quantized` W4A16 或 W8A16）会按写入时的位宽运行，因此只需 `--target`。如果指定了不同的 `--bits`，程序会拒绝运行并报错。对于 bfloat16 检查点，`--bits` 选择运行时打包位宽：4（默认）速度最快、体积最小；8 的舍入结果更接近 bfloat16，但速度慢三分之一；16 保留 bfloat16。

实现中需要保证的行为及其原因如下：

* **必须手动启用 AOTriton。** 对于默认列表之外的架构，PyTorch 的 ROCm flash 路径只有在 `TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL=1` 时才接受。否则预填充会静默使用 math 内核。工作进程在首次 CUDA 调用前设置该变量，并在启动时探测一次内核，日志会标明预填充实际采用的路径。
* **预填充可以使用融合注意力，解码不行。** Flash attention 不接受非空的 `attn_mask`，而缓存需要掩码或长度精确的切片，捕获图无法使用后者。因此解码采用 Triton 内核，从设备内存读取实时序列长度，并执行 `while start < ctx` 循环。实测在 1 到 8 192 的所有长度下，该内核都能正确捕获和重放，与 float32 参考结果的余弦相似度为 0.999999。因此整首歌曲可共用一个图，无需按长度分桶。
* **每次层计算都要有独立的 KV 缓存。** 重复经过的核心层共用权重，但不共用键和值。共用缓存槽位在预填充时看似正确，因为每一遍都会先重写整个范围，再读取；随后的每个解码步都会出错。
* **循环状态保持 float32**，与检查点的 `mamba_ssm_dtype` 一致。解码时，门控 delta 规则也按 float32 逐 token 计算，不使用 `fla` 的融合 bfloat16 内核。融合内核快 2 %，但在 29 个 token 上，与 float32 单步结果的余弦相似度为 0.9992，误差会经过 32 次层计算不断累积。此处以 `transformers` 自身的循环计算为参考，保持一致。
* **在该阶段实际预填充之后捕获图**，因为图也会推进循环状态和卷积状态。用于事后恢复的快照，必须在预热流启动前完成同步；否则恢复的会是预热留下的状态，后续所有 token 都会在错误位置解码。捕获发生异常时，会回退到即时执行解码，并输出包含异常名称的警告。一次会话的所有阶段共用一个图：它从自身缓冲区中的缓存解码一行，新阶段只需在重放前执行预填充。重复捕获只会让每个阶段多耗费四分之一秒。
* **共用同一激活的投影合并执行。** 四个 delta 规则投影、查询／键／值三个投影，以及 gate/up 两个投影，都读取同一行归一化结果。因此 `combine()` 将它们的行拼接起来，各层再拆分输出。行及其顺序完全相同，logits 不变，打包层数从 186 减至 96。
* **解码时将权重打包为 8 位或 4 位**（`nanovllm/quant.py`），默认为四位。批大小为一时，每个 token 步中的各投影都是一次 GEMV，瓶颈是每步读取的字节数。打包将每 token 的读取量从 3.63 GiB 降至 4 位的 0.64 GiB，或 8 位的 1.28 GiB。预填充仍将权重反量化到一个共享临时缓冲区，再运行 `F.linear`，因为预填充需要对多行做乘法，相比 FFN，重复反量化的耗时微乎其微。输出头保留原有行：`set_vocabulary` 只计算该阶段音乐 id 的分数，读取量为 134 MiB，完整输出头则为 1.07 GiB，因此将它打包只能带来 4 % 的收益。
* **直接读取标准 compressed-tensors 检查点，无需重新量化。** `quant.py` 读取 LLM Compressor 写出的 `weight_packed`/`weight_scale` 张量，用 `compressed_tensors` 自带的辅助函数（与 vLLM 的 WNA16 方案使用的函数相同）解包，只重新排列四位半字节的打包顺序，让每组可以连续读取。组大小和可选零点取自文件；按行量化的 int8 文件继续使用更快的不分组内核。遇到此运行时不支持的格式——激活量化（W8A8）、FP8、act-order `weight_g_idx`——会报出模块名称并拒绝运行，不会在用户不知情的情况下进行反量化。`src/tools/compress_lm.py` 用 LLM Compressor 自带的方案写出这些检查点。
* **预填充在矩阵乘法内部反量化。** 行数不超过 `ACEMUSIC_NANOVLLM_GEMM_MAX_ROWS`（512）时，`quant._gemm_int8`/`_gemm_int4` 将权重分块解包到寄存器，并直接在其中做乘法。每个权重字节只读取一次，不写回临时缓冲区。在 INT8 检查点上，219 个 token 的预填充矩阵计算从 214 ms 降至 90 ms（2.4×）；INT4 从 387 ms 降至 110 ms（3.5×），消除了打包权重预填充慢于 bfloat16 的性能退化。超过阈值后，临时缓冲区配合 rocBLAS 更快，该层也会报告这一选择。实测交叉点约为 600 行。
* **W8A8 只在有收益时使用整数乘法。** 激活为 int8 的检查点（`int-quantized`，即 LLM Compressor 的 W8A8），在单行解码时仍使用仅量化权重的 GEMV。这一步受权重读取量限制，量化一行激活只会多一次启动，无法减少数据传输。多行计算时，则按 token 量化激活，将两个 int8 操作数交给 `tl.dot`，用 int32 累加器累加。在这张显卡上，相比先反量化再做 bfloat16 点积，该内核在 8 行时快 2.8×，219 行时快 2.1×。因此，1 024 个 token 的预填充耗时为 150 ms，W8A16 为 211 ms；解码速度保持一致（78.5 对 78.0 tok/s）。代价是精度：8 位激活使 logits 与 bfloat16 的余弦相似度降至 0.981–0.998，仅量化权重的 int8 则为 0.9992–0.9998；探测的六行中有一行的 argmax 发生变化。`src/tools/quantize_lm.py --w8a8` 用 RTN 写出此格式；`src/tools/compress_lm.py --scheme W8A8` 写出 SmoothQuant + GPTQ 版本，有校准数据时优先使用后者。
* **合并后的 MLP 投影，其激活计算只启动一次。** `layers.silu_mul` 按每行步长，直接读取合并投影中的 gate 和 up 两半，避免复制预填充时拆分出的视图。它在乘法前将激活舍入为 bfloat16，与 Transformers 两步计算链的顺序相同；输出与 `F.silu(gate) * up` 逐位一致。
* **四位内核在宽分块内部逐组归约。** 每组 64 列占 32 字节。此前逐组读取会产生无法合并的 32 字节内存片段，内核只有 70 GB/s，仅为八位内核的一半。现在将组内前半部分列放在低半字节，后半部分放在高半字节，使一行中的 1 024 列分块可连续读取，再对各组的部分和应用缩放系数。这使四位解码速度从 60 升至 82 tok/s。
* **门控 delta 规则的解码步只启动两次内核。** `_torch_recurrent` 的精度正确——`fla` 的 bf16 内核与 float32 单步结果的余弦相似度为 0.9992——但它会对 24 次层计算中每次的 1 MiB float32 状态反复生成中间张量，约十二遍：每 token 的 15.6 ms 中占了 2.48 ms，后续门控归一化又占 0.21 ms。`gdn._gdn_decode_kernel` 保持相同的 float32 运算，包括带 `1e-6` 的 Q/K L2 归一化、`beta` 和 `-exp(A_log) * softplus(a + dt_bias)`。每个程序实例负责一个头的 8 个值列，状态只读写一次；`_gated_norm_kernel` 则按参考实现的舍入方式计算 `weight * rms(y) * silu(z)`。这两个内核将约 750 个图节点减至 48 个，使这 24 次层计算的耗时从 2.69 降至 0.84 ms，主干图从每 token 15.6 降至 12.0 ms。相同输入下，单步结果与 Torch 计算链逐位一致（`src/tests/test_lm_nanovllm.py`、`FusedDeltaRule`）。
* **采样器必须避免同步，也要避免每 token 的小量总线传输。** 在 Python 中统计惩罚窗口，再把 `(row, factor)` 对传给设备，在此处每 token 的 19 ms 中占约 0.9 ms，几乎占据采样器的大部分时间。原因是这套环境中，两次小型主机到设备复制，每次都需 0.3 ms。因此，窗口改为保存在设备缓冲区中，每生成一个 token，由当前阶段追加一个元素。`lm_nanovllm._penalty_kernel` 通过一次启动应用惩罚：每个窗口条目对应一个程序实例，只有前面没有条目引用同一行时才写入该行；`penalty ** count` 从预先以双精度一次舍入的表中读取。其运算与参考计数方法逐位一致。在 32 770 行词表上，每 token 耗时从 3.31 降至 1.15 ms；在完整的 280 845 行词表上，从 4.23 降至 1.28 ms。`truncate` 通过一次稳定排序和累加和构建保留掩码，无需往返主机；选中的行会在报告结果的同一次回读中转换为 token id。
* **DSpark 已实现且结果精确，目前处于关闭状态。** `nanovllm/dspark.py` 加载草稿模型：五个注意力层读取特征缓存，特征由目标模型的第 1、8、15、22、29 层投影而来，另带发布版的 Markov 头。`nanovllm/speculative.py` 执行一轮推测：生成一块草稿，一次前向计算验证，保留与目标模型一致的前缀。贪婪模式提交的 token 与逐 token 解码完全一致，可选测试 `ACEMUSIC_TEST_WEIGHTS=1 python -m unittest tests.test_lm_nanovllm.Speculation` 会检查 8 个 token；采样模式使用标准拒绝检验，因此推测轮次不会改变歌曲内容。目前的障碍是这张显卡上验证前向计算的成本：delta 规则层的状态每次只能前进一个位置，九行块就需要九倍计算，耗时 150 ms，单次图捕获解码为 21 ms。实测接受三个 token 的一轮耗时 320 ms，速度只有普通解码（46 tok/s）的 0.2×。要取得收益，需要像 `mlx/lm.py` 和 C++ 后端那样，为门控 delta 规则编写融合的块计算内核；在此之前，运行时仍逐 token 解码。

以下数据在 RX 9060 XT 上测得（gfx1200、16 GiB、PyTorch 2.14 + ROCm 10.1），使用 219 个 token 的提示词、贪婪解码、音乐阶段词表（计算 32 770 行的分数）：

| 运行时 | 权重 | 解码 | 每 token 读取的权重 |
| --- | --- | ---: | ---: |
| `--lm-backend transformers` | bf16 | 15.3 tok/s | 3.63 GiB |
| `--lm-backend nanovllm`（`ACEMUSIC_NANOVLLM_EAGER=1`） | bf16 | 17.7 tok/s | 3.63 GiB |
| `--lm-backend nanovllm`（图） | bf16 | 34.3 tok/s | 3.63 GiB |
| `--bits 4`，默认 | int4 | 76–82 tok/s | 0.64 GiB |
| `--bits 8` | int8 | 63 tok/s | 1.28 GiB |

最后两行及其上方各行，是在同一张显卡的不同测试会话中测得的。显卡频率和温度状态会使绝对速度变化最多三分之一。在同一次会话中连续测量，使用音乐输出头、贪婪解码并逐 token 回读 argmax 时，融合门控 delta 规则使四位解码提速 1.26×（68.6 对设置 `ACEMUSIC_NANOVLLM_GDN_FUSED=0` 时的 54.6 tok/s）。消除原先额外的逐元素计算后，四位与八位的差距缩小至 1.09×（68.6 对 62.9）。

四位速度最快、体积最小，因此设为默认值；精度损失体现在 logits 上，不体现在歌曲中，详见下方精度说明。

相比 bfloat16，8 位打包带来 1.9× 加速，4 位带来 2.3× 加速。预填充 logits 与 bfloat16 运行时的余弦相似度，8 位为 0.9998（top-10 不变，argmax 相同），4 位为 0.992（top-10 的 10 个结果中有 6–8 个相同，三个提示词的 argmax 均相同）。八位将每个权重舍入到该行最大绝对值的 1/127，四位则舍入到所在组最大绝对值的 1/7。循环核心对每个 token 都会将相同的 16 层运行两次，四位误差会在第二遍时继续放大。8 位解码步的 78 % 耗时用于读取权重。其余部分中，24 次门控 delta 规则层计算现在占 0.84 ms（含状态更新和门控归一化），投影间的逐元素计算约占 0.7 ms；解码注意力在 260 个 token 的上下文中占 0.26 ms，2 048 个 token 时则为 2.3 ms。此时 `_decode_kernel` 每个查询头只运行一个程序实例，没有沿缓存拆分，带宽仅为 15 GB/s。接下来需要优化的是这一部分，权重内核可以暂缓。

<a id="device-memory-and-why-four-bits-must-not-cost-more-than-eight"></a>

### 设备内存，以及四位占用为何不应高于八位

运行时在加载发布版权重的同时进行打包。逐组搜索缩放系数时，每次需要复制一个投影为 float32。这份副本必须随调用结束而释放。此前它会留在模块上，与打包字节并存：此检查点的 float32 分块占 5.0 GiB，四位权重另占 0.74 GiB，使四位模型常驻设备内存达到 **7.7 GiB**，为八位模型的三倍，加载峰值达到 10.0 GiB。加上常驻的 DiT 和音频解码器，16 GiB 显卡无法容纳，驱动会将数据溢出到系统内存，音乐阶段的速度从每秒 50 个 token 降至 25 个。现在 `narrow()` 将分块限制在局部作用域中，四位模型的常驻占用降至 2 507 MiB。

在这张显卡上，相同权重位宽下，两种语言模型运行时的占用差距现已缩小到 11 % 以内：

| 4 位部署 | 设备上的权重 | KV 缓存 | 状态 | 缓冲区 | 常驻占用 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `--lm-backend nanovllm`（`--bits 4`） | 1 836 MiB（738 打包权重 + 1 097 bf16 嵌入） | 384 | 25 | 100–260 | **2 507 MiB** |
| `--lm-backend cpp`（llama.cpp `Q4_K_M`） | 1 261 MiB（+650 MiB 主机映射） | 384 | 26 | 589 | **2 259 MiB** |

加载运行时的峰值为 5.7 GiB，因为逐块打包期间，bfloat16 检查点仍在显卡上。先在主机端打包即可消除这一峰值。这也是启动时先加载语言模型、再开始渲染的原因。

llama.cpp 的优势是将 token 嵌入表留在主机端（`CPU_Mapped`）并量化。本运行时将其以 bfloat16 保存在显卡上，因为音乐阶段每生成一个 token 都需要计算其中若干行的分数。量化该表还可减少 1.1 GiB，占用较大的剩余部分只有这一项。

一首歌曲、一条命令行，音频工作进程（DiT 和解码器）常驻，采用流式生成，测量一首 200 个 token 的纯音乐在音乐阶段的速度：

| 运行时 | 4 位 | 8 位 |
| --- | ---: | ---: |
| `--lm-backend nanovllm` | **46.6 tok/s** | 39.9 tok/s |
| `--lm-backend cpp`（llama.cpp） | 39.4 tok/s | — |

因此，当语言模型和音频模型共用显卡时，四位图捕获运行时的速度是同位宽 llama.cpp 的 1.2×，也是自身八位模式的 1.17×。所有配置的构思阶段均为 30–33 tok/s：这一阶段只有少量 token，速度主要取决于首 token 延迟。

同一张显卡、相同命令行，使用 `--staged`，生成 6 秒歌曲，音乐阶段共 150 个 token，连续测量两种运行时：

| 运行时 | 4 位 | 8 位 |
| --- | ---: | ---: |
| `--lm-backend cpp`（llama.cpp，Q4_K_M / Q8_0） | 3.3–3.4 s | 3.4–3.5 s |
| `--lm-backend nanovllm` | **2.5 s** | **2.8 s** |

按各文件写入时的位宽比较，四位为 llama.cpp 的 1.3×，八位为其 1.2×。整体结果会随显卡温度变化：llama.cpp 的四位阶段曾测得 2.8 s，一小时后变为 3.3 s。因此，只应引用连续测试的对比结果。

现在以 compressed-tensors 检查点作为部署格式：`src/tools/quantize_lm.py` 和 `src/tools/compress_lm.py` 写出 `pack-quantized` 文件，运行时直接加载，无需重新量化。在同一个进程中、两个模型常驻、前缀和音乐阶段词表相同的条件下，交替测量两种方式，各进行三轮 100 个 token 的生成，取中位数：

| 权重 | 运行时打包 | compressed-tensors |
| --- | ---: | ---: |
| INT8，按行量化对比 128 大小的分组 | 50.0 tok/s | 49.2 tok/s |
| INT4，对称 G64 对比非对称 G128 | 103.8 tok/s | 109.2 tok/s |

各组差异均在测量波动范围内，带零点的四位文件甚至略快。因此可以根据精度和可移植性选择检查点，无需按速度选择。不同测试会话之间，绝对数值会随显卡频率状态变化；此处只引用同一进程内的对比。

剩余性能空间主要取决于数据读取量。按这张显卡逐层启动的模式，直接读取打包权重可达 168 GB/s；按一个连续张量读取可达 212 GB/s。八位内核为 155 GB/s，与相同 96 次启动所能达到的读取带宽相差不到 8 %。剩余主要问题是投影间约两百个逐元素内核、四位量化误差，以及耗时 0.76 ms 的输出头。尚未实现批处理（`max_batch` 为一），也未实现任何带误差补偿的 4 位方案（GPTQ 或 AWQ）；后者可使四位达到与八位相当的精度。

有两个用于定位问题的开关，正常使用时均关闭：

* `ACEMUSIC_NANOVLLM_EAGER=1` 不使用图，直接解码。
* `ACEMUSIC_NANOVLLM_DECODE_ATTN=sdpa` 将 Triton 解码内核替换为覆盖整个缓存、带掩码的 SDPA。它更慢，每个图也只能使用一个固定的填充长度，仅用于区分 Triton 故障与模型故障。

未指定 `--bits` 时，`ACEMUSIC_NANOVLLM_BITS`（4、8、16）用于设置位宽。`ACEMUSIC_NANOVLLM_GROUP`、`_BLOCK`、`_CHUNK`、`_WARPS`、`_STAGES` 和 `_STREAM` 控制内核分块形状与加载提示。随程序提供的值是本机实测最快的配置，流水线和缓存提示的影响则在测量波动范围内。门控 delta 规则的解码步还可单独配置：`ACEMUSIC_NANOVLLM_GDN_FUSED=0` 恢复 Torch 计算链，用于同一首歌的 A/B 比较；`_GDN_BV`（8）和 `_GDN_WARPS`（1）分别设置该内核每个程序实例处理的值列数和 warp 数。在本机测量的 4/8/16/32 列与 1/2/4/8 warp 组合中，8 和 1 最快。

这套环境中的大规模 `index_select` 调用也不安全。从 280 845 行嵌入表中收集 32 770 行时，进程会挂起，CPU 空转且不报错；收集 64 行则能返回。因此阶段词表改为对连续 id 区间切片来构建，完全无需收集操作。

<a id="triton-diagnostics"></a>

## Triton 诊断

PyTorch 语言模型通过 Triton 执行门控 delta 规则、短卷积和注意力。设置 `ACEMUSIC_TRITON_DEBUG=1` 后，工作进程会打印 Triton 的自动调优结果：每个内核一组，列出所有测时配置及最终选中的最佳配置。该开关还会设置 `FLA_CACHE_MODE=disabled`，否则 flash-linear-attention 会直接恢复该 GPU 已调优的配置，不再进行测量。

Triton 也会将最佳配置缓存在 `TRITON_CACHE_DIR`，因此第二次运行不会打印任何内容。将该变量指向空目录，即可再次查看自动调优过程：

```sh
ACEMUSIC_TRITON_DEBUG=1 TRITON_CACHE_DIR=/tmp/triton-cache \
  python -m acemusic.generate --backend pytorch --lm-backend transformers \
  --caption "Instrumental piano trio" --out runs
```

`ACEMUSIC_TRITON_COMPILE=1` 会额外设置 `TRITON_ALWAYS_COMPILE=1`，在原位置重新编译每个内核，无需临时缓存。`ACEMUSIC_TRITON_DUMP=DIR` 会额外设置 `TRITON_KERNEL_DUMP=1` 和 `TRITON_DUMP_DIR=DIR`，写出各内核的 TTIR、TTGIR、LLIR 和 GPU 二进制文件。输出写入工作进程的 stderr，会显示在终端和会话的 `logs/lm.log` 中，不会进入 JSON 协议流。冷缓存会使最初几个 token 很慢：首次编译并自动调优全部内核可能需要约两分钟。

<a id="native-windows-and-10-gb-gpus"></a>

## 原生 Windows 和 10 GB GPU

安装 Windows 版 vLLM 后，同一条生成命令也能在原生 Windows 上运行。已在 RTX 3080 上使用 vLLM 0.33.0 和 PyTorch 2.14.0+cu130 验证。协调器与工作进程之间的 JSON 管道在所有平台上都使用 UTF-8：每个工作进程均以 Python 的 UTF-8 模式启动，因此构思中即使含有系统代码页（gbk、cp1252、cp1251）不支持的字符，也能原样读写。所用构建不含 FlashInfer 时，请设置 `VLLM_USE_FLASHINFER_SAMPLER=0`。使用 uv 时，`uv sync --extra vllm` 会从 `pyproject.toml` 指定的源，为 Python 3.13 安装该环境：Windows vLLM wheel 包、与其链接的 PyTorch 构建，以及 tornado（pyzmq 在 Windows proactor 事件循环下需要它）。在 Linux 上，同一个可选依赖组会安装 PyPI 上的官方 vLLM wheel 包。在 Windows 上，DiT 通过 NumPy 映射 `weights.safetensors`，因为 safetensors 的 PyTorch 加载器在该平台处理超过 4 GiB 的文件时会失败。

如果 Windows 拒绝较长的 vLLM 缓存文件名，但同一文件夹能接受较短的文件名，Flash 工作进程会为该进程关闭 vLLM AOT，保留普通的 `torch.compile`。把 `VLLM_CACHE_ROOT` 设为较短的可写路径也可能有帮助。显式设置的 `VLLM_USE_AOT_COMPILE` 优先。如果 EngineCore 仍然退出，请在反馈中附上“EngineCore failed to start”之后的错误堆栈。

语言模型、DiT 和音频解码器无法同时放入 GPU 时，设置 `ACEMUSIC_LOW_VRAM=1`。此时 GPU 上一次只放一个音频模型：编码条件时放文本编码器，窗口去噪时放 DiT，解码窗口时放音频解码器。DiT 和解码器以锁页副本的形式留在主机内存中，因此返回 GPU 只需上传一次（DiT 约需 0.2 s）；音频工作进程的显存分配上限由 `ACEMUSIC_AUDIO_VRAM_GIB` 指定（默认 4）。文本编码器直接以 safetensors 文件映射的形式等待，嵌入表留在主机内存，只上传提示词用到的行。在一台 16 GB 机器上，加载语言模型时（在 WSL 中），这些编码器的匿名副本（2.8 GiB）被写入页面文件；条件编码共耗时 6.3 s，其中读回副本占 4.3 s。如果工作进程启动时的空闲内存足以锁页所有等待中的模型（约 13 GB），编码器也会以锁页方式等待，新文本的编码会更快；内存不足时，编码器仍留在文件映射中。`ACEMUSIC_PINNED_RAM_GIB` 可替代这一估算，`ACEMUSIC_PIN_ENCODERS=0` 可关闭此功能。会话开始时，协调器会请求音频工作进程将其调入内存（`{"prefetch_condition": true}`），与构思阶段并行进行。在该显存上限下，解码器输出的 PCM 与默认路径无法逐位一致。两个工作进程及 GPU 上其他所有内容的占用总和，应低于物理显存容量：一旦 Windows 将分配的数据移至共享内存，两个工作进程都会慢一个数量级。

文本编码器默认以 4 位存储。无论是否开启低显存模式，其嵌入表始终留在主机内存：每张表占 485 MiB，一首歌只查询数百行。量化会将每个编码器分支中、形状可被 64 个值的块整除的所有 Linear 层（共 150 层），替换为 bitsandbytes 仅量化权重的 nf4，使单个分支从 950 降至 239 MiB。`ACEMUSIC_ENCODER_BITS=8` 则量化 150 层中的 126 层，保留 `mlp.down_proj` 为 bfloat16，单个分支占 560 MiB。原因是 bitsandbytes 的 int8 路径还会量化*激活值*：对于一段 617 个 token 的歌词，该层中间乘积的逐行最大绝对值达到 22 400，其他投影均低于 73。此时 GEMM 会在 628 行中的 610 行返回 NaN，且不会报错，因此 `dit.py` 会检查编码后的条件，遇到此情况便抛出异常，避免继续采样。nf4 完全不量化激活值（`gemm_4bit` 将权重反量化后以 bfloat16 做乘法），因此默认位宽没有这种故障，也能将 `down_proj` 与其他层一起量化。默认选择 4 位，既因为每个分支少占 321 MiB，也因为运行更稳健。`ACEMUSIC_ENCODER_BITS=0` 会将编码器保持为 bfloat16。在 RX 9060 XT 上，使用两个随附示例的实际提示词和歌词测量：单个分支的编码 token 与 bfloat16 的余弦相似度，4 位时平均为 0.970、最差为 0.848，8 位时分别为 0.997 / 0.973。最差情况均出现在提示词分支，歌词分支在两种位宽下均高于 0.9971。由于条件只通过交叉注意力输入，逐 token 的精度损失没有传递到音频：使用相同随机种子，4 位采样潜在表示的余弦相似度为 0.999854，8 位为 0.999975；生成的 752 帧中，最差帧分别为 0.9876 和 0.9981。配合主机端嵌入表，4 位时 DiT 加载占用 3330 MiB，768 帧窗口的峰值为 3630 MiB；嵌入表留在显卡且编码器为 bfloat16 时，两项分别为 5640 和 5051；8 位时则为 4001 和 4297。需要运行 `uv sync --extra encoder-quant` 安装 bitsandbytes；没有它时，编码器保持 bfloat16。

音频解码器在 CUDA 上默认以 float16 存储和运行网络，逆 STFT 保持 float32。`ACEMUSIC_DECODER_HALF=0` 会将网络保持为 float32。一个流式窗口解码八个块，在 4 GiB 上限下，float32 耗时 5.6 s，float16 为 1.8 s；单块的峰值显存从 3.7 降至 1.85 GiB。输出无法做到逐采样点一致：在一首 360 s 歌曲上，与 float32 输出相比为 54.6 dB，最差的 5 s 为 49 dB。尚未进行试听比较。

vLLM 语言模型默认使用 BF16，在计算能力（compute capability）低于 8.0 的 CUDA 设备上选用 float16。`ACEMUSIC_VLLM_DTYPE` 可覆盖这一选择。[Linux 上的 vLLM 0.34.0](https://github.com/vllm-project/vllm/blob/v0.34.0/docs/getting_started/installation/gpu.cuda.inc.md) 要求计算能力不低于 7.5，T4 和 RTX 20 系列等 Turing GPU 都满足。V100（7.0）即使使用 float16 也达不到这个下限。

目前只有 T4 有 float16 的运行报告：一位用户在 16 GB 的 T4 上用 646 s 生成了一首 309 s 的歌曲（[#32](https://github.com/ACE-Music/ACE-Music-V1-Flash/issues/32)）。float16 与 BF16 尚未做过数值比较，也未做过试听比较。

每个块都执行一次卷积解码器，将 128 帧潜在表示上采样为 4096 点立体声频谱。显存主要被最后几个阶段中两次翻倍的激活值占据。模型去除了那些只会被读取一次的副本：SnakeBeta 激活直接在原位置广播每个频点的参数，在同一个张量上原地完成整个 `x + sin(x·a)²/b` 计算链；卷积自行补零，无需先生成补零副本（`conv1` 和 7×7 输出头）；残差捷径先投影再重复；立体声的两个声道依次通过解码阶段。在 16 GiB 的 RX 9060 XT 上，以 float16 和 `torch.compile` 实测单块：8 帧时为 0.05 s 和 160 MiB，32 帧时为 0.14 s 和 354 MiB，64 帧时为 0.20 s 和 708 MiB，完整 128 帧时为 0.36 s 和 1.16 GiB。优化前，相同块耗时 1.67 s，占用 5.4 GiB。剩余主要占用为 MIOpen 给带步长的转置卷积选择的工作区（最后阶段的一次调用约 640 MiB），以及它产生的两个 2048 频点激活张量。若要减半，需要沿频率分块运行这些阶段。

在 RTX 3080 上，仅运行音频工作进程，以低显存模式重放一首 360 s 歌曲的音乐 token（18 个流式窗口）：

| 配置 | 渲染时间 | DiT | 解码器 | 其他 |
| --- | --- | --- | --- | --- |
| PyTorch 门控 delta 规则，可分页主机副本 | 158 s | 44 s | 98 s | 16 s |
| flash-linear-attention，锁页主机副本 | 124 s | 31 s | 90 s | 4 s |
| 同上，解码器使用默认的 float16 | 66 s | 31 s | 32 s | 4 s |

`ACEMUSIC_COMPILE=1` 会在 CUDA 上通过 `torch.compile` 运行 DiT 和音频解码器。音频解码器默认编译，DiT 需设置 `ACEMUSIC_COMPILE=1` 才编译；`ACEMUSIC_COMPILE=0` 会关闭两者的编译。DiT 窗口的 GPU 时间有 65% 用于矩阵乘法，解码器有 66% 用于卷积，这些运算已经使用调优过的内核。编译器会将其间的逐元素计算融合为 Triton 内核。在 RTX 3080 上使用 float16 解码器，实测一个 768 帧窗口：

| | 未编译 | `ACEMUSIC_COMPILE=1` |
| --- | --- | --- |
| 仅 DiT | 1.50 s | 1.25 s |
| 仅解码器 | 1.58 s | 1.10 s |
| DiT 后接解码器，在低显存模式下交替运行 | 2.2 s + 2.0 s | 1.9 s + 1.45 s |

- 首次使用时，会在服务预热期间编译各网络。缓存为空时，DiT 需 114 s，解码器需 106 s。后续启动读取 TorchInductor 缓存（113 MB；由 `TORCHINDUCTOR_CACHE_DIR` 指定，默认位于临时目录），分别需 27 s 和 5 s。
- DiT 只编译一次，即可覆盖所有序列长度，因此换用其他歌词、描述，或最后一个窗口变短，都不会重新编译。解码器按 128 帧块编译；更短的块直接以未编译方式运行，只有短于 5.12 s 的歌曲才会出现这种块。
- 低显存模式仍照常在 GPU 与主机内存间移动权重。编译后的网络每次调用时读取权重，不会重新编译。峰值显存不变。
- Windows 上无需 C++ 编译器：除非 Visual Studio 开发者 shell 或 `CC` 指定其他编译器，Triton 会使用自带的 C 编译器。
- 无法编译的网络会以未编译方式运行，并在 stderr 输出一行提示。
- 输出无法做到逐采样点一致：在一个测试窗口上，与未编译的 DiT 潜在表示相比为 41.9 dB，与未编译的 float16 解码器输出相比为 51.7 dB。尚未进行试听比较。

通过服务生成一首 90 s 歌曲（四个流式窗口、INT8 语言模型、低显存模式、float16 解码器、RTX 3080），每种设置各运行两次：

| | 未编译 | `ACEMUSIC_COMPILE=1` |
| --- | --- | --- |
| 语言模型生成期间的一个窗口：DiT + 解码器 | 4.6 s + 4.15 s | 4.1 s + 3.0 s |
| 语言模型结束后的最后一个窗口 | 1.5 s + 1.8 s | 1.4 s + 1.45 s |
| 首段音频 | 11.6 s，11.7 s | 11.6 s，13.2 s |
| 整曲完成 | 34.8 s，35.0 s | 32.5 s，34.5 s |

窗口渲染快了约五分之一，为较慢 GPU 保持渲染领先于播放提供了所需余量。整曲完成时间变化很小：这首歌主要受语言模型限制，它在共用 GPU 时，用 28 到 30 s 写出 2249 个音乐 token。

门控 delta 规则已经在 flash-linear-attention 的 Triton 内核中运行。Transformers 还会查找另外两个内核，但它们在此处带来的收益有限：当前由 PyTorch 替代执行的因果卷积占 DiT 窗口 GPU 时间的 6.4%，全注意力层连同自身矩阵乘法占 9%。

语言模型同时在同一 GPU 上生成时，每个阶段都会比单独运行更慢：使用 float16 解码器时，360 s 歌曲端到端耗时 230 s（INT8 语言模型；这些改动前为 311 s），其中约 76 s 用于工作进程启动。

在单个 GPU 上，两个工作进程的内核分时运行，因此生成音乐 token 期间渲染窗口，耗时约为单独运行的两倍。在原生 Windows 上，使用 RTX 5060 Laptop（8 GB）、FP8 语言模型、FP8 DSpark 草稿模型、`ACEMUSIC_LOW_VRAM=1`、`ACEMUSIC_AUDIO_VRAM_GIB=3.5` 和 `ACEMUSIC_DECODER_HALF=1` 时，一个 768 帧窗口在 DiT 中耗时 6.0–8.4 s，解码器约需 7 s。每隔 20–27 s 才有新音频，而每段播放时长为 20.48 s，导致一首 200 s 歌曲累计中断 15.9 s。因此，在低显存模式下（`ACEMUSIC_LOW_VRAM=1`，服务会为小显存 GPU 选择此模式），协调器会在渲染任一窗口时暂停 vLLM 语言模型：向工作进程标准输入发送 `{"control": "pause"}`，工作进程调用 `pause_generation(mode="keep", clear_cache=False)`，直到收到 `{"control": "resume"}`（最多 15 s）。请求及其 KV 缓存保留，因此 token 不变。取消请求也通过同一路径送达工作进程。每秒音乐需要语言模型提供 25 帧，它单独运行时的解码速度高于此值，因此能在窗口之间追上进度。启用暂停后，同一首歌的窗口在 DiT 中耗时 2.8–3.2 s，解码器耗时 3.6–3.9 s。歌曲播放不再中断，完成时间从 204 s 降至 164 s，首个音频包从 22.5 s 提前至 15.1 s 到达（上文的编码器内存调入现在也与构思阶段并行）。音乐 token、潜在表示和 PCM 均与不暂停时逐位一致。`stage_end` 通过 `paused_seconds` 报告暂停时长。

`--staged` 适用于无法同时容纳两个工作进程的 GPU。语言模型先写完整首歌曲并退出，然后音频工作进程才启动，二者不会同时占用 GPU。音频要在最后一个音乐 token 生成后才开始，不会随 token 到来流式生成；每首歌都需要承担两个工作进程的启动开销。

在 RTX 3080 上使用 INT8 语言模型和流式窗口实测；耗时包含约 65 s 的工作进程启动时间：

| GPU 显存 | 选项 | 歌曲时长 | 总耗时 | 工作进程峰值显存 |
| --- | --- | --- | --- | --- |
| 10 GB | `ACEMUSIC_LOW_VRAM=1` | 360 s | 311 s | 同时占用 4.2 GiB + 4.2 GiB |
| 8 GB，通过另一进程占用 2 GiB 模拟 | `ACEMUSIC_LOW_VRAM=1`、`--staged` | 240 s | 241 s | 4.2 GiB，一次只运行一个工作进程 |
| 10 GB | `ACEMUSIC_LOW_VRAM=1`、`ACEMUSIC_SPLIT_VOCAB=1` | 360 s | 287 s | 生成音乐 token 时为 3.2 GiB + 4.2 GiB |
| 8 GB，以相同方式模拟；INT4 语言模型 | `ACEMUSIC_LOW_VRAM=1`、`ACEMUSIC_SPLIT_VOCAB=1` | 240 s | 201 s | 生成音乐 token 时为 2.7 GiB + 4.2 GiB |

`ACEMUSIC_SPLIT_VOCAB=1` 是 CUDA 上 vLLM 工作进程的原型功能。语言模型的嵌入表同时也是输出头，占 1.07 GiB，其中文本 token 占 0.95 GiB。启用后，文本行留在主机内存，仅在构思和 ABC 阶段放入 GPU；控制行和音乐行一直留在 GPU。音乐阶段的输出头只计算这些行的分数，因此与 MLX 运行时一样，该阶段不可能采样到文本 token。文本阶段仍像之前一样计算整个词表的分数。音乐阶段由此少用约 1 GiB 显存（仅运行 INT8 时，从 4.2 降至 3.2 GiB），更小的输出头也使速度提高（仅运行 INT8 时，从 140 升至 160 token/s）。它会启用 vLLM 的 `enable_prompt_embeds`，在编译后的主干之外计算输入嵌入。相同随机种子生成的歌曲会与未启用该选项时不同。

DSpark 草稿模型还带有这张表的两个副本，分别用于输入嵌入和输出头。二者与语言模型相同时，vLLM 会共享它们，但拆分后的表不再相同。`python -m acemusic.backend.pytorch.lm_reduce_drafter` 可为这种情况生成精简草稿模型：不带自己的嵌入表，输出头和 Markov 偏置只保留控制行、音乐行，并带有 vLLM 用于精简草稿词表的 `d2t` 表。它只提议控制 token 和音乐 token，因此构思和 ABC 阶段的速度与普通解码相同。精简草稿模型也可在不启用 `ACEMUSIC_SPLIT_VOCAB` 时运行；原始草稿模型若配合该选项使用，会自带完整表，无法节省占用。

在 RTX 3080 上仅运行语言模型，使用 INT8、6,000 个音乐 token、1 GiB KV 缓存；显存为生成音乐 token 时工作进程占用的专用 GPU 显存：

| 草稿模型 | `ACEMUSIC_SPLIT_VOCAB` | Token/s | 每步 token 数 | GPU 显存 |
| --- | --- | --- | --- | --- |
| 无 | 关闭 | 135 | 1.00 | 4.7 GiB |
| 无 | 开启 | 161 | 1.00 | 3.8 GiB |
| 原始 | 关闭 | 138 | 2.26 | 5.6 GiB |
| 精简 | 关闭 | 163 | 2.24 | 5.6 GiB |
| 精简 | 开启 | 202 | 2.49 | 4.7 GiB |

在 10 GB 显卡的端到端生成中，草稿模型没有缩短整首歌曲的总耗时，因为 DiT 和音频解码器比语言模型更慢：使用 INT4、词表拆分和精简草稿模型生成一首 360 s 歌曲，耗时 279 s，与仅使用 INT4 相同；音乐 token 的完成时间则从 111 s 缩短到 95 s。

vLLM 启动时会检查，GPU 的空闲显存是否达到 `--gpu-memory-utilization` 指定的比例（默认 0.92）。如果音频工作进程已驻留 GPU，请在调用 `generate` 时传入较低比例。KV 缓存大小仍由 `--kv-cache-memory-bytes` 决定。

`--target` 也可指定语言模型的 compressed-tensors 检查点：投影权重以 32 个值为一组打包，采用非对称 INT4 或对称 INT8，嵌入保留 BF16。vLLM 使用 Marlin 内核运行这类检查点。`src/tools/quantize_lm.py` 可从 BF16 检查点生成此格式，无需校准数据。使用 vLLM 语言模型时，`--bits 4` 或 `--bits 8` 会选择一个这样的检查点：`--target` 本身就是该位宽时用它，否则用 `MODELS/lm-int4` 或 `MODELS/lm-int8`，与性能测试和桌面版安装向导使用的目录相同。vLLM 不会在加载时量化，因此缺少检查点时会报错并给出 `quantize_lm.py` 命令，不会悄悄改用 BF16 运行。`--bits 8` 指 INT8：发布的 `lm-fp8` 和 `lm-mxfp8` 虽然也以 8 位存储权重，但格式不同，需用 `--target`（或服务的 `--precision fp8` / `mxfp8`）加载；`--target` 的格式与 `--bits` 不符时会拒绝运行，不会自行替换。语言模型将它们报告为 `FP8` 和 `MXFP8`，而不是 `8-bit`，因此一首歌不会换到另一种格式的模型上继续生成。

`src/tools/generate.ps1` 为 PowerShell 封装了生成命令：设置两个环境变量，接收权重目录和 Python 解释器作为参数，并通过 `-LowVram` 选择低显存模式。

<a id="the-language-models-of-ace-step-15-and-yue2"></a>

## ACE-Step 1.5 和 YuE2 的语言模型

两者都在 Flash 的语言模型进程里运行：一个装着 vLLM 的独立进程，启动、请求、取消和重启的方式都一样。`pytorch/lm.py` 里是所有模型共用的引擎（`VllmEngine`），`pytorch/lm_song.py` 是这两个模型的工作进程。Flash 另有自己的循环网络、草稿模型和分阶段生成；这两个是普通的 Qwen3 模型，一次回答一个提示词。`song_lm.py` 按模型大小决定权重位宽和显存占比，因为 Flash 表格里的固定数值对它们来说太小；显卡装不下时，它让语言模型与音频模型轮流使用显卡，vLLM 无法运行时改由 PyTorch 写歌。

INT8 和 INT4 权重用的是 `src/tools/quantize_lm.py` 给 Flash 量化的同一个函数，在加载原始权重时完成；Flash 的则是现成文件。用它处理 Flash 自己的权重，得到的 INT8 与已发布的文件逐字节相同。INT4 在处理器上抽查了九个矩阵，同样逐字节相同；在 GPU 上有不到 1% 的字节因舍入而不同。

下表是各位宽的代价：用 16 位模型写出的编码（ACE-Step 600 个，YuE2 900 个）计算平均损失（负对数概率，单位 nat），以及权重大小。16 位的 YuE2 与未经修改的 vLLM 数值相同。在 H100 上测得。

| 模型 | 16 位 | INT8 | INT4 |
| --- | --- | --- | --- |
| ACE-Step 1.5 4B | 8.129 / 7.80 GiB | 8.137 / 4.63 GiB | 8.232 / 3.27 GiB |
| YuE2 | 3.691 / 4.03 GiB | 3.691 / 2.80 GiB | 3.708 / 2.17 GiB |

- **ACE-Step 1.5 的 INT4** 在前六层保留 INT8，与 MLX 上的做法相同。不这样做，损失为 9.15。
- **FP16** 用于 RTX 30 系列之前的显卡，损失相差不到 0.02。ACE-Step 模型内部的数值可达 1,100,000，而 FP16 的上限是 65,504，所以 `fp16.py` 把加进隐藏状态的内容都缩小到 1/128，再由归一化层抵消。另外两个模型本来就在范围内：YuE2 为 19,115，Flash 为 1,154。
- **还没有测过：** 真正不支持 BF16 的显卡、Windows，以及 ACE-Step 的 0.6B 和 1.7B 模型在 vLLM 中的运行。也还没有人试听比较过各种位宽。

<a id="replay-a-real-song"></a>

## 重放实际歌曲

现有的重放命令接受已保存的请求，其中包含按顺序排列的音乐 token、条件和会话随机种子。可以沿用原有的 `--backend mlx`（默认），或添加 `--backend pytorch`。向两者传入同一份已保存的整曲噪声，即可比较离线潜在表示。每个输出目录都包含流式和离线潜在表示、每个窗口的耗时；启用解码器时，还包含已提交 PCM 的哈希。

```sh
PYTHONPATH=. python src/tools/dev/bench_dit_mlx.py --backend pytorch \
  --assets "$DIT_DIR" --decoder-assets "$DECODER_DIR" \
  --request "$REQUEST_JSON" --noise "$NOISE_NPY" --out "$REPLAY_DIR"
```

<a id="run-the-c-backend"></a>

## 运行 C++ 后端

`--backend cpp` 在两个 C++ 程序中运行全部三个模型：语言模型通过 llama.cpp 运行（`acemusic-lm`），DiT 和音频解码器通过 llama.cpp 内部的张量库 ggml 运行（`acemusic-audio`）。`backend/cpp/` 中的 Python 工作进程只负责转发请求；数组计算框架方面只需 NumPy。

语言模型和音频模型的后端可分别选择。因此，`--lm-backend cpp` 只让语言模型在 `acemusic-lm` 中运行，DiT 和解码器仍交给 `--backend` 指定的后端。使用 `--backend pytorch --lm-backend cpp` 时，音频模型沿用发布版 PyTorch 权重，音乐 token 来自转换后的 GGUF，默认为 4 位 `lm-Q4_K_M.gguf`；`--backend cpp --lm-backend vllm` 则反过来。两种组合都需要备齐两部分模型中无法共用的权重：C++ 语言模型读取 `MODELS/gguf/`（以及转换后得到的 `drafter.gguf`），`dit/`、`decoder/` 和 `lm/` 则保留各框架要求的形式。

C++ DiT 和解码器作为备用方案，默认不选用：在同一张显卡上，其渲染速度比 PyTorch 慢数倍，因此只有 torch 无法访问 GPU 时才值得选择 `--backend cpp`。每次启动时，如果实际用 `acemusic-audio` 渲染音频，日志都会输出警告说明这一点。

<a id="install-prebuilt-programs"></a>

### 安装预编译程序

选择与你安装的 ACE Music 相同发布版本中的 `acemusic-cpp-` 压缩包及其 `.sha256` 文件。使用开发版源码时，可选用最新匹配的主分支构建产物，或为你的分支手动运行工作流；先解压工作流产物。每个包都包含两个工作进程和 `llama-quantize`。[发布版本](https://github.com/ACE-Music/ACE-Music-V1-Flash/releases) · [C++ 后端包构建](https://github.com/ACE-Music/ACE-Music-V1-Flash/actions/workflows/cpp.yml)

拉取请求会运行无需模型的检查，并列出受改动影响的构建目标。合并后才在 main 上自动编译。CI 将工作进程源码、包含的头文件、固定版本的 llama.cpp 构建及各目标的编译器设置，与上一版 main 比较。Windows Vulkan SDK 的变更只会触发对应包的构建。没有变化的目标即使缓存过期也会跳过。发布和手动运行会请求所有包，并构建其中缺少匹配二进制文件的包。

| 机器 | 包后缀 |
| --- | --- |
| Apple 芯片，macOS 14 或更新版本 | `macos-arm64-metal.tar.gz` |
| Linux x64，Vulkan GPU | `linux-x64-vulkan.tar.gz`（在 Ubuntu 24.04 上构建） |
| Linux x64 或 ARM64，CPU | `linux-x64-cpu.tar.gz` 或 `linux-arm64-cpu.tar.gz`（在 Ubuntu 22.04 上构建） |
| Windows x64，Vulkan GPU 或 CPU | `windows-x64-vulkan.zip` 或 `windows-x64-cpu.zip` |

x64 包面向支持 AVX2、BMI2、FMA 和 F16C 的 CPU。Vulkan 包使用系统的 Vulkan 加载器和 GPU 驱动。macOS 和 Linux 上，请解压到工作进程的默认目录。例如，在 Apple 芯片上：

```sh
cd ~/Downloads
shasum -a 256 -c acemusic-cpp-macos-arm64-metal.tar.gz.sha256
mkdir -p "${XDG_DATA_HOME:-$HOME/.local/share}/acemusic/cpp"
tar -xzf acemusic-cpp-macos-arm64-metal.tar.gz -C "${XDG_DATA_HOME:-$HOME/.local/share}/acemusic/cpp"
```

Windows 上可用 PowerShell 安装 Vulkan 包，例如：

```powershell
$zip = "$HOME\Downloads\acemusic-cpp-windows-x64-vulkan.zip"
$expected = ((Get-Content "$zip.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash $zip).Hash -ne $expected) { throw "Package checksum mismatch" }
Expand-Archive $zip -DestinationPath "$HOME\.local\share\acemusic\cpp" -Force
```

要使用其他安装位置，将 `ACEMUSIC_CPP_DIR` 设为包含两个工作进程的目录。未覆盖时，工作进程先检查源码目录中的 `src/cpp/build`，再检查当前用户目录。使用基础 Python 环境的机器，请运行 `uv sync`，并在启动 CLI 服务时将 `ACEMUSIC_PYTHON` 指向该环境的解释器。已有的 GGUF 权重可立即使用。

<a id="optional-source-build"></a>

### 可选：从源码构建

自定义构建时，通过 llama.cpp 选项选择设备（`-DGGML_CUDA=ON`、`-DGGML_HIP=ON`、`-DGGML_VULKAN=ON`；macOS 上默认启用 Metal）。

```sh
cmake -S src/cpp -B src/cpp/build -DLLAMA_BUILD_TOOLS=ON
cmake --build src/cpp/build -j --target acemusic-lm acemusic-audio llama-quantize
```

第一行会将 `src/cpp/CMakeLists.txt` 中固定版本的 llama.cpp 下载到 `src/cpp/build/_deps/llama-src`，并应用 `src/cpp/llama.patch`（修改 Qwen3.5 图的循环、共享核心层及输出范围）。版本固定为提交哈希，因此构建不会随上游变动；更新时需要修改哈希并刷新补丁。打补丁需要 `git`。如果要从自己的 llama.cpp 源码树构建，请先对其应用补丁，再传入 `-DLLAMA_DIR=path`。

Windows 上的 HIP 构建使用 `hipcc` 编译 llama.cpp，因为 CMake 在该平台不支持 HIP 语言。旁边还有 Clang C 编译器，设备库由 `HIP_DEVICE_LIB_PATH` 指定。如果 ROCm SDK 来自 `pip` 安装到 Python 环境中的 `rocm[devel]` wheel 包，`src/cpp/CMakeLists.txt` 会自动找到这些内容：通过 `python -m rocm_sdk path --root` 查询 SDK，据此设置 `ROCM_PATH` 和 `HIP_DEVICE_LIB_PATH`，选用其中的 `clang.exe` 和 `hipcc.exe`，从 `amdgpu-arch` 读取架构，并从 Windows SDK 选取资源编译器。请在该环境中配置和构建（环境位置由 `CONDA_PREFIX` 或 `VIRTUAL_ENV` 指定）：

```powershell
cmake -S src/cpp -B src/cpp/build -G Ninja -DGGML_HIP=ON
cmake --build src/cpp/build -j --target acemusic-lm acemusic-audio
```

HIP 运行时的部分组件位于链接步骤未显式引用的 DLL 中。因此，手动启动程序时，也需要将 SDK 的各个 `bin` 目录加入 `PATH`。工作进程会自动添加（`backend/cpp/engine.py`），构建过程则会将链接步骤引用的 DLL 复制到程序旁边。使用系统安装的 ROCm 时，请自行设置 `ROCM_PATH` 和 `HIP_DEVICE_LIB_PATH`，并传入 `-DCMAKE_CXX_COMPILER=<ROCm>/bin/hipcc.exe -DCMAKE_C_COMPILER=<ROCm>/lib/llvm/bin/clang.exe`；如果 `amdgpu-arch` 无法识别设备，可用 `-DAMDGPU_TARGETS=gfxNNNN` 指定。

<a id="prepare-gguf-weights"></a>

### 准备 GGUF 权重

如果已有 safetensors 权重，将 `MODELS` 设为权重目录，并转换到 `$MODELS/gguf`。使用预编译安装包时，请解压匹配的 llama.cpp 源码包，以取得其 Python 转换器，再将 `LLAMA_CPP` 设为解压后的目录。从源码构建时，源码已位于 `src/cpp/build/_deps/llama-src`。请在单独的转换环境中安装 `$LLAMA_CPP/requirements/requirements-convert_hf_to_gguf.txt` 中的依赖。需要 8 位或 4 位权重时，将 `QUANTIZE` 设为包内 `llama-quantize` 可执行文件的路径。[匹配的 llama.cpp 源码包](https://github.com/ggml-org/llama.cpp/archive/ed2153e708de813c35559102aed43b3085179c27.tar.gz)

```sh
mkdir -p "$MODELS/gguf"
python "$LLAMA_CPP/convert_hf_to_gguf.py" "$MODELS/lm" --outfile lm-24.gguf --outtype f16
python src/cpp/convert/convert_lm.py --gguf lm-24.gguf --lm "$MODELS/lm" --out "$MODELS/gguf/lm.gguf"
python src/cpp/convert/convert_dit.py --dit "$MODELS/dit" --out "$MODELS/gguf/dit.gguf"
python src/cpp/convert/convert_audio_decoder.py --decoder "$MODELS/decoder" --out "$MODELS/gguf/decoder.gguf" --f16
# Optional: the DSpark draft model. The language model uses it when the file is present.
python "$LLAMA_CPP/convert_hf_to_gguf.py" "$MODELS/drafter" --target-model-dir "$MODELS/lm" --outfile "$MODELS/gguf/drafter.gguf"
# Optional: quantized language models for --bits 8 and --bits 4.
"$QUANTIZE" "$MODELS/gguf/lm.gguf" "$MODELS/gguf/lm-Q8_0.gguf" Q8_0
"$QUANTIZE" "$MODELS/gguf/lm.gguf" "$MODELS/gguf/lm-Q4_K_M.gguf" Q4_K_M
# Optional: the same for the draft model. Its markov head and confidence projection stay
# float16, the width the C++ program reads them at, so the options come before the files.
"$QUANTIZE" --tensor-type markov_w1=f16 --tensor-type markov_w2=f16 \\
    --tensor-type ctx_mix=f16 --tensor-type conf_proj=f16 \\
    "$MODELS/gguf/drafter.gguf" "$MODELS/gguf/drafter-Q8_0.gguf" Q8_0
"$QUANTIZE" --tensor-type markov_w1=f16 --tensor-type markov_w2=f16 \\
    --tensor-type ctx_mix=f16 --tensor-type conf_proj=f16 \\
    "$MODELS/gguf/drafter.gguf" "$MODELS/gguf/drafter-Q4_K_M.gguf" Q4_K_M
```

从命令行生成，或使用同一后端启动 Web 服务：

```sh
python -m acemusic.generate --backend cpp --caption "$CAPTION" --lyrics "$LYRICS" --out runs
acemusic serve --backend cpp --fixed-window --port 23765
```

服务从模型目录中与 `gguf/` 并列的 `lm/`、`dit/` 和 `decoder/` 读取要展示的模型信息。语言模型精度在启动时通过 `--bits` 选择；默认使用已安装的最小转换模型，依次尝试 `lm-Q4_K_M.gguf`、`lm-Q8_0.gguf`、`lm.gguf`。C++ 语言模型与音频模型共用显卡，因此默认使用 4 位；显存充足时，`--bits 8` 或 `--bits 16` 可加载更大的文件。页面上的精度开关用于 MLX 后端。

草稿模型遵循相同选择，但最低为 8 位，即 `drafter-Q8_0.gguf`。转换为 4 位后，提议接受率从 7.5% 降至 4.0%，阶段耗时增加（RX 9060 XT 上生成 256 个 token，从 14.0 s 增至 20.3 s），却只节省 250 MiB。因此 `--bits 4` 仍使用 8 位草稿模型，目录中的 `drafter-Q4_K_M.gguf` 不会使用。`--bits 16` 加载 `drafter.gguf`。只使用实际存在的文件，因此即使转换未完成，也仍能使用已有文件生成草稿。

`acemusic-lm` 将整个初始化过程写入 stderr，工作进程再复制到会话的 `logs/lm.log`：请求的选项、llama.cpp 据此生成的模型与上下文参数、ggml 设备、llama.cpp 的内存适配结果，以及它自身的张量放置情况。后者由 llama.cpp 以 trace 级别记录，因此程序在加载模型时提高日志详细程度，采样前再调低。词表加载器对每个非结束控制 token 都会输出一行调试信息（这个词表约有 33,000 个，均经过音频工作进程中的分词器程序）；程序会过滤这些信息，将数量汇总为一行输出。随后，每个阶段报告各部分耗时（`prefill`、`draft`、`decode`、`speculate`、`rollback`、`sampling`），便于区分 GPU 计算与采样器的开销。

存在 GPU 时，计算线程池默认使用一个线程（程序参数为 `--threads N`，`0` 表示采用 llama.cpp 自行统计的物理核心数）。所有层都放到 GPU 后，线程池只承担少量主机端操作，每多一个线程就多占约 0.7 个 CPU 核心，实测没有速度收益。在 RX 9060 XT 上，使用 F16 `lm.gguf` 和 `drafter.gguf`（每轮 7 个提议），生成 150 个 token，每个耗时 73 ms；单线程占用 0.8 个 CPU 核心，十六线程则占 3.5 个。

草稿模型每次生成多少提议，需要按机器选择，因此提供两个选项：`--draft-text` 用于构思和乐谱阶段，`--draft-music` 用于音乐 token。两者均表示每轮提议数，范围为 0 到 8（转换后的草稿模型以八个为一块生成提议）。设为 0 时，对应类别的 token 不使用草稿模型解码；两者均为 0 时，C++ 工作进程完全不加载 `drafter.gguf`。无论块大小，每轮都需一次草稿模型推理和一次目标模型推理，因此提议长度的收益取决于接受率：文本 token 约为 40%，速度大致翻倍；音乐 token 约为 20%，每个目标 token 所需的一次草稿推理，成本超过省下的 token 计算（RX 9060 XT 上每 token 为 36 ms 对 57 ms）。因此 C++ 默认文本为 7、音乐为 0；MLX 在未指定长度时，沿用实测配置表。请在实际渲染的机器上调节：`logs/lm.log` 的阶段日志会报告刚完成阶段中 `draft`、`decode` 和 `speculate` 各自的秒数。
