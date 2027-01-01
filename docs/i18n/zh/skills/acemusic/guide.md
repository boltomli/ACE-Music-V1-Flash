---
name: acemusic
description: 通过 `acemusic` 命令行，根据文字描述和可选的歌词，使用 ACE Music V1 Flash 在本地生成完整歌曲（48 kHz 立体声，最长 10 分钟）。也可翻唱现有歌曲（保留旋律与和弦，改变风格与人声）、从指定位置重新生成歌曲、将歌曲分离为分轨（人声、鼓、贝斯等）、给歌曲换声或用录音克隆人声、为歌曲画封面、制作音乐视频（MP4）、在多条轨道上剪辑影片（歌曲、分轨、视频、图片、文字、声音和代码画面，也可在时间线上生成语音、音效、图片和视频，可由几个 agent 同时进行），以及管理本地曲库（上传、列出、查看、导出、编辑）。当用户要求制作、创作、生成或翻唱歌曲或纯音乐，制作音乐视频，剪辑视频或影片项目，给歌曲换声、克隆人声，或管理 ACE Music 歌曲时使用。不适用于单纯的文本转语音。
metadata:
  version: "0.4.4"
  repository: https://github.com/ACE-Music/ACE-Music-V1-Flash
---

<a id="ace-music-make-songs-with-the-acemusic-command"></a>

# ACE Music：使用 `acemusic` 命令创作歌曲

[English](../../../../../skills/acemusic/SKILL.md) · 简体中文 · [日本語](../../../ja/skills/acemusic/guide.md) · [한국어](../../../ko/skills/acemusic/guide.md)

`acemusic` 是本地服务的客户端；该服务与 `ollama` 类似，让音乐模型常驻内存。`service start` 会显式地在后台启动服务，并等待模型就绪。`run` 和 `resume` 可以自动启动本地服务；`ps`、`pause`、`stop` 和 `service stop` 都不会启动服务。内置示例可离线使用。首次启动需要加载模型，耗时数十秒到数分钟。结果写入标准输出，进度写入标准错误，`--json` 输出一个 JSON 结果。操作失败时，退出码为 1，并在标准错误中输出 `Error: …`；参数错误时，退出码为 2。

写一首歌或做一个视频需要不到一分钟到几分钟：给命令设置较长的超时，或放到后台运行，并等它给出结果。命令会连接 127.0.0.1，也可能启动服务；如果沙盒不允许，请申请在沙盒外运行。不需要控制屏幕或鼠标。

<a id="before-the-first-song"></a>

## 生成第一首歌曲前

需要 Python 3.12+。支持 Apple 芯片 Mac（MLX）、配备 NVIDIA 或 AMD GPU 的 Linux、配备 NVIDIA GPU 的 Windows（PyTorch 和 vLLM），以及配备 AMD GPU 的 Windows（基于 ROCm PyTorch 的图捕获运行时）。也可使用 C++ 后端，或在 Transformers 支持的任意设备上使用可移植的 Transformers 基线实现（`--lm-backend transformers`）。模型文件约 13 GB。翻唱还需要单独安装 SheetSage2。

1. 检查命令：`acemusic --version`。如果找不到命令，请安装原生 CLI 或桌面发行版；仅安装 Python 包不会安装这个命令。开发者可用 `cargo build --release --locked` 构建。参见仓库 README 和[服务配置](references/service.md)。
2. 检查服务和模型：`acemusic ps --json`。`"readiness": "ready"` 表示可以开始生成歌曲；`"running": false` 表示下次生成时会启动本地服务。如果加载失败，请查看 `~/.config/acemusic/service.log`。
3. 模型和音频目录按以下优先级确定：命令行选项（`service start --models DIR --out DIR`，或前台运行的 `serve`）、已保存的设置、默认值。从源码检出的项目默认使用 `models/` 和 `outputs/`；通过软件包安装时使用 `~/.local/share/acemusic/`。没有权重，服务就无法生成：`acemusic download` 会下载这台电脑要加载的权重（`--dry-run` 列出要下载的内容和大小）。仓库 README 中的一行安装命令会自动运行 `setup` 和 `download`。

