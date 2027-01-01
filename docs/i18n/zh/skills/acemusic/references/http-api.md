<a id="ace-music-http-api"></a>

# ACE Music HTTP API

[English](../../../../../../skills/acemusic/references/http-api.md) · 简体中文 · [日本語](../../../../ja/skills/acemusic/references/http-api.md) · [한국어](../../../../ko/skills/acemusic/references/http-api.md)

网页和 `acemusic` 命令都使用同一个服务（`acemusic serve`，默认地址为 `http://127.0.0.1:23765`）。本页用简表列出所有请求；[docs/API.md](../../../docs/API.md) 介绍同一套 API，并附有示例。除非另有说明，请求和响应均为 JSON。错误响应为 `{"error": "message"}`，状态码为 400（请求无效，或 POST 请求中的歌曲不存在）、404（GET 请求中的歌曲不存在）、409（未安装 SheetSage2）、502（SheetSage2 执行失败）或 503（模型仍在加载）。

<a id="contents"></a>

## 目录

- [服务](#service)
- [歌曲](#songs)
- [跟踪歌曲进度](#following-a-song)
- [曲库](#library)
- [翻唱](#covers)
- [分轨](#stems)
- [剪辑项目](#projects)

<a id="service"></a>

## 服务

| 请求 | 响应 |
| --- | --- |
| `GET /api/info` | `readiness`（`warming`、`ready`、`failed`）、推荐配置没能启动、改用更小配置时的 `smaller`（`cause`、`kind`、`steps`）、`failed` 时的 `failure`（`cause`、`kind`）、`busy`、`current`（正在生成的第一首歌曲的 ID）、`running`（所有正在生成的歌曲的 ID）、`queued`（排队歌曲的 ID）、`lm_backend`、`flash_precision`、`audio_backend`、`audio_device`、`sampling_defaults` |
| `GET /api/identity` | `{"service": "acemusic", "version", "build"}`：用于区分本服务与占用同一端口的其他程序 |
| `GET /api/startup` | `models`（按名称、路径和后端记录的最新加载状态）、`models_root`、`warmup`（各组件工作进程的累计耗时，单位为秒，以及状态）、`hardware`（设备、平台，以及 GPU 的内存类型、总字节数和可用字节数；字段为 null 表示数据不可用；Apple 可用内存为启动时采样得到的估计值）、`readiness`、`seconds`（上报的加载和预热时长；就绪后为最终值）。模型状态包含 `name`、`path`、`backend`、`status`（`loading`、`loaded`、`failed`），完成时包含实测耗时 `seconds`，失败时包含 `error`。空列表表示尚未收到加载测量数据。 |
| `GET /api/service/config` | 只读的启动选项（值为字符串）、解析后的模型和音频目录，以及可用的运行时后端、设备和精度。复用服务时，用于核对显式指定的 `service start` 选项；响应中未提供的值无法确认。 |
| `POST /api/shutdown` `{}` | 请求服务正常关闭（202，`{"shutting_down":true}`）；停止接收新的生成任务，并执行与 Ctrl-C 相同的执行器和工作进程清理。请求已受理仅表示开始关闭，关闭过程尚未完成。此后的设置写入会被拒绝，以免关闭过程变成重启。 |
| `GET /api/models/installed` | 在本机检查当前模型目录。`flash`、`step10` 和 `yue2` 返回是否可用。`step15` 列出已安装的 `[LM, DiT, VAE]` 组合。 |
| `GET /api/settings` | `models`、`audio`：当前使用的文件夹 |
| `POST /api/settings` `{"models": DIR, "audio": DIR, "launch": {...}}` | 保存文件夹设置，并使用这些文件夹重启服务（202）。`launch` 为可选项，省略时保留已保存的启动配置：`{"mode": "auto"}` 使用为 GPU 选择的配置；`{"mode": "manual", ...}` 可包含 `precision`、`staged`、`low_vram`、`split_vocab`、`decoder_half` 中的任意选项。未知字段或错误类型会被拒绝。`GET /api/launch` 返回推荐配置和实际应用的配置。 |
| `GET /api/launch` | 检测到的硬件、为它推荐的配置，以及本次启动实际应用的配置 |
| `POST /api/launch` `{"recommended": true}` | 服务改用了更小的配置或启动失败后，按推荐配置重新启动（202） |
| `GET /api/logs?errors=1` | `lines`（`text`、`error`）：服务日志的末尾，已去掉用户名、文件夹和密钥，加 `errors=1` 只返回报错的行；`system`：系统信息；日志输出到终端时 `available` 为 false |
| `GET /api/logs/export` | 更完整的日志，合成一个文本文件，处理方式相同 |
| `GET /api/downloads`、`POST /api/downloads` `{"source": NAME}` | 下载源：`auto`、`official` 或 `mirror` |
| `GET /api/desktop` | `minimized`：桌面窗口收起后显示什么（`pet`、`player` 或 `none`）；`pet`：这台电脑的桌宠，没有时为 null |
| `POST /api/desktop` `{"minimized": NAME}` 或 `{"pet": {"id", "shiny", "look"}}` | 保存该选项，或保存抽到的桌宠（最多三只）；不会重启服务 |
| `GET /api/update` | `current`（当前版本）、`auto`（启动时检查）、`skipped`（用户跳过的版本，或 null）、`checked`（服务启动后是否查询过）；查询过后还有 `latest`、`available`、`url`（发布页面）、`notes` 和 `error`。不会访问网络 |
| `POST /api/update` `{"auto": BOOL, "skip": VERSION \| null, "check": true}` | 将 `auto` 和 `skip` 保存到设置文件；传入 `check: true` 时向 GitHub 查询最新发布版本（先读发布中的 `latest.json`，没有则用 latest-release API），并返回新的状态 |
| `POST /api/model/initialize` `{"weight_bits": 4 \| 8 \| 16}` | 以另一种精度重新加载语言模型（仅限 MLX 后端；202）；下次启动时沿用 |

<a id="performance-profile"></a>

## 性能评测

本地服务一次只能运行一项测速。开始新一轮测试前，歌曲队列必须空闲。如果服务仅为性能评测而启动，常规生成模型的加载会推迟到下一个生成客户端发出请求时。

| 请求 | 结果 |
| --- | --- |
| GET /api/profile/options | 本地可用的设备、后端、已安装的精度版本、支持的并发数，以及十个可选样本。`defaults` 列出四个预选样本的 ID。`unavailable` 列出各个无法启动的后端及其返回的原因（缺少权重文件、缺少软件包），让客户端在没有可用设备时也能说明需要安装什么；`python` 和 `packages` 给出检查这些路由时所用的解释器，以及该环境中的 MLX、PyTorch 和 vLLM 版本。 |
| POST /api/profile，使用 {"selection": {...}} | 使用设备列表中的一个设备 ID，以及选定的 `samples`、`bits`、`modes` 和 `concurrency` 数组运行测试。只测量勾选的组合。 |
| POST /api/profile，使用 {} 测试四首歌曲，或使用 {"full":true} 测试配置矩阵 | 返回 HTTP 202，包含报告 ID，以及表示本次请求是否创建了测试的布尔值 |
| GET /api/profile | 最新报告；首次测试前返回 JSON null |
| GET /api/profile?id=ID | 指定报告，包含逐首耗时。添加 compact=1 可轮询进度；添加 compare=ID 可与已保存的报告比较实时因子、各阶段 tok/s 和内存峰值的变化 |
| GET /api/profile/history | ID、日期、版本和最终状态，按从新到旧排列 |
| GET /api/profile?id=reference | 随程序提供的 M5 Max 实测数据，包含七种配置，每种配置测试十首参考歌曲 |
| GET /api/profile/report.md?id=ID | 下载 Markdown 报告，包含各配置和各首歌曲的结果。支持 `reference` 和本地报告 ID |
| POST /api/profile/stop，在 id 字段中传入报告 ID | 在安全的停止点结束对应测试，并保留测量数据 |
| POST /api/model/wake，请求体为空 JSON 对象 | 当 readiness 为 cold 时，启动常规生成模型的预热 |

样本计数区分实际尝试次数和已处理项数；已处理项也包括不支持或已跳过的配置组合。每种默认配置都在选定后端上使用四首固定歌曲。归档的参考数据使用十首歌曲。报告包含各阶段的 token 数、实测时间区间、汇总速率、音频和内存数据，以及跳过或失败的原因。缺失的测量值为 null。只有完整且成功的记录才用于推荐配置或与历史速度比较。

<a id="songs"></a>

## 歌曲

`POST /api/sessions` 开始生成一首歌曲，返回 `{"id", "status", "options", "song", "batch"}`。已有歌曲正在生成时，新歌曲会等待。可用字段如下（仅 `caption` 为必填项）：

| 字段 | 含义 |
| --- | --- |
| `caption` | 描述：风格、乐器、情绪、人声、速度 |
| `lyrics` | 带段落标签的歌词；纯音乐留空 |
| `duration`, `max_duration` | 单位为秒，至少为 0.08。超过 600 的值按 600 处理。`max_duration` 较短时，也会限制 `duration`。 |
| `seed` | 整数；省略或为负数时随机选取一个种子 |
| `abc` | `true`：先写乐谱，再生成音乐 |
| `music` | `false`：只生成乐谱 |
| `score` | Flash 和 YuE2 跟随的 ABC 乐谱。Flash 会把速度、调性和拍号写入构思 |
| `score_octaves` | −2 到 2：跟随 `score` 之前，先把其中的人声旋律移动若干个八度 |
| `score_semitones` | −12 到 12：跟随 `score` 之前，先把整份乐谱移到另一个调 |
| `reference_id` | 仅 ACE-Step 1.5，曲库里已完成且有音频的歌曲完整 ID |
| `bpm`, `keyscale`, `timesignature` | 替换构思中的对应值（`keyscale` 如 `B♭ major`，`timesignature` 如 `3/4`，或每小节的拍数），模型写的乐谱头也用同样的值。自带 `score` 时，乐谱会改成给定的 `bpm` |
| `language` | 构思中的演唱语言，一个语言代码，如 `en` |
| `plan_caption` | 替换构思中的描述（最多 2048 个字符）；音乐 token 和 DiT 都会按它生成。占位符（`N/A`）和模型标记会被拒绝。 |
| `plan_caption_prompt` | `true`：构思之后的阶段读取 `plan_caption`，不再读取 `caption`。需要同时提供 `plan_caption`；描述、歌词和标题合计不得超过 4096 个字符。默认为 `false`。 |
| `streaming` | `false`：在最后一次性渲染音频 |
| `think` | 仅 ACE-Step 1.5。`false`：语言模型只写规划，由 DiT 直接生成整首歌，没有音乐 token，不支持流式和 `reference_id` |
| `batch` | 歌曲数量，各首使用的随机种子为 `seed`、`seed+1`、… |
| `concurrency` | 1–4：允许同时生成的排队新歌曲数量（语言模型会一起解码这些歌曲）；默认值为 1，即逐首生成 |
| `workspace` | 曲库工作区 ID |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | DiT 和显示设置；默认值为评测所用的配方 |
| `sampling` | 各阶段的语言模型采样设置，如 `{"music": {"temperature": 1.0, "top_k": 100}}`（阶段为 `plan`、`abc`、`music`）；默认值见 `/api/info` |

| 请求 | 响应 |
| --- | --- |
| `GET /api/sessions/{id}` | `{"id", "status", "options", "song": {"title", "rating", "workspace", "cover"}}` |
| `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg` | 音频文件：响度统一为 −16 LUFS，48 kHz 立体声。除 Mac 外，`/m4a`（AAC）需要 FFmpeg |
| `GET /api/export/formats` | `formats`：`id`、`media`、`available`；格式不可用时还有原因 `reason` |
| `GET /api/sessions/{id}/pcm?start=S&end=E` | 从 S 到 E 的原始采样数据（最多 32 s），float32 小端格式，立体声交错排列 |
| `POST /api/sessions/{id}/pause`, `/stop`, `/resume` `{}` | 歌曲的新状态 |
| `POST /api/sessions/{id}/retake` `{"seconds": S, "seed": N}` | 保留前 S 秒的新歌曲 |
| `POST /api/sessions/{id}/retake` `{"abc_prefix": TEXT, "seed": N}` | 保留给定乐谱开头若干小节的新歌曲 |
| `POST /api/sessions/{id}/song` `{"title", "rating", "workspace", "comment"}` | 修改曲库条目；`comment` 为备注，最多 4000 个字符（留空即删除）；上传的歌曲还可修改 `caption` 和 `lyrics` |
| `GET`/`POST /api/sessions/{id}/cover` | 封面图片；通过 POST 发送图片字节即可替换 |
| `POST /api/archives` `{"ids", "format"}` | 把最多 200 首歌的音频打包成一个 ZIP。返回 `url`（一小时内可以下载）、`songs` 和 `skipped`（没有音频或未能导出的歌曲数） |
| `GET /api/archives/{name}` | ZIP 文件，地址即上一行响应中的 `url` |
| `GET /api/pictures` | `models`（`id`、`name`、`license`、`size`、`download`：还需下载的字节数、`installed`）、`problems`（用不了的自定义配方及原因）、`styles`、选中的 `model`、带进度的 `install`、已安装的引擎版本 `versions`、正在使用的 `version` 和推荐的 `recommended_version`、`supported`，没有可用引擎时还有原因 `reason` |
| `GET /api/pictures/versions` | 适合这台电脑的最新引擎版本：`version`、`published`、`size`、`installed`。会访问 GitHub |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}` | 下载模型或引擎版本、停止下载，或选择已安装的 |
| `GET /api/encoder` | 上传歌曲所用的音频编码器：`installed`、`download`（还需下载的字节数）和 `install`，即下载任务的 `status`（`running`、`complete`、`cancelled` 或 `failed`）、`error`、`bytes` 和 `bytes_done` |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | 开始或停止这个下载，期间服务照常工作 |
| `GET /api/sessions/{id}/pictures` | 歌曲的 `pictures`（新的在前）、`used`、建议 `suggestion`（`style`、`scene`）和 `status`：`idle`、`waiting` 或 `drawing`，并附 `done`、`total` 和 `progress`。`error` 说明上一次画图失败的原因。`?turn=N` 换一个画面建议 |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed"}` | 开始画图。所有字段都可省略；`count` 为 1 到 8，`shape` 为 `square`、`wide` 或 `tall` |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 把一张图用作封面，或删除它 |
| `POST /api/sessions/{id}/pictures/original` | 恢复歌曲自带的封面 |
| `POST /api/sessions/{id}/pictures/cancel` | 停止画图，已画好的图保留 |
| `GET /api/sessions/{id}/visuals` | 模型写出的数据，供页面制作音乐视频：`rate`、`tokens`、`latent`（`rows`、`frames`、base64 `data`）或 `null`、`abc`、`seconds` |
| `GET /api/sessions/{id}/video` | 页面最近一次导出的音乐视频（MP4）；`?info=1` 返回 `{"video": bytes}`（bytes 为字节数）或 `null` |
| `POST /api/sessions/{id}/video?at=N`, `?finish=N`, `?cancel=1` | 从第 N 字节起存入新视频的一段（最多 16 MiB）、发布总长 N 字节的视频，或丢弃未完成的视频 |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | 同时返回 `making`，即 `acemusic video` 所要视频的进度：`done`（0 到 1）、`finished` 或 `error` |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`，网页上的剪辑；没有时为 `null`。用 `POST` 保存 |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 添加视频里要用的图片或视频，和视频本身一样分段发送；`finish=N` 表示完成，`cancel=1` 放弃，`remove=1` 删除 |
| `GET /api/sessions/{id}/video/media` | 已添加的文件；带 `?file=NAME` 时返回其中一个 |
| `GET /api/assistants` | 这台电脑上找到的助手：`id`、`name`、`connected`。`POST {"id": "claude", "connect": true}` 为它装上 skill，`false` 则拿掉 |
| `GET /api/language` | 这台电脑上的语言模型，以及 `servers` 中地址为 `pi` 的[在线语言模型](../../../docs/APP.md#online-language-models)：`servers` 及其 `models`、选中的 `chosen`、可下载的写词模型 `library`、正在进行的下载 `pull`。`starting` 为 true 时，在线模型可能还没有列全；选中的在线模型不见了时，`missing` 是它的名字。`POST {"server", "model"}` 选择模型，`{"address"}` 添加兼容 OpenAI 接口的服务，`{"pull"}` 按 ID 下载 `library` 里的模型，`{"stop": true}` 停止下载 |
| `GET /api/language/providers` | 在线语言模型的设置：连接它们的程序 `pi`（`installed`；`pin` 是本版本会安装的版本；`size`；下载时 `job` 里有 `done` 和 `total`；`error` 是没能启动的原因）、可选的协议 `protocols`、预设 `presets`，以及用户的 `providers` 及其 `models`。关于 Key 只说明有没有（`key`）。`POST` 返回同样的内容，每次做一件事：`{"install": true}`, `{"stop": true}`, `{"uninstall": true}`，以及出错后重新启动的 `{"retry": true}`，用于 pi；`{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` 修改一个 Provider，不带 `id` 则是添加（没有写的字段保持不变，`key` 为空则删除 Key；`saved` 是它的 ID）；`{"remove": ID}` 移除；`{"find": ID}` 向 Provider 查询它的模型（`found`）；`{"test": {"id", "model"}}` 让模型简短地回复一次，Provider 可能收费（`tested`） |
| `GET /api/assistant/talks` | 与页面自带助手的对话列表，新的在前：`talks` 里有 `id`、`title`、`changed`（1970 年起的秒数）和 `state` |
| `GET /api/assistant?talk=ID` | 一个对话：`title`、`state`、`messages`、`draft`（正在写的回复）、`progress`（`text`、`done`、`total`）、`queued`、`error`、`revision`。轮到用户时 `state` 为空，否则是 `waiting`、`thinking`、`writing`、`working`、`shortening`、`asking` 或 `leaving`（服务正在换音乐模型并重启，之后对话会接着进行）。带 `since=REVISION` 时，只有消息变了才返回 `messages`。消息的 `role` 是 `user`、`assistant`、`step`（一次工具调用，带 `name`、`state`、`about`，做出的内容在 `card` 里）或 `note`。`asking` 是只能由用户回答的问题：编号 `ask`、`kind`（`pay`、`install` 或 `folder`，即模型文件夹）、`name`、`bytes` 和 `license`。`POST {"text", "talk", "sight", "songs"}` 说一句话，不带 `talk` 就新开一个对话；`sight` 是当前打开的内容（`project`、`at`、`selected`、`song`），`songs` 是附上的歌曲 ID，`pictures` 是最多四张 JPEG 图片（`title` 和 base64 的 `data`），`skills` 是已添加的 Skill 名称。带上 `talk` 时，`{"agree": true, "ask": NUMBER}` 回答问题，`{"stop": true}` 停止，还没送出的话放在 `unsaid` 里返回，`{"again": true}` 出错后重试，`{"title"}` 改名，`{"delete": true}` 删除。 |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 对话里附上的一张图片，JPEG 格式。名称在消息的 `pictures` 里 |
| `GET /api/assistant/skills` | 用户添加的 Skill：`skills` 里有 `name` 和 `about`。`POST {"files": [{"path", "data"}]}` 添加一个文件夹里的所有 Skill，路径是文件夹内的路径，数据用 base64，名称在 `added` 里返回；`{"remove": NAME}` 删除一个 |
| `GET /api/assistant?place=write` | 写歌表单里的写词帮助，同样有 `state`、`messages`、`draft`、`error` 和 `revision`。`POST {"place": "write", "text", "want"}` 的 `want` 可以是 `caption`、`description`（英文描述）或 `lyrics`；不写 `want` 时，回复依次是描述、一行 `---` 和歌词。`caption`、`lyrics`、`instrumental` 说明表单里现有的内容。`{"stop": true}` 停止，`{"clear": true}` 清空 |
| `GET /api/models` | 程序能用的所有模型：`models` 里有 `id`、`name`、`kind`、`about`、`installed`、`used`、`recommended`、`download`（字节）、`license`、`commercial`、`gated`、`online` 和 `reason`（在这台电脑上不能运行的原因）；`installs` 是正在进行的下载。`POST {"install": ID}` 下载模型，`{"cancel": ID}` 取消，`{"use": ID}` 换用已安装的模型；换音乐模型会重启服务（`restarting`） |

歌曲的 `status` 为 `created`、`queued`、`running`、`pausing`、`paused`、`stopped`、`complete` 或 `failed`。

<a id="following-a-song"></a>

## 跟踪歌曲进度

在事件 URL 中加上 `&progress=1`，可获得实时的 `progress` 快照。在每个 `stage` 内使用 `current / total` 计算进度（`first_window` 或 `music` 为 token 数，`dit` 为每轮的步数）。`total` 为 null 时只显示计数。快照可能为 null，且不会推进事件游标。

`GET /api/sessions/{id}/events?since=N` 返回 `{"events": [...], "status"}`，从编号 N 开始，最多返回 256 个事件。轮询时传入你已收到的事件总数。每个事件都包含 `event`、`seq` 和 `elapsed`（从歌曲开始生成起经过的秒数），以及以下字段：

| `event` | 字段 |
| --- | --- |
| `status` | `status` |
| `metadata` | `metadata`：构思（`bpm`、`keyscale`、`timesignature`、`duration`、`caption`、`language`） |
| `abc`, `abc_final` | `text`：目前已生成的乐谱，或完整乐谱 |
| `lm_progress` | `stage`（`plan`、`abc`、`music`）、`tokens`、`seconds`：本轮采样中新生成的输出 ID 累计数量和实际耗时；在本轮开始时发送，持续生成 token 期间每秒最多发送两次，暂停时也会发送 |
| `stage_end` | `stage`（`plan`、`abc`、`music`）、`reason`、`seconds`、`tokens`：已完成的一轮采样；使用外部提供的乐谱时或在旧记录中，可能没有 `tokens` |
| `audio` | `start`、`end`：新可用的 48 kHz 采样数据范围 |
| `dit`, `decoder` | 已完成的 DiT 或音频解码窗口：`start`、`end` 以帧为单位（每秒 25 帧），`seconds` 为该窗口的耗时；解码耗时包括首段推理 |
| `first_pcm` | `elapsed`：第一段新音频可用时的时间 |
| `warning`, `error` | `message` |

事件中的 `elapsed` 为引擎计时，供网页和 CLI 的时间线使用。时间和 token 字段均为观测数据，不影响采样或任务状态。进度中的 token 数会替换本轮采样的上一次计数；不要累加连续收到的 `lm_progress` 数据包。计算某阶段的总体速率时，将已完成各轮采样的 token 数和耗时分别求和；若有正在进行的采样，只加入其最新一次快照。继续生成时保留的前缀不计入新增数量。

<a id="library"></a>

## 曲库

| 请求 | 响应 |
| --- | --- |
| `GET /api/sessions?q=&offset=&workspace=&playlist=&sort=newest` | `{"sessions": [20 rows], "more"}`；每行包含 `id`、`title`、`caption`、`status`、`seconds`、`updated`、`seed`、`rating`、`workspace`。重启后未回到队列中的排队歌曲还带有 `"orphaned": true`。加上 `source=1`，每行会包含 `source` 对象。上传音频返回 `{"upload": true}`，不包含文件名。生成歌曲返回 `model` 和已保存的 `step_lm`、`step_dit`、`step_vae`。 |
| `POST /api/library/upload`（请求体：音频文件；请求头 `X-Filename`、`X-Workspace` 的值使用 URL 编码） | 只有音频的新歌曲；标题、描述和歌词取自文件标签 |
| `GET /api/library` | 工作区和歌单 |
| `POST /api/library` `{"action": …}` | `create_workspace` / `create_playlist` `{name}`、`rename_…` `{id, name}`、`delete_…` `{id}`、`add_song` / `remove_song` `{id, song}` |
| `POST /api/library` `{"action":"delete_song","id":…}` | 永久删除歌曲、曲库中的相关文件及所有歌单中的对应条目。请等生成完成或暂停后再删除。游离的歌曲（orphaned）即使无法打开详情，也可以按 ID 删除。 |
| `GET /examples.json` | 200 条示例提示词：`id`、`language`、`family`、`style`、`caption`、`lyrics` |
| `GET /api/prompts` | `{"prompts": [...]}`：已保存的提示词，按从新到旧排列；每条包含 `id`（`m…`）、`name`、`caption`、`lyrics`、`language`、`style`、`created` |
| `POST /api/prompts` `{"action": …}` | `save` `{caption, lyrics, name, language, style}`（描述和歌词相同时，返回已保存的提示词）、`update` `{id, …fields}`、`delete` `{id}` |

<a id="covers"></a>

## 翻唱

| 请求 | 响应 |
| --- | --- |
| `POST /api/sessions/{id}/score` `{}` | `{"abc", "source", "seconds"}`：歌曲自身的乐谱（`source: "song"`），或 SheetSage2 转出的乐谱（`"sheetsage2"`，与歌曲一同保存）。未安装 SheetSage2 时返回 409 `{"install": true}` |
| `GET /api/cover` | SheetSage2：`ready`、`folder`、`device`、`error` |
| `POST /api/cover/setup` `{"folder": DIR}` | 检查 SheetSage2 文件夹（`SheetSage2/`、`MERT-v2-FullSong/`、`.venv/`），确认可用后保存该文件夹设置 |

<a id="stems"></a>

## 分轨

| 请求 | 响应 |
| --- | --- |
| `GET /api/sessions/{id}/stems` | `status`（`none`、`running`、`complete`、`failed`、`cancelled`）、`model`、`family`、`license`、`stems`（`name`、`file`、`url`、`export`、`peak`、`rms`、`score`、`notes`；在工作室中生成的轨还有 `derived`（`from`、`kind`、`model`、`family`、`license`、`reference`））、`scale`、`sections`（`start`、`label`）、`seconds`、`error`；后来的一次分离失败或被取消、显示的是之前的分轨时，还包含 `last_attempt`；`job`（最近一次轨任务：`kind` 为 `midi`、`svc` 或 `svs`，以及 `track`、`status`、`model`、`output`、`seconds`、`error`）；`models`（已安装的分离模型：`family`、`backend`、`license`、`available`）；`tools`（按类型列出的同类信息：`midi`、`svc`、`svs`）；`transcription`（是否已配置 SheetSage2） |
| `POST /api/sessions/{id}/stems` `{"model": ID}` | 开始分离并返回运行中的状态；只安装了一个模型时可省略 `model`。轮询 GET，直到 `status` 不再是 `running` |
| `POST /api/sessions/{id}/stems/cancel` `{}` | 有分离或轨任务正在运行时返回 `{"cancelled": true}` |
| `GET /api/sessions/{id}/stems/{name}.opus` | 单条轨，48 kHz 立体声 Opus，按 `scale` 保存 |
| `GET /api/sessions/{id}/stems/{name}/audio.{format}` | 按歌曲的电平返回单条轨，格式为 `flac`、`mp3`、`wav`、`m4a`、`opus` 或 `ogg` |
| `POST /api/sessions/{id}/stems/{name}/notes` `{"model": ID}` | 用 `tools.midi` 中的模型把该轨（`mix`：整首歌）识别为 MIDI。轮询 GET，直到 `job.status` 不再是 `running` |
| `GET /api/sessions/{id}/stems/{name}/notes` | `model`、`family`、`license`、`seconds`、`parts`（`name`、`program`、`drums`，以及 `notes`，格式为 `[start, end, pitch, velocity]`，单位为秒） |
| `GET /api/sessions/{id}/stems/{name}/notes.mid` | 识别结果的 MIDI 文件 |
| `POST /api/sessions/{id}/stems/{name}/lyrics` `{"model": ID, "language"}` | 用 `tools.asr` 中的模型识别人声轨的歌词；`language` 可省略。轮询 GET，直到 `job.status` 不再是 `running` |
| `GET /api/sessions/{id}/stems/{name}/lyrics` | 保存的歌词：`model`、`family`、`license`、`seconds`、`language`、`text`、`lines`（`start`、`end`、`text`）和 `words`（`word`、`start`、`end`） |
| `GET /api/sessions/{id}/timed-lyrics` | 歌曲自己的歌词和时间：`lines`（`row`：`lyrics` 的第几行，从 0 起；`text`；`start`、`end` 以秒计；`estimated`）、`sung`（有多少行要唱）、`track`（在 `vocals` 还是 `mix` 上听到；之前为 `null`）、`source`（现在会听哪条轨道；没有音频时为 `null`）、`model`、`language` 和 `job`（同分轨） |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": ID, "language"}` | 用 `tools.asr` 中的模型听这首歌，已分轨时只听人声；两个字段都可省略。轮询 GET，直到 `job.status` 不再是 `running`；`stems/cancel` 可停止 |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 带时间的歌词，LRC 文件；还没有时间时返回状态 400 |
| `POST /api/sessions/{id}/stems/{name}/convert` `{"model", "reference", "pitch_shift"}` | 对人声轨做音色转换，生成新轨 `{name}-{family}`（即 `job.output`）。`reference` 为 `{"song": ID, "track": "vocals"}` 或 `{"upload": "ref-…"}`；`pitch_shift` 以半音为单位（−24 到 24） |
| `POST /api/sessions/{id}/stems/{name}/sing` `{"model", "reference", "lyrics", "pitch_shift"}` | 按人声的旋律、以参考音色演唱 `lyrics`（默认：这首歌的歌词），生成新轨 `{name}-sung`。需要 ROSVOT。支持中文和 oh、la 等衬词；上传的参考使用 `reference.lyrics` |
| `POST /api/sessions/{id}/stems/references`（请求体：一个音频文件，≤ 50 MB，< 10 分钟） | `{"upload": "ref-…"}` |
| `POST /api/sessions/{id}/stems/{name}/delete` `{}` | 移除在工作室中生成的轨 |
| `POST /api/sessions/{id}/stems/save` `{"tracks": [{"name", "volume"}]}` | 把这些轨（音量 0 到 2）混成曲库中的一首新歌并返回它 |
| `GET /api/sessions/{id}/stems/{name}/score` | 分轨已用 SheetSage2 识别时返回 `{"abc", "notes", "source", "stem"}`，否则返回 `{"abc": null}` |
| `POST /api/sessions/{id}/stems/{name}/score` `{}` | 用 SheetSage2 识别该分轨并保存结果：`abc`、`notes`（`[start, end, MIDI pitch]`，单位为秒）、`transcribe_seconds` |

向 `/api/sessions` 提交前，先查询 `GET /api/info`。ACE-Step 1.5 使用 `reference_id`，省略 `score` 和 `abc`；服务会读取原曲并推断时长。Flash 和 YuE2 传入原曲的 `score` 和 `duration`（YuE2 须为整数秒，最多 360）。ACE-Step 1.0 不支持翻唱。

<a id="projects"></a>

## 剪辑项目

[剪辑](../../../docs/APP.md#the-editor)页面里的项目。`ops` 里的时间以秒为单位，`project` 里的时间是 48 kHz 的采样数。修改项目时，用 `by` 写明是谁。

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

`edits` 的操作和 `make` 的字段见 [Agent Skill](../guide.md#edit-a-film-on-many-tracks)。`look`、`export` 以及添加视频或声音，需要服务所在的电脑装有 Chrome、Edge、Chromium 或 Brave。
