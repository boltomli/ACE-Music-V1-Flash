<a id="acemusic-cli-reference"></a>

# acemusic CLI リファレンス

[English](../../../../../../skills/acemusic/references/cli.md) · [简体中文](../../../../zh/skills/acemusic/references/cli.md) · 日本語 · [한국어](../../../../ko/skills/acemusic/references/cli.md)

コンパイル済みの Rust CLI から生成したリファレンスです。`serve` は、Rust 製のネイティブ HTTP サービスを実行し、キュー、ジョブの状態、ライブラリを管理します。モデルの実行とハイパーパラメーターは引き続き Python 側で扱います。ネイティブプログラムは Python パッケージとは別にインストールしてください。`acemusic setup` は、モデルを読み込まずに、uv で共通の推論環境を準備します。オプションの MusicXML エクスポートには変換ツールを使用します。

`ACEMUSIC_PYTHON` で開発用の環境を明示的に指定できます。指定しない場合は、準備済みの管理対象ランタイムがシェルの環境より優先されます。既存の wheel またはソースからインストールした環境も引き続き使用できます。ネイティブプログラムを単体でインストールした場合は、ローカルサービスを初めて起動するときにランタイムを準備します。すでに稼働しているサービスを利用する場合、ローカルに Python クライアントは必要ありません。

共通の動作については、[サービスガイド](service.md)と[ワークフロー](workflows.md)を参照してください。

```text
ACE Music V1 Flash: songs on this computer

Usage: acemusic [COMMAND]

Commands:
  setup       Prepare the shared Python environment with uv; does not start models
  hardware    Show this computer's GPU and the launch configuration chosen for it
  update      Check whether a newer release of ACE Music is published
  download    Download the model files this computer's configuration loads
  serve       Run the resident service in the foreground
  service     Start or stop the resident model service
  run         Make a song and save its audio
  plan        Write only the plan, as a file to edit for run --plan
  profile     Benchmark four fixed songs on the selected backend
  examples    List built-in or saved example prompts
  prompt      Save or delete a reusable prompt
  list        List the song library
  show        Show song details, lyrics and score
  score       Read, transcribe or export a song's score
  lyrics      Time a song's lyrics to its singing, as an LRC file
  separate    Split a library song into stems with an audio.cpp separation model
  picture     Draw artwork or video clips for a library song with an image or video model on this computer
  video       Make a music video of a library song, drawn from its sound
  project     Edit a film of songs, stems, speech, sounds, pictures, videos, themes, texts and code on many tracks
  mcp         Serve these commands as tools to an assistant such as ChatGPT or Claude (MCP over standard input and output)
  ps          Show model and task status without starting models
  pause       Pause a generation from another terminal or script; keep models loaded
  stop        Stop a song; keep models loaded (use service stop to exit the service)
  resume      Resume a paused song
  retake      Keep a prefix and regenerate the rest
  replace     Write part of a finished song again, insert music or cut a part out
  remix       Make a song again in another style, with its melody and words
  encode      Encode an uploaded song so it can be retaken or rendered again
  reference   Prepare a song as the voice or the style of new songs
  rerender    Make a finished song's audio again from its music tokens
  export      Save a song's audio
  upload      Add an audio file to the library
  edit        Change song title or uploaded lyrics/description
  sheetsage2  Check or configure SheetSage2

Options:
  -V, --version  
  -h, --help     Print help

ACEMUSIC_HOST selects the service. ps only checks status. Built-in examples work offline.
```

<a id="setup"></a>

## setup

```text
Prepare the shared Python environment with uv; does not start models

Usage: acemusic setup [OPTIONS]

Options:
      --json                   Print one JSON result
  -q, --quiet                  Suppress progress on stderr
      --model <model>          Generation model (default flash) [possible values: flash, ace-step-1.5, yue2, ace-step-1.0]
      --step-lm <step-lm>      ACE-Step 1.5 LM size (default 4B) [possible values: 0.6B, 4B]
      --step-vae <step-vae>    ACE-Step 1.5 VAE (default official) [possible values: official, scragvae]
      --step-dit <step-dit>    ACE-Step 1.5 DiT (default xl-sft). Repeat to install multiple weights [possible values: turbo, sft, xl-turbo, xl-sft]
      --sheetsage2             Include SheetSage2 and MERT for covers (non-commercial)
      --audio-encoder          Include the audio encoder for uploaded songs, the Hissyfilter and the BF16 language model (research, learning and personal use only)
      --models <models>        Folder to download into; defaults to the saved models folder
      --source <source>        Where to download from; auto takes the source that answers best, Hugging Face first [default: auto] [possible values: auto, huggingface, modelscope]
      --precision <precision>  Language model precision instead of the choice for this GPU [possible values: bf16, int8, int4, fp8, mxfp8]
      --with-drafter           Enable DSpark for the selected LM; prepare the vLLM music drafter locally
  -h, --help                   Print help
```

