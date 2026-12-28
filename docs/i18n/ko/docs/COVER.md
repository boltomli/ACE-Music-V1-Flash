<a id="make-a-cover"></a>

# 커버 만들기

[English](../../../COVER.md) · [简体中文](../../zh/docs/COVER.md) · [日本語](../../ja/docs/COVER.md) · 한국어

라이브러리의 곡을 **참고곡**으로 끌어다 놓고 원하는 편곡을 설명합니다. 명령줄에서는 `acemusic run "Jazz trio" --cover song.wav -o cover.flac`를 실행할 수도 있습니다. 곡을 따르는 방식은 실행 중인 모델에 따라 다릅니다.

- **ACE-Step 1.5와 XL**은 녹음의 5 Hz 음악 코드와 연속 오디오 특징을 함께 사용합니다. 호환되는 체크포인트로 만든 1.5 곡이면 서비스가 저장된 코드를 재사용합니다. SheetSage2를 설치할 필요가 없습니다. 길이는 초 단위로 올림하며 최소 10초, 최대 600초입니다. 더 짧게 지정하면 녹음의 앞부분을 사용합니다.
- **YuE2**는 곡의 ABC 악보를 사용하며, 필요하면 SheetSage2로 채보합니다. 멜로디만 사용하는 모드에서는 모델이 새 코드를 고릅니다. 악보의 코드 기호를 유지하려면 멜로디 + 코드를 선택합니다. 커버의 기본 길이는 초 단위로 올림하며 최대 360초입니다. `-1`을 입력하면 끝나는 지점을 모델이 정합니다.
- **Flash**는 편집 가능한 ABC 악보를 따릅니다. **ACE-Step 1.0**은 커버를 지원하지 않습니다.

## Flash에서 악보로 커버 만들기

커버는 곡의 멜로디와 코드를 유지하면서 스타일, 악기, 보컬, 가사 등 나머지를 모두 바꿉니다. 모델은 입력한 설명을 바탕으로 새 곡을 계획한 다음, 직접 악보를 쓰는 대신 제공된 악보를 따라 음악을 만듭니다. 악보의 템포, 조성, 박자는 곡의 계획에 반영됩니다. BPM을 입력하면 다른 템포로 부릅니다.

**웹 페이지에서**: 라이브러리의 **오디오 업로드**로 곡을 업로드하거나 직접 만든 곡을 선택한 다음, 곡을 열고 **커버 만들기**를 누릅니다. 업로드한 곡은 파일 태그에 제목, 가사, 설명(comment)이 있으면 해당 정보를 가져옵니다. 없으면 빈칸으로 남으며, 곡 화면에서 직접 입력할 수 있습니다. 처음에는 페이지에 SheetSage2 설치 방법(아래 참고)이 표시되고 폴더 경로를 입력하도록 안내합니다. **확인**을 누르면 SheetSage2를 한 번 실행해 정상 작동 여부를 확인합니다. 이후 SheetSage2가 곡을 악보로 변환합니다. 악보는 곡과 함께 보관되며, 악보 패널에서 열어 재생하고 편집할 수 있습니다. 이 모델이 악보와 함께 만든 곡은 원래 악보를 사용합니다. 그런 다음 라이브러리의 곡을 만들기 화면의 **참고곡**으로 끌어다 놓습니다(가사 입력란이 비어 있으면 해당 곡의 가사가 채워집니다). 설명을 입력하고 **생성**을 누르면 악보를 따르면서 원곡과 길이가 같은 커버가 만들어집니다. 채보는 곡마다 한 번만 합니다. 곡을 다시 끌어다 놓거나 다시 생성해도 같은 악보를 사용하며, 참고곡은 페이지를 다시 로드해도 그대로 남습니다. 다른 곳에서 가져온 악보는 **참고곡**의 **ABC 붙여넣기**로 붙여 넣거나 `.abc` 파일로 그곳에 끌어다 놓을 수 있습니다.

이하에서는 명령줄로 같은 작업을 수행하는 방법을 설명합니다.

