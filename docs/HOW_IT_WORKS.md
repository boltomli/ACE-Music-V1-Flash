# How ACE Music V1 Flash works

English · [简体中文](i18n/zh/docs/HOW_IT_WORKS.md) · [日本語](i18n/ja/docs/HOW_IT_WORKS.md) · [한국어](i18n/ko/docs/HOW_IT_WORKS.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/pipeline-dark.svg">
  <img src="images/pipeline-light.svg" alt="Description and lyrics pass the language model, the DiT and the audio decoder; streamed windows overlap" width="100%">
</picture>

*Figure 1. Top: three models in sequence. Orange is the language model and what it writes (a plan, an optional score in ABC notation drawn dashed, then music tokens); blue is the audio side, the DiT and the audio decoder. Bottom: streaming on one axis of frames, 25 per second of song. The DiT renders the first window as soon as 768 frames of tokens exist, so playback starts while the language model is still writing. Each later window renders 256 frames again (light blue) so that it continues the audio already heard, and adds 512 new frames (blue).*

The paper, [ACE Music v1 Flash: Loop Is All You Need for SOTA Music Generation](https://arxiv.org/abs/2612.40640), covers the model, its training and the evaluation in full. This page is the short version.

Three models run one after another. The language model writes the song as a sequence of music tokens, the DiT turns those tokens into an audio latent, and the audio decoder turns the latent into sound.

**1. The language model plans, then writes.** It is a 2B Qwen3.5-style model and produces one continuous text in three stages:

- *Plan*: tempo, key, metre and length, decided from your description.
- *Musical score* (optional): the melody and harmony in ABC notation. You can read it, edit it, and have the audio follow your edit.
- *Music tokens*: 25 tokens for each second of audio, from a vocabulary of 32,768. These fix what the song is: its melody, rhythm, voice and arrangement.

Each stage may only produce its own kind of token, so the model cannot drift from text into music tokens or back.

**2. The DiT renders the tokens.** A 2B diffusion transformer, trained with flow matching, turns the music tokens together with your description and lyrics into a latent of 128 channels at 25 frames per second. It needs 16 evaluations of the model per window.

**3. The audio decoder makes sound.** A convolutional decoder predicts a spectrum from the latent and an inverse STFT turns it into 48 kHz stereo.

**Streaming.** The DiT does not wait for the whole song. As soon as 768 frames of tokens exist (30.72 seconds), the first window is rendered and played. Each later window starts 256 frames back, so that it continues the audio already heard instead of starting cold, and adds 512 new frames.

## The looped transformer

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/loop-dark.svg">
  <img src="images/loop-light.svg" alt="One token passes the eight prelude layers, the eight recurrent-block layers twice, and the eight coda layers" width="100%">
</picture>

*Figure 2. The default two-pass configuration, one token at a time (the dot). Each block is eight layers; a filled bar is a layer with full attention, an outlined bar a layer with gated linear attention. Orange marks the recurrent block, the only part that runs twice. After the first pass the result goes back to the input write (+), which mixes it with the prelude's output, and the second pass refines it with the same weights. 24 layers of weights give 32 layers of computation.*

The language model follows the prelude–recurrent block–coda layout of [Towards Looped Models Done Right](https://arxiv.org/abs/2610.23036): eight prelude layers, eight shared recurrent-block layers and eight coda layers. Selecting one, two or three passes through the recurrent block gives 24, 32 or 40 layer evaluations per token. Every pass uses the same weights and keeps its own attention and recurrent state.

The model was trained at all three depths. Its one-pass SongBench mean was 6.463 and its three-pass mean was 6.509 on WildSongBench with score planning. The loop comparison in RESULTS.md gives all nine metrics.

Three of every four layers use gated linear attention, which keeps a fixed-size state for each layer instead of looking back over all earlier tokens. Every fourth layer uses full attention. This keeps a song of several thousand tokens cheap to continue.

## The draft model

Writing 25 tokens per second of music one at a time is the slow part. A small draft model, DSpark, reads the language model's internal state and proposes several tokens at once. The language model checks them in a single pass and keeps the ones it would have sampled itself, so the result follows the same distribution as writing token by token. On an M5 Max with the C++ backend this raised the music stage from 81 to 166 tokens per second.

## Processes and backends

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/processes-dark.svg">
  <img src="images/processes-light.svg" alt="Entry points talk to the Rust service, which drives a Python executor and two model workers" width="100%">
</picture>

*Figure 3. Processes. Grey boxes hold no model: every entry point talks to the Rust service, which owns HTTP, the queue and the library, and the service drives one Python executor over JSON lines. The executor keeps two resident workers, the language model (orange) and the DiT with the audio decoder (blue). Each worker runs on one of three backends, chosen from the hardware: MLX on Apple silicon, vLLM and PyTorch on NVIDIA and AMD GPUs, llama.cpp and ggml elsewhere.*

The Rust service owns HTTP, the queue, song state and the library. A Python executor owns the model options, the inference stages, the music-token timeline, streaming windows and computation checkpoints, and drives the resident model workers. The [executor protocol](ENGINE_PROTOCOL.md) describes the messages between them and which side writes which file.