<a id="hardware"></a>

## hardware

```text
Show this computer's GPU and the launch configuration chosen for it

Usage: acemusic hardware [OPTIONS]

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="update"></a>

## update

```text
Check whether a newer release of ACE Music is published

Usage: acemusic update [OPTIONS]

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="download"></a>

## download

```text
Download the model files this computer's configuration loads

Usage: acemusic download [OPTIONS]

Options:
      --json                   Print one JSON result
  -q, --quiet                  Suppress progress on stderr
      --model <model>          Generation model (default flash) [possible values: flash, ace-step-1.5, yue2, ace-step-1.0]
      --step-lm <step-lm>      ACE-Step 1.5 LM size (default 4B) [possible values: 0.6B, 4B]
      --step-vae <step-vae>    ACE-Step 1.5 VAE (default official) [possible values: official, scragvae]
      --step-dit <step-dit>    ACE-Step 1.5 DiT (default xl-sft). Repeat to install multiple weights [possible values: turbo, sft, xl-turbo, xl-sft]
      --sheetsage2             Include SheetSage2 and MERT for covers (non-commercial)
      --audio-encoder          Include the audio encoder for uploaded songs, the Hissyfilter and the BF16 language model (research, learning and personal use only)
      --models <models>        Folder to download into; defaults to the saved models folder
      --source <source>        Where to download from; auto takes the source that answers best, Hugging Face first [default: auto] [possible values: auto, huggingface, modelscope]
      --precision <precision>  Language model precision instead of the choice for this GPU [possible values: bf16, int8, int4, fp8, mxfp8]
      --dry-run                Show what would be downloaded and stop
  -h, --help                   Print help
```

<a id="serve"></a>

## serve

```text
Run the resident service in the foreground

Usage: acemusic serve [OPTIONS]

Options:
      --model <model>
          Generation model (default flash) [possible values: flash, ace-step-1.5, yue2, ace-step-1.0, acemusic-api]
      --step-lm <step-lm>
          ACE-Step 1.5 LM size (default 4B) [possible values: 0.6B, 4B]
      --step-vae <step-vae>
          ACE-Step 1.5 VAE (default official) [possible values: official, scragvae]
      --step-dit <step-dit>
          ACE-Step 1.5 DiT (default xl-sft) [possible values: turbo, sft, xl-turbo, xl-sft]
      --port <port>
          Listen port; defaults to ACEMUSIC_HOST's, else the first free one from 23765
      --audiocpp <audiocpp>
          Run a local audio.cpp recipe (MODELS/audio.cpp/ID.json) instead of the recommended backend
      --audiocpp-version <audiocpp-version>
          Installed audio.cpp build ID (default: recommended)
      --api-model <api-model>
          Model of the ACE Music API, with --model acemusic-api (default acemusic1.0); needs an API key from Settings or ACE_API_KEY [possible values: acemusic1.0, acemusic1.1-preview]
      --backend <backend>
          Audio backend; cpp renders audio in C++ [possible values: mlx, pytorch, cpp]
      --lm-backend <lm-backend>
          Language model runtime; vLLM where installed, else the captured-graph runtime on an AMD GPU [possible values: mlx, vllm, transformers, cpp, nanovllm]
      --lora <lora>
          Local LoRA .safetensors file or adapter folder
      --lora-scale <lora-scale>
          LoRA strength above 0 and up to 2 (default 1)
      --dit-lora <dit-lora>
          Local LoRA for the Flash DiT, next to a language model --lora (PyTorch and MLX audio)
      --dit-lora-scale <dit-lora-scale>
          DiT LoRA strength above 0 and up to 2 (default 1)
      --loop-depth <loop-depth>
          Recurrent-block passes per token: 1, 2 (default), or 3
      --bits <bits>
          LM precision. ACE-Step 1.5 and YuE2 select it by the memory: 4 or 8 bits on MLX, 16, 8 or 4 in vLLM. Flash on MLX, C++ and the captured-graph runtime default to 4; the captured-graph runtime follows a compressed-tensors checkpoint instead, when the model directory holds one; vLLM loads the compressed-tensors checkpoint of that width (--target, or MODELS/lm-int4 / lm-int8) [possible values: 4, 8, 16]
      --draft-text <draft-text>
          Draft proposals per round for text tokens; 0 disables drafting
      --draft-music <draft-music>
          Draft proposals per round for music tokens; 0 disables drafting
      --precision <precision>
          vLLM language model precision; defaults to the choice for this GPU [possible values: bf16, int8, int4, fp8, mxfp8]
      --staged
          Unload LM before audio inference; disables streaming overlap
      --fixed-window
          Use fixed 768-frame audio workers (already enabled)
      --models <models>
          Directory containing lm/, drafter/, dit/ and decoder/
      --target <target>
          Language model directory override
      --drafter <drafter>
          Compatible DSpark draft model directory
      --dit <dit>
          DiT model directory override
      --decoder <decoder>
          Audio decoder directory override
      --out <out>
          Audio and song-library directory
      --audio-device <audio-device>
          PyTorch device, e.g. cuda, mps or cpu
      --lm-device <lm-device>
          Transformers baseline device; defaults to cuda, mps, then cpu
      --ar-python <ar-python>
          Python interpreter for the LM worker
      --audio-python <audio-python>
          Python interpreter for audio workers
      --commands <commands>
          JSON file with custom worker commands
      --kv-cache-memory-bytes <kv-cache-memory-bytes>
          vLLM KV cache budget (default: sized to the GPU)
      --gpu-memory-utilization <gpu-memory-utilization>
          vLLM startup free-memory share
      --upstream-port <upstream-port>
          Proxy an existing loopback tunnel
  -h, --help
          Print help

Native Rust HTTP service, queue and library. Set ACEMUSIC_PYTHON to the existing model environment. Inference and hyperparameters remain in Python.
```

