---
name: acemusic
description: ACE Music V1 Flash와 `acemusic` 명령줄을 사용하여 로컬 컴퓨터에서 텍스트 설명과 선택 사항인 가사로 완성된 곡(48 kHz 스테레오, 최대 10분)을 생성합니다. 기존 곡의 커버 제작(멜로디와 코드는 유지하고 스타일과 보컬 변경), 특정 지점부터 곡 다시 생성, 곡을 스템(보컬, 드럼, 베이스 등)으로 분리, 가수의 목소리를 바꾸거나 녹음에서 목소리 복제, 곡의 커버 아트 그리기, 뮤직비디오(MP4) 만들기, 여러 트랙에서 영상 편집(곡, 스템, 영상, 그림, 텍스트, 소리, 코드로 그린 화면. 음성, 효과음, 그림, 영상을 타임라인에서 생성하고 여러 에이전트가 동시에 작업 가능), 로컬 곡 라이브러리 관리(업로드, 목록 조회, 상세 조회, 내보내기, 편집)도 지원합니다. 사용자가 노래나 연주곡을 만들거나 작곡, 생성, 커버해 달라고 요청하거나, 뮤직비디오를 만들거나 영상 프로젝트를 편집해 달라고 요청하거나, 곡의 목소리를 바꾸거나 복제해 달라고 요청하거나 ACE Music 곡을 관리하려고 할 때 사용합니다. 단순한 텍스트 음성 변환에는 사용하지 않습니다.
metadata:
  version: "0.4.4"
  repository: https://github.com/ACE-Music/ACE-Music-V1-Flash
---

<a id="ace-music-make-songs-with-the-acemusic-command"></a>

# ACE Music: `acemusic` 명령으로 곡 만들기

[English](../../../../../skills/acemusic/SKILL.md) · [简体中文](../../../zh/skills/acemusic/guide.md) · [日本語](../../../ja/skills/acemusic/guide.md) · 한국어

`acemusic`은 `ollama`처럼 음악 모델을 로드한 상태로 유지하는 로컬 서비스의 클라이언트입니다. `service start`는 서비스를 명시적으로 백그라운드에서 시작하고 모델이 준비될 때까지 기다립니다. `run`과 `resume`은 로컬 서비스를 자동으로 시작할 수 있습니다. `ps`, `pause`, `stop`, `service stop`은 서비스를 시작하지 않습니다. 내장 예시는 오프라인에서도 사용할 수 있습니다. 처음 시작할 때 모델을 로드하며, 수십 초에서 수 분이 걸립니다. 결과는 표준 출력으로, 진행 상황은 표준 오류로 전달하며, `--json`을 지정하면 JSON 결과 하나를 출력합니다. 실행 중 오류가 발생하면 종료 코드 1로 종료하고 표준 오류에 `Error: …`를 출력합니다. 인자 오류가 발생하면 종료 코드 2로 종료합니다.

곡이나 영상에는 1분 미만에서 몇 분 정도 걸립니다. 명령에 긴 타임아웃을 주거나 백그라운드에서 실행하고 결과를 기다리십시오. 127.0.0.1과 통신하며 서비스를 시작할 수 있으므로, 둘 중 하나를 차단하는 샌드박스에서는 밖에서 실행해 달라고 요청하십시오. 화면이나 마우스 제어는 필요 없습니다.

<a id="before-the-first-song"></a>

## 첫 곡을 만들기 전에

Python 3.12 이상이 필요합니다. Apple silicon Mac(MLX), NVIDIA 또는 AMD GPU가 있는 Linux, NVIDIA GPU가 있는 Windows(PyTorch 및 vLLM), AMD GPU가 있는 Windows(ROCm PyTorch 기반의 캡처된 그래프 런타임), C++ 백엔드를 사용할 수 있습니다. Transformers가 지원하는 기기에서는 이식성을 위한 Transformers 기준 구현(`--lm-backend transformers`)도 사용할 수 있습니다. 모델 파일은 약 13 GB입니다. 커버를 만들려면 SheetSage2도 별도로 설치해야 합니다.

1. `acemusic --version`으로 명령을 확인합니다. 명령이 없으면 네이티브 CLI 또는 데스크톱 배포판을 설치합니다. Python 패키지만 설치하면 이 명령은 설치되지 않습니다. 개발자는 `cargo build --release --locked`로 빌드할 수 있습니다. 저장소의 README와 [서비스 설정](references/service.md)을 참조합니다.
2. `acemusic ps --json`으로 서비스와 모델을 확인합니다. `"readiness": "ready"`이면 곡 생성을 시작할 수 있습니다. `"running": false`이면 다음 생성 시 로컬 서비스가 시작됩니다. 모델 로드에 실패하면 `~/.config/acemusic/service.log`를 확인합니다.
3. 모델 및 오디오 디렉터리는 명령줄 옵션(`service start --models DIR --out DIR` 또는 포그라운드 실행 명령인 `serve`), 저장된 설정, 기본값 순으로 결정됩니다. 소스 체크아웃의 기본 디렉터리는 `models/`와 `outputs/`이며, 패키지로 설치하면 `~/.local/share/acemusic/`를 사용합니다. 가중치가 없으면 서비스에서 곡을 생성할 수 없습니다. `acemusic download`가 이 컴퓨터에서 로드할 모델을 다운로드합니다(`--dry-run`은 무엇을 얼마나 받는지 보여 줍니다). 저장소 README의 한 줄 설치 명령은 `setup`과 `download`를 스스로 실행합니다.

