<a id="cli-workflows-and-output-contracts"></a>

# CLI 工作流程与输出约定

[English](../../../../../../skills/acemusic/references/workflows.md) · 简体中文 · [日本語](../../../../ja/skills/acemusic/references/workflows.md) · [한국어](../../../../ko/skills/acemusic/references/workflows.md)

在智能体工作流程中，显式指定 `-o` 和 `--json`，保留返回的歌曲 ID，并将诊断信息输出到 stderr。以下命令说明现有行为。

<a id="generate-and-inspect"></a>

## 生成与查看

```sh
acemusic run "Acoustic folk, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 120 --abc --seed 42 \
  -o folk.flac --json > result.json

# Replace SONG_ID with result.json's id; titles can be ambiguous.
acemusic show SONG_ID --json
acemusic show SONG_ID --lyrics
acemusic score SONG_ID -o folk.abc --json
acemusic export SONG_ID -o folk.mp3 --json
```

`run`、`resume` 和 `retake` 会返回已完成歌曲的元数据，包括 `id`、`title`、`seconds`、`file`、`format`、`plan` 和 `seed`。请以实际的 `seconds` 为准，因为模型可能在达到请求时长前结束生成。如果 ID 的前八个字符足以唯一标识歌曲，就可以用这个前缀。只有命令成功后，才能将保存路径作为已完成歌曲的路径提供给用户。

| 输出模式 | stdout | stderr |
| --- | --- | --- |
| `run ... -o song.flac --json` | 一个 JSON 结果 | 进度或错误 |
| `run ... -o song.flac --json --quiet` | 一个 JSON 结果 | 错误；不显示进度 |
| `export ID --format flac > song.flac` | 二进制音频 | 诊断信息 |
| `show ID --lyrics` / `--score` | 文本 | 诊断信息 |

避免在同一条命令中将二进制音频和 JSON 混合输出到 stdout。需要读取 JSON 结果时，用 `-o` 保存音频。`serve` 是长期运行的前台进程，没有 `--json` 结果输出约定。

<a id="interactive-progress-and-listening"></a>

## 交互式进度与试听

在交互式终端中，`run`、`resume` 和 `retake` 会按带标签的字段显示构思：完整描述（按终端宽度换行）、速度、调性、拍号、时长和语言。构思就绪后，进度条会显示已生成音频的秒数、构思中的秒数及两者的比例，例如 `41.0 / 149.0 s 28%`。每当收到新音频时，进度条就会更新。构思就绪前，CLI 会显示等待或构思阶段。已等待的时间会始终显示。歌曲可能在达到构思时长前完成，此时进度条会保留实际比例。也可以通过 `acemusic show SONG_ID --json` 查看完整构思。

实时面板还会显示执行器测得的数据：

- 构思、乐谱和音乐：实测阶段耗时、新生成的 token 数和平均 tok/s。计数包含已接受的输出 ID，不包含提示词 token、保留的前缀和草稿模型提出的候选 token。耗时包含预填充和本轮采样中的所有等待时间；速率按每首歌曲的实际经过时间计算，多首歌曲共用一个并发批次时也一样。
- DiT 和解码器：实测总耗时、每个已完成窗口的平均秒数，以及窗口数。解码器首个片段的耗时已计入第一个窗口。正在执行、尚未完成的窗口，会在收到完成事件后计入。
- 彩色时间条与网页使用相同的时间区间，即从 `elapsed - seconds` 到 `elapsed`。构思、乐谱和音乐在同一条引擎时间轴上分行显示。首段音频的时间戳来自 `first_pcm`；CLI 的已用时间衡量的是当前命令的等待时长，在继续生成时，两者可能不同。

较旧的运行中工作进程和已保存歌曲可能没有 token 计数，面板会为这些记录显示 `tok/s --`。服务空闲时，用更新后的代码重启服务，即可为新生成任务获取 token 测量数据。这次显示更新不会改变模型或采样设置。

使用 `--abc` 时，乐谱耗时行会显示生成耗时和 token 速率。终端不会显示记谱内容、乐谱预览或网页链接。默认情况下，保存音频时，也会将其已有乐谱保存为同名的 `.abc` 文件。最终结果会列出音频和乐谱的路径，各列一次。用 `acemusic score SONG_ID -o song.abc` 可以单独保存乐谱。用户提供的翻唱乐谱会标为 `provided score`，不会虚构生成速率。

