---
name: acemusic
description: ACE Music V1 Flash と `acemusic` コマンドラインを使い、テキストによる説明と任意の歌詞から、ローカルマシン上で曲全体（48 kHz ステレオ、最大 10 分）を生成します。既存の曲のカバー（メロディーとコードを保ち、スタイルと歌声を変更）、指定位置からの再生成、曲のステム分離（ボーカル、ドラム、ベースなど）、歌声の変更や録音からの声のクローン、曲のジャケットの描画、ミュージックビデオ（MP4）の作成、複数のトラックでの映像編集（曲、ステム、動画、画像、テキスト、音、コードで描く映像。音声、効果音、画像、動画をタイムラインで生成でき、複数のエージェントで同時に作業可能）、ローカルの曲ライブラリの管理（アップロード、一覧表示、詳細表示、エクスポート、編集）にも対応します。ユーザーが曲やインストゥルメンタルの作成、作曲、生成、カバー、ミュージックビデオの作成、動画や映像プロジェクトの編集、歌声の変更やクローン、または ACE Music の曲の管理を依頼したときに使います。テキスト読み上げだけの用途は対象外です。
metadata:
  version: "0.4.4"
  repository: https://github.com/ACE-Music/ACE-Music-V1-Flash
---

<a id="ace-music-make-songs-with-the-acemusic-command"></a>

# ACE Music：`acemusic` コマンドで曲を作る

[English](../../../../../skills/acemusic/SKILL.md) · [简体中文](../../../zh/skills/acemusic/guide.md) · 日本語 · [한국어](../../../ko/skills/acemusic/guide.md)

`acemusic` は、`ollama` と同様に音楽モデルを読み込んだまま保持するローカルサービスのクライアントです。`service start` はサービスを明示的にバックグラウンドで起動し、モデルの準備が整うまで待ちます。`run` と `resume` はローカルサービスを自動起動できます。`ps`、`pause`、`stop`、`service stop` がサービスを起動することはありません。組み込みのサンプルはオフラインで使えます。初回起動時にはモデルを読み込みます（数十秒から数分）。結果は標準出力に、進行状況は標準エラー出力に書き出します。`--json` を指定すると、結果を 1 つの JSON として出力します。実行中のエラーでは終了コード 1 で終了し、標準エラー出力に `Error: …` を表示します。引数のエラーでは終了コード 2 で終了します。

曲や動画の作成には、1 分未満から数分かかります。コマンドのタイムアウトを長くするかバックグラウンドで実行し、結果を待ってください。コマンドは 127.0.0.1 に接続し、サービスを起動することもあります。サンドボックスがどちらかを禁止している場合は、サンドボックスの外で実行する許可を求めてください。画面やマウスの操作は不要です。

<a id="before-the-first-song"></a>

## 最初の曲を作る前に

Python 3.12+ が必要です。対応環境は、Apple silicon Mac（MLX）、NVIDIA または AMD GPU を搭載した Linux、NVIDIA GPU を搭載した Windows（PyTorch と vLLM）、AMD GPU を搭載した Windows（ROCm 版 PyTorch 上で、キャプチャしたグラフを使うランタイム）です。C++ バックエンドや、Transformers が対応する任意のデバイスで使える移植性の高い Transformers ベースライン（`--lm-backend transformers`）も利用できます。モデルファイルは約 13 GB です。カバーの作成には、別途インストールする SheetSage2 も必要です。

1. `acemusic --version` でコマンドを確認します。見つからない場合は、ネイティブ CLI またはデスクトップ版をインストールしてください。Python パッケージだけではコマンドはインストールされません。開発者は `cargo build --release --locked` でビルドできます。リポジトリの README と[サービスのセットアップ](references/service.md)を参照してください。
2. `acemusic ps --json` でサービスとモデルを確認します。`"readiness": "ready"` は曲の生成を開始できる状態、`"running": false` は次の生成時にローカルサービスが起動する状態を示します。読み込みに失敗した場合は、`~/.config/acemusic/service.log` を確認してください。
3. モデルとオーディオのディレクトリは、コマンドラインオプション（`service start --models DIR --out DIR`、またはフォアグラウンドで実行する `serve`）、保存済みの設定、デフォルト値の順に優先されます。ソースをチェックアウトした環境では、デフォルトで `models/` と `outputs/` を使います。パッケージとしてインストールした場合は `~/.local/share/acemusic/` を使います。重みがなければサービスは生成できません。`acemusic download` は、このコンピューターが読み込む重みを取得します（`--dry-run` で内容と容量を確認できます）。リポジトリの README にある 1 行のインストールコマンドは、`setup` と `download` も実行します。

