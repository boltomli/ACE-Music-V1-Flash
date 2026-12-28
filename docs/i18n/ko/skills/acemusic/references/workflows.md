<a id="cli-workflows-and-output-contracts"></a>

# CLI 작업 흐름과 출력 규약

[English](../../../../../../skills/acemusic/references/workflows.md) · [简体中文](../../../../zh/skills/acemusic/references/workflows.md) · [日本語](../../../../ja/skills/acemusic/references/workflows.md) · 한국어

에이전트 작업 흐름에서는 `-o`와 `--json`을 명시적으로 지정하고, 반환된 곡 ID를 보관하며, 진단 메시지는 stderr로 보냅니다. 아래 명령은 현재 동작을 설명합니다.

<a id="generate-and-inspect"></a>

## 생성 및 확인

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

`run`, `resume`, `retake`는 완성된 곡의 메타데이터를 반환합니다. 여기에는 `id`, `title`, `seconds`, `file`, `format`, `plan`, `seed`가 포함됩니다. 모델이 요청한 길이에 도달하기 전에 생성을 끝낼 수 있으므로 실제 길이인 `seconds`를 사용합니다. ID의 앞 8자만으로 곡을 고유하게 식별할 수 있으면 해당 접두사로도 지정할 수 있습니다. 명령이 성공하기 전에는 저장 경로를 완성된 곡의 경로로 안내하지 않습니다.

| 출력 모드 | stdout | stderr |
| --- | --- | --- |
| `run ... -o song.flac --json` | JSON 결과 1개 | 진행 상황 또는 오류 |
| `run ... -o song.flac --json --quiet` | JSON 결과 1개 | 오류만 표시, 진행 상황은 표시하지 않음 |
| `export ID --format flac > song.flac` | 바이너리 오디오 | 진단 메시지 |
| `show ID --lyrics` / `--score` | 텍스트 | 진단 메시지 |

한 명령에서 바이너리 stdout과 JSON을 섞지 않습니다. JSON을 처리할 때는 `-o`로 오디오를 저장합니다. `serve`는 포그라운드에서 계속 실행되는 프로세스이며, `--json` 결과에 대한 출력 규약은 없습니다.

<a id="interactive-progress-and-listening"></a>

## 터미널 진행 상황과 생성 중 듣기

대화형 터미널에서 `run`, `resume`, `retake`는 계획을 항목별로 이름과 함께 표시합니다. 항목은 전체 설명(터미널 너비에 맞춰 줄 바꿈), 템포, 조성, 박자, 길이, 언어입니다. 계획이 준비되면 진행 막대에 계획된 오디오 길이 대비 생성된 길이가 초 단위로 표시됩니다. 예를 들면 `41.0 / 149.0 s 28%`입니다. 새 오디오가 도착할 때마다 막대가 갱신됩니다. 계획이 준비되기 전에는 CLI에 대기 또는 계획 수립 단계가 표시됩니다. 대기 경과 시간은 계속 표시됩니다. 곡이 계획된 길이보다 짧게 완성될 수 있으며, 이때도 막대는 실제 비율을 유지합니다. 전체 계획은 `acemusic show SONG_ID --json`으로도 확인할 수 있습니다.

실시간 패널에는 실행기에서 측정한 다음 값도 표시됩니다.

- 계획, 악보, 음악: 단계별 실측 시간, 새로 생성된 토큰 수, 평균 tok/s입니다. 토큰 수에는 채택된 출력 ID가 포함되며 프롬프트 토큰, 유지된 접두사, 드래프트 모델이 제안한 후보는 제외됩니다. 측정 시간에는 프리필과 해당 샘플링 실행 안에서 발생한 모든 대기가 포함됩니다. 여러 곡이 하나의 배치에서 동시에 처리되는 경우에도 곡별 실제 경과 시간을 기준으로 속도를 계산합니다.
- DiT 및 디코더: 총 실측 시간, 완료된 윈도우당 평균 소요 시간(초), 윈도우 수입니다. 디코더의 첫 오디오 조각을 만드는 데 걸린 시간은 이미 첫 번째 윈도우 시간에 포함되어 있습니다. 현재 처리 중인 부분 윈도우는 완료 이벤트가 도착한 뒤 집계에 포함됩니다.
- 색상 시간 막대는 웹 페이지와 동일하게 `elapsed - seconds`부터 `elapsed`까지의 구간을 표시합니다. 계획/악보/음악은 하나의 엔진 시간축에서 각각 별도의 행에 표시됩니다. 첫 오디오의 타임스탬프는 `first_pcm`에서 가져옵니다. CLI의 경과 시간은 이 명령이 기다린 시간을 측정하므로 재개 시에는 다를 수 있습니다.

