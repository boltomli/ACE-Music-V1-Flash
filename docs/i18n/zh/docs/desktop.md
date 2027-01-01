<a id="desktop-client-and-python-environment"></a>

# 桌面客户端和 Python 环境

[English](../../../desktop.md) · 简体中文 · [日本語](../../ja/docs/desktop.md) · [한국어](../../ko/docs/desktop.md)

ACE Music 的桌面客户端、CLI、服务和推理代码都在同一个仓库中。Tauri 2 客户端打开本地 Rust 服务提供的现有网页。桌面端、浏览器和 CLI 共用网页、HTTP API、队列、歌曲状态和模型参数。

本页介绍安装、Python 环境和客户端构建。应用的使用方法见[应用指南](APP.md)。

<a id="first-launch"></a>

## 首次启动

安装适用于你所用平台的原生桌面应用或 CLI。桌面端会先检查本地是否已有服务在运行。如果有，就直接连接，无需安装环境或再加载一套模型。

首次启动时，桌面端会先显示设置步骤，再开始其他操作：

1. **这台电脑**：显示显卡、显存和系统内存，检测过程无需 Python。
2. **运行方式**：显示为这块显卡选择的配置，包括语言模型精度、流式或分阶段生成，以及节省显存的开关。如果配置尚未在相同显存容量的显卡上运行过，会显示提示。在 Apple 芯片上，只需选择流式或分阶段。点击“自己选择”可展开选项；修改后的选项会保存为自定义配置，点击“恢复推荐配置”可取消自定义。
3. **模型文件**：选择存放 `lm`（或 `lm-int8`、`lm-int4`、`lm-fp8`、`lm-mxfp8`）、`dit` 和 `decoder` 的文件夹；Apple 芯片上则是 `lm-mlx-4bit`（或 `lm`）、`drafter`、`dit` 和 `decoder`。页面会显示找到的模型；如果所选精度的模型未安装，还会说明将改为加载哪个版本。同一步骤中的**下载模型**会从[响应最好的下载源](INSTALL.md#download-sources)下载所选配置需要加载的模型，存入该文件夹；未选择文件夹时会使用默认文件夹。已知大小时会显示下载量，下载可停止，并能从停止处继续。私有仓库需要访问令牌，令牌仅用于本次下载，不会保存。

首次设置可以同时安装多个模型。ACE-Step 1.5 默认使用 4B 语言模型、4B XL SFT DiT 和官方 VAE，可选社区版 ScragVAE。SheetSage2 + MERT 用于将参考歌曲转成乐谱。每张卡片下方都有权重许可链接。

如果 macOS 上的下载一直停在 0%，可检查当前网络的「代理」设置。从访达打开应用通常不会继承终端代理变量。此时下载模型会读取系统为相应协议启用的代理。访问 Hugging Face 时，请检查「安全网页代理（HTTPS）」后重试。本地服务仍使用直连。

如果模型放在「下载」「文稿」或「桌面」里，macOS 会询问一次是否允许 ACE Music 访问这个文件夹，更新后会再问一次。服务会等待回答，几秒后加载界面会提示这一点。请点「允许」，或在「系统设置 → 隐私与安全性 → 文件与文件夹」中打开这个文件夹。

「模型文件」只有一页：最上面是推荐的原生模型，下面是统一的模型库，audio.cpp 模型和用来画[封面](APP.md#artwork)、生成[视频片段](APP.md#video-clips-made-by-a-model)的 [sd.cpp 模型](SDCPP.md)都在里面。可以按用途（歌曲生成、写词、语音合成、分轨、换声、画图、视频生成等）筛选，再按能力、语言、体积、许可、状态或是否已下载细分，也可以直接搜索；排序可选推荐、最热、最新或最小。热度是原始模型在 Hugging Face 的点赞数（或 GitHub star），列表下方注明数据日期。在卡片上选择具体版本，例如 Flash Q4 或 Q8。有些包需要先获得发布者的访问许可。标注「仅下载」的卡片可以把文件保存到本地，但不能在创作页中使用。

桌面应用自带模型目录，可以离线浏览。选择使用 audio.cpp 的模型时，安装向导会把固定版本的 audio.cpp 引擎加入下载计划，且只加一次；原生模型和仅下载的包不需要它。在装有显卡的 Windows 和 Linux 电脑上，还会一并安装一份供显卡使用的引擎（见[显卡](AUDIOCPP.md#graphics-cards)）。安装前会校验引擎的校验和；应用更新后，只要引擎版本不变，就会复用已安装的版本。可以在高级设置中切换已安装的兼容版本。

sd.cpp 图像模型是可选的，装法相同：设置会添加推荐版本的 stable-diffusion.cpp 引擎，校验引擎和每个模型文件，放进模型目录的 `sd.cpp/`；几个模型共用的文件只存一份。它们可以和任何音乐模型一起使用。如果这台电脑没有可用的引擎，设置会说明原因，并且不能勾选。其他引擎版本在应用的设置里安装和切换。

[写词的模型](APP.md#the-model-that-writes)也是可选的。设置会添加固定版本的 llama.cpp，校验引擎和每个文件，模型放在模型目录的 `llama.cpp/`。

连接[在线语言模型](APP.md#online-language-models)的 **pi** 也是可选的。它在模型库的**写词**一类里，选中才会下载。装好后在**设置 › AI 助手**里填 API Key；以后也可以在那里安装或移除 pi。

首次选择 audio.cpp 生成模型会取消默认勾选的 Flash。需要两者时可以重新勾选 Flash。更换筛选条件时，已勾选的模型会保留。在「启动模型」里指定先加载哪个。模型包和生成配置存放在模型目录的 `audio.cpp/` 下。

在创作页中，用编辑区上方的「歌曲」「语音」「音效」切换任务。可以先写草稿，再选模型。选择已安装的模型并确认重启服务，或打开安装向导添加模型。各任务共用曲库和播放器。音色、语速、语气和时长等选项取决于所选模型。

切换模型时，页面会保留描述、歌词和种子。通过命令行指定的模型无法在页面切换。

点击“开始”会将选项保存到 `settings.json`（`models`、`launch`、`onboarded`），并按这些选项启动服务；服务应用选项的方式见[服务指南](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu)。以后启动时会直接进入服务。第四步**启动**会显示环境准备和服务启动的耗时与日志。

之后，无论使用桌面端还是浏览器，都可以从音乐页面顶部的**设置**修改这些选项：模型运行方式、模型文件夹和音频文件夹会一并保存，服务随后按新设置重启。应用菜单中的**设置…** 可重新打开设置步骤；应用选项时会停止正在运行的服务，再按新选项启动。设置步骤和应用菜单默认跟随系统语言；在设置步骤右上角的语言菜单里切换，两者会一起改变，并记住你的选择。音乐页面会以这里选的语言打开；页面自己的语言菜单只改变页面。

需要启动本地服务时，原生程序会准备 Python 运行环境：

1. 在 PATH 或 `~/.local/bin` 中查找 uv 0.13.12 或更新版本。
2. 如果没有兼容的 uv，就使用 Astral 安装程序为应用单独安装 uv 0.13.12。这不会修改 shell 配置文件、PATH 或已有的 uv 安装。
3. 使用 uv 安装由其管理的 Python 3.13，并按 `uv.lock` 安装对应平台的依赖。
4. 验证软件包能否导入，将环境标记为就绪，然后启动服务。

首次准备环境时会下载 Python 和依赖。后续启动会复用已验证的环境。如果准备失败，会显示底层命令的输出，并允许重试。两个客户端同时准备同一运行环境时，会共用一个安装锁。

如果安装已完成，但 `ready` 标记未保存，程序会先检查已有的解释器：执行器及其核心依赖能否导入，后端软件包是否已安装。可用的环境会被标记为就绪并直接复用，无需运行 uv；不完整的环境则会通过正常安装流程修复。

第 3 步安装的是 NVIDIA CUDA 依赖集，只有配备 AMD 显卡的 Linux 电脑例外：程序会在这类电脑上安装 CPython 3.14 和 [INSTALL.md](INSTALL.md) 中指定的 ROCm 版 vLLM（会一并安装对应的 ROCm PyTorch 和 AITER），再以 `--inexact` 安装锁定的软件包，避免 CUDA 构建版本替换它们。系统无需安装 ROCm；语言模型工作进程会让 AITER 使用 PyTorch wheel 内的 ROCm SDK。在 Windows 上，检测到 AMD Radeon 时仍会在下载任何内容之前停止：vLLM 没有 Windows 构建版本，Windows 的锁定依赖解析结果中也既不包含 ROCm PyTorch，又不包含 Python 3.14。请手动准备一次该环境（[在 Windows 上使用 AMD GPU](INSTALL.md#amd-gpu-on-windows)），再将 `ACEMUSIC_PYTHON` 设为该环境的解释器，两个客户端就会完全跳过环境准备并使用它：`service start` 会将此变量传给模型进程，从设置了该变量的 shell 启动桌面程序时，也会继承相同的选择。此时 `acemusic setup` 本身仍会提示拒绝安装，因为它只负责准备托管环境。

在使用 AMD GPU 的 Linux 上，如果没有 C 编译器能够编译包含 `<stdlib.h>` 的 C 文件，程序也会在下载之前停止：语言模型的计算内核是 Triton 内核，首次运行某个内核时，Triton 会用 `CC`、gcc 或 clang 编译一个小型 C 启动器。`sudo apt install gcc`（Ubuntu、Debian）会同时安装编译器和 C 标准库头文件。

桌面端会持续显示环境准备过程的输出，直到服务可用，再打开正常的音乐页面。该页面显示模型加载、预热和目录设置。环境准备不会下载模型权重；模型权重由设置步骤和 `acemusic download` 下载。仍需安装 GPU 驱动，并具备足够的内存和受支持的操作系统。

| 自动准备环境 | 依赖 |
| --- | --- |
| 搭载 Apple 芯片的 macOS | MLX 可选依赖组 |
| 配备 NVIDIA GPU 的 Windows x64 | vLLM 可选依赖组，Windows Python 3.13/CUDA 13 软件包源 |
| 配备 NVIDIA GPU 的 Linux x64 | PyTorch 和 vLLM 可选依赖组 |
| 配备 AMD GPU 的 Linux x64 | CPython 3.14、ROCm vLLM wheel（含对应的 ROCm PyTorch），再以 `--inexact` 安装锁定的软件包；语言模型使用 `--lm-backend vllm` 运行 |
| 配备 AMD GPU 的 Windows x64 | 按设计拒绝自动安装：准备 ROCm 环境并设置 `ACEMUSIC_PYTHON`（[在 Windows 上使用 AMD GPU](INSTALL.md#amd-gpu-on-windows)）；语言模型随后使用 `--lm-backend nanovllm` 运行 |

如需在 Windows 上使用 ROCm、混合使用 MLX/PyTorch，或使用 C++，请按[后端指南](../acemusic/backend/README.md)操作，并显式设置 `ACEMUSIC_PYTHON`。自动准备环境会保留现有的依赖版本和默认后端选择，不会转换权重或选择新模型。可选的 MIDI/MusicXML 转换器和 SheetSage2 仍需按各自文档安装。

<a id="terminal-use"></a>

## 在终端中使用

桌面安装包包含 `acemusic` 可执行文件，与桌面程序放在同一目录。你也可以通过 `install.sh` 或 `install.ps1` 单独安装它。桌面安装不会修改 shell 的 PATH；你可以用完整路径调用随附的可执行文件，将其目录加入 PATH，或安装独立的 CLI 压缩包。

```sh
acemusic setup                         # prepare dependencies; no models are loaded
acemusic setup --json                  # {"ready": true, "python": "..."}
acemusic service start --models /path/to/models
acemusic run "Warm jazz piano" -o piano.flac
acemusic service stop
```

`src/tools/setup_runtime.sh` 和 `src/tools/setup_runtime.ps1` 调用的也是同一条环境准备命令。如果可执行文件不在 PATH 中，请设置 `ACEMUSIC_BIN`。`ps`、内置示例、停止服务以及连接已运行的服务，都不会触发环境准备。

GUI 和 CLI 共用一个服务，默认端口为 23765。如果该端口被其他程序占用，就依次选用下一个空闲端口，最高到 23784。服务会将地址写入与 `settings.json` 同目录的 `service.json`，两个客户端都通过该地址找到服务。`ACEMUSIC_HOST` 可指定其他服务地址；桌面端只接受回环地址的 HTTP 源。CLI 连接远程服务的行为保持不变。无论由哪个客户端启动，服务都会在请求之间保留已加载的模型；生成每首歌时，无需重新安装依赖或重新加载已就绪的模型。

<a id="desktop-controls"></a>

## 桌面端操作

- 关闭或最小化窗口后，由桌宠或迷你播放器代替，在“设置 → 通用”中选择（保存在 `settings.json` 的 `minimized` 中：`pet`、`player` 或 `none`）。客户端和服务继续运行。在设置向导页面关闭窗口时，客户端会退出；如果服务由它启动，也会一起停止。
- 如果正在运行的服务来自另一个版本（例如更新前留下的），客户端会询问是否用当前版本重新启动它，否则窗口显示的是旧版本的页面。选择**继续使用**则保留正在运行的服务。用 `ACEMUSIC_HOST` 指定了地址时不会询问。
- 菜单栏或托盘中始终有图标，菜单包含**打开 ACE Music**、**设置…**、**桌宠**、**迷你播放器**、**检查更新…** 和 **完全退出**。在 Windows 和 Linux 上，点击图标会显示窗口。
- 小窗口是服务的一个页面（`/mini.html`），没有原生权限。它通过打开 `/__desktop/` 下的地址向客户端提出请求，并与播放歌曲的音乐页面通信。桌宠画在 `src/web/pets.js` 中，闪光概率（`SHINY_ONE_IN`）和各种外观的概率（`LOOKS`）也在那里设定；可抽取的次数（`PET_DRAWS`）在 `settings.rs` 中。
- **关闭客户端（保持服务运行）** 会关闭应用，独立运行的服务仍可供 CLI 或浏览器使用。
- **完全退出**（图标菜单、应用菜单、右键点击小窗口、“设置 → 通用”）会结束客户端、服务和模型。正在生成歌曲时会先询问。服务没有响应时，等待一段时间后会强制结束。
- **重新连接服务**会返回设置界面，重新连接或启动服务。
- 下载音频和乐谱时会使用系统原生的“另存为”对话框。**显示上次保存的文件**可在文件管理器中显示最近一次下载完成的文件。下载失败时会保留已有文件。
- 外部网页链接会在系统浏览器中打开。服务提供的音乐页面不会获得任何原生环境设置权限。

<a id="updates"></a>

## 更新

客户端启动几秒后会检查是否有新版本，一直开着时每天再检查一次；也可以随时手动检查：应用菜单和托盘菜单里的**检查更新…**，或音乐页面“设置 → 更新”中的**立即检查**。它读取最新 GitHub Release 中的 `latest.json`。有新版本时会弹出对话框，提供**安装并重启**、**跳过这个版本**和**以后再说**。安装时会下载本平台的安装包，用 `tauri.conf.json` 中的公钥校验签名，停止由这个客户端启动的服务（别处启动的服务继续运行），然后安装并打开新版本；新版本会像其他升级一样准备自己的 Python 环境。

- **启动时检查新版本**（设置 → 更新，`settings.json` 中的 `check_updates`）可以关闭启动时的检查；菜单项仍然可用。
- **自动下载更新**（桌面客户端的设置 → 更新，`auto_download_updates`，默认关闭）：自动检查发现新版本时，在后台下载并校验签名，然后提供**立即重启并安装**和**退出时安装**。安装会停止服务，所以有歌曲正在生成或排队时，对话框会说明这一点；留到以后的版本会在客户端退出时安装。选择保持本应用启动的服务运行时，本次退出会跳过安装，下次检查更新时再处理。
- 跳过的版本（`skipped_update`）启动时不再提示；从菜单手动检查时仍会提示。
- 请求只是对清单的匿名 GET，不发送这台电脑的任何信息。
- 在浏览器中，音乐页面在服务每次启动后询问一次（`/api/update`），并链接到 Release 页面。终端里的 `acemusic update` 做同样的检查并打印安装命令；命令行不会替换自己。
- Linux 上 AppImage 可以自行更新；`.deb` 和 `.rpm` 通过系统包管理工具更新，需要管理员密码。

<a id="test-an-update-locally"></a>

### 在本机测试更新

用签名私钥构建较新的客户端（在 `tauri.conf.json`、桌面端 `Cargo.toml` 和 `src/crates/acemusic/Cargo.toml` 中使用更高的 `version`），在本地提供它的安装包和清单，再让较旧的调试版客户端读取该清单：

```sh
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/acemusic-updater.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=""
python src/tools/build_desktop.py --bundles app,dmg           # the newer version
mkdir -p /tmp/update && cp src/desktop/src-tauri/target/release/bundle/*/*.sig /tmp/update/
cp src/desktop/src-tauri/target/release/bundle/macos/*.app.tar.gz /tmp/update/
python src/tools/write_update_manifest.py --packages /tmp/update --tag v0.2.0 --repository local/test
# write_update_manifest.py points at GitHub; point the URLs at the local server instead:
sed -i '' 's#https://github.com/local/test/releases/download/v0.2.0/#http://127.0.0.1:8765/#' /tmp/update/latest.json
(cd /tmp/update && for f in *.app.tar.gz; do mv "$f" "${f// /.}"; done; python3 -m http.server 8765) &
# The older client, as a debug .app bundle (built before raising the version):
#   python src/tools/build_desktop.py --debug --bundles app
ACEMUSIC_UPDATE_URL=http://127.0.0.1:8765/latest.json \
  "src/desktop/src-tauri/target/debug/bundle/macos/ACE Music.app/Contents/MacOS/acemusic-desktop"
```

调试版接受 `http://` 清单；正式版要求 HTTPS。

<a id="environment-locations-and-upgrades"></a>

## 环境位置与升级

| 平台 | 运行环境根目录 |
| --- | --- |
| macOS | `~/Library/Application Support/acemusic/runtime` |
| Windows | `%LOCALAPPDATA%/acemusic/runtime` |
| Linux | `$XDG_DATA_HOME/acemusic/runtime`，默认为 `~/.local/share/acemusic/runtime` |

也可以在安装向导里选择别的文件夹，两个客户端都会使用它（`settings.json` 里的 `runtime`）。`ACEMUSIC_RUNTIME_DIR` 优先于前两者。`ACEMUSIC_UV` 可显式指定已有的 uv 可执行文件；指定的版本不兼容时会报错。

每个原生构建都嵌入与其对应的 Python 源代码和锁定文件，并用这些内容的哈希值命名环境目录。升级客户端时会准备新环境，现有模型进程使用的软件包保持不变。旧环境会保留在磁盘上；停止使用这些环境的服务后，开发者可以删除不再使用的版本目录。歌曲、模型和服务设置仍保留在原有位置。

开发者可以用 `ACEMUSIC_PYTHON` 显式覆盖托管环境的自动准备流程。未设置时，已验证的托管环境优先于 shell 中激活的其他环境。对于将 Python 放在原生可执行文件旁的早期安装，以及使用 `.venv` 或已激活环境的源码工作副本，仍保留原有的解释器查找方式。

<a id="build-from-source"></a>

## 从源码构建

安装 Python 包不需要 Rust 工具链，也不会安装 CLI。进行 Python 开发时，请使用现有的对应平台可选依赖组，例如：

```sh
uv sync --locked --extra mlx
cargo build --locked
ACEMUSIC_PYTHON="$PWD/.venv/bin/python" ./target/debug/acemusic serve
```

桌面端开发者还需要安装 [Tauri 前置要求](https://v2.tauri.app/start/prerequisites/)中列出的平台依赖。无需进行 Node 前端构建：音乐页面和小型安装界面均使用普通的 HTML/CSS/JavaScript。

```sh
cargo install tauri-cli --version '^2' --locked
python src/tools/build_desktop.py --debug --no-bundle   # compile a local development build
python src/tools/build_desktop.py                     # build native installers
# Local Apple silicon trial with an offline catalog and a separate engine.
python src/tools/build_desktop.py --bundles app,dmg --audiocpp-local \
  --audiocpp-dir "$HOME/.local/share/acemusic/audiocpp/b677fc9b7517"
```

首次安装前，请保留 `src/desktop/src-tauri/target/aarch64-apple-darwin/engine/` 下生成的 `audio-metal-arm64-*.gz`：本机试用包会读取构建机上的这个文件。如需更小的本地镜像，可以对临时签名（ad hoc）的 DMG 运行 `hdiutil convert -format ULMO -tasks 2 -o trial.dmg "$DMG"`，使用前请验证生成的镜像。

对外分发时，把 `--audiocpp-local` 换成 `--audiocpp-url "$HTTPS_RELEASE_DIRECTORY"`，并在分发应用之前，把生成的 gzip 文件按原文件名原样发布到该地址。在 Windows 和 Linux 上，再用 `--audiocpp-graphics-dir` 指定用 Vulkan 编译的引擎；`install.py --vulkan-output` 可以把它和 CPU 引擎一起编译出来。已签名的应用中记录了该地址，以及解压后可执行文件的大小和 SHA-256。下载引擎时不会使用模型仓库令牌。请单独构建和签名引擎，并为旧版应用保留旧文件。

脚本会构建 `acemusic`，将对应目标平台的 Tauri sidecar 辅助程序放入待打包位置，再从同一份源码工作副本构建桌面应用。`--target` 用于选择 Rust 目标平台。安装包应在其目标操作系统上构建；macOS 构建成功不能验证 Windows 或 Linux 构建。桌面端有独立的 Cargo 工作区、锁定文件和目标目录，可防止 Tauri sidecar 的准备过程覆盖独立 CLI 的构建产物。在仓库根目录运行 `cargo build --locked` 只会构建 CLI，无需桌面端或 WebView 依赖。

本地 Windows 构建包含 WebView2 离线安装程序。macOS 使用系统 WebView；Linux 需要相应的 WebKitGTK 运行环境。公开发布前，仍需完成平台签名、公证和干净系统测试。参见 [Tauri 分发](https://v2.tauri.app/distribute/)。

Python 依赖变更后，请运行 `uv lock` 并提交 `uv.lock`。Windows 的依赖解析仅限于 Python 3.13 x64，因为其 vLLM wheel 支持这一目标。该锁定文件面向 NVIDIA，既不包含 ROCm PyTorch，也不包含 Windows ROCm wheel 所需的 CPython 3.14 构建版本。因此 AMD GPU 不在托管环境的支持范围内，需要通过 `ACEMUSIC_PYTHON` 指定环境，无需另建锁定文件。调整 Windows AMD 的运行方案（更换 ROCm PyTorch 或 Python 版本）时，应修改手动准备的环境，`pyproject.toml` 无需改动。

<a id="download-a-ci-build"></a>

## 下载 CI 构建产物

在 **Actions → Desktop and CLI packages → Run workflow** 中选择分支、平台和产品。每个下载项只包含一个平台上的一种产品。

| 下载项 | 内容 |
| --- | --- |
| `desktop-<target>` | macOS DMG、Windows NSIS 安装 EXE 或 Linux DEB |
| `cli-<target>` | 原生 CLI 压缩包及配套的 SHA-256 文件，供 `install.sh` 或 `install.ps1` 使用 |
| `cli-installer-<target>` | 如果压缩包构建器生成了适用于 macOS 或 Linux 的单文件 shell 安装程序，它会作为独立下载项提供。运行脚本前，请先解压 Actions ZIP 文件。 |

Windows 试用安装包会在系统需要时下载 WebView2。如果目标电脑无法进行该下载，请勾选 **Include the offline WebView2 installer**。对应的桌面端构建产物名称以 `-offline-webview` 结尾。**Full formats** 还会在相应平台上生成单独的 MSI、RPM 和 AppImage 下载项。`v*` 标签会为全部三个平台构建并执行检查，采用完整格式并包含离线 WebView2。工作流会上传供审查的构建产物；发布单独进行。

<a id="signed-installers"></a>

### 已签名的安装包

运行工作流的仓库配置了签名所需的 secrets 时，会对桌面安装包签名；没有配置时，同一工作流会构建未签名的安装包。

| 平台 | 仓库设置 |
| --- | --- |
| macOS 签名 | secrets：`APPLE_CERTIFICATE`（base64 编码的 `.p12` 格式 Developer ID Application 证书）、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY` |
| macOS 公证 | secrets：App Store Connect API 密钥的 `APPLE_API_ISSUER`、`APPLE_API_KEY` 和 `APPLE_API_PRIVATE_KEY`（`.p8` 文件的内容），或 `APPLE_ID`、`APPLE_PASSWORD`（App 专用密码）和 `APPLE_TEAM_ID` |
| Windows 签名 | 变量 `WINDOWS_SIGN_COMMAND`，即对 `%1` 所指文件签名的命令，以及该命令使用的 secrets：`AZURE_CLIENT_ID`、`AZURE_CLIENT_SECRET`、`AZURE_TENANT_ID` |
| 更新签名 | secret `TAURI_SIGNING_PRIVATE_KEY`（私钥，对应的公钥是 `tauri.conf.json` 中的 `plugins.updater.pubkey`）；私钥设有密码时还需要 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。没有它，发布中就没有 `latest.json`，客户端也不会收到这个版本的更新提示 |

Tauri 会对应用、随附的 `acemusic` sidecar 和安装包签名，并附加公证票据。用 `spctl -a -vv -t install` 检查下载的 DMG，用 `codesign --verify --deep --strict` 检查其中的应用；用 `Get-AuthenticodeSignature` 检查 Windows 安装包。

PR 和推送到 main 的提交会针对变更的组件执行检查。仅修改启动器时，会在 Linux 上检查桌面端集成。修改 CLI 或其嵌入的 Python 和网页资源时，会在全部三个平台上检查两个原生客户端。修改安装脚本时，会使用测试夹具验证压缩包安装流程。修改桌面端打包相关内容时，还会构建试用安装包。**plan** 作业会列出选中的任务。每个平台都会缓存 Rust 依赖；只有构建输入、编译器、运行器镜像、目标平台和构建配置均匹配时，才会复用独立的 CLI。

<a id="checks-before-distribution"></a>

## 分发前检查

运行仓库现有的 Rust、Python 和 HTTP 兼容性测试。运行环境测试使用模拟的 uv 和隔离的临时目录，无需下载依赖或启动模型。桌面端 Rust 测试不会打开窗口。

还应在干净且受支持的系统上验证每个实际安装包：有 uv 和无 uv 时的首次环境准备、失败后重试、模型选择与预热、浏览器/桌面端/CLI 共用服务、流式音频、乐谱/音频导出、关闭，以及升级后保留已有歌曲。GitHub 桌面端工作流会生成构建产物；这些产物并不代表已通过 GPU 或模型验收测试。

<a id="publish-a-version"></a>

### 发布版本

在 `src/crates/acemusic/Cargo.toml`、`src/desktop/src-tauri/Cargo.toml` 和 `src/desktop/src-tauri/tauri.conf.json` 中设置相同的版本号（桌面端测试会检查三者是否一致；标签与 `tauri.conf.json` 不同时，发布作业会拒绝执行），然后在准备发布的提交上创建并推送版本标签，例如 `v0.1.0`。配置了更新签名密钥时，发布中还会包含 `latest.json` 及其列出的文件，0.1.1 起的所有客户端都会提示更新到该版本。发布作业还会为每个安装包另存一份文件名不带版本号的副本（`ACE-Music-macOS-arm64.dmg`、`ACE-Music-Windows-x64-setup.exe`、`ACE-Music-Linux-x86_64.AppImage` 等），因此 `releases/latest/download/<name>` 始终指向最新版本。标签工作流会构建桌面安装包、CLI 压缩包和 C++ 后端压缩包，再创建一个 GitHub Release，包含这些文件、校验和以及两个安装脚本。工作流会在接收该标签的仓库中运行。分享单行安装命令前，请先检查 Release 附件。
