<a id="make-a-cover"></a>

# カバーを作成する

[English](../../../COVER.md) · [简体中文](../../zh/docs/COVER.md) · 日本語 · [한국어](../../ko/docs/COVER.md)

ライブラリの曲を**参照曲**にドラッグし、希望するアレンジを説明して生成します。コマンドでも `acemusic run "Jazz trio" --cover song.wav -o cover.flac` を実行できます。曲をどのようになぞるかは、使用中のモデルによって異なります。

- **ACE-Step 1.5 と XL** は原曲の 5 Hz の音楽コードと連続的な音声特徴量を併用します。1.5 で生成した曲に対応するチェックポイントがあれば、保存済みのコードを再利用します。SheetSage2 は不要です。長さは秒単位で切り上げ、10～600 秒です。短く指定すると原曲の冒頭を使います。
- **YuE2** は原曲の ABC 楽譜を使います。楽譜がない場合は SheetSage2 で採譜します。メロディーのみのモードでは、モデルが新しいコードを選びます。楽譜のコード記号を保つには、メロディー + コードを選びます。カバーの既定の長さは秒単位で切り上げ、最長 360 秒です。`-1` を入力すると、終わる位置をモデルが決めます。
- **Flash** は編集可能な ABC 楽譜を使います。**ACE-Step 1.0** はカバーに対応していません。

<a id="cover-from-a-score-with-flash"></a>

## Flash で楽譜からカバーを作る

カバーでは、元の曲のメロディーとコードを保ちながら、スタイル、楽器、歌声、歌詞など、それ以外の要素をすべて変えます。モデルは入力された説明に基づいて新しい曲の構成を計画し、自分で楽譜を書く代わりに、指定された楽譜に沿って音楽を作ります。楽譜のテンポ、調、拍子も計画に取り込まれます。BPM を入力すると、別のテンポで歌います。

**画面での操作**：ライブラリの **オーディオをアップロード** で曲をアップロードするか、生成済みの曲を選びます。曲を開いて **カバーを作成** を押してください。アップロードした曲のファイルにタグがあれば、タイトル、歌詞、説明（コメント）が読み込まれます。タグがなければ空欄になり、曲の画面で入力できます。初回は SheetSage2 のインストール方法（下記）が表示され、フォルダーの指定を求められます。**確認** を押すと、SheetSage2 を一度実行して動作を確認します。その後、SheetSage2 が曲を楽譜に変換します。楽譜は曲とともに保存され、楽譜パネルに表示されます。そこで再生や編集ができます。このモデルで楽譜付きで生成した曲は、生成時の楽譜を使います。続いて、ライブラリから作成画面の **参照曲** に曲をドラッグします。歌詞欄が空であれば、その曲の歌詞が入力されます。説明を書いて **生成** を押すと、楽譜に沿った、元の曲と同じ長さのカバーが生成されます。採譜は 1 曲につき 1 回だけです。もう一度ドラッグしたり生成し直したりしても同じ楽譜を使い、参照曲はページを再読み込みしても残ります。ほかで用意した楽譜は、**参照曲** の **ABC を貼り付け** で貼り付けるか、`.abc` ファイルとしてそこにドロップします。

ここからは、同じ操作をコマンドラインで行う方法を説明します。

