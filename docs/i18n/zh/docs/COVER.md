<a id="make-a-cover"></a>

# 翻唱一首歌

[English](../../../COVER.md) · 简体中文 · [日本語](../../ja/docs/COVER.md) · [한국어](../../ko/docs/COVER.md)

把曲库里的歌拖到「参考歌曲」，写好新编曲的描述，点击「生成」。命令行也可以运行 `acemusic run "Jazz trio" --cover song.wav -o cover.flac`。不同模型跟随原曲的方式不同。

- **ACE-Step 1.5 和 XL** 同时使用原曲的 5 Hz 音乐码和连续音频特征。曲库中由 1.5 生成的歌曲如有可用的检查点，会复用保存的音乐码。无需安装 SheetSage2。时长向上取整，最短 10 秒，最长 600 秒。指定更短时长时，从原曲开头截取。
- **YuE2** 按原曲的 ABC 乐谱重新演唱。缺谱时用 SheetSage2 转谱。默认只跟随旋律，选择「旋律与和弦」可保留原谱的和弦标注。默认时长向上取整，最多 360 秒。填写 `-1` 可让模型决定结束位置。
- **Flash** 跟随可编辑的 ABC 乐谱。**ACE-Step 1.0** 暂不支持翻唱。

<a id="cover-from-a-score-with-flash"></a>

## 用 Flash 按谱翻唱

翻唱会保留歌曲的旋律和和弦，改变其余一切：风格、乐器、人声、歌词。模型先根据你的描述构思新歌，再按你提供的乐谱继续生成音乐，省去自行编写乐谱的步骤。乐谱的速度、调性和拍号也会写入构思。填写 BPM 可以换一个速度来唱。

**在网页上操作**：点击曲库中的**上传音频**来上传歌曲（也可以选择你生成的歌曲），打开歌曲，点击**翻唱**。如果上传文件的标签中包含标题、歌词和描述（注释），歌曲会自动读取这些内容；没有的字段则留空，你可以在歌曲视图中填写。首次使用时，页面会显示 SheetSage2 的安装方法（见下文），并要求你填写其文件夹路径；点击**检查**会试运行一次，确认能否使用。随后，SheetSage2 会将歌曲转成乐谱，与歌曲一起保存，并在乐谱面板中打开，供你播放和编辑。如果歌曲由本模型生成且带有乐谱，就直接使用它自己的乐谱。接着，将歌曲从曲库拖到创作区的**参考歌曲**上（如果歌词栏为空，会自动填入该歌曲的歌词），写好描述，再点击**生成**：翻唱会遵循乐谱，时长与参考歌曲相同。每首歌只转谱一次：再次拖入或再次生成时会复用已有乐谱；刷新页面后，参考歌曲仍会保留。来自别处的乐谱，可以在**参考歌曲**上点击**粘贴 ABC** 粘贴进来，也可以把 `.abc` 文件拖到那里。

本节其余部分介绍如何在命令行中完成同样的操作。

