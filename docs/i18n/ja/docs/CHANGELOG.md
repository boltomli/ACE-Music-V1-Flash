<a id="changelog"></a>

# 変更履歴

[English](../../../CHANGELOG.md) · [简体中文](../../zh/docs/CHANGELOG.md) · 日本語 · [한국어](../../ko/docs/CHANGELOG.md)

ACE Music V1 Flash の主な変更点をまとめています。バージョンは[セマンティックバージョニング](https://semver.org)に従います。

<a id="unreleased"></a>

## 0.1.2

- 設定画面に使用中のバックエンド、ハードウェア、メモリ上限を表示します。音声用メモリと vLLM キャッシュの調整、起動引数による上書きの確認ができます。編集時に drafter と音声コンパイルの手動設定を保持します。
- `acemusic profile --save report.json` で起動設定と測定結果を保存できます。 PyTorch が GPU の UUID を接頭辞なしで返す場合も、使用メモリを記録できるようになりました。
- アップロードした曲から採譜した楽譜でカバーを作成できます。再生し直すときや曲の切り替え、停止時に操作ボタンが現在の曲に追従します。再起動後にキューに残った無効な項目を削除できます。
- T4 や RTX 20 シリーズなどの Turing GPU は標準で FP16 を使います。Transformers にはインストール済みのバージョンに合ったキャッシュ引数を渡します。
- vLLM、nano-vLLM、Transformers でプラン生成時に音楽トークンを除外します。音声の先読みに失敗すると元のエラーを表示し、進行中の言語モデルへのリクエストを取り消します。

## 0.1.1

- デスクトップ版の更新と CLI の更新確認を追加しました。Apple シリコンでは MLX 量子化言語モデルをダウンロードします。音声デコーダーは GPU への転送前に FP16 に変換します。

## 0.1.0

- `acemusic` プログラムで、コマンドライン、バックグラウンドサービス、Web ページ、ライブラリ、HTTP API を提供します。
- macOS、Linux、Windows では、1 行のコマンドでインストールできます（`install.sh`、`install.ps1`）。
- 3 種類のバックエンドに対応しています。Apple silicon では MLX、NVIDIA および AMD の GPU では vLLM と PyTorch、その他のデバイスでは llama.cpp と ggml を使う C++ バックエンドを利用できます。
- ストリーミング生成、ABC 記譜法の楽譜、採譜した楽譜を使ったカバーの作成、再生成、FLAC・MP3・WAV 形式へのエクスポートに対応しています。
- `acemusic profile` でコンピューターのベンチマークを実行できます。また、`skills/acemusic` にエージェント向けスキルを用意しています。
