<a id="flash-inference-backends"></a>

# Flash 추론 백엔드

[English](../../../../../acemusic/backend/README.md) · [简体中文](../../../zh/acemusic/backend/README.md) · [日本語](../../../ja/acemusic/backend/README.md) · 한국어

명령줄과 웹 서비스는 같은 세션 코디네이터를 사용합니다. 코디네이터는 음악 토큰 타임라인, 고정 윈도우 스트리밍, 전체 곡 렌더링, 오디오 제공을 관리합니다. 백엔드를 선택하면 코디네이터의 요청에 응답하는 상주 모델이 달라집니다.

| 디렉터리 | 언어 모델 | 음악 토큰 → 잠재 표현 → PCM |
| --- | --- | --- |
| `mlx/` | DSpark 드래프트 모델을 사용하는 루프형 언어 모델 | MLX DiT와 오디오 디코더 |
| `pytorch/` | Linux vLLM 워커, 기본 Transformers(`--lm-backend transformers`), 캡처 그래프 런타임(`--lm-backend nanovllm`)에서 실행하는 루프형 언어 모델 | PyTorch DiT와 오디오 디코더 |
| `src/cpp/` | llama.cpp에서 실행하는 루프형 언어 모델. DSpark 드래프트 모델을 변환해 두면 함께 사용합니다. | llama.cpp의 ggml에서 실행하는 DiT와 오디오 디코더 |

<a id="check-the-pytorch-audio-models-independently"></a>

Apple silicon에서는 Flash, ACE-Step의 두 버전, YuE2가 같은 MLX 환경을 사용합니다. 소스에서는 `mlx` 추가 항목을 설치하세요. 아래 모델별 Torch 추가 항목은 PyTorch 설치용입니다. 원본 모델 파일을 그대로 사용하며, 백엔드를 바꿀 때 가중치를 변환할 필요가 없습니다. SheetSage2는 별도 환경을 사용합니다.

MLX에서 ACE-Step 1.5는 0.6B LM을 쓰거나 Mac의 메모리가 24 GiB 이상이면 자동으로 LM의 투영을 8비트로 실행합니다. 24 GiB 미만이면 ACE-Step 1.5를 단계별로 실행합니다. 단계별로 실행하는 4B LM과 YuE2는 16 GiB 이상에서 8비트, 그 미만에서는 4비트를 사용합니다. 메모리 기준은 추정치입니다. `--bits 4`, `--bits 8`, `--bits 16`으로 직접 지정할 수 있습니다. 이 선택은 메모리에서만 적용되며 오디오 모델과 파일은 변경되지 않습니다. ACE-Step 1.0에는 음악 LM이 없습니다. Torch 경로를 쓰려면 `--backend pytorch`를 지정하세요. NVIDIA 카드에서는 ACE-Step 1.5와 YuE2의 언어 모델이 vLLM으로 실행됩니다. vLLM은 설정할 때 모델과 함께 설치되며, 실행할 수 없는 환경에서는 Transformers를 사용합니다. 가중치는 16비트 그대로 또는 8비트로 두어 오디오 모델과 함께 카드에 올릴 수 있는 쪽을 고릅니다. 작은 카드에서는 둘이 번갈아 사용하며 언어 모델은 8비트, 그래도 들어가지 않으면 4비트를 씁니다. 여기에서도 `--bits`로 지정할 수 있고 파일은 변경되지 않습니다. C++와 GGUF는 Flash 전용입니다.

## PyTorch 오디오 모델 개별 검증

상주 워커는 `pytorch/dit.py`와 `pytorch/audio_decoder.py`를 로드합니다. DiT는 릴리스 가중치 디렉터리와 기본 플로우 샘플러를 사용합니다. 디코더는 128채널 float32 잠재 표현을 받아 48 kHz 스테레오를 반환합니다. 각 명령은 선택한 오디오 모델만 로드합니다. 로컬 MPS 재실행에는 PyTorch 2.15.0과 Transformers 5.12.1을 사용했습니다.

`music_tokens`, `condition`, `seed`가 들어 있는 기존 요청 JSON을 재실행합니다. 기준 생성에서 저장한 초기 노이즈와 잠재 표현을 전달합니다. 그런 다음 해당 **기준 잠재 표현**으로 디코더를 실행해 디코더만 따로 비교합니다. 두 명령 모두 샘플 위치를 맞춘 지표를 출력하고 실제 float32 출력을 저장합니다. 테스트 입력에 정해 둔 허용 오차를 `--min-snr-db`로 지정하면 출력의 오차가 허용 범위를 벗어날 때 명령이 실패합니다.

```sh
PYTHONPATH=. python src/tools/dev/check_pytorch_audio.py dit \
  --assets "$DIT_DIR" --request request.json --noise noise.npy \
  --reference reference-latent.npy --out replay/latent.npy
PYTHONPATH=. python src/tools/dev/check_pytorch_audio.py decoder \
  --assets "$DECODER_DIR" --latent reference-latent.npy \
  --reference reference-pcm.npy --out replay/pcm.npy
```

디코더를 비교할 때 `peak_error`는 절대 차이가 가장 큰 첫 번째 지점의 스테레오 샘플 인덱스(0부터 시작), 초 단위 시각, 채널을 알려 주며, 정확히 일치하면 `null`입니다. 들리는 음질의 척도가 아니라 살펴볼 구간을 찾는 용도로 사용하세요.

<a id="run-the-pytorch-worker"></a>

## PyTorch 워커 실행

저장소 루트에서 실행합니다. 모든 백엔드는 같은 모델 디렉터리를 읽습니다. `--models`로 다른 경로를 지정하지 않으면 이 저장소의 `models/`를 사용합니다.

| 디렉터리 | 내용 |
| --- | --- |
| `lm/` | 언어 모델 체크포인트: `model.safetensors`, `config.json`, 토크나이저 파일, `loop/`(`config.json`, `weights.safetensors`) |
| `drafter/` | DSpark 드래프트 모델: `model.safetensors`, `config.json`. MLX 언어 모델이 사용합니다. vLLM에서는 `--drafter`로 명시하거나 `acemusic setup --with-drafter`로 준비한 로컬 캐시를 사용할 수 있습니다. |
| `dit/` | `weights.safetensors`, `config.json`, `tokenizer/` |
| `decoder/` | `weights.safetensors`, `config.json` |

`--target`, `--drafter`, `--dit`, `--decoder`는 각각 이 네 디렉터리 중 하나를 대체합니다.

오디오 환경에는 해당 플랫폼용 PyTorch 빌드와 NumPy, Transformers, safetensors가 필요합니다. 배포된 PyTorch DiT는 조건부 예측만 사용합니다. 기본 midpoint 솔버는 16단계를 수행합니다. CUDA와 ROCm에서는 설치된 causal-conv1d 및 flash-linear-attention 커널을 DiT가 사용할 수 있습니다. `pytorch` 선택 의존성을 설치하면 flash-linear-attention이 함께 설치됩니다. 이 의존성이 없으면 Transformers가 게이트 델타 규칙을 PyTorch로 실행하며, RTX 3080에서 768프레임 윈도우를 처리하는 데 1.35 s 대신 2.1 s가 걸립니다. DiT의 `generate` 지표에는 사용 중인 커널이 `gdn_backend`와 `conv_backend`로 표시됩니다. LM 환경에는 Model Runner V2 로짓 프로세서 API를 지원하는 vLLM이 필요합니다. 기준 ROCm 빌드는 `0.34.0rc1.dev1108+gf8b29fab4`입니다. DSpark에는 해당 추측 디코딩 방식을 지원하는 빌드가 필요합니다. vLLM에서 드래프트 모델을 사용하려면 `--drafter`를 전달합니다.

```sh
python -m acemusic.generate \
  --backend pytorch --lm-backend vllm \
  --models "$MODELS" \
  --ar-python "$VLLM_PYTHON" --audio-python "$TORCH_PYTHON" \
  --caption "$CAPTION" --lyrics "$LYRICS" --abc --out runs
```

코디네이터는 모든 플랫폼에서 NumPy와 SciPy를 사용합니다. 완료된 각 세션은 디코더의 원본 48 kHz 스테레오 출력을 `audio.f32`에 저장합니다. CLI 내보내기와 워크벤치 다운로드는 −16 LUFS를 목표로 하는 BS.1770 통합 라우드니스 게인을 하나 적용한 뒤, 4× 오버샘플링 소프트 클리핑(니 −2 dB, 임계값 −0.01 dB)을 거쳐 24비트 스테레오 WAV를 기록합니다. 클리퍼로 인해 최종 라우드니스가 조금 달라질 수 있습니다. 실시간 재생은 디코더의 원본 부동 소수점 샘플을 바로 스트리밍합니다. 완성된 버전을 열거나 다시 재생할 때는 트랙 전체에 하나의 게인을 사용합니다. CLI는 기본적으로 스트리밍합니다. 마지막 음악 토큰이 나온 뒤 한 번에 렌더링하려면 `--whole-song`을 추가합니다. `--seed`를 생략하면 곡에 사용할 새 난수 시드를 생성합니다. 두 워커가 GPU를 공유하면 vLLM의 KV 캐시와 메모리 사용 비율이 그래픽 카드에 맞게 정해집니다. 10 GB 카드에서는 512 MiB와 0.3이며, 22 GB를 초과하는 카드에서는 4 GiB와 0.6입니다. `--kv-cache-memory-bytes`와 `--gpu-memory-utilization`으로 변경할 수 있습니다.

루프 깊이는 언어 모델을 시작할 때 선택합니다. `ACEMUSIC_LOOP_DEPTH`를 `1`, `2`(기본값), `3` 중 하나로 설정합니다. 코어 레이어 8–15는 반복할 때마다 가중치를 공유하고 캐시는 따로 사용합니다. 모델은 세 깊이를 모두 지원합니다. 해당 체크포인트의 `loop/config.json`은 반복할 때마다 직교 주입을 선택합니다.

MLX와 PyTorch 워커는 같은 루프 설정을 읽습니다. `src/cpp/convert/convert_lm.py`로 새로 변환한 GGUF는 반복 3회분의 슬롯을 확보하며, 같은 파일로 요청한 횟수만큼 실행합니다. 워커는 시작할 때 GGUF와 선택한 체크포인트의 주입 설정이 같은지 확인합니다. DSpark 드래프트 모델은 깊이별 특징 인덱스를 `target_layer_ids_by_depth`에 선언합니다. MLX와 vLLM은 드래프트 모델을 열 때 해당 인덱스를 선택하며, 모든 깊이에 같은 가중치 파일을 사용합니다. 패치된 GGUF 변환기는 드래프트 GGUF에 같은 인덱스 목록 3개를 기록하고, C++ 워커는 로드할 때 하나를 선택합니다. 세 백엔드 모두 일치하는 드래프트 모델이 없으면 대상 모델만으로 샘플링합니다.

서비스 워커에 BF16 가중치를 로드하고 프롬프트 2개를 개별 처리했습니다. 깊이 1, 2, 3에서 탐욕 디코딩으로 생성한 토큰 48개와 각 토큰의 로그 확률이 모두 일치했습니다. 첫 번째 프롬프트에서는 각각 24, 32, 40개 논리 레이어 전체의 프리필 활성화 값도 일치했습니다.

MLX와 C++ 런타임 검증에는 설치된 릴리스 LM을 짧은 생성용 테스트 입력으로 사용했으며, 세 깊이 각각에서 직교 주입을 활성화했습니다. MLX에서는 배치 크기 1과 2로 계획, 악보, 음악 단계를 검증했습니다. C++ 검증에서는 변환된 GGUF 하나를 세 깊이 모두에서 로드했습니다. 이 기본 동작 검증은 추론 메커니즘을 확인합니다.

Apple silicon에서는 LM과 오디오의 기본 백엔드가 MLX입니다. Metal에서 PyTorch 오디오 스택을 실행하려면 `--backend pytorch --audio-device mps --lm-backend mlx`를 전달합니다. 모델 디렉터리에 호환되는 `drafter/`를 선택적으로 둘 수 있습니다. 워커마다 별도의 Python 환경을 사용할 수 있습니다. Linux에서는 CUDA와 ROCm 모두 PyTorch의 `cuda` 장치를 사용합니다.

