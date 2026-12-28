<a id="prompting-ace-music-v1-flash"></a>

# ACE Music V1 Flash のプロンプトの書き方

[English](../../../PROMPTING.md) · [简体中文](../../zh/docs/PROMPTING.md) · 日本語 · [한국어](../../ko/docs/PROMPTING.md)

曲は 2 つのテキストから作られます。どのような音にしたいかを書く**説明**（キャプション）と、必要に応じて添える、セクションタグ付きの**歌詞**です。このページでは、モデルが何を読み取るか、それぞれをどう書くか、言葉だけでは足りないときにどの設定が優先されるかを説明します。

いちばん参考になるのは、内蔵の 200 件のサンプル（`acemusic examples`、`acemusic/data/examples.json`）です。30 言語の曲と 40 曲のインストゥルメンタルがあり、[評価結果](RESULTS.md)の ACE Music SongBench で使ったプロンプトでもあります。作りたい曲に近いものを選び、書き換えるところから始めてください。

<a id="what-the-model-reads"></a>

## モデルが読み取る内容

言語モデルが受け取るのは、次のテキストそのものです（`acemusic/lm/contract.py`）。

```text
# Caption
{your description}

# Lyric
{your lyrics, each line stripped of leading and trailing spaces}
```

続いてモデルは**プラン**を書きます。テンポ、調、拍子、長さ、言語と、モデル自身が書き直した説明です。その後、必要なら ABC 記譜法の楽譜を書き、最後に音楽を書きます。プランより後はすべてプランに従うので、曲の行き先はプランで決まります。ターミナルでは、`acemusic run` がプランを書き終わり次第表示します。後から確認するには `acemusic show ID --json` を使います。

制限は 2 つあります。

- 説明は必須です。説明と歌詞は合わせて **4,096 文字**までです。
- 歌詞が空の場合や、`[Intro]`、`[Guitar Solo]` などのタグだけの場合は `[Instrumental]` として扱われ、歌のない曲になります。

<a id="the-description"></a>

## 曲の説明

聴き手の耳に届くものを書きます。学習に使ったキャプションも、ジャンル、楽器、歌声、雰囲気、構成、ミックスの響きをそのように書いたものです。サンプルにあるよい説明は次の 2 つの形式のどちらかで、どちらもうまく機能します。

**文章**：

```text
Classic barroom country: bright lead, shuffling drums and upright-style bass walking on the 2 and 4.
Fiddle answers the vocal lines, steel guitar swells in the turnarounds. Male vocals, tight stacked
harmonies on the hook. Energy builds from toe-tap to full line-dance by the final chorus.
```

**タグの一覧**：

```text
Retrowave, punch drums, crunch guitars, female expressive vocal, background voices,
brass orchestra, saxophone solo, electric guitar solo, staccato strings
```

含める内容を、おおむね効果の大きい順に挙げます。

