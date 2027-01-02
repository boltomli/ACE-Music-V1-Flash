# Capability Gateway（能力网关）实施规划 —— demo / 单机 / 网关串行

> **For Hermes:** Use subagent-driven-development skill to implement this plan task-by-task.
> 本计划是能力网关调研的 demo 收窄版（进程内、单机），采用**网关严格串行**模型：
> 排队/取消都在网关层处理干净，到内部执行就是一次一个任务。调研推迟的方向见文末「后续展望」，本计划不实施。

**Goal:** 给现有 `acemusic serve` 加一组与 song/project 解耦的生产任务 API（`/api/capabilities/*`），外部项目凭 Bearer token 提交并跟踪 图像 / 视频 / 语音 / 音效 / 音乐 五类任务；网关严格串行执行，任务持久化，终态可 webhook 通知。

**Architecture:** daemon 内新增 `daemon/capabilities.rs`：持久任务存储（仿 `store.rs`）+ **单线程 FIFO 派发器**（同一时刻至多一个任务 `making`，跑完取下一个）+ 适配器照搬 `project_make.rs` 的现成执行函数（`pictures::shoot` / engine `speak` / `App::create`），去掉 lane 与取消分支。纯增量路由，页面/CLI/MCP 零改动；不改 `card.rs`/`make_way` 一行。

**Tech Stack:** Rust（axum、serde_json、ureq——均已是依赖）、Python（`lan-serve.py` 小补丁与集成测试）。

---

## 范围（demo 收窄）

**做：**
- 路由：`GET /api/capabilities`、`POST /api/capabilities/jobs`、`GET /api/capabilities/jobs/{id}`、`GET .../events?since=N`、`POST .../cancel`、`GET .../file?name=`
- kind：`picture`、`video`、`speech`、`sound`、`music`
- 大排队（FIFO）+ 严格串行 + 仅未开始可取消
- 持久化 + 重启恢复；webhook 回调；可选 Bearer token（`ACEMUSIC_CAP_TOKEN`）；`lan-serve.py` token 透传
- 自动化测试（网关机制，无模型）+ 手动验收脚本（真模型）

**不做（YAGNI / 用户已排除）：**
- 多机 worker 节点、多实例路由（调研推迟项，见文末「后续展望」）
- `film`（音乐视频成片）kind
- lane 并发调度、抢占/打断处理、运行中取消
- 按 token 的配额/用量记账（只保留现有 `paid:true` 计费门）
- 新 CLI 子命令、页面 UI、`project_make` 迁移

---

## 核心模型（用户拍板，实现时不要再发散）

1. **大排队**：所有 kind 进同一条 FIFO 队列；提交即入队返回 202。
2. **严格串行**：网关只有一个派发线程；同一时刻至多一个任务处于 `making`，跑完才取队头下一个。对内部执行来说就是"一次一个任务"。
3. **状态机**：`queued → making → done | failed | cancelled`。
4. **取消**：只对 `queued` 生效（从队列移除，置 `cancelled`）；`making` 的任务取消请求返回 409——它会跑完，不做任何中断。
5. **不打断**：网关不给内部执行加保护逻辑，也不接现有抢占接线；任务通过现成执行路径跑到底。

---

## 已核实的事实（实现者不必重新调研）

