<a id="models-and-the-resident-service"></a>

# 모델과 상주 서비스

[English](../../../../../../skills/acemusic/references/service.md) · [简体中文](../../../../zh/skills/acemusic/references/service.md) · [日本語](../../../../ja/skills/acemusic/references/service.md) · 한국어

가중치 선택, 정밀도나 백엔드 변경, 서비스 시작과 중지, 시작 문제 진단에 이 가이드를 사용합니다. 네이티브 실행 파일은 HTTP, 대기열, 작업 상태, 라이브러리, 프로세스 관리를 담당하는 Rust 서비스를 실행합니다. Python은 모델 실행, 하이퍼파라미터, 연산 체크포인트를 담당합니다. 네이티브 실행 파일은 별도로 설치해야 합니다. Python 패키지에는 추론 코드가 포함되며 Rust 빌드 의존성이 없습니다. Apple silicon에서는 기본적으로 MLX를 사용합니다. 추론 백엔드는 기존과 동일합니다.

<a id="start-with-a-specific-model-set"></a>

## 특정 모델 구성으로 시작하기

네이티브 설치에서는 `acemusic setup`을 실행하여 Python 환경을 준비합니다. 소스 코드로 개발하는 경우 추론 환경을 활성화하거나 사용할 Python을 명시적으로 지정할 수 있습니다. 에이전트 스킬만 설치하면 실행 파일, 의존성, 가중치는 설치되지 않습니다.

설치된 `acemusic` 실행 파일이 Rust 서비스를 제공합니다. 서비스를 시작할 때 `ACEMUSIC_PYTHON`에 기존 추론 환경의 인터프리터를 지정합니다. 지정하지 않으면 검증된 uv 관리 런타임이 셸 환경보다 우선합니다. 기존 휠 설치와 소스 체크아웃은 기존 인터프리터 탐색 방식을 유지합니다. 독립 실행형 설치는 로컬 서비스를 시작하기 전에 관리 환경을 자동으로 준비합니다. 설정 과정에서는 사용 가능한 uv 0.13.12 이상 버전을 재사용하며, 없으면 전용 사본을 설치합니다. 이어서 관리형 Python 3.13과 `uv.lock`에 지정된 의존성을 설치합니다. 선택한 인터프리터에서 `acemusic`을 임포트할 수 있어야 합니다. 설정 과정에서는 모델을 로드하지 않습니다. 디렉터리, 지원 플랫폼, 문제 해결 방법은 [데스크톱 및 환경 설정](../../../docs/desktop.md)을 참조합니다.

```sh
acemusic service start --models /path/to/models --out /path/to/songs --backend mlx --bits 4
```

이 명령은 백그라운드에서 서비스를 시작하고 모델이 준비되면 종료됩니다. 같은 터미널에서 다음 명령을 실행합니다.

```sh
acemusic ps --json
acemusic run "Warm instrumental piano" --duration 30 -o piano.flac --json
```

`ps`는 읽기 전용이며 서비스를 시작하지 않습니다. `run`, `list`, `show` 같은 명령은 서비스를 호출하며, 서비스가 없으면 시작할 수 있습니다. 라이브러리만 읽는 요청도 마찬가지입니다. 수동으로 시작한 서비스는 연결된 모든 클라이언트에 모델을 제공합니다. `run`에는 모델 선택 플래그가 없습니다.

| `--models` 아래의 디렉터리 | 내용 |
| --- | --- |
| `lm/` | 언어 모델, 토크나이저, `loop/config.json`, `loop/weights.safetensors` |
| `drafter/` | 호환되는 DSpark 드래프트 모델 가중치와 설정 |
| `dit/` | DiT 가중치, 설정, 텍스트 토크나이저 |
| `decoder/` | 오디오 디코더 가중치와 설정 |
| `gguf/` | C++ 백엔드 전용으로 변환된 모델 |

MLX 또는 PyTorch/vLLM에서는 호환되는 각 구성 요소의 디렉터리를 개별적으로 지정할 수 있습니다.

```sh
acemusic service start \
  --models /path/to/models \
  --target /path/to/lm \
  --drafter /path/to/drafter \
  --dit /path/to/dit \
  --decoder /path/to/decoder \
  --backend mlx --bits 8
```

