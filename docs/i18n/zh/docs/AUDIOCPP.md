<a id="optional-audiocpp-backend"></a>

# 可选的 audio.cpp 后端

[English](../../../AUDIOCPP.md) · 简体中文 · [日本語](../../ja/docs/AUDIOCPP.md) · [한국어](../../ko/docs/AUDIOCPP.md)

应用默认沿用推荐的自动选择。接入 [audio.cpp](https://github.com/0xShug0/audio.cpp) 后，创作区按任务列出已安装模型。服务空闲时选择模型，确认重启，界面会随模型变化。一次只加载一个模型。

| 任务 | 示例 | 界面 |
| --- | --- | --- |
| 音乐 | Flash Q4 | 描述、模型支持的歌词、采样及流式选项 |
| 语音合成 | Supertonic 3 | 朗读文本、音色、语速、推理步数 |
| 音效 | MOSS-SoundEffect v2 | 声音描述、排除的声音、步数、引导强度、长度 |

三类任务分别保存草稿，共用曲库和导出功能。音频统一为 48 kHz 双声道。翻唱、LoRA、乐谱编辑、从切点重新生成等功能请切回相应的原生模型。转写和声音克隆需要不同输入，本次接入不含这些流程。[分轨分离](#stem-separation)与所选模型并行运行。

<a id="desktop-setup"></a>

## 桌面安装

Apple 芯片 Mac 默认提供 Metal 引擎，Windows 和 Linux 提供通用 CPU 引擎，另有一份供[显卡](#graphics-cards)使用的引擎。应用按安装包内的 SHA-256 校验引擎。引擎与权重各有许可。 [模型包与许可](../../../catalog/models.md)

按[模型指南](MODELS.md#install-and-switch)从卡片安装。已知大小的文件会显示合计容量，其余文件在点击下载后查询。查询失败时，检查 Hugging Face 访问权限，再点击「重试」。需要自行编译引擎时，再看下面的源码安装步骤。

<a id="graphics-cards"></a>

## 显卡

在 Windows 和 Linux 上，桌面应用会自动用显卡运行 audio.cpp 模型，NVIDIA、AMD、Intel 显卡都可以，自带显存需达到 3 GB。安装向导会在 CPU 引擎旁边再装一份供显卡使用的引擎，约 50 MB。它使用 Vulkan，普通显卡驱动就自带。已经装有 CPU 引擎的应用，更新后会在后台下载这一份。

引擎在显卡上崩溃时，应用会先关掉驱动的矩阵扩展再试一次，仍不行就改用处理器，直到下次启动。空闲显存不够的任务也会改在处理器上运行。语音模型，以及只有处理器内置显卡的电脑，使用 CPU 引擎。

模型配置不用改：`"backend": "cpu"` 指的就是应用自带的引擎。想让某个模型一直用处理器，在它的配置里加上 `"graphics": false`。每个模型第一次运行会慢一些，因为驱动要先准备一次程序。

| 模型 | 任务 | 处理器 | 显卡，第一次 | 显卡，之后 | 显存 |
| --- | --- | --- | --- | --- | --- |
| HTDemucs | 歌曲 60 秒 | 77.8 s | 11.6 s | 4.3 s | 0.5 GB |
| MOSS-SoundEffect | 5 秒音效 | 超过 30 分钟 | 28.9 s | 17.0 s | 5.2 GB |

2026-12-29 在 Linux 上测得，NVIDIA H100（驱动 580.196），处理器为 Xeon Platinum 8468 的 4 个线程。AMD 和 Intel 显卡，以及 Windows 上的任何显卡，都还没有测过。30 分钟内没有完成的模型会被停止，并给出说明。

<a id="install-from-the-project-checkout"></a>

## 从项目源码安装

准备 Python 3.11 或以上版本、Git、CMake 3.20 或以上版本、Ninja 和适配显卡的 C++ 编译环境。在项目根目录执行以下命令，把 `--models` 改为设置里显示的模型目录。NVIDIA 用户请安装 CUDA 开发工具并将 `metal` 改成 `cuda`。按需保留 `--add`，下载前请确认模型许可和[文件大小](../../../../src/tools/audiocpp/catalog.json)。

~~~sh
python3 src/tools/audiocpp/install.py --backend metal --models "$HOME/Downloads/ace_music_weights" --add flash-q4 --add supertonic --add moss-sfx
~~~

工具会编译[固定提交](https://github.com/0xShug0/audio.cpp/commit/b677fc9b75177cc4cafb23a0912c0668f74039ee)，校验模型的 SHA-256，并保留已修改的配置。Flash 还有 `flash-q8` 和 `flash-f16`，Supertonic 的预设使用 CPU。固定版带有 [Flash 时长补丁](../../../../src/tools/audiocpp/natural-duration.patch)，留空时长时，由模型自行规划并生成到结束标记。不支持这个功能的版本需要手动填写 Flash 时长。其它模型使用各自的默认值。另一个[任务进度补丁](../../../../src/tools/audiocpp/task-progress.patch)让分轨工作室能显示分离、识别和换声模型已完成多少块、窗口或片段；没有这个补丁的版本只显示已用时间，不显示百分比。

<a id="update-or-roll-back"></a>

## 更新或回退

将 `COMMIT` 设为你信任的上游完整 40 位提交号。编译会运行第三方代码。应用不会自动下载或更新这个后端。

~~~sh
python3 src/tools/audiocpp/install.py --backend metal --revision "$COMMIT"
~~~

各版本并排安装在 `~/.local/share/acemusic/audiocpp/<first 12 characters>`，目录名为提交号的前 12 位。打开设置，展开 **高级 · 推理后端**，选择 **audio.cpp**，再展开 **audio.cpp 版本**。选好版本和模型，保存并重启服务。回退时选 `d6a633d1fdc0`。同一提交有不同编译配置时，使用 `--build-id` 另取名称。自选版本需要支持对应模型和设备、`/v1/models?include_params=true` 以及生成接口。显示的参数会跟随版本能力变化。

<a id="add-a-compatible-model"></a>

## 添加兼容模型

新建 `MODELS/audio.cpp/<id>.json`（`MODELS` 为模型目录），ID 使用 1 至 64 个英文字母、数字、短横线或下划线。模型可以是 GGUF 文件或目录，路径支持绝对路径或相对于配置文件的路径。编译时可以用 `--families` 指定上游模型家族，多个名称用英文逗号分隔。

~~~json
{
  "family": "moss_soundeffect",
  "kind": "sfx",
  "backend": "metal",
  "path": "moss-soundeffect-v2-q8_0.gguf"
}
~~~

`kind` 填 `music`、`tts`、`sfx`、`sep`（[分轨分离](#stem-separation)），或 `midi`、`svc`、`svs`、`asr`（[工作室工具](#studio-tools)），`mode` 填 `offline`（默认）或 `streaming`。同一模型支持多种任务时，为每种任务建一份配置。只接入符合生成接口的文本输入模型。界面开放经过校验的参数，新模型有特殊输入时需要单独适配。

<a id="stem-separation"></a>

## 分轨分离

分离模型把曲库中的歌曲（生成的或上传的）拆成分轨。它不会替换生成模型：服务为每首歌单独启动一个使用分离配置的 audio.cpp 服务器，按模型的输入采样率发送歌曲，取回分轨后即停止。分轨以约 200 kbit/s 的 48 kHz 立体声 Opus 随歌曲保存；下载时会把分轨转换为歌曲的下载格式。可在网页的[分轨工作室](APP.md#the-studio)中打开，也可以使用 `acemusic separate SONG -o DIR`。

| `--add` | 家族 | 分轨 | 下载量 | 许可 |
| --- | --- | --- | --- | --- |
| `htdemucs` | `htdemucs` | 鼓、贝斯、其他、人声 | 62 MB | MIT |
| `htdemucs-6s` | `htdemucs_6stems` | 以上四条，加吉他、钢琴 | 42 MB | MIT |
| `bs-roformer-sw` | `bs_roformer` | 贝斯、鼓、其他、人声、吉他、钢琴 | 188 MB | 不明：检查点发布者未说明 |
| `bs-roformer` | `bs_roformer` | 人声和伴奏 | 173 MB | GGUF 仓库标注为 Apache-2.0；来源未说明 |
| `mel-roformer` | `mel_band_roformer` | 由检查点决定 | 252 MB | MIT |
| `dbs` | `dbs` | 音乐、音效、语音，单声道（用于影视音轨） | 19 MB | Apache-2.0 |
| `deformer` | `deformer` | 12 轨：人声、鼓、贝斯、原声吉他、电吉他、钢琴、键盘、弦乐、管乐、西塔琴、有音高打击乐、音效 | 610 MB | CC-BY-NC-4.0（非商用） |
| `deformer-s` | `deformer` | 同样的 12 轨，较小的模型 | 184 MB | CC-BY-NC-4.0（非商用） |

网页和命令行在选择模型的地方都会显示其许可。用一首 172 秒的歌曲和固定版本实测，每次只运行一个模型；时间只计分离本身，内存是模型进程的峰值（Mac 上为常驻内存，H100 上为显存）：

| 模型 | Apple M5 Max，Metal | NVIDIA H100 80 GB，CUDA 13.1 |
| --- | --- | --- |
| `htdemucs` | 7.8 秒，2.0 GB | 7.5 秒，1.2 GB |
| `htdemucs-6s` | 12.7 秒，2.7 GB | 9.6 秒，1.2 GB |
| `bs-roformer-sw` | 34.7 秒，4.0 GB | 16.2 秒，2.0 GB |
| `bs-roformer` | 86.1 秒，1.0 GB | 21.7 秒，1.9 GB |
| `mel-roformer` | 19.0 秒，0.8 GB | 8.5 秒，1.8 GB |
| `dbs` | 52.6 秒，1.3 GB | 40.3 秒，1.3 GB |

在 Mac 上，一首 240 秒的歌曲用 HTDemucs 耗时 10.9 秒，用 BS-RoFormer-SW 耗时 51.4 秒。DeFormer 在 Mac 上慢得多：用构建 `b677fc9b7517` 分这首歌的 30 秒，DeFormer M（F32）耗时 228.5 秒，DeFormer S 耗时 94.2 秒，与 audio.cpp 自带的 DeFormer 测试在 Metal 上报告的速度相当（每个窗口 22.1 秒和 5.5 秒），因此用 M 分一首三分钟的歌约需 20 分钟。它的 12 条分轨相加与混音相比 SNR 为 23.8 dB。在 CUDA 和 ROCm 上，audio.cpp 推荐使用这里列出的 F32 包；BF16 包未经测试。DBS 用于分离单声道音轨：它的三条轨都是单声道，因此相加等于单声道混音（这首歌上 SNR 为 26.4 dB），但不等于立体声混音。

分离配置的 `kind` 为 `sep`，可选的 `sample_rate` 是模型读取的采样率（默认 44100）。任何支持 `sep` 任务的 audio.cpp 家族都可以这样接入，包括以后的新家族：创建配置后，它就会出现在分轨工作室的模型列表中。可选的 `license` 字符串会显示在模型旁边；未填写时，如果应用知道该家族的许可，就显示该许可。分离配置永远不会作为生成模型提供。

峰值会超过满刻度的分轨统一以同一个较低的电平保存，记为 `scale`；乘以 `1 / scale` 后，各分轨相加即还原歌曲。在这首 172 秒的歌曲上，编码前分轨之和与混音的 SNR 为 31.2 dB（HTDemucs）和 31.5 dB（BS-RoFormer-SW），差值是模型自身的残差。以 Opus 保存后，HTDemucs 的四条分轨相加与混音的 SNR 为 22.4 dB：Opus 保留的是听得到的内容，而不是精确的波形。其他立体声模型用同样的方法测得 20.5 到 22.1 dB。

用 `install.py` 构建的 CUDA 版本会针对本机的 GPU 编译。audio.cpp 构建的默认架构列表只包含 A100 和 H100 的 PTX，由驱动在程序启动时编译；比 CUDA 工具包更旧的驱动无法完成这一步：服务器会在第一次 GPU 运算时停止，报错 `the provided PTX was compiled with an unsupported toolchain`。要为其他 GPU 构建，请设置 `CUDAARCHS`。

<a id="studio-tools"></a>

## 工作室工具

分轨工作室还能在歌曲的轨上运行另外四类 audio.cpp 模型。和分离一样，每个模型都在只为一项任务启动的私有 audio.cpp 服务器中运行，不会替换生成模型，而且同一时间只运行一个这样的模型。

| `--add` | 家族 | 类型 | 下载量 | 许可 |
| --- | --- | --- | --- | --- |
| `rosvot` | `rosvot` | `midi`：人声所唱的音符 | 456 MB | Apache-2.0 (checkpoints), MIT (code) |
| `muscriptor` | `muscriptor` | `midi`：乐器和鼓 | 412 MB | CC-BY-NC-4.0 (non-commercial) |
| `dettato` | `dettato` | `midi`：乐器和鼓 | 75 MB | Apache-2.0 |
| `sheetsage2-cpp` | `sheetsage2` | `midi`：人声旋律和一条乐器声部 | 2708 MB | CC-BY-NC-4.0 (non-commercial) |
| `soulx-svc` | `soulx_singer` | `svc`：音色转换 | 1594 MB | Apache-2.0 |
| `seed-vc` | `seed_vc` | `svc`：音色转换 | 3121 MB | GPL-3.0 |
| `soulx-svs` | `soulx_singer` | `svs`：歌声合成 | 1174 MB | Apache-2.0 |
| `qwen3-asr` | `qwen3_asr` | `asr`：带字词时间的歌词 | 连同对齐模型 3.6 GB | Apache-2.0（Qwen3-ASR 和 Qwen3-ForcedAligner） |
| `qwen3-asr-small` | `qwen3_asr` | `asr`：带字词时间的歌词 | 连同对齐模型 2.3 GB | Apache-2.0（Qwen3-ASR 和 Qwen3-ForcedAligner） |

配置的 `kind` 为 `midi`、`svc`、`svs` 或 `asr`，可选 `sample_rate` 和 `license`；任何支持该任务的家族都会出现在分轨工作室的列表中。用法见[应用指南](APP.md#the-studio)。许可适用于模型生成的结果。歌声合成用 ROSVOT 识别音符，因此两个模型都需要安装；它还用 Python 包 pypinyin 读取中文歌词。桌面应用在下载 `soulx-svs` 时，或在第一次歌声合成时，会把 pypinyin 装进自己的环境；从源码运行时请安装 `acemusic[singing]`。

- **识别** 为每条轨写出一个 MIDI 文件。ROSVOT 一次最多读取约 160 秒，因此更长的轨会在安静处切成不超过 150 秒的片段，识别后再拼接。SheetSage2 返回的是带时间的音符而不是 MIDI 文件；这些音符会变成两个声部：人声旋律和乐器声部。
- **识别人声轨** 时只保留人声。模型如果识别出多种乐器（即使在人声分轨上，dettato 也会给出人声、鼓等多个声部），只留下人声声部；没有声部被标为人声时，留下音符最多的有音高声部；它在人声里听到的“鼓”其实是辅音。然后去掉演唱段落以外的音符：一个音符至少有一半落在以下位置时才保留：Silero VAD（MIT，随引擎构建一起提供）以阈值 0.15 判为有人声的地方，或该轨音量距其响亮电平不超过 20 dB 的地方。这个 VAD 是用语音训练的，按默认阈值会漏掉大量歌声（在一条人声上只保留了 ROSVOT 351 个音符中的 150 个）；电平判断能留住长音。没有 VAD 时，比响亮电平低 40 dB 以上的帧算作静音。在这首 172 秒的歌上，dettato 识别人声得到 4 个声部共 863 个音符，过滤后剩 592 个；ROSVOT 从 351 个变为 349 个。
- **歌词** 由 Qwen3-ASR 识别，它能听懂 30 种语言和多种汉语方言；字词的时间来自 Qwen3-ForcedAligner，它与识别模型下载到同一个包里（配置中的 `aligner`）。长音轨由 Silero VAD 在停顿处切开；字词按识别结果中的标点、超过 0.8 秒的停顿，或每 24 个中日韩文字、每 64 个其他文字分成一行。
- **音色转换** 取参考音色中最响的 30 秒。Seed-VC 只能在约 25 秒内保持节奏，因此它以 25 秒为窗口处理，窗口之间重叠 10 ms，并跳过静音的窗口；SoulX-Singer 一次转换整条轨。结果会调整到原人声的电平。
- **歌声合成** 用 ROSVOT 读取人声的音符和字的位置，把新歌词逐个乐句分配到这些音符上，再由 SoulX-Singer 以参考中一段 6 到 16 秒乐句的音色演唱。歌词为中文，外加 oh、yeah、la 等衬词。

通过服务用这首 172 秒的歌曲和构建 `d6a633d1fdc0` 实测，每次只运行一个模型，时间包含加载模型。内存是模型进程的峰值：Mac 上为常驻内存，H100 上为显存。

| 任务 | 模型 | 轨 | Apple M5 Max，Metal | NVIDIA H100 80 GB，CUDA |
| --- | --- | --- | --- | --- |
| 识别 | ROSVOT | 人声 | 38.8 秒，1.7 GB | 6.5 秒，3.6 GB |
| 识别 | MuScriptor small | 其他 | 12.7 秒，1.1 GB | 13.5 秒，1.2 GB |
| 识别 | MuScriptor medium | 其他 | 26.6 秒，2.4 GB | 27.7 秒，2.1 GB |
| 识别 | MuScriptor large | 其他 | 未运行 | 58.8 秒，6.7 GB |
| 识别 | dettato | 鼓 | 17.6 秒，4.1 GB | 8.7 秒，2.9 GB |
| 识别 | dettato | 整首歌 | 17.9 秒，4.2 GB | 7.4 秒，3.0 GB |
| 识别 | SheetSage2 | 整首歌 | 15.0 秒，5.4 GB | 12.0 秒，7.6 GB |
| 音色转换 | SoulX-Singer | 人声 | 171.5 秒，2.6 GB（60 秒片段） | 42.5 秒，4.4 GB |
| 音色转换 | Seed-VC | 人声 | 437 秒 | 106 秒，4.7 GB |
| 歌声合成 | ROSVOT 和 SoulX-Singer | 人声 | 130 到 169 秒，2.0 GB | 29 到 47 秒，2.6 到 3.6 GB |

在 Mac 上通过服务用构建 `b677fc9b7517` 实测：带人声过滤的 dettato 识别人声耗时 20.4 秒，ROSVOT 耗时 40.6 秒。用 Qwen3-ASR 1.7B 识别这首 172 秒歌曲的歌词耗时 11.6 秒；在一首 140 秒的中文歌上耗时 12.6 秒，与歌曲歌词相比字错误率为 4.6%；用 0.6B 模型耗时 6.2 秒，字错误率为 7.3%。

两台机器上，同一条轨得到的音符只相差几个：ROSVOT 为 387 和 388 个，dettato 在鼓轨上为 1487 和 1490 个，SheetSage2 在两台机器上都是 326 个旋律音符和 181 个乐器音符。转换和合成的人声与原人声等长，响度随时间的变化也跟随原人声（包络相关系数：转换为 0.91 到 0.94，合成为 0.79 到 0.83）；在原人声静音的地方，它们比自身演唱时的电平低 21 到 39 dB（换新歌词时为 21 dB，因为部分音节的位置会移动）。

<a id="cli-and-api"></a>

## 命令行和 API

~~~sh
acemusic serve --models "$HOME/Downloads/ace_music_weights" --audiocpp flash-q4
~~~

用 `--audiocpp-version ID` 指定版本。通过启动参数指定模型后，界面会锁定模型选择。也可将 `ACEMUSIC_AUDIOCPP_SERVER` 设为可信程序的绝对路径，优先使用外部版本。查询 `GET /api/info` 中的 `audio_kind`、`audiocpp_fields` 和支持的功能。若运行的是 `moss-sfx`，可向 `POST /api/sessions` 发送以下内容。

~~~json
{"caption":"Rain on a wooden roof","audiocpp_options":{"num_steps":100,"negative_prompt":"voices"}}
~~~

服务自行管理独立的推理进程。使用流式配置时，关闭边生成边播放后仍会分块接收数据。暂停会结束该推理进程。恢复时用原种子重新计算，验证已保存部分逐采样一致后再续写。如果版本或模型导致结果不同，请重新生成。
