<a id="acknowledgements-and-third-party-code"></a>

# 謝辞とサードパーティのコード

[English](../../../ACKNOWLEDGEMENTS.md) · [简体中文](../../zh/docs/ACKNOWLEDGEMENTS.md) · 日本語 · [한국어](../../ko/docs/ACKNOWLEDGEMENTS.md)

<a id="acknowledgements"></a>

## 謝辞

ACE Music V1 Flash は、多くの方々の成果に支えられています。以下のプロジェクトに携わった皆様に感謝します。

| プロジェクト | このモデルに取り入れたもの |
| --- | --- |
| [Towards Looped Models Done Right](https://arxiv.org/abs/2610.23036)、[Part II](https://arxiv.org/abs/2610.06833)、[xLLM-Loop](https://github.com/ifm-ai/xllm-loop) | 入口の層（prelude）、複数回通過する共有のコア（recurrent block。各通過の前に入力を書き込む）、出口の層（coda）からなるループ型 Transformer |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-2B-Base) | ループを組み込む土台となる 2B 言語モデルのアーキテクチャ |
| [DSpark](https://arxiv.org/abs/2607.05147)（[DeepSpec](https://github.com/deepseek-ai/DeepSpec) に収録） | 複数のトークンを一度に提案するドラフトモデル |
| [YuE2](https://arxiv.org/abs/2609.33757)（[コード](https://github.com/multimodal-art-projection/YuE)） | ABC 記譜法の楽譜を使った曲の計画、音楽トークナイザーの学習方法、WildSongBench |
| [εar-VAE2](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE2) と [εar-VAE](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE) | DiT が書き込み、オーディオデコーダーが読み取る、48 kHz ステレオの潜在表現（128 チャンネル、毎秒 25 フレーム） |
| [SheetSage2](https://arxiv.org/abs/2610.05336) と [MERT-v2](https://huggingface.co/m-a-p/MERT-v2-FullSong) | カバーの基準となる楽譜への採譜（MERT-v2 は、その基盤となる音楽エンコーダー） |
| [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) | このプロジェクトの出発点となった、言語モデルで曲を計画してから DiT に渡す、ローカルで動作するプロジェクト |
| [flash-linear-attention](https://github.com/fla-org/flash-linear-attention) | PyTorch バックエンドのゲート付きデルタルールのカーネル |
| [MLX](https://github.com/ml-explore/mlx)、[vLLM](https://github.com/vllm-project/vllm)、[llama.cpp](https://github.com/ggml-org/llama.cpp) | 言語モデルを実行する 3 つのランタイム |

<a id="third-party-code"></a>

## サードパーティのコード

C++ バックエンドは、[llama.cpp](https://github.com/ggml-org/llama.cpp) とその ggml ライブラリ（MIT）を基盤としています。これらはビルド時に固定のリビジョンでダウンロードされます。`src/cpp/src` の一部は、[acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp)（MIT、`src/cpp/src/acestep.cpp.LICENSE` を参照）をもとに改変しています。Web ページでは、[abcjs](https://github.com/paulrosen/abcjs)（MIT）で楽譜を表示します。カバーの生成には、利用者自身でインストールする [SheetSage2](https://huggingface.co/m-a-p/SheetSage2)（CC BY-NC 4.0）を使用します。アートワークの描画には [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)（MIT）を使用し、画像モデルのインストール時に固定のリリースをダウンロードします。作詞モデルは固定のリリースの llama.cpp で動き、作詞モデルのインストール時にダウンロードします。オンラインの言語モデルへの接続には Earendil Works の [pi](https://github.com/earendil-works/pi)（MIT）を使用し、設定でインストールするときに固定のリリースをダウンロードします。編集画面では、[Mediabunny](https://github.com/Vanilagy/mediabunny)（MPL-2.0、`src/web/vendor/mediabunny.LICENSE` を参照）でメディアファイルを読み込みます。

<a id="composer-examples"></a>

## 作成画面のサンプル

**Flash** コレクションには、番号付きの SongBench のサンプル 200 件をそのまま収録しています。作成画面のそのほかのコレクションには、[ACE-Step 1.0](https://github.com/ace-step/ACE-Step/tree/74121a5d8a9af2fd651ba70869e78868442f6329/examples)（Apache 2.0）と [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5/tree/6d467e4b5081ccb0abf1ec1bf4fdf9051a2d34b0/examples)（[MIT の表示](../../../../src/web/step-examples.LICENSE)）のテキスト入力を使っています。プロンプトと歌詞を抜き出し、出典のラベルを付け、説明からスタイルのタグを推定しました。言語のラベルは、元のメタデータがある場合はそれを使っています。カードを使って入力されるのは説明と歌詞だけです。選択中のモデルと生成設定は変わりません。

ローカルでの評価用に、[WildSongBench](https://huggingface.co/datasets/m-a-p/WildSongBench/tree/e361b85a8d7365d3079fa9647641a87ce3c8c5b5) を、手元にある `prompts.jsonl` のコピーから `python src/tools/import_prompt_examples.py --wsb PATH` で取り込めます。次のデバッグビルドに、これらのプロンプトが **YuE2 · WSB** として含まれます。このローカルファイルは Git の管理対象外で、リリースビルドにも含まれません。

<a id="model-logos"></a>

## モデルのロゴ

オフラインのモデル選択画面では、Flash のアプリアイコン、両バージョン共通の [ACE-Step プロジェクトのロゴ](https://github.com/ace-step/ACE-Step-1.5/blob/main/assets/acestep_logo.png)、[YuE2 プロジェクトのマーク](https://map-yue2.github.io/static/brand/yue-mark.svg)を使っています。YuE2 の SVG には、元のクレジットとライセンスが含まれています。ACE-Step 1.0 のタイルは、2 つのバージョンを見分けられるようにロゴの色を反転しています。