Moore Threads GPU에서는 PyTorch의 MUSA 빌드와 일치하는 `torch_musa`, MATE(`mate` / `mate-mubin`), 그리고 vLLM의 MUSA 빌드를 설치한 뒤 같은 명령으로 실행할 수 있습니다. `acemusic/host/accelerator.py`는 각 워커에서 첫 `import torch` 전에 `torch_musa`(설치된 경우 `torchada` 포함)를 임포트하며, `torchada`가 없으면 `select_device()`와 `gpu_api("musa")`가 직접 `torch.musa`로 폴백합니다. `musa` 장치에서는 `worker.py`가 `acemusic/backend/pytorch/musa/`(MATE `gdn_prefill`/`norm`, muDNN FP8 MLP, 융합 Triton 연산을 사용하는 `MusaFlashDiT`와 NHWC 스테레오 합성곱, 폴리페이즈 업샘플링, GEMM iRFFT + Triton OLA를 사용하는 `MusaFlashAudioDecoder`)를 기본으로 로드합니다. `ACEMUSIC_MUSA_AUDIO_OPT=0`으로 기본 PyTorch 모듈로 되돌릴 수 있고, `ACEMUSIC_DIT_FP8=none`으로 DiT MLP를 BF16으로 유지할 수 있습니다. `lm_plugin.py`의 `allow_musa_quantization`은 vLLM의 compressed-tensors 기능 기준을 MUSA 아키텍처 번호(MTT S5000에서는 31)로 낮춰 FP8/INT8과 네이티브 `MusaMP31W4A16LinearKernel` 또는 `TritonW4A16LinearKernel`이 있는 W4A16을 지원합니다. 어휘 슬라이싱을 지원하는 vLLM 빌드(`MooreThreads/vLLM-MT` `v0.32.0_opt`)에서는 단계별 어휘 마스킹과 `VLLM_DSPARK_VOCAB_SLICES`도 활성화됩니다. TorchInductor는 `ACEMUSIC_COMPILE=1`을 설정하지 않으면 MUSA에서 꺼져 있습니다. 서비스는 이 카드에서 `drafter/`의 공개된 DSpark 드래프트 모델을 기본으로 사용합니다(`--drafter DIR`로 변경 가능).

MTT S5000(80 GB, `MooreThreads/vLLM-MT` `v0.32.0_opt`, 같은 카드에서 PyTorch 오디오 실행, 공개된 `drafter/`를 사용한 4곡 스트리밍 `suite-v3`, `ab3` 15스텝) 실측 결과: 공식 `lm-int4`(가중치 1.96 GiB)는 첫 오디오 **5.8 ± 0.9초**(악보 제외 3.0초), **RTF 0.104 ± 0.004**(악보 제외 0.090), **293 음악 토큰/초**(`midpoint` 16스텝에서는 5.9초, RTF 0.119, 256 토큰/초); 공식 `lm-fp8`(2.49 GiB)은 **5.9 ± 0.7초**(악보 제외 2.9초), **RTF 0.111 ± 0.004**(악보 제외 0.095), **276 토큰/초**; 공식 `lm` BF16(3.95 GiB)은 **6.0 ± 0.4초**(악보 제외 3.2초), **RTF 0.118 ± 0.006**(악보 제외 0.103), **255 토큰/초**를 기록했습니다. `src/tools/dev/check_pytorch_audio.py`(256프레임 픽스처)로 기본 PyTorch(`ACEMUSIC_MUSA_AUDIO_OPT=0`)와 비교한 SNR은 `MusaFlashDiT`가 `ACEMUSIC_DIT_FP8=none`에서 **41.20 dB**(`ab3`) / **42.49 dB**(`midpoint`), 기본 `ACEMUSIC_DIT_FP8=mlp_only`에서 **31.11 dB**(`ab3`) / **32.06 dB**(`midpoint`)이고, `MusaFlashAudioDecoder`는 기본 FP16 대비 **42.95 dB**(FP32 대비 **36.71 dB**)입니다. 네이티브 MP31 W4A16 커널이 없는 빌드에서는 `lm-int4`가 `TritonW4A16LinearKernel`(약 56 토큰/초)로 폴백합니다.

<a id="several-songs-at-once"></a>

### 여러 곡 동시 생성

`concurrency` 2–4를 요청하고 샘플링 설정이 같은 곡들은 하나의 그룹으로 실행됩니다. vLLM 워커는 `max_num_seqs` 값인 4를 `max_batch`로 보고합니다. 그룹의 각 곡은 자체 스레드에서 단계별 프로토콜을 실행하고 하나의 AsyncLLM에 요청을 제출합니다. AsyncLLM의 이벤트 루프도 별도의 스레드에서 실행됩니다. vLLM 스케줄러는 단계와 관계없이 진행 중인 요청을 함께 디코딩합니다. 시드, 샘플링 매개변수, 로짓 프로세서 설정(윈도우 페널티, ABC 어휘 제한)은 요청별로 유지됩니다. 취소하면 해당 요청만 중단하며, 저메모리 모드에서 일시 중지할 때는 그룹 전체에 대해 엔진을 한 번 멈춥니다. `ACEMUSIC_SPLIT_VOCAB=1`에서는 임베딩이 마지막으로 수락된 요청의 단계를 따르므로 한 번에 한 곡만 처리합니다.

여러 곡을 함께 실행하면 처리량은 높아지지만, 끝까지 GPU를 공유하므로 첫 곡의 완성은 늦어집니다. `concurrency` 1에서는 실행할 때마다 같은 시드로 같은 곡이 나옵니다. 그룹으로 실행하면 결과가 달라지며, 두 그룹의 결과도 서로 다를 수 있습니다. 요청별 시드는 난수 추출을 고정하지만, 4개 배치의 로짓은 단일 요청과 BF16의 마지막 비트들이 다릅니다. 확률이 거의 같은 토큰에서 다른 토큰이 뽑히면 이후 곡도 달라집니다.

<a id="portable-transformers-baseline"></a>

## 이식성을 위한 Transformers 기준 구현

`pytorch/lm_transformers.py`는 기본 Transformers에서 같은 릴리스 체크포인트를 실행합니다. CUDA, ROCm, Metal, CPU 등 vLLM이나 MLX가 없는 플랫폼을 위한 기준 구현입니다. `--lm-backend transformers`로 선택하고, `--lm-device`로 장치를 선택합니다(기본 우선순위: `cuda`, `mps`, `cpu`). BF16 체크포인트를 `--target`으로 받습니다. `--bits`, `--drafter`, `--kv-cache-memory-bytes`는 적용되지 않습니다.

```sh
python -m acemusic.generate --backend pytorch --lm-backend transformers \
  --models "$MODELS" --caption "$CAPTION" --abc --out runs
```

런타임은 체크포인트의 텍스트 설정으로 `Qwen3_5ForCausalLM`을 만들고, 물리 레이어 24개를 루프의 논리적 반복(`8, 8-15 twice, 16-23`)으로 확장합니다. `flash_loop.py`와 같이 코어를 통과하기 시작할 때마다 학습된 주입을 적용합니다. Transformers는 다른 모델에서와 마찬가지로 장치에 맞는 어텐션 백엔드를 자체 선택하며, 특정 커널로 고정하지 않습니다. Transformers 캐시를 통해 한 번에 토큰 하나씩 디코딩합니다. 배포된 윈도우 페널티, top-k와 top-p 설정, 동일한 단계별 어휘 제한을 사용하므로 텍스트와 음악 토큰은 다른 런타임을 따릅니다. 추측 디코딩용 드래프트 모델과 배치 처리는 지원하지 않습니다. 이 구현은 정확성과 이식성을 검증하는 기준이며, 속도 비교용 기준으로 사용하지 않습니다.

<a id="the-captured-graph-runtime---lm-backend-nanovllm"></a>

## 캡처 그래프 런타임 (`--lm-backend nanovllm`)

`pytorch/lm_nanovllm.py`는 `pytorch/nanovllm/`에 직접 구현한 Qwen3.5 백본으로 같은 체크포인트를 서비스합니다. ROCm을 사용하는 AMD 환경을 위한 구현으로, Windows에는 vLLM 빌드가 없고 MLX도 실행되지 않습니다. 이식성 기준 구현에서 지원하지 못하는 방식으로, 디코딩 단계 전체를 **캡처된 HIP 그래프 하나**로 실행합니다. 레이어 통과 32회, 전체 어텐션 레이어 8개, 게이트 델타 규칙 레이어 24개, 루프 주입, 출력 헤드를 모두 한 번의 실행으로 재생합니다.

Windows에서 AMD GPU를 사용할 때 `--lm-backend`를 지정하지 않으면 이 언어 모델이 선택됩니다. 서비스가 `--backend pytorch --lm-backend nanovllm`을 전달하므로, 실행에는 릴리스 가중치, PyTorch, Triton만 필요합니다. C++ 프로그램의 HIP 빌드나 GGUF 변환은 필요하지 않습니다. Linux의 해당 환경에서는 ROCm용 vLLM 빌드를 실행하며, `--lm-backend nanovllm`도 사용할 수 있습니다.

```sh
python -m acemusic.generate --backend pytorch --lm-backend nanovllm \
  --models "$MODELS" --caption "$CAPTION" --abc --out runs
```

이 런타임에는 ROCm용 PyTorch 빌드, Triton, 릴리스 체크포인트만 필요하며, 이 저장소의 다른 구성 요소는 필요하지 않습니다. `acemusic setup`으로는 준비할 수 없습니다. 관리형 환경은 NVIDIA CUDA용(Windows에서는 CPython 3.13)이므로, AMD 카드에서는 사용할 수 없는 수 GB를 설치하지 않고 설정을 중단한 뒤 `ACEMUSIC_PYTHON`을 안내합니다. Windows 실행 경로를 확인한 조합은 `torch 2.14.0+rocm10.1.0`, 같은 ROCm 버전의 `torchvision`/`torchaudio`, `rocm-sdk-*` 10.1.0 휠, CPython 3.14 x64, `triton-windows 3.9.0.post30`입니다. DiT에는 `flash-linear-attention`(`pytorch` 선택 의존성)이 추가로 필요하며, `causal_conv1d`가 설치되어 있으면 사용합니다(`src/tools/install_causal_conv1d_rocm_win.py`가 환경 내 ROCm SDK를 사용해 빌드합니다). 명령은 README.md에 있습니다. CPU 전용이나 CUDA 전용 PyTorch는 첫 디코딩에서 장치를 찾지 못해 실패하므로, 곡을 만들기 전에 인터프리터를 확인합니다. `python -c "import torch; print(torch.version.hip, torch.cuda.get_device_name(0))"`.

`--target`, `--lm-device`, `--bits`를 받으며, `--drafter`와 `--kv-cache-memory-bytes`는 적용되지 않습니다. LLM Compressor가 만든 compressed-tensors 체크포인트(`pack-quantized` W4A16 또는 W8A16)는 저장된 비트 수로 사용하므로 `--target`만 지정하면 됩니다. 다른 `--bits`를 요청하면 무시하지 않고 거부합니다. bfloat16 체크포인트에서는 `--bits`로 런타임 패킹 방식을 선택합니다. 4(기본값)가 가장 빠르고 작으며, 8은 bfloat16에 더 가깝게 반올림하지만 3분의 1만큼 느립니다. 16은 bfloat16을 유지합니다.

구현에서 정확히 처리해야 할 사항과 그 이유는 다음과 같습니다.