有关模型选择、精度、端口、启动失败或内存占用，请阅读[服务指南](references/service.md)。`serve` 可通过 `--target`、`--drafter`、`--dit` 和 `--decoder` 分别指定路径；`run` 使用已运行服务加载的模型。启动另一个服务前，先检查现有服务：每个服务都会各自加载一份模型。安装此技能只会提供使用说明，CLI 和权重需另外安装。

安装后的 `acemusic` 可执行程序及其 `serve` 命令由 Rust 实现。Python 仍负责模型、超参数和音频计算。服务将记录保存在 JSON/JSONL 文件中，无需数据库。有关模型选择、查找解释器和故障恢复，请阅读[服务配置](references/service.md)。安装此技能只提供使用说明；程序需单独安装，然后运行 `acemusic setup` 和 `acemusic download`。构建原生程序需要 Rust，使用预编译客户端则无需安装 Rust。`acemusic setup` 会使用已有的兼容 uv，或安装一份专用副本，然后准备共享的 Python 环境，期间不加载模型。桌面端使用相同的配置代码。首次配置需要联网。配备 NVIDIA GPU 时安装 CUDA 环境，在配备 AMD GPU 的 Linux 上安装 ROCm 版 vLLM。在配备 AMD GPU 的 Windows 上，它会停止并提示使用 `ACEMUSIC_PYTHON`：这类机器需要手动配置 ROCm 环境（见仓库 `docs/INSTALL.md` 的*在 Windows 上使用 AMD GPU* 一节）。

<a id="make-a-song"></a>

## 生成歌曲

```sh
acemusic run "warm indie folk, fingerpicked acoustic guitar, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 180 -o folk.flac --json
```