1. **ジャンルとスタイル。** 具体的に書きます。「rock」や「electronic」よりも、「honky tonk」「synthwave」「metalcore」「bossa nova」のほうが多くを伝えます。「ambient with chiptune undertones」のような組み合わせも使えます。
2. **歌声。** 性別、声域、歌い方を書きます。「soft female vocal」「male tenor, belted chorus」「breathy whispered vocal」「gospel choir backing」などです。インストゥルメンタルにするには「instrumental」と書き、歌詞を空にします。
3. **楽器。** 曲の中心になるものを挙げます（「fingerpicked acoustic guitar, upright bass, brushed drums」）。珍しい楽器も、名前をそのまま書けば使えます（「oud, guzheng, pan flute」）。
4. **雰囲気と勢い。** 「warm」「melancholic」「confident and forward-moving」などのほか、その変化も書けます（「builds to a powerful final chorus」）。
5. **音作り。** 「lo-fi」「clean modern drums」「wide, spacious mix」「vinyl crackle」など。
6. **テンポ。** 「96 BPM」や「slow ballad tempo」など。説明に書いた言葉は目安です。テンポを固定するには、[説明より優先される設定](#settings-that-override-the-text)を使ってください。

サンプルの説明は約 30〜600 文字で、中央値は約 350 文字です。たいていは、具体的な内容を 1〜2 文書けば十分です。説明が長いと、4,096 文字の上限のうち歌詞に使える分が減ります。

ヒント：

- 参考にするアーティストの名前を挙げるより、音そのものを説明してください。学習に使ったキャプションは聞こえるものを説明しているので、モデルが学んだのは音についての具体的な言葉に従うことです。
- 「slow, high-energy dance track」のような矛盾は避けてください。プランはどちらか一方に決めますが、それが意図どおりとは限りません。
- 説明はどの言語でも書けますが、サンプルと学習用キャプションの大半は英語です。英語の説明と、曲の言語で書いた歌詞の組み合わせが最も確実です。

<a id="lyrics"></a>

## 歌詞

歌詞は行ごとに書き、セクションにまとめます。各セクションは角括弧のタグで始めます。

```text
[Intro - Driving Piano Rhythm, Clean Drums]
Hey hey hey hey

[Verse 1 - Male Lead, Tight Bass, Piano Comping]
今天就要出发
鼓点已经敲响

[Pre-Chorus - Guitar Accents, Snare Build]
不用想太多 也不必解释

[Chorus - Full Band, Confident Male Vocals, Bright Guitars]
今天就要出发 让步伐来回答

[Guitar Solo - Electric Guitar, Punch Drums]

[Outro - Piano Fades Out]
```

<a id="section-tags"></a>

### セクションタグ

サンプルでよく使われるタグは、`[Intro]`、`[Verse 1]`、`[Verse 2]`、`[Pre-Chorus]`、`[Chorus]`、`[Post-Chorus]`、`[Bridge]`、`[Breakdown]`、`[Instrumental Break]`、`[Guitar Solo]`、`[Interlude]`、`[Final Chorus]`、`[Outro]` です。

- **ハイフンの後に短い編曲メモを加えます**。`[Chorus - Full Band, Stacked Harmonies]`、`[Verse 1 - Whispered Female Vocal, Piano Only]` のように書きます。学習に使った歌詞のタグもこの形式で、ドラムがどこで入るか、誰が歌うか、ソロをどこに置くかなど、曲の各部分を形づくる最も直接的な方法です。
- **歌詞の行がないセクションは、楽器だけの部分になります**。`[Guitar Solo - Twangy Telecaster Lick]` だけを 1 行に書くと、そこにソロが入ります。
- **繰り返すヴァースには番号を付け**（`[Verse 1]`、`[Verse 2]`）、サビが戻るところではサビの歌詞をもう一度書きます。モデルは書かれたものを歌います。1 回しか書いていないサビを自動で繰り返すことはありません。
- **インストゥルメンタル**にも構成を付けられます。次の例のように、歌詞の行を入れずにタグだけを並べると、セクションの順序が決まります。

```text
[Intro - Talkbox Synth Lead over Filtered Beat]

[Groove A - Driving G-Funk Beat, Rolling Bass]

[Hook - Bright Synth Whistle Lead, Claps]

[Breakdown - Bass and Kick Only]

[Outro - Beat Drops Out, Synth Tail]
```

<a id="lines"></a>

### 歌詞の行

- 歌う行は、歌ってほしいとおりに書きます。曲の言語で、1 行に 1 フレーズずつ書いてください。モデルは歌詞から言語を判別してプランに書き込みます。約 30 言語に対応しています。
- コーラスやアドリブは、`(Aaaah-ah-ah)`、`(oh yeah)` のように丸括弧で囲みます。
- 掛け声やハミングは、`Whoo-ee!`、`Aaaaah`、`Na na na` のように文字で書きます。
- 歌いやすい行にします。セクション内では行の長さをそろえ、極端に長い行は避けてください。長すぎる行は早口になります。
- タグ以外の演出指示や、番号、絵文字など、歌わない文字は入れないでください。

<a id="length"></a>

### 長さ

長さを指定しない場合、曲の長さは歌詞の量とセクションの数で決まります。プランは、書かれた内容に合う長さを 30 秒以上で選びます。`--duration` を使うときは、その長さにおおよそ収まる量の歌詞を書いてください。3 分のポップスなら、ヴァースが 2 つ、プレコーラス、サビが 2〜3 回、ブリッジが 1 つというのが一般的です。長さに収まらない歌詞は、早口になったり、一部が歌われなかったりすることがあります。短すぎる歌詞では、楽器だけの部分が長くなります。

<a id="settings-that-override-the-text"></a>

## 説明より優先される設定

説明に書いた言葉は、プランへの提案です。次の設定は値をプランに直接書き込むため、その後はすべてその値に従います。

| 項目 | コマンドライン | HTTP API / Web ページ |
| --- | --- | --- |
| 長さ | `--duration 180`（秒、最大 600） | `duration`、`max_duration` |
| テンポ | | `bpm` |
| 調 | | `keyscale`。`"B♭ major"` や `"F# minor"` のように書きます |
| 拍子 | | `timesignature`。`3/4`、`6/8`、または 1 小節の拍数だけ（`3`、`4`、`6`） |
| 楽譜を先に生成 | `--abc` | `abc: true` |
| 楽譜に従う | `--score song.abc` | `score` |
| シード | `--seed 42` | `seed` |

Web ページでは、これらすべてをオプションの入力欄で指定できます。全フィールドは [API](API.md) にあります。

- テンポ、調、拍子が重要なときは、言葉で説明するのではなく、設定で固定してください。
- 曲は指定した長さより少し早く終わることがあります。結果には実際の長さが表示されます。
- **`--abc`** は、音楽の前に楽譜（ABC 記譜法のメロディーとコード）を書きます。楽譜は `.abc`、MIDI、MusicXML で保存できます。編集して `--score` で渡せば、メロディーを保ったままスタイルを変えられます。
- **シード。** 同じプロンプトでも、シードごとに違う曲になります。ほぼ狙いどおりのプロンプトなら、書き直す前にいくつかのシードを試してください。同じシードで同じ曲を再現できるのは、重み、バックエンド、精度、同時実行数が同じ場合だけです。
- **サンプリング**（HTTP API と Web ページの `sampling`）は、プラン、楽譜、音楽の段階ごとに設定します。既定値は評価に使った設定なので、実験するときだけ変更してください。音楽の温度を下げると無難で繰り返しの多い曲になり、上げると変化も失敗も増えます。

<a id="covers-and-retakes"></a>

## カバーと録り直し

- **カバー**（`--cover song.mp3`）：元の曲のメロディーとコードを楽譜を通じて残し、それ以外はすべて説明から作ります。新しいスタイル、歌声、楽器だけを説明してください。長さは元の曲と同じになり、歌詞を指定しなければ元の歌詞を使います。[カバー](COVER.md)を参照してください。
- **録り直し**（`acemusic retake ID --at 30`）：指定した位置までを残し、それ以降を新しいシードで書き直します。出だしはよいのに途中から崩れた曲に使います。

<a id="checklist"></a>

## 確認リスト

- [ ] 説明にジャンル、歌声、主な楽器、雰囲気があり、矛盾がない。
- [ ] 歌詞がタグ付きのセクションに分かれ、主なセクションに短い編曲メモがある。
- [ ] 繰り返すサビを毎回書いている。
- [ ] 希望する長さに足りる量の歌詞があるか、`--duration` を指定している。
- [ ] 正確に決めたいテンポ、調、拍子を、言葉ではなく値で設定している。
- [ ] 説明と歌詞が合わせて 4,096 文字以内に収まっている。
- [ ] ほぼ狙いどおりのプロンプトは、書き直す前に複数のシードを試している。
