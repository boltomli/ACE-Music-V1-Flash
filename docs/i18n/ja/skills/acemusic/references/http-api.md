# ACE Music HTTP API

[English](../../../../../../skills/acemusic/references/http-api.md) · [简体中文](../../../../zh/skills/acemusic/references/http-api.md) · 日本語 · [한국어](../../../../ko/skills/acemusic/references/http-api.md)

Web ページと `acemusic` コマンドは、このサービス（`acemusic serve`、デフォルトは `http://127.0.0.1:23765`）を使用します。このページでは、リクエストを簡潔な表にまとめています。[docs/API.md](../../../docs/API.md) では、同じ API を使用例とともに説明しています。特に記載がない限り、リクエストとレスポンスは JSON です。エラーレスポンスは `{"error": "message"}` という形式で、ステータスは 400（不正なリクエスト、または POST で指定した曲が不明）、404（GET で指定した曲が不明）、409（SheetSage2 が未インストール）、502（SheetSage2 の処理に失敗）、503（モデルを読み込み中）のいずれかです。

<a id="contents"></a>

## 目次

- [サービス](#service)
- [曲](#songs)
- [曲の進捗を取得する](#following-a-song)
- [ライブラリ](#library)
- [カバー](#covers)
- [ステム](#stems)
- [プロジェクト](#projects)

<a id="service"></a>

## サービス

| リクエスト | レスポンス |
| --- | --- |
| `GET /api/info` | `readiness`（`warming`、`ready`、`failed`）、推奨構成で起動できず軽い構成を使うときの `smaller`（`cause`、`kind`、`steps`）、`failed` のときの `failure`（`cause`、`kind`）、`busy`、`current`（生成中の最初の曲の ID）、`running`（生成中のすべての曲の ID）、`queued`（ID）、`lm_backend`、`flash_precision`、`audio_backend`、`audio_device`、`sampling_defaults` |
| `GET /api/identity` | `{"service": "acemusic", "version", "build"}`：同じポートを使う別のプログラムと、このサービスを区別します。 |
| `GET /api/startup` | `models`（名前・パス・バックエンドごとの最新のローダー状態）、`models_root`、`warmup`（コンポーネントごとのワーカーの累積処理秒数と状態）、`hardware`（デバイス・プラットフォーム、各 GPU のメモリの種類と総容量・利用可能容量のバイト数。null のフィールドは情報を取得できなかった項目です。Apple の利用可能メモリは、起動時に取得した推定値です）、`readiness`、`seconds`（報告された読み込みとウォームアップの所要時間。準備完了時に確定します）。モデルの状態には `name`、`path`、`backend`、`status`（`loading`、`loaded`、`failed`）、完了時に測定した `seconds`、失敗時の `error` が含まれます。空のリストは、ローダーの測定値がまだ届いていないことを示します。 |
| `GET /api/service/config` | 読み取り専用の起動オプション（文字列値）、解決済みのモデル・オーディオディレクトリ、実行環境で利用可能なバックエンド・デバイス・精度です。サービスを再利用する際に、明示的に指定した `service start` オプションを確認するために使用します。省略されている値は確認できません。 |
| `POST /api/shutdown` `{}` | サービスの正常終了を要求します（202、`{"shutting_down":true}`）。新しい生成リクエストの受け付けを停止し、Ctrl-C と同じく、実行プロセスとワーカーのクリーンアップを行います。リクエストの受理は、終了の完了を意味しません。その後の設定の書き込みは拒否されるため、設定の書き込みによって終了処理が再起動に変わることはありません。 |
| `GET /api/models/installed` | 使用中のモデルフォルダーをローカルで確認します。`flash`、`step10`、`yue2` は利用の可否を示し、`step15` はインストール済みの `[LM, DiT, VAE]` の組み合わせを返します。 |
| `GET /api/settings` | `models`、`audio`：使用中のフォルダーです。 |
| `POST /api/settings` `{"models": DIR, "audio": DIR, "launch": {...}}` | フォルダーを保存し、そのフォルダーを使ってサービスを再起動します（202）。`launch` は省略可能で、省略すると保存済みの起動設定を維持します。GPU に合わせて選ばれた構成を使う場合は `{"mode": "auto"}`、手動で指定する場合は `{"mode": "manual", ...}` に `precision`、`staged`、`low_vram`、`split_vocab`、`decoder_half` の任意の項目を追加します。不明なフィールドや型が正しくない値は拒否されます。`GET /api/launch` で推奨構成と実際に適用された構成を確認できます。 |
| `GET /api/launch` | 検出したハードウェア、そのハードウェアの推奨構成、今回の起動で適用した構成です。 |
| `POST /api/launch` `{"recommended": true}` | 軽い構成に切り替わった後や起動に失敗した後に、推奨構成で起動し直します（202）。 |
| `GET /api/logs?errors=1` | `lines`（`text`、`error`）：サービスのログの末尾。ユーザー名、フォルダー、キーは除かれ、`errors=1` ではエラーの行だけを返す。`system`：システム情報。ログがターミナルに出力される場合、`available` は false |
| `GET /api/logs/export` | より長いログを、同じ処理をした1つのテキストファイルで返す |
| `GET /api/downloads`、`POST /api/downloads` `{"source": NAME}` | ダウンロード元：`auto`、`official`、`mirror` |
| `GET /api/desktop` | `minimized`：ウィンドウを隠したときに表示するもの（`pet`、`player`、`none`）。`pet`：このコンピューターのペット。いなければ null です。 |
| `POST /api/desktop` `{"minimized": NAME}` または `{"pet": {"id", "shiny", "look"}}` | 選択、または抽選したペット（3 匹まで）を保存します。サービスは再起動しません。 |
| `GET /api/update` | `current`（このバージョン）、`auto`（起動時の確認）、`skipped`（ユーザーがスキップしたバージョン、または null）、`checked`（サービスの起動後に問い合わせたかどうか）。確認後は `latest`、`available`、`url`（リリースページ）、`notes`、`error` も返します。ネットワークにはアクセスしません。 |
| `POST /api/update` `{"auto": BOOL, "skip": VERSION \| null, "check": true}` | `auto` と `skip` を設定ファイルに保存します。`check: true` を付けると、最新のリリースを GitHub に問い合わせ（リリースの `latest.json`、なければ latest-release API）、新しい状態を返します。 |
| `POST /api/model/initialize` `{"weight_bits": 4 \| 8 \| 16}` | 言語モデルを別の精度で再読み込みします（MLX バックエンドのみ、202）。次回の起動でもその精度を使います。 |

<a id="performance-profile"></a>

## パフォーマンスプロファイル

ローカルサービスが同時に実行できるベンチマークは 1 つです。新しく実行するには、曲の生成キューが空である必要があります。プロファイリング専用に起動したサービスは、次にクライアントから生成の要求が来るまで、通常のモデル読み込みを保留します。

| リクエスト | 結果 |
| --- | --- |
| GET /api/profile/options | ローカルで利用可能なデバイス、バックエンド、インストール済みの精度、サポートする同時実行数、選択可能な 10 個のサンプルです。`defaults` は、あらかじめ選択されている 4 個のサンプル ID を示します。`unavailable` は、起動できない各バックエンドと、そのバックエンドが返した理由（重みファイルやパッケージの不足）を対応付けます。これにより、利用可能なデバイスがない場合でも、クライアントは何をインストールすればよいかを案内できます。`python` と `packages` は、ルートの動作確認に使用したインタープリターと、その環境の MLX、PyTorch、vLLM のバージョンを示します。 |
| POST /api/profile に {"selection": {...}} を指定 | カタログ内のデバイス ID を 1 つ指定し、選択した `samples`、`bits`、`modes`、`concurrency` の配列を使って実行します。チェックを入れた組み合わせだけを測定します。 |
| POST /api/profile に {} を指定すると 4 曲、{"full":true} を指定すると構成の組み合わせ全体を測定 | HTTP 202 とともに、レポート ID と、このリクエストによって新たに実行が作成されたかどうかを示す真偽値を返します。 |
| GET /api/profile | 最新のレポートです。初回実行前は JSON の null を返します。 |
| GET /api/profile?id=ID | 曲ごとの所要時間を含む、指定したレポートです。compact=1 を追加すると進捗をポーリングできます。compare=ID を追加すると、保存済みレポートに対する RTF、ステージごとの tok/s、メモリ使用量のピークの変化を確認できます。 |
| GET /api/profile/history | ID、日付、バージョン、最終状態を、新しい順に返します。 |
| GET /api/profile?id=reference | 同梱されている M5 Max の測定結果です。7 構成について、それぞれ 10 曲のリファレンス曲を測定しています。 |
| GET /api/profile/report.md?id=ID | 構成ごと・曲ごとの結果をまとめた Markdown レポートをダウンロードします。`reference` とローカルのレポート ID を指定できます。 |
| POST /api/profile/stop の id フィールドにレポート ID を指定 | 該当する実行を安全な時点で停止し、測定値を保持します。 |
| POST /api/model/wake に空の JSON オブジェクトを指定 | readiness が cold の場合に、通常のモデルのウォームアップを開始します。 |

サンプル数では、実際に試行した件数と、未対応やスキップしたセルも含めて処理が済んだ件数を区別します。各デフォルト構成では、選択したバックエンドで固定の 4 曲を使用します。保存済みのリファレンスでは 10 曲を使用します。レポートには、ステージごとのトークン数、測定した時間区間、集計した処理速度、オーディオとメモリの数値、スキップや失敗の理由が含まれます。測定値がない項目は null です。推奨構成の選定や過去の速度との比較に使用できるのは、すべての処理が正常に完了した行だけです。

<a id="songs"></a>

## 曲

`POST /api/sessions` は曲の生成を開始し、`{"id", "status", "options", "song", "batch"}` を返します。別の曲を生成中の場合は待機します。フィールドは次のとおりです（必須は `caption` のみ）。

| フィールド | 意味 |
| --- | --- |
| `caption` | 説明です。スタイル、楽器、雰囲気、歌声、テンポを指定します。 |
| `lyrics` | セクションタグ付きの歌詞です。インストゥルメンタルの場合は空にします。 |
| `duration`, `max_duration` | 秒単位で、最小値は 0.08 です。600 を超える値は 600 として扱います。`max_duration` が短い場合は、`duration` もその値に制限されます。 |
| `seed` | 整数です。省略した場合や負の値を指定した場合は、ランダムに選びます。 |
| `abc` | `true`：音楽を生成する前に楽譜を作成します。 |
| `music` | `false`：楽譜のみを生成します。 |
| `score` | Flash と YuE2 用の ABC 楽譜。Flash はテンポ、調、拍子を計画に反映します |
| `score_octaves` | −2〜2：`score` のボーカル声部をオクターブ単位で移動してから、その楽譜に従います。 |
| `score_semitones` | −12〜12：`score` 全体を別の調に移してから、その楽譜に従います。 |
| `reference_id` | ACE-Step 1.5 専用。音声のある完成済みの曲の完全な ID |
| `bpm`, `keyscale`, `timesignature` | 計画内の値を置き換えます（`keyscale` は `B♭ major` など、`timesignature` は `3/4` など、または 1 小節あたりの拍数です）。モデルが書く楽譜のヘッダーも同じ値になります。`score` を渡した場合は、その楽譜を指定の `bpm` に変えます。 |
| `language` | 計画に書き込む歌唱の言語です。`en` のようなコード 1 つで指定します。 |
| `plan_caption` | 計画の説明を置き換えます（最大 2048 文字）。音楽トークンと DiT はこの説明に従います。仮の値（`N/A`）やモデル用のマーカーは拒否されます。 |
| `plan_caption_prompt` | `true`：計画の後の段階が、`caption` の代わりに `plan_caption` を読みます。`plan_caption` が必要です。説明、歌詞、見出しは合わせて 4096 文字以内にしてください。デフォルトは `false` です。 |
| `streaming` | `false`：最後に一度だけオーディオをレンダリングします。 |
| `think` | ACE-Step 1.5 のみ。`false`：言語モデルはプランだけを書き、DiT がそこから曲全体を生成します。音楽トークン、ストリーミング、`reference_id` は使いません |
| `batch` | 生成する曲数です。シードは `seed`、`seed+1`、… となります。 |
| `concurrency` | 1–4：キュー内の新しい曲を同時に生成できる数です（言語モデルがまとめてデコードします）。デフォルトは 1 で、1 曲ずつ順番に生成します。 |
| `workspace` | ライブラリのワークスペース ID です。 |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | DiT と表示の設定です。デフォルトは評価済みの設定の組み合わせです。 |
| `sampling` | ステージごとの言語モデルのサンプリング設定です。例：`{"music": {"temperature": 1.0, "top_k": 100}}`（ステージは `plan`、`abc`、`music`）。デフォルト値は `/api/info` にあります。 |

| リクエスト | レスポンス |
| --- | --- |
| `GET /api/sessions/{id}` | `{"id", "status", "options", "song": {"title", "rating", "workspace", "cover"}}` |
| `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg` | ラウドネスを −16 LUFS にそろえた、48 kHz ステレオのオーディオファイルです。`/m4a`（AAC）には FFmpeg が必要です（Mac では不要）。 |
| `GET /api/export/formats` | `formats`：`id`、`media`、`available` と、使えない形式ではその理由 `reason` です。 |
| `GET /api/sessions/{id}/pcm?start=S&end=E` | S から E までの生サンプルです（最大 32 s）。float32 のリトルエンディアンで、ステレオのインターリーブ形式です。 |
| `POST /api/sessions/{id}/pause`, `/stop`, `/resume` `{}` | 曲の新しい状態です。 |
| `POST /api/sessions/{id}/retake` `{"seconds": S, "seed": N}` | 冒頭 S 秒を保持した新しい曲です。 |
| `POST /api/sessions/{id}/retake` `{"abc_prefix": TEXT, "seed": N}` | 指定した楽譜の冒頭の小節を保持した新しい曲です。 |
| `POST /api/sessions/{id}/song` `{"title", "rating", "workspace", "comment"}` | ライブラリの登録情報を変更します。`comment` は最大 4000 文字のメモで、空にすると削除されます。アップロードした曲では `caption` と `lyrics` も変更できます。 |
| `GET`/`POST /api/sessions/{id}/cover` | ジャケット画像です。画像のバイト列を POST すると置き換えられます。 |
| `POST /api/archives` `{"ids", "format"}` | 最大 200 曲のオーディオを 1 つの ZIP にまとめます。`url`（1 時間取得できます）、`songs`、`skipped`（オーディオがない、または書き出せなかった曲の数）を返します |
| `GET /api/archives/{name}` | 上のレスポンスの `url` にある ZIP ファイルです |
| `GET /api/pictures` | `models`（`id`、`name`、`license`、`size`、`download`：残りのダウンロードバイト数、`installed`）、`problems`（使えない自作レシピとその理由）、`styles`、選択中の `model`、進捗付きの `install`、インストール済みエンジンの `versions`、使用中の `version`、推奨の `recommended_version`、`supported`、エンジンがない場合はその理由 `reason` |
| `GET /api/pictures/versions` | このコンピューター向けに公開された最新のエンジン：`version`、`published`、`size`、`installed`。GitHub に問い合わせます |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}` | モデルまたはエンジンのバージョンのダウンロード、その中止、インストール済みのものの選択 |
| `GET /api/encoder` | アップロードした曲に使う音声エンコーダー：`installed`、`download`（残りのダウンロードバイト数）、`install`（ダウンロードの `status`：`running`、`complete`、`cancelled`、`failed` のいずれか、`error`、`bytes`、`bytes_done`） |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | そのダウンロードを開始または中止します。その間もサービスは動作し続けます |
| `GET /api/sessions/{id}/pictures` | 曲の `pictures`（新しい順）、`used`、提案 `suggestion`（`style`、`scene`）、`status`（`idle`、`waiting`、`drawing`）と `done`、`total`、`progress`。`error` は前回失敗した理由です。`?turn=N` で別の場面を提案します |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed"}` | 描画を始めます。どのフィールドも省略できます。`count` は 1〜8、`shape` は `square`、`wide`、`tall` です |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 絵を曲のジャケットにする、または削除する |
| `POST /api/sessions/{id}/pictures/original` | 最初のジャケットに戻す |
| `POST /api/sessions/{id}/pictures/cancel` | 描画を止めます。完成した絵は残ります |
| `GET /api/sessions/{id}/visuals` | ページのミュージックビデオに使う、モデルが書いたデータです。`rate`、`tokens`、`latent`（`rows`、`frames`、base64 の `data`）または `null`、`abc`、`seconds` を返します。 |
| `GET /api/sessions/{id}/video` | ページから最後に書き出したミュージックビデオ（MP4）です。`?info=1` は `{"video": bytes}`（バイト数）または `null` を返します。 |
| `POST /api/sessions/{id}/video?at=N`, `?finish=N`, `?cancel=1` | 新しい動画の断片（最大 16 MiB）を N バイト目に保存する、N バイトの動画を公開する、または未完成の動画を破棄します。 |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | `making` も返します。`acemusic video` が依頼した動画の進み具合で、`done`（0〜1）、`finished`、`error` のいずれかです |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`。ページで編集した内容で、ない場合は `null`。`POST` で保存します |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 動画に使う画像や動画を、動画本体と同じように分割して追加します。`finish=N` で完了、`cancel=1` で中止、`remove=1` で削除します |
| `GET /api/sessions/{id}/video/media` | 追加したファイルの一覧。`?file=NAME` を付けるとその 1 つを返します |
| `GET /api/assistants` | このコンピューターで見つかったアシスタント：`id`、`name`、`connected`。`POST {"id": "claude", "connect": true}` でスキルを追加し、`false` で取り除きます |
| `GET /api/language` | このコンピューターの言語モデルと、サーバー `pi` の[オンラインの言語モデル](../../../docs/APP.md#online-language-models)：`servers` とその `models`、選択中の `chosen`、ダウンロードできる作詞モデルの `library`、進行中のダウンロード `pull`。`starting` が true の間は、オンラインのモデルがまだ増えることがあります。選択中のオンラインのモデルがなくなると、`missing` にその名前が入ります。`POST {"server", "model"}` で選択、`{"address"}` で OpenAI 互換サーバーを追加、`{"pull"}` で `library` のモデルを ID でダウンロード、`{"stop": true}` で中止します |
| `GET /api/language/providers` | オンラインの言語モデルの設定：モデルに接続するプログラム `pi`（`installed`、`pin` はこのリリースがインストールするバージョン、`size`、ダウンロード中は `done` と `total` を含む `job`、起動できなかった理由の `error`）、選べる `protocols` と `presets`、ユーザーの `providers` とその `models`。キーについては有無（`key`）だけを返します。`POST` は同じ内容を返し、次のどれか 1 つを行います。`{"install": true}`, `{"stop": true}`, `{"uninstall": true}` と、エラーのあとで起動し直す `{"retry": true}` は pi のためのものです。`{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` はプロバイダーを変更し、`id` がなければ追加します（省いた項目はそのまま、空の `key` はキーを削除、`saved` はその ID）。`{"remove": ID}` は削除、`{"find": ID}` はプロバイダーにモデルを問い合わせ（`found`）、`{"test": {"id", "model"}}` はモデルに短い返事を 1 つ求めます。プロバイダーに課金されることがあります（`tested`） |
| `GET /api/assistant/talks` | ページ自身のアシスタントとの会話の一覧（新しい順）：`talks` に `id`、`title`、`changed`（1970 年からの秒数）、`state` |
| `GET /api/assistant?talk=ID` | 1 つの会話：`title`、`state`、`messages`、`draft`（書いている途中の返事）、`progress`（`text`、`done`、`total`）、`queued`、`error`、`revision`。`state` は、ユーザーの番なら空、それ以外は `waiting`、`thinking`、`writing`、`working`、`shortening`、`asking`、`leaving`（別の音楽モデルでサービスが再起動し、その後会話が続く）のどれかです。`since=REVISION` を付けると、変わったときだけ `messages` を返します。メッセージの `role` は `user`、`assistant`、`step`（ツールの実行。`name`、`state`、`about` と、できたものの `card`）、`note` です。`asking` はユーザーだけが答える質問で、番号 `ask`、`kind`（`pay`、`install`、モデルのフォルダーの `folder`）、`name`、`bytes`、`license` があります。`POST {"text", "talk", "sight", "songs"}` で話しかけ、`talk` を省くと新しい会話が始まります。`sight` は開いているもの（`project`、`at`、`selected`、`song`）、`songs` は添える曲の ID、`pictures` は 4 枚までの JPEG 画像（`title` と base64 の `data`）、`skills` は追加したスキルの名前です。`talk` を付けて、`{"agree": true, "ask": NUMBER}` は質問への答え、`{"stop": true}` は停止（まだ伝えていない文は `unsaid` で返ります）、`{"again": true}` はエラー後の再試行、`{"title"}` は名前の変更、`{"delete": true}` は削除です。 |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 会話に添付された画像（JPEG）。名前はメッセージの `pictures` にあります |
| `GET /api/assistant/skills` | ユーザーが追加したスキル：`skills` に `name` と `about`。`POST {"files": [{"path", "data"}]}` はフォルダー内のすべてのスキルを追加し（パスはフォルダー内のもの、データは base64）、名前を `added` で返します。`{"remove": NAME}` は 1 つ削除します |
| `GET /api/assistant?place=write` | 曲の入力欄での作詞の手伝い。同じ `state`、`messages`、`draft`、`error`、`revision` があります。`POST {"place": "write", "text", "want"}` の `want` には `caption`、`description`（英語の説明）、`lyrics` を指定できます。省くと、説明、`---` だけの行、歌詞の順に返します。`caption`、`lyrics`、`instrumental` は入力欄の今の内容です。`{"stop": true}` で止め、`{"clear": true}` で消します |
| `GET /api/models` | このプログラムで使えるすべてのモデル：`models` に `id`、`name`、`kind`、`about`、`installed`、`used`、`recommended`、`download`（バイト）、`license`、`commercial`、`gated`、`online`、`reason`（ここで動かない理由）、`installs` に進行中のダウンロード。`POST {"install": ID}` でダウンロードし、`{"cancel": ID}` で中止し、`{"use": ID}` でインストール済みのモデルに切り替えます。音楽モデルを変えるとサービスが再起動します（`restarting`） |

曲の `status` は、`created`、`queued`、`running`、`pausing`、`paused`、`stopped`、`complete`、`failed` のいずれかです。

<a id="following-a-song"></a>

## 曲の進捗を取得する

イベントの URL に `&progress=1` を付けると、現在の `progress` のスナップショットを取得できます。各 `stage` の中で `current / total` を計算してください（`first_window` と `music` はトークン数、`dit` は 1 パスあたりのステップ数）。`total` が null のときは数だけを表示します。スナップショットは null になることがあり、イベントのカーソルを進めることはありません。

`GET /api/sessions/{id}/events?since=N` は `{"events": [...], "status"}` を返します。イベント番号 N から最大 256 件を取得します。取得済みの件数を使ってポーリングしてください。各イベントには `event`、`seq`、`elapsed`（曲の生成開始からの経過秒数）に加えて、次のフィールドが含まれます。

| `event` | フィールド |
| --- | --- |
| `status` | `status` |
| `metadata` | `metadata`：計画（`bpm`、`keyscale`、`timesignature`、`duration`、`caption`、`language`）です。 |
| `abc`, `abc_final` | `text`：それまでに生成した楽譜、または完成した楽譜です。 |
| `lm_progress` | `stage`（`plan`、`abc`、`music`）、`tokens`、`seconds`：現在のサンプリング処理で新たに生成した出力 ID の累積数と、実際の経過時間です。処理の開始時、トークンの生成中は最大で毎秒 2 回、一時停止時に送信されます。 |
| `stage_end` | `stage`（`plan`、`abc`、`music`）、`reason`、`seconds`、`tokens`：完了したサンプリング処理の情報です。指定された楽譜や古い記録では、`tokens` が省略される場合があります。 |
| `audio` | `start`、`end`：新しく利用可能になった 48 kHz のサンプル範囲です。 |
| `dit`, `decoder` | 処理が完了した DiT またはオーディオデコーダーのウィンドウです。`start` と `end` はフレーム単位（毎秒 25 フレーム）、`seconds` はそのウィンドウの処理時間です。デコーダーの時間には、最初の断片に対する処理も含まれます。 |
| `first_pcm` | `elapsed`：最初の新しいオーディオが利用可能になった時点です。 |
| `warning`, `error` | `message` |

イベントには `elapsed` が含まれます。これは Web と CLI のタイムラインが使用する、エンジンでの経過時間です。時間とトークン数のフィールドは観測値であり、サンプリングやタスクの状態には影響しません。進捗のトークン数は、そのサンプリング処理の前回の値を置き換えます。連続して届く `lm_progress` パケットの値を合計しないでください。ステージ全体の速度を求めるには、完了した各サンプリング処理のトークン数と秒数を合計し、実行中の処理がある場合は、その最新のスナップショットだけを加えます。再開時に保持された冒頭部分は、新しく生成した数には含まれません。

<a id="library"></a>

## ライブラリ

| リクエスト | レスポンス |
| --- | --- |
| `GET /api/sessions?q=&offset=&workspace=&playlist=&sort=newest` | `{"sessions": [20 rows], "more"}`。各行には `id`、`title`、`caption`、`status`、`seconds`、`updated`、`seed`、`rating`、`workspace` が含まれます。再起動後にキューの外に残った待機中の曲には `"orphaned": true` も付きます。`source=1` を付けると各行に `source` が追加されます。アップロードした音声ではファイル名を含まない `{"upload": true}`、生成曲では `model` と記録済みの `step_lm`、`step_dit`、`step_vae` が返ります。 |
| `POST /api/library/upload`（本文：オーディオファイル、ヘッダー：`X-Filename`、`X-Workspace`、URL エンコード） | オーディオのみの新しい曲です。タイトル、説明、歌詞はファイルのタグから取得します。 |
| `GET /api/library` | ワークスペースとプレイリストです。 |
| `POST /api/library` `{"action": …}` | `create_workspace` / `create_playlist` `{name}`、`rename_…` `{id, name}`、`delete_…` `{id}`、`add_song` / `remove_song` `{id, song}` |
| `POST /api/library` `{"action":"delete_song","id":…}` | 曲とライブラリ内のファイルを完全に削除し、すべてのプレイリストからも削除します。生成の終了または一時停止を待ってから実行してください。`orphaned` の曲は、詳細を開けない場合でも ID を指定して削除できます。 |
| `GET /examples.json` | 200 件のプロンプト例です。`id`、`language`、`family`、`style`、`caption`、`lyrics` が含まれます。 |
| `GET /api/prompts` | `{"prompts": [...]}`：保存済みのプロンプトを新しい順に返します。各プロンプトには `id`（`m…`）、`name`、`caption`、`lyrics`、`language`、`style`、`created` が含まれます。 |
| `POST /api/prompts` `{"action": …}` | `save` `{caption, lyrics, name, language, style}`（同じ説明と歌詞が保存済みの場合は、そのプロンプトを返します）、`update` `{id, …fields}`、`delete` `{id}` |

<a id="covers"></a>

## カバー

| リクエスト | レスポンス |
| --- | --- |
| `POST /api/sessions/{id}/score` `{}` | `{"abc", "source", "seconds"}`：曲自体の楽譜（`source: "song"`）、または SheetSage2 が作成した楽譜（`"sheetsage2"`、曲とともに保存）です。SheetSage2 が未インストールの場合は 409 `{"install": true}` を返します。 |
| `GET /api/cover` | SheetSage2 の情報です。`ready`、`folder`、`device`、`error` を返します。 |
| `POST /api/cover/setup` `{"folder": DIR}` | SheetSage2 のフォルダー（`SheetSage2/`、`MERT-v2-FullSong/`、`.venv/`）を確認し、正常に動作する場合に保存します。 |

<a id="stems"></a>

## ステム

| リクエスト | レスポンス |
| --- | --- |
| `GET /api/sessions/{id}/stems` | `status`（`none`、`running`、`complete`、`failed`、`cancelled`）、`model`、`family`、`license`、`stems`（`name`、`file`、`url`、`export`、`peak`、`rms`、`score`、`notes`。スタジオで作ったトラックには `derived`（`from`、`kind`、`model`、`family`、`license`、`reference`）も）、`scale`、`sections`（`start`、`label`）、`seconds`、`error`。後の分離が失敗またはキャンセルされ、表示中のステムが以前のものである場合は `last_attempt`。`job`（最後のトラックのタスク：`kind` は `midi`、`svc`、`svs`、ほかに `track`、`status`、`model`、`output`、`seconds`、`error`）。`models`（インストール済みの分離モデル：`family`、`backend`、`license`、`available`）。`tools`（同じ情報を種類別に：`midi`、`svc`、`svs`）。`transcription`（SheetSage2 が設定済みか） |
| `POST /api/sessions/{id}/stems` `{"model": ID}` | 分離を開始し、実行中の状態を返します。インストール済みのモデルが 1 つだけなら `model` は省略できます。`status` が `running` でなくなるまで GET をポーリングします |
| `POST /api/sessions/{id}/stems/cancel` `{}` | 分離またはトラックのタスクが実行中だった場合は `{"cancelled": true}` |
| `GET /api/sessions/{id}/stems/{name}.opus` | 1 つのトラック。48 kHz ステレオ Opus で、`scale` で保存されています |
| `GET /api/sessions/{id}/stems/{name}/audio.{format}` | 曲のレベルに戻した 1 つのトラック。`flac`、`mp3`、`wav`、`m4a`、`opus`、`ogg` |
| `POST /api/sessions/{id}/stems/{name}/notes` `{"model": ID}` | `tools.midi` のモデルでトラック（`mix` は曲全体）を MIDI に採譜します。`job.status` が `running` でなくなるまで GET をポーリングします |
| `GET /api/sessions/{id}/stems/{name}/notes` | `model`、`family`、`license`、`seconds`、`parts`（`name`、`program`、`drums`、秒単位の `[start, end, pitch, velocity]` である `notes`） |
| `GET /api/sessions/{id}/stems/{name}/notes.mid` | 採譜結果の MIDI ファイル |
| `POST /api/sessions/{id}/stems/{name}/lyrics` `{"model": ID, "language"}` | `tools.asr` のモデルでボーカルトラックの歌詞を書き起こします。`language` は省略できます。`job.status` が `running` でなくなるまで GET をポーリングします |
| `GET /api/sessions/{id}/stems/{name}/lyrics` | 保存された歌詞：`model`、`family`、`license`、`seconds`、`language`、`text`、`lines`（`start`、`end`、`text`）、`words`（`word`、`start`、`end`） |
| `GET /api/sessions/{id}/timed-lyrics` | 曲の歌詞とその時間：`lines`（`row`：`lyrics` の行番号、0 から。`text`、秒単位の `start` と `end`、`estimated`）、`sung`（歌う行の数）、`track`（聞き取ったトラック、`vocals` か `mix`。その前は `null`）、`source`（今なら聞き取るトラック。音声がなければ `null`）、`model`、`language`、`job`（ステムと同じ） |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": ID, "language"}` | `tools.asr` のモデルで曲を聞き取ります。分離済みならボーカルだけを聞き取ります。どちらの項目も省略できます。`job.status` が `running` でなくなるまで GET をポーリングします。`stems/cancel` で停止します |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 時間付きの歌詞の LRC ファイル。まだ時間がなければステータス 400 |
| `POST /api/sessions/{id}/stems/{name}/convert` `{"model", "reference", "pitch_shift"}` | ボーカルトラックを声質変換し、新しいトラック `{name}-{family}`（`job.output`） にします。`reference` は `{"song": ID, "track": "vocals"}` または `{"upload": "ref-…"}`。`pitch_shift` は半音単位（−24〜24） |
| `POST /api/sessions/{id}/stems/{name}/sing` `{"model", "reference", "lyrics", "pitch_shift"}` | ボーカルのメロディーに乗せ、参考の声で `lyrics`（既定は曲の歌詞）を歌い、新しいトラック `{name}-sung` にします。ROSVOT が必要です。中国語と oh、la などの掛け声。アップロードした参考では `reference.lyrics` を指定します |
| `POST /api/sessions/{id}/stems/references`（本文：音声ファイル、≤ 50 MB、< 10 分） | `{"upload": "ref-…"}` |
| `POST /api/sessions/{id}/stems/{name}/delete` `{}` | スタジオで作ったトラックを削除します |
| `POST /api/sessions/{id}/stems/save` `{"tracks": [{"name", "volume"}]}` | トラック（音量 0〜2）をミックスしてライブラリの新しい曲にし、それを返します |
| `GET /api/sessions/{id}/stems/{name}/score` | ステムが SheetSage2 で採譜済みなら `{"abc", "notes", "source", "stem"}`、そうでなければ `{"abc": null}` |
| `POST /api/sessions/{id}/stems/{name}/score` `{}` | ステムを SheetSage2 で採譜し、結果を保存します：`abc`、`notes`（秒単位の `[start, end, MIDI pitch]`）、`transcribe_seconds` |

`/api/sessions` に POST する前に、`GET /api/info` を確認してください。ACE-Step 1.5 では `reference_id` を使い、`score` と `abc` を省略します。サーバーが録音を読み取り、長さもそこから決めます。Flash と YuE2 では、元の曲の `score` と `duration`（YuE2 は最大 360 の整数秒）を送ります。ACE-Step 1.0 はカバーに対応していません。

<a id="projects"></a>

## プロジェクト

[編集](../../../docs/APP.md#the-editor)画面のプロジェクトです。`ops` の時刻は秒、`project` の中の時刻は 48 kHz のサンプル数です。変更する側は `by` に名前を入れます。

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

`edits` の操作と `make` の項目は[エージェントスキル](../guide.md#edit-a-film-on-many-tracks)で説明しています。`look`、`export`、動画や音声の追加には、サービスのコンピューターに Chrome、Edge、Chromium、Brave のいずれかが必要です。