- 描述用于指定风格、乐器、情绪、人声和速度。歌词使用 `[Verse]`、`[Chorus]`、`[Bridge]` 等段落标签；生成纯音乐时不提供歌词。
- `--duration` 设置目标时长，单位为秒。超过 600 的值按 600 处理。不指定时由模型决定。模型可能会比要求的时长稍早结束歌曲。
- `-o` 指定文件及其格式（`.flac`、`.mp3`、`.wav`、AAC 用 `.m4a`、`.opus`、Vorbis 用 `.ogg`）。不指定 `-o` 时，如果标准输出被重定向，音频本身会写入标准输出（`acemusic run "…" > song.flac`）；如果在终端中运行，文件会以歌曲标题命名。
- 缺少灵感，或用户想要演示时：`acemusic examples` 可列出 200 条示例提示词（可用 `--language ja`、`--style jazz` 筛选），`acemusic run --example 042 -o demo.flac` 可使用其中一条；同时提供的描述或歌词会替换示例中的对应内容。
- 用户想保留的提示词：用 `acemusic prompt save "description" --lyrics-file words.txt --name "…"` 保存（网页的提示词库也会显示），用 `acemusic examples --mine` 列出，用 `acemusic run --example m1a2b3c` 使用，用 `acemusic prompt rm m1a2b3c` 删除。
- `--seed N` 设置采样随机种子。能否复现还取决于模型权重、后端、精度和并发情况；并发生成的一组歌曲不会复现各首单独生成时的 token 序列。`--abc` 会先生成乐谱（ABC 记谱法），再生成音乐。
- 歌曲有乐谱时，保存音频也会保存同名的 `.abc` 文件。可用 `--score-format midi` 或 `--score-format musicxml` 选择其他格式，或用 `--score-output FILE` 指定单独的保存路径。这些选项只选择导出格式；需要生成乐谱时，仍要保留 `--abc`。MIDI/MusicXML 需要可选的转换器，参见[乐谱导出](references/workflows.md#score-exports)。
- `--json` 结果包含 `id`、`title`、`seconds`、`file`、`format`、`plan`（模型构思中的速度、调性、拍号和时长）和 `seed`。保留 `id`，供后续命令使用；也可使用 ID 的前 8 个字符或完整、准确的歌曲标题。
- 想在生成音乐前修改构思：`acemusic plan "description" --lyrics-file words.txt --seed N -o song.plan.yaml` 会写出构思（并在曲库中留下一个没有音频的条目），用户修改后，再用 `acemusic run "description" --lyrics-file words.txt --seed N --plan song.plan.yaml` 按它生成。`--plan-caption "…"` 只替换构思中的描述；加上 `--plan-caption-prompt`，乐谱和音乐阶段也会读取它，而不是原来的描述。
- 保存乐谱文件时，结果还会包含 `score_file` 和 `score_format`。将音频和乐谱这两个路径都提供给用户。歌曲没有乐谱时，不会添加乐谱相关字段。

生成耗时取决于设备、精度、乐谱和渲染模式。估计等待时间时，请参考仓库后端指南中实测过的配置。

<a id="make-a-song-online"></a>

## 在线生成歌曲

没有合适的 GPU，或者想用 ACE Music V1 和 V1.1 Preview 时，服务可以使用 ACE Music API。**每首歌都要用户付费**，所以切换之前、一次做多首之前都要先问用户。不要靠重新下单来重试：`acemusic resume ID` 会取回已经下单的歌。停止的歌仍然计费。

```sh
acemusic service stop
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
```

Key 由用户在 **设置** › **Provider** 填写，或设置 `ACE_API_KEY`；不要在对话里索要。之后照上文使用 `acemusic run`，限制如下：长度 30 到 360 秒；速度、调性和拍号写进描述；只有 `acemusic1.1-preview` 支持 `--score` 和 `--cover`；不支持规划、重新生成、LoRA 和种子。

<a id="cover-a-song"></a>

## 翻唱歌曲

翻唱保留原曲的旋律与和弦，其他部分重新创作。翻唱需要 SheetSage2 将音频转成乐谱。用 `acemusic sheetsage2` 检查是否已安装；未安装时，命令会输出安装步骤。用户需要申请访问两个 Hugging Face 模型，并接受其非商业使用许可，因此这一步应由用户自行完成。

```sh
acemusic run "jazz trio, upright bass, brushed drums, smoky male vocal" --cover original.mp3 -o jazz.flac --json
```

`--cover` 接受音频文件（会先上传到曲库），也接受曲库中的歌曲。翻唱的时长与原曲相同；未提供歌词时，使用原曲歌词。如果要按已有乐谱生成，请改用 `--score song.abc`。

<a id="separate-a-song-into-stems"></a>

## 将歌曲分离为分轨

`acemusic separate ID -o stems/ --json` 用 audio.cpp 分离模型把曲库中的歌曲（生成的或上传的）拆成分轨，并随歌曲保存。先用仓库中的 `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs` 安装模型（也可以是 `htdemucs-6s`、`bs-roformer-sw`、`bs-roformer`、`mel-roformer`、`dbs`、`deformer`、`deformer-s`）；`acemusic separate ID --list` 列出已安装的模型及其许可。只安装了一个模型时，不需要 `--model`。分离过的歌曲会立即返回已有分轨；`--again` 或换一个 `--model` 会重新分离。`--cancel` 停止正在进行的分离，并保留原有分轨。

JSON 包含 `stems`（`name`、`file` 或 `url`、`peak`、`rms`）、`scale`、`sections`（以秒为单位的 `start` 和 `label`；字母相同的段落听起来相似）、`seconds` 和 `model`。分轨按 `scale` 保存，以免削波：乘以 `1 / scale` 后相加即为原曲。网页的分轨工作室可以播放、静音和导出分轨。

工作室的其他任务只能通过 HTTP 使用（见 [HTTP API](references/http-api.md#stems)）：把轨识别为 MIDI（`POST …/stems/{name}/notes`，模型为 `rosvot`、`muscriptor`、`dettato`），给人声换一个音色（`…/convert`，`soulx-svc` 或 `seed-vc`），识别人声的歌词（`…/lyrics`，`qwen3-asr` 或 `qwen3-asr-small`），以及按人声的旋律唱新歌词（`…/sing`，`soulx-svs` 加 `rosvot`）。用 `install.py --backend metal --models MODELS --add NAME` 安装这些模型。每项都作为这首歌的任务运行：轮询 `GET …/stems`，直到 `job.status` 不再是 `running`。`POST …/stems/save` 用选定的轨生成曲库中的一首新歌。每个模型的许可都在 `tools` 中，并适用于它生成的结果。

<a id="time-the-lyrics"></a>

## 给歌词标上时间

`acemusic lyrics ID -o song.lrc --json` 给歌曲自己的歌词标上演唱时间，并保存 LRC 文件。歌词识别模型（`qwen3-asr` 或 `qwen3-asr-small`）把歌听一遍，已分轨时只听人声。JSON 中有 `lines`（`text`、以秒计的 `start` 和 `end`、`estimated`）、`sung`（有多少行要唱）和 `file`；没有人唱的行不在其中。不加 `-o` 时直接输出 LRC 文本。

<a id="change-or-clone-a-voice"></a>

## 换声与人声克隆

把曲库中一首歌的人声换成参考录音的音色，旋律、歌词和伴奏不变。目前没有对应的命令，需要调用服务，用 `acemusic service start` 启动。克隆音色之前，先确认用户有权使用这个声音。模型只需安装一次，使用仓库中的 `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs --add soulx-svc`（NVIDIA 显卡用 `--backend cuda`；第一次会编译引擎）；最后一个请求的回复中，`tools.svc` 列出已安装的模型及其许可。

```sh
api=http://127.0.0.1:23765
acemusic separate ID --json
curl -fsS --data-binary @voice.wav $api/api/sessions/ID/stems/references
curl -fsS -H 'Content-Type: application/json' -d '{"model": "soulx-svc", "reference": {"upload": "ref-…"}, "pitch_shift": 0}' $api/api/sessions/ID/stems/vocals/convert
curl -fsS $api/api/sessions/ID/stems
```

`references` 返回下一个请求要用的 `ref-…`；如果要用另一首已分离歌曲的音色，改为传入 `{"song": "ID2", "track": "vocals"}`。重复最后一个请求，直到 `job.status` 不再是 `running`。`job.output` 是新轨的名称，这里是 `vocals-soulx-singer`。然后把它和其他轨（不含 `vocals`）一起保存为曲库中的新歌：

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"tracks": [{"name": "vocals-soulx-singer", "volume": 1}, {"name": "drums", "volume": 1}, {"name": "bass", "volume": 1}, {"name": "other", "volume": 1}]}' $api/api/sessions/ID/stems/save
```

要按同样的旋律唱新歌词，向 `…/stems/vocals/sing` 发送 `{"model": "soulx-svs", "reference": …, "lyrics": "…"}`（需安装 `soulx-svs` 和 `rosvot`）。它能唱中文和 oh、la 等衬词；使用上传的参考录音时，还要在 `reference.lyrics` 中给出录音所唱的歌词。新的轨名为 `vocals-sung`。全部接口见 [HTTP API](references/http-api.md#stems)。

<a id="draw-artwork-for-a-song"></a>

## 为歌曲画封面

`acemusic picture ID -o covers/ --use --json` 用这台电脑上的画图模型画四张图，保存下来，并把第一张用作歌曲封面。`acemusic picture --list` 列出约六十个画图模型及其许可，还有可用的风格；`acemusic picture --install flux2-klein` 下载一个模型（5.3 GB），请先征得用户同意。风格和画面会根据歌曲选择；想自己决定时，先看歌词，再传入 `--style` 和 `--scene "what to draw, in English"`（用英文描述画面）。写一个明确的主体，不要让图上出现文字，模型写出来会有错字。`--shape wide` 或 `tall` 用于音乐视频。生成歌曲时，画图会等着。

<a id="make-a-music-video"></a>

## 音乐视频

```sh
acemusic video ID --themes aurora,rhythm --ratio 9:16 --length 30 -o video.mp4 --json
```

画面根据歌曲自己的声音绘制，不需要模型。`acemusic video --list` 列出主题。主题按给出的顺序出现，在歌曲换段处切换；选两到五个适合这首歌的。不加 `--themes` 时，使用用户在网页上剪好的版本，没有就自动选主题。`still`、`gallery` 和 `blocks` 显示歌曲自己的图片，请先用 `acemusic picture ID --shape wide` 画几张（9:16 用 `tall`）。

如果想要生成出来的场景，可以用视频模型做五秒长的片段：先运行 `acemusic picture ID --video --count 4 --scene "what to see and what moves, in English"`（用英文写画面和动作），再运行 `acemusic video ID --clips`。`--from NAME` 让这首歌的一张图片动起来。这需要视频模型：`acemusic picture --install fastwan-5b` 会下载 10.5 GB，请先征得用户同意。`--list` 里标着 online 的模型需要用户自己的 API Key（在“设置 › Provider”里填写），每个片段都会从用户的账户收费：只有用户同意后才能用，也不要让用户把 Key 粘贴到对话里。`--seconds N` 设定这类片段的时长。一个片段在数据中心显卡上约半分钟，在小显卡上要很多分钟。

- `--ratio` 可选 `16:9`、`9:16` 或 `1:1`；`--length` 为 15、30 或 60 时取歌曲最精彩的一段，0 为整首；`--quality` 是 720、1080 或 2160 线；`--fps` 为 30 或 60。
- 视频由 Chrome、Edge、Chromium 或 Brave 在后台绘制，不弹窗口。都没有安装时会打开用户常用的浏览器，做完前不能关闭。
- JSON 里有 `file` 和 `bytes`。视频也会和歌曲一起保存在曲库里。想手动剪辑，用户可以在网页上打开这首歌的音乐视频。

Spin（一首接一首的新歌）在网页中使用，没有对应的命令。

<a id="edit-a-film-on-many-tracks"></a>

## 在多条轨道上剪影片

一个项目里有画面、声音和文字的轨道。你工作时，用户可以在网页上开着它：每次改动都会马上显示，并标着你的名字，用户也可以自己改。不需要屏幕或鼠标。

```sh
acemusic project new --name "Trailer" --song ID --json      # begin with a library song; the id is in the result
acemusic project add PROJECT clip.mp4                       # a video, picture or sound file
acemusic project edit PROJECT changes.json --by Cutter --note "Rough cut" --json
acemusic project make PROJECT "The harbour wakes before the town." --kind speech --start 2 --by Voice
acemusic project look PROJECT --by Cutter -o look.jpg       # frames of the film side by side, each with its time
acemusic project show PROJECT --json                        # tracks, clips, files, revision, who is at work
acemusic project export PROJECT -o film.mp4
```

`changes.json` 是一个列表。要么全部完成，要么一个都不做，并在错误里说明原因：

```json
[{"op": "place", "source": {"kind": "video", "file": "clip.mp4"}, "start": 0, "length": 6, "as": "a"},
 {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": "after:$a", "length": 4, "join": {"id": "dissolve", "length": 0.5}},
 {"op": "place", "source": {"kind": "text", "text": "First light", "style": "title"}, "start": 1, "length": 3},
 {"op": "split", "clip": "$a", "at": 3.2, "as": "b"},
 {"op": "set", "clip": "$b", "scale": 1.2, "contrast": 1.1}]
```

- 时间以秒为单位，也可以写 `"end"`、`"after:CLIP"`、`"before:CLIP"`。片段用 ID 指定；同一列表里前面的改动用 `as` 起过名字时，可以写 `$name`。
- `place` 需要 `source`：`song` 或 `stem`（`id`、`stem`），`video`、`image` 或 `audio`（`file`），`theme`（`id`，用 `acemusic video --list` 查看），`effect`（`id`）、`text`（`text`、`style`：title、caption、outline、sing、neon、serif、type），或 `code`。不写 `track` 时会放到有空位的轨道。
- 其他操作：`swap`（`source`）、`split`、`move`（`to` 或 `by`，以及 `track`）、`trim`（`start`、`end`）、`remove`（`ripple` 会合上空隙）、`gap`（插入或去掉一段时间）、`track`（`add`：text、effect、picture 或 sound；`above` 或 `below` 另一条轨道；或修改 `volume`、`pan`、`mute`、`solo`、`hidden`、`eq`、`squeeze`、`space`）、`project`（`name`、`shape`、`fps`、`volume`）。
- 轨道从最上层往下排列。`effect` 片段在它的时长内作用于下面的所有图层：grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido。`amount`（0 到 1）是强度；shake、pulse 和 flash 会跟随歌曲节拍，`beat` 设为 false 时匀速。
- 任何片段或特效都可以加 `mask`：`{"shape": "circle", "x": 0, "y": 0, "w": 0.7, "h": 0.7, "feather": 0.1, "invert": false}`。形状有 linear, band, circle, box, heart, star；`x`、`y` 是相对片段中心的位置，以片段大小为单位；`w`、`h` 以片段短边为单位。`blend` 可选 screen, add, lighten, multiply, darken, overlay, soft, difference。`flipX` 和 `flipY` 翻转画面。
- `set` 调整画面和声音：`volume`、`fadeIn`、`fadeOut`、`speed`、`x`、`y`、`scale`、`angle`、`opacity`、`fit`、`crop`、`bright`、`contrast`、`color`、`enter` 和 `leave`（片段怎样出现和消失，时长是 `fadeIn` 和 `fadeOut`：fade、soft、grow、shrink、toleft、toright、toup、todown、spin、pop；文字还可以用 type 或 letters，一个字一个字出现）、`loop`（`id`：sway、breathe、shake、turn、float、blink；`length`），以及做运动用的 `keys`（`{"scale": [[0, 1], [4, 1.3]]}`；蒙版的关键帧只写与它不同的部分：`{"mask": [[0, {"x": -0.3}], [2, {"x": 0.3}]]}`）。
- 片段的颜色，或用 `grade` 特效调整它下面的所有画面：`bright`、`contrast`、`color`（1 为原样），`warmth`、`tint`、`highlights`、`shadows`、`vignette`（-1 到 1），`sharpen`、`grain`、`faded`（0 到 1），以及一个 `filter`：`{"id": "teal", "amount": 0.8}`。可用的 id：clear、airy、vivid、sunny、cream、rose、cold、forest、teal、dusk、night、neon、cinema、retro、washed、sepia、grey、noir。`chroma` 去掉一种颜色，例如绿幕：`"#1eb442"` 或 `{"color": "#1eb442", "strength": 0.4, "feather": 0.1, "shadow": 0}`。
- `speed` 从 0.1 到 100。`curve` 是变化的速度：montage, hero, bullet, jump, flashin, flashout，或者一组点 `[[0, 1], [0.5, 4], [1, 1]]`，每个点是［片段中的位置，速度 0.1 到 10］。4 倍以内声音不变调，`pitch: true` 让音高跟着变。`beats` 是歌曲、声音或视频上的节拍点，用影片的秒数表示；`show` 会列出已有的点。
- 形状为 `pen` 的蒙版用 `points` 给出 3 到 40 个点：`[x, y]`，带弧线时是 `[x, y, 入 x, 入 y, 出 x, 出 y]`，从片段中心算起，以短边为单位。
- `compound`（`clips`、`name`）把几个片段合成一个，自带轨道，能像视频一样调整。`inside`（`clip`、`ops`）修改里面的内容，时间从复合片段自己的开头算起，所有副本一起改变。`dissolve`（`clip`）把它放回轨道。`show` 在 `inside` 下列出里面的内容。
- `acemusic project captions PROJECT --by NAME` 把说的话识别成字幕，加 `--lyrics` 识别唱的词，放在单独的文字轨上（`--clip`、`--language`、`--clear`）。
- `join` 是从前一个紧挨着的片段到这个片段的转场：`{"id": "dissolve", "length": 0.5}`。它在切点前后各占一半，两个片段都不会变短。可用的有：dissolve、black、white、blur、near、far、left、right、up、down、spin、cover、coverup、wipe、wipeleft、circle、blinds、tear、cells。中间有空隙就没有转场。
- 每做完一组改动就看一下对应时间的画面（`--at 3.1,3.3,6`）。`--dry-run` 只说明会发生什么。`undo --by NAME` 撤销你自己的上一次改动，不影响别人的。

<a id="speech-sounds-music-pictures-and-videos-made-on-the-timeline"></a>

### 在时间线上生成语音、音效、音乐、图片和视频

`make` 让这台电脑上的模型或在线模型生成一个片段，放到需要的位置。位置会马上占好，别人可以继续在周围工作；生成完就会出现在那里。

```sh
acemusic project make PROJECT                               # which models are here: speech, sound, picture, video, music
acemusic project make PROJECT storyboard.json --by Visuals --no-wait --json
acemusic project make PROJECT --clip CLIP "Other words"     # make a clip again; without words, another try
```

```json
[{"kind": "picture", "text": "A red boat in a harbour at dawn, wide shot", "start": 0, "as": "boat"},
 {"kind": "video", "text": "The boat leaves the harbour, slow push in", "from": "$boat", "as": "leaves"},
 {"kind": "video", "text": "The boat reaches open water", "from": "$leaves"},
 {"kind": "speech", "text": "Every morning the harbour wakes before the town.", "start": 1},
 {"kind": "sound", "text": "gulls and water against wood", "seconds": 8, "start": 0}]
```

- 同一列表里的片段会在一条轨道上依次排列，除非写了 `start`。语音的长度由文字决定，后面的台词会跟着移动。其他种类用 `seconds`。
- `from` 决定视频从什么画面开始：影片里的某个时间、项目里的图片文件，或列表中前面某个片段的 `$name`（还在生成也可以）。接在视频后面时，会从它的最后一帧继续，人物和场景在镜头之间保持一致。`last` 是结束画面，仅部分模型支持。
- `make` 会等全部完成。加 `--no-wait` 会立即返回，用 `show` 查看正在生成和失败的片段。`--cancel CLIP` 停止其中一个。
- 每次生成的结果都留在文件里。`{"op": "swap", "clip": ID, "source": {"kind": "video", "file": "name (2)"}}` 可以换成另一个，并保留原来的画面调整。
- 在线模型会向用户收费，不加 `--paid` 会被拒绝。先告诉用户要生成什么，得到明确同意后再用。

<a id="pictures-drawn-by-code"></a>

### 用代码画的画面

`code` 片段是一段 JavaScript，能画出任意时刻的画面，所以可以像视频一样切开、移动和修改：

```json
{"op": "place", "source": {"kind": "code", "name": "pulse", "code": "function draw(canvas, at) { const page = canvas.getContext('2d'); page.fillStyle = '#0b0d14'; page.fillRect(0, 0, at.width, at.height); page.fillStyle = '#ff8f3f'; page.beginPath(); page.arc(at.width / 2, at.height / 2, at.height * (0.1 + 0.2 * at.sound.bass), 0, 7); page.fill(); }"}, "start": 0, "length": 8}
```

- `at` 里有 `time` 和 `seconds`（片段内）、`progress`（0 到 1）、`frame`、`fps`、`width`、`height` 和 `sound`（`level`、`bass`、`mid`、`high`、`beat`，大约在 0 到 1 之间，来自片段下面的歌曲）。`setup(canvas, at)` 会在开始前运行一次。可以使用 `clamp`、`lerp`、`ease` 和 `random(n)`。画布也支持 `webgl2`，可以写着色器。
- 只根据 `at` 来画，不要依赖上一帧：画面不一定按顺序请求。`Math.random()` 对同一帧总是给出相同的数。尺寸请按 `at.width` 和 `at.height` 的比例来写。
- 它单独运行：没有网络、文件，也接触不到网页。图片和视频请放在各自的轨道上。程序出错时，`look` 会返回错误。
- 用其他程序（Blender、Python、Three.js）制作的影片，先渲染成 MP4，再用 `add` 添加。

<a id="several-agents-on-one-film"></a>

### 几个 agent 一起剪

给每个 agent 分一部分工作、一个自己的 `--by` 名字，以及自己的轨道或时间段；它们可以同时编辑同一个项目。

1. 由一个 agent 新建项目，写好计划（段落、氛围、谁做什么），并添加文件。其他 agent 用 `join PROJECT --by NAME --doing "Titles"` 加入。
2. 常见分工：**Cutter**（什么时候放哪个画面，对准节拍）、**Titles**（文字和歌词）、**Visuals**（代码画面、主题、生成的图片）、**Sound**（人声、音效、音量、淡入淡出、分轨）、**Reviewer**（只看，并告诉别人在什么时间改什么）。
3. 每个 agent 都先读 `show`，再把其中的 `revision` 作为 `--base` 传入。改的是不同片段时，所有改动都会保留。如果别人之后改过同一个片段，你的改动会被拒绝，回复里有这个片段现在的样子：请重新判断，不要原样重试。
4. `look` 的结果是共享的：请求相同时间的 agent 会马上得到同一张图。`changes PROJECT --since N` 说明谁做了什么。
5. 执行 `export` 之前，由 Reviewer 看一遍整部影片。

<a id="change-or-reuse-songs"></a>

## 修改或复用歌曲

| 任务 | 命令 |
| --- | --- |
| 列出曲库中的歌曲 | `acemusic list --json`（`--limit 0` 表示全部） |
| 查看详情、构思、歌词、乐谱 | `acemusic show ID --json`，或 `--lyrics`、`--score`、`--caption` |
| 获取歌曲乐谱（没有乐谱时从音频转谱） | `acemusic score ID -o song.abc` |
| 导出 MIDI 或 MusicXML | `acemusic score ID -o song.mid`，或 `-o song.musicxml` |
| 保留前 30 秒，重新生成其余部分 | `acemusic retake ID --at 30 -o new.flac` |
| 以另一种格式再次保存音频 | `acemusic export ID -o song.mp3` |
| 将音频文件添加到曲库 | `acemusic upload song.mp3 --json`（标题和歌词取自文件标签） |
| 为上传的歌曲填写描述或歌词 | `acemusic edit ID --description "…" --lyrics-file words.txt` |
| 暂停、继续、停止当前歌曲的生成 | `acemusic pause`、`acemusic resume ID -o song.flac`、`acemusic stop` |
| 查看服务正在做什么 | `acemusic ps --json` |
| 查看是否发布了新版本 | `acemusic update --json` |
| 在所选后端上用四首歌曲测速 | `acemusic profile --json -o report.json` |
| 在所选后端上比较精度、流式生成和 AR 并发 | `acemusic profile --full --json` |
| 获取或比较测速报告 | `acemusic profile --list` 或 `acemusic profile --show latest --compare ID --json` |
| 查看 M5 Max 的参考实测结果，或导出完整报告 | `acemusic profile --show reference` 或 `acemusic profile --show latest -o report.md` |
| 关闭服务并卸载模型 | `acemusic service stop --json` |

默认一次生成一首歌曲，除非歌曲指定了 `--concurrency N`（2–4）：此时队列中并发度和采样设置相同的新歌曲可一起生成（支持 Apple 芯片，以及使用 vLLM 语言模型的 Linux GPU）。此选项允许请求与其他请求分组，不会创建 N 首歌曲。其他情况下，`run` 会等待轮到自己。要暂停或停止并发生成中的某一首歌曲，请指定其歌曲 ID。歌曲会保留在曲库中，也可通过服务地址下的网页查看（默认地址为 http://127.0.0.1:23765）。

`stop` 停止生成歌曲，服务和模型仍保持加载状态。用户想关闭服务或释放模型内存时，使用 `service stop`；它作用于 `ACEMUSIC_HOST` 指定的服务。该命令请求服务有序清理资源，并等待服务停止响应。`run` 占用终端时，可从另一个终端或通过智能体、脚本执行 `pause ID` / `stop ID`。网页按钮使用相同的按歌曲操作的 HTTP 端点。在 `run` 运行期间按 Ctrl-C，客户端会以退出码 130 退出，并停止生成对应歌曲。有关服务关闭和超时，请阅读[服务指南](references/service.md)。

在脚本中处理输出时，请显式指定音频路径并使用 `--json`；不要在标准输出中混合二进制音频和 JSON。有关结果处理、导出已生成的部分、继续生成和从指定位置重新生成，请阅读[工作流程](references/workflows.md)。

<a id="when-something-fails"></a>

## 出错时

- `Error: could not reach the ACE Music service`：`ACEMUSIC_HOST` 指向了另一台未运行 `acemusic serve` 的机器。
- `The service could not load its models`：查看 `~/.config/acemusic/service.log`；通常是缺少 `models/` 文件夹或内存不足。
- `A cover needs SheetSage2`：按输出的步骤操作，由用户安装。
- 如果歌曲被其他人暂停，`run` 会以退出码 1 结束，并提示使用 `resume`。如果歌曲被停止，则会提示使用 `export` 导出已生成的音频部分。

<a id="more"></a>

## 更多信息

- 模型选择、服务生命周期、设置和故障排查：[references/service.md](references/service.md)
- 生成、翻唱、控制和脚本输出约定：[references/workflows.md](references/workflows.md)
- 所有命令和选项：[references/cli.md](references/cli.md)
- 命令使用的 HTTP API，供直接与服务通信的程序参考：[references/http-api.md](references/http-api.md)
