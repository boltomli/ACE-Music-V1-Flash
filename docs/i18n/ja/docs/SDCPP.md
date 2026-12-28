<a id="image-models-with-sdcpp"></a>

# sd.cpp で画像モデルを使う

[English](../../../SDCPP.md) · [简体中文](../../zh/docs/SDCPP.md) · 日本語 · [한국어](../../ko/docs/SDCPP.md)

[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) は、曲の[アートワーク](APP.md#artwork)とミュージックビデオの絵をこのコンピューターで描き、[動画クリップ](APP.md#video-clips-made-by-a-model)も生成します。導入は任意で、使い方は [audio.cpp バックエンド](AUDIOCPP.md)と同じです。モデルは同じライブラリに並び、複数のバージョンを並べて置けて、勝手に更新されることはありません。

<a id="choose-a-model"></a>

## モデルを選ぶ

デスクトップアプリでは**モデルファイル**を開き、用途で**画像**または**動画生成**を選びます。39 種類の画像モデルが 64 通りのサイズであり、動画モデルも 3 つあります。検索、機能、ライセンス、サイズ、人気、公開日は audio.cpp のモデルと同じように使えます。ブラウザーでは**アートワークを変更**と**ビジュアル** › **動画**に同じモデルが並びます。ターミナルでは次のとおりです。

~~~sh
acemusic picture --list
acemusic picture --install flux2-klein
acemusic picture --install fastwan-5b    # a video model
~~~

最初のモデルと一緒に推奨のエンジンも入ります。どのファイルもリビジョンを固定し、SHA-256 で検証します。複数のモデルが共有するテキストエンコーダーとデコーダーは、モデルフォルダーの `sd.cpp/` に 1 つだけ保存します。Hugging Face で規約への同意が必要なモデルは公開コピーから取得しますが、元のライセンスは適用されます。画像を商用に使えるかどうかは各カードに表示します。

<a id="update-or-roll-back"></a>

## 更新と巻き戻し

ACE Music は、これらのモデルと一緒に試したエンジンのバージョンを 1 つ推奨しています。別のバージョンを使うには、**設定 → 詳細設定 · 推論エンジン → sd.cpp のバージョン**を開いて**新しいバージョンを確認**を押すか、ターミナルで次を実行します。

~~~sh
acemusic picture --engines                       # installed and newest published versions
acemusic picture --engine master-1288-addada6    # install it if needed, then draw with it
~~~

新しいバージョンは GitHub の公式リリースで、GitHub が公開する SHA-256 で検証します。`~/.local/share/acemusic/sdcpp/` にほかのバージョンと並べて入り、選ぶまでは使われません。戻すときは前のバージョンを選びます。新しいバージョンを調べるのは、操作したときだけです。

自分でビルドしたものも使えます。`sd-cli` とライブラリが入ったフォルダーをこの場所に置くと、一覧に出ます。`ACEMUSIC_SD_CLI=/path/to/sd-cli` を設定すると、一覧を使わず、そのプログラムだけを使います。

<a id="add-your-own-model"></a>

## 自分のモデルを加える

sd.cpp で描けるモデルなら何でも加えられます。重みをモデルフォルダーの `sd.cpp/` に置き、隣にレシピを置きます。

~~~json
{"name": "My style", "like": "flux2-klein", "files": {"diffusion-model": "my-flux2.gguf"}}
~~~

`my-style.json` として保存すると、**アートワークを変更**と `acemusic picture --list` に `my-style` が出ます。`like` には、元になったライブラリのモデルを書きます。ステップ数、ガイダンス、サンプラー、テキストエンコーダー、デコーダーはそのモデルのものを使うので、書くのは自分のファイルだけです。元のモデルは先にダウンロードしておいてください。レシピに書いた項目は、引き継いだ値より優先されます。

ライブラリに近いモデルがない場合は、すべて自分で書きます。

~~~json
{"name": "My style", "files": {"diffusion-model": "my-flux2.gguf", "llm": "Qwen3-4B-Q4_K_M.gguf", "vae": "flux2-vae.safetensors"}, "steps": 4, "cfg": 1}
~~~

`files` には sd.cpp での各部分の名前を使います。1 ファイルのモデルは `model`、それ以外は `diffusion-model` に `llm`、`vae`、`clip_l`、`clip_g`、`t5xxl`、`tokenizer`、`llm_vision` を組み合わせます。`like` がないときは `steps` と `cfg` が必須です。モデルのページの値を書いてください。任意の項目は `license`、`side`（小さな画像向けのモデルは 512）、`options`（`sampling-method`、`scheduler`、`sigmas`、`flow-shift`、`guidance`、`extra-sample-args`、`linear-scale`、`attn-scale`）です。使えないレシピは、同じ場所に理由が表示されます。

GPU によっては量子化した重みの計算があふれ、真っ黒や真っ白の絵になります。ACE Music は空の絵に気づくと、`linear-scale` と `attn-scale` を `"0.0078125"` にして描き直します。色が崩れる場合は、モデルの `options` に 2 つとも書いてください。

<a id="the-catalog"></a>

## カタログ

`src/tools/sdcpp/families.json` に、モデルの系列、ライセンス、設定があります。変更したとき、または新しいエンジンに替えるときは次を実行します。

~~~sh
python3 src/tools/sdcpp/write_catalog.py --engine master-1282-96eeca1
~~~

Hugging Face と GitHub にサイズ、チェックサム、いいね数、日付を問い合わせ、プログラムに組み込むカタログを書き出します。そのあと、ファイル、設定、エンジンのどれかが変わったモデルは絵（動画モデルならクリップ）を作り直し、人が目で確かめます。

~~~sh
python3 src/tools/sdcpp/check_models.py draw WORK --engine /path/to/sd-cli
python3 src/tools/sdcpp/check_models.py accept WORK --device "NVIDIA H100, Vulkan"
~~~

記録は `checks.json` に残ります。現在のファイル、設定、エンジンに合う記録がないモデルがあると、テストは失敗します。設定はエンジンのモデル別の説明に合わせ、既定値に任せないでください。