**1. 安装 SheetSage2，将歌曲转成乐谱。** [SheetSage2](https://huggingface.co/m-a-p/SheetSage2) 需要你自行下载和运行，本仓库不包含它。你需要有权访问 Hugging Face 上的 SheetSage2 仓库及其 [MERT-v2-FullSong](https://huggingface.co/m-a-p/MERT-v2-FullSong) 编码器（两者合计约 2.7 GB），并安装 Python 3.10 或 3.11 和 FFmpeg。其权重采用 CC BY-NC 4.0 许可（仅限非商业用途）。请使用独立的文件夹，按页面要求组织目录：

```sh
mkdir sheetsage2 && cd sheetsage2
hf download m-a-p/SheetSage2 --revision fc5537d158e6045d5f45b3410c831fce638ca4c1 --local-dir SheetSage2
hf download m-a-p/MERT-v2-FullSong --revision ef3b0e441d17b9f6ecd3b031d8d6d2d8f25fc683 --local-dir MERT-v2-FullSong
python3.11 -m venv .venv
.venv/bin/pip install torch==2.8.0 torchaudio==2.8.0 -r SheetSage2/requirements.txt
.venv/bin/python SheetSage2/infer.py song.mp3 --output cover-score
```

两条下载命令都指定了版本。SheetSage2 会按它 `config.json` 里写明的版本（`base_model_revision`）校验 MERT-v2 代码和权重的 SHA-256，版本不同就报 "MERT-v2 parent integrity check failed" 并拒绝加载；而 MERT-v2 的 main 分支之后有过更新（2026-12-20 改了 `modeling_mert2.py`）。`acemusic sheetsage2 FOLDER` 会指出版本不对的编码器，并给出重新下载的命令。这两个版本也就是 `acemusic setup --sheetsage2` 安装的版本（`acemusic/data/addons.json`）。

在 Windows 上，对应命令为 `py -3.11 -m venv .venv`、`.venv\Scripts\pip install ...` 和 `.venv\Scripts\python SheetSage2\infer.py ...`。

服务会在该环境中运行 SheetSage2，每首歌使用一个进程（`acemusic/cover/sheetsage2_runner.py`），因此它的依赖与本软件包的依赖相互隔离。在 GPU 上运行时，除了音乐模型占用的显存，还需要为它预留显存：据 SheetSage2 自身测量，在 H100 上的峰值约为 6 GB。

使用 NVIDIA 显卡时，请按 SheetSage2 模型卡的说明，从 PyTorch 的 CUDA 源安装 PyTorch。在 Mac 上，从 PyPI 安装的 PyTorch 即可使用，通过 `--device mps` 启用 GPU：在 M5 Max 上，一首 60 秒的歌曲在加载 3 到 23 秒之后，在 Metal 上处理耗时 9 到 11 秒，在 CPU 上耗时 23 秒，两者得到的乐谱相同（使用 Homebrew 安装的 FFmpeg 7.0）。

上面的完整模式会输出与模型训练时相同的乐谱格式：一个人声声部、一个器乐声部，并带有和弦名称。将本模型生成的一首歌转成乐谱后，31 个人声小节中有 30 个还原了原始乐谱。`--melody-only` 会省略和弦，让伴奏有更多发挥空间。检查乐谱时请一边听原曲：转谱错误也会带入翻唱。

**2. 生成翻唱**，使用 `cover-score/score.abc`：

```sh
acemusic run "Acoustic folk, fingerpicked guitar, soft female vocal" \
  --score cover-score/score.abc --duration 185 --lyrics-file lyrics.txt -o cover.flac
```

`acemusic run "…" --cover song.mp3` 可以一次完成以上两步：上传歌曲，用 SheetSage2 转成乐谱（需先通过 `acemusic sheetsage2 FOLDER` 完成设置），再生成与原曲时长相同的翻唱。

将 `--duration` 设为原曲时长。按这种方式生成翻唱后，再将其转成乐谱，31 个小节中有 30 个保留了原曲的人声音高，所有小节都保留了和弦。在网页上，也可以用导入或编辑后的乐谱发起翻唱：点击**生成音频**，即可根据表单内容生成新歌。通过 HTTP 操作时，`POST /api/library/upload` 接收以音频文件为请求体的上传，并将其加入曲库；`POST /api/sessions/{id}/score` 返回歌曲的乐谱（如果没有乐谱，则用 SheetSage2 转谱）；然后将这份 ABC 作为 `score` 字段，与其他字段一起提交到 `/api/sessions`。

## 续写或重新渲染上传的歌曲

上传的歌曲只有音频。可选的音频编码器把它转换成 Flash 使用的音频潜变量和音乐 token，这样就能对它使用 **编辑这首歌**：

在页面上第一次编辑时，会提示下载它（4.4 GB），下载完就接着编辑。也可以在桌面应用的设置页面选择 **音频编码器**。命令行：

```sh
acemusic setup --audio-encoder
acemusic upload song.mp3
acemusic edit SONG_ID --description "Folk, male vocal, acoustic guitar" --lyrics-file words.txt
acemusic encode SONG_ID
acemusic retake SONG_ID --at 30 -o continued.flac
acemusic rerender SONG_ID --hissyfilter 1 -o again.flac
```

在页面上打开上传的歌曲，使用 **编辑这首歌**，第一次编辑时会自动编码。请先填写描述，没有描述无法生成新版本。描述和歌词也有助于分词。编码之后仍可修改，新版本使用当前文本。

- `retake` 保留切点之前的录音并生成其余部分。`rerender` 保留音乐 token，重新生成全部音频，也可用于生成的歌曲。
- token 是对录音的估计。重新渲染会跟随旋律、和声和节奏，但不是复制，人声和细节会变化。速度和调性不会被测量，因此计划中不写。
- 最长可编码 600 秒的歌曲。编码会等待正在生成的歌曲。如果显存放不下，服务会先卸载模型，编码后再加载。
- 在 RTX 3090 上，模型已加载时编码 60 秒的歌曲用了 10.4 秒。60 秒潜变量分词的显存峰值为 4.7 GiB，224 秒为 6.1 GiB。
- 编码器在 Apple 芯片上使用 MLX，在其他设备上使用 PyTorch。对同一首 60 秒的歌曲，两者有 96.1% 的帧给出相同的 token。在 16 GB 内存的 M1 MacBook Air 上，编码 61.4 秒的歌曲用了 86.0 秒。内存小于 24 GiB 的 Mac 会先卸载模型再编码。
- 分词器基于 BF16 语言模型，缺少 `lm/`（3.9 GB）时 setup 会下载它。

**Hissyfilter** 随同一安装提供。它是音频解码器之后的可选滤波器，默认关闭，适用于任何 Flash 歌曲：使用 DiT 设置旁的开关，或用 `--hissyfilter` 指定 0 到 1 的强度。它需要 PyTorch 或 MLX 音频后端，安装后请重启服务。

权重为 [MS2 潜变量编码器](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-MS2-Latent-Encoder)、[LM 音频分词器](https://huggingface.co/HoppouAI/ACE-Music-v1-Flash-LM-Audio-Tokenizer) 和 [Hissyfilter](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-hissyfilter)，采用 ACE Music v1 Flash Community License。三个模型的页面都另外注明仅供研究、学习和个人使用。
