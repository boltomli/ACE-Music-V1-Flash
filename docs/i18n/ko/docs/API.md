# HTTP API

[English](../../../API.md) · [简体中文](../../zh/docs/API.md) · [日本語](../../ja/docs/API.md) · 한국어

모델을 메모리에 유지하는 서비스는 이 컴퓨터에서 HTTP 요청에 응답합니다. 웹 페이지, 데스크톱 앱, `acemusic` 명령은 모두 여기에 설명된 API를 사용하므로, 직접 만든 프로그램에서도 같은 작업을 할 수 있습니다.

- [기본 사항](#basics)
- [전체 예제](#a-complete-example)
- [서비스 상태](#service-state)
- [곡 만들기](#make-a-song)
- [곡 생성 상황 확인](#follow-a-song)
- [오디오 가져오기](#get-the-audio)
- [곡 제어](#control-a-song)
- [악보와 커버](#scores-and-covers)
- [그림](#pictures)
- [뮤직비디오](#music-videos)
- [프로젝트](#projects)
- [스템](#stems)
- [라이브러리](#library)
- [프롬프트](#prompts)
- [설정](#settings)
- [성능 프로필](#performance-profile)
- [오류](#errors)

<a id="basics"></a>

## 기본 사항

| | |
| --- | --- |
| 주소 | `http://127.0.0.1:23765`입니다. 다른 프로그램이 이 포트를 사용 중이면 23784까지 차례로 확인하여 다음 빈 포트를 사용합니다. `acemusic ps`로 사용 중인 주소를 확인할 수 있습니다. |
| 접속 범위 | 서비스는 이 컴퓨터에서 오는 연결만 받습니다. 로그인이나 키는 없습니다. 다른 컴퓨터에서 사용하려면 SSH 터널 등의 방법으로 직접 포트를 전달해야 합니다. 페이지는 AudioWorklet으로 오디오를 스트리밍하는데, 브라우저는 `https`나 `localhost` 페이지에서만 AudioWorklet을 제공합니다. `localhost`로 여는 SSH 터널에서는 실시간 재생이 유지되지만, 다른 주소의 일반 `http`에서는 버퍼에 받은 오디오만 재생합니다. |
| Host와 Origin | 브라우저에서 연 웹 페이지가 API에 접근하지 못하도록, 서비스는 `Host`가 `localhost`, `127.0.0.1`, `[::1]`인 요청(포트는 무관)에만 응답하고, `Origin`이 다른 사이트인 `POST`는 거부합니다. `curl` 같은 명령줄 도구와 SSH 터널(`ssh -L`)에는 추가 설정이 필요 없습니다. 리버스 프록시는 루프백 `Host`를 보내거나, 서비스를 시작할 때 자신의 이름을 `ACEMUSIC_ALLOWED_HOSTS`에 쉼표로 구분해 적어야 합니다. |
| 메서드 | 조회에는 `GET`, 변경에는 `POST`를 사용합니다. 다른 메서드는 사용하지 않습니다. |
| 본문 | 오디오, 이미지, 업로드를 제외한 요청과 응답은 UTF-8로 인코딩된 JSON입니다. 필드가 없는 `POST` 요청은 `{}` 또는 빈 본문을 받습니다. JSON 요청의 크기는 64 kB로 제한됩니다. |
| 시작 | API는 서비스를 시작하지 않습니다. `acemusic service start`를 실행하거나 데스크톱 앱을 열어 서비스를 시작합니다. |

아래 예제에서는 `curl`과 [`jq`](https://jqlang.github.io/jq/)를 사용하며, 주소를 변수에 저장합니다.

```sh
ACE=http://127.0.0.1:23765
```

<a id="a-complete-example"></a>

## 전체 예제

곡 생성을 시작하고 완료될 때까지 기다린 다음 다운로드합니다.

```sh
ID=$(curl -s -X POST $ACE/api/sessions \
  -d '{"caption": "Warm jazz piano, brushed drums", "duration": 30, "seed": 7}' | jq -r .id)

until [ "$(curl -s $ACE/api/sessions/$ID | jq -r .status)" = complete ]; do sleep 2; done

curl -s $ACE/api/sessions/$ID/flac -o piano.flac
```

다음 Python 예제도 같은 작업을 수행하며, 진행 상황을 받는 대로 출력합니다.

```python
import json, time, urllib.request

ACE = "http://127.0.0.1:23765"

def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(ACE + path, data=data)) as reply:
        return json.load(reply)

song = call("/api/sessions", {"caption": "Warm jazz piano, brushed drums", "duration": 30})
seen = 0
while True:
    page = call(f"/api/sessions/{song['id']}/events?since={seen}")
    for event in page["events"]:
        seen = event["seq"]
        if event["event"] == "audio":
            print(f"{event['end'] / 48000:.1f} s of audio")
    if page["status"] in ("complete", "stopped", "failed", "paused"):
        break
    time.sleep(1)

with urllib.request.urlopen(f"{ACE}/api/sessions/{song['id']}/flac") as audio:
    open("piano.flac", "wb").write(audio.read())
```

<a id="service-state"></a>

## 서비스 상태

### `GET /api/identity`

같은 포트를 사용하는 다른 프로그램과 이 서비스를 구별할 수 있습니다.

```json
{"service": "acemusic", "version": "0.4.0", "build": "3f9c2a7be41d8056"}
```

`build`는 서비스가 빌드된 소스를 나타내며, 같은 버전이라도 빌드마다 다릅니다.

### `GET /api/info`

서비스에 로드된 모델과 현재 수행 중인 작업을 반환합니다.

```json
{
  "readiness": "ready",
  "busy": false,
  "current": null,
  "running": [],
  "queued": [],
  "lm_backend": "mlx",
  "flash_precision": "4-bit",
  "audio_backend": "mlx",
  "audio_device": "gpu",
  "can_initialize": true,
  "warmup_seconds": 8.9,
  "sampling_defaults": {
    "plan":  {"temperature": 1.0, "top_k": 30,  "top_p": 0.9,  "penalty": 1.0,   "window": 0},
    "abc":   {"temperature": 0.7, "top_k": 30,  "top_p": 0.9,  "penalty": 1.005, "window": 100},
    "music": {"temperature": 1.0, "top_k": 100, "top_p": 0.95, "penalty": 1.2,   "window": 50}
  }
}
```

| 필드 | 의미 |
| --- | --- |
| `readiness` | 모델을 로드하는 동안은 `warming`, 준비되면 `ready`, 실패하면 `failed`입니다. 성능 측정을 위해 서비스를 시작했으며 아직 모델을 로드하지 않았다면 `cold`입니다. |
| `failure` | `readiness`가 `failed`일 때만 있습니다. `cause`는 이유를 알려 주는 로그의 줄이고, `kind`는 `graphics`(그래픽 메모리), `memory`, `crash`(그래픽 드라이버), `other` 중 하나입니다 |
| `smaller` | 권장 구성으로 시작하지 못했을 때만 있습니다. 실패의 `cause`와 `kind`, 포기한 `steps`(`no_drafter`, `staged`, `precision`), 모델을 다시 시작하는 동안의 `retrying`입니다 |
| `busy` | 곡을 생성 중인지 여부 |
| `current`, `running` | 생성 중인 첫 번째 곡의 ID와 생성 중인 모든 곡의 ID 목록 |
| `queued` | 대기 중인 곡의 ID 목록 |
| `lm_backend`, `flash_precision` | 언어 모델의 런타임과 정밀도 |
| `audio_backend`, `audio_device` | DiT와 오디오 디코더의 런타임 및 장치 |
| `can_initialize` | 이 서비스에서 [`/api/model/initialize`](#post-apimodelinitialize)를 사용할 수 있는지 여부 |
| `sampling_defaults` | 요청에서 지정하지 않았을 때 사용하는 언어 모델의 단계별 샘플링 설정 |

`readiness`가 `ready`가 아닐 때 모델이 필요한 요청을 보내면 상태 코드 503으로 응답합니다.

### `GET /api/startup`

모델 로드 과정을 반환합니다. 모델마다 `name`, `path`, `backend`, `status`(`loading`, `loaded`, `failed`), 측정된 소요 시간인 `seconds`, 실패 시의 `error`가 포함된 항목이 하나씩 있습니다. 또한 구성 요소별 예열 시간(초)인 `warmup`, `hardware`(장치, GPU, 전체 메모리와 사용 가능한 메모리), `models_root`, `readiness`, 지금까지의 총 소요 시간인 `seconds`를 반환합니다.

### `GET /api/launch`

감지된 하드웨어, 해당 하드웨어의 권장 구성, 이번 실행에 적용된 설정을 반환합니다.

모델 전환 실패 후 이전 선택을 복원하면 응답에 `model_restored: true`가 포함됩니다. 선택 필드 `log`는 서비스 로그 경로입니다. 어댑터 로드 오류는 `lora_error`에 별도로 표시됩니다.

```json
{
  "hardware": {"os": "macos", "arch": "aarch64", "ram_bytes": 51539607552, "unified_memory": true,
               "gpus": [{"index": 0, "vendor": "apple", "name": "Apple M5 Max", "total_bytes": 51539607552}]},
  "recommended": {"runtime": "mlx", "tier": "Apple Max and Ultra", "precision": "int4", "staged": false},
  "mode": "auto",
  "applied": {"staged": false},
  "notes": []
}
```

### `POST /api/launch`

더 가벼운 구성으로 바뀌었거나 시작에 실패한 뒤 `{"recommended": true}`를 보내면 권장 구성으로 서비스를 다시 시작합니다(202, `{"restarting": true}`).

### `GET /api/logs`

**설정** › **로그 및 피드백**에 표시되는 서비스 로그의 끝부분입니다. `errors=1`은 오류를 보고하는 줄만 반환합니다. 모든 줄에서 사용자 이름, 개인 폴더, 이메일 주소, 키가 제거됩니다.

```json
{
  "available": true,
  "system": [["ACE Music", "0.4.0"], ["System", "macOS 26.3 · arm64"]],
  "lines": [{"text": "13:03:30.439 | SUCCESS | engine | models ready", "error": false}]
}
```

서비스가 터미널에서 실행되면 `available`은 false이며, 이때 로그는 터미널에 표시됩니다. `GET /api/logs/export`는 서비스, 설치 프로그램, 모델 프로세스의 더 긴 로그를 같은 방식으로 정리해 하나의 텍스트 파일로 반환합니다. `--tunnel`로 시작한 서비스에는 이러한 경로가 없습니다.

### `GET /api/service/config`

서비스를 시작할 때 사용한 옵션을 문자열로 반환합니다(`models`, `out`, `staged`, `bits`, `backend`, `lm-backend`, …). `acemusic service start`는 이 정보를 읽어 실행 중인 서비스의 옵션이 명령에 지정된 옵션과 일치하는지 확인합니다.

### `POST /api/model/wake`

`readiness`가 `cold`일 때 모델 로드를 시작합니다. `{"accepted": true}`로 응답합니다.

### `POST /api/model/initialize`

`{"weight_bits": 4}`와 같이 비트 수를 지정하여 언어 모델을 4, 8 또는 16비트로 다시 로드합니다. MLX 백엔드에서 생성 중이거나 대기 중인 곡이 없을 때 사용할 수 있습니다. 응답의 상태 코드는 202이며 본문은 `/api/info`와 같습니다. `readiness`가 다시 `ready`가 될 때까지 `/api/info`를 조회합니다. 로드된 정밀도는 설정 파일에 `mlx_bits`로 저장되며, 다음 시작 시 `--bits`를 지정하지 않으면 같은 정밀도로 다시 로드됩니다.

### `POST /api/shutdown`

서비스를 중지하고 모델이 사용하던 메모리를 해제합니다. 응답의 상태 코드는 202이며 본문은 `{"shutting_down": true}`입니다. 이후 서비스는 새 곡 요청을 받지 않고, 생성 중인 곡의 상태가 저장되도록 한 다음 모델 프로세스를 종료합니다. 요청이 수락된 시점에는 서비스가 아직 실행 중일 수 있습니다. 포트가 연결을 거부하면 서비스가 종료된 것입니다.

```sh
curl -s -X POST $ACE/api/shutdown
```

<a id="make-a-song"></a>

## 곡 만들기

### `POST /api/sessions`

곡 생성을 시작합니다. 필수 필드는 `caption`뿐입니다.

```sh
curl -s -X POST $ACE/api/sessions -d '{
  "caption": "Synth pop, bright female vocal, 118 BPM",
  "lyrics": "[Verse]\nNeon on the water\n\n[Chorus]\nStay a little longer",
  "duration": 150,
  "seed": 42,
  "abc": true
}'
```

```json
{
  "id": "71e7e6b03f0445e683e8959004475084",
  "status": "running",
  "options": {"caption": "Synth pop, bright female vocal, 118 BPM", "duration": 150, "seed": 42, "abc": true},
  "song": {"title": "Synth pop, bright female vocal, 118 BPM", "rating": 0, "workspace": "default",
           "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=draft"},
  "batch": ["71e7e6b03f0445e683e8959004475084"]
}
```

`options`에는 요청에 모든 기본값을 채운 결과가 반환됩니다. 다른 곡을 생성 중이면 `status`는 `queued`입니다. `batch`는 이 요청으로 생성을 시작한 모든 곡의 ID 목록입니다.

| 필드 | 유형 | 의미 |
| --- | --- | --- |
| `caption` | 텍스트 | 곡이 어떤 느낌으로 들려야 하는지 설명합니다. 스타일, 악기, 분위기, 목소리, 템포 등을 지정합니다. |
| `lyrics` | 텍스트 | `[Verse]` 등의 구간 태그가 포함된 가사입니다. 연주곡은 비워 둡니다. |
| `duration` | 초 | 생략하면 길이를 자동으로 정합니다. ACE-Step과 YuE2에는 `-1`도 쓸 수 있습니다. Flash는 0.08~600초, YuE2는 1~360초의 정수, ACE-Step 1.5는 10~600초, 1.0은 10~240초를 받습니다. |
| `yue2_cot` | 텍스트 | 기본 YuE2 전용입니다. `full`은 멜로디와 코드를, `melody`는 멜로디만 계획하고, `off`는 ABC를 건너뜁니다. 기본값은 새 곡에서 `full`, 악보를 제공하면 `melody`입니다. 악보를 쓰려면 `full` 또는 `melody`여야 합니다. |
| `max_duration` | 초 | 길이의 상한입니다. `max_duration`이 더 작으면 `duration`도 이 값으로 제한됩니다. |
| `seed` | 정수 | 샘플링에 사용할 난수 시드입니다. 생략하거나 음수를 지정하면 서비스가 시드를 무작위로 선택하여 `options.seed`로 반환합니다. |
| `abc` | 불리언 | `true`: 음악을 생성하기 전에 악보를 작성합니다. |
| `music` | 불리언 | `false`: 악보만 작성하고 오디오는 생성하지 않습니다. |
| `score` | 텍스트 | 모델이 악보를 직접 작성하는 대신 따라야 할 ABC 악보입니다. 악보의 템포, 조성, 박자를 계획에 반영합니다. |
| `reference_id` | 텍스트 | ACE-Step 1.5 전용입니다. 오디오가 있는 완성된 라이브러리 곡의 전체 ID를 지정하면 녹음에서 바로 커버를 만듭니다. `score`와 `abc`는 생략합니다. |
| `score_octaves` | -2~2 | `score`의 보컬 성부를 옥타브 단위로 옮긴 뒤 그 악보를 따릅니다. 다른 목소리로 커버할 때 씁니다. `1`이면 남성 곡을 여성이, `-1`이면 그 반대로 부릅니다. 곡에는 옮긴 악보가 저장됩니다. |
| `score_semitones` | -12~12 | `score` 전체를 반음 단위로 조옮김한 뒤 그 악보를 따릅니다. 조표, 모든 음표, 코드 이름이 함께 옮겨집니다. 남성 곡을 여성이 부를 때는 4도나 5도(5 또는 7) 올리는 경우가 많습니다. |
| `voice` | 곡 ID | Flash 전용. 이 곡의 목소리로 부릅니다. 목소리 클립을 먼저 만들어야 합니다([참조 클립](#post-apisessionsidreference)). `lyrics`와 `music`이 필요하고 `score`는 받지 않으며 `abc`를 켭니다. |
| `style` | 곡 ID | Flash 전용. 이 곡의 스타일을 따릅니다. 스타일 클립을 먼저 만들어야 합니다 |
| `style_slot`, `style_turn` | 불리언 | 스타일 클립을 프롬프트의 참조 슬롯(기본값 `true`), 이전 채팅 턴(기본값 `false`) 또는 둘 다로 줍니다 |
| `bpm`, `keyscale`, `timesignature` | 숫자, 텍스트, 텍스트 또는 숫자 | 계획의 템포, 조성(`"B♭ major"`), 박자(`"3/4"` 또는 마디당 박 수. `6`만 쓰면 6/8)를 덮어씁니다. 모델이 쓰는 악보도 같은 값으로 시작합니다. `score`를 주면 그 악보를 지정한 `bpm`으로 바꿉니다. |
| `language` | 텍스트 | 보컬 언어를 `en`, `ko` 같은 코드 하나로 지정하며, 계획에 그대로 기록됩니다. |
| `plan_caption` | 텍스트 | 모델이 계획에 쓰는 설명을 대신할 설명으로, 최대 2048자입니다. 음악 토큰과 DiT가 이 설명을 따르며, 이때 `metadata.condition.caption_source`는 `given`입니다. `N/A` 같은 자리 표시자와 `</think>` 같은 모델 표시는 거부됩니다. |
| `plan_caption_prompt` | 불리언 | `true`: 계획 이후의 악보와 음악 단계도 `caption` 대신 `plan_caption`을 읽습니다. `plan_caption`이 필요하며, 설명과 가사, 그 제목을 합쳐 4096자 이내여야 합니다. 기본값은 `false`입니다. |
| `streaming` | 불리언 | Flash의 기본값은 `true`입니다. ACE-Step 1.5는 `true`로 설정하면 스트리밍할 수 있습니다. YuE2와 ACE-Step 1.0은 전체 곡 생성만 지원합니다. |
| `think` | 불리언 | ACE-Step 1.5 전용. `false`: 언어 모델은 음악 토큰 없이 계획만 쓰고, DiT가 그 계획으로 곡 전체를 만듭니다. 스트리밍과 `reference_id`는 쓸 수 없습니다. 기본값 `true`. |
| `batch` | 정수 | 생성을 시작할 곡 수입니다. 시드는 `seed`, `seed + 1`, …로 지정됩니다. |
| `concurrency` | 1~4 | 대기열에 있는 새 곡을 동시에 몇 곡까지 생성할지 지정합니다. 기본값은 1입니다. |
| `workspace` | 텍스트 | 곡을 저장할 라이브러리 워크스페이스의 ID입니다. |
| `sampling` | 객체 | 언어 모델의 단계별 샘플링 설정입니다(`plan`, `abc`, `music`). 예: `{"music": {"temperature": 0.9, "top_k": 80}}`. 필드는 `temperature`, `top_k`, `top_p`, `penalty`, `window`입니다. |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | | 각각 DiT 솔버(`ab3`, `euler16`), 스텝 수, 가이던스, 윈도우 이음매에서 다시 계산할 프레임 수, 악보 갱신당 마디 수입니다. 기본값은 평가에 사용한 레시피입니다. |
| `audiocpp_options` | 객체 | 선택한 audio.cpp 모델의 옵션입니다. [CLI와 API](AUDIOCPP.md#cli-and-api)를 참고하세요. |

곡의 `status`는 다음 중 하나입니다.

| 상태 | 의미 |
| --- | --- |
| `created`, `queued` | 요청이 수락되어 대기 중입니다. |
| `running` | 생성 중입니다. |
| `pausing`, `paused` | 각각 일시 중지가 요청된 상태와 일시 중지된 상태입니다. `resume`으로 생성을 계속합니다. |
| `stopped` | 도중에 중지되었습니다. 생성된 내용은 보관됩니다. |
| `complete` | 완료되었습니다. |
| `failed` | 오류로 종료되었습니다. 마지막 `error` 이벤트에 이유가 있습니다. |

<a id="preview-and-edit-a-flash-plan"></a>

### Flash 플랜 미리보기와 편집

악보 없이 `"abc": false`와 `"music": false`를 지정해 설명을 보내면 오디오가 없는 라이브러리 항목이 만들어집니다. 마지막 `metadata` 이벤트를 읽으세요. 곡을 만들려면 원래 `caption`, 가사, 실제로 사용된 시드로 새 요청을 보냅니다. 플랜의 설명을 `plan_caption`에 복사하고 `language`, `bpm`, `duration`, `keyscale`, `timesignature` 중 원하는 항목을 지정합니다. 생략한 항목은 Flash가 정합니다. `music`을 true로 설정하고, `abc`는 별도로 선택합니다.

웹 페이지는 UTF-8 JSON 파일을 내보냅니다. 이 파일의 `format`은 `acemusic-generation-inputs`, `version`은 1이며, 객체 두 개가 들어 있습니다.

- `options`에는 한 곡을 만드는 Flash 직접 입력이 담기며, 편집한 플랜 항목과 숫자 시드도 포함됩니다. 초안을 내보내면 무작위 시드가 실제 값으로 정해져 양식에 표시됩니다.
- `runtime`에는 `model`(`flash`)과, 알 수 있는 경우 정밀도, 루프 깊이, 윈도우 설정이 기록됩니다. 가져올 때 이 설정은 로컬 값을 그대로 유지합니다. LoRA를 사용 중이면 `name`, `sha256`, `scale`이 담긴 `lora`가 추가됩니다. `lora`가 없거나 null이면 어댑터가 없다는 뜻입니다.

가져올 때는 양식을 바꾸기 전에 파일(최대 64 KiB)과 현재 어댑터의 다이제스트 및 강도를 확인합니다. 어댑터의 로컬 파일 이름은 달라도 됩니다. 가져오기는 생성을 시작하거나 어댑터를 바꾸지 않습니다. 업로드한 곡, 커버, 악보를 제공한 요청은 이 형식으로 내보낼 수 없습니다.

### `GET /api/sessions/{id}`

`batch`를 제외하면 같은 객체를 반환합니다. 포함되는 필드는 `id`, `status`, `options`, `song`(`title`, `rating`, `workspace`, `cover`)입니다.

<a id="follow-a-song"></a>

## 곡 생성 상황 확인

### `GET /api/sessions/{id}/events?since=N`

이벤트와 함께 최신 `progress`를 받으려면 `&progress=1`을 추가하세요. 단계 사이와 완료 후에는 `null`입니다. `stage`는 `first_window`(스트리밍 음악 토큰), `music`(전체 곡 음악 토큰), `dit`(현재 패스의 스텝) 중 하나입니다. `current`를 `total`로 나누면 현재 단계의 진행률을 얻습니다. 길이를 자동으로 정하는 YuE2 곡은 모델이 멈출 때까지 전체 길이를 알 수 없으므로 `total`이 `null`일 수 있습니다. 진행률은 이벤트 번호에 영향을 주지 않습니다.

번호 N 이후의 이벤트를 한 번에 최대 256개까지 곡의 상태와 함께 반환합니다.

```json
{
  "events": [
    {"seq": 1, "event": "status", "status": "running", "seed": 42, "elapsed": 0.0},
    {"seq": 10, "event": "metadata", "elapsed": 1.5,
     "metadata": {"bpm": 118, "keyscale": "A major", "timesignature": 4, "duration": 150,
                  "language": "en", "caption": "…"}},
    {"seq": 23, "event": "audio", "start": 0, "end": 215040, "sample_rate": 48000, "elapsed": 9.7}
  ],
  "status": "running"
}
```

`since`를 마지막으로 받은 이벤트의 `seq`로 설정하여 폴링합니다. 모든 이벤트에는 `seq`, `event`, `id`가 포함되며, 생성된 곡의 이벤트에는 곡 생성 시작 후 경과 시간(초)인 `elapsed`도 포함됩니다.

| `event` | 필드 | 의미 |
| --- | --- | --- |
| `status` | `status` | 곡의 상태가 변경되었습니다. 첫 번째 이벤트에는 `seed`가, 마지막 이벤트에는 `samples`가 포함됩니다. |
| `metadata` | `metadata` | 계획 정보: `bpm`, `keyscale`, `timesignature`, `duration`, `language`, `caption` |
| `abc` | `text` | 지금까지 작성된 악보 |
| `abc_final` | `text` | 완성된 악보 |
| `lm_progress` | `stage`, `tokens`, `seconds` | 현재 단계(`plan`, `abc` 또는 `music`)에서 지금까지 작성한 토큰 수입니다. 새 이벤트의 값이 이전 값을 대체하므로 합산하지 않습니다. |
| `stage_end` | `stage`, `reason`, `seconds`, `tokens` | 한 단계가 완료되었습니다. |
| `dit`, `decoder` | `start`, `end`, `seconds` | 윈도우 하나가 DiT 또는 오디오 디코더 처리를 마쳤습니다. `start`와 `end`의 단위는 프레임이며, 초당 25프레임입니다. |
| `audio` | `start`, `end`, `sample_rate` | `start`부터 `end`까지의 샘플을 가져올 수 있습니다. |
| `first_pcm` | `samples` | 첫 오디오가 준비되었습니다. |
| `fork` | `source`, `seed` | 이 곡은 `source`의 일부를 다시 생성한 곡입니다. |
| `warning`, `error` | `message` | |

다른 이벤트가 나타날 수도 있습니다. 알 수 없는 이벤트는 무시합니다. 지금까지 생성된 오디오의 길이는 마지막 `audio` 이벤트의 `end`를 48000으로 나눈 값입니다.

<a id="get-the-audio"></a>

## 오디오 가져오기

### `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg`

곡을 48 kHz 스테레오 파일로 반환하며, 라우드니스를 −16 LUFS로 맞춥니다. 완료된 곡뿐 아니라 일시 중지되거나 중지된 곡도 지금까지 생성된 오디오를 가져올 수 있습니다. 아직 오디오가 없는 곡은 400으로 응답합니다. `/m4a`는 AAC이며 FFmpeg가 필요하지만 Mac에서는 없어도 됩니다.

```sh
curl -s $ACE/api/sessions/$ID/mp3 -o song.mp3
```

### `GET /api/export/formats`

이 컴퓨터에서 쓸 수 있는 다운로드 형식입니다. `formats` 목록의 각 항목에는 `id`(`flac`, `mp3`, `wav`, `m4a`, `opus`, `ogg`), `media`(콘텐츠 유형), `available`, `reason`이 있습니다. `reason`은 `available`이 `false`일 때 무엇이 없는지 알려 주며, 그 밖에는 `null`입니다.

### `POST /api/archives` 및 `GET /api/archives/{name}`

여러 곡의 오디오를 ZIP 파일 하나로 묶습니다. `POST`는 최대 200개의 곡 ID인 `ids`와 `format`(기본값 `flac`)을 받습니다. ZIP이 준비되면 파일을 가져올 주소인 `url`, 들어 있는 곡 수인 `songs`, 오디오가 없거나 내보낼 수 없어 제외한 곡 수인 `skipped`로 응답합니다. ZIP은 한 시간 동안 가져올 수 있습니다.

### `GET /api/sessions/{id}/pcm?start=S&end=E`

곡을 생성하는 동안 재생할 수 있도록 S부터 E까지의 원시 샘플을 반환합니다. 본문은 48 kHz의 32비트 부동 소수점, 리틀 엔디언, 스테레오 인터리브 형식이며 샘플 프레임당 8바이트입니다. 요청 하나로 최대 32초(1 536 000프레임)를 가져올 수 있고, 마지막 `audio` 이벤트의 `end`를 넘을 수 없습니다.

```sh
curl -s "$ACE/api/sessions/$ID/pcm?start=0&end=480000" -o first-10s.f32
ffplay -f f32le -ar 48000 -ch_layout stereo first-10s.f32
```

`mix=preview`는 오디오가 생성되는 대로 반환하며, 곡 생성 중의 기본값입니다. `mix=track`은 최종 라우드니스를 적용한 오디오를 반환하며, 곡이 완료되거나 중지된 후의 기본값입니다.

### `GET /api/sessions/{id}/cover`

곡의 아트워크 이미지입니다. 이미지를 교체하려면 PNG, JPEG 또는 WebP 이미지의 바이트 데이터를 해당 형식의 `Content-Type`과 함께 `POST`로 보냅니다.

<a id="control-a-song"></a>

## 곡 제어

다음 요청은 모두 `{}`를 받아 곡 객체로 응답합니다.

| 요청 | 효과 |
| --- | --- |
| `POST /api/sessions/{id}/pause` | 다음 안전한 지점에서 일시 중지합니다. 상태는 `pausing`을 거쳐 `paused`가 됩니다. |
| `POST /api/sessions/{id}/resume` | 일시 중지된 곡의 생성을 계속합니다. |
| `POST /api/sessions/{id}/stop` | 곡 생성을 종료하고 생성된 내용을 보관합니다. |

### `POST /api/sessions/{id}/retake`

이 곡의 앞부분을 유지하고 나머지를 다시 생성하는 새 곡을 시작합니다. 원본 곡은 유지됩니다. 생성 중인 곡은 먼저 일시 중지하거나 중지합니다.

| 본문 | 유지되는 부분 |
| --- | --- |
| `{"seconds": 30, "seed": 43}` | 오디오의 처음 30초입니다. 자를 위치는 음악 토큰 하나의 길이인 80 ms 단위로 내림합니다. |
| `{"abc_prefix": "X:1\n…", "seed": 43}` | 지정한 악보의 시작 부분에 해당하는 마디들 |

새 곡의 객체로 응답합니다. 새 곡의 `fork` 이벤트에는 원본과 실제로 자른 위치가 표시됩니다.

### `POST /api/sessions/{id}/reference`

완성된 곡에서 새 곡의 `voice` 또는 `style`에 쓸 클립을 만듭니다. 같은 경로에 `GET`을 보내면 이미 있는 클립을 반환합니다.

```json
{"kind": "voice", "start": 48, "lyrics": "the words sung in the clip"}
```

`kind`는 `voice` 또는 `style`입니다. `start`가 없으면 서비스가 부분을 고릅니다. 목소리에는 분리된 보컬과 가사가 필요하며, 가사는 `lyrics` 또는 보컬 인식 결과에서 가져옵니다. 응답에는 `start`, `end`, `seconds`(인코딩에 걸린 시간)가 있고 목소리는 `lyrics`도 있습니다. 빠진 것이 있으면 이유와 함께 상태 400을 반환합니다.

<a id="scores-and-covers"></a>

## 악보와 커버

### `POST /api/sessions/{id}/score`

곡의 악보를 반환합니다.

```json
{"abc": "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|", "source": "song", "seconds": 30.0}
```

악보와 함께 생성한 곡이면 `source`는 `song`입니다. 그 외에는 SheetSage2가 오디오를 채보하며, 응답에 `source: "sheetsage2"`가 포함되고 악보는 곡과 함께 보관됩니다. 곡은 생성이 완료된 상태여야 합니다. SheetSage2가 없으면 상태 코드 409와 `{"error": "Install SheetSage2 first", "install": true}`로 응답합니다.

<a id="make-a-cover"></a>

### 커버 만들기

커버는 다른 곡의 악보를 따라 새로 만든 곡입니다.

```sh
ABC=$(curl -s -X POST $ACE/api/sessions/$ID/score | jq -r .abc)
curl -s -X POST $ACE/api/sessions -d "$(jq -n --arg abc "$ABC" \
  '{caption: "Jazz trio, brushed drums, gentle vocal", score: $abc, duration: 30}')"
```

원곡의 길이를 `duration`으로 지정하고, 가사를 유지하려면 원곡의 가사를 `lyrics`로 지정합니다.

<a id="get-apicover-and-post-apicoversetup"></a>

### `GET /api/cover` 및 `POST /api/cover/setup`

`GET /api/cover`는 SheetSage2의 설정 여부를 `ready`, `folder`, `device`, `error`로 알려 줍니다. `POST /api/cover/setup`에 `{"folder": "/path/to/folder"}`를 보내면 `SheetSage2/`, `MERT-v2-FullSong/`, `.venv/`가 들어 있는 폴더를 확인하고, 정상 작동하면 해당 경로를 저장합니다. 설치 방법은 [COVER.md](COVER.md)에 설명되어 있습니다.

<a id="pictures"></a>

## 그림

아트워크와 영상 클립은 stable-diffusion.cpp로 모델이 생성합니다. 한 번에 그림 하나 또는 클립 하나를 만들며, 음악 모델이 작동하는 동안에는 만들지 않습니다.

| 요청 | 동작 |
| --- | --- |
| `GET /api/pictures` | `models`(`id`, `name`, `license`, `size`, `download`: 더 받아야 할 바이트 수, `installed`, 영상 모델에는 `width`, `height`, `seconds`를 가진 `video`도 있습니다. `online`([온라인 제공업체](APP.md#video-models-of-an-online-service)의 모델이면 true이며, 실행할 `provider`, 클립이 그림으로 끝날 수 있을 때 `last`, `video`의 `lengths`를 포함합니다)), `providers`(각각 `models`, 키 유무를 나타내는 `key`, 우선 사용 여부를 나타내는 `preferred`를 포함하며, 키 자체는 반환되지 않습니다), `problems`(쓸 수 없는 사용자 레시피와 이유), `styles`, 선택된 `model`과 `video_model`, 진행률이 담긴 `install`, 설치된 엔진 `versions`, 사용 중인 `version`, 권장 `recommended_version`, `supported`, 엔진이 없으면 그 이유 `reason` |
| `GET /api/pictures/versions` | 이 컴퓨터용으로 공개된 최신 엔진 버전: `version`, `published`, `size`, `installed`. GitHub에 요청합니다 |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}`, `{"provider": ID, "key": KEY}` | 모델이나 엔진 버전을 다운로드하거나 중지하고, 설치된 것을 선택하거나, 제공업체의 키를 보관합니다(빈 키는 삭제합니다). `{"provider": ID, "prefer": true}`는 해당 제공업체를 우선 사용합니다 |
| `GET /api/encoder` | 업로드한 곡에 쓰는 오디오 인코더: `installed`, `download`(더 받아야 할 바이트 수), `install`(다운로드의 `status`: `running`, `complete`, `cancelled`, `failed` 중 하나, `error`, `bytes`, `bytes_done`) |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | 그 다운로드를 시작하거나 중지합니다. 그동안에도 서비스는 계속 작동합니다 |
| `GET /api/sessions/{id}/pictures` | 곡의 `pictures`(최신순), `used`, 제안 `suggestion`(`style`, `scene`), `status`(`idle`, `waiting`, `drawing`)와 `done`, `total`, `progress`. `error`는 마지막 그리기가 실패한 이유입니다. `?turn=N`은 다른 장면을 제안합니다 |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed", "kind", "from", "last", "seconds", "look"}` | 그리기를 시작합니다. 모든 필드는 생략할 수 있습니다. `count`는 1~8, `shape`는 `square`, `wide`, `tall`입니다. `"kind": "video"`이면 영상 모델이 클립을 만듭니다: 이 컴퓨터에서는 WebM, 온라인에서는 MP4입니다. `from`은 클립이 시작하는 그림 목록이고 `last`는 끝나는 그림이며, 각각 노래의 그림 이름이나 `data:image/jpeg;base64,` 주소입니다. `seconds`는 모델의 `lengths` 중 하나입니다. `style` 없는 `scene`은 그대로 사용되고, `look`은 스타일에 관한 단어만 담으며, 장면은 노래에서 나옵니다 |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 그림을 곡의 커버로 쓰거나 삭제합니다 |
| `POST /api/sessions/{id}/pictures/original` | 곡의 처음 커버로 되돌립니다 |
| `POST /api/sessions/{id}/pictures/cancel` | 그리기를 멈춥니다. 완성된 그림은 남습니다 |

<a id="music-videos"></a>

## 뮤직비디오

뮤직비디오는 페이지가 직접 그리고 인코딩합니다. 서비스는 모델이 쓴 데이터를 건네고 파일을 보관합니다.

| 요청 | 결과 |
| --- | --- |
| `GET /api/sessions/{id}/visuals` | `rate`(초당 25프레임), `tokens`(프레임마다 음악 토큰 하나), `latent`(`rows`, `frames`, `data`: latent를 8비트 값으로 바꿔 행 단위로 base64 인코딩한 것이며 관련된 채널이 서로 붙어 있음), `abc`(작성된 악보), `seconds`(생성에 걸린 초). 업로드한 곡과 다른 모델의 곡은 각 항목이 비어 있고 `latent`는 `null`입니다 |
| `POST /api/sessions/{id}/video?at=N` | 본문(최대 16 MiB)을 새 영상의 N번째 바이트에 씁니다. 0부터 쓰면 처음부터 다시 시작합니다. 이후 조각은 빈틈을 남길 수 없습니다 |
| `POST /api/sessions/{id}/video?finish=N` | N바이트가 모두 도착했으면 영상을 게시하고 `{"video": N}`을 반환합니다 |
| `POST /api/sessions/{id}/video?cancel=1` | 끝나지 않은 영상을 버립니다. 이전에 내보낸 영상은 남습니다 |
| `GET /api/sessions/{id}/video` | 마지막으로 내보낸 MP4 파일 |
| `GET /api/sessions/{id}/video?info=1` | `{"video": bytes}`(파일의 바이트 수), 없으면 `null` |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | `making`도 있으며, `acemusic video`가 요청한 동영상의 진행 정도를 나타냅니다. `done`은 0에서 1까지의 값, `finished` 또는 `error` |
| `GET /api/sessions/{id}/video/edit` | 페이지에서 편집한 내용인 `{"edit": …}`, 또는 `null`. `POST`로 저장 |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 영상에 사용할 사진이나 동영상을 영상 자체처럼 조각으로 추가합니다. `finish=N`은 추가를 끝내고, `cancel=1`은 취소하고, `remove=1`은 삭제합니다 |
| `GET /api/sessions/{id}/video/media` | 추가된 파일. `?file=NAME`을 붙이면 그중 하나 |

<a id="projects"></a>

## 프로젝트

[편집](APP.md#the-editor) 화면의 프로젝트입니다. `ops`의 시간은 초이고, `project` 안의 시간은 48 kHz 샘플 수입니다. 변경하는 쪽은 `by`에 이름을 적습니다.

| 요청 | 결과 |
| --- | --- |
| `GET /api/projects` | 프로젝트 목록. 마지막으로 바뀐 것이 먼저입니다: `id`, `name`, `revision`, `updated`, `width`, `height`, `length`(샘플 수), `clips`(개수), `film`(뮤직비디오의 원래 곡) |
| `POST /api/projects` `{"project", "film"}` | 전체 내용으로 프로젝트를 만듭니다. `id`, `revision`, `project`를 반환합니다 |
| `GET /api/projects/{id}` | 트랙과 클립이 담긴 `project`와 `revision` |
| `GET /api/projects/{id}/outline` | 에이전트를 위한 요약: 트랙, 클립, `length`(초), `files`, `revision`, 작업 중인 `agents`, `making` |
| `POST /api/projects/{id}/edits` `{"ops", "by", "note", "base", "doing", "dry_run", "request"}` | 모든 작업을 실행하거나 아무것도 바꾸지 않습니다. `base`는 판단의 기준이 된 리비전입니다. `dry_run`은 아무것도 바꾸지 않으며, 같은 `request`는 두 번 보내도 한 번만 실행됩니다. `revision`, `changed`, `removed`, `made`, `notes`를 반환합니다. 그 뒤에 다른 누군가가 같은 클립을 바꿨다면 `conflicts`와 `now`를 담아 409를 반환합니다 |
| `POST /api/projects/{id}` `{"base", "by", "note", "set", "tracks", "order", "clips"}` | 페이지가 보내는 내용: 새롭거나 달라진 트랙과 클립을 ID별로 보내고, 사라진 것은 `null`로 적습니다. 충돌하면 위와 같이 409와 `conflicts`를 반환합니다 |
| `POST /api/projects/{id}/undo` `{"by", "revision"}` | `by`의 마지막 변경 또는 `revision`의 변경을 되돌립니다 |
| `GET /api/projects/{id}/changes?since=N` | 리비전 N 이후의 `changes`(각각 `by`와 `note` 포함)와 `revision`, `agents`, `making` |
| `POST /api/projects/{id}/agents` `{"by", "doing"}` | 누가 무엇을 하는지 알립니다. `doing`이 비어 있으면 나갑니다. `GET`은 목록을 반환합니다 |
| `GET /api/projects/{id}/make` | 여기서 만들 수 있는 것(`speech`, `sound`, `music`, `picture`, `video`와 각 모델)과 `jobs` |
| `POST /api/projects/{id}/make` `{"items", "by", "paid"}` | 클립을 1~40개 만들어 제자리에 놓습니다. 바로 `clips`(ID)를 반환하므로 `making`으로 진행 상황을 확인합니다. `paid`가 없으면 온라인 모델은 거부됩니다. `{"cancel": CLIP}`은 하나를 멈춥니다 |
| `GET /api/projects/{id}/look?at=1,2.5` | 영상의 프레임을 JPEG 한 장에 모읍니다. `at`의 시각(최대 48개) 또는 `from`과 `to` 사이의 `count`장입니다. `width`는 프레임 하나의 너비입니다 |
| `POST /api/projects/{id}/export` `{"quality", "fps", "from", "to"}` | 영상을 내보냅니다. `quality`는 480, 720, 1080, 1440, 2160, `fps`는 24, 25, 30, 50, 60입니다(생략하면 프로젝트의 프레임 수). `GET`은 진행 상황을 반환합니다: `done`(0~1), `finished`(바이트 수) 또는 `error` |
| `GET /api/projects/{id}/film` | 내보낸 MP4 |
| `POST /api/projects/{id}/media?file=NAME&at=N` | 파일을 최대 16 MiB씩 나누어 저장합니다. `finish=N`으로 끝냅니다. NAME은 16진수 32자리와 파일 확장자입니다. `GET`은 파일을 반환합니다 |
| `POST /api/projects/{id}/files` `{"file", "name"}` | 저장한 파일을 원래 이름 `name`으로 프로젝트에 등록합니다. `GET`은 목록을 반환합니다 |
| `POST /api/projects/{id}/copy` `{"name"}` | 별도의 프로젝트로 복제합니다. 파일도 따로 가지며 이름은 `name`입니다. `id`와 `revision`을 반환합니다 |
| `POST /api/projects/{id}/sound?at=N` | 완성된 믹스 WAV를 `media`처럼 나누어 받습니다. `format=flac`, `mp3`, `m4a`, `opus`, `ogg`로 그 형식으로 바꾸고, `GET`으로 한 번 받습니다 |
| `POST /api/projects/{id}/delete` `{}` | 프로젝트와 그 파일을 삭제합니다 |

`edits`의 작업과 `make`의 항목은 [에이전트 스킬](../skills/acemusic/guide.md#edit-a-film-on-many-tracks)에 설명되어 있습니다. `look`, `export`, 영상이나 소리 추가에는 서비스가 실행되는 컴퓨터에 Chrome, Edge, Chromium, Brave 중 하나가 필요합니다.

<a id="stems"></a>

## 스템

### `GET /api/sessions/{id}/stems`

곡의 트랙, 그 트랙에서 실행 중인 작업, 작업 종류별로 설치된 audio.cpp 모델을 반환합니다.

```json
{"status": "complete", "model": "htdemucs", "family": "htdemucs", "license": "MIT (Meta Demucs)", "scale": 0.904, "seconds": 8.11,
 "stems": [{"name": "vocals", "file": "vocals.opus", "url": "/api/sessions/ID/stems/vocals.opus", "export": "/api/sessions/ID/stems/vocals/audio", "peak": 0.73, "rms": 0.09, "score": false, "notes": true},
           {"name": "vocals-sung", "url": "/api/sessions/ID/stems/vocals-sung.opus", "export": "/api/sessions/ID/stems/vocals-sung/audio", "peak": 0.56, "rms": 0.08, "score": false, "notes": false,
            "derived": {"from": "vocals", "kind": "svs", "model": "soulx-svs", "family": "soulx_singer", "license": "Apache-2.0", "reference": {"song": "ID2", "track": "vocals"}}}],
 "sections": [{"start": 0.0, "label": "A"}, {"start": 16.8, "label": "B"}],
 "job": {"kind": "svs", "track": "vocals", "status": "complete", "model": "soulx-svs", "output": "vocals-sung", "seconds": 169.06},
 "models": {"htdemucs": {"family": "htdemucs", "backend": "metal", "license": "MIT (Meta Demucs)", "available": true}},
 "tools": {"midi": {"rosvot": {"family": "rosvot", "backend": "metal", "license": "Apache-2.0 (checkpoints), MIT (code)", "available": true}},
           "svc": {"soulx-svc": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}},
           "svs": {"soulx-svs": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}}},
 "transcription": true}
```

`status`는 `none`, `running`, `complete`, `failed`, `cancelled` 중 하나입니다. 스템은 클리핑되지 않도록 `scale`로 Opus에 저장되며, `1 / scale`을 곱해 더하면 원곡이 됩니다. `label`이 같은 구간은 비슷하게 들립니다. 나중의 분리가 실패하거나 취소되면 이전 스템이 남고, `last_attempt`에 무슨 일이 있었는지가 담깁니다. `transcription`은 SheetSage2가 설정되었는지를 나타냅니다. `engine`은 audio.cpp 엔진이 설치되었는지를 나타냅니다. `models`와 `tools`의 각 모델에는 `available`이 있고, false이면 `reason`도 있습니다. `reason`은 `engine`(설치된 audio.cpp 엔진이 없음) 또는 `build`(설치된 엔진이 해당 모델 계열이나 장치를 포함하지 않음)입니다. 가중치가 없는 모델은 목록에 나오지 않습니다. 느린 분리 모델에는 `slow: true`와 `pace`가 있습니다. `pace`는 측정한 환경(Apple Metal의 DeFormer)에서 오디오 1초를 처리하는 데 걸린 초이며, 측정값이 없으면 `null`입니다.

`derived`가 있는 트랙은 스튜디오에서 트랙 `from`으로 만든 것입니다. `kind`가 `svc`면 음색 변환, `svs`면 노래 합성입니다. `notes`는 트랙에 audio.cpp 채보 결과가 있는지를 나타냅니다. `job`은 이 곡의 마지막 트랙 작업(`kind`는 `midi`, `svc`, `svs`)이며, 그 `status`가 `running`인 동안 분리와 다른 작업은 기다립니다. `tools`는 작업 종류별로 설치된 모델과 라이선스를 나열합니다. 각 라이선스는 해당 모델이 만든 결과물에 적용됩니다.

### `POST /api/sessions/{id}/stems`

`{"model": "htdemucs"}`를 보내면 완성된 곡의 분리를 시작하고 실행 중 상태를 반환합니다. `status`가 바뀔 때까지 GET을 폴링하세요. 분리하는 동안에는 상태에 `progress`가, 트랙 작업 중에는 `job.progress`가 있습니다: `{"kind", "steps", "step", "step_index", "stage", "done", "total", "piece", "pieces", "fraction", "started", "step_started", "unit", "advanced", "updated"}`. `total` 중 `done`은 모델이 현재 단계에서 끝낸 청크, 윈도우 또는 구간의 수이며, audio.cpp 엔진이 센 값입니다. `fraction`은 전체 작업 중 끝난 비율이며, 현재 단계에서 작업량을 셀 수 없으면 `null`입니다. 긴 트랙을 여러 조각으로 나눠 모델에 보낼 때는 `pieces` 중 `piece`가 설정됩니다. `unit`은 `done`이 오디오 조각을 셀 때 `chunk`이며 조각마다 걸리는 시간이 거의 같습니다. 모델의 고정된 단계를 셀 때(ROSVOT)는 `phase`이며, 이 값으로 남은 시간을 추정해서는 안 됩니다. `advanced`는 수가 마지막으로 늘어난 시각입니다. 시각은 Unix 초 단위입니다. 설치된 모델이 하나뿐이면 `model`을 생략할 수 있습니다. `POST /api/sessions/{id}/stems/cancel`은 분리나 트랙 작업을 중지합니다.

<a id="tracks"></a>

### 트랙

| 요청 | 기능 |
| --- | --- |
| `GET …/stems/{name}.opus` | 저장된 트랙. `scale`로 저장된 Opus |
| `GET …/stems/{name}/audio.{format}` | 곡의 레벨로 되돌린 트랙을 다운로드 형식으로 반환합니다: `flac`, `mp3`, `wav`, `m4a`(AAC), `opus`, `ogg`(Vorbis) |
| `POST …/stems/{name}/notes` `{"model": "rosvot"}` | `tools.midi`의 audio.cpp 모델로 트랙을 MIDI로 채보합니다. `{name}`이 `mix`면 곡 전체를 채보합니다. 실행 중 상태를 반환하므로 `job.status`가 바뀔 때까지 GET을 폴링하세요 |
| `GET …/stems/{name}/notes` | 보관된 채보 결과: `model`, `family`, `license`, `seconds`, `parts`(`name`, `program`, `drums`, 초 단위 `[start, end, MIDI pitch, velocity]`인 `notes`) |
| `GET …/stems/{name}/notes.mid` | 같은 채보 결과의 표준 MIDI 파일 |
| `POST …/stems/{name}/lyrics` `{"model": "qwen3-asr"}` | `tools.asr`의 audio.cpp 모델로 보컬 트랙의 가사를 받아 적습니다. 선택 항목인 `language`(예: `"Chinese"`)를 지정하면 언어 감지를 건너뜁니다. 실행 중 상태를 반환하므로 `job.status`가 바뀔 때까지 GET을 폴링하세요 |
| `GET …/stems/{name}/lyrics` | 보관된 가사: `model`, `family`, `license`, `seconds`, `language`, `text`, `lines`(초 단위 `start`, `end`와 `text`), `words`(`word`, `start`, `end`) |
| `GET /api/sessions/{id}/timed-lyrics` | 곡의 가사와 시간: `lines`(`row`: `lyrics`의 줄 번호, 0부터. `text`, 초 단위 `start`, `end`, `estimated`), `sung`(부를 줄의 수), `track`(들은 트랙, `vocals` 또는 `mix`. 그 전에는 `null`), `source`(지금 듣게 될 트랙. 오디오가 없으면 `null`), `model`, `language`, `job`(스템과 같음) |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": "qwen3-asr"}` | `tools.asr`의 모델로 곡을 듣습니다. 분리되어 있으면 보컬만 듣습니다. 두 필드 모두 선택 항목입니다. `job.status`가 `running`이 아닐 때까지 GET을 폴링합니다. `stems/cancel`로 멈춥니다 |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 시간이 표시된 가사의 LRC 파일. 아직 시간이 없으면 상태 400 |
| `POST …/stems/{name}/convert` | 보컬 트랙에 다른 목소리를 입히고 멜로디, 가사, 타이밍은 유지합니다. 아래를 참조하세요. 결과는 새 트랙 `{name}-{family}`입니다 |
| `POST …/stems/{name}/sing` | 보컬의 멜로디에 맞춰 다른 목소리로 가사를 다시 부릅니다. 아래를 참조하세요. 결과는 새 트랙 `{name}-sung`입니다 |
| `POST …/stems/references` | 본문은 오디오 파일입니다(최대 50 MB, 10분 미만). 참고 목소리로 쓸 `{"upload": "ref-…"}`를 반환합니다 |
| `POST …/stems/{name}/delete` `{}` | 스튜디오에서 만든 트랙을 삭제합니다. 분리된 스템은 다시 분리하면 바뀝니다 |
| `POST …/stems/save` `{"tracks": [{"name": "drums", "volume": 1.0}, …]}` | 트랙을 각각의 음량(0~2)으로 섞어 라이브러리에 새 곡으로 만들고 반환합니다. `song.studio`에는 원곡과 사용한 트랙이 담깁니다 |

`convert`는 `{"model": "soulx-svc", "reference": {"song": "ID2", "track": "vocals"}, "pitch_shift": 0}`을 받습니다. 참고는 다른 곡의 분리된 트랙이거나 `{"upload": "ref-…"}`이며, `convert`는 그중 가장 큰 30초를 사용합니다. `pitch_shift`는 반음 단위이며 −24부터 24까지입니다.

`sing`은 같은 필드와 함께 부를 가사인 `lyrics`를 받습니다. 생략하면 곡 자체의 가사를 사용합니다. `reference.lyrics`에는 참고가 부르는 가사를 지정합니다. 업로드한 참고에는 필수이며, 라이브러리 곡이면 그 곡의 가사나 받아 적은 가사를 대신합니다. 보컬과 참고의 음표는 ROSVOT으로 읽으므로 ROSVOT이 설치되어 있어야 합니다. 목소리는 참고에서 6~16초 길이의 노래 프레이즈 하나로 정해집니다. 가사는 중국어와 oh, yeah, la 같은 추임새여야 하며, 그 밖의 영어 단어는 거부되고 바꿔야 할 단어 목록이 반환됩니다.

### `POST /api/sessions/{id}/stems/{name}/score`

스템 하나를 SheetSage2로 채보하고 결과를 보관합니다. 응답에는 `abc`와 `notes`가 있으며, `notes`는 `[start, end, MIDI pitch]` 목록이고 시간 단위는 초입니다. GET은 보관된 결과 또는 `{"abc": null}`을 반환합니다.

<a id="library"></a>

## 라이브러리

### `GET /api/sessions`

라이브러리의 곡 목록을 페이지당 20곡씩 반환합니다.

```sh
curl -s "$ACE/api/sessions?q=jazz&sort=newest&offset=0"
```

```json
{
  "sessions": [
    {"id": "71e7e6b03f0445e683e8959004475084", "title": "Evening piano", "caption": "Warm jazz piano",
     "status": "complete", "seconds": 30.0, "seed": 7, "rating": 1, "workspace": "default",
     "updated": 1796208991.9, "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=final"}
  ],
  "more": false
}
```

| 매개변수 | 의미 |
| --- | --- |
| `source` | `source=1`을 추가하면 각 행에 `source`가 포함됩니다. 업로드한 오디오는 파일 이름 없이 `{"upload": true}`를 반환합니다. 생성한 곡은 `model`과 저장된 `step_lm`, `step_dit`, `step_vae` 값을 반환합니다. |
| `q` | 검색할 텍스트 |
| `offset` | 건너뛸 곡 수입니다. `more`가 `true`인 동안 20씩 늘립니다. |
| `sort` | `newest`(기본값), `oldest`, `liked` |
| `workspace`, `playlist` | ID로 지정한 워크스페이스 또는 플레이리스트에 속한 곡만 반환합니다. |

### `POST /api/sessions/{id}/song`

곡의 라이브러리 항목에서 `title`, `rating`(1은 좋아요, −1은 싫어요, 0은 둘 다 아님), `workspace`, `comment`(듣는 사람의 메모, 최대 4000자. 빈 문자열이나 `null`이면 삭제) 중 원하는 필드를 변경합니다. 업로드한 곡은 `caption`과 `lyrics`도 변경할 수 있습니다. 변경된 항목으로 응답합니다. 메모가 있는 곡은 `GET /api/sessions/{id}`에서는 `song.comment`로, 라이브러리 목록의 행에서는 `comment`로 메모를 반환하며, 라이브러리 검색(`q`)에서도 메모를 찾습니다.

```sh
curl -s -X POST $ACE/api/sessions/$ID/song -d '{"title": "Evening piano", "rating": 1}'
```

### `POST /api/library/upload`

오디오 파일을 라이브러리에 추가합니다. 본문은 파일 자체이며 최대 크기는 300 MB입니다. `X-Filename`으로 파일 이름을, `X-Workspace`로 워크스페이스를 지정하며, 두 값 모두 URL 인코딩합니다. 제목, 설명, 가사는 파일의 태그에서 가져옵니다.

```sh
curl -s -X POST $ACE/api/library/upload -H 'X-Filename: original.flac' --data-binary @original.flac
```

<a id="get-apilibrary-and-post-apilibrary"></a>

### `GET /api/library` 및 `POST /api/library`

워크스페이스로 프로젝트를 구분하고, 플레이리스트로 곡을 모읍니다.

```json
{"workspaces": [{"id": "default", "name": ""}],
 "playlists": [{"id": "534613cd7703", "name": "Favourites", "songs": []}]}
```

`POST`는 `action`을 받아 변경 후의 같은 객체로 응답합니다.

| `action` | 기타 필드 |
| --- | --- |
| `create_workspace`, `create_playlist` | `name` |
| `rename_workspace`, `rename_playlist` | `id`, `name` |
| `delete_workspace`, `delete_playlist` | `id` |
| `add_song`, `remove_song` | `id`(플레이리스트), `song` |
| `delete_song` | `id` — 곡과 라이브러리 내의 관련 파일을 영구 삭제하고 모든 플레이리스트에서 제거합니다. 생성이 끝나거나 일시 중지된 후에 실행하세요. |

<a id="prompts"></a>

## 프롬프트

### `GET /examples.json`

기본 제공 예시 200개를 반환합니다. 필드는 `id`, `language`, `family`, `style`, `caption`, `lyrics`입니다.

<a id="get-apiprompts-and-post-apiprompts"></a>

### `GET /api/prompts` 및 `POST /api/prompts`

`GET`은 저장한 프롬프트를 최신순으로 정렬하여 `{"prompts": [...]}`로 반환합니다.

```json
{"id": "m66160a", "created": 1796208994.1, "name": "Evening", "caption": "Warm jazz piano",
 "lyrics": "", "language": "", "style": ""}
```

| `action` | 기타 필드 | 응답 |
| --- | --- | --- |
| `save` | `caption`, `lyrics`, `name`, `language`, `style` | 저장된 프롬프트입니다. 같은 설명과 가사를 다시 저장하면 기존 프롬프트를 반환합니다. |
| `update` | `id`와 변경할 필드 | 프롬프트 |
| `delete` | `id` | |

<a id="settings"></a>

## 설정

<a id="get-apisettings-and-post-apisettings"></a>

### `GET /api/models/installed`

현재 모델 폴더를 로컬에서 확인합니다. `flash`, `step10`, `yue2`는 사용 가능 여부를 나타냅니다. `step15`는 설치된 `[LM, DiT, VAE]` 조합을 반환합니다.

### `GET /api/settings` 및 `POST /api/settings`

`GET`은 사용 중인 폴더를 `{"models": DIR, "audio": DIR}`로 반환합니다.

`POST`에 `{"models": DIR, "audio": DIR}`를 보내면 폴더 설정을 저장하고 해당 폴더를 사용하도록 서비스를 재시작합니다. 응답의 상태 코드는 202이며 본문은 `{"restarting": true}`입니다. 서비스가 선택한 모델에 필요한 파일을 확인합니다. 곡을 생성 중이면 요청이 거부됩니다.

모델을 바꿀 때는 현재 폴더와 저장된 설정을 유지하고 `launch.model`을 `flash`, `yue2`, `ace-step-1.5`, `ace-step-1.0` 중 하나로 지정합니다. [ACE Music API](APP.md#songs-made-online)는 `acemusic-api`로 지정하고 `launch.api_model`을 `acemusic1.0` 또는 `acemusic1.1-preview`로 둡니다. 먼저 API 키가 필요합니다. 1.5는 설치된 조합 하나를 순서대로 `step_lm`, `step_dit`, `step_vae`에 지정합니다.

같은 요청에 선택 사항인 `launch` 객체를 넣어 모델 실행 방식을 저장할 수 있습니다. `{"mode": "auto"}`는 GPU에 맞춰 선택된 구성을 사용합니다. 직접 설정하려면 `{"mode": "manual", …}`에 `precision`, `staged`, `low_vram`, `split_vocab`, `decoder_half` 중 원하는 항목을 지정합니다.

두 모드 모두 `launch.loop_depth`를 1, 2 또는 3으로 설정하여 순환 블록(코어)을 통과하는 횟수를 선택할 수 있습니다. 기본값은 2입니다. 예를 들어 `{"mode":"auto","loop_depth":1}`은 권장 하드웨어 설정을 유지합니다. 설정을 저장하면 코어를 통과하는 각 회차에 별도의 캐시를 할당하도록 워커를 재시작합니다. `GET /api/launch`는 실제 적용된 `loop_depth`와 그 값의 출처를 반환합니다. 터널에서는 `GET /api/info`를 통해 실행 중인 워커의 반복 횟수를 확인할 수 있습니다. 실행 설정은 터널이 연결된 업스트림 서비스에서 로컬로 관리합니다. 서비스를 시작할 때 `--loop-depth`를 지정하면 그 값이 가장 먼저 적용되며, 그다음으로 `ACEMUSIC_LOOP_DEPTH`, 저장된 설정, 기본값 순으로 적용됩니다.

<a id="get-apidesktop-and-post-apidesktop"></a>

### `GET /api/downloads` 및 `POST /api/downloads`

`{"source": "auto"}`: 모델, 엔진, 패키지를 받는 소스이며 `auto`, `official`, `mirror` 중 하나입니다. [다운로드 소스](INSTALL.md#download-sources)를 참고하세요. 저장해도 서비스는 재시작되지 않습니다.

### `GET /api/desktop` 및 `POST /api/desktop`

데스크톱 클라이언트의 창을 최소화하거나 닫았을 때 표시할 것과 이 컴퓨터의 펫입니다. `{"minimized": "pet", "pet": {"id": "cat", "shiny": false, "look": {"size": "s", "colour": "mint", "pattern": "dots", "wear": "bow"}, "number": "7F3K-92QD", "born": "2026-12-28T04:00:00+00:00", "left": 2}}`. `minimized`는 `pet`, `player`, `none` 중 하나입니다. 첫 펫이 부화하기 전에는 `pet`이 null입니다. `left`는 앞으로 다시 뽑을 수 있는 횟수입니다.

`POST`는 `minimized` 또는 `id`, `shiny`, `look`이 있는 `pet`을 받습니다. `pet`은 뽑기 한 번으로 셉니다. 번호와 생일은 서비스가 정하고 네 번째는 거부합니다. 저장해도 서비스는 재시작되지 않습니다.

### `GET /api/update`와 `POST /api/update`

더 새로운 ACE Music이 게시되었는지 알려 줍니다. `GET`은 네트워크에 접속하지 않고 알고 있는 내용을 반환합니다.

```json
{"current": "0.1.0", "auto": true, "auto_download": false, "skipped": null, "checked": true,
 "latest": "0.2.0", "available": true, "notes": null,
 "url": "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/tag/v0.2.0", "error": null}
```

이 서비스가 아직 확인하지 않았으면 `checked`는 false입니다. `latest`, `available`, `notes`, `url`, `error`는 확인 결과와 함께 옵니다. `POST`는 `auto`(시작할 때 확인, `settings.json`의 `check_updates`), `auto_download`(데스크톱 클라이언트가 찾은 릴리스를 스스로 내려받음, `auto_download_updates`, 기본값은 꺼짐)와 `skip`(다시 알리지 않을 버전 또는 `null`, `skipped_update`)을 저장하고, `"check": true`가 있으면 바로 확인합니다. Release의 `latest.json`을 읽고, 없는 Release는 GitHub의 latest-release API를 읽습니다. 요청에는 컴퓨터에 관한 정보가 들어 있지 않습니다. `ACEMUSIC_UPDATE_URL`로 테스트나 미러용 다른 매니페스트를 지정할 수 있습니다.

| 요청 | 결과 |
| --- | --- |
| `GET /api/assistants` | 이 컴퓨터에서 찾은 어시스턴트: `id`, `name`, `connected`. `POST {"id": "claude", "connect": true}`는 해당 어시스턴트에 스킬을 제공하고, `false`는 제거합니다 |
| `GET /api/language` | 이 컴퓨터의 언어 모델과 서버 `pi`의 [온라인 언어 모델](APP.md#online-language-models): `servers`와 그 `models`, 선택된 `chosen`, 다운로드할 수 있는 작사 모델 `library`, 진행 중인 다운로드 `pull`. `starting`이 true인 동안에는 온라인 모델이 더 나올 수 있고, 선택한 온라인 모델이 없어지면 `missing`에 그 이름이 들어갑니다. `POST {"server", "model"}`은 선택, `{"address"}`는 OpenAI 호환 서버 추가, `{"pull"}`은 `library`의 모델을 ID로 다운로드, `{"stop": true}`는 중지합니다 |
| `GET /api/language/providers` | 온라인 언어 모델의 설정: 모델에 연결하는 프로그램 `pi`(`installed`, `pin`은 이 릴리스가 설치하는 버전, `size`, 다운로드 중에는 `done`과 `total`이 있는 `job`, 시작하지 못한 이유인 `error`), 고를 수 있는 `protocols`와 `presets`, 사용자의 `providers`와 그 `models`. 키는 있는지 여부(`key`)만 알려 줍니다. `POST`는 같은 내용을 반환하며 다음 중 하나를 합니다. `{"install": true}`, `{"stop": true}`, `{"uninstall": true}`와 오류 뒤에 다시 시작하는 `{"retry": true}`는 pi용입니다. `{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}`는 제공업체를 바꾸고, `id`가 없으면 추가합니다(생략한 항목은 그대로, 빈 `key`는 키 삭제, `saved`는 그 ID). `{"remove": ID}`는 삭제, `{"find": ID}`는 제공업체에 모델을 묻기(`found`), `{"test": {"id", "model"}}`는 모델에 짧은 답을 한 번 요청하기이며 제공업체가 요금을 청구할 수 있습니다(`tested`) |
| `GET /api/assistant/talks` | 페이지 자체 어시스턴트와의 대화 목록(최신순): `talks`에 `id`, `title`, `changed`(1970년부터의 초), `state` |
| `GET /api/assistant?talk=ID` | 대화 하나: `title`, `state`, `messages`, `draft`(쓰고 있는 답), `progress`(`text`, `done`, `total`), `queued`, `error`, `revision`. `state`는 사용자 차례이면 비어 있고, 그 밖에는 `waiting`, `thinking`, `writing`, `working`, `shortening`, `asking`, `leaving`(다른 음악 모델로 서비스가 다시 시작되고 그 뒤 대화가 이어짐) 중 하나입니다. `since=REVISION`을 붙이면 바뀌었을 때만 `messages`를 반환합니다. 메시지의 `role`은 `user`, `assistant`, `step`(도구 실행: `name`, `state`, `about`, 만든 것의 `card`), `note`입니다. `asking`은 사용자만 답하는 질문으로 번호 `ask`, `kind`(`pay`, `install` 또는 모델 폴더인 `folder`), `name`, `bytes`, `license`가 있습니다. `POST {"text", "talk", "sight", "songs"}`는 말하기이며 `talk`이 없으면 새 대화를 시작합니다. `sight`는 열려 있는 것(`project`, `at`, `selected`, `song`), `songs`는 함께 보낼 곡의 ID, `pictures`는 최대 4장의 JPEG 그림(`title`과 base64 `data`), `skills`는 추가한 스킬의 이름입니다. `talk`과 함께 `{"agree": true, "ask": NUMBER}`는 질문에 답하기, `{"stop": true}`는 중지(아직 전하지 않은 말은 `unsaid`로 반환), `{"again": true}`는 오류 뒤 다시 시도, `{"title"}`은 이름 바꾸기, `{"delete": true}`는 삭제입니다. |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 대화에 첨부한 그림(JPEG). 이름은 메시지의 `pictures`에 있습니다 |
| `GET /api/assistant/skills` | 사용자가 추가한 스킬: `skills`에 `name`과 `about`. `POST {"files": [{"path", "data"}]}`는 폴더 안의 모든 스킬을 추가하고(경로는 폴더 안의 경로, 데이터는 base64) 이름을 `added`로 반환합니다. `{"remove": NAME}`은 하나를 제거합니다 |
| `GET /api/assistant?place=write` | 곡 입력 양식의 작사 도움말로, 같은 `state`, `messages`, `draft`, `error`, `revision`이 있습니다. `POST {"place": "write", "text", "want"}`의 `want`는 `caption`, `description`(영어 설명), `lyrics` 중 하나이며, 없으면 설명, `---` 한 줄, 가사 순서로 답합니다. `caption`, `lyrics`, `instrumental`은 양식의 현재 내용을 알려 줍니다. `{"stop": true}`는 중지, `{"clear": true}`는 비우기입니다 |
| `GET /api/models` | 프로그램이 쓸 수 있는 모든 모델: `models`에 `id`, `name`, `kind`, `about`, `installed`, `used`, `recommended`, `download`(바이트), `license`, `commercial`, `gated`, `online`, `reason`(여기서 실행할 수 없는 이유), `installs`에 진행 중인 다운로드. `POST {"install": ID}`는 모델을 내려받고, `{"cancel": ID}`는 취소하고, `{"use": ID}`는 설치된 모델로 바꿉니다. 음악 모델을 바꾸면 서비스가 다시 시작됩니다(`restarting`) |

<a id="performance-profile"></a>

## 성능 프로필

생성 중이거나 대기 중인 곡이 없을 때 서비스는 벤치마크를 한 번에 하나씩 실행합니다.

| 요청 | 결과 |
| --- | --- |
| `GET /api/profile/options` | 장치, 백엔드, 설치된 정밀도, 동시 실행 수, 선택 가능한 열 곡을 반환합니다. `defaults`는 미리 선택된 네 곡을 나타냅니다. `unavailable`에는 시작할 수 없는 각 백엔드와 그 이유가 담깁니다. 가중치 파일이나 패키지 누락 등이 이유가 될 수 있습니다. |
| `POST /api/profile` `{}` | 네 곡으로 성능 측정을 시작합니다. `{"full": true}`는 구성 조합 전체를 실행합니다. `{"selection": {...}}`는 한 장치에서 선택한 `samples`, `bits`, `modes`, `concurrency`로 실행합니다. 보고서 ID와 함께 상태 코드 202로 응답합니다. |
| `GET /api/profile` | 최신 보고서 또는 `null` |
| `GET /api/profile?id=ID` | 곡별 소요 시간이 포함된 보고서 하나를 반환합니다. 폴링할 때는 `compact=1`을 사용합니다. `compare=ID`는 다른 보고서와 비교한 변화량을 추가합니다. `id=reference`는 기본 제공되는 M5 Max 측정 결과입니다. |
| `GET /api/profile/history` | 저장된 보고서를 최신순으로 반환합니다. |
| `GET /api/profile/report.md?id=ID` | Markdown 형식의 보고서 |
| `POST /api/profile/stop` `{"id": ID}` | 안전한 지점에서 실행을 중지하고 측정값을 보관합니다. |

수치에 대한 설명은 [PROFILE.md](PROFILE.md)에 있습니다.

<a id="errors"></a>

## 오류

오류 응답은 필드가 하나인 JSON이며, SheetSage2 관련 오류에는 `install`도 포함됩니다.

```json
{"error": "caption is required"}
```

| 상태 코드 | 발생 조건 |
| --- | --- |
| 400 | 요청이 잘못되었거나 `POST`에서 지정한 곡이 존재하지 않습니다. |
| 403 | `Host`가 루프백 이름이 아니거나, 다른 사이트의 페이지에서 `POST`를 보냈습니다([기본 사항](#basics) 참조). |
| 404 | `GET`에서 지정한 곡이 존재하지 않거나(`{"error": "unknown session or range"}`), 경로가 API에 속하지 않습니다(HTML 페이지). |
| 409 | SheetSage2가 필요하지만 설치되어 있지 않습니다. |
| 502 | 요청 처리 중 모델 프로세스에 오류가 발생했습니다. |
| 503 | 모델을 아직 로드 중이거나 모델 프로세스가 종료되었습니다. |

곡 ID는 32자리 16진수 문자열입니다. API에는 전체 ID를 사용합니다. 명령에서 허용하는 축약형 ID는 명령 자체에서 해석합니다.
