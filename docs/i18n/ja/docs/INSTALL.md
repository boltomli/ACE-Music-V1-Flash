<a id="install-and-models"></a>

# インストールとモデル

[English](../../../INSTALL.md) · [简体中文](../../zh/docs/INSTALL.md) · 日本語 · [한국어](../../ko/docs/INSTALL.md)

[README](../README.md#install) には、1 行でインストールする方法を載せています。このページでは、マシンごとに必要な環境、ソースからの開発、`acemusic` プログラムのパッケージ化、モデルディレクトリについて説明します。

<a id="what-you-need"></a>

## 必要なもの

| マシン | 自動で選択されるバックエンド | メモリ使用量の実測値 |
| --- | --- | --- |
| Apple silicon 搭載 Mac | 3 つのモデルすべてに MLX | ドラフトモデルを併用した 4 ビット言語モデル：7.9 GB。DiT とオーディオデコーダー：17 GB。MLX のバッファキャッシュを含みます。M5 Max で曲を生成した後に測定した値です。 |
| NVIDIA GPU、Linux | 言語モデルに vLLM、DiT とオーディオデコーダーに PyTorch | 両方のワーカーを GPU 上に常駐させます。vLLM のキャッシュ容量とメモリ割り当て率は GPU に合わせて設定されます（`--kv-cache-memory-bytes`、`--gpu-memory-utilization`）。 |
| AMD GPU、Windows | 言語モデルにキャプチャしたグラフを使うランタイム、DiT とオーディオデコーダーに PyTorch | 4 ビット言語モデルは 2.5 GiB。RX 9060 XT と ROCm 版 PyTorch で測定した値です。C++ のビルドも GGUF への変換も不要です。 |
| AMD GPU、Linux | 言語モデルに vLLM、DiT とオーディオデコーダーに PyTorch | 両方のワーカーが同じ GPU を共有します。サービスが GPU に合わせて vLLM の KV キャッシュ容量とメモリ割り当て率を設定します（16 GiB の GPU では 2 GiB と 0.5）。`--lm-backend nanovllm` は ROCm 版の wheel なしで動作します。 |
| Hygon DCU、Linux | 言語モデルに vLLM の DTK ビルド、DiT とオーディオデコーダーに PyTorch | 64 GB のカードで重みは 9.9 GB。`--lm-backend nanovllm` は DTK 版の vLLM wheel なしで動作します。[手順と精度](HYGON_DCU.md)。 |
| Moore Threads GPU、Linux | 言語モデルに MUSA 版の vLLM、DiT とオーディオデコーダーに PyTorch | 両方のワーカーが同じ GPU を共有し、公開されている DSpark ドラフトモデルを既定で使用します。MTT S5000 で言語モデルの重みは INT4 で 1.96 GiB、FP8 で 2.49 GiB、bfloat16 で 3.95 GiB、さらに 2.9 GB のドラフトモデル。C++ のビルドも GGUF への変換も不要です。[手順と精度](MUSA.md)。 |
| メモリ 10 GB の NVIDIA GPU、Windows または Linux | 上と同じ構成で、`ACEMUSIC_LOW_VRAM=1` と INT8 言語モデルを使用 | RTX 3080 で 4.2 GiB + 4.2 GiB を同時に使用 |
| メモリ 8 GB の GPU | 上と同じ構成で、`--staged` を使用 | ワーカーを 1 つずつ実行し、4.2 GiB を使用（RTX 3080 上でエミュレーション） |
| その他：Vulkan 経由で使う他の GPU、または CPU | `--backend cpp`（明示的な指定が必要） | M5 Max でドラフトモデルを併用した場合、言語モデルは F16 で 6.6 GB、8 ビットで 4.9 GB、4 ビットで 4.3 GB。DiT とオーディオデコーダー自体が使うメモリは合わせて 5.2 GB。さらに、システムが解放可能な重みファイルのページを最大 4.5 GB 使用します。他のデバイスでは未測定です。 |

NVIDIA GPU では、サービスが GPU メモリの容量に応じて精度とメモリ関連の設定を自動で選びます。Apple silicon では、ストリーミングで生成するか、曲を最後まで書いてからレンダリングするかを自動で選びます。`acemusic hardware` で選択結果を確認できます。変更方法は [サービスガイド](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu) を参照してください。

バックエンドはプラットフォームに応じて選ばれます。Apple silicon では MLX、それ以外では PyTorch を使用し、環境に vLLM があれば vLLM も使用します。`--backend` と `--lm-backend` でこの選択を上書きできます。C++ のパッケージ作成ワークフローでは、Metal、Vulkan、CPU 向けのワーカープログラムをビルドします。`--lm-backend transformers` は、標準の Transformers で言語モデルを実行します。vLLM や MLX を使わず、Transformers が対応する任意のデバイスで動作します（`--lm-device`。デフォルトでは `cuda`、次に `mps`、最後に `cpu` を選択）。速度は遅めですが移植性の高いベースラインで、アテンションのバックエンド選択も Transformers 自体に任せます。`--lm-backend nanovllm` は、独自に実装した Qwen3.5 のバックボーンを実行します。デコード処理は、キャプチャした単一の HIP グラフとして動作します（プリフィルには AOTriton、デコードには実行時のキャッシュ長を読み取る Triton カーネルを使用）。線形層は読み込み時に 4 ビットにパックされます（`--bits 8` では bfloat16 により近い丸め結果を保ち、`--bits 16` では bfloat16 をそのまま使います）。ROCm 環境の AMD GPU ではこれが最速の選択肢で、重みのビット幅が同じ llama.cpp に対して 1.2× の速度を実現し、サンプリング設定も同じものを維持します。AMD GPU 向けの vLLM には Windows 版がないため、Windows ではサービスが `--lm-backend nanovllm` を選択します。この場合、C++ のビルドも GGUF への変換も不要です。Linux では `--lm-backend vllm` を選択し、後述の ROCm 版 wheel を使います。`ACEMUSIC_AUTO_CONFIG=0` を設定すると、すべての項目を手動で選べます。`--lm-backend nanovllm` や `cpp` も、希望する環境で引き続き実行できます。Linux では、`acemusic setup` が AMD GPU 用に後述の ROCm 版 vLLM を自動でインストールします。Windows では、AMD GPU を検出すると処理を停止し、代わりに準備する環境を案内します（[Windows での AMD GPU](#amd-gpu-on-windows) を参照）。Windows の手順は、CPython 3.14 x64 上で `torch 2.14.0+rocm10.1.0` と `rocm-sdk-*` 10.1.0 の wheel を使って確認されています。測定結果はバックエンドの README を参照してください。

Moore Threads の GPU には自動構成も `acemusic setup` の経路もありません。サービスは NVIDIA、Apple、AMD のカードだけを認識するため、処理を停止して [Moore Threads GPU（MUSA）](MUSA.md) を案内します。そのページでは、自分で用意した環境に PyTorch の MUSA ビルド、vLLM の MUSA ビルド、MATE の演算ライブラリを pip で導入します。本ページには uv や requirements の手順はありません。その環境で `ACEMUSIC_PYTHON` を設定してください。サービスは vLLM と PyTorch を自ら起動し、`drafter/` にある公開済みのドラフトモデルを既定で使用します。MTT S5000 では bfloat16、FP8、INT4（`lm-int4`）のいずれも動作し、Moore Threads の最適化版 vLLM ビルドに含まれるネイティブ MP31 W4A16 カーネルを使うと INT4 が最速かつ最小になります。

ネイティブクライアントは uv で Python 環境を準備します。開発には Python 3.12 以降が必要です（Windows の vLLM は 3.13、Linux または Windows の ROCm は 3.14）。CLI のビルドには Rust 1.89 以降、デスクトップアプリのビルドには 1.90 以降が必要です。ディスク容量は、4 つのモデルディレクトリに約 13 GB、加えて推論環境の分が必要です。

<a id="install"></a>

## インストール

Windows では、管理対象の Python と仮想環境を別のドライブに置けます。デスクトップアプリでは、セットアップの **Python 環境**でフォルダーを選びます。コマンドラインでは、初回インストール前にユーザー環境変数 `ACEMUSIC_RUNTIME_DIR` に `D:\ACE\runtime` などの短くて書き込み可能な絶対パスを指定します。その後、PowerShell を開き直します。既存のファイルは移動せず、モデルの保存先も変わりません。

uv のダウンロードキャッシュも同じフォルダーに入ります。別の場所に置くには `UV_CACHE_DIR` を指定します。この変数を引き継ぐ他の uv コマンドにも適用されます。

初回は次の 1 行で、`acemusic` プログラム、Python 環境、GPU に合ったモデルをインストールできます。インストール先に CLI がすでにある場合はプログラムだけを置き換え、実行中のサービス、設定、モデルには手を加えません。

```sh
curl -fsSL https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest/download/install.sh | sh    # macOS (Apple silicon), Linux (x86-64)
```

```powershell
irm https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest/download/install.ps1 | iex         # Windows
```

続いて `acemusic run "Warm jazz piano" -o piano.flac` を実行します。スクリプトの実体は [install.sh](../../../../src/tools/install.sh) と [install.ps1](../../../../src/tools/install.ps1) です。ダウンロードしたファイルを公開済みのチェックサムと照合し、PATH やシェルの起動ファイルは変更しません。

デスクトップクライアントは `src/desktop/` にあり、既存のWeb ページを再利用します。CLI とデスクトップは、1 つの Rust サービスと、uv で管理する複数の Python 環境を共有します。ネイティブ版のインストール、初回起動、対応プラットフォーム、開発用ビルドについては、[デスクトップと環境のセットアップ](desktop.md) を参照してください。

以下は、ソースから開発する場合の手順です。

```sh
git clone https://github.com/ACE-Music/ACE-Music-V1-Flash.git
cd ACE-Music-V1-Flash
```

次に、マシンに合った構成をインストールします。[uv](https://docs.astral.sh/uv/) を使う場合は、次のコマンドを実行してください。

| マシン | コマンド |
| --- | --- |
| Apple silicon 搭載 Mac | `uv sync --extra mlx` |
| NVIDIA GPU 搭載 Linux | `uv sync --managed-python --extra pytorch --extra vllm`（システムの Python を使う場合は、vLLM の Triton 用にヘッダー（`python3-dev` など）も必要です） |
| NVIDIA GPU 搭載 Windows | `uv sync --extra vllm`（Python 3.13） |
| AMD GPU 搭載 Linux | 以下の 3 つのコマンド（Python 3.14） |
| AMD GPU 搭載 Windows | 後述の [Windows での AMD GPU](#amd-gpu-on-windows) を参照（Python 3.14） |
| Hygon DCU 搭載 Linux | uv の extra はありません。pip で DTK 環境を先に準備します。[Hygon DCU](HYGON_DCU.md) を参照してください（Python 3.12、DTK 26.04 では 3.11） |
| Moore Threads GPU 搭載 Linux | uv の extra はありません。pip で MUSA 環境を先に準備します。[Moore Threads GPU（MUSA）](MUSA.md) を参照してください |
| C++ バックエンド | `uv sync` を実行し、対応する [ビルド済み C++ プログラム](../acemusic/backend/README.md#run-the-c-backend) をインストールして、GGUF の重みを準備します。 |

pip でも同じ extras を指定できます。例：`pip install -e ".[mlx]"`。

`uv.lock` は、Python 3.13 上の Linux（x86-64 と aarch64）、Apple silicon の macOS、Windows x64 で共通です。これらは、すべての依存パッケージが wheel を公開している環境です。`torch` と `bitsandbytes` には s390x や Intel Mac 向けの wheel がないため、`pyproject.toml` の `[tool.uv] environments` で依存関係の解決対象をこれらの環境に絞っています。Intel Mac はロックの対象外です。対象の環境では、Python 3.12 以降も引き続き動作します。

AMD GPU 搭載 Linux では、このリリースで動作確認した ROCm 版 vLLM をインストールします（ROCm 版 PyTorch も同時にインストールされます）。その後、それらを削除せずにパッケージをインストールしてください。このマシンでは、サービスが言語モデル用にこのランタイムを選択します。

```sh
uv venv --python 3.14
uv pip install "vllm==0.34.0rc1.dev1108+gf8b29fab4.rocm100" \
  --extra-index-url https://wheels.vllm.ai/rocm/f8b29fab414884206460fe63b983ca34fc6e3e9b/rocm100/
uv sync --inexact
```

コマンドは GPU を自動で検出します。カーネルが `/sys/class/drm` に公開する情報から、ベンチマークと同じ値（`vendor`、`mem_info_vram_total`、`product_name`）を読み取るため、あらかじめ ROCm ツールを `PATH` に追加する必要はありません。`--backend` や `--lm-backend` を指定しない場合、サービスは `--backend pytorch --lm-backend vllm` を選択し、GPU に合わせて KV キャッシュ容量と vLLM のメモリ割り当て率を設定します。選択された構成は `acemusic hardware` で確認できます。このマシンでは、`acemusic setup`（1 行のインストールとデスクトップアプリも同様）が同じ環境を自動で準備します。ソースのチェックアウトから使う場合は、`ACEMUSIC_PYTHON` に上記環境の Python を指定するか、その環境を `.venv` として持つチェックアウトからコマンドを実行してください。システムへの ROCm のインストールは不要です。`ROCM_HOME` も `ROCM_PATH` も設定されていなければ、ワーカーが `ROCM_HOME` を PyTorch の wheel に含まれる ROCm SDK に設定します。vLLM のインポート時に、AITER がこの値を読み取ります。

これらのコマンドでインストールするのは Python の推論パッケージのみです。Rust のコンパイルやインストールは行いません。コマンド本体は `cargo build --release --locked` で別途ビルドしてください。Python 環境を有効にして `./target/release/acemusic` を使うか、`ACEMUSIC_PYTHON` にそのインタープリターを明示的に指定します。Windows では、実行ファイルは `target\release\acemusic.exe`、Python は `.venv\Scripts\python.exe` です。

<a id="amd-gpu-on-windows"></a>

### Windows での AMD GPU

Windows には vLLM のビルドがないため、言語モデルにはキャプチャしたグラフを使うランタイム、DiT とデコーダーには PyTorch を使います。どちらも ROCm 版 PyTorch 上で動作します。この環境は手動で準備してください。`acemusic setup` のインストール対象は NVIDIA CUDA 用の構成です。ロックされた Windows 向けの依存関係には ROCm 版 PyTorch も Python 3.14 向けのビルドも含まれていないため、AMD GPU を検出するとダウンロードせずに停止します。

このリリースで動作確認した組み合わせは、`torch 2.14.0+rocm10.1.0`、同じ ROCm バージョンの `torchvision`/`torchaudio`、`rocm-sdk-*` 10.1.0 の wheel、CPython 3.14 x64、`triton-windows` 3.9 です。GPU に合った ROCm 版 wheel から PyTorch をインストールし、続いて同じ環境にパッケージをインストールします。

```sh
uv venv --python 3.14
# install the ROCm build of PyTorch (torch, torchvision, torchaudio) into .venv here
uv pip install -e ".[pytorch]"
```

この extra は、DiT のゲート付きデルタルールに使う `flash-linear-attention` を追加します。`causal_conv1d` は任意で、DiT の畳み込みと言語モデルの短い畳み込みの両方に使われます。インストールしない場合は、どちらも速度の遅い PyTorch の処理経路を使います。`src/tools/install_causal_conv1d_rocm_win.py` を実行すると、環境内の ROCm SDK を使ってビルドできます。

続いて、そのインタープリターをプログラムに指定し、サービスを起動します。

```powershell
$env:ACEMUSIC_PYTHON = "$PWD\.venv\Scripts\python.exe"
./target/release/acemusic.exe service start --models /path/to/models --out /path/to/songs
```

`--backend` や `--lm-backend` を指定しない場合、このマシンではサービスが `--backend pytorch --lm-backend nanovllm` を選択するので、上記の ROCm 環境だけで実行できます。選択された構成は `acemusic hardware` で確認できます。`python -m acemusic.generate` を直接実行すると、選択はインタープリター側に委ねられます。vLLM をインポートできれば vLLM を使い、それ以外では PyTorch をインポートできればこのランタイムを使います。環境の確認は言語モデルの読み込み時に行われます。`python -c "import torch; print(torch.version.hip, torch.cuda.get_device_name(0))"` を実行すると、HIP のバージョンと Radeon の名前が表示されるはずです。

<a id="the-acemusic-program"></a>

### `acemusic` プログラム

`acemusic` は、Rust で書かれたネイティブプログラムとして、Python パッケージとは別に配布されます。コマンドラインとサービスの両方を担い、HTTP、Web ページ、キュー、曲の状態、ライブラリ、プロンプト、設定、モデルプロセスの起動と停止を扱います。モデル、そのオプション、オーディオ処理は、パッケージをインストールした環境の Python で実行されます。曲とそのイベントは JSON/JSONL ファイルに保存されます。各曲には、計算用ファイルと同じ場所に `session.json` も保存されます。

```sh
acemusic service start --models /path/to/models --out /path/to/songs
# Once the models are ready, the command returns:
acemusic run "Warm jazz piano" -o piano.flac --json
```

`acemusic setup` は、uv で対応する推論環境をインストールします。このときモデルは読み込みません。ローカルでサービスを起動する際も、必要に応じて環境を準備します。`ACEMUSIC_PYTHON=/path/to/env/bin/python` で、開発者が管理するインタープリターを選べます。既存のサービスとの通信、状態確認、組み込みのサンプル一覧の表示には、ローカルの Python もセットアップも不要です。Linux の AMD GPU では、CUDA 環境の代わりに上記の ROCm 版 vLLM をインストールします。Windows の AMD GPU では処理を拒否します。[Windows での AMD GPU](#amd-gpu-on-windows) の手順に従い、`ACEMUSIC_PYTHON` を設定してください。ROCm 環境のセットアップでは、まず C ライブラリのヘッダーを備えた C コンパイラーがあるかを確認します。Triton が言語モデルのカーネルをビルドするために必要です。Ubuntu と Debian では `sudo apt install gcc` で両方が入ります。自動インストールに失敗した場合も、`ACEMUSIC_PYTHON` を使う上記の手動の方法は引き続き使えます。

ネイティブプログラムのビルドには Rust 1.89 以降が必要です（[rustup](https://rustup.rs)）。一般の利用者はビルド済みのプログラムをインストールします。`cargo build --release --locked` の実行後、`python src/tools/build_native_archive.py` でパッケージ化し、チェックサムファイルをアーカイブと同じ場所に置いてインストールしてください。

```sh
sh src/tools/install.sh --archive /path/to/acemusic-darwin-arm64.tar.gz   # Linux: acemusic-linux-x86_64.tar.gz
sh src/tools/install.sh --rollback      # put back the program the last install replaced
```

Windows のアーカイブは `acemusic.exe` を含む zip 形式で、`install.ps1` を使ってインストールします（Windows PowerShell 5.1 または PowerShell 7）。

```powershell
powershell -ExecutionPolicy Bypass -File src/tools/install.ps1 -Archive C:/path/to/acemusic-windows-amd64.zip
powershell -ExecutionPolicy Bypass -File src/tools/install.ps1 -Rollback
```

ソースのチェックアウトから `-Archive` を指定せずに `install.ps1` を実行すると、`cargo build --release --locked` でプログラムをビルドし、その結果をインストールします（Rust と MSVC ビルドツールが必要です）。

どちらのスクリプトも `~/.local/bin`（Windows では `%USERPROFILE%/.local/bin`）に書き込みます。`--prefix DIR`、`-Prefix DIR`、`ACEMUSIC_INSTALL_DIR` で別のディレクトリを指定できます。以前のプログラムは保持し、`PATH`、シェル設定、モデル、曲は変更しません。スクリプトはプログラム本体をインストールし、`acemusic setup` が Python と依存関係を準備します。モデルは `acemusic download` で取得します。インストール中に稼働しているサービスは、停止して再起動するまで、起動時のプログラムを使い続けます。

`acemusic service start` は、常にターミナルから切り離したバックグラウンドプロセスを起動します。モデルの準備が整うまで待った後、ターミナルに制御を戻します。この待機中に Ctrl-C を押すと、クライアントだけが終了し、サービスは動き続けます。フォアグラウンドでログを表示するには `acemusic serve` を使います。そのサービスは Ctrl-C で終了できます。`acemusic service stop` は、どちらのモードのサービスも終了します。

[コマンドリファレンス](../skills/acemusic/references/cli.md) と [サービスガイド](../skills/acemusic/references/service.md) を参照してください。

<a id="models"></a>

## モデル

Apple silicon では、Flash、ACE-Step の両バージョン、YuE2 が同じ MLX 環境を使います。ソースからの場合は `mlx` の extra をインストールします。以下に出てくるモデルごとの Torch 用 extra は、PyTorch でインストールする場合のものです。元のモデルファイルをそのまま使えるため、バックエンドを切り替えても重みの変換は不要です。SheetSage2 は別の環境で動作します。

MLX では、ACE-Step 1.5 の 0.6B LM に加え、メモリが 24 GiB 以上の Mac で、LM の線形層に自動で 8 ビットを使います。24 GiB 未満では、ACE-Step 1.5 を段階的に実行します。段階実行時の 4B LM と YuE2 は、16 GiB 以上なら 8 ビット、それ未満なら 4 ビットです。これらの基準は推定値です。`--bits 4`、`--bits 8`、`--bits 16` で上書きできます。量子化はメモリ上だけで行い、オーディオモデルとファイルは変更しません。ACE-Step 1.0 には音楽 LM がありません。Torch を使うには `--backend pytorch` を指定します。NVIDIA のカードでは、ACE-Step 1.5 と YuE2 の言語モデルは vLLM で動きます。vLLM はセットアップでモデルと一緒にインストールされ、動かない環境では Transformers を使います。重みは 16 ビットのまま、または 8 ビットにして、オーディオモデルと一緒にカードに置けるほうを選びます。小さいカードでは両者が交互に使い、言語モデルは 8 ビット、それでも収まらなければ 4 ビットになります。ここでも `--bits` で指定でき、ファイルは変更しません。内蔵の C++ バックエンドは Flash 専用です。[audio.cpp](AUDIOCPP.md) は、互換性のある GGUF モデル用の別のバックエンドです。用途に合わせた選び方は[モデルガイド](MODELS.md)を参照してください。

すべてのバックエンドは、共通のモデルディレクトリを読み込みます。保存済みの設定があればその場所を使い、なければソースのチェックアウトでは `models/`、パッケージ版では `~/.local/share/acemusic/models/` を使います。`--models` で上書きできます。Web ページのフォルダー設定からも変更できます。

Flash のデフォルトは midpoint 法の 16 ステップです。カバー用の採譜には、セットアップで SheetSage2 と MERT を追加するか、次のコマンドを実行します。

```sh
acemusic download --sheetsage2
acemusic setup --sheetsage2
```

YuE2 は、曲全体をレンダリングしてから再生します。グラフィックスカードで動かすには 8 GB のメモリが必要です。20 GB 未満では 2 つのモデルが交互に GPU を使い、待機中のモデルはコンピューターのメモリに置かれます。約 7 GB を空けておいてください。メロディーとコード、メロディーのみ、ABC を使わない直接生成から選べます。テンポ、調、拍子は説明に含めてください。

```sh
acemusic setup --model yue2
acemusic service start --model yue2
```

[YuE2 の重み](https://github.com/multimodal-art-projection/YuE/blob/main/MODEL_LICENSE)のライセンスは CC BY-NC 4.0 で、個人クリエイター向けの追加許諾があります。PyTorch をソースから使う場合は、いつもの sync コマンドに `--extra yue2` を追加します。デバイス専用の PyTorch を手動でインストールした場合はそのまま残し、tiktoken がなければ追加してください。SheetSage2 は専用の Python 3.11 環境を使います。

オプションのモデルでは、目標の長さを空欄にするか `-1` を入力すると、長さが自動で決まります。YuE2 は終了トークンで止まり、最長は 360 秒です。ACE-Step 1.5 は、LM が長さを計画してから 1 秒あたり 5 個のコードを生成します。ACE-Step 1.0 は、曲のシードを使って 30〜240 秒の範囲から長さを決めます。いずれも最大の長さを設定して制限できます。長さを固定するには、秒数を正の整数で入力してください。

**ACE-Step 1.5（オプション）**

デスクトップのセットアップで ACE-Step 1.5 を選びます。単独でも Flash との併用でもかまいません。デフォルトの 4B LM、XL SFT DiT、共有のテキストエンコーダー、公式 VAE には 18.58 GiB が必要です。

コミュニティ版のデコーダーを使うには、セットアップで [ScragVAE](https://huggingface.co/scragnog/Ace-Step-1.5-ScragVAE) を選ぶか、`setup` と `service start` の両方に `--step-vae scragvae` を渡します。元に戻すには設定で切り替えるか、`--step-vae official` を使います。デコーダーごとにフォルダーが分かれており、両方をインストールしても選択は保持されます。

セットアップは、選択したファイルを Hugging Face からダウンロードし、PyTorch では 1.5 の全構成で共用する独立した環境を準備します。管理対象の環境は uv のキャッシュを再利用します。開発者が明示的に指定したインタープリターは確認するだけで、変更しません。PyTorch をソースから使う場合は `step15` の extra を使います。コマンドラインでインストール内容を確認したり、モデルを実行したりするには、次のコマンドを使います。

```sh
acemusic download --model ace-step-1.5 --dry-run --json
acemusic setup --model ace-step-1.5
acemusic service start --model ace-step-1.5
```

小さいほうの LM は `--step-lm 0.6B` で選びます。`--step-dit` に `turbo`、`sft`、`xl-turbo`、`xl-sft` を指定して繰り返すと、複数の重みをインストールできます。同時に使える DiT は 1 つです。Turbo はガイダンスなしの 8 ステップ、SFT はガイダンス 7 の 50 ステップです。LM は CFG なしで動作します。長さは 10〜600 秒の整数で指定します。空欄にすると LM が決めます。ABC の出力と録り直しには Flash を使ってください。

カバーを作るには、ライブラリの曲を**参照曲**にドラッグするか、`acemusic run "jazz" --cover song.wav` を実行します。ACE-Step 1.5 は録音を 5 Hz の音楽コードに変換し、LM を使いません。採譜も不要です。Flash と YuE2 は曲の ABC 楽譜に沿って生成します。楽譜がなければ、セットアップで SheetSage2 をインストールして採譜してください。ACE-Step 1.0 はカバーに対応していません。

ACE-Step 1.5 では、作成画面でストリーミングを有効にすると、曲の完成前から聴けます。CLI ではデフォルトでストリーミングします。一括でレンダリングするには `--whole-song` を使います。ストリーミングでは、どのウィンドウにも曲全体と同じ DiT の時間がかかるため、Turbo の DiT をお勧めします。Mac で SFT を使う場合は、一括レンダリングのほうが早く終わります。短い曲は 1 つのウィンドウに収まることがあります。`--staged` を付けると、1.5 はコードの生成を終えてから DiT を読み込みます。

**ACE-Step 1.0（オプション）**

セットアップで ACE-Step 1.0 を選びます。セットアップは設定から開き直せます。7.71 GiB をダウンロードし、PyTorch では別の環境を準備します。PyTorch をソースからインストールする場合は `--extra step15 --extra step10` を使います。テキストエンコーダーと DiT が 10〜240 秒の曲全体を一括で生成します。このモデルには音楽 LM がありません。歌詞の正規化は簡略化されており、中国語はピンインに変換します。

```sh
acemusic download --model ace-step-1.0 --dry-run --json
acemusic setup --model ace-step-1.0
acemusic service start --model ace-step-1.0
```

モデルの組み合わせと LM の精度を明示的に選ぶには、曲の生成を実行する前にサービスを起動します。

```sh
acemusic service start --models /path/to/models --backend mlx --bits 4
```

MLX と PyTorch/vLLM では、`--target`、`--drafter`、`--dit`、`--decoder` に個別のパスを指定することもできます。`run` は、そのサービスが読み込んだモデルを使います。互換性のある重み、バックエンドごとの精度、ポート、設定、終了方法については [サービスガイド](../skills/acemusic/references/service.md) を参照してください。`acemusic download` は、このコンピューターの設定で読み込まれるモデルを Hugging Face または ModelScope から取得します。

| ディレクトリ | 内容 |
| --- | --- |
| `lm/` | 言語モデル、そのトークナイザー、ループの重み |
| `drafter/` | 言語モデルを高速化する DSpark ドラフトモデル |
| `dit/` | DiT とそのテキストトークナイザー |
| `decoder/` | Flash のオーディオデコーダー |
| `step10/` | ACE-Step 1.0 の UMT5、DiT、MusicDCAE、ボコーダー |
| `step15/` | ACE-Step 1.5 の LM、DiT、Qwen3-Embedding、VAE |
| `yue2/`、`yue2/vae/` | YuE2 のモデル、トークナイザー、検証済みの推論コード |
| `sheetsage2/` | オプションの採譜モデルと環境 |
| `gguf/` | C++ バックエンド用に変換したファイル |

Apple silicon では、MLX が `drafter/` の完全なモデルを使います。NVIDIA では、デフォルトの vLLM 構成は言語モデルだけで曲を生成します。オプションの推測デコードを有効にするには、`acemusic setup --with-drafter` を実行してください。セットアップは、完全なドラフトモデルから音楽用の語彙をローカルで準備し、次回サービスが自動起動するときに、対応する言語モデルで使えるようにします。検証済みのリリースでは、対象の言語モデルの精度に対応する BF16 ドラフトモデルを `drafter/` に用意しています。

<a id="download-sources"></a>

### ダウンロード元

ネットワークによっては、Hugging Face や GitHub に接続できない、または非常に遅いことがあります。ACE Music はダウンロードの開始時に公式の配布元とミラーを同時に試し、公式が正常に応答すれば公式を使います。途中で切断された場合、リクエスト過多で拒否された場合、速度が 256 KB/s を下回り続ける場合は、別の配布元で続きから再開します。**ミラー**を選ぶとミラーを優先し、**公式**を選ぶとミラーには接続しません。セットアップ、または**設定 → 一般 → ダウンロード元**で選べます。コマンドでは `ACEMUSIC_DOWNLOAD_SOURCE=auto|official|mirror` で指定します。

| 内容 | 公式 | ミラー |
| --- | --- | --- |
| ACE Music V1 Flash | Hugging Face | ModelScope、hf-mirror.com |
| その他のモデル | Hugging Face | hf-mirror.com |
| llama.cpp、stable-diffusion.cpp、audio.cpp、pi、uv、Python、アプリの更新 | GitHub | gh-proxy.com、ghproxy.net |
| Python パッケージ | PyPI | Alibaba Cloud、清華大学 |
| Windows 用 PyTorch | download.pytorch.org | Alibaba Cloud、南京大学 |

どこから取得しても、ファイルは公開されているチェックサムと照合し、アプリの更新は署名も確認します。アクセストークンは発行元のハブにだけ送るため、プライベートリポジトリには公式の配布元が必要です。システムのプロキシと `HTTPS_PROXY` が使われ、`HF_ENDPOINT` で独自の Hugging Face ミラーを指定できます。AMD GPU 用の ROCm パッケージにはミラーがありません。

## LoRA

実行中のモデルの横にある **LoRA ＋** から Hugging Face のコミュニティを開きます。対応する重みをダウンロードし、サービスを実行するマシン上の `.safetensors` ファイルまたは PEFT フォルダーの絶対パスを貼り付けます。Flash には LM 用（編曲・メロディー・歌唱）、DiT 用（音色と音質）、またはその両方を 1 つずつ使えます。YuE2 には LM 用、ACE-Step 1.0 と 1.5 には DiT 用を選びます。1.5 はサイズとバージョンも合わせてください。

標準の線形 LoRA を一度に 1 つ使えます。Flash では 2 つのモデルに 1 つずつ使えます。Flash の DiT 用 LoRA には PyTorch または MLX のオーディオバックエンドが必要です。強度は 0 より大きく 2 以下で、初期値は 1 です。読み込みと解除でサービスが再起動し、モデルを切り替えると解除されます。曲には LoRA 名と強度が残ります。再開時は同じ重みと強度に戻してください。

コマンドラインでは `acemusic service start --lora /path/to/style.safetensors --lora-scale 0.75` で起動できます。Flash の DiT には `--dit-lora /path/to/sound.safetensors --dit-lora-scale 0.75` を追加します。`--lora` の有無は問いません。変更するときもコマンドラインから再起動してください。Flash の C++ バックエンドには Python パッケージ `gguf` も必要です。

<a id="if-flash-fails-to-warm-up"></a>

## Flash のウォームアップに失敗した場合

メモリ不足やグラフィックスドライバーのエラーでモデルが起動しないとき、ACE Music はより軽い設定で自動的に起動し直します。まずドラフトモデルなしで、次にモデルが順番にグラフィックカードを使う設定で、最後にインストール済みの小さい言語モデルで試します。動いた設定は、ドライバー、設定、バージョンが変わるか、グラフィックメモリの空きが増えるまで使われます。ページのモデルの状態をクリックすると、原因を確認したり、おすすめの設定をもう一度試したりできます。

モデルの切り替えに失敗すると、前の選択に戻ります。通知または設定でサービスログの場所を確認してください。フォアグラウンドで実行中の場合は端末の出力を確認します。

- **Linux、NVIDIA。** `Failed to find C compiler` は C コンパイラーが入っていないことを示します。Ubuntu と Debian では `sudo apt install gcc` を実行して、もう一度試してください。FlashInfer のサンプリング処理をビルドするときに `nvcc fatal: Unknown option '--compress-mode=size'` が出たら、ログのコンパイラのパスを使って `--version` を実行してください。Flash は `FLASHINFER_NVCC`、`CUDA_HOME`、`CUDA_PATH`、`PATH` の順で調べます。判定できない場合は、新しいサービスを起動する前に `VLLM_USE_FLASHINFER_SAMPLER=0` を設定して標準のサンプリングを試せます。明示した設定が優先されます。
- **Windows。** エラーに `libtorchcodec_core5.dll` と `av_channel_layout` が含まれる場合、起動に使った端末で `where.exe ffmpeg` と `where.exe avutil-57.dll` を実行し、パスと `ffmpeg -version` の結果を記録します。複数ある場合は、新しい端末の PATH に互換性のある FFmpeg を一つだけ残して再試行します。元の DLL はそのままにしてください。
