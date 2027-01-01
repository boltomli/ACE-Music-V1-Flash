<a id="the-acemusic-command"></a>

# `acemusic` 명령

[English](../../../CLI.md) · [简体中文](../../zh/docs/CLI.md) · [日本語](../../ja/docs/CLI.md) · 한국어

`acemusic`은 터미널에서 곡을 만듭니다. 이 컴퓨터에서 모델을 메모리에 유지하는 서비스와 통신하며, 서비스가 실행 중이 아니면 자동으로 시작합니다. 같은 서비스가 [웹 페이지와 데스크톱 앱](APP.md), [HTTP API](API.md)에도 사용되므로 한 곳에서 만든 곡을 다른 곳에서도 볼 수 있습니다.

이 가이드는 작업별로 명령을 설명합니다. 모든 명령의 전체 옵션은 `--help` 출력을 바탕으로 [자동 생성된 참조 문서](../skills/acemusic/references/cli.md)에 정리되어 있습니다.

- [첫 곡을 만들기 전에](#before-the-first-song)
- [곡 만들기](#make-a-song)
- [가사, 길이, 시드](#lyrics-length-and-seed)
- [계획 편집](#edit-the-plan)
- [예시와 저장한 프롬프트](#examples-and-saved-prompts)
- [라이브러리](#the-library)
- [오디오 저장](#save-audio)
- [악보](#scores)
- [일시 중지, 재개, 중지, 다시 생성](#pause-continue-stop-regenerate)
- [커버](#covers)
- [스템](#stems)
- [시간이 표시된 가사](#timed-lyrics)
- [아트워크](#artwork)
- [뮤직비디오](#music-videos)
- [서비스](#the-service)
- [모델과 이 컴퓨터](#models-and-this-computer)
- [속도 측정](#measure-speed)
- [스크립트와 에이전트](#scripts-and-agents)
- [서비스 없이 실행](#without-the-service)
- [환경 변수](#environment-variables)
- [문제가 발생했을 때](#when-something-fails)

<a id="before-the-first-song"></a>

## 첫 곡을 만들기 전에

[INSTALL.md](INSTALL.md)의 한 줄 설치 명령은 프로그램 설치, Python 환경 준비, 모델 다운로드를 수행합니다. 직접 진행하려면 다음 세 명령을 실행합니다.

```sh
acemusic setup       # the Python environment; loads no model
acemusic download    # the model files this computer loads
acemusic run "Warm jazz piano" -o piano.flac
```

`acemusic --help`는 명령 목록을, `acemusic COMMAND --help`는 해당 명령의 옵션을 표시합니다. `acemusic --version`은 버전을 출력합니다.

<a id="make-a-song"></a>

## 곡 만들기

```sh
acemusic run "warm indie folk, fingerpicked guitar, soft female vocal" -o folk.flac
```

설명에는 원하는 곡의 스타일, 악기, 분위기, 보컬, 템포를 적습니다. 처음 `run`을 실행하면 서비스가 시작되고 모델이 로드될 때까지 기다립니다. 이후에는 바로 생성을 시작합니다.

생성 중에는 모델이 작성한 계획(설명, 템포, 조성, 박자, 길이, 언어), 계획된 길이 대비 생성된 길이(초)를 나타내는 진행률 표시줄, 각 단계의 소요 시간이 터미널에 표시됩니다. 곡이 완성되면 `-o`로 지정한 파일에 저장되고 명령이 경로를 출력합니다.

| 오디오 저장 위치 | 명령 |
| --- | --- |
| 파일 | `acemusic run "…" -o song.flac` |
| 다른 형식 | `-o song.mp3`, `-o song.wav`, `-o song.m4a`(AAC), `-o song.opus`, `-o song.ogg`(Vorbis) 또는 `--format mp3` |
| 파이프 또는 리디렉션 | `acemusic run "…" > song.flac` 또는 `-o -` |
| 현재 폴더 | 터미널에서 `-o` 없이 `run`을 실행하면 곡 제목을 이름으로 한 FLAC 파일로 저장합니다. |

모든 곡은 라이브러리에도 보관됩니다. 오디오는 곡이 완성되면 파일에 기록됩니다. 생성 중에 들으려면 웹 페이지를 열고(`acemusic ps`가 주소를 출력합니다) 재생 버튼을 누릅니다.

`run` 실행 중에 Ctrl-C를 누르면 해당 곡의 생성이 중지되고 서비스는 계속 실행됩니다. 그때까지 생성된 부분은 라이브러리에 남습니다.

<a id="lyrics-length-and-seed"></a>

## 가사, 길이, 시드

```sh
acemusic run "synth pop, bright female vocal, 118 BPM" \
  --lyrics-file lyrics.txt --duration 150 --seed 42 -o pop.flac
```

| 옵션 | 의미 |
| --- | --- |
| `--lyrics TEXT` | 명령줄에서 직접 지정하는 가사 |
| `--lyrics-file FILE` | UTF-8 파일에서 읽어 오는 가사입니다. `-`를 지정하면 표준 입력에서 읽으므로 `cat lyrics.txt \| acemusic run "…" --lyrics-file -`로 사용할 수 있습니다. |
| `--duration SECONDS` | 목표 길이이며 최대 600초입니다. 생략하면 모델이 결정합니다. 곡이 목표 길이보다 일찍 끝날 수 있으며, 결과에는 실제 길이가 표시됩니다. |
| `--seed N` | 샘플링 시드입니다. 모델, 백엔드, 정밀도, 동시 생성 수가 모두 같을 때만 같은 시드로 같은 곡을 만들 수 있습니다. |
| `--whole-song` | 토큰이 도착하는 대로 윈도우 단위로 렌더링하지 않고, 모든 음악 토큰이 생성된 뒤 오디오를 한 번에 렌더링합니다. |
| `--no-think` | ACE-Step 1.5: 언어 모델은 음악 토큰 없이 계획만 쓰고, DiT가 그 계획으로 곡 전체를 만듭니다 |
| `--concurrency N` | 1부터 4까지 지정합니다. 같은 동시 생성 수를 요청한 대기 중인 다른 곡들과 이 곡을 함께 생성할 수 있도록 합니다. N곡을 만드는 옵션은 아닙니다. |

가사에는 구간 태그를 별도 줄에 적습니다. 연주곡을 만들려면 가사를 생략합니다.

```text
[Verse]
Morning light on the kitchen floor
Coffee steam and an open door

[Chorus]
Stay a little longer
```

<a id="edit-the-plan"></a>

## 계획 편집

모델은 음악을 만들기 전에 계획을 씁니다. 계획에는 설명, 템포, 조성, 박자, 길이, 언어가 들어갑니다. 음악 토큰과 DiT가 계획을 따르므로, 프롬프트를 바꾸지 않고 계획만 편집해도 곡이 달라집니다.

```sh
acemusic plan "warm R&B, female vocal" --lyrics-file words.txt --seed 42 -o song.plan.yaml
# edit song.plan.yaml, then
acemusic run "warm R&B, female vocal" --lyrics-file words.txt --seed 42 --plan song.plan.yaml -o song.flac
```

| 옵션 | 의미 |
| --- | --- |
| `acemusic plan … -o FILE` | 계획만 씁니다. 한 줄에 하나씩 `field: value` 형식으로 씁니다. 오디오가 없는 라이브러리 항목이 하나 추가됩니다. `--score`나 `--cover`를 함께 쓰면 그 악보도 읽습니다. |
| `acemusic plan --from ID` | 이미 만든 곡의 계획을 씁니다. 아무것도 생성하지 않습니다. |
| `--plan FILE` | 파일에 있는 항목을 고정합니다. 모델이 고르게 하려면 그 줄을 지우세요. `#`로 시작하는 줄은 주석입니다. `--duration`을 함께 주면 파일의 값보다 우선합니다. |
| `--plan-caption TEXT`, `--plan-caption-file FILE` | 계획의 설명만 바꿉니다. 설명을 담고 있는 `--plan`과는 함께 쓸 수 없습니다. |
| `--plan-caption-prompt` | 계획 다음의 악보와 음악 단계에서도 `run`에 준 설명 대신 편집한 설명을 읽습니다. 기본값은 꺼짐입니다. |

항목은 `bpm`, `caption`, `duration`, `keyscale`(`B♭ minor`나 `F# major` 형식), `language`(`en` 같은 코드 하나), `timesignature`(`4` 같은 마디당 박 수)입니다. 설명이 너무 길면 DiT의 512토큰 텍스트 입력에서 템포, 조성, 길이가 잘릴 수 있으니 몇 문장으로 줄이세요.

<a id="examples-and-saved-prompts"></a>

## 예시와 저장한 프롬프트

프로그램에는 30개 언어의 보컬곡과 연주곡을 아우르는 예시 프롬프트 200개가 포함되어 있습니다. 서비스 없이도 사용할 수 있습니다.

```sh
acemusic examples                               # all of them
acemusic examples --language en --style jazz    # filter
acemusic run --example 009 -o duet.flac         # make that one
```

```text
ID    LANGUAGE   STYLE   DESCRIPTION
009   en         Jazz    Jazz with Rock Elements singing a Duet (male + female); …
```

`--language`에는 언어 코드 또는 `instrumental`을 지정합니다. `--style`은 스타일 이름의 일부로 검색합니다.

직접 작성한 설명과 가사를 프롬프트로 저장할 수 있습니다. 저장한 프롬프트는 웹 페이지에서도 함께 사용합니다.

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" --language instrumental --style jazz
acemusic examples --mine                        # saved prompts; their IDs begin with m
acemusic run --example m66160a -o evening.flac
acemusic prompt rm m66160a
```

프롬프트를 삭제해도 그 프롬프트로 만든 곡은 삭제되지 않습니다.

<a id="the-library"></a>

## 라이브러리

모든 곡은 설명, 가사, 계획, 시드, 악보와 함께 라이브러리에 보관됩니다.

```sh
acemusic list                 # the 20 newest songs
acemusic list --limit 0       # all of them
acemusic show 71e7e6b0        # one song's details
```

```text
ID         TITLE           LENGTH   STATUS     MODIFIED
71e7e6b0   Evening piano   0:30     complete   2026-12-02 18:56
```

곡은 ID, `list`에 표시되는 ID의 앞부분, 또는 정확한 제목으로 지정합니다. 제목은 중복될 수 있으므로 스크립트에서는 ID를 사용해야 합니다.

| 명령 | 기능 |
| --- | --- |
| `acemusic show SONG` | 제목, 상태, 계획, 설명, 가사 표시 |
| `acemusic show SONG --lyrics` | 가사만 표시합니다. `--caption`은 설명만, `--score`는 악보만 표시합니다. |
| `acemusic edit SONG --title "New title"` | 곡 제목 변경 |
| `acemusic upload FILE` | 오디오 파일을 라이브러리에 추가합니다. 제목, 설명, 가사는 파일의 태그에서 가져옵니다. 최대 300 MB까지 지원합니다. |
| `acemusic edit SONG --description "…" --lyrics-file lyrics.txt` | 업로드한 곡의 설명과 가사 변경 |

<a id="save-audio"></a>

## 오디오 저장

```sh
acemusic export 71e7e6b0 -o song.mp3
acemusic export 71e7e6b0 --format wav > song.wav
```

`export`는 라이브러리의 곡을 FLAC, MP3, WAV, AAC(`.m4a`), Opus 또는 Ogg Vorbis(`.ogg`)로 저장합니다. 오디오는 48 kHz 스테레오이며 라우드니스는 −16 LUFS로 맞춥니다. `--format`을 지정하지 않으면 파일 확장자에 따라 형식이 결정됩니다. AAC에는 FFmpeg가 필요하지만 Mac에서는 없어도 됩니다. 생성이 중지된 곡도 내보낼 수 있으며, 그때까지 생성된 부분이 파일에 저장됩니다.

<a id="scores"></a>

## 악보

`--abc`를 사용하면 모델이 음악을 생성하기 전에 [ABC 표기법](https://abcnotation.com/)으로 악보를 작성하고, 그 악보를 따라 음악을 만듭니다.

```sh
acemusic run "acoustic guitar ballad" --abc -o song.flac     # writes song.flac and song.abc
acemusic score 71e7e6b0                                      # print a saved song's score
acemusic score 71e7e6b0 -o song.mid                          # save it as MIDI
```

| `run`, `resume`, `retake`, `export`에서 사용하는 옵션 | 의미 |
| --- | --- |
| `--score-format abc\|midi\|musicxml` | 오디오와 함께 저장할 악보의 형식입니다. 기본값은 ABC입니다. |
| `--score-output FILE` | 악보 저장 위치입니다. 확장자(`.abc`, `.mid`, `.midi`, `.xml`, `.musicxml`)에 따라 형식이 결정됩니다. |

악보가 없는 곡에는 악보 파일이 저장되지 않습니다. 이런 곡에 `acemusic score SONG`을 실행하면 채보하며, 이때 [SheetSage2](COVER.md)가 필요합니다.

ABC에는 별도 도구가 필요하지 않습니다. MIDI에는 `abc2midi`, MusicXML에는 `abc2xml`을 사용합니다. 직접 설치해야 하며, `PATH`에 없으면 `ACEMUSIC_ABC2MIDI`와 `ACEMUSIC_ABC2XML`로 경로를 지정합니다. 자세한 내용은 [악보 내보내기](../skills/acemusic/references/workflows.md#score-exports)를 참조합니다.

이미 가지고 있는 악보를 따라 곡을 만들려면 파일과 길이를 지정합니다.

```sh
acemusic run "string quartet, warm hall" --score melody.abc --duration 120 -o quartet.flac
```

<a id="pause-continue-stop-regenerate"></a>

## 일시 중지, 재개, 중지, 다시 생성

`run`은 곡이 완성될 때까지 터미널을 점유합니다. 다음 명령은 다른 터미널이나 스크립트에서 실행합니다.

```sh
acemusic ps                         # what is being generated
acemusic pause 71e7e6b0             # pause it; the waiting run exits with status 1
acemusic resume 71e7e6b0 -o song.flac
acemusic stop 71e7e6b0              # end it and keep what was generated
```

곡을 지정하지 않으면 `pause`, `stop`, `resume`은 현재 생성 중인 곡에 적용됩니다. `pause`와 `stop`은 모델을 로드된 상태로 유지하며, 서비스가 실행 중이 아니면 시작하지 않습니다. `stop`은 곡 생성을 끝냅니다. 서비스를 종료하려면 `acemusic service stop`을 사용합니다.

`retake`는 곡의 앞부분을 유지하고 나머지를 다시 생성해 새 곡으로 만듭니다. 원본은 그대로 남습니다.

```sh
acemusic retake 71e7e6b0 --at 30 --seed 43 -o variation.flac
```

자르는 위치는 음악 토큰 하나의 길이인 80 ms 단위로 내림 처리합니다. 따라서 `--at 5`를 지정하면 4.96초 지점에서 자릅니다.

`retake --lyrics-file`과 `--description`으로 다시 만드는 부분의 텍스트를 바꿀 수 있습니다.

`replace`는 완성된 곡의 한 구간만 다시 만들고 나머지는 유지합니다. 결과는 새 곡입니다.

```sh
acemusic replace 71e7e6b0 --from 28.5 --to 33 --lyrics-file changed.txt -o new-line.flac
acemusic replace 71e7e6b0 --from 46 --to 46 --length 8 -o with-a-break.flac
acemusic replace 71e7e6b0 --from 30 --to 46 --length 0 -o shorter.flac
```

첫 번째 명령은 4.5초를 바꾸고, 두 번째는 8초를 삽입하고, 세 번째는 16초를 잘라냅니다. 참고 사항은 다음과 같습니다.

- 가사를 바꾸려면 해당 줄만 바꾼 곡 전체의 가사를 넘기고, 그 줄이 시작하는 곳에서 구간을 시작하세요. 간주에서 시작하는 구간은 노래 없이 남을 수 있습니다.
- 시간은 80ms 단위로 반올림합니다. 이음매 옆은 최대 0.64초를 다시 렌더링해 자연스럽게 잇습니다. 나머지 오디오는 원본과 샘플 단위로 같습니다.
- 구간 뒤가 어느 줄에서 시작하는지 알면 모델은 뒤에 오는 음악과 가사도 읽습니다. 기본값은 바꾼 가사의 다음 줄입니다. 다만 절의 첫 줄부터 바꾸면 꺼집니다. 뒤를 먼저 읽으면 새 가사가 빠지는 일이 많기 때문입니다. `--next-line`은 가사의 줄 번호로 다른 줄을 지정하고, 0은 이 기능을 끕니다. 줄이 없으면 새 부분이 뒤 가사까지 부를 수 있으며 업로드한 곡에서 특히 그렇습니다.
- 구간은 0초에서 시작할 수 없습니다. 모델이 이어 쓸 음악이 필요하기 때문입니다. 시작 부분은 잘라내기만 할 수 있습니다.
- 가사나 설명을 바꾸면 이전 내용이 담긴 악보는 새 곡에 남지 않습니다.
- PyTorch 또는 MLX 오디오 백엔드가 필요합니다. 업로드한 곡은 먼저 [인코딩](COVER.md)해야 합니다.

`rerender`는 같은 음악 토큰으로 오디오 전체를 다시 만듭니다. `--strength`가 1보다 작으면 곡 자체의 잠재 표현에서 시작하므로 값이 작을수록 원본에 가깝습니다.

```sh
acemusic rerender 71e7e6b0 --strength 0.3 -o close.flac
```

RTX 3090에서 모델을 불러온 상태로 90초 곡의 15초를 바꾸는 데 5.2초가 걸렸습니다.

<a id="covers"></a>

## 커버

커버는 곡의 멜로디와 코드를 유지하면서 입력한 설명에 따라 새로운 편곡을 만듭니다. 멜로디는 곡의 악보에서 가져오며, 업로드한 곡은 SheetSage2가 먼저 채보합니다.

```sh
acemusic sheetsage2                                   # is SheetSage2 set up?
acemusic sheetsage2 /path/to/sheetsage2-folder        # check a folder and remember it
acemusic run "jazz trio, brushed drums, gentle vocal" --cover original.flac -o cover.flac
acemusic run "8-bit chiptune" --cover 71e7e6b0 -o chip.flac
```

`--cover`에는 오디오 파일이나 라이브러리의 곡을 지정합니다. 커버의 길이는 원곡과 같으며, 가사를 따로 지정하지 않으면 원곡의 가사를 사용합니다. SheetSage2 설정 방법은 [COVER.md](COVER.md)에 설명되어 있습니다.

<a id="remixes"></a>

## 리믹스

`remix`는 곡을 다른 스타일로 다시 만듭니다. 가사와 악보(멜로디와 코드)를 유지하고 나머지는 설명에 따라 새로 만듭니다.

```sh
acemusic remix 71e7e6b0 "Liquid drum and bass, chopped breakbeats, deep reese bass, no guitars" --bpm 174 -o dnb.flac
acemusic remix 71e7e6b0 "Deep house, warm pads, four on the floor kick" --bpm 124 --melody-only -o house.flac
```

- `--bpm`으로 새 템포를 정합니다. 멜로디는 원래와 가장 가까운 빠르기를 유지합니다. 74 BPM 곡을 174 BPM drum and bass로 바꾸면 멜로디는 두 배 넘게 빨라지지 않고 87로 불립니다. 길이는 템포에 따라 바뀝니다.
- `--speed`는 원곡에 대한 빠르기 배율입니다(0.5~2). `--bpm`과 함께 쓸 수 없습니다. `--speed 1.2`는 20% 빠릅니다.
- `--melody-only`는 코드를 빼고 모델이 고르게 합니다. 원곡에서 더 멀어집니다.
- `--instrumental`은 노래 없는 버전을 만듭니다. 노래 멜로디는 악기가 연주합니다.
- 설명은 그대로 사용됩니다. 드럼, 베이스, 주요 악기와 없애고 싶은 것을 적으세요. 스타일이 얼마나 잘 나오는지는 모델이 그 스타일을 얼마나 아는지에 달려 있습니다.
- `--lyrics-file`로 다른 가사를 넘길 수 있습니다. 업로드한 곡에는 처음에 가사가 없습니다. 여기나 `acemusic edit`로 추가하지 않으면 리믹스는 가사 없이 만들어집니다.
- 악보가 없는 곡은 커버처럼 SheetSage2가 필요합니다. 리믹스에는 Flash가 필요합니다.

RTX 3090에서 모델을 불러온 상태로 60초 곡을 리믹스하는 데 14~22초가 걸렸습니다.

스타일은 그대로 두고 소리만 바꾸려면 `rerender --strength`를 사용하세요.

<a id="voice-and-style-references"></a>

## 목소리와 스타일 참조

새 곡에 한 곡의 가수와 다른 곡의 스타일을 사용할 수 있습니다. 둘 다 라이브러리의 곡이나 오디오 파일을 받으며, Flash, PyTorch 또는 MLX 오디오 백엔드, [오디오 인코더](COVER.md)가 필요합니다.

```sh
acemusic run "Synthwave, gated drums, clear male vocal" --lyrics-file words.txt --voice 71e7e6b0 -o same-singer.flac
acemusic run "Mid-tempo indie pop" --lyrics-file words.txt --style mix.flac --style-as both -o same-style.flac
acemusic remix 71e7e6b0 "Synthwave, retro analog synths" --style 0c425714 -o styled.flac
acemusic reference 71e7e6b0 --as voice --start 48           # choose another passage
```

`--voice`는 곡의 보컬에서 최대 20초를 사용합니다. 언어 모델과 DiT가 그 클립에서 이어서 만들기 때문에 새 곡은 비슷한 목소리로 불립니다. 클립 자체는 곡이 시작되기 전에 잘려 나갑니다. 음성 변환은 사용하지 않습니다.

- 먼저 audio.cpp 모델로 보컬을 분리하고 audio.cpp 인식 모델로 가사를 읽습니다. 결과는 저장되므로 곡마다 한 번만 합니다. 인식 모델이 없으면 `acemusic reference SONG --as voice --lyrics "..."`로 그 부분의 가사를 주세요.
- 가사는 클립과 일치해야 합니다. 다르면 모델이 새 가사 대신 클립의 가사를 부릅니다.
- 새 곡에는 가사가 필요합니다. 주어진 악보를 따를 수 없으므로 `--voice`는 `--score`나 `--cover`와 함께 쓸 수 없고, 완성된 곡에는 악보가 없습니다.
- 결과는 복제가 아니라 닮은 목소리이며 시드에 따라 달라집니다. 목소리나 가사가 맞지 않으면 다른 시드를 시도하세요.

`--style`은 전체 믹스에서 가장 큰 20초를 사용합니다. `--style-as`는 언어 모델에 주는 방식입니다. `slot`은 프롬프트의 참조 슬롯(기본값), `turn`은 이전 채팅 턴, `both`는 둘 다입니다. `both`를 쓰면 새 가사가 빠지는 일이 더 잦습니다. 설명도 계속 적용되므로 같은 스타일을 적으세요.

`acemusic reference`는 곡을 만들지 않고 클립만 준비합니다. `--start`로 시작 위치를 고릅니다. 참조를 쓰는 곡은 전체를 한 번에 렌더링하므로 만드는 동안 재생되지 않습니다.

<a id="stems"></a>

## 스템

`separate`는 audio.cpp 분리 모델로 라이브러리의 곡을 스템으로 나누고 곡과 함께 보관합니다. 모델 목록과 설치 방법은 [스템 분리](AUDIOCPP.md#stem-separation)에 있습니다.

```sh
acemusic separate 71e7e6b0 --list                     # installed separation models and their licenses
acemusic separate 71e7e6b0 -o stems/                  # separate, then save stems/<song>-vocals.flac and the rest
acemusic separate 71e7e6b0 --model bs-roformer-sw --again
```

설치된 모델이 하나뿐이면 `--model`은 필요 없습니다. 이전에 분리한 곡은 스템을 바로 반환합니다. `--again`을 붙이거나 다른 `--model`을 지정하면 다시 분리합니다. `--cancel`은 실행 중인 분리를 중지하며 이전 스템은 남습니다. `--json`은 스템, 구간, 소요 시간을 출력합니다. 페이지의 [스튜디오](APP.md#the-studio)에서도 같은 스템을 열 수 있습니다.

<a id="timed-lyrics"></a>

## 시간이 표시된 가사

`lyrics`는 라이브러리 곡의 가사에 부르는 시간을 넣어 LRC 파일로 씁니다. Qwen3-ASR 같은 [가사 인식 모델](AUDIOCPP.md)이 필요합니다.

```sh
acemusic lyrics 71e7e6b0                              # print the lines with their times
acemusic lyrics 71e7e6b0 -o song.lrc                  # save them
acemusic lyrics 71e7e6b0 --language Japanese --again  # listen again, in a given language
```

모델은 곡을 한 번만 들으며, 스템이 있으면 보컬만 듣습니다. 그다음부터는 시간이 바로 나옵니다. 시간이 들어간 줄의 수와 그중 추정한 줄의 수를 알려 줍니다. `--json`은 각 줄과 초 단위 `start`, `end`를 출력합니다. 페이지에서 쓰는 방법은 [노래에 맞춘 가사](APP.md#lyrics-in-time-with-the-song)에 있습니다.

<a id="artwork"></a>

## 아트워크

`picture`는 이 컴퓨터의 이미지 모델로 라이브러리 곡의 아트워크를 그리고 곡과 함께 보관합니다. 모델과 요구 사항은 [아트워크](APP.md#artwork)를 참고하세요.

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

`--style`과 `--scene`을 생략하면 곡에 맞춰 고릅니다. `--shape wide`와 `--shape tall`은 뮤직비디오용 그림을 그립니다. `--video`는 대신 영상 모델로 [영상 클립](APP.md#video-clips-made-by-a-model)을 만들며, 따로 지정하지 않으면 가로형입니다. `--from NAME`은 노래의 그림을 움직이게 합니다. `--model`로 `seedance-26-flash` 같은 [온라인 모델](APP.md#video-models-of-an-online-service)을 지정하면 이를 만들 수 있으며, 제공업체의 키를 **설정** › **제공업체**에 입력하거나 서비스가 시작되는 곳에 설정하면 계정에 요금이 청구됩니다. `--seconds`는 클립의 길이를, `--last NAME`은 클립이 끝나는 그림을 정합니다. `--scene`만 있고 `--style`이 없는 클립은 사용자의 문장만으로 만들어집니다. 곡을 만드는 동안에는 기다립니다. `--cancel`은 그리기를 멈춥니다. `--json`은 그림마다 장면, 시드, 파일을 출력합니다.

<a id="music-videos"></a>

## 뮤직비디오

`video`는 완성된 곡의 소리를 바탕으로 그림을 그려 페이지에서처럼 뮤직비디오를 만듭니다. [뮤직비디오](APP.md#music-videos)에서 테마를 설명합니다.

```sh
acemusic video --list                                  # the themes
acemusic video 71e7e6b0 -o song.mp4                    # the whole song, 1080p
acemusic video 71e7e6b0 --themes aurora,rhythm --ratio 9:16 --length 30
acemusic video 71e7e6b0 --clips                        # filled with the song's video clips
```

`--themes`가 없으면 페이지에서 편집한 내용을 사용하거나 테마를 직접 고릅니다. Chrome, Edge, Chromium, Brave는 창 없이 동영상을 그립니다. 이 중 설치된 것이 없으면 평소 사용하는 브라우저가 열리며, 동영상이 완성될 때까지 열어 두어야 합니다.

<a id="the-service"></a>

## 서비스

하나의 서비스가 명령, 웹 페이지, 데스크톱 앱에서 사용할 모델을 메모리에 유지합니다. 서비스가 필요한 명령을 실행하면 백그라운드에서 서비스가 시작됩니다.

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

`ps`는 상태만 확인하며 서비스를 시작하지 않습니다. `STATE`는 모델을 로드하는 동안 `warming`이며, 준비되면 `ready`, 실패하면 `failed`입니다.

서비스를 중지하는 방법은 네 가지이며, 모두 모델이 사용하는 메모리를 해제합니다.

| 실행 위치 | 방법 |
| --- | --- |
| 터미널 | `acemusic service stop` |
| `acemusic serve`를 실행 중인 터미널 | Ctrl-C |
| 웹 페이지 | **설정**을 연 다음 **서비스 중지** 선택 |
| 데스크톱 앱 | 메뉴 막대나 트레이 아이콘의 메뉴, 또는 데스크톱 펫의 오른쪽 클릭 메뉴에서 **완전히 종료** 선택 |

프로세스 강제 종료나 컴퓨터 종료 등 외부 요인으로 서비스가 종료되면 모델 프로세스도 함께 종료됩니다.

서비스는 이 컴퓨터의 `http://127.0.0.1:23765`에서만 연결을 받습니다. 다른 프로그램이 이 포트를 사용 중이면 23784까지의 범위에서 다음으로 사용 가능한 포트를 선택하며, 명령은 해당 포트를 자동으로 찾습니다. `--port`로 포트를 지정한 경우 이후 명령에는 `ACEMUSIC_HOST`가 필요합니다.

```sh
acemusic service start --port 8776
ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic ps
```

`service start`와 `serve`에는 모델과 실행 방식을 선택하는 옵션이 있습니다. `--models DIR`, `--out DIR`(곡을 보관할 위치), `--backend`, `--lm-backend`, `--bits`, `--precision`, `--staged` 등이 있습니다. 이 옵션은 해당 실행에만 적용되며 저장되지 않습니다. 이미 실행 중인 서비스는 시작할 때 지정한 옵션을 유지하므로, 변경하려면 먼저 서비스를 중지해야 합니다. [서비스 가이드](../skills/acemusic/references/service.md)는 각 옵션과 백엔드, 서비스가 기록하는 파일을 설명합니다.

백그라운드에서 시작한 서비스는 `~/.config/acemusic/service.log`에 로그를 기록합니다.

<a id="models-and-this-computer"></a>

## 모델과 이 컴퓨터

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

| `download`에서 사용하는 옵션 | 의미 |
| --- | --- |
| `--models DIR` | 다운로드할 폴더입니다. 모델 폴더로 설정이 저장됩니다. |
| `--source huggingface\|modelscope\|auto` | 다운로드 소스입니다. `auto`는 Hugging Face를 우선하고 [가장 잘 응답하는 소스](INSTALL.md#download-sources)를 사용합니다. |
| `--precision bf16\|int8\|int4\|fp8\|mxfp8` | 이 GPU에 맞춰 선택된 값과 다른 언어 모델 정밀도를 지정합니다. |
| `--model flash\|ace-step-1.5\|yue2\|ace-step-1.0` | 다운로드할 음악 모델입니다. 지정하지 않으면 `flash`입니다. |
| `--sheetsage2` | [커버](COVER.md)용 SheetSage2와 MERT도 다운로드합니다(비상업적 라이선스). |
| `--dry-run` | 다운로드할 항목을 표시하고 종료합니다. |

다운로드가 중단되면 명령을 다시 실행할 때 중단된 지점부터 이어서 받습니다.

`acemusic setup`은 모델 실행에 필요한 Python 환경을 준비합니다. `--with-drafter`를 추가하면 NVIDIA GPU에서 언어 모델의 속도를 높이는 드래프트 모델도 준비합니다. 환경을 직접 관리하는 개발자는 `ACEMUSIC_PYTHON`에 해당 환경의 인터프리터를 지정합니다.

`acemusic update`는 새 릴리스가 게시되었는지 GitHub에 묻고 설치 방법을 출력합니다. 직접 설치하지는 않습니다.

<a id="songs-made-online"></a>

### 온라인에서 노래 만들기

```sh
export ACE_API_KEY=…
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
acemusic run "Upbeat synth pop, bright female vocal, 120 BPM" --lyrics-file words.txt -o song.flac
```

노래는 [ACE Music API](APP.md#songs-made-online)가 만들고 곡마다 키에 청구됩니다. 내려받을 것은 없습니다. `--api-model`은 `acemusic1.0`(기본값) 또는 `acemusic1.1-preview`이며, `--score`와 `--cover`는 후자만 지원합니다. **설정** › **제공업체**에 입력한 키가 `ACE_API_KEY`보다 우선합니다. `--duration`은 30~360초입니다. 템포, 조성, 박자는 설명에 적으세요. `pause`와 `resume`은 노래를 두 번 주문하지 않습니다. `stop`으로 멈춘 노래도 청구됩니다.

<a id="measure-speed"></a>

## 속도 측정

```sh
acemusic profile              # four fixed songs on this computer; asks before it starts
acemusic profile --yes -o report.md
acemusic profile --full       # also compare precisions, streaming and concurrency
acemusic profile --list       # saved reports
acemusic profile --show latest
```

보고서에는 곡별로 각 단계의 소요 시간, 언어 모델의 초당 토큰 수, 실시간 계수, 최대 메모리 사용량이 표시됩니다. 보고서를 읽는 방법은 [PROFILE.md](PROFILE.md)에 설명되어 있습니다.

<a id="scripts-and-agents"></a>

## 스크립트와 에이전트

모든 클라이언트 명령은 `--json`을 지원합니다. 이 옵션을 사용하면 표준 출력에 JSON 결과 하나를 출력하고, 진행 상황과 오류는 표준 오류로 출력합니다. `--quiet`는 진행 상황을 숨깁니다.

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

`id`를 보관해 두었다가 이후 명령에서 사용합니다. JSON을 읽을 때는 `-o`로 오디오를 파일에 저장해 두 출력이 표준 출력에 섞이지 않도록 합니다.

| 종료 코드 | 의미 |
| --- | --- |
| 0 | 명령 실행 성공 |
| 1 | 실행에 실패했거나, 완료를 기다리던 곡이 일시 중지 또는 중지됨 |
| 2 | 잘못된 인수 |
| 130 | Ctrl-C로 중단됨 |

출력 규약 전체는 [CLI 작업 흐름](../skills/acemusic/references/workflows.md)에 설명되어 있습니다. 저장소에는 코딩 에이전트가 이 명령들을 익힐 수 있는 [에이전트 스킬](../skills/acemusic/guide.md)도 포함되어 있습니다.

**설정** › **AI 어시스턴트**에서 한 번의 클릭으로 ChatGPT, Claude, Cursor, Gemini CLI에 이 스킬을 제공합니다. `acemusic mcp`는 같은 명령을 MCP를 지원하는 어시스턴트에 도구로 제공합니다.

<a id="without-the-service"></a>

## 서비스 없이 실행

`python -m acemusic.generate`는 서비스 없이 하나의 프로세스에서 한 곡을 만듭니다. 개발용 실행 방식으로, 해당 곡을 위해 모델을 로드하고, 생성이 끝나면 모델을 메모리에서 해제합니다. `acemusic serve`의 백엔드 옵션을 사용할 수 있습니다.

| 옵션 | 의미 |
| --- | --- |
| `--bits 4\|8\|16` | 언어 모델 정밀도 |
| `--backend`, `--lm-backend` | 백엔드 직접 선택 |
| `--staged` | 언어 모델의 실행을 모두 마친 뒤 오디오 모델을 시작합니다. |
| `--quiet` | 모델 프로세스의 로그를 터미널에 함께 출력하지 않고 곡의 `logs/` 폴더에만 보관합니다. |

<a id="environment-variables"></a>

## 환경 변수

| 변수 | 의미 |
| --- | --- |
| `ACEMUSIC_HOST` | 명령이 통신할 서비스의 주소입니다. 예: `http://127.0.0.1:8776` |
| `ACEMUSIC_PYTHON` | 직접 관리하는 모델 환경의 Python 인터프리터입니다. 관리형 환경을 건너뜁니다. |
| `ACEMUSIC_RUNTIME_DIR` | 관리형 Python 환경의 위치 |
| `ACEMUSIC_UV` | `setup`에서 사용할 `uv` 프로그램 |
| `ACEMUSIC_MODEL_REPOSITORY` | `download`에서 사용할 다른 모델 저장소 |
| `ACE_API_KEY` | [온라인 생성](APP.md#songs-made-online)용 키. 설정에 입력한 키가 없을 때 쓰이며 서비스가 시작될 때 읽습니다 |
| `HF_TOKEN`, `HF_ENDPOINT`, `MODELSCOPE_API_TOKEN`, `MODELSCOPE_DOMAIN` | 두 모델 허브의 액세스 토큰과 미러 |
| `ACEMUSIC_ABC2MIDI`, `ACEMUSIC_ABC2XML` | 악보 변환 도구 |
| `ACEMUSIC_AUDIOCPP_SERVER` | 직접 준비한 [audio.cpp](AUDIOCPP.md) 서버 프로그램의 절대 경로입니다. 설치된 버전 대신 사용합니다. |
| `ACEMUSIC_SD_CLI` | [아트워크](SDCPP.md)에 쓸 직접 준비한 `sd-cli` 프로그램의 경로입니다. 설치된 버전 대신 사용합니다. |
| `ACEMUSIC_PI` | [온라인 언어 모델](APP.md#online-language-models)에 쓸 직접 준비한 [pi](https://github.com/earendil-works/pi) 프로그램의 경로입니다. 설치된 버전 대신 사용합니다. |
| `ACEMUSIC_ALLOWED_HOSTS` | 리버스 프록시를 위해 서비스가 추가로 응답할 호스트 이름을 쉼표로 구분해 적습니다. 서비스를 시작할 때 읽습니다. |
| `ACEMUSIC_AUDIO_IPC` | `file`로 설정하면 모델 프로세스 사이에서 공유 메모리 대신 파일로 오디오를 전달합니다. 공유 메모리에 문제가 있는 컴퓨터에서 사용합니다. |
| `ACEMUSIC_LOG_LEVEL` | 모델 프로세스의 로그 수준: `DEBUG`, `INFO`(기본값), `WARNING`, `ERROR` |
| `ACEMUSIC_UPDATE_URL` | 미러나 테스트에 쓸 다른 업데이트 매니페스트의 주소 |
| `ACEMUSIC_INSTALL_DIR`, `ACEMUSIC_RELEASE_BASE_URL` | [설치 스크립트](INSTALL.md)용입니다. 설치할 폴더와 릴리스 파일을 다운로드할 주소입니다. |
| `ACEMUSIC_LOW_VRAM`, `ACEMUSIC_SPLIT_VOCAB`, `ACEMUSIC_DECODER_HALF`, `ACEMUSIC_AUDIO_VRAM_GIB`, `ACEMUSIC_AUTO_CONFIG` | NVIDIA 런타임의 메모리 관련 스위치입니다. [서비스 가이드](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu)를 참조합니다. |
| `NO_COLOR` | 값을 지정하면 어떤 값이든 색상 표시가 꺼집니다. |

설정은 `~/.config/acemusic/settings.json`에 저장됩니다. `XDG_CONFIG_HOME`이 설정되어 있으면 그 아래에 저장됩니다.

<a id="when-something-fails"></a>

## 문제가 발생했을 때

| 증상 | 해결 방법 |
| --- | --- |
| `acemusic: command not found` | 설치 디렉터리(기본값: `~/.local/bin`)가 `PATH`에 없습니다. 추가하거나 프로그램의 전체 경로로 실행합니다. |
| `ps`가 서비스가 실행 중이 아니라고 표시함 | 첫 곡을 만들기 전이라면 정상입니다. `acemusic service start`로 시작합니다. |
| 상태가 계속 `warming`임 | 모델을 로드하는 중입니다. 진행이 멈췄다면 `~/.config/acemusic/service.log`를 확인합니다. |
| 상태가 `failed`임 | `acemusic ps --json`의 `failure`에 원인이 나옵니다. 메모리를 덜 쓰는 설정은 이미 시도했습니다. 원인을 해결한 뒤 다시 시작합니다. 자세한 내용은 `service.log`와 곡 폴더의 `logs/`에 있는 로그에 있습니다. |
| 모델을 찾을 수 없음 | `acemusic download`를 실행하거나, 이미 모델이 있는 폴더를 `acemusic service start --models DIR`로 지정합니다. |
| 메모리 부족으로 프로세스가 종료됨 | 모델을 메모리에 유지하는 다른 서비스를 중지하거나, 더 낮은 정밀도를 선택하거나, `--staged`로 시작합니다. |
| `score` 또는 `--cover`에서 SheetSage2를 요구함 | [COVER.md](COVER.md)의 안내대로 설정하고 `acemusic sheetsage2`로 확인합니다. |