モデルの選択、精度、ポート、起動時の問題、メモリ使用量については、[サービスガイド](references/service.md)を参照してください。`serve` では `--target`、`--drafter`、`--dit`、`--decoder` に個別のパスを指定できます。`run` は、すでに起動しているサービスのモデルを使います。別のサービスを起動する前に、既存のサービスを確認してください。サービスごとにモデルを別々に読み込むためです。このスキルのインストールで提供されるのは手順のみで、CLI や重みは含まれません。

インストールされる `acemusic` 実行ファイルと、その `serve` コマンドは Rust で実装されています。モデル、ハイパーパラメーター、オーディオの計算は引き続き Python が担当します。サービスは記録を JSON/JSONL ファイルに保存し、データベースを必要としません。モデルの選択、Python インタープリターの検出、復旧については、[サービスのセットアップ](references/service.md)を参照してください。このスキルで提供されるのは手順です。プログラムは別途インストールし、`acemusic setup` と `acemusic download` を実行してください。ネイティブプログラムのビルドには Rust が必要ですが、ビルド済みのクライアントを使う場合は不要です。`acemusic setup` は既存の互換性のある uv を使うか、専用のコピーをインストールし、モデルを読み込まずに共通の Python 環境を準備します。デスクトップ版も同じセットアップコードを使います。初回セットアップにはネットワーク接続が必要です。NVIDIA GPU では CUDA 環境を、AMD GPU を搭載した Linux では ROCm 版の vLLM をインストールします。AMD GPU を搭載した Windows では処理を中止し、`ACEMUSIC_PYTHON` を使うよう案内します。そのマシンには、手動で構築した ROCm 環境が必要です（リポジトリの `docs/INSTALL.md` にある *AMD GPU on Windows* の節を参照）。

<a id="make-a-song"></a>

## 曲を作る

```sh
acemusic run "warm indie folk, fingerpicked acoustic guitar, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 180 -o folk.flac --json
```

