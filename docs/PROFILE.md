# Benchmark this computer: `acemusic profile`

English · [简体中文](i18n/zh/docs/PROFILE.md) · [日本語](i18n/ja/docs/PROFILE.md) · [한국어](i18n/ko/docs/PROFILE.md)

By default the benchmark makes four complete songs. Run `acemusic profile`, or open **Performance profile** in the page and press **Start benchmark**. In an interactive terminal the CLI first shows the device, backend, precision and songs it will use; press Enter to start or q to quit. Scripts pass `--yes`. The CLI and the page attach to the same job.

## Run it

Run `acemusic profile` or open **Performance profile** in the workbench. The default runs four fixed songs once on the selected backend, using the lowest installed LM precision and single-request streaming. In an interactive terminal, review the detected device and recipe, then press Enter to run. The workbench lets you pick individual songs, devices and recipes under **Customize test**. Use `acemusic profile --full` to compare precisions, streaming and whole-song generation, and AR concurrency 1, 2 and 4 on that backend. A confirmed LM memory limit skips larger configurations. Missing weights and unsupported batching appear in the report.

```sh
acemusic profile -o report.json
acemusic profile --show latest -o report.md
acemusic profile --show reference
acemusic profile --list
acemusic profile --show latest --compare PREVIOUS_REPORT_ID
```

