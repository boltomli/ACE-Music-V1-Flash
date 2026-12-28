<a id="how-ace-music-v1-flash-works"></a>

# ACE Music V1 Flash 的工作原理

[English](../../../HOW_IT_WORKS.md) · 简体中文 · [日本語](../../ja/docs/HOW_IT_WORKS.md) · [한국어](../../ko/docs/HOW_IT_WORKS.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../../images/pipeline-dark.svg">
  <img src="../../../images/pipeline-light.svg" alt="描述和歌词依次经过语言模型、DiT 和音频解码器；流式生成的窗口相互重叠" width="100%">
</picture>

*图 1。上半部分：三个模型依次运行。橙色表示语言模型及其生成内容，包括构思、可选的 ABC 记谱法乐谱（虚线框）和随后的音乐 token；蓝色表示音频部分，包括 DiT 和音频解码器。下半部分：流式生成共用一条帧时间轴，每秒歌曲对应 25 帧。音乐 token 累积到 768 帧后，DiT 立即渲染第一个窗口，因此开始播放时，语言模型还在继续生成。后续每个窗口会重新渲染 256 帧（浅蓝色），以衔接已经听到的音频，再新增 512 帧（蓝色）。*

模型、训练和评测的完整内容见论文 [ACE Music v1 Flash: Loop Is All You Need for SOTA Music Generation](https://arxiv.org/abs/2612.40640)，本页是简要说明。

三个模型依次运行。语言模型将歌曲写成音乐 token 序列，DiT 将这些 token 转换为音频潜在表示，音频解码器再将潜在表示转换为声音。

**1. 语言模型先构思，再写作。** 这是一个 2B 模型，采用 Qwen3.5 风格架构，分三个阶段生成一段连续文本：

- *构思*：根据你的描述确定速度、调性、拍号和时长。
- *乐谱*（可选）：以 ABC 记谱法表示旋律和和声。你可以阅读和编辑乐谱，让生成的音频遵循你的修改。
- *音乐 token*：每秒音频对应 25 个 token，词表大小为 32,768。这些 token 确定了歌曲的旋律、节奏、人声和编曲。

每个阶段只能生成对应类型的 token，避免模型在文本与音乐 token 之间随意切换。

**2. DiT 渲染 token。** 这是一个通过流匹配训练的 2B 扩散 Transformer，将音乐 token 连同你的描述和歌词转换为 128 通道、每秒 25 帧的潜在表示。每个窗口需要运行模型 16 次。

**3. 音频解码器生成声音。** 卷积解码器根据潜在表示预测频谱，再通过逆 STFT 将频谱转换为 48 kHz 立体声。

**流式生成。** DiT 无需等到整首歌生成完毕。音乐 token 一旦累积到 768 帧（30.72 秒），就会渲染并播放第一个窗口。后续每个窗口的起点向前回退 256 帧，用已有音频作为上下文，衔接已经听到的部分，再新增 512 帧。

<a id="the-looped-transformer"></a>

## 循环 Transformer

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../../images/loop-dark.svg">
  <img src="../../../images/loop-light.svg" alt="一个 token 经过八个入口层、运行两遍的八个核心层和八个出口层" width="100%">
</picture>

*图 2。默认的两遍配置，每次处理一个 token（图中的圆点）。每个模块包含八层；实心条表示全注意力层，空心条表示门控线性注意力层。橙色标出核心部分，只有这一部分运行两遍。第一遍运行后，结果返回输入写入处（+），与入口层的输出混合；第二遍使用相同的权重进一步细化结果。24 层权重实现了 32 层计算。*

语言模型采用 [Towards Looped Models Done Right](https://arxiv.org/abs/2610.23036) 的“入口层–循环核心–出口层”结构，包含八个入口层、八个共享核心层和八个出口层。选择让核心运行一遍、两遍或三遍，每个 token 就分别需要进行 24、32 或 40 层计算。每遍核心循环使用相同的权重，同时保留各自独立的注意力状态和循环状态。

模型在全部三种深度下训练。在 WildSongBench 上启用乐谱时，运行一遍的 SongBench 均分为 6.463，运行三遍为 6.509。[核心循环对比](RESULTS.md#passes-through-the-core)列出了全部九项指标。

每四层中有三层使用门控线性注意力，为每层维护固定大小的状态，无需回看此前所有 token。余下的一层使用全注意力。因此，即使一首歌已有数千个 token，继续生成的计算开销仍然较低。

<a id="the-draft-model"></a>

## 草稿模型

音乐每秒对应 25 个 token，逐个生成这些 token 是耗时较长的环节。小型草稿模型 DSpark 读取语言模型的内部状态，一次提出多个候选 token。语言模型在一次前向计算中检查这些候选，保留自己也会采样得到的 token，因此结果与逐个生成 token 时遵循相同的分布。在 M5 Max 上使用 C++ 后端时，这让音乐阶段的生成速度从每秒 81 个 token 提升到了每秒 166 个 token。

<a id="processes-and-backends"></a>

## 进程与后端

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="../../../images/processes-dark.svg">
  <img src="../../../images/processes-light.svg" alt="各入口与 Rust 服务通信，Rust 服务驱动一个 Python 执行器和两个模型工作进程" width="100%">
</picture>

*图 3。进程结构。灰色框中的进程不加载模型：所有入口都与 Rust 服务通信，由 Rust 服务负责 HTTP、队列和曲库，并通过逐行 JSON 消息驱动一个 Python 执行器。执行器维持两个常驻工作进程，分别运行语言模型（橙色），以及 DiT 和音频解码器（蓝色）。每个工作进程根据硬件选择三种后端之一：Apple 芯片使用 MLX，NVIDIA 和 AMD GPU 使用 vLLM 和 PyTorch，其他硬件使用 llama.cpp 和 ggml。*

Rust 服务负责 HTTP、队列、歌曲状态和曲库。Python 执行器负责模型选项、推理阶段、音乐 token 时间轴、流式窗口和计算检查点，并驱动常驻模型工作进程。[执行器协议](ENGINE_PROTOCOL.md)说明了两者之间的消息，以及各文件由哪一方写入。
