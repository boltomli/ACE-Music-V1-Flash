<a id="prompting-ace-music-v1-flash"></a>

# ACE Music V1 Flash 提示词写法

[English](../../../PROMPTING.md) · 简体中文 · [日本語](../../ja/docs/PROMPTING.md) · [한국어](../../ko/docs/PROMPTING.md)

一首歌由两段文字生成：一段**描述**（caption），说明歌应该听起来怎样；一段可选的**歌词**，带段落标签。本文说明模型读到的是什么、每部分怎么写，以及文字不够用时哪些参数可以直接指定。

200 个内置示例（`acemusic examples`，`acemusic/data/examples.json`）是最好的参考：覆盖 30 种语言和 40 首纯音乐，也是[结果](RESULTS.md)中 ACE Music SongBench 使用的提示词。从一个接近你想要的示例开始改，最省事。

<a id="what-the-model-reads"></a>

## 模型读到什么

语言模型收到的内容就是下面这样（`acemusic/lm/contract.py`）：

```text
# Caption
{your description}

# Lyric
{your lyrics, each line stripped of leading and trailing spaces}
```

模型随后先写一个**计划**：速度、调性、拍号、时长、语言，以及它对描述的复述。之后写一份可选的 ABC 乐谱，再写音乐。计划之后的一切都跟着计划走，所以计划定了，歌的走向也就定了。在终端里，`acemusic run` 会在计划写完后立刻显示它；生成结束后可以用 `acemusic show ID --json` 查看。

有两条限制：

- 描述必填。描述和歌词合计最多 **4096 个字符**。
- 歌词为空，或只有 `[Intro]`、`[Guitar Solo]` 这样的标签时，会被当作 `[Instrumental]`：这首歌没有唱词。

<a id="the-description"></a>

## 描述

写听众能听到的东西。训练用的描述就是这样写的：曲风、乐器、人声、情绪、结构和混音的声音。示例里好的描述有两种写法，都可以用。

**一段话**：

```text
Classic barroom country: bright lead, shuffling drums and upright-style bass walking on the 2 and 4.
Fiddle answers the vocal lines, steel guitar swells in the turnarounds. Male vocals, tight stacked
harmonies on the hook. Energy builds from toe-tap to full line-dance by the final chorus.
```

**一串标签**：

```text
Retrowave, punch drums, crunch guitars, female expressive vocal, background voices,
brass orchestra, saxophone solo, electric guitar solo, staccato strings
```

应该写些什么，大致按影响从大到小：

