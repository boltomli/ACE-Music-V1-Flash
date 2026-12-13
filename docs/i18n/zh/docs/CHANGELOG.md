<a id="changelog"></a>

# 变更日志

[English](../../../CHANGELOG.md) · 简体中文 · [日本語](../../ja/docs/CHANGELOG.md) · [한국어](../../ko/docs/CHANGELOG.md)

ACE Music V1 Flash 的主要变更。版本号遵循[语义化版本](https://semver.org)规范。

<a id="unreleased"></a>

## 0.1.2

- 设置页显示当前后端、硬件和显存用量限制。可以调整音频显存预算和 vLLM 缓存，查看启动参数覆盖了哪些已保存的限制。编辑时会保留手动设置的 drafter 和音频编译开关。
- 用 `acemusic profile --save report.json` 保存性能报告及本次启动配置。修复了 PyTorch 返回不带前缀的 GPU 标识时，报告缺少显存数据的问题。
- 上传歌曲后，可以用转录的乐谱生成翻唱。重播、切歌和停止时，播放控件会跟随当前歌曲。重启后可以删除滞留在队列中的失效记录。
- T4、RTX 20 系列等 Turing 显卡默认使用 FP16。Transformers 会按已安装版本传入对应的缓存参数。
- vLLM、nano-vLLM 和 Transformers 在生成计划时会排除音乐 token。音频预读失败时，会保留原始错误并取消进行中的语言模型请求。

## 0.1.1

- 新增桌面端更新和命令行更新检查。Apple 芯片设备下载 MLX 量化语言模型。音频解码器在传入 GPU 前先转换为 FP16。

## 0.1.0

- `acemusic` 程序：命令行、后台服务、网页、曲库和 HTTP API。
- macOS、Linux 和 Windows 均可通过一行命令安装（`install.sh`、`install.ps1`）。
- 三种后端：Apple 芯片使用 MLX；NVIDIA 和 AMD GPU 使用 vLLM 和 PyTorch；其他设备使用基于 llama.cpp 和 ggml 的 C++ 后端。
- 支持流式生成、ABC 记谱法乐谱、根据转出的乐谱翻唱、从某处重新生成，以及导出 FLAC、MP3 和 WAV。
- 提供 `acemusic profile`，用于为电脑测速；`skills/acemusic` 中提供了智能体技能。
