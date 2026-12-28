# sd.cpp로 이미지 모델 쓰기

[English](../../../SDCPP.md) · [简体中文](../../zh/docs/SDCPP.md) · [日本語](../../ja/docs/SDCPP.md) · 한국어

[stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)는 곡의 [아트워크](APP.md#artwork)와 뮤직비디오 그림을 이 컴퓨터에서 그립니다. 선택 사항이며 [audio.cpp 백엔드](AUDIOCPP.md)와 같은 방식입니다. 모델은 같은 라이브러리에 있고, 여러 버전을 나란히 둘 수 있으며, 직접 하지 않으면 업데이트되지 않습니다. 또한 [영상 클립](APP.md#video-clips-made-by-a-model)도 만듭니다.

## 모델 고르기

데스크톱 앱에서 **모델 파일**을 열고 용도로 **그림**을 고르세요. 이미지 모델 39종이 64가지 크기로 있으며, 검색, 기능, 라이선스, 크기, 인기, 공개일은 audio.cpp 모델과 똑같이 쓸 수 있습니다. 브라우저에서는 **아트워크 변경**에 같은 모델이 나옵니다. 터미널에서는 다음과 같습니다. 라이브러리에는 영상 모델 세 개도 있습니다: 용도를 **영상 생성**으로 선택합니다. **비주얼** › **영상**에도 표시됩니다.

~~~sh
acemusic picture --list
acemusic picture --install flux2-klein
acemusic picture --install fastwan-5b    # a video model
~~~

첫 모델을 받을 때 권장 엔진도 함께 설치됩니다. 모든 파일은 리비전이 고정되어 있고 SHA-256으로 검증합니다. 여러 모델이 함께 쓰는 텍스트 인코더와 디코더는 모델 폴더의 `sd.cpp/`에 한 번만 저장합니다. Hugging Face에서 약관에 동의해야 하는 모델은 공개 사본에서 받지만 원래 라이선스가 그대로 적용됩니다. 그림을 상업적으로 쓸 수 있는지는 각 카드에 표시됩니다.

<a id="update-or-roll-back"></a>

## 업데이트와 되돌리기

ACE Music은 이 모델들과 함께 시험한 엔진 버전 하나를 권장합니다. 다른 버전을 쓰려면 **설정 → 고급 · 추론 엔진 → sd.cpp 버전**에서 **새 버전 확인**을 누르거나 터미널에서 실행하세요.

~~~sh
acemusic picture --engines                       # installed and newest published versions
acemusic picture --engine master-1288-addada6    # install it if needed, then draw with it
~~~

새 버전은 GitHub의 공식 릴리스이며 GitHub가 공개한 SHA-256으로 검증합니다. `~/.local/share/acemusic/sdcpp/`에 다른 버전과 나란히 설치되고, 선택해야 사용됩니다. 되돌리려면 이전 버전을 선택하세요. 앱은 요청할 때만 새 버전을 찾습니다.

직접 빌드한 것도 쓸 수 있습니다. `sd-cli`와 라이브러리가 든 폴더를 이 위치에 두면 목록에 나옵니다. `ACEMUSIC_SD_CLI=/path/to/sd-cli`를 설정하면 목록 대신 그 프로그램만 씁니다.

## 내 모델 추가하기

sd.cpp로 그릴 수 있는 모델이면 추가할 수 있습니다. 가중치를 모델 폴더의 `sd.cpp/`에 넣고 옆에 레시피를 두세요.

~~~json
{"name": "My style", "like": "flux2-klein", "files": {"diffusion-model": "my-flux2.gguf"}}
~~~

`my-style.json`으로 저장하면 **아트워크 변경**과 `acemusic picture --list`에 `my-style`이 나옵니다. `like`에는 내 모델의 바탕이 된 라이브러리 모델을 적습니다. 스텝 수, 가이던스, 샘플러, 텍스트 인코더, 디코더는 그 모델의 것을 쓰므로 내 파일만 적으면 됩니다. 바탕 모델을 먼저 다운로드하세요. 레시피에 적은 항목은 물려받은 값보다 우선합니다.

라이브러리에 비슷한 모델이 없으면 모두 직접 적어야 합니다.

~~~json
{"name": "My style", "files": {"diffusion-model": "my-flux2.gguf", "llm": "Qwen3-4B-Q4_K_M.gguf", "vae": "flux2-vae.safetensors"}, "steps": 4, "cfg": 1}
~~~

`files`에는 sd.cpp가 각 부분을 부르는 이름을 씁니다. 파일 하나로 된 모델은 `model`, 그 밖에는 `diffusion-model`에 `llm`, `vae`, `clip_l`, `clip_g`, `t5xxl`, `tokenizer`, `llm_vision`을 더합니다. `like`가 없으면 `steps`와 `cfg`는 필수이며, 모델 페이지의 값을 적으세요. 선택 항목은 `license`, `side`(작은 그림용 모델은 512), 그리고 `options`(`sampling-method`, `scheduler`, `sigmas`, `flow-shift`, `guidance`, `extra-sample-args`, `linear-scale`, `attn-scale`)입니다. 쓸 수 없는 레시피는 같은 곳에 이유가 표시됩니다.

일부 GPU에서는 양자화된 가중치를 계산할 때 값이 넘쳐 온통 검거나 흰 그림이 나옵니다. ACE Music은 빈 그림을 발견하면 `linear-scale`과 `attn-scale`을 `"0.0078125"`로 두고 다시 그립니다. 색이 깨진다면 모델의 `options`에 두 항목을 적으세요.

## 카탈로그

`src/tools/sdcpp/families.json`에 모델 계열, 라이선스, 설정이 있습니다. 이 파일을 바꾸거나 더 새로운 엔진을 쓰려면 실행하세요.

~~~sh
python3 src/tools/sdcpp/write_catalog.py --engine master-1282-96eeca1
~~~

Hugging Face와 GitHub에서 크기, 체크섬, 좋아요 수, 날짜를 가져와 프로그램에 포함되는 카탈로그를 씁니다. 그다음 파일, 설정, 엔진 가운데 하나라도 바뀐 모델은 그림을 다시 그려 사람이 확인해야 합니다. 대신 영상 모델이 클립을 만듭니다.

~~~sh
python3 src/tools/sdcpp/check_models.py draw WORK --engine /path/to/sd-cli
python3 src/tools/sdcpp/check_models.py accept WORK --device "NVIDIA H100, Vulkan"
~~~

기록은 `checks.json`에 남습니다. 현재 파일, 설정, 엔진에 맞는 기록이 없는 모델이 있으면 테스트가 실패합니다. 설정은 엔진이 그 모델에 대해 적은 설명을 따르고, 기본값에 맡기지 마세요.