<a id="service"></a>

## service

```text
Start or stop the resident model service

Usage: acemusic service <COMMAND>

Commands:
  start  Start in the background and wait for models to be ready
  stop   Stop the service and release model memory

Options:
  -h, --help  Print help
```

<a id="service-start"></a>

## service start

```text
Start in the background and wait for models to be ready

Usage: acemusic service start [OPTIONS]

Options:
      --json
          Print one JSON result
  -q, --quiet
          Suppress progress on stderr
      --model <model>
          Generation model (default flash) [possible values: flash, ace-step-1.5, yue2, ace-step-1.0, acemusic-api]
      --step-lm <step-lm>
          ACE-Step 1.5 LM size (default 4B) [possible values: 0.6B, 4B]
      --step-vae <step-vae>
          ACE-Step 1.5 VAE (default official) [possible values: official, scragvae]
      --step-dit <step-dit>
          ACE-Step 1.5 DiT (default xl-sft) [possible values: turbo, sft, xl-turbo, xl-sft]
      --port <port>
          Listen port; defaults to ACEMUSIC_HOST's, else the first free one from 23765
      --audiocpp <audiocpp>
          Run a local audio.cpp recipe (MODELS/audio.cpp/ID.json) instead of the recommended backend
      --audiocpp-version <audiocpp-version>
          Installed audio.cpp build ID (default: recommended)
      --api-model <api-model>
          Model of the ACE Music API, with --model acemusic-api (default acemusic1.0); needs an API key from Settings or ACE_API_KEY [possible values: acemusic1.0, acemusic1.1-preview]
      --backend <backend>
          Audio backend; cpp renders audio in C++ [possible values: mlx, pytorch, cpp]
      --lm-backend <lm-backend>
          Language model runtime; vLLM where installed, else the captured-graph runtime on an AMD GPU [possible values: mlx, vllm, transformers, cpp, nanovllm]
      --lora <lora>
          Local LoRA .safetensors file or adapter folder
      --lora-scale <lora-scale>
          LoRA strength above 0 and up to 2 (default 1)
      --dit-lora <dit-lora>
          Local LoRA for the Flash DiT, next to a language model --lora (PyTorch and MLX audio)
      --dit-lora-scale <dit-lora-scale>
          DiT LoRA strength above 0 and up to 2 (default 1)
      --loop-depth <loop-depth>
          Recurrent-block passes per token: 1, 2 (default), or 3
      --bits <bits>
          LM precision. ACE-Step 1.5 and YuE2 select it by the memory: 4 or 8 bits on MLX, 16, 8 or 4 in vLLM. Flash on MLX, C++ and the captured-graph runtime default to 4; the captured-graph runtime follows a compressed-tensors checkpoint instead, when the model directory holds one; vLLM loads the compressed-tensors checkpoint of that width (--target, or MODELS/lm-int4 / lm-int8) [possible values: 4, 8, 16]
      --draft-text <draft-text>
          Draft proposals per round for text tokens; 0 disables drafting
      --draft-music <draft-music>
          Draft proposals per round for music tokens; 0 disables drafting
      --precision <precision>
          vLLM language model precision; defaults to the choice for this GPU [possible values: bf16, int8, int4, fp8, mxfp8]
      --staged
          Unload LM before audio inference; disables streaming overlap
      --fixed-window
          Use fixed 768-frame audio workers (already enabled)
      --models <models>
          Directory containing lm/, drafter/, dit/ and decoder/
      --target <target>
          Language model directory override
      --drafter <drafter>
          Compatible DSpark draft model directory
      --dit <dit>
          DiT model directory override
      --decoder <decoder>
          Audio decoder directory override
      --out <out>
          Audio and song-library directory
      --audio-device <audio-device>
          PyTorch device, e.g. cuda, mps or cpu
      --lm-device <lm-device>
          Transformers baseline device; defaults to cuda, mps, then cpu
      --ar-python <ar-python>
          Python interpreter for the LM worker
      --audio-python <audio-python>
          Python interpreter for audio workers
      --commands <commands>
          JSON file with custom worker commands
      --kv-cache-memory-bytes <kv-cache-memory-bytes>
          vLLM KV cache budget (default: sized to the GPU)
      --gpu-memory-utilization <gpu-memory-utilization>
          vLLM startup free-memory share
  -h, --help
          Print help

Always starts a detached background service; this client waits for model readiness. Ctrl-C only ends the wait. Use `acemusic serve` for foreground logs and Ctrl-C shutdown. Use `acemusic service stop` to close either mode. Startup flags apply to this launch, not future defaults.
```

