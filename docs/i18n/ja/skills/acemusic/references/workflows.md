<a id="cli-workflows-and-output-contracts"></a>

# CLI のワークフローと出力仕様

[English](../../../../../../skills/acemusic/references/workflows.md) · [简体中文](../../../../zh/skills/acemusic/references/workflows.md) · 日本語 · [한국어](../../../../ko/skills/acemusic/references/workflows.md)

エージェントのワークフローでは、`-o` と `--json` を明示的に指定し、返された曲の ID を保持してください。診断情報は stderr に出力します。以下のコマンドは、現在の動作を説明しています。

<a id="generate-and-inspect"></a>

## 生成と確認

```sh
acemusic run "Acoustic folk, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 120 --abc --seed 42 \
  -o folk.flac --json > result.json

# Replace SONG_ID with result.json's id; titles can be ambiguous.
acemusic show SONG_ID --json
acemusic show SONG_ID --lyrics
acemusic score SONG_ID -o folk.abc --json
acemusic export SONG_ID -o folk.mp3 --json
```

`run`、`resume`、`retake` は、完成した曲のメタデータを返します。これには `id`、`title`、`seconds`、`file`、`format`、`plan`、`seed` が含まれます。モデルが指定した長さより早く曲を終えることがあるため、実際の長さを示す `seconds` を使用してください。ID の先頭 8 文字で曲を一意に特定できる場合は、その 8 文字だけでも指定できます。コマンドが成功するまでは、保存先のパスを完成した曲として提示しないでください。

| 出力モード | stdout | stderr |
| --- | --- | --- |
| `run ... -o song.flac --json` | JSON の結果 1 件 | 進捗またはエラー |
| `run ... -o song.flac --json --quiet` | JSON の結果 1 件 | エラーのみ。進捗は表示しません |
| `export ID --format flac > song.flac` | バイナリのオーディオ | 診断情報 |
| `show ID --lyrics` / `--score` | テキスト | 診断情報 |

同じコマンドで、stdout にバイナリと JSON を混在させないでください。JSON を読み取る場合は、`-o` でオーディオを保存してください。`serve` はフォアグラウンドで長時間動作するプロセスで、`--json` による結果出力の仕様はありません。

<a id="interactive-progress-and-listening"></a>

## ターミナルでの進捗表示と試聴

対話型ターミナルでは、`run`、`resume`、`retake` が生成計画を項目名付きで表示します。表示項目は、説明の全文（ターミナルの幅に合わせて折り返し）、テンポ、調、拍子、長さ、言語です。計画ができると、生成済みオーディオの秒数と計画上の秒数の比率を示す進捗バーが表示されます。表示例は `41.0 / 149.0 s 28%` です。新しいオーディオが届くたびにバーが進みます。計画ができるまでは、CLI に待機中または計画中のステージが表示されます。経過した待機時間は常に表示されます。曲が計画より短い長さで完成しても、バーは実際の比率を表示したままになります。計画の全内容は `acemusic show SONG_ID --json` でも確認できます。

リアルタイム表示パネルには、実行プロセスから得た測定値も表示されます。

- 計画、楽譜、音楽：各ステージの実測時間、新たに生成されたトークン数、平均 tok/s を表示します。トークン数には採用された出力 ID を含み、プロンプトのトークン、保持されたプレフィックス、ドラフトモデルが提案した候補は含みません。時間にはプリフィルと、そのサンプリングパス内での待機時間が含まれます。速度は曲ごとの実経過時間に基づく値で、複数の曲を同じバッチで並行処理する場合も同様です。
- DiT とデコーダー：実測時間の合計、完了したウィンドウ 1 つあたりの平均秒数、ウィンドウ数を表示します。デコーダーが最初の断片を処理する時間は、最初のウィンドウの時間に含まれています。現在処理中の未完了ウィンドウは、完了イベントが届いた時点で集計に加わります。
- 色付きの時間バーは、Web ページと同じく `elapsed - seconds` から `elapsed` までの区間を示します。計画、楽譜、音楽は、エンジンの共通の時間軸上に別々の行で表示されます。最初のオーディオのタイムスタンプには `first_pcm` を使用します。CLI の経過時間は、このコマンドの待機時間を計測するため、再開時にはエンジン側の時間と異なることがあります。

古いバージョンのまま動作しているワーカーや保存済みの曲には、トークン数が記録されていない場合があります。その場合、パネルには `tok/s --` と表示されます。新しい生成でトークン数を測定するには、サービスが何も処理していないときに、更新されたコードでサービスを再起動してください。この表示の更新によって、モデルやサンプリングの設定が変わることはありません。

`--abc` を指定すると、楽譜の所要時間の行に生成時間とトークン生成速度が表示されます。ターミナルには記譜、楽譜のプレビュー、Web リンクは表示されません。オーディオを保存すると、デフォルトでは既存の楽譜も同じ名前の `.abc` ファイルとして保存されます。最終結果には、オーディオと楽譜のパスがそれぞれ 1 回表示されます。楽譜を別途保存するには、`acemusic score SONG_ID -o song.abc` を使用してください。カバー用に指定した楽譜には `provided score` と表示されます。生成していない楽譜に生成速度が表示されることはありません。

`NO_COLOR=1` を指定すると、リアルタイムの進捗表示を保ったまま色を無効にできます。`--quiet` は進捗表示を非表示にします。`--json` の指定時、出力のリダイレクト時、`TERM=dumb` の場合は、ターミナル制御シーケンスを含まないプレーンな診断情報を出力します。

デフォルトではストリーミングで生成します。`--whole-song` を指定すると、最後にオーディオを一括でレンダリングします。CLI は生成の完了を待ってから、`-o song.flac` へのダウンロードや stdout へのオーディオ出力を行います。完了前にそのパスを開いたり、コマンドの出力をプレーヤーにパイプで渡したりしても、生成中のオーディオは再生できません。生成中に聴くには、サービスの Web ページ（通常は `http://127.0.0.1:23765`）で曲を開き、オーディオが利用可能になったら再生ボタンを押してください。Web プレーヤーは、PCM セグメントが届くたびに順次取得します。現在、CLI には再生コマンドや `--play` オプションはありません。

<a id="score-exports"></a>

## 楽譜のエクスポート

```sh
# Default: song.flac and song.abc
acemusic run "acoustic guitar" --abc -o song.flac --json

# Select another score format or path
acemusic run "acoustic guitar" --abc -o song.flac --score-format midi --json
acemusic run "acoustic guitar" --abc -o song.flac --score-output scores/song.musicxml --json

# Convert a saved score without generating the song again
acemusic score SONG_ID -o song.mid --json
acemusic score SONG_ID -o song.musicxml --json
```

`run`、`resume`、`retake`、`export` は、既存の楽譜をオーディオと同じ場所に保存します。デフォルトの形式は ABC です。`--score-output` は、拡張子 `.abc`、`.mid`/`.midi`、`.xml`/`.musicxml` から形式を推定します。`--score-format abc|midi|musicxml` を指定すると、その指定が優先されます。これらのオプションが影響するのはエクスポートだけです。楽譜生成の処理を有効にするには、従来どおり `run --abc`、`--score FILE`、またはカバーを使用します。オーディオのエクスポートで採譜が始まることはありません。`acemusic score` は、保存済みの楽譜がなければ採譜を行う従来の動作を維持しており、その場合は SheetSage2 が必要です。

結果には、オーディオの `file` と `format` が引き続き含まれ、楽譜を保存した場合は `score_file` と `score_format` が追加されます。プレーンテキストの出力では、両方のパスにそれぞれ `Audio` と `Score` のラベルが付きます。楽譜がなければ、付随する楽譜ファイルは自動作成されません。楽譜のない曲に対して楽譜のエクスポートを明示的に指定すると、エラーになります。楽譜の変換に失敗しても、ダウンロード済みのオーディオは引き続き利用できます。

オーディオを stdout に出力する場合、楽譜のファイル名は自動で決まりません。`--score-output FILE` を使用してください。これにより、パイプに渡すバイナリのオーディオに他の出力が混ざるのを防ぎます。`acemusic score ID` は、従来どおりデフォルトで ABC テキストを表示します。`-o FILE` を指定すると保存し、絶対パスを出力します（`--json` の場合は `file` と `format`）。`score --format midi|musicxml` を `-o` なしで実行すると、`SHORT_ID.mid` または `SHORT_ID.musicxml` に保存します。楽譜をバイナリで stdout に出力するには、`score -o - --format midi` を使用し、`--json` は指定しないでください。

ABC のエクスポートには、追加のツールは不要です。他の形式では、オプションのコマンドライン変換ツールを使用します。

| 形式 | 変換ツール | セットアップ |
| --- | --- | --- |
| MIDI | [abc2midi (abcMIDI)](https://github.com/sshlien/abcmidi) | macOS：`brew install abcmidi`。Debian/Ubuntu/WSL：`sudo apt install abcmidi`。Windows：開発元が配布する実行ファイルを使用します |
| MusicXML | [abc2xml](https://github.com/willem179/abc2xml) | 開発元から `abc2xml.py` をダウンロードし、`ACEMUSIC_ABC2XML` にその絶対パスを設定します。バージョン 118 は Python の標準ライブラリのみを使用します。 |

CLI は、`ACEMUSIC_ABC2MIDI` / `ACEMUSIC_ABC2XML`、インストール済みの実行ファイルと同じ場所にあるツール、PATH 上の `abc2midi` / `abc2xml` の順に確認します。`.py` の変換ツールでは、`ACEMUSIC_PYTHON` を含め、モデルランチャーと同じ方法で Python を検出します。モデルは起動しません。PowerShell では `$env:ACEMUSIC_ABC2XML = 'C:\\tools\\abc2xml.py'` を使用してください。CLI が変換ツールを自動でダウンロードしたりインストールしたりすることはありません。JavaScript ランタイム、ブラウザー、music21 への依存も追加されません。元の ABC は曲のライブラリに残ります。MIDI は再生イベントを格納し、ABC と MusicXML は楽譜の記譜を保持します。外部の `abc-include` ファイルは、エクスポート時に展開されません。

<a id="pause-resume-and-retake"></a>

## 一時停止、再開、指定位置からの再生成

別のターミナルで `acemusic ps --json` を使って ID を確認し、次を実行します。

```sh
acemusic pause SONG_ID --json
acemusic resume SONG_ID -o continued.flac --json
acemusic retake SONG_ID --at 30 --seed 43 -o variation.flac --json
```

`run` は生成が完了するまで接続を維持します。`pause` と `stop` は、別のターミナルやスクリプトから操作するためのコマンドです。これらのコマンドは、停止中のサービスを起動しません。どちらもモデルを読み込んだままにします。サービス自体を終了してモデルを解放するには、`acemusic service stop --json` を使用してください。待機や終了時の動作、旧バージョンについては、[サービスガイド](service.md)を参照してください。

一時停止すると、待機中の `run` は終了コード 1 で終了し、続行方法のヒントを表示します。`resume` はその曲の生成を続けます。`retake` は、カット位置より前の元の未加工オーディオを保持し、新しい曲を作成します。サービスは、指定されたカット位置を、音楽トークンのフレーム番号が偶数になる位置（80 ms 単位）に切り下げます。`--at 5` の場合、カット位置は 4.96 s になります。実際のカット位置は `fork` イベントに記録されます。曲全体のエクスポート時のゲインが変わることがあるため、書き出したオーディオの冒頭部分がバイト単位で一致するとは限りません。`stop ID` は生成済みの内容を保持し、`export ID` でその途中までのオーディオを保存できます。

並行処理するには、`--concurrency 2`（最大 4）とサンプリング設定を揃えて、個別の `run` リクエストを送信してください。スケジューラーは、MLX と vLLM 言語モデルで、キュー内の互換性がある新規曲をまとめて処理できます。このフラグはまとめて処理することを許可するもので、複数の曲を作成するものではありません。一時停止や停止には ID を指定し、他のリクエストに影響しないようにしてください。再開、指定位置からの再生成、段階生成モードに関する制限は実装によって異なります。このオプションがあるだけで、すべてのバックエンドがバッチ処理に対応していると判断しないでください。

<a id="cover-an-upload-or-follow-an-abc-score"></a>

## アップロードした曲のカバー、ABC 楽譜に沿った生成

ACE-Step 1.5 では `--cover SONG_OR_FILE` をそのまま使います。録音から 5 Hz のコードを抽出し、LM を使いません。採譜は省いてください。ACE-Step 1.0 はカバーに対応していません。

Flash と YuE2 は ABC を使います。元の曲に楽譜がなければ、先に SheetSage2 をセットアップします。たとえば Flash では次のコマンドを使います。

```sh
acemusic sheetsage2 --json
acemusic upload original.flac --json
acemusic edit UPLOAD_ID --lyrics-file lyrics.txt --description "Original folk song" --json
acemusic score UPLOAD_ID -o original.abc --json
acemusic run "Jazz trio, brushed drums, gentle vocal" \
  --cover UPLOAD_ID -o cover.flac --json
```

採譜には、SheetSage2 を別途インストールする必要があります。既存の曲に保存済みの楽譜があれば、再利用できます。カバーは元の曲の長さを引き継ぎ、歌詞を指定しなかった場合は歌詞も引き継ぎます。`--cover original.flac` を使えば、1 回のリクエストでアップロードとカバーの作成ができます。また、`--score original.abc --duration 120` を使うと、既存の楽譜に沿って生成できます。採譜の誤りはカバーに影響することがあります。楽譜が生成されたという事実は、音楽的な品質の評価と分けて報告してください。

<a id="save-reusable-prompts"></a>

## 再利用するプロンプトの保存

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" \
  --language instrumental --style jazz --json
acemusic examples --mine --json
acemusic run --example SAVED_PROMPT_ID -o evening.flac --json
acemusic prompt rm SAVED_PROMPT_ID --json
```

組み込みのサンプルは `042` のような数値の ID を使用し、保存したプロンプトは `m` で始まる ID を使用します。保存したプロンプトを削除しても、生成済みの曲は削除されません。

<a id="exit-status-and-recovery"></a>

## 終了ステータスと復旧

| コード | 意味 | 対処 |
| --- | --- | --- |
| 0 | 要求したクライアント操作が成功しました | JSON、テキスト、オーディオの結果を読み取ります |
| 1 | 操作に失敗したか、完了を待っていた生成が一時停止または停止しました | stderr と保存済みの曲の状態を確認し、必要に応じて再開またはエクスポートします |
| 2 | CLI の引数が無効です | 引数を修正してから再試行します |
| 130 | クライアントが中断されました | `run` の実行中は、そのコマンド自身の曲が停止し、サービスは常駐を続けます。`resume`/`retake` の実行中は、待機中のクライアントだけが終了します。`service stop` の実行中は、受け付け済みの終了処理が続きます。`service start` の実行中は、バックグラウンドサービスが読み込みや実行を続けます。 |

進捗表示は結果そのものではなく、失敗したコマンドが必ず JSON を出力するとは限りません。検証結果を報告する際は、コマンドの成功、保存済みオーディオの整合性、モデルの数値的一致、試聴による評価を分けてください。[サービスガイド](service.md)では、起動失敗とメモリ管理を説明しています。[HTTP API](http-api.md)では、イベントと状態のフィールドを説明しています。