`NO_COLOR=1` 会关闭颜色，保留实时进度。`--quiet` 会隐藏进度。使用 `--json`、重定向输出或设置 `TERM=dumb` 时，诊断信息会以纯文本显示，不包含终端控制序列。

默认采用流式生成；`--whole-song` 会在最后一次性渲染音频。CLI 会等生成完成后，才下载到 `-o song.flac` 指定的路径或将音频写入 stdout。提前打开该路径，或将命令通过管道接到播放器，都无法实时播放。要在生成过程中试听，请在服务的网页中打开歌曲（通常是 `http://127.0.0.1:23765`），等音频可用后点击播放。网页播放器会随 PCM 片段陆续到达而依次获取它们。目前 CLI 没有播放命令或 `--play` 选项。

<a id="score-exports"></a>

## 乐谱导出

```sh
# Default: song.flac and song.abc
acemusic run "acoustic guitar" --abc -o song.flac --json

# Select another score format or path
acemusic run "acoustic guitar" --abc -o song.flac --score-format midi --json
acemusic run "acoustic guitar" --abc -o song.flac --score-output scores/song.musicxml --json

# Convert a saved score without generating the song again
acemusic score SONG_ID -o song.mid --json
acemusic score SONG_ID -o song.musicxml --json
```

`run`、`resume`、`retake` 和 `export` 会将已有乐谱保存到音频所在目录。默认格式为 ABC；`--score-output` 会根据 `.abc`、`.mid`/`.midi` 或 `.xml`/`.musicxml` 扩展名推断格式。`--score-format abc|midi|musicxml` 会覆盖推断结果。这些选项只影响导出；与之前一样，`run --abc`、`--score FILE` 或翻唱会启用乐谱生成流程。导出音频不会触发转谱。`acemusic score` 则保留原有行为：没有已保存的乐谱时会进行转谱，这需要 SheetSage2。

结果中的 `file` 和 `format` 仍用于音频；保存乐谱时，会增加 `score_file` 和 `score_format`。纯文本输出会分别用 `Audio` 和 `Score` 标注两个路径。没有乐谱时，不会自动生成配套文件。如果明确要求为没有乐谱的歌曲导出乐谱，命令会报错。乐谱转换失败时，已下载的音频仍可使用。

音频输出到 stdout 时，不会自动确定乐谱文件名；请使用 `--score-output FILE`。这样可以保证管道中的二进制音频不混入其他内容。`acemusic score ID` 默认仍会输出 ABC 文本；`-o FILE` 会保存乐谱并报告绝对路径（使用 `--json` 时，通过 `file` 和 `format` 字段返回）。`score --format midi|musicxml` 不带 `-o` 时，会保存为 `SHORT_ID.mid` 或 `SHORT_ID.musicxml`。要将二进制乐谱输出到 stdout，请使用 `score -o - --format midi`，不要加 `--json`。

导出 ABC 无需额外工具。其他格式使用可选的命令行转换器：

