<a id="service-and-model-executor-protocol"></a>

# 서비스 및 모델 실행기 프로토콜

[English](../../../ENGINE_PROTOCOL.md) · [简体中文](../../zh/docs/ENGINE_PROTOCOL.md) · [日本語](../../ja/docs/ENGINE_PROTOCOL.md) · 한국어

Rust 서비스(`acemusic serve`)는 HTTP, 대기열, 공개 작업 상태와 라이브러리를 관리합니다. 상주 Python 프로세스인 `acemusic/engine.py`는 모델과 모델 파라미터, 오디오 연산을 담당합니다. 두 프로세스는 실행기의 stdin과 stdout을 통해 JSON Lines 형식으로 통신합니다. 프로토콜 버전은 `1`이며, 메시지당 최대 크기는 4 MiB입니다. stdout에는 프로토콜 메시지만 출력하고, 로그는 stderr로 보냅니다. 오디오와 텐서는 파일에 저장합니다.

모든 플랫폼에서 모든 스트림은 UTF-8을 사용합니다. 서비스는 각 Python 프로세스를 Python의 UTF-8 모드로 시작하며(`PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`; `acemusic/host/encoding.py` 참조), 각 프로토콜 프로세스는 첫 메시지를 보내기 전에 자체 스트림을 재설정합니다. 따라서 시스템 코드 페이지(gbk, cp1252, cp1251)에 관계없이, 어떤 문자 체계로 작성된 곡 설명, 계획, 경로든 파이프를 통해 그대로 전달됩니다.

```mermaid
flowchart LR
    C[CLI / web page] --> H[Rust: HTTP, queue, task state]
    H --> F[JSON / JSONL song records]
    H --> E[Python model executor]
    E --> M[language model, DiT, audio decoder]
    E --> A[audio and computation checkpoint files]
    E -->|progress and results| H
```

<a id="requests"></a>

## 요청

요청에는 `version`, `request`, `op`, `data`가 포함됩니다. 응답에는 요청과 동일한 `request`와 함께 `result` 또는 `error`가 포함됩니다. 모델 호출에는 고정된 시간 제한이 없습니다. 실행기가 종료되면 대기 중인 모든 요청에 오류를 전달하여 대기를 끝냅니다.

| 연산 | 목적 |
| --- | --- |
| `hello` | 모델 정보와 준비 상태를 제공합니다. |
| `normalize` / `normalize_next` | 요청 옵션을 검증하고 정규화합니다. 배치의 후속 항목에도 충돌 시 시드를 증가시키는 규칙을 유지합니다. |
| `start` | 서비스가 선택한 단일 곡 또는 동시 실행 그룹을 실행합니다. 실행기는 별도의 대기열을 관리하지 않습니다. |
| `cancel` | 지정된 id/attempt에 대해 다음 안전 지점에서 일시 중지하도록 요청합니다. |
| `retake` | 자른 지점부터 곡을 복사합니다(`Session.fork` / `fork_score`). 서비스는 복사가 성공한 뒤에만 원본을 취소합니다. |
| `import` | 이전 버전의 `state.npz` 곡에서 메타데이터를 페이지당 최대 32개씩 읽습니다. |
| `validate` | 복원된 곡에 처음 접근할 때 연산 파일과 PCM 길이를 확인합니다. |
| `initialize` | 언어 모델의 정밀도를 전환하고, 실패하면 이전 정밀도로 되돌립니다. |
| `upload` / `export` / `pcm` / `cover` / `visuals` / `score` / `cover_check` | 오디오, 이미지, 채보 작업을 처리합니다. 라이브러리 기록은 서비스가 관리합니다. |
| `shutdown` | 모델 워커의 상태를 저장하고 워커를 중지합니다. |

옵션 기본값, 제한, 처리 용량, 여러 곡을 함께 디코딩할 때 사용하는 호환성 키는 Python에서 제공합니다. 서비스는 이 결과를 바탕으로 실행할 곡을 선택하며, 모델 규칙을 별도로 정의하지 않습니다.

<a id="progress-reports"></a>

## 진행 상황 보고

곡의 보고 메시지에는 `job`, `attempt`, 연속된 `sequence`가 포함됩니다. 같은 곡을 새로 실행하면 새로운 실행 시도가 부여됩니다. 서비스는 이전 실행 시도의 보고와 중복 보고를 무시하며, 순서 번호가 누락된 보고는 거부합니다. 외부에 공개되는 이벤트 번호는 서비스가 부여하고 각 곡의 JSONL 이벤트 파일에 저장합니다.