모델 선택, 정밀도, 포트, 시작 실패, 메모리 사용에 대해서는 [서비스 가이드](references/service.md)를 참조합니다. `serve`에는 `--target`, `--drafter`, `--dit`, `--decoder`로 개별 경로를 지정할 수 있습니다. `run`은 이미 실행 중인 서비스의 모델을 사용합니다. 서비스를 추가로 시작하기 전에 기존 서비스를 확인합니다. 서비스마다 모델을 별도로 로드합니다. 이 스킬을 설치하면 사용 지침이 제공됩니다. CLI와 가중치는 포함되지 않습니다.

설치되는 `acemusic` 실행 파일과 `serve` 명령은 Rust로 구현되어 있습니다. 모델, 하이퍼파라미터, 오디오 연산은 Python이 담당합니다. 서비스는 기록을 JSON/JSONL 파일에 저장하므로 데이터베이스가 필요하지 않습니다. 모델 선택, 인터프리터 탐색, 복구에 대해서는 [서비스 설정](references/service.md)을 참조합니다. 이 스킬을 설치하면 사용 지침이 제공됩니다. 프로그램은 별도로 설치한 다음 `acemusic setup`과 `acemusic download`를 실행합니다. 네이티브 프로그램을 빌드하려면 Rust가 필요합니다. 미리 빌드된 클라이언트를 사용하는 경우에는 필요하지 않습니다. `acemusic setup`은 호환되는 기존 uv를 사용하거나 전용 사본을 설치한 다음, 모델을 로드하지 않고 공용 Python 환경을 준비합니다. 데스크톱 앱도 같은 설정 코드를 사용합니다. 최초 설정에는 네트워크 연결이 필요합니다. NVIDIA GPU가 있으면 CUDA 환경을, AMD GPU가 있는 Linux에서는 ROCm용 vLLM 빌드를 설치합니다. AMD GPU가 있는 Windows에서는 작업을 중단하고 `ACEMUSIC_PYTHON`을 안내합니다. 이런 컴퓨터에서는 ROCm 환경을 직접 구성해야 합니다(저장소의 `docs/INSTALL.md`에 있는 *Windows에서 AMD GPU 사용* 절 참조).

<a id="make-a-song"></a>

## 곡 만들기

```sh
acemusic run "warm indie folk, fingerpicked acoustic guitar, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 180 -o folk.flac --json
```

