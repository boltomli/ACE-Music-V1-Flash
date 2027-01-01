<a id="acknowledgements-and-third-party-code"></a>

# 致谢与第三方代码

[English](../../../ACKNOWLEDGEMENTS.md) · 简体中文 · [日本語](../../ja/docs/ACKNOWLEDGEMENTS.md) · [한국어](../../ko/docs/ACKNOWLEDGEMENTS.md)

<a id="acknowledgements"></a>

## 致谢

ACE Music V1 Flash 建立在前人的工作之上。感谢以下项目的贡献者：

| 项目 | 本模型采用的成果 |
| --- | --- |
| [Towards Looped Models Done Right](https://arxiv.org/abs/2610.23036)、[Part II](https://arxiv.org/abs/2610.06833) 和 [xLLM-Loop](https://github.com/ifm-ai/xllm-loop) | 循环 Transformer：入口层、多次经过的共享循环核心（每一遍开始前执行一次输入写入）以及出口层 |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-2B-Base) | 作为基础的 2B 语言模型架构，循环机制在其中实现 |
| [DSpark](https://arxiv.org/abs/2607.05147)（包含在 [DeepSpec](https://github.com/deepseek-ai/DeepSpec) 中） | 一次提出多个候选 token 的草稿模型 |
| [YuE2](https://arxiv.org/abs/2609.33757)（[代码](https://github.com/multimodal-art-projection/YuE)） | 用 ABC 记谱法的乐谱规划歌曲的方法、音乐 tokenizer 的训练方法以及 WildSongBench |
| [εar-VAE2](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE2) 和 [εar-VAE](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE) | 48 kHz 立体声音频的潜在表示，128 个通道、每秒 25 帧，由 DiT 写入、音频解码器读取 |
| [SheetSage2](https://arxiv.org/abs/2610.05336) 和 [MERT-v2](https://huggingface.co/m-a-p/MERT-v2-FullSong) | 将歌曲转成翻唱所依据的乐谱；MERT-v2 是其底层的音乐编码器 |
| [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) | 本项目的前身：在本地运行，由语言模型做构思，再交给 DiT 生成 |
| [flash-linear-attention](https://github.com/fla-org/flash-linear-attention) | PyTorch 后端的门控 delta 规则计算内核 |
| [MLX](https://github.com/ml-explore/mlx)、[vLLM](https://github.com/vllm-project/vllm)、[llama.cpp](https://github.com/ggml-org/llama.cpp) | 语言模型使用的三种运行时 |

<a id="third-party-code"></a>

## 第三方代码

C++ 后端基于 [llama.cpp](https://github.com/ggml-org/llama.cpp) 及其 ggml 库（MIT），构建时会下载固定版本。`src/cpp/src` 中的部分代码改编自 [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp)（MIT，参见 `src/cpp/src/acestep.cpp.LICENSE`）。网页使用 [abcjs](https://github.com/paulrosen/abcjs)（MIT）渲染乐谱。翻唱使用 [SheetSage2](https://huggingface.co/m-a-p/SheetSage2)（CC BY-NC 4.0），需要你自行安装。画封面使用 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)（MIT），安装画图模型时会下载固定版本。写词的模型在固定版本的 llama.cpp 上运行，安装写词模型时会下载。连接在线语言模型使用 Earendil Works 的 [pi](https://github.com/earendil-works/pi)（MIT），在设置里安装时会下载固定版本。剪辑页面使用 [Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0，参见 `src/web/vendor/mediabunny.LICENSE`）读取媒体文件。

<a id="composer-examples"></a>

## 创作页示例

**Flash** 合集保留了 200 个带编号的 SongBench 示例。创作页的其他合集使用 [ACE-Step 1.0](https://github.com/ace-step/ACE-Step/tree/74121a5d8a9af2fd651ba70869e78868442f6329/examples)（Apache 2.0）和 [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5/tree/6d467e4b5081ccb0abf1ec1bf4fdf9051a2d34b0/examples)（[MIT 声明](../../../../src/web/step-examples.LICENSE)）中的文本输入。我们提取了提示词和歌词，添加了来源标签，并根据描述推断出风格标签。原始元数据中有语言信息时，语言标签以其为准。使用示例卡片只会填入描述和歌词，不会改变所选模型和生成设置。

如需在本地评测，可以用 `python src/tools/import_prompt_examples.py --wsb PATH` 从本地的 `prompts.jsonl` 导入 [WildSongBench](https://huggingface.co/datasets/m-a-p/WildSongBench/tree/e361b85a8d7365d3079fa9647641a87ce3c8c5b5)。下一次调试构建会以 **YuE2 · WSB** 的名称包含这些提示词。该本地文件会被 Git 忽略，也不会进入正式发布的构建。

<a id="model-logos"></a>

## 模型标志

离线模型选择器使用 Flash 应用图标、[ACE-Step 项目标志](https://github.com/ace-step/ACE-Step-1.5/blob/main/assets/acestep_logo.png)（两个版本共用）和 [YuE2 项目标志](https://map-yue2.github.io/static/brand/yue-mark.svg)。YuE2 的 SVG 保留了原始署名和许可。ACE-Step 1.0 的图块反转了标志颜色，以区分两个版本。
