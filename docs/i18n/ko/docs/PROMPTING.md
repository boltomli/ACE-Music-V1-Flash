# ACE Music V1 Flash 프롬프트 작성법

곡의 소리를 담은 **설명**(캡션)을 쓰고, 필요하면 구간 태그가 있는 **가사**를 덧붙입니다. `acemusic examples`에서 원하는 곡과 가까운 예시를 찾아 바꿔 보세요. 내장 예시 200개(`acemusic/data/examples.json`)에는 30개 언어와 연주곡 40곡이 포함됩니다. [평가 결과](RESULTS.md)의 ACE Music SongBench에도 같은 프롬프트를 사용했습니다.

## 모델이 읽는 내용

언어 모델은 다음 형식으로 입력을 받습니다(`acemusic/lm/contract.py`). 가사는 각 행의 양쪽 공백을 제거합니다.

```text
# Caption
{your description}

# Lyric
{your lyrics, each line stripped of leading and trailing spaces}
```

먼저 템포, 조성, 박자, 길이, 언어, 설명을 다시 정리한 내용을 담아 **계획**을 만듭니다. 이 계획에 따라 필요하면 ABC 악보를 쓴 다음 음악을 생성합니다. `acemusic run`은 계획이 완성되는 대로 보여 줍니다. 나중에는 `acemusic show ID --json`으로 확인할 수 있습니다.

설명은 필수이며 가사와 합쳐 최대 **4,096자**입니다. 가사가 비어 있거나 `[Intro]`, `[Guitar Solo]` 같은 태그만 있으면 `[Instrumental]`로 처리해 노래가 없는 연주곡을 만듭니다.

## 곡 설명

듣는 사람이 어떤 소리를 들을지 문장이나 태그로 적습니다. 학습에 쓰인 설명도 이렇게 작성했습니다.

**문단 예시**

```text
Classic barroom country: bright lead, shuffling drums and upright-style bass walking on the 2 and 4.
Fiddle answers the vocal lines, steel guitar swells in the turnarounds. Male vocals, tight stacked
harmonies on the hook. Energy builds from toe-tap to full line-dance by the final chorus.
```

**태그 예시**

```text
Retrowave, punch drums, crunch guitars, female expressive vocal, background voices,
brass orchestra, saxophone solo, electric guitar solo, staccato strings
```

대체로 다음 순서로 효과가 큽니다.