**1. SheetSage2 をインストールして、曲を楽譜に変換します。** [SheetSage2](https://huggingface.co/m-a-p/SheetSage2) は、ご自身でダウンロードして実行してください。このリポジトリには含まれていません。Hugging Face 上の SheetSage2 のリポジトリと、そのエンコーダーである [MERT-v2-FullSong](https://huggingface.co/m-a-p/MERT-v2-FullSong) へのアクセス権（合計約 2.7 GB）、Python 3.10 または 3.11、FFmpeg が必要です。重みのライセンスは CC BY-NC 4.0（非商用）です。専用のフォルダーを用意し、画面で想定されている次の構成にしてください。

```sh
mkdir sheetsage2 && cd sheetsage2
hf download m-a-p/SheetSage2 --revision fc5537d158e6045d5f45b3410c831fce638ca4c1 --local-dir SheetSage2
hf download m-a-p/MERT-v2-FullSong --revision ef3b0e441d17b9f6ecd3b031d8d6d2d8f25fc683 --local-dir MERT-v2-FullSong
python3.11 -m venv .venv
.venv/bin/pip install torch==2.8.0 torchaudio==2.8.0 -r SheetSage2/requirements.txt
.venv/bin/python SheetSage2/infer.py song.mp3 --output cover-score
```

どちらのダウンロードもリビジョンを指定しています。SheetSage2 は `config.json` に書かれたリビジョン（`base_model_revision`）に対して MERT-v2 のコードと重みの SHA-256 を検証し、異なる場合は "MERT-v2 parent integrity check failed" で読み込みを拒否します。MERT-v2 の main ブランチはその後更新されています（2026-12-20 に `modeling_mert2.py` が変更）。`acemusic sheetsage2 FOLDER` は別リビジョンのエンコーダーを検出し、入れ替えるためのコマンドを表示します。これらは `acemusic setup --sheetsage2` がインストールするリビジョンと同じです（`acemusic/data/addons.json`）。

Windows では、対応する手順は `py -3.11 -m venv .venv`、`.venv\Scripts\pip install ...`、`.venv\Scripts\python SheetSage2\infer.py ...` です。

サービスはこの環境で、曲ごとに 1 つのプロセスを起動して SheetSage2 を実行します（`acemusic/cover/sheetsage2_runner.py`）。そのため、SheetSage2 の依存パッケージがこのパッケージの依存関係と混ざることはありません。GPU で実行する場合、音楽モデルが使う分とは別にメモリが必要です。SheetSage2 自体の測定では、H100 でのピーク使用量は約 6 GB です。

NVIDIA では、SheetSage2 のモデルカードに従って、PyTorch を CUDA 用のインデックスからインストールしてください。Mac では PyPI の PyTorch が使え、`--device mps` を指定すると GPU を使用します。M5 Max での測定では、読み込みに 3～23 秒かかった後、60 秒の曲の処理に Metal で 9～11 秒、CPU で 23 秒かかりました。どちらも同じ楽譜が得られました（FFmpeg は Homebrew の 7.0 を使用）。

上記のフルモードでは、モデルの学習に使われた形式の楽譜を出力します。ボーカルの声部と器楽の声部に、コード名が付いた形式です。このモデルで生成した曲を採譜したところ、ボーカルの 31 小節中 30 小節で生成時の楽譜が再現されました。`--melody-only` を指定するとコードが省かれ、伴奏の自由度が高くなります。曲を聴きながら楽譜を確認してください。採譜の誤りはカバーにも引き継がれます。

**2. カバーを生成します。** `cover-score/score.abc` を使います。

```sh
acemusic run "Acoustic folk, fingerpicked guitar, soft female vocal" \
  --score cover-score/score.abc --duration 185 --lyrics-file lyrics.txt -o cover.flac
```

`acemusic run "…" --cover song.mp3` は、両方の手順をまとめて実行します。曲をアップロードし、SheetSage2 で採譜して（事前に `acemusic sheetsage2 FOLDER` で設定が必要です）、元の曲と同じ長さのカバーを生成します。

`--duration` には元の曲の長さを指定してください。この方法で生成したカバーを再び採譜したところ、ボーカルの音高は 31 小節中 30 小節で、コードはすべての小節で保持されていました。画面では、インポートした楽譜や編集した楽譜からカバーを作ることもできます。**オーディオを生成** を押すと、その楽譜とフォームの内容を使って新しい曲が生成されます。HTTP では、`POST /api/library/upload` がリクエスト本文としてオーディオファイルを受け取り、ライブラリに追加します。`POST /api/sessions/{id}/score` は曲の楽譜を返し、楽譜がない場合は SheetSage2 で採譜します。返された ABC は、`/api/sessions` のほかのフィールドとともに `score` として送ります。

## アップロードした曲を続ける、レンダリングし直す

アップロードした曲は音声だけです。オプションの音声エンコーダーは、Flash が使う音声潜在表現と音楽トークンに変換します。これで **ある位置から再生成** と **音声をもう一度レンダリング** が使えます。

ページで最初に編集するときにダウンロード（4.4 GB）を案内し、完了すると編集を続けます。デスクトップアプリのセットアップ画面で **音声エンコーダー** を選ぶこともできます。コマンドラインでは次のとおりです。

```sh
acemusic setup --audio-encoder
acemusic upload song.mp3
acemusic edit SONG_ID --description "Folk, male vocal, acoustic guitar" --lyrics-file words.txt
acemusic encode SONG_ID
acemusic retake SONG_ID --at 30 -o continued.flac
acemusic rerender SONG_ID --hissyfilter 1 -o again.flac
```

ページではアップロードした曲を開き、**この曲を編集** を使います。最初の編集でエンコードされます。先に説明を入力してください。説明がないと新しいバージョンは作れません。説明と歌詞はトークン化の助けにもなります。エンコード後も変更でき、新しいバージョンは現在のテキストを使います。

- `retake` はカット位置までの録音を残し、残りを生成します。`rerender` は音楽トークンを残して音声をすべて作り直します。生成した曲にも使えます。
- トークンは録音の推定です。レンダリングし直した音声は旋律、和声、タイミングに従いますが、複製ではなく、声や細部は変わります。テンポとキーは測定しないため、プランには書きません。
- 最長 600 秒の曲をエンコードできます。生成中の曲があれば終わるまで待ちます。GPU に空きがなければ、サービスはモデルを降ろし、終わると読み込み直します。
- RTX 3090 でモデルを読み込んだまま 60 秒の曲をエンコードすると 10.4 秒でした。トークン化の GPU メモリの最大値は、60 秒の潜在表現で 4.7 GiB、224 秒で 6.1 GiB でした。
- エンコーダーは Apple シリコンでは MLX、それ以外では PyTorch で動きます。60 秒の 1 曲では、フレームの 96.1% で両者のトークンが一致しました。16 GB の M1 MacBook Air では、61.4 秒の曲のエンコードに 86.0 秒かかりました。メモリが 24 GiB 未満の Mac では、エンコードの前にモデルを降ろします。
- トークナイザーは BF16 の言語モデルを使うため、`lm/`（3.9 GB）がなければ setup がダウンロードします。

**Hissyfilter** も同じセットアップに含まれます。音声デコーダーの後に働くオプションのフィルターで、既定ではオフです。どの Flash の曲にも使えます。DiT 設定の横のスイッチか、0 から 1 の強さを指定する `--hissyfilter` を使います。PyTorch か MLX の音声バックエンドが必要です。インストール後はサービスを再起動してください。

重みは [MS2 潜在エンコーダー](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-MS2-Latent-Encoder)、[LM 音声トークナイザー](https://huggingface.co/HoppouAI/ACE-Music-v1-Flash-LM-Audio-Tokenizer)、[Hissyfilter](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-hissyfilter) で、ACE Music v1 Flash Community License に従います。いずれのページにも、研究、学習、個人利用専用と書かれています。