이전 버전으로 실행 중인 워커와 저장된 곡에는 토큰 수가 없을 수 있습니다. 이런 기록에는 패널에 `tok/s --`가 표시됩니다. 새 생성 작업의 토큰 측정값을 얻으려면 서비스가 유휴 상태일 때 업데이트된 코드로 다시 시작합니다. 이 표시 변경으로 모델이나 샘플링 설정이 바뀌지는 않습니다.

`--abc`를 사용하면 악보 소요 시간 행에 생성 시간과 토큰 생성 속도가 표시됩니다. 터미널에는 악보 표기, 악보 미리보기, 웹 링크가 표시되지 않습니다. 오디오를 저장할 때는 기본적으로 기존 악보도 이름이 같은 `.abc` 파일로 저장됩니다. 최종 결과에는 오디오와 악보 경로가 각각 한 번씩 표시됩니다. 악보를 별도로 저장하려면 `acemusic score SONG_ID -o song.abc`를 사용합니다. 커버용으로 제공된 악보는 `provided score`로 표시되며, 실제로 생성하지 않은 악보의 생성 속도를 표시하지 않습니다.

`NO_COLOR=1`은 실시간 진행 상황을 유지하면서 색상을 끕니다. `--quiet`는 진행 상황을 숨깁니다. `--json`을 사용하거나 출력을 리다이렉트하거나 `TERM=dumb`을 설정하면 터미널 제어 시퀀스 없이 일반 텍스트 진단 메시지가 출력됩니다.

기본 생성 방식은 스트리밍이며, `--whole-song`은 마지막에 오디오를 한 번에 렌더링합니다. CLI는 생성이 완료된 후에 `-o song.flac` 경로로 오디오를 다운로드하거나 stdout에 씁니다. 해당 경로를 미리 열거나 명령 출력을 플레이어에 파이프로 연결해도 실시간으로 재생되지 않습니다. 생성 중에 들으려면 서비스의 웹 페이지(일반적으로 `http://127.0.0.1:23765`)에서 곡을 열고 오디오가 준비되면 재생을 누릅니다. 웹 플레이어는 PCM 세그먼트가 도착할 때마다 순서대로 가져옵니다. 현재 CLI에는 재생 명령이나 `--play` 옵션이 없습니다.

<a id="score-exports"></a>

## 악보 내보내기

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

`run`, `resume`, `retake`, `export`는 기존 악보를 오디오와 같은 위치에 저장합니다. 기본 형식은 ABC이며, `--score-output`은 `.abc`, `.mid`/`.midi`, `.xml`/`.musicxml` 확장자로 형식을 판단합니다. `--score-format abc|midi|musicxml`을 지정하면 확장자로 판단한 형식보다 우선합니다. 이 옵션들은 내보내기에만 영향을 줍니다. Flash에서는 `run --abc`, `--score FILE` 또는 커버가 악보 생성 경로를 활성화합니다. 오디오를 내보낼 때는 채보를 시작하지 않습니다. `acemusic score`는 저장된 악보가 없으면 채보하는 기존 동작을 유지하며, 이때는 SheetSage2가 필요합니다.

결과에는 오디오의 `file`과 `format`이 그대로 유지되고, 악보를 저장하면 `score_file`과 `score_format`이 추가됩니다. 일반 텍스트 출력에서는 두 경로를 각각 `Audio`와 `Score`로 표시합니다. 악보가 없으면 함께 저장되는 악보 파일도 자동으로 생성되지 않습니다. 악보가 없는 곡에서 악보 내보내기를 명시적으로 요청하면 오류를 반환합니다. 악보 변환에 실패해도 이미 다운로드한 오디오는 그대로 사용할 수 있습니다.