- 설명에는 스타일, 악기, 분위기, 보컬, 템포를 적습니다. 가사에는 `[Verse]`, `[Chorus]`, `[Bridge]` 같은 구간 태그를 사용합니다. 연주곡을 만들려면 가사를 생략합니다.
- `--duration`은 목표 길이를 초 단위로 설정합니다. 600을 넘는 값은 600으로 적용됩니다. 생략하면 모델이 길이를 정합니다. 곡이 요청한 길이보다 조금 일찍 끝날 수 있습니다.
- `-o`는 출력 파일과 형식(`.flac`, `.mp3`, `.wav`, AAC용 `.m4a`, `.opus`, Vorbis용 `.ogg`)을 지정합니다. `-o` 없이 표준 출력을 리디렉션하면 오디오 자체가 출력됩니다(`acemusic run "…" > song.flac`). 터미널에서 실행하면 곡 제목으로 파일 이름을 정합니다.
- 아이디어가 필요하거나 사용자가 데모를 원하는 경우에는 `acemusic examples`로 200개의 예시 프롬프트를 확인합니다(`--language ja`, `--style jazz`). `acemusic run --example 042 -o demo.flac`로 예시 하나를 사용할 수 있습니다. 설명이나 가사를 함께 지정하면 예시의 해당 내용이 대체됩니다.
- 사용자가 보관할 프롬프트는 `acemusic prompt save "description" --lyrics-file words.txt --name "…"`로 저장합니다. 저장한 프롬프트는 웹 페이지의 프롬프트 라이브러리에도 표시됩니다. `acemusic examples --mine`으로 목록을 확인하고, `acemusic run --example m1a2b3c`로 사용하고, `acemusic prompt rm m1a2b3c`로 삭제합니다.
- `--seed N`은 샘플링 시드를 설정합니다. 재현성은 모델 가중치, 백엔드, 정밀도, 동시 생성 설정에도 영향을 받습니다. 여러 곡을 함께 생성하면 각 곡을 단독으로 생성했을 때의 토큰 시퀀스가 재현되지 않습니다. `--abc`는 음악을 생성하기 전에 ABC 표기법으로 악보를 작성합니다.
- 곡에 악보가 있으면 오디오를 저장할 때 같은 이름의 `.abc` 파일도 저장합니다. 다른 형식으로 저장하려면 `--score-format midi` 또는 `--score-format musicxml`을 사용하고, 별도의 경로를 지정하려면 `--score-output FILE`을 사용합니다. 이 옵션들은 내보내기 형식을 선택하는 용도입니다. 악보 생성을 요청할 때는 `--abc`도 지정해야 합니다. MIDI/MusicXML에는 선택 사항인 변환기가 필요합니다. [악보 내보내기](references/workflows.md#score-exports)를 참조합니다.
- `--json` 결과에는 `id`, `title`, `seconds`, `file`, `format`, `plan`(모델이 계획한 템포, 조성, 박자, 길이), `seed`가 포함됩니다. 후속 명령에 사용할 수 있도록 `id`를 보관합니다. ID의 앞 8자나 곡의 정확한 제목도 사용할 수 있습니다.
- 음악을 만들기 전에 계획을 바꾸려면 `acemusic plan "description" --lyrics-file words.txt --seed N -o song.plan.yaml`로 계획을 파일에 씁니다(라이브러리에는 오디오 없는 항목이 남습니다). 사용자가 파일을 편집한 뒤 `acemusic run "description" --lyrics-file words.txt --seed N --plan song.plan.yaml`을 실행하면 그 계획을 따릅니다. `--plan-caption "…"`은 계획의 설명만 바꿉니다. `--plan-caption-prompt`를 추가하면 악보 단계와 음악 단계도 원래 설명 대신 그 설명을 읽습니다.
- 악보 파일을 저장하면 결과에 `score_file`과 `score_format`도 포함됩니다. 사용자에게 오디오와 악보 경로를 모두 제공합니다. 곡에 악보가 없으면 악보 관련 필드는 추가되지 않습니다.

생성 시간은 기기, 정밀도, 악보, 렌더링 모드에 따라 달라집니다. 대기 시간을 예상할 때는 저장소의 백엔드 가이드에 있는 실측 구성을 기준으로 삼습니다.

<a id="make-a-song-online"></a>

## 온라인에서 노래 만들기

적합한 GPU가 없거나 ACE Music V1과 V1.1 Preview를 쓰려면 서비스에서 ACE Music API를 사용할 수 있습니다. **노래마다 사용자에게 요금이 청구되므로** 전환하기 전과 여러 곡을 만들기 전에 먼저 물어보세요. 다시 시도하려고 주문을 반복하지 마세요. 이미 주문한 노래는 `acemusic resume ID`로 받아 옵니다. 정지한 노래도 청구됩니다.

```sh
acemusic service stop
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
```

키는 사용자가 **설정** › **제공업체**에서 입력하거나 `ACE_API_KEY`로 설정합니다. 대화에서 키를 묻지 마세요. 그다음 위와 같이 `acemusic run`을 쓰며 제한은 다음과 같습니다. 길이는 30~360초, 템포·조성·박자는 설명에 적기, `--score`와 `--cover`는 `acemusic1.1-preview`만 지원, 계획·다시 만들기·LoRA·시드는 미지원.

<a id="cover-a-song"></a>

## 커버 만들기

커버는 곡의 멜로디와 코드를 유지하면서 나머지를 새롭게 만듭니다. 오디오를 악보로 변환하는 SheetSage2가 필요합니다. `acemusic sheetsage2`로 설치 상태를 확인합니다. 설치되어 있지 않으면 명령이 설치 절차를 출력합니다. Hugging Face 모델 두 개에 대한 접근 권한을 요청하고 비상업적 라이선스에 동의하는 단계는 사용자가 직접 진행해야 합니다.

```sh
acemusic run "jazz trio, upright bass, brushed drums, smoky male vocal" --cover original.mp3 -o jazz.flac --json
```

`--cover`에는 오디오 파일이나 라이브러리의 곡을 지정합니다. 오디오 파일은 먼저 라이브러리에 업로드됩니다. 커버의 길이는 원곡과 같으며, 가사를 따로 지정하지 않으면 원곡의 가사를 사용합니다. 이미 가지고 있는 악보를 따르게 하려면 `--score song.abc`를 사용합니다.

<a id="separate-a-song-into-stems"></a>

## 곡을 스템으로 분리

`acemusic separate ID -o stems/ --json`은 audio.cpp 분리 모델로 라이브러리의 곡(생성한 곡 또는 업로드한 곡)을 스템으로 나누고 곡과 함께 보관합니다. 먼저 저장소의 `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs`(또는 `htdemucs-6s`, `bs-roformer-sw`, `bs-roformer`, `mel-roformer`, `dbs`, `deformer`, `deformer-s`)로 모델을 설치합니다. `acemusic separate ID --list`는 설치된 모델과 라이선스를 보여 줍니다. 설치된 모델이 하나뿐이면 `--model`은 필요 없습니다. 이전에 분리한 곡은 스템을 바로 반환하며, `--again` 또는 다른 `--model`을 지정하면 다시 분리합니다. `--cancel`은 실행 중인 분리를 중지하고 이전 스템을 유지합니다.

JSON에는 `stems`(`name`, `file` 또는 `url`, `peak`, `rms`), `scale`, `sections`(초 단위의 `start`와 `label`. 같은 문자의 구간은 비슷하게 들립니다), `seconds`, `model`이 있습니다. 스템은 클리핑되지 않도록 `scale`로 저장되며, `1 / scale`을 곱해 더하면 원곡이 됩니다. 웹 페이지의 스튜디오에서 스템을 재생, 음소거, 내보내기할 수 있습니다.

스튜디오의 다른 작업은 HTTP로만 사용할 수 있습니다([HTTP API](references/http-api.md#stems) 참조). 트랙을 MIDI로 채보하기(`POST …/stems/{name}/notes`, 모델은 `rosvot`, `muscriptor`, `dettato`), 보컬에 다른 목소리 입히기(`…/convert`, `soulx-svc` 또는 `seed-vc`), 보컬의 가사 받아쓰기(`…/lyrics`, `qwen3-asr` 또는 `qwen3-asr-small`), 보컬의 멜로디로 새 가사 부르기(`…/sing`, `soulx-svs`와 `rosvot`)입니다. `install.py --backend metal --models MODELS --add NAME`으로 설치합니다. 각 작업은 곡의 작업으로 실행되므로 `job.status`가 `running`이 아닐 때까지 `GET …/stems`를 폴링하세요. `POST …/stems/save`는 고른 트랙으로 라이브러리에 새 곡을 만듭니다. 모델마다 라이선스는 `tools`에 있으며 그 출력물에 적용됩니다.

<a id="time-the-lyrics"></a>

## 가사에 시간 넣기

`acemusic lyrics ID -o song.lrc --json`은 곡의 가사에 부르는 시간을 넣고 LRC 파일로 저장합니다. 가사 인식 모델(`qwen3-asr` 또는 `qwen3-asr-small`)이 곡을 한 번 듣고, 스템이 있으면 보컬만 듣습니다. JSON에는 `lines`(`text`, 초 단위 `start`와 `end`, `estimated`), `sung`(부를 줄의 수), `file`이 있으며 부르지 않은 줄은 빠집니다. `-o`가 없으면 LRC 텍스트를 출력합니다.

<a id="change-or-clone-a-voice"></a>

## 목소리 바꾸기 또는 복제

라이브러리 곡의 보컬을 참고 녹음의 목소리로 바꾸고 멜로디, 가사, 반주는 그대로 유지합니다. 아직 명령은 없으며, `acemusic service start`로 시작한 서비스를 사용합니다. 목소리를 복제하기 전에 사용자가 그 목소리를 사용할 권리가 있는지 확인하세요. 모델은 저장소의 `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs --add soulx-svc`로 한 번만 설치합니다(NVIDIA GPU라면 `--backend cuda`를 쓰며, 처음 실행할 때 엔진을 빌드합니다). 마지막 응답의 `tools.svc`에 설치된 모델과 라이선스가 나옵니다.

```sh
api=http://127.0.0.1:23765
acemusic separate ID --json
curl -fsS --data-binary @voice.wav $api/api/sessions/ID/stems/references
curl -fsS -H 'Content-Type: application/json' -d '{"model": "soulx-svc", "reference": {"upload": "ref-…"}, "pitch_shift": 0}' $api/api/sessions/ID/stems/vocals/convert
curl -fsS $api/api/sessions/ID/stems
```

`references`는 다음 호출에 쓸 `ref-…`를 반환합니다. 다른 분리된 곡의 목소리를 쓰려면 대신 `{"song": "ID2", "track": "vocals"}`를 넘기세요. 마지막 호출은 `job.status`가 `running`이 아닐 때까지 반복합니다. `job.output`이 새 트랙 이름이며 여기서는 `vocals-soulx-singer`입니다. 그런 다음 `vocals`를 빼고 다른 트랙들과 함께 새 라이브러리 곡으로 저장합니다.

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"tracks": [{"name": "vocals-soulx-singer", "volume": 1}, {"name": "drums", "volume": 1}, {"name": "bass", "volume": 1}, {"name": "other", "volume": 1}]}' $api/api/sessions/ID/stems/save
```

같은 멜로디로 새 가사를 부르게 하려면 `…/stems/vocals/sing`에 `{"model": "soulx-svs", "reference": …, "lyrics": "…"}`를 보냅니다(`soulx-svs`와 `rosvot` 설치). 중국어와 oh, la 같은 추임새를 부르며, 업로드한 참고에는 그 녹음이 부르는 가사인 `reference.lyrics`도 필요합니다. 새 트랙은 `vocals-sung`입니다. 경로는 [HTTP API](references/http-api.md#stems)에 있습니다.

<a id="draw-artwork-for-a-song"></a>

## 곡의 아트워크 그리기

`acemusic picture ID -o covers/ --use --json`은 이 컴퓨터의 이미지 모델로 그림 네 장을 그려 저장하고 첫 번째 그림을 곡의 커버로 씁니다. `acemusic picture --list`는 60개 남짓한 이미지 모델과 라이선스, 스타일을 보여 줍니다. `acemusic picture --install flux2-klein`은 모델을 다운로드하므로(5.3 GB) 먼저 사용자에게 물어보세요. 스타일과 장면은 곡에 맞춰 고릅니다. 직접 정하려면 가사를 보고 `--style`과 `--scene "what to draw, in English"`(그릴 내용을 영어로)을 넘깁니다. 분명한 주제 하나를 쓰고, 그림에 넣을 글자는 지정하지 마세요. 철자가 틀리게 그려집니다. `--shape wide`나 `tall`은 뮤직비디오용입니다. 곡을 만드는 동안에는 그림 작업이 기다립니다.

<a id="make-a-music-video"></a>

## 뮤직비디오

```sh
acemusic video ID --themes aurora,rhythm --ratio 9:16 --length 30 -o video.mp4 --json
```

그림은 곡 자체의 소리에서 그려지므로 모델이 필요 없습니다. `acemusic video --list`는 테마를 출력합니다. 테마는 주어진 순서대로 나타나고 곡의 구간이 바뀌는 곳에서 바뀌므로, 곡에 맞는 테마를 두 개에서 다섯 개 고르십시오. `--themes` 없이는 사용자가 페이지에서 만든 컷이 사용되거나 테마가 선택됩니다. `still`, `gallery`, `blocks`는 곡 자체의 그림을 보여 줍니다. 먼저 `acemusic picture ID --shape wide`(`9:16`은 `tall`)로 몇 장을 그리십시오.

대신 생성된 장면으로 된 영상을 만들려면 영상 모델이 5초 길이의 클립을 만듭니다: `acemusic picture ID --video --count 4 --scene "what to see and what moves, in English"`, 그다음 `acemusic video ID --clips`를 실행합니다. `--from NAME`은 노래의 그림을 움직이게 합니다. 영상 모델이 필요합니다: `acemusic picture --install fastwan-5b`는 10.5 GB를 다운로드하므로 먼저 사용자에게 물어보십시오. `--list`에 온라인으로 표시되는 모델은 설정 › 제공업체에 입력한 사용자의 API 키가 필요하고 클립마다 계정에 요금이 청구됩니다. 사용자가 이에 동의한 경우에만 사용하고, 채팅에 키를 붙여 넣으라고 요청하지 마십시오. `--seconds N`은 해당 클립의 길이를 정합니다. 클립 하나는 데이터센터 GPU에서 약 30초, 작은 GPU에서는 수 분이 걸립니다.

- `--ratio`는 `16:9`, `9:16`, `1:1` 중 하나입니다. `--length` 15, 30, 60은 곡의 가장 좋은 부분을, 0은 곡 전체를 사용합니다. `--quality`는 720, 1080, 2160줄이고 `--fps`는 30 또는 60입니다.
- Chrome, Edge, Chromium, Brave가 창 없이 그립니다. 설치된 것이 없으면 기본 브라우저가 열리며 영상이 끝날 때까지 열어 두어야 합니다.
- JSON에는 `file`과 `bytes`가 있습니다. 영상은 라이브러리의 곡과 함께도 남습니다. 직접 컷을 편집하려면 사용자가 페이지에서 곡의 뮤직비디오를 엽니다.

Spin(새 곡을 연달아 생성)은 웹 페이지에서 사용하며, 해당하는 명령은 없습니다.

<a id="edit-a-film-on-many-tracks"></a>

## 여러 트랙에서 영상 편집하기

프로젝트에는 화면, 소리, 텍스트 트랙이 있습니다. 작업하는 동안 사용자는 페이지에서 프로젝트를 열어 둘 수 있습니다. 모든 변경은 이름과 함께 바로 보이며 사용자도 직접 바꿀 수 있습니다. 화면이나 마우스는 필요 없습니다.

```sh
acemusic project new --name "Trailer" --song ID --json      # begin with a library song; the id is in the result
acemusic project add PROJECT clip.mp4                       # a video, picture or sound file
acemusic project edit PROJECT changes.json --by Cutter --note "Rough cut" --json
acemusic project make PROJECT "The harbour wakes before the town." --kind speech --start 2 --by Voice
acemusic project look PROJECT --by Cutter -o look.jpg       # frames of the film side by side, each with its time
acemusic project show PROJECT --json                        # tracks, clips, files, revision, who is at work
acemusic project export PROJECT -o film.mp4
```

`changes.json`은 목록입니다. 모두 실행되거나, 하나도 실행되지 않고 오류가 이유를 알려 줍니다.

```json
[{"op": "place", "source": {"kind": "video", "file": "clip.mp4"}, "start": 0, "length": 6, "as": "a"},
 {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": "after:$a", "length": 4, "join": {"id": "dissolve", "length": 0.5}},
 {"op": "place", "source": {"kind": "text", "text": "First light", "style": "title"}, "start": 1, "length": 3},
 {"op": "split", "clip": "$a", "at": 3.2, "as": "b"},
 {"op": "set", "clip": "$b", "scale": 1.2, "contrast": 1.1}]
```

- 시간은 초 또는 `"end"`, `"after:CLIP"`, `"before:CLIP"`입니다. 클립은 ID로 지정하며, 같은 목록의 앞선 변경에서 `as`로 이름을 붙였다면 `$name`으로도 지정합니다.
- `place`에는 `source`가 필요합니다: `song` 또는 `stem`(`id`, `stem`), `video`, `image`, `audio`(`file`), `theme`(`id`, 목록은 `acemusic video --list`), `effect`(`id`), `text`(`text`, `style`: title, caption, outline, sing, neon, serif, type), `code`. `track`을 생략하면 자리가 있는 트랙에 놓입니다.
- 다른 작업: `swap`(`source`), `split`, `move`(`to` 또는 `by`, `track`), `trim`(`start`, `end`), `remove`(`ripple`은 빈틈을 닫음), `gap`(시간을 벌리거나 좁힘), `track`(`add`: text, effect, picture, sound; 다른 트랙의 `above` 또는 `below`; 또는 `volume`, `pan`, `mute`, `solo`, `hidden`, `eq`, `squeeze`, `space` 변경), `project`(`name`, `shape`, `fps`, `volume`).
- 트랙은 맨 위 층부터 나열됩니다. `effect` 클립은 그 시간 동안 아래의 모든 층에 적용됩니다: grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido. `amount`(0~1)는 강도입니다. shake, pulse, flash는 노래에 맞춰 움직이며 `beat`를 false로 하면 일정합니다.
- 모든 클립과 효과에 `mask`를 넣을 수 있습니다: `{"shape": "circle", "x": 0, "y": 0, "w": 0.7, "h": 0.7, "feather": 0.1, "invert": false}`. 모양은 linear, band, circle, box, heart, star입니다. `x`와 `y`는 클립 중심에서의 위치(클립 크기 기준), `w`와 `h`는 짧은 변 기준입니다. `blend`는 screen, add, lighten, multiply, darken, overlay, soft, difference 중 하나입니다. `flipX`와 `flipY`는 화면을 뒤집습니다.
- `set`은 모양과 소리를 바꿉니다: `volume`, `fadeIn`, `fadeOut`, `speed`, `x`, `y`, `scale`, `angle`, `opacity`, `fit`, `crop`, `bright`, `contrast`, `color`, `enter`와 `leave`(클립이 나타나고 사라지는 방식, 길이는 `fadeIn`과 `fadeOut`: fade, soft, grow, shrink, toleft, toright, toup, todown, spin, pop. 텍스트는 글자가 하나씩 나타나는 type과 letters도 쓸 수 있음), `loop`(`id`: sway, breathe, shake, turn, float, blink, `length`), 움직임을 위한 `keys`(`{"scale": [[0, 1], [4, 1.3]]}`. 마스크의 키에는 원래와 다른 것만 적습니다: `{"mask": [[0, {"x": -0.3}], [2, {"x": 0.3}]]}`).
- 클립의 색, 또는 `grade` 효과로 그 아래 모든 화면의 색을 바꿉니다: `bright`, `contrast`, `color`(1이 원래 그대로), `warmth`, `tint`, `highlights`, `shadows`, `vignette`(-1~1), `sharpen`, `grain`, `faded`(0~1), 그리고 `filter` 하나: `{"id": "teal", "amount": 0.8}`. id는 clear, airy, vivid, sunny, cream, rose, cold, forest, teal, dusk, night, neon, cinema, retro, washed, sepia, grey, noir입니다. `chroma`는 그린 스크린 같은 색을 없앱니다: `"#1eb442"` 또는 `{"color": "#1eb442", "strength": 0.4, "feather": 0.1, "shadow": 0}`.
- `speed`는 0.1부터 100까지입니다. `curve`는 중간에 바뀌는 속도로, montage, hero, bullet, jump, flashin, flashout 또는 [클립 안의 위치, 0.1~10의 속도] 점 `[[0, 1], [0.5, 4], [1, 1]]`을 씁니다. 4배까지는 음높이가 그대로이며 `pitch: true`면 함께 바뀝니다. `beats`는 곡, 소리, 영상의 박자이며 영상 전체의 초로 적습니다. 찍혀 있는 박자는 `show`에 나옵니다.
- 모양이 `pen`인 마스크에는 `points`를 줍니다. `[x, y]`, 굽힐 때는 `[x, y, 들어오는 x, y, 나가는 x, y]`를 3~40개, 클립 중심에서 짧은 변 기준으로 적습니다.
- `compound`(`clips`, `name`)는 여러 클립을 자체 트랙을 가진 하나의 클립으로 만들며, 영상처럼 모양을 바꿀 수 있습니다. `inside`(`clip`, `ops`)는 안의 내용을 바꿉니다. 시각은 복합 클립의 시작부터 세고, 복사본도 모두 바뀝니다. `dissolve`(`clip`)는 트랙으로 되돌립니다. 안의 내용은 `show`의 `inside`에 나옵니다.
- `acemusic project captions PROJECT --by NAME`은 말한 내용을, `--lyrics`를 붙이면 가사를 받아써 별도의 트랙에 텍스트로 놓습니다(`--clip`, `--language`, `--clear`).
- `join`은 바로 앞에서 끝나는 클립에서 이 클립으로 넘어가는 전환입니다: `{"id": "dissolve", "length": 0.5}`. 컷 앞뒤에 절반씩 걸치며 어느 클립도 짧아지지 않습니다. dissolve, black, white, blur, near, far, left, right, up, down, spin, cover, coverup, wipe, wipeleft, circle, blinds, tear, cells를 쓸 수 있습니다. 사이에 빈틈이 있으면 전환이 없습니다.
- 변경을 한 묶음 할 때마다 바뀐 시각의 화면을 확인하십시오(`--at 3.1,3.3,6`). `--dry-run`은 어떤 일이 일어날지만 알려 줍니다. `undo --by NAME`은 자신의 마지막 변경만 되돌리고 다른 작업은 그대로 둡니다.

<a id="speech-sounds-music-pictures-and-videos-made-on-the-timeline"></a>

### 타임라인에서 음성, 효과음, 음악, 그림, 영상 만들기

`make`는 이 컴퓨터의 모델이나 온라인 모델에 클립을 요청해 원하는 자리에 놓습니다. 자리는 바로 잡히므로 다른 에이전트는 주변에서 계속 작업할 수 있고, 완성되면 그 자리에 나타납니다.

```sh
acemusic project make PROJECT                               # which models are here: speech, sound, picture, video, music
acemusic project make PROJECT storyboard.json --by Visuals --no-wait --json
acemusic project make PROJECT --clip CLIP "Other words"     # make a clip again; without words, another try
```

```json
[{"kind": "picture", "text": "A red boat in a harbour at dawn, wide shot", "start": 0, "as": "boat"},
 {"kind": "video", "text": "The boat leaves the harbour, slow push in", "from": "$boat", "as": "leaves"},
 {"kind": "video", "text": "The boat reaches open water", "from": "$leaves"},
 {"kind": "speech", "text": "Every morning the harbour wakes before the town.", "start": 1},
 {"kind": "sound", "text": "gulls and water against wood", "seconds": 8, "start": 0}]
```

- 한 목록의 클립은 `start`가 없으면 트랙에 차례로 놓입니다. 음성의 길이는 문장이 정하며 뒤의 대사가 따라 움직입니다. 나머지는 `seconds`로 정합니다.
- `from`은 영상이 무엇으로 시작할지 정합니다: 영상의 한 시각, 프로젝트의 그림 파일, 또는 목록에서 앞선 클립의 `$name`(아직 만드는 중이어도 됨). 영상 뒤에서는 마지막 프레임에서 이어지므로 인물과 장소가 장면마다 비슷하게 유지됩니다. `last`는 끝 화면이며 지원하는 모델에서만 쓸 수 있습니다.
- `make`는 모두 끝날 때까지 기다립니다. `--no-wait`를 쓰면 바로 돌아오고, `show`에서 만드는 중인 것과 실패한 것을 볼 수 있습니다. `--cancel CLIP`은 하나를 멈춥니다.
- 만든 결과는 모두 파일에 남습니다. `{"op": "swap", "clip": ID, "source": {"kind": "video", "file": "name (2)"}}`로 다른 결과로 바꿔도 모양 설정은 유지됩니다.
- 온라인 모델의 비용은 사용자에게 청구되며 `--paid`가 없으면 거부됩니다. 무엇을 만들지 알리고 분명한 동의를 받은 뒤에만 쓰십시오.

<a id="pictures-drawn-by-code"></a>

### 코드로 그리는 화면

`code` 클립은 어느 순간의 프레임이든 그리는 JavaScript이므로 영상처럼 자르고, 옮기고, 바꿀 수 있습니다.

```json
{"op": "place", "source": {"kind": "code", "name": "pulse", "code": "function draw(canvas, at) { const page = canvas.getContext('2d'); page.fillStyle = '#0b0d14'; page.fillRect(0, 0, at.width, at.height); page.fillStyle = '#ff8f3f'; page.beginPath(); page.arc(at.width / 2, at.height / 2, at.height * (0.1 + 0.2 * at.sound.bass), 0, 7); page.fill(); }"}, "start": 0, "length": 8}
```

- `at`에는 `time`과 `seconds`(클립 기준), `progress`(0~1), `frame`, `fps`, `width`, `height`, `sound`(`level`, `bass`, `mid`, `high`, `beat`: 클립 아래 곡의 값이며 약 0~1)가 있습니다. `setup(canvas, at)`은 시작 전에 한 번 실행됩니다. `clamp`, `lerp`, `ease`, `random(n)`을 쓸 수 있습니다. 캔버스는 셰이더용 `webgl2`도 지원합니다.
- 이전 프레임에 기대지 말고 `at`만으로 그리십시오. 프레임은 순서 없이 요청됩니다. `Math.random()`은 같은 프레임에서 같은 수를 돌려줍니다. 크기는 `at.width`와 `at.height`에 대한 비율로 쓰십시오.
- 다른 것과 분리되어 실행되며 네트워크, 파일, 페이지에 접근할 수 없습니다. 그림과 영상은 별도의 트랙에 놓으십시오. 프로그램의 오류는 `look`이 돌려줍니다.
- 다른 프로그램(Blender, Python, Three.js)으로 만드는 영상은 MP4로 렌더링한 뒤 `add`로 추가하십시오.

<a id="several-agents-on-one-film"></a>

### 여러 에이전트가 한 영상을 만들 때

에이전트마다 맡을 부분, 고유한 `--by` 이름, 전용 트랙이나 시간 구간을 주십시오. 같은 프로젝트에서 동시에 작업합니다.

1. 한 에이전트가 프로젝트를 만들고, 계획(구간, 분위기, 역할)을 쓰고, 파일을 추가합니다. 나머지는 `join PROJECT --by NAME --doing "Titles"`로 참여합니다.
2. 흔한 역할: **Cutter**(어떤 화면을 언제, 박자에 맞춰), **Titles**(텍스트와 가사), **Visuals**(코드 클립, 테마, 생성한 그림), **Sound**(목소리, 효과음, 음량, 페이드, 스템), **Reviewer**(보기만 하고 바꿀 점을 시각과 함께 알림).
3. 모두 먼저 `show`를 읽고 그 `revision`을 `--base`로 넘깁니다. 서로 다른 클립의 변경은 모두 남습니다. 그 뒤에 다른 누군가가 같은 클립을 바꿨다면 변경은 거부되고, 응답에 클립의 현재 상태가 나옵니다. 그대로 반복하지 말고 다시 판단하십시오.
4. `look`은 공유됩니다. 같은 시각을 요청한 에이전트는 같은 그림을 바로 받습니다. `changes PROJECT --since N`은 누가 무엇을 했는지 알려 줍니다.
5. `export` 전에 Reviewer가 영상 전체를 확인합니다.

<a id="change-or-reuse-songs"></a>

## 곡 수정 및 재사용

| 작업 | 명령 |
| --- | --- |
| 라이브러리 목록 조회 | `acemusic list --json` (전체 조회는 `--limit 0`) |
| 상세 정보, 계획, 가사, 악보 조회 | `acemusic show ID --json` 또는 `--lyrics`, `--score`, `--caption` |
| 곡의 악보 가져오기(악보가 없으면 채보) | `acemusic score ID -o song.abc` |
| MIDI 또는 MusicXML로 내보내기 | `acemusic score ID -o song.mid` 또는 `-o song.musicxml` |
| 처음 30초는 유지하고 나머지를 다시 생성 | `acemusic retake ID --at 30 -o new.flac` |
| 오디오를 다른 형식으로 다시 저장 | `acemusic export ID -o song.mp3` |
| 오디오 파일을 라이브러리에 추가 | `acemusic upload song.mp3 --json` (태그에서 제목과 가사를 가져옵니다) |
| 업로드한 곡의 설명 또는 가사 작성 | `acemusic edit ID --description "…" --lyrics-file words.txt` |
| 현재 곡 일시 중지, 재개, 중지 | `acemusic pause`, `acemusic resume ID -o song.flac`, `acemusic stop` |
| 서비스의 현재 작업 확인 | `acemusic ps --json` |
| 새 릴리스가 게시되었는지 확인 | `acemusic update --json` |
| 선택한 백엔드에서 4곡으로 벤치마크 실행 | `acemusic profile --json -o report.json` |
| 선택한 백엔드에서 정밀도, 스트리밍, AR 동시 생성 비교 | `acemusic profile --full --json` |
| 벤치마크 보고서 조회 또는 비교 | `acemusic profile --list` 또는 `acemusic profile --show latest --compare ID --json` |
| M5 Max 실측 기준 결과 조회 또는 전체 보고서 내보내기 | `acemusic profile --show reference` 또는 `acemusic profile --show latest -o report.md` |
| 서비스를 중지하고 모델 메모리 해제 | `acemusic service stop --json` |

`--concurrency N`(2–4)을 요청하지 않으면 곡은 한 번에 하나씩 생성됩니다. 이 옵션을 지정하면 대기열에 있는 새 곡 중 동시 생성 수와 샘플링 설정이 같은 곡들을 함께 생성할 수 있습니다. Apple silicon 및 Linux GPU의 vLLM 언어 모델에서 지원합니다. 이 옵션은 다른 요청과 함께 생성할 수 있도록 허용하며, N곡을 만드는 옵션은 아닙니다. 그 외에는 `run`이 차례를 기다립니다. 동시에 생성 중인 특정 곡을 일시 중지하거나 중지하려면 곡 ID를 지정합니다. 곡은 라이브러리에 보관되며, 서비스 주소(기본값 http://127.0.0.1:23765)의 웹 페이지에도 표시됩니다.

`stop`은 곡 생성을 중지하고, 서비스는 실행 상태로, 모델은 로드된 상태로 유지합니다. 사용자가 서비스를 종료하거나 모델 메모리를 해제하려면 `service stop`을 사용합니다. 이 명령은 `ACEMUSIC_HOST`로 선택한 서비스를 대상으로 정상 종료를 위한 정리 작업을 요청하고, 서비스가 응답을 멈출 때까지 기다립니다. `run`이 터미널을 사용 중일 때는 다른 터미널이나 에이전트/스크립트에서 `pause ID` / `stop ID`를 사용합니다. 웹 버튼도 동일한 곡별 HTTP 엔드포인트를 사용합니다. `run` 실행 중 Ctrl-C를 누르면 클라이언트가 종료 코드 130으로 종료되고 해당 곡 생성도 중지됩니다. 서비스 종료와 시간 초과에 대해서는 [서비스 가이드](references/service.md)를 참조합니다.

스크립트에서 결과를 처리하려면 `--json`과 함께 오디오 저장 경로를 명시합니다. 표준 출력에 바이너리 오디오와 JSON이 섞이지 않게 합니다. 결과 처리, 부분 내보내기, 재개, 특정 지점부터 다시 생성에 대해서는 [작업 흐름](references/workflows.md)를 참조합니다.

<a id="when-something-fails"></a>

## 문제 해결

- `Error: could not reach the ACE Music service`: `ACEMUSIC_HOST`가 `acemusic serve`를 실행하지 않는 다른 컴퓨터를 가리키고 있습니다.
- `The service could not load its models`: `~/.config/acemusic/service.log`를 확인합니다. 보통 `models/` 폴더가 없거나 메모리가 부족할 때 발생합니다.
- `A cover needs SheetSage2`: 출력된 절차에 따라 사용자가 설치합니다.
- 다른 사람이 곡을 일시 중지하면 `run`은 종료 코드 1로 종료하고 `resume` 안내를 표시합니다. 곡 생성이 중지되면 생성된 부분의 오디오를 내보낼 수 있도록 `export` 안내를 표시하고 종료합니다.

<a id="more"></a>

## 더 알아보기

- 모델 선택, 서비스 수명 주기, 설정, 문제 해결: [references/service.md](references/service.md)
- 생성, 커버, 제어, 스크립트 출력 규약: [references/workflows.md](references/workflows.md)
- 모든 명령과 옵션: [references/cli.md](references/cli.md)
- 서비스와 직접 통신하는 프로그램을 위한 명령줄 클라이언트의 HTTP API: [references/http-api.md](references/http-api.md)
