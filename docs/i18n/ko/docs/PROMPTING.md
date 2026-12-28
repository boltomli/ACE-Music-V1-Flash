<a id="prompting-ace-music-v1-flash"></a>

# ACE Music V1 Flash 프롬프트 작성법

[English](../../../PROMPTING.md) · [简体中文](../../zh/docs/PROMPTING.md) · [日本語](../../ja/docs/PROMPTING.md) · 한국어

곡은 두 가지 텍스트로 만들어집니다. 어떤 소리의 곡인지 적은 **설명**(캡션)과, 선택 사항으로 구간 태그가 있는 **가사**입니다. 이 문서에서는 모델이 무엇을 읽는지, 각 부분을 어떻게 쓰는지, 글만으로 부족할 때 어떤 설정을 쓰는지 설명합니다.

내장 예시 200개(`acemusic examples`, `acemusic/data/examples.json`)가 가장 좋은 참고 자료입니다. 30개 언어와 연주곡 40곡을 포함하며, [평가 결과](RESULTS.md)의 ACE Music SongBench에 쓰인 프롬프트이기도 합니다. 원하는 곡과 가까운 예시에서 시작해 바꿔 보세요.

<a id="what-the-model-reads"></a>

## 모델이 읽는 내용

언어 모델은 정확히 다음과 같은 입력을 받습니다(`acemusic/lm/contract.py`). 가사는 각 행의 앞뒤 공백을 제거합니다.

```text
# Caption
{your description}

# Lyric
{your lyrics, each line stripped of leading and trailing spaces}
```

모델은 이어서 **계획**을 씁니다. 계획에는 템포, 조성, 박자, 길이, 언어와 모델이 다시 정리한 설명이 담깁니다. 그다음 선택 사항인 ABC 표기법 악보를 쓰고 음악을 생성합니다. 계획 이후의 모든 단계는 계획을 따르므로, 계획이 곡의 방향을 정합니다. 터미널에서 `acemusic run`은 계획이 작성되는 즉시 보여 줍니다. 나중에는 `acemusic show ID --json`에서 확인할 수 있습니다.

두 가지 제한이 있습니다.

- 설명은 필수입니다. 설명과 가사는 합쳐서 최대 **4,096자**입니다.
- 가사가 비어 있거나 `[Intro]`, `[Guitar Solo]` 같은 태그만 있으면 `[Instrumental]`로 처리합니다. 이 경우 노래로 부르는 가사가 없는 곡이 됩니다.

<a id="the-description"></a>

## 곡 설명

듣는 사람에게 들릴 소리를 적습니다. 학습에 쓰인 캡션도 장르, 악기, 목소리, 분위기, 구성, 믹스의 소리를 이런 방식으로 설명합니다. 예시의 좋은 설명은 다음 두 형식 중 하나이며, 둘 다 잘 작동합니다.

**문단**:

```text
Classic barroom country: bright lead, shuffling drums and upright-style bass walking on the 2 and 4.
Fiddle answers the vocal lines, steel guitar swells in the turnarounds. Male vocals, tight stacked
harmonies on the hook. Energy builds from toe-tap to full line-dance by the final chorus.
```

**태그 목록**:

```text
Retrowave, punch drums, crunch guitars, female expressive vocal, background voices,
brass orchestra, saxophone solo, electric guitar solo, staccato strings
```

넣을 내용을 대체로 효과가 큰 순서로 나열하면 다음과 같습니다.