1. **장르와 스타일**은 “honky tonk”, “synthwave”, “metalcore”, “bossa nova”처럼 구체적으로 적습니다. “ambient with chiptune undertones”처럼 조합해도 됩니다.
2. **목소리**의 음역과 창법을 “soft female vocal”, “male tenor, belted chorus”처럼 적습니다. 연주곡은 “instrumental”이라고 쓰고 가사를 비워 둡니다.
3. **악기**는 “fingerpicked acoustic guitar, upright bass, brushed drums”처럼 곡을 이끄는 악기를 적습니다. 우드나 구정 등도 이름으로 지정할 수 있습니다.
4. **분위기와 에너지**는 “warm”, “melancholic”처럼 쓰고 “builds to a powerful final chorus”로 변화도 설명할 수 있습니다.
5. **사운드**는 “lo-fi”, “wide, spacious mix”, “vinyl crackle”처럼 묘사합니다.
6. **템포**에 “96 BPM”을 적으면 계획을 세울 때 참고합니다. 정확히 고정하려면 [설정](#settings-that-override-the-text)을 사용하세요.

예시 설명은 약 30~600자이며 중앙값은 약 350자입니다. 구체적인 한두 문장이면 대개 충분합니다. 설명이 짧을수록 가사에 쓸 수 있는 글자 수가 늘어납니다. 가수 이름만 적기보다 소리의 특징을 담고, 서로 충돌하는 지시는 피하세요. 설명은 어느 언어로도 쓸 수 있습니다. 학습 예시가 많은 영어로 설명을 쓰고 노래할 언어로 가사를 쓰는 조합이 가장 안정적입니다.

## 가사

구간마다 대괄호로 태그를 붙이고 한 행에 한 구절씩 씁니다.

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

### 구간 태그

자주 쓰이는 태그는 `[Intro]`, `[Verse 1]`, `[Pre-Chorus]`, `[Chorus]`, `[Post-Chorus]`, `[Bridge]`, `[Breakdown]`, `[Instrumental Break]`, `[Guitar Solo]`, `[Interlude]`, `[Final Chorus]`, `[Outro]`입니다.

- `[Chorus - Full Band, Stacked Harmonies]`처럼 하이픈 뒤에 편곡 메모를 짧게 넣어 누가 노래할지, 드럼이 언제 들어올지 알려 줍니다.
- 가사가 없는 구간은 악기로 연주합니다. 기타 솔로를 넣을 위치에는 `[Guitar Solo - Twangy Telecaster Lick]`만 적습니다.
- 절은 `[Verse 1]`, `[Verse 2]`로 구분하고 후렴은 반복할 때마다 가사를 모두 씁니다.
- 연주곡도 태그를 나열해 순서를 정할 수 있습니다.

```text
[Intro - Talkbox Synth Lead over Filtered Beat]

[Groove A - Driving G-Funk Beat, Rolling Bass]

[Hook - Bright Synth Whistle Lead, Claps]

[Breakdown - Bass and Kick Only]

[Outro - Beat Drops Out, Synth Tail]
```

### 행과 길이

모델이 약 30개 언어 중 가사에 쓰인 언어를 감지해 계획에 반영합니다. 코러스와 애드리브는 `(oh yeah)`처럼 괄호로 감싸고, 발성은 `Na na na`처럼 소리 나는 대로 씁니다. 한 구간의 행 길이를 비슷하게 맞추면 지나치게 빠르게 부르는 것을 줄일 수 있습니다. 노래하지 않을 번호나 이모지, 태그 밖의 연출 지시는 뺍니다.

길이를 지정하지 않으면 가사 분량과 구간 수에 따라 최소 30초로 정합니다. `--duration`을 사용하면 시간에 맞게 가사를 쓰세요. 3분짜리 팝송은 보통 두 절, 프리코러스, 후렴 두세 번과 브리지로 구성됩니다. 가사가 길면 빨리 부르거나 일부를 생략하고 짧으면 간주가 길어집니다.

<a id="settings-that-override-the-text"></a>

## 설명보다 우선하는 설정

아래 값은 계획에 직접 반영됩니다. 웹 화면의 옵션에서도 설정할 수 있습니다. 전체 항목은 [API](API.md)를 참고하세요.

| 항목 | 명령줄 | HTTP API / 웹 화면 |
| --- | --- | --- |
| 길이 | `--duration 180` (초, 최대 600) | `duration`, `max_duration` |
| 템포 | | `bpm` |
| 조성 | | `keyscale`, 예 `"B♭ major"` / `"F# minor"` |
| 박자 | | `timesignature`, 한 마디의 박 수 (`3`, `4`, `6`) |
| 악보 먼저 생성 | `--abc` | `abc: true` |
| 악보 지정 | `--score song.abc` | `score` |
| 시드 | `--seed 42` | `seed` |

- 템포, 조성, 박자가 중요하면 값으로 지정합니다. 곡이 조금 일찍 끝날 수도 있으며 실제 길이는 결과에서 확인할 수 있습니다.
- `--abc`는 멜로디와 코드를 먼저 악보로 만듭니다. `.abc`, MIDI, MusicXML로 저장할 수 있습니다. 편집한 악보를 `--score`로 전달하면 같은 멜로디로 다른 스타일을 시도할 수 있습니다.
- 같은 프롬프트라도 시드를 바꾸면 다른 곡이 나옵니다. 같은 시드로 곡을 재현하려면 가중치, 백엔드, 정밀도, 동시 실행 수도 같아야 합니다.
- `sampling`은 계획, 악보, 음악 단계별로 설정합니다. 평가에 사용한 기본값에서 음악의 온도를 낮추면 반복이 늘고 높이면 변화와 실수가 늘어납니다.

## 커버와 다시 만들기

[커버](COVER.md)(`--cover song.mp3`)는 원곡의 악보를 통해 멜로디와 코드를 유지합니다. 새 스타일, 목소리, 악기를 설명하세요. 길이는 원곡을 따르며 가사를 생략하면 원곡의 가사를 씁니다.

`acemusic retake ID --at 30`은 처음 30초를 보존하고 이후만 새 시드로 다시 만듭니다.

## 확인 목록

- [ ] 장르, 목소리, 주요 악기, 분위기가 명확하고 서로 모순되지 않습니다.
- [ ] 구간 태그에 편곡 메모를 넣고 후렴을 매번 적었습니다.
- [ ] 가사 분량이 곡 길이에 맞고 필요한 템포, 조성, 박자를 지정했습니다.
- [ ] 설명과 가사가 합쳐서 4,096자 이내입니다.
- [ ] 원하는 결과에 가까우면 설명을 고치기 전에 여러 시드를 시험했습니다.
