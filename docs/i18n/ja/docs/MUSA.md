<a id="moore-threads-gpus-musa"></a>

# Moore Threads GPU（MUSA）

[English](../../../MUSA.md) · [简体中文](../../zh/docs/MUSA.md) · 日本語 · [한국어](../../ko/docs/MUSA.md)

MUSA は Moore Threads の計算プラットフォームです。このガイドでは、Linux x86-64 上の単一 **MTT S5000（80 GB）** において、ビルド済み MUSA コンテナイメージ（`registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217`）と Moore Threads の最適化版 vLLM（[MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)、`v0.32.0_opt` ブランチ）を用いて ACE Music V1 Flash を構築し、性能を再現する手順を説明します。

MUSA 向けオーディオ高速化モジュール（`acemusic/backend/pytorch/musa/`）と vLLM MUSA 連携は本リポジトリーに標準搭載されているため、外部パッチや重み変換は不要です。公式 Hugging Face チェックポイント（`lm-fp8`、`lm-int4`、`lm`、`drafter`、`dit`、`decoder`）がそのまま動作します。

サービスが MUSA 環境を自動用意することはありません。`acemusic setup` は固定の NVIDIA CUDA 環境を導入するため Moore Threads カードでは停止してこのページを案内し、`acemusic hardware` も同じ説明を表示します。以下でコンテナまたは Python 環境を用意し、Rust CLI／サービスを使う場合はそのインタープリターを `ACEMUSIC_PYTHON` に指定してください。

<a id="measured-performance-on-mtt-s5000-single-gpu"></a>

## MTT S5000（単一 GPU）での実測性能