| 事实 | 位置 |
| --- | --- |
| 路由分发：前缀检查在 `stage`/`projects` 之前，大 `(method, path)` match 在后；`session_route` 有传 `headers` 的先例 | `src/crates/acemusic/src/daemon/api.rs:480-504, 823` |
| `Reply::json` / `Reply::file(path, media, remove)` / `Reply::http_error(status)`（pub(super)，Range 支持自带） | `api.rs:29-120` |
| guard：只认 loopback Host；无 `Origin` 的请求（curl/脚本）放行 POST——程序调用方无需特殊处理 | `daemon/guard.rs:75-108` |
| 持久化范本：`write_json`、`write_atomic`、`now`、`events(id, since)`、`recover` | `daemon/store.rs:152,160,50,455,607` |
| `App` 字段与构造、`serve_once` 启动流程（目录创建、port 已知、`local_ai::LocalAi::new(port,&out)` 先例） | `daemon/mod.rs:69-112, 921-1604, 1467` |
| 五种 kind 的字段表与校验：`WORDS`/`PLACES`/`plan()` | `daemon/project_make.rs:28-32, 288-429` |
| 适配器现成逻辑：`sound()`（engine `speak` + `app.take_card()`）、`song()`（`App::create` + 轮询 samples）、`shot()`（`pictures::shoot`）；`reads`/`voice_for` 语言与音色选择 | `project_make.rs:918-1066, 219-264` |
| `pictures::shoot(app, key, &Shot, output, going)`、`Shot`、`forecast()`、`overview()` 均 pub(super)，`key` 与 song 解耦（直接传 job id） | `daemon/pictures.rs:584-730, 215, 605` |
| 付费门：在线视频文案 `crate::mcp::CLIPS_BILLED`（pub）；API 音乐判断 `app.launch["model"] == acemusic::addons::API_MODEL` | `project_make.rs:160-162, 561-570, 643-646` |
| LAN 入口对 `/api/` 一律要求登录 cookie；`rewrite_request_head` 保留除 connection/host/origin 外的头（Authorization 可透传） | `lan-serve.py:350-354, 136-160` |
| ureq 已是依赖（用法参考 proxy.rs） | `daemon/proxy.rs:72-80` |
| `valid_id()`（32 hex 校验） | `daemon/mod.rs:855` |
| 集成测试范本：无模型 executor 的原生 HTTP 测试 | `src/tests/cli/service.py`（首行注释） |
| 既有行为（不修改，仅记录）：页面歌曲启动时 `make_way` 会打断绘制中的图片子进程，`draw()` 循环自动重画直至完成 | `daemon/pictures.rs:96-100, 1101-1173` |

---

## API 速览（实现目标）

```
GET  /api/capabilities                 → {kinds:{picture:{models,styles},video:{...},speech:{...},sound:{...},music:{ready,online}}, billed:bool, queue:{queued,making}}
POST /api/capabilities/jobs            → 202 {"id","status":"queued"}
       body: {kind, text, ...按 kind 字段（照搬 project_make WORDS 表）, paid?, callback?}
GET  /api/capabilities/jobs/{id}       → {id,kind,status,model,progress,result?,error?}
GET  /api/capabilities/jobs/{id}/events?since=N → {"events":[{seq,event,...}],"status"}（≤256 条）
POST /api/capabilities/jobs/{id}/cancel {}     → queued：置 cancelled；making：409；已终态：409
GET  /api/capabilities/jobs/{id}/file?name=    → 产物字节（Range 沿用 Reply::ranged）
```

各 kind 字段（从 `project_make.rs:28-32,317-323` 照搬）：
- speech：text, voice, speed, instruct, model, seed
- sound：text, seconds, avoid, model, seed
- music：text, lyrics, seconds, seed
- picture：text, style, model, seed
- video：text, style, seconds, from, last, model, seed

demo 里 video 的 `from`/`last` 只接受文件 URL 或 `data:image/jpeg;base64,`（`clip:`/`$name` 是时间线概念，不支持）。

---

## 任务分解

### Task 1: 任务存储 + 恢复
**Objective:** 任务对象、目录布局、`job.json` 读写、events 追加与游标读取、启动恢复。
**Files:**
- Create: `src/crates/acemusic/src/daemon/capabilities.rs`
- Modify: `src/crates/acemusic/src/daemon/mod.rs`（`mod capabilities;`；`App` 加字段 `capabilities: capabilities::Capabilities`；`serve_once` 构造（传入 `out.join("capabilities")` 与 port）并调 `recover`）