1. **曲风和风格。** 越具体越好：“honky tonk”“synthwave”“metalcore”“bossa nova”比“rock”“electronic”信息多。混合风格也可以（“ambient with chiptune undertones”）。
2. **人声。** 性别、音域和唱法：“soft female vocal”“male tenor, belted chorus”“breathy whispered vocal”“gospel choir backing”。纯音乐就写“instrumental”，歌词留空。
3. **乐器。** 写出撑起这首歌的乐器（“fingerpicked acoustic guitar, upright bass, brushed drums”）。少见的乐器直接写名字也可以（“oud, guzheng, pan flute”）。
4. **情绪和能量。** “warm”“melancholic”“confident and forward-moving”，以及它怎么变化（“builds to a powerful final chorus”）。
5. **制作。** “lo-fi”“clean modern drums”“wide, spacious mix”“vinyl crackle”。
6. **速度。** “96 BPM”或“slow ballad tempo”。描述里的文字只是提示；要固定速度，用[用参数代替文字](#settings-that-override-the-text)里的参数。

示例中描述的长度约 30 到 600 个字符，中位数约 350。一两句具体的细节通常就够了。描述写得长，在 4096 字符的限制内留给歌词的空间就少。

建议：

- 描述声音本身，而不是写一个参考歌手的名字。训练用的描述写的是听到的东西，所以关于声音的具体词语才是模型学会去遵循的。
- 避免自相矛盾，比如“slow, high-energy dance track”。计划会选其中一边，但不一定是你想要的那一边。
- 描述可以用任何语言，但示例和训练用的描述大多是英文。描述用英文、歌词用歌曲本身的语言，是最稳妥的组合。

<a id="lyrics"></a>

## 歌词

歌词按行写，分成段落，每段以方括号里的标签开头：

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

### 段落标签

示例里最常用的标签有 `[Intro]`、`[Verse 1]`、`[Verse 2]`、`[Pre-Chorus]`、`[Chorus]`、`[Post-Chorus]`、`[Bridge]`、`[Breakdown]`、`[Instrumental Break]`、`[Guitar Solo]`、`[Interlude]`、`[Final Chorus]` 和 `[Outro]`。

- **在破折号后面加一句简短的编曲说明**：`[Chorus - Full Band, Stacked Harmonies]`、`[Verse 1 - Whispered Female Vocal, Piano Only]`。训练用的歌词就是这样标注的，这也是控制一首歌每一部分最直接的方法：鼓从哪里进来、谁来唱、独奏放在哪里。
- **没有唱词的段落就是器乐段**：单独一行 `[Guitar Solo - Twangy Telecaster Lick]`，那里就会有一段独奏。
- **重复的主歌要编号**（`[Verse 1]`、`[Verse 2]`），副歌每次出现都要把词写出来。模型唱的是写下来的内容，不会把只写了一次的副歌自己重复。
- **纯音乐**也可以有结构：像下面这样只列标签、不写唱词，就能定下各段的顺序。

```text
[Intro - Talkbox Synth Lead over Filtered Beat]

[Groove A - Driving G-Funk Beat, Rolling Bass]

[Hook - Bright Synth Whistle Lead, Claps]

[Breakdown - Bass and Kick Only]

[Outro - Beat Drops Out, Synth Tail]
```

<a id="lines"></a>

### 歌词行

- 唱词按要唱的样子写：一行一个乐句，用歌曲本身的语言。模型从歌词判断语言并写进计划；可以唱约 30 种语言。
- 和声与即兴唱放在括号里：`(Aaaah-ah-ah)`、`(oh yeah)`。
- 拟声要写出来：`Whoo-ee!`、`Aaaaah`、`Na na na`。
- 让歌词好唱：同一段里各行长度相近，不要写特别长的行。太长的行会唱得很赶。
- 不要写不属于标签的舞台说明，也不要写不该唱出来的字符，比如编号或表情符号。

<a id="length"></a>

### 长度

不指定时长时，歌词的多少和段落的数量决定歌的长度：计划会选一个容得下所写内容的时长，最短 30 秒。用 `--duration` 指定时长时，歌词写到大致容得下的量就好：一首 3 分钟的流行歌通常有两段主歌、一段预副歌、两到三次副歌和一段桥段。歌词超出时长时可能唱得很赶，或者唱不完；歌词太短会留下很长的器乐段。

<a id="settings-that-override-the-text"></a>

## 用参数代替文字

描述里的文字只是给计划的建议。下面这些参数会把值直接写进计划，后面的一切都跟着它走：

| 内容 | 命令行 | HTTP API / 网页 |
| --- | --- | --- |
| 时长 | `--duration 180`（秒，最多 600） | `duration`、`max_duration` |
| 速度 | | `bpm` |
| 调性 | | `keyscale`，写成 `"B♭ major"` 或 `"F# minor"` |
| 拍号 | | `timesignature`：`3/4`、`6/8`，或只写每小节拍数（`3`、`4`、`6`） |
| 先写乐谱 | `--abc` | `abc: true` |
| 按乐谱生成 | `--score song.abc` | `score` |
| 种子 | `--seed 42` | `seed` |

网页的选项里有以上所有字段。[API](API.md) 列出了每个字段。

- 速度、调性或拍号重要时，直接指定，不要靠文字描述。
- 模型可能比要求的时长稍早结束一首歌；结果里报告的是实际长度。
- **`--abc`** 会在音乐之前写一份乐谱（ABC 记谱的旋律与和弦）。乐谱可以保存为 `.abc`、MIDI 或 MusicXML，也可以修改后用 `--score` 交回去，保留旋律、换一种风格。
- **种子。** 同一个提示词，每个种子是一首不同的歌。提示词差不多对的时候，先多换几个种子，再考虑改写。只有在权重、后端、精度和并发都相同时，同一个种子才能复现同一首歌。
- **采样参数**（HTTP API 和网页中的 `sampling`）按阶段设置：计划、乐谱和音乐。默认值是评测时用的设置，只在做实验时才改。音乐阶段的 temperature 调低，歌更稳妥也更重复；调高，变化更多，错误也更多。

<a id="covers-and-retakes"></a>

## 翻唱与重写

- **翻唱**（`--cover song.mp3`）：通过原曲的乐谱保留旋律与和弦，其余一切来自你的描述。只需描述新的风格、人声和乐器；翻唱沿用原曲的长度，不提供歌词时也沿用原曲的歌词。见[翻唱](COVER.md)。
- **重写**（`acemusic retake ID --at 30`）：保留歌曲到这个时间点为止的部分，用新的种子把后面重新写一遍。开头不错、后面跑偏时用它。

<a id="checklist"></a>

## 检查清单

- [ ] 描述写出了曲风、人声、主要乐器和情绪，没有自相矛盾。
- [ ] 歌词分好了段、带标签，主要段落有简短的编曲说明。
- [ ] 每次出现的副歌都完整写出来了。
- [ ] 歌词量够得上想要的长度，或者设置了 `--duration`。
- [ ] 必须准确的速度、调性或拍号用参数指定，而不是靠文字。
- [ ] 描述和歌词合计少于 4096 个字符。
- [ ] 提示词差不多对的时候，先多试几个种子再改写。