<a id="service-stop"></a>

## service stop

```text
Stop the service and release model memory

Usage: acemusic service stop [OPTIONS]

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="run"></a>

## run

```text
Make a song and save its audio

Usage: acemusic run [OPTIONS] [description]

Arguments:
  [description]  Style, instruments, mood, voice and tempo

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --lyrics <lyrics>              Lyrics text
      --lyrics-file <lyrics-file>    UTF-8 lyrics file; '-' reads stdin
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
      --example <example>            Built-in example number or saved prompt ID
      --duration <duration>          Seconds, capped at 600 (model decides when omitted)
      --seed <seed>                  Sampling seed; replay also depends on backend and concurrency
      --abc                          Write an ABC score before the music
      --score <score>                ABC file to follow
      --plan-caption <plan-caption>  Replace the plan's description
      --plan-caption-file <file>     UTF-8 file for --plan-caption
      --plan <file>                  Plan file from `acemusic plan`; fixes its fields
      --cover <cover>                Library song or audio file to cover
      --style <style>                Library song or audio file whose sound the new song follows
      --style-as <style-as>          Where the model finds the style: the prompt's reference slot, an earlier chat turn, or both [default: slot] [possible values: slot, turn, both]
      --voice <voice>                Library song or audio file whose singer sings the new lyrics
      --whole-song                   Render once after all music tokens
      --no-think                     ACE-Step 1.5: the language model writes only the plan, and the DiT makes the song from it without music tokens
      --hissyfilter <hissyfilter>    Filter strength after the audio decoder, 0 to 1 (0 turns it off)
      --plan-caption-prompt          After the plan, use its given description in place of the prompt's
      --concurrency <concurrency>    Allow grouping with other requests; does not create N songs
  -h, --help                         Print help
```

<a id="plan"></a>

## plan

```text
Write only the plan, as a file to edit for run --plan

Usage: acemusic plan [OPTIONS] [description]

Arguments:
  [description]  Style, instruments, mood, voice and tempo

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --lyrics <lyrics>              Lyrics text
      --lyrics-file <lyrics-file>    UTF-8 lyrics file; '-' reads stdin
      --example <example>            Built-in example number or saved prompt ID
      --duration <duration>          Seconds, capped at 600 (model decides when omitted)
      --seed <seed>                  Sampling seed; replay also depends on backend and concurrency
      --score <score>                ABC file to follow
      --plan-caption <plan-caption>  Replace the plan's description
      --plan-caption-file <file>     UTF-8 file for --plan-caption
      --plan <file>                  Plan file from `acemusic plan`; fixes its fields
      --cover <cover>                Library song or audio file to cover
      --from <from>                  Write the plan of this library song instead; makes nothing
  -o, --output <output>              Plan file; defaults to stdout
  -h, --help                         Print help

