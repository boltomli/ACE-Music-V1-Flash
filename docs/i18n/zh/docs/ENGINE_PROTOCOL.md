<a id="service-and-model-executor-protocol"></a>

# 服务与模型执行器协议

[English](../../../ENGINE_PROTOCOL.md) · 简体中文 · [日本語](../../ja/docs/ENGINE_PROTOCOL.md) · [한국어](../../ko/docs/ENGINE_PROTOCOL.md)

Rust 服务（`acemusic serve`）负责 HTTP、队列、对外任务状态和曲库。常驻 Python 进程 `acemusic/engine.py` 负责模型、模型参数和音频计算。两者通过执行器的 stdin 和 stdout，以 JSON Lines 格式通信。协议版本为 `1`，每条消息最多 4 MiB。stdout 仅传输协议消息，日志写入 stderr。音频和张量保存在文件中。

所有平台上的流均采用 UTF-8 编码：服务以 Python 的 UTF-8 模式启动每个 Python 进程（`PYTHONUTF8=1`、`PYTHONIOENCODING=utf-8`；见 `acemusic/host/encoding.py`），每个参与协议通信的进程也会在第一条消息收发前重新配置自身的流。因此，无论系统使用哪种代码页（gbk、cp1252、cp1251），描述、构思或路径都能以任何文字原样通过管道传输。

```mermaid
flowchart LR
    C[CLI / web page] --> H[Rust: HTTP, queue, task state]
    H --> F[JSON / JSONL song records]
    H --> E[Python model executor]
    E --> M[language model, DiT, audio decoder]
    E --> A[audio and computation checkpoint files]
    E -->|progress and results| H
```

<a id="requests"></a>

## 请求

请求包含 `version`、`request`、`op` 和 `data`；响应包含相同的 `request`，以及 `result` 或 `error`。模型调用没有固定的超时时间。如果执行器退出，所有等待中的请求都会被唤醒并收到错误。

| 操作 | 用途 |
| --- | --- |
| `hello` | 获取模型信息和就绪状态 |
| `normalize` / `normalize_next` | 校验并规范化请求选项；批次中的后续项目仍遵循随机种子冲突时递增的规则 |
| `start` | 运行服务选定的单首歌曲或并发组；执行器自身不维护队列 |
| `cancel` | 请求指定 ID 和执行轮次在下一个安全点暂停 |
| `retake` | 从切点复制歌曲（`Session.fork` / `fork_score`）；服务仅在复制成功后才取消源歌曲的运行 |
| `import` | 读取旧版 `state.npz` 歌曲的元数据，每页最多 32 首 |
| `validate` | 首次访问恢复的歌曲时，检查其计算文件和 PCM 长度 |
| `initialize` | 切换语言模型精度，失败时回退到之前的精度 |
| `upload` / `export` / `pcm` / `cover` / `visuals` / `score` / `cover_check` | 处理音频、图像和转谱；曲库记录由服务负责 |
| `shutdown` | 保存并停止模型工作进程 |

选项默认值、限制、容量，以及用于判断歌曲能否一起解码的兼容性键，均由 Python 提供。服务根据这些结果选择要运行的歌曲，不重复定义模型规则。

<a id="progress-reports"></a>

## 进度报告

歌曲报告包含 `job`、`attempt` 和连续的 `sequence`。同一首歌曲每次重新运行都会获得新的执行轮次；服务会忽略旧轮次的报告和重复报告，并拒绝序号不连续的报告。对外事件编号由服务分配，保存在歌曲的 JSONL 事件文件中。

| 报告 | 服务的处理方式 |
| --- | --- |
| `started` | 将歌曲标记为运行中，并保留其随机种子 |
| `progress` | 记录进度事件；音频区间必须接续上次已提交的采样点 |
| `checkpoint` | 记录计算文件、已保存的状态和采样点数，以便重启后恢复 |
| `finished` | 根据已保存的完成或暂停结果，确定对外的最终状态 |
| `idle` | 整个组已结束：应用 `stop_after`，释放运行槽位并调度下一个组 |
| `hardware` | 保留操作系统提供的设备和 GPU 显存信息，供启动信息树使用；绝不将主机 RAM 报告为 GPU 专用显存 |
| `model_warmup` | 按 `component`（`lm`、`dit`、`decoder`）保留请求累计耗时（秒）和状态；仅内部启动请求启用计时，工作进程事件不进入歌曲事件流 |
| `model_load` | 不关联任务的服务级事件：记录日志，并保留各加载器的 `name`、`path`、`backend`、`status`、实测 `seconds` 和可选的 `error`，供 `/api/startup` 使用；工作进程的加载事件不进入歌曲事件流 |
| `capabilities` / `warmup_metrics` | 更新模型信息、就绪状态和预热耗时；`readiness: failed` 时，`cause` 是日志中说明原因的那一行 |

组内某个成员可以先暂停；整个组会一直占用运行槽位，直到所有成员都结束。收到停止请求的成员会在组结束时变为 `stopped`。从切点重新生成时，会保留切点对齐关系、乐谱前缀和首段音频标志。

<a id="file-ownership-and-restarts"></a>

## 文件写入归属与重启

- 服务写入 `session.json`、`song.json`、`events.jsonl`、`library.json`、`prompts.json`、设置和浏览器计时数据。JSON 文件先写入临时文件，再重命名。追加事件和保存状态是两次独立的写入操作，不属于同一个事务。
- 执行器写入 `compute-ATTEMPT.npz`、`audio.f32` 和媒体文件。NPZ 保存选项、token 游标、潜在表示、待处理音频、首包潜在表示、已提交长度、从切点重新生成的数据和首段音频标志；其中不保存对外任务状态，该状态会随每次检查点报告返回。
- 旧版生成的歌曲在首次导入时仅新增 `session.json`；原有 JSON、事件和计算文件保持不变，`state.npz` 由 `Session.restore` 恢复。
- 重启会清空内存中的队列，并恢复每首歌曲最后保存的状态。保存时仍在运行的歌曲，在读取详情时会显示为已暂停；历史记录在加载该歌曲前仍保留其已保存的状态。如果 PCM 文件长度不匹配，服务会报告问题并保留文件原样。
- 如果执行器意外退出，服务会停止接收歌曲，并将正在运行的歌曲标记为失败；不会重新执行 GPU 计算。
- 服务先占用端口并获取曲库锁，再启动模型。关闭时，服务会要求执行器保存，最多等待 30 秒，然后终止自己创建的进程树：Unix 上使用进程组，Windows 上使用设有 `KILL_ON_JOB_CLOSE` 的 Job Object。在 Windows 上，执行器只有在服务确认它已纳入 Job Object 后才启动模型。

该协议仅供本地使用。Windows 进程的归属管理遵循 [Job Objects 文档](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)。
