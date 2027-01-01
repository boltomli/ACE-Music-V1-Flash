# Desktop client and Python environment

English · [简体中文](i18n/zh/docs/desktop.md) · [日本語](i18n/ja/docs/desktop.md) · [한국어](i18n/ko/docs/desktop.md)

ACE Music keeps its desktop client, CLI, service and inference code in one repository.
The Tauri 2 client opens the existing web page from the local Rust service. The page,
HTTP API, queue, song state and model parameters are shared with browser and CLI users.

This page is about installation, the Python environment and building the client. Using the app is described in [the app guide](APP.md).

## First launch

Install the native desktop application or CLI built for your platform. The desktop
checks for a running local service first. If one is available, it connects without
installing an environment or loading another set of models.

The first time, the desktop shows its setup steps before starting anything:

1. **This computer**: the graphics card, its memory and the system memory, found without Python.
2. **How the models will run**: the configuration chosen for the card (language-model precision, streamed or staged, the memory switches), with a note when it has not been run on a card of that size. On Apple silicon the only choice is streamed or staged. "Choose my own" opens the choices; a changed choice is saved as your own and "Back to the recommendation" drops it.
3. **Model files**: the folder that holds `lm` (or `lm-int8`, `lm-int4`, `lm-fp8`, `lm-mxfp8`), `dit` and `decoder`; on Apple silicon `lm-mlx-4bit` (or `lm`), `drafter`, `dit` and `decoder`. The page says what it found there and, when the chosen precision is not installed, which one will be loaded instead. **Download the models** on the same step fetches what the chosen configuration loads, from the [source that answers best](INSTALL.md#download-sources), into that folder (or a default one when none is chosen); it shows the size when known and lets you stop and resume. A private repository asks for an access token, which is used for the download and not saved.

Setup lets you install several models together. ACE-Step 1.5 defaults to the 4B LM, 4B XL SFT DiT and official VAE. ScragVAE is optional. SheetSage2 + MERT transcribes reference songs. Each card links to its weight license.

If a download stays at 0% on macOS, check the active network’s **Proxies** settings. A Finder launch normally has no shell proxy variables. In that case, model downloads use the enabled system proxy for the destination protocol. For Hugging Face, check **Secure Web Proxy (HTTPS)** and retry. Local service connections stay direct.

If the models are in **Downloads**, **Documents** or **Desktop**, macOS asks once whether ACE Music may open that folder, and again after an update. The service waits for the answer; after a few seconds the loading screen says so. Click **Allow**, or turn the folder on in **System Settings → Privacy & Security → Files and Folders**.

**Model files** is one page: the recommended native models at the top and one library below, with the audio.cpp models and the [sd.cpp models](SDCPP.md) that draw [artwork](APP.md#artwork) and make [video clips](APP.md#video-clips-made-by-a-model). Filter it by what a model is for (songs, lyric writing, speech, stems, voice change, artwork, video generation and more), then by ability, language, size, license, status or whether it is already downloaded, or search it. Sort by our picks, popularity, release date or size. Popularity is the original model's Hugging Face likes, or GitHub stars, as of the date shown under the list. Pick a variant on the card, such as Flash Q4 or Q8. Some packages require access from the publisher. Cards marked **Download only** can save files locally but cannot start a session in the composer.

The desktop app includes the model catalog so you can browse it offline. Setup adds the pinned audio.cpp engine to the download plan once, when you select a model that uses it. Native models and download-only packages skip it. On Windows and Linux with a graphics card, a second build of the engine for the card comes with it ([Graphics cards](AUDIOCPP.md#graphics-cards)). Setup verifies the engine checksum before installation and reuses the installed build across app updates with the same engine. You can switch between compatible installed builds in advanced settings.

The sd.cpp image models are optional and work the same way: Setup adds the recommended stable-diffusion.cpp engine to the plan once, checks it and every model file, and keeps files that several models share only once, in `sd.cpp/` in your model folder. They run beside any music model. On a computer the engine has no build for, Setup says so and they cannot be selected. Other engine versions are installed and selected in Settings.

The models that [write lyrics](APP.md#the-model-that-writes) are optional too. Setup adds a pinned llama.cpp to the plan once, checks it and every file, and keeps the models in `llama.cpp/` in your model folder.

**pi**, the program that connects to [online language models](APP.md#online-language-models), is optional as well. It stands in the library under **Lyric writing** and is downloaded only when you select it. Enter your API key afterwards in **Settings › AI assistants**, where pi can also be installed later or removed.

On a fresh installation, choosing an audio.cpp generator replaces the initial Flash selection. Select Flash again to install both. Choices stay checked when you change the filter. Use **Start with** to choose which model loads first. Setup stores packages and generation recipes under `audio.cpp/` in your model folder.

In the composer, switch between **Songs**, **Speech** and **Sounds** above the editor. You can write a draft before choosing a model. Select an installed model and confirm the service restart, or open Setup to add one. The library and player stay shared. Voice, speed, tone and duration controls depend on the selected model.

The page keeps your description, lyrics and seed. A model pinned on the command line stays locked.

"Start" saves the choices to `settings.json` (`models`, `launch`, `onboarded`) and starts the service with them; the service applies them as described in [the service guide](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu). Later launches go straight to the service. The fourth step, **Start**, shows the environment setup and the service start with the time taken and the log.

Afterwards the same choices are changed from **Settings** at the top of the music page, in the desktop and in a browser alike: how the models run and the model and audio folders, saved together; the service restarts with them. **Setup…** in the application menu opens the steps again; applying them stops a running service and starts it with the new choices. The setup steps and the application menus follow the system language; the language menu at the top right of the setup steps changes both and is remembered. The music page opens in the language chosen there, and its own language menu changes the page alone.

When a local service needs to start, the native program prepares its Python runtime:

1. Find uv 0.13.12 or newer on PATH or in `~/.local/bin`.
2. If no compatible uv exists, install uv 0.13.12 privately using Astral's installer.
   This leaves shell profiles, PATH and existing uv installations unchanged.
3. Use uv to install managed Python 3.13 and the platform's dependencies from `uv.lock`.
4. Verify package imports, mark the environment ready, then start the service.

The first setup downloads Python and dependencies. Later launches reuse the verified
environment. A failed setup displays the underlying command output and can be retried.
Two clients preparing the same runtime share an installation lock.

If an installation finished but its `ready` marker was not saved, setup first checks the
existing interpreter: the executor and its core dependencies import and the backend
packages are installed. A working environment is marked ready and reused without running
uv. An incomplete one is repaired by the normal installation.

Step 3 installs the NVIDIA CUDA dependency set, except on a Linux machine whose GPU is an AMD
card: there setup installs CPython 3.14, the ROCm build of vLLM that [INSTALL.md](INSTALL.md)
names (it brings its ROCm PyTorch and AITER), then the locked packages with `--inexact` so the
CUDA builds do not replace them. No system ROCm is needed; the language model worker points
AITER at the ROCm SDK inside the PyTorch wheel. On Windows an AMD Radeon still stops setup
before anything is downloaded: there is no vLLM build for Windows and the locked Windows
resolution carries neither ROCm PyTorch nor Python 3.14. Prepare that environment once by hand
([AMD GPU on Windows](INSTALL.md#amd-gpu-on-windows)), set `ACEMUSIC_PYTHON` to its
interpreter, and both clients skip setup entirely and use it: `service start` hands the
variable to the model processes, and a desktop program launched from a shell that sets it
inherits the same choice. `acemusic setup` itself still reports the refusal there, because it
only ever prepares the managed environment.

For an AMD GPU on Linux, setup also stops before downloading when no C compiler can build a C
file that includes `<stdlib.h>`: the language model's kernels are Triton kernels, and Triton compiles a
small C launcher with `CC`, gcc or clang the first time one runs. `sudo apt install gcc`
(Ubuntu, Debian) provides both the compiler and the C library headers.

The desktop displays setup output until the service is available, then opens the
normal music page. That page displays model loading, warmup and directory settings.
Model weights are not downloaded by the environment setup; the setup steps and `acemusic download` fetch them.
GPU drivers, enough memory, and a supported OS remain necessary.

| Automatic setup | Dependencies |
| --- | --- |
| Apple silicon macOS | MLX extra |
| Windows x64 with NVIDIA GPU | vLLM extra, Windows Python 3.13/CUDA 13 package sources |
| Linux x64 with NVIDIA GPU | PyTorch and vLLM extras |
| Linux x64 with an AMD GPU | CPython 3.14, the ROCm vLLM wheel (with its ROCm PyTorch), then the locked packages with `--inexact`; the language model runs on `--lm-backend vllm` |
| Windows x64 with an AMD GPU | refused on purpose: prepare the ROCm environment and set `ACEMUSIC_PYTHON` ([AMD GPU on Windows](INSTALL.md#amd-gpu-on-windows)); the language model then runs on `--lm-backend nanovllm` |

For ROCm on Windows, mixed MLX/PyTorch, or C++, follow the [backend guide](../acemusic/backend/README.md)
and explicitly set `ACEMUSIC_PYTHON`. Automatic setup preserves the existing dependency
versions and default backend choices; it does not convert weights or choose a new model.
Optional MIDI/MusicXML converters and SheetSage2 still need their documented installation.

## Terminal use

The desktop installer includes the `acemusic` executable beside the desktop program.
It can also be installed independently with `install.sh` or `install.ps1`. Desktop
installation does not modify the shell PATH; invoke the bundled executable by its full
path, add its directory to PATH, or install the standalone CLI archive.

```sh
acemusic setup                         # prepare dependencies; no models are loaded
acemusic setup --json                  # {"ready": true, "python": "..."}
acemusic service start --models /path/to/models
acemusic run "Warm jazz piano" -o piano.flac
acemusic service stop
```

`src/tools/setup_runtime.sh` and `src/tools/setup_runtime.ps1` invoke the same setup command.
Set `ACEMUSIC_BIN` when the executable is not on PATH. `ps`, built-in examples, service
shutdown, and connections to an already running service do not run setup.

GUI and CLI share one service, on port 23765 by default; when another program holds that port the next free one up to 23784 is taken, and both find it through the address the service writes to `service.json` beside `settings.json`. `ACEMUSIC_HOST` selects another service address;
the desktop accepts only a loopback HTTP origin. CLI connections to remote services
retain their existing behavior. A service started from either client holds the models
between requests; each song does not reinstall dependencies or reload ready models.

## Desktop controls

- Closing or minimizing the window puts the desktop pet or the mini player in its place,
  as chosen in Settings → General (`minimized` in `settings.json`: `pet`, `player` or
  `none`). The client and the service keep running. Closed on the setup page, the client
  ends, and the service with it when this client started it.
- When the service that is already running comes from another version, for example one
  left running before an update, the client asks whether to restart it with its own
  version. Otherwise the window would show the earlier version's page. **Keep It** uses
  the running service. The client does not ask when `ACEMUSIC_HOST` names the address.
- The icon in the menu bar or the tray is always there. Its menu has **Open ACE Music**,
  **Settings…**, **Desktop Pet**, **Mini Player**, **Check for Updates…** and
  **Quit Completely**. On Windows and Linux a click shows the window.
- The small window is a page of the service (`/mini.html`) without native permissions. It
  asks the client by opening an address below `/__desktop/`, and speaks with the music page,
  which plays the song. The pets are drawn in `src/web/pets.js`; the odds of a shiny one
  (`SHINY_ONE_IN`) and of every look (`LOOKS`) are set there, the number of draws
  (`PET_DRAWS`) in `settings.rs`.
- **Close client (keep service running)** closes the app while the detached service
  remains available to the CLI or browser.
- **Quit Completely** (the menu of the icon, the application menu, a right-click on the small
  window, Settings → General) ends the client, the service and the models. While a song is
  being made it asks first. A service that does not answer is ended after a while.
- **Reconnect to service** returns to the setup screen and connects or starts again.
- Audio and score downloads use the native Save As dialog. **Show last saved file**
  reveals the most recent completed download. Failed downloads preserve existing files.
- External web links open in the system browser. The served music page receives no
  native setup permissions.

## Updates

The client checks for a newer release a few seconds after it starts, once a day while it
stays open, and when asked:
**Check for Updates…** in the application and tray menus, or **Check now** under
Settings → Updates on the music page. It reads `latest.json` from the latest GitHub
Release. When a newer version is published a dialog offers **Install and Restart**,
**Skip This Version** and **Later**. Installing downloads the installer for this
platform, verifies its signature against the public key in `tauri.conf.json`, stops the
service this client started (a service started elsewhere keeps running), installs and
opens the new version, which prepares its Python environment as for any upgrade.

- **Check for a new version at start** (Settings → Updates, `check_updates` in
  `settings.json`) turns the check at start off; the menu item still works.
- **Download updates automatically** (Settings → Updates in the desktop client,
  `auto_download_updates`; off unless turned on) downloads a release an automatic check
  finds and verifies its signature in the background, then offers **Restart and Install
  Now** or **Install When I Quit**. While a song is being generated or waits in the queue
  the dialog says so, since installing stops the service; a release left for later is
  installed when the client quits. If you quit and keep the app’s own service running, installation waits for a later check.
- A skipped version (`skipped_update`) is not offered at start again; asking from the menu
  offers it.
- The request is an anonymous GET of the manifest; nothing about the computer is sent.
- In a browser the music page asks the service once per start (`/api/update`) and links
  to the release page. `acemusic update` does the same in a terminal and prints the
  install command; the command line does not replace itself.
- On Linux the AppImage updates itself; `.deb` and `.rpm` installations update through
  the system's package tools, which ask for the administrator password.

### Test an update locally

Build the newer client (with a higher `version` in `tauri.conf.json`, the desktop
`Cargo.toml` and `src/crates/acemusic/Cargo.toml`) with the signing key, serve its
installer and a manifest, and point an older debug client at it:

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

Debug builds accept an `http://` manifest; release builds require HTTPS.

## Environment locations and upgrades

| Platform | Runtime root |
| --- | --- |
| macOS | `~/Library/Application Support/acemusic/runtime` |
| Windows | `%LOCALAPPDATA%/acemusic/runtime` |
| Linux | `$XDG_DATA_HOME/acemusic/runtime`, default `~/.local/share/acemusic/runtime` |

Setup can choose another folder; both clients then use it (`runtime` in `settings.json`).
`ACEMUSIC_RUNTIME_DIR` overrides both. `ACEMUSIC_UV` selects
an existing uv executable explicitly; an incompatible value produces an error.

Each native build embeds its corresponding Python source and lockfile. Their content
hash names the environment directory. Upgrading a client prepares a new environment
instead of changing packages beneath an existing model process. Old environments stay
on disk; after stopping services that use them, developers may remove unused revision
directories. Songs, models and service settings keep their existing locations.

`ACEMUSIC_PYTHON` explicitly overrides managed setup for developers. Otherwise a verified
managed environment takes precedence over an unrelated activated shell environment.
Earlier installations with Python beside the native executable, and source checkouts
with `.venv`/an activated environment, retain their existing interpreter discovery.

## Build from source

Installing the Python package requires no Rust toolchain and does not install a CLI.
For Python development, use the existing platform extra, for example:

```sh
uv sync --locked --extra mlx
cargo build --locked
ACEMUSIC_PYTHON="$PWD/.venv/bin/python" ./target/debug/acemusic serve
```

Desktop developers also need the platform dependencies listed in
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/). No Node frontend build
is required: the music page and small installation screen are plain HTML/CSS/JavaScript.

```sh
cargo install tauri-cli --version '^2' --locked
python src/tools/build_desktop.py --debug --no-bundle   # compile a local development build
python src/tools/build_desktop.py                     # build native installers
# Local Apple silicon trial with an offline catalog and a separate engine.
python src/tools/build_desktop.py --bundles app,dmg --audiocpp-local \
  --audiocpp-dir "$HOME/.local/share/acemusic/audiocpp/b677fc9b7517"
```

Keep the generated `audio-metal-arm64-*.gz` in `src/desktop/src-tauri/target/aarch64-apple-darwin/engine/` until the first install. The local trial references that file on the build machine. For a smaller local image, run `hdiutil convert -format ULMO -tasks 2 -o trial.dmg "$DMG"` on the ad hoc DMG. Verify the resulting image before use.

For distribution, replace `--audiocpp-local` with `--audiocpp-url "$HTTPS_RELEASE_DIRECTORY"`. Publish the exact generated gzip file at that URL under its original filename before distributing the app. On Windows and Linux, add `--audiocpp-graphics-dir` with the engine built with Vulkan; `install.py --vulkan-output` builds it together with the CPU engine. The signed app carries the URL, size and SHA-256 of the unpacked executable. The engine download uses no model hub tokens. Build and sign the engine separately, and keep old assets available for previous app versions.

The script builds `acemusic`, stages the target-specific Tauri sidecar, and builds the
desktop app from the same checkout. `--target` selects a Rust target. Build installers
on their target OS; a successful macOS build does not validate Windows or Linux.
The desktop has its own Cargo workspace, lockfile and target directory. This keeps
Tauri's sidecar staging from overwriting standalone CLI build products. The root
`cargo build --locked` builds only the CLI and needs no desktop/WebView dependencies.

Local Windows builds include the WebView2 offline installer. macOS uses its system
WebView; Linux requires the corresponding WebKitGTK runtime. Public releases still
need platform signing/notarization and clean-machine testing. See
[Tauri distribution](https://v2.tauri.app/distribute/).

When Python dependencies change, run `uv lock` and commit `uv.lock`. The Windows
resolution is restricted to Python 3.13 x64 because its vLLM wheel supports that target.
That lock is the NVIDIA one: it carries neither ROCm PyTorch nor the CPython 3.14 build
the Windows ROCm wheels need, which is why an AMD GPU is outside the managed environment
and uses `ACEMUSIC_PYTHON` instead of a second lock. Changing the Windows AMD route (a
different ROCm PyTorch, another Python) therefore means changing that hand-prepared
environment, not `pyproject.toml`.

## Download a CI build

In **Actions → Desktop and CLI packages → Run workflow**, select the branch,
platform and product. Each download contains one product for one platform.

| Download | Contents |
| --- | --- |
| `desktop-<target>` | macOS DMG, Windows NSIS setup EXE, or Linux DEB |
| `cli-<target>` | Native CLI archive and its matching SHA-256 file for `install.sh` or `install.ps1` |
| `cli-installer-<target>` | When the archive builder produces a single-file shell installer for macOS or Linux, it gets its own download. Extract the Actions ZIP before running the script. |

A Windows trial installer downloads WebView2 if the machine needs it. Select
**Include the offline WebView2 installer** for a machine without that access.
Its desktop artifact name ends in `-offline-webview`. **Full formats** also
produces separate MSI, RPM and AppImage downloads on the corresponding platforms.
A `v*` tag builds and checks all three platforms with full formats and offline
WebView2. The workflow uploads review artifacts; publication is separate.

### Signed installers

The desktop installers are signed when the repository that runs the workflow has the
signing secrets; without them the same workflow builds unsigned installers.

| Platform | Repository settings |
| --- | --- |
| macOS signing | secrets `APPLE_CERTIFICATE` (the Developer ID Application certificate as base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY` |
| macOS notarization | secrets `APPLE_API_ISSUER`, `APPLE_API_KEY` and `APPLE_API_PRIVATE_KEY` (the `.p8` contents) of an App Store Connect API key, or `APPLE_ID`, `APPLE_PASSWORD` (an app-specific password) and `APPLE_TEAM_ID` |
| Windows signing | variable `WINDOWS_SIGN_COMMAND`, a command that signs the file given as `%1`, and the `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID` secrets it uses |
| Update signatures | secret `TAURI_SIGNING_PRIVATE_KEY` (the private key whose public half is `plugins.updater.pubkey` in `tauri.conf.json`) and, if it has one, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Without it the release has no `latest.json` and clients are not offered it |

Tauri signs the application, its `acemusic` sidecar and the installer, and staples the
notarization ticket. Check a downloaded DMG with `spctl -a -vv -t install` and the app
inside it with `codesign --verify --deep --strict`; check a Windows installer with
`Get-AuthenticodeSignature`.

PRs and pushes to main run checks for the changed components. Launcher-only
changes check desktop integration on Linux. Changes to the CLI or its embedded
Python and web assets check both native consumers on all three platforms.
Installer-script changes exercise archive installation with a fixture. Desktop
packaging changes also build trial installers. The **plan** job lists the selected
tasks. Each platform caches Rust dependencies and reuses a standalone CLI only
when its build inputs, compiler, runner image, target and profile match.

## Checks before distribution

Run the repository's existing Rust, Python and HTTP compatibility tests. The runtime
tests use a fake uv and isolated temporary directories, without downloading dependencies
or starting models. Desktop Rust tests do not open a window.

Also validate each actual installer on a clean supported machine: initial setup with
and without uv; setup retry; model selection and warmup; browser/desktop/CLI sharing;
streaming audio; score/audio export; shutdown; and upgrades preserving existing songs.
The GitHub desktop workflow produces build artifacts; those artifacts are not a claim
of successful GPU or model acceptance testing.



### Publish a version

Set the same version in `src/crates/acemusic/Cargo.toml`, `src/desktop/src-tauri/Cargo.toml`
and `src/desktop/src-tauri/tauri.conf.json` (a desktop test checks they agree; the release
job refuses a tag that differs from `tauri.conf.json`), then push a version tag such as
`v0.1.0` on the commit to release. With the update signing key the release also holds
`latest.json` and the files it lists, and every client from 0.1.1 on offers the release. The
release job also adds each installer under a name without the version
(`ACE-Music-macOS-arm64.dmg`, `ACE-Music-Windows-x64-setup.exe`,
`ACE-Music-Linux-x86_64.AppImage`, ...), so `releases/latest/download/<name>` is always the newest. The tag workflow
builds the desktop installers, CLI archives and C++ backend archives, then creates
one GitHub Release containing those files, their checksums and both install scripts.
It works in the repository where the tag is pushed. Check the Release assets before
sharing the one-line installer.
