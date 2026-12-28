# Results

English · [简体中文](i18n/zh/docs/RESULTS.md) · [日本語](i18n/ja/docs/RESULTS.md) · [한국어](i18n/ko/docs/RESULTS.md)

Quality and speed, in full. We measured every number in our own tables, and each can be measured again: see [Reproduce the results](REPRODUCE.md). The [comparison page](https://acemusic.ai/acemusic-v1-flash/) has every device and precision.

## Quality and speed overview

<p align="center">
  <img src="images/overview.png" alt="WildSongBench overall index against time to first audio for eleven systems: Flash is the fastest, and every system except Mureka 9 is both slower and lower" width="80%">
</p>

The figure places eleven systems by their WildSongBench overall index and their time to first audio. The quality and alignment indices are computed exactly as in YuE2 Appendix A.4: each metric is standardized by the mean and population standard deviation of the 15 systems in the YuE2 paper's Tables 1–2; quality is 2/3 z(SongBench mean) + 1/3 z(SongEval mean), alignment is the mean of z(MuQ-MuLan), z(AllMusicCaps) and z(Q3O), and both are mapped to 10–90 over those 15 systems together with Flash and YuE2. The overall index is the mean of the two. Flash takes the best of its eight measured recipes for each metric; YuE2 is our run with its released default VAE. Times are for one request of a song of about 180 s, excluding model loading; a system that returns the whole song at once plays its first audio when it finishes.

| System | Quality | Alignment | Overall | First audio (s) | Source of the time |
|---|---:|---:|---:|---:|---|
| **ACE Music v1 Flash** | 80.26 | **86.30** | 83.28 | **6.06** | H100, measured, streaming |
| Mureka 9 | 90.00 | 77.88 | 83.94 | 16 | web service, measured |
| Suno v6 | 80.00 | 85.07 | 82.54 | 7.7 | web service, measured |
| YuE2 | 77.28 | 85.10 | 81.19 | 54.7 | official model card, H800 |
| Suno v6 Wild | 75.42 | 85.41 | 80.42 | 7.7 | taken equal to Suno v6 |
| MM Music 2.6 | 71.06 | 70.41 | 70.74 | 102 | third-party API report |
| MM Music 3 | 70.25 | 64.40 | 67.33 | 245 | community report, RTX 4090, FP8, 8 steps |
| ACE-Step 1.5 | 59.71 | 74.07 | 66.89 | 7.1 | H100, measured, with the 1.7B planner |
| Muse | 59.09 | 62.32 | 60.70 | 42 | estimate: 0.6B LM at 25 Hz |
| HeartMuLa | 78.14 | 38.37 | 58.26 | 71 | H100, measured |
| LeVo 2 | 69.68 | 41.93 | 55.80 | 148 | official real-time factor 0.82 on H20 |

## Quality and prompt adherence

Every model gets only the description and the lyrics, with no classifier-free guidance. YuE2 and ACE-Step 1.5 XL are the official code with default settings (YuE2 with its current decoder, YuE2-Vae).

SongBench and SongEval: musicality and the mean of all axes. PQ: production quality (AudioBox Aesthetics). MuLan, AllMusicCaps, Q3O: match to the description. PER ↓: phoneme error rate of the sung lyrics.

**WildSongBench, 192 prompts** (94 Chinese, 98 English). Two songs per prompt, and the one with the lower PER is scored, as in the YuE2 paper.

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Flash | **5.743** | **6.582** | **4.231** | **4.291** | 8.205 | 0.449 | **0.433** | **4.791** | 0.0949 |
| Flash, with score | 5.659 | 6.517 | 4.217 | 4.273 | 8.218 | 0.452 | 0.431 | 4.729 | **0.0812** |
| YuE2, with score | 5.652 | 6.494 | 4.194 | 4.235 | **8.285** | **0.496** | 0.419 | 4.682 | 0.0830 |

Both Flash rows are the Mac release (MLX, 4-bit). Prompt by prompt, Flash is 0.083 higher than YuE2 on the SongBench mean (95% interval 0.043 to 0.122).

The server evaluation covers the fixed-depth weights at two passes (F2) and the weights trained at one, two and three passes (L1–L3). For cross-model comparisons of this run, Flash takes the best **system-level** value in each column over those four settings. Each source is named below. The Mac results above use their original inference path.

| Flash server, with score | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Best per metric | 5.6768 (L3) | 6.5085 (L3) | 4.2337 (L2) | 4.2881 (L3) | 8.2163 (L1) | 0.4721 (F2) | 0.4338 (L3) | 4.7868 (L1) | 0.0753 (F2) |

**WildSongBench, best of 8**, chosen by the rule of the YuE2 paper (appendix A.3); mean ± standard deviation over 1,000 resamples of the prompts.

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Flash, with score | 6.028 ± 0.031 | 6.744 ± 0.028 | **4.301 ± 0.019** | **4.353 ± 0.019** | 8.208 ± 0.017 | 0.469 ± 0.008 | **0.429 ± 0.010** | **4.778 ± 0.041** | 0.113 ± 0.013 |
| YuE2, with score | 6.028 ± 0.024 | 6.744 ± 0.020 | 4.254 ± 0.017 | 4.298 ± 0.015 | **8.294 ± 0.011** | **0.502 ± 0.008** | 0.409 ± 0.010 | 4.699 ± 0.047 | 0.117 ± 0.013 |

### ACE Song Bench (ASB)

The [200 benchmark prompts](../acemusic/data/examples.json) are also available through `acemusic examples`. They cover 160 vocal songs in 30 languages and 40 instrumentals. One song per prompt and no selection. PER covers the 64 Chinese and English songs, the two languages its phonemizer supports.

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Flash | **5.934** | **6.782** | **4.124** | **4.181** | 8.112 | 0.402 | **0.428** | **0.0907** |
| Flash, with score | 5.820 | 6.700 | 4.103 | 4.166 | 8.143 | **0.408** | 0.424 | 0.0993 |
| YuE2 | 5.776 | 6.632 | 4.071 | 4.115 | 8.191 | 0.398 | 0.400 | 0.0932 |
| YuE2, with score | 5.778 | 6.633 | 4.039 | 4.087 | **8.191** | 0.407 | 0.406 | 0.0946 |
| ACE-Step 1.5 XL | 4.984 | 5.899 | 3.470 | 3.513 | 7.924 | 0.358 | 0.383 | 0.1213 |

## The YuE2 paper's WildSongBench tables

The two tables below are copied from the [YuE2 paper](https://arxiv.org/abs/2609.33757) (tables 1 and 2), with our own rows added at the bottom of each for reading side by side. Same 192 prompts, same metrics, and the same rule: the lower-PER song of two per prompt. We did not run the paper's rows.

**Hosted systems** (paper table 1)

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Suno v5 | 5.9918 | 6.8721 | 4.3051 | 4.3579 | 8.1698 | 0.5428 | 0.4353 | 4.5907 | 0.0810 |
| Suno v4.5 | 5.8317 | 6.6995 | 4.3198 | 4.3666 | 8.2541 | 0.5022 | 0.3873 | 4.4149 | 0.0580 |
| Suno v5.5 | 5.8087 | 6.7150 | 4.1497 | 4.2152 | 8.1955 | 0.5089 | 0.3917 | 4.5914 | 0.0596 |
| Suno v6 | 5.6558 | 6.5562 | 4.2635 | 4.3086 | 8.1296 | 0.4916 | 0.4305 | 4.6258 | 0.0758 |
| Suno v6 Wild | 5.5644 | 6.4195 | 4.1716 | 4.2199 | 8.1785 | 0.4999 | 0.4316 | 4.5898 | 0.0745 |
| MM Music 2.6 | 5.4437 | 6.3222 | 4.0560 | 4.0985 | 8.1711 | 0.4251 | 0.3670 | 4.5688 | 0.2455 |
| Mureka 9 | 6.0488 | 6.9377 | 4.3619 | 4.4111 | 8.0226 | 0.4394 | 0.4102 | 4.6368 | 0.1169 |
| YuE2 (earlier decoder) | 5.9075 | 6.7316 | 4.2151 | 4.2625 | 8.2598 | 0.5068 | 0.4054 | 4.6819 | 0.0844 |
| YuE2, best of 8 (earlier decoder) | 6.2666 | 6.9632 | 4.2506 | 4.2960 | 8.2714 | 0.5051 | 0.3980 | 4.7009 | 0.0979 |
| *Ours:* YuE2 (current decoder) | 5.6515 | 6.4936 | 4.1935 | 4.2348 | 8.2848 | 0.4963 | 0.4194 | 4.6824 | 0.0830 |
| *Ours:* **Flash** | 5.7430 | 6.5823 | 4.2306 | 4.2908 | 8.2045 | 0.4486 | 0.4330 | 4.7912 | 0.0949 |
| *Ours:* **Flash, with score** | 5.6587 | 6.5165 | 4.2165 | 4.2732 | 8.2179 | 0.4523 | 0.4312 | 4.7290 | 0.0812 |

**Systems with public weights** (paper table 2)

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| YuE1 | 4.0847 | 4.9165 | 3.1524 | 3.2150 | 7.8683 | 0.2623 | 0.2882 | 3.7301 | 0.3638 |
| SongBloom | 3.4493 | 4.2350 | 3.2048 | 3.2051 | 8.1539 | 0.2697 | 0.1926 | 3.0287 | 0.1919 |
| LeVo 2 | 5.4590 | 6.3247 | 3.9819 | 4.0234 | 8.3966 | 0.3542 | 0.2680 | 3.9458 | 0.2612 |
| ACE-Step 1.5 | 5.1588 | 6.0118 | 3.8051 | 3.8465 | 8.0518 | 0.4372 | 0.3869 | 4.5809 | 0.0746 |
| HeartMuLa † | 5.4963 | 6.2483 | 4.5329 | 4.5519 | 8.2933 | 0.3823 | 0.2786 | 3.4907 | 0.1071 |
| DiffRhythm 2 | 4.4775 | 5.2428 | 3.4711 | 3.5245 | 7.9782 | 0.3782 | 0.3255 | 4.0870 | 0.1841 |
| Muse | 5.1692 | 6.0349 | 3.7362 | 3.7887 | 8.0517 | 0.3937 | 0.3466 | 4.4038 | 0.3342 |
| MM Music 3 | 5.3482 | 6.2830 | 4.0431 | 4.0994 | 8.2825 | 0.3928 | 0.3609 | 4.4362 | 0.0627 |
| YuE2 (earlier decoder) | 5.9075 | 6.7316 | 4.2151 | 4.2625 | 8.2598 | 0.5068 | 0.4054 | 4.6819 | 0.0844 |
| YuE2, best of 8 (earlier decoder) | 6.2666 | 6.9632 | 4.2506 | 4.2960 | 8.2714 | 0.5051 | 0.3980 | 4.7009 | 0.0979 |
| *Ours:* YuE2 (current decoder) | 5.6515 | 6.4936 | 4.1935 | 4.2348 | 8.2848 | 0.4963 | 0.4194 | 4.6824 | 0.0830 |
| *Ours:* YuE2, best of 8 (current decoder) | 6.0275 | 6.7437 | 4.2543 | 4.2982 | 8.2936 | 0.5017 | 0.4087 | 4.6992 | 0.1172 |
| *Ours:* **Flash** | 5.7430 | 6.5823 | 4.2306 | 4.2908 | 8.2045 | 0.4486 | 0.4330 | 4.7912 | 0.0949 |
| *Ours:* **Flash, with score** | 5.6587 | 6.5165 | 4.2165 | 4.2732 | 8.2179 | 0.4523 | 0.4312 | 4.7290 | 0.0812 |
| *Ours:* **Flash, with score, best of 8** | 6.0284 | 6.7444 | 4.3014 | 4.3533 | 8.208 | 0.4686 | 0.4289 | 4.7777 | 0.1131 |

† The paper notes that HeartMuLa used SongEval and AudioBox to filter and rank its fine-tuning data. Both YuE2 rows of the paper write a score first.

### YuE2's two decoders

YuE2 has two audio decoders: YuE2-Vae, which the released code uses by default, and the earlier YuE2-Vae-legacy. Its model card says the system benchmark scores were made with the legacy one and that the new one sounds better. SongBench prefers the legacy decoder: on the same YuE2 latents it scores about 0.2 higher (6.862 against 6.632 on our 200 prompts, 400 songs). That is about the size of the gap between the paper's 6.73 and the 6.49 we measure with the code as released. We ran the released YuE2 code in a clean environment and its output matched the official reference bit for bit.

So there are two fair readings, and Flash is compared with the current decoder in our own tables:

| YuE2 decoded with | YuE2 SongBench mean | Flash SongBench mean |
| --- | --- | --- |
| YuE2-Vae, the current default (measured by us) | 6.494 | 6.582 |
| YuE2-Vae-legacy (the paper) | 6.732 | 6.582 |

The same latents on our 200 prompts, for reference only:

| Model | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| YuE2, legacy decoder | 6.020 | 6.862 | 4.073 | 4.121 | 8.173 | 0.395 | 0.398 | 0.0875 |
| YuE2, legacy decoder, with score | 6.001 | 6.848 | 4.038 | 4.092 | 8.174 | 0.402 | 0.401 | 0.0945 |

<a id="passes-through-the-core"></a>

## Passes through the recurrent block

All rows below use the same 192 WildSongBench prompts, score planning and candidate selection.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/second-pass-dark.svg">
  <img src="images/second-pass-light.svg" alt="SongBench mean, Q3O and SongBench musicality for one, two and three passes" width="100%">
</picture>

| Weights and passes | SongBench mus. | SongBench mean | SongEval mus. | SongEval mean | PQ | MuLan | AllMusicCaps | Q3O | PER ↓ |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Fixed 2 | 5.5861 | 6.4519 | 4.2141 | 4.2773 | 8.1951 | 0.4721 | 0.4296 | 4.7621 | 0.0753 |
| Loop 1 | 5.6287 | 6.4633 | 4.1994 | 4.2560 | 8.2163 | 0.4652 | 0.4282 | 4.7868 | 0.0925 |
| Loop 2 | 5.6584 | 6.4840 | 4.2337 | 4.2859 | 8.2067 | 0.4712 | 0.4309 | 4.7409 | 0.0838 |
| Loop 3 | 5.6768 | 6.5085 | 4.2291 | 4.2881 | 8.2159 | 0.4703 | 0.4338 | 4.7562 | 0.0831 |

Loop 3 is highest on both SongBench columns, the SongEval mean and AllMusicCaps, Loop 2 on SongEval musicality, and Loop 1 on PQ and Q3O. The [per-configuration statistics](data/wsb-loop-depth.json) give each value's prompt-level sample variance and its bootstrap interval for all nine metrics. PER in that file is in percent.

## Speed

Ten prompts per machine (rows marked 4 songs ran four), one song at a time, streaming, models loaded. The real-time factor is the time for the whole song divided by its length.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/speed-dark.svg">
  <img src="images/speed-light.svg" alt="Time to first audio and real-time factor on eleven machines; every one is faster than real time" width="100%">
</picture>

<p align="center"><sub>Filled bar: mean without a score, whisker ± one standard deviation. Outlined bar: with a score written first. The table has every run.</sub></p>

The S5000 (with FP8 DiT MLP + FP16 decoder), the H20, the A800, the M5 Max and the RX 9070 XT were run with a score. Their filled bars are the same runs with the time of the score stage taken out (2.98 s, 1.44 s, 2.71 s, 4.57 s and 14.95 s): 2.9 s to first audio and a factor of 0.095 on the S5000, 4.4 s and 0.116 on the H20, 5.3 s and 0.159 on the A800, 6.1 s and 0.232 on the M5 Max, 14.1 s and 0.464 on the RX 9070 XT.

| Machine | Backend and precision | Score | First audio, s | Whole song, s | Song length, s | Real-time factor ↓ | Music tokens/s |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Apple M5 Max, 48 GB | MLX, 4-bit | with | 10.7 ± 1.4 | 55.4 ± 16.4 | 220 | 0.252 ± 0.022 | 122 |
| Apple M5 Max, 48 GB | MLX, 8-bit | with | 13.1 ± 1.8 | 64.5 ± 14.0 | 220 | 0.293 ± 0.022 | 105 |
| Apple M5 Max, 48 GB | MLX, 16-bit | with | 16.9 ± 1.3 | 72.0 ± 14.4 | 217 | 0.332 ± 0.018 | 93 |
| Apple M5 Max, 48 GB | MLX, 4-bit, whole song at once | with | — | 42.1 ± 11.4 | 220 | 0.192 ± 0.007 | 321 |
| RTX 5090, 32 GB | vLLM, INT4 (4 songs) | without | 4.4 ± 0.3 | 24.1 ± 5.6 | 188 | 0.127 ± 0.010 | 212 |
| RTX 5090, 32 GB | vLLM, INT4 (4 songs) | with | 7.0 ± 1.0 | 26.2 ± 5.3 | 173 | 0.150 ± 0.013 | 196 |
| RTX 4090, 24 GB | vLLM, INT4 (4 songs) | without | 5.9 ± 0.5 | 35.9 ± 8.0 | 202 | 0.177 ± 0.012 | 151 |
| RTX 4090, 24 GB | vLLM, INT4 (4 songs) | with | 9.2 ± 1.4 | 38.2 ± 10.5 | 189 | 0.201 ± 0.017 | 145 |
| RTX 3080 Ti, 12 GB | vLLM, INT4 (4 songs) | without | 6.9 ± 0.7 | 52.1 ± 8.9 | 185 | 0.280 ± 0.020 | 98 |
| RTX 3080 Ti, 12 GB | vLLM, INT4 (4 songs) | with | 18.6 ± 0.6 | 67.9 ± 8.0 | 202 | 0.335 ± 0.020 | 99 |
| RTX 5060 Laptop, 8 GB, Windows | vLLM, INT4, low-memory mode (4 songs) | without | 12.0 ± 1.5 | 103.2 ± 21.8 | 182 | 0.564 ± 0.060 | 49 |
| RTX 5060 Laptop, 8 GB, Windows | vLLM, INT4, low-memory mode (4 songs) | with | 31.5 ± 5.4 | 121.7 ± 22.7 | 181 | 0.668 ± 0.058 | 49 |
| RTX 2080 Ti, 11 GB | C++ with CUDA, INT4 (4 songs) | without | 9.4 ± 1.0 | 87.6 ± 11.1 | 186 | 0.469 ± 0.038 | 77 |
| RTX 2080 Ti, 11 GB | C++ with CUDA, INT4 (4 songs) | with | 22.7 ± 2.8 | 107.5 ± 17.6 | 200 | 0.535 ± 0.035 | 77 |
| NVIDIA A100, 40 GB | vLLM, INT4 (4 songs) | without | 6.9 ± 0.5 | 39.3 ± 8.0 | 198 | 0.198 ± 0.009 | 138 |
| NVIDIA A100, 40 GB | vLLM, INT4 (4 songs) | with | 17.3 ± 2.1 | 47.9 ± 7.8 | 191 | 0.251 ± 0.016 | 138 |
| NVIDIA H20 | vLLM, INT4 (4 songs) | with | 5.9 ± 0.7 | 22.7 ± 4.8 | 184 | 0.123 ± 0.009 | 324 |
| NVIDIA A800, 80 GB | vLLM, INT4 (4 songs) | with | 8.0 ± 1.2 | 33.2 ± 5.8 | 192 | 0.172 ± 0.012 | 167 |
| AMD Radeon RX 9070 XT, 16 GB, Linux | vLLM, INT4, PyTorch on ROCm (4 songs) | with | 29.1 ± 3.7 | 109.3 ± 25.8 | 204 | 0.532 ± 0.056 | 62 |
| MTT S5000, 80 GB, Linux | vLLM, BF16, PyTorch on MUSA (4 songs) | with | 14.2 ± 1.6 | 56.1 ± 11.1 | 186 | 0.301 ± 0.015 | 99 |
| MTT S5000, 80 GB, Linux | vLLM, INT4, MUSA (FP8 DiT MLP + FP16 decoder, 4 songs) | with | 5.8 ± 0.9 | 21.4 ± 2.5 | 207 | 0.104 ± 0.004 | 293 |
| MTT S5000, 80 GB, Linux | vLLM, FP8, MUSA (FP8 DiT MLP + FP16 decoder, 4 songs) | with | 5.9 ± 0.7 | 21.5 ± 1.8 | 194 | 0.111 ± 0.004 | 276 |
| MTT S5000, 80 GB, Linux | vLLM, BF16, MUSA (FP8 DiT MLP + FP16 decoder, 4 songs) | with | 6.0 ± 0.4 | 22.1 ± 3.7 | 187 | 0.118 ± 0.006 | 255 |

For reference: ACE-Step 1.5 XL through acestep.cpp on the same M5 Max takes 40.7 ± 11.0 s for a whole song (no streaming); YuE2's model card reports 71.0 s for a 215 s song on an RTX 4090, which we have not run.