Fields: bpm, caption, duration, keyscale, language, timesignature. Lines starting with # are ignored.
```

<a id="profile"></a>

## profile

```text
Benchmark four fixed songs on the selected backend

Usage: acemusic profile [OPTIONS]

Options:
      --json                       Print one JSON result
  -q, --quiet                      Suppress progress on stderr
      --yes                        Start without the interactive Run prompt
      --samples <samples>          Comma-separated sample IDs, e.g. 01,03,07,10
      --device <device>            Device ID from the profile options
      --bits <bits>                Comma-separated LM precisions: 4,8,16
      --mode <mode>                Comma-separated audio modes: stream,whole
      --concurrency <concurrency>  Comma-separated AR levels: 1,2,4
      --full                       Compare precisions, streaming and AR concurrency on that backend
      --list                       List saved performance reports
      --show <show>                Read a report by ID, 'latest', or the bundled 'reference'
      --compare <compare>          Compare the resulting report with a saved report ID
  -o, --output <output>            Write the complete report as Markdown (.md) or JSON
      --save <save>                Also write the complete report as JSON to this file, replaced atomically
  -h, --help                       Print help
```

<a id="examples"></a>

## examples

```text
List built-in or saved example prompts

Usage: acemusic examples [OPTIONS]

Options:
      --json                 Print one JSON result
  -q, --quiet                Suppress progress on stderr
      --language <language>  Language code, or instrumental
      --style <style>        Match part of a style or family
      --mine                 List saved prompts
  -h, --help                 Print help
```

<a id="prompt"></a>

## prompt

```text
Save or delete a reusable prompt

Usage: acemusic prompt [OPTIONS] <action> <value>

Arguments:
  <action>  [possible values: save, rm]
  <value>   Description to save or prompt ID to delete

Options:
      --json                       Print one JSON result
  -q, --quiet                      Suppress progress on stderr
      --lyrics <lyrics>            Lyrics text
      --lyrics-file <lyrics-file>  UTF-8 lyrics file; '-' reads stdin
      --name <name>                Prompt name
      --language <language>        Language label
      --style <style>              Style label
  -h, --help                       Print help
```

<a id="list"></a>

## list

```text
List the song library

Usage: acemusic list [OPTIONS]

Options:
      --json           Print one JSON result
  -q, --quiet          Suppress progress on stderr
      --limit <limit>  Maximum rows; 0 for all [default: 20]
  -h, --help           Print help
```

<a id="show"></a>

## show

```text
Show song details, lyrics and score

