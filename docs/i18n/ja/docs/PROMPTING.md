# ACE Music V1 Flash のプロンプトの書き方

曲の**説明**（キャプション）で目指す音を伝え、必要に応じてセクションタグ付きの**歌詞**を添えます。まずは `acemusic examples` で近い曲を探して書き換えてみましょう。内蔵の 200 例（`acemusic/data/examples.json`）は 30 言語をカバーし、インスト曲が 40 曲含まれます。[評価結果](RESULTS.md)の ACE Music SongBench でも同じ例を使っています。

## モデルが読み取る内容

言語モデルには次の形式で渡されます（`acemusic/lm/contract.py`）。歌詞は各行の前後の空白を取り除きます。

```text
# Caption
{your description}

# Lyric
{your lyrics, each line stripped of leading and trailing spaces}
```

最初にテンポ、調、拍子、長さ、言語、説明の要約を含む**プラン**を作ります。このプランに沿って、必要なら ABC 記譜法で楽譜を書いてから、音楽を生成します。`acemusic run` はプランができ次第表示します。後で `acemusic show ID --json` からも確認できます。

説明は必須で、歌詞と合わせて **4,096 文字**までです。歌詞が空か、`[Intro]` や `[Guitar Solo]` などのタグだけなら `[Instrumental]` として歌のない曲を生成します。

## 曲の説明

聴き手が耳にする音を文章やタグで具体的に書きます。学習に使われた説明もこの形式です。

**文章の例**

```text
Classic barroom country: bright lead, shuffling drums and upright-style bass walking on the 2 and 4.
Fiddle answers the vocal lines, steel guitar swells in the turnarounds. Male vocals, tight stacked
harmonies on the hook. Energy builds from toe-tap to full line-dance by the final chorus.
```

**タグの例**

```text
Retrowave, punch drums, crunch guitars, female expressive vocal, background voices,
brass orchestra, saxophone solo, electric guitar solo, staccato strings
```

効果の大きい順に次の要素を試してください。

1. **ジャンルとスタイル**は「honky tonk」「synthwave」「metalcore」「bossa nova」など具体的に指定します。「ambient with chiptune undertones」のように組み合わせることもできます。
2. **歌声**の声域や歌い方を「soft female vocal」「male tenor, belted chorus」などで伝えます。インスト曲は「instrumental」と書き、歌詞を空にします。
3. **楽器**は「fingerpicked acoustic guitar, upright bass, brushed drums」のように中心となるものを挙げます。ウードや古筝も指定できます。
4. **雰囲気と勢い**は「warm」「melancholic」や「builds to a powerful final chorus」のように展開も書けます。
5. **音作り**には「lo-fi」「wide, spacious mix」「vinyl crackle」などが使えます。
6. **テンポ**は「96 BPM」などが目安になります。固定する場合は[設定](#settings-that-override-the-text)を使います。

内蔵例は約 30〜600 文字で、中央値は約 350 文字です。具体的な 1〜2 文で十分な場合が多く、短く書くと歌詞に使える文字数が増えます。アーティスト名だけで済ませず、音の特徴を伝えましょう。矛盾する指示を含めるとプランが意図とずれることがあります。説明はどの言語でも書けますが、学習例の多い英語で説明を書き、歌詞には歌う言語を使うのがおすすめです。

## 歌詞

セクションごとに角括弧のタグを置き、歌うフレーズを 1 行ずつ書きます。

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

### セクションタグ

よく使われるタグには `[Intro]`、`[Verse 1]`、`[Pre-Chorus]`、`[Chorus]`、`[Post-Chorus]`、`[Bridge]`、`[Breakdown]`、`[Instrumental Break]`、`[Guitar Solo]`、`[Interlude]`、`[Final Chorus]`、`[Outro]` があります。

- `[Chorus - Full Band, Stacked Harmonies]` のようにハイフンの後に短い編曲メモを入れ、歌い手やドラムの入りを指定できます。
- 歌詞のない区間は楽器だけで演奏します。ソロを入れる場所には `[Guitar Solo - Twangy Telecaster Lick]` とだけ書きます。
- ヴァースには `[Verse 1]`、`[Verse 2]` と番号を振り、サビの歌詞は繰り返すたびに全文を書きます。
- インスト曲もタグを並べて構成を指定できます。

```text
[Intro - Talkbox Synth Lead over Filtered Beat]

[Groove A - Driving G-Funk Beat, Rolling Bass]

[Hook - Bright Synth Whistle Lead, Claps]

[Breakdown - Bass and Kick Only]

[Outro - Beat Drops Out, Synth Tail]
```

### 歌詞の行と長さ

モデルが約 30 言語から歌詞の言語を判別し、プランに反映します。コーラスや合いの手は `(oh yeah)` のように括弧で囲み、発声は `Na na na` のように書きます。セクション内で各行の長さをそろえると早口になりにくくなります。歌わない番号や絵文字、タグ以外の演出指示は省きます。

長さを指定しない場合は歌詞と構成から 30 秒以上の長さが選ばれます。`--duration` を使う場合は歌詞の量を合わせます。3 分のポップスならヴァースを 2 回、プレコーラス、サビを 2〜3 回、ブリッジが目安です。長すぎると歌い急いだり一部を省いたりし、短すぎると間奏が長くなります。

<a id="settings-that-override-the-text"></a>

## 説明より優先される設定

次の値はプランに直接反映されます。Web 画面のオプションからも指定できます。全項目は [API](API.md) を参照してください。

| 項目 | コマンドライン | HTTP API / Web 画面 |
| --- | --- | --- |
| 長さ | `--duration 180` (秒、最大 600) | `duration`, `max_duration` |
| テンポ | | `bpm` |
| 調 | | `keyscale`, 例 `"B♭ major"` / `"F# minor"` |
| 拍子 | | `timesignature`, 1 小節の拍数 (`3`, `4`, `6`) |
| 楽譜を先に生成 | `--abc` | `abc: true` |
| 楽譜を指定 | `--score song.abc` | `score` |
| シード | `--seed 42` | `seed` |

- テンポや調、拍子を固定したいときは設定で指定します。曲が少し早く終わることもあり、実際の長さは結果に表示されます。
- `--abc` はメロディーとコードを先に楽譜にします。`.abc`、MIDI、MusicXML で保存でき、編集した楽譜を `--score` で渡すと同じメロディーで別のスタイルを試せます。
- 同じプロンプトでもシードを変えると曲が変わります。同じシードで再現するには重み、バックエンド、精度、同時実行数もそろえます。
- `sampling` はプラン、楽譜、音楽の段階ごとに設定できます。評価時の既定値から音楽の温度を下げると反復が増え、上げると変化とミスが増えます。

## カバーと録り直し

[カバー](COVER.md)（`--cover song.mp3`）は原曲の楽譜からメロディーとコードを引き継ぎます。新しい曲調、歌声、楽器を指定します。長さは原曲に従い、歌詞を省くと原曲の歌詞を使います。

`acemusic retake ID --at 30` は最初の 30 秒を残し、続きだけを新しいシードで作り直します。

## 確認リスト

- [ ] 曲調、歌声、楽器、雰囲気が明確で、指示が矛盾していない。
- [ ] タグに編曲メモを付け、サビを毎回書いた。
- [ ] 歌詞の量と長さが合い、必要なテンポ、調、拍子を設定した。
- [ ] 説明と歌詞が合計 4,096 文字以内に収まっている。
- [ ] 狙いに近い曲なら、書き直す前に複数のシードを試した。