4 曲ストリーミングベンチマーク（`suite-v3`、`ab3` 15 ステップ、単一カード、公式の未変更チェックポイント + 公開済み `drafter/`）。他マシンとの比較や詳細は [結果](RESULTS.md#speed) と [バックエンド README](../acemusic/backend/README.md) を参照してください。

| 公式チェックポイント | 重み容量 | 最初のオーディオ（楽譜なし） | 最初のオーディオ（楽譜あり） | 曲全体（平均長） | RTF（楽譜なし）↓ | RTF（楽譜あり）↓ | 音楽トークン/秒 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lm-fp8` *（速度図の構成）* | 2.49 GiB | **2.9 s** | **5.9 ± 0.7 s** | 21.5 ± 1.8 s（194 s） | **0.095** | **0.111 ± 0.004** | 276 |
| `lm-int4` | 1.96 GiB | **3.0 s** | **5.8 ± 0.9 s** | 21.4 ± 2.5 s（207 s） | **0.090** | **0.104 ± 0.004** | 293 |
| `lm`（BF16） | 3.95 GiB | 3.2 s | 6.0 ± 0.4 s | 22.1 ± 3.7 s（187 s） | 0.103 | 0.118 ± 0.006 | 255 |

既定の `midpoint` 16 ステップサンプラーでは、公式 `lm-int4` が **3.0 s**（楽譜なし）/ **5.9 ± 0.6 s**（楽譜あり）、**RTF 0.105 / 0.119**、**256 音楽トークン/秒** です。

MTT S5000 上で `src/tools/dev/check_pytorch_audio.py`（256 フレーム）を用いて標準 PyTorch（`ACEMUSIC_MUSA_AUDIO_OPT=0`）と比較した SNR：

- **`MusaFlashDiT`**：純 BF16（`ACEMUSIC_DIT_FP8=none`）で **41.20 dB**（`ab3`）/ **42.49 dB**（`midpoint`）、既定の FP8 MLP（`ACEMUSIC_DIT_FP8=mlp_only`）で **31.11 dB**（`ab3`）/ **32.06 dB**（`midpoint`）。
- **`MusaFlashAudioDecoder`**：標準 FP16 に対して **42.95 dB**（FP32 に対して **36.71 dB**）。

<a id="prerequisites"></a>

## 前提条件

- Linux x86-64 上の MTT S5000（80 GB）。Moore Threads の[インストールガイド](https://docs.mthreads.com/musa-sdk/version-5.2.0/install_guide)に従い、ドライバー（`mthreads-gmi`）と MUSA コンテナランタイム（`--runtime=mthreads`）を導入済みであること。
- 公式モデル用に約 15 GB の空きディスク容量、加えてコンテナイメージとカーネルキャッシュ用の領域。

<a id="1-start-the-s5000-container-and-install-vllm-mt"></a>

## 1. S5000 コンテナを起動し `vLLM-MT` を導入

MUSA SDK 5.2.0、`torch`/`torch_musa`、Triton、MATE を同梱するビルド済み S5000 コンテナを取得し、共有メモリと永続キャッシュをマウントして起動します。

```sh
docker pull registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217

docker run -it --rm \
  --runtime=mthreads \
  --shm-size=16g \
  -e MTHREADS_VISIBLE_DEVICES=0 \
  -v /path/to/work:/workspace/work \
  -v /path/to/models:/models \
  -v /path/to/cache:/root/.cache \
  registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217 \
  bash
```

コンテナ内で [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT) の `v0.32.0_opt` ブランチを導入し、ネイティブ MP31 W4A16・FP8・融合演算・語彙スライス DSpark カーネルをビルドします（約 35 秒）。

```sh
git clone --branch v0.32.0_opt --single-branch https://gitee.com/MooreThreads/vLLM-MT.git /opt/vllm-mt
cd /opt/vllm-mt
pip install --no-deps --no-build-isolation -e .
rm -rf /usr/local/lib/python3.10/dist-packages/vllm
```

<a id="2-install-ace-music-v1-flash-and-download-official-weights"></a>

## 2. 本パッケージの導入と公式モデルのダウンロード

コンテナの MUSA PyTorch スタックを上書きしないよう `--no-deps` で本リポジトリーを導入し、`py3langid` を確認した上で公式モデルをダウンロードします。

```sh
cd /workspace/work
git clone https://github.com/ACE-Music/ACE-Music-V1-Flash.git
cd ACE-Music-V1-Flash
pip install --no-deps --no-build-isolation -e .
python3 -c "import py3langid" 2>/dev/null || pip install --no-deps py3langid

hf download ACE-Music/ACE-Music-V1-Flash --local-dir /models/ACE-Music-V1-Flash
```

PyTorch が MUSA GPU を認識し、`vLLM-MT` がネイティブ MP31 拡張を読み込めていることを確認します。

```sh
python3 -c "import torch, torch_musa; print(torch.__version__, torch.musa.is_available(), torch.musa.get_device_name(0))"
python3 -c "import vllm; from vllm import _musa_ops as m; print(vllm.__file__, m.is_available(), m.is_mp31_available())"
```

`torch.musa.is_available()` と `m.is_mp31_available()` がともに `True` になれば正常です。

<a id="3-generate-songs-or-reproduce-the-benchmark"></a>

## 3. 曲の生成とベンチマークの再現

公式 `lm-fp8` を使って Python から直接ストリーミング生成を実行できます（INT4 や BF16 を使う場合は `--target` を `${MODELS}/lm-int4` や `${MODELS}/lm` に変更してください）。

```sh
export MUSA_VISIBLE_DEVICES=0
export MODELS=/models/ACE-Music-V1-Flash

python3 -m acemusic.generate \
  --backend pytorch --lm-backend vllm \
  --models "${MODELS}" \
  --target "${MODELS}/lm-fp8" \
  --drafter "${MODELS}/drafter" \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296 \
  --caption "Warm acoustic indie folk song with guitar and soft vocals" \
  --abc --out /workspace/work/runs
```

Rust CLI、Web ワークベンチ、および `acemusic profile` の 4 曲ベンチマーク（[PROFILE.md](PROFILE.md) 参照）を実行するには、Rust で `acemusic` をビルドし、コンテナの Python を `ACEMUSIC_PYTHON` に指定します。

```sh
cargo build --release --locked

export ACEMUSIC_PYTHON="$(which python3)"
export MUSA_VISIBLE_DEVICES=0

./target/release/acemusic service start \
  --models /models/ACE-Music-V1-Flash \
  --target /models/ACE-Music-V1-Flash/lm-fp8 \
  --out /workspace/work/songs \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296

./target/release/acemusic profile --yes -o /workspace/work/report.json
```

`--gpu-memory-utilization 0.5` と `--kv-cache-memory-bytes 4294967296` は、80 GB カード上で常駐する DiT と音声デコーダー用のメモリ余白を確保します。サービスは MUSA 上で自動的に `drafter/` を適用します（`ACEMUSIC_AUTO_CONFIG=0` で自動設定を無効化）。`/opt/vllm-mt/examples/ace_music_v1_flash/` に同梱された 4 曲一括ベンチマークおよび音声検証スクリプトも利用できます。

<a id="4-precision-and-runtime-switches"></a>

## 4. 精度とランタイム切り替え

`vLLM-MT`（`v0.32.0_opt`）では 3 つの公式チェックポイントすべてが変換なしで動作します。

- **FP8（`lm-fp8`、速度図で使用）。** 高い精度と速度を両立し、重みは 2.49 GiB（楽譜なし `2.9 s` / 楽譜あり `5.9 s`、`RTF 0.095 / 0.111`、`276 tok/s`）。必要に応じて `lm/` からローカルでブロック単位 FP8 に量子化することもできます。

```sh
python3 src/tools/quantize_lm.py --source /models/ACE-Music-V1-Flash/lm --out /models/ACE-Music-V1-Flash/lm-fp8 --fp8-block
```

- **INT4（`lm-int4`）。** ネイティブ MP31 W4A16 カーネル（`MusaMP31W4A16LinearKernel`）を使用し、重みは 1.96 GiB（楽譜なし `3.0 s` / 楽譜あり `5.8 s`、`RTF 0.090 / 0.104`、`293 tok/s`）。ネイティブカーネルのないビルドでは `TritonW4A16LinearKernel`（約 56 トークン/秒）へフォールバックします。
- **bfloat16（`lm`）。** 量子化カーネル不要（重み `3.95 GiB`、楽譜なし `3.2 s` / 楽譜あり `6.0 s`、`RTF 0.103 / 0.118`、`255 tok/s`）。

MUSA 向け調整・A/B 検証用の環境変数：

| 環境変数 | MUSA 既定値 | 用途 |
| --- | --- | --- |
| `ACEMUSIC_MUSA_AUDIO_OPT` | `1` | `0` で標準 PyTorch の DiT と音声デコーダーへ戻す |
| `ACEMUSIC_DIT_FP8` | `mlp_only` | `none` で `MusaFlashDiT` の MLP を純 BF16 に保つ（SNR 約 41–42 dB） |
| `ACEMUSIC_MUSA_VOCAB_SLICE` | `1` | ステージ別語彙スライス LogitsProcessor と `VLLM_DSPARK_VOCAB_SLICES`（`vLLM-MT` 必須） |
| `ACEMUSIC_MUSA_FAST_ABC` | `1` | ABC 楽譜の増分デコード。`0` で毎ステップ全履歴を再デコード |
| `ACEMUSIC_COMPILE` | `0` | `1` を指定しない限り MUSA では TorchInductor を無効化 |
| `MUSA_VISIBLE_DEVICES` | *（継承）* | LM と音声ワーカーが使用するカードを指定 |

<a id="5-what-the-code-does-on-this-card"></a>

## 5. このカードでコードが行うこと

コードベースが MUSA を個別に扱う箇所は以下のとおりです。それ以外はデバイス非依存です。

- `acemusic/host/accelerator.py` は純粋な PyTorch ワーカーで最初の `import torch` より前に `torch_musa`（導入済みなら `torchada` も）を読み込みます。`torchada` のないコンテナでは `select_device()` と `gpu_api("musa")` が直接 `torch.musa` を使用します。
- `acemusic/backend/pytorch/worker.py` は `device.type == "musa"` のとき `acemusic/backend/pytorch/musa/` から `MusaFlashDiT`（MATE `gdn_prefill`/`norm`、muDNN FP8 MLP、融合 Triton 演算）と `MusaFlashAudioDecoder`（NHWC ステレオ畳み込み、ポリフェーズアップサンプリング、GEMM iRFFT + Triton OLA）を選択します。
- `acemusic/backend/pytorch/dit_tower.py` は MUSA で PyTorch SDPA を使い、標準フォールバック経路が CUDA 用 `flash_attn` Hub カーネルを取得しようとするのを防ぎます。
- `acemusic/backend/pytorch/lm_plugin.py` は vLLM の compressed-tensors 能力しきい値を MUSA アーキテクチャ番号（MTT S5000 は 31）へ引き下げ、`TritonW4A16LinearKernel` より前に `MusaMP31W4A16LinearKernel` を確認します。
- `acemusic/backend/pytorch/lm.py` は MUSA 実行時に専用エンジン設定、ステージ別語彙スライス、`VLLM_DSPARK_VOCAB_SLICES`、増分 ABC デコードを適用し、本プロジェクトのプラグインが外れないよう `VLLM_PLUGINS` には触れません。
- `daemon/launch.rs` と `acemusic/profile` は MUSA デバイスを認識し、既定で `MODELS/drafter` を付与し、`mthreads-gmi` からドライバー／メモリ情報を取得して `MUSA_VISIBLE_DEVICES` に従います。

*ベアメタル（非コンテナ）環境の場合*：Moore Threads の PyPI インデックス（`https://dl.mthreads.com/repo/api/pypi/pypi/simple`）から MUSA SDK 5.2.0、対応する `torch`/`torch_musa`、Triton、`mate`/`mate-mubin` を導入し、[MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)（`v0.32.0_opt`）または [MooreThreads/vllm-musa](https://github.com/MooreThreads/vllm-musa) をビルドした上で上記手順 2–3 を実行してください。

<a id="6-troubleshooting"></a>

## 6. トラブルシューティング

- **初回実行が遅い（約 3–5 分）。** 初回は MP31 向けに Triton と MATE カーネルをコンパイルし `/root/.cache` へ保存します。`docker run` に `-v /path/to/cache:/root/.cache` を指定しておくと 2 回目以降は定常速度になります。
- **`Bus error` や共有メモリエラー。** `docker run` に `--shm-size=16g` が含まれていることを確認してください。
- **オフライン環境での実行。** `HF_HUB_OFFLINE=1`、`TRANSFORMERS_OFFLINE=1`、`USE_HUB_KERNELS=0` を設定し、`/models/ACE-Music-V1-Flash` と `py3langid` を事前に配置してください。
- **意図しない GPU で起動する。** `acemusic` や `python3 -m acemusic.generate` を起動するシェルで `MUSA_VISIBLE_DEVICES` をエクスポートしてください。子ワーカーが継承します。
- **vLLM が本プロジェクトのプラグインを見つけられない。** `VLLM_PLUGINS` は未設定のままにしてください。
- **`acemusic hardware` が計画を推奨せず、`acemusic setup` が拒否する。** MUSA では想定どおりの動作です。本ガイドの手順で環境を準備し、手順 3 の `--gpu-memory-utilization` と `--kv-cache-memory-bytes` を指定してください。