오디오를 stdout으로 보낼 때는 악보 파일 이름을 자동으로 정하지 않습니다. `--score-output FILE`을 사용합니다. 이렇게 하면 파이프로 전달할 바이너리 오디오에 다른 내용이 섞이지 않습니다. `acemusic score ID`는 기존과 같이 기본적으로 ABC 텍스트를 출력합니다. `-o FILE`을 지정하면 파일에 저장하고 절대 경로를 알려 줍니다(`--json` 사용 시 `file`, `format`). `-o` 없이 `score --format midi|musicxml`을 실행하면 `SHORT_ID.mid` 또는 `SHORT_ID.musicxml`로 저장합니다. 바이너리 악보를 stdout으로 출력하려면 `--json` 없이 `score -o - --format midi`를 사용합니다.

ABC 내보내기에는 추가 도구가 필요하지 않습니다. 다른 형식에는 선택적으로 설치하는 명령줄 변환기를 사용합니다.

| 형식 | 변환기 | 설치 및 설정 |
| --- | --- | --- |
| MIDI | [abc2midi (abcMIDI)](https://github.com/sshlien/abcmidi) | macOS: `brew install abcmidi`; Debian/Ubuntu/WSL: `sudo apt install abcmidi`; Windows: 원본 프로젝트에서 제공하는 실행 파일 |
| MusicXML | [abc2xml](https://github.com/willem179/abc2xml) | 원본 프로젝트에서 `abc2xml.py`를 다운로드하고 `ACEMUSIC_ABC2XML`에 해당 파일의 절대 경로를 설정합니다. 버전 118은 Python 표준 라이브러리만 사용합니다. |

CLI는 `ACEMUSIC_ABC2MIDI` / `ACEMUSIC_ABC2XML`, 설치된 실행 파일과 같은 위치에 있는 도구, PATH에 있는 `abc2midi` / `abc2xml` 순서로 확인합니다. `.py` 변환기는 `ACEMUSIC_PYTHON`을 포함해 모델 실행기와 동일한 방식으로 Python을 찾으며, 모델을 시작하지 않습니다. PowerShell에서는 `$env:ACEMUSIC_ABC2XML = 'C:\\tools\\abc2xml.py'`를 사용합니다. CLI는 변환기를 자동으로 다운로드하거나 설치하지 않습니다. JavaScript 런타임, 브라우저, music21 의존성도 추가하지 않습니다. 원본 ABC는 곡 라이브러리에 유지됩니다. MIDI에는 재생 이벤트가 담기고, ABC와 MusicXML에는 악보 표기가 유지됩니다. 내보내기 중에는 외부 `abc-include` 파일의 내용을 펼쳐 넣지 않습니다.

<a id="pause-resume-and-retake"></a>

## 일시 중지, 재개 및 다시 생성

다른 터미널에서 `acemusic ps --json`으로 ID를 찾은 뒤 다음 명령을 실행합니다.

```sh
acemusic pause SONG_ID --json
acemusic resume SONG_ID -o continued.flac --json
acemusic retake SONG_ID --at 30 --seed 43 -o variation.flac --json
```

`run`은 생성이 끝날 때까지 해당 작업에 연결된 상태로 기다립니다. `pause`와 `stop`은 다른 터미널이나 스크립트에서 사용하는 제어 명령이며, 서비스가 실행 중이 아니어도 새로 시작하지 않습니다. 두 명령 모두 모델을 로드된 상태로 유지합니다. 서비스 자체를 종료하고 모델을 메모리에서 해제하려면 `acemusic service stop --json`을 사용합니다. 대기, 종료 동작, 이전 버전에 관한 내용은 [서비스 가이드](service.md)를 참조합니다.

일시 중지하면 대기 중인 `run`이 종료 코드 1로 끝나고 생성을 계속하는 방법을 안내합니다. `resume`은 해당 곡의 생성을 이어갑니다. `retake`는 원본 곡에서 자른 지점 이전의 원시 오디오를 보존하면서 새 곡을 만듭니다. 서비스는 요청한 절단 위치를 짝수 음악 토큰 프레임 경계(80 ms)에 맞춰 내림합니다. `--at 5`는 4.96초 지점에서 자르며, 실제 자른 위치는 `fork` 이벤트에 기록됩니다. 트랙 전체에 적용되는 내보내기 게인이 달라질 수 있으므로 내보낸 오디오의 앞부분이 바이트 단위로 일치하지 않을 수 있습니다. `stop ID`는 지금까지 생성된 내용을 보존하며, `export ID`로 이 부분 오디오를 저장할 수 있습니다.

동시에 작업하려면 `--concurrency 2`(최대 4)와 샘플링 설정을 동일하게 지정한 `run` 요청을 각각 제출합니다. 스케줄러는 MLX와 vLLM 언어 모델에서 대기열에 있는 새 곡 중 호환되는 곡을 묶어 처리할 수 있습니다. 이 플래그는 함께 처리하는 것을 허용하며, 여러 곡을 직접 만들지는 않습니다. 다른 요청에 영향을 주지 않도록 일시 중지나 중지 시에는 ID를 사용합니다. 재개/다시 생성 및 단계별 생성 모드의 제한은 구현에 따라 다릅니다. 이 옵션이 있다는 이유만으로 모든 백엔드가 배치 처리를 지원한다고 판단하지 않습니다.

<a id="cover-an-upload-or-follow-an-abc-score"></a>

## 업로드한 곡의 커버 만들기 또는 ABC 악보 따라 생성하기

ACE-Step 1.5에서는 `--cover SONG_OR_FILE`을 바로 사용합니다. 녹음에서 5 Hz 코드를 추출하며 LM을 거치지 않으므로 채보를 건너뛰세요. ACE-Step 1.0은 커버를 지원하지 않습니다.

Flash와 YuE2는 ABC를 사용합니다. 원곡에 악보가 없으면 먼저 SheetSage2를 설정하세요. 예를 들어 Flash에서는 다음 명령을 사용합니다.

```sh
acemusic sheetsage2 --json
acemusic upload original.flac --json
acemusic edit UPLOAD_ID --lyrics-file lyrics.txt --description "Original folk song" --json
acemusic score UPLOAD_ID -o original.abc --json
acemusic run "Jazz trio, brushed drums, gentle vocal" \
  --cover UPLOAD_ID -o cover.flac --json
```

채보하려면 SheetSage2를 별도로 설치해야 합니다. 기존 곡에 저장된 악보가 있으면 이를 재사용할 수 있습니다. 커버는 원곡의 길이를 이어받으며, 가사를 따로 지정하지 않으면 원곡의 가사도 이어받습니다. `--cover original.flac`로 한 번의 요청에서 업로드와 커버 생성을 모두 처리하거나, `--score original.abc --duration 120`으로 기존 악보를 따라 생성할 수도 있습니다. 채보 오류가 커버에 영향을 줄 수 있으므로 악보 생성 여부와 음악 품질에 대한 평가는 구분해서 보고합니다.

<a id="save-reusable-prompts"></a>

## 재사용할 프롬프트 저장

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" \
  --language instrumental --style jazz --json
acemusic examples --mine --json
acemusic run --example SAVED_PROMPT_ID -o evening.flac --json
acemusic prompt rm SAVED_PROMPT_ID --json
```

기본 제공 예시는 `042`와 같은 숫자 ID를 사용하고, 저장한 프롬프트는 `m`으로 시작하는 ID를 사용합니다. 저장한 프롬프트를 삭제해도 생성된 곡은 삭제되지 않습니다.

<a id="exit-status-and-recovery"></a>

## 종료 상태 및 복구

| 코드 | 의미 | 처리 방법 |
| --- | --- | --- |
| 0 | 요청한 클라이언트 작업 성공 | JSON/텍스트/오디오 결과를 읽습니다. |
| 1 | 작업 실패 또는 대기 중이던 생성 작업의 일시 중지/중지 | stderr와 저장된 곡 상태를 확인하고, 필요에 따라 재개하거나 내보냅니다. |
| 2 | 잘못된 CLI 인수 | 인수를 수정한 뒤 다시 시도합니다. |
| 130 | 클라이언트 실행 중단 | `run` 실행 중에는 해당 명령의 곡 생성이 중지되고 서비스는 상주 상태를 유지합니다. `resume`/`retake` 실행 중에는 대기 중인 클라이언트만 종료됩니다. `service stop` 실행 중에는 이미 접수된 서비스 종료 절차가 계속됩니다. `service start` 실행 중에는 백그라운드 서비스가 로드/실행을 계속합니다. |

진행 상황을 결과로 취급하지 않습니다. 명령이 실패하면 JSON이 출력되지 않을 수 있습니다. 검증 결과를 보고할 때는 명령 성공 여부, 저장된 오디오의 무결성, 모델의 수치적 일치 여부, 청취 평가를 구분합니다. [서비스 가이드](service.md)에서는 시작 실패와 메모리 관리를 다루고, [HTTP API](http-api.md)에서는 이벤트 및 상태 필드를 설명합니다.
