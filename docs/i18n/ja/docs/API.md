# HTTP API

[English](../../../API.md) · [简体中文](../../zh/docs/API.md) · 日本語 · [한국어](../../ko/docs/API.md)

モデルを保持するサービスは、このコンピューター上で HTTP リクエストに応答します。Web ページ、デスクトップアプリ、`acemusic` コマンドは、すべてここで説明する API を使います。そのため、これらの操作は自作のプログラムからも実行できます。

- [基本](#basics)
- [一連の操作例](#a-complete-example)
- [サービスの状態](#service-state)
- [曲を生成する](#make-a-song)
- [曲の進行を追う](#follow-a-song)
- [オーディオを取得する](#get-the-audio)
- [曲を制御する](#control-a-song)
- [楽譜とカバー](#scores-and-covers)
- [絵](#pictures)
- [ミュージックビデオ](#music-videos)
- [プロジェクト](#projects)
- [ステム](#stems)
- [ライブラリ](#library)
- [プロンプト](#prompts)
- [設定](#settings)
- [パフォーマンスプロファイル](#performance-profile)
- [エラー](#errors)

<a id="basics"></a>

## 基本

| | |
| --- | --- |
| アドレス | `http://127.0.0.1:23765`。別のプログラムがこのポートを使用している場合は、23784 までの範囲で次の空きポートを使います。使用中のアドレスは `acemusic ps` で確認できます。 |
| 接続範囲 | サービスはこのコンピューターからの接続のみを受け付けます。ログインやキーはありません。別のマシンから使う場合は、SSH トンネルなどでポートを転送してください。ページは AudioWorklet を使ってオーディオをストリーミング再生しますが、ブラウザーがこれを提供するのは `https` または `localhost` のページだけです。`localhost` で開いた SSH トンネルなら生成中の再生がそのまま使えます。ほかのアドレスを通常の `http` で開いた場合は、バッファからの再生だけになります。 |
| Host と Origin | ブラウザーで開いているほかの Web ページから API を守るため、サービスが応答するのは、`Host` が `localhost`、`127.0.0.1`、`[::1]`（ポートは任意）のいずれかであるリクエストだけです。`Origin` が別のサイトである `POST` は拒否します。`curl` などのコマンドラインツールや SSH トンネル（`ssh -L`）では、追加の設定は不要です。リバースプロキシでは、ループバックの `Host` を送るか、サービスの起動時に `ACEMUSIC_ALLOWED_HOSTS`（コンマ区切り）に独自のホスト名を指定してください。 |
| メソッド | `GET` は読み取り、`POST` は変更に使います。それ以外のメソッドは使いません。 |
| ボディ | オーディオ、画像、アップロードを除き、リクエストとレスポンスは UTF-8 の JSON です。フィールドのない `POST` には、`{}` または空のボディを送れます。JSON リクエストの上限は 64 kB です。 |
| 起動 | API からサービスを起動することはできません。`acemusic service start` を実行するか、デスクトップアプリを開いて起動してください。 |

以下の例では `curl` と [`jq`](https://jqlang.github.io/jq/) を使い、アドレスを変数に設定します。

```sh
ACE=http://127.0.0.1:23765
```

<a id="a-complete-example"></a>

## 一連の操作例

曲の生成を開始し、完了を待ってダウンロードします。

```sh
ID=$(curl -s -X POST $ACE/api/sessions \
  -d '{"caption": "Warm jazz piano, brushed drums", "duration": 30, "seed": 7}' | jq -r .id)

until [ "$(curl -s $ACE/api/sessions/$ID | jq -r .status)" = complete ]; do sleep 2; done

curl -s $ACE/api/sessions/$ID/flac -o piano.flac
```

Python で同じ操作を行い、進捗を受け取るたびに表示する例です。

```python
import json, time, urllib.request

ACE = "http://127.0.0.1:23765"

def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(ACE + path, data=data)) as reply:
        return json.load(reply)

song = call("/api/sessions", {"caption": "Warm jazz piano, brushed drums", "duration": 30})
seen = 0
while True:
    page = call(f"/api/sessions/{song['id']}/events?since={seen}")
    for event in page["events"]:
        seen = event["seq"]
        if event["event"] == "audio":
            print(f"{event['end'] / 48000:.1f} s of audio")
    if page["status"] in ("complete", "stopped", "failed", "paused"):
        break
    time.sleep(1)

with urllib.request.urlopen(f"{ACE}/api/sessions/{song['id']}/flac") as audio:
    open("piano.flac", "wb").write(audio.read())
```

<a id="service-state"></a>

## サービスの状態

### `GET /api/identity`

同じポートを使う別のプログラムと、このサービスを識別するための情報を返します。

```json
{"service": "acemusic", "version": "0.4.0", "build": "3f9c2a7be41d8056"}
```

`build` は、サービスのビルドに使われたソースを示します。同じバージョンでも、ビルドが違えば値が異なります。

### `GET /api/info`

サービスが読み込んだモデルや、現在の処理状況を返します。

```json
{
  "readiness": "ready",
  "busy": false,
  "current": null,
  "running": [],
  "queued": [],
  "lm_backend": "mlx",
  "flash_precision": "4-bit",
  "audio_backend": "mlx",
  "audio_device": "gpu",
  "can_initialize": true,
  "warmup_seconds": 8.9,
  "sampling_defaults": {
    "plan":  {"temperature": 1.0, "top_k": 30,  "top_p": 0.9,  "penalty": 1.0,   "window": 0},
    "abc":   {"temperature": 0.7, "top_k": 30,  "top_p": 0.9,  "penalty": 1.005, "window": 100},
    "music": {"temperature": 1.0, "top_k": 100, "top_p": 0.95, "penalty": 1.2,   "window": 50}
  }
}
```

| フィールド | 意味 |
| --- | --- |
| `readiness` | モデルの読み込み中は `warming`、準備完了は `ready`、失敗は `failed` です。プロファイル測定用にサービスを起動し、モデルをまだ読み込んでいない場合は `cold` です。 |
| `failure` | `readiness` が `failed` のときだけ含まれます。`cause` は理由を示すログの行、`kind` は `graphics`（グラフィックメモリ）、`memory`、`crash`（グラフィックスドライバー）、`other` のいずれかです。 |
| `smaller` | 推奨設定で起動できなかったときだけ含まれます。失敗の `cause` と `kind`、省いた `steps`（`no_drafter`、`staged`、`precision`）、モデルを起動し直している間の `retrying` です。 |
| `busy` | 曲を生成中かどうかを示します。 |
| `current`, `running` | 生成中の最初の曲の ID と、生成中のすべての曲の ID です。 |
| `queued` | 待機中の曲の ID です。 |
| `lm_backend`, `flash_precision` | 言語モデルのランタイムと精度です。 |
| `audio_backend`, `audio_device` | DiT とオーディオデコーダーのランタイムとデバイスです。 |
| `can_initialize` | このサービスで [`/api/model/initialize`](#post-apimodelinitialize) を使用できるかどうかを示します。 |
| `sampling_defaults` | 言語モデルのステージ別サンプリング設定です。リクエストで指定がない場合に使います。 |

`readiness` が `ready` でないときにモデルを必要とするリクエストを送ると、ステータス 503 が返ります。

### `GET /api/startup`

読み込みの経過を返します。モデルごとのエントリには、`name`、`path`、`backend`、`status`（`loading`、`loaded`、`failed`）、実測時間の `seconds`、失敗時の `error` が含まれます。このほか、コンポーネントごとのウォームアップ時間（秒）を示す `warmup`、`hardware`（デバイス、GPU、メモリの総量と空き容量）、`models_root`、`readiness`、これまでの合計時間を示す `seconds` が含まれます。

### `GET /api/launch`

検出したハードウェア、そのハードウェアの推奨設定、今回の起動で適用した設定を返します。

モデルの切り替えに失敗して元の選択に戻った場合、応答に `model_restored: true` が含まれます。任意の `log` フィールドはサービスログのパスです。アダプターの読み込みエラーは `lora_error` に表示されます。

```json
{
  "hardware": {"os": "macos", "arch": "aarch64", "ram_bytes": 51539607552, "unified_memory": true,
               "gpus": [{"index": 0, "vendor": "apple", "name": "Apple M5 Max", "total_bytes": 51539607552}]},
  "recommended": {"runtime": "mlx", "tier": "Apple Max and Ultra", "precision": "int4", "staged": false},
  "mode": "auto",
  "applied": {"staged": false},
  "notes": []
}
```

### `POST /api/launch`

より軽い設定に切り替わった後や起動に失敗した後に `{"recommended": true}` を送ると、推奨設定でサービスを起動し直します（202、`{"restarting": true}`）。

### `GET /api/logs`

サービスのログの末尾を返します。**設定**の**ログと報告**に表示される内容です。`errors=1` を付けると、エラーの行だけを返します。どの行からも、ユーザー名、個人フォルダー、メールアドレス、キーが取り除かれています。

```json
{
  "available": true,
  "system": [["ACE Music", "0.4.0"], ["System", "macOS 26.3 · arm64"]],
  "lines": [{"text": "13:03:30.439 | SUCCESS | engine | models ready", "error": false}]
}
```

サービスをターミナルで実行している場合、ログはターミナルに表示され、`available` は false になります。`GET /api/logs/export` は、サービス、インストーラー、モデルプロセスのより長いログを、同じ処理をしたうえで1つのテキストファイルとして返します。`--tunnel` で起動したサービスにはこれらのルートがありません。

### `GET /api/service/config`

サービス起動時のオプション（`models`、`out`、`staged`、`bits`、`backend`、`lm-backend`、…）を文字列で返します。`acemusic service start` はこの情報を読み取り、実行中のサービスが指定したオプションと一致するかを確認します。

### `POST /api/model/wake`

`readiness` が `cold` のときにモデルの読み込みを開始します。`{"accepted": true}` を返します。

<a id="post-apimodelinitialize"></a>

### `POST /api/model/initialize`

`{"weight_bits": 4}` のように指定して、言語モデルを 4、8、16 ビットのいずれかで再読み込みします。MLX バックエンドで、生成中やキュー待ちの曲がない場合に使えます。レスポンスはステータス 202 で、ボディは `/api/info` と同じです。`readiness` が再び `ready` になるまで `/api/info` を取得してください。読み込まれた精度は設定ファイルに `mlx_bits` として保存され、次回の起動でも `--bits` を指定しない限り同じ精度で読み込まれます。

### `POST /api/shutdown`

サービスを停止し、モデルが使うメモリを解放します。レスポンスはステータス 202 で、`{"shutting_down": true}` を返します。その後、サービスは新しい曲の受け付けを停止し、生成中の曲の状態を保存してからモデルのプロセスを終了します。リクエストが受け付けられた時点では、サービスはまだ終了していません。ポートが接続を拒否するようになれば終了しています。

```sh
curl -s -X POST $ACE/api/shutdown
```

<a id="make-a-song"></a>

## 曲を生成する

### `POST /api/sessions`

曲の生成を開始します。必須フィールドは `caption` だけです。

```sh
curl -s -X POST $ACE/api/sessions -d '{
  "caption": "Synth pop, bright female vocal, 118 BPM",
  "lyrics": "[Verse]\nNeon on the water\n\n[Chorus]\nStay a little longer",
  "duration": 150,
  "seed": 42,
  "abc": true
}'
```

```json
{
  "id": "71e7e6b03f0445e683e8959004475084",
  "status": "running",
  "options": {"caption": "Synth pop, bright female vocal, 118 BPM", "duration": 150, "seed": 42, "abc": true},
  "song": {"title": "Synth pop, bright female vocal, 118 BPM", "rating": 0, "workspace": "default",
           "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=draft"},
  "batch": ["71e7e6b03f0445e683e8959004475084"]
}
```

`options` には、すべてのデフォルト値を補ったリクエストが返ります。別の曲を生成中の場合、`status` は `queued` になります。`batch` には、このリクエストで生成を開始したすべての曲の ID が入ります。

| フィールド | 型 | 意味 |
| --- | --- | --- |
| `caption` | テキスト | 曲のイメージを指定します。スタイル、楽器、ムード、歌声、テンポなどです。 |
| `lyrics` | テキスト | `[Verse]` などのセクションタグを含む歌詞です。インストゥルメンタルの場合は空にします。 |
| `duration` | 秒 | 省略すると長さは自動で決まります。ACE-Step と YuE2 では `-1` も使えます。Flash は 0.08〜600 秒、YuE2 は 1〜360 の整数秒、ACE-Step 1.5 は 10〜600、1.0 は 10〜240 を受け付けます。 |
| `yue2_cot` | テキスト | 標準の YuE2 専用です。`full` はメロディーとコードを、`melody` はメロディーだけを計画し、`off` は ABC を省きます。新しい曲では `full`、楽譜を指定した場合は `melody` が既定です。楽譜を使うには `full` または `melody` が必要です。 |
| `max_duration` | 秒 | 長さの上限です。より短い `max_duration` を指定すると、`duration` もその値に制限されます。 |
| `seed` | 整数 | サンプリングのシードです。省略した場合や負の値を指定した場合は、サービスがランダムに選び、`options.seed` で返します。 |
| `abc` | ブール値 | `true` にすると、音楽の生成前に楽譜を生成します。 |
| `music` | ブール値 | `false` にすると、楽譜のみを生成し、オーディオは生成しません。 |
| `score` | テキスト | 新たに楽譜を生成する代わりに、生成の基にする ABC 楽譜を指定します。そのテンポ、調、拍子が計画に反映されます。 |
| `reference_id` | テキスト | ACE-Step 1.5 専用です。録音から直接カバーする、オーディオのある完成済みのライブラリの曲の完全な ID です。`score` と `abc` は指定しないでください。 |
| `score_octaves` | -2〜2 | `score` のボーカル声部をオクターブ単位で移動してから生成します。別の声でカバーするときに使います。`1` で男性の曲を女性が、`-1` でその逆を歌います。曲には移動後の楽譜が保存されます。 |
| `score_semitones` | -12〜12 | `score` 全体を半音単位で移調してから生成します。調号、すべての音符、コード名が一緒に移動します。男性の曲を女性が歌うときは、4 度か 5 度上げる（5 か 7）ことがよくあります。 |
| `voice` | 曲の ID | Flash のみ。この曲の声で歌います。先に声のクリップが必要です（[参照クリップ](#post-apisessionsidreference)）。`lyrics` と `music` が必要で、`score` は受け付けず、`abc` をオンにします。 |
| `style` | 曲の ID | Flash のみ。この曲のスタイルに従います。先にスタイルのクリップが必要です |
| `style_slot`、`style_turn` | 真偽値 | スタイルのクリップをプロンプトの参照スロット（既定 `true`）、前のチャットターン（既定 `false`）、または両方で渡します |
| `bpm`, `keyscale`, `timesignature` | 数値、テキスト、テキストまたは数値 | 計画のテンポ、調（`"B♭ major"`）、拍子（`"3/4"`、または 1 小節あたりの拍数。`6` だけなら 6/8）を上書きします。モデルが書く楽譜も同じ値で始まります。`score` を渡した場合は、その楽譜を指定の `bpm` に変えます。 |
| `language` | テキスト | 歌唱の言語です。`en` や `ko` のようなコード 1 つで指定し、計画に書き込まれます。 |
| `plan_caption` | テキスト | モデルが計画に書く説明を置き換える説明です。最大 2048 文字です。音楽トークンと DiT はこの説明に従い、`metadata.condition.caption_source` は `given` になります。`N/A` のような仮の値や、`</think>` のようなモデル用のマーカーは拒否されます。 |
| `plan_caption_prompt` | ブール値 | `true` にすると、計画の後、楽譜と音楽の段階でも `caption` の代わりに `plan_caption` を読みます。`plan_caption` が必要です。説明、歌詞、それらの見出しは合わせて 4096 文字以内にしてください。デフォルトは `false` です。 |
| `streaming` | ブール値 | Flash の既定は `true` です。ACE-Step 1.5 では `true` でストリーミングを有効にできます。YuE2 と ACE-Step 1.0 は一括生成のみです。 |
| `think` | 真偽値 | ACE-Step 1.5 のみ。`false`：言語モデルは音楽トークンを作らずにプランだけを書き、DiT がそこから曲全体を生成します。ストリーミングと `reference_id` は使えません。既定は `true`。 |
| `batch` | 整数 | 生成を開始する曲数です。シードは `seed`、`seed + 1`、…となります。 |
| `concurrency` | 1〜4 | キュー待ちの新しい曲を同時に生成できる数です。デフォルトは 1 です。 |
| `workspace` | テキスト | 曲の保存先となる、ライブラリのワークスペースの ID です。 |
| `sampling` | オブジェクト | 言語モデルのステージ別（`plan`、`abc`、`music`）サンプリング設定です。例は `{"music": {"temperature": 0.9, "top_k": 80}}` です。フィールドは `temperature`、`top_k`、`top_p`、`penalty`、`window` です。 |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | | 順に、DiT ソルバー（`ab3`、`euler16`）、ステップ数、ガイダンス、ウィンドウのつなぎ目で再計算するフレーム数、楽譜を更新する間隔（小節数）です。デフォルトは評価に使った設定です。 |
| `audiocpp_options` | オブジェクト | 選択中の audio.cpp モデルのオプションです。[CLI と API](AUDIOCPP.md#cli-and-api)を参照してください。 |

曲の `status` は、次のいずれかです。

| ステータス | 意味 |
| --- | --- |
| `created`, `queued` | 受け付け済みで待機中です。 |
| `running` | 生成中です。 |
| `pausing`, `paused` | 一時停止を要求した状態と、一時停止中の状態です。`resume` で再開できます。 |
| `stopped` | 途中で終了した状態です。生成済みの内容は保持されます。 |
| `complete` | 完了しています。 |
| `failed` | エラーで終了しています。最後の `error` イベントに原因が記録されています。 |

<a id="preview-and-edit-a-flash-plan"></a>

### Flash のプランをプレビューして編集する

楽譜を指定せずに、`"abc": false` と `"music": false` を付けて説明を送ります。
オーディオのないライブラリ項目が作られるので、最後の `metadata` イベントを読み取ります。
曲を作るには、元の `caption`、歌詞、確定したシードを付けて新しいリクエストを送ります。
プランの説明を `plan_caption` にコピーし、必要に応じて `language`、`bpm`、`duration`、`keyscale`、`timesignature` を指定します。省略したフィールドは Flash が決めます。
`music` は true にし、`abc` はそれとは別に選びます。

Web ページは、`format` が `acemusic-generation-inputs`、`version` が 1 の UTF-8 の JSON ファイルを書き出します。中には 2 つのオブジェクトがあります。

- `options` には、1 曲分の Flash への直接の入力が入ります。編集したプランのフィールドと数値のシードも含まれます。下書きを書き出すと、ランダムなシードが確定し、フォームに表示されます。
- `runtime` には、`model`（`flash`）と、取得できる精度、コアの通過回数、ウィンドウの設定を記録します。読み込んでも、これらの設定は手元の値のままです。LoRA を使用中の場合は、`name`、`sha256`、`scale` を持つ `lora` が加わります。`lora` がないか null の場合は、アダプターを使っていないことを示します。

読み込み時には、フォームを置き換える前に、ファイル（最大 64 KiB）と、現在のアダプターのダイジェストおよび強度を確認します。アダプターのファイル名は手元で違っていてもかまいません。読み込みによって生成が始まったり、アダプターが切り替わったりすることはありません。アップロードした曲、カバー、楽譜を指定したリクエストは、この形式では書き出せません。

### `GET /api/sessions/{id}`

`batch` を除いた同じオブジェクトを返します。内容は `id`、`status`、`options`、`song`（`title`、`rating`、`workspace`、`cover`）です。

<a id="follow-a-song"></a>

## 曲の進行を追う

### `GET /api/sessions/{id}/events?since=N`

最新の `progress` を取得するには `&progress=1` を追加します。段階の合間と完了後は `null` です。`stage` は `first_window`（ストリーミングの音楽トークン）、`music`（曲全体の音楽トークン）、`dit`（現在のパスのステップ）のいずれかです。`current` を `total` で割ると現在の段階の進捗になります。YuE2 の自動長では曲全体の長さが決まるまで `total` は `null` です。進捗はイベント番号に影響しません。

番号 N より後のイベントを一度に最大 256 件と、曲のステータスを返します。

```json
{
  "events": [
    {"seq": 1, "event": "status", "status": "running", "seed": 42, "elapsed": 0.0},
    {"seq": 10, "event": "metadata", "elapsed": 1.5,
     "metadata": {"bpm": 118, "keyscale": "A major", "timesignature": 4, "duration": 150,
                  "language": "en", "caption": "…"}},
    {"seq": 23, "event": "audio", "start": 0, "end": 215040, "sample_rate": 48000, "elapsed": 9.7}
  ],
  "status": "running"
}
```

最後に取得したイベントの `seq` を `since` に設定してポーリングします。すべてのイベントに `seq`、`event`、`id` が含まれます。生成した曲のイベントには、曲の生成開始からの経過秒数を表す `elapsed` も含まれます。

| `event` | フィールド | 意味 |
| --- | --- | --- |
| `status` | `status` | 曲の状態が変わりました。最初のイベントには `seed`、最後のイベントには `samples` が含まれます。 |
| `metadata` | `metadata` | 計画です。`bpm`、`keyscale`、`timesignature`、`duration`、`language`、`caption` が含まれます。 |
| `abc` | `text` | ここまでに生成した楽譜です。 |
| `abc_final` | `text` | 完成した楽譜です。 |
| `lm_progress` | `stage`, `tokens`, `seconds` | 現在のステージ（`plan`、`abc`、`music`）で、ここまでに生成したトークン数です。毎回、前の値を置き換えます。合計しないでください。 |
| `stage_end` | `stage`, `reason`, `seconds`, `tokens` | ステージが完了しました。 |
| `dit`, `decoder` | `start`, `end`, `seconds` | 1 ウィンドウ分の DiT またはオーディオデコーダーの処理が完了しました。`start` と `end` の単位はフレームで、1 秒あたり 25 フレームです。 |
| `audio` | `start`, `end`, `sample_rate` | `start` から `end` までのサンプルを取得できるようになりました。 |
| `first_pcm` | `samples` | 最初のオーディオが準備できました。 |
| `fork` | `source`, `seed` | この曲は `source` から再生成したものです。 |
| `warning`, `error` | `message` | |

ほかのイベントが返ることもあります。未知のイベントは無視してください。ここまでに生成されたオーディオの長さは、最後の `audio` イベントの `end` を 48000 で割った値です。

<a id="get-the-audio"></a>

## オーディオを取得する

### `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg`

曲を 48 kHz ステレオのファイルとして取得します。ラウドネスは −16 LUFS に調整されます。完了した曲のほか、一時停止または停止した曲でも使え、その時点までに生成した内容を取得できます。オーディオがまだない曲にはステータス 400 が返ります。`/m4a` は AAC で、FFmpeg が必要です（Mac では不要）。

```sh
curl -s $ACE/api/sessions/$ID/mp3 -o song.mp3
```

### `GET /api/export/formats`

このコンピューターで使えるダウンロード形式を返します。`formats` はリストで、各項目に `id`（`flac`、`mp3`、`wav`、`m4a`、`opus`、`ogg`）、`media`（コンテンツタイプ）、`available`、`reason` があります。`reason` は、`available` が `false` のときに足りないものを示し、それ以外では `null` です。

<a id="post-apiarchives-and-get-apiarchivesname"></a>

### `POST /api/archives` と `GET /api/archives/{name}`

複数の曲のオーディオを 1 つの ZIP にまとめます。`POST` は、最大 200 件の曲の ID を入れた `ids` と、`format`（デフォルトは `flac`）を受け取ります。ZIP の準備ができると、取得先のアドレス `url`、収録した曲数 `songs`、オーディオがないか書き出せなかったために除いた曲数 `skipped` を返します。ZIP は 1 時間取得できます。

### `GET /api/sessions/{id}/pcm?start=S&end=E`

生成中の曲を再生するために、S から E までの生のサンプルデータを取得します。ボディは 32 ビット浮動小数点、リトルエンディアン、ステレオインターリーブ、48 kHz です。1 サンプルフレームあたり 8 バイトです。1 回のリクエストで取得できるのは最大 32 秒（1 536 000 フレーム）で、最後の `audio` イベントの `end` を超える範囲は取得できません。

```sh
curl -s "$ACE/api/sessions/$ID/pcm?start=0&end=480000" -o first-10s.f32
ffplay -f f32le -ar 48000 -ch_layout stereo first-10s.f32
```

`mix=preview`（生成中のデフォルト）は、生成されたオーディオをそのまま返します。`mix=track`（完了後または停止後のデフォルト）は、最終的なラウドネスに調整して返します。

### `GET /api/sessions/{id}/cover`

曲のジャケット画像を取得します。画像を置き換えるには、PNG、JPEG、WebP のいずれかの画像のバイトデータを、対応する `Content-Type` とともに `POST` で送信します。

<a id="control-a-song"></a>

## 曲を制御する

いずれも `{}` を受け取り、曲のオブジェクトを返します。

| リクエスト | 動作 |
| --- | --- |
| `POST /api/sessions/{id}/pause` | 次に安全に中断できる時点で一時停止します。ステータスは `pausing` から `paused` に変わります。 |
| `POST /api/sessions/{id}/resume` | 一時停止中の曲の生成を再開します。 |
| `POST /api/sessions/{id}/stop` | 曲の生成を終了し、生成済みの内容を保持します。 |

### `POST /api/sessions/{id}/retake`

この曲の冒頭を保持し、残りを再生成する新しい曲の生成を開始します。元の曲は残ります。生成中の曲は、先に一時停止または停止してください。

| ボディ | 保持する内容 |
| --- | --- |
| `{"seconds": 30, "seed": 43}` | 冒頭 30 秒のオーディオです。カット位置は、音楽トークン 1 個分の 80 ms 単位で切り捨てます。 |
| `{"abc_prefix": "X:1\n…", "seed": 43}` | 指定した楽譜の冒頭の小節です。 |

新しい曲のオブジェクトを返します。その曲の `fork` イベントには、元の曲と実際のカット位置が示されます。

### `POST /api/sessions/{id}/reference`

完成した曲から、新しい曲の `voice` または `style` に使うクリップを作ります。同じパスへの `GET` は既存のクリップを返します。

```json
{"kind": "voice", "start": 48, "lyrics": "the words sung in the clip"}
```

`kind` は `voice` か `style` です。`start` がなければサービスが部分を選びます。声には分離済みのボーカルと歌詞が必要です。歌詞は `lyrics`、またはボーカルの認識結果から取ります。応答には `start`、`end`、`seconds`（エンコードの所要時間）が入り、声の場合は `lyrics` も入ります。足りないものがあると、理由とともにステータス 400 を返します。

<a id="scores-and-covers"></a>

## 楽譜とカバー

### `POST /api/sessions/{id}/score`

曲の楽譜を返します。

```json
{"abc": "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|", "source": "song", "seconds": 30.0}
```

楽譜付きで生成した曲では、`source` は `song` です。それ以外の場合は SheetSage2 がオーディオを採譜し、レスポンスは `source: "sheetsage2"` になります。楽譜は曲とともに保存されます。曲の生成が完了している必要があります。SheetSage2 がない場合は、ステータス 409 と `{"error": "Install SheetSage2 first", "install": true}` を返します。

<a id="make-a-cover"></a>

### カバーを作成

カバーは、別の曲の楽譜に沿って生成する新しい曲です。

```sh
ABC=$(curl -s -X POST $ACE/api/sessions/$ID/score | jq -r .abc)
curl -s -X POST $ACE/api/sessions -d "$(jq -n --arg abc "$ABC" \
  '{caption: "Jazz trio, brushed drums, gentle vocal", score: $abc, duration: 30}')"
```

元の曲の長さを保つには `duration` にその長さを、歌詞を保つには `lyrics` にその歌詞を指定します。

<a id="get-apicover-and-post-apicoversetup"></a>

### `GET /api/cover` と `POST /api/cover/setup`

`GET /api/cover` は、SheetSage2 のセットアップ状況を `ready`、`folder`、`device`、`error` で返します。`POST /api/cover/setup` に `{"folder": "/path/to/folder"}` を送ると、そのフォルダーに `SheetSage2/`、`MERT-v2-FullSong/`、`.venv/` があるかを確認し、正常に動作すれば設定を保存します。インストール方法は [COVER.md](COVER.md) を参照してください。

<a id="pictures"></a>

## 絵

モデルが stable-diffusion.cpp で作るアートワークと動画クリップです。一度に 1 つだけ作り、音楽モデルの動作中は作りません。

| リクエスト | 動作 |
| --- | --- |
| `GET /api/pictures` | `models`（`id`、`name`、`license`、`size`、`download`：残りのダウンロードバイト数、`installed`。動画モデルには `width`、`height`、`seconds` を持つ `video` もあります。`online`（true なら[オンラインプロバイダー](APP.md#video-models-of-an-online-service)のモデル。使われる `provider`、最後の画像を指定できるかを示す `last`、`video` の中に選べる長さ `lengths` も付きます））、`providers`（それぞれの `models`、キーの有無 `key`、優先して使うかを示す `preferred`。キーそのものは返しません）、`problems`（使えない自作レシピとその理由）、`styles`、選択中の `model` と `video_model`、進捗付きの `install`、インストール済みエンジンの `versions`、使用中の `version`、推奨の `recommended_version`、`supported`、エンジンがない場合はその理由 `reason` |
| `GET /api/pictures/versions` | このコンピューター向けに公開された最新のエンジン：`version`、`published`、`size`、`installed`。GitHub に問い合わせます |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}`, `{"provider": ID, "key": KEY}` | モデルまたはエンジンのバージョンのダウンロード、その中止、インストール済みのものの選択、プロバイダーのキーの保存（空のキーで削除）。`{"provider": ID, "prefer": true}` でそのプロバイダーを優先します |
| `GET /api/encoder` | アップロードした曲に使う音声エンコーダー：`installed`、`download`（残りのダウンロードバイト数）、`install`（ダウンロードの `status`：`running`、`complete`、`cancelled`、`failed` のいずれか、`error`、`bytes`、`bytes_done`） |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | そのダウンロードを開始または中止します。その間もサービスは動作し続けます |
| `GET /api/sessions/{id}/pictures` | 曲の `pictures`（新しい順）、`used`、提案 `suggestion`（`style`、`scene`）、`status`（`idle`、`waiting`、`drawing`）と `done`、`total`、`progress`。`error` は前回失敗した理由です。`?turn=N` で別の場面を提案します |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed", "kind", "from", "last", "seconds", "look"}` | 描画を始めます。どのフィールドも省略できます。`count` は 1〜8、`shape` は `square`、`wide`、`tall` です。`"kind": "video"` では動画モデルがクリップを作ります。このコンピューターでは WebM、オンラインでは MP4 です。`from` は最初の画像の一覧、`last` は最後の画像で、曲の絵の名前か `data:image/jpeg;base64,` のアドレスを渡します。`seconds` はモデルの `lengths` の 1 つです。`style` のない `scene` はそのまま使われます。`look` は見た目だけを書くもので、場面は曲から選ばれます |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 絵を曲のジャケットにする、または削除する |
| `POST /api/sessions/{id}/pictures/original` | 最初のジャケットに戻す |
| `POST /api/sessions/{id}/pictures/cancel` | 描画を止めます。完成した絵は残ります |

<a id="music-videos"></a>

## ミュージックビデオ

ミュージックビデオの描画とエンコードはページが行います。サービスはモデルが書いたデータを渡し、ファイルを保存します。

| リクエスト | 結果 |
| --- | --- |
| `GET /api/sessions/{id}/visuals` | `rate`（毎秒 25 フレーム）、`tokens`（1 フレームに 1 つの音楽トークン）、`latent`（`rows`、`frames`、`data`。latent を 8 ビット値にして base64 で行ごとに並べたもの。関連するチャンネルが隣り合います）、`abc`（書かれた楽譜）、`seconds`（生成にかかった秒数）。アップロードした曲やほかのモデルの曲では各項目が空で、`latent` は `null` です |
| `POST /api/sessions/{id}/video?at=N` | 本文（最大 16 MiB）を新しい動画の N バイト目に書き込みます。0 から書くと最初からやり直します。以降の断片は隙間を空けられません |
| `POST /api/sessions/{id}/video?finish=N` | N バイトがすべて届いていれば動画を公開し、`{"video": N}` を返します |
| `POST /api/sessions/{id}/video?cancel=1` | 未完成の動画を破棄します。以前に書き出した動画は残ります |
| `GET /api/sessions/{id}/video` | 最後に書き出した MP4 ファイル |
| `GET /api/sessions/{id}/video?info=1` | `{"video": bytes}`（バイト数）。ない場合は `null` |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | `making` も返します。`acemusic video` が依頼した動画の進み具合で、`done`（0〜1）、`finished`、`error` のいずれかです |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`。ページで編集した内容で、ない場合は `null`。`POST` で保存します |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 動画に使う画像や動画を、動画本体と同じように分割して追加します。`finish=N` で完了、`cancel=1` で中止、`remove=1` で削除します |
| `GET /api/sessions/{id}/video/media` | 追加したファイルの一覧。`?file=NAME` を付けるとその 1 つを返します |

<a id="projects"></a>

## プロジェクト

[編集](APP.md#the-editor)画面のプロジェクトです。`ops` の時刻は秒、`project` の中の時刻は 48 kHz のサンプル数です。変更する側は `by` に名前を入れます。

| リクエスト | 結果 |
| --- | --- |
| `GET /api/projects` | プロジェクトの一覧。最後に変更したものが先頭です。`id`、`name`、`revision`、`updated`、`width`、`height`、`length`（サンプル数）、`clips`（数）、`film`（ミュージックビデオの元の曲） |
| `POST /api/projects` `{"project", "film"}` | 全体の内容からプロジェクトを作ります。`id`、`revision`、`project` を返します |
| `GET /api/projects/{id}` | トラックとクリップを含む `project` と `revision` |
| `GET /api/projects/{id}/outline` | エージェント向けの要約。トラック、クリップ、`length`（秒）、`files`、`revision`、作業中の `agents`、`making` |
| `POST /api/projects/{id}/edits` `{"ops", "by", "note", "base", "doing", "dry_run", "request"}` | 操作をすべて実行するか、何も変えません。`base` は判断のもとにしたリビジョンです。`dry_run` では何も変えません。同じ `request` は 2 回送っても 1 回だけ実行します。`revision`、`changed`、`removed`、`made`、`notes` を返します。その後にほかの誰かが同じクリップを変えていた場合は、`conflicts` と `now` を付けて 409 を返します |
| `POST /api/projects/{id}` `{"base", "by", "note", "set", "tracks", "order", "clips"}` | ページが送る内容です。新しいトラックやクリップ、変わったものを ID ごとに送り、消えたものは `null` にします。衝突時は上と同じく 409 と `conflicts` を返します |
| `POST /api/projects/{id}/undo` `{"by", "revision"}` | `by` の最後の変更、または `revision` の変更を取り消します |
| `GET /api/projects/{id}/changes?since=N` | リビジョン N より後の `changes`（それぞれ `by` と `note` 付き）と、`revision`、`agents`、`making` |
| `POST /api/projects/{id}/agents` `{"by", "doing"}` | 誰が何をしているかを伝えます。`doing` を空にすると退出します。`GET` は一覧を返します |
| `GET /api/projects/{id}/make` | ここで生成できるもの（`speech`、`sound`、`music`、`picture`、`video` とそのモデル）と `jobs` |
| `POST /api/projects/{id}/make` `{"items", "by", "paid"}` | 1〜40 個のクリップを生成し、それぞれの位置に置きます。すぐに `clips`（ID）を返すので、`making` で進み具合を確認します。`paid` がないとオンラインモデルは拒否されます。`{"cancel": CLIP}` で 1 つを止めます |
| `GET /api/projects/{id}/look?at=1,2.5` | 動画のフレームを 1 枚の JPEG に並べます。`at` の時刻（最大 48）か、`from` から `to` までの `count` 枚です。`width` は 1 枚ごとの幅です |
| `POST /api/projects/{id}/export` `{"quality", "fps", "from", "to"}` | 動画を書き出します。`quality` は 480、720、1080、1440、2160、`fps` は 24、25、30、50、60 です（省略するとプロジェクトのフレームレート）。`GET` は進み具合を返します。`done`（0〜1）、`finished`（バイト数）、`error` のいずれかです |
| `GET /api/projects/{id}/film` | 書き出した MP4 |
| `POST /api/projects/{id}/media?file=NAME&at=N` | ファイルを最大 16 MiB ずつ保存します。`finish=N` で完了します。NAME は 32 桁の 16 進数と拡張子です。`GET` はファイルを返します |
| `POST /api/projects/{id}/files` `{"file", "name"}` | 保存したファイルを、元の名前 `name` でプロジェクトに登録します。`GET` は一覧を返します |
| `POST /api/projects/{id}/copy` `{"name"}` | 別のプロジェクトとして複製します。ファイルもそれぞれ別になり、名前は `name` です。`id` と `revision` を返します |
| `POST /api/projects/{id}/sound?at=N` | できあがったミックスの WAV を `media` と同じように分けて受け取ります。`format=flac`、`mp3`、`m4a`、`opus`、`ogg` でその形式に変換し、`GET` で一度だけ受け取れます |
| `POST /api/projects/{id}/delete` `{}` | プロジェクトとそのファイルを削除します |

`edits` の操作と `make` の項目は[エージェントスキル](../skills/acemusic/guide.md#edit-a-film-on-many-tracks)で説明しています。`look`、`export`、動画や音声の追加には、サービスのコンピューターに Chrome、Edge、Chromium、Brave のいずれかが必要です。

<a id="stems"></a>

## ステム

### `GET /api/sessions/{id}/stems`

曲のトラック、それらに対して実行中のタスク、作業の種類ごとにインストール済みの audio.cpp モデルを返します。

```json
{"status": "complete", "model": "htdemucs", "family": "htdemucs", "license": "MIT (Meta Demucs)", "scale": 0.904, "seconds": 8.11,
 "stems": [{"name": "vocals", "file": "vocals.opus", "url": "/api/sessions/ID/stems/vocals.opus", "export": "/api/sessions/ID/stems/vocals/audio", "peak": 0.73, "rms": 0.09, "score": false, "notes": true},
           {"name": "vocals-sung", "url": "/api/sessions/ID/stems/vocals-sung.opus", "export": "/api/sessions/ID/stems/vocals-sung/audio", "peak": 0.56, "rms": 0.08, "score": false, "notes": false,
            "derived": {"from": "vocals", "kind": "svs", "model": "soulx-svs", "family": "soulx_singer", "license": "Apache-2.0", "reference": {"song": "ID2", "track": "vocals"}}}],
 "sections": [{"start": 0.0, "label": "A"}, {"start": 16.8, "label": "B"}],
 "job": {"kind": "svs", "track": "vocals", "status": "complete", "model": "soulx-svs", "output": "vocals-sung", "seconds": 169.06},
 "models": {"htdemucs": {"family": "htdemucs", "backend": "metal", "license": "MIT (Meta Demucs)", "available": true}},
 "tools": {"midi": {"rosvot": {"family": "rosvot", "backend": "metal", "license": "Apache-2.0 (checkpoints), MIT (code)", "available": true}},
           "svc": {"soulx-svc": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}},
           "svs": {"soulx-svs": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}}},
 "transcription": true}
```

`status` は `none`、`running`、`complete`、`failed`、`cancelled` のいずれかです。ステムはクリップしないよう `scale` で Opus として保存されており、`1 / scale` を掛けて合計すると元の曲になります。`label` が同じセクションは似た響きです。後の分離が失敗またはキャンセルされた場合、以前のステムが残り、`last_attempt` に何が起きたかが入ります。`transcription` は SheetSage2 がセットアップ済みかどうかを示します。`engine` は audio.cpp エンジンがインストールされているかどうかを示します。`models` と `tools` の各モデルには `available` があり、false の場合は `reason` が `engine`（audio.cpp エンジンが未インストール）または `build`（インストール済みのエンジンがそのファミリーまたはデバイスに未対応）になります。重みのないモデルは一覧に出ません。低速な分離モデルには `slow: true` と `pace` が付きます。`pace` は、測定した環境（Apple Metal 上の DeFormer）でオーディオ 1 秒あたりにかかる処理時間の秒数、または `null` です。

`derived` を持つトラックは、スタジオでトラック `from` から作られたものです。`kind` が `svc` なら声質変換、`svs` なら歌声合成です。`notes` はそのトラックに audio.cpp の採譜結果があるかどうかを示します。`job` はこの曲で最後に行われたトラックのタスク（`kind` は `midi`、`svc`、`svs`）で、その `status` が `running` の間は、分離や他のタスクは待機します。`tools` はタスクの種類ごとにインストール済みのモデルとライセンスを示します。各ライセンスはそのモデルが作るものに適用されます。

### `POST /api/sessions/{id}/stems`

`{"model": "htdemucs"}` を送ると、完成した曲の分離を開始し、実行中の状態を返します。`status` が変わるまで GET をポーリングしてください。分離の実行中は状態に `progress` が、トラックのタスクの実行中は `job.progress` が入ります。形式は `{"kind", "steps", "step", "step_index", "stage", "done", "total", "piece", "pieces", "fraction", "started", "step_started", "unit", "advanced", "updated"}` です。`done` と `total` は、現在のステップでモデルが処理し終えたチャンク、ウィンドウ、区間の数とその総数で、audio.cpp エンジンが数えたものです。`fraction` はタスク全体のうち終わった割合で、現在のステップが作業量を数えられない間は `null` です。`piece` と `pieces` は、長いトラックを分割してモデルに送るときに設定されます。`unit` は、`done` がオーディオの断片を数えている場合は `chunk` で、断片 1 つにかかる時間はほぼ同じです。モデルの決まった段階を数えている場合（ROSVOT）は `phase` で、そこから残り時間を見積もることはできません。`advanced` は数が最後に進んだ時刻です。時刻は Unix 時間の秒です。インストールされているモデルが 1 つだけなら `model` は省略できます。`POST /api/sessions/{id}/stems/cancel` で分離またはトラックのタスクを停止します。

<a id="tracks"></a>

### トラック

| リクエスト | 機能 |
| --- | --- |
| `GET …/stems/{name}.opus` | 保存されたトラック。`scale` で保存された Opus |
| `GET …/stems/{name}/audio.{format}` | 曲のレベルに戻したトラックをダウンロード形式で返します：`flac`、`mp3`、`wav`、`m4a`（AAC）、`opus`、`ogg`（Vorbis） |
| `POST …/stems/{name}/notes` `{"model": "rosvot"}` | `tools.midi` の audio.cpp モデルでトラックを MIDI に採譜します。`{name}` が `mix` なら曲全体を採譜します。実行中の状態を返すので、`job.status` が変わるまで GET をポーリングします |
| `GET …/stems/{name}/notes` | 保存された採譜結果：`model`、`family`、`license`、`seconds`、`parts`（`name`、`program`、`drums`、秒単位の `[start, end, MIDI pitch, velocity]` である `notes`） |
| `GET …/stems/{name}/notes.mid` | 同じ採譜結果の標準 MIDI ファイル |
| `POST …/stems/{name}/lyrics` `{"model": "qwen3-asr"}` | `tools.asr` の audio.cpp モデルでボーカルトラックの歌詞を書き起こします。任意の `language`（例：`"Chinese"`）を指定すると言語の判別を省きます。実行中の状態を返すので、`job.status` が変わるまで GET をポーリングします |
| `GET …/stems/{name}/lyrics` | 保存された歌詞：`model`、`family`、`license`、`seconds`、`language`、`text`、`lines`（秒単位の `start` と `end`、`text`）、`words`（`word`、`start`、`end`） |
| `GET /api/sessions/{id}/timed-lyrics` | 曲の歌詞とその時間：`lines`（`row`：`lyrics` の行番号、0 から。`text`、秒単位の `start` と `end`、`estimated`）、`sung`（歌う行の数）、`track`（聞き取ったトラック、`vocals` か `mix`。その前は `null`）、`source`（今なら聞き取るトラック。音声がなければ `null`）、`model`、`language`、`job`（ステムと同じ） |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": "qwen3-asr"}` | `tools.asr` のモデルで曲を聞き取ります。分離済みならボーカルだけを聞き取ります。どちらの項目も省略できます。`job.status` が `running` でなくなるまで GET をポーリングします。`stems/cancel` で停止します |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 時間付きの歌詞の LRC ファイル。まだ時間がなければステータス 400 |
| `POST …/stems/{name}/convert` | ボーカルトラックを別の声に変え、メロディー、歌詞、タイミングは保ちます。下記参照。結果は新しいトラック `{name}-{family}` です |
| `POST …/stems/{name}/sing` | ボーカルのメロディーに乗せて別の声で歌詞を歌い直します。下記参照。結果は新しいトラック `{name}-sung` です |
| `POST …/stems/references` | 本文は音声ファイル（50 MB 以下、10 分未満）。参考の声として使う `{"upload": "ref-…"}` を返します |
| `POST …/stems/{name}/delete` `{}` | スタジオで作ったトラックを削除します。分離したステムはもう一度分離すると置き換わります |
| `POST …/stems/save` `{"tracks": [{"name": "drums", "volume": 1.0}, …]}` | トラックをそれぞれの音量（0〜2）でミックスしてライブラリの新しい曲にし、それを返します。`song.studio` に元の曲とトラックが入ります |

`convert` は `{"model": "soulx-svc", "reference": {"song": "ID2", "track": "vocals"}, "pitch_shift": 0}` を受け取ります。参考には別の曲の分離済みトラック、または `{"upload": "ref-…"}` を指定します。`convert` はその中で最も音の大きい 30 秒を使います。`pitch_shift` は半音単位で、−24 から 24 までです。

`sing` は同じフィールドに加えて、歌う歌詞 `lyrics` を受け取ります。省略すると曲自身の歌詞を使います。`reference.lyrics` では、参考の録音で歌われている歌詞を指定します。アップロードした参考では必須です。ライブラリの曲を参考にする場合は、その曲の歌詞や採譜した歌詞の代わりに使われます。ボーカルと参考の音符は ROSVOT で読み取るので、ROSVOT のインストールが必要です。声は参考の中の 6〜16 秒の歌唱フレーズ 1 つで決まります。歌詞は中国語と oh、yeah、la などの掛け声です。それ以外の英単語は拒否され、書き換えが必要な単語の一覧が返ります。

### `POST /api/sessions/{id}/stems/{name}/score`

1 つのステムを SheetSage2 で採譜し、結果を保存します。レスポンスには `abc` と `notes` が含まれます。`notes` は `[start, end, MIDI pitch]` のリストで、時間の単位は秒です。GET は保存済みの結果、または `{"abc": null}` を返します。

<a id="library"></a>

## ライブラリ

### `GET /api/sessions`

ライブラリの曲を 1 ページあたり 20 曲ずつ返します。

```sh
curl -s "$ACE/api/sessions?q=jazz&sort=newest&offset=0"
```

```json
{
  "sessions": [
    {"id": "71e7e6b03f0445e683e8959004475084", "title": "Evening piano", "caption": "Warm jazz piano",
     "status": "complete", "seconds": 30.0, "seed": 7, "rating": 1, "workspace": "default",
     "updated": 1796208991.9, "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=final"}
  ],
  "more": false
}
```

| パラメーター | 意味 |
| --- | --- |
| `source` | `source=1` を付けると各行に `source` が追加されます。アップロードした音声ではファイル名を含まない `{"upload": true}`、生成曲では `model` と記録済みの `step_lm`、`step_dit`、`step_vae` が返ります。 |
| `q` | 検索するテキストです。 |
| `offset` | スキップする曲数です。`more` が `true` の間は、20 ずつ増やします。 |
| `sort` | `newest`（デフォルト）、`oldest`、`liked` です。 |
| `workspace`, `playlist` | ID で指定したワークスペースまたはプレイリストの曲だけを取得します。 |

### `POST /api/sessions/{id}/song`

ライブラリに登録された曲の情報を変更します。`title`、`rating`（1 は「いいね」、−1 は「低評価」、0 はどちらでもない状態）、`workspace`、`comment`（聴き手のメモ。最大 4000 文字で、空文字列または `null` を指定すると削除）を変更できます。アップロードした曲では、`caption` と `lyrics` も変更できます。変更後の登録情報を返します。メモのある曲では、`GET /api/sessions/{id}` の `song.comment` とライブラリの各行の `comment` にメモが入り、ライブラリの検索（`q`）の対象にもなります。

```sh
curl -s -X POST $ACE/api/sessions/$ID/song -d '{"title": "Evening piano", "rating": 1}'
```

### `POST /api/library/upload`

オーディオファイルをライブラリに追加します。ボディにはファイル自体を送信し、上限は 300 MB です。`X-Filename` でファイル名、`X-Workspace` でワークスペースを指定します。どちらも URL エンコードします。曲名、説明、歌詞はファイルのタグから取得します。

```sh
curl -s -X POST $ACE/api/library/upload -H 'X-Filename: original.flac' --data-binary @original.flac
```

<a id="get-apilibrary-and-post-apilibrary"></a>

### `GET /api/library` と `POST /api/library`

ワークスペースでプロジェクトを分け、プレイリストで曲をまとめます。

```json
{"workspaces": [{"id": "default", "name": ""}],
 "playlists": [{"id": "534613cd7703", "name": "Favourites", "songs": []}]}
```

`POST` は `action` を受け取り、変更後の同じオブジェクトを返します。

| `action` | その他のフィールド |
| --- | --- |
| `create_workspace`, `create_playlist` | `name` |
| `rename_workspace`, `rename_playlist` | `id`, `name` |
| `delete_workspace`, `delete_playlist` | `id` |
| `add_song`, `remove_song` | `id`（プレイリスト）、`song` |
| `delete_song` | `id` — 曲とライブラリ内のファイルを完全に削除し、すべてのプレイリストからも削除します。生成の終了または一時停止を待ってから実行してください。 |

<a id="prompts"></a>

## プロンプト

### `GET /examples.json`

組み込みの 200 件のサンプルを返します。フィールドは `id`、`language`、`family`、`style`、`caption`、`lyrics` です。

<a id="get-apiprompts-and-post-apiprompts"></a>

### `GET /api/prompts` と `POST /api/prompts`

`GET` は、保存したプロンプトを新しい順に並べた `{"prompts": [...]}` を返します。

```json
{"id": "m66160a", "created": 1796208994.1, "name": "Evening", "caption": "Warm jazz piano",
 "lyrics": "", "language": "", "style": ""}
```

| `action` | その他のフィールド | レスポンス |
| --- | --- | --- |
| `save` | `caption`, `lyrics`, `name`, `language`, `style` | 保存したプロンプトを返します。同じ説明と歌詞を再び保存すると、既存のプロンプトを返します。 |
| `update` | `id` と変更するフィールド | プロンプトを返します。 |
| `delete` | `id` | |

<a id="settings"></a>

## 設定

### `GET /api/models/installed`

使用中のモデルフォルダーをローカルで確認します。`flash`、`step10`、`yue2` は利用の可否を示し、`step15` はインストール済みの `[LM, DiT, VAE]` の組み合わせを返します。

<a id="get-apisettings-and-post-apisettings"></a>

### `GET /api/settings` と `POST /api/settings`

`GET` は、使用中のフォルダーを `{"models": DIR, "audio": DIR}` で返します。

`POST` に `{"models": DIR, "audio": DIR}` を送ると、フォルダーの設定を保存し、そのフォルダーを使ってサービスを再起動します。レスポンスはステータス 202 で、`{"restarting": true}` を返します。サービスは選択したモデルに必要なファイルを確認します。曲を生成中の場合、このリクエストは拒否されます。

切り替えるときは現在のフォルダーと保存済みの設定を維持し、`launch.model` に `flash`、`yue2`、`ace-step-1.5`、`ace-step-1.0` のいずれかを指定します。[ACE Music API](APP.md#songs-made-online) では `acemusic-api` と、`launch.api_model` に `acemusic1.0` か `acemusic1.1-preview` を指定します。先に API キーが必要です。1.5 ではインストール済みの組み合わせを順に `step_lm`、`step_dit`、`step_vae` に指定します。

同じリクエストにオプションの `launch` オブジェクトを含めると、モデルの実行方法も保存できます。GPU に合わせて選ばれる設定を使う場合は `{"mode": "auto"}` を指定します。手動で設定する場合は `{"mode": "manual", …}` に `precision`、`staged`、`low_vram`、`split_vocab`、`decoder_half` の任意の項目を指定します。

どちらのモードでも、`launch.loop_depth` を 1、2、3 のいずれかに設定してコアの通過回数を選べます。デフォルトは 2 です。たとえば `{"mode":"auto","loop_depth":1}` なら、ハードウェアの推奨設定を維持します。保存するとワーカーが再起動し、コアを通過する各回に専用のキャッシュを割り当てます。`GET /api/launch` は、実際に使われる `loop_depth` と、その値の決定元を返します。トンネル経由の場合は、`GET /api/info` が実行中のワーカーの通過回数を返します。起動設定は、接続先の上流サービス上でローカルに管理します。サービスを `--loop-depth` 付きで起動した場合は、その値が最優先となり、次に `ACEMUSIC_LOOP_DEPTH`、保存した設定、デフォルトの順で適用されます。

<a id="get-apidesktop-and-post-apidesktop"></a>

### `GET /api/downloads` と `POST /api/downloads`

`{"source": "auto"}`：モデル、エンジン、パッケージのダウンロード元です。`auto`、`official`、`mirror` のいずれかです。[ダウンロード元](INSTALL.md#download-sources)をご覧ください。保存してもサービスは再起動しません。

### `GET /api/desktop` と `POST /api/desktop`

デスクトップクライアントのウィンドウを最小化または閉じたときに表示するものと、このコンピューターのペットです。`{"minimized": "pet", "pet": {"id": "cat", "shiny": false, "look": {"size": "s", "colour": "mint", "pattern": "dots", "wear": "bow"}, "number": "7F3K-92QD", "born": "2026-12-28T04:00:00+00:00", "left": 2}}`。`minimized` は `pet`、`player`、`none` のいずれかです。最初のペットが孵化するまで `pet` は null です。`left` は、あと何回引き直せるかを示します。

`POST` には `minimized`、または `id`、`shiny`、`look` を含む `pet` を渡します。`pet` を渡すと抽選 1 回として数えます。番号と誕生日はサービスが付け、4 回目は拒否します。保存してもサービスは再起動しません。

<a id="get-apiupdate-and-post-apiupdate"></a>

### `GET /api/update` と `POST /api/update`

新しい ACE Music が公開されているかどうか。`GET` はネットワークにアクセスせず、わかっていることを返します。

```json
{"current": "0.1.0", "auto": true, "auto_download": false, "skipped": null, "checked": true,
 "latest": "0.2.0", "available": true, "notes": null,
 "url": "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/tag/v0.2.0", "error": null}
```

このサービスがまだ問い合わせていないとき `checked` は false です。`latest`、`available`、`notes`、`url`、`error` は問い合わせの結果とともに返ります。`POST` は `auto`（起動時の確認。`settings.json` の `check_updates`）、`auto_download`（デスクトップクライアントが見つけたリリースを自分でダウンロードする。`auto_download_updates`、既定はオフ）と `skip`（再表示しないバージョン、または `null`。`skipped_update`）を保存し、`"check": true` を付けるとすぐに問い合わせます。Release の `latest.json`、それがない Release では GitHub の latest-release API を読みます。リクエストにはコンピューターの情報は含まれません。`ACEMUSIC_UPDATE_URL` でテストやミラー用の別のマニフェストを指定できます。

| リクエスト | 結果 |
| --- | --- |
| `GET /api/assistants` | このコンピューターで見つかったアシスタント：`id`、`name`、`connected`。`POST {"id": "claude", "connect": true}` でスキルを追加し、`false` で取り除きます |
| `GET /api/language` | このコンピューターの言語モデルと、サーバー `pi` の[オンラインの言語モデル](APP.md#online-language-models)：`servers` とその `models`、選択中の `chosen`、ダウンロードできる作詞モデルの `library`、進行中のダウンロード `pull`。`starting` が true の間は、オンラインのモデルがまだ増えることがあります。選択中のオンラインのモデルがなくなると、`missing` にその名前が入ります。`POST {"server", "model"}` で選択、`{"address"}` で OpenAI 互換サーバーを追加、`{"pull"}` で `library` のモデルを ID でダウンロード、`{"stop": true}` で中止します |
| `GET /api/language/providers` | オンラインの言語モデルの設定：モデルに接続するプログラム `pi`（`installed`、`pin` はこのリリースがインストールするバージョン、`size`、ダウンロード中は `done` と `total` を含む `job`、起動できなかった理由の `error`）、選べる `protocols` と `presets`、ユーザーの `providers` とその `models`。キーについては有無（`key`）だけを返します。`POST` は同じ内容を返し、次のどれか 1 つを行います。`{"install": true}`, `{"stop": true}`, `{"uninstall": true}` と、エラーのあとで起動し直す `{"retry": true}` は pi のためのものです。`{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` はプロバイダーを変更し、`id` がなければ追加します（省いた項目はそのまま、空の `key` はキーを削除、`saved` はその ID）。`{"remove": ID}` は削除、`{"find": ID}` はプロバイダーにモデルを問い合わせ（`found`）、`{"test": {"id", "model"}}` はモデルに短い返事を 1 つ求めます。プロバイダーに課金されることがあります（`tested`） |
| `GET /api/assistant/talks` | ページ自身のアシスタントとの会話の一覧（新しい順）：`talks` に `id`、`title`、`changed`（1970 年からの秒数）、`state` |
| `GET /api/assistant?talk=ID` | 1 つの会話：`title`、`state`、`messages`、`draft`（書いている途中の返事）、`progress`（`text`、`done`、`total`）、`queued`、`error`、`revision`。`state` は、ユーザーの番なら空、それ以外は `waiting`、`thinking`、`writing`、`working`、`shortening`、`asking`、`leaving`（別の音楽モデルでサービスが再起動し、その後会話が続く）のどれかです。`since=REVISION` を付けると、変わったときだけ `messages` を返します。メッセージの `role` は `user`、`assistant`、`step`（ツールの実行。`name`、`state`、`about` と、できたものの `card`）、`note` です。`asking` はユーザーだけが答える質問で、番号 `ask`、`kind`（`pay`、`install`、モデルのフォルダーの `folder`）、`name`、`bytes`、`license` があります。`POST {"text", "talk", "sight", "songs"}` で話しかけ、`talk` を省くと新しい会話が始まります。`sight` は開いているもの（`project`、`at`、`selected`、`song`）、`songs` は添える曲の ID、`pictures` は 4 枚までの JPEG 画像（`title` と base64 の `data`）、`skills` は追加したスキルの名前です。`talk` を付けて、`{"agree": true, "ask": NUMBER}` は質問への答え、`{"stop": true}` は停止（まだ伝えていない文は `unsaid` で返ります）、`{"again": true}` はエラー後の再試行、`{"title"}` は名前の変更、`{"delete": true}` は削除です。 |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 会話に添付された画像（JPEG）。名前はメッセージの `pictures` にあります |
| `GET /api/assistant/skills` | ユーザーが追加したスキル：`skills` に `name` と `about`。`POST {"files": [{"path", "data"}]}` はフォルダー内のすべてのスキルを追加し（パスはフォルダー内のもの、データは base64）、名前を `added` で返します。`{"remove": NAME}` は 1 つ削除します |
| `GET /api/assistant?place=write` | 曲の入力欄での作詞の手伝い。同じ `state`、`messages`、`draft`、`error`、`revision` があります。`POST {"place": "write", "text", "want"}` の `want` には `caption`、`description`（英語の説明）、`lyrics` を指定できます。省くと、説明、`---` だけの行、歌詞の順に返します。`caption`、`lyrics`、`instrumental` は入力欄の今の内容です。`{"stop": true}` で止め、`{"clear": true}` で消します |
| `GET /api/models` | このプログラムで使えるすべてのモデル：`models` に `id`、`name`、`kind`、`about`、`installed`、`used`、`recommended`、`download`（バイト）、`license`、`commercial`、`gated`、`online`、`reason`（ここで動かない理由）、`installs` に進行中のダウンロード。`POST {"install": ID}` でダウンロードし、`{"cancel": ID}` で中止し、`{"use": ID}` でインストール済みのモデルに切り替えます。音楽モデルを変えるとサービスが再起動します（`restarting`） |

<a id="performance-profile"></a>

## パフォーマンスプロファイル

サービスは、生成中やキュー待ちの曲がないときに、ベンチマークを一度に 1 件ずつ実行します。

| リクエスト | 結果 |
| --- | --- |
| `GET /api/profile/options` | デバイス、バックエンド、インストール済みの精度、同時実行数、選択可能な 10 曲を返します。`defaults` は事前選択された 4 曲を示します。`unavailable` は、起動できない各バックエンドと、そのバックエンドが返した理由の対応を示します。理由には、重みファイルやパッケージの不足などがあります。 |
| `POST /api/profile` `{}` | 4 曲の測定を開始します。`{"full": true}` は設定の組み合わせを一通り測定します。`{"selection": {...}}` は、選択した `samples`、`bits`、`modes`、`concurrency` を 1 つのデバイスで測定します。ステータス 202 とレポート ID を返します。 |
| `GET /api/profile` | 最新のレポート、または `null` を返します。 |
| `GET /api/profile?id=ID` | 曲ごとの処理時間を含むレポートを 1 件返します。ポーリングには `compact=1` を使います。`compare=ID` を付けると、別のレポートとの差分も返します。`id=reference` は、同梱された M5 Max の実測結果です。 |
| `GET /api/profile/history` | 保存したレポートを新しい順に返します。 |
| `GET /api/profile/report.md?id=ID` | レポートを Markdown 形式で返します。 |
| `POST /api/profile/stop` `{"id": ID}` | 安全に中断できる時点で測定を停止し、それまでの測定値を保持します。 |

数値の意味は [PROFILE.md](PROFILE.md) を参照してください。

<a id="errors"></a>

## エラー

エラーレスポンスは、フィールドが 1 つの JSON です。SheetSage2 に関するエラーでは `install` も含まれます。

```json
{"error": "caption is required"}
```

| ステータス | 発生する状況 |
| --- | --- |
| 400 | リクエストが不正な場合、または `POST` で指定した曲が存在しない場合です。 |
| 403 | `Host` がループバックの名前ではない場合、または別のサイトのページから `POST` が送られた場合です（[基本](#basics)を参照）。 |
| 404 | `GET` で指定した曲が存在しない場合（`{"error": "unknown session or range"}`）、またはパスが API に含まれない場合（HTML ページ）です。 |
| 409 | SheetSage2 が必要で、インストールされていない場合です。 |
| 502 | リクエストの処理中にモデルのプロセスが失敗した場合です。 |
| 503 | モデルの読み込みが続いている場合、またはモデルのプロセスがなくなった場合です。 |

曲の ID は 32 桁の 16 進数です。API には完全な ID を指定します。コマンドで使える短縮形は、コマンド側で完全な ID に解決されます。