* **AOTriton은 직접 활성화해야 합니다.** PyTorch의 ROCm 플래시 경로에서 기본 목록 밖의 아키텍처를 사용하려면 `TORCH_ROCM_AOTRITON_ENABLE_EXPERIMENTAL=1`이 필요합니다. 설정하지 않으면 프리필이 별도 알림 없이 수학 커널로 실행됩니다. 워커는 첫 CUDA 호출 전에 이 변수를 설정하고 시작 시 커널을 한 번 점검하므로, 프리필이 사용하는 경로가 로그에 표시됩니다.
* **프리필에는 융합 어텐션을 사용할 수 있지만 디코딩에는 사용할 수 없습니다.** Flash attention은 null이 아닌 `attn_mask`를 받지 않습니다. 캐시에는 마스크나 정확한 길이의 슬라이스가 필요한데, 캡처 그래프에서는 이런 슬라이스를 사용할 수 없습니다. 따라서 디코딩에는 장치 메모리에서 현재 시퀀스 길이를 읽고 `while start < ctx`로 반복하는 Triton 커널을 사용합니다. 측정 결과 이 커널은 길이 1부터 8 192까지 모두 올바르게 캡처하고 재생했으며, float32 기준값과의 코사인 유사도는 0.999999였습니다. 그래프 하나로 곡 전체를 처리하므로 길이별 버킷이 필요하지 않습니다.
* **KV 캐시는 레이어마다가 아니라 통과마다 하나씩 둡니다.** 반복되는 코어 레이어는 가중치를 공유하지만 키와 값은 공유하지 않습니다. 슬롯을 공유해도 프리필에서는 각 통과 시 전체 범위를 읽기 전에 다시 쓰므로 올바르게 보입니다. 하지만 이후의 모든 디코딩 단계에서는 잘못된 결과를 냅니다.
* **순환 상태는 float32로 유지합니다.** 체크포인트의 `mamba_ssm_dtype`에 지정된 형식입니다. 디코딩에서도 `fla`의 융합 bfloat16 커널 대신 float32 토큰 단위 연산으로 게이트 델타 규칙을 실행합니다. 융합 커널은 2 % 빠르지만 29토큰에 걸쳐 float32 연산과의 코사인 유사도가 0.9992이며, 이 차이가 32회 통과하면서 누적됩니다. 여기서는 `transformers` 자체의 순환 연산을 기준으로 맞춥니다.
* **그래프는 해당 단계의 실제 프리필 뒤에 캡처합니다.** 그래프가 갱신하는 대상에 순환 상태와 합성곱 상태가 포함되기 때문입니다. 이후 복원할 스냅샷은 예열 스트림이 시작되기 전에 동기화해야 합니다. 그렇지 않으면 복원 시 예열이 남긴 상태로 돌아가 이후 모든 토큰을 잘못된 위치에서 디코딩합니다. 캡처에서 예외가 발생하면 예외 이름을 담은 경고를 출력하고 즉시 실행 방식의 디코딩으로 전환합니다. 그래프 하나로 세션의 모든 단계를 처리합니다. 그래프 자체 버퍼인 캐시에서 행 하나를 디코딩하므로, 새 단계에서는 재생 전에 프리필만 수행하면 됩니다. 다시 캡처하면 효과 없이 단계마다 4분의 1초가 추가되었습니다.
* **활성화 값을 공유하는 투영은 하나로 합칩니다.** 델타 규칙의 투영 4개, 쿼리/키/값 투영 3개, 게이트/업 투영 2개는 각 묶음 안에서 같은 정규화된 행을 읽습니다. `combine()`이 해당 투영의 행들을 이어 붙이고 레이어가 결과를 다시 나눕니다. 같은 행을 같은 순서로 처리하므로 로짓은 변하지 않으며, 패킹된 레이어가 186개에서 96개로 줄어듭니다.
* **디코딩 단계의 가중치는 8비트 또는 4비트로 패킹합니다**(`nanovllm/quant.py`). 기본값은 4비트입니다. 배치 크기 1의 토큰 단위 연산은 투영마다 GEMV를 수행하므로, 한 단계에서 읽어야 하는 바이트 수에 성능이 제한됩니다. 패킹하면 토큰당 3.63 GiB가 4비트에서는 0.64 GiB, 8비트에서는 1.28 GiB로 줄어듭니다. 프리필은 여전히 하나의 공유 임시 버퍼에 역양자화한 가중치로 `F.linear`를 실행합니다. 프리필에서는 곱할 행이 많고, 다시 역양자화하는 비용은 FFN에 비하면 미미하기 때문입니다. 헤드의 행은 그대로 유지합니다. `set_vocabulary`는 해당 단계의 음악 ID만 점수화하여 1.07 GiB 대신 134 MiB를 읽으므로, 헤드를 패킹해 얻을 수 있는 이득은 4 %입니다.
* **표준 compressed-tensors 체크포인트는 재양자화 없이 읽습니다.** `quant.py`는 LLM Compressor가 기록한 `weight_packed`/`weight_scale` 텐서를 받아, `compressed_tensors` 자체 도우미(vLLM의 WNA16 방식에서 사용하는 도우미)로 언패킹합니다. 그런 다음 그룹 하나를 연속으로 읽을 수 있도록 4비트 니블 순서만 다시 패킹합니다. 그룹 크기와 선택적 영점은 파일에서 읽습니다. 행별 int8 파일에는 더 빠른 비그룹 커널을 유지합니다. 런타임에서 실행할 수 없는 형식인 활성화 양자화(W8A8), FP8, act-order `weight_g_idx`는 사용자 모르게 역양자화하지 않고 모듈 이름을 명시해 거부합니다. `src/tools/compress_lm.py`는 LLM Compressor 자체 레시피로 이러한 체크포인트를 기록합니다.
* **프리필은 행렬 곱 내부에서 역양자화합니다.** `ACEMUSIC_NANOVLLM_GEMM_MAX_ROWS`(512)행까지는 `quant._gemm_int8`/`_gemm_int4`가 가중치 타일을 레지스터에 풀어 그 안에서 곱합니다. 따라서 가중치의 각 바이트를 한 번만 읽고 다시 기록하지 않습니다. 이 방식으로 219토큰 프리필의 행렬 연산 시간이 INT8 체크포인트에서는 214 ms에서 90 ms(2.4×), INT4에서는 387 ms에서 110 ms(3.5×)로 줄었습니다. 패킹된 프리필이 bfloat16보다 느리던 문제도 해결되었습니다. 임계값을 넘으면 임시 버퍼를 사용하는 rocBLAS가 더 빠르며 레이어가 이 경로를 알립니다. 성능이 역전되는 지점은 약 600행으로 측정되었습니다.
* **W8A8은 이득이 있는 곳에서만 정수 곱을 사용합니다.** int8 활성화를 사용하는 체크포인트(`int-quantized`, LLM Compressor의 W8A8)도 한 행을 디코딩할 때는 가중치 전용 GEMV를 유지합니다. 이 단계는 읽어야 할 가중치 바이트 수에 제한되므로, 활성화 한 행을 양자화해도 전송량은 줄지 않고 실행만 한 번 추가됩니다. 여러 행을 동시에 처리할 때는 토큰별로 활성화를 양자화하고, 두 피연산자를 int8로 `tl.dot`에 전달하며 int32 누산기를 사용합니다. 이 카드에서 해당 커널은 역양자화 후 bfloat16 내적을 수행하는 방식보다 8행에서 2.8×, 219행에서 2.1× 빠릅니다. 따라서 1 024토큰 프리필은 W8A16의 211 ms에 비해 150 ms가 걸리며 디코딩 속도는 동일하게 유지됩니다(78.0 tok/s 대비 78.5 tok/s). 대신 정확도가 낮아집니다. 가중치 전용 int8의 로짓은 bfloat16과의 코사인 유사도가 0.9992–0.9998이지만, 8비트 활성화에서는 0.981–0.998로 변했으며 점검한 6개 행 중 하나에서 argmax가 바뀌었습니다. `src/tools/quantize_lm.py --w8a8`은 RTN으로 이 형식을 기록합니다. `src/tools/compress_lm.py --scheme W8A8`은 SmoothQuant + GPTQ 버전을 기록하며, 보정 데이터가 있으면 이 버전을 권장합니다.
* **병합된 MLP 투영 뒤의 활성화 연산은 한 번에 실행합니다.** `layers.silu_mul`은 병합된 투영의 게이트 부분과 업 부분을 그 자리에서 읽습니다. 각 행의 스트라이드를 사용하므로 프리필의 분할 뷰를 복사하지 않습니다. 두 단계로 구성된 Transformers 연산과 같은 순서로, 곱셈 전에 활성화를 bfloat16으로 반올림합니다. 출력은 `F.silu(gate) * up`과 비트 단위로 일치합니다.
* **4비트 커널은 넓은 청크 안에서 그룹별로 리덕션합니다.** 64열로 이루어진 각 그룹은 32바이트를 차지합니다. 그룹마다 한 번씩 읽으면 메모리 시스템이 병합할 수 없는 32바이트 구간들이 생겨 커널이 70 GB/s로 실행되었으며, 이는 8비트 커널 속도의 절반이었습니다. 현재 패킹 방식은 그룹의 앞쪽 절반 열을 하위 니블에, 뒤쪽 절반을 상위 니블에 넣습니다. 따라서 행의 1 024열 청크를 연속으로 한 번 읽고 그룹별 부분합에 스케일을 적용합니다. 이 변경으로 4비트 속도가 60 tok/s에서 82 tok/s로 높아졌습니다.
* **게이트 델타 규칙의 디코딩 단계를 30회에서 2회 실행으로 줄입니다.** `_torch_recurrent`는 정확도 면에서 적합했습니다. `fla`의 bf16 커널은 float32 연산과의 코사인 유사도가 0.9992로 차이가 납니다. 하지만 이 구현은 24회 통과 각각에서 1 MiB의 float32 상태를 12번가량 메모리에 기록했습니다. 토큰당 15.6 ms 중 이 작업이 2.48 ms, 이후 게이트 정규화가 0.21 ms를 차지했습니다. `gdn._gdn_decode_kernel`은 `1e-6`을 사용하는 Q/K L2 정규화, `beta`, `-exp(A_log) * softplus(a + dt_bias)`를 포함한 같은 산술 연산을 float32로 유지합니다. (헤드, 값 열 8개)마다 프로그램 하나를 실행해 상태를 한 번 읽고 씁니다. `_gated_norm_kernel`은 기준 구현의 반올림을 따르며 `weight * rms(y) * silu(z)`를 적용합니다. 두 커널로 그래프 노드 약 750개를 48개로 줄였으며, 24회 통과 시간이 2.69 ms에서 0.84 ms로 줄었습니다. 백본 그래프는 토큰당 15.6 ms에서 12.0 ms가 되었습니다. 같은 입력에서 이 연산은 Torch 연산과 비트 단위로 일치합니다(`src/tests/test_lm_nanovllm.py`, `FusedDeltaRule`).
* **샘플러에서는 동기화가 일어나면 안 되며, 토큰마다 작은 데이터를 버스로 전송해서도 안 됩니다.** 이 환경에서 Python으로 페널티 윈도우의 빈도를 세고 `(row, factor)` 쌍을 장치에 전달하는 데 토큰당 19 ms 중 약 0.9 ms가 들었으며, 이는 샘플러 시간의 대부분이었습니다. 이 스택에서는 호스트에서 장치로 보내는 작은 복사 2회에 각각 0.3 ms가 들기 때문입니다. 따라서 윈도우를 장치 버퍼에 두고 단계마다 토큰 하나당 요소 하나를 추가합니다. `lm_nanovllm._penalty_kernel`은 윈도우 항목당 프로그램 하나를 한 번에 실행합니다. 앞선 항목이 같은 행을 사용하지 않을 때만 해당 행에 기록하고, 배정밀도로 한 번 반올림한 표에서 `penalty ** count`를 가져옵니다. 이는 기준 빈도 계산과 비트 단위까지 같은 산술 연산입니다. 32 770행 어휘에서는 토큰당 3.31 ms에서 1.15 ms, 전체 280 845행에서는 4.23 ms에서 1.28 ms로 줄었습니다. `truncate`는 호스트 왕복 없이 안정 정렬 한 번과 누적합으로 유지 마스크를 만듭니다. 선택한 행은 결과를 보고하기 위해 다시 읽어 오는 과정에서 토큰 ID로 변환됩니다.
* **DSpark는 구현되어 있으며 정확하지만 비활성화되어 있습니다.** `nanovllm/dspark.py`는 드래프트 모델을 로드합니다. 이 모델은 대상 레이어 1, 8, 15, 22, 29에서 투영한 특징 캐시를 처리하는 어텐션 레이어 5개와 릴리스의 Markov 헤드로 구성됩니다. `nanovllm/speculative.py`는 블록을 제안하고, 순전파 한 번으로 검증한 뒤, 대상 모델과 일치하는 접두부를 유지하는 라운드를 실행합니다. 탐욕 디코딩 라운드는 토큰을 하나씩 디코딩할 때와 정확히 같은 토큰을 확정합니다. 선택적으로 실행하는 테스트 `ACEMUSIC_TEST_WEIGHTS=1 python -m unittest tests.test_lm_nanovllm.Speculation`이 8토큰에 걸쳐 이를 확인합니다. 샘플링 라운드는 표준 거절 검사를 사용하므로 라운드가 곡의 내용을 바꾸지 않습니다. 사용을 막는 요인은 이 카드에서의 검증 추론 비용입니다. 델타 규칙 레이어는 한 위치씩 진행하는 상태를 유지하므로, 9행 블록은 해당 연산을 9배 수행합니다. 캡처된 단일 디코딩은 21 ms인 데 비해 이 작업은 150 ms가 걸렸습니다. 토큰 3개를 수락하는 라운드는 320 ms로 측정되어, 일반 디코딩(46 tok/s)의 0.2× 속도였습니다. `mlx/lm.py`와 C++ 백엔드처럼 게이트 델타 규칙에 융합 블록 커널을 구현하면 이득을 얻을 수 있습니다. 그때까지는 런타임이 한 번에 토큰 하나씩 디코딩합니다.