이 경로에는 이 프로젝트의 루프형 언어 모델, 토큰 어휘, 오디오 파이프라인과 호환되는 가중치가 있어야 합니다. 임의의 언어 모델 체크포인트는 사용할 수 없습니다. 모델 이름을 등록하는 레지스트리는 없습니다. [`acemusic download`](#downloading-the-models)로 공개된 가중치를 다운로드합니다.

<a id="backend-and-precision"></a>

## 백엔드와 정밀도

| 선택 | 제어 대상 | 주요 제한 사항 |
| --- | --- | --- |
| `--backend mlx` | MLX DiT와 디코더, LM도 기본적으로 MLX 사용 | Apple silicon용이며, DSpark 가중치가 있으면 DSpark 사용 |
| `--backend pytorch --lm-backend vllm` | PyTorch 오디오와 vLLM 언어 모델 | 실제 GPU와 플랫폼에 맞는 의존성을 설치해야 함. 드래프트 모델은 `acemusic setup --with-drafter`로 활성화하거나 `--drafter PATH`로 지정 |
| `--backend pytorch --audio-device mps --lm-backend mlx` | Mac의 PyTorch 오디오와 MLX 언어 모델 | 두 프레임워크가 같은 컴퓨터의 메모리를 사용 |
| `--backend pytorch --lm-backend transformers` | PyTorch 오디오와 기본 Transformers 구현에서 실행되는 언어 모델 | Transformers가 지원하는 모든 장치에서 쓸 수 있는 이식성 기준 구현(`--lm-device cuda`, `mps`, `cpu`). BF16만 지원하며 드래프트 모델 없이 한 번에 요청 하나만 처리 |
| `--lm-backend nanovllm` | PyTorch 오디오와 캡처된 디코딩 그래프를 사용하는 직접 작성한 Qwen3.5 백본 | ROCm을 사용하는 AMD GPU에서 가장 빠른 선택지. 같은 가중치 비트 수에서 llama.cpp 대비 1.2x, 이식성 기준 구현 대비 2x 속도. 시퀀스 하나만 처리하며 드래프트 모델은 사용하지 않음. `--bits`로 패킹 비트 수를 선택하며 `--lm-device`와 `ACEMUSIC_NANOVLLM_*` 옵션이 적용됨 |
| `--backend cpp` | C++ LM, DiT, 디코더 | 먼저 해당 [C++ 패키지](../../../acemusic/backend/README.md#run-the-c-backend)를 설치하고 GGUF 가중치를 준비해야 함 |
| `--backend pytorch --lm-backend cpp` | PyTorch DiT와 디코더, 음악 토큰을 생성하는 `acemusic-lm` | `acemusic-lm`을 설치하고 GGUF 파일을 변환해야 함(기본값은 4비트 `lm-Q4_K_M.gguf`, 추측 디코딩에는 `drafter.gguf`도 필요). 오디오에는 배포된 PyTorch 가중치를 그대로 사용하므로 두 가중치 세트가 모두 필요 |
| `--bits 4`, `8`, `16` | MLX 언어 모델과 드래프트 모델의 정밀도 | 기본값은 4. DiT나 디코더는 양자화하지 않음. MLX로 미리 양자화한 언어 모델(`src/tools/quantize_lm_mlx.py`)은 저장된 비트 수로 로드하며, 다른 `--bits`는 거부함 |
| C++의 `--bits 4`, `8`, `16` | `lm-Q4_K_M.gguf`, `lm-Q8_0.gguf`, `lm.gguf` | 기본값은 4. 언어 모델과 오디오 모델이 그래픽 카드를 공유하므로, 해당 파일이 없으면 설치된 변환 파일 중 가장 작은 파일을 사용 |
| vLLM의 `--bits 4`, `8`, `16` | `lm-int4`, `lm-int8`, `lm` | vLLM은 로드하면서 양자화하지 않으므로 비트 수가 폴더를 선택. 지정하지 않으면 실행 구성이 선택. FP8과 MXFP8은 `--precision`이나 `--target`으로 선택 |
| vLLM에서 ACE-Step 1.5 또는 YuE2의 `--bits 4`, `8`, `16` | 공개된 가중치를 로드하면서 압축 | 지정하지 않으면 카드 메모리에 따라 선택. 4를 선택해도 ACE-Step 1.5의 처음 여섯 층은 8비트를 유지 |
| Transformers 기준 구현의 `--bits` | 미지정 또는 16 허용 | 기준 구현은 BF16 체크포인트를 실행. 양자화는 MLX에서 제공하는 옵션 |
| nanovllm 런타임의 `--bits` | 4, 8, 16 | 디코딩 단계에 사용할 선형 레이어를 패킹. 기본값 4는 가장 빠르고 크기가 작으며, BF16 대비 로짓의 코사인 유사도는 0.992. 8은 유사도가 0.9998이며 속도는 3분의 1만큼 느림. 16은 BF16 유지 |
| `--draft-text N`, `--draft-music N` | 텍스트(계획과 악보) 및 음악 토큰에 대해 드래프트 모델이 한 라운드에 제안하는 토큰 수 | 0부터 8까지 지정. 0이면 해당 단계의 제안을 비활성화. 둘 다 0이면 MLX와 C++는 드래프트 모델을 로드하지 않음. 기본값은 백엔드마다 다르므로 사용하는 환경에서 측정해야 함 |
| `--staged` | LM 실행을 마치고 메모리에서 내린 뒤 오디오 모델을 로드 | 여러 모델이 동시에 사용하는 메모리를 줄임. 모든 토큰 생성이 끝난 뒤 오디오 처리를 시작하며, 동시 처리는 비활성화됨 |

C++는 `MODELS/gguf/`에서 추론 가중치를 로드합니다. `--target`, `--dit`, `--decoder`로 경로를 재지정해도 이 GGUF 경로는 바뀌지 않습니다. 원본 디렉터리는 토크나이저와 설정 메타데이터도 제공합니다. 빌드 방법, 측정 결과, 플랫폼 지원 범위는 저장소의 [백엔드 가이드](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/acemusic/backend/README.md)를 참조합니다. 인수를 지원한다는 사실만으로 해당 장치에서 테스트되었다고 판단해서는 안 됩니다.

고급 옵션에는 `--ar-python`, `--audio-python`, `--lm-device`, `--kv-cache-memory-bytes`, `--gpu-memory-utilization`이 있습니다. 전체 옵션은 `acemusic service start --help`와 자동 생성된 [명령 참조](cli.md#service-start)에서 확인할 수 있습니다. `ACEMUSIC_PYTHON`은 모델 실행기의 인터프리터를 선택합니다. `--ar-python`과 `--audio-python`은 그 안에서 모델을 실행하는 워커의 인터프리터를 선택합니다.

<a id="downloading-the-models"></a>

## 모델 다운로드

`acemusic download`는 이 컴퓨터의 구성에서 로드할 모델 폴더들을 모델 저장 폴더로 다운로드하고, 이 저장 폴더를 앞으로 사용할 위치로 저장합니다. Python 환경은 필요하지 않습니다.

```sh
acemusic download --dry-run            # what would be fetched, and how much is missing
acemusic download                      # into the saved models folder, or the default one
acemusic download --models /path/to/models --source modelscope --precision int4
```

| 선택 항목 | 선택 방법 |
| --- | --- |
| 다운로드할 폴더 | NVIDIA GPU: 실행 구성의 정밀도에 맞는 언어 모델(`lm`, `lm-int8`, `lm-int4`. 저장소에 해당 정밀도가 없으면 서비스와 같은 방식으로 대체), `dit`, `decoder`. Apple silicon: MLX로 미리 양자화한 언어 모델 `lm-mlx-4bit`(`--precision int8`이면 `lm-mlx-8bit`, `--precision bf16`이거나 저장소에 해당 폴더가 없으면 `lm`), 이어서 `drafter`, `dit`, `decoder`. AMD GPU: `lm`, `dit`, `decoder`. Linux의 ROCm vLLM 빌드는 `lm`을 읽으며, Windows의 캡처된 그래프 기반 런타임은 이를 직접 4비트로 패킹. `--precision`으로 다른 언어 모델을 요청할 수 있음 |
| 허브 | `--source huggingface`, `modelscope` 또는 `auto`(기본값). Hugging Face가 제대로 응답하면 사용하고, 아니면 ModelScope나 hf-mirror.com을 사용합니다. 멈추거나 너무 느린 다운로드는 다른 소스에서 받던 곳부터 이어집니다. 미러 사용 여부는 `ACEMUSIC_DOWNLOAD_SOURCE=auto\|official\|mirror` 또는 `POST /api/downloads`로 정하며 엔진과 패키지에도 적용됩니다. `HF_ENDPOINT`와 `MODELSCOPE_DOMAIN`으로 다른 주소를 지정할 수 있습니다. |
| 저장소 | Hugging Face는 `ACE-Music/ACE-Music-V1-Flash`, ModelScope는 `ACEMusic/ACE-Music-V1-Flash` 사용. `ACEMUSIC_MODEL_REPOSITORY`로 다른 저장소 지정 |
| 토큰 | `HF_TOKEN` 또는 Hugging Face 로그인 시 저장된 토큰, `MODELSCOPE_API_TOKEN`. 비공개 저장소는 토큰 없는 요청을 거부 |
| 저장 폴더 | `--models`, 저장된 모델 폴더, `$XDG_DATA_HOME/acemusic/models` 순으로 선택(기본값 `~/.local/share/acemusic/models`) |

파일은 `NAME.part`로 저장되며, 크기와 대용량 파일의 SHA-256이 허브에 명시된 값과 일치하면 이름을 변경합니다. 다운로드가 중단되면 명령을 다시 실행했을 때 이미 받은 부분부터 이어서 받습니다. 명시된 크기와 일치하는 파일이 이미 있으면 다시 다운로드하지 않습니다. 디스크 여유 공간이 아직 받아야 할 용량보다 적으면 다운로드를 시작하기 전에 중단합니다. 연결에서 45초 동안 데이터를 받지 못하면 연결을 끊고 다시 연결합니다. 4번 연속 시도해도 데이터를 받지 못하면 받은 부분을 보존하고 명령을 종료합니다. 다운로드는 `HTTPS_PROXY`에 지정된 프록시를 사용하며, 이 값이 없으면 Windows에서는 시스템 설정의 프록시를 사용합니다. `--json`은 `models`, `source`, `repository`, `folders`, `bytes`, `remaining_bytes`, `downloaded`를 출력합니다.

<a id="launch-configuration-chosen-for-the-gpu"></a>

## GPU에 맞춰 선택되는 실행 구성

NVIDIA GPU가 있는 컴퓨터에서는 서비스를 시작할 때 GPU 메모리 용량에 따라 언어 모델 정밀도, 스트리밍 또는 단계별 생성, 메모리 옵션을 선택합니다. Apple silicon에서는 칩에 따라 스트리밍 또는 단계별 생성을 선택합니다. `acemusic hardware`는 아무것도 시작하지 않고 감지한 하드웨어와 권장 구성을 보여줍니다(`--json`으로 같은 내용을 데이터로 출력). 실행 중인 서비스의 `GET /api/launch`는 이번 실행에 실제로 적용된 구성도 보여줍니다. 서비스 로그의 첫 부분에도 같은 내용이 표시됩니다.

NVIDIA 카드가 여러 개이면 계획에 사용한 카드가 원래 GPU 번호를 유지한 채 목록의 맨 앞에 표시됩니다. 모든 카드에 UUID가 있으면 자동 선택은 전체 메모리가 가장 큰 카드를 우선합니다. 메모리가 같거나 드라이버가 오래된 경우에는 원래 순서를 유지합니다. 카드를 직접 고르려면 앱을 시작하기 전에 `CUDA_VISIBLE_DEVICES`를 설정하세요. 첫 번째 인덱스, GPU UUID 또는 하나로 특정되는 GPU UUID 접두사가 계획을 결정합니다. 값이 비어 있거나 잘못되면 NVIDIA 권장 구성을 제공하지 않습니다. MIG 인스턴스 선택자와, UUID를 보고하지 않는 드라이버에서 지정한 UUID는 이전과 같은 장치 순서를 따릅니다. 서비스는 사용자가 지정한 마스크를 바꾸거나 저장된 수동 선택을 다시 쓰지 않습니다. 새 권장 구성을 사용하려면 자동 구성으로 되돌리세요.

| GPU 메모리 | 언어 모델 | 생성 방식 | 옵션 | 근거 |
| --- | --- | --- | --- | --- |
| 4 GB | INT4 | 단계별 생성 | 저메모리 모드, 어휘 분할, float16 디코더 | 추정 |
| 6 GB | INT4 | 단계별 생성 | 위와 같음 | 메모리가 일부 점유된 RTX 3080 |
| 8 GB | INT4, RTX 40에서는 FP8, RTX 50에서는 MXFP8 | 스트리밍 | 위와 같음 | 메모리가 일부 점유된 RTX 3080(INT4) |
| 10 GB | INT8 | 스트리밍 | 위와 같음 | RTX 3080 |
| 12 GB | INT8 | 스트리밍 | 저메모리 모드, float16 디코더 | 추정 |
| 16 ~ 20 GB | INT8 | 스트리밍 | 없음 | 추정 |
| 24 GB 이상 | BF16 | 스트리밍 | 없음 | 추정 |

정밀도에 해당하는 모델은 모델 디렉터리에서 찾습니다. 각 폴더는 `lm`(BF16), `lm-int8`, `lm-int4`, `lm-fp8`, `lm-mxfp8`입니다. 선택한 모델이 설치되어 있지 않으면 메모리가 더 필요하지 않은 모델 중 가장 가까운 정밀도를 로드하며, 그것도 없으면 `lm`을 로드합니다. 이 내용은 로그에 기록됩니다. FP8과 MXFP8은 GPU 이름에 따라 선택하며, 설치된 vLLM이 이를 실행할 수 있는지는 아직 확인하지 않습니다. 선택 사항인 vLLM 드래프트 모델은 `acemusic setup --with-drafter`로 준비합니다. 기존 설치 위치는 `--models DIR`로 지정합니다. LM이나 드래프트 모델 중 하나라도 없으면 설정 과정에서 모델 다운로더로 필요한 체크포인트를 가져옵니다. 새 컴퓨터에서는 `acemusic download`로 오디오 모델을 받습니다. Python 환경과 두 원본 체크포인트가 모두 있으면 오프라인으로도 캐시를 준비할 수 있습니다. 다음에 서비스가 자동으로 시작될 때 해당 LM에 맞는 캐시를 사용합니다. `--drafter PATH`를 명시하면 캐시보다 우선합니다.

메모리가 부족하거나 그래픽 드라이버 오류로 시작에 실패하면 서비스가 스스로 다시 시작합니다. 먼저 드래프트 모델 없이, 다음에는 6 GB 카드의 메모리 옵션을 켠 단계별 생성으로, 마지막으로 설치된 더 가벼운 언어 모델로 시도합니다. 그동안 `readiness`는 `warming`이며 `service start`는 기다리면서 원인을 표시합니다. 성공한 구성은 드라이버, 실행 옵션, 저장된 선택, 버전이 바뀌거나 그래픽 메모리 여유가 늘어날 때까지 다음 시작에도 사용됩니다. `GET /api/info`의 `smaller`에 표시되며, `POST /api/launch` `{"recommended": true}`로 권장 구성을 다시 시도할 수 있습니다.

Apple silicon에서는 칩 이름에 따라 스트리밍 또는 단계별 생성만 선택합니다. 비트 수는 `--bits`나 페이지의 정밀도 전환 옵션으로 정합니다. 그 비트 수의 `lm-mlx-4bit` 또는 `lm-mlx-8bit`(`src/tools/quantize_lm_mlx.py`가 만든 파일)가 설치되어 있으면 MLX가 그것을 로드하고, 없으면 `lm`을 로드하면서 양자화합니다. `--target`으로 지정한 모델은 그대로 로드합니다. 메모리 옵션은 NVIDIA 런타임에만 해당합니다.

| 칩 | 생성 방식 | 근거 |
| --- | --- | --- |
| M 시리즈 Max 및 Ultra | 스트리밍 | M5 Max(함께 제공되는 기준 측정 결과). 나머지는 추정 |
| 그 외 모든 M 시리즈 칩 | 단계별 생성 | M2. 나머지는 추정 |

스트리밍에서는 이전 윈도우의 재생이 끝나기 전에 DiT와 오디오 디코더가 다음 윈도우의 처리를 마쳐야 합니다. 매번 새 오디오 20.48 s를 처리합니다. M2에서는 언어 모델이 생성하는 동안 768프레임 윈도우 하나를 처리하는 데 DiT는 41 ~ 68 s, 디코더는 18 ~ 33 s가 걸렸으며, 첫 오디오는 71 s 후에 준비되었습니다. 단계별 생성에서는 언어 모델이 곡 전체를 단독으로 생성하고 메모리에서 내려간 뒤 오디오 모델을 로드합니다. M2에서 단계별 생성 구성의 소요 시간은 아직 측정하지 않았습니다.

각 설정은 이번 실행의 플래그(`--precision bf16|int8|int4|fp8|mxfp8`, `--target`, `--staged`, `--kv-cache-memory-bytes`, `--gpu-memory-utilization`), 직접 지정한 환경 변수(`ACEMUSIC_LOW_VRAM`, `ACEMUSIC_SPLIT_VOCAB`, `ACEMUSIC_DECODER_HALF`, `ACEMUSIC_AUDIO_VRAM_GIB`. `0`을 포함하여 지정한 모든 값을 유지), 저장된 수동 설정, 권장 구성 순으로 적용됩니다. `--commands`를 사용하거나, 이 컴퓨터의 일반적인 백엔드와 다른 백엔드를 사용하거나, NVIDIA GPU, Apple silicon, AMD GPU가 모두 없는 컴퓨터에서는 자동 선택을 하지 않습니다. 일반적인 백엔드는 Apple silicon에서는 MLX이고, 그 외에는 PyTorch 오디오 모델과 함께 사용하는 vLLM입니다(`--bits`를 지정한 경우는 제외). ROCm을 사용하는 AMD GPU는 `--backend pytorch`로 실행되며 서비스가 플랫폼에 맞는 언어 모델 백엔드를 지정합니다. Linux에서는 ROCm vLLM 휠의 `--lm-backend vllm`을, Windows에서는 `--lm-backend nanovllm`을 사용합니다. Windows에서는 배포된 가중치를 로드할 때 4비트로 패킹하여 PyTorch에서 실행하므로 C++ 빌드나 GGUF 변환이 필요하지 않습니다. 두 런타임 모두 다른 쪽 플랫폼에서도 실행할 수 있습니다. DiT와 디코더는 계속 PyTorch의 ROCm 빌드에서 실행됩니다. Linux에서는 `acemusic setup`이 이 환경을 설치합니다. Windows에서는 AMD 그래픽 카드를 감지하면 중단하므로, 환경을 직접 준비하고([설치](../../../docs/INSTALL.md#amd-gpu-on-windows)) `ACEMUSIC_PYTHON`에 해당 인터프리터를 지정합니다.

직접 선택한 구성을 유지하려면 `settings.json`에 `launch` 객체를 추가합니다.

```json
{"launch": {"mode": "manual", "precision": "int4", "staged": true, "split_vocab": false}}
```

`mode`는 `auto`(기본값), `manual`(지정한 필드만 권장값을 대체하고 나머지는 권장값 유지), `off`(기존처럼 서비스 자체 기본값으로 시작) 중 하나입니다. 사용할 수 있는 필드는 `precision`, `staged`, `low_vram`, `split_vocab`, `decoder_half`, `audio_vram_gib`, `kv_cache_memory_bytes`, `gpu_memory_utilization`입니다. Apple silicon에서는 `staged`만 사용합니다. `ACEMUSIC_AUTO_CONFIG=0`은 이번 실행의 자동 선택을 끕니다. `ACEMUSIC_SIMULATE_VRAM_GIB=8`은 해당 메모리 용량의 GPU에 맞는 구성을 보여주고 적용합니다. 모델이 할당하는 메모리 양을 제한하지는 않습니다.

<a id="service-address-and-lifecycle"></a>

## 서비스 주소와 수명 주기

`localhost`, `127.0.0.1`, `::1`로 연결할 때는 셸에 설정된 HTTP 프록시를 자동으로 우회합니다. `NO_PROXY`를 설정할 필요가 없습니다. 원격 서비스 연결은 설정된 프록시를 계속 사용합니다.

서버는 루프백 주소에 바인딩됩니다. `--port`는 서버 포트를 변경하고, `ACEMUSIC_HOST`는 클라이언트가 연결할 주소를 지정합니다. 이 변수를 설정해도 서버가 네트워크 인터페이스에 노출되지는 않습니다.

`--port`와 `ACEMUSIC_HOST`를 지정하지 않으면 서비스는 포트 23765를 사용합니다. 다른 프로그램이 이미 사용 중이면 23784까지 차례로 비어 있는 다음 포트를 찾습니다. 선택한 주소는 `settings.json`과 같은 디렉터리의 `service.json`에 기록합니다. 클라이언트는 이 파일을 읽으므로 `acemusic run`, `acemusic ps`, 데스크톱 앱은 서비스가 어느 포트를 사용하든 연결할 수 있습니다. `acemusic ps`는 주소를 출력합니다. 포트를 명시하면 지정한 포트를 그대로 사용합니다. 이미 사용 중이면 시작에 실패하고 그 사실을 알립니다. 해당 포트에서 다른 프로그램이 클라이언트에 응답하면 클라이언트는 그 응답 대신 다른 프로그램이 사용하는 포트임을 알립니다. `GET /api/identity`는 `{"service": "acemusic", "version": ...}`를 반환합니다. 클라이언트는 이를 통해 이 서비스와 다른 프로그램을 구별합니다.

```sh
# Start in the background
acemusic service start --models /path/to/models --port 8776

# Use this address for subsequent commands in this shell
export ACEMUSIC_HOST=http://127.0.0.1:8776
acemusic ps --json
acemusic run "Instrumental jazz trio" -o jazz.flac --json
```

- 클라이언트를 닫아도 서비스와 로드된 모델은 상주합니다. `run` 실행 중 Ctrl-C를 누르면 해당 클라이언트의 곡 생성을 중지하고 종료 코드 130으로 종료합니다.
- `acemusic stop ID`는 곡 생성을 중지하고 완료된 오디오는 유지합니다. 서비스를 종료하거나 모델 메모리를 모두 해제하지는 않습니다.
- `pause`와 `stop`은 다른 터미널이나 스크립트에서 기존 서비스를 제어하며, 서비스가 없을 때 새로 시작하지 않습니다. `resume`은 서비스를 다시 시작하여 저장된 곡의 생성을 이어갈 수 있습니다.
- `acemusic service stop`은 `ACEMUSIC_HOST`가 가리키는 서비스를 종료하고 모델을 메모리에서 해제합니다. 포그라운드 서비스와 자동으로 시작된 백그라운드 서비스 모두에 사용할 수 있습니다. 모델 준비를 기다리지 않고 종료 요청을 바로 보내며, 서비스 포트가 연결을 거부할 때까지 기다립니다. 종료 명령은 서비스가 없을 때 새로 시작하지 않습니다. `--json`은 성공 시 `{"running":false,"host":"…"}`를 반환하며, 포트가 이미 연결을 거부하는 경우도 포함합니다. 네트워크 시간 초과와 주소 확인 오류는 오류로 보고하며 종료 성공으로 처리하지 않습니다. `--quiet`는 진행 상황을 숨기고 결과와 오류는 표시합니다.
- 페이지에서도 서비스를 중지할 수 있습니다. **설정**에서 **서비스 중지**를 선택합니다. 같은 종료 요청을 보낸 뒤 서비스가 중지되었음을 표시합니다. 데스크톱 클라이언트의 아이콘 메뉴에는 **완전히 종료**가 있습니다.
- 종료 요청이 수락되면 CLI는 최대 약 45초 동안 서비스 상태를 반복 확인합니다. 서비스가 계속 응답하면 명령은 종료 코드 1로 종료하고 시간 초과를 보고합니다. 기다리는 동안 Ctrl-C를 누르면 종료 코드 130으로 종료하며, 이미 보낸 종료 요청은 취소되지 않습니다. 실행기의 기존 정리 절차는 최대 30초 동안 기다린 뒤 남아 있는 관리 대상 프로세스를 종료합니다.
- `serve`를 실행한 터미널에서 Ctrl-C를 누르면 포그라운드 서비스가 종료됩니다. 기능이 제한된 `--upstream-port` 웹 프록시는 종료 요청을 전달하지 않습니다.
- 시작 시 사용하는 모델이나 백엔드를 바꾸려면 진행 중인 곡 생성을 완료하거나 중지하고, 서비스를 종료한 뒤 새 인수로 시작합니다. 같은 포트에서 다른 서버를 시작해도 기존 서비스의 설정은 바뀌지 않습니다.
- 포트가 여러 개면 서비스도 별개이며 모델 메모리가 중복 사용될 수 있습니다. 한 Mac에서 설정을 바꿀 때는 서비스 하나를 사용하는 편이 좋습니다.
- `ACEMUSIC_HOST`가 로컬 주소가 아니면 해당 주소에 연결하며 원격 서비스를 자동으로 시작하지 않습니다. 원격 루프백 서비스에는 보통 터널을 통해 접근합니다. 이 변수만 설정해도 터널이 구성되지는 않습니다.

웹/API에서는 MLX LM의 정밀도를 바꿔 다시 로드하고, 모델 및 오디오 디렉터리를 저장할 수 있습니다. 이는 `serve`를 시작하는 것과 별개의 작업입니다. [HTTP API](http-api.md#service)를 참조합니다. 시작 시 구성 요소 경로를 명시적으로 재지정했다면 설정 변경으로 서비스를 다시 시작한 뒤에도 그 지정이 적용됩니다.

<a id="settings-and-files"></a>

## 설정과 파일

디렉터리는 `service start` / `serve`에 명시한 인수, 저장된 설정, 기본값 순으로 적용됩니다. 시작 플래그는 해당 실행에만 적용되며, 이후 실행의 기본값으로 자동 저장되지 않습니다. 정밀도와 백엔드 플래그도 `settings.json`에 저장되지 않습니다.

| 파일 또는 위치 | 용도 |
| --- | --- |
| `$XDG_CONFIG_HOME/acemusic/settings.json` | 저장된 모델, 오디오, SheetSage2 위치. `XDG_CONFIG_HOME`의 기본값은 `~/.config` |
| `$XDG_CONFIG_HOME/acemusic/service.log` | 자동으로 시작된 서비스의 stdout/stderr |
| `AUDIO_DIR/logs/` | LM/오디오 로드 실패를 포함한 워커 진단 정보 |
| `AUDIO_DIR/versions/ID/session.json`, `song.json`, `events.jsonl` | Rust가 관리하는 작업 메타데이터, 곡 필드, 순서대로 기록된 이벤트 |
| `AUDIO_DIR/versions/library.json`, `prompts.json` | 기존 라이브러리와 프롬프트 파일 형식 |
| `AUDIO_DIR/versions/` | 원시 오디오, 모델 연산 체크포인트, 미디어. 기존 파일도 계속 읽을 수 있음 |
| `AUDIO_DIR/service.lock`, `engine.lock` | 두 서비스나 모델 실행기가 같은 출력 디렉터리를 동시에 점유하지 못하도록 방지 |
| 소스 체크아웃의 `models/`, `outputs/` | 소스 체크아웃에서 실행할 때의 기본 위치 |
| `$XDG_DATA_HOME/acemusic/models/`, `outputs/` | 패키지 설치 시 기본 위치. `XDG_DATA_HOME`의 기본값은 `~/.local/share` |

<a id="diagnose-a-failure"></a>

## 오류 진단

| 증상 | 확인 사항 또는 다음 조치 |
| --- | --- |
| `acemusic`을 찾을 수 없음 | 네이티브 프로그램을 설치하거나 `target/release/acemusic`을 빌드합니다. Python이나 스킬만 설치하면 실행 파일은 제공되지 않습니다 |
| `ps`가 `running: false`를 보고함 | 응답한 서비스가 없습니다. 첫 요청 전이라면 정상일 수 있습니다 |
| `readiness: warming` | 서비스가 준비될 때까지 기다립니다. 로드가 더 진행되지 않으면 로그를 확인합니다 |
| 서비스가 시작되기 전에 종료됨 | `service.log`를 읽고 의존성 임포트, 모델 경로, 포트 사용 여부를 확인합니다 |
| `readiness: failed` | `acemusic ps --json`의 `failure.cause`를 확인합니다. 더 가벼운 구성은 이미 시도했습니다. 다시 시도하기 전에 서비스와 워커 로그도 읽습니다 |
| 워커가 강제 종료됨 / 메모리 부족 | 다른 상주 서비스를 확인합니다. 관리 중인 불필요한 서비스를 중지하거나, LM 정밀도를 낮추거나, 단계별 생성 모드를 고려합니다 |
| 같은 시드로 다른 결과가 나옴 | 모델 가중치, 백엔드, 정밀도, 샘플링, 동시 처리 조건을 기록합니다. 시드만으로 동일한 오디오가 보장되지는 않습니다 |
| SheetSage2를 사용할 수 없음 | `acemusic sheetsage2`로 설정을 확인합니다. 채보에는 별도의 환경과 메모리가 필요합니다 |

같은 오류가 발생했을 때 모델을 반복해서 다시 시작하지 않습니다. 오류 정보를 보존하고 확인된 원인부터 해결합니다.

<a id="recovery-and-compatibility"></a>

## 복구와 호환성

서비스는 기존 `state.npz` 헤더를 페이지 단위로 읽고 같은 디렉터리에 `session.json` 메타데이터를 추가합니다. 기존 `song.json`, `events.jsonl`, 오디오, 모델 파일은 보존합니다. `library.json`과 `prompts.json`도 계속 사용합니다. 새 모델 스냅샷은 `compute-ATTEMPT.npz`입니다. `acemusic` 프로그램이 도입되기 전 버전에서는 이 서비스로 생성을 이어간 곡을 열 수 없습니다. 이전 버전으로 돌아갈 수 있다면 곡 폴더의 사본을 보관합니다.

서비스를 다시 시작해도 이전 대기열의 작업을 다시 제출하지 않습니다. 기록은 저장된 상태를 읽습니다. 저장 당시 실행 중이던 세션은 기존 Session.restore 규칙에 따라 처음 접근할 때 일시 중지 상태로 복원됩니다. 연산 파일이 없거나 오디오 길이가 맞지 않으면 오류가 발생합니다. 서비스는 길이 불일치를 감추기 위해 오디오를 잘라내지 않습니다. 생성을 재개할 때는 마지막으로 유효한 연산 스냅샷을 사용합니다.

작동 중 모델 실행기와의 연결이 끊기면 서비스를 사용할 수 없게 되고 진행 중인 작업은 실패로 표시됩니다. 다시 시작하려면 수동 조작이 필요합니다. 정상적인 서비스 종료 시에는 일시 중지를 요청하고 최대 30초 동안 기다린 뒤 관리 대상 프로세스 트리를 정리합니다. Unix는 전용 프로세스 그룹을, Windows는 Job Object를 사용하며 관련 없는 서비스에는 영향을 주지 않습니다. 디렉터리 잠금은 여러 프로세스가 곡 라이브러리를 동시에 점유하지 못하게 합니다.

<a id="background-and-foreground-operation"></a>

## 백그라운드 및 포그라운드 실행

`acemusic service start`는 항상 백그라운드에서 서비스를 시작합니다. stderr에 로드 진행 상황을 표시하고 `readiness: "ready"`가 될 때까지 기다린 뒤 터미널 제어권을 돌려줍니다. 대화형 터미널에는 모델 루트 경로 하나, 개별 로드 및 예열 시간, 최종 전체 시작 시간을 보여주는 모델 트리가 실시간으로 표시됩니다. 트리 위에는 장치 모델, OS/아키텍처, GPU 목록, GPU 메모리의 전체 용량과 가용 용량이 표시됩니다. 메모리는 시작 시점에 측정합니다. Apple silicon은 `Unified memory`로 표시됩니다. 가용 용량은 OS의 여유 페이지, 비활성 페이지, 추측 페이지를 바탕으로 한 추정값이며, Metal에서 그만큼 할당할 수 있음을 보장하지 않습니다. 장치 정보를 얻지 못하면 `Unavailable`로 표시합니다.

예열 시간은 각 워커 내부의 시작 준비 요청에서 누적하며, 모델 로드 시간과 조정 프로세스의 대기 시간은 제외합니다. 요청 연산과 파일 I/O는 포함합니다. LM과 DSpark는 추측 추론을 함께 실행하므로 드래프트 모델에는 `shared
with LM`이라고 표시합니다. DiT에는 텍스트 조건 처리와 노이즈 제거 시간이 포함되며, 디코더에는 모든 예열 디코딩 호출이 포함됩니다. 작업이 동시에 진행되므로 이 시간들의 합이 실제 경과 시간과 일치하지 않을 수 있습니다. 여러 구성 요소를 함께 로드하는 네이티브 로더는 합산 시간을 명시적으로 보고합니다. 상세 로더 경로와 이벤트는 `service.log`에 기록됩니다.

출력을 리다이렉트하면 최종 트리를 일반 텍스트로 한 번만 표시합니다. `NO_COLOR`는 색상을 끄고, `TERM=dumb`은 커서 갱신을 끕니다. `--quiet`는 진행 상황을 숨기고, `--json`을 사용해도 진행 상황은 stderr에 표시됩니다.

`--json`은 `{"running":true,"readiness":"ready","host":"…"}`를 반환합니다. 기존 서비스가 있으면 재사용하고, 이미 예열 중이면 완료될 때까지 기다립니다. 모델이나 디렉터리 옵션을 명시하면 실행 중인 구성과 일치해야 합니다. 일치하지 않거나 이전 버전의 서비스가 해당 옵션을 확인할 수 없으면 오류가 발생합니다. 서비스를 중지한 뒤 원하는 옵션으로 다시 시작합니다. 옵션은 이번 실행에만 적용되며 기본값으로 저장되지 않습니다.

`--port`는 이번 시작 명령이 사용할 로컬 루프백 서비스를 선택합니다. 이후 명령에서는 그에 맞는 `ACEMUSIC_HOST`를 사용해야 합니다. 예를 들어 8776에서 시작했다면 `ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic service stop`을 사용합니다. `--port`가 없으면 일반적인 호스트 환경 변수와 기본 포트를 사용합니다. 클라이언트는 다른 컴퓨터에서 실행되고 있지 않은 서비스를 새로 시작할 수 없습니다.

`service start`를 기다리는 동안 Ctrl-C를 누르면 클라이언트가 종료 코드 130으로 종료됩니다. 분리된 서비스는 로드하거나 실행 중인 상태를 유지합니다. 서비스까지 취소하려면 `service stop`을 사용합니다. 여러 로컬 시작 요청이 동시에 들어오면 실행 잠금을 공유하고 같은 서비스를 재사용합니다.

`acemusic serve`는 포그라운드 실행 진입점으로 유지됩니다. 터미널을 점유하고 그곳에 로그를 출력하며, Ctrl-C를 누르면 서비스와 모델 프로세스가 종료됩니다. 프록시 옵션인 `--upstream-port`는 이 포그라운드 진입점에서만 사용할 수 있습니다. 두 실행 모드는 같은 서비스 구현을 사용하며 모두 `service stop`으로 종료할 수 있습니다.