1. **장르와 스타일.** 구체적으로 적습니다. "rock"이나 "electronic"보다 "honky tonk", "synthwave", "metalcore", "bossa nova"가 더 많은 것을 알려 줍니다. 섞어 써도 됩니다("ambient with chiptune undertones").
2. **목소리.** 성별, 음역, 창법을 적습니다. "soft female vocal", "male tenor, belted chorus", "breathy whispered vocal", "gospel choir backing"과 같습니다. 연주곡이라면 "instrumental"이라고 쓰고 가사를 비워 둡니다.
3. **악기.** 곡을 이끄는 악기의 이름을 적습니다("fingerpicked acoustic guitar, upright bass, brushed drums"). 흔하지 않은 악기도 이름을 분명히 쓰면 됩니다("oud, guzheng, pan flute").
4. **분위기와 에너지.** "warm", "melancholic", "confident and forward-moving"처럼 적고, 어떻게 변하는지도 적습니다("builds to a powerful final chorus").
5. **프로덕션.** "lo-fi", "clean modern drums", "wide, spacious mix", "vinyl crackle"과 같습니다.
6. **템포.** "96 BPM" 또는 "slow ballad tempo"와 같습니다. 설명에 쓴 말은 힌트일 뿐입니다. 템포를 고정하려면 [설명보다 우선하는 설정](#settings-that-override-the-text)을 사용하세요.

예시의 설명은 약 30~600자이며 중앙값은 약 350자입니다. 구체적인 내용이 담긴 한두 문장이면 대개 충분합니다. 설명이 길수록 4,096자 제한 안에서 가사에 쓸 수 있는 글자 수가 줄어듭니다.

도움말:

- 참고할 가수의 이름을 적기보다 소리를 설명합니다. 학습에 쓰인 캡션은 들리는 소리를 설명하므로, 모델은 소리에 관한 구체적인 말을 따르도록 학습되었습니다.
- "slow, high-energy dance track"처럼 서로 모순되는 표현은 피합니다. 계획에서 어느 한쪽으로 정해지는데, 의도한 쪽이 아닐 수도 있습니다.
- 설명은 어느 언어로든 쓸 수 있지만 예시와 학습 캡션은 대부분 영어입니다. 영어 설명에 노래할 언어로 쓴 가사를 조합하는 것이 가장 안전합니다.

<a id="lyrics"></a>

## 가사

가사는 한 행씩 쓰고 구간으로 묶으며, 각 구간은 대괄호 태그로 시작합니다.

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

### 구간 태그

예시에서 가장 많이 쓰인 태그는 `[Intro]`, `[Verse 1]`, `[Verse 2]`, `[Pre-Chorus]`, `[Chorus]`, `[Post-Chorus]`, `[Bridge]`, `[Breakdown]`, `[Instrumental Break]`, `[Guitar Solo]`, `[Interlude]`, `[Final Chorus]`, `[Outro]`입니다.

- **하이픈 뒤에 짧은 편곡 메모를 덧붙입니다**: `[Chorus - Full Band, Stacked Harmonies]`, `[Verse 1 - Whispered Female Vocal, Piano Only]`. 학습에 쓰인 가사도 이렇게 태그를 달았습니다. 드럼이 어디서 들어오는지, 누가 부르는지, 솔로가 어디에 오는지 등 곡의 각 부분을 다듬는 가장 직접적인 방법입니다.
- **가사 행이 없는 구간은 연주 구간입니다**: `[Guitar Solo - Twangy Telecaster Lick]`만 한 줄에 적으면 그 자리에 솔로가 들어갑니다.
- **반복되는 절에는 번호를 붙이고**(`[Verse 1]`, `[Verse 2]`), 후렴이 다시 나오는 곳에는 후렴 가사를 다시 적습니다. 모델은 적힌 대로 노래하며, 한 번만 쓴 후렴을 알아서 반복하지 않습니다.
- **연주곡**에도 구조를 줄 수 있습니다. 아래 예시처럼 노래할 행 없이 태그만 나열하면 구간의 순서가 정해집니다.

```text
[Intro - Talkbox Synth Lead over Filtered Beat]

[Groove A - Driving G-Funk Beat, Rolling Bass]

[Hook - Bright Synth Whistle Lead, Claps]

[Breakdown - Bass and Kick Only]

[Outro - Beat Drops Out, Synth Tail]
```

<a id="lines"></a>

### 행

- 노래할 행은 부를 그대로 적습니다. 한 행에 한 구절씩, 노래할 언어로 씁니다. 모델은 가사에서 언어를 감지해 계획에 적습니다. 약 30개 언어로 노래할 수 있습니다.
- 배경 보컬과 애드리브는 괄호 안에 넣습니다: `(Aaaah-ah-ah)`, `(oh yeah)`.
- 가사가 아닌 발성은 소리 나는 대로 적습니다: `Whoo-ee!`, `Aaaaah`, `Na na na`.
- 부르기 좋은 길이로 씁니다. 한 구간 안에서는 행의 길이를 비슷하게 맞추고, 지나치게 긴 행은 피합니다. 너무 긴 행은 서둘러 부르게 됩니다.
- 태그가 아닌 연출 지시와, 번호나 이모지처럼 노래하지 않을 문자는 뺍니다.

<a id="length"></a>

### 길이

길이를 지정하지 않으면 가사의 분량과 구간 수가 곡의 길이를 좌우합니다. 계획에서 작성된 내용에 맞는 길이를 고르며, 최소 30초입니다. `--duration`을 지정할 때는 그 시간에 들어갈 만큼 가사를 씁니다. 3분짜리 팝송은 보통 절 두 개, 프리코러스, 후렴 두세 번, 브리지로 이루어집니다. 길이에 비해 가사가 많으면 서둘러 부르거나 일부를 부르지 않을 수 있고, 가사가 너무 짧으면 긴 연주 구간이 남습니다.

<a id="settings-that-override-the-text"></a>

## 설명보다 우선하는 설정

설명에 쓴 말은 계획에 대한 제안입니다. 다음 설정은 계획에 값을 직접 써 넣으므로, 이후의 모든 단계가 그 값을 따릅니다.

| 항목 | 명령줄 | HTTP API / 웹 페이지 |
| --- | --- | --- |
| 길이 | `--duration 180`(초, 최대 600) | `duration`, `max_duration` |
| 템포 | | `bpm` |
| 조성 | | `keyscale`. `"B♭ major"` 또는 `"F# minor"`처럼 씁니다 |
| 박자 | | `timesignature`. `3/4`, `6/8` 또는 한 마디의 박 수만(`3`, `4`, `6`) |
| 악보 먼저 생성 | `--abc` | `abc: true` |
| 악보 지정 | `--score song.abc` | `score` |
| 시드 | `--seed 42` | `seed` |

웹 페이지의 옵션에 이 항목들의 입력란이 모두 있습니다. 전체 필드는 [API](API.md)에 나와 있습니다.

- 템포, 조성, 박자가 중요하면 말로 설명하지 말고 값으로 고정합니다.
- 모델은 요청한 길이보다 조금 일찍 곡을 끝낼 수 있습니다. 실제 길이는 결과에 표시됩니다.
- **`--abc`** 옵션은 음악보다 먼저 악보(ABC 표기법의 멜로디와 코드)를 씁니다. 악보는 `.abc`, MIDI, MusicXML로 저장할 수 있습니다. 편집한 악보를 `--score`로 다시 전달하면 멜로디를 유지하면서 스타일을 바꿀 수 있습니다.
- **시드.** 같은 프롬프트라도 시드가 다르면 다른 곡이 됩니다. 프롬프트가 거의 맞으면 고쳐 쓰기 전에 시드를 몇 개 시도해 보세요. 시드로 같은 곡을 재현하려면 가중치, 백엔드, 정밀도, 동시 실행 수가 모두 같아야 합니다.
- **샘플링**(HTTP API와 웹 페이지의 `sampling`)은 계획, 악보, 음악 단계별로 설정합니다. 기본값은 평가에 사용한 설정이므로 실험할 때만 바꾸세요. 음악의 온도를 낮추면 더 안전하고 반복적인 곡이 되고, 높이면 다양성과 실수가 함께 늘어납니다.

<a id="covers-and-retakes"></a>

## 커버와 다시 만들기

- **커버**(`--cover song.mp3`): 악보를 통해 원곡의 멜로디와 코드를 유지하고, 나머지는 모두 설명을 따릅니다. 새 스타일, 목소리, 악기만 설명하세요. 커버의 길이는 원곡과 같고, 가사를 주지 않으면 원곡의 가사를 씁니다. [커버](COVER.md)를 참고하세요.
- **다시 만들기**(`acemusic retake ID --at 30`): 지정한 지점까지 곡을 유지하고 나머지를 새 시드로 다시 씁니다. 시작은 좋은데 뒤에서 잘못된 곡에 사용하세요.

<a id="checklist"></a>

## 확인 목록

- [ ] 설명에 장르, 목소리, 주요 악기, 분위기가 있고 서로 모순되지 않습니다.
- [ ] 가사가 태그로 구간별로 나뉘어 있고, 주요 구간에 짧은 편곡 메모가 있습니다.
- [ ] 반복되는 후렴을 매번 적었습니다.
- [ ] 원하는 길이에 맞게 가사가 충분하거나 `--duration`을 지정했습니다.
- [ ] 정확해야 하는 템포, 조성, 박자는 말이 아니라 값으로 지정했습니다.
- [ ] 설명과 가사가 합쳐서 4,096자 이내입니다.
- [ ] 거의 맞는 프롬프트라면 고쳐 쓰기 전에 여러 시드를 시도합니다.