RX 9060 XT(gfx1200, 16 GiB, PyTorch 2.14 + ROCm 10.1)에서 219토큰 프롬프트, 탐욕 디코딩, 음악 단계 어휘(32 770개 행 점수화)로 측정한 결과입니다.

| 런타임 | 가중치 | 디코딩 | 토큰당 가중치 |
| --- | --- | ---: | ---: |
| `--lm-backend transformers` | bf16 | 15.3 tok/s | 3.63 GiB |
| `--lm-backend nanovllm` (`ACEMUSIC_NANOVLLM_EAGER=1`) | bf16 | 17.7 tok/s | 3.63 GiB |
| `--lm-backend nanovllm` (그래프) | bf16 | 34.3 tok/s | 3.63 GiB |
| `--bits 4`, 기본값 | int4 | 76–82 tok/s | 0.64 GiB |
| `--bits 8` | int8 | 63 tok/s | 1.28 GiB |

마지막 두 행과 그 위의 행들은 같은 카드의 서로 다른 세션에서 측정했습니다. 카드의 클럭과 온도 상태에 따라 절대 속도는 최대 3분의 1만큼 달라집니다. 한 세션에서 음악 헤드를 사용해 탐욕 디코딩하고 토큰마다 argmax를 읽어 오며 연속 측정했을 때, 융합 게이트 델타 규칙은 4비트에서 1.26×의 효과가 있었습니다(`ACEMUSIC_NANOVLLM_GDN_FUSED=0`일 때의 54.6 tok/s 대비 68.6 tok/s). 이전에 필요했던 요소별 연산이 제거되자 4비트와 8비트의 차이는 1.09×(62.9 대비 68.6)로 줄었습니다.

4비트는 가장 빠르면서 가장 작기 때문에 기본값입니다. 손실은 로짓에서 발생하며 곡 자체의 손실을 뜻하지는 않습니다. 아래 정확도 문단을 참고합니다.

패킹은 bfloat16 대비 8비트에서 1.9×, 4비트에서 2.3×의 속도 향상을 제공합니다. 프리필 로짓과 bfloat16 런타임 로짓의 코사인 유사도는 8비트에서 0.9998(top-10 변화 없음, argmax 동일), 4비트에서 0.992(top-10의 10개 중 6–8개 일치, 프롬프트 3개에서 argmax 동일)입니다. 8비트는 각 가중치를 해당 행의 최대 절댓값의 1/127 단위로, 4비트는 해당 그룹의 최대 절댓값의 1/7 단위로 반올림합니다. 루프형 코어가 토큰마다 같은 레이어 16개를 두 번 적용하므로, 4비트 오차는 두 번째 통과에서 더 커질 수 있습니다. 8비트 디코딩 단계의 78 %는 가중치 읽기입니다. 나머지 중 게이트 델타 규칙 통과 24회는 이제 0.84 ms(상태와 게이트 정규화 포함), 투영 사이 요소별 연산은 약 0.7 ms, 디코딩 어텐션은 260토큰 문맥에서 0.26 ms입니다. 문맥 길이 2 048에서는 어텐션이 2.3 ms 걸립니다. `_decode_kernel`이 캐시를 분할하지 않고 쿼리 헤드마다 프로그램 하나를 실행해 속도가 15 GB/s에 그치기 때문입니다. 다음으로는 가중치 커널보다 이 어텐션 처리를 개선해야 합니다.

<a id="device-memory-and-why-four-bits-must-not-cost-more-than-eight"></a>

### 장치 메모리와 4비트가 8비트보다 메모리를 더 쓰면 안 되는 이유

런타임은 릴리스 가중치를 로드하면서 패킹하며, 그룹별 스케일을 찾으려면 투영 하나씩 float32 복사본이 필요합니다. 이 복사본은 호출이 끝나면 해제되어야 합니다. 이전에는 패킹된 바이트 옆에 복사본이 모듈에 남았습니다. 이 체크포인트에서는 4비트 가중치 0.74 GiB 외에 float32 타일 5.0 GiB가 추가되어, 4비트 모델의 장치 메모리 점유량이 8비트 모델의 3배인 **7.7 GiB**에 달했고 로드 중 최대 10.0 GiB까지 올라갔습니다. DiT와 오디오 디코더가 상주한 상태에서는 16 GiB 카드에 들어가지 않습니다. 드라이버가 이를 시스템 메모리로 넘기면서 음악 단계가 초당 50토큰 대신 25토큰으로 실행되었습니다. 이제 `narrow()`는 타일을 로컬에만 유지하며, 4비트 모델의 점유량은 2 507 MiB입니다.

가중치 비트 수가 같을 때, 이 카드에서 두 언어 모델의 메모리 점유량 차이는 이제 11 % 이내입니다.

| 4비트 배포 | 장치에 있는 가중치 | KV 캐시 | 상태 | 버퍼 | 점유량 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `--lm-backend nanovllm` (`--bits 4`) | 1 836 MiB (패킹 738 + bf16 임베딩 1 097) | 384 | 25 | 100–260 | **2 507 MiB** |
| `--lm-backend cpp` (llama.cpp `Q4_K_M`) | 1 261 MiB (+호스트 매핑 650 MiB) | 384 | 26 | 589 | **2 259 MiB** |

런타임을 로드할 때는 bfloat16 체크포인트를 카드에 둔 채 타일별로 패킹하므로 메모리가 최대 5.7 GiB에 이릅니다. 먼저 호스트에서 패킹하면 이 최대 사용량을 없앨 수 있습니다. 이 때문에 실행 시에는 렌더링을 시작하기 전에 언어 모델부터 로드합니다.

llama.cpp는 토큰 임베딩 테이블을 호스트(`CPU_Mapped`)에 두고 양자화한다는 이점이 있습니다. 이 런타임에서는 음악 단계가 토큰마다 테이블의 행을 점수화하므로 카드에 bfloat16으로 유지합니다. 이 테이블을 양자화하면 추가로 1.1 GiB를 줄일 수 있습니다. 그 밖에는 큰 항목이 없습니다.

명령줄 하나로 곡 하나를 생성하며 오디오 워커(DiT와 디코더)가 상주하고 스트리밍하는 조건에서, 200토큰 연주곡의 음악 단계 결과입니다.

| 런타임 | 4비트 | 8비트 |
| --- | ---: | ---: |
| `--lm-backend nanovllm` | **46.6 tok/s** | 39.9 tok/s |
| `--lm-backend cpp` (llama.cpp) | 39.4 tok/s | — |

따라서 두 모델이 카드를 공유할 때 4비트 캡처 그래프 런타임은 같은 비트 수의 llama.cpp보다 1.2× 빠르며, 자체 8비트 실행보다 1.17× 빠릅니다. 계획 단계는 이 모든 구성에서 30–33 tok/s로 측정됩니다. 토큰 수가 적어 첫 토큰 지연 시간이 속도를 좌우하기 때문입니다.

같은 카드와 명령줄에서 `--staged`로 6초 곡을 생성하고, 150토큰 음악 단계를 두 런타임에서 연속 측정한 결과입니다.

| 런타임 | 4비트 | 8비트 |
| --- | ---: | ---: |
| `--lm-backend cpp` (llama.cpp, Q4_K_M / Q8_0) | 3.3–3.4 s | 3.4–3.5 s |
| `--lm-backend nanovllm` | **2.5 s** | **2.8 s** |

각 파일에 저장된 비트 수로 실행하면 llama.cpp 대비 4비트에서 1.3×, 8비트에서 1.2× 빠릅니다. 비교 결과 전체가 카드 온도에 따라 달라집니다. llama.cpp의 4비트 단계는 한 번은 2.8 s, 한 시간 뒤에는 3.3 s가 걸렸습니다. 따라서 연속으로 실행한 결과만 인용할 만합니다.

현재 배포 형식은 compressed-tensors 체크포인트입니다. `src/tools/quantize_lm.py`와 `src/tools/compress_lm.py`가 `pack-quantized` 파일을 기록하고, 런타임은 재양자화 없이 로드합니다. 한 프로세스에 두 모델을 상주시킨 상태에서 같은 접두부와 음악 단계 어휘를 사용하고, 두 모델을 번갈아 100토큰씩 3라운드 실행한 중앙값입니다.

| 가중치 | 런타임 패킹 | compressed-tensors |
| --- | ---: | ---: |
| INT8, 행별 대 그룹 128 | 50.0 tok/s | 49.2 tok/s |
| INT4, 대칭 G64 대 비대칭 G128 | 103.8 tok/s | 109.2 tok/s |

각 쌍의 차이는 측정 잡음 범위 안에 있으며, 영점이 있는 4비트 파일이 오히려 조금 빨랐습니다. 따라서 체크포인트는 속도보다 정확도와 이식성을 기준으로 선택할 수 있습니다. 세션 간 카드 클럭 상태에 따라 절대 수치가 달라지므로, 같은 프로세스 안의 비교 결과만 제시합니다.

남은 성능 개선 여지는 메모리에서 읽는 바이트 수에 있습니다. 패킹된 가중치를 단순히 읽으면 이 카드의 레이어별 실행 패턴에서는 168 GB/s, 하나의 연속 텐서에서는 212 GB/s가 나옵니다. 8비트 커널은 155 GB/s로, 같은 96회 실행이 읽을 수 있는 속도와의 차이가 8 % 이내입니다. 남은 주요 항목은 투영 사이의 요소별 커널 약 200개, 4비트 양자화 오차, 0.76 ms가 걸리는 헤드입니다. 배치 처리(`max_batch`는 1)와 오차 보정 4비트 방식(GPTQ 또는 AWQ)은 아직 구현되지 않았습니다. 이러한 보정은 4비트 정확도를 8비트 수준으로 높이는 데 필요합니다.

문제 원인을 분리하기 위한 스위치가 두 개 있으며, 일반적인 사용에서는 둘 다 꺼져 있습니다.

* `ACEMUSIC_NANOVLLM_EAGER=1`은 그래프 없이 디코딩합니다.
* `ACEMUSIC_NANOVLLM_DECODE_ATTN=sdpa`는 Triton 디코딩 커널을 전체 캐시에 마스크를 적용하는 SDPA로 대체합니다. 더 느리고 그래프마다 패딩 길이가 하나로 고정되므로, Triton 오류와 모델 오류를 구분하는 용도로만 사용합니다.

`ACEMUSIC_NANOVLLM_BITS`(4, 8, 16)는 `--bits`를 지정하지 않았을 때 비트 수를 정합니다. `ACEMUSIC_NANOVLLM_GROUP`, `_BLOCK`, `_CHUNK`, `_WARPS`, `_STAGES`, `_STREAM`은 커널의 타일 형태와 로드 힌트입니다. 기본 제공 값은 이 환경에서 가장 빠르게 측정된 값이며, 파이프라이닝과 캐시 힌트의 효과는 측정 잡음 범위 안이었습니다. 게이트 델타 규칙의 디코딩 단계에는 추가 설정도 있습니다. `ACEMUSIC_NANOVLLM_GDN_FUSED=0`은 같은 곡으로 A/B 비교를 할 수 있도록 Torch 연산을 복원합니다. `_GDN_BV`(8)와 `_GDN_WARPS`(1)는 해당 커널의 프로그램당 값 열 수와 워프 수입니다. 여기서는 4/8/16/32와 1/2/4/8의 조합 중 8과 1이 가장 빨랐습니다.

이 스택에서는 큰 `index_select` 호출도 안전하지 않습니다. 280 845행 임베딩 테이블에서 32 770행을 모으면 오류 없이 CPU만 계속 동작하며 프로세스가 멈췄습니다. 64행을 모으면 반환되었습니다. 따라서 단계별 어휘는 연속된 ID 구간을 슬라이싱해 만들며, gather 연산을 전혀 사용하지 않습니다.

<a id="triton-diagnostics"></a>

## Triton 진단

