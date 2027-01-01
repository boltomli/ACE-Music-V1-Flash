# ACE Music HTTP API

[English](../../../../../../skills/acemusic/references/http-api.md) · [简体中文](../../../../zh/skills/acemusic/references/http-api.md) · [日本語](../../../../ja/skills/acemusic/references/http-api.md) · 한국어

서비스(`acemusic serve`, 기본 주소 `http://127.0.0.1:23765`)는 웹 페이지와 `acemusic` 명령이 공통으로 사용합니다. 이 페이지는 모든 요청을 간략한 표로 정리한 문서입니다. [docs/API.md](../../../docs/API.md)에는 같은 API를 예시와 함께 설명합니다. 별도 설명이 없으면 요청과 응답은 JSON 형식입니다. 오류 응답은 `{"error": "message"}` 형식이며, 상태 코드는 400(잘못된 요청 또는 POST에서 알 수 없는 곡), 404(GET에서 알 수 없는 곡), 409(SheetSage2 미설치), 502(SheetSage2 실행 실패), 503(모델 로드 중) 중 하나입니다.

<a id="contents"></a>

## 목차

- [서비스](#service)
- [곡](#songs)
- [곡 진행 상황 확인](#following-a-song)
- [라이브러리](#library)
- [커버](#covers)
- [스템](#stems)
- [프로젝트](#projects)

<a id="service"></a>

## 서비스

| 요청 | 응답 |
| --- | --- |
| `GET /api/info` | `readiness` (`warming`, `ready`, `failed`), 권장 구성으로 시작하지 못해 더 가벼운 구성을 쓸 때의 `smaller`(`cause`, `kind`, `steps`), `failed`일 때의 `failure`(`cause`, `kind`), `busy`, `current`(생성 중인 첫 번째 곡의 ID), `running`(생성 중인 모든 곡의 ID), `queued`(ID), `lm_backend`, `flash_precision`, `audio_backend`, `audio_device`, `sampling_defaults` |
| `GET /api/identity` | `{"service": "acemusic", "version", "build"}`: 이 서비스와 같은 포트를 쓰는 다른 프로그램을 구별합니다 |
| `GET /api/startup` | `models`(이름/경로/백엔드별 최신 로더 상태), `models_root`, `warmup`(구성 요소별 워커 누적 실행 시간(초)과 상태), `hardware`(장치/플랫폼, GPU별 메모리 종류와 전체/사용 가능한 바이트 수. null 필드는 정보를 얻을 수 없다는 뜻이며, Apple의 사용 가능한 메모리는 시작 시 측정한 추정치입니다), `readiness`, `seconds`(보고된 로드 및 예열 소요 시간으로, 준비가 완료되면 최종 값이 됩니다). 모델 상태에는 `name`, `path`, `backend`, `status` (`loading`, `loaded`, `failed`)가 포함되며, 완료 시 측정한 `seconds`, 실패 시 `error`가 포함됩니다. 목록이 비어 있으면 아직 로더 측정값이 도착하지 않은 상태입니다. |
| `GET /api/service/config` | 읽기 전용 실행 옵션(문자열 값), 최종 확정된 모델/오디오 디렉터리, 사용 가능한 런타임 백엔드/장치/정밀도입니다. 기존 서비스를 재사용할 때 명시적으로 지정한 `service start` 옵션을 확인하는 데 사용합니다. 응답에서 생략된 값은 확인할 수 없습니다. |
| `POST /api/shutdown` `{}` | 서비스의 정상 종료를 요청합니다(202, `{"shutting_down":true}`). 새 생성 요청의 접수를 중지하고 Ctrl-C와 같은 실행기/워커 정리 작업을 수행합니다. 요청이 수락되어도 종료가 완료된 것은 아닙니다. 이후 설정 저장 요청은 거부하여 종료 과정이 재시작으로 바뀌지 않도록 합니다. |
| `GET /api/models/installed` | 현재 모델 폴더를 로컬에서 확인합니다. `flash`, `step10`, `yue2`는 사용 가능 여부를 나타냅니다. `step15`는 설치된 `[LM, DiT, VAE]` 조합을 반환합니다. |
| `GET /api/settings` | `models`, `audio`: 사용 중인 폴더 |
| `POST /api/settings` `{"models": DIR, "audio": DIR, "launch": {...}}` | 폴더를 저장하고 해당 폴더를 사용하도록 서비스를 재시작합니다(202). `launch`는 선택 사항이며, 생략하면 저장된 실행 설정을 유지합니다. GPU에 맞춰 선택한 구성을 사용하려면 `{"mode": "auto"}`를, 직접 설정하려면 `{"mode": "manual", ...}`에 `precision`, `staged`, `low_vram`, `split_vocab`, `decoder_half` 중 필요한 필드를 지정합니다. 알 수 없는 필드나 잘못된 자료형은 거부합니다. `GET /api/launch`는 권장 구성과 실제 적용된 구성을 반환합니다. |
| `GET /api/launch` | 감지한 하드웨어, 이에 맞는 권장 구성, 이번 실행에 적용된 구성 |
| `POST /api/launch` `{"recommended": true}` | 더 가벼운 구성으로 바뀌었거나 시작에 실패한 뒤 권장 구성으로 다시 시작(202) |
| `GET /api/logs?errors=1` | `lines`(`text`, `error`): 사용자 이름, 폴더, 키가 없는 서비스 로그의 끝부분이고, `errors=1`이면 오류만 포함합니다. `system` 정보가 있습니다. 로그가 터미널로 가면 `available`은 false입니다 |
| `GET /api/logs/export` | 같은 방식으로 정리한 더 긴 로그를 하나의 텍스트 파일로 제공합니다. |
| `GET /api/downloads`, `POST /api/downloads` `{"source": NAME}` | 다운로드 소스: `auto`, `official`, `mirror` |
| `GET /api/desktop` | `minimized`: 데스크톱 창이 없을 때 표시할 것(`pet`, `player`, `none`), `pet`: 이 컴퓨터의 펫, 없으면 null |
| `POST /api/desktop` `{"minimized": NAME}` 또는 `{"pet": {"id", "shiny", "look"}}` | 선택이나 뽑은 펫(최대 세 마리)을 저장합니다. 서비스는 재시작하지 않습니다 |
| `GET /api/update` | `current`(현재 버전), `auto`(시작할 때 확인), `skipped`(사용자가 건너뛴 버전 또는 null), `checked`(서비스가 시작된 뒤 확인한 적이 있는지). 확인한 뒤에는 `latest`, `available`, `url`(릴리스 페이지), `notes`, `error`도 포함됩니다. 네트워크에 접속하지 않습니다 |
| `POST /api/update` `{"auto": BOOL, "skip": VERSION \| null, "check": true}` | `auto`와 `skip`을 설정 파일에 저장합니다. `check: true`이면 GitHub에 최신 릴리스를 묻고(릴리스의 `latest.json`, 없으면 최신 릴리스 API) 새 상태를 반환합니다 |
| `POST /api/model/initialize` `{"weight_bits": 4 \| 8 \| 16}` | 다른 정밀도로 언어 모델을 다시 로드합니다(MLX 백엔드만 지원, 202). 다음에 시작할 때도 그 정밀도를 유지합니다. |

<a id="performance-profile"></a>

## 성능 프로필

로컬 서비스는 한 번에 하나의 벤치마크를 관리합니다. 새 벤치마크를 실행하려면 곡 대기열에서 처리 중이거나 대기 중인 작업이 없어야 합니다. 프로파일링 전용으로 시작한 서비스는 다음에 생성 클라이언트가 요청할 때까지 일반 모델 로드를 미룹니다.

| 요청 | 결과 |
| --- | --- |
| GET /api/profile/options | 로컬에서 사용 가능한 장치와 백엔드, 설치된 정밀도, 지원하는 동시 실행 수, 선택 가능한 샘플 열 개입니다. `defaults`는 미리 선택된 샘플 ID 네 개를 나열합니다. `unavailable`은 시작할 수 없는 각 백엔드에 대해 해당 백엔드가 보고한 사유(가중치 파일 누락, 패키지 미설치)를 담습니다. 따라서 제공할 장치가 없는 클라이언트도 무엇을 설치해야 하는지 안내할 수 있습니다. `python`과 `packages`는 이 API 경로들을 확인할 때 사용한 인터프리터와 여기에 설치된 MLX, PyTorch, vLLM 버전을 나타냅니다. |
| POST /api/profile에 {"selection": {...}} 전달 | 목록에 있는 장치 ID 하나를 대상으로 선택한 `samples`, `bits`, `modes`, `concurrency` 배열을 사용해 실행합니다. 확인된 조합만 측정합니다. |
| POST /api/profile에 {}를 전달하면 네 곡, {"full":true}를 전달하면 구성 조합 전체 실행 | 보고서 ID와 이 요청이 새 실행을 만들었는지 나타내는 불리언 값을 담은 HTTP 202 |
| GET /api/profile | 최신 보고서입니다. 첫 실행 전에는 JSON null을 반환합니다. |
| GET /api/profile?id=ID | 곡별 소요 시간이 포함된 특정 보고서입니다. 진행 상황을 폴링하려면 compact=1을 추가합니다. 저장된 보고서와 비교하여 실시간 계수, 단계별 tok/s, 최대 메모리 사용량의 변화를 보려면 compare=ID를 추가합니다. |
| GET /api/profile/history | ID, 날짜, 버전, 종료 상태를 최신순으로 반환합니다. |
| GET /api/profile?id=reference | 기본 제공되는 M5 Max 측정값으로, 구성 일곱 가지와 구성별 기준 곡 열 곡의 결과입니다. |
| GET /api/profile/report.md?id=ID | 구성별 및 곡별 결과가 담긴 Markdown 보고서를 다운로드합니다. `reference`와 로컬 보고서 ID를 사용할 수 있습니다. |
| POST /api/profile/stop에 보고서 ID를 id 필드로 전달 | ID가 일치하는 실행을 안전한 지점에서 중지하고 측정값을 보존합니다. |
| POST /api/model/wake에 빈 JSON 객체 전달 | 준비 상태가 cold이면 일반 모델 예열을 시작합니다. |

샘플 수는 실제 시도 횟수와 처리가 끝난 작업 수를 구분합니다. 처리가 끝난 작업에는 지원되지 않거나 건너뛴 조합도 포함됩니다. 각 기본 구성은 선택한 백엔드에서 고정된 네 곡을 사용합니다. 보관된 기준 측정에는 열 곡을 사용합니다. 보고서에는 단계별 토큰 수, 측정 시간 구간, 합산하여 계산한 속도, 오디오 및 메모리 수치, 건너뛰거나 실패한 사유가 포함됩니다. 누락된 측정값은 null입니다. 성공적으로 완료된 행만 권장 구성 선정이나 과거 결과와의 속도 비교에 사용합니다.

<a id="songs"></a>

## 곡

`POST /api/sessions`는 곡 생성을 시작하고 `{"id", "status", "options", "song", "batch"}`를 반환합니다. 다른 곡이 생성 중이면 대기합니다. 필드는 다음과 같습니다(`caption`만 필수).

| 필드 | 의미 |
| --- | --- |
| `caption` | 설명: 스타일, 악기, 분위기, 보컬, 템포 |
| `lyrics` | 구간 태그가 있는 가사입니다. 연주곡은 비워 둡니다. |
| `duration`, `max_duration` | 초 단위이며, 최솟값은 0.08입니다. 600을 초과하면 600을 사용합니다. `max_duration`이 더 짧으면 `duration`도 그 값으로 제한합니다. |
| `seed` | 정수입니다. 생략하거나 음수이면 무작위로 시드를 정합니다. |
| `abc` | `true`: 음악을 생성하기 전에 악보를 작성합니다. |
| `music` | `false`: 악보만 생성합니다. |
| `score` | Flash와 YuE2에서 사용할 ABC 악보입니다. Flash는 악보의 템포, 조성, 박자도 계획에 반영합니다 |
| `score_octaves` | −2~2: `score`의 보컬 성부를 옥타브 단위로 옮긴 뒤 그 악보를 따릅니다 |
| `score_semitones` | −12~12: `score` 전체를 다른 조로 옮긴 뒤 그 악보를 따릅니다 |
| `reference_id` | ACE-Step 1.5 전용입니다. 오디오가 있는 완성된 라이브러리 녹음의 전체 ID입니다 |
| `bpm`, `keyscale`, `timesignature` | 계획의 해당 값을 덮어씁니다(`keyscale`은 `B♭ major` 같은 값이며, `timesignature`는 `3/4` 같은 값 또는 마디당 박 수입니다). 모델이 쓰는 악보의 헤더도 같은 값입니다. `score`를 주면 그 악보를 지정한 `bpm`으로 바꿉니다. |
| `language` | 계획의 보컬 언어입니다. `en` 같은 코드 하나를 지정합니다 |
| `plan_caption` | 계획의 설명을 대신합니다(최대 2048자). 음악 토큰과 DiT가 이 설명을 따릅니다. 자리 표시자(`N/A`)와 모델 표시는 거부됩니다. |
| `plan_caption_prompt` | `true`: 계획 이후의 단계가 `caption` 대신 `plan_caption`을 읽습니다. `plan_caption`이 필요하며, 설명과 가사, 그 제목을 합쳐 4096자 이내여야 합니다. 기본값은 `false`입니다. |
| `streaming` | `false`: 마지막에 오디오를 한 번에 렌더링합니다. |
| `think` | ACE-Step 1.5 전용. `false`: 언어 모델은 계획만 쓰고 DiT가 그 계획으로 곡 전체를 만듭니다. 음악 토큰, 스트리밍, `reference_id`를 쓰지 않습니다 |
| `batch` | 생성할 곡 수입니다. 시드는 `seed`, `seed+1`, … 순으로 사용합니다. |
| `concurrency` | 1–4: 대기열의 새 곡을 동시에 생성할 수 있는 수입니다(언어 모델이 함께 디코딩합니다). 기본값은 1이며, 한 곡씩 순서대로 생성합니다. |
| `workspace` | 라이브러리 워크스페이스 ID |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | DiT 및 표시 설정입니다. 기본값은 평가에 사용한 레시피입니다. |
| `sampling` | 단계별 언어 모델 샘플링 설정입니다. 예: `{"music": {"temperature": 1.0, "top_k": 100}}`(단계: `plan`, `abc`, `music`). 기본값은 `/api/info`에 있습니다. |

| 요청 | 응답 |
| --- | --- |
| `GET /api/sessions/{id}` | `{"id", "status", "options", "song": {"title", "rating", "workspace", "cover"}}` |
| `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg` | 라우드니스를 −16 LUFS로 맞춘 48 kHz 스테레오 오디오 파일입니다. `/m4a`(AAC)에는 Mac을 제외하고 FFmpeg가 필요합니다 |
| `GET /api/export/formats` | `formats`: `id`, `media`, `available`, 사용할 수 없는 형식이면 그 이유인 `reason` |
| `GET /api/sessions/{id}/pcm?start=S&end=E` | S부터 E까지의 원시 샘플(최대 32초)입니다. float32 리틀 엔디언 형식이며, 스테레오 샘플이 인터리브되어 있습니다. |
| `POST /api/sessions/{id}/pause`, `/stop`, `/resume` `{}` | 곡의 새 상태 |
| `POST /api/sessions/{id}/retake` `{"seconds": S, "seed": N}` | 처음 S초를 유지한 새 곡 |
| `POST /api/sessions/{id}/retake` `{"abc_prefix": TEXT, "seed": N}` | 지정한 악보의 시작 마디들을 유지한 새 곡 |
| `POST /api/sessions/{id}/song` `{"title", "rating", "workspace", "comment"}` | 라이브러리 항목을 변경합니다. `comment`는 최대 4000자의 메모이며 비워 두면 삭제됩니다. 업로드한 곡은 `caption`과 `lyrics`도 변경할 수 있습니다. |
| `GET`/`POST /api/sessions/{id}/cover` | 아트워크 이미지입니다. 교체하려면 이미지 바이트를 POST로 전송합니다. |
| `POST /api/archives` `{"ids", "format"}` | 최대 200곡의 오디오를 ZIP 하나로 묶습니다. 한 시간 동안 받을 수 있는 `url`, `songs`, `skipped`(오디오가 없거나 내보내지 못한 곡)를 반환합니다 |
| `GET /api/archives/{name}` | 위 응답의 `url`에 있는 ZIP 파일 |
| `GET /api/pictures` | `models`(`id`, `name`, `license`, `size`, `download`: 더 받아야 할 바이트 수, `installed`), `problems`(쓸 수 없는 사용자 레시피와 이유), `styles`, 선택된 `model`, 진행률이 담긴 `install`, 설치된 엔진 `versions`, 사용 중인 `version`, 권장 `recommended_version`, `supported`, 엔진이 없으면 그 이유 `reason` |
| `GET /api/pictures/versions` | 이 컴퓨터용으로 공개된 최신 엔진 버전: `version`, `published`, `size`, `installed`. GitHub에 요청합니다 |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}` | 모델이나 엔진 버전을 다운로드하거나, 중지하거나, 설치된 것을 선택합니다 |
| `GET /api/encoder` | 업로드한 곡에 쓰는 오디오 인코더: `installed`, `download`(더 받아야 할 바이트 수), `install`(다운로드의 `status`: `running`, `complete`, `cancelled`, `failed` 중 하나, `error`, `bytes`, `bytes_done`) |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | 그 다운로드를 시작하거나 중지합니다. 그동안에도 서비스는 계속 작동합니다 |
| `GET /api/sessions/{id}/pictures` | 곡의 `pictures`(최신순), `used`, 제안 `suggestion`(`style`, `scene`), `status`(`idle`, `waiting`, `drawing`)와 `done`, `total`, `progress`. `error`는 마지막 그리기가 실패한 이유입니다. `?turn=N`은 다른 장면을 제안합니다 |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed"}` | 그리기를 시작합니다. 모든 필드는 생략할 수 있습니다. `count`는 1~8, `shape`는 `square`, `wide`, `tall`입니다 |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | 그림을 곡의 커버로 쓰거나 삭제합니다 |
| `POST /api/sessions/{id}/pictures/original` | 곡의 처음 커버로 되돌립니다 |
| `POST /api/sessions/{id}/pictures/cancel` | 그리기를 멈춥니다. 완성된 그림은 남습니다 |
| `GET /api/sessions/{id}/visuals` | 페이지의 뮤직비디오에 쓰는, 모델이 쓴 데이터: `rate`, `tokens`, `latent`(`rows`, `frames`, base64 `data`) 또는 `null`, `abc`, `seconds` |
| `GET /api/sessions/{id}/video` | 페이지에서 마지막으로 내보낸 뮤직비디오(MP4). `?info=1`은 `{"video": bytes}` 또는 `null`을 반환합니다 |
| `POST /api/sessions/{id}/video?at=N`, `?finish=N`, `?cancel=1` | 새 영상의 조각(최대 16 MiB)을 N번째 바이트에 저장하거나, N바이트인 영상을 게시하거나, 완성되지 않은 영상을 버립니다 |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | `making`도 있으며, `acemusic video`가 요청한 동영상의 진행 정도를 나타냅니다. `done`은 0에서 1까지의 값, `finished` 또는 `error` |
| `GET /api/sessions/{id}/video/edit` | 페이지에서 편집한 내용인 `{"edit": …}`, 또는 `null`. `POST`로 저장 |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | 영상에 사용할 사진이나 동영상을 영상 자체처럼 조각으로 추가합니다. `finish=N`은 추가를 끝내고, `cancel=1`은 취소하고, `remove=1`은 삭제합니다 |
| `GET /api/sessions/{id}/video/media` | 추가된 파일. `?file=NAME`을 붙이면 그중 하나 |
| `GET /api/assistants` | 이 컴퓨터에서 찾은 어시스턴트: `id`, `name`, `connected`. `POST {"id": "claude", "connect": true}`는 해당 어시스턴트에 스킬을 제공하고, `false`는 제거합니다 |
| `GET /api/language` | 이 컴퓨터의 언어 모델과 서버 `pi`의 [온라인 언어 모델](../../../docs/APP.md#online-language-models): `servers`와 그 `models`, 선택된 `chosen`, 다운로드할 수 있는 작사 모델 `library`, 진행 중인 다운로드 `pull`. `starting`이 true인 동안에는 온라인 모델이 더 나올 수 있고, 선택한 온라인 모델이 없어지면 `missing`에 그 이름이 들어갑니다. `POST {"server", "model"}`은 선택, `{"address"}`는 OpenAI 호환 서버 추가, `{"pull"}`은 `library`의 모델을 ID로 다운로드, `{"stop": true}`는 중지합니다 |
| `GET /api/language/providers` | 온라인 언어 모델의 설정: 모델에 연결하는 프로그램 `pi`(`installed`, `pin`은 이 릴리스가 설치하는 버전, `size`, 다운로드 중에는 `done`과 `total`이 있는 `job`, 시작하지 못한 이유인 `error`), 고를 수 있는 `protocols`와 `presets`, 사용자의 `providers`와 그 `models`. 키는 있는지 여부(`key`)만 알려 줍니다. `POST`는 같은 내용을 반환하며 다음 중 하나를 합니다. `{"install": true}`, `{"stop": true}`, `{"uninstall": true}`와 오류 뒤에 다시 시작하는 `{"retry": true}`는 pi용입니다. `{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}`는 제공업체를 바꾸고, `id`가 없으면 추가합니다(생략한 항목은 그대로, 빈 `key`는 키 삭제, `saved`는 그 ID). `{"remove": ID}`는 삭제, `{"find": ID}`는 제공업체에 모델을 묻기(`found`), `{"test": {"id", "model"}}`는 모델에 짧은 답을 한 번 요청하기이며 제공업체가 요금을 청구할 수 있습니다(`tested`) |
| `GET /api/assistant/talks` | 페이지 자체 어시스턴트와의 대화 목록(최신순): `talks`에 `id`, `title`, `changed`(1970년부터의 초), `state` |
| `GET /api/assistant?talk=ID` | 대화 하나: `title`, `state`, `messages`, `draft`(쓰고 있는 답), `progress`(`text`, `done`, `total`), `queued`, `error`, `revision`. `state`는 사용자 차례이면 비어 있고, 그 밖에는 `waiting`, `thinking`, `writing`, `working`, `shortening`, `asking`, `leaving`(다른 음악 모델로 서비스가 다시 시작되고 그 뒤 대화가 이어짐) 중 하나입니다. `since=REVISION`을 붙이면 바뀌었을 때만 `messages`를 반환합니다. 메시지의 `role`은 `user`, `assistant`, `step`(도구 실행: `name`, `state`, `about`, 만든 것의 `card`), `note`입니다. `asking`은 사용자만 답하는 질문으로 번호 `ask`, `kind`(`pay`, `install` 또는 모델 폴더인 `folder`), `name`, `bytes`, `license`가 있습니다. `POST {"text", "talk", "sight", "songs"}`는 말하기이며 `talk`이 없으면 새 대화를 시작합니다. `sight`는 열려 있는 것(`project`, `at`, `selected`, `song`), `songs`는 함께 보낼 곡의 ID, `pictures`는 최대 4장의 JPEG 그림(`title`과 base64 `data`), `skills`는 추가한 스킬의 이름입니다. `talk`과 함께 `{"agree": true, "ask": NUMBER}`는 질문에 답하기, `{"stop": true}`는 중지(아직 전하지 않은 말은 `unsaid`로 반환), `{"again": true}`는 오류 뒤 다시 시도, `{"title"}`은 이름 바꾸기, `{"delete": true}`는 삭제입니다. |
| `GET /api/assistant/picture?talk=ID&name=NAME` | 대화에 첨부한 그림(JPEG). 이름은 메시지의 `pictures`에 있습니다 |
| `GET /api/assistant/skills` | 사용자가 추가한 스킬: `skills`에 `name`과 `about`. `POST {"files": [{"path", "data"}]}`는 폴더 안의 모든 스킬을 추가하고(경로는 폴더 안의 경로, 데이터는 base64) 이름을 `added`로 반환합니다. `{"remove": NAME}`은 하나를 제거합니다 |
| `GET /api/assistant?place=write` | 곡 입력 양식의 작사 도움말로, 같은 `state`, `messages`, `draft`, `error`, `revision`이 있습니다. `POST {"place": "write", "text", "want"}`의 `want`는 `caption`, `description`(영어 설명), `lyrics` 중 하나이며, 없으면 설명, `---` 한 줄, 가사 순서로 답합니다. `caption`, `lyrics`, `instrumental`은 양식의 현재 내용을 알려 줍니다. `{"stop": true}`는 중지, `{"clear": true}`는 비우기입니다 |
| `GET /api/models` | 프로그램이 쓸 수 있는 모든 모델: `models`에 `id`, `name`, `kind`, `about`, `installed`, `used`, `recommended`, `download`(바이트), `license`, `commercial`, `gated`, `online`, `reason`(여기서 실행할 수 없는 이유), `installs`에 진행 중인 다운로드. `POST {"install": ID}`는 모델을 내려받고, `{"cancel": ID}`는 취소하고, `{"use": ID}`는 설치된 모델로 바꿉니다. 음악 모델을 바꾸면 서비스가 다시 시작됩니다(`restarting`) |

곡의 `status`는 `created`, `queued`, `running`, `pausing`, `paused`, `stopped`, `complete`, `failed` 중 하나입니다.

<a id="following-a-song"></a>

## 곡 진행 상황 확인

실시간 `progress` 스냅샷을 받으려면 이벤트 URL에 `&progress=1`을 추가하세요. 각 `stage` 안에서 `current / total`을 사용합니다(`first_window`와 `music`은 토큰 수, `dit`은 패스당 스텝 수). `total`이 null이면 개수만 표시하세요. 스냅샷은 null일 수 있으며 이벤트 번호를 진행시키지 않습니다.

`GET /api/sessions/{id}/events?since=N`은 번호 N부터 최대 256개의 이벤트를 담은 `{"events": [...], "status"}`를 반환합니다. 지금까지 받은 이벤트 수를 사용해 폴링합니다. 각 이벤트에는 `event`, `seq`, `elapsed`(곡 생성 시작 후 경과한 초)와 다음 필드가 포함됩니다.

| `event` | 필드 |
| --- | --- |
| `status` | `status` |
| `metadata` | `metadata`: 계획(`bpm`, `keyscale`, `timesignature`, `duration`, `caption`, `language`) |
| `abc`, `abc_final` | `text`: 지금까지 작성한 악보 또는 완성된 악보 |
| `lm_progress` | `stage` (`plan`, `abc`, `music`), `tokens`, `seconds`: 현재 샘플링 실행에서 새로 생성한 출력 ID의 누적 수와 실제 경과 시간입니다. 실행 시작 시, 토큰이 들어오는 동안 초당 최대 두 번, 일시 중지 시에 전송합니다. |
| `stage_end` | `stage` (`plan`, `abc`, `music`), `reason`, `seconds`, `tokens`: 샘플링 실행이 완료되었음을 나타냅니다. 외부에서 제공한 악보나 이전 기록에는 `tokens`가 없을 수 있습니다. |
| `audio` | `start`, `end`: 새로 사용 가능해진 48 kHz 샘플 구간 |
| `dit`, `decoder` | 완료된 DiT 또는 오디오 디코더 윈도우입니다. `start`, `end`는 프레임 단위(초당 25프레임)이며, `seconds`는 해당 윈도우의 처리 시간입니다. 디코더 시간에는 첫 조각을 처리하는 실행 시간도 포함됩니다. |
| `first_pcm` | `elapsed`: 새 오디오를 처음 사용할 수 있게 된 시점 |
| `warning`, `error` | `message` |

이벤트에는 웹과 CLI 타임라인에서 사용하는 엔진 시간인 `elapsed`가 포함됩니다. 시간과 토큰 필드는 관측값이며, 샘플링이나 작업 상태에 영향을 주지 않습니다. 진행 중인 실행의 토큰 수는 해당 실행의 이전 값을 대체하므로, 연속된 `lm_progress` 패킷의 값을 합산하면 안 됩니다. 한 단계의 전체 속도를 구하려면 완료된 실행들의 토큰 수와 시간을 합산하고, 아직 진행 중인 실행은 최신 스냅샷만 더합니다. 재개할 때 유지한 앞부분은 새 토큰 수에 포함하지 않습니다.

<a id="library"></a>

## 라이브러리

| 요청 | 응답 |
| --- | --- |
| `GET /api/sessions?q=&offset=&workspace=&playlist=&sort=newest` | `{"sessions": [20 rows], "more"}`. 각 행에는 `id`, `title`, `caption`, `status`, `seconds`, `updated`, `seed`, `rating`, `workspace`가 있습니다. 재시작 후 대기열 밖에 남은 대기 곡에는 `"orphaned": true`도 있습니다. `source=1`을 추가하면 각 행에 `source`가 포함됩니다. 업로드한 오디오는 파일 이름 없이 `{"upload": true}`를 반환합니다. 생성한 곡은 `model`과 저장된 `step_lm`, `step_dit`, `step_vae` 값을 반환합니다. |
| `POST /api/library/upload`(본문: 오디오 파일, 헤더: `X-Filename`, `X-Workspace`, URL 인코딩) | 오디오만 있는 새 곡입니다. 제목, 설명, 가사는 파일 태그에서 가져옵니다. |
| `GET /api/library` | 워크스페이스와 플레이리스트 |
| `POST /api/library` `{"action": …}` | `create_workspace` / `create_playlist` `{name}`, `rename_…` `{id, name}`, `delete_…` `{id}`, `add_song` / `remove_song` `{id, song}` |
| `POST /api/library` `{"action":"delete_song","id":…}` | 곡과 라이브러리 내의 관련 파일을 영구 삭제하고 모든 플레이리스트에서 제거합니다. 생성이 끝나거나 일시 중지된 후에 실행하세요. 대기열 밖에 남은 곡은 상세 정보를 열 수 없어도 ID로 삭제할 수 있습니다. |
| `GET /examples.json` | 예시 프롬프트 200개: `id`, `language`, `family`, `style`, `caption`, `lyrics` |
| `GET /api/prompts` | `{"prompts": [...]}`: 저장된 프롬프트를 최신순으로 반환합니다. 각 항목에는 `id` (`m…`), `name`, `caption`, `lyrics`, `language`, `style`, `created`가 있습니다. |
| `POST /api/prompts` `{"action": …}` | `save` `{caption, lyrics, name, language, style}`(설명과 가사가 같으면 이미 저장된 프롬프트를 반환합니다), `update` `{id, …fields}`, `delete` `{id}` |

<a id="covers"></a>

## 커버

| 요청 | 응답 |
| --- | --- |
| `POST /api/sessions/{id}/score` `{}` | `{"abc", "source", "seconds"}`: 곡 자체의 악보(`source: "song"`) 또는 SheetSage2가 작성한 악보(`"sheetsage2"`, 곡과 함께 보관)입니다. SheetSage2가 설치되지 않았으면 409 `{"install": true}`를 반환합니다. |
| `GET /api/cover` | SheetSage2: `ready`, `folder`, `device`, `error` |
| `POST /api/cover/setup` `{"folder": DIR}` | SheetSage2 폴더(`SheetSage2/`, `MERT-v2-FullSong/`, `.venv/`)를 확인하고 정상 작동하면 저장합니다. |

<a id="stems"></a>

## 스템

| 요청 | 응답 |
| --- | --- |
| `GET /api/sessions/{id}/stems` | `status`(`none`, `running`, `complete`, `failed`, `cancelled`), `model`, `family`, `license`, `stems`(`name`, `file`, `url`, `export`, `peak`, `rms`, `score`, `notes`, 스튜디오에서 만든 트랙에는 `derived`(`from`, `kind`, `model`, `family`, `license`, `reference`)), `scale`, `sections`(`start`, `label`), `seconds`, `error`; 나중의 실행이 실패하거나 취소되어 이전 스템을 보여 주는 경우 `last_attempt`; `job`(마지막 트랙 작업: `kind`는 `midi`, `svc`, `svs`, 그리고 `track`, `status`, `model`, `output`, `seconds`, `error`); `models`(설치된 분리 모델: `family`, `backend`, `license`, `available`); `tools`(같은 정보를 종류별로: `midi`, `svc`, `svs`); `transcription`(SheetSage2 설정 여부) |
| `POST /api/sessions/{id}/stems` `{"model": ID}` | 분리를 시작하고 실행 중 상태를 반환합니다. 설치된 모델이 정확히 하나면 `model`을 생략할 수 있습니다. `status`가 `running`이 아닐 때까지 GET을 폴링합니다 |
| `POST /api/sessions/{id}/stems/cancel` `{}` | 분리나 트랙 작업이 실행 중이었으면 `{"cancelled": true}` |
| `GET /api/sessions/{id}/stems/{name}.opus` | 트랙 하나. `scale`로 저장된 48 kHz 스테레오 Opus |
| `GET /api/sessions/{id}/stems/{name}/audio.{format}` | 곡의 레벨로 되돌린 트랙 하나. `flac`, `mp3`, `wav`, `m4a`, `opus`, `ogg` |
| `POST /api/sessions/{id}/stems/{name}/notes` `{"model": ID}` | `tools.midi`의 모델로 트랙(`mix`: 곡 전체)을 MIDI로 채보합니다. `job.status`가 `running`이 아닐 때까지 GET을 폴링합니다 |
| `GET /api/sessions/{id}/stems/{name}/notes` | `model`, `family`, `license`, `seconds`, `parts`(`name`, `program`, `drums`, 초 단위 `[start, end, pitch, velocity]`인 `notes`) |
| `GET /api/sessions/{id}/stems/{name}/notes.mid` | 채보 결과의 MIDI 파일 |
| `POST /api/sessions/{id}/stems/{name}/lyrics` `{"model": ID, "language"}` | `tools.asr`의 모델로 보컬 트랙의 가사를 받아 적습니다. `language`는 선택 항목입니다. `job.status`가 `running`이 아닐 때까지 GET을 폴링합니다 |
| `GET /api/sessions/{id}/stems/{name}/lyrics` | 보관된 가사: `model`, `family`, `license`, `seconds`, `language`, `text`, `lines`(`start`, `end`, `text`), `words`(`word`, `start`, `end`) |
| `GET /api/sessions/{id}/timed-lyrics` | 곡의 가사와 시간: `lines`(`row`: `lyrics`의 줄 번호, 0부터. `text`, 초 단위 `start`, `end`, `estimated`), `sung`(부를 줄의 수), `track`(들은 트랙, `vocals` 또는 `mix`. 그 전에는 `null`), `source`(지금 듣게 될 트랙. 오디오가 없으면 `null`), `model`, `language`, `job`(스템과 같음) |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": ID, "language"}` | `tools.asr`의 모델로 곡을 듣습니다. 분리되어 있으면 보컬만 듣습니다. 두 필드 모두 선택 항목입니다. `job.status`가 `running`이 아닐 때까지 GET을 폴링합니다. `stems/cancel`로 멈춥니다 |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | 시간이 표시된 가사의 LRC 파일. 아직 시간이 없으면 상태 400 |
| `POST /api/sessions/{id}/stems/{name}/convert` `{"model", "reference", "pitch_shift"}` | 보컬 트랙의 음색을 변환해 새 트랙 `{name}-{family}`(`job.output`)로 만듭니다. `reference`는 `{"song": ID, "track": "vocals"}` 또는 `{"upload": "ref-…"}`; `pitch_shift`는 반음 단위(−24~24) |
| `POST /api/sessions/{id}/stems/{name}/sing` `{"model", "reference", "lyrics", "pitch_shift"}` | 보컬의 멜로디에 맞춰 참고 목소리로 `lyrics`(기본값: 곡의 가사)를 불러 새 트랙 `{name}-sung`로 만듭니다. ROSVOT이 필요합니다. 중국어와 oh, la 같은 추임새; 업로드한 참고에는 `reference.lyrics`를 지정합니다 |
| `POST /api/sessions/{id}/stems/references`(본문: 오디오 파일, ≤ 50 MB, < 10분) | `{"upload": "ref-…"}` |
| `POST /api/sessions/{id}/stems/{name}/delete` `{}` | 스튜디오에서 만든 트랙을 삭제합니다 |
| `POST /api/sessions/{id}/stems/save` `{"tracks": [{"name", "volume"}]}` | 트랙(음량 0~2)을 섞어 라이브러리의 새 곡으로 만들고 반환합니다 |
| `GET /api/sessions/{id}/stems/{name}/score` | 스템을 SheetSage2로 채보했으면 `{"abc", "notes", "source", "stem"}`, 아니면 `{"abc": null}` |
| `POST /api/sessions/{id}/stems/{name}/score` `{}` | SheetSage2로 스템을 채보하고 결과를 보관합니다: `abc`, `notes`(초 단위의 `[start, end, MIDI pitch]`), `transcribe_seconds` |

`/api/sessions`에 요청을 보내기 전에 `GET /api/info`를 확인하세요. ACE-Step 1.5에서는 `reference_id`를 사용하고 `score`와 `abc`를 생략합니다. 서버가 녹음을 읽어 길이를 알아냅니다. Flash나 YuE2에서는 원곡의 `score`와 `duration`을 보냅니다(YuE2는 최대 360의 정수 초). ACE-Step 1.0은 커버를 지원하지 않습니다.

<a id="projects"></a>

## 프로젝트

[편집](../../../docs/APP.md#the-editor) 화면의 프로젝트입니다. `ops`의 시간은 초이고, `project` 안의 시간은 48 kHz 샘플 수입니다. 변경하는 쪽은 `by`에 이름을 적습니다.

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

`edits`의 작업과 `make`의 항목은 [에이전트 스킬](../guide.md#edit-a-film-on-many-tracks)에 설명되어 있습니다. `look`, `export`, 영상이나 소리 추가에는 서비스가 실행되는 컴퓨터에 Chrome, Edge, Chromium, Brave 중 하나가 필요합니다.
