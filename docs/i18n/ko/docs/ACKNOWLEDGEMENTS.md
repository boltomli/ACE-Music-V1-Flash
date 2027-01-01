<a id="acknowledgements-and-third-party-code"></a>

# 감사의 글 및 서드파티 코드

[English](../../../ACKNOWLEDGEMENTS.md) · [简体中文](../../zh/docs/ACKNOWLEDGEMENTS.md) · [日本語](../../ja/docs/ACKNOWLEDGEMENTS.md) · 한국어

<a id="acknowledgements"></a>

## 감사의 글

ACE Music V1 Flash는 여러 선행 작업을 바탕으로 만들어졌습니다. 다음 프로젝트를 만든 분들께 감사드립니다.

| 프로젝트 | 이 모델에서 활용한 부분 |
| --- | --- |
| [Towards Looped Models Done Right](https://arxiv.org/abs/2610.23036), [Part II](https://arxiv.org/abs/2610.06833) 및 [xLLM-Loop](https://github.com/ifm-ai/xllm-loop) | 루프형 트랜스포머: 진입 레이어, 매번 통과하기 전에 입력 쓰기 연산을 수행하며 두 번 이상 실행하는 공유 순환 블록(코어), 출구 레이어 |
| [Qwen3.5](https://huggingface.co/Qwen/Qwen3.5-2B-Base) | 루프 구조를 통합한 2B 언어 모델 아키텍처 |
| [DSpark](https://arxiv.org/abs/2607.05147) ([DeepSpec](https://github.com/deepseek-ai/DeepSpec)에 포함) | 여러 토큰을 한 번에 제안하는 드래프트 모델 |
| [YuE2](https://arxiv.org/abs/2609.33757) ([코드](https://github.com/multimodal-art-projection/YuE)) | ABC 표기법의 악보를 이용한 곡 구상, 음악 토크나이저 학습 방법, WildSongBench |
| [εar-VAE2](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE2) 및 [εar-VAE](https://github.com/Eps-Acoustic-Revolution-Lab/EAR_VAE) | DiT가 쓰고 오디오 디코더가 읽는 48 kHz 스테레오 잠재 표현: 초당 25프레임, 128채널 |
| [SheetSage2](https://arxiv.org/abs/2610.05336) 및 [MERT-v2](https://huggingface.co/m-a-p/MERT-v2-FullSong) | 커버곡이 따를 악보로 곡을 채보하는 기능. MERT-v2는 그 기반이 되는 음악 인코더 |
| [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) | 이 프로젝트의 출발점: DiT 앞에 언어 모델 기반의 곡 구상 모듈을 두고 로컬에서 실행하는 구조 |
| [flash-linear-attention](https://github.com/fla-org/flash-linear-attention) | PyTorch 백엔드의 게이트 델타 규칙 커널 |
| [MLX](https://github.com/ml-explore/mlx), [vLLM](https://github.com/vllm-project/vllm), [llama.cpp](https://github.com/ggml-org/llama.cpp) | 언어 모델을 실행하는 세 가지 런타임 |

<a id="third-party-code"></a>

## 서드파티 코드

C++ 백엔드는 [llama.cpp](https://github.com/ggml-org/llama.cpp)와 그 ggml 라이브러리(MIT)를 기반으로 하며, 빌드 시 고정된 리비전을 다운로드합니다. `src/cpp/src`의 일부는 [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp)를 수정해 사용합니다(MIT, `src/cpp/src/acestep.cpp.LICENSE` 참고). 웹 페이지는 [abcjs](https://github.com/paulrosen/abcjs)(MIT)로 악보를 표시합니다. 커버곡 제작에는 직접 설치한 [SheetSage2](https://huggingface.co/m-a-p/SheetSage2)(CC BY-NC 4.0)를 사용합니다. 아트워크는 [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp)(MIT)로 그리며, 이미지 모델을 설치할 때 고정된 릴리스를 다운로드합니다. 작사 모델은 고정된 llama.cpp 릴리스에서 실행되며, 작사 모델을 설치할 때 다운로드합니다. 온라인 언어 모델에는 Earendil Works의 [pi](https://github.com/earendil-works/pi)(MIT)로 연결하며, 설정에서 설치할 때 고정된 릴리스를 다운로드합니다. 편집 화면은 [Mediabunny](https://github.com/Vanilagy/mediabunny)(MPL-2.0, `src/web/vendor/mediabunny.LICENSE` 참고)로 미디어 파일을 읽습니다.

<a id="composer-examples"></a>

## 작곡 예시

**Flash** 모음에는 번호가 붙은 SongBench 예시 200개가 그대로 있습니다. 그 밖의 모음은 [ACE-Step 1.0](https://github.com/ace-step/ACE-Step/tree/74121a5d8a9af2fd651ba70869e78868442f6329/examples)(Apache 2.0)과 [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5/tree/6d467e4b5081ccb0abf1ec1bf4fdf9051a2d34b0/examples)([MIT 고지](../../../../src/web/step-examples.LICENSE))의 텍스트 입력을 사용합니다. 프롬프트와 가사를 추출하고, 출처 표시를 추가하고, 설명에서 스타일 태그를 추정했습니다. 언어 표시는 원본 메타데이터가 있으면 그것을 사용합니다. 카드를 사용하면 설명과 가사만 채워지며, 선택한 모델과 생성 설정은 바뀌지 않습니다.

로컬 평가용으로 [WildSongBench](https://huggingface.co/datasets/m-a-p/WildSongBench/tree/e361b85a8d7365d3079fa9647641a87ce3c8c5b5)를 가져올 수 있습니다. 로컬에 있는 `prompts.jsonl` 사본을 지정해 `python src/tools/import_prompt_examples.py --wsb PATH`를 실행하면, 다음 디버그 빌드에 이 프롬프트가 **YuE2 · WSB**로 포함됩니다. 이 로컬 파일은 Git에서 무시되며 릴리스 빌드에는 들어가지 않습니다.

<a id="model-logos"></a>

## 모델 로고

오프라인 모델 선택 화면은 Flash 앱 아이콘, 두 ACE-Step 릴리스에 함께 쓰는 [ACE-Step 프로젝트 로고](https://github.com/ace-step/ACE-Step-1.5/blob/main/assets/acestep_logo.png), [YuE2 프로젝트 마크](https://map-yue2.github.io/static/brand/yue-mark.svg)를 사용합니다. YuE2 SVG에는 원본의 저작자 표시와 라이선스가 들어 있습니다. ACE-Step 1.0 타일은 두 릴리스를 구분하기 위해 로고 색상을 반전했습니다.
