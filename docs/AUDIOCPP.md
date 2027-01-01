# Optional audio.cpp backend

English · [简体中文](i18n/zh/docs/AUDIOCPP.md) · [日本語](i18n/ja/docs/AUDIOCPP.md) · [한국어](i18n/ko/docs/AUDIOCPP.md)

The recommended automatic backend stays selected until you change it. Use [audio.cpp](https://github.com/0xShug0/audio.cpp) for local text-to-audio models. The composer groups installed models by task. Choose a model and confirm the restart when the service is idle. Only one model runs at a time.

| Task | Example | Composer |
| --- | --- | --- |
| Music | Flash Q4 | Description, lyrics if supported, sampling and streaming controls |
| Text to speech | Supertonic 3 | Text, voice, speed and steps |
| Sound effects | MOSS-SoundEffect v2 | Sound description, exclusions, steps, guidance and length |

The app keeps drafts separate by task. The library and export formats are shared. The adapter converts audio to 48 kHz stereo. For covers, LoRA, editable scores and retakes, switch back to the appropriate native model. Transcription and voice cloning need different inputs and are outside this adapter. [Stem separation](#stem-separation) runs beside the selected model.

## Desktop setup

Setup offers Metal on Apple silicon and a portable CPU engine on Windows and Linux, with a second engine for [graphics cards](#graphics-cards). The app checks the engine against the SHA-256 in its distribution. The engine and model weights have separate licenses. [Model packages and licenses](catalog/models.md)

Follow the [model guide](MODELS.md#install-and-switch) to install a model from its card. Setup shows the combined size when known. For other repositories it checks the files when you start the download. If a lookup fails, check access to Hugging Face and click **Retry**. The source build below is optional.

## Graphics cards

On Windows and Linux, the desktop app runs audio.cpp models on the graphics card by itself: any NVIDIA, AMD or Intel card with at least 3 GB of its own memory. Setup adds a second engine for it, about 50 MB, next to the CPU engine. It uses Vulkan, which comes with the normal graphics driver. An app that already has the CPU engine fetches the second one in the background after an update.

If the engine crashes on the card, the app tries once more without the driver's matrix extensions, and then uses the processor until it is started again. A task that needs more graphics memory than is free runs on the processor. Speech models and computers whose graphics are part of the processor use the CPU engine.

Recipes do not change: `"backend": "cpu"` stands for the engines of the app. Add `"graphics": false` to a recipe to keep its model on the processor. The first task of a model takes longer, because the driver prepares its programs once.

| Model | Task | Processor | Card, first time | Card, afterwards | Graphics memory |
| --- | --- | --- | --- | --- | --- |
| HTDemucs | 60 s of a song | 77.8 s | 11.6 s | 4.3 s | 0.5 GB |
| MOSS-SoundEffect | a sound of 5 s | more than 30 min | 28.9 s | 17.0 s | 5.2 GB |

Measured on 2026-12-29 on Linux with an NVIDIA H100 (driver 580.196) and four threads of a Xeon Platinum 8468. AMD and Intel cards, and Windows with any card, have not been measured. A model that does not finish within 30 minutes is stopped with a message that says so.

## Install from the project checkout

Use Python 3.11 or newer, Git, CMake 3.20 or newer, Ninja and a C++ toolchain for your GPU. Point `--models` at the folder in Settings. For NVIDIA, change `metal` to `cuda` and install the CUDA development tools. Each `--add` is optional. Review the model licenses and [download sizes](../src/tools/audiocpp/catalog.json) first.

~~~sh
python3 src/tools/audiocpp/install.py --backend metal --models "$HOME/Downloads/ace_music_weights" --add flash-q4 --add supertonic --add moss-sfx
~~~

The installer compiles the [pinned revision](https://github.com/0xShug0/audio.cpp/commit/b677fc9b75177cc4cafb23a0912c0668f74039ee), checks model SHA-256 hashes and preserves existing recipes. Flash also has `flash-q8` and `flash-f16`. The bundled Supertonic recipe uses CPU. An opt-in [Flash patch](../src/tools/audiocpp/natural-duration.patch) lets the model plan and end a full song when you leave duration blank. Builds without this capability require an explicit Flash duration. Other families have their own defaults. A second patch, [task progress](../src/tools/audiocpp/task-progress.patch), lets the Studio show how many chunks, windows or segments a separator, transcriber or voice model has finished; a build without it shows the elapsed time without a percentage.

## Update or roll back

Set `COMMIT` to a trusted full 40-character upstream Git commit. Building a revision runs third-party code. The app never fetches an update to this engine automatically.

~~~sh
python3 src/tools/audiocpp/install.py --backend metal --revision "$COMMIT"
~~~

Builds live side by side in `~/.local/share/acemusic/audiocpp/<first 12 characters>`. In Settings, expand **Advanced · Inference engine**, choose **audio.cpp**, then expand **audio.cpp version**. Select the build and model, save and restart. To roll back, select `d6a633d1fdc0`. Use `--build-id` for a second configuration of a revision. A custom build must support the model, its device, `/v1/models?include_params=true` and the requested task endpoint. Missing capabilities can limit available controls.

## Add a compatible model

Create `MODELS/audio.cpp/<id>.json`. Use 1–64 ASCII letters, digits, hyphens or underscores for the ID. Paths are relative to the recipe directory or absolute. The local file may point to a GGUF or a model folder. Use `--families` at build time for a custom comma-separated list of upstream family IDs.

~~~json
{
  "family": "moss_soundeffect",
  "kind": "sfx",
  "backend": "metal",
  "path": "moss-soundeffect-v2-q8_0.gguf"
}
~~~

Use `kind` of `music`, `tts`, `sfx`, `sep` ([stem separation](#stem-separation)), or `midi`, `svc`, `svs` or `asr` ([Studio tools](#studio-tools)) and `mode` of `offline` (default) or `streaming`. For a family supporting several tasks, create one recipe per task. Only text-input models compatible with the server request format work. The UI exposes a validated subset of the model's parameters. A new family may need its own input mapping.

## Stem separation

A separation model splits a library song, generated or uploaded, into stems. It never replaces the generation model: for each song the service starts a private audio.cpp server with the separation recipe, sends it the song at the model's input rate, and stops it when the stems are back. The stems are stored with the song as 48 kHz stereo Opus at about 200 kbit/s; a download converts a stem to the song's download format. Open them in the page's [Studio](APP.md#the-studio), or use `acemusic separate SONG -o DIR`.

| `--add` | Family | Stems | Download | License |
| --- | --- | --- | --- | --- |
| `htdemucs` | `htdemucs` | drums, bass, other, vocals | 62 MB | MIT |
| `htdemucs-6s` | `htdemucs_6stems` | the four above, guitar, piano | 42 MB | MIT |
| `bs-roformer-sw` | `bs_roformer` | bass, drums, other, vocals, guitar, piano | 188 MB | Unclear: not stated by the checkpoint's publisher |
| `bs-roformer` | `bs_roformer` | vocals and the accompaniment | 173 MB | Apache-2.0 as listed by the GGUF repository; source undocumented |
| `mel-roformer` | `mel_band_roformer` | as the checkpoint defines | 252 MB | MIT |
| `dbs` | `dbs` | music, effects, speech, in mono (for film and video soundtracks) | 19 MB | Apache-2.0 |
| `deformer` | `deformer` | 12 stems: vocals, drums, bass, acoustic and electric guitar, piano, keys, strings, wind, sitar, pitched percussion, effects | 610 MB | CC-BY-NC-4.0 (non-commercial) |
| `deformer-s` | `deformer` | the same 12 stems, smaller | 184 MB | CC-BY-NC-4.0 (non-commercial) |

The page and the command show each license where the model is chosen. Measured with the 172 s song and the pinned build, one model at a time; time is the separation itself, and memory is the model process's peak (resident memory on the Mac, GPU memory on the H100):

| Model | Apple M5 Max, Metal | NVIDIA H100 80 GB, CUDA 13.1 |
| --- | --- | --- |
| `htdemucs` | 7.8 s, 2.0 GB | 7.5 s, 1.2 GB |
| `htdemucs-6s` | 12.7 s, 2.7 GB | 9.6 s, 1.2 GB |
| `bs-roformer-sw` | 34.7 s, 4.0 GB | 16.2 s, 2.0 GB |
| `bs-roformer` | 86.1 s, 1.0 GB | 21.7 s, 1.9 GB |
| `mel-roformer` | 19.0 s, 0.8 GB | 8.5 s, 1.8 GB |
| `dbs` | 52.6 s, 1.3 GB | 40.3 s, 1.3 GB |

On the Mac, a 240 s song took 10.9 s with HTDemucs and 51.4 s with BS-RoFormer-SW. DeFormer is much slower there: on 30 s of the same song with build `b677fc9b7517`, DeFormer M (F32) took 228.5 s and DeFormer S 94.2 s, about the speed audio.cpp's own DeFormer tests report for Metal (22.1 s and 5.5 s per window), so a three-minute song takes about 20 minutes with M. Its 12 stems add up to the mix at 23.8 dB SNR. On CUDA and ROCm, audio.cpp recommends the F32 packages listed here; the BF16 ones were not tested. DBS separates mono soundtracks: its three tracks are mono, so they add up to the mono mix (26.4 dB SNR on this song) but not to the stereo one.

A separation recipe has `kind` `sep` and an optional `sample_rate`, the rate the model reads (default 44100). Any audio.cpp family with the `sep` task works this way, including later ones: create its recipe and it appears in the Studio's model list. An optional `license` string is shown beside the model; without one the app shows the family's license when it knows it. A separation recipe is never offered as the generation model.

Stems that would peak above full scale are all stored at the same lower level, recorded as `scale`; multiplied by `1 / scale`, they add up to the song again. On the 172 s song the sum of the stems matched the mix at 31.2 dB SNR (HTDemucs) and 31.5 dB (BS-RoFormer-SW) before encoding, the models' own residual. Stored as Opus, the four HTDemucs stems add up to the mix at 22.4 dB SNR: Opus keeps what is heard, not the exact waveform. The other stereo models measured 20.5 to 22.1 dB the same way.

A CUDA build from `install.py` is compiled for the GPU in the machine. The default list of the audio.cpp build has only PTX for the A100 and H100, which the driver compiles when the program starts, and a driver older than the CUDA toolkit cannot: the server then stops at its first GPU operation with `the provided PTX was compiled with an unsupported toolchain`. Set `CUDAARCHS` to build for other GPUs.

## Studio tools

The Studio runs four more kinds of audio.cpp model on a song's tracks. Like separation, each runs in a private audio.cpp server for one task and never replaces the generation model, and only one such model runs at a time.

| `--add` | Family | Kind | Download | License |
| --- | --- | --- | --- | --- |
| `rosvot` | `rosvot` | `midi`: the notes a voice sings | 456 MB | Apache-2.0 (checkpoints), MIT (code) |
| `muscriptor` | `muscriptor` | `midi`: instruments and drums | 412 MB | CC-BY-NC-4.0 (non-commercial) |
| `dettato` | `dettato` | `midi`: instruments and drums | 75 MB | Apache-2.0 |
| `sheetsage2-cpp` | `sheetsage2` | `midi`: the vocal melody and an instrument line | 2708 MB | CC-BY-NC-4.0 (non-commercial) |
| `soulx-svc` | `soulx_singer` | `svc`: voice conversion | 1594 MB | Apache-2.0 |
| `seed-vc` | `seed_vc` | `svc`: voice conversion | 3121 MB | GPL-3.0 |
| `soulx-svs` | `soulx_singer` | `svs`: singing synthesis | 1174 MB | Apache-2.0 |
| `qwen3-asr` | `qwen3_asr` | `asr`: lyrics with word times | 3.6 GB with its aligner | Apache-2.0 (Qwen3-ASR and Qwen3-ForcedAligner) |
| `qwen3-asr-small` | `qwen3_asr` | `asr`: lyrics with word times | 2.3 GB with its aligner | Apache-2.0 (Qwen3-ASR and Qwen3-ForcedAligner) |

A recipe has `kind` `midi`, `svc`, `svs` or `asr`, an optional `sample_rate` and an optional `license`; any family with that task appears in the Studio's lists. The [App guide](APP.md#the-studio) describes how they are used. The license applies to what the model makes. Singing synthesis reads the notes with ROSVOT, so it needs both models, and it reads Mandarin lyrics with the Python package pypinyin. The desktop app adds pypinyin to its environments when it downloads `soulx-svs`, or at the first singing task; in a checkout, install `acemusic[singing]`.

- **Transcription** writes a MIDI file per track. ROSVOT reads at most about 160 s at once, so longer tracks are cut into pieces of up to 150 s at quiet moments and joined. SheetSage2 answers with timed notes instead of a MIDI file; they become two parts, the vocal melody and the instrument line.
- **Transcribing a vocal** keeps only the voice. A model that names several instruments (dettato names a voice, drums and others even in a vocal stem) keeps its voice part, or its busiest pitched part when none is named a voice; the drums it hears in a voice are consonants. Then notes outside the sung passages are dropped: a note stays when at least half of it falls where the Silero VAD (MIT, shipped with the engine build) hears a voice at threshold 0.15, or where the track is within 20 dB of its loud level. The VAD is trained on speech and misses much singing at its default threshold (it kept 150 of 351 ROSVOT notes on one vocal); the level test keeps held notes. Without the VAD, frames more than 40 dB below the loud level count as silence. On the 172 s song, dettato's vocal went from 863 notes in 4 parts to 592; ROSVOT's from 351 to 349.
- **Lyrics** come from Qwen3-ASR, which hears 30 languages and Chinese dialects, with word times from Qwen3-ForcedAligner, downloaded with it into the same package (`aligner` in the recipe). The Silero VAD cuts long tracks at pauses; the words are grouped into lines at the recognizer's punctuation, at pauses over 0.8 s, or every 24 characters of Chinese, Japanese or Korean and 64 of other scripts.
- **Voice conversion** takes the loudest 30 s of the reference voice. Seed-VC keeps the timing only within about 25 s, so it works in 25 s windows that overlap by 10 ms and skips silent ones; SoulX-Singer converts the whole track in one pass. The result is brought to the level of the original vocal.
- **Singing synthesis** reads the vocal's notes and word positions with ROSVOT, spreads the new lyrics over them phrase by phrase, and sings them with SoulX-Singer in the voice of one 6 to 16 s phrase of the reference. Lyrics are Mandarin plus vocables such as oh, yeah or la.

Measured with the 172 s song and build `d6a633d1fdc0`, one model at a time, through the service: times include loading the model. Memory is the model process's peak: resident memory on the Mac, GPU memory on the H100.

| Task | Model | Track | Apple M5 Max, Metal | NVIDIA H100 80 GB, CUDA |
| --- | --- | --- | --- | --- |
| Transcription | ROSVOT | vocals | 38.8 s, 1.7 GB | 6.5 s, 3.6 GB |
| Transcription | MuScriptor small | other | 12.7 s, 1.1 GB | 13.5 s, 1.2 GB |
| Transcription | MuScriptor medium | other | 26.6 s, 2.4 GB | 27.7 s, 2.1 GB |
| Transcription | MuScriptor large | other | not run | 58.8 s, 6.7 GB |
| Transcription | dettato | drums | 17.6 s, 4.1 GB | 8.7 s, 2.9 GB |
| Transcription | dettato | the whole song | 17.9 s, 4.2 GB | 7.4 s, 3.0 GB |
| Transcription | SheetSage2 | the whole song | 15.0 s, 5.4 GB | 12.0 s, 7.6 GB |
| Voice conversion | SoulX-Singer | vocals | 171.5 s, 2.6 GB on a 60 s clip | 42.5 s, 4.4 GB |
| Voice conversion | Seed-VC | vocals | 437 s | 106 s, 4.7 GB |
| Singing synthesis | ROSVOT and SoulX-Singer | vocals | 130 to 169 s, 2.0 GB | 29 to 47 s, 2.6 to 3.6 GB |

With build `b677fc9b7517` on the Mac, through the service: dettato on the vocal with the voice filter took 20.4 s and ROSVOT 40.6 s. Lyrics with Qwen3-ASR 1.7B took 11.6 s for the 172 s song; on a 140 s Mandarin song they took 12.6 s at 4.6% character error rate against the song's lyrics, and 6.2 s at 7.3% with the 0.6B model.

On both machines the same track gave the same notes within a few: ROSVOT 387 and 388, dettato 1487 and 1490 on the drums, SheetSage2 326 melody and 181 instrument notes on each. The converted and sung vocals have the original's length and follow its loudness over time (envelope correlation 0.91 to 0.94 for conversion, 0.79 to 0.83 for synthesis), and stay 21 to 39 dB below their sung level where the original is silent (21 dB with new lyrics, which move some syllables).

## CLI and API

~~~sh
acemusic serve --models "$HOME/Downloads/ace_music_weights" --audiocpp flash-q4
~~~

`--audiocpp-version ID` selects a build. A launch flag locks the model picker for that service. For a trusted external build, set `ACEMUSIC_AUDIOCPP_SERVER` to its absolute executable path. It takes precedence over the installed versions. Query `GET /api/info` for `audio_kind`, `audiocpp_fields` and capabilities. For a service running `moss-sfx`, send this to `POST /api/sessions`.

~~~json
{"caption":"Rain on a wooden roof","audiocpp_options":{"num_steps":100,"negative_prompt":"voices"}}
~~~

The service owns a private child process. Streaming recipes use the event endpoint even when live playback is off. Pausing discards the child process. Resuming replays the seed and checks the previous samples before appending. If a build or model produces different audio, start a new generation.