PyTorch 언어 모델은 게이트 델타 규칙, 짧은 합성곱, 어텐션을 Triton으로 수행합니다. `ACEMUSIC_TRITON_DEBUG=1`로 설정하면 워커가 Triton의 자동 튜닝 결과를 출력합니다. 커널마다 블록 하나에 시간을 측정한 모든 설정과 선택된 최적 설정이 표시됩니다. 이 스위치는 `FLA_CACHE_MODE=disabled`도 설정합니다. 그렇지 않으면 flash-linear-attention이 해당 GPU의 기존 튜닝 설정을 복원해 측정 자체가 실행되지 않기 때문입니다.

Triton은 최적 설정을 `TRITON_CACHE_DIR`에도 캐시하므로 두 번째 실행에서는 아무것도 출력하지 않습니다. 자동 튜닝을 다시 보려면 이 변수를 빈 디렉터리로 지정합니다.

```sh
ACEMUSIC_TRITON_DEBUG=1 TRITON_CACHE_DIR=/tmp/triton-cache \
  python -m acemusic.generate --backend pytorch --lm-backend transformers \
  --caption "Instrumental piano trio" --out runs
```

`ACEMUSIC_TRITON_COMPILE=1`은 `TRITON_ALWAYS_COMPILE=1`을 추가하여 임시 캐시를 쓰지 않고 각 커널을 기존 위치에서 다시 컴파일합니다. `ACEMUSIC_TRITON_DUMP=DIR`은 `TRITON_KERNEL_DUMP=1`과 `TRITON_DUMP_DIR=DIR`을 추가하여 각 커널의 TTIR, TTGIR, LLIR, GPU 바이너리를 기록합니다. 출력은 워커의 stderr로 전달되어 터미널과 세션의 `logs/lm.log`에 나타나며 JSON 프로토콜 스트림에는 섞이지 않습니다. 캐시가 비어 있으면 첫 토큰 생성이 느립니다. 처음에는 모든 커널을 컴파일하고 자동 튜닝하는 데 약 2분이 걸릴 수 있습니다.

<a id="native-windows-and-10-gb-gpus"></a>

## 네이티브 Windows와 10 GB GPU

같은 생성 명령을 Windows용 vLLM 빌드로 네이티브 Windows에서도 실행할 수 있습니다. RTX 3080에서 vLLM 0.33.0과 PyTorch 2.14.0+cu130으로 확인했습니다. 코디네이터와 워커 사이의 JSON 파이프는 모든 플랫폼에서 UTF-8을 사용합니다. 각 워커가 Python의 UTF-8 모드로 시작하므로 시스템 코드 페이지(gbk, cp1252, cp1251)에 없는 문자가 계획에 들어 있어도 그대로 쓰고 읽습니다. 빌드에 FlashInfer가 없으면 `VLLM_USE_FLASHINFER_SAMPLER=0`으로 설정합니다. uv에서는 `uv sync --extra vllm`이 `pyproject.toml`에 명시된 소스에서 Python 3.13용 환경을 설치합니다. 설치 대상은 Windows vLLM 휠, 해당 휠이 링크된 PyTorch 빌드, Windows proactor 이벤트 루프에서 pyzmq에 필요한 tornado입니다. Linux에서는 같은 선택 의존성이 PyPI의 공식 vLLM 휠을 사용합니다. Windows에서는 safetensors의 PyTorch 로더가 4 GiB를 넘는 파일을 처리하지 못하므로 DiT가 NumPy로 `weights.safetensors`를 매핑합니다.

같은 폴더에서 Windows가 vLLM의 긴 캐시 파일 이름은 거부하고 짧은 이름은 허용하면, Flash 워커는 그 프로세스에서 vLLM AOT를 끄고 일반 `torch.compile`을 유지합니다. 쓰기 가능한 짧은 경로를 `VLLM_CACHE_ROOT`로 지정하는 것도 도움이 됩니다. `VLLM_USE_AOT_COMPILE`을 명시적으로 설정하면 그 설정이 우선합니다. 그래도 EngineCore가 종료되면 “EngineCore failed to start” 뒤에 나오는 트레이스백을 문제 보고에 포함하세요.

언어 모델, DiT, 오디오 디코더를 GPU에 동시에 올릴 수 없으면 `ACEMUSIC_LOW_VRAM=1`을 설정합니다. 그러면 한 번에 오디오 모델 하나만 GPU에 올라갑니다. 조건을 인코딩할 때는 텍스트 인코더, 윈도우의 노이즈를 제거할 때는 DiT, 윈도우를 디코딩할 때는 오디오 디코더가 올라갑니다. DiT와 디코더는 호스트 메모리에 페이지 잠금 복사본으로 대기하므로, GPU로 돌아갈 때 한 번만 업로드하면 됩니다(DiT는 약 0.2 s). 오디오 워커의 메모리 할당은 `ACEMUSIC_AUDIO_VRAM_GIB`(기본값 4)로 제한됩니다. 텍스트 인코더는 safetensors 파일 매핑 상태로 대기하며, 임베딩 테이블은 호스트 메모리에 두고 프롬프트에서 쓰는 행만 업로드합니다. 16 GB 머신에서는 언어 모델을 WSL에서 로드하는 동안 인코더의 익명 복사본(2.8 GiB)이 페이지 파일로 밀려났으며, 이를 다시 읽는 데 조건 처리 시간 6.3 s 중 4.3 s가 걸렸습니다. 워커가 시작될 때 대기하는 모든 모델을 페이지 잠금할 만큼 여유 메모리가 있으면(약 13 GB) 인코더도 페이지 잠금 상태로 대기하므로 새 텍스트를 더 빠르게 인코딩합니다. 부족하면 파일 매핑에 그대로 둡니다. `ACEMUSIC_PINNED_RAM_GIB`로 이 추정값을 대신할 수 있고, `ACEMUSIC_PIN_ENCODERS=0`으로 끌 수 있습니다. 세션이 시작되면 코디네이터는 오디오 워커에 이를 메모리로 읽어 오도록 요청하고(`{"prefetch_condition": true}`), Think 단계와 겹쳐 실행합니다. 메모리 제한을 적용한 디코더 PCM은 기본 경로와 비트 단위로 일치하지 않습니다. 두 워커와 GPU의 다른 모든 사용량을 합쳐 물리 메모리보다 적게 유지해야 합니다. Windows가 할당된 메모리를 공유 메모리로 옮기기 시작하면 두 워커 모두 약 10배 느려집니다.

텍스트 인코더는 기본적으로 4비트로 저장됩니다. 저메모리 모드 사용 여부와 관계없이 임베딩 테이블은 항상 호스트 메모리에 둡니다. 테이블 하나가 485 MiB를 차지하지만 한 곡에서 조회하는 행은 수백 개이기 때문입니다. 양자화는 각 타워에서 크기가 64개 값 블록으로 나누어떨어지는 모든 Linear, 즉 레이어 150개 전체를 bitsandbytes의 가중치 전용 nf4로 대체하여 타워 하나의 크기를 950 MiB에서 239 MiB로 줄입니다. `ACEMUSIC_ENCODER_BITS=8`은 150개 중 126개 레이어를 양자화하고 `mlp.down_proj`는 bfloat16으로 유지하여 타워 크기를 560 MiB로 줄입니다. bitsandbytes의 int8 경로는 *활성화 값*도 양자화합니다. 617토큰 가사에서 다른 투영은 모두 행별 최대 절댓값이 73 미만이지만, 해당 레이어의 중간 곱은 22 400에 도달합니다. 이때 GEMM이 628행 중 610행에서 별도 알림 없이 NaN을 반환합니다. 따라서 `dit.py`는 인코딩된 조건을 검사하고, 이 조건으로 샘플링하지 않고 예외를 발생시킵니다. nf4는 활성화를 전혀 양자화하지 않습니다(`gemm_4bit`는 가중치를 역양자화하고 bfloat16으로 곱합니다). 따라서 기본 비트 수에서는 이런 오류가 발생하지 않으며 `down_proj`도 다른 레이어와 함께 양자화합니다. 타워당 321 MiB 절약 효과와 더불어 이러한 안정성 때문에 기본값은 4입니다. `ACEMUSIC_ENCODER_BITS=0`은 인코더를 bfloat16으로 유지합니다. RX 9060 XT에서 제공된 예시 2개의 실제 프롬프트와 가사로 측정한 결과, 타워가 인코딩한 토큰과 bfloat16의 코사인 유사도는 4비트에서 평균 0.970 / 최저 0.848, 8비트에서 0.997 / 0.973이었습니다. 최저값은 모두 프롬프트 타워에서 나왔으며, 가사 타워는 두 비트 수 모두 0.9971을 넘었습니다. 조건이 교차 어텐션으로만 들어가므로 토큰별 손실이 오디오까지 그대로 전달되지는 않습니다. 같은 시드로 샘플링한 잠재 표현의 코사인 유사도는 4비트에서 0.999854, 8비트에서 0.999975를 유지했고, 생성한 752프레임 중 최저값은 각각 0.9876과 0.9981이었습니다. 테이블을 호스트에 두고 4비트를 사용하면 DiT 로드 시 3330 MiB, 768프레임 윈도우 처리 중 최대 3630 MiB를 사용합니다. 테이블을 카드에 두고 인코더를 bfloat16으로 사용하면 각각 5640 MiB와 5051 MiB이며, 8비트에서는 4001 MiB와 4297 MiB입니다. `uv sync --extra encoder-quant`(bitsandbytes)가 필요하며, 설치하지 않으면 인코더가 bfloat16을 유지합니다.

오디오 디코더는 CUDA에서 기본적으로 네트워크를 float16으로 저장하고 실행하며, 역 STFT는 float32로 유지합니다. `ACEMUSIC_DECODER_HALF=0`은 네트워크를 float32로 유지합니다. 스트리밍 윈도우 하나를 청크 8개로 디코딩할 때 4 GiB 제한 아래에서 float32는 5.6 s, float16은 1.8 s가 걸리며, 청크의 최대 메모리는 3.7 GiB에서 1.85 GiB로 줄어듭니다. 출력은 샘플 단위로 일치하지 않습니다. 360 s 곡 전체에서 float32 출력 대비 54.6 dB이며, 차이가 가장 큰 5 s 구간에서는 49 dB입니다. 청음 비교는 하지 않았습니다.

