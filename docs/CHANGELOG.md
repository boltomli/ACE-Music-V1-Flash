# Changelog

English · [简体中文](i18n/zh/docs/CHANGELOG.md) · [日本語](i18n/ja/docs/CHANGELOG.md) · [한국어](i18n/ko/docs/CHANGELOG.md)

Notable changes to ACE Music V1 Flash. Versions follow [Semantic Versioning](https://semver.org).

<a id="unreleased"></a>

## 0.1.2

- Settings shows the active backend, hardware and memory limits. You can adjust the audio budget and vLLM cache, and see when launch arguments override saved limits. Editing the form preserves manual drafter and audio compilation choices.
- Use `acemusic profile --save report.json` to save a benchmark with its launch settings. CUDA memory readings now work when PyTorch reports a GPU UUID without its prefix.
- Generate a cover from the transcribed score of an uploaded song. Playback controls follow the selected song during replay, switching and stopping. Stranded queue entries can be deleted after a restart.
- Turing GPUs such as the T4 and RTX 20 series use FP16 by default. Transformers now receives the cache argument supported by the installed version.
- The planning stage excludes music tokens on vLLM, nano-vLLM and Transformers. Audio prefetch failures report the original error and cancel the pending language model request.

## 0.1.1

- Added desktop updates and a CLI update check. Apple silicon downloads the MLX-quantized language model. The audio decoder converts to FP16 before transfer to the GPU.

## 0.1.0

- The `acemusic` program: command line, background service, web page, library and HTTP API.
- One-line install for macOS, Linux and Windows (`install.sh`, `install.ps1`).
- Three backends: MLX on Apple silicon, vLLM and PyTorch on NVIDIA and AMD GPUs, C++ on llama.cpp and ggml for other devices.
- Streaming generation, scores in ABC notation, covers from a transcribed score, retakes, and FLAC, MP3 and WAV export.
- `acemusic profile` to benchmark a computer, and an agent skill in `skills/acemusic`.