**内容：**
```rust
pub struct Capabilities { root: PathBuf, port: u16, token: Option<String> }
struct JobFile { id, kind, status, model: Option<String>, params: Value,
                 callback: Option<String>, paid: bool, song_id: Option<String>,
                 created: f64, updated: f64, progress: Option<f64>,
                 result: Option<Value>, error: Option<String> }
// save：write_json 原子写 job.json + 追加 events.jsonl（每行 {seq,event,...}）
// load(id) -> Option<JobFile>；events(id, since) -> Vec<Value>（仿 store.rs:455，≤256 条由路由层截）
// recover()：扫目录——产物齐 → done；否则 → failed("interrupted by service restart")，补发 webhook
```
单元测试（`#[cfg(test)] mod tests`，仿 `pictures.rs` 尾部风格）：job.json 往返、events since 过滤、recover 状态判定、id 校验。
**验证:** `cargo test --locked capabilities`；`cargo build --locked`。
**Commit:** `feat: capability job store`

### Task 2: 路由挂载 + token 门
**Objective:** `/api/capabilities*` 前缀分发与 Bearer 校验。
**Files:** Modify `api.rs`（:480 附近，stage 分发之前）、`capabilities.rs`。

```rust
// api.rs
if path == "/api/capabilities" || path.starts_with("/api/capabilities/") {
    return super::capabilities::route(app, &method, path, &query, &headers, body);
}
```
token：env `ACEMUSIC_CAP_TOKEN` 启动读一次（`OnceLock`）。设置了 → 所有 `/api/capabilities/*` 要求 `Authorization: Bearer <值>`（demo 用普通比较，注释说明生产应恒时比较）；未设置 → 与其他路由同信任级（loopback + guard）。未过 → 401 `{"error":"token required"}`。
**验证:** `cargo build --locked`；手动：不设 token `curl /api/capabilities` 非 404；设 `ACEMUSIC_CAP_TOKEN=x` 重启，无头 401、带 Bearer 正常。
**Commit:** `feat: capability routes and token gate`

### Task 3: 能力目录 + 提交入队
**Objective:** `GET /api/capabilities` 与 `POST /api/capabilities/jobs`：校验、付费门、落盘 `queued`、202。
**Files:** Modify `capabilities.rs`。

- 目录：`pictures::overview(app)` 取 picture/video 模型与 styles；`audiocpp::sounds(app,"speech"|"sound")`；music ready 用 `project_make::no_music` 同款判断（`app.require_ready()` + `info["audio_kind"]`），`online` 用 API_MODEL 判断。
- 校验：照搬 `project_make::plan()`（:288-429）的 kind/字段白名单/文本长度/数值范围逻辑，去掉 project 相关分支；video 的 from/last 按上文限定。
- 付费门：在线视频或（music 且 API 模型）时 `paid != true` → 400，文案复用 `crate::mcp::CLIPS_BILLED` / SONG_BILLED 话术。
- 队列上限 200（仿 `WAITING`）；创建 `outputs/capabilities/{id}/`，写 job.json（status=queued），返回 202 `{"id","status":"queued"}`。
**验证:** 单测：坏 kind、未知字段、seconds 越界、在线未 paid → 400 文案；手动 curl 提交看 job.json 落盘。
**Commit:** `feat: capability job submission`

### Task 4: 串行派发器 + 三个适配器
**Objective:** 单派发线程：idle 取队头 → 按 kind 执行 → 写终态 → 下一个。
**Files:** Modify `capabilities.rs`。

- 派发器：`Mutex<Vec<JobFile>>` + `Condvar`（仿 project_make 的 JOBS/CHANGED，但**无 lane**）；单线程循环：无 making 时取队头 queued → 置 making（写事件）→ 执行 → done/failed → notify。进程关闭（`app.closing`）时不再取新任务。
- 适配器（照搬 project_make 对应函数，删掉 lane/取消分支）：
  - **picture/video** → `pictures::forecast` 预检 + 组 `Shot` + `pictures::shoot(app, job_id, &shot, output, going)`；`going` 回调只做进度（`!app.closing`）；产物名 `new_id()[..12]` + shoot 定的扩展名（jpg/webm/mp4）；`result.files=[{name,width,height,seconds?}]`。
  - **speech/sound** → `audiocpp::resolve_tool` + `reads`/`voice_for`（:219-264）+ `app.take_card()` + `engine().call("speak", {...})`，产物 wav（`project_make::sound` :918-953）。
  - **music** → `app.create({caption,lyrics,duration,seed})`，记 `song_id`；400ms 轮询 store，progress = samples/目标；`complete/stopped` 且 samples≥2400 → done，把歌曲音频导出到任务目录（`result.files` 给取件 URL）（`project_make::song` :956-987）。
