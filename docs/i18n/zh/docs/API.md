# HTTP API

[English](../../../API.md) · 简体中文 · [日本語](../../ja/docs/API.md) · [한국어](../../ko/docs/API.md)

模型常驻在本地服务中，服务通过这台电脑上的 HTTP 接口响应请求。网页、桌面应用和 `acemusic` 命令都使用本文介绍的 API，因此你自己的程序也能完成它们的所有操作。

- [基础说明](#basics)
- [完整示例](#a-complete-example)
- [服务状态](#service-state)
- [生成歌曲](#make-a-song)
- [跟踪生成进度](#follow-a-song)
- [获取音频](#get-the-audio)
- [控制歌曲](#control-a-song)
- [乐谱与翻唱](#scores-and-covers)
- [图片](#pictures)
- [音乐视频](#music-videos)
- [剪辑项目](#projects)
- [分轨](#stems)
- [曲库](#library)
- [提示词](#prompts)
- [设置](#settings)
- [性能评测](#performance-profile)
- [错误](#errors)

<a id="basics"></a>

## 基础说明

| | |
| --- | --- |
| 地址 | `http://127.0.0.1:23765`。如果其他程序占用了该端口，服务会依次查找下一个空闲端口，最多到 23784；`acemusic ps` 会显示当前使用的地址。 |
| 访问范围 | 服务仅监听这台电脑上的连接，无需登录或密钥。如果要从另一台机器访问，你需要自行转发端口，例如使用 SSH 隧道。页面通过 AudioWorklet 流式播放音频，而浏览器只在 `https` 或 `localhost` 页面上提供它：在 `localhost` 上打开的 SSH 隧道可以边生成边播放，用普通 `http` 访问其他地址时只能从缓冲区播放。 |
| Host 与 Origin | 为了不让浏览器里的网页访问 API，服务只接受 `Host` 为 `localhost`、`127.0.0.1` 或 `[::1]`（任意端口）的请求，并拒绝 `Origin` 来自其他网站的 `POST`。`curl` 等命令行工具和 SSH 隧道（`ssh -L`）无需额外设置。反向代理须发送回环地址的 `Host`，或在服务启动时用 `ACEMUSIC_ALLOWED_HOSTS`（逗号分隔）列出自己的域名。 |
| 方法 | `GET` 用于读取，`POST` 用于修改。不使用其他方法。 |
| 请求体和响应体 | 除音频、图片和上传内容外，请求和响应均为 UTF-8 编码的 JSON。无字段的 `POST` 请求可使用 `{}` 或空请求体。JSON 请求大小上限为 64 kB。 |
| 启动 | API 不会启动服务。使用 `acemusic service start` 或打开桌面应用来启动服务。 |

以下示例使用 `curl` 和 [`jq`](https://jqlang.github.io/jq/)，并将地址保存在变量中：

```sh
ACE=http://127.0.0.1:23765
```

<a id="a-complete-example"></a>

## 完整示例

开始生成一首歌曲，等待生成完成，然后下载。

```sh
ID=$(curl -s -X POST $ACE/api/sessions \
  -d '{"caption": "Warm jazz piano, brushed drums", "duration": 30, "seed": 7}' | jq -r .id)

until [ "$(curl -s $ACE/api/sessions/$ID | jq -r .status)" = complete ]; do sleep 2; done

curl -s $ACE/api/sessions/$ID/flac -o piano.flac
```

下面用 Python 完成相同的操作，并实时打印进度：

```python
import json, time, urllib.request

ACE = "http://127.0.0.1:23765"

def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(ACE + path, data=data)) as reply:
        return json.load(reply)

song = call("/api/sessions", {"caption": "Warm jazz piano, brushed drums", "duration": 30})
seen = 0
while True:
    page = call(f"/api/sessions/{song['id']}/events?since={seen}")
    for event in page["events"]:
        seen = event["seq"]
        if event["event"] == "audio":
            print(f"{event['end'] / 48000:.1f} s of audio")
    if page["status"] in ("complete", "stopped", "failed", "paused"):
        break
    time.sleep(1)

with urllib.request.urlopen(f"{ACE}/api/sessions/{song['id']}/flac") as audio:
    open("piano.flac", "wb").write(audio.read())
```

<a id="service-state"></a>

## 服务状态

### `GET /api/identity`

用于确认该端口上运行的是本服务，区分占用同一端口的其他程序。

```json
{"service": "acemusic", "version": "0.4.0", "build": "3f9c2a7be41d8056"}
```

`build` 标识服务由哪份源码构建；同一版本的两次不同构建，值也不同。

### `GET /api/info`

查看服务已加载的内容和当前正在执行的操作。

```json
{
  "readiness": "ready",
  "busy": false,
  "current": null,
  "running": [],
  "queued": [],
  "lm_backend": "mlx",
  "flash_precision": "4-bit",
  "audio_backend": "mlx",
  "audio_device": "gpu",
  "can_initialize": true,
  "warmup_seconds": 8.9,
  "sampling_defaults": {
    "plan":  {"temperature": 1.0, "top_k": 30,  "top_p": 0.9,  "penalty": 1.0,   "window": 0},
    "abc":   {"temperature": 0.7, "top_k": 30,  "top_p": 0.9,  "penalty": 1.005, "window": 100},
    "music": {"temperature": 1.0, "top_k": 100, "top_p": 0.95, "penalty": 1.2,   "window": 50}
  }
}
```

| 字段 | 含义 |
| --- | --- |
| `readiness` | 模型加载中为 `warming`，就绪为 `ready`，失败为 `failed`；为性能评测启动服务、尚未加载模型时为 `cold` |
| `failure` | 仅在 `readiness` 为 `failed` 时出现：`cause` 是日志中说明原因的那一行；`kind` 为 `graphics`（显存）、`memory`（内存）、`crash`（显卡驱动）或 `other` |
| `smaller` | 仅在推荐配置没能启动时出现：失败的 `cause` 和 `kind`、放弃了哪些 `steps`（`no_drafter`、`staged`、`precision`），以及模型正在重新启动时的 `retrying` |
| `busy` | 是否正在生成歌曲 |
| `current`, `running` | 正在生成的第一首歌曲的 ID，以及所有正在生成的歌曲的 ID |
| `queued` | 排队等待的歌曲 ID |
| `lm_backend`, `flash_precision` | 语言模型的运行时和精度 |
| `audio_backend`, `audio_device` | DiT 和音频解码器的运行时及设备 |
| `can_initialize` | 此服务是否支持 [`/api/model/initialize`](#post-apimodelinitialize) |
| `sampling_defaults` | 语言模型各阶段的默认采样参数，请求未指定时使用 |

`readiness` 不为 `ready` 时，需要模型的请求会收到状态码 503。

### `GET /api/startup`

查看加载情况：每个模型对应一个条目，包含 `name`、`path`、`backend`、`status`（`loading`、`loaded`、`failed`）、实测耗时 `seconds`，以及失败时的 `error`；还包含各组件的预热耗时 `warmup`（秒）、`hardware`（设备、GPU、总内存和可用内存）、`models_root`、`readiness`，以及截至当前的总耗时 `seconds`。

### `GET /api/launch`

查看检测到的硬件、为其推荐的配置，以及本次启动实际应用的配置。

切换模型失败并恢复上次选择后，响应会包含 `model_restored: true`。可选字段 `log` 给出服务日志路径。适配器加载失败时单独返回 `lora_error`。

```json
{
  "hardware": {"os": "macos", "arch": "aarch64", "ram_bytes": 51539607552, "unified_memory": true,
               "gpus": [{"index": 0, "vendor": "apple", "name": "Apple M5 Max", "total_bytes": 51539607552}]},
  "recommended": {"runtime": "mlx", "tier": "Apple Max and Ultra", "precision": "int4", "staged": false},
  "mode": "auto",
  "applied": {"staged": false},
  "notes": []
}
```

### `POST /api/launch`

服务改用了占用更少的配置，或启动失败后，用 `{"recommended": true}` 按推荐配置重新启动服务（202，`{"restarting": true}`）。

### `GET /api/logs`

返回服务日志的末尾，也就是 **设置** › **日志与反馈** 里显示的内容。加上 `errors=1` 时只返回报错的行。每一行都会先去掉用户名、个人文件夹、邮箱地址和密钥。

```json
{
  "available": true,
  "system": [["ACE Music", "0.4.0"], ["System", "macOS 26.3 · arm64"]],
  "lines": [{"text": "13:03:30.439 | SUCCESS | engine | models ready", "error": false}]
}
```

服务在终端里运行时，日志显示在终端中，`available` 为 false。`GET /api/logs/export` 把服务、安装程序和模型进程更完整的日志合成一个文本文件返回，处理方式相同。用 `--tunnel` 启动的服务没有这两个接口。

### `GET /api/service/config`

以字符串形式返回服务启动时使用的选项（`models`、`out`、`staged`、`bits`、`backend`、`lm-backend` 等）。`acemusic service start` 会读取这些选项，检查正在运行的服务是否与命令收到的选项一致。

### `POST /api/model/wake`

当 `readiness` 为 `cold` 时开始加载模型。返回 `{"accepted": true}`。

### `POST /api/model/initialize`

用 `{"weight_bits": 4}` 重新加载语言模型，可选择 4、8 或 16 位精度。此接口适用于 MLX 后端，且要求没有正在生成或排队的歌曲。响应状态码为 202，响应体与 `/api/info` 相同；持续读取 `/api/info`，直到 `readiness` 恢复为 `ready`。加载成功的精度会以 `mlx_bits` 保存在设置文件中，下次启动时除非指定 `--bits`，否则会再次加载该精度。

### `POST /api/shutdown`

停止服务并释放模型占用的内存。响应状态码为 202，内容为 `{"shutting_down": true}`。随后，服务停止接收新歌曲，让正在生成的歌曲保存状态，再结束模型进程。请求被接受时，服务未必已经退出；端口拒绝连接时才表示服务已退出。

```sh
curl -s -X POST $ACE/api/shutdown
```

<a id="make-a-song"></a>

## 生成歌曲

### `POST /api/sessions`

开始生成一首歌曲。只有 `caption` 是必填项。

```sh
curl -s -X POST $ACE/api/sessions -d '{
  "caption": "Synth pop, bright female vocal, 118 BPM",
  "lyrics": "[Verse]\nNeon on the water\n\n[Chorus]\nStay a little longer",
  "duration": 150,
  "seed": 42,
  "abc": true
}'
```

```json
{
  "id": "71e7e6b03f0445e683e8959004475084",
  "status": "running",
  "options": {"caption": "Synth pop, bright female vocal, 118 BPM", "duration": 150, "seed": 42, "abc": true},
  "song": {"title": "Synth pop, bright female vocal, 118 BPM", "rating": 0, "workspace": "default",
           "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=draft"},
  "batch": ["71e7e6b03f0445e683e8959004475084"]
}
```

`options` 返回补齐所有默认值后的请求参数。已有其他歌曲正在生成时，`status` 为 `queued`。`batch` 列出本次请求启动的所有歌曲 ID。

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `caption` | 文本 | 描述歌曲的声音：风格、乐器、情绪、人声、速度 |
| `lyrics` | 文本 | 带有 `[Verse]` 等段落标签的歌词；生成纯音乐时留空 |
| `duration` | 秒 | 省略时自动决定时长。ACE-Step 和 YuE2 也接受 `-1`。Flash 支持 0.08–600 秒，YuE2 支持 1–360 整秒，ACE-Step 1.5 支持 10–600，1.0 支持 10–240。 |
| `yue2_cot` | 文本 | 仅原生 YuE2 使用。`full` 生成旋律与和弦，`melody` 只生成旋律，`off` 跳过 ABC。新歌默认 `full`，提供乐谱时默认 `melody`，有乐谱时不可选 `off`。 |
| `max_duration` | 秒 | 时长上限；较小的 `max_duration` 也会限制 `duration` |
| `seed` | 整数 | 采样随机种子。未提供或为负数时，服务会随机选取一个，并通过 `options.seed` 返回。 |
| `abc` | 布尔值 | `true`：生成音乐前先写乐谱 |
| `music` | 布尔值 | `false`：只生成乐谱，不生成音频 |
| `score` | 文本 | 按提供的 ABC 乐谱生成，省去模型写谱的步骤。乐谱中的速度、调性和拍号会写入构思。 |
| `reference_id` | 文本 | 仅 ACE-Step 1.5 使用。填入曲库中一首已完成且有音频的歌曲的完整 ID，直接根据录音翻唱。不要同时使用 `score` 和 `abc`。 |
| `score_octaves` | -2 到 2 | 先把 `score` 的人声声部整体移动若干个八度，再按它生成，用于换一种嗓音翻唱：`1` 让女声唱男声的歌，`-1` 反过来。歌曲保存的是移动后的乐谱。 |
| `score_semitones` | -12 到 12 | 先把整份 `score` 移调若干个半音再按它生成：调号、所有音符和和弦名一起移动。女声唱男声的歌，常见的是升四度或五度（5 或 7）。 |
| `voice` | 歌曲 ID | 仅 Flash。用这首歌的嗓音演唱，需先为它准备声音片段（见[参考片段](#post-apisessionsidreference)）。需要 `lyrics` 和 `music`，不接受 `score`，并会开启 `abc`。 |
| `style` | 歌曲 ID | 仅 Flash。跟随这首歌的风格，需先准备风格片段 |
| `style_slot`、`style_turn` | 布尔值 | 把风格片段放入提示的参考位（默认 `true`）、作为上一轮对话（默认 `false`），或两者都用 |
| `bpm`, `keyscale`, `timesignature` | 数值、文本、文本或数值 | 覆盖构思中的速度、调性（`"B♭ major"`）和拍号（`"3/4"`，或每小节拍数；只写 `6` 表示 6/8）。模型写的乐谱以同样的值开头；自带 `score` 时，乐谱会改成给定的 `bpm` |
| `language` | 文本 | 演唱语言，用一个代码表示，例如 `en` 或 `ko`，会写入构思 |
| `plan_caption` | 文本 | 用来替换模型在构思中所写描述的文本，最多 2048 个字符。音乐 token 和 DiT 都按它生成；此时 `metadata.condition.caption_source` 为 `given`。`N/A` 等占位内容和 `</think>` 等模型标记会被拒绝。 |
| `plan_caption_prompt` | 布尔值 | `true`：构思完成后，乐谱和音乐阶段也读取 `plan_caption`，不再读取 `caption`。需要同时提供 `plan_caption`；描述、歌词及其标题合计不得超过 4096 个字符。默认为 `false`。 |
| `streaming` | 布尔值 | Flash 默认开启流式。ACE-Step 1.5 设为 `true` 可开启流式。YuE2 和 ACE-Step 1.0 仅支持整曲生成。 |
| `think` | 布尔值 | 仅 ACE-Step 1.5。`false`：语言模型只写规划，不生成音乐 token，由 DiT 直接生成整首歌。不支持流式和 `reference_id`。默认 `true`。 |
| `batch` | 整数 | 要开始生成的歌曲数量，随机种子依次为 `seed`、`seed + 1`、…… |
| `concurrency` | 1 到 4 | 队列中可同时生成的新歌曲数量。默认为 1。 |
| `workspace` | 文本 | 歌曲存入的曲库工作区 ID |
| `sampling` | 对象 | 语言模型各阶段（`plan`、`abc`、`music`）的采样参数，例如 `{"music": {"temperature": 0.9, "top_k": 80}}`。字段包括 `temperature`、`top_k`、`top_p`、`penalty`、`window`。 |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | | 依次为 DiT 求解器（`ab3`、`euler16`）、步数、引导强度、窗口衔接处重新计算的帧数，以及每次乐谱更新的小节数。默认值采用经过评测的配置。 |
| `audiocpp_options` | 对象 | 所选 audio.cpp 模型的选项，见[命令行与 API](AUDIOCPP.md#cli-and-api) |

歌曲的 `status` 为以下值之一：

| 状态 | 含义 |
| --- | --- |
| `created`, `queued` | 已接受，等待处理 |
| `running` | 正在生成 |
| `pausing`, `paused` | 分别表示已请求暂停、已暂停；使用 `resume` 继续生成 |
| `stopped` | 提前结束，已生成的内容会保留 |
| `complete` | 已完成 |
| `failed` | 因错误而结束；最后一个 `error` 事件会说明原因 |

<a id="preview-and-edit-a-flash-plan"></a>

### 预览和编辑 Flash 的构思

发送描述，并设置 `"abc": false` 和 `"music": false`，不提供乐谱。这样会在曲库中创建一个没有音频的条目。读取最后一个 `metadata` 事件。

要生成歌曲，再发送一个新请求，带上原来的 `caption`、歌词和实际使用的随机种子。把构思中的描述复制到 `plan_caption`，并按需设置 `language`、`bpm`、`duration`、`keyscale` 和 `timesignature`；省略的字段由 Flash 决定。将 `music` 设为 true，`abc` 可以单独选择。

网页会导出一个 UTF-8 编码的 JSON 文件，其中 `format` 为 `acemusic-generation-inputs`，`version` 为 1，另有两个对象。

- `options` 保存一首歌的 Flash 直接输入，包括修改过的构思字段和数字形式的随机种子。导出草稿时，会先确定随机种子并显示在表单中。
- `runtime` 记录 `model`（`flash`）以及可用的精度、循环次数和窗口设置。导入时，这些设置仍以本机为准。启用了 LoRA 时会增加 `lora`，包含 `name`、`sha256` 和 `scale`。`lora` 缺失或为 null 表示没有适配器。

导入时会先检查文件（最大 64 KiB）以及当前适配器的摘要和强度，再替换表单内容。适配器在本机的文件名可以不同。导入不会开始生成，也不会切换适配器。上传的歌曲、翻唱和自带乐谱的请求不能以这种格式导出。

### `GET /api/sessions/{id}`

返回相同的对象，但不含 `batch`：包含 `id`、`status`、`options` 和 `song`（`title`、`rating`、`workspace`、`cover`）。

<a id="follow-a-song"></a>

## 跟踪生成进度

### `GET /api/sessions/{id}/events?since=N`

加上 `&progress=1` 可同时读取最新的 `progress`。当前没有计数或任务已结束时为 `null`。`stage` 取值为 `first_window`（流式首窗音乐 token）、`music`（全曲音乐 token）或 `dit`（本轮扩散步数）。用 `current` 除以 `total` 得到当前阶段的进度。YuE2 自动时长在模型结束前无法确定全曲长度，此时 `total` 为 `null`。进度不占用事件序号。

返回编号 N 之后的事件，每次最多 256 个，同时返回歌曲状态。

```json
{
  "events": [
    {"seq": 1, "event": "status", "status": "running", "seed": 42, "elapsed": 0.0},
    {"seq": 10, "event": "metadata", "elapsed": 1.5,
     "metadata": {"bpm": 118, "keyscale": "A major", "timesignature": 4, "duration": 150,
                  "language": "en", "caption": "…"}},
    {"seq": 23, "event": "audio", "start": 0, "end": 215040, "sample_rate": 48000, "elapsed": 9.7}
  ],
  "status": "running"
}
```

轮询时，将 `since` 设为已收到的最后一个事件的 `seq`。每个事件都包含 `seq`、`event` 和 `id`；对于生成的歌曲，还包含 `elapsed`，表示从歌曲开始生成到该事件的秒数。

| `event` | 字段 | 含义 |
| --- | --- | --- |
| `status` | `status` | 歌曲状态发生变化。第一个状态事件带有 `seed`，最后一个带有 `samples`。 |
| `metadata` | `metadata` | 构思：`bpm`、`keyscale`、`timesignature`、`duration`、`language`、`caption` |
| `abc` | `text` | 当前已生成的乐谱 |
| `abc_final` | `text` | 完整乐谱 |
| `lm_progress` | `stage`, `tokens`, `seconds` | 当前阶段（`plan`、`abc` 或 `music`）已生成的 token 数。每次更新都会替换上一次的数值，不要累加。 |
| `stage_end` | `stage`, `reason`, `seconds`, `tokens` | 一个阶段已结束 |
| `dit`, `decoder` | `start`, `end`, `seconds` | 一个窗口已完成 DiT 或音频解码器处理。`start` 和 `end` 的单位是帧，每秒 25 帧。 |
| `audio` | `start`, `end`, `sample_rate` | 现在可以获取 `start` 到 `end` 的采样数据 |
| `first_pcm` | `samples` | 第一段音频已就绪 |
| `fork` | `source`, `seed` | 这首歌由 `source` 重新生成而来 |
| `warning`, `error` | `message` | |

还可能出现其他事件；忽略无法识别的事件即可。最后一个 `audio` 事件的 `end` 除以 48000，就是当前已生成音频的时长。

<a id="get-the-audio"></a>

## 获取音频

### `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg`

以文件形式获取歌曲：48 kHz 立体声，响度统一到 −16 LUFS。适用于已完成、已暂停或已停止的歌曲；后两种情况返回已生成的部分。歌曲尚无音频时，返回状态码 400。`/m4a` 为 AAC 格式，除 Mac 外需要 FFmpeg。

```sh
curl -s $ACE/api/sessions/$ID/mp3 -o song.mp3
```

### `GET /api/export/formats`

返回这台电脑支持的下载格式：`formats` 是一个列表，每项包含 `id`（`flac`、`mp3`、`wav`、`m4a`、`opus`、`ogg`）、`media`（内容类型）、`available` 和 `reason`；`available` 为 `false` 时，`reason` 说明缺少什么，否则为 `null`。

<a id="post-apiarchives-and-get-apiarchivesname"></a>

### `POST /api/archives` 和 `GET /api/archives/{name}`

把多首歌的音频打包成一个 ZIP。`POST` 接受 `ids`（最多 200 个歌曲 ID）和 `format`（默认 `flac`）。ZIP 准备好后才返回响应，包含下载地址 `url`、其中的歌曲数 `songs`，以及因没有音频或无法导出而略过的数量 `skipped`。ZIP 在一小时内可以下载。

### `GET /api/sessions/{id}/pcm?start=S&end=E`

获取 S 到 E 的原始采样数据，用于边生成边播放。响应体采用 32 位浮点数、小端字节序、立体声交错排列，采样率为 48 kHz，每个采样帧占 8 字节。单次请求最多覆盖 32 秒（1 536 000 帧），且不能超过最后一个 `audio` 事件的 `end`。

```sh
curl -s "$ACE/api/sessions/$ID/pcm?start=0&end=480000" -o first-10s.f32
ffplay -f f32le -ar 48000 -ch_layout stereo first-10s.f32
```

`mix=preview`（歌曲生成期间的默认值）返回实时生成的音频；`mix=track`（歌曲完成或停止后的默认值）返回按最终响度处理的音频。

### `GET /api/sessions/{id}/cover`

获取歌曲的封面图片。要替换封面，用 `POST` 发送 PNG、JPEG 或 WebP 图片的字节数据，并设置对应的 `Content-Type`。

<a id="control-a-song"></a>

## 控制歌曲

以下接口均接受 `{}`，并返回歌曲对象。

| 请求 | 效果 |
| --- | --- |
| `POST /api/sessions/{id}/pause` | 在下一个安全点暂停。状态先变为 `pausing`，再变为 `paused`。 |
| `POST /api/sessions/{id}/resume` | 继续生成已暂停的歌曲 |
| `POST /api/sessions/{id}/stop` | 结束歌曲生成，保留已生成的内容 |

### `POST /api/sessions/{id}/retake`

开始生成一首新歌，保留当前歌曲的开头，重新生成剩余部分。原歌曲会保留。如果歌曲正在生成，需要先暂停或停止。

| 请求体 | 保留内容 |
| --- | --- |
| `{"seconds": 30, "seed": 43}` | 前 30 秒音频。切点向下取整到完整的音乐 token 边界，每个 token 为 80 ms。 |
| `{"abc_prefix": "X:1\n…", "seed": 43}` | 提供的乐谱开头若干小节 |

响应为新歌曲的对象。其 `fork` 事件会给出来源歌曲和实际切点。

### `POST /api/sessions/{id}/reference`

为已完成的歌曲制作片段，供新歌的 `voice` 或 `style` 使用。对同一路径发送 `GET` 会返回已有的片段。

```json
{"kind": "voice", "start": 48, "lyrics": "the words sung in the clip"}
```

`kind` 为 `voice` 或 `style`。不给 `start` 时由服务选择段落。声音片段需要先分离人声，还需要歌词：来自 `lyrics`，或来自人声的识别结果。响应包含 `start`、`end` 和 `seconds`（编码用时），声音片段还有 `lyrics`。缺少条件时返回状态 400 并说明原因。

<a id="scores-and-covers"></a>

## 乐谱与翻唱

### `POST /api/sessions/{id}/score`

返回歌曲的乐谱。

```json
{"abc": "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|", "source": "song", "seconds": 30.0}
```

如果歌曲生成时带有乐谱，`source` 为 `song`。否则，由 SheetSage2 将音频转成乐谱，响应中会包含 `source: "sheetsage2"`，乐谱会随歌曲保存。歌曲必须已生成完成。未安装 SheetSage2 时，响应状态码为 409，内容为 `{"error": "Install SheetSage2 first", "install": true}`。

<a id="make-a-cover"></a>

### 翻唱

翻唱是按另一首歌的乐谱生成一首新歌：

```sh
ABC=$(curl -s -X POST $ACE/api/sessions/$ID/score | jq -r .abc)
curl -s -X POST $ACE/api/sessions -d "$(jq -n --arg abc "$ABC" \
  '{caption: "Jazz trio, brushed drums, gentle vocal", score: $abc, duration: 30}')"
```

将原曲时长传入 `duration`；要保留原歌词，将其传入 `lyrics`。

<a id="get-apicover-and-post-apicoversetup"></a>

### `GET /api/cover` 和 `POST /api/cover/setup`

`GET /api/cover` 返回 SheetSage2 的设置情况，包含 `ready`、`folder`、`device`、`error`。向 `POST /api/cover/setup` 发送 `{"folder": "/path/to/folder"}`，可检查该文件夹是否包含 `SheetSage2/`、`MERT-v2-FullSong/` 和 `.venv/`，验证成功后会记住该路径。安装方法见 [COVER.md](COVER.md)。

<a id="pictures"></a>

## 图片

由模型通过 stable-diffusion.cpp 画出的封面和生成的视频片段。一次只做一张或一段，音乐模型工作时不画。

| 请求 | 作用 |
| --- | --- |
| `GET /api/pictures` | `models`（`id`、`name`、`license`、`size`、`download`：还需下载的字节数、`installed`；视频模型还有 `video`，含 `width`、`height` 和 `seconds`；在线模型还有 `online`（为 true 表示[在线 Provider](APP.md#video-models-of-an-online-service) 的模型，并带有将要使用的 `provider`、表示能否指定尾帧的 `last`，以及 `video` 里的可选时长 `lengths`））、`providers`（每家的 `models`，`key` 表示有没有 Key，`preferred` 表示优先使用；不会返回 Key 本身）、`problems`（用不了的自定义配方及原因）、`styles`、选中的 `model` 和 `video_model`、带进度的 `install`、已安装的引擎版本 `versions`、正在使用的 `version` 和推荐的 `recommended_version`、`supported`，没有可用引擎时还有原因 `reason` |
| `GET /api/pictures/versions` | 适合这台电脑的最新引擎版本：`version`、`published`、`size`、`installed`。会访问 GitHub |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}`, `{"provider": ID, "key": KEY}` | 下载模型或引擎版本、停止下载、选择已安装的，或保存 Provider 的 Key（空 Key 表示删除）。`{"provider": ID, "prefer": true}` 表示优先使用这一家 |
| `GET /api/encoder` | 上传歌曲所用的音频编码器：`installed`、`download`（还需下载的字节数）和 `install`，即下载任务的 `status`（`running`、`complete`、`cancelled` 或 `failed`）、`error`、`bytes` 和 `bytes_done` |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | 开始或停止这个下载，期间服务照常工作 |
| `GET /api/sessions/{id}/pictures` | 歌曲的 `pictures`（新的在前）、`used`、建议 `suggestion`（`style`、`scene`）和 `status`：`idle`、`waiting` 或 `drawing`，并附 `done`、`total` 和 `progress`。`error` 说明上一次画图失败的原因。`?turn=N` 换一个画面建议 |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed", "kind", "from", "last", "seconds", "look"}` | 开始画图。所有字段都可省略；`count` 为 1 到 8，`shape` 为 `square`、`wide` 或 `tall`。`"kind": "video"` 时由视频模型生成片段：本机为 WebM，在线为 MP4。`from` 列出作为首帧的图片，`last` 是尾帧，写这首歌的图片名称，或 `data:image/jpeg;base64,` 地址。`seconds` 取模型 `lengths` 中的一个。只有 `scene`、没有 `style` 时按原文使用；`look` 只写画面风格，具体画面仍按歌曲来选 |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 把一张图用作封面，或删除它 |
| `POST /api/sessions/{id}/pictures/original` | 恢复歌曲自带的封面 |
| `POST /api/sessions/{id}/pictures/cancel` | 停止画图，已画好的图保留 |

<a id="music-videos"></a>

## 音乐视频

音乐视频由页面绘制和编码。服务负责提供模型写出的数据，并保存文件。

| 请求 | 结果 |
| --- | --- |
| `GET /api/sessions/{id}/visuals` | `rate`（每秒 25 帧）、`tokens`（每帧一个音乐 token）、`latent`（`rows`、`frames` 和 `data`：以 base64 编码的 8 位 latent 数值，逐行排列，相关的通道相邻）、`abc`（写出的乐谱）以及 `seconds`（生成用时）。上传的歌和其他模型的歌各字段为空，`latent` 为 `null` |
| `POST /api/sessions/{id}/video?at=N` | 把请求体（最大 16 MiB）写到新视频的第 N 字节处。从 0 开始写表示重新开始；后面的分块不能留空隙 |
| `POST /api/sessions/{id}/video?finish=N` | N 个字节全部到齐后发布视频，返回 `{"video": N}` |
| `POST /api/sessions/{id}/video?cancel=1` | 丢弃未完成的视频，之前导出的保留 |
| `GET /api/sessions/{id}/video` | 最近一次导出的 MP4 文件 |
| `GET /api/sessions/{id}/video?info=1` | `{"video": bytes}`，其中 `bytes` 是文件的字节数；没有时为 `null` |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | 同时返回 `making`，即 `acemusic video` 所要视频的进度：`done`（0 到 1）、`finished` 或 `error` |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`，网页上的剪辑；没有时为 `null`。用 `POST` 保存 |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 添加视频里要用的图片或视频，和视频本身一样分段发送；`finish=N` 表示完成，`cancel=1` 放弃，`remove=1` 删除 |
| `GET /api/sessions/{id}/video/media` | 已添加的文件；带 `?file=NAME` 时返回其中一个 |

<a id="projects"></a>

## 剪辑项目

[剪辑](APP.md#the-editor)页面里的项目。`ops` 里的时间以秒为单位，`project` 里的时间是 48 kHz 的采样数。修改项目时，用 `by` 写明是谁。

| 请求 | 结果 |
| --- | --- |
| `GET /api/projects` | 所有项目，最近修改的在前：`id`、`name`、`revision`、`updated`、`width`、`height`、`length`（采样数）、`clips`（片段数量）、`film`（它是哪首歌的音乐视频） |
| `POST /api/projects` `{"project", "film"}` | 用完整的项目内容新建一个项目。返回 `id`、`revision` 和 `project` |
| `GET /api/projects/{id}` | `project`（含轨道和片段）以及 `revision` |
| `GET /api/projects/{id}/outline` | 给 agent 看的简要内容：轨道、片段和 `length`（秒）、`files`、`revision`、正在工作的 `agents` 以及 `making` |
| `POST /api/projects/{id}/edits` `{"ops", "by", "note", "base", "doing", "dry_run", "request"}` | 所有操作要么全部完成，要么都不做。`base` 是做决定时看到的版本；`dry_run` 不做任何修改；同一个 `request` 发送两次只执行一次。返回 `revision`、`changed`、`removed`、`made` 和 `notes`。如果别人在这之后改过同一个片段，返回 409，并带有 `conflicts` 和 `now` |
| `POST /api/projects/{id}` `{"base", "by", "note", "set", "tracks", "order", "clips"}` | 页面发送的内容：新的和有变化的轨道与片段，按 ID 列出，已删除的写 `null`。冲突时同样返回 409 和 `conflicts` |
| `POST /api/projects/{id}/undo` `{"by", "revision"}` | 撤销 `by` 的最近一次修改，或 `revision` 指定的那一次 |
| `GET /api/projects/{id}/changes?since=N` | 版本 N 之后的 `changes`，每条都有 `by` 和 `note`；另有 `revision`、`agents`、`making` |
| `POST /api/projects/{id}/agents` `{"by", "doing"}` | 说明谁在工作、在做什么；`doing` 为空表示离开。`GET` 列出所有人 |
| `GET /api/projects/{id}/make` | 这里能生成什么（`speech`、`sound`、`music`、`picture`、`video` 及各自的模型），以及 `jobs` |
| `POST /api/projects/{id}/make` `{"items", "by", "paid"}` | 生成 1 到 40 个片段并放到各自的位置。立即返回 `clips`（ID），进度看 `making`。没有 `paid` 时拒绝使用在线模型。`{"cancel": CLIP}` 停止其中一个 |
| `GET /api/projects/{id}/look?at=1,2.5` | 把影片的若干帧放进一张 JPEG：`at` 指定时间（最多 48 个），或在 `from` 与 `to` 之间取 `count` 帧；`width` 是每一帧的宽度 |
| `POST /api/projects/{id}/export` `{"quality", "fps", "from", "to"}` | 写出影片；`quality` 为 480、720、1080、1440 或 2160，`fps` 为 24、25、30、50 或 60（默认用项目的帧率）。`GET` 返回进度：`done`（0 到 1）、`finished`（字节数）或 `error` |
| `GET /api/projects/{id}/film` | 导出的 MP4 |
| `POST /api/projects/{id}/media?file=NAME&at=N` | 分段保存一个文件，每段最大 16 MiB；`finish=N` 表示完成。NAME 是 32 位十六进制数字加文件扩展名。`GET` 返回这个文件 |
| `POST /api/projects/{id}/files` `{"file", "name"}` | 把保存好的文件加入项目，`name` 是它原来的名字。`GET` 列出所有文件 |
| `POST /api/projects/{id}/copy` `{"name"}` | 复制成另一个项目，文件各自独立，名称为 `name`。返回 `id` 和 `revision` |
| `POST /api/projects/{id}/sound?at=N` | 像 `media` 一样分段接收混好的 WAV；`format=flac`、`mp3`、`m4a`、`opus` 或 `ogg` 转成该格式，`GET` 取走一次 |
| `POST /api/projects/{id}/delete` `{}` | 删除项目及其文件 |

`edits` 的操作和 `make` 的字段见 [Agent Skill](../skills/acemusic/guide.md#edit-a-film-on-many-tracks)。`look`、`export` 以及添加视频或声音，需要服务所在的电脑装有 Chrome、Edge、Chromium 或 Brave。

<a id="stems"></a>

## 分轨

### `GET /api/sessions/{id}/stems`

返回歌曲的各条轨、正在处理它们的任务，以及每类工作已安装的 audio.cpp 模型：

```json
{"status": "complete", "model": "htdemucs", "family": "htdemucs", "license": "MIT (Meta Demucs)", "scale": 0.904, "seconds": 8.11,
 "stems": [{"name": "vocals", "file": "vocals.opus", "url": "/api/sessions/ID/stems/vocals.opus", "export": "/api/sessions/ID/stems/vocals/audio", "peak": 0.73, "rms": 0.09, "score": false, "notes": true},
           {"name": "vocals-sung", "url": "/api/sessions/ID/stems/vocals-sung.opus", "export": "/api/sessions/ID/stems/vocals-sung/audio", "peak": 0.56, "rms": 0.08, "score": false, "notes": false,
            "derived": {"from": "vocals", "kind": "svs", "model": "soulx-svs", "family": "soulx_singer", "license": "Apache-2.0", "reference": {"song": "ID2", "track": "vocals"}}}],
 "sections": [{"start": 0.0, "label": "A"}, {"start": 16.8, "label": "B"}],
 "job": {"kind": "svs", "track": "vocals", "status": "complete", "model": "soulx-svs", "output": "vocals-sung", "seconds": 169.06},
 "models": {"htdemucs": {"family": "htdemucs", "backend": "metal", "license": "MIT (Meta Demucs)", "available": true}},
 "tools": {"midi": {"rosvot": {"family": "rosvot", "backend": "metal", "license": "Apache-2.0 (checkpoints), MIT (code)", "available": true}},
           "svc": {"soulx-svc": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}},
           "svs": {"soulx-svs": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}}},
 "transcription": true}
```

`status` 为 `none`、`running`、`complete`、`failed` 或 `cancelled`。分轨以 Opus 格式按 `scale` 保存，以免削波；乘以 `1 / scale` 后相加即为原曲。`label` 相同的段落听起来相似。如果后来的一次分离失败或被取消，之前的分轨会保留，`last_attempt` 说明发生了什么。`transcription` 表示是否已设置 SheetSage2。`engine` 表示是否已安装 audio.cpp 引擎。`models` 和 `tools` 中的每个模型都有 `available`；为 false 时另有 `reason`：`engine`（未安装 audio.cpp 引擎）或 `build`（已安装的引擎不包含它的模型家族或设备）。权重缺失的模型不会列出。较慢的分离模型带有 `slow: true` 和 `pace`：在测过的平台上（Apple Metal 上的 DeFormer）每秒音频需要的计算秒数，否则为 `null`。

带 `derived` 的轨是在工作室中由轨 `from` 生成的：`kind` 为 `svc` 表示音色转换，`svs` 表示歌声合成。`notes` 表示该轨是否有 audio.cpp 识别结果。`job` 是这首歌最近一次的轨任务（`kind` 为 `midi`、`svc` 或 `svs`）；它的 `status` 为 `running` 时，分离和其他任务都会等待。`tools` 按任务类型列出已安装的模型及其许可；每个许可都适用于该模型生成的结果。

### `POST /api/sessions/{id}/stems`

发送 `{"model": "htdemucs"}` 可对已完成的歌曲开始分离，并返回运行中的状态；轮询 GET，直到 `status` 改变。分离进行时，状态中有 `progress`；轨任务进行时有 `job.progress`：`{"kind", "steps", "step", "step_index", "stage", "done", "total", "piece", "pieces", "fraction", "started", "step_started", "unit", "advanced", "updated"}`。`done`/`total` 是模型在当前步骤中已完成的块、窗口或片段数，由 audio.cpp 引擎计数；`fraction` 是整个任务已完成的比例，当前步骤无法计数时为 `null`。长音轨分段送入模型时会给出 `piece`/`pieces`。`unit` 为 `chunk` 时，`done` 计的是音频的块，每块耗时大致相同；为 `phase` 时计的是模型固定的几个阶段（ROSVOT），不应据此估算剩余时间。`advanced` 是计数最后一次推进的时间。时间为 Unix 秒。只安装了一个模型时可省略 `model`。`POST /api/sessions/{id}/stems/cancel` 停止分离或轨任务。

<a id="tracks"></a>

### 轨

| 请求 | 作用 |
| --- | --- |
| `GET …/stems/{name}.opus` | 保存的轨，按 `scale` 保存的 Opus |
| `GET …/stems/{name}/audio.{format}` | 按歌曲的电平、以下载格式返回该轨：`flac`、`mp3`、`wav`、`m4a`（AAC）、`opus` 或 `ogg`（Vorbis） |
| `POST …/stems/{name}/notes` `{"model": "rosvot"}` | 用 `tools.midi` 中的 audio.cpp 模型把该轨识别为 MIDI。`{name}` 为 `mix` 时识别整首歌。返回运行中的状态；轮询 GET，直到 `job.status` 改变 |
| `GET …/stems/{name}/notes` | 保存的识别结果：`model`、`family`、`license`、`seconds`、`parts`（`name`、`program`、`drums`，以及 `notes`，格式为 `[start, end, MIDI pitch, velocity]`，时间单位为秒） |
| `GET …/stems/{name}/notes.mid` | 同一识别结果，标准 MIDI 文件 |
| `POST …/stems/{name}/lyrics` `{"model": "qwen3-asr"}` | 用 `tools.asr` 中的 audio.cpp 模型转录人声轨的歌词；可选的 `language`（例如 `"Chinese"`）可跳过语言检测。返回运行中的状态；轮询 GET，直到 `job.status` 改变 |
| `GET …/stems/{name}/lyrics` | 保存的歌词：`model`、`family`、`license`、`seconds`、`language`、`text`、`lines`（`start`、`end` 以秒计，`text`）和 `words`（`word`、`start`、`end`） |
| `GET /api/sessions/{id}/timed-lyrics` | 歌曲自己的歌词和时间：`lines`（`row`：`lyrics` 的第几行，从 0 起；`text`；`start`、`end` 以秒计；`estimated`）、`sung`（有多少行要唱）、`track`（在 `vocals` 还是 `mix` 上听到；之前为 `null`）、`source`（现在会听哪条轨道；没有音频时为 `null`）、`model`、`language` 和 `job`（同分轨） |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": "qwen3-asr"}` | 用 `tools.asr` 中的模型听这首歌，已分轨时只听人声；两个字段都可省略。轮询 GET，直到 `job.status` 不再是 `running`；`stems/cancel` 可停止 |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 带时间的歌词，LRC 文件；还没有时间时返回状态 400 |
| `POST …/stems/{name}/convert` | 给人声轨换一个音色，保留旋律、歌词和节奏；见下文。结果是新轨 `{name}-{family}` |
| `POST …/stems/{name}/sing` | 按人声的旋律用另一个音色重唱歌词；见下文。结果是新轨 `{name}-sung` |
| `POST …/stems/references` | 请求体是一个音频文件（不超过 50 MB，短于 10 分钟）。返回 `{"upload": "ref-…"}`，用作参考音色 |
| `POST …/stems/{name}/delete` `{}` | 移除在工作室中生成的轨；分离出的分轨通过重新分离来替换 |
| `POST …/stems/save` `{"tracks": [{"name": "drums", "volume": 1.0}, …]}` | 按各自的音量（0 到 2）把这些轨混成曲库中的一首新歌并返回它。`song.studio` 记录来源歌曲和所用的轨 |

`convert` 接受 `{"model": "soulx-svc", "reference": {"song": "ID2", "track": "vocals"}, "pitch_shift": 0}`。参考可以是另一首歌分离出的轨，也可以是 `{"upload": "ref-…"}`；`convert` 使用其中最响的 30 秒。`pitch_shift` 以半音为单位，范围为 −24 到 24。

`sing` 接受相同的字段，外加 `lyrics`，即要唱的歌词；省略时使用这首歌自己的歌词。`reference.lyrics` 给出参考所唱的歌词：使用上传的参考时必须提供；参考是曲库中的歌时，它会代替那首歌的歌词或歌词转录。人声和参考的音符都由 ROSVOT 识别，因此必须安装 ROSVOT；参考中一段 6 到 16 秒的演唱乐句决定音色。歌词须为中文，外加 oh、yeah、la 等衬词；其他英文单词会被拒绝，并列出需要修改的词。

### `POST /api/sessions/{id}/stems/{name}/score`

用 SheetSage2 识别单条分轨的音符并保存结果。响应包含 `abc` 和 `notes`；`notes` 是 `[start, end, MIDI pitch]` 列表，时间单位为秒。GET 返回保存的结果，或 `{"abc": null}`。

<a id="library"></a>

## 曲库

### `GET /api/sessions`

列出曲库中的歌曲，每页 20 首。

```sh
curl -s "$ACE/api/sessions?q=jazz&sort=newest&offset=0"
```

```json
{
  "sessions": [
    {"id": "71e7e6b03f0445e683e8959004475084", "title": "Evening piano", "caption": "Warm jazz piano",
     "status": "complete", "seconds": 30.0, "seed": 7, "rating": 1, "workspace": "default",
     "updated": 1796208991.9, "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=final"}
  ],
  "more": false
}
```

| 参数 | 含义 |
| --- | --- |
| `source` | 加上 `source=1` 可为每首歌返回 `source`。上传音频返回 `{"upload": true}`，不包含文件名。生成歌曲返回 `model` 和已保存的 `step_lm`、`step_dit`、`step_vae`。 |
| `q` | 搜索文本 |
| `offset` | 跳过的歌曲数量；当 `more` 为 `true` 时，将其增加 20 以获取下一页 |
| `sort` | `newest`（默认）、`oldest`、`liked` |
| `workspace`, `playlist` | 按 ID 筛选，仅返回指定工作区或歌单中的歌曲 |

### `POST /api/sessions/{id}/song`

修改歌曲的曲库条目：可更新 `title`、`rating`（1 表示喜欢，−1 表示不喜欢，0 表示均未选择）、`workspace` 和 `comment`（听者的备注，最多 4000 个字符；空字符串或 `null` 会删除备注）中的任意字段；对于上传的歌曲，还可更新 `caption` 和 `lyrics`。返回更新后的条目。有备注的歌曲，在 `GET /api/sessions/{id}` 中以 `song.comment` 返回，在曲库列表中以 `comment` 返回；曲库搜索（`q`）也会匹配备注。

```sh
curl -s -X POST $ACE/api/sessions/$ID/song -d '{"title": "Evening piano", "rating": 1}'
```

### `POST /api/library/upload`

将音频文件添加到曲库。请求体为文件本身，大小上限为 300 MB。`X-Filename` 指定文件名，`X-Workspace` 指定工作区，两者均需进行 URL 编码。标题、描述和歌词从文件标签中读取。

```sh
curl -s -X POST $ACE/api/library/upload -H 'X-Filename: original.flac' --data-binary @original.flac
```

<a id="get-apilibrary-and-post-apilibrary"></a>

### `GET /api/library` 和 `POST /api/library`

工作区用于区分项目，歌单用于收集歌曲。

```json
{"workspaces": [{"id": "default", "name": ""}],
 "playlists": [{"id": "534613cd7703", "name": "Favourites", "songs": []}]}
```

`POST` 接受一个 `action`，并返回修改后的同一对象。

| `action` | 其他字段 |
| --- | --- |
| `create_workspace`, `create_playlist` | `name` |
| `rename_workspace`, `rename_playlist` | `id`, `name` |
| `delete_workspace`, `delete_playlist` | `id` |
| `add_song`, `remove_song` | `id`（歌单）、`song` |
| `delete_song` | `id` — 永久删除歌曲、曲库中的相关文件及所有歌单中的对应条目。请等生成完成或暂停后再删除。 |

<a id="prompts"></a>

## 提示词

### `GET /examples.json`

返回 200 个内置示例，字段为 `id`、`language`、`family`、`style`、`caption`、`lyrics`。

<a id="get-apiprompts-and-post-apiprompts"></a>

### `GET /api/prompts` 和 `POST /api/prompts`

`GET` 返回 `{"prompts": [...]}`，包含你保存的提示词，按从新到旧的顺序排列。

```json
{"id": "m66160a", "created": 1796208994.1, "name": "Evening", "caption": "Warm jazz piano",
 "lyrics": "", "language": "", "style": ""}
```

| `action` | 其他字段 | 响应 |
| --- | --- | --- |
| `save` | `caption`, `lyrics`, `name`, `language`, `style` | 已保存的提示词。再次保存相同的描述和歌词时，返回已有的提示词。 |
| `update` | `id` 和要修改的字段 | 提示词 |
| `delete` | `id` | |

<a id="settings"></a>

## 设置

### `GET /api/models/installed`

在本机检查当前模型目录。`flash`、`step10` 和 `yue2` 返回是否可用。`step15` 列出已安装的 `[LM, DiT, VAE]` 组合。

<a id="get-apisettings-and-post-apisettings"></a>

### `GET /api/settings` 和 `POST /api/settings`

`GET` 返回当前使用的文件夹：`{"models": DIR, "audio": DIR}`。

向 `POST` 发送 `{"models": DIR, "audio": DIR}`，会保存文件夹设置，并重启服务以使用这些文件夹；响应状态码为 202，内容为 `{"restarting": true}`。服务会按所选模型检查必需文件。正在生成歌曲时，此请求会被拒绝。

切换时保留当前目录和已保存的参数。`launch.model` 可选 `flash`、`yue2`、`ace-step-1.5` 或 `ace-step-1.0`。使用 [ACE Music API](APP.md#songs-made-online) 时填 `acemusic-api`，`launch.api_model` 为 `acemusic1.0` 或 `acemusic1.1-preview`，需要先填写 API Key。1.5 从已安装列表选一组，依次填入 `step_lm`、`step_dit` 和 `step_vae`。

同一请求还可通过可选的 `launch` 对象保存模型运行方式：`{"mode": "auto"}` 使用针对 GPU 自动选择的配置；也可使用 `{"mode": "manual", …}`，并指定 `precision`、`staged`、`low_vram`、`split_vocab`、`decoder_half` 中的任意字段。

两种模式下都可将 `launch.loop_depth` 设为 1、2 或 3，选择核心循环次数。默认值为 2。例如，`{"mode":"auto","loop_depth":1}` 会保留推荐的硬件设置。保存后会重启工作进程，为每遍核心循环分配独立缓存。`GET /api/launch` 返回实际生效的 `loop_depth` 及其来源。通过隧道连接时，`GET /api/info` 会返回正在运行的工作进程的循环次数；启动设置需在上游服务本地管理。取值优先级从高到低依次为：服务启动时的 `--loop-depth`、`ACEMUSIC_LOOP_DEPTH`、已保存的设置、默认值。

<a id="get-apidesktop-and-post-apidesktop"></a>

### `GET /api/downloads` 和 `POST /api/downloads`

`{"source": "auto"}`：模型、引擎和依赖包的下载源，可为 `auto`、`official` 或 `mirror`。见[下载源](INSTALL.md#download-sources)。保存不会重启服务。

### `GET /api/desktop` 和 `POST /api/desktop`

桌面客户端的窗口最小化或关闭后显示什么，以及这台电脑上的桌宠：`{"minimized": "pet", "pet": {"id": "cat", "shiny": false, "look": {"size": "s", "colour": "mint", "pattern": "dots", "wear": "bow"}, "number": "7F3K-92QD", "born": "2026-12-28T04:00:00+00:00", "left": 2}}`。`minimized` 为 `pet`、`player` 或 `none`。第一只桌宠孵出之前，`pet` 为 null；`left` 是还能重新抽的次数。

`POST` 接受 `minimized`，或包含 `id`、`shiny` 和 `look` 的 `pet`，后者算一次抽取。编号和生日由服务生成，第四次抽取会被拒绝。保存不会重启服务。

<a id="get-apiupdate-and-post-apiupdate"></a>

### `GET /api/update` 和 `POST /api/update`

是否发布了更新的 ACE Music。`GET` 只报告已知信息，不访问网络：

```json
{"current": "0.1.0", "auto": true, "auto_download": false, "skipped": null, "checked": true,
 "latest": "0.2.0", "available": true, "notes": null,
 "url": "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/tag/v0.2.0", "error": null}
```

服务启动后还没检查过时 `checked` 为 false；`latest`、`available`、`notes`、`url` 和 `error` 随检查结果一起返回。`POST` 保存 `auto`（启动时检查；`settings.json` 中的 `check_updates`）、`auto_download`（桌面客户端发现新版本时自己下载；`auto_download_updates`，默认关闭）和 `skip`（不再提示的版本，或 `null`；`skipped_update`），带 `"check": true` 时立即检查：读取 Release 的 `latest.json`，没有时使用 GitHub 的 latest-release API。请求不携带这台电脑的任何信息。`ACEMUSIC_UPDATE_URL` 可指定其他清单，用于测试或镜像。

| 请求 | 结果 |
| --- | --- |
| `GET /api/assistants` | 这台电脑上找到的助手：`id`、`name`、`connected`。`POST {"id": "claude", "connect": true}` 为它装上 skill，`false` 则拿掉 |
| `GET /api/language` | 这台电脑上的语言模型，以及 `servers` 中地址为 `pi` 的[在线语言模型](APP.md#online-language-models)：`servers` 及其 `models`、选中的 `chosen`、可下载的写词模型 `library`、正在进行的下载 `pull`。`starting` 为 true 时，在线模型可能还没有列全；选中的在线模型不见了时，`missing` 是它的名字。`POST {"server", "model"}` 选择模型，`{"address"}` 添加兼容 OpenAI 接口的服务，`{"pull"}` 按 ID 下载 `library` 里的模型，`{"stop": true}` 停止下载 |
| `GET /api/language/providers` | 在线语言模型的设置：连接它们的程序 `pi`（`installed`；`pin` 是本版本会安装的版本；`size`；下载时 `job` 里有 `done` 和 `total`；`error` 是没能启动的原因）、可选的协议 `protocols`、预设 `presets`，以及用户的 `providers` 及其 `models`。关于 Key 只说明有没有（`key`）。`POST` 返回同样的内容，每次做一件事：`{"install": true}`, `{"stop": true}`, `{"uninstall": true}`，以及出错后重新启动的 `{"retry": true}`，用于 pi；`{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` 修改一个 Provider，不带 `id` 则是添加（没有写的字段保持不变，`key` 为空则删除 Key；`saved` 是它的 ID）；`{"remove": ID}` 移除；`{"find": ID}` 向 Provider 查询它的模型（`found`）；`{"test": {"id", "model"}}` 让模型简短地回复一次，Provider 可能收费（`tested`） |
| `GET /api/assistant/talks` | 与页面自带助手的对话列表，新的在前：`talks` 里有 `id`、`title`、`changed`（1970 年起的秒数）和 `state` |
| `GET /api/assistant?talk=ID` | 一个对话：`title`、`state`、`messages`、`draft`（正在写的回复）、`progress`（`text`、`done`、`total`）、`queued`、`error`、`revision`。轮到用户时 `state` 为空，否则是 `waiting`、`thinking`、`writing`、`working`、`shortening`、`asking` 或 `leaving`（服务正在换音乐模型并重启，之后对话会接着进行）。带 `since=REVISION` 时，只有消息变了才返回 `messages`。消息的 `role` 是 `user`、`assistant`、`step`（一次工具调用，带 `name`、`state`、`about`，做出的内容在 `card` 里）或 `note`。`asking` 是只能由用户回答的问题：编号 `ask`、`kind`（`pay`、`install` 或 `folder`，即模型文件夹）、`name`、`bytes` 和 `license`。`POST {"text", "talk", "sight", "songs"}` 说一句话，不带 `talk` 就新开一个对话；`sight` 是当前打开的内容（`project`、`at`、`selected`、`song`），`songs` 是附上的歌曲 ID，`pictures` 是最多四张 JPEG 图片（`title` 和 base64 的 `data`），`skills` 是已添加的 Skill 名称。带上 `talk` 时，`{"agree": true, "ask": NUMBER}` 回答问题，`{"stop": true}` 停止，还没送出的话放在 `unsaid` 里返回，`{"again": true}` 出错后重试，`{"title"}` 改名，`{"delete": true}` 删除。 |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 对话里附上的一张图片，JPEG 格式。名称在消息的 `pictures` 里 |
| `GET /api/assistant/skills` | 用户添加的 Skill：`skills` 里有 `name` 和 `about`。`POST {"files": [{"path", "data"}]}` 添加一个文件夹里的所有 Skill，路径是文件夹内的路径，数据用 base64，名称在 `added` 里返回；`{"remove": NAME}` 删除一个 |
| `GET /api/assistant?place=write` | 写歌表单里的写词帮助，同样有 `state`、`messages`、`draft`、`error` 和 `revision`。`POST {"place": "write", "text", "want"}` 的 `want` 可以是 `caption`、`description`（英文描述）或 `lyrics`；不写 `want` 时，回复依次是描述、一行 `---` 和歌词。`caption`、`lyrics`、`instrumental` 说明表单里现有的内容。`{"stop": true}` 停止，`{"clear": true}` 清空 |
| `GET /api/models` | 程序能用的所有模型：`models` 里有 `id`、`name`、`kind`、`about`、`installed`、`used`、`recommended`、`download`（字节）、`license`、`commercial`、`gated`、`online` 和 `reason`（在这台电脑上不能运行的原因）；`installs` 是正在进行的下载。`POST {"install": ID}` 下载模型，`{"cancel": ID}` 取消，`{"use": ID}` 换用已安装的模型；换音乐模型会重启服务（`restarting`） |

<a id="performance-profile"></a>

## 性能评测

服务一次只运行一项测速，且仅在没有正在生成或排队的歌曲时运行。

| 请求 | 结果 |
| --- | --- |
| `GET /api/profile/options` | 返回设备、后端、已安装的精度版本、并发级别和十首可选歌曲；`defaults` 指定其中四首预选歌曲。`unavailable` 列出各个无法启动的后端及其报告的原因，例如缺少权重文件或软件包 |
| `POST /api/profile` `{}` | 开始四首歌曲的测试。`{"full": true}` 测试配置矩阵；`{"selection": {...}}` 在一台设备上测试选定的 `samples`、`bits`、`modes` 和 `concurrency`。响应状态码为 202，并返回报告 ID。 |
| `GET /api/profile` | 最新报告，无报告时为 `null` |
| `GET /api/profile?id=ID` | 返回一份报告，包含每首歌的耗时。`compact=1` 用于轮询；`compare=ID` 添加与另一份报告相比的变化；`id=reference` 返回随程序提供的 M5 Max 实测报告。 |
| `GET /api/profile/history` | 已保存的报告，按从新到旧的顺序排列 |
| `GET /api/profile/report.md?id=ID` | Markdown 格式的报告 |
| `POST /api/profile/stop` `{"id": ID}` | 在安全点停止测试，并保留测量结果 |

各项数值的含义见 [PROFILE.md](PROFILE.md)。

<a id="errors"></a>

## 错误

错误响应为 JSON，包含一个字段；涉及 SheetSage2 时还会包含 `install`：

```json
{"error": "caption is required"}
```

| 状态码 | 情况 |
| --- | --- |
| 400 | 请求有误，或 `POST` 中指定的歌曲不存在 |
| 403 | `Host` 不是回环地址，或 `POST` 来自其他网站的页面（见[基础说明](#basics)） |
| 404 | `GET` 中指定的歌曲不存在（`{"error": "unknown session or range"}`），或路径不属于 API（此时返回 HTML 页面） |
| 409 | 需要 SheetSage2，但尚未安装 |
| 502 | 处理请求时模型进程发生故障 |
| 503 | 模型仍在加载，或模型进程已退出 |

歌曲 ID 由 32 个十六进制字符组成。API 只接受完整 ID；命令行接受的短 ID 由命令自行解析。
