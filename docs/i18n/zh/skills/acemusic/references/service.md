<a id="models-and-the-resident-service"></a>

# 模型与常驻服务

[English](../../../../../../skills/acemusic/references/service.md) · 简体中文 · [日本語](../../../../ja/skills/acemusic/references/service.md) · [한국어](../../../../ko/skills/acemusic/references/service.md)

选择权重、调整精度或后端、启停服务，以及排查启动问题时，请参阅本指南。原生可执行程序运行 Rust 服务，负责 HTTP、队列、任务状态、曲库和进程管理。Python 负责模型执行、超参数和计算检查点。原生可执行程序需要单独安装；Python 包包含推理代码，不依赖 Rust 构建。Apple 芯片默认使用 MLX；各推理后端保持不变。

<a id="start-with-a-specific-model-set"></a>

## 使用指定的一组模型启动

安装原生程序后，运行 `acemusic setup` 准备 Python 环境。从源码开发时，可以激活自己的推理环境，或显式指定该环境的 Python。仅安装智能体技能不会安装可执行程序、依赖或权重。

安装后的 `acemusic` 可执行程序提供 Rust 服务。启动服务时，可将 `ACEMUSIC_PYTHON` 设为现有推理环境的解释器路径。未设置时，经过验证的 uv 托管运行时优先于 shell 环境。早期通过 wheel 安装或从源码运行的方式仍沿用原有的解释器查找机制；独立安装版会在启动本地服务前自动准备托管环境。安装过程会复用已有的 uv 0.13.12 或更新版本，否则安装一份专用副本，然后安装托管的 Python 3.13 和 `uv.lock` 中的依赖。所选解释器必须能导入 `acemusic`。环境准备过程不会加载模型。目录、支持的平台和故障排查方法见[桌面端与环境设置](../../../docs/desktop.md)。

```sh
acemusic service start --models /path/to/models --out /path/to/songs --backend mlx --bits 4
```

这会在后台启动服务，等模型就绪后返回。在同一终端中继续执行：

```sh
acemusic ps --json
acemusic run "Warm instrumental piano" --duration 30 -o piano.flac --json
```

`ps` 只读取状态，不会启动服务。`run`、`list`、`show` 等命令会调用服务，并可在服务未运行时启动它，即使该次请求只读取曲库。手动启动的服务为它的所有客户端提供模型；`run` 没有选择模型的参数。

| `--models` 下的目录 | 内容 |
| --- | --- |
| `lm/` | 语言模型、分词器、`loop/config.json` 和 `loop/weights.safetensors` |
| `drafter/` | 兼容的 DSpark 草稿模型权重和配置 |
| `dit/` | DiT 权重、配置和文本分词器 |
| `decoder/` | 音频解码器权重和配置 |
| `gguf/` | 转换后的模型，仅供 C++ 后端使用 |

使用 MLX 或 PyTorch/vLLM 时，可以分别指定各个兼容组件的目录：

```sh
acemusic service start \
  --models /path/to/models \
  --target /path/to/lm \
  --drafter /path/to/drafter \
  --dit /path/to/dit \
  --decoder /path/to/decoder \
  --backend mlx --bits 8
```