The [local workbench](http://127.0.0.1:23765/#profile) shows progress, time to first audio and completion, LM/DiT/decoder timing, RTF, memory peaks, per-song results and historical comparisons. The fixed reference prompts and seeds are ten songs in eight languages plus instrumentals; each model chooses its song duration. The service saves `report.json` and `report.md` under `AUDIO_DIR/profiles/ID/`. Closing the page leaves the benchmark running. The Stop button or Ctrl-C in the CLI that started it preserves a partial report. `acemusic profile --show reference` shows the bundled M5 Max reference measurements; see the [benchmark plan and metric definitions](PROFILE.md).

## Default run

1. Detect the computer and the installed weights, and choose one backend: MLX on Apple silicon, PyTorch audio with vLLM on CUDA and on an AMD GPU under Linux, PyTorch audio with the captured-graph language model (`nanovllm`) on an AMD GPU under Windows, the C++ backend on other devices. A backend the service was started with takes precedence. When GGUF files are also installed, only the chosen backend is measured. When no backend can start, the command names the reason each one gave — a missing weight file, or a missing package in the interpreter — instead of only that nothing matched.
2. Take the lowest installed language-model precision, starting from INT4, and warm it up once on its own. Then run the four fixed songs one after another, streaming, one request at a time, and record the plan, score (ABC) and music-token stages, the DiT, the decoder, first audio, completion and memory.
3. The four songs come from the ten reference songs: 01 (English), 03 (Chinese), 07 (French) and 10 (instrumental), with their lyrics and seeds. Each model chooses the song's length.

## Full comparison

`acemusic profile --full` runs the whole matrix. In the page, **Customize test** picks any available device and backend, language-model precisions, streaming or whole-song generation, concurrency, and any of the ten reference songs. A comparison reuses the chosen songs on one backend. It measures INT4, INT8, then BF16 (F16 on the C++ backend), streaming then whole-song, and concurrency 1, 2 and 4 in each mode, skipping what the backend does not support. With the default four songs on a backend that supports everything this is 18 groups and 72 songs.

## Failures and skipped configurations

- An actual allocation failure is recorded as out of memory, with the song, stage, diagnostics and everything measured so far. A process exit or the device's memory size alone does not count as out of memory.
- When a precision has already run out of memory while loading the language model or with a single request, larger precisions on the same route are skipped. If INT8 fails there, BF16 shows "skipped" with INT8's reason.
- When several concurrent requests run out of memory at one precision and mode, higher concurrency is skipped; a single request at a higher precision is still tried. Out-of-memory results for audio, whole songs or long songs stay with that result, and the other songs and modes continue.
- Missing weights, a missing environment, an unsupported backend feature, a run error and a user stop are each marked. A configuration that falls back partway is a different configuration and is measured as one.

## What the report measures

| What | How it is measured and compared |
| --- | --- |
| Start | Model loading and warmup timed separately for each set of weights; the warmup song is not one of the measured songs |
| Language model | For each of the three stages: output tokens, time, wait for the first tokens, tokens per second for one request. Overall throughput divides all tokens by the wall-clock time the stage was actually running, counting overlaps once |
| Audio | First playable audio, completion, actual audio length, streaming windows and the estimated playback wait, DiT and decoder time; export is timed separately |
| Concurrency | How long all four songs take to finish their tokens and their audio, the throughput gain over one request in the same configuration, and the real group sizes |
| Resources | The GPU's memory, or a Mac's unified memory. Device memory is sampled before each precision's models start; the highest sample during loading, warmup and generation minus that baseline is the peak increase. Changes by other programs on the device are included. Older reports without a baseline show only the device-wide peak. Model-process RSS and the sampling source are listed too. On a Mac, the sum of each model process's lifetime physical peak (including Metal) is shown beside the physical memory peak sampled at one moment |
| Summary | Mean ± sample standard deviation over the songs of actual length, first audio, completion and RTF. Single-song speed is 1 ÷ mean RTF; batch speed is the total audio length divided by the group's wall-clock time. Only complete, successful results under the same conditions are ranked |

The Rust service runs one exclusive benchmark when it is idle and releases its resident models for it. The benchmark uses the real generation pipeline and removes the songs it made afterwards. The JSON report updates as it runs, and a Markdown copy is saved at the end. The page shows progress, a timeline from first audio to completion, the language-model, DiT and decoder breakdown of a single whole song, the configurations side by side and every song. The CLI shows the same report with text progress and compact tables.

While a song runs, the page reads its plan, score and music-token counts and computes tokens per second from consecutive readings; each stage keeps its average once it ends. When the first audio can play, a white tick appears on the song's bar and on the three stage tracks. The per-song bars run from the request to the first playable window. Clicking a song opens the same timeline as the song page, where hovering, clicking or focusing a window shows its frames and time. The plan, score and music stages each have a fixed colour. The speed view draws each stage's per-song mean, ± one sample standard deviation and the active request's stage average on one scale. The × closes the panel; opening it again reattaches to a running job.

## Running and repeating

- Run `acemusic profile`, or open **Performance profile** in the [local page](http://127.0.0.1:23765/#profile). Both attach to a running job, and stopping keeps what was measured.
- The service saves `report.json` and `report.md` under `profiles/<ID>/` in the songs folder. The page downloads both; `acemusic profile --show latest -o report.md` (or `-o report.json`) saves a copy. **Compare with**, or `acemusic profile --show latest --compare PREVIOUS_ID`, compares batch speed, the three stages' tokens per second and memory peaks for the same configurations. Comparing device memory needs the same GPU and sampling method.
- The songs' identities, original numbers and seeds are in [suite-v3.json](../acemusic/profile/suite-v3.json). Before a run, a content hash checks the full lyrics, descriptions and order. Each stage's single-request tokens per second includes the wait for the first tokens; the decoding rate after them is in the sample details.
- On one backend every precision change reloads the models and warms them up for 8 seconds. The six groups of a full comparison share those loaded models. Extra preparation the first time a concurrency or whole-song shape is used stays in that group. The four songs' token time runs from the group's start to the end of the last music-token stage, including waits between groups. Each stage's overall tokens per second uses only the time that stage was active.
- Model-process RSS includes the worker and its children. The device memory curve samples the whole device, other programs included; Macs use unified memory. Missing values are shown as a dash. The streaming playback wait is estimated from when audio was published.
- If the service has models loaded, the benchmark releases them first and restores the previous configuration afterwards. When the CLI starts the service for a benchmark, the models load on demand as usual. Temporary songs are removed per configuration; the full report keeps the versions, inputs, configurations, samples and results.
