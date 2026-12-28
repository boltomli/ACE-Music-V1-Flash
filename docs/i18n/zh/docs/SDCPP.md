<a id="image-models-with-sdcpp"></a>

# 用 sd.cpp 运行图像模型

[English](../../../SDCPP.md) · 简体中文 · [日本語](../../ja/docs/SDCPP.md) · [한국어](../../ko/docs/SDCPP.md)

[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) 在你的电脑上为歌曲画[封面](APP.md#artwork)和音乐视频用的图，还能生成[视频片段](APP.md#video-clips-made-by-a-model)。它是可选的，用法和 [audio.cpp 后端](AUDIOCPP.md)一致：模型在同一个模型库里，多个版本可以并存，没有你的操作就不会更新。

<a id="choose-a-model"></a>

## 选择模型

桌面应用里，打开「模型文件」，用途选「画图」或「视频生成」。模型库里有 39 个图像模型，共 64 种大小，还有三个视频模型；搜索、能力、许可、体积、热度和发布时间的用法都和 audio.cpp 模型一样。在浏览器里，「换封面」和「画面 › 视频」列出的是同一批模型。在终端里：

~~~sh
acemusic picture --list
acemusic picture --install flux2-klein
acemusic picture --install fastwan-5b    # a video model
~~~

下载第一个模型时会一起装好推荐的引擎。每个文件都固定了版本，并校验 SHA-256。几个模型共用的文本编码器和解码器只存一份，放在模型目录的 `sd.cpp/` 里。有些模型的发布者要求在 Hugging Face 上先接受条款，目录里用的是公开副本；原许可仍然有效，每张卡片都会标明图片能否商用。

<a id="update-or-roll-back"></a>

## 更新和回退

ACE Music 推荐一个和这些模型一起测试过的引擎版本。想换别的版本，打开「设置 → 高级 · 推理后端 → sd.cpp 版本」，点「检查新版本」，或者在终端里：

~~~sh
acemusic picture --engines                       # installed and newest published versions
acemusic picture --engine master-1288-addada6    # install it if needed, then draw with it
~~~

新版本是 GitHub 上的官方发布，会用 GitHub 公布的 SHA-256 校验。它和其他版本并排装在 `~/.local/share/acemusic/sdcpp/`，选中之后才会使用。想退回去，选原来的版本即可。只有你要求时，应用才会查询新版本。

也可以用自己编译的版本：把带有 `sd-cli` 和依赖库的文件夹放进这个目录，它就会出现在列表里。`ACEMUSIC_SD_CLI=/path/to/sd-cli` 则只用指定的程序，不看列表。

<a id="add-your-own-model"></a>

## 添加自己的模型

sd.cpp 能画图的模型都可以加进来。把权重放进模型目录的 `sd.cpp/`，旁边放一个配方：

~~~json
{"name": "My style", "like": "flux2-klein", "files": {"diffusion-model": "my-flux2.gguf"}}
~~~

存成 `my-style.json` 后，「换封面」和 `acemusic picture --list` 里就会出现 `my-style`。`like` 填你的模型是基于模型库里哪一个做的：步数、引导强度、采样器、文本编码器和解码器都沿用它的，所以只需要写自己的那个文件。请先下载那个模型。配方里写了的项会覆盖沿用的值。

如果模型库里没有相近的模型，就要自己写全：

~~~json
{"name": "My style", "files": {"diffusion-model": "my-flux2.gguf", "llm": "Qwen3-4B-Q4_K_M.gguf", "vae": "flux2-vae.safetensors"}, "steps": 4, "cfg": 1}
~~~

`files` 用 sd.cpp 对各部分的叫法：单文件模型用 `model`，否则用 `diffusion-model`，再配上 `llm`、`vae`、`clip_l`、`clip_g`、`t5xxl`、`tokenizer` 或 `llm_vision`。没有 `like` 时，`steps` 和 `cfg` 必填，请照模型主页填写。可选字段有 `license`、`side`（为小图训练的模型填 512），以及 `options`，里面可以写 `sampling-method`、`scheduler`、`sigmas`、`flow-shift`、`guidance`、`extra-sample-args`、`linear-scale` 或 `attn-scale`。配方用不了时，同样的位置会显示原因。

有些显卡计算量化权重时会溢出，画出全黑或全白的图。ACE Music 发现图是空的，会把 `linear-scale` 和 `attn-scale` 设为 `"0.0078125"` 再画一次。如果你的模型是颜色错乱，请在它的 `options` 里写上这两项。

<a id="the-catalog"></a>

## 模型目录

`src/tools/sdcpp/families.json` 列出各个模型家族、许可和参数。改动之后，或者要换用更新的引擎时，运行：

~~~sh
python3 src/tools/sdcpp/write_catalog.py --engine master-1282-96eeca1
~~~

它会向 Hugging Face 和 GitHub 查询大小、校验值、点赞数和日期，写出编译进程序的目录。之后，凡是文件、参数或引擎有变化的模型，都要重新画一张图（视频模型则生成一个片段），并由人看过：

~~~sh
python3 src/tools/sdcpp/check_models.py draw WORK --engine /path/to/sd-cli
python3 src/tools/sdcpp/check_models.py accept WORK --device "NVIDIA H100, Vulkan"
~~~

记录保存在 `checks.json`。只要有模型缺少与当前文件、参数和引擎对应的记录，测试就会失败。参数请照引擎为该模型写的说明填，不要留给默认值。