vLLM 언어 모델의 기본 형식은 BF16이며, 연산 능력(compute capability)이 8.0 미만인 CUDA 장치에서는 float16을 선택합니다. `ACEMUSIC_VLLM_DTYPE`으로 이 선택을 바꿀 수 있습니다. [Linux용 vLLM 0.34.0](https://github.com/vllm-project/vllm/blob/v0.34.0/docs/getting_started/installation/gpu.cuda.inc.md)에는 연산 능력 7.5 이상이 필요합니다. T4와 RTX 20 시리즈 같은 Turing GPU가 여기에 해당합니다. V100(7.0)은 float16을 사용해도 이 최저 기준에 미치지 못합니다.

여기서 float16 실행이 보고된 것은 T4뿐입니다. 한 사용자가 16 GB T4에서 309 s 곡을 646 s 만에 생성했습니다([#32](https://github.com/ACE-Music/ACE-Music-V1-Flash/issues/32)). float16과 BF16은 수치로도 청음으로도 비교하지 않았습니다.

각 청크는 잠재 표현 128개를 4096포인트 스테레오 스펙트럼으로 업샘플링하는 합성곱 디코더를 한 번 통과합니다. 따라서 마지막 단계들에서 두 차례 두 배로 늘어나는 활성화 값이 메모리 대부분을 차지합니다. 모델은 한 번 읽는 데만 쓰이던 복사본을 만들지 않도록 처리합니다. SnakeBeta 활성화는 각 빈의 매개변수를 제자리에서 브로드캐스트하고 `x + sin(x·a)²/b` 연산 전체를 텐서 하나에 제자리 연산으로 수행합니다. 합성곱은 미리 복사본을 패딩하지 않고 자체적으로 0 패딩을 적용합니다(`conv1`과 7×7 헤드). 잔차 지름길은 반복하기 전에 투영하며, 스테레오 두 채널은 디코더 단계들을 동시에 처리하지 않고 차례로 처리합니다. 16 GiB RX 9060 XT에서 float16과 `torch.compile`로 청크 하나를 측정한 결과, 잠재 표현 8개에서는 0.05 s와 160 MiB, 32개에서는 0.14 s와 354 MiB, 64개에서는 0.20 s와 708 MiB, 전체 128개에서는 0.36 s와 1.16 GiB였습니다. 변경 전 같은 청크는 1.67 s와 5.4 GiB가 필요했습니다. 남은 주요 메모리는 스트라이드 전치 합성곱에 MIOpen이 선택하는 작업 공간(마지막 단계 호출 한 번에 약 640 MiB)과 여기서 생성되는 2048빈 활성화 2개입니다. 이를 절반으로 줄이려면 해당 단계들을 주파수 타일 단위로 실행해야 합니다.

RTX 3080에서 오디오 워커만 실행하고, 저메모리 모드로 360 s 곡의 음악 토큰(스트리밍 윈도우 18개)을 재실행한 결과입니다.

| 설정 | 렌더링 시간 | DiT | 디코더 | 기타 |
| --- | --- | --- | --- | --- |
| PyTorch 게이트 델타 규칙, 페이징 가능한 호스트 복사본 | 158 s | 44 s | 98 s | 16 s |
| flash-linear-attention, 페이지 잠금 호스트 복사본 | 124 s | 31 s | 90 s | 4 s |
| 위 설정에 디코더 기본값인 float16 적용 | 66 s | 31 s | 32 s | 4 s |

`ACEMUSIC_COMPILE=1`은 CUDA에서 DiT와 오디오 디코더를 `torch.compile`로 실행합니다. 오디오 디코더는 기본적으로 컴파일되며, DiT는 `ACEMUSIC_COMPILE=1`일 때 컴파일됩니다. `ACEMUSIC_COMPILE=0`은 둘 다 끕니다. DiT 윈도우에서는 GPU 시간의 65%가 행렬 곱이며, 디코더에서는 66%가 합성곱입니다. 이 연산들은 이미 튜닝된 커널로 실행됩니다. 컴파일러는 그 사이의 요소별 연산을 Triton 커널로 융합합니다. RTX 3080에서 float16 디코더로 768프레임 윈도우 하나를 측정한 결과입니다.

| | 컴파일 안 함 | `ACEMUSIC_COMPILE=1` |
| --- | --- | --- |
| DiT 단독 | 1.50 s | 1.25 s |
| 디코더 단독 | 1.58 s | 1.10 s |
| 저메모리 모드에서 DiT와 디코더를 차례로 실행 | 2.2 s + 2.0 s | 1.9 s + 1.45 s |

- 처음 사용할 때 서비스 예열 중 각 네트워크를 컴파일합니다. 캐시가 비어 있으면 DiT는 114 s, 디코더는 106 s가 걸립니다. 이후 시작할 때는 TorchInductor 캐시(113 MB, `TORCHINDUCTOR_CACHE_DIR`, 기본 위치는 임시 디렉터리)를 읽으며 각각 27 s와 5 s가 걸립니다.
- DiT는 모든 시퀀스 길이를 처리하도록 한 번 컴파일하므로 가사나 설명이 달라지거나 마지막 윈도우가 짧아져도 다시 컴파일하지 않습니다. 디코더는 128프레임 청크용으로 컴파일됩니다. 더 짧은 청크는 5.12 s 미만의 곡에서만 생기며, 컴파일 없이 실행됩니다.
- 저메모리 모드는 이전과 같이 GPU와 호스트 메모리 사이에서 가중치를 옮깁니다. 컴파일된 네트워크는 호출할 때마다 가중치를 읽으며 다시 컴파일하지 않습니다. 최대 메모리 사용량은 변하지 않습니다.
- Windows에서는 C++ 컴파일러가 필요하지 않습니다. Visual Studio 개발자 셸이나 `CC`가 다른 컴파일러를 지정하지 않으면 Triton은 함께 제공되는 C 컴파일러를 사용합니다.
- 컴파일할 수 없는 네트워크는 컴파일 없이 실행하며 stderr에 한 줄을 출력합니다.
- 출력은 샘플 단위로 일치하지 않습니다. 테스트 윈도우에서 컴파일하지 않은 DiT 잠재 표현 대비 41.9 dB, 컴파일하지 않은 float16 디코더 대비 51.7 dB입니다. 청음 비교는 하지 않았습니다.

서비스를 통해 90 s 곡 하나(스트리밍 윈도우 4개, INT8 언어 모델, 저메모리 모드, float16 디코더, RTX 3080)를 설정별로 두 번씩 생성한 결과입니다.

| | 컴파일 안 함 | `ACEMUSIC_COMPILE=1` |
| --- | --- | --- |
| 언어 모델이 생성 중인 윈도우: DiT + 디코더 | 4.6 s + 4.15 s | 4.1 s + 3.0 s |
| 언어 모델이 끝난 뒤의 마지막 윈도우 | 1.5 s + 1.8 s | 1.4 s + 1.45 s |
| 첫 오디오 | 11.6 s, 11.7 s | 11.6 s, 13.2 s |
| 곡 완성 | 34.8 s, 35.0 s | 32.5 s, 34.5 s |

윈도우 처리 시간이 약 5분의 1 줄어듭니다. 이는 더 느린 GPU에서도 재생보다 앞서 렌더링하는 데 필요한 여유입니다. 곡 전체가 완성되는 시간은 거의 변하지 않습니다. 이 곡에서는 GPU를 공유하면서 음악 토큰 2249개를 28~30 s에 기록한 언어 모델이 전체 시간을 결정하기 때문입니다.

게이트 델타 규칙은 이미 flash-linear-attention의 Triton 커널로 실행됩니다. Transformers가 추가로 찾는 커널 두 개가 이 환경에서 줄 수 있는 이득은 작습니다. PyTorch로 대체 실행하는 인과적 합성곱은 DiT 윈도우 GPU 시간의 6.4%를 차지하며, 전체 어텐션 레이어는 자체 행렬 곱을 포함해 9%를 차지합니다.

같은 GPU에서 언어 모델이 동시에 생성하면 모든 단계가 단독 실행보다 느려집니다. float16 디코더로 360 s 곡을 처음부터 끝까지 생성하는 데 230 s가 걸렸습니다(INT8 언어 모델, 변경 전에는 311 s). 이 중 약 76 s는 워커 시작에 사용됩니다.

GPU 하나에서는 두 워커의 커널이 시간을 나눠 쓰므로 음악 토큰 생성 중에 렌더링하는 윈도우는 약 두 배 오래 걸립니다. RTX 5060 Laptop(8 GB)의 네이티브 Windows에서 FP8 언어 모델, FP8 DSpark 드래프트 모델, `ACEMUSIC_LOW_VRAM=1`, `ACEMUSIC_AUDIO_VRAM_GIB=3.5`, `ACEMUSIC_DECODER_HALF=1`을 사용했을 때 768프레임 윈도우는 DiT에서 6.0–8.4 s, 디코더에서 약 7 s가 걸렸습니다. 재생 분량은 20.48 s인데 새 오디오는 20–27 s마다 도착하여 200 s 곡의 재생이 총 15.9 s 끊겼습니다. 따라서 저메모리 모드(`ACEMUSIC_LOW_VRAM=1`, 작은 GPU에서 서비스가 선택)에서는 윈도우가 렌더링되는 동안 코디네이터가 vLLM 언어 모델을 일시 중지합니다. 워커의 표준 입력으로 `{"control": "pause"}`를 보내면 워커는 `{"control": "resume"}`가 도착할 때까지(최대 15 s) `pause_generation(mode="keep", clear_cache=False)`를 호출합니다. 요청과 KV 캐시를 유지하므로 토큰은 바뀌지 않습니다. 취소도 같은 경로로 워커에 전달됩니다. 언어 모델에는 음악 1초당 25프레임이 필요하며, 단독 실행 시 이보다 빠르게 디코딩하므로 윈도우 사이에서 필요한 분량을 따라잡습니다. 일시 중지를 적용하면 같은 곡의 윈도우가 DiT에서 2.8–3.2 s, 디코더에서 3.6–3.9 s가 걸렸고 재생이 끊기지 않았습니다. 완성 시간은 204 s에서 164 s로, 첫 패킷 도착 시간은 22.5 s에서 15.1 s로 줄었습니다(위의 인코더 메모리 읽기도 이제 Think 단계와 겹쳐 실행됩니다). 음악 토큰, 잠재 표현, PCM은 일시 중지 없이 실행한 결과와 비트 단위로 일치했습니다. `stage_end`는 멈춰 있던 시간을 `paused_seconds`로 보고합니다.

`--staged`는 두 워커를 동시에 올릴 수 없는 GPU를 위한 단계별 생성 방식입니다. 언어 모델이 곡 전체를 기록하고 종료한 뒤에야 오디오 워커가 시작하므로 두 워커가 GPU를 공유하지 않습니다. 토큰이 도착하는 동안 스트리밍하지 않고 마지막 음악 토큰 이후에 오디오가 시작하며, 곡마다 두 워커의 시작 비용이 발생합니다.

RTX 3080에서 INT8 언어 모델과 스트리밍 윈도우로 측정한 결과입니다. 시간에는 워커 시작 약 65 s가 포함됩니다.

| GPU 메모리 | 옵션 | 곡 길이 | 총 시간 | 워커 최대 메모리 |
| --- | --- | --- | --- | --- |
| 10 GB | `ACEMUSIC_LOW_VRAM=1` | 360 s | 311 s | 4.2 GiB + 4.2 GiB 동시 사용 |
| 8 GB, 다른 프로세스가 2 GiB를 점유하도록 하여 재현 | `ACEMUSIC_LOW_VRAM=1`, `--staged` | 240 s | 241 s | 4.2 GiB, 한 번에 워커 하나 |
| 10 GB | `ACEMUSIC_LOW_VRAM=1`, `ACEMUSIC_SPLIT_VOCAB=1` | 360 s | 287 s | 음악 토큰 생성 중 3.2 GiB + 4.2 GiB |
| 8 GB, 같은 방식으로 재현; INT4 언어 모델 | `ACEMUSIC_LOW_VRAM=1`, `ACEMUSIC_SPLIT_VOCAB=1` | 240 s | 201 s | 음악 토큰 생성 중 2.7 GiB + 4.2 GiB |

`ACEMUSIC_SPLIT_VOCAB=1`은 CUDA의 vLLM 워커를 위한 프로토타입 기능입니다. 언어 모델의 임베딩 테이블은 출력 헤드로도 사용됩니다. 전체 1.07 GiB 중 0.95 GiB가 텍스트 토큰입니다. 이 옵션을 사용하면 텍스트 행은 호스트 메모리에 대기하다가 Think와 ABC 단계에서만 GPU에 올라갑니다. 제어 행과 음악 행은 계속 GPU에 둡니다. 음악 단계에서 헤드는 이 행들만 점수화하므로 MLX 런타임처럼 텍스트 토큰이 샘플링될 수 없습니다. 텍스트 단계에서는 이전과 같이 전체 어휘를 점수화합니다. 이로써 음악 단계의 메모리가 약 1 GiB 줄고(INT8 단독: 4.2 GiB에서 3.2 GiB), 작은 헤드 덕분에 더 빠르게 실행됩니다(INT8 단독: 140 token/s에서 160 token/s). vLLM의 `enable_prompt_embeds`가 활성화되어 입력 임베딩은 컴파일된 백본 밖에서 계산됩니다. 같은 시드로 생성해도 이 옵션을 쓰지 않은 곡과 결과가 다릅니다.

DSpark 드래프트 모델에는 이 테이블의 복사본이 입력 임베딩과 출력 헤드로 하나씩 더 있습니다. vLLM은 이들이 언어 모델의 것과 같으면 공유하지만, 분할한 테이블은 더 이상 같지 않습니다. `python -m acemusic.backend.pytorch.lm_reduce_drafter`는 이 경우에 맞는 드래프트 모델을 만듭니다. 자체 임베딩이 없으며, 출력 헤드와 Markov 편향에서 제어 행과 음악 행만 유지하고, 축소된 드래프트 어휘를 위해 vLLM이 사용하는 `d2t` 테이블을 포함합니다. 제어 토큰과 음악 토큰만 제안하므로 Think와 ABC 단계는 일반 디코딩 속도로 진행됩니다. 축소된 드래프트 모델은 `ACEMUSIC_SPLIT_VOCAB` 없이도 실행됩니다. 원래 드래프트 모델을 이 옵션과 함께 사용하면 자체 전체 테이블을 가져오므로 절약 효과가 없습니다.

RTX 3080에서 언어 모델만 실행한 결과입니다. INT8, 음악 토큰 6,000개, KV 캐시 1 GiB 조건이며, 메모리는 음악 토큰 생성 중 워커의 전용 GPU 메모리 사용량입니다.

| 드래프트 모델 | `ACEMUSIC_SPLIT_VOCAB` | 토큰/초 | 스텝당 토큰 | GPU 메모리 |
| --- | --- | --- | --- | --- |
| 없음 | 꺼짐 | 135 | 1.00 | 4.7 GiB |
| 없음 | 켜짐 | 161 | 1.00 | 3.8 GiB |
| 원본 | 꺼짐 | 138 | 2.26 | 5.6 GiB |
| 축소 | 꺼짐 | 163 | 2.24 | 5.6 GiB |
| 축소 | 켜짐 | 202 | 2.49 | 4.7 GiB |

10 GB에서 전체 생성 과정을 보면, DiT와 오디오 디코더가 언어 모델보다 오래 걸리므로 드래프트 모델이 곡의 총 생성 시간을 줄이지는 않습니다. INT4, 어휘 분할, 축소 드래프트 모델로 360 s 곡을 생성하는 데 279 s가 걸려 INT4 단독과 같았습니다. 음악 토큰은 111 s에서 95 s로 더 빨리 완성되었습니다.

vLLM은 시작할 때 GPU에서 `--gpu-memory-utilization`에 해당하는 비율만큼 메모리가 비어 있는지 확인합니다(기본값 0.92). 오디오 워커가 이미 GPU에 있으면 `generate`에 더 낮은 비율을 전달합니다. KV 캐시 크기는 여전히 `--kv-cache-memory-bytes`로 정합니다.

`--target`으로 언어 모델의 compressed-tensors 체크포인트를 지정할 수도 있습니다. 투영은 32개 단위 그룹으로 패킹 양자화하며 비대칭 INT4 또는 대칭 INT8을 사용하고, 임베딩은 BF16으로 유지합니다. vLLM은 Marlin 커널로 이를 실행합니다. `src/tools/quantize_lm.py`는 보정 데이터 없이 BF16 체크포인트에서 이러한 체크포인트를 만듭니다. vLLM 언어 모델에서 `--bits 4`나 `--bits 8`을 지정하면 이런 체크포인트를 선택합니다. `--target`이 해당 비트 수이면 그것을, 아니면 `MODELS/lm-int4` 또는 `MODELS/lm-int8`을 사용하며, 이는 프로필과 데스크톱 설정이 사용하는 디렉터리와 같습니다. vLLM은 로드하면서 양자화하지 않으므로, 체크포인트가 없으면 조용히 BF16으로 실행하지 않고 `quantize_lm.py` 명령을 알려 주는 오류를 냅니다. `--bits 8`은 INT8을 뜻합니다. 릴리스된 `lm-fp8`과 `lm-mxfp8`도 8비트 가중치를 저장하지만 형식이 다르므로 `--target`(또는 서비스의 `--precision fp8` / `mxfp8`)으로 로드합니다. `--target`의 형식이 `--bits`와 다르면 다른 것으로 바꾸지 않고 거부합니다. 언어 모델은 이들을 `8-bit`가 아니라 `FP8`과 `MXFP8`로 보고하므로, 다른 형식의 모델에서 곡을 이어서 생성하는 일이 없습니다.

`src/tools/generate.ps1`은 PowerShell용으로 생성 명령을 감쌉니다. 환경 변수 2개를 설정하고 가중치 디렉터리와 Python 인터프리터를 매개변수로 받으며, `-LowVram`으로 저메모리 모드를 선택합니다.

<a id="the-language-models-of-ace-step-15-and-yue2"></a>

## ACE-Step 1.5와 YuE2의 언어 모델

둘 다 Flash의 언어 모델 워커에서 실행됩니다. vLLM을 담은 별도의 프로세스이며 시작, 요청, 취소, 재시작 방식이 모두 같습니다. `pytorch/lm.py`에는 모든 모델이 함께 쓰는 엔진(`VllmEngine`)이 있고, `pytorch/lm_song.py`가 이 두 모델의 워커입니다. Flash는 여기에 반복형 네트워크, 드래프트 모델, 단계별 생성을 더합니다. 이 두 모델은 일반적인 Qwen3 모델로 프롬프트에 하나씩 답합니다. `song_lm.py`는 가중치의 비트 수와 카드 사용량을 모델 크기에 따라 정합니다. Flash 표의 고정된 값은 이 모델들에 너무 작기 때문입니다. 카드에 둘이 함께 들어가지 않으면 오디오 모델과 번갈아 쓰고, vLLM을 실행할 수 없으면 PyTorch로 씁니다.

INT8과 INT4 가중치는 `src/tools/quantize_lm.py`가 Flash에 쓰는 것과 같은 함수로, 공개된 가중치를 로드하면서 만듭니다. Flash의 것은 파일로 제공됩니다. 이 함수를 Flash의 가중치에 쓰면 INT8은 공개된 파일과 바이트 단위로 같습니다. INT4도 프로세서에서는 같으며 행렬 9개로 확인했습니다. GPU에서는 반올림 때문에 1% 미만의 바이트가 다릅니다.

다음 표는 비트 수에 따른 차이입니다. 16비트 모델이 쓴 코드(ACE-Step 600개, YuE2 900개)의 평균 손실(음의 로그 확률, 단위 nat)과 가중치 크기입니다. 16비트 YuE2는 수정하지 않은 vLLM과 같은 값을 냅니다. H100에서 측정했습니다.

| 모델 | 16비트 | INT8 | INT4 |
| --- | --- | --- | --- |
| ACE-Step 1.5 4B | 8.129 / 7.80 GiB | 8.137 / 4.63 GiB | 8.232 / 3.27 GiB |
| YuE2 | 3.691 / 4.03 GiB | 3.691 / 2.80 GiB | 3.708 / 2.17 GiB |

- **ACE-Step 1.5의 INT4**는 MLX에서처럼 처음 여섯 층을 INT8로 둡니다. 그러지 않으면 손실이 9.15가 됩니다.
- **FP16**은 RTX 30 시리즈 이전 카드용이며 손실 차이는 0.02 이내입니다. ACE-Step 모델 내부의 값은 1,100,000에 이르지만 FP16의 한계는 65,504입니다. 그래서 `fp16.py`가 은닉 상태에 더해지는 모든 값을 128분의 1로 줄이고 정규화 층이 이를 상쇄합니다. 다른 두 모델은 범위 안에 있습니다. YuE2는 19,115, Flash는 1,154입니다.
- **아직 시험하지 않은 것:** BF16을 지원하지 않는 실제 카드, Windows, vLLM에서의 ACE-Step 0.6B와 1.7B 모델. 비트 수별로 들어서 비교한 적도 아직 없습니다.

<a id="replay-a-real-song"></a>

## 실제 곡 재실행

기존 재실행 명령은 순서대로 정렬된 음악 토큰, 조건, 세션 시드가 저장된 요청을 받습니다. 원래의 `--backend mlx`(기본값)를 사용하거나 `--backend pytorch`를 추가합니다. 오프라인 잠재 표현을 비교하려면 두 백엔드에 저장된 동일한 전체 곡 노이즈를 전달합니다. 각 출력 디렉터리에는 스트리밍 및 오프라인 잠재 표현과 윈도우별 소요 시간이 들어갑니다. 디코더를 활성화하면 확정된 PCM의 해시도 들어갑니다.

```sh
PYTHONPATH=. python src/tools/dev/bench_dit_mlx.py --backend pytorch \
  --assets "$DIT_DIR" --decoder-assets "$DECODER_DIR" \
  --request "$REQUEST_JSON" --noise "$NOISE_NPY" --out "$REPLAY_DIR"
```

<a id="run-the-c-backend"></a>

## C++ 백엔드 실행

`--backend cpp`는 세 모델을 C++ 프로그램 두 개에서 실행합니다. 언어 모델은 llama.cpp(`acemusic-lm`)에서, DiT와 오디오 디코더는 llama.cpp 내부 텐서 라이브러리인 ggml(`acemusic-audio`)에서 실행합니다. `backend/cpp/`의 Python 워커는 요청만 전달합니다. 배열 프레임워크 중에서는 NumPy만 필요합니다.

언어 모델과 오디오 모델은 따로 선택할 수 있습니다. `--lm-backend cpp`는 언어 모델만 `acemusic-lm`에서 실행하고, DiT와 디코더는 `--backend`가 지정한 백엔드에 맡깁니다. `--backend pytorch --lm-backend cpp`에서는 오디오 모델이 릴리스된 PyTorch 가중치를 그대로 사용하고 음악 토큰은 변환된 GGUF에서 생성합니다. 기본값은 4비트 `lm-Q4_K_M.gguf`입니다. `--backend cpp --lm-backend vllm`에서는 반대로 동작합니다. 두 방식 모두 가중치를 공유하지 않는 부분에는 각 백엔드의 모델이 필요합니다. C++ 언어 모델은 `MODELS/gguf/`를 읽고, 변환되어 있으면 `drafter.gguf`도 읽습니다. `dit/`, `decoder/`, `lm/`은 각 프레임워크가 요구하는 형태로 유지합니다.

C++ DiT와 디코더는 대체 수단으로 제공하며 기본값으로 사용하지 않습니다. 같은 카드에서 PyTorch보다 렌더링이 몇 배 느리므로 torch가 GPU를 인식하지 못하는 환경에서만 `--backend cpp`를 선택할 만합니다. `acemusic-audio`로 오디오를 렌더링하는 실행은 시작할 때마다 이 내용을 경고로 기록합니다.

<a id="install-prebuilt-programs"></a>

### 미리 빌드된 프로그램 설치

설치한 ACE Music과 같은 릴리스에서 `acemusic-cpp-` 압축 파일과 해당 `.sha256` 파일을 선택합니다. 개발용 체크아웃에서는 main 브랜치의 최신 호환 아티팩트를 사용하거나 해당 브랜치에서 워크플로를 직접 실행한 뒤, 먼저 워크플로 아티팩트의 압축을 풉니다. 각 패키지에는 두 워커와 `llama-quantize`가 들어 있습니다. [릴리스](https://github.com/ACE-Music/ACE-Music-V1-Flash/releases) · [C++ 백엔드 패키지 빌드](https://github.com/ACE-Music/ACE-Music-V1-Flash/actions/workflows/cpp.yml)

풀 리퀘스트에서는 모델이 필요 없는 검사를 실행하고 변경의 영향을 받는 빌드 대상 목록을 표시합니다. 자동 컴파일은 병합 후 main에서 실행합니다. CI는 워커 소스, 포함된 헤더, 고정된 llama.cpp 빌드, 대상별 컴파일러 설정을 이전 main 리비전과 비교합니다. Windows Vulkan SDK가 바뀌면 해당 패키지만 빌드 대상으로 잡습니다. 대상이 바뀌지 않았다면 캐시가 만료되어도 건너뜁니다. 릴리스와 수동 실행에서는 모든 패키지를 요청하고, 일치하는 바이너리가 없는 패키지를 빌드합니다.

| 컴퓨터 | 패키지 접미사 |
| --- | --- |
| Apple silicon, macOS 14 이상 | `macos-arm64-metal.tar.gz` |
| Linux x64, Vulkan GPU | `linux-x64-vulkan.tar.gz` (Ubuntu 24.04에서 빌드) |
| Linux x64 또는 ARM64, CPU | `linux-x64-cpu.tar.gz` 또는 `linux-arm64-cpu.tar.gz` (Ubuntu 22.04에서 빌드) |
| Windows x64, Vulkan GPU 또는 CPU | `windows-x64-vulkan.zip` 또는 `windows-x64-cpu.zip` |

x64 패키지는 AVX2, BMI2, FMA, F16C를 지원하는 CPU용입니다. Vulkan 패키지는 시스템의 Vulkan 로더와 GPU 드라이버를 사용합니다. macOS와 Linux에서는 워커의 기본 디렉터리에 압축을 풉니다. 예를 들어 Apple silicon에서는 다음과 같이 실행합니다.

```sh
cd ~/Downloads
shasum -a 256 -c acemusic-cpp-macos-arm64-metal.tar.gz.sha256
mkdir -p "${XDG_DATA_HOME:-$HOME/.local/share}/acemusic/cpp"
tar -xzf acemusic-cpp-macos-arm64-metal.tar.gz -C "${XDG_DATA_HOME:-$HOME/.local/share}/acemusic/cpp"
```

Windows에서 PowerShell로 Vulkan 패키지를 설치하는 예는 다음과 같습니다.

```powershell
$zip = "$HOME\Downloads\acemusic-cpp-windows-x64-vulkan.zip"
$expected = ((Get-Content "$zip.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash $zip).Hash -ne $expected) { throw "Package checksum mismatch" }
Expand-Archive $zip -DestinationPath "$HOME\.local\share\acemusic\cpp" -Force
```

다른 설치본을 선택하려면 `ACEMUSIC_CPP_DIR`을 두 워커가 들어 있는 디렉터리로 설정합니다. 별도로 지정하지 않으면 워커는 먼저 소스 체크아웃의 `src/cpp/build`를 확인하고, 다음으로 사용자별 디렉터리를 확인합니다. 기본 Python 환경을 사용하는 머신에서는 `uv sync`를 실행하고 CLI 서비스를 시작할 때 `ACEMUSIC_PYTHON`을 해당 인터프리터로 지정합니다. 기존 GGUF 가중치는 바로 사용할 수 있습니다.

<a id="optional-source-build"></a>

### 선택 사항: 소스에서 빌드

직접 빌드하려면 llama.cpp 옵션으로 장치를 선택합니다(`-DGGML_CUDA=ON`, `-DGGML_HIP=ON`, `-DGGML_VULKAN=ON`; macOS에서는 Metal이 기본 활성화됩니다).

```sh
cmake -S src/cpp -B src/cpp/build -DLLAMA_BUILD_TOOLS=ON
cmake --build src/cpp/build -j --target acemusic-lm acemusic-audio llama-quantize
```

첫 줄은 `src/cpp/CMakeLists.txt`에 고정된 리비전의 llama.cpp를 `src/cpp/build/_deps/llama-src`에 다운로드하고 `src/cpp/llama.patch`를 적용합니다(Qwen3.5 그래프의 루프, 공유 코어 레이어, 출력 범위). 리비전이 커밋 해시이므로 빌드가 업스트림 변경을 자동으로 따라가지 않습니다. 업데이트하려면 해시를 바꾸고 패치를 갱신해야 합니다. 패치 단계에는 `git`이 필요합니다. 자체 llama.cpp 소스 트리에서 빌드하려면 그 트리에 패치를 적용한 뒤 `-DLLAMA_DIR=path`를 전달합니다.

Windows의 CMake에는 HIP 언어 지원이 없으므로 HIP 빌드는 `hipcc`로 llama.cpp를 컴파일합니다. C 컴파일러로는 Clang을 함께 사용하며, `HIP_DEVICE_LIB_PATH`는 장치 라이브러리를 지정합니다. `pip`가 Python 환경에 설치한 `rocm[devel]` 휠에서 ROCm SDK를 가져오는 경우 `src/cpp/CMakeLists.txt`가 필요한 경로를 모두 자동으로 찾습니다. `python -m rocm_sdk path --root`로 SDK 위치를 조회하고 이를 바탕으로 `ROCM_PATH`와 `HIP_DEVICE_LIB_PATH`를 설정합니다. 해당 위치에서 `clang.exe`와 `hipcc.exe`를 가져오고 `amdgpu-arch`에서 아키텍처를 읽으며, Windows SDK의 리소스 컴파일러를 사용합니다. 해당 환경(`CONDA_PREFIX` 또는 `VIRTUAL_ENV`가 지정)에서 구성하고 빌드합니다.

```powershell
cmake -S src/cpp -B src/cpp/build -G Ninja -DGGML_HIP=ON
cmake --build src/cpp/build -j --target acemusic-lm acemusic-audio
```

HIP 런타임의 일부는 링크 단계에 이름이 나오지 않는 DLL에 들어 있습니다. 따라서 프로그램을 직접 실행할 때는 SDK의 `bin` 디렉터리들도 `PATH`에 있어야 합니다. 워커가 이 경로들을 추가하며(`backend/cpp/engine.py`), 빌드 과정은 링크 단계에 명시된 DLL들을 프로그램 옆으로 복사합니다. 시스템에 설치된 ROCm을 사용한다면 `ROCM_PATH`와 `HIP_DEVICE_LIB_PATH`를 직접 설정하고 `-DCMAKE_CXX_COMPILER=<ROCm>/bin/hipcc.exe -DCMAKE_C_COMPILER=<ROCm>/lib/llvm/bin/clang.exe`를 전달합니다. `amdgpu-arch`가 장치를 식별하지 못하면 `-DAMDGPU_TARGETS=gfxNNNN`으로 지정합니다.

<a id="prepare-gguf-weights"></a>

### GGUF 가중치 준비

safetensors 가중치가 있으면 `MODELS`를 해당 디렉터리로 설정하고 `$MODELS/gguf`로 변환합니다. 미리 빌드된 설치본에서는 Python 변환기를 사용하기 위해 일치하는 llama.cpp 소스 압축 파일을 풀고 `LLAMA_CPP`를 그 디렉터리로 설정합니다. 소스 빌드에는 이미 `src/cpp/build/_deps/llama-src`에 들어 있습니다. 별도의 변환 환경에서 `$LLAMA_CPP/requirements/requirements-convert_hf_to_gguf.txt`를 설치합니다. 8비트 또는 4비트 가중치를 사용하려면 `QUANTIZE`를 패키지에 포함된 `llama-quantize` 실행 파일로 설정합니다. [호환되는 llama.cpp 소스 압축 파일](https://github.com/ggml-org/llama.cpp/archive/ed2153e708de813c35559102aed43b3085179c27.tar.gz)

```sh
mkdir -p "$MODELS/gguf"
python "$LLAMA_CPP/convert_hf_to_gguf.py" "$MODELS/lm" --outfile lm-24.gguf --outtype f16
python src/cpp/convert/convert_lm.py --gguf lm-24.gguf --lm "$MODELS/lm" --out "$MODELS/gguf/lm.gguf"
python src/cpp/convert/convert_dit.py --dit "$MODELS/dit" --out "$MODELS/gguf/dit.gguf"
python src/cpp/convert/convert_audio_decoder.py --decoder "$MODELS/decoder" --out "$MODELS/gguf/decoder.gguf" --f16
# Optional: the DSpark draft model. The language model uses it when the file is present.
python "$LLAMA_CPP/convert_hf_to_gguf.py" "$MODELS/drafter" --target-model-dir "$MODELS/lm" --outfile "$MODELS/gguf/drafter.gguf"
# Optional: quantized language models for --bits 8 and --bits 4.
"$QUANTIZE" "$MODELS/gguf/lm.gguf" "$MODELS/gguf/lm-Q8_0.gguf" Q8_0
"$QUANTIZE" "$MODELS/gguf/lm.gguf" "$MODELS/gguf/lm-Q4_K_M.gguf" Q4_K_M
# Optional: the same for the draft model. Its markov head and confidence projection stay
# float16, the width the C++ program reads them at, so the options come before the files.
"$QUANTIZE" --tensor-type markov_w1=f16 --tensor-type markov_w2=f16 \\
    --tensor-type ctx_mix=f16 --tensor-type conf_proj=f16 \\
    "$MODELS/gguf/drafter.gguf" "$MODELS/gguf/drafter-Q8_0.gguf" Q8_0
"$QUANTIZE" --tensor-type markov_w1=f16 --tensor-type markov_w2=f16 \\
    --tensor-type ctx_mix=f16 --tensor-type conf_proj=f16 \\
    "$MODELS/gguf/drafter.gguf" "$MODELS/gguf/drafter-Q4_K_M.gguf" Q4_K_M
```

명령줄에서 생성하거나 같은 백엔드로 웹 서비스를 시작합니다.

```sh
python -m acemusic.generate --backend cpp --caption "$CAPTION" --lyrics "$LYRICS" --out runs
acemusic serve --backend cpp --fixed-window --port 23765
```

서비스는 표시할 모델 정보를 읽기 위해 모델 디렉터리에서 `gguf/`와 나란히 있는 `lm/`, `dit/`, `decoder/`를 읽습니다. 언어 모델 정밀도는 시작할 때 `--bits`로 선택하며, 기본적으로 설치된 변환 모델 중 가장 작은 것을 사용합니다. 우선순위는 `lm-Q4_K_M.gguf`, `lm-Q8_0.gguf`, `lm.gguf` 순입니다. C++ 언어 모델이 오디오 모델과 카드를 공유하므로 기본값은 4비트입니다. 메모리에 여유가 있는 카드에서는 `--bits 8`이나 `--bits 16`으로 더 큰 파일을 로드합니다. 페이지의 정밀도 전환 기능은 MLX 백엔드용입니다.

드래프트 모델도 같은 선택을 따르지만 최저 비트 수는 8비트인 `drafter-Q8_0.gguf`입니다. 4비트로 변환하면 제안 토큰의 수락률이 7.5%에서 4.0%로 떨어지고, 단계도 느려졌습니다(RX 9060 XT에서 256토큰 처리 시 14.0 s 대비 20.3 s). 반면 절약되는 메모리는 250 MiB뿐이므로, `--bits 4`에서도 드래프트 모델은 8비트를 사용하고 폴더에 `drafter-Q4_K_M.gguf`가 있어도 사용하지 않습니다. `--bits 16`은 `drafter.gguf`를 로드합니다. 존재하는 파일만 사용하므로 변환이 완료되지 않았어도 있는 파일로 드래프트 토큰을 생성합니다.

`acemusic-lm`은 초기화 과정 전체를 stderr에 기록하며, 워커는 이를 세션의 `logs/lm.log`에 복사합니다. 여기에는 요청한 옵션, 이를 바탕으로 llama.cpp가 만든 모델 및 문맥 매개변수, ggml 장치, llama.cpp의 메모리 맞춤 처리와 텐서 배치가 포함됩니다. llama.cpp는 후자의 내용을 trace 수준으로 기록하므로 프로그램이 모델 로드 중에는 로그 임계값을 높였다가 샘플링 전에 다시 낮춥니다. 어휘 로더는 종료 토큰이 아닌 제어 토큰마다 디버그 한 줄을 출력합니다(이 어휘에서는 약 33,000줄이며, 모두 오디오 워커의 토크나이저 프로그램을 거칩니다). 프로그램은 이를 걸러 내고 개수만 한 줄로 출력합니다. 이후 각 단계는 `prefill`, `draft`, `decode`, `speculate`, `rollback`, `sampling`별 내역을 보고하여 GPU 작업과 샘플러 작업을 구분할 수 있게 합니다.

GPU가 있으면 연산 스레드 풀의 기본값은 스레드 하나입니다(프로그램의 `--threads N`, `0`이면 llama.cpp 자체의 물리 코어 수 사용). 모든 레이어를 GPU로 오프로드하면 풀은 호스트 측 연산 몇 개만 처리하며, 스레드를 하나 추가할 때마다 속도 향상 없이 CPU 코어 약 0.7개를 더 사용했습니다. RX 9060 XT에서 F16 `lm.gguf`와 `drafter.gguf`(라운드당 제안 7개)를 사용해 150토큰을 생성하면 토큰당 73 ms가 걸렸습니다. 스레드 하나에서는 CPU 코어 0.8개, 16개에서는 코어 3.5개를 사용했습니다.

드래프트 모델에 요청할 양은 머신마다 조정할 수 있도록 두 옵션으로 나뉩니다. `--draft-text`는 Think 및 악보 단계용이며 `--draft-music`은 음악 토큰용입니다. 각각 라운드당 제안 수를 0부터 8까지 지정합니다(변환된 드래프트 모델은 8개씩 블록으로 제안합니다). 0이면 해당 종류의 토큰을 드래프트 모델 없이 디코딩합니다. 둘 다 0이면 C++ 워커는 `drafter.gguf`를 전혀 로드하지 않습니다. 제안 수와 관계없이 각 라운드에는 드래프트 추론 한 번과 대상 모델 추론 한 번이 필요하므로, 수락되는 제안이 많을수록 긴 제안 길이가 유리합니다. 텍스트 토큰은 약 40%가 수락되어 속도가 대략 두 배가 됩니다. 음악 토큰은 약 20%가 수락되며, 대상 토큰마다 드래프트 추론을 한 번 수행하는 비용이 절약되는 토큰의 이득보다 큽니다(RX 9060 XT에서 토큰당 36 ms 대비 57 ms). 따라서 C++ 기본값은 텍스트 7, 음악 0입니다. MLX는 길이를 지정하지 않으면 실측 표를 유지합니다. 실제 렌더링하는 머신에서 조정합니다. `logs/lm.log`의 단계별 줄에는 방금 끝난 단계의 `draft`, `decode`, `speculate` 시간이 초 단위로 보고됩니다.
