# Image models with sd.cpp

English · [简体中文](i18n/zh/docs/SDCPP.md) · [日本語](i18n/ja/docs/SDCPP.md) · [한국어](i18n/ko/docs/SDCPP.md)

[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) draws a song's [artwork](APP.md#artwork), the pictures of music videos and [video clips](APP.md#video-clips-made-by-a-model) on your computer. It is optional and works like the [audio.cpp backend](AUDIOCPP.md): its models are in the same library, its versions stay side by side, and nothing is updated without you.

## Choose a model

In the desktop app, open **Model files** and choose the use **Artwork** or **Video generation**. The library holds 39 image models in 64 sizes and three video models; search, abilities, license, size, popularity and release date work as they do for audio.cpp. In a browser, **Change artwork** and **Visuals** › **Video** show the same models. In a terminal:

~~~sh
acemusic picture --list
acemusic picture --install flux2-klein
acemusic picture --install fastwan-5b    # a video model
~~~

The first model brings the recommended engine with it. Every file has a fixed revision and is checked against its SHA-256. Text encoders and decoders that several models share are kept once, in `sd.cpp/` in the model folder. Models whose publisher asks you to accept terms on Hugging Face are listed from public copies; their licenses still apply, and each card shows whether pictures may be used commercially.

## Update or roll back

ACE Music recommends one engine version that was tested with these models. To use another, open **Settings → Advanced · Inference engine → sd.cpp version** and press **Check for newer versions**, or in a terminal:

~~~sh
acemusic picture --engines                       # installed and newest published versions
acemusic picture --engine master-1288-addada6    # install it if needed, then draw with it
~~~

A new version is an official release from GitHub, checked against the SHA-256 GitHub publishes for it. It is installed beside the others, in `~/.local/share/acemusic/sdcpp/`, and is used only once you select it. To go back, select the earlier version. The app looks for versions only when you ask.

Your own build works too: put its folder, with `sd-cli` and its libraries, into that directory, and it appears in the list. `ACEMUSIC_SD_CLI=/path/to/sd-cli` uses one program and ignores the list.

## Add your own model

Any model that sd.cpp can draw with can be added. Put the weights into `sd.cpp/` in the model folder, with a recipe beside them:

~~~json
{"name": "My style", "like": "flux2-klein", "files": {"diffusion-model": "my-flux2.gguf"}}
~~~

Saved as `my-style.json`, it is listed as `my-style` in **Change artwork** and in `acemusic picture --list`. `like` names the library model yours was made from: its steps, guidance, sampler, text encoder and decoder are used, so only your own file has to be named. Download that model first. Anything you write in the recipe replaces the inherited value.

A model unlike any in the library has to say everything itself:

~~~json
{"name": "My style", "files": {"diffusion-model": "my-flux2.gguf", "llm": "Qwen3-4B-Q4_K_M.gguf", "vae": "flux2-vae.safetensors"}, "steps": 4, "cfg": 1}
~~~

`files` takes sd.cpp's names for the parts: `model` for a single file, or `diffusion-model` with `llm`, `vae`, `clip_l`, `clip_g`, `t5xxl`, `tokenizer` or `llm_vision`. `steps` and `cfg` are required without `like`; take them from the model's page. Optional fields are `license`, `side` (512 for models made for small pictures) and `options` with `sampling-method`, `scheduler`, `sigmas`, `flow-shift`, `guidance`, `extra-sample-args`, `linear-scale` or `attn-scale`. A recipe that cannot be used is reported with the reason in the same places.

Some GPUs overflow with quantized weights and draw a black or white picture. ACE Music notices an empty picture and draws it again with `linear-scale` and `attn-scale` at `"0.0078125"`. If your model draws broken colors instead, set both in its `options`.

## The catalog

`src/tools/sdcpp/families.json` lists the families, their licenses and settings. After changing it, or to take a newer engine, run:

~~~sh
python3 src/tools/sdcpp/write_catalog.py --engine master-1282-96eeca1
~~~

It asks Hugging Face and GitHub for sizes, checksums, likes and dates, and writes the catalog that is compiled into the program. Then every model whose files, settings or engine changed has to draw a picture that somebody looks at; a video model makes a clip:

~~~sh
python3 src/tools/sdcpp/check_models.py draw WORK --engine /path/to/sd-cli
python3 src/tools/sdcpp/check_models.py accept WORK --device "NVIDIA H100, Vulkan"
~~~

`checks.json` keeps the record, and a test fails while a model has none for its present files, settings and engine. Take settings from the engine's own page for the model, and never leave one to a default.
