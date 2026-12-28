# Moore Threads GPU(MUSA)

[English](../../../MUSA.md) · [简体中文](../../zh/docs/MUSA.md) · [日本語](../../ja/docs/MUSA.md) · 한국어

MUSA는 Moore Threads의 연산 플랫폼입니다. 이 문서는 Linux x86-64의 단일 **MTT S5000(80 GB)** 카드에서 사전 빌드된 MUSA 컨테이너 이미지(`registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217`)와 Moore Threads의 최적화 vLLM 빌드([MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT), `v0.32.0_opt` 브랜치)를 사용해 ACE Music V1 Flash를 구성하고 성능을 재현하는 방법을 설명합니다.

모든 MUSA 오디오 가속 모듈(`acemusic/backend/pytorch/musa/`)과 vLLM MUSA 연동이 이 저장소에 기본 포함되어 있어 별도의 패치나 가중치 변환이 필요 없습니다. 공식 Hugging Face 체크포인트(`lm-fp8`, `lm-int4`, `lm`, `drafter`, `dit`, `decoder`)를 그대로 실행할 수 있습니다.

서비스가 MUSA 환경을 대신 준비하지는 않습니다. `acemusic setup`은 고정된 NVIDIA CUDA 환경을 설치하므로 Moore Threads 카드에서는 중단하고 이 문서를 안내하며, `acemusic hardware`도 같은 설명을 출력합니다. 아래에서 컨테이너나 Python 환경을 준비한 뒤, Rust CLI/서비스를 사용할 경우 해당 인터프리터를 `ACEMUSIC_PYTHON`으로 지정하세요.

## MTT S5000(단일 GPU) 실측 성능