- 説明には、スタイル、楽器、ムード、歌声、テンポを指定します。歌詞には `[Verse]`、`[Chorus]`、`[Bridge]` などのセクションタグを使います。インストゥルメンタルの場合は歌詞を省略します。
- `--duration` は目標の長さを秒単位で指定します。600 を超える値は 600 として扱われます。省略するとモデルが長さを決めます。指定した長さより少し早く曲が終わることもあります。
- `-o` は出力ファイルと形式（`.flac`、`.mp3`、`.wav`、AAC の `.m4a`、`.opus`、Vorbis の `.ogg`）を指定します。`-o` を省略して標準出力をリダイレクトすると、オーディオそのものを出力します（`acemusic run "…" > song.flac`）。標準出力がターミナルの場合は、曲名をファイル名にして保存します。
- アイデアが浮かばない場合や、ユーザーがデモを希望する場合は、`acemusic examples` で 200 件のサンプルプロンプトを一覧表示できます（`--language ja`、`--style jazz`）。`acemusic run --example 042 -o demo.flac` でそのうちの 1 つを使えます。説明や歌詞も指定すると、サンプルの説明や歌詞を置き換えます。
- ユーザーが残しておきたいプロンプトは、`acemusic prompt save "description" --lyrics-file words.txt --name "…"` で保存します（Web ページのプロンプトライブラリにも表示されます）。`acemusic examples --mine` で一覧表示し、`acemusic run --example m1a2b3c` で使い、`acemusic prompt rm m1a2b3c` で削除します。
- `--seed N` はサンプリングのシードを指定します。再現性はモデルの重み、バックエンド、精度、同時実行数にも依存します。同時生成したグループでは、各曲を単独で生成したときと同じトークン列は再現されません。`--abc` は音楽の生成前に楽譜（ABC 記譜法）を生成します。
- 曲に楽譜がある場合、オーディオを保存すると、同じ名前の `.abc` ファイルも保存します。別の形式には `--score-format midi` または `--score-format musicxml` を使い、別の保存先には `--score-output FILE` を使います。これらはエクスポート形式を選ぶオプションです。楽譜の生成を依頼する場合は `--abc` も指定してください。MIDI/MusicXML には追加の変換ツールが必要です。[楽譜のエクスポート](references/workflows.md#score-exports)を参照してください。
- `--json` の結果には、`id`、`title`、`seconds`、`file`、`format`、`plan`（モデルが計画したテンポ、調、拍子、長さ）、`seed` が含まれます。後続のコマンドで使うため、`id` を控えておいてください。ID の先頭 8 文字や、曲の正確なタイトルも使えます。
- 音楽を生成する前に計画を変えるには、`acemusic plan "description" --lyrics-file words.txt --seed N -o song.plan.yaml` で計画を書き出し（ライブラリにはオーディオのない項目が残ります）、ユーザーがそれを編集し、`acemusic run "description" --lyrics-file words.txt --seed N --plan song.plan.yaml` でその計画に沿って生成します。`--plan-caption "…"` は計画の説明だけを置き換えます。`--plan-caption-prompt` を付けると、楽譜と音楽の段階でも元の説明の代わりにそれを読みます。
- 楽譜ファイルを保存すると、結果には `score_file` と `score_format` も含まれます。ユーザーにはオーディオと楽譜の両方のパスを伝えてください。曲に楽譜がなければ、楽譜関連のフィールドは追加されません。

生成時間はデバイス、精度、楽譜の有無、レンダリングモードによって変わります。待ち時間を見積もる際は、リポジトリのバックエンドガイドにある実測済みの構成を参考にしてください。

<a id="make-a-song-online"></a>

## オンラインで曲を作る

適した GPU がないとき、または ACE Music V1 と V1.1 Preview を使いたいときは、サービスから ACE Music API を利用できます。**1 曲ごとにユーザーへ料金がかかる**ため、切り替える前と複数の曲を作る前に確認してください。やり直すために注文を繰り返さないでください。注文済みの曲は `acemusic resume ID` で受け取れます。停止した曲にも料金がかかります。

```sh
acemusic service stop
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
```

キーはユーザーが **設定** › **プロバイダー** で入力するか、`ACE_API_KEY` に設定します。会話の中でキーを尋ねないでください。その後は上と同じように `acemusic run` を使います。制限は次のとおりです。長さは 30～360 秒。テンポ、キー、拍子は説明に書く。`--score` と `--cover` は `acemusic1.1-preview` のみ。プラン、再生成、LoRA、シードは使えません。

<a id="cover-a-song"></a>

## 曲をカバーする

カバーでは、曲のメロディーとコードを保ち、それ以外を新しく作ります。オーディオを楽譜に変換する SheetSage2 が必要です。`acemusic sheetsage2` で確認してください。未インストールの場合は、コマンドがインストール手順を表示します。ユーザー自身が Hugging Face の 2 つのモデルへのアクセスを申請し、非商用ライセンスに同意する必要があるため、その手順はユーザーに任せてください。

```sh
acemusic run "jazz trio, upright bass, brushed drums, smoky male vocal" --cover original.mp3 -o jazz.flac --json
```

`--cover` には、オーディオファイル（最初にライブラリへアップロードされます）またはライブラリ内の曲を指定します。カバーの長さは元の曲と同じです。歌詞を指定しなければ、元の曲の歌詞を使います。手元にある楽譜に沿って生成するには、代わりに `--score song.abc` を使ってください。

<a id="separate-a-song-into-stems"></a>

## 曲をステムに分離する

`acemusic separate ID -o stems/ --json` は、ライブラリの曲（生成した曲またはアップロードした曲）を audio.cpp の分離モデルでステムに分け、曲とともに保存します。先にリポジトリの `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs`（または `htdemucs-6s`、`bs-roformer-sw`、`bs-roformer`、`mel-roformer`、`dbs`、`deformer`、`deformer-s`）でモデルをインストールしてください。`acemusic separate ID --list` はインストール済みのモデルとそのライセンスを表示します。モデルが 1 つだけなら `--model` は不要です。分離済みの曲はすぐにステムを返します。`--again` または別の `--model` で再分離します。`--cancel` は実行中の分離を停止し、以前のステムを残します。

JSON には `stems`（`name`、`file` または `url`、`peak`、`rms`）、`scale`、`sections`（秒単位の `start` と `label`。同じ文字のセクションは似た響きです）、`seconds`、`model` が含まれます。ステムはクリップしないよう `scale` で保存されており、`1 / scale` を掛けて合計すると元の曲になります。Web ページのスタジオでは、ステムの再生、ミュート、書き出しができます。

スタジオのほかのタスクは HTTP からのみ使えます（[HTTP API](references/http-api.md#stems) を参照）。トラックの MIDI への採譜（`POST …/stems/{name}/notes`、モデルは `rosvot`、`muscriptor`、`dettato`）、ボーカルを別の声に変える処理（`…/convert`、`soulx-svc` または `seed-vc`）、歌詞の書き起こし（`…/lyrics`、`qwen3-asr` または `qwen3-asr-small`）、ボーカルのメロディーで新しい歌詞を歌う処理（`…/sing`、`soulx-svs` と `rosvot`）です。`install.py --backend metal --models MODELS --add NAME` でインストールします。どれも曲のタスクとして実行されるので、`job.status` が `running` でなくなるまで `GET …/stems` をポーリングします。`POST …/stems/save` は選んだトラックからライブラリの新しい曲を作ります。各モデルのライセンスは `tools` にあり、その出力に適用されます。

<a id="time-the-lyrics"></a>

## 歌詞に時間を付ける

`acemusic lyrics ID -o song.lrc --json` は、曲の歌詞に歌われる時間を付け、LRC ファイルに保存します。歌詞の書き起こしモデル（`qwen3-asr` か `qwen3-asr-small`）が曲を一度聞き取り、ステムがあればボーカルだけを聞き取ります。JSON には `lines`（`text`、秒単位の `start` と `end`、`estimated`）、`sung`（歌う行の数）、`file` があり、歌われなかった行は含まれません。`-o` がなければ LRC のテキストを出力します。

<a id="change-or-clone-a-voice"></a>

## 声を変える・声をクローンする

ライブラリの曲のボーカルを参考録音の声に変えます。メロディー、歌詞、伴奏は変わりません。専用のコマンドはまだないため、`acemusic service start` で起動したサービスを呼び出します。声をクローンする前に、ユーザーにその声を使う権利があることを確認してください。モデルはリポジトリの `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs --add soulx-svc` で一度だけインストールします（NVIDIA GPU では `--backend cuda`。初回はエンジンをビルドします）。最後のリクエストの応答では、`tools.svc` にインストール済みのモデルとライセンスが示されます。

```sh
api=http://127.0.0.1:23765
acemusic separate ID --json
curl -fsS --data-binary @voice.wav $api/api/sessions/ID/stems/references
curl -fsS -H 'Content-Type: application/json' -d '{"model": "soulx-svc", "reference": {"upload": "ref-…"}, "pitch_shift": 0}' $api/api/sessions/ID/stems/vocals/convert
curl -fsS $api/api/sessions/ID/stems
```

`references` は次のリクエストで使う `ref-…` を返します。分離済みの別の曲の声を使う場合は、代わりに `{"song": "ID2", "track": "vocals"}` を渡します。`job.status` が `running` でなくなるまで最後のリクエストを繰り返します。`job.output` が新しいトラックの名前で、ここでは `vocals-soulx-singer` です。`vocals` を除くほかのトラックと合わせて、ライブラリの新しい曲として保存します。

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"tracks": [{"name": "vocals-soulx-singer", "volume": 1}, {"name": "drums", "volume": 1}, {"name": "bass", "volume": 1}, {"name": "other", "volume": 1}]}' $api/api/sessions/ID/stems/save
```

同じメロディーで新しい歌詞を歌わせるには、`…/stems/vocals/sing` に `{"model": "soulx-svs", "reference": …, "lyrics": "…"}` を送ります（`soulx-svs` と `rosvot` のインストールが必要です）。歌えるのは中国語と oh、la などの掛け声です。アップロードした参考録音を使う場合は、そこで歌われている歌詞を `reference.lyrics` に指定します。新しいトラックは `vocals-sung` です。すべてのルートは [HTTP API](references/http-api.md#stems) にあります。

<a id="draw-artwork-for-a-song"></a>

## 曲のアートワークを描く

`acemusic picture ID -o covers/ --use --json` は、このコンピューターの画像モデルで 4 枚の絵を描いて保存し、最初の 1 枚を曲のジャケットにします。`acemusic picture --list` は、およそ 60 件の画像モデルとそのライセンス、スタイルを表示します。`acemusic picture --install flux2-klein` はモデルをダウンロードします（5.3 GB）。先にユーザーの了承を得てください。スタイルと場面は曲に合わせて選ばれます。自分で決めるときは歌詞を見て、`--style` と `--scene "what to draw, in English"`（描く内容を英語で）を渡します。はっきりした主役を 1 つ書き、絵に入れる文字は指定しないでください。つづりが崩れます。`--shape wide` と `tall` はミュージックビデオ用です。曲の生成中は待ちます。

<a id="make-a-music-video"></a>

## ミュージックビデオ

```sh
acemusic video ID --themes aurora,rhythm --ratio 9:16 --length 30 -o video.mp4 --json
```

映像は曲そのものの音から描かれ、モデルは不要です。`acemusic video --list` でテーマの一覧を表示します。テーマは指定した順に現れ、曲の区切りで切り替わります。曲に合うものを 2〜5 個選んでください。`--themes` を付けない場合は、ユーザーがページで編集した内容を使い、なければテーマを自動で選びます。`still`、`gallery`、`blocks` は曲の画像を表示するので、先に `acemusic picture ID --shape wide`（9:16 なら `tall`）で描いておきます。

生成した場面で作りたいときは、動画モデルが 5 秒のクリップを作ります。`acemusic picture ID --video --count 4 --scene "what to see and what moves, in English"`（場面と動きを英語で）を実行し、続けて `acemusic video ID --clips` を実行します。`--from NAME` は曲の絵を動かします。動画モデルが必要です。`acemusic picture --install fastwan-5b` は 10.5 GB をダウンロードするので、先にユーザーの了承を得てください。`--list` で online と表示されるモデルは、「設定 › プロバイダー」で入力するユーザー自身の API キーが必要で、クリップごとにユーザーのアカウントに請求されます。了承を得たときだけ使い、キーをチャットに貼り付けるよう求めないでください。`--seconds N` でそのクリップの長さを指定します。1 本にかかる時間は、データセンター向け GPU で約 30 秒、小さな GPU では何分もかかります。

- `--ratio` は `16:9`、`9:16`、`1:1`。`--length` は 15、30、60 で曲の聴きどころ、0 で曲全体。`--quality` は 720、1080、2160 ライン。`--fps` は 30 または 60 です。
- Chrome、Edge、Chromium、Brave のいずれかがウィンドウを出さずに描きます。どれもない場合は普段のブラウザーが開くので、完成するまで開いたままにします。
- JSON には `file` と `bytes` が含まれます。動画は曲と一緒にライブラリにも残ります。手作業で編集するときは、ユーザーがページで曲のミュージックビデオを開きます。

Spin（次々と新しい曲を流す機能）は Web ページで使います。対応するコマンドはありません。

<a id="edit-a-film-on-many-tracks"></a>

## 複数のトラックで映像を編集する

プロジェクトには、映像、音、テキストのトラックがあります。作業中、ユーザーはページでプロジェクトを開いておけます。変更はあなたの名前付きですぐに表示され、ユーザーも変更できます。画面やマウスは不要です。

```sh
acemusic project new --name "Trailer" --song ID --json      # begin with a library song; the id is in the result
acemusic project add PROJECT clip.mp4                       # a video, picture or sound file
acemusic project edit PROJECT changes.json --by Cutter --note "Rough cut" --json
acemusic project make PROJECT "The harbour wakes before the town." --kind speech --start 2 --by Voice
acemusic project look PROJECT --by Cutter -o look.jpg       # frames of the film side by side, each with its time
acemusic project show PROJECT --json                        # tracks, clips, files, revision, who is at work
acemusic project export PROJECT -o film.mp4
```

`changes.json` はリストです。すべて実行されるか、1 つも実行されずにエラーが理由を示します。

```json
[{"op": "place", "source": {"kind": "video", "file": "clip.mp4"}, "start": 0, "length": 6, "as": "a"},
 {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": "after:$a", "length": 4, "join": {"id": "dissolve", "length": 0.5}},
 {"op": "place", "source": {"kind": "text", "text": "First light", "style": "title"}, "start": 1, "length": 3},
 {"op": "split", "clip": "$a", "at": 3.2, "as": "b"},
 {"op": "set", "clip": "$b", "scale": 1.2, "contrast": 1.1}]
```

- 時刻は秒、または `"end"`、`"after:CLIP"`、`"before:CLIP"` です。クリップは ID で指定します。同じリストの前の変更で `as` を使って名前を付けた場合は `$name` でも指定できます。
- `place` には `source` が必要です。`song` か `stem`（`id`、`stem`）、`video`、`image`、`audio`（`file`）、`theme`（`id`。`acemusic video --list` で一覧）、`effect`（`id`）、`text`（`text`、`style`：title、caption、outline、sing、neon、serif、type）、`code` のいずれかです。`track` を省くと、空いているトラックに置かれます。
- ほかの操作：`swap`（`source`）、`split`、`move`（`to` または `by`、`track`）、`trim`（`start`、`end`）、`remove`（`ripple` で隙間を詰める）、`gap`（時間を空ける、詰める）、`track`（`add`：text、effect、picture、sound。`above` / `below` で別のトラックの上か下へ。または `volume`、`pan`、`mute`、`solo`、`hidden`、`eq`、`squeeze`、`space` の変更）、`project`（`name`、`shape`、`fps`、`volume`）。
- トラックは一番上の層から順に並びます。`effect` クリップは、その間、下のすべての層にかかります：grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido。`amount`（0〜1）は強さです。shake、pulse、flash は曲に合わせて動き、`beat` を false にすると一定になります。
- どのクリップや効果にも `mask` を付けられます：`{"shape": "circle", "x": 0, "y": 0, "w": 0.7, "h": 0.7, "feather": 0.1, "invert": false}`。形は linear, band, circle, box, heart, star。`x` と `y` はクリップの中心からの位置（クリップの大きさに対する割合）、`w` と `h` は短辺に対する割合です。`blend` は screen, add, lighten, multiply, darken, overlay, soft, difference のいずれかです。`flipX` と `flipY` は映像を反転します。
- `set` は見た目と音を変えます。`volume`、`fadeIn`、`fadeOut`、`speed`、`x`、`y`、`scale`、`angle`、`opacity`、`fit`、`crop`、`bright`、`contrast`、`color`、`enter` と `leave`（クリップの現れ方と消え方。長さは `fadeIn` と `fadeOut`：fade、soft、grow、shrink、toleft、toright、toup、todown、spin、pop。テキストは一文字ずつ出す type と letters も使えます）、`loop`（`id`：sway、breathe、shake、turn、float、blink、`length`）、動きを付ける `keys`（`{"scale": [[0, 1], [4, 1.3]]}`。マスクのキーには、元と違うところだけを書きます：`{"mask": [[0, {"x": -0.3}], [2, {"x": 0.3}]]}`）があります。
- クリップの色、または `grade` 効果でその下のすべての映像の色を変えます。`bright`、`contrast`、`color`（1 が元のまま）、`warmth`、`tint`、`highlights`、`shadows`、`vignette`（-1 から 1）、`sharpen`、`grain`、`faded`（0 から 1）と、1 つの `filter`：`{"id": "teal", "amount": 0.8}`。id は clear、airy、vivid、sunny、cream、rose、cold、forest、teal、dusk、night、neon、cinema、retro、washed、sepia、grey、noir です。`chroma` はグリーンバックなどの色を消します：`"#1eb442"` または `{"color": "#1eb442", "strength": 0.4, "feather": 0.1, "shadow": 0}`。
- `speed` は 0.1 から 100 までです。`curve` は途中で変わる速さです。montage, hero, bullet, jump, flashin, flashout か、［クリップ内の位置、0.1 から 10 の速さ］の点 `[[0, 1], [0.5, 4], [1, 1]]` を渡します。4 倍までは音の高さが変わらず、`pitch: true` で一緒に変わります。`beats` は曲、音、動画の拍で、映像全体の秒数で表します。付いている拍は `show` に出ます。
- 形が `pen` のマスクには `points` を渡します。`[x, y]`、曲げるときは `[x, y, 入 x, 入 y, 出 x, 出 y]` を 3 から 40 個、クリップの中心から短辺を単位に書きます。
- `compound`（`clips`、`name`）は複数のクリップを、専用のトラックを持つ 1 つのクリップにします。見た目は動画と同じように変えられます。`inside`（`clip`、`ops`）は中身を変えます。時刻は複合クリップの先頭から数え、コピーもすべて変わります。`dissolve`（`clip`）はトラックに戻します。中身は `show` の `inside` に出ます。
- `acemusic project captions PROJECT --by NAME` は話された言葉を、`--lyrics` を付けると歌詞を書き起こし、専用のトラックにテキストとして置きます（`--clip`、`--language`、`--clear`）。
- `join` は、すぐ前で終わるクリップからこのクリップへの切り替えです：`{"id": "dissolve", "length": 0.5}`。カットの前後に半分ずつかかり、どちらのクリップも短くなりません。使えるのは dissolve、black、white、blur、near、far、left、right、up、down、spin、cover、coverup、wipe、wipeleft、circle、blinds、tear、cells です。間に隙間があると切り替えはありません。
- 変更のまとまりごとに、変えた時刻の映像を確認してください（`--at 3.1,3.3,6`）。`--dry-run` は何が起きるかだけを示します。`undo --by NAME` は自分の最後の変更を取り消し、ほかの作業は残します。

<a id="speech-sounds-music-pictures-and-videos-made-on-the-timeline"></a>

### タイムラインで音声、効果音、音楽、画像、動画を生成する

`make` は、このコンピューターまたはオンラインのモデルにクリップを生成させ、必要な場所に置きます。場所はすぐに確保されるので、ほかの作業を続けられます。完成するとそこに現れます。

```sh
acemusic project make PROJECT                               # which models are here: speech, sound, picture, video, music
acemusic project make PROJECT storyboard.json --by Visuals --no-wait --json
acemusic project make PROJECT --clip CLIP "Other words"     # make a clip again; without words, another try
```

```json
[{"kind": "picture", "text": "A red boat in a harbour at dawn, wide shot", "start": 0, "as": "boat"},
 {"kind": "video", "text": "The boat leaves the harbour, slow push in", "from": "$boat", "as": "leaves"},
 {"kind": "video", "text": "The boat reaches open water", "from": "$leaves"},
 {"kind": "speech", "text": "Every morning the harbour wakes before the town.", "start": 1},
 {"kind": "sound", "text": "gulls and water against wood", "seconds": 8, "start": 0}]
```

- 1 つのリストのクリップは、`start` がなければトラック上に順に並びます。音声の長さは言葉で決まり、後の行はそれに合わせて動きます。それ以外は `seconds` で指定します。
- `from` は動画の始まりを決めます。映像の時刻、プロジェクトの画像ファイル、リストの前のクリップの `$name`（生成中でも可）を指定できます。動画の後では最後のフレームから続くので、人物や場所がカットをまたいでそろいます。`last` は終わりの画像で、対応するモデルだけで使えます。
- `make` はすべて終わるまで待ちます。`--no-wait` ではすぐに戻り、`show` で生成中のものと失敗したものを確認できます。`--cancel CLIP` で 1 つを止めます。
- 生成した結果はすべてファイルに残ります。`{"op": "swap", "clip": ID, "source": {"kind": "video", "file": "name (2)"}}` で別のものに差し替えても、見た目の設定は保たれます。
- オンラインモデルの料金はユーザーに請求されます。`--paid` がなければ拒否されます。何を生成するかを伝え、はっきり了承を得てから使ってください。

<a id="pictures-drawn-by-code"></a>

### コードで描く映像

`code` クリップは、任意の瞬間のフレームを描く JavaScript です。動画と同じように切ったり、動かしたり、変えたりできます。

```json
{"op": "place", "source": {"kind": "code", "name": "pulse", "code": "function draw(canvas, at) { const page = canvas.getContext('2d'); page.fillStyle = '#0b0d14'; page.fillRect(0, 0, at.width, at.height); page.fillStyle = '#ff8f3f'; page.beginPath(); page.arc(at.width / 2, at.height / 2, at.height * (0.1 + 0.2 * at.sound.bass), 0, 7); page.fill(); }"}, "start": 0, "length": 8}
```

- `at` には `time` と `seconds`（クリップ内）、`progress`（0〜1）、`frame`、`fps`、`width`、`height`、`sound`（`level`、`bass`、`mid`、`high`、`beat`。クリップの下の曲の値で、およそ 0〜1）があります。`setup(canvas, at)` は最初に 1 回だけ実行されます。`clamp`、`lerp`、`ease`、`random(n)` が使えます。キャンバスは `webgl2` にも対応し、シェーダーを書けます。
- 前のフレームに頼らず、`at` だけから描いてください。フレームは順番どおりに求められるとは限りません。`Math.random()` は同じフレームなら同じ数を返します。大きさは `at.width` と `at.height` に対する比率で指定してください。
- ほかから切り離して実行されます。ネットワーク、ファイル、ページには触れられません。画像や動画は別のトラックに置いてください。プログラムのエラーは `look` が返します。
- ほかのプログラム（Blender、Python、Three.js）で作る映像は、MP4 にレンダリングして `add` で追加します。

<a id="several-agents-on-one-film"></a>

### 複数のエージェントで 1 本を作る

エージェントごとに担当、自分の `--by` 名、専用のトラックか時間の範囲を割り当てます。同じプロジェクトで同時に作業できます。

1. 1 つのエージェントがプロジェクトを作り、計画（構成、雰囲気、分担）を書き、ファイルを追加します。ほかは `join PROJECT --by NAME --doing "Titles"` で参加します。
2. よくある分担：**Cutter**（どの映像をいつ出すか、拍に合わせる）、**Titles**（テキストと歌詞）、**Visuals**（コードのクリップ、テーマ、生成した画像）、**Sound**（声、効果音、音量、フェード、ステム）、**Reviewer**（見るだけで、直す点を時刻付きで伝える）。
3. まず全員が `show` を読み、その `revision` を `--base` に渡します。別々のクリップへの変更はすべて残ります。その後にほかの誰かが同じクリップを変えていた場合、変更は拒否され、返答に現在のクリップが示されます。そのまま繰り返さず、判断し直してください。
4. `look` は共有されます。同じ時刻を求めたエージェントには、同じ画像がすぐに返ります。`changes PROJECT --since N` で誰が何をしたかがわかります。
5. `export` の前に、Reviewer が全体を確認します。

<a id="change-or-reuse-songs"></a>

## 曲を変更・再利用する

| 操作 | コマンド |
| --- | --- |
| ライブラリを一覧表示する | `acemusic list --json`（`--limit 0` ですべて表示） |
| 詳細、計画、歌詞、楽譜を表示する | `acemusic show ID --json`、または `--lyrics`、`--score`、`--caption` |
| 曲の楽譜を取得する（楽譜がなければ採譜する） | `acemusic score ID -o song.abc` |
| MIDI または MusicXML をエクスポートする | `acemusic score ID -o song.mid`、または `-o song.musicxml` |
| 最初の 30 秒を残し、残りを再生成する | `acemusic retake ID --at 30 -o new.flac` |
| オーディオを別の形式で保存し直す | `acemusic export ID -o song.mp3` |
| オーディオファイルをライブラリに追加する | `acemusic upload song.mp3 --json`（タイトルと歌詞はタグから取得します） |
| アップロードした曲の説明や歌詞を書き込む | `acemusic edit ID --description "…" --lyrics-file words.txt` |
| 現在の曲を一時停止・再開・停止する | `acemusic pause`、`acemusic resume ID -o song.flac`、`acemusic stop` |
| サービスの動作状況を確認する | `acemusic ps --json` |
| 新しいリリースが公開されているかを確認する | `acemusic update --json` |
| 選択したバックエンドで 4 曲のベンチマークを実行する | `acemusic profile --json -o report.json` |
| 選択したバックエンドで精度、ストリーミング、AR 同時実行数を比較する | `acemusic profile --full --json` |
| ベンチマークレポートを取得・比較する | `acemusic profile --list` または `acemusic profile --show latest --compare ID --json` |
| M5 Max の実測リファレンスを読む、または完全なレポートをエクスポートする | `acemusic profile --show reference` または `acemusic profile --show latest -o report.md` |
| サービスを終了し、モデルをメモリから解放する | `acemusic service stop --json` |

`--concurrency N`（2–4）を指定しなければ、曲は 1 曲ずつ生成されます。指定すると、キュー内で同時実行数とサンプリング設定が同じ新規の曲をまとめて生成できます（Apple silicon、および Linux GPU 上の vLLM 言語モデルで対応しています）。このオプションは他のリクエストとのグループ化を許可するもので、N 曲を作成するものではありません。それ以外の場合、`run` は順番を待ちます。同時生成中の特定の曲を一時停止または停止するには、曲の ID を指定してください。曲はライブラリに保存され、サービスのアドレス（デフォルトは http://127.0.0.1:23765）にある Web ページにも表示されます。

`stop` は曲の生成を停止し、サービスと読み込み済みのモデルはそのまま保持します。ユーザーがサービスを終了したい場合やモデルのメモリを解放したい場合は、`service stop` を使ってください。対象は `ACEMUSIC_HOST` で選択したサービスです。正常な終了処理を要求し、サービスが応答しなくなるまで待ちます。`run` がターミナルを使用している間は、別のターミナルやエージェント、スクリプトから `pause ID` / `stop ID` を使ってください。Web ページのボタンも同じ曲ごとの HTTP エンドポイントを使います。`run` の実行中に Ctrl-C を押すと、クライアントは終了コード 130 で終了し、その曲の生成を停止します。サービスの終了とタイムアウトについては、[サービスガイド](references/service.md)を参照してください。

スクリプトで結果を扱う場合は、`--json` とともにオーディオの保存先を明示してください。標準出力でバイナリのオーディオと JSON を混在させないでください。結果の扱い、生成済み部分のエクスポート、再開、指定位置からの再生成については、[ワークフロー](references/workflows.md)を参照してください。

<a id="when-something-fails"></a>

## 問題が起きたとき

- `Error: could not reach the ACE Music service`：`ACEMUSIC_HOST` が、`acemusic serve` を実行していない別のマシンを指しています。
- `The service could not load its models`：`~/.config/acemusic/service.log` を確認してください。通常は `models/` フォルダーが見つからないか、メモリが不足しています。
- `A cover needs SheetSage2`：表示された手順に従ってください。インストールはユーザーが行います。
- 他の人が曲を一時停止すると、`run` は終了コード 1 で終了し、`resume` の案内を表示します。曲が停止された場合は、生成済みのオーディオを取り出すための `export` の案内を表示して終了します。

<a id="more"></a>

## 詳細情報

- モデルの選択、サービスのライフサイクル、設定、トラブルシューティング：[references/service.md](references/service.md)
- 生成、カバー、操作、スクリプト出力の仕様：[references/workflows.md](references/workflows.md)
- すべてのコマンドとオプション：[references/cli.md](references/cli.md)
- サービスと直接通信するプログラム向けの、コマンドが使用する HTTP API：[references/http-api.md](references/http-api.md)