Usage: acemusic show [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json     Print one JSON result
  -q, --quiet    Suppress progress on stderr
      --score    Print only the ABC score
      --lyrics   Print only the lyrics
      --caption  Print only the description
  -h, --help     Print help
```

<a id="score"></a>

## score

```text
Read, transcribe or export a song's score

Usage: acemusic score [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json             Print one JSON result
  -q, --quiet            Suppress progress on stderr
  -o, --output <output>  Score file; '-' writes the score to stdout
      --format <format>  Score format; defaults to output extension, otherwise abc [possible values: abc, midi, musicxml]
  -h, --help             Print help
```

<a id="lyrics"></a>

## lyrics

```text
Time a song's lyrics to its singing, as an LRC file

Usage: acemusic lyrics [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                 Print one JSON result
  -q, --quiet                Suppress progress on stderr
  -o, --output <output>      LRC file; printed when left out
      --model <model>        Installed lyrics transcription model ID
      --language <language>  English name of the sung language, such as Japanese; recognized when left out
      --again                Listen to the song again
  -h, --help                 Print help

A lyrics transcription model such as qwen3-asr listens to the song once, to its voice alone when it has stems. The times follow the song's own lyrics; lines nobody sang are left out.
```

<a id="separate"></a>

## separate

```text
Split a library song into stems with an audio.cpp separation model

Usage: acemusic separate [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json             Print one JSON result
  -q, --quiet            Suppress progress on stderr
      --model <model>    Installed separation model ID; see --list
  -o, --output <output>  Folder for one file per stem
      --format <format>  Stem file format with -o (default flac) [possible values: flac, mp3, wav, m4a, opus, ogg]
      --again            Separate again even if this song already has stems from the model
      --list             List installed separation models and their licenses
      --cancel           Cancel this song's running separation
  -h, --help             Print help

Stems are kept with the song and open in the editor. Saved stems keep the song's loudness, so they add up to the exported song. Each model's license applies to its output.
```

<a id="picture"></a>

## picture

```text
Draw artwork or video clips for a library song with an image or video model on this computer

Usage: acemusic picture [OPTIONS] [song]

Arguments:
  [song]  Song ID, unique ID prefix or exact title

Options:
      --json               Print one JSON result
  -q, --quiet              Suppress progress on stderr
      --style <style>      Style of the pictures; see --list. Default: one that suits the song
      --scene <scene>      What to draw. Default: a scene chosen from the title, description and lyrics. A clip described here without --style is made of these words alone
      --video              Make video clips of a few seconds with a video model instead of pictures
      --from <from>        With --video: names of this song's pictures the clips begin with, separated by commas
      --last <last>        With --from and an online model: the picture of this song the clips end with
      --seconds <seconds>  Length of a clip, for online models; --list shows the lengths
      --count <count>      How many, 1 to 8 [default: 4]
      --shape <shape>      Shape; square for pictures and wide for video when left out [possible values: square, wide, tall]
      --model <model>      Installed image or video model ID; see --list
      --seed <seed>        Seed of the first picture
  -o, --output <output>    Folder to save the pictures or clips in
      --use                Make the first picture the song's artwork
      --list               List image and video models, their licenses and the styles
      --install <install>  Download an image or video model by ID
      --engines            List the installed sd.cpp versions and the newest published ones
      --engine <engine>    Draw with this sd.cpp version from now on, installing it when it is missing
      --cancel             Stop drawing for this song
  -h, --help               Print help

Pictures stay with the song; choose among them with Change artwork in the page. Songs come first: a drawing waits while a song is made. Each model's license applies to its pictures.
```

<a id="video"></a>

## video

```text
Make a music video of a library song, drawn from its sound

Usage: acemusic video [OPTIONS] [song]

Arguments:
  [song]  Song ID, unique ID prefix or exact title

Options:
      --json               Print one JSON result
  -q, --quiet              Suppress progress on stderr
      --themes <themes>    Themes in order, separated by commas; see --list. Default: the cuts made on the page, or themes chosen for the song
      --clips              Fill the film with the clips a video model made for this song; see picture --video
      --ratio <ratio>      Shape of the picture [default: 16:9] [possible values: 16:9, 9:16, 1:1]
      --length <length>    Only the best part, in seconds; 0 is the whole song [default: 0] [possible values: 0, 15, 30, 60]
      --quality <quality>  Lines of the picture [default: 1080] [possible values: 720, 1080, 2160]
      --fps <fps>          Pictures in a second [default: 30] [possible values: 30, 60]
      --style <style>      Filter over the picture [possible values: ascii, dots, tube]
      --no-title           Leave out the title at the start
  -o, --output <output>    MP4 file; defaults to the song's title
      --list               List the themes
  -h, --help               Print help

A browser draws the video on this computer's graphics card: Chrome, Edge, Chromium or Brave without a window, or the usual browser when none of them is installed.
```

<a id="project"></a>

## project

```text
Edit a film of songs, stems, speech, sounds, pictures, videos, themes, texts and code on many tracks

Usage: acemusic project [OPTIONS] <action> [project] [input]

Arguments:
  <action>   What to do [possible values: list, new, show, edit, make, captions, look, add, undo, join, changes, export, delete]
  [project]  Project id, the beginning of one, or its exact name
  [input]    edit: the changes as JSON, a file with them, or - for standard input. make: the words of one clip, or a list of clips as JSON, as for edit; nothing shows what can be made here. add: a picture, video or sound file

Options:
      --json                 Print one JSON result
  -q, --quiet                Suppress progress on stderr
      --name <name>          new: name of the project
      --song <song>          new: begin with this library song
      --shape <shape>        new: shape of the picture [possible values: 16:9, 9:16, 1:1, 4:5, 3:4, 4:3, 21:9]
      --by <by>              Who makes the change. Give each agent its own name [default: cli]
      --note <note>          edit: what the change is for, in a few words
      --doing <doing>        edit, join: what this agent works on, shown to the others
      --base <base>          edit: the revision the changes were decided on. A clip somebody else has changed since is then refused
      --dry-run              edit: say what would happen and change nothing
      --kind <kind>          make: what the words are for [possible values: speech, sound, music, picture, video]
      --model <model>        make, captions: model ID
      --language <language>  captions: the language spoken, such as Chinese; found by itself otherwise
      --lyrics               captions: write down what is sung in the songs instead of what is said
      --clear                captions: take the captions away that are there
      --voice <voice>        make: voice of the speech model
      --seconds <seconds>    make: length of a sound, music or video
      --start <start>        make: where the clip begins, in seconds, or 'end', 'after:CLIP' (default end)
      --clip <clip>          make: make this clip again, with other words or as it was. captions: listen to this clip alone
      --cancel <cancel>      make: stop making this clip
      --paid                 make: you agreed to pay for clips or music made online
      --no-wait              make: return at once; show lists what is being made
      --at <at>              look: times in seconds, separated by commas
      --from <from>          look, export: begin here, in seconds
      --to <to>              look, export: end here, in seconds
      --count <count>        look: how many pictures between --from and --to (default 12)
      --width <width>        look: width of each picture
      --since <since>        changes: only those after this revision
      --revision <revision>  undo: this change instead of the last one of --by
      --quality <quality>    export: lines of the picture [default: 1080] [possible values: 480, 720, 1080, 1440, 2160]
      --fps <fps>            export: frames a second (default: those of the project) [possible values: 24, 25, 30, 50, 60]
  -o, --output <output>      look: JPEG file; export: MP4 file
  -h, --help                 Print help

Several agents can work on one project at once, beside the person who has it open in the page. Changes to different clips are both kept. Seeing and exporting a project needs Chrome, Edge, Chromium or Brave.
```

<a id="mcp"></a>

## mcp

```text
Serve these commands as tools to an assistant such as ChatGPT or Claude (MCP over standard input and output)

Usage: acemusic mcp

Options:
  -h, --help  Print help

An assistant starts this by itself. Connect one in the page under Settings, Assistants.
```

<a id="ps"></a>

## ps

```text
Show model and task status without starting models

Usage: acemusic ps [OPTIONS]

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="pause"></a>

## pause

```text
Pause a generation from another terminal or script; keep models loaded

Usage: acemusic pause [OPTIONS] [song]

Arguments:
  [song]  Song ID, unique ID prefix or exact title

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="stop"></a>

## stop

```text
Stop a song; keep models loaded (use service stop to exit the service)

Usage: acemusic stop [OPTIONS] [song]

Arguments:
  [song]  Song ID, unique ID prefix or exact title

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="resume"></a>

## resume

```text
Resume a paused song

Usage: acemusic resume [OPTIONS] [song]

Arguments:
  [song]  Song ID, unique ID prefix or exact title

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
  -h, --help                         Print help
```

<a id="retake"></a>

## retake

```text
Keep a prefix and regenerate the rest

Usage: acemusic retake [OPTIONS] --at <at> <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
      --at <at>                      Seconds to keep
      --seed <seed>                  New sampling seed
      --hissyfilter <hissyfilter>    Filter strength after the audio decoder, 0 to 1 (0 turns it off)
      --lyrics <lyrics>              Lyrics text
      --lyrics-file <lyrics-file>    UTF-8 lyrics file; '-' reads stdin
      --description <description>    New description for the music to be made; default: the song's
  -h, --help                         Print help
```

<a id="export"></a>

<a id="replace"></a>

## replace

```text
Write part of a finished song again, insert music or cut a part out

Usage: acemusic replace [OPTIONS] --from <from> --to <to> <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
      --from <from>                  Start of the section in seconds
      --to <to>                      End of the section in seconds; the same as --from inserts music there
      --next-line <next-line>        Number of the lyrics line sung right after the section; default: the line after the changed words, or 0 (not used) when they begin a verse
      --length <length>              Seconds of new music; default: as long as the section, 0 cuts it out
      --seed <seed>                  New sampling seed
      --hissyfilter <hissyfilter>    Filter strength after the audio decoder, 0 to 1 (0 turns it off)
      --lyrics <lyrics>              Lyrics text
      --lyrics-file <lyrics-file>    UTF-8 lyrics file; '-' reads stdin
      --description <description>    New description for the music to be made; default: the song's
  -h, --help                         Print help

Give all of the song's lyrics with --lyrics or --lyrics-file, with the section's words changed. The song outside the section keeps its audio, except for up to 0.64 seconds next to each join.
```

## remix

```text
Make a song again in another style, with its melody and words

Usage: acemusic remix [OPTIONS] <song> <description>

Arguments:
  <song>         Song ID, unique ID prefix or exact title
  <description>  The new style; the song follows it word for word

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --lyrics <lyrics>              Lyrics text
      --lyrics-file <lyrics-file>    UTF-8 lyrics file; '-' reads stdin
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
      --style <style>                Library song or audio file whose sound the new song follows
      --style-as <style-as>          Where the model finds the style: the prompt's reference slot, an earlier chat turn, or both [default: slot] [possible values: slot, turn, both]
      --bpm <bpm>                    New tempo, 30 to 300; the melody keeps the nearest pace
      --speed <speed>                How many times faster the song plays, 0.5 to 2; 1.2 is 20% faster
      --melody-only                  Keep the melody and let the model choose the chords
      --instrumental                 Nobody sings: an instrument plays the melody
      --seed <seed>                  Sampling seed
  -h, --help                         Print help

The song's score is what stays: its melody and, without --melody-only, its chords. A song without a score needs SheetSage2 (`acemusic sheetsage2`). Name instruments, drums and bass in the description, and what should be gone.
```

## encode

```text
Encode an uploaded song so it can be retaken or rendered again

Usage: acemusic encode [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help

Needs `acemusic setup --audio-encoder`. The song's description and lyrics help the tokenizer; set them first with `acemusic edit`.
```

## reference

```text
Prepare a song as the voice or the style of new songs

Usage: acemusic reference [OPTIONS] --as <as> <song>

Arguments:
  <song>  Song ID, unique ID prefix, exact title, or an audio file

Options:
      --json                       Print one JSON result
  -q, --quiet                      Suppress progress on stderr
      --lyrics <lyrics>            Lyrics text
      --lyrics-file <lyrics-file>  UTF-8 lyrics file; '-' reads stdin
      --as <as>                    What new songs take from it [possible values: voice, style]
      --start <start>              Where the clip starts, in seconds; default: the passage with the most singing or sound
  -h, --help                       Print help

Needs `acemusic setup --audio-encoder`. A clip has up to 20 seconds. A voice is separated from its song first, and its words are transcribed unless --lyrics or --lyrics-file gives them. `acemusic run --voice SONG` and `--style SONG` prepare a song that has no clip yet.
```

## rerender

```text
Make a finished song's audio again from its music tokens

Usage: acemusic rerender [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
      --seed <seed>                  New DiT seed
      --strength <strength>          How far the audio may move from the song's, above 0 and up to 1 (default 1: made from noise alone)
      --hissyfilter <hissyfilter>    Filter strength after the audio decoder, 0 to 1 (0 turns it off)
  -h, --help                         Print help
```

## export

```text
Save a song's audio

Usage: acemusic export [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                         Print one JSON result
  -q, --quiet                        Suppress progress on stderr
      --score-output <score-output>  Score file; defaults to the audio filename with a score extension
      --score-format <score-format>  Score export format; defaults to score extension, otherwise abc [possible values: abc, midi, musicxml]
  -o, --output <output>              Audio file; '-' writes binary stdout
      --format <format>              Audio format; defaults to output extension, otherwise flac [possible values: flac, mp3, wav, m4a, opus, ogg]
  -h, --help                         Print help
```

<a id="upload"></a>

## upload

```text
Add an audio file to the library

Usage: acemusic upload [OPTIONS] <file>

Arguments:
  <file>  

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```

<a id="edit"></a>

## edit

```text
Change song title or uploaded lyrics/description

Usage: acemusic edit [OPTIONS] <song>

Arguments:
  <song>  Song ID, unique ID prefix or exact title

Options:
      --json                       Print one JSON result
  -q, --quiet                      Suppress progress on stderr
      --lyrics <lyrics>            Lyrics text
      --lyrics-file <lyrics-file>  UTF-8 lyrics file; '-' reads stdin
      --title <title>              Song title
      --description <description>  Uploaded song description
  -h, --help                       Print help
```

<a id="sheetsage2"></a>

## sheetsage2

```text
Check or configure SheetSage2

Usage: acemusic sheetsage2 [OPTIONS] [folder]

Arguments:
  [folder]  Folder containing SheetSage2/, MERT-v2-FullSong/ and .venv/

Options:
      --json   Print one JSON result
  -q, --quiet  Suppress progress on stderr
  -h, --help   Print help
```