4곡 스트리밍 벤치마크(`suite-v3`, `ab3` 15스텝, 단일 카드, 수정 없는 공식 가중치 + 공개된 `drafter/`). 기기 간 비교와 세부 사항은 [결과](RESULTS.md#speed)와 [백엔드 README](../acemusic/backend/README.md)를 참고하세요.

| 공식 체크포인트 | 가중치 크기 | 첫 오디오(악보 제외) | 첫 오디오(악보 포함) | 곡 전체(평균 길이) | RTF(악보 제외) ↓ | RTF(악보 포함) ↓ | 음악 토큰/초 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `lm-fp8` *(속도 차트 구성)* | 2.49 GiB | **2.9초** | **5.9 ± 0.7초** | 21.5 ± 1.8초(194초) | **0.095** | **0.111 ± 0.004** | 276 |
| `lm-int4` | 1.96 GiB | **3.0초** | **5.8 ± 0.9초** | 21.4 ± 2.5초(207초) | **0.090** | **0.104 ± 0.004** | 293 |
| `lm`(BF16) | 3.95 GiB | 3.2초 | 6.0 ± 0.4초 | 22.1 ± 3.7초(187초) | 0.103 | 0.118 ± 0.006 | 255 |

기본 `midpoint` 16스텝 샘플러에서는 공식 `lm-int4`가 **3.0초**(악보 제외) / **5.9 ± 0.6초**(악보 포함), **RTF 0.105 / 0.119**, **256 음악 토큰/초**를 기록합니다.

MTT S5000에서 `src/tools/dev/check_pytorch_audio.py`(256프레임 픽스처)로 기본 PyTorch(`ACEMUSIC_MUSA_AUDIO_OPT=0`)와 비교한 오디오 참조 SNR:

- **`MusaFlashDiT`**: 순수 BF16(`ACEMUSIC_DIT_FP8=none`)에서 **41.20 dB**(`ab3`) / **42.49 dB**(`midpoint`), 기본 FP8 MLP(`ACEMUSIC_DIT_FP8=mlp_only`)에서 **31.11 dB**(`ab3`) / **32.06 dB**(`midpoint`).
- **`MusaFlashAudioDecoder`**: 기본 FP16 대비 **42.95 dB**(FP32 대비 **36.71 dB**).

## 사전 요구 사항

- Linux x86-64 호스트 + MTT S5000(80 GB), Moore Threads [설치 안내](https://docs.mthreads.com/musa-sdk/version-5.2.0/install_guide)에 따라 드라이버(`mthreads-gmi`)와 MUSA 컨테이너 런타임(`--runtime=mthreads`) 설치 완료.
- 공식 모델 체크포인트용 약 15 GB의 디스크 여유 공간과 컨테이너 이미지·커널 캐시용 공간.

## 1. S5000 컨테이너 시작 및 `vLLM-MT` 설치

MUSA SDK 5.2.0, `torch`/`torch_musa`, Triton, MATE가 포함된 사전 빌드 S5000 컨테이너를 내려받고, 공유 메모리와 영구 캐시 디렉터리를 마운트하여 시작합니다.

```sh
docker pull registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217

docker run -it --rm \
  --runtime=mthreads \
  --shm-size=16g \
  -e MTHREADS_VISIBLE_DEVICES=0 \
  -v /path/to/work:/workspace/work \
  -v /path/to/models:/models \
  -v /path/to/cache:/root/.cache \
  registry.mthreads.com/presale/devtech/vllm_mt_s5000:v0.32.1217 \
  bash
```

컨테이너 안에서 [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)의 `v0.32.0_opt` 브랜치를 설치해 네이티브 MP31 W4A16, FP8, 융합 연산, 어휘 슬라이스 DSpark 커널을 빌드합니다(약 35초).

```sh
git clone --branch v0.32.0_opt --single-branch https://gitee.com/MooreThreads/vLLM-MT.git /opt/vllm-mt
cd /opt/vllm-mt
pip install --no-deps --no-build-isolation -e .
rm -rf /usr/local/lib/python3.10/dist-packages/vllm
```

## 2. ACE Music V1 Flash 설치 및 공식 가중치 다운로드

컨테이너의 MUSA PyTorch 스택을 덮어쓰지 않도록 이 저장소를 설치하고, `py3langid`를 확인한 뒤 공식 가중치를 내려받습니다.

```sh
cd /workspace/work
git clone https://github.com/ACE-Music/ACE-Music-V1-Flash.git
cd ACE-Music-V1-Flash
pip install --no-deps --no-build-isolation -e .
python3 -c "import py3langid" 2>/dev/null || pip install --no-deps py3langid

hf download ACE-Music/ACE-Music-V1-Flash --local-dir /models/ACE-Music-V1-Flash
```

PyTorch가 MUSA GPU를 인식하고 `vLLM-MT`가 네이티브 MP31 확장을 로드했는지 확인합니다.

```sh
python3 -c "import torch, torch_musa; print(torch.__version__, torch.musa.is_available(), torch.musa.get_device_name(0))"
python3 -c "import vllm; from vllm import _musa_ops as m; print(vllm.__file__, m.is_available(), m.is_mp31_available())"
```

`torch.musa.is_available()`과 `m.is_mp31_available()` 모두 `True`를 출력하면 정상입니다.

## 3. 곡 생성 및 벤치마크 재현

공식 `lm-fp8` 체크포인트로 Python에서 바로 스트리밍 생성을 실행할 수 있습니다(INT4나 BF16은 `--target`을 `${MODELS}/lm-int4` 또는 `${MODELS}/lm`으로 변경).

```sh
export MUSA_VISIBLE_DEVICES=0
export MODELS=/models/ACE-Music-V1-Flash

python3 -m acemusic.generate \
  --backend pytorch --lm-backend vllm \
  --models "${MODELS}" \
  --target "${MODELS}/lm-fp8" \
  --drafter "${MODELS}/drafter" \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296 \
  --caption "Warm acoustic indie folk song with guitar and soft vocals" \
  --abc --out /workspace/work/runs
```

Rust CLI, 웹 워크벤치 또는 `acemusic profile` 4곡 벤치마크([PROFILE.md](PROFILE.md) 참고)를 실행하려면 Rust로 `acemusic`을 빌드하고 `ACEMUSIC_PYTHON`에 컨테이너의 Python 인터프리터를 지정하세요.

```sh
cargo build --release --locked

export ACEMUSIC_PYTHON="$(which python3)"
export MUSA_VISIBLE_DEVICES=0

./target/release/acemusic service start \
  --models /models/ACE-Music-V1-Flash \
  --target /models/ACE-Music-V1-Flash/lm-fp8 \
  --out /workspace/work/songs \
  --gpu-memory-utilization 0.5 --kv-cache-memory-bytes 4294967296

./target/release/acemusic profile --yes -o /workspace/work/report.json
```

`--gpu-memory-utilization 0.5`와 `--kv-cache-memory-bytes 4294967296`은 80 GB 카드에서 상주하는 DiT와 오디오 디코더를 위한 메모리 여유를 확보합니다. 서비스는 MUSA에서 자동으로 `drafter/`를 사용합니다(`ACEMUSIC_AUTO_CONFIG=0`으로 자동 설정 해제). `/opt/vllm-mt/examples/ace_music_v1_flash/`에 포함된 4곡 원클릭 벤치마크 및 오디오 검사 스크립트도 사용할 수 있습니다.

## 4. 정밀도 및 런타임 스위치

`vLLM-MT`(`v0.32.0_opt`)에서는 공식 체크포인트 세 가지 모두 변환 없이 바로 실행됩니다.

- **FP8(`lm-fp8`, 속도 차트 사용 구성).** 높은 충실도와 속도를 겸비하며 가중치 크기는 2.49 GiB입니다(악보 제외 `2.9 s` / 악보 포함 `5.9 s`, `RTF 0.095 / 0.111`, `276 tok/s`). 필요하면 `lm/`을 로컬에서 블록 단위 FP8로 양자화할 수도 있습니다.

```sh
python3 src/tools/quantize_lm.py --source /models/ACE-Music-V1-Flash/lm --out /models/ACE-Music-V1-Flash/lm-fp8 --fp8-block
```

- **INT4(`lm-int4`).** 네이티브 MP31 W4A16 커널(`MusaMP31W4A16LinearKernel`)을 사용하며 가중치 크기는 1.96 GiB입니다(악보 제외 `3.0 s` / 악보 포함 `5.8 s`, `RTF 0.090 / 0.104`, `293 tok/s`). 네이티브 커널이 없는 빌드에서는 `TritonW4A16LinearKernel`(약 56 토큰/초)로 폴백합니다.
- **bfloat16(`lm`).** 양자화 커널이 필요하지 않습니다(가중치 `3.95 GiB`, 악보 제외 `3.2 s` / 악보 포함 `6.0 s`, `RTF 0.103 / 0.118`, `255 tok/s`).

MUSA 튜닝 및 A/B 검증용 선택 환경 변수:

| 환경 변수 | MUSA 기본값 | 용도 |
| --- | --- | --- |
| `ACEMUSIC_MUSA_AUDIO_OPT` | `1` | `0` 설정 시 기본 PyTorch DiT 및 오디오 디코더로 복귀 |
| `ACEMUSIC_DIT_FP8` | `mlp_only` | `none` 설정 시 `MusaFlashDiT` MLP를 순수 BF16으로 유지(SNR 약 41–42 dB) |
| `ACEMUSIC_MUSA_VOCAB_SLICE` | `1` | 단계별 어휘 슬라이스 LogitsProcessor 및 `VLLM_DSPARK_VOCAB_SLICES`(`vLLM-MT` 필요) |
| `ACEMUSIC_MUSA_FAST_ABC` | `1` | 증분 ABC 악보 디코딩; `0` 설정 시 매 스텝 전체 이력 재디코딩 |
| `ACEMUSIC_COMPILE` | `0` | `1`로 설정하지 않으면 MUSA에서 TorchInductor 비활성화 |
| `MUSA_VISIBLE_DEVICES` | *(상속)* | LM 및 오디오 워커가 사용할 카드 선택 |

## 5. 이 카드에서 코드가 하는 일

코드베이스가 MUSA를 따로 다루는 지점은 다음뿐이며, 나머지는 장치에 무관합니다.

- `acemusic/host/accelerator.py`는 순수 PyTorch 워커에서 첫 `import torch` 전에 `torch_musa`(설치된 경우 `torchada` 포함)를 임포트합니다. `torchada`가 없는 컨테이너에서는 `select_device()`와 `gpu_api("musa")`가 직접 `torch.musa`를 사용합니다.
- `acemusic/backend/pytorch/worker.py`는 `device.type == "musa"`일 때 `acemusic/backend/pytorch/musa/`에서 `MusaFlashDiT`(MATE `gdn_prefill`/`norm`, muDNN FP8 MLP, 융합 Triton 연산)와 `MusaFlashAudioDecoder`(NHWC 스테레오 합성곱, 폴리페이즈 업샘플링, GEMM iRFFT + Triton OLA)를 선택합니다.
- `acemusic/backend/pytorch/dit_tower.py`는 MUSA에서 PyTorch SDPA를 사용하여 기본 폴백 경로가 CUDA `flash_attn` Hub 커널을 내려받으려다 실패하는 문제를 방지합니다.
- `acemusic/backend/pytorch/lm_plugin.py`는 vLLM의 compressed-tensors 기능 기준을 MUSA 아키텍처 번호(MTT S5000은 31)로 낮추고, `TritonW4A16LinearKernel`보다 먼저 `MusaMP31W4A16LinearKernel`을 확인합니다.
- `acemusic/backend/pytorch/lm.py`는 MUSA 실행 시 전용 엔진 옵션, 단계별 어휘 슬라이스, `VLLM_DSPARK_VOCAB_SLICES`, 증분 ABC 디코딩을 적용하며 이 프로젝트의 플러그인이 빠지지 않도록 `VLLM_PLUGINS`를 건드리지 않습니다.
- `daemon/launch.rs`와 `acemusic/profile`은 MUSA 장치를 인식하고 기본으로 `MODELS/drafter`를 연결하며 `mthreads-gmi`로 드라이버/메모리 통계를 읽고 `MUSA_VISIBLE_DEVICES`를 따릅니다.

*베어메탈(비컨테이너) 설치*: Moore Threads PyPI 인덱스(`https://dl.mthreads.com/repo/api/pypi/pypi/simple`)에서 MUSA SDK 5.2.0, 일치하는 `torch`/`torch_musa`, Triton, `mate`/`mate-mubin`을 설치하고 [MooreThreads/vLLM-MT](https://gitee.com/MooreThreads/vLLM-MT)(`v0.32.0_opt`) 또는 [MooreThreads/vllm-musa](https://github.com/MooreThreads/vllm-musa)를 빌드한 뒤 위 2–3단계를 실행하세요.

## 6. 문제 해결

- **첫 실행이 느립니다(약 3–5분).** 첫 실행에서 MP31용 Triton과 MATE 커널을 컴파일해 `/root/.cache`에 저장합니다. `docker run`에 `-v /path/to/cache:/root/.cache`를 마운트하면 이후 실행부터 바로 정상 속도가 나옵니다.
- **`Bus error` 또는 공유 메모리 오류.** `docker run`에 `--shm-size=16g`가 포함되어 있는지 확인하세요.
- **오프라인 환경 실행.** `HF_HUB_OFFLINE=1`, `TRANSFORMERS_OFFLINE=1`, `USE_HUB_KERNELS=0`을 설정하고 `/models/ACE-Music-V1-Flash`와 `py3langid`를 미리 준비하세요.
- **잘못된 GPU에서 시작합니다.** `acemusic`이나 `python3 -m acemusic.generate`를 실행하는 셸에서 `MUSA_VISIBLE_DEVICES`를 내보내면 하위 워커가 이를 상속합니다.
- **vLLM이 이 프로젝트의 플러그인을 찾지 못합니다.** `VLLM_PLUGINS`는 설정하지 않은 채로 두세요.
- **`acemusic hardware`가 계획을 추천하지 않고 `acemusic setup`이 거부합니다.** MUSA에서는 의도된 동작입니다. 이 안내에 따라 환경을 준비하고 3단계의 `--gpu-memory-utilization`과 `--kv-cache-memory-bytes`를 전달하세요.