| 格式 | 转换器 | 安装配置 |
| --- | --- | --- |
| MIDI | [abc2midi (abcMIDI)](https://github.com/sshlien/abcmidi) | macOS：`brew install abcmidi`；Debian/Ubuntu/WSL：`sudo apt install abcmidi`；Windows：使用上游提供的可执行文件 |
| MusicXML | [abc2xml](https://github.com/willem179/abc2xml) | 从上游下载 `abc2xml.py`，将 `ACEMUSIC_ABC2XML` 设为其绝对路径。版本 118 仅使用 Python 标准库。 |

CLI 会先检查 `ACEMUSIC_ABC2MIDI` / `ACEMUSIC_ABC2XML`，再查找已安装的可执行文件所在目录中的工具，最后在 PATH 中查找 `abc2midi` / `abc2xml`。`.py` 转换器采用与模型启动器相同的 Python 查找方式，包括检查 `ACEMUSIC_PYTHON`；它不会启动任何模型。在 PowerShell 中使用 `$env:ACEMUSIC_ABC2XML = 'C:\\tools\\abc2xml.py'`。CLI 不会自动下载或安装转换器，也不会增加 JavaScript 运行时、浏览器或 music21 依赖。原始 ABC 会保留在曲库中；MIDI 包含播放事件，ABC 和 MusicXML 则保留记谱信息。导出时不会展开外部 `abc-include` 文件。

<a id="pause-resume-and-retake"></a>

## 暂停、继续生成与从切点重新生成

在另一个终端中，用 `acemusic ps --json` 找到 ID，然后运行：

```sh
acemusic pause SONG_ID --json
acemusic resume SONG_ID -o continued.flac --json
acemusic retake SONG_ID --at 30 --seed 43 -o variation.flac --json
```

`run` 会一直连接生成任务，直到任务完成。`pause` 和 `stop` 用于从另一个终端或脚本控制生成；服务未运行时，它们不会启动服务。两者都会让模型保持加载状态。要关闭服务并释放模型占用的资源，请使用 `acemusic service stop --json`；有关等待、退出行为和旧版本的说明，见[服务指南](service.md)。

暂停会让等待中的 `run` 以退出码 1 结束，并提示如何继续生成。`resume` 会继续生成这首歌；`retake` 会新建一首歌，保留原歌曲在切点之前的原始音频。服务会将请求的切点向下对齐到偶数音乐 token 帧边界（80 ms）：`--at 5` 会在 4.96 s 处截断；`fork` 事件会记录实际切点。整首歌曲的导出增益可能发生变化，因此导出文件在切点之前的部分不一定逐字节相同。`stop ID` 会保留已生成的内容；`export ID` 可以保存这部分音频。

需要并发生成时，分别提交多个 `run` 请求，并使用一致的 `--concurrency 2`（最多为 4）和采样设置。调度器可在 MLX 和 vLLM 语言模型上，将队列中兼容的新歌曲合为一批处理。这个选项允许批量处理，本身不会创建多首歌曲。暂停或停止时请使用 ID，以免影响其他请求。继续生成、从切点重新生成，以及分阶段模式的限制取决于具体实现；不能仅凭存在这个选项，就认定所有后端都支持批量处理。

<a id="cover-an-upload-or-follow-an-abc-score"></a>

## 翻唱上传的歌曲或按 ABC 乐谱生成

ACE-Step 1.5 直接使用 `--cover SONG_OR_FILE`：它从录音中提取 5 Hz 编码，绕过语言模型，无需转谱。ACE-Step 1.0 不支持翻唱。

Flash 和 YuE2 使用 ABC。原曲没有乐谱时，请先安装 SheetSage2。以 Flash 为例，运行以下命令。

```sh
acemusic sheetsage2 --json
acemusic upload original.flac --json
acemusic edit UPLOAD_ID --lyrics-file lyrics.txt --description "Original folk song" --json
acemusic score UPLOAD_ID -o original.abc --json
acemusic run "Jazz trio, brushed drums, gentle vocal" \
  --cover UPLOAD_ID -o cover.flac --json
```

转谱需要单独安装 SheetSage2；已有歌曲如果保存了乐谱，就可以复用。翻唱会沿用源歌曲的时长；未提供歌词时，也会沿用源歌曲的歌词。你还可以使用 `--cover original.flac`，在一次请求中完成上传和翻唱；或使用 `--score original.abc --duration 120`，按现有乐谱生成。转谱错误可能影响翻唱效果；报告时，应分别说明是否已生成乐谱，以及对音乐质量的评价。

<a id="save-reusable-prompts"></a>

## 保存可复用的提示词

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" \
  --language instrumental --style jazz --json
acemusic examples --mine --json
acemusic run --example SAVED_PROMPT_ID -o evening.flac --json
acemusic prompt rm SAVED_PROMPT_ID --json
```

内置示例使用数字 ID，例如 `042`；保存的提示词使用以 `m` 开头的 ID。删除已保存的提示词不会删除已生成的歌曲。

<a id="exit-status-and-recovery"></a>

## 退出状态与恢复

| 退出码 | 含义 | 处理方式 |
| --- | --- | --- |
| 0 | 请求的客户端操作成功 | 读取返回的 JSON、文本或音频结果 |
| 1 | 操作失败，或等待中的生成任务被暂停或停止 | 查看 stderr 和已保存的歌曲状态；视情况继续生成或导出 |
| 2 | CLI 参数无效 | 修正参数后重试 |
| 130 | 客户端被中断 | 在 `run` 期间，会停止该命令自己的歌曲生成任务，服务继续常驻。在 `resume`/`retake` 期间，只有等待中的客户端退出。在 `service stop` 期间，已接受的关闭操作会继续执行。在 `service start` 期间，后台服务会继续加载或运行。 |

进度信息不代表结果，命令失败时也不一定输出 JSON。报告验证情况时，应分别说明命令是否成功、保存的音频是否完整、模型数值是否一致，以及试听评价。[服务指南](service.md)介绍了启动失败和内存管理；[HTTP API](http-api.md)提供了事件和状态字段。