- 注意：music 任务进的是共享歌曲队列，页面歌曲排在前面时网关任务多等一会儿——这就是"大排队"，属预期。
**验证:** 单测：串行性（两个任务不重叠执行，用假执行函数计数）；`cargo test --locked`。真机手动验收进 Task 7 脚本。
**Commit:** `feat: capability serial dispatcher and workers`

### Task 5: 查询 / 事件 / 取消 / 取件
**Objective:** 其余四个路由。
**Files:** Modify `capabilities.rs`。

- `GET jobs/{id}`：load → 公开字段。
- `GET jobs/{id}/events?since=N`：≤256 条（仿 http-api.md「Following a song」语义）。
- `POST jobs/{id}/cancel`：仅 `queued` → `cancelled`（写事件）；`making` 或已终态 → 409。
- `GET jobs/{id}/file?name=`：name 必须等于 job.json `result.files[].name` 之一（杜绝任意路径读取）→ `Reply::file(path, media, false)`；media 按扩展名（jpg→image/jpeg、webm/mp4→video/*、wav→audio/wav、flac→audio/flac）。
- id 用 `valid_id()` 校验。
**验证:** 单测 + 手动 curl（先放一个假产物文件进 result）。
**Commit:** `feat: capability job query, cancel and file routes`

### Task 6: webhook 投递
**Objective:** 终态通知。
**Files:** Modify `capabilities.rs`。

`deliver(job)`：`callback` 为 http(s) URL 时，ureq POST `{"job","kind","status","files":[{"name","url"}],"error"?}`（files 的 url 用 `http://127.0.0.1:{port}/api/capabilities/jobs/{id}/file?name=`）；失败重试 3 次（2s/10s/30s 退避）；投递与失败各写一条事件；recover 补发 failed 也走这里。只记日志，不影响任务状态。
**验证:** 单测：本地假端点（`std::net::TcpListener`）收到载荷；手动 `nc -l` 看载荷。
**Commit:** `feat: capability webhook delivery`

### Task 7: lan-serve token 透传 + 验收脚本
**Objective:** LAN 场景打通；一键验收。
**Files:**
- Modify: `lan-serve.py:350-354`——cookie 检查前加：
```python
if route.startswith("/api/capabilities/") and fields.get("authorization", "").lower().startswith("bearer "):
    forward(client, upstream_host, upstream_port, head, rest)
    return
```
（`rewrite_request_head` 已保留 Authorization 头，:136-160。）
- Create: `src/tests/cli/capabilities_demo.py`——opt-in 验收脚本（仿 `real_service.py` 的"有真模型才跑"风格）：对运行中的服务依次提交 speech（短文本）→ picture（count=1）→ 轮询至 done → 取件校验非空 → 提交第二个任务并在其 queued 时取消成功 → webhook 假端点收包。缺对应模型时跳过并说明。
**验证:** `python lan-serve.py` 测试端口：无 cookie 带 Bearer 能过、不带给 401；验收脚本在装有模型的机器上全绿。
**Commit:** `feat: lan entry token passthrough and capabilities demo script`

### Task 8: 集成测试 + 文档
**Objective:** 机制测试进测试口径；文档同步；全套验证。
**Files:**
- Modify: `src/tests/cli/service.py`——加 `CapabilitiesTests`（复用无模型 executor fixture），全部不需要真模型：
  - token 设/不设的 401/放行
  - 校验：坏 kind、未知字段、seconds 越界、在线未 paid → 400
  - 存储：提交后 `outputs/capabilities/{id}/job.json` 存在且字段齐
  - 恢复：重启服务后未完成 → failed，webhook 补发
  - 取消：queued → cancelled；making → 409（用慢假任务构造）
  - 取件：name 不在 result → 400/404；假产物文件可取到字节
  - 串行：两个任务先后执行不重叠
- Modify: `skills/acemusic/references/http-api.md`——「Capabilities」一节（仿现有表格风格：路由表 + 状态机 + kind 字段表 + webhook 载荷 + token 说明）
- Modify: `docs/API.md`——对应示例章节（curl 示例）

**验证（AGENTS.md 口径，全部要过）：**
```sh
cargo build --locked
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
python -m unittest discover -s src/tests -t src
python src/tests/cli/service.py
python src/tests/cli/compatibility.py   # 确认增量路由无回归
```
无 CLI 变更 → 不需要 `write_cli_reference.py`。手动冒烟：`acemusic service start` 后跑 Task 7 脚本。
**Commit:** `test+docs: capability gateway tests and api reference`

---

## 任务依赖

```
1 → 2 → 3 → 4 → 5 → 6 → 7 → 8      （4 与 5 可并行）
```
Task 3 起每步保持 `cargo build --locked` 通过；Task 4 的适配器可先占位（返回 not-implemented），逐个替换。

## 风险与注意

1. **既有打断行为（不修改，仅记录）**：页面歌曲启动时 `make_way` 仍会打断绘制中的图片/视频子进程，`draw()` 自动重画直至完成——任务不会失败，只是变慢。demo 不碰；若将来要求"页面歌曲也不能打断 API 任务"，给 `pictures::Task` 加 `protected` 开关 + dispatch 门即可，改动很小。
2. **engine 单进程**：music 与 speech/sound 共享 Python engine 与歌曲队列，互相排队是现有行为；网关串行进一步保证网关任务不叠加。文档写明。
3. **4 MiB 协议上限**：一切大产物走文件 + HTTP Range，不经 engine 协议（shoot/speak 都传 output 路径，现状已如此）。
4. **Windows**：sd-cli/engine 子进程清理由 `windows_job.rs` Job Object 覆盖；验收脚本在 Windows 上跑同一份。
5. **token 安全**：文档提醒走 lan-serve 的 TLS、token 不进 URL/query。
6. **产物保留**：demo 不做清理；后续可仿 `archive.rs` 加保留策略。
7. **并发安全**：仿现有代码——不跨 engine 调用持 store 锁（`mod.rs:85` 注释）；capabilities 自己的锁只在状态变更时持有。

## 验收标准（demo 完成定义）

- [ ] 外部项目仅凭 `Authorization: Bearer` 完成：提交 picture/speech → 轮询或 webhook 得完成 → 取回文件
- [ ] 串行可见：连续提交两个任务，第二个在第一个 `making` 期间保持 `queued`；对其取消成功
- [ ] music 任务与页面队列共存不冲突（都完成）
- [ ] 服务重启后状态可解释（done 保留 / 未完成 failed + webhook 补发）
- [ ] 上述验证命令全绿；页面、CLI、MCP 行为零变化（`compatibility.py` 通过）

---

## 后续展望（调研结论，本计划不实施）

- **远程 worker 节点（多机）**：新 `acemusic worker` 命令——节点向网关领取任务租约（claim with lease + 心跳），本机执行（sd-cli / vLLM / audio.cpp 照旧，`card.rs` 仲裁留在节点本地），完成后上传产物、释放租约；租约超时未心跳 → 任务回队重派。
- **更简单的多 GPU 替代**：每块 GPU 跑一个独立的 `acemusic serve`（实例天然自包含：锁、存储、仲裁都在实例内），前面放薄路由按 kind/model 分发。不新造协议，代价是没有统一队列与公平性；多卡单机/少机场景优先选这个。
- **`film` kind**（音乐视频成片）：适配 `stage.rs` 无头浏览器渲染；任务时间长，webhook 必须。
- **按 token 的配额与用量记账**、**产物保留策略**（仿 `archive.rs`）。
- **`project_make` 迁移到统一任务存储**（可选，统一"编辑器内生成"与"对外生成"的队列）。
- **严格不打断增强**：若将来要求"页面歌曲也不能打断 API 任务"，给 `pictures::Task` 加 `protected` 开关 + dispatch 门（见风险 1）。