<a id="the-acemusic-command"></a>

# `acemusic` コマンド

[English](../../../CLI.md) · [简体中文](../../zh/docs/CLI.md) · 日本語 · [한국어](../../ko/docs/CLI.md)

`acemusic` はターミナルから曲を作るためのコマンドです。このコンピューター上でモデルをメモリに保持するサービスと通信し、サービスが起動していなければ自動で起動します。[Web ページとデスクトップアプリ](APP.md)、[HTTP API](API.md) も同じサービスを使うため、どこで作った曲も、ほかのクライアントに表示されます。

このガイドでは、目的別にコマンドを説明します。各コマンドのすべてのオプションは、`--help` の出力から[自動生成されるリファレンス](../skills/acemusic/references/cli.md) に記載されています。

- [最初の曲を作る前に](#before-the-first-song)
- [曲を作る](#make-a-song)
- [歌詞、長さ、シード](#lyrics-length-and-seed)
- [計画を編集する](#edit-the-plan)
- [サンプルと保存したプロンプト](#examples-and-saved-prompts)
- [ライブラリ](#the-library)
- [オーディオを保存する](#save-audio)
- [楽譜](#scores)
- [一時停止、再開、停止、再生成](#pause-continue-stop-regenerate)
- [カバー曲](#covers)
- [ステム](#stems)
- [時間付きの歌詞](#timed-lyrics)
- [アートワーク](#artwork)
- [ミュージックビデオ](#music-videos)
- [サービス](#the-service)
- [モデルとこのコンピューター](#models-and-this-computer)
- [速度を測定する](#measure-speed)
- [スクリプトとエージェント](#scripts-and-agents)
- [サービスを使わずに生成する](#without-the-service)
- [環境変数](#environment-variables)
- [問題が起きたとき](#when-something-fails)

<a id="before-the-first-song"></a>

## 最初の曲を作る前に

[INSTALL.md](INSTALL.md) にある 1 行のインストールコマンドで、プログラムのインストール、Python 環境の準備、モデルのダウンロードを行えます。手動で進める場合は、次の 3 つのコマンドを実行します。

```sh
acemusic setup       # the Python environment; loads no model
acemusic download    # the model files this computer loads
acemusic run "Warm jazz piano" -o piano.flac
```

`acemusic --help` はコマンドの一覧を、`acemusic COMMAND --help` は各コマンドのオプションを表示します。`acemusic --version` はバージョンを表示します。

<a id="make-a-song"></a>

## 曲を作る

```sh
acemusic run "warm indie folk, fingerpicked guitar, soft female vocal" -o folk.flac
```

曲の説明には、スタイル、楽器、雰囲気、歌声、テンポなど、どのような曲にしたいかを書きます。初回の `run` はサービスを起動し、モデルの読み込みを待ちます。以降はすぐに生成が始まります。

生成中は、モデルが作成した計画（曲の説明、テンポ、調、拍子、長さ、言語）、予定の秒数に対する生成済みの秒数を示す進捗バー、各段階の所要時間がターミナルに表示されます。曲が完成すると、`-o` で指定したファイルに保存され、そのパスが表示されます。

| オーディオの出力先 | コマンド |
| --- | --- |
| ファイル | `acemusic run "…" -o song.flac` |
| 別の形式 | `-o song.mp3`、`-o song.wav`、`-o song.m4a`（AAC）、`-o song.opus`、`-o song.ogg`（Vorbis）、または `--format mp3` |
| パイプまたはリダイレクト | `acemusic run "…" > song.flac`、または `-o -` |
| 現在のフォルダー | ターミナルで `-o` を付けずに `run` を実行すると、曲はタイトルを名前にした FLAC ファイルとして保存されます。 |

どの曲もライブラリに残ります。オーディオは曲が完成した時点で書き出されます。生成中に聴くには、Web ページを開いて（`acemusic ps` でアドレスを確認できます）再生ボタンを押してください。

`run` の実行中に Ctrl-C を押すと、その曲の生成が停止し、サービスは動作を続けます。それまでに生成された内容はライブラリに残ります。

<a id="lyrics-length-and-seed"></a>

## 歌詞、長さ、シード

```sh
acemusic run "synth pop, bright female vocal, 118 BPM" \
  --lyrics-file lyrics.txt --duration 150 --seed 42 -o pop.flac
```

| オプション | 意味 |
| --- | --- |
| `--lyrics TEXT` | コマンドラインで歌詞を指定します。 |
| `--lyrics-file FILE` | UTF-8 ファイルから歌詞を読み込みます。`-` を指定すると標準入力から読み込むため、`cat lyrics.txt \| acemusic run "…" --lyrics-file -` として使えます。 |
| `--duration SECONDS` | 目標の長さを秒単位で指定します。上限は 600 です。省略するとモデルが決定します。目標より短く終わることもあり、結果には実際の長さが表示されます。 |
| `--seed N` | サンプリングに使う乱数シードです。同じシードで同じ曲になるのは、モデル、バックエンド、精度、同時実行数もすべて同じ場合に限ります。 |
| `--whole-song` | 音楽トークンが届くたびにウィンドウ単位でレンダリングする代わりに、すべての音楽トークンがそろってから一度にレンダリングします。 |
| `--no-think` | ACE-Step 1.5：言語モデルは音楽トークンを作らずにプランだけを書き、DiT がそこから曲全体を生成します |
| `--concurrency N` | 1 から 4 を指定します。同じ同時実行数を指定してキューにあるほかの曲と、この曲を並行して生成できるようにします。N 曲を作る指定ではありません。 |

歌詞のセクションタグは、それぞれ独立した行に書きます。インストゥルメンタルにする場合は、歌詞を省略してください。

```text
[Verse]
Morning light on the kitchen floor
Coffee steam and an open door

[Chorus]
Stay a little longer
```

<a id="edit-the-plan"></a>

## 計画を編集する

モデルは音楽を作る前に計画を書きます。計画には説明、テンポ、キー、拍子、長さ、言語が入ります。音楽トークンと DiT は計画に従うので、プロンプトを変えずに計画を編集するだけで曲が変わります。

```sh
acemusic plan "warm R&B, female vocal" --lyrics-file words.txt --seed 42 -o song.plan.yaml
# edit song.plan.yaml, then
acemusic run "warm R&B, female vocal" --lyrics-file words.txt --seed 42 --plan song.plan.yaml -o song.flac
```

| オプション | 意味 |
| --- | --- |
| `acemusic plan … -o FILE` | 計画だけを書きます。1 行に `field: value` を 1 つずつ書きます。オーディオのないライブラリ項目が 1 つ追加されます。`--score` や `--cover` を付けると、その楽譜も読み込みます。 |
| `acemusic plan --from ID` | 作成済みの曲の計画を書きます。何も生成しません。 |
| `--plan FILE` | ファイルにある項目を固定します。モデルに選ばせたい項目は行ごと削除します。`#` で始まる行はコメントです。`--duration` も指定すると、ファイルの値より優先されます。 |
| `--plan-caption TEXT`, `--plan-caption-file FILE` | 計画の説明だけを置き換えます。説明を含む `--plan` とは併用できません。 |
| `--plan-caption-prompt` | 計画のあと、楽譜と音楽の段階でも、`run` に渡した説明の代わりに編集した説明を読みます。既定ではオフです。 |

項目は `bpm`、`caption`、`duration`、`keyscale`（`B♭ minor` や `F# major` の形）、`language`（`en` のようなコード 1 つ）、`timesignature`（`4` のような 1 小節の拍数）です。説明が長すぎると、DiT の 512 トークンのテキスト入力からテンポ、キー、長さがはみ出すことがあります。説明は数文に収めてください。

<a id="examples-and-saved-prompts"></a>

## サンプルと保存したプロンプト

プログラムには、30 言語のサンプルプロンプト 200 件と、インストゥルメンタル用のプロンプトが付属しています。サービスが起動していなくても利用できます。

```sh
acemusic examples                               # all of them
acemusic examples --language en --style jazz    # filter
acemusic run --example 009 -o duet.flac         # make that one
```

```text
ID    LANGUAGE   STYLE   DESCRIPTION
009   en         Jazz    Jazz with Rock Elements singing a Duet (male + female); …
```

`--language` には言語コードまたは `instrumental` を指定します。`--style` はスタイル名の一部で絞り込みます。

自分で書いた曲の説明と歌詞をプロンプトとして保存できます。保存したプロンプトは Web ページと共有されます。

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" --language instrumental --style jazz
acemusic examples --mine                        # saved prompts; their IDs begin with m
acemusic run --example m66160a -o evening.flac
acemusic prompt rm m66160a
```

プロンプトを削除しても、それを使って作った曲は削除されません。

<a id="the-library"></a>

## ライブラリ

すべての曲は、曲の説明、歌詞、計画、シード、楽譜とともにライブラリに保存されます。

```sh
acemusic list                 # the 20 newest songs
acemusic list --limit 0       # all of them
acemusic show 71e7e6b0        # one song's details
```

```text
ID         TITLE           LENGTH   STATUS     MODIFIED
71e7e6b0   Evening piano   0:30     complete   2026-12-02 18:56
```

曲は、ID、`list` に表示される ID の先頭部分、または完全一致するタイトルで指定できます。同じタイトルの曲が複数存在することがあるため、スクリプトでは ID を使ってください。

| コマンド | 機能 |
| --- | --- |
| `acemusic show SONG` | タイトル、状態、計画、曲の説明、歌詞を表示します。 |
| `acemusic show SONG --lyrics` | 歌詞だけを表示します。`--caption` は曲の説明だけ、`--score` は楽譜だけを表示します。 |
| `acemusic edit SONG --title "New title"` | 曲のタイトルを変更します。 |
| `acemusic upload FILE` | オーディオファイルをライブラリに追加します。タイトル、曲の説明、歌詞はファイルのタグから取得します。上限は 300 MB です。 |
| `acemusic edit SONG --description "…" --lyrics-file lyrics.txt` | アップロードした曲の説明と歌詞を変更します。 |

<a id="save-audio"></a>

## オーディオを保存する

```sh
acemusic export 71e7e6b0 -o song.mp3
acemusic export 71e7e6b0 --format wav > song.wav
```

`export` は、ライブラリの曲を FLAC、MP3、WAV、AAC（`.m4a`）、Opus、Ogg Vorbis（`.ogg`）形式で保存します。オーディオは 48 kHz ステレオで、ラウドネスは −16 LUFS にそろえられます。形式はファイルの拡張子で決まり、`--format` を指定した場合はそちらが優先されます。AAC には FFmpeg が必要です（Mac では不要）。生成を停止した曲も書き出せます。その場合、ファイルには生成済みの内容が保存されます。

<a id="scores"></a>

## 楽譜

`--abc` を付けると、モデルは音楽を生成する前に [ABC 記譜法](https://abcnotation.com/) で楽譜を作成し、その楽譜に沿って音楽を生成します。

```sh
acemusic run "acoustic guitar ballad" --abc -o song.flac     # writes song.flac and song.abc
acemusic score 71e7e6b0                                      # print a saved song's score
acemusic score 71e7e6b0 -o song.mid                          # save it as MIDI
```

| `run`、`resume`、`retake`、`export` のオプション | 意味 |
| --- | --- |
| `--score-format abc\|midi\|musicxml` | オーディオファイルと同じ場所に保存する楽譜の形式です。デフォルトは ABC です。 |
| `--score-output FILE` | 楽譜の保存先を指定します。形式は拡張子（`.abc`、`.mid`、`.midi`、`.xml`、`.musicxml`）で決まります。 |

楽譜のない曲では、楽譜ファイルは保存されません。その曲に対して `acemusic score SONG` を実行すると採譜が行われ、[SheetSage2](COVER.md) が必要になります。

ABC には追加のツールは不要です。MIDI には `abc2midi`、MusicXML には `abc2xml` を使います。それぞれ自分でインストールし、`PATH` が通っていない場合は `ACEMUSIC_ABC2MIDI` と `ACEMUSIC_ABC2XML` で実行ファイルを指定してください。詳しくは[楽譜の書き出し](../skills/acemusic/references/workflows.md#score-exports) を参照してください。

手元にある楽譜に沿って曲を作るには、楽譜ファイルと長さを指定します。

```sh
acemusic run "string quartet, warm hall" --score melody.abc --duration 120 -o quartet.flac
```

<a id="pause-continue-stop-regenerate"></a>

## 一時停止、再開、停止、再生成

`run` の実行中は、曲が完成するまでそのターミナルで次の操作を行えません。以下のコマンドは、別のターミナルやスクリプトから使います。

```sh
acemusic ps                         # what is being generated
acemusic pause 71e7e6b0             # pause it; the waiting run exits with status 1
acemusic resume 71e7e6b0 -o song.flac
acemusic stop 71e7e6b0              # end it and keep what was generated
```

曲を指定しない場合、`pause`、`stop`、`resume` は生成中の曲を対象にします。`pause` と `stop` はモデルを読み込んだ状態に保ち、サービスが起動していなければ起動しません。`stop` は曲の生成を終了します。サービスを終了するには、`acemusic service stop` を使います。

`retake` は曲の冒頭を残し、それ以降を生成し直して新しい曲にします。元の曲は残ります。

```sh
acemusic retake 71e7e6b0 --at 30 --seed 43 -o variation.flac
```

カット位置は、音楽トークン 1 個分（80 ms）単位で切り捨てられます。`--at 5` なら 4.96 s の位置になります。

`retake --lyrics-file` と `--description` で、作り直す部分のテキストを変えられます。

`replace` は完成した曲の一部だけを作り直し、残りを保ちます。結果は新しい曲になります。

```sh
acemusic replace 71e7e6b0 --from 28.5 --to 33 --lyrics-file changed.txt -o new-line.flac
acemusic replace 71e7e6b0 --from 46 --to 46 --length 8 -o with-a-break.flac
acemusic replace 71e7e6b0 --from 30 --to 46 --length 0 -o shorter.flac
```

1 つ目は 4.5 秒を置き換え、2 つ目は 8 秒を挿入し、3 つ目は 16 秒を切り取ります。注意点は次のとおりです。

- 歌詞を変えるには、その行だけを変えた曲全体の歌詞を渡し、区間をその行の始まりに合わせます。間奏から始まる区間は歌のないままになることがあります。
- 時刻は 80 ms 単位に丸めます。つなぎ目の隣は最大 0.64 秒を作り直してなじませます。それ以外の音声は元の曲とサンプル単位で同じです。
- 区間の後がどの行から始まるかわかると、モデルは後に続く音楽と歌詞も読みます。既定では変えた歌詞の次の行です。ただし段落の最初の行から変えた場合は無効です。先を読むと新しい歌詞が歌われないことが多いためです。`--next-line` で別の行を歌詞の行番号で指定でき、0 で無効になります。行がないと、新しい部分が先の歌詞まで歌うことがあり、アップロードした曲で特に起こります。
- 区間を 0 秒から始めることはできません。モデルには続きを書くための音楽が必要です。冒頭は切り取りだけができます。
- 歌詞や説明を変えると、古い内容を含む楽譜は新しい曲に残りません。
- PyTorch または MLX のオーディオバックエンドが必要です。アップロードした曲は先に[エンコード](COVER.md)してください。

`rerender` は同じ音楽トークンから音声をすべて作り直します。`--strength` を 1 未満にすると曲自身の潜在表現から始めるため、小さいほど元の曲に近くなります。

```sh
acemusic rerender 71e7e6b0 --strength 0.3 -o close.flac
```

RTX 3090 では、モデルを読み込んだ状態で 90 秒の曲の 15 秒を置き換えるのに 5.2 秒かかりました。

<a id="covers"></a>

## カバー曲

カバー曲では、元の曲のメロディーとコードを保ちながら、指定した説明に基づいて新しいアレンジを作ります。メロディーは曲の楽譜から取得します。アップロードした曲の場合は、まず SheetSage2 で採譜します。

```sh
acemusic sheetsage2                                   # is SheetSage2 set up?
acemusic sheetsage2 /path/to/sheetsage2-folder        # check a folder and remember it
acemusic run "jazz trio, brushed drums, gentle vocal" --cover original.flac -o cover.flac
acemusic run "8-bit chiptune" --cover 71e7e6b0 -o chip.flac
```

`--cover` には、オーディオファイルかライブラリ内の曲を指定します。カバー曲の長さは元の曲と同じで、歌詞を指定しなければ元の歌詞を使います。SheetSage2 のセットアップ方法は [COVER.md](COVER.md) に記載されています。

<a id="remixes"></a>

## リミックス

`remix` は曲を別のスタイルで作り直します。歌詞と楽譜（メロディとコード）を残し、それ以外を説明文から作ります。

```sh
acemusic remix 71e7e6b0 "Liquid drum and bass, chopped breakbeats, deep reese bass, no guitars" --bpm 174 -o dnb.flac
acemusic remix 71e7e6b0 "Deep house, warm pads, four on the floor kick" --bpm 124 --melody-only -o house.flac
```

- `--bpm` で新しいテンポを指定します。メロディは元に最も近い速さを保ちます。74 BPM の曲を 174 BPM の drum and bass にすると、メロディは 2 倍以上の速さではなく 87 で歌われます。長さはテンポに合わせて変わります。
- `--speed` は元の曲に対する速さの倍率です（0.5〜2）。`--bpm` とは併用できません。`--speed 1.2` で 20% 速くなります。
- `--melody-only` はコードを外し、モデルに選ばせます。元の曲からさらに離れます。
- `--instrumental` は歌のないバージョンを作ります。歌のメロディは楽器が演奏します。
- 説明文はそのまま使われます。ドラム、ベース、主役の楽器と、不要なものを書いてください。スタイルの出来は、モデルがそれをどれだけ知っているかによります。
- `--lyrics-file` で別の歌詞を渡せます。アップロードした曲には最初は歌詞がありません。ここか `acemusic edit` で追加しないと、リミックスは歌詞なしで作られます。
- 楽譜のない曲には、カバーと同じく SheetSage2 が必要です。リミックスには Flash が必要です。

RTX 3090 では、モデルを読み込んだ状態で 60 秒の曲のリミックスに 14〜22 秒かかりました。

スタイルを保ったまま音だけを変えるには、`rerender --strength` を使います。

<a id="voice-and-style-references"></a>

## 声とスタイルの参照

新しい曲に、ある曲の歌手と別の曲のスタイルを使えます。どちらもライブラリの曲か音声ファイルを指定でき、Flash、PyTorch または MLX の音声バックエンド、[音声エンコーダー](COVER.md)が必要です。

```sh
acemusic run "Synthwave, gated drums, clear male vocal" --lyrics-file words.txt --voice 71e7e6b0 -o same-singer.flac
acemusic run "Mid-tempo indie pop" --lyrics-file words.txt --style mix.flac --style-as both -o same-style.flac
acemusic remix 71e7e6b0 "Synthwave, retro analog synths" --style 0c425714 -o styled.flac
acemusic reference 71e7e6b0 --as voice --start 48           # choose another passage
```

`--voice` は曲のボーカルから最大 20 秒を使います。言語モデルと DiT がそのクリップから続けて作るので、新しい曲は似た声で歌われます。クリップ自体は曲の始まる前に切り落とされます。声質変換は使いません。

- 最初に audio.cpp のモデルでボーカルを分離し、audio.cpp の認識モデルで歌詞を読み取ります。結果は保存されるので、1 曲につき 1 回だけです。認識モデルがない場合は `acemusic reference SONG --as voice --lyrics "..."` でその部分の歌詞を渡します。
- 歌詞はクリップと一致している必要があります。違っていると、モデルはあなたの歌詞ではなくクリップの歌詞を歌います。
- 新しい曲には歌詞が必要です。指定した楽譜には従えないため、`--voice` は `--score` や `--cover` と併用できず、完成した曲に楽譜はありません。
- 結果は似た声であって複製ではなく、シードによって変わります。声や歌詞が合わないときは別のシードを試してください。

`--style` はミックス全体の最も音量の大きい 20 秒を使います。`--style-as` は言語モデルへの渡し方です。`slot` はプロンプトの参照スロット（既定）、`turn` は前のチャットターン、`both` は両方です。`both` では新しい歌詞が抜けることが増えます。説明文も有効なので、同じスタイルを書いてください。

`acemusic reference` は曲を作らずにクリップだけを用意します。`--start` で開始位置を選びます。参照を使う曲は全体をまとめてレンダリングするため、生成中は再生できません。

<a id="stems"></a>

## ステム

`separate` は、ライブラリの曲を audio.cpp の分離モデルでステムに分け、曲とともに保存します。モデルの一覧とインストール方法は[ステム分離](AUDIOCPP.md#stem-separation)にあります。

```sh
acemusic separate 71e7e6b0 --list                     # installed separation models and their licenses
acemusic separate 71e7e6b0 -o stems/                  # separate, then save stems/<song>-vocals.flac and the rest
acemusic separate 71e7e6b0 --model bs-roformer-sw --again
```

インストールされているモデルが 1 つだけなら、`--model` は不要です。分離済みの曲はすぐにステムを返します。`--again` を付けるか別の `--model` を指定すると、もう一度分離します。`--cancel` は実行中の分離を停止し、以前のステムは残ります。`--json` はステム、セクション、所要時間を出力します。ページの[スタジオ](APP.md#the-studio)でも同じステムを開けます。

<a id="timed-lyrics"></a>

## 時間付きの歌詞

`lyrics` は、ライブラリの曲の歌詞に歌われる時間を付け、LRC ファイルに書き出します。Qwen3-ASR などの[歌詞の書き起こしモデル](AUDIOCPP.md)が必要です。

```sh
acemusic lyrics 71e7e6b0                              # print the lines with their times
acemusic lyrics 71e7e6b0 -o song.lrc                  # save them
acemusic lyrics 71e7e6b0 --language Japanese --again  # listen again, in a given language
```

モデルが曲を聞き取るのは一度だけで、ステムがあればボーカルだけを聞き取ります。その後は時間がすぐに得られます。時間が付いた行の数と、そのうち推定の行の数が表示されます。`--json` は各行と秒単位の `start`、`end` を出力します。ページでの使い方は[歌に合わせた歌詞](APP.md#lyrics-in-time-with-the-song)にあります。

<a id="artwork"></a>

## アートワーク

`picture` は、このコンピューターの画像モデルでライブラリの曲のアートワークを描き、曲と一緒に保存します。モデルと必要な環境は[アートワーク](APP.md#artwork)をご覧ください。

```sh
acemusic picture --list                                # image models, their licenses and the styles
acemusic picture --install flux2-klein                 # download a model and the engine
acemusic picture --engines                             # installed and newest sd.cpp versions
acemusic picture --engine master-1288-addada6          # switch, installing it if needed
acemusic picture 71e7e6b0 -o covers/ --use             # draw four, save them, use the first as the cover
acemusic picture 71e7e6b0 --style oil --scene "a red boat in fog" --count 2
acemusic picture --install fastwan-5b                  # download a video model
acemusic picture 71e7e6b0 --video --count 4            # make four video clips
```

`--style` と `--scene` を省くと、どちらも曲に合わせて選ばれます。`--shape wide` と `--shape tall` はミュージックビデオ用の絵を描きます。`--video` を付けると、代わりに動画モデルで[動画クリップ](APP.md#video-clips-made-by-a-model)を生成します。比率を省くと横長です。`--from 名前` は曲の絵を動かします。**設定** › **プロバイダー** でキーを入力するか、サービスを起動する環境に設定しておけば、`--model` で `seedance-26-flash` などの[オンラインモデル](APP.md#video-models-of-an-online-service)も使えます。料金はあなたのアカウントに請求されます。`--seconds` は 1 本の長さ、`--last 名前` は最後の画像を指定します。`--scene` だけを書いて `--style` を省いたクリップは、書いた文だけから生成されます。曲の生成中は待ちます。`--cancel` で描画を止めます。`--json` は各絵の場面、シード、ファイルを出力します。

<a id="music-videos"></a>

## ミュージックビデオ

`video` は、完成した曲のミュージックビデオを作ります。映像はページと同じく曲の音から描かれます。テーマは[ミュージックビデオ](APP.md#music-videos)をご覧ください。

```sh
acemusic video --list                                  # the themes
acemusic video 71e7e6b0 -o song.mp4                    # the whole song, 1080p
acemusic video 71e7e6b0 --themes aurora,rhythm --ratio 9:16 --length 30
acemusic video 71e7e6b0 --clips                        # filled with the song's video clips
```

`--themes` を付けない場合は、ページで編集した内容を使い、編集がなければテーマを自動で選びます。映像は Chrome、Edge、Chromium、Brave のいずれかがウィンドウを出さずに描きます。どれも入っていない場合は普段のブラウザーが開くので、完成するまで閉じないでください。

<a id="the-service"></a>

## サービス

1 つのサービスが、コマンド、Web ページ、デスクトップアプリで使うモデルを保持します。サービスが必要なコマンドを実行すると、バックグラウンドで自動的に起動します。

```sh
acemusic ps                 # is it running, and what is it doing?
acemusic service start      # start it now and wait until the models are ready
acemusic service stop       # shut it down and free the models' memory
acemusic serve              # run it in this terminal; Ctrl-C shuts it down
```

```text
HOST                     STATE   LANGUAGE MODEL   AUDIO     SHEETSAGE2      NOW
http://127.0.0.1:23765   ready   mlx              mlx gpu   not installed   idle
```

`ps` は状態を確認するだけで、サービスを起動しません。`STATE` は、モデルの読み込み中は `warming`、準備ができると `ready`、失敗すると `failed` になります。

サービスを終了する方法は 4 つあります。どの方法でも、モデルが使用していたメモリを解放します。

| 操作する場所 | 方法 |
| --- | --- |
| ターミナル | `acemusic service stop` |
| `acemusic serve` を実行しているターミナル | Ctrl-C |
| Web ページ | **設定**を開き、**サービスを停止**を選択します。 |
| デスクトップアプリ | メニューバーまたはトレイのアイコンのメニュー、またはデスクトップペットの右クリックメニューで**完全に終了**を選択します。 |

外部からサービスが終了された場合（プロセスの強制終了やコンピューターのシャットダウンなど）も、モデルのプロセスはサービスとともに終了します。

サービスは、このコンピューター内からのみ接続できる `http://127.0.0.1:23765` で待ち受けます。別のプログラムがそのポートを使っている場合は、23784 までの範囲で次の空きポートを使います。コマンドは接続先を自動的に検出します。`--port` でポートを指定した場合、それ以降のコマンドには `ACEMUSIC_HOST` が必要です。

```sh
acemusic service start --port 8776
ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic ps
```

`service start` と `serve` には、モデルと実行方法を選ぶためのオプションがあります。`--models DIR`、`--out DIR`（曲の保存先）、`--backend`、`--lm-backend`、`--bits`、`--precision`、`--staged` などです。これらはその起動時にのみ適用され、保存されません。すでに起動しているサービスは、起動時のオプションを使い続けます。変更するには、まずサービスを終了してください。[サービスガイド](../skills/acemusic/references/service.md) では、各オプション、バックエンド、サービスが書き込むファイルを説明しています。

バックグラウンドで起動したサービスは、`~/.config/acemusic/service.log` にログを書き込みます。

<a id="models-and-this-computer"></a>

## モデルとこのコンピューター

```sh
acemusic hardware             # the GPU and the configuration chosen for it
acemusic download --dry-run   # what would be downloaded, and how much is missing
acemusic download             # download it
```

```text
System    macos aarch64
Memory    48 GiB
GPU 0     Apple M5 Max · 48.0 GiB unified memory

Recommended (Apple Max and Ultra class)
  Language model   4-bit unless --bits or the page asks for another
  Generation       streamed
```

| `download` のオプション | 意味 |
| --- | --- |
| `--models DIR` | ダウンロード先のフォルダーを指定します。モデルのフォルダーとして記憶されます。 |
| `--source huggingface\|modelscope\|auto` | ダウンロード元を指定します。`auto` は Hugging Face を優先し、[最もよく応答する配布元](INSTALL.md#download-sources)を使います。 |
| `--precision bf16\|int8\|int4\|fp8\|mxfp8` | この GPU 向けに選ばれた精度とは別の言語モデルの精度を指定します。 |
| `--model flash\|ace-step-1.5\|yue2\|ace-step-1.0` | ダウンロードする音楽モデルです。指定しなければ `flash` です。 |
| `--sheetsage2` | [カバー](COVER.md)用の SheetSage2 と MERT もダウンロードします（非商用ライセンス）。 |
| `--dry-run` | ダウンロード予定の内容を表示して終了します。 |

ダウンロードが中断した場合は、コマンドを再実行すると中断した位置から再開します。

`acemusic setup` はモデルを実行する Python 環境を準備します。`--with-drafter` を付けると、NVIDIA GPU で言語モデルを高速化するドラフトモデルも準備します。自分で環境を管理する開発者は、代わりにその環境のインタープリターを `ACEMUSIC_PYTHON` に設定します。

`acemusic update` は、新しいリリースが公開されているかを GitHub に問い合わせ、インストール方法を表示します。コマンド自体は何もインストールしません。

<a id="songs-made-online"></a>

### オンラインで曲を作る

```sh
export ACE_API_KEY=…
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
acemusic run "Upbeat synth pop, bright female vocal, 120 BPM" --lyrics-file words.txt -o song.flac
```

曲は [ACE Music API](APP.md#songs-made-online) が作り、1 曲ごとにキーへ請求されます。ダウンロードは不要です。`--api-model` は `acemusic1.0`（既定）か `acemusic1.1-preview` で、`--score` と `--cover` に対応するのは後者だけです。**設定** › **プロバイダー** で入力したキーは `ACE_API_KEY` より優先されます。`--duration` は 30～360 秒です。テンポ、キー、拍子は説明に書いてください。`pause` と `resume` で注文が重なることはありません。`stop` で止めた曲にも料金がかかります。

<a id="measure-speed"></a>

## 速度を測定する

```sh
acemusic profile              # four fixed songs on this computer; asks before it starts
acemusic profile --yes -o report.md
acemusic profile --full       # also compare precisions, streaming and concurrency
acemusic profile --list       # saved reports
acemusic profile --show latest
```

レポートには、曲ごとの各段階の所要時間、言語モデルの 1 秒あたりのトークン数、RTF（実時間係数）、メモリ使用量のピークが記載されます。レポートの読み方は [PROFILE.md](PROFILE.md) で説明しています。

<a id="scripts-and-agents"></a>

## スクリプトとエージェント

すべてのクライアントコマンドで `--json` を指定でき、1 つの JSON 結果を標準出力に出力します。進捗とエラーは標準エラー出力に送られます。`--quiet` は進捗を非表示にします。

```sh
acemusic run "Acoustic folk, soft female vocal, 96 BPM" \
  --duration 120 --abc --seed 42 -o folk.flac --json --quiet > result.json
```

```json
{
  "id": "cccccccccccccccccccccccccccccccc",
  "title": "Morning light",
  "seconds": 30.0,
  "file": "/home/me/folk.flac",
  "format": "flac",
  "plan": {"bpm": 96, "keyscale": "C major", "timesignature": 4, "duration": 30},
  "seed": 42,
  "score_file": "/home/me/folk.abc",
  "score_format": "abc"
}
```

`id` を保存し、以降のコマンドで使ってください。JSON を受け取る場合は、オーディオと JSON が同じ標準出力に混在しないよう、`-o` でオーディオをファイルに保存してください。

| 終了ステータス | 意味 |
| --- | --- |
| 0 | コマンドが成功しました。 |
| 1 | コマンドが失敗したか、完了を待っていた曲の生成が一時停止または停止されました。 |
| 2 | 引数に誤りがあります。 |
| 130 | Ctrl-C で中断されました。 |

出力の仕様の全容は [CLI ワークフロー](../skills/acemusic/references/workflows.md) に記載されています。リポジトリには、コーディングエージェントにこれらのコマンドを教える[エージェントスキル](../skills/acemusic/guide.md) も含まれています。

**設定** › **AI アシスタント**では、このスキルをワンクリックで ChatGPT、Claude、Cursor、Gemini CLI に追加できます。`acemusic mcp` は、MCP に対応したアシスタントに同じコマンドをツールとして提供します。

<a id="without-the-service"></a>

## サービスを使わずに生成する

`python -m acemusic.generate` は、サービスを使わずに 1 つのプロセスで 1 曲を作ります。開発用の機能で、曲の生成時にモデルを読み込み、終了すると解放します。`acemusic serve` のバックエンドオプションを使えます。

| オプション | 意味 |
| --- | --- |
| `--bits 4\|8\|16` | 言語モデルの精度です。 |
| `--backend`, `--lm-backend` | バックエンドを自分で指定します。 |
| `--staged` | 言語モデルの処理を最後まで実行してから、オーディオモデルを動かします。 |
| `--quiet` | モデルのプロセスのログを画面には表示せず、曲の `logs/` フォルダーにだけ保存します。 |

<a id="environment-variables"></a>

## 環境変数

| 変数 | 意味 |
| --- | --- |
| `ACEMUSIC_HOST` | コマンドの接続先となるサービスのアドレスです。例は `http://127.0.0.1:8776` です。 |
| `ACEMUSIC_PYTHON` | 自分で用意したモデル実行環境の Python インタープリターです。管理対象の環境は使いません。 |
| `ACEMUSIC_RUNTIME_DIR` | 管理対象の Python 環境の保存先です。 |
| `ACEMUSIC_UV` | `setup` が使う `uv` プログラムです。 |
| `ACEMUSIC_MODEL_REPOSITORY` | `download` で使う別のモデルリポジトリです。 |
| `ACE_API_KEY` | [オンライン生成](APP.md#songs-made-online)のキーです。設定で入力していないときに使われ、サービスの起動時に読み込まれます。 |
| `HF_TOKEN`, `HF_ENDPOINT`, `MODELSCOPE_API_TOKEN`, `MODELSCOPE_DOMAIN` | 2 つのモデルハブのアクセストークンとミラーです。 |
| `ACEMUSIC_ABC2MIDI`, `ACEMUSIC_ABC2XML` | 楽譜の変換ツールです。 |
| `ACEMUSIC_AUDIOCPP_SERVER` | 自分で用意した [audio.cpp](AUDIOCPP.md) サーバープログラムの絶対パスです。インストール済みの版の代わりに使われます。 |
| `ACEMUSIC_SD_CLI` | [アートワーク](SDCPP.md)用に自分で用意した `sd-cli` プログラムのパスです。インストール済みの版の代わりに使われます。 |
| `ACEMUSIC_PI` | [オンラインの言語モデル](APP.md#online-language-models)用に自分で用意した [pi](https://github.com/earendil-works/pi) プログラムのパスです。インストール済みの版の代わりに使われます。 |
| `ACEMUSIC_ALLOWED_HOSTS` | リバースプロキシ向けに、サービスが追加で応答するホスト名をコンマ区切りで指定します。サービスの起動時に読み込まれます。 |
| `ACEMUSIC_AUDIO_IPC` | `file` を指定すると、モデルのプロセス間で、共有メモリの代わりにファイルを使ってオーディオを受け渡します。共有メモリで問題が起きるコンピューター向けです。 |
| `ACEMUSIC_LOG_LEVEL` | モデルのプロセスが出力するログの詳しさです。`DEBUG`、`INFO`（デフォルト）、`WARNING`、`ERROR` のいずれかを指定します。 |
| `ACEMUSIC_UPDATE_URL` | 別のアップデート用マニフェストのアドレスです。ミラーやテストで使います。 |
| `ACEMUSIC_INSTALL_DIR`, `ACEMUSIC_RELEASE_BASE_URL` | [インストールスクリプト](INSTALL.md)用です。インストール先のフォルダーと、リリースファイルのダウンロード元のアドレスを指定します。 |
| `ACEMUSIC_LOW_VRAM`, `ACEMUSIC_SPLIT_VOCAB`, `ACEMUSIC_DECODER_HALF`, `ACEMUSIC_AUDIO_VRAM_GIB`, `ACEMUSIC_AUTO_CONFIG` | NVIDIA ランタイムのメモリ関連の設定です。[サービスガイド](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu) を参照してください。 |
| `NO_COLOR` | 値を設定すると、どの値でも色表示が無効になります。 |

設定は `~/.config/acemusic/settings.json` に保存されます（`XDG_CONFIG_HOME` が設定されている場合は、その配下に保存されます）。

<a id="when-something-fails"></a>

## 問題が起きたとき

| 表示や症状 | 対処方法 |
| --- | --- |
| `acemusic: command not found` | インストール先のディレクトリ（デフォルトは `~/.local/bin`）が `PATH` に含まれていません。このディレクトリを追加するか、フルパスでプログラムを実行してください。 |
| `ps` でサービスが起動していないと表示されます。 | 最初の曲を作る前なら正常です。`acemusic service start` で起動できます。 |
| 状態が `warming` のままです。 | モデルを読み込んでいます。進まない場合は `~/.config/acemusic/service.log` を確認してください。 |
| 状態が `failed` です。 | `acemusic ps --json` の `failure` に原因が出ます。より軽い設定はすでに試されています。原因を解消してから起動し直してください。詳しくは `service.log` と、曲の保存フォルダーの `logs/` にあるログを確認します。 |
| モデルが見つかりません。 | `acemusic download` を実行するか、手元のフォルダーを `acemusic service start --models DIR` で指定してください。 |
| メモリ不足でプロセスが強制終了されました。 | モデルを保持しているほかのサービスを終了するか、より低い精度を選ぶか、`--staged` を付けて起動してください。 |
| `score` または `--cover` で SheetSage2 が必要だと表示されます。 | [COVER.md](COVER.md) の手順でセットアップし、`acemusic sheetsage2` で確認してください。 |