这些路径中的权重必须与本项目的循环语言模型、token 词表和音频流水线兼容。不能随意使用其他语言模型检查点。项目没有模型名称注册表；[`acemusic download`](#downloading-the-models) 用于获取已发布的权重。

<a id="backend-and-precision"></a>

## 后端与精度

| 选项 | 控制的内容 | 主要限制 |
| --- | --- | --- |
| `--backend mlx` | 使用 MLX DiT 和解码器；LM 默认使用 MLX | 适用于 Apple 芯片；有 DSpark 权重时会使用 DSpark |
| `--backend pytorch --lm-backend vllm` | 使用 PyTorch 音频模型和 vLLM 语言模型 | 按实际 GPU 和平台安装依赖；运行 `acemusic setup --with-drafter` 或传入 `--drafter PATH` 可启用草稿模型 |
| `--backend pytorch --audio-device mps --lm-backend mlx` | 在 Mac 上使用 PyTorch 音频模型和 MLX 语言模型 | 两个框架共用同一台机器的内存 |
| `--backend pytorch --lm-backend transformers` | 使用 PyTorch 音频模型，通过标准 Transformers 运行语言模型 | 可移植的基线方案，适用于 Transformers 支持的任何设备（`--lm-device cuda`、`mps` 或 `cpu`）；仅支持 BF16，不使用草稿模型，一次只处理一个请求 |
| `--lm-backend nanovllm` | 使用 PyTorch 音频模型和手写实现的 Qwen3.5 主干网络，并捕获解码计算图 | 适用于 ROCm 下的 AMD GPU，在该环境中速度最快：权重位宽相同时，速度为 llama.cpp 的 1.2x、可移植基线的 2x；仅支持一个序列，不使用草稿模型；`--bits` 选择打包位宽，`--lm-device` 和 `ACEMUSIC_NANOVLLM_*` 开关均生效 |
| `--backend cpp` | 使用 C++ LM、DiT 和解码器 | 先安装匹配的 [C++ 包](../../../acemusic/backend/README.md#run-the-c-backend)，并准备 GGUF 权重 |
| `--backend pytorch --lm-backend cpp` | 使用 PyTorch DiT 和解码器，由 `acemusic-lm` 生成音乐 token | 安装 `acemusic-lm` 并转换 GGUF 文件（默认使用 4 位 `lm-Q4_K_M.gguf`，推测解码还需要 `drafter.gguf`）；音频部分仍使用已发布的 PyTorch 权重，因此两套权重都需要 |
| `--bits 4`、`8`、`16` | MLX 语言模型和草稿模型的精度 | 默认 4；不会量化 DiT 或解码器。已由 MLX 量化的语言模型（`src/tools/quantize_lm_mlx.py`）按写入时的位宽加载，指定其他 `--bits` 会被拒绝 |
| C++ 下的 `--bits 4`、`8`、`16` | `lm-Q4_K_M.gguf`、`lm-Q8_0.gguf`、`lm.gguf` | 默认 4；由于语言模型与音频模型共用显卡，会回退到已安装的转换文件中最小的一个 |
| vLLM 下的 `--bits 4`、`8`、`16` | `lm-int4`、`lm-int8`、`lm` | vLLM 加载时不做量化，位宽决定使用哪个文件夹。不设置时由启动配置选择。FP8 和 MXFP8 通过 `--precision` 或 `--target` 选择 |
| ACE-Step 1.5 或 YuE2 在 vLLM 下的 `--bits 4`、`8`、`16` | 加载时压缩原始权重 | 不设置时按显存选择；选 4 位时，ACE-Step 1.5 的前六层保持 8 位 |
| Transformers 基线下的 `--bits` | 可不设置，或设为 16 | 基线运行 BF16 检查点；量化是 MLX 提供的选项 |
| nanovllm 运行时下的 `--bits` | 4、8、16 | 为解码步骤打包线性层：默认 4，速度最快、占用最小，所得 logits 与 BF16 的余弦相似度为 0.992；设为 8 时为 0.9998，速度慢三分之一；设为 16 时保留 BF16 |
| `--draft-text N`、`--draft-music N` | 草稿模型每轮为文本（构思和乐谱）及音乐 token 提出的候选数量 | 范围为 0 到 8；0 表示禁用该阶段的候选生成。两项均为 0 时，MLX 和 C++ 不加载草稿模型。默认值由各后端自行决定；请在你的环境中实测 |
| `--staged` | LM 完成生成并卸载后，再加载音频模型 | 减少模型同时占用的内存；所有 token 生成完毕后才开始生成音频，且禁用并发 |

C++ 从 `MODELS/gguf/` 加载推理权重。它的 `--target`、`--dit` 和 `--decoder` 覆盖参数不会替换这些 GGUF 路径；原始目录还用于提供分词器和配置元数据。构建说明、实测结果和平台覆盖情况见仓库的[后端指南](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/acemusic/backend/README.md)。支持某个参数并不代表已在对应设备上测试过。

高级选项包括 `--ar-python`、`--audio-python`、`--lm-device`、`--kv-cache-memory-bytes` 和 `--gpu-memory-utilization`。`acemusic service start --help` 和自动生成的[命令参考](cli.md#service-start)列出了所有选项。`ACEMUSIC_PYTHON` 选择模型执行器使用的解释器；`--ar-python` 和 `--audio-python` 选择其模型工作进程使用的解释器。

<a id="downloading-the-models"></a>

## 下载模型

`acemusic download` 会根据本机配置，将所需的模型子目录下载到模型文件夹，并保存该文件夹的位置供后续使用。此命令不需要 Python 环境。

```sh
acemusic download --dry-run            # what would be fetched, and how much is missing
acemusic download                      # into the saved models folder, or the default one
acemusic download --models /path/to/models --source modelscope --precision int4
```

| 选择项 | 选择方式 |
| --- | --- |
| 子目录 | NVIDIA GPU：下载启动配置所选精度的语言模型（`lm`、`lm-int8` 或 `lm-int4`；若仓库没有该精度，则按服务的同一规则替换）、`dit` 和 `decoder`。Apple 芯片：先下载 MLX 预先量化好的语言模型 `lm-mlx-4bit`（使用 `--precision int8` 时为 `lm-mlx-8bit`；使用 `--precision bf16`，或仓库中没有这个文件夹时为 `lm`），再下载 `drafter`、`dit` 和 `decoder`。AMD GPU：下载 `lm`、`dit` 和 `decoder`；Linux 上的 ROCm vLLM 构建读取 `lm`，Windows 上的图捕获运行时会自行将其打包为 4 位。`--precision` 可指定其他精度的语言模型。 |
| 平台 | `--source huggingface`、`modelscope` 或 `auto`（默认）：Hugging Face 响应正常时使用它，否则使用 ModelScope 或 hf-mirror.com。下载中断或过慢时换一个源从断点继续。`ACEMUSIC_DOWNLOAD_SOURCE=auto\|official\|mirror` 或 `POST /api/downloads` 决定是否使用镜像，对引擎和依赖包同样有效。`HF_ENDPOINT` 和 `MODELSCOPE_DOMAIN` 可指定其他地址。 |
| 仓库 | Hugging Face 上为 `ACE-Music/ACE-Music-V1-Flash`，ModelScope 上为 `ACEMusic/ACE-Music-V1-Flash`；`ACEMUSIC_MODEL_REPOSITORY` 可指定其他仓库。 |
| 访问令牌 | `HF_TOKEN` 或登录 Hugging Face 时保存的令牌；`MODELSCOPE_API_TOKEN`。访问私有仓库时，没有令牌的请求会被拒绝。 |
| 存放目录 | 优先使用 `--models`，其次是已保存的模型文件夹，最后是 `$XDG_DATA_HOME/acemusic/models`（默认 `~/.local/share/acemusic/models`）。 |

下载时先写入 `NAME.part`，等文件大小与平台列出的值一致后再重命名；大文件还会核对 SHA-256。下载中断后，再次运行命令会从已下载的部分继续；已有文件的大小与平台列出的大小一致时，不会重复下载。磁盘剩余空间不足以容纳待下载内容时，命令会在下载前停止。连接连续 45 秒未收到数据时会断开重连；连续四次尝试均未收到数据后，命令停止并保留已下载的内容。下载优先使用 `HTTPS_PROXY` 指定的代理；未设置时，Windows 会使用系统设置中的代理。`--json` 输出 `models`、`source`、`repository`、`folders`、`bytes`、`remaining_bytes` 和 `downloaded`。

<a id="launch-configuration-chosen-for-the-gpu"></a>

## 根据 GPU 选择启动配置

在配有 NVIDIA GPU 的电脑上，服务启动时会根据显存大小，选择语言模型精度、流式或分阶段生成方式，以及内存相关开关。在 Apple 芯片上，则根据芯片型号选择流式或分阶段生成。`acemusic hardware` 会显示检测结果和推荐配置，不会启动任何服务或模型（加上 `--json` 可输出相同内容的数据形式）；运行中服务的 `GET /api/launch` 还会列出本次启动实际应用的配置。服务日志开头也会记录这些信息。

有多块 NVIDIA 显卡时，计划使用的那块列在最前，并保留原来的 GPU 编号。所有显卡都有 UUID 时，自动选择优先采用总显存最大的一块；显存相同或驱动较旧时保持原有顺序。要自己选卡，请在启动应用前设置 `CUDA_VISIBLE_DEVICES`，由其中第一个编号、GPU UUID 或能唯一识别的 UUID 前缀决定配置。值为空或无效时，不会给出 NVIDIA 推荐配置。使用 MIG 实例，或在不报告 UUID 的驱动上使用 UUID 时，保持原来的设备顺序。服务不会替换你设置的可见设备，也不会改写已保存的手动选择；想使用新的推荐配置，请切换回自动配置。

| 显存 | 语言模型 | 生成方式 | 开关 | 依据 |
| --- | --- | --- | --- | --- |
| 4 GB | INT4 | 分阶段 | 低显存模式、词表拆分、float16 解码器 | 估计 |
| 6 GB | INT4 | 分阶段 | 同上 | 占用部分显存的 RTX 3080 |
| 8 GB | INT4；RTX 40 使用 FP8，RTX 50 使用 MXFP8 | 流式 | 同上 | 占用部分显存的 RTX 3080（INT4） |
| 10 GB | INT8 | 流式 | 同上 | RTX 3080 |
| 12 GB | INT8 | 流式 | 低显存模式、float16 解码器 | 估计 |
| 16 到 20 GB | INT8 | 流式 | 无 | 估计 |
| 24 GB 及以上 | BF16 | 流式 | 无 | 估计 |

服务会在模型目录中查找对应精度：`lm`（BF16）、`lm-int8`、`lm-int4`、`lm-fp8`、`lm-mxfp8`。所选精度未安装时，先加载内存需求不高于它、且最接近它的版本，再回退到 `lm`，并在日志中说明。FP8 和 MXFP8 根据 GPU 名称选择；目前尚不会检查已安装的 vLLM 是否能运行它们。运行 `acemusic setup --with-drafter` 可准备可选的 vLLM 草稿模型。使用 `--models DIR` 可选择已有的模型安装目录。LM 或草稿模型缺失时，安装过程会通过模型下载器获取所需检查点。在新机器上，使用 `acemusic download` 下载音频模型。Python 环境和两个源检查点均已就绪后，安装过程便可离线准备缓存。下次自动启动服务时，会将该缓存与匹配的 LM 一起使用。显式指定 `--drafter PATH` 会覆盖缓存。

因内存或显存不足、显卡驱动出错而启动失败时，服务会自动重新开始：先不用草稿模型，再改为分阶段生成并打开 6 GB 显卡的内存开关，最后换成已安装的更轻的语言模型。期间 `readiness` 保持 `warming`，`service start` 会继续等待并显示原因。成功的配置会用于下次启动，直到驱动、启动参数、已保存的选择或版本有变化，或者空闲显存变多。`GET /api/info` 在 `smaller` 中报告它；`POST /api/launch` `{"recommended": true}` 会再试一次推荐配置。

在 Apple 芯片上，服务只根据芯片名称选择流式或分阶段生成。位宽由 `--bits` 或页面上的精度开关决定。装有对应位宽的 `lm-mlx-4bit` 或 `lm-mlx-8bit`（由 `src/tools/quantize_lm_mlx.py` 写出）时，MLX 直接加载它，否则在加载 `lm` 时进行量化；用 `--target` 指定的模型按原样加载。内存相关开关属于 NVIDIA 运行时。

| 芯片 | 生成方式 | 依据 |
| --- | --- | --- |
| M 系列 Max 和 Ultra | 流式 | M5 Max（随项目提供的参考实测）；其余型号为估计 |
| 其他所有 M 系列芯片 | 分阶段 | M2；其余型号为估计 |

流式生成要求 DiT 和音频解码器在上一段音频播放完之前完成下一个窗口，每次产生 20.48 s 的新音频。在 M2 上，语言模型生成期间，一个 768 帧窗口的 DiT 耗时为 41 到 68 s，解码器耗时为 18 到 33 s，首段音频在 71 s 后就绪。分阶段生成时，语言模型先独立写完整首歌并卸载，再加载音频模型。分阶段配置本身尚未在 M2 上计时。

各项设置按以下优先级生效：本次启动的参数（`--precision bf16|int8|int4|fp8|mxfp8`、`--target`、`--staged`、`--kv-cache-memory-bytes`、`--gpu-memory-utilization`）、你设置的环境变量（`ACEMUSIC_LOW_VRAM`、`ACEMUSIC_SPLIT_VOCAB`、`ACEMUSIC_DECODER_HALF`、`ACEMUSIC_AUDIO_VRAM_GIB`；保留任何已设置的值，包括 `0`）、已保存的手动选择、推荐配置。以下情况不自动选择配置：使用 `--commands`；使用本机常规后端以外的后端（Apple 芯片的常规后端为 MLX，其他平台为 vLLM 配合 PyTorch 音频模型，且未指定 `--bits`）；电脑既没有 NVIDIA GPU，也没有 Apple 芯片或 AMD GPU。在 ROCm 下，AMD GPU 以 `--backend pytorch` 启动，语言模型后端由服务指定：Linux 使用 ROCm vLLM wheel 提供的 `--lm-backend vllm`；Windows 使用 `--lm-backend nanovllm`，通过 PyTorch 运行已发布的权重，并在加载时打包为 4 位（无需构建 C++ 或转换 GGUF）。这两个运行时也都能在另一个平台上运行。DiT 和解码器仍使用 ROCm 版 PyTorch。Linux 上由 `acemusic setup` 安装这个环境；Windows 上它遇到 AMD 显卡会停止，需要手动准备环境（见[安装说明](../../../docs/INSTALL.md#amd-gpu-on-windows)），并将 `ACEMUSIC_PYTHON` 指向它。

要保留自己的选择，可在 `settings.json` 中添加 `launch` 对象：

```json
{"launch": {"mode": "manual", "precision": "int4", "staged": true, "split_vocab": false}}
```

`mode` 可以是 `auto`（默认）、`manual`（用已提供字段覆盖推荐值，其余字段继续采用推荐值）或 `off`（服务按以往方式启动，使用自身默认值）。可用字段为 `precision`、`staged`、`low_vram`、`split_vocab`、`decoder_half`、`audio_vram_gib`、`kv_cache_memory_bytes` 和 `gpu_memory_utilization`；Apple 芯片上仅使用 `staged`。`ACEMUSIC_AUTO_CONFIG=0` 可关闭本次启动的自动配置选择。`ACEMUSIC_SIMULATE_VRAM_GIB=8` 会显示并应用对应显存大小的 GPU 配置，但不会限制模型实际分配的内存。

<a id="service-address-and-lifecycle"></a>

## 服务地址与生命周期

连接 `localhost`、`127.0.0.1` 和 `::1` 时会自动绕过 shell 的 HTTP 代理，无需设置 `NO_PROXY`。连接远程服务时仍使用已配置的代理。

服务器绑定到回环地址。`--port` 更改服务端口；`ACEMUSIC_HOST` 告诉客户端连接哪个地址，不会让服务器对外监听网络接口。

未指定 `--port` 和 `ACEMUSIC_HOST` 时，服务使用端口 23765；若被其他程序占用，则依次寻找空闲端口，最多到 23784，并将地址写入与 `settings.json` 同目录的 `service.json`。客户端会读取该文件，因此无论服务最终使用哪个端口，`acemusic run`、`acemusic ps` 和桌面应用都能连接；`acemusic ps` 会输出地址。显式指定端口时会严格使用该端口：若端口被占用，启动会失败并说明原因；若客户端在该端口收到其他程序的响应，会报告该程序占用了端口，不会将响应当作服务结果。`GET /api/identity` 返回 `{"service": "acemusic", "version": ...}`，客户端据此区分本服务和其他程序。

```sh
# Start in the background
acemusic service start --models /path/to/models --port 8776

# Use this address for subsequent commands in this shell
export ACEMUSIC_HOST=http://127.0.0.1:8776
acemusic ps --json
acemusic run "Instrumental jazz trio" -o jazz.flac --json
```

- 关闭客户端后，服务及其已加载的模型会继续常驻。执行 `run` 时按 Ctrl-C，会停止该客户端的歌曲生成，并以退出码 130 退出。
- `acemusic stop ID` 停止一首歌的生成，并保留已完成的音频。它不会关闭服务或释放所有模型内存。
- `pause` 和 `stop` 可从其他终端或脚本控制已有服务；服务未运行时，这两个命令都不会启动它。`resume` 可以重新启动服务，继续生成已保存的歌曲。
- `acemusic service stop` 关闭 `ACEMUSIC_HOST` 指定的服务并释放模型，适用于前台服务和自动启动的后台服务。它直接发送关闭请求，无需等待模型就绪，然后等待服务端口拒绝连接；关闭操作不会启动尚未运行的服务。成功时，`--json` 返回 `{"running":false,"host":"…"}`，包括端口已经拒绝连接的情况。网络超时和地址解析错误会作为错误报告，不会被视为关闭成功。`--quiet` 隐藏进度，保留结果和错误输出。
- 页面也能停止服务：打开**设置**，再点击**停止服务**。页面会发送相同的关闭请求，然后显示服务已停止。桌面客户端则在图标菜单中提供**完全退出**。
- 关闭请求被接受后，CLI 会轮询最多约 45 秒。如果服务仍在响应，命令以退出码 1 退出，并报告超时。等待期间按 Ctrl-C 会以退出码 130 退出，但不会取消关闭请求。执行器现有的清理流程最多等待 30 秒，然后终止其余受管进程。
- 在运行 `serve` 的终端中按 Ctrl-C，会关闭前台服务。受限的 `--upstream-port` 网页代理不会转发关闭请求。
- 要更改启动时使用的模型或后端，先完成或停止正在生成的歌曲，关闭该服务，再使用新参数启动。在同一端口启动另一个服务器不会重新配置原服务。
- 多个端口意味着多个独立服务，可能重复占用模型内存。在同一台 Mac 上调整设置时，建议只使用一个服务。
- `ACEMUSIC_HOST` 指向非本地地址时，客户端会连接该地址，不会自动启动远程服务。访问远程回环地址上的服务通常需要隧道；仅设置此变量不会配置隧道。

网页和 API 可以按新的精度重新加载 MLX LM，也可以保存模型和音频目录。这些操作与启动 `serve` 相互独立，见 [HTTP API](http-api.md#service)。通过设置重启后，启动时显式指定的组件覆盖参数仍然有效。

<a id="settings-and-files"></a>

## 设置与文件

目录的优先级依次为：显式指定的 `service start` / `serve` 参数、已保存的设置、默认值。启动参数仅适用于本次调用，不会自动保存为后续默认值。精度和后端参数也不会存入 `settings.json`。

| 文件或位置 | 用途 |
| --- | --- |
| `$XDG_CONFIG_HOME/acemusic/settings.json` | 保存模型、音频和 SheetSage2 的位置；`XDG_CONFIG_HOME` 默认为 `~/.config` |
| `$XDG_CONFIG_HOME/acemusic/service.log` | 自动启动服务的标准输出和标准错误 |
| `AUDIO_DIR/logs/` | 工作进程的诊断信息，包括 LM 和音频模型加载失败的记录 |
| `AUDIO_DIR/versions/ID/session.json`、`song.json`、`events.jsonl` | 由 Rust 管理的任务元数据、歌曲字段和有序事件 |
| `AUDIO_DIR/versions/library.json`、`prompts.json` | 沿用原有的曲库和提示词文件格式 |
| `AUDIO_DIR/versions/` | 原始音频、模型计算检查点和媒体文件；旧文件仍可读取 |
| `AUDIO_DIR/service.lock`、`engine.lock` | 防止两个服务或模型执行器同时占用同一输出目录 |
| 源码目录下的 `models/`、`outputs/` | 从源码运行时的默认目录 |
| `$XDG_DATA_HOME/acemusic/models/`、`outputs/` | 通过软件包安装时的默认目录；`XDG_DATA_HOME` 默认为 `~/.local/share` |

<a id="diagnose-a-failure"></a>

## 排查故障

| 现象 | 检查项或下一步操作 |
| --- | --- |
| 找不到 `acemusic` | 安装原生程序，或构建 `target/release/acemusic`；仅安装 Python 包或技能不会提供该程序 |
| `ps` 报告 `running: false` | 没有服务响应；首次请求前出现这种情况可以是正常的 |
| `readiness: warming` | 等待该服务就绪；加载进度停滞时，检查其日志 |
| 服务未完成启动就退出 | 阅读 `service.log`；检查依赖能否导入、模型路径是否正确、端口是否被占用 |
| `readiness: failed` | 先看 `acemusic ps --json` 中的 `failure.cause`；服务已经试过更小的配置。重试前再阅读服务和工作进程日志 |
| 工作进程被终止 / 内存耗尽 | 检查其他常驻服务；停止不需要且由你管理的服务、降低 LM 精度，或考虑分阶段模式 |
| 相同随机种子得到不同结果 | 记录模型权重、后端、精度、采样设置和并发数；仅靠随机种子无法保证音频完全相同 |
| SheetSage2 不可用 | 用 `acemusic sheetsage2` 检查安装配置；转谱有独立的环境和内存需求 |

同一故障发生后，不要反复重启模型。先保留错误信息，并解决已查明的原因。

<a id="recovery-and-compatibility"></a>

## 恢复与兼容性

服务会分页读取原有的 `state.npz` 头部，并在其旁边添加 `session.json` 元数据。已有的 `song.json`、`events.jsonl`、音频和模型文件均会保留，`library.json` 和 `prompts.json` 也会继续使用。新的模型快照为 `compute-ATTEMPT.npz`；早于 `acemusic` 程序的版本无法打开经此服务继续生成过的歌曲。如果以后可能退回旧版，请保留歌曲文件夹的副本。

重启不会重新提交旧的排队任务。历史记录读取已保存的状态；首次访问时，会遵循原有 Session.restore 规则，将保存时正在运行的会话恢复为暂停状态。计算文件缺失或音频长度不匹配时会报错；服务不会通过截断音频来掩盖长度不匹配。继续生成时使用最后一个有效的计算快照。

运行期间，模型执行器断开连接会使服务不可用，并将其正在执行的任务标记为失败；需要手动重启。正常关闭服务时，会先请求暂停，最多等待 30 秒，再清理所管理的进程树。Unix 使用专用进程组，Windows 使用 Job Object；无关服务不受影响。目录锁可防止多个实例同时占用同一曲库。

<a id="background-and-foreground-operation"></a>

## 后台与前台运行

`acemusic service start` 始终在后台启动服务。它在标准错误中显示加载进度，等待 `readiness: "ready"` 后交还终端。交互式终端会显示实时更新的模型树，其中包含一个模型根目录路径、分别统计的加载和预热时间，以及最终的启动总耗时。模型树上方显示设备型号、操作系统和架构、GPU 列表，以及显存总量和可用量。内存数据在启动时采样。Apple 芯片标为 `Unified memory`；可用量根据操作系统的空闲页、非活跃页和推测页估算，不保证 Metal 能分配同等容量。缺失的设备信息显示为 `Unavailable`。

预热时间在每个工作进程的内部启动请求中累计，不包含模型加载和协调器等待时间，但包含请求计算和文件 I/O。LM 和 DSpark 一起执行推测推理，因此草稿模型标为 `shared with LM`。DiT 的预热包含文本条件处理和去噪；解码器包含所有预热解码调用。各项工作并发进行，因此这些耗时之和不必等于实际总耗时。将多个组件一起加载的原生加载器会明确报告合计耗时。详细的加载器路径和事件仍保存在 `service.log` 中。

输出被重定向时，只显示一棵纯文本的最终模型树。`NO_COLOR` 禁用颜色；`TERM=dumb` 禁用光标更新。`--quiet` 隐藏进度；使用 `--json` 时，进度仍输出到标准错误。

`--json` 返回 `{"running":true,"readiness":"ready","host":"…"}`。已有服务会被复用；若服务正在预热，则等待预热完成。显式指定的模型和目录选项必须与运行中的配置匹配。配置不匹配，或旧版服务无法确认某个选项时，会报错：先停止服务，再用所需选项启动。选项只适用于本次启动，不会保存为默认值。

`--port` 为本次启动命令选择本地回环地址上的服务。后续命令必须使用对应的 `ACEMUSIC_HOST`；例如，在 8776 端口启动后，使用 `ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic service stop`。未指定 `--port` 时，使用常规的主机环境变量和默认端口。客户端无法在另一台机器上启动尚未运行的服务。

等待 `service start` 时按 Ctrl-C，客户端会以退出码 130 退出；已脱离客户端的服务会继续加载或运行。要同时停止该服务，请使用 `service stop`。并发的本地启动请求共用一把启动锁，并复用同一个服务。

`acemusic serve` 仍是前台入口：它占用终端，并在该终端输出日志；按 Ctrl-C 会关闭服务及其模型进程。代理选项 `--upstream-port` 仅适用于此前台入口。两种模式使用相同的服务实现，均可通过 `service stop` 关闭。
