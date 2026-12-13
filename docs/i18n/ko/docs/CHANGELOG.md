<a id="changelog"></a>

# 변경 이력

[English](../../../CHANGELOG.md) · [简体中文](../../zh/docs/CHANGELOG.md) · [日本語](../../ja/docs/CHANGELOG.md) · 한국어

ACE Music V1 Flash의 주요 변경 사항을 정리합니다. 버전은 [유의적 버전](https://semver.org)을 따릅니다.

<a id="unreleased"></a>

## 0.1.2

- 설정에서 현재 백엔드, 하드웨어, 메모리 한도를 확인할 수 있습니다. 오디오 메모리와 vLLM 캐시를 조절하고 시작 인수가 덮어쓴 한도를 확인할 수 있습니다. 설정을 편집해도 drafter와 오디오 컴파일의 수동 설정이 유지됩니다.
- `acemusic profile --save report.json`으로 성능 보고서와 시작 설정을 함께 저장할 수 있습니다. PyTorch가 접두사 없이 GPU UUID를 반환해도 GPU 메모리 사용량을 기록합니다.
- 업로드한 곡에서 채보한 악보로 커버를 만들 수 있습니다. 다시 재생하거나 곡을 바꾸거나 정지할 때 재생 버튼이 현재 곡에 맞게 갱신됩니다. 재시작 후 대기열에 남은 무효 항목을 삭제할 수 있습니다.
- T4와 RTX 20 시리즈 등 Turing GPU에서 기본으로 FP16을 사용합니다. 설치된 Transformers 버전에 맞는 캐시 인수를 전달합니다.
- vLLM, nano-vLLM, Transformers에서 계획을 생성할 때 음악 토큰을 제외합니다. 오디오 미리 읽기에 실패하면 원래 오류를 표시하고 진행 중인 언어 모델 요청을 취소합니다.

## 0.1.1

- 데스크톱 업데이트와 CLI 업데이트 확인을 추가했습니다. Apple Silicon에서는 MLX 양자화 언어 모델을 다운로드합니다. 오디오 디코더를 GPU에 전송하기 전에 FP16으로 변환합니다.

## 0.1.0

- `acemusic` 프로그램: 명령줄, 백그라운드 서비스, 웹 페이지, 라이브러리 및 HTTP API를 제공합니다.
- macOS, Linux 및 Windows에서 한 줄 명령으로 설치할 수 있습니다(`install.sh`, `install.ps1`).
- 세 가지 백엔드를 지원합니다: Apple silicon용 MLX, NVIDIA 및 AMD GPU용 vLLM과 PyTorch, 그 외 기기에서 llama.cpp와 ggml을 사용하는 C++.
- 스트리밍 생성, ABC 표기법의 악보, 채보한 악보를 바탕으로 한 커버, 특정 지점부터 다시 생성, FLAC, MP3 및 WAV 내보내기를 지원합니다.
- 컴퓨터 성능을 측정하는 `acemusic profile` 명령과 `skills/acemusic`의 에이전트 스킬을 제공합니다.
