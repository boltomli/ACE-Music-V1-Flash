<a id="the-acemusic-command"></a>

# `acemusic` 命令

[English](../../../CLI.md) · 简体中文 · [日本語](../../ja/docs/CLI.md) · [한국어](../../ko/docs/CLI.md)

`acemusic` 用于在终端中生成歌曲。它连接本机服务，由服务将模型常驻内存；如果服务尚未运行，命令会自动启动它。[网页和桌面应用](APP.md)以及 [HTTP API](API.md) 也使用同一个服务，因此在任一客户端生成的歌曲，都会显示在其他客户端中。

本指南按任务介绍各组命令。[自动生成的参考文档](../skills/acemusic/references/cli.md)来自 `--help` 的输出，列出了每个命令的全部选项。

- [生成第一首歌之前](#before-the-first-song)
- [生成歌曲](#make-a-song)
- [歌词、时长和随机种子](#lyrics-length-and-seed)
- [编辑计划](#edit-the-plan)
- [示例与已保存的提示词](#examples-and-saved-prompts)
- [曲库](#the-library)
- [保存音频](#save-audio)
- [乐谱](#scores)
- [暂停、继续、停止、重新生成](#pause-continue-stop-regenerate)
- [翻唱](#covers)
- [分轨](#stems)
- [同步歌词](#timed-lyrics)
- [封面](#artwork)
- [音乐视频](#music-videos)
- [服务](#the-service)
- [模型与本机配置](#models-and-this-computer)
- [测速](#measure-speed)
- [脚本与智能体](#scripts-and-agents)
- [不使用服务](#without-the-service)
- [环境变量](#environment-variables)
- [故障排查](#when-something-fails)

<a id="before-the-first-song"></a>

## 生成第一首歌之前

[INSTALL.md](INSTALL.md) 中的单行安装命令会安装程序、准备 Python 环境并下载模型。手动完成这些步骤时，运行以下三个命令：

```sh
acemusic setup       # the Python environment; loads no model
acemusic download    # the model files this computer loads
acemusic run "Warm jazz piano" -o piano.flac
```

`acemusic --help` 列出所有命令，`acemusic COMMAND --help` 列出某个命令的选项。`acemusic --version` 输出版本号。

<a id="make-a-song"></a>

## 生成歌曲

```sh
acemusic run "warm indie folk, fingerpicked guitar, soft female vocal" -o folk.flac
```

描述用于说明你想要的歌曲效果：风格、乐器、情绪、人声和速度。首次执行 `run` 会启动服务，并等待模型加载；之后再运行会立即开始。

生成过程中，终端会显示模型写出的构思（描述、速度、调性、拍号、时长、语言）、对比已生成时长与计划时长的进度条，以及各阶段的耗时。歌曲完成后会保存到 `-o` 指定的文件中，命令随后输出文件路径。

| 音频输出位置 | 命令 |
| --- | --- |
| 文件 | `acemusic run "…" -o song.flac` |
| 其他格式 | `-o song.mp3`、`-o song.wav`、`-o song.m4a`（AAC）、`-o song.opus`、`-o song.ogg`（Vorbis），或 `--format mp3` |
| 管道或重定向 | `acemusic run "…" > song.flac`，或 `-o -` |
| 当前文件夹 | 在终端中运行 `run` 时不加 `-o`，会将歌曲保存为以标题命名的 FLAC 文件 |

每首歌也都会保存在曲库中。歌曲完成后才会写出音频。要边生成边听，打开网页（`acemusic ps` 会输出地址），然后点击播放。

在 `run` 运行期间按 Ctrl-C 会停止生成这首歌，服务仍会继续运行。已生成的部分保留在曲库中。

<a id="lyrics-length-and-seed"></a>

## 歌词、时长和随机种子

```sh
acemusic run "synth pop, bright female vocal, 118 BPM" \
  --lyrics-file lyrics.txt --duration 150 --seed 42 -o pop.flac
```

| 选项 | 含义 |
| --- | --- |
| `--lyrics TEXT` | 直接在命令行中提供歌词 |
| `--lyrics-file FILE` | 从 UTF-8 文件读取歌词；设为 `-` 时从标准输入读取，因此可以使用 `cat lyrics.txt \| acemusic run "…" --lyrics-file -` |
| `--duration SECONDS` | 目标时长，最大为 600。未指定时由模型决定。歌曲可能提前结束，结果会报告实际时长。 |
| `--seed N` | 采样的随机种子。只有模型、后端、精度和并发数都相同时，相同的随机种子才会生成相同的歌曲。 |
| `--whole-song` | 等全部音乐 token 生成完毕后，一次性渲染音频，不随 token 的生成逐窗口渲染 |
| `--no-think` | ACE-Step 1.5：语言模型只写规划，不生成音乐 token，由 DiT 直接生成整首歌 |
| `--concurrency N` | 1 到 4。允许服务将这首歌与队列中指定了相同并发数的其他歌曲一起生成。此选项不会生成 N 首歌。 |

歌词中的段落标签要单独占一行。生成纯音乐时不填歌词。

```text
[Verse]
Morning light on the kitchen floor
Coffee steam and an open door

[Chorus]
Stay a little longer
```

<a id="edit-the-plan"></a>

## 编辑计划

模型在生成音乐之前会先写一份计划，内容包括描述、速度、调性、拍号、时长和语言。音乐 token 和 DiT 都遵循这份计划，所以不改提示词、只编辑计划，也能改变歌曲。

```sh
acemusic plan "warm R&B, female vocal" --lyrics-file words.txt --seed 42 -o song.plan.yaml
# edit song.plan.yaml, then
acemusic run "warm R&B, female vocal" --lyrics-file words.txt --seed 42 --plan song.plan.yaml -o song.flac
```

| 选项 | 含义 |
| --- | --- |
| `acemusic plan … -o FILE` | 只写出计划，每行一个 `field: value`（字段: 值）。它仍会在曲库中添加一个没有音频的条目。带 `--score` 或 `--cover` 时也会读取该乐谱。 |
| `acemusic plan --from ID` | 写出已有歌曲的计划，不生成任何内容。 |
| `--plan FILE` | 固定文件中的字段。删除某一行即可让模型自行决定该字段；以 `#` 开头的行是注释。同时给出 `--duration` 时，它优先于文件中的值。 |
| `--plan-caption TEXT`, `--plan-caption-file FILE` | 只替换计划中的描述。不能与自带描述的 `--plan` 同时使用。 |
| `--plan-caption-prompt` | 计划之后，乐谱和音乐阶段也改为读取编辑后的描述，而不是传给 `run` 的描述。默认关闭。 |

字段包括 `bpm`、`caption`、`duration`、`keyscale`（如 `B♭ minor` 或 `F# major`）、`language`（一个代码，如 `en`）和 `timesignature`（每小节拍数，如 `4`）。描述过长时，速度、调性和时长可能被挤出 DiT 的 512 token 文本输入，请把描述控制在几句话以内。

<a id="examples-and-saved-prompts"></a>

## 示例与已保存的提示词

程序内置 200 条示例提示词，涵盖 30 种语言，也包括纯音乐。这些提示词无需服务即可使用。

```sh
acemusic examples                               # all of them
acemusic examples --language en --style jazz    # filter
acemusic run --example 009 -o duet.flac         # make that one
```

```text
ID    LANGUAGE   STYLE   DESCRIPTION
009   en         Jazz    Jazz with Rock Elements singing a Duet (male + female); …
```

`--language` 接受语言代码或 `instrumental`；`--style` 按风格名称的部分文字匹配。

你可以把自己的描述和歌词保存为提示词。保存后也能在网页中使用。

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" --language instrumental --style jazz
acemusic examples --mine                        # saved prompts; their IDs begin with m
acemusic run --example m66160a -o evening.flac
acemusic prompt rm m66160a
```

删除提示词不会删除用它生成的歌曲。

<a id="the-library"></a>

## 曲库

每首歌都会保存在曲库中，同时保留描述、歌词、构思、随机种子和乐谱。

```sh
acemusic list                 # the 20 newest songs
acemusic list --limit 0       # all of them
acemusic show 71e7e6b0        # one song's details
```

```text
ID         TITLE           LENGTH   STATUS     MODIFIED
71e7e6b0   Evening piano   0:30     complete   2026-12-02 18:56
```

你可以用歌曲 ID、`list` 显示的 ID 前缀，或完整标题来指定歌曲。标题可能重复，因此脚本中应使用 ID。

| 命令 | 功能 |
| --- | --- |
| `acemusic show SONG` | 显示标题、状态、构思、描述和歌词 |
| `acemusic show SONG --lyrics` | 仅显示歌词；`--caption` 仅显示描述，`--score` 仅显示乐谱 |
| `acemusic edit SONG --title "New title"` | 重命名歌曲 |
| `acemusic upload FILE` | 将音频文件添加到曲库。标题、描述和歌词取自文件标签。文件最大为 300 MB。 |
| `acemusic edit SONG --description "…" --lyrics-file lyrics.txt` | 修改已上传歌曲的描述和歌词 |

<a id="save-audio"></a>

## 保存音频

```sh
acemusic export 71e7e6b0 -o song.mp3
acemusic export 71e7e6b0 --format wav > song.wav
```

`export` 将曲库中的歌曲保存为 FLAC、MP3、WAV、AAC（`.m4a`）、Opus 或 Ogg Vorbis（`.ogg`）文件，音频为 48 kHz 立体声，响度统一到 −16 LUFS。默认根据文件扩展名确定格式，也可用 `--format` 指定。除 Mac 外，AAC 需要 FFmpeg。已停止生成的歌曲同样可以导出，文件中包含已生成的部分。

<a id="scores"></a>

## 乐谱

加上 `--abc` 后，模型会先用 [ABC 记谱法](https://abcnotation.com/)写出乐谱，再按乐谱生成音乐。

```sh
acemusic run "acoustic guitar ballad" --abc -o song.flac     # writes song.flac and song.abc
acemusic score 71e7e6b0                                      # print a saved song's score
acemusic score 71e7e6b0 -o song.mid                          # save it as MIDI
```

| `run`、`resume`、`retake`、`export` 的选项 | 含义 |
| --- | --- |
| `--score-format abc\|midi\|musicxml` | 与音频一同保存的乐谱文件格式，默认为 ABC |
| `--score-output FILE` | 乐谱的保存路径；格式由扩展名决定（`.abc`、`.mid`、`.midi`、`.xml`、`.musicxml`） |

没有乐谱的歌曲不会保存乐谱文件。对这类歌曲运行 `acemusic score SONG` 会将音频转成乐谱，这需要 [SheetSage2](COVER.md)。

ABC 无需额外工具。MIDI 使用 `abc2midi`，MusicXML 使用 `abc2xml`。你需要自行安装这两个工具；如果它们不在 `PATH` 中，可用 `ACEMUSIC_ABC2MIDI` 和 `ACEMUSIC_ABC2XML` 指定路径。详见[乐谱导出](../skills/acemusic/references/workflows.md#score-exports)。

要按已有乐谱生成歌曲，提供乐谱文件和时长：

```sh
acemusic run "string quartet, warm hall" --score melody.abc --duration 120 -o quartet.flac
```

<a id="pause-continue-stop-regenerate"></a>

## 暂停、继续、停止、重新生成

`run` 会一直占用终端，直到歌曲生成完成。以下命令可在另一个终端或脚本中运行。

```sh
acemusic ps                         # what is being generated
acemusic pause 71e7e6b0             # pause it; the waiting run exits with status 1
acemusic resume 71e7e6b0 -o song.flac
acemusic stop 71e7e6b0              # end it and keep what was generated
```

未指定歌曲时，`pause`、`stop` 和 `resume` 会作用于正在生成的歌曲。`pause` 和 `stop` 会让模型保持加载状态；服务未运行时，这两个命令也不会启动服务。`stop` 结束歌曲生成；要关闭服务，使用 `acemusic service stop`。

`retake` 保留歌曲的开头，重新生成后续部分，并保存为一首新歌。原歌曲仍然保留。

```sh
acemusic retake 71e7e6b0 --at 30 --seed 43 -o variation.flac
```

切点会向下对齐到完整的音乐 token 边界，每个 token 为 80 ms。例如，`--at 5` 的实际切点是 4.96 s。

`retake --lyrics-file` 和 `--description` 可以修改重新生成部分所用的文本。

`replace` 重新生成已完成歌曲中的一段，其余部分保留，同样保存为一首新歌：

```sh
acemusic replace 71e7e6b0 --from 28.5 --to 33 --lyrics-file changed.txt -o new-line.flac
acemusic replace 71e7e6b0 --from 46 --to 46 --length 8 -o with-a-break.flac
acemusic replace 71e7e6b0 --from 30 --to 46 --length 0 -o shorter.flac
```

第一条命令替换 4.5 秒，第二条插入 8 秒，第三条剪掉 16 秒。说明：

- 要改歌词，请传入整首歌的歌词并只改那一句，片段从这句开始的位置起。从器乐间奏开始的片段可能仍是器乐。
- 时间按 80 毫秒取整。每个接缝旁最多 0.64 秒会重新渲染以便衔接，其余音频与原曲逐采样一致。
- 知道片段之后从哪一句歌词开始时，模型会同时读取后面的音乐和歌词。默认是所改歌词的下一句，但改的是段落第一句时默认关闭，因为模型先读了后文往往会漏唱新词；`--next-line` 用歌词行号指定另一句，0 表示关闭。没有指定时，新段落可能提前唱到后面的歌词，上传的歌曲尤其如此。
- 片段不能从 0 秒开始，因为模型需要有前面的音乐可以接续。开头只能剪掉。
- 使用新歌词或新描述时，新歌不再带有乐谱，因为乐谱包含旧内容。
- 需要 PyTorch 或 MLX 音频后端。上传的歌曲须先[编码](COVER.md)。

`rerender` 用相同的音乐 token 重新生成全部音频。`--strength` 小于 1 时从歌曲自身的潜变量开始，数值越小越接近原曲：

```sh
acemusic rerender 71e7e6b0 --strength 0.3 -o close.flac
```

在 RTX 3090 上，模型已加载时，替换 90 秒歌曲中的 15 秒用了 5.2 秒。

<a id="covers"></a>

## 翻唱

翻唱会保留歌曲的旋律与和弦，并根据你的描述重新编曲。旋律取自歌曲的乐谱；对于上传的歌曲，SheetSage2 会先将其转成乐谱。

```sh
acemusic sheetsage2                                   # is SheetSage2 set up?
acemusic sheetsage2 /path/to/sheetsage2-folder        # check a folder and remember it
acemusic run "jazz trio, brushed drums, gentle vocal" --cover original.flac -o cover.flac
acemusic run "8-bit chiptune" --cover 71e7e6b0 -o chip.flac
```

`--cover` 接受音频文件或曲库中的歌曲。翻唱歌曲与原曲时长相同；如果你没有提供歌词，也会沿用原曲歌词。SheetSage2 的设置方法见 [COVER.md](COVER.md)。

<a id="remixes"></a>

## 重混

`remix` 用另一种风格重新制作一首歌。它保留歌词和乐谱（旋律与和弦），其余部分按你的描述重新生成：

```sh
acemusic remix 71e7e6b0 "Liquid drum and bass, chopped breakbeats, deep reese bass, no guitars" --bpm 174 -o dnb.flac
acemusic remix 71e7e6b0 "Deep house, warm pads, four on the floor kick" --bpm 124 --melody-only -o house.flac
```

- `--bpm` 设置新速度。旋律保持最接近原来的快慢：74 BPM 的歌改成 174 BPM 的 drum and bass 时，旋律按 87 演唱，而不是快一倍以上。时长随速度变化。
- `--speed` 按倍数改变原曲速度，范围 0.5 到 2，不能与 `--bpm` 同用。`--speed 1.2` 表示快 20%。
- `--melody-only` 去掉和弦，由模型自行选择，结果离原曲更远。
- `--instrumental` 做出没有人声的版本，由乐器演奏原来的主旋律。
- 描述会原样使用。请写明鼓、贝斯和主奏乐器，以及不要出现的东西。风格的效果取决于模型对它的熟悉程度。
- `--lyrics-file` 为重混提供新歌词。上传的歌曲起初没有歌词，请在这里或用 `acemusic edit` 添加，否则重混不带歌词。
- 没有乐谱的歌曲与翻唱一样需要 SheetSage2。重混需要 Flash。

在 RTX 3090 上，模型已加载时，重混 60 秒的歌曲用了 14 到 22 秒。

如果想保持风格、只改变声音，请使用 `rerender --strength`。

<a id="voice-and-style-references"></a>

## 声音与风格参考

新歌可以使用一首歌的演唱者，以及另一首歌的风格。两者都接受曲库中的歌曲或音频文件，需要 Flash、PyTorch 或 MLX 音频后端，以及[音频编码器](COVER.md)。

```sh
acemusic run "Synthwave, gated drums, clear male vocal" --lyrics-file words.txt --voice 71e7e6b0 -o same-singer.flac
acemusic run "Mid-tempo indie pop" --lyrics-file words.txt --style mix.flac --style-as both -o same-style.flac
acemusic remix 71e7e6b0 "Synthwave, retro analog synths" --style 0c425714 -o styled.flac
acemusic reference 71e7e6b0 --as voice --start 48           # choose another passage
```

`--voice` 使用歌曲人声中最多 20 秒的片段。语言模型和 DiT 从该片段续写，因此新歌的嗓音与之相似；片段本身会在新歌开始前切掉。不使用声音转换。

- 先用 audio.cpp 模型分离人声，再用 audio.cpp 识别模型读取歌词。结果会保留，每首歌只需一次。没有识别模型时，用 `acemusic reference SONG --as voice --lyrics "..."` 提供该段歌词。
- 歌词必须与片段一致，否则模型会唱片段中的词，而不是你的词。
- 新歌必须有歌词，且不能使用指定乐谱，因此 `--voice` 不能与 `--score` 或 `--cover` 同用，成品也没有乐谱。
- 结果是相似而非复制，并随种子变化。嗓音或歌词不对时请换一个种子。

`--style` 使用完整混音中最响的 20 秒。`--style-as` 决定语言模型如何读取：`slot` 放入提示的参考位（默认），`turn` 作为上一轮对话，`both` 两者都用。使用 `both` 时，模型更容易漏唱新歌词。描述仍然有效，请写明同样的风格。

`acemusic reference` 只准备片段，`--start` 选择起点。使用参考的歌曲会整首渲染，因此生成过程中不能播放。

<a id="stems"></a>

## 分轨

`separate` 用 audio.cpp 分离模型把曲库中的歌曲拆成分轨，并随歌曲保存。模型列表和安装方法见[分轨分离](AUDIOCPP.md#stem-separation)。

```sh
acemusic separate 71e7e6b0 --list                     # installed separation models and their licenses
acemusic separate 71e7e6b0 -o stems/                  # separate, then save stems/<song>-vocals.flac and the rest
acemusic separate 71e7e6b0 --model bs-roformer-sw --again
```

只安装了一个模型时，不需要 `--model`。分离过的歌曲会立即返回已有分轨；使用 `--again` 或换一个 `--model` 会重新分离。`--cancel` 停止正在进行的分离，原有分轨会保留。`--json` 输出分轨、段落和耗时。网页的[分轨工作室](APP.md#the-studio)打开的是同一组分轨。

<a id="timed-lyrics"></a>

## 同步歌词

`lyrics` 给曲库中一首歌的歌词标上演唱时间，并写成 LRC 文件。需要先安装一个[歌词识别模型](AUDIOCPP.md)，例如 Qwen3-ASR。

```sh
acemusic lyrics 71e7e6b0                              # print the lines with their times
acemusic lyrics 71e7e6b0 -o song.lrc                  # save them
acemusic lyrics 71e7e6b0 --language Japanese --again  # listen again, in a given language
```

模型只需听一遍，歌曲已分轨时只听人声；之后时间会直接给出。命令会说明多少行有时间，其中多少行是估计的。`--json` 输出每一行和以秒计的 `start`、`end`。页面上的用法见[同步歌词](APP.md#lyrics-in-time-with-the-song)。

<a id="artwork"></a>

## 封面

`picture` 用这台电脑上的画图模型为曲库中的歌曲画封面，图片随歌曲保存。模型和要求见[封面](APP.md#artwork)。

```sh
acemusic picture --list                                # image models, their licenses and the styles
acemusic picture --install flux2-klein                 # download a model and the engine
acemusic picture --engines                             # installed and newest sd.cpp versions
acemusic picture --engine master-1288-addada6          # switch, installing it if needed
acemusic picture 71e7e6b0 -o covers/ --use             # draw four, save them, use the first as the cover
acemusic picture 71e7e6b0 --style oil --scene "a red boat in fog" --count 2
acemusic picture --install fastwan-5b                  # download a video model
acemusic picture 71e7e6b0 --video --count 4            # make four video clips
```

不写 `--style` 和 `--scene` 时，两者都根据歌曲选择。`--shape wide` 和 `--shape tall` 画的是音乐视频用的图。`--video` 改用视频模型生成[视频片段](APP.md#video-clips-made-by-a-model)，不指定比例时为横屏；`--from 名称` 让这首歌的图片动起来。在 **设置** › **Provider** 里填好 Key，或在启动服务的环境里设置后，可以用 `--model` 指定[在线模型](APP.md#video-models-of-an-online-service)，例如 `seedance-26-flash`，费用记在你的账户上；`--seconds` 设定每段时长，`--last 名称` 指定结尾的图片。只写 `--scene`、不写 `--style` 时，片段完全按你写的内容生成。生成歌曲时，画图会等着。`--cancel` 停止画图。`--json` 会列出每张图的画面、种子和文件。

<a id="music-videos"></a>

## 音乐视频

`video` 为已完成的歌曲制作音乐视频，画面根据声音绘制，和网页里一样。主题介绍见[音乐视频](APP.md#music-videos)。

```sh
acemusic video --list                                  # the themes
acemusic video 71e7e6b0 -o song.mp4                    # the whole song, 1080p
acemusic video 71e7e6b0 --themes aurora,rhythm --ratio 9:16 --length 30
acemusic video 71e7e6b0 --clips                        # filled with the song's video clips
```

不加 `--themes` 时，会使用你在网页上剪好的版本；没有剪过就自动选主题。视频由 Chrome、Edge、Chromium 或 Brave 在后台绘制，不会弹出窗口；如果都没有安装，会打开你常用的浏览器，请等视频做完再关闭。

<a id="the-service"></a>

## 服务

命令行、网页和桌面应用共用一个服务，由它将模型常驻内存。需要服务的命令会在后台启动它。

```sh
acemusic ps                 # is it running, and what is it doing?
acemusic service start      # start it now and wait until the models are ready
acemusic service stop       # shut it down and free the models' memory
acemusic serve              # run it in this terminal; Ctrl-C shuts it down
```

```text
HOST                     STATE   LANGUAGE MODEL   AUDIO     SHEETSAGE2      NOW
http://127.0.0.1:23765   ready   mlx              mlx gpu   not installed   idle
```

`ps` 只查看状态，不会启动服务。模型加载时，`STATE` 为 `warming`；其他状态为 `ready` 或 `failed`。

以下四种方式都能停止服务，并释放模型占用的内存：

| 操作入口 | 操作方法 |
| --- | --- |
| 终端 | `acemusic service stop` |
| 运行 `acemusic serve` 的终端 | Ctrl-C |
| 网页 | 打开**设置**，再点击**停止服务** |
| 桌面应用 | 在菜单栏或托盘图标的菜单中选择**完全退出**，或右键点击桌宠 |

如果服务因外部原因结束（如进程被终止或电脑关机），它的模型进程也会随之结束。

服务仅监听本机，地址为 `http://127.0.0.1:23765`。如果该端口已被其他程序占用，服务会依次寻找下一个空闲端口，最多到 23784；命令会自动找到它。用 `--port` 指定端口后，后续命令需要设置 `ACEMUSIC_HOST`：

```sh
acemusic service start --port 8776
ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic ps
```

`service start` 和 `serve` 可通过选项指定模型及其运行方式，包括 `--models DIR`、`--out DIR`（歌曲保存位置）、`--backend`、`--lm-backend`、`--bits`、`--precision`、`--staged` 等。这些选项仅对本次启动生效，不会保存。运行中的服务会继续使用启动时的选项；要更改选项，需先停止服务。[服务指南](../skills/acemusic/references/service.md)介绍了各个选项、后端，以及服务写入的文件。

后台启动的服务会将日志写入 `~/.config/acemusic/service.log`。

<a id="models-and-this-computer"></a>

## 模型与本机配置

```sh
acemusic hardware             # the GPU and the configuration chosen for it
acemusic download --dry-run   # what would be downloaded, and how much is missing
acemusic download             # download it
```

```text
System    macos aarch64
Memory    48 GiB
GPU 0     Apple M5 Max · 48.0 GiB unified memory

Recommended (Apple Max and Ultra class)
  Language model   4-bit unless --bits or the page asks for another
  Generation       streamed
```

| `download` 的选项 | 含义 |
| --- | --- |
| `--models DIR` | 下载目标文件夹；程序会将其记为模型文件夹 |
| `--source huggingface\|modelscope\|auto` | 下载来源。`auto` 使用[响应最好的下载源](INSTALL.md#download-sources)，优先 Hugging Face。 |
| `--precision bf16\|int8\|int4\|fp8\|mxfp8` | 指定其他语言模型精度，替代为当前 GPU 自动选择的精度 |
| `--model flash\|ace-step-1.5\|yue2\|ace-step-1.0` | 要下载的音乐模型；未指定时为 `flash` |
| `--sheetsage2` | 同时下载[翻唱](COVER.md)所需的 SheetSage2 和 MERT（非商用许可） |
| `--dry-run` | 显示将要下载的内容后退出 |

下载中断后，再次运行命令会从中断处继续。

`acemusic setup` 准备模型运行所需的 Python 环境。加上 `--with-drafter` 还会准备草稿模型，用于加速 NVIDIA GPU 上的语言模型。自行管理环境的开发者可将 `ACEMUSIC_PYTHON` 设为自己环境中的 Python 解释器路径。

`acemusic update` 会向 GitHub 查询是否发布了新版本，并显示安装方法。它自身不会安装任何内容。

<a id="songs-made-online"></a>

### 在线制作歌曲

```sh
export ACE_API_KEY=…
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
acemusic run "Upbeat synth pop, bright female vocal, 120 BPM" --lyrics-file words.txt -o song.flac
```

歌曲由 [ACE Music API](APP.md#songs-made-online) 制作，每首都计入你的 Key，不用下载任何东西。`--api-model` 可选 `acemusic1.0`（默认）或 `acemusic1.1-preview`，只有后者支持 `--score` 和 `--cover`。在 **设置** › **Provider** 填写的 Key 优先于 `ACE_API_KEY`。`--duration` 为 30 到 360 秒。速度、调性和拍号请写进描述。`pause` 和 `resume` 不会重复下单，`stop` 停掉的歌仍然计费。

<a id="measure-speed"></a>

## 测速

```sh
acemusic profile              # four fixed songs on this computer; asks before it starts
acemusic profile --yes -o report.md
acemusic profile --full       # also compare precisions, streaming and concurrency
acemusic profile --list       # saved reports
acemusic profile --show latest
```

报告会逐首列出各阶段耗时、语言模型每秒生成的 token 数、实时因子和内存峰值。[PROFILE.md](PROFILE.md) 介绍了如何阅读报告。

<a id="scripts-and-agents"></a>

## 脚本与智能体

每个客户端命令都支持 `--json`，使用后会向标准输出写入一个 JSON 结果；进度和错误信息写入标准错误。`--quiet` 可隐藏进度。

```sh
acemusic run "Acoustic folk, soft female vocal, 96 BPM" \
  --duration 120 --abc --seed 42 -o folk.flac --json --quiet > result.json
```

```json
{
  "id": "cccccccccccccccccccccccccccccccc",
  "title": "Morning light",
  "seconds": 30.0,
  "file": "/home/me/folk.flac",
  "format": "flac",
  "plan": {"bpm": 96, "keyscale": "C major", "timesignature": 4, "duration": 30},
  "seed": 42,
  "score_file": "/home/me/folk.abc",
  "score_format": "abc"
}
```

保留 `id`，以便在后续命令中使用。读取 JSON 时，用 `-o` 将音频保存到文件，避免音频和 JSON 共用标准输出。

| 退出状态码 | 含义 |
| --- | --- |
| 0 | 命令成功 |
| 1 | 命令失败，或等待生成的歌曲被暂停或停止 |
| 2 | 参数错误 |
| 130 | 被 Ctrl-C 中断 |

完整的输出约定见 [CLI 工作流](../skills/acemusic/references/workflows.md)。仓库还提供了[智能体技能](../skills/acemusic/guide.md)，帮助编程智能体使用这些命令。

在 **设置** › **AI 助手** 里，点一下就能把这个 skill 交给 ChatGPT、Claude、Cursor 或 Gemini CLI。`acemusic mcp` 会把同样的命令作为工具提供给支持 MCP 的助手。

<a id="without-the-service"></a>

## 不使用服务

`python -m acemusic.generate` 不通过服务，在单个进程中生成一首歌。它用于开发：模型为这首歌加载，生成结束后即释放。它支持 `acemusic serve` 的后端选项。

| 选项 | 含义 |
| --- | --- |
| `--bits 4\|8\|16` | 语言模型精度 |
| `--backend`、`--lm-backend` | 自行选择后端 |
| `--staged` | 先让语言模型运行完毕，再启动音频模型 |
| `--quiet` | 仅将模型进程的日志保存在歌曲的 `logs/` 文件夹中，不同时输出到终端 |

<a id="environment-variables"></a>

## 环境变量

| 变量 | 含义 |
| --- | --- |
| `ACEMUSIC_HOST` | 命令连接的服务地址，例如 `http://127.0.0.1:8776` |
| `ACEMUSIC_PYTHON` | 自行管理的模型环境中的 Python 解释器；设置后跳过程序管理的环境 |
| `ACEMUSIC_RUNTIME_DIR` | 程序管理的 Python 环境所在位置 |
| `ACEMUSIC_UV` | `setup` 使用的 `uv` 程序 |
| `ACEMUSIC_MODEL_REPOSITORY` | 为 `download` 指定其他模型仓库 |
| `ACE_API_KEY` | [在线制作歌曲](APP.md#songs-made-online)的 Key，设置里没有填写时使用；服务启动时读取 |
| `HF_TOKEN`、`HF_ENDPOINT`、`MODELSCOPE_API_TOKEN`、`MODELSCOPE_DOMAIN` | 两个模型平台的访问令牌和镜像地址 |
| `ACEMUSIC_ABC2MIDI`、`ACEMUSIC_ABC2XML` | 乐谱转换工具 |
| `ACEMUSIC_AUDIOCPP_SERVER` | 你自己的 [audio.cpp](AUDIOCPP.md) 服务器程序的绝对路径；设置后不使用已安装的版本 |
| `ACEMUSIC_SD_CLI` | 你自己的 `sd-cli` 程序的路径，用于[画封面](SDCPP.md)；设置后不使用已安装的版本 |
| `ACEMUSIC_PI` | 你自己的 [pi](https://github.com/earendil-works/pi) 程序的路径，用于[在线语言模型](APP.md#online-language-models)；设置后不使用已安装的版本 |
| `ACEMUSIC_ALLOWED_HOSTS` | 服务额外接受的主机名，用逗号分隔，供反向代理使用；在服务启动时读取 |
| `ACEMUSIC_AUDIO_IPC` | 设为 `file` 时，模型进程之间用文件传递音频，不用共享内存；适用于共享内存有问题的电脑 |
| `ACEMUSIC_LOG_LEVEL` | 模型进程的日志详细程度：`DEBUG`、`INFO`（默认）、`WARNING` 或 `ERROR` |
| `ACEMUSIC_UPDATE_URL` | 其他更新清单的地址，用于镜像或测试 |
| `ACEMUSIC_INSTALL_DIR`、`ACEMUSIC_RELEASE_BASE_URL` | 供[安装脚本](INSTALL.md)使用：安装目标文件夹，以及下载发布文件的地址 |
| `ACEMUSIC_LOW_VRAM`、`ACEMUSIC_SPLIT_VOCAB`、`ACEMUSIC_DECODER_HALF`、`ACEMUSIC_AUDIO_VRAM_GIB`、`ACEMUSIC_AUTO_CONFIG` | NVIDIA 运行时的内存相关开关；见[服务指南](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu) |
| `NO_COLOR` | 设为任意值即可关闭彩色输出 |

设置保存在 `~/.config/acemusic/settings.json` 中（如果设置了 `XDG_CONFIG_HOME`，则保存在该目录下）。

<a id="when-something-fails"></a>

## 故障排查

| 现象 | 处理方法 |
| --- | --- |
| `acemusic: command not found` | 安装目录未加入 `PATH`，默认目录为 `~/.local/bin`。将其加入 `PATH`，或使用完整路径运行程序。 |
| `ps` 显示服务未运行 | 生成第一首歌之前，这是正常情况。运行 `acemusic service start` 即可启动。 |
| 状态一直为 `warming` | 模型正在加载。如果一直没有进展，查看 `~/.config/acemusic/service.log`。 |
| 状态为 `failed` | `acemusic ps --json` 的 `failure` 会写明原因。程序已经试过占用更少的设置。解决问题后再启动；更多信息见 `service.log` 和歌曲目录下 `logs/` 中的日志。 |
| 找不到模型 | 运行 `acemusic download`，或用 `acemusic service start --models DIR` 指定已有的模型文件夹 |
| 进程因内存不足被终止 | 停止其他加载了模型的服务，选择更低精度，或使用 `--staged` 启动 |
| `score` 或 `--cover` 提示需要 SheetSage2 | 按 [COVER.md](COVER.md) 完成设置，再用 `acemusic sheetsage2` 检查 |