| 보고 메시지 | 서비스의 처리 |
| --- | --- |
| `started` | 곡을 실행 중으로 표시하고 시드를 보관합니다. |
| `progress` | 진행 이벤트를 기록합니다. 오디오 구간은 마지막으로 확정된 샘플부터 이어져야 합니다. |
| `checkpoint` | 재시작에 사용할 연산 파일, 저장된 상태, 샘플 수를 기록합니다. |
| `finished` | 저장된 완료 또는 일시 중지 결과를 공개 최종 상태로 반영합니다. |
| `idle` | 그룹 전체가 종료되면 `stop_after`를 적용하고, 슬롯을 해제한 뒤 다음 그룹을 실행합니다. |
| `hardware` | 시작 상태 트리에 사용할 OS 수준의 장치 정보와 GPU 메모리 정보를 보관합니다. 호스트 RAM을 전용 GPU VRAM으로 보고하지 않습니다. |
| `model_warmup` | `component`(`lm`, `dit`, `decoder`)별로 누적 요청 시간(초)과 상태를 보관합니다. 시간 측정은 내부 시작 요청에서만 활성화하며, 워커 이벤트는 곡 스트림에 포함하지 않습니다. |
| `model_load` | 특정 작업에 속하지 않는 서비스 수준 이벤트입니다. `/api/startup`에 사용할 각 로더의 `name`, `path`, `backend`, `status`, 실측 `seconds`, 선택적 `error`를 로그에 기록하고 보관합니다. 워커의 로드 이벤트는 곡 이벤트 스트림에 포함하지 않습니다. |
| `capabilities` / `warmup_metrics` | 모델 정보, 준비 상태, 예열 시간을 갱신합니다. `readiness: failed`이면 `cause`는 이유를 알려 주는 로그의 줄입니다 |

그룹에 속한 곡 하나가 먼저 일시 중지될 수 있습니다. 그룹은 모든 곡이 종료될 때까지 슬롯을 유지합니다. 중지를 요청받은 곡은 그룹이 종료될 때 `stopped` 상태가 됩니다. 특정 지점부터 다시 생성할 때는 자른 지점의 정렬, 악보의 앞부분, 첫 오디오 플래그를 유지합니다.

<a id="file-ownership-and-restarts"></a>

## 파일 관리 주체와 재시작

- 서비스는 `session.json`, `song.json`, `events.jsonl`, `library.json`, `prompts.json`, 설정, 브라우저 시간 측정값을 기록합니다. JSON 파일은 임시 파일에 쓴 뒤 이름을 변경합니다. 이벤트 추가와 상태 저장은 각각 별도의 쓰기 작업으로 수행하며, 하나의 트랜잭션으로 묶이지 않습니다.
- 실행기는 `compute-ATTEMPT.npz`, `audio.f32`, 미디어 파일을 기록합니다. NPZ에는 옵션, 토큰 커서, 잠재 표현, 대기 중인 오디오, 첫 패킷의 잠재 표현, 확정된 길이, 특정 지점부터 다시 생성하기 위한 데이터, 첫 오디오 플래그가 들어갑니다. 공개 작업 상태는 포함하지 않으며, 이 상태는 각 체크포인트 보고와 함께 전달됩니다.
- 이전 버전에서 만든 곡은 처음 가져올 때 `session.json`만 추가됩니다. 기존 JSON, 이벤트, 연산 파일은 그대로 유지되며, `state.npz`는 `Session.restore`로 복원합니다.
- 재시작하면 메모리에 있던 대기열은 사라지고 각 곡의 마지막 저장 상태를 복원합니다. 실행 중으로 저장된 곡은 상세 정보를 읽을 때 일시 중지 상태로 표시됩니다. 기록에는 해당 곡을 로드할 때까지 저장 당시의 상태가 유지됩니다. 길이가 일치하지 않는 PCM 파일은 문제를 보고하고 그대로 둡니다.
- 실행기가 예기치 않게 종료되면 서비스는 새 곡을 받지 않고, 실행 중이던 곡을 실패로 표시합니다. GPU 작업을 다시 실행하지는 않습니다.
- 서비스는 모델을 시작하기 전에 포트와 라이브러리 잠금을 확보합니다. 종료할 때는 실행기에 저장을 요청하고 최대 30초 동안 기다린 뒤, 자신이 생성한 프로세스 트리를 종료합니다. Unix에서는 프로세스 그룹을, Windows에서는 `KILL_ON_JOB_CLOSE`가 설정된 Job Object를 사용합니다. Windows에서는 서비스가 실행기를 Job Object 안에 넣었음을 확인해 준 뒤에만 실행기가 모델을 시작합니다.

이 프로토콜은 로컬에서만 사용합니다. Windows의 프로세스 소유권은 [Job Objects 문서](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)를 따릅니다.