**1. SheetSage2를 설치하고 곡을 악보로 변환합니다.** [SheetSage2](https://huggingface.co/m-a-p/SheetSage2)는 직접 다운로드하고 실행해야 하며, 이 저장소에는 포함되어 있지 않습니다. Hugging Face에 있는 SheetSage2 저장소와 [MERT-v2-FullSong](https://huggingface.co/m-a-p/MERT-v2-FullSong) 인코더에 접근할 수 있어야 합니다(합계 약 2.7 GB). Python 3.10 또는 3.11과 FFmpeg도 필요합니다. 가중치에는 비상업적 용도의 CC BY-NC 4.0 라이선스가 적용됩니다. 별도 폴더를 만들고 페이지에서 요구하는 구조로 배치합니다.

```sh
mkdir sheetsage2 && cd sheetsage2
hf download m-a-p/SheetSage2 --revision fc5537d158e6045d5f45b3410c831fce638ca4c1 --local-dir SheetSage2
hf download m-a-p/MERT-v2-FullSong --revision ef3b0e441d17b9f6ecd3b031d8d6d2d8f25fc683 --local-dir MERT-v2-FullSong
python3.11 -m venv .venv
.venv/bin/pip install torch==2.8.0 torchaudio==2.8.0 -r SheetSage2/requirements.txt
.venv/bin/python SheetSage2/infer.py song.mp3 --output cover-score
```

두 다운로드 모두 리비전을 지정합니다. SheetSage2는 `config.json`에 적힌 리비전(`base_model_revision`)을 기준으로 MERT-v2 코드와 가중치의 SHA-256을 검사하고, 다르면 "MERT-v2 parent integrity check failed"로 로드를 거부합니다. MERT-v2의 main 브랜치는 그 뒤 바뀌었습니다(2026-12-20에 `modeling_mert2.py` 변경). `acemusic sheetsage2 FOLDER`는 다른 리비전의 인코더를 알려 주고 다시 받는 명령을 보여 줍니다. 이 리비전은 `acemusic setup --sheetsage2`가 설치하는 것과 같습니다(`acemusic/data/addons.json`).

Windows에서는 같은 단계에 `py -3.11 -m venv .venv`, `.venv\Scripts\pip install ...`, `.venv\Scripts\python SheetSage2\infer.py ...`를 사용합니다.

서비스는 해당 환경에서 곡마다 별도 프로세스로 SheetSage2를 실행합니다(`acemusic/cover/sheetsage2_runner.py`). 따라서 SheetSage2의 의존성이 이 패키지의 의존성과 섞이지 않습니다. GPU에서는 음악 모델이 사용하는 메모리 외에 추가 메모리가 필요합니다. SheetSage2 자체 측정에 따르면 H100에서 최대 약 6 GB를 사용합니다.

NVIDIA에서는 SheetSage2 모델 카드의 안내에 따라 CUDA 인덱스에서 PyTorch를 설치합니다. Mac에서는 PyPI의 PyTorch를 사용할 수 있으며, `--device mps`로 GPU를 사용합니다. M5 Max에서 60초 길이의 곡을 처리할 때 로딩에 3~23초가 걸렸고, 로딩 후 처리 시간은 Metal에서 9~11초, CPU에서 23초였습니다. 두 경우 모두 같은 악보가 나왔습니다(Homebrew의 FFmpeg 7.0 사용).

위와 같은 전체 모드는 보컬 성부와 악기 성부에 코드명이 포함된 악보를 작성하며, 이는 모델이 학습한 악보 형식입니다. 이 모델이 만든 곡을 채보했을 때 보컬 31마디 중 30마디에서 원래 악보가 재현되었습니다. `--melody-only`는 코드를 제외하므로 반주를 더 자유롭게 만들 수 있습니다. 악보를 검토하면서 곡도 함께 듣습니다. 채보 오류는 커버에도 반영됩니다.

**2. 커버를 생성합니다**. `cover-score/score.abc`를 사용합니다.

```sh
acemusic run "Acoustic folk, fingerpicked guitar, soft female vocal" \
  --score cover-score/score.abc --duration 185 --lyrics-file lyrics.txt -o cover.flac
```

`acemusic run "…" --cover song.mp3`는 두 단계를 한 번에 수행합니다. 곡을 업로드한 다음 SheetSage2로 채보하고(`acemusic sheetsage2 FOLDER`로 미리 설정해야 합니다), 원곡과 길이가 같은 커버를 만듭니다.

`--duration`에는 원곡의 길이를 지정합니다. 이 방식으로 만든 커버를 다시 채보했을 때 31마디 중 30마디에서 보컬 음높이가 유지되었고, 코드는 모든 마디에서 유지되었습니다. 웹 페이지에서는 가져오거나 편집한 악보로도 커버를 만들 수 있습니다. **오디오 생성**을 누르면 입력 양식의 내용을 바탕으로 새 곡을 만듭니다. HTTP에서는 `POST /api/library/upload`가 요청 본문으로 오디오 파일을 받아 라이브러리에 추가합니다. `POST /api/sessions/{id}/score`는 곡의 악보를 반환하며, 악보가 없으면 SheetSage2로 채보합니다. 반환된 ABC는 `score` 필드에 넣어 다른 필드와 함께 `/api/sessions`로 보냅니다.

## 업로드한 곡 이어 만들기, 다시 렌더링하기

업로드한 곡에는 오디오만 있습니다. 선택 사항인 오디오 인코더는 이를 Flash가 쓰는 오디오 잠재 표현과 음악 토큰으로 바꿉니다. 그러면 **이 곡 편집**을 쓸 수 있습니다.

페이지에서 처음 편집할 때 다운로드(4.4 GB)를 안내하고, 끝나면 편집을 이어 갑니다. 데스크톱 앱의 설정 화면에서 **오디오 인코더**를 선택해도 됩니다. 명령줄에서는 다음과 같습니다.

```sh
acemusic setup --audio-encoder
acemusic upload song.mp3
acemusic edit SONG_ID --description "Folk, male vocal, acoustic guitar" --lyrics-file words.txt
acemusic encode SONG_ID
acemusic retake SONG_ID --at 30 -o continued.flac
acemusic rerender SONG_ID --hissyfilter 1 -o again.flac
```

페이지에서 업로드한 곡을 열고 **이 곡 편집**을 사용하세요. 첫 편집에서 인코딩됩니다. 먼저 설명을 입력해야 합니다. 설명이 없으면 새 버전을 만들 수 없습니다. 설명과 가사는 토큰화에도 도움이 됩니다. 인코딩 후에도 바꿀 수 있으며 새 버전은 현재 텍스트를 사용합니다.

- `retake`는 자른 지점까지의 녹음을 유지하고 나머지를 생성합니다. `rerender`는 음악 토큰을 유지하고 오디오 전체를 다시 만듭니다. 생성한 곡에도 쓸 수 있습니다.
- 토큰은 녹음의 추정치입니다. 다시 렌더링한 오디오는 선율, 화성, 타이밍을 따르지만 복제본이 아니며 목소리와 세부는 달라집니다. 템포와 조성은 측정하지 않으므로 플랜에 쓰지 않습니다.
- 최대 600초 길이의 곡을 인코딩할 수 있습니다. 생성 중인 곡이 있으면 끝날 때까지 기다립니다. GPU에 공간이 없으면 서비스가 모델을 내렸다가 이후 다시 불러옵니다.
- RTX 3090에서 모델을 불러온 상태로 60초 곡을 인코딩하는 데 10.4초가 걸렸습니다. 토큰화의 GPU 메모리 최댓값은 60초 잠재 표현에서 4.7 GiB, 224초에서 6.1 GiB였습니다.
- 인코더는 Apple 실리콘에서는 MLX로, 그 밖에서는 PyTorch로 실행됩니다. 60초 길이의 한 곡에서 프레임의 96.1%가 같은 토큰을 냈습니다. 16 GB M1 MacBook Air에서 61.4초 곡을 인코딩하는 데 86.0초가 걸렸습니다. 메모리가 24 GiB보다 작은 Mac은 인코딩 전에 모델을 내립니다.
- 토크나이저는 BF16 언어 모델을 사용하므로 `lm/`(3.9 GB)이 없으면 setup이 내려받습니다.

**Hissyfilter**도 같은 설치에 포함됩니다. 오디오 디코더 뒤에서 동작하는 선택적 필터이며 기본값은 꺼짐이고 모든 Flash 곡에 쓸 수 있습니다. DiT 설정 옆의 스위치나 0에서 1 사이의 강도를 지정하는 `--hissyfilter`를 사용하세요. PyTorch 또는 MLX 오디오 백엔드가 필요합니다. 설치 후 서비스를 다시 시작하세요.

가중치는 [MS2 잠재 인코더](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-MS2-Latent-Encoder), [LM 오디오 토크나이저](https://huggingface.co/HoppouAI/ACE-Music-v1-Flash-LM-Audio-Tokenizer), [Hissyfilter](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-hissyfilter)이며 ACE Music v1 Flash Community License를 따릅니다. 세 페이지 모두 연구, 학습, 개인 용도로만 사용할 수 있다고 안내합니다.
