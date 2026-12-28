# Model packages and licenses

Setup lists 564 distinct packages across 176 families. Search for a package ID in **More models**. A task means the app has a generation recipe or a Studio tool for it. Hardware, access approval and dependencies still matter. Download-only packages have no generation form.

[audio.cpp b677fc9b7517](https://github.com/0xShug0/audio.cpp/blob/b677fc9b75177cc4cafb23a0912c0668f74039ee/LICENSE) uses Apache-2.0. This index adapts its [weight references and restrictions](https://github.com/0xShug0/audio.cpp/blob/b677fc9b75177cc4cafb23a0912c0668f74039ee/docs/model_licenses.md) (© 2026 ShugoAI LLC). Follow the original publisher's terms for the exact checkpoint, voices, dependencies and outputs. A conversion or a missing license grants no extra rights.

## ACE Music

- [Flash Community License](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)
- [YuE2](https://huggingface.co/m-a-p/YuE2-3B) and [YuE2 VAE](https://huggingface.co/m-a-p/YuE2-Vae) · CC-BY-NC-4.0
- [SheetSage2](https://huggingface.co/m-a-p/SheetSage2) and [MERT](https://huggingface.co/m-a-p/MERT-v2-FullSong) · CC-BY-NC-4.0
- [ACE-Step 1.0](https://huggingface.co/ACE-Music/ACE-Step-v1-3.5B) · Apache-2.0
- [ACE-Step 1.5](https://huggingface.co/ACE-Music/Ace-Step1.5) and optional [ScragVAE](https://huggingface.co/scragnog/Ace-Step-1.5-ScragVAE) · MIT

## audio.cpp

### ace_music

**ACE Music V1 Flash** · experimental

- [ACE Music v1 Flash Community License Agreement](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE) · additional conditions · [ACE-Music/ACE-Music-V1-Flash](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash)

| Package | Task | Download source |
| --- | --- | --- |
| `ace_music_v1_flash_f16` | Songs | [audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF) |
| `ace_music_v1_flash_q4_0` | Songs | [audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF) |
| `ace_music_v1_flash_q8_0` | Songs | [audio-cpp/ACE-Music-V1-Flash-GGUF](https://huggingface.co/audio-cpp/ACE-Music-V1-Flash-GGUF) |

### ace_step

**ACE-Step** · supported

- MIT · [ACE-Step/Ace-Step1.5](https://huggingface.co/ACE-Step/Ace-Step1.5)

| Package | Task | Download source |
| --- | --- | --- |
| `ace_step_base_bf16` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ace_step_base_q8_0` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ace_step_turbo_bf16` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ace_step_turbo_q8_0` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ace_step_xl_sft_bf16` | Songs | [CaptainArni/audio.cpp-gguf](https://huggingface.co/CaptainArni/audio.cpp-gguf) |
| `ace_step_xl_sft_q8dit` | Songs | [CaptainArni/audio.cpp-gguf](https://huggingface.co/CaptainArni/audio.cpp-gguf) |
| `ace_step_xl_turbo_bf16` | Songs | [CaptainArni/audio.cpp-gguf](https://huggingface.co/CaptainArni/audio.cpp-gguf) |
| `ace_step_xl_turbo_q8dit` | Songs | [CaptainArni/audio.cpp-gguf](https://huggingface.co/CaptainArni/audio.cpp-gguf) |

### apollo

**Apollo** · supported

- CC-BY-SA-4.0 · [JusperLee/Apollo](https://huggingface.co/JusperLee/Apollo)

| Package | Task | Download source |
| --- | --- | --- |
| `apollo_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### ast_audioset

**AST AudioSet** · supported

- BSD-3-Clause · [MIT/ast-finetuned-audioset-10-10-0.4593](https://huggingface.co/MIT/ast-finetuned-audioset-10-10-0.4593)

| Package | Task | Download source |
| --- | --- | --- |
| `ast_audioset_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### audio8_asr

**Audio8-ASR-0.1B** · community

- CC-BY-NC-4.0 · non-commercial restrictions · [Edge0/Audio8-ASR-0.1B](https://huggingface.co/Edge0/Audio8-ASR-0.1B)

| Package | Task | Download source |
| --- | --- | --- |
| `audio8_asr_0_1b_safetensors` | Download only | [Audio8/Audio8-ASR-0.1B](https://huggingface.co/Audio8/Audio8-ASR-0.1B) |

### audio8_tts

**Audio8 TTS** · community

- Apache-2.0 · [Edge0/Audio8-TTS-Preview-0.6b](https://huggingface.co/Edge0/Audio8-TTS-Preview-0.6b)

| Package | Task | Download source |
| --- | --- | --- |
| `audio8_tts_preview_0_6b_q8_0` | Speech | [js-byte/Audio8-TTS-Preview-0.6b-GGUF](https://huggingface.co/js-byte/Audio8-TTS-Preview-0.6b-GGUF) |
| `audio8_tts_realistic_0_6b_bf16` | Speech | [audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF](https://huggingface.co/audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF) |
| `audio8_tts_realistic_0_6b_q8_0` | Speech | [audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF](https://huggingface.co/audio-cpp/Audio8-TTS-Realistic-0.6b-GGUF) |

### audio_flamingo

**Audio Flamingo 3 / Next / Music Flamingo** · supported

- NVIDIA OneWay Noncommercial · non-commercial restrictions · [nvidia/audio-flamingo-3-hf](https://huggingface.co/nvidia/audio-flamingo-3-hf), [nvidia/audio-flamingo-next-hf](https://huggingface.co/nvidia/audio-flamingo-next-hf), [nvidia/music-flamingo-2601-hf](https://huggingface.co/nvidia/music-flamingo-2601-hf)

| Package | Task | Download source |
| --- | --- | --- |
| `audio_flamingo_3_bf16` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `audio_flamingo_3_q4_k` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `audio_flamingo_3_q8_0` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `audio_flamingo_next_bf16` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `audio_flamingo_next_q4_k` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `audio_flamingo_next_q8_0` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |
| `music_flamingo_2601_q8_0` | Download only | [audio-cpp/Audio-Flamingo-GGUF](https://huggingface.co/audio-cpp/Audio-Flamingo-GGUF) |

### audiosr

**AudioSR** · experimental

- Apache-2.0 · [haoheliu/audiosr_basic](https://huggingface.co/haoheliu/audiosr_basic)

| Package | Task | Download source |
| --- | --- | --- |
| `audiosr_basic_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### auk

**AuK** · experimental

- MIT · [tencent/AuK](https://huggingface.co/tencent/AuK)<br>[tencent/AuK-Flash](https://huggingface.co/tencent/AuK-Flash)

| Package | Task | Download source |
| --- | --- | --- |
| `auk_base_f16` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_base_f32` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_base_q8_0` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_flash_f16` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_flash_f32` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_flash_q8_0` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_qwen_bf16` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_qwen_q8_0` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |
| `auk_vae_f32` | Speech | [audio-cpp/AuK-Base-and-Flash-GGUF](https://huggingface.co/audio-cpp/AuK-Base-and-Flash-GGUF) |

### beat_this

**Beat This!** · supported

- MIT · [CPJKU/beat_this](https://github.com/CPJKU/beat_this#license)

| Package | Task | Download source |
| --- | --- | --- |
| `beat_this_final0` | Download only | [shiwano/beat-this-gguf](https://huggingface.co/shiwano/beat-this-gguf) |
| `beat_this_small0` | Download only | [shiwano/beat-this-gguf](https://huggingface.co/shiwano/beat-this-gguf) |

### breeze_tts

**BreezeTTS 2** · supported

- [BreezeBlue Research and Non-Commercial License](https://huggingface.co/BreezeBlue/Breeze-TTS-2/blob/main/LICENSE) · non-commercial restrictions · [BreezeBlue/Breeze-TTS-2](https://huggingface.co/BreezeBlue/Breeze-TTS-2)

| Package | Task | Download source |
| --- | --- | --- |
| `breeze_tts_2_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `breeze_tts_2_q4_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `breeze_tts_2_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### bs_roformer

**BS-RoFormer** · supported

- ep368 — **Unclear** · Not linked
- SW six-stem — **Unclear** · [BS-ROFO-SW-Fixed checkpoint mirror](https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed)

| Package | Task | Download source |
| --- | --- | --- |
| `bs_roformer_q8_0` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `bs_roformer_sw_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `bs_roformer_sw_q8_0` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### canary_asr

**Canary 180M Flash** · supported

- CC-BY-4.0 · [nvidia/canary-180m-flash](https://huggingface.co/nvidia/canary-180m-flash)

| Package | Task | Download source |
| --- | --- | --- |
| `canary_180m_flash_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `canary_180m_flash_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### ced

**CED Audio Tagging** · supported

- Apache-2.0 · [mispeech/ced-tiny](https://huggingface.co/mispeech/ced-tiny), [ced-mini](https://huggingface.co/mispeech/ced-mini), [ced-small](https://huggingface.co/mispeech/ced-small), [ced-base](https://huggingface.co/mispeech/ced-base)

| Package | Task | Download source |
| --- | --- | --- |
| `ced_base_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ced_mini_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ced_small_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `ced_tiny_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### chatterbox

**Chatterbox** · supported

- MIT · [ResembleAI/chatterbox](https://huggingface.co/ResembleAI/chatterbox)

| Package | Task | Download source |
| --- | --- | --- |
| `chatterbox_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `chatterbox_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `chatterbox_safetensors` | Speech | [ResembleAI/chatterbox](https://huggingface.co/ResembleAI/chatterbox) |

### chatterbox_turbo

**Chatterbox Turbo** · testing

- MIT · [ResembleAI/chatterbox-turbo](https://huggingface.co/ResembleAI/chatterbox-turbo)

| Package | Task | Download source |
| --- | --- | --- |
| `chatterbox_turbo_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `chatterbox_turbo_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### chotu_tts

**Chotu-TTS v0.3** · experimental

- Apache-2.0 · [KingNish/Chotu-TTS-v0.3](https://huggingface.co/KingNish/Chotu-TTS-v0.3/tree/1af3810a58e16ab40b0585a3601f8b1fe97d27fd)

| Package | Task | Download source |
| --- | --- | --- |
| `chotu_tts_v0_3_f32` | Speech | [estebanstifli/Chotu-TTS-v0.3-GGUF](https://huggingface.co/estebanstifli/Chotu-TTS-v0.3-GGUF) |

### citrinet_asr

**Citrinet ASR** · supported

- CC-BY-4.0 · [nvidia/stt_en_citrinet_256_ls](https://huggingface.co/nvidia/stt_en_citrinet_256_ls)

| Package | Task | Download source |
| --- | --- | --- |
| `citrinet_asr_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### cohere_asr

**Cohere Transcribe** · supported

- Apache-2.0 · [CohereLabs/cohere-transcribe-03-2026](https://huggingface.co/CohereLabs/cohere-transcribe-03-2026)

| Package | Task | Download source |
| --- | --- | --- |
| `cohere_transcribe_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cohere_transcribe_q4_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cohere_transcribe_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### cohere_asr2

**Cohere Transcribe 2.0** · supported

- Apache-2.0 · [CohereLabs/cohere-transcribe-2.0](https://huggingface.co/CohereLabs/cohere-transcribe-2.0), [Nano](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano)

| Package | Task | Download source |
| --- | --- | --- |
| `cohere_transcribe_2_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cohere_transcribe_2_nano_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cohere_transcribe_2_nano_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cohere_transcribe_2_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### confucius4_r2t2

**Confucius4-R2T2** · community

- [NetEase Youdao Model License](https://github.com/netease-youdao/Confucius4-R2T2/blob/master/MODEL_LICENSE) · additional conditions · [netease-youdao/Confucius4-R2T2](https://huggingface.co/netease-youdao/Confucius4-R2T2)

| Package | Task | Download source |
| --- | --- | --- |
| `confucius4_r2t2_0_6b_iq4_xs` | Download only | [Nairod785/Confucius4-R2T2-0.6B-GGUF](https://huggingface.co/Nairod785/Confucius4-R2T2-0.6B-GGUF) |
| `confucius4_r2t2_0_6b_q6_k` | Download only | [Nairod785/Confucius4-R2T2-0.6B-GGUF](https://huggingface.co/Nairod785/Confucius4-R2T2-0.6B-GGUF) |
| `confucius4_r2t2_f16` | Download only | [davidxifeng/Confucius4-R2T2-gguf](https://huggingface.co/davidxifeng/Confucius4-R2T2-gguf) |
| `confucius4_r2t2_q3_k_m` | Download only | [Nairod785/Confucius4-R2T2-1.7B-GGUF](https://huggingface.co/Nairod785/Confucius4-R2T2-1.7B-GGUF) |
| `confucius4_r2t2_q4_k_m` | Download only | [Nairod785/Confucius4-R2T2-1.7B-GGUF](https://huggingface.co/Nairod785/Confucius4-R2T2-1.7B-GGUF) |
| `confucius4_r2t2_q8_0` | Download only | [davidxifeng/Confucius4-R2T2-gguf](https://huggingface.co/davidxifeng/Confucius4-R2T2-gguf) |
| `confucius4_r2t2_safetensors` | Download only | [netease-youdao/Confucius4-R2T2](https://huggingface.co/netease-youdao/Confucius4-R2T2) |

### confucius4_tts

**Confucius4-TTS** · experimental

- Apache-2.0 · [netease-youdao/Confucius4-TTS](https://huggingface.co/netease-youdao/Confucius4-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `confucius4_tts_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### controlfoley

**ControlFoley** · experimental

- CC-BY-NC-4.0 · non-commercial restrictions · [YJX-Xiaomi/ControlFoley](https://huggingface.co/YJX-Xiaomi/ControlFoley)

| Package | Task | Download source |
| --- | --- | --- |
| `controlfoley_large_44k_f32` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `controlfoley_large_44k_q8_0` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### cosyvoice3

**CosyVoice3** · supported

- Apache-2.0 · [FunAudioLLM/Fun-CosyVoice3-0.5B-2512](https://huggingface.co/FunAudioLLM/Fun-CosyVoice3-0.5B-2512)

| Package | Task | Download source |
| --- | --- | --- |
| `cosyvoice3_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `cosyvoice3_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### crisperwhisper

**CrisperWhisper 2.0** · supported

- nyra health Non-Commercial Research License · non-commercial restrictions · [nyralabs/CrisperWhisper2.0_large](https://huggingface.co/nyralabs/CrisperWhisper2.0_large)

| Package | Task | Download source |
| --- | --- | --- |
| `crisperwhisper_2_large_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `crisperwhisper_2_large_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `crisperwhisper_2_large_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `thewhisper_large_v3_turbo_q8_0` | Download only | [amx-community/TheWhisper-large-v3-turbo-GGUF](https://huggingface.co/amx-community/TheWhisper-large-v3-turbo-GGUF) |
| `whisper_large_v3_turbo_q8_0` | Download only | [amx-community/whisper-large-v3-turbo-GGUF](https://huggingface.co/amx-community/whisper-large-v3-turbo-GGUF) |

### dbs

**DBS** · supported

- Apache-2.0 · [JusperLee/DBS-BSRNN-DnR](https://huggingface.co/JusperLee/DBS-BSRNN-DnR), [JusperLee/DBS-TIGER-DnR](https://huggingface.co/JusperLee/DBS-TIGER-DnR)

| Package | Task | Download source |
| --- | --- | --- |
| `dbs_bsrnn_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dbs_tiger_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### deformer

**DeFormer** · community

- CC-BY-NC-4.0 · non-commercial restrictions · [facebook/DeFormer](https://huggingface.co/facebook/DeFormer)

| Package | Task | Download source |
| --- | --- | --- |
| `deformer_m_bf16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `deformer_m_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `deformer_s_bf16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `deformer_s_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### dettato

**Dettato** · experimental

- Apache-2.0 · [kobimusic/dettato](https://huggingface.co/kobimusic/dettato)<br>[kobimusic/dettato-evidence](https://huggingface.co/kobimusic/dettato-evidence)<br>[kobimusic/dettato-grouper](https://huggingface.co/kobimusic/dettato-grouper)<br>[kobimusic/dettato-drums](https://huggingface.co/kobimusic/dettato-drums)

| Package | Task | Download source |
| --- | --- | --- |
| `dettato_f16` | MIDI | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### dialogue_sidon2

**DialogueSidon2** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [sarulab-speech/DialogueSidon2](https://huggingface.co/sarulab-speech/DialogueSidon2)

| Package | Task | Download source |
| --- | --- | --- |
| `dialogue_sidon2_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dialogue_sidon2_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### ditto

**DITTO** · supported

- Apache-2.0 (DITTO); non-commercial research (InsightFace weights) · non-commercial restrictions · [digital-avatar/ditto-talkinghead](https://huggingface.co/digital-avatar/ditto-talkinghead)<br>[InsightFace](https://github.com/deepinsight/insightface#license)

| Package | Task | Download source |
| --- | --- | --- |
| `ditto_f16` | Download only | [audio-cpp/DITTO-GGUF](https://huggingface.co/audio-cpp/DITTO-GGUF) |
| `ditto_q8_0` | Download only | [audio-cpp/DITTO-GGUF](https://huggingface.co/audio-cpp/DITTO-GGUF) |

### dots_tts

**DotTTS** · supported

- Apache-2.0 · [dots-studio/dots.tts-soar](https://huggingface.co/dots-studio/dots.tts-soar)<br>[dots-studio/dots.tts-mf](https://huggingface.co/dots-studio/dots.tts-mf)<br>[dots-studio/dots.tts.edit](https://huggingface.co/dots-studio/dots.tts.edit)

| Package | Task | Download source |
| --- | --- | --- |
| `dots_tts_edit_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dots_tts_edit_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dots_tts_mf_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dots_tts_mf_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dots_tts_soar_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `dots_tts_soar_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### dramabox

**DramaBox** · experimental

- [LTX-2 Community License](https://huggingface.co/ResembleAI/Dramabox/blob/main/LICENSE) · additional conditions · [ResembleAI/Dramabox](https://huggingface.co/ResembleAI/Dramabox)

| Package | Task | Download source |
| --- | --- | --- |
| `dramabox_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### echo_tts

**Echo-TTS** · experimental

- CC-BY-NC-SA-4.0 · non-commercial restrictions · [jordand/echo-tts-base](https://huggingface.co/jordand/echo-tts-base)<br>[jordand/fish-s1-dac-min](https://huggingface.co/jordand/fish-s1-dac-min)

| Package | Task | Download source |
| --- | --- | --- |
| `echo_tts_f16` | Download only | [dignome/Echo-TTS](https://huggingface.co/dignome/Echo-TTS) |
| `echo_tts_q8_0` | Download only | [dignome/Echo-TTS](https://huggingface.co/dignome/Echo-TTS) |

### edda_asr

**Edda ASR** · experimental

- Apache-2.0 · [danish-foundation-models/edda-v0.2-large](https://huggingface.co/danish-foundation-models/edda-v0.2-large)<br>[syvai/edda-v0.2-large-hurtig](https://huggingface.co/syvai/edda-v0.2-large-hurtig)

| Package | Task | Download source |
| --- | --- | --- |
| `edda_v0_2_large_hurtig_safetensors` | Download only | [syvai/edda-v0.2-large-hurtig](https://huggingface.co/syvai/edda-v0.2-large-hurtig) |
| `edda_v0_2_large_safetensors` | Download only | [danish-foundation-models/edda-v0.2-large](https://huggingface.co/danish-foundation-models/edda-v0.2-large) |

### f5_tts

**F5-TTS** · community

- CC-BY-NC-4.0 (F5-TTS); CC-BY-NC-SA-4.0 (Habibi-TTS) · non-commercial restrictions · [SWivid/F5-TTS](https://huggingface.co/SWivid/F5-TTS)<br>[SWivid/Habibi-TTS](https://huggingface.co/SWivid/Habibi-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `habibi_alg` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_egy` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_irq` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_mar` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_msa` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_sau` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_uae` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `habibi_unified` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |
| `vocos_mel_24khz` | Download only | [trklou/audio.cpp](https://huggingface.co/trklou/audio.cpp) |

### firered_audio

**FireRedAudio** · experimental

- Apache-2.0 · [FireRedTeam/FireRedAudio](https://huggingface.co/FireRedTeam/FireRedAudio)

| Package | Task | Download source |
| --- | --- | --- |
| `firered_audio_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `firered_audio_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### firered_vad

**FireRed VAD** · experimental

- Apache-2.0 · [FireRedTeam/FireRedVAD](https://huggingface.co/FireRedTeam/FireRedVAD)

| Package | Task | Download source |
| --- | --- | --- |
| `firered_stream_vad_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `firered_vad_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### fireredtts3

**FireRedTTS3** · experimental

- Apache-2.0 · [FireRedTeam/FireRedTTS3](https://huggingface.co/FireRedTeam/FireRedTTS3)

| Package | Task | Download source |
| --- | --- | --- |
| `fireredtts3_base_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `fireredtts3_base_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `fireredtts3_instruct_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `fireredtts3_instruct_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### fish_atd

**Fish Audio Realtime1-Mini ATD** · experimental

- [Fish Audio Community License v1.1](https://huggingface.co/fishaudio/realtime1-mini-thinker/blob/main/LICENSE) · additional conditions · [Realtime1-Mini ATD](https://huggingface.co/fishaudio/realtime1-mini-atd) ([GGUF](https://huggingface.co/Jmica/Fish-Realtime1-Mini-ATD-GGUF-audiocpp)), [Thinker](https://huggingface.co/fishaudio/realtime1-mini-thinker) ([GGUFs](https://huggingface.co/Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp))

| Package | Task | Download source |
| --- | --- | --- |
| `fish_atd_q8_0` | Download only | [Jmica/Fish-Realtime1-Mini-ATD-GGUF-audiocpp](https://huggingface.co/Jmica/Fish-Realtime1-Mini-ATD-GGUF-audiocpp) |

### fish_audio

**Fish Audio S2 Pro** · supported

- [Fish Audio Research License](https://huggingface.co/fishaudio/s2-pro/blob/main/LICENSE.md) · non-commercial restrictions · [fishaudio/s2-pro](https://huggingface.co/fishaudio/s2-pro)

| Package | Task | Download source |
| --- | --- | --- |
| `fish_audio_s2_pro_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `fish_audio_s2_pro_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### fish_drama3

**Fish Audio Drama 3** · experimental

- [Fish Audio Community License v1.0](https://huggingface.co/fishaudio/drama-3/blob/main/LICENSE) · additional conditions · [fishaudio/drama-3](https://huggingface.co/fishaudio/drama-3)

| Package | Task | Download source |
| --- | --- | --- |
| `fish_drama3_q2_experts_q8_backbone` | Speech | [Jmica/Drama-3-GGUF](https://huggingface.co/Jmica/Drama-3-GGUF) |
| `fish_drama3_q3_experts_q8_backbone` | Speech | [Jmica/Drama-3-GGUF](https://huggingface.co/Jmica/Drama-3-GGUF) |
| `fish_drama3_q4_backbone` | Speech | [Jmica/Drama-3-GGUF](https://huggingface.co/Jmica/Drama-3-GGUF) |
| `fish_drama3_q4_experts_q8_backbone` | Speech | [Jmica/Drama-3-GGUF](https://huggingface.co/Jmica/Drama-3-GGUF) |
| `fish_drama3_small_iq3_xxs` | Speech | [pentacoxian-dev/drama3-small-GGUF](https://huggingface.co/pentacoxian-dev/drama3-small-GGUF) |

### fish_realtime

**Fish Audio Realtime1-Mini Thinker** · experimental

- [Fish Audio Community License v1.1](https://huggingface.co/fishaudio/realtime1-mini-thinker/blob/main/LICENSE) · additional conditions · [Realtime1-Mini ATD](https://huggingface.co/fishaudio/realtime1-mini-atd) ([GGUF](https://huggingface.co/Jmica/Fish-Realtime1-Mini-ATD-GGUF-audiocpp)), [Thinker](https://huggingface.co/fishaudio/realtime1-mini-thinker) ([GGUFs](https://huggingface.co/Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp))

| Package | Task | Download source |
| --- | --- | --- |
| `fish_realtime_q3_experts_q8_backbone` | Download only | [Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp](https://huggingface.co/Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp) |
| `fish_realtime_q4_experts_q8_backbone` | Download only | [Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp](https://huggingface.co/Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp) |
| `fish_realtime_q8_0` | Download only | [Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp](https://huggingface.co/Jmica/Fish-Realtime1-Mini-Thinker-GGUF-audiocpp) |

### fluid_speech

**Fluid Speech Pro** · community

- CC-BY-4.0 · [FluidVoice-Labs/fluid-speech-pro](https://huggingface.co/FluidVoice-Labs/fluid-speech-pro/tree/46027a3bffc5817ce8f9b29add0a062610134a90)

| Package | Task | Download source |
| --- | --- | --- |
| `fluid_speech_pro_clean_q8_0` | Download only | [Etherll/Fluid-Speech-Pro-GGUF](https://huggingface.co/Etherll/Fluid-Speech-Pro-GGUF) |
| `fluid_speech_pro_f16` | Download only | [Etherll/Fluid-Speech-Pro-GGUF](https://huggingface.co/Etherll/Fluid-Speech-Pro-GGUF) |
| `fluid_speech_pro_q8_0` | Download only | [Etherll/Fluid-Speech-Pro-GGUF](https://huggingface.co/Etherll/Fluid-Speech-Pro-GGUF) |

### fun_asr_nano

**Fun-ASR-Nano** · wip

- Apache-2.0 · [FunAudioLLM/Fun-ASR-Nano-2512](https://huggingface.co/FunAudioLLM/Fun-ASR-Nano-2512)

| Package | Task | Download source |
| --- | --- | --- |
| `fun_asr_nano_2512_f16` | Download only | [FunAudioLLM/Fun-ASR-Nano-2512-GGUF](https://huggingface.co/FunAudioLLM/Fun-ASR-Nano-2512-GGUF) |
| `fun_asr_nano_2512_q8_0` | Download only | [FunAudioLLM/Fun-ASR-Nano-2512-GGUF](https://huggingface.co/FunAudioLLM/Fun-ASR-Nano-2512-GGUF) |
| `fun_asr_nano_2512_safetensors` | Download only | [FunAudioLLM/Fun-ASR-Nano-2512-hf](https://huggingface.co/FunAudioLLM/Fun-ASR-Nano-2512-hf) |

### gigaam_asr

**GigaAM ASR** · supported

- MIT · [ai-sage/GigaAM-v3](https://huggingface.co/ai-sage/GigaAM-v3), [ai-sage/GigaAM-Multilingual](https://huggingface.co/ai-sage/GigaAM-Multilingual), [ai-sage/GigaAM-v4](https://huggingface.co/ai-sage/GigaAM-v4), [ai-sage/GigaAM-Multilingual-v2](https://huggingface.co/ai-sage/GigaAM-Multilingual-v2)

| Package | Task | Download source |
| --- | --- | --- |
| `gigaam_multilingual_ctc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_multilingual_ctc_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_multilingual_large_ctc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_multilingual_large_ctc_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_multilingual_v2_rnnt_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_multilingual_v2_rnnt_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_v3_ctc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_v3_e2e_ctc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_v3_e2e_rnnt_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gigaam_v3_rnnt_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### gigaam_vad

**GigaAM VAD** · experimental

- MIT · [ai-sage/GigaAM-v4](https://huggingface.co/ai-sage/GigaAM-v4) (`vad.safetensors`), the same file in [ai-sage/GigaAM-Multilingual-v2](https://huggingface.co/ai-sage/GigaAM-Multilingual-v2)

| Package | Task | Download source |
| --- | --- | --- |
| `gigaam_vad_f32` | Download only | [amx-community/GigaAM-v4-GGUF](https://huggingface.co/amx-community/GigaAM-v4-GGUF) |

### gigaedge_tts

**GigaEdge TTS** · community

- MIT (voice models, text data, code); first BERT layer from ai-forever/ruBert-base: Apache-2.0; stress and homograph models from RUAccent and Silero Stress: MIT; english.dict from CMUdict: BSD-style · [ai-sage/GigaEdge-Models](https://huggingface.co/ai-sage/GigaEdge-Models/tree/main/tts) (`tts/model`)

| Package | Task | Download source |
| --- | --- | --- |
| `gigaedge_tts_f16` | Speech | [amx-community/GigaEdge-TTS-GGUF](https://huggingface.co/amx-community/GigaEdge-TTS-GGUF) |
| `gigaedge_tts_f32` | Speech | [amx-community/GigaEdge-TTS-GGUF](https://huggingface.co/amx-community/GigaEdge-TTS-GGUF) |

### glm_tts

**GLM-TTS** · community

- MIT · [zai-org/GLM-TTS](https://huggingface.co/zai-org/GLM-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `glm_tts_q8_0` | Download only | [mirek190/audio.cpp](https://huggingface.co/mirek190/audio.cpp) |

### gradium_phonon

**Gradium Phonon** · experimental

- 31M EN — Apache-2.0 · [gradium/phonon-31m-en](https://huggingface.co/gradium/phonon-31m-en)<br>[gradium/phonon-31m-en-audiocpp](https://huggingface.co/gradium/phonon-31m-en-audiocpp)
- 40M languages / Multilingual — CC-BY-NC-4.0 · non-commercial restrictions · [gradium/phonon-40m-fr](https://huggingface.co/gradium/phonon-40m-fr)<br>[gradium/phonon-40m-multilingual](https://huggingface.co/gradium/phonon-40m-multilingual)<br>[gradium/phonon-40m-ar](https://huggingface.co/gradium/phonon-40m-ar)<br>[gradium/phonon-40m-nl](https://huggingface.co/gradium/phonon-40m-nl)<br>[gradium/phonon-40m-fi](https://huggingface.co/gradium/phonon-40m-fi)<br>[gradium/phonon-40m-hi](https://huggingface.co/gradium/phonon-40m-hi)<br>[gradium/phonon-40m-it](https://huggingface.co/gradium/phonon-40m-it)<br>[gradium/phonon-40m-ja](https://huggingface.co/gradium/phonon-40m-ja)<br>[gradium/phonon-40m-ko](https://huggingface.co/gradium/phonon-40m-ko)<br>[gradium/phonon-40m-no](https://huggingface.co/gradium/phonon-40m-no)<br>[gradium/phonon-40m-pl](https://huggingface.co/gradium/phonon-40m-pl)<br>[gradium/phonon-40m-sv](https://huggingface.co/gradium/phonon-40m-sv)

| Package | Task | Download source |
| --- | --- | --- |
| `gradium_phonon_31m_en_q8_0` | Speech | [gradium/phonon-31m-en-audiocpp](https://huggingface.co/gradium/phonon-31m-en-audiocpp) |
| `gradium_phonon_31m_en_safetensors` | Speech | [gradium/phonon-31m-en](https://huggingface.co/gradium/phonon-31m-en) |
| `gradium_phonon_40m_ar_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_fi_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_fr_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_hi_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_it_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_ja_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_ko_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_multilingual_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_nl_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_no_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_pl_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `gradium_phonon_40m_sv_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### granite5asr

**Granite Speech 5.0 470M TurboCTC** · supported

- Apache-2.0 · [ibm-granite/granite-speech-5.0-470m-turboctc](https://huggingface.co/ibm-granite/granite-speech-5.0-470m-turboctc)

| Package | Task | Download source |
| --- | --- | --- |
| `granite5asr_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `granite5asr_safetensors` | Download only | [ibm-granite/granite-speech-5.0-470m-turboctc](https://huggingface.co/ibm-granite/granite-speech-5.0-470m-turboctc) |

### granite_speech5

**Granite Speech 5.0 2B** · community

- Apache-2.0 · [ibm-granite/granite-speech-5.0-2b](https://huggingface.co/ibm-granite/granite-speech-5.0-2b)

| Package | Task | Download source |
| --- | --- | --- |
| `granite_speech5_2b_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `granite_speech5_2b_safetensors` | Download only | [ibm-granite/granite-speech-5.0-2b](https://huggingface.co/ibm-granite/granite-speech-5.0-2b) |

### haas_asr

**Haas-ja-v1.0** · community

- Apache-2.0 · [third-intelligence/Haas-ja-v1.0](https://huggingface.co/third-intelligence/Haas-ja-v1.0/tree/660728d39019e5e065046154beca44ac9a66a540)

| Package | Task | Download source |
| --- | --- | --- |
| `haas_ja_v1_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `haas_ja_v1_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### haru

**Haru** · experimental

- Apache-2.0; MIT for Microsoft VibeVoice codec weights · [higurashi-ai/Haru-4B](https://huggingface.co/higurashi-ai/Haru-4B)<br>[higurashi-ai/Haru-122B-A10B-Preview-GGUF](https://huggingface.co/higurashi-ai/Haru-122B-A10B-Preview-GGUF)

| Package | Task | Download source |
| --- | --- | --- |
| `haru_122b_iq2_s` | Download only | [Jmica/Haru-GGUF-audiocpp](https://huggingface.co/Jmica/Haru-GGUF-audiocpp) |
| `haru_4b_q8_0` | Download only | [Jmica/Haru-GGUF-audiocpp](https://huggingface.co/Jmica/Haru-GGUF-audiocpp) |

### heartmula

**HeartMuLa** · supported

- Apache-2.0 · [HeartMuLa/HeartMuLa-oss-3B](https://huggingface.co/HeartMuLa/HeartMuLa-oss-3B)<br>[HeartMuLa/HeartCodec-oss-20260123](https://huggingface.co/HeartMuLa/HeartCodec-oss-20260123)

| Package | Task | Download source |
| --- | --- | --- |
| `heartmula_f16` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `heartmula_q8_0` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### higgs_audio_stt

**Higgs Audio v3 STT** · supported

- Apache-2.0 · [bosonai/higgs-audio-v3-stt](https://huggingface.co/bosonai/higgs-audio-v3-stt)

| Package | Task | Download source |
| --- | --- | --- |
| `higgs_audio_stt_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `higgs_audio_stt_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### higgs_audio_tts

**Higgs Audio v3 TTS** · supported

- [Boson Higgs TTS 3 Research and Non-Commercial License](https://huggingface.co/bosonai/higgs-tts-3-4b/blob/main/LICENSE) · non-commercial restrictions · [bosonai/higgs-tts-3-4b](https://huggingface.co/bosonai/higgs-tts-3-4b)

| Package | Task | Download source |
| --- | --- | --- |
| `higgs_audio_tts_4b_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `higgs_audio_tts_4b_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### htdemucs

**HTDemucs** · supported

- MIT · [facebookresearch/demucs](https://github.com/facebookresearch/demucs)

| Package | Task | Download source |
| --- | --- | --- |
| `htdemucs_f16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `htdemucs_q8_0` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### htdemucs_6stems

**HTDemucs 6-stem** · supported

- MIT · [facebookresearch/demucs `5c90dfd2`](https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/5c90dfd2-34c22ccb.th)

| Package | Task | Download source |
| --- | --- | --- |
| `htdemucs_6stems_f16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `htdemucs_6stems_q8_0` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### hviske_asr

**Hviske ASR** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [syvai/hviske-v5.3](https://huggingface.co/syvai/hviske-v5.3)

| Package | Task | Download source |
| --- | --- | --- |
| `hviske_asr_q8_0` | Download only | [mirek190/audio.cpp](https://huggingface.co/mirek190/audio.cpp) |
| `hviske_asr_safetensors` | Download only | [syvai/hviske-v5.3](https://huggingface.co/syvai/hviske-v5.3) |

### hviske_asr_v6

**Hviske v6** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [syvai/hviske-v6](https://huggingface.co/syvai/hviske-v6)

| Package | Task | Download source |
| --- | --- | --- |
| `hviske_asr_v6_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `hviske_asr_v6_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### index_echo

**Index-Echo-S2TT** · experimental

- Apache-2.0 · [IndexTeam/Index-Echo-S2TT-2B](https://huggingface.co/IndexTeam/Index-Echo-S2TT-2B)<br>[IndexTeam/Index-Echo-S2TT-9B](https://huggingface.co/IndexTeam/Index-Echo-S2TT-9B)

| Package | Task | Download source |
| --- | --- | --- |
| `index_echo_s2tt_2b_orig` | Download only | [audio-cpp/Index-Echo-S2TT-GGUF](https://huggingface.co/audio-cpp/Index-Echo-S2TT-GGUF) |
| `index_echo_s2tt_2b_q4_k` | Download only | [audio-cpp/Index-Echo-S2TT-GGUF](https://huggingface.co/audio-cpp/Index-Echo-S2TT-GGUF) |
| `index_echo_s2tt_2b_q8_0` | Download only | [audio-cpp/Index-Echo-S2TT-GGUF](https://huggingface.co/audio-cpp/Index-Echo-S2TT-GGUF) |
| `index_echo_s2tt_9b_orig` | Download only | [audio-cpp/Index-Echo-S2TT-GGUF](https://huggingface.co/audio-cpp/Index-Echo-S2TT-GGUF) |
| `index_echo_s2tt_9b_q8_0` | Download only | [audio-cpp/Index-Echo-S2TT-GGUF](https://huggingface.co/audio-cpp/Index-Echo-S2TT-GGUF) |

### index_tts2

**IndexTTS2** · supported

- [bilibili Model Use License](https://huggingface.co/IndexTeam/IndexTTS-2.5/blob/main/LICENSE) · additional conditions · [IndexTeam/IndexTTS-2](https://huggingface.co/IndexTeam/IndexTTS-2)<br>[IndexTeam/IndexTTS-2.5](https://huggingface.co/IndexTeam/IndexTTS-2.5)

| Package | Task | Download source |
| --- | --- | --- |
| `index_tts2_5_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_5_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_5_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `index_tts2_safetensors` | Download only | [mlx-community/index-tts2-mlx](https://huggingface.co/mlx-community/index-tts2-mlx) |

### inflect_v2

**Inflect Micro v2** · community

- Apache-2.0 · [owensong/Inflect-Micro-v2](https://huggingface.co/owensong/Inflect-Micro-v2)<br>[owensong/Inflect-Nano-v2](https://huggingface.co/owensong/Inflect-Nano-v2)

| Package | Task | Download source |
| --- | --- | --- |
| `inflect_micro_v2_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### irodori_tts

**Irodori-TTS** · supported

- MIT · [Aratako/Irodori-TTS-500M-v3](https://huggingface.co/Aratako/Irodori-TTS-500M-v3)<br>[Aratako/Irodori-TTS-600M-v3-VoiceDesign](https://huggingface.co/Aratako/Irodori-TTS-600M-v3-VoiceDesign)<br>[Aratako/Irodori-TTS-v4.1-Small](https://huggingface.co/Aratako/Irodori-TTS-v4.1-Small)

| Package | Task | Download source |
| --- | --- | --- |
| `irodori_tts_500m_v3_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_500m_v3_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_600m_v3_voicedesign_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_600m_v3_voicedesign_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v4_1_anime_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v4_1_small_mf_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v4_1_small_mf_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v4_small_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v4_small_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### irodori_tts_v5

**Irodori-TTS v5** · experimental

- MIT · [Aratako/Irodori-TTS-v5-Small](https://huggingface.co/Aratako/Irodori-TTS-v5-Small)<br>[Aratako/Irodori-TTS-v5-Small-MF](https://huggingface.co/Aratako/Irodori-TTS-v5-Small-MF)

| Package | Task | Download source |
| --- | --- | --- |
| `irodori_tts_v5_small_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v5_small_mf_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v5_small_mf_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `irodori_tts_v5_small_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### kale_tts

**kale-tts-1** · community

- Apache-2.0 · [KaleComputer/kale-tts-1-nano](https://huggingface.co/KaleComputer/kale-tts-1-nano)<br>[KaleComputer/kale-tts-1-tiny](https://huggingface.co/KaleComputer/kale-tts-1-tiny)

| Package | Task | Download source |
| --- | --- | --- |
| `kale_tts_1_nano_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kale_tts_1_tiny_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### kitten_tts

**KittenTTS** · community

- Apache-2.0 · [KittenML/kitten-tts-mini-0.8](https://huggingface.co/KittenML/kitten-tts-mini-0.8)<br>[KittenML/kitten-tts-2-mini](https://huggingface.co/KittenML/kitten-tts-2-mini)

| Package | Task | Download source |
| --- | --- | --- |
| `kitten_tts_2_mini_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kitten_tts_mini_0_8_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### kitten_tts2

**Kitten TTS 2** · experimental

- [Stellon Labs Community License](https://huggingface.co/KittenML/kitten-tts-2/blob/main/LICENSE.md) · additional conditions · [KittenML/kitten-tts-2](https://huggingface.co/KittenML/kitten-tts-2)

| Package | Task | Download source |
| --- | --- | --- |
| `kitten_tts2_20261021_q4_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kitten_tts2_20261021_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kitten_tts2_bf16` | Speech | [dignome/kitten_tts2](https://huggingface.co/dignome/kitten_tts2) |
| `kitten_tts2_q4` | Speech | [dignome/kitten_tts2](https://huggingface.co/dignome/kitten_tts2) |
| `kitten_tts2_q8_v2` | Speech | [dignome/kitten_tts2](https://huggingface.co/dignome/kitten_tts2) |

### kokoro_tts

**Kokoro 82M** · community

- Apache-2.0 · [hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M)
- The speech runtime uses [eSpeak NG](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) via [espeakng-loader](https://pypi.org/project/espeakng-loader/).

| Package | Task | Download source |
| --- | --- | --- |
| `kokoro_82m_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kokoro_82m_generator_rk3588` | Download only | [wOvANAI/rknn-tts-engines](https://huggingface.co/wOvANAI/rknn-tts-engines) |
| `kokoro_82m_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### kroko_asr

**Kroko Community ASR** · community

- CC-BY-SA · [Banafo/Kroko-ASR](https://huggingface.co/Banafo/Kroko-ASR)

| Package | Task | Download source |
| --- | --- | --- |
| `kroko_asr_community_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### kugelaudio

**KugelAudio-0-Open** · experimental

- MIT · [kugelaudio/kugelaudio-0-open](https://huggingface.co/kugelaudio/kugelaudio-0-open)

| Package | Task | Download source |
| --- | --- | --- |
| `kugelaudio_0_open_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kugelaudio_0_open_q4_k` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `kugelaudio_0_open_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### latentsync

**LatentSync 1.6** · experimental

- **Check conflicting terms** · [ByteDance/LatentSync-1.6](https://huggingface.co/ByteDance/LatentSync-1.6)<br>[InsightFace buffalo_l](https://github.com/deepinsight/insightface#license)
- The model card says OpenRAIL++. Check the separate InsightFace weight restrictions.

| Package | Task | Download source |
| --- | --- | --- |
| `latentsync_1_6_f16` | Download only | [audio-cpp/LatentSync-1.6-GGUF](https://huggingface.co/audio-cpp/LatentSync-1.6-GGUF) |
| `latentsync_1_6_f32_f16` | Download only | [audio-cpp/LatentSync-1.6-GGUF](https://huggingface.co/audio-cpp/LatentSync-1.6-GGUF) |
| `latentsync_1_6_q8_0_f16` | Download only | [audio-cpp/LatentSync-1.6-GGUF](https://huggingface.co/audio-cpp/LatentSync-1.6-GGUF) |

### lfm2_audio

**LFM2.5-Audio** · experimental

- [LFM Open License v1.0](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B/blob/main/LICENSE) · additional conditions · [LiquidAI/LFM2.5-Audio-1.5B](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B)<br>[LiquidAI/LFM2.5-Audio-1.5B-JP](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-JP)

| Package | Task | Download source |
| --- | --- | --- |
| `lfm2_audio_1_5b_f16` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-GGUF) |
| `lfm2_audio_1_5b_jp_f16` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF) |
| `lfm2_audio_1_5b_jp_f32` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF) |
| `lfm2_audio_1_5b_jp_q4_0` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF) |
| `lfm2_audio_1_5b_jp_q8_0` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-JP-GGUF) |
| `lfm2_audio_1_5b_q4_0` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-GGUF) |
| `lfm2_audio_1_5b_q8_0` | Download only | [LiquidAI/LFM2.5-Audio-1.5B-GGUF](https://huggingface.co/LiquidAI/LFM2.5-Audio-1.5B-GGUF) |

### lfm3_audio

**LFM3-Audio** · experimental

- [LFM Open License v1.0](https://huggingface.co/LiquidAI/LFM3-Audio-2B/blob/main/LICENSE) · additional conditions · [LiquidAI/LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B)<br>[LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF)

| Package | Task | Download source |
| --- | --- | --- |
| `lfm3_audio_2b_bf16` | Download only | [LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) |
| `lfm3_audio_2b_f16` | Download only | [LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) |
| `lfm3_audio_2b_q4_0` | Download only | [LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) |
| `lfm3_audio_2b_q4_k_m` | Download only | [LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) |
| `lfm3_audio_2b_q8_0` | Download only | [LiquidAI/LFM3-Audio-2B-GGUF](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) |

### lfm_d1_omni

**d1-Omni-2B** · supported

- [LFM Open License v1.0](https://huggingface.co/LiquidAI/d1-Omni-2B/blob/main/LICENSE) · additional conditions · [LiquidAI/d1-Omni-2B](https://huggingface.co/LiquidAI/d1-Omni-2B)<br>[Published GGUFs](https://huggingface.co/LiquidAI/d1-Omni-2B-GGUF)

| Package | Task | Download source |
| --- | --- | --- |
| `lfm_d1_omni_2b_bf16` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |
| `lfm_d1_omni_2b_f16` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |
| `lfm_d1_omni_2b_q8_0` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |

### libra_tts

**Libra-TTS** · experimental

- Apache-2.0 · [Ekam/Libra-TTS](https://huggingface.co/Ekam/Libra-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `libra_tts_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `libra_tts_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `libra_tts_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### liveavatar

**LiveAvatar** · experimental

- Apache-2.0 · [Quark-Vision/Live-Avatar](https://huggingface.co/Quark-Vision/Live-Avatar)<br>[Wan-AI/Wan2.2-S2V-14B](https://huggingface.co/Wan-AI/Wan2.2-S2V-14B)

| Package | Task | Download source |
| --- | --- | --- |
| `liveavatar_nvfp4_lora` | Download only | [audio-cpp/LiveAvatar-GGUF](https://huggingface.co/audio-cpp/LiveAvatar-GGUF) |

### longcat_audiodit2

**LongCat-AudioDiT2 NAR 3.5B DMDR** · experimental

- MIT; Apache-2.0 for UMT5 · [meituan-longcat/LongCat-AudioDiT2-NAR-3.5B](https://huggingface.co/meituan-longcat/LongCat-AudioDiT2-NAR-3.5B)

| Package | Task | Download source |
| --- | --- | --- |
| `longcat_audiodit2_nar_3_5b_dmdr_f16` | Download only | [audio-cpp/LongCat-AudioDiT2-GGUF](https://huggingface.co/audio-cpp/LongCat-AudioDiT2-GGUF) |
| `longcat_audiodit2_nar_3_5b_dmdr_q8_0` | Download only | [audio-cpp/LongCat-AudioDiT2-GGUF](https://huggingface.co/audio-cpp/LongCat-AudioDiT2-GGUF) |

### m5_tts

**M5-TTS** · experimental

- Apache-2.0 · [M5-TTS-50M-VoiceClone](https://huggingface.co/ASLP-lab/M5-TTS-50M-VoiceClone), [CustomVoice](https://huggingface.co/ASLP-lab/M5-TTS-50M-CustomVoice), [audio tokenizer](https://huggingface.co/ASLP-lab/M5-TTS-Audio-Tokenizer)

| Package | Task | Download source |
| --- | --- | --- |
| `m5_tts_50m_customvoice_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `m5_tts_50m_customvoice_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `m5_tts_50m_voiceclone_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `m5_tts_50m_voiceclone_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### magenta_realtime_2

**Magenta RealTime 2** · experimental

- CC-BY-4.0 · [google/magenta-realtime-2](https://huggingface.co/google/magenta-realtime-2)

| Package | Task | Download source |
| --- | --- | --- |
| `magenta_realtime_2_base_f16` | Songs | [audio-cpp/Magenta-RealTime-2-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-2-GGUF) |
| `magenta_realtime_2_base_q8_0` | Songs | [audio-cpp/Magenta-RealTime-2-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-2-GGUF) |
| `magenta_realtime_2_small_f16` | Songs | [audio-cpp/Magenta-RealTime-2-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-2-GGUF) |
| `magenta_realtime_2_small_q8_0` | Songs | [audio-cpp/Magenta-RealTime-2-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-2-GGUF) |

### magenta_realtime_3

**Magenta RealTime 3** · supported

- CC-BY-4.0 · [google/magenta-realtime-3](https://huggingface.co/google/magenta-realtime-3)

| Package | Task | Download source |
| --- | --- | --- |
| `magenta_realtime_3_base_f16` | Songs | [audio-cpp/Magenta-RealTime-3-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-3-GGUF) |
| `magenta_realtime_3_base_q8_0` | Songs | [audio-cpp/Magenta-RealTime-3-GGUF](https://huggingface.co/audio-cpp/Magenta-RealTime-3-GGUF) |

### magpie_tts

**MagpieTTS Multilingual 357M** · supported

- [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/) · [nvidia/magpie_tts_multilingual_357m](https://huggingface.co/nvidia/magpie_tts_multilingual_357m)

| Package | Task | Download source |
| --- | --- | --- |
| `magpie_tts_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `magpie_tts_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### maya1

**Maya1** · supported

- Apache-2.0 (Maya1); MIT (SNAC) · [maya-research/maya1](https://huggingface.co/maya-research/maya1)<br>[hubertsiuzdak/snac_24khz](https://huggingface.co/hubertsiuzdak/snac_24khz)

| Package | Task | Download source |
| --- | --- | --- |
| `maya1_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `maya1_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### meanvc2

**MeanVC2** · supported

- Apache-2.0 · [ASLP-lab/MeanVC2](https://huggingface.co/ASLP-lab/MeanVC2)

| Package | Task | Download source |
| --- | --- | --- |
| `meanvc2_120ms_40ms_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `meanvc2_120ms_40ms_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### mel_band_roformer

**Mel-Band RoFormer** · supported

- MIT · [mlx-community/mel-roformer-mlx](https://huggingface.co/mlx-community/mel-roformer-mlx)

| Package | Task | Download source |
| --- | --- | --- |
| `mel_band_roformer_f16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mel_band_roformer_q8_0` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mel_band_roformer_safetensors` | Stems | [mlx-community/mel-roformer-mlx](https://huggingface.co/mlx-community/mel-roformer-mlx) |

### micro_wake_word

**microWakeWord** · experimental

- Apache-2.0 · [ESPHome Okay Nabu](https://github.com/esphome/micro-wake-word-models/blob/main/models/v2/okay_nabu.json)

| Package | Task | Download source |
| --- | --- | --- |
| `micro_wake_word_okay_nabu_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### midashenglm_gen

**MiDashengLM-Gen** · experimental

- Apache-2.0 · [mispeech/midashenglm-gen](https://huggingface.co/mispeech/midashenglm-gen)

| Package | Task | Download source |
| --- | --- | --- |
| `midashenglm_gen_f32` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `midashenglm_gen_q8_0` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### ming3_audio

**Ming 3.0 Audio Tiny** · experimental

- MIT · [inclusionAI/Ming-3.0-audio-tiny](https://huggingface.co/inclusionAI/Ming-3.0-audio-tiny)

| Package | Task | Download source |
| --- | --- | --- |
| `ming3_audio_tiny_bf16` | Speech | [audio-cpp/Ming-3.0-Audio-Tiny-GGUF](https://huggingface.co/audio-cpp/Ming-3.0-Audio-Tiny-GGUF) |
| `ming3_audio_tiny_q4_k` | Speech | [audio-cpp/Ming-3.0-Audio-Tiny-GGUF](https://huggingface.co/audio-cpp/Ming-3.0-Audio-Tiny-GGUF) |
| `ming3_audio_tiny_q8_0` | Speech | [audio-cpp/Ming-3.0-Audio-Tiny-GGUF](https://huggingface.co/audio-cpp/Ming-3.0-Audio-Tiny-GGUF) |

### ming3_tts

**Ming 3.0 TTS 0.5B** · supported

- MIT · [inclusionAI/Ming-3.0-tts-0.5B](https://huggingface.co/inclusionAI/Ming-3.0-tts-0.5B)

| Package | Task | Download source |
| --- | --- | --- |
| `ming_3_0_tts_0_5b_bf16` | Speech | [audio-cpp/Ming-3.0-TTS-0.5B-GGUF](https://huggingface.co/audio-cpp/Ming-3.0-TTS-0.5B-GGUF) |
| `ming_3_0_tts_0_5b_q8_0` | Speech | [audio-cpp/Ming-3.0-TTS-0.5B-GGUF](https://huggingface.co/audio-cpp/Ming-3.0-TTS-0.5B-GGUF) |

### minimax_h3

**MiniMax-H3** · experimental

- [MiniMax H3 Community License](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) · additional conditions · [MiniMaxAI/MiniMax-H3](https://huggingface.co/MiniMaxAI/MiniMax-H3)

| Package | Task | Download source |
| --- | --- | --- |
| `minimax_h3_q4_k` | Songs, Sounds, Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `minimax_h3_q4_k_int8_dit` | Songs, Sounds, Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### minimax_music3

**MiniMax Music 3** · experimental

- [MiniMax-Music3 Community License](https://huggingface.co/MiniMaxAI/MiniMax-Music3/blob/main/LICENSE) · additional conditions · [MiniMaxAI/MiniMax-Music3](https://huggingface.co/MiniMaxAI/MiniMax-Music3)

| Package | Task | Download source |
| --- | --- | --- |
| `minimax_music3_bf16` | Download only | [audio-cpp/MiniMax-Music3-GGUF](https://huggingface.co/audio-cpp/MiniMax-Music3-GGUF) |
| `minimax_music3_q4_0` | Download only | [audio-cpp/MiniMax-Music3-GGUF](https://huggingface.co/audio-cpp/MiniMax-Music3-GGUF) |
| `minimax_music3_q8_0` | Download only | [audio-cpp/MiniMax-Music3-GGUF](https://huggingface.co/audio-cpp/MiniMax-Music3-GGUF) |

### miocodec

**MioCodec** · supported

- MIT · [Aratako/MioCodec-25Hz-44.1kHz-v2](https://huggingface.co/Aratako/MioCodec-25Hz-44.1kHz-v2)

| Package | Task | Download source |
| --- | --- | --- |
| `miocodec_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `miocodec_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `miocodec_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### miotts

**MioTTS** · supported

- Apache-2.0 · [Aratako/MioTTS-1.7B](https://huggingface.co/Aratako/MioTTS-1.7B)

| Package | Task | Download source |
| --- | --- | --- |
| `miotts_1_7b_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `miotts_1_7b_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `miotts_1_7b_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### mms_forced_aligner

**Meta MMS-300M Forced Aligner** · community

- CC-BY-NC-4.0 · non-commercial restrictions · [MahmoudAshraf/mms-300m-1130-forced-aligner](https://huggingface.co/MahmoudAshraf/mms-300m-1130-forced-aligner)

| Package | Task | Download source |
| --- | --- | --- |
| `mms_forced_aligner_300m_safetensors` | Download only | [MahmoudAshraf/mms-300m-1130-forced-aligner](https://huggingface.co/MahmoudAshraf/mms-300m-1130-forced-aligner) |

### moonshine_asr

**Moonshine Streaming ASR** · experimental

- MIT · [moonshine-ai/moonshine-streaming-tiny](https://huggingface.co/moonshine-ai/moonshine-streaming-tiny)<br>[moonshine-ai/moonshine-streaming-small](https://huggingface.co/moonshine-ai/moonshine-streaming-small)<br>[moonshine-ai/moonshine-streaming-medium](https://huggingface.co/moonshine-ai/moonshine-streaming-medium)

| Package | Task | Download source |
| --- | --- | --- |
| `moonshine_streaming_medium_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moonshine_streaming_medium_safetensors` | Download only | [moonshine-ai/moonshine-streaming-medium](https://huggingface.co/moonshine-ai/moonshine-streaming-medium) |
| `moonshine_streaming_small_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moonshine_streaming_small_safetensors` | Download only | [moonshine-ai/moonshine-streaming-small](https://huggingface.co/moonshine-ai/moonshine-streaming-small) |
| `moonshine_streaming_tiny_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moonshine_streaming_tiny_safetensors` | Download only | [moonshine-ai/moonshine-streaming-tiny](https://huggingface.co/moonshine-ai/moonshine-streaming-tiny) |

### moss_soundeffect

**MOSS-SoundEffect v2** · supported

- Apache-2.0 · [OpenMOSS-Team/MOSS-SoundEffect-v2.0](https://huggingface.co/OpenMOSS-Team/MOSS-SoundEffect-v2.0)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_soundeffect_bf16` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moss_soundeffect_q8_0` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### moss_transcribe_diarize

**MOSS-Transcribe-Diarize** · supported

- Apache-2.0 · [OpenMOSS-Team/MOSS-Transcribe-Diarize](https://huggingface.co/OpenMOSS-Team/MOSS-Transcribe-Diarize)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_transcribe_diarize_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moss_transcribe_diarize_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moss_transcribe_diarize_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### moss_tts_local

**MOSS-TTS-Local** · supported

- Apache-2.0 · [OpenMOSS-Team/MOSS-TTS-Local-Transformer-v1.5](https://huggingface.co/OpenMOSS-Team/MOSS-TTS-Local-Transformer-v1.5)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_tts_local_v1_5_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moss_tts_local_v1_5_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### moss_tts_nano

**MOSS-TTS-Nano** · supported

- Apache-2.0 · [OpenMOSS-Team/MOSS-TTS-Nano-100M](https://huggingface.co/OpenMOSS-Team/MOSS-TTS-Nano-100M)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_tts_nano_100m_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `moss_tts_nano_100m_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### moss_tts_v15

**MOSS-TTS-v1.5** · experimental

- Apache-2.0 · [OpenMOSS-Team/MOSS-TTS-v1.5](https://huggingface.co/OpenMOSS-Team/MOSS-TTS-v1.5)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_tts_v15_bf16_codec_f16` | Speech | [christopherthompson81/MOSS-TTS-v1.5-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTS-v1.5-GGUF) |
| `moss_tts_v15_q4_k_codec_f16` | Speech | [christopherthompson81/MOSS-TTS-v1.5-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTS-v1.5-GGUF) |
| `moss_tts_v15_q8_0_codec_f16` | Speech | [christopherthompson81/MOSS-TTS-v1.5-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTS-v1.5-GGUF) |

### moss_ttsd

**MOSS-TTSD** · experimental

- Apache-2.0 · [OpenMOSS-Team/MOSS-TTSD-v1.0](https://huggingface.co/OpenMOSS-Team/MOSS-TTSD-v1.0)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_ttsd_bf16_codec_f16` | Speech | [christopherthompson81/MOSS-TTSD-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTSD-GGUF) |
| `moss_ttsd_q4_k_codec_f16` | Speech | [christopherthompson81/MOSS-TTSD-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTSD-GGUF) |
| `moss_ttsd_q8_0_codec_f16` | Speech | [christopherthompson81/MOSS-TTSD-GGUF](https://huggingface.co/christopherthompson81/MOSS-TTSD-GGUF) |

### moss_voicegen

**MOSS-VoiceGenerator** · community

- Apache-2.0 · [OpenMOSS-Team/MOSS-VoiceGenerator](https://huggingface.co/OpenMOSS-Team/MOSS-VoiceGenerator)

| Package | Task | Download source |
| --- | --- | --- |
| `moss_voicegen_bf16_codec_f16_decode` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### mossformer2

**MossFormer2** · supported

- Apache-2.0 · [MossFormer2_SS_16K](https://huggingface.co/alibabasglab/MossFormer2_SS_16K)<br>[MossFormer2_SE_48K](https://huggingface.co/alibabasglab/MossFormer2_SE_48K)<br>[MossFormer2_SR_48K](https://huggingface.co/alibabasglab/MossFormer2_SR_48K)

| Package | Task | Download source |
| --- | --- | --- |
| `mossformer2_se_48k_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mossformer2_sr_48k_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mossformer2_ss_16k_f16` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mossformer2_ss_16k_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### mulacover

**MuLaCover** · experimental

- [MuLaCover Model License](https://github.com/HeartMuLa/MuLaCover/blob/e27fa7fa0da7c9817879cc6210cc5693f9327946/MODEL_LICENSE) · non-commercial restrictions · [HeartMuLa/MuLaCover](https://huggingface.co/HeartMuLa/MuLaCover)
- Review restrictions on generated output as well as weights.

| Package | Task | Download source |
| --- | --- | --- |
| `mulacover_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `mulacover_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### muscriptor

**MuScriptor** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [MuScriptor/muscriptor-small](https://huggingface.co/MuScriptor/muscriptor-small)

| Package | Task | Download source |
| --- | --- | --- |
| `muscriptor_large_f32` | MIDI | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `muscriptor_medium_f32` | MIDI | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `muscriptor_small_f32` | MIDI | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### nemotron_3_diar

**Nemotron 3 Diarization** · supported

- [OpenMDW-1.1](https://openmdw.ai/license/1-1/) · [nvidia/Nemotron-3-Diarization](https://huggingface.co/nvidia/Nemotron-3-Diarization)

| Package | Task | Download source |
| --- | --- | --- |
| `nemotron_3_diar_bf16` | Download only | [audio-cpp/Nemotron-3-Diarization-GGUF](https://huggingface.co/audio-cpp/Nemotron-3-Diarization-GGUF) |
| `nemotron_3_diar_q8_0` | Download only | [audio-cpp/Nemotron-3-Diarization-GGUF](https://huggingface.co/audio-cpp/Nemotron-3-Diarization-GGUF) |

### nemotron_asr

**Nemotron 3.5 ASR** · supported

- [OpenMDW-1.1](https://openmdw.ai/license/1-1/) · [nvidia/nemotron-3.5-asr-streaming-0.6b](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b)

| Package | Task | Download source |
| --- | --- | --- |
| `nemotron_asr_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `nemotron_asr_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `nemotron_asr_safetensors` | Download only | [nvidia/nemotron-3.5-asr-streaming-0.6b](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) |

### nemotron_transcribe

**NVIDIA Nemotron 3.5 Transcribe 30B-A4B** · experimental

- [OpenMDW-1.1](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B/blob/a99e33f698257b8b69ca7834f19c73582eb1fa7e/LICENSE) · [nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B)

| Package | Task | Download source |
| --- | --- | --- |
| `nemotron_transcribe_iq4_nl` | Download only | [Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF](https://huggingface.co/Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) |
| `nemotron_transcribe_q2_k` | Download only | [Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF](https://huggingface.co/Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) |
| `nemotron_transcribe_q3_k` | Download only | [Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF](https://huggingface.co/Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) |
| `nemotron_transcribe_q4_k` | Download only | [Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF](https://huggingface.co/Jmica/NVIDIA-Nemotron-3.5-Transcribe-30B-A4B-GGUF) |

### neutts

**NeuTTS** · supported

- [NeuTTS Open License v1.0](https://huggingface.co/neuphonic/neutts-2e/blob/main/LICENSE) · additional conditions · [neuphonic/neutts-2e](https://huggingface.co/neuphonic/neutts-2e)

| Package | Task | Download source |
| --- | --- | --- |
| `neutts_2e_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### niagara_asr

**Niagara ASR** · supported

- [Applied Brain Research Open License v1.1](https://www.appliedbrainresearch.com/license) · additional conditions · [abr-ai/niagara-19m-batch.en](https://huggingface.co/abr-ai/niagara-19m-batch.en)<br>[abr-ai/niagara-38m-batch.en](https://huggingface.co/abr-ai/niagara-38m-batch.en)

| Package | Task | Download source |
| --- | --- | --- |
| `niagara_19m_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `niagara_38m_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### omnivoice

**OmniVoice** · supported

- [CC-BY-NC](https://huggingface.co/k2-fsa/OmniVoice#license) · non-commercial restrictions · [k2-fsa/OmniVoice](https://huggingface.co/k2-fsa/OmniVoice)<br>[mohammedaly22/VoiceTut-TTS](https://huggingface.co/mohammedaly22/VoiceTut-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `omnivoice_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `omnivoice_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `omnivoice_generator_front_rk3588` | Download only | [wOvANAI/rknn-tts-engines](https://huggingface.co/wOvANAI/rknn-tts-engines) |
| `omnivoice_generator_rk3588` | Download only | [wOvANAI/rknn-tts-engines](https://huggingface.co/wOvANAI/rknn-tts-engines) |
| `omnivoice_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `omnivoice_safetensors` | Speech | [k2-fsa/OmniVoice](https://huggingface.co/k2-fsa/OmniVoice) |
| `voicetut_tts_f16` | Speech | [mohammedaly22/VoiceTut-TTS-GGUF](https://huggingface.co/mohammedaly22/VoiceTut-TTS-GGUF) |
| `voicetut_tts_q8_0` | Speech | [mohammedaly22/VoiceTut-TTS-GGUF](https://huggingface.co/mohammedaly22/VoiceTut-TTS-GGUF) |

### open_wake_word

**OpenWakeWord** · experimental

- CC-BY-NC-SA-4.0 · non-commercial restrictions · [OpenWakeWord Alexa v0.1](https://github.com/dscripka/openWakeWord/releases/tag/v0.5.1)

| Package | Task | Download source |
| --- | --- | --- |
| `open_wake_word_alexa_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### outetts

**Llama-OuteTTS 1.0** · community

- CC-BY-NC-SA-4.0 · non-commercial restrictions · [OuteAI/Llama-OuteTTS-1.0-1B](https://huggingface.co/OuteAI/Llama-OuteTTS-1.0-1B)

| Package | Task | Download source |
| --- | --- | --- |
| `outetts_1_0_1b_q8_0` | Speech | [mirek190/audio.cpp](https://huggingface.co/mirek190/audio.cpp) |

### overtone

**Overtone** · experimental

- Apache-2.0 · [mrfakename/overtone](https://huggingface.co/mrfakename/overtone)

| Package | Task | Download source |
| --- | --- | --- |
| `overtone_base_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `overtone_safetensors` | Download only | [mrfakename/overtone](https://huggingface.co/mrfakename/overtone) |
| `overtone_small_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### owsm

**OWSM** · supported

- CC-BY-4.0 · [espnet/owsm_v4_base_102M](https://huggingface.co/espnet/owsm_v4_base_102M)<br>[espnet/owsm_v4_small_370M](https://huggingface.co/espnet/owsm_v4_small_370M)<br>[espnet/owsm_v4_medium_1B](https://huggingface.co/espnet/owsm_v4_medium_1B)

| Package | Task | Download source |
| --- | --- | --- |
| `owsm_v4_base_102m_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_base_102m_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_medium_1b_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_medium_1b_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_medium_1b_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_small_370m_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_small_370m_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_v4_small_370m_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### owsm_ctc

**OWSM-CTC** · supported

- CC-BY-4.0 · [espnet/owsm_ctc_v4_1B](https://huggingface.co/espnet/owsm_ctc_v4_1B)

| Package | Task | Download source |
| --- | --- | --- |
| `owsm_ctc_v4_1b_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `owsm_ctc_v4_1b_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### parakeet_tdt

**Parakeet-TDT 0.6B v3** · community

- CC-BY-4.0 · [nvidia/parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
- CC-BY-SA-4.0 · [oruk/orukeet](https://huggingface.co/oruk/orukeet)

| Package | Task | Download source |
| --- | --- | --- |
| `orukeet_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `orukeet_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `parakeet_tdt_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `parakeet_tdt_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### personaplex

**PersonaPlex** · supported

- [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/) · [nvidia/personaplex-7b-v1](https://huggingface.co/nvidia/personaplex-7b-v1)

| Package | Task | Download source |
| --- | --- | --- |
| `personaplex_7b_v1_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `personaplex_7b_v1_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### phonon2_asr

**Phonon-2** · community

- CC-BY-4.0 · [FermionResearch/Phonon-2](https://huggingface.co/FermionResearch/Phonon-2)

| Package | Task | Download source |
| --- | --- | --- |
| `phonon2_asr_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `phonon2_asr_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### piper_tts

**Piper TTS** · community

- **Unclear** · [rhasspy/piper-voices](https://huggingface.co/rhasspy/piper-voices/tree/main/en/en_US/lessac/medium) (`en_US-lessac-medium`)
- Check the [Lessac dataset terms](https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/) for this voice.

| Package | Task | Download source |
| --- | --- | --- |
| `piper_lessac_medium_decoder_rk3588` | Download only | [wOvANAI/rknn-tts-engines](https://huggingface.co/wOvANAI/rknn-tts-engines) |
| `piper_lessac_medium_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### plapre

**Plapre 3** · supported

- CC-BY-4.0 · [syvai/plapre-3](https://huggingface.co/syvai/plapre-3)

| Package | Task | Download source |
| --- | --- | --- |
| `plapre_3_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `plapre_3_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### pocket_tts

**PocketTTS** · supported

- CC-BY-4.0 · [kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts), including [French](https://huggingface.co/kyutai/pocket-tts/tree/main/languages/french); Greek from [myned-ai/pocket-tts-greek](https://huggingface.co/myned-ai/pocket-tts-greek) (revision `dec427f`)

| Package | Task | Download source |
| --- | --- | --- |
| `pocket_tts_english_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_english_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_english_safetensors` | Speech | [kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts) · access required |
| `pocket_tts_french_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_french_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_german_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_german_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_greek_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_greek_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_italian_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_italian_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_portuguese_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_portuguese_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_spanish_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_spanish_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### pocket_tts_small

**PocketTTS Small** · experimental

- CC-BY-4.0 · [kyutai/pocket-tts](https://huggingface.co/kyutai/pocket-tts)

| Package | Task | Download source |
| --- | --- | --- |
| `pocket_tts_small_english_18m_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_small_english_18m_refl_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_small_english_2m_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_small_english_2m_refl_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_small_english_7m_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pocket_tts_small_english_7m_refl_f32` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### pulsevad

**PulseVAD** · supported

- MIT · [AydinAdnan/PulseVAD](https://github.com/AydinAdnan/PulseVAD)

| Package | Task | Download source |
| --- | --- | --- |
| `pulsevad_2_1k_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `pulsevad_81k_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### qwen3_asr

**Qwen3-ASR** · supported

- Apache-2.0 · [Qwen/Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B)<br>[Qwen/Qwen3-ASR-1.7B-hf](https://huggingface.co/Qwen/Qwen3-ASR-1.7B-hf)<br>[mohammedaly22/QwenCleo-ASR](https://huggingface.co/mohammedaly22/QwenCleo-ASR)
- Fourier 2B — [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) · non-commercial restrictions · [oruk/oruk-fourier-2b](https://huggingface.co/oruk/oruk-fourier-2b)

| Package | Task | Download source |
| --- | --- | --- |
| `oruk_fourier_2b_safetensors` | Download only | [oruk/oruk-fourier-2b](https://huggingface.co/oruk/oruk-fourier-2b) |
| `qwen3_asr_0_6b_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_asr_0_6b_q8_0` | Lyrics | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_asr_0_6b_safetensors` | Download only | [Qwen/Qwen3-ASR-0.6B](https://huggingface.co/Qwen/Qwen3-ASR-0.6B) |
| `qwen3_asr_1_7b_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_asr_1_7b_q8_0` | Lyrics | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_asr_1_7b_safetensors` | Download only | [Qwen/Qwen3-ASR-1.7B-hf](https://huggingface.co/Qwen/Qwen3-ASR-1.7B-hf) |
| `qwencleo_asr_f16` | Download only | [mohammedaly22/QwenCleo-ASR-GGUF](https://huggingface.co/mohammedaly22/QwenCleo-ASR-GGUF) |
| `qwencleo_asr_q8_0` | Download only | [mohammedaly22/QwenCleo-ASR-GGUF](https://huggingface.co/mohammedaly22/QwenCleo-ASR-GGUF) |
| `qwencleo_asr_safetensors` | Download only | [mohammedaly22/QwenCleo-ASR](https://huggingface.co/mohammedaly22/QwenCleo-ASR) |

### qwen3_forced_aligner

**Qwen3 Forced Aligner** · supported

- Apache-2.0 · [Qwen/Qwen3-ForcedAligner-0.6B](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B)

| Package | Task | Download source |
| --- | --- | --- |
| `qwen3_forced_aligner_0_6b_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_forced_aligner_0_6b_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_forced_aligner_0_6b_safetensors` | Download only | [Qwen/Qwen3-ForcedAligner-0.6B](https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B) |

### qwen3_tts

**Qwen3-TTS** · supported

- Apache-2.0 · [Qwen/Qwen3-TTS-12Hz-0.6B-Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base)<br>[Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice)<br>[Qwen/Qwen3-TTS-12Hz-1.7B-Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base)<br>[Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice)<br>[Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign)

| Package | Task | Download source |
| --- | --- | --- |
| `qwen3_tts_0_6b_base_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_0_6b_base_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_0_6b_base_speech_decoder_rk3588` | Download only | [wOvANAI/rknn-tts-engines](https://huggingface.co/wOvANAI/rknn-tts-engines) |
| `qwen3_tts_0_6b_customvoice_bf16` | Speech | [estebanstifli/audio.cpp-gguf](https://huggingface.co/estebanstifli/audio.cpp-gguf) |
| `qwen3_tts_0_6b_customvoice_q8_0` | Speech | [estebanstifli/audio.cpp-gguf](https://huggingface.co/estebanstifli/audio.cpp-gguf) |
| `qwen3_tts_0_6b_customvoice_safetensors` | Speech | [Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice) |
| `qwen3_tts_1_7b_base_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_base_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_base_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_base_safetensors` | Download only | [Qwen/Qwen3-TTS-12Hz-1.7B-Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) |
| `qwen3_tts_1_7b_customvoice_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_customvoice_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_voicedesign_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `qwen3_tts_1_7b_voicedesign_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### qwen_audio_jev

**Qwen-Audio-Jev Tiny** · supported

- [CC BY-NC-SA 4.0](https://huggingface.co/FunAudioLLM/Qwen-Audio-3.1-Jev-Tiny/blob/main/LICENSE) · non-commercial restrictions · [FunAudioLLM/Qwen-Audio-3.1-Jev-Tiny](https://huggingface.co/FunAudioLLM/Qwen-Audio-3.1-Jev-Tiny)

| Package | Task | Download source |
| --- | --- | --- |
| `qwen_audio_jev_tiny_gguf_bf16` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |
| `qwen_audio_jev_tiny_gguf_f16` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |
| `qwen_audio_jev_tiny_gguf_q8_0` | Download only | [audio-cpp/Audio-Decision](https://huggingface.co/audio-cpp/Audio-Decision) |

### realtime_reuse

**Real-time RE-USE** · supported

- [NVIDIA One-Way Noncommercial License (NSCLv1)](https://github.com/NVlabs/HMAR/blob/main/LICENSE) · non-commercial restrictions · [nvidia/Real-time_RE-USE](https://huggingface.co/nvidia/Real-time_RE-USE)

| Package | Task | Download source |
| --- | --- | --- |
| `realtime_reuse_f32` | Download only | [audio-cpp/RE-USE-GGUF](https://huggingface.co/audio-cpp/RE-USE-GGUF) |

### redimnet

**ReDimNet2+ LMFT** · experimental

- Apache-2.0 · [lab260/redimnet2-plus](https://huggingface.co/lab260/redimnet2-plus) via [suprim/redimnet2-plus-onnx](https://huggingface.co/suprim/redimnet2-plus-onnx)

| Package | Task | Download source |
| --- | --- | --- |
| `redimnet_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### reuse

**RE-USE** · supported

- [NVIDIA One-Way Noncommercial License (NSCLv1)](https://github.com/NVlabs/HMAR/blob/main/LICENSE) · non-commercial restrictions · [nvidia/RE-USE](https://huggingface.co/nvidia/RE-USE)

| Package | Task | Download source |
| --- | --- | --- |
| `reuse_f16` | Download only | [audio-cpp/RE-USE-GGUF](https://huggingface.co/audio-cpp/RE-USE-GGUF) |
| `reuse_f32` | Download only | [audio-cpp/RE-USE-GGUF](https://huggingface.co/audio-cpp/RE-USE-GGUF) |
| `reuse_q8_0` | Download only | [audio-cpp/RE-USE-GGUF](https://huggingface.co/audio-cpp/RE-USE-GGUF) |

### reverb

**Reverb-TTS** · experimental

- [CC-BY-NC-4.0](https://creativecommons.org/licenses/by-nc/4.0/) · non-commercial restrictions · [software-mansion/Reverb-TTS](https://huggingface.co/software-mansion/Reverb-TTS)

| Package | Task | Download source |
| --- | --- | --- |
| `reverb_tts_f16` | Speech | [JRufer/Reverb-TTS-GGUF](https://huggingface.co/JRufer/Reverb-TTS-GGUF) |
| `reverb_tts_q8_0` | Speech | [JRufer/Reverb-TTS-GGUF](https://huggingface.co/JRufer/Reverb-TTS-GGUF) |

### rosvot

**ROSVOT** · supported

- Apache-2.0 (distributed checkpoints); MIT (ROSVOT/RWBD code) · [SoulX-Singer-Preprocess/rosvot](https://huggingface.co/Soul-AILab/SoulX-Singer-Preprocess/tree/main/rosvot)

| Package | Task | Download source |
| --- | --- | --- |
| `rosvot_f32` | MIDI | [audio-cpp/SoulX-Singer-GGUF](https://huggingface.co/audio-cpp/SoulX-Singer-GGUF) |

### rvc

**RVC** · experimental

- **Unclear** · [lj1995/VoiceConversionWebUI](https://huggingface.co/lj1995/VoiceConversionWebUI)
- The base model terms do not establish rights to bundled voices.

| Package | Task | Download source |
| --- | --- | --- |
| `rvc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### sam_audio

**SAM Audio** · supported

- [SAM License](https://huggingface.co/facebook/sam-audio-small/blob/main/LICENSE) · [facebook/sam-audio-small](https://huggingface.co/facebook/sam-audio-small)

| Package | Task | Download source |
| --- | --- | --- |
| `sam_audio_base_bf16` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_base_f32` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_base_q8_0` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_large_bf16` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_large_f32` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_large_q8_0` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_small_bf16` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_small_f32` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |
| `sam_audio_small_q8_0` | Download only | [audio-cpp/SAM-Audio-GGUF](https://huggingface.co/audio-cpp/SAM-Audio-GGUF) |

### samsone

**SAMSONE** · supported

- **Unclear** · [SamsungLabs/samsone](https://github.com/SamsungLabs/samsone)

| Package | Task | Download source |
| --- | --- | --- |
| `samsone_134m_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `samsone_134m_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `samsone_356m_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `samsone_356m_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `samsone_99m_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `samsone_99m_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### sanotts

**sanoTTS Nano** · community

- GPL-3.0 · [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS)

| Package | Task | Download source |
| --- | --- | --- |
| `sanotts_amy_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_cs_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_de_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_es_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_fr_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_heart_nano_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_heart_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_hfc_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_hi_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_id_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_it_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_kristin_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_ne_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_pt_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_ro_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_ru_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_tr_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |
| `sanotts_vi_orig` | Speech | [ampixa/sanoTTS](https://huggingface.co/ampixa/sanoTTS) |

### seed_vc

**Seed-VC** · supported

- GPL-3.0 · [Plachta/Seed-VC](https://huggingface.co/Plachta/Seed-VC)<br>[mlx-community/SeedVC-MLX](https://huggingface.co/mlx-community/SeedVC-MLX)

| Package | Task | Download source |
| --- | --- | --- |
| `seed_vc_mlx_f16` | Voice conversion | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `seed_vc_mlx_orig` | Voice conversion | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `seed_vc_mlx_q8_0` | Voice conversion | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `seed_vc_mlx_safetensors` | Voice conversion | [mlx-community/SeedVC-MLX](https://huggingface.co/mlx-community/SeedVC-MLX) |

### sense_asr

**SenseVoice-Small** · community

- [FunASR Model Open Source License v1.1](https://github.com/modelscope/FunASR/blob/main/MODEL_LICENSE) · [FunAudioLLM/SenseVoiceSmall](https://huggingface.co/FunAudioLLM/SenseVoiceSmall)

| Package | Task | Download source |
| --- | --- | --- |
| `sensevoice_small_q8` | Download only | [FunAudioLLM/SenseVoiceSmall-GGUF-audiocpp](https://huggingface.co/FunAudioLLM/SenseVoiceSmall-GGUF-audiocpp) |

### sheetsage2

**SheetSage2** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [m-a-p/SheetSage2](https://huggingface.co/m-a-p/SheetSage2)

| Package | Task | Download source |
| --- | --- | --- |
| `sheetsage2_orig` | MIDI | [audio-cpp/SheetSage2-GGUF](https://huggingface.co/audio-cpp/SheetSage2-GGUF) |

### sherpa_kws

**sherpa-onnx Zipformer KWS** · experimental

- Apache-2.0 · [Zipformer zh-en 3M, 2025-12-20](https://modelscope.cn/models/pkufool/icefall-kws-zipformer-zh-en-3M-2025-12-20)

| Package | Task | Download source |
| --- | --- | --- |
| `sherpa_kws_zipformer_zh_en_3m_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### sidon

**Sidon v0.1** · supported

- MIT · [sarulab-speech/sidon-v0.1](https://huggingface.co/sarulab-speech/sidon-v0.1)

| Package | Task | Download source |
| --- | --- | --- |
| `sidon_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### smart_turn

**Smart Turn v3.2** · supported

- BSD-2-Clause · [pipecat-ai/smart-turn](https://github.com/pipecat-ai/smart-turn)

| Package | Task | Download source |
| --- | --- | --- |
| `smart_turn_v3_2_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### soprano_tts

**Soprano** · community

- Apache-2.0 · [ekwek/Soprano-1.1-80M](https://huggingface.co/ekwek/Soprano-1.1-80M)

| Package | Task | Download source |
| --- | --- | --- |
| `soprano_1_1_80m_bf16` | Speech | [WalkingCat/Soprano-1.1-80M-GGUF](https://huggingface.co/WalkingCat/Soprano-1.1-80M-GGUF) |
| `soprano_1_1_80m_q8_0` | Speech | [WalkingCat/Soprano-1.1-80M-GGUF](https://huggingface.co/WalkingCat/Soprano-1.1-80M-GGUF) |

### sopro_tts

**Sopro V2 Turbo** · community

- Apache-2.0 · [samuel-vitorino/sopro-v2-turbo](https://huggingface.co/samuel-vitorino/sopro-v2-turbo)

| Package | Task | Download source |
| --- | --- | --- |
| `sopro_v2_turbo_f16` | Download only | [samuel-vitorino/sopro-v2-turbo](https://huggingface.co/samuel-vitorino/sopro-v2-turbo) |
| `sopro_v2_turbo_safetensors` | Download only | [samuel-vitorino/sopro-v2-turbo](https://huggingface.co/samuel-vitorino/sopro-v2-turbo) |

### sortformer_diar

**Sortformer Diarization** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [nvidia/diar_sortformer_4spk-v1](https://huggingface.co/nvidia/diar_sortformer_4spk-v1)

| Package | Task | Download source |
| --- | --- | --- |
| `sortformer_diar_4spk_v1_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `sortformer_diar_4spk_v1_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `sortformer_diar_4spk_v1_safetensors` | Download only | [nvidia/diar_sortformer_4spk-v1](https://huggingface.co/nvidia/diar_sortformer_4spk-v1) |

### soulx_flashhead

**SoulX-FlashHead** · experimental

- Apache-2.0 (DiT and speech encoder); [LTX Video 0.9 RAIL-M](https://huggingface.co/Lightricks/LTX-Video/blob/main/ltx-video-2b-v0.9.license.txt) (Lite VAE) · non-commercial restrictions · [Soul-AILab/SoulX-FlashHead-1_3B](https://huggingface.co/Soul-AILab/SoulX-FlashHead-1_3B#component-licenses)

| Package | Task | Download source |
| --- | --- | --- |
| `soulx_flashhead_lite_bf16` | Download only | [audio-cpp/SoulX-FlashHead-GGUF](https://huggingface.co/audio-cpp/SoulX-FlashHead-GGUF) |
| `soulx_flashhead_lite_q8_0` | Download only | [audio-cpp/SoulX-FlashHead-GGUF](https://huggingface.co/audio-cpp/SoulX-FlashHead-GGUF) |

### soulx_singer

**SoulX-Singer** · supported

- Apache-2.0 · [Soul-AILab/SoulX-Singer](https://huggingface.co/Soul-AILab/SoulX-Singer), [preprocessing checkpoints](https://huggingface.co/Soul-AILab/SoulX-Singer-Preprocess)

| Package | Task | Download source |
| --- | --- | --- |
| `soulx_singer_svc_f16` | Voice conversion | [audio-cpp/SoulX-Singer-GGUF](https://huggingface.co/audio-cpp/SoulX-Singer-GGUF) |
| `soulx_singer_svc_q8_0` | Voice conversion | [audio-cpp/SoulX-Singer-GGUF](https://huggingface.co/audio-cpp/SoulX-Singer-GGUF) |
| `soulx_singer_svs_f16` | Singing synthesis | [audio-cpp/SoulX-Singer-GGUF](https://huggingface.co/audio-cpp/SoulX-Singer-GGUF) |
| `soulx_singer_svs_q8_0` | Singing synthesis | [audio-cpp/SoulX-Singer-GGUF](https://huggingface.co/audio-cpp/SoulX-Singer-GGUF) |

### stable_audio

**Stable Audio 3** · supported

- [Stability AI Community License](https://huggingface.co/stabilityai/stable-audio-3-small-sfx/blob/main/LICENSE.md) · additional conditions · [stabilityai/stable-audio-3-small-sfx](https://huggingface.co/stabilityai/stable-audio-3-small-sfx)<br>[stabilityai/stable-audio-3-small-music](https://huggingface.co/stabilityai/stable-audio-3-small-music)<br>[stabilityai/stable-audio-3-medium](https://huggingface.co/stabilityai/stable-audio-3-medium)

| Package | Task | Download source |
| --- | --- | --- |
| `stable_audio_3_medium_f16` | Songs, Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_medium_q8_0` | Songs, Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_medium_safetensors` | Songs, Sounds | [stabilityai/stable-audio-3-medium](https://huggingface.co/stabilityai/stable-audio-3-medium) · access required |
| `stable_audio_3_small_music_f16` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_small_music_q8_0` | Songs | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_small_music_safetensors` | Songs | [stabilityai/stable-audio-3-small-music](https://huggingface.co/stabilityai/stable-audio-3-small-music) · access required |
| `stable_audio_3_small_sfx_f16` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_small_sfx_q8_0` | Sounds | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `stable_audio_3_small_sfx_safetensors` | Sounds | [stabilityai/stable-audio-3-small-sfx](https://huggingface.co/stabilityai/stable-audio-3-small-sfx) · access required |

### supertonic

**Supertonic 3** · supported

- [BigScience OpenRAIL-M](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE) · [Supertone/supertonic-3](https://huggingface.co/Supertone/supertonic-3)

| Package | Task | Download source |
| --- | --- | --- |
| `supertonic_3_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `supertonic_3_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `supertonic_3_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `supertonic_3_safetensors` | Speech | [mlx-community/supertonic-3-mlx](https://huggingface.co/mlx-community/supertonic-3-mlx) |

### talkinghead

**TalkingHead** · supported

- Apache-2.0 · [ampixa/talkinghead](https://huggingface.co/ampixa/talkinghead)

| Package | Task | Download source |
| --- | --- | --- |
| `talkinghead_full_f16` | Download only | [audio-cpp/TalkingHead-GGUF](https://huggingface.co/audio-cpp/TalkingHead-GGUF) |
| `talkinghead_full_f32` | Download only | [audio-cpp/TalkingHead-GGUF](https://huggingface.co/audio-cpp/TalkingHead-GGUF) |
| `talkinghead_realtime_f16` | Download only | [audio-cpp/TalkingHead-GGUF](https://huggingface.co/audio-cpp/TalkingHead-GGUF) |
| `talkinghead_realtime_f32` | Download only | [audio-cpp/TalkingHead-GGUF](https://huggingface.co/audio-cpp/TalkingHead-GGUF) |

### tf_gridnet

**TF-GridNet** · supported

- **Unclear** · [ESPnet WSJ0-2mix checkpoint](https://drive.google.com/file/d/1TasZxZSnbSPsk_Wf7ZDhBAigS6zN8G9G/view)

| Package | Task | Download source |
| --- | --- | --- |
| `tf_gridnet_wsj0_2mix_f32` | Stems | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### tiny_voca

**tiny-voca** · community

- Apache-2.0 · [n4ze3m/tiny-voca](https://huggingface.co/n4ze3m/tiny-voca)

| Package | Task | Download source |
| --- | --- | --- |
| `tiny_voca_orig` | Speech | [n4ze3m/tiny-voca](https://huggingface.co/n4ze3m/tiny-voca) |

### tone_color_vc

**Tone Color VC** · experimental

- MIT · [myshell-ai/OpenVoiceV2](https://huggingface.co/myshell-ai/OpenVoiceV2)

| Package | Task | Download source |
| --- | --- | --- |
| `tone_color_vc_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `tone_color_vc_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### underdog_bark3

**Underdog Bark 3** · community

- **Check conflicting terms** · [ConwayResearch/Underdog-Bark-3.0-Pro](https://huggingface.co/ConwayResearch/Underdog-Bark-3.0-Pro)
- **Check conflicting terms** · [ConwayResearch/Underdog-Bark-3.0-Plus](https://huggingface.co/ConwayResearch/Underdog-Bark-3.0-Plus)
- **Check conflicting terms** · [ConwayResearch/Underdog-Bark-3.0](https://huggingface.co/ConwayResearch/Underdog-Bark-3.0)
- Original model cards say CC-BY-NC-4.0. The conversion index says CC-BY-4.0.

| Package | Task | Download source |
| --- | --- | --- |
| `underdog_bark3_standard_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### universr

**UniverSR** · supported

- CC-BY-4.0 · [woongzip1/universr-audio](https://huggingface.co/woongzip1/universr-audio)<br>[woongzip1/universr-speech](https://huggingface.co/woongzip1/universr-speech)

| Package | Task | Download source |
| --- | --- | --- |
| `universr_audio_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `universr_speech_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### vevo2

**Vevo2** · supported

- CC-BY-NC-ND-4.0 · non-commercial restrictions · [RMSnow/Vevo2](https://huggingface.co/RMSnow/Vevo2)

| Package | Task | Download source |
| --- | --- | --- |
| `vevo2_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `vevo2_orig` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `vevo2_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### vibeasr

**VibeVoice-ASR-BitNet** · community

- MIT · [microsoft/VibeVoice-ASR-BitNet](https://huggingface.co/microsoft/VibeVoice-ASR-BitNet)

| Package | Task | Download source |
| --- | --- | --- |
| `vibeasr_bitnet_i2_s` | Download only | [microsoft/VibeVoice-ASR-BitNet](https://huggingface.co/microsoft/VibeVoice-ASR-BitNet) |

### vibevoice

**VibeVoice** · supported

- MIT · [microsoft/VibeVoice-1.5B](https://huggingface.co/microsoft/VibeVoice-1.5B)<br>[vibevoice/VibeVoice-7B](https://huggingface.co/vibevoice/VibeVoice-7B)

| Package | Task | Download source |
| --- | --- | --- |
| `vibevoice_1_5b_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `vibevoice_1_5b_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `vibevoice_7b_q8_0` | Speech | [audio-cpp/VibeVoice-7B-GGUF](https://huggingface.co/audio-cpp/VibeVoice-7B-GGUF) |

### vibevoice_asr

**VibeVoice ASR** · supported

- MIT · [microsoft/VibeVoice-ASR](https://huggingface.co/microsoft/VibeVoice-ASR)

| Package | Task | Download source |
| --- | --- | --- |
| `vibevoice_asr_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `vibevoice_asr_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### vibevoice_asr_streaming

**VibeVoice ASR Streaming** · supported

- MIT · [microsoft/VibeVoice-ASR-Streaming-7B](https://huggingface.co/microsoft/VibeVoice-ASR-Streaming-7B)<br>[microsoft/VibeVoice-ASR-Streaming-1.5B](https://huggingface.co/microsoft/VibeVoice-ASR-Streaming-1.5B)

| Package | Task | Download source |
| --- | --- | --- |
| `vibevoice_asr_streaming_1_5b_bf16` | Download only | [christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF](https://huggingface.co/christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF) |
| `vibevoice_asr_streaming_1_5b_q4_k` | Download only | [christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF](https://huggingface.co/christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF) |
| `vibevoice_asr_streaming_1_5b_q8_0` | Download only | [christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF](https://huggingface.co/christopherthompson81/VibeVoice-ASR-Streaming-1.5B-GGUF) |
| `vibevoice_asr_streaming_7b_bf16` | Download only | [audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF](https://huggingface.co/audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF) |
| `vibevoice_asr_streaming_7b_q4_k` | Download only | [audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF](https://huggingface.co/audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF) |
| `vibevoice_asr_streaming_7b_q8_0` | Download only | [audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF](https://huggingface.co/audio-cpp/VibeVoice-ASR-Streaming-7B-GGUF) |

### vieneu_v3_turbo

**VieNeu-TTS v3 Turbo** · community

- Apache-2.0 · [pnnbao-ump/VieNeu-TTS-v3-Turbo](https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo#license)

| Package | Task | Download source |
| --- | --- | --- |
| `vieneu_v3_turbo_bf16` | Speech | [pnnbao-ump/VieNeu-TTS-v3-Turbo](https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo) |
| `vieneu_v3_turbo_q8_0` | Speech | [pnnbao-ump/VieNeu-TTS-v3-Turbo](https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Turbo) |
| `vietneu_tts_v3_turbo_q8_0` | Speech | [phuocnguyen90/VieNeu-TTS-v3-Turbo-GGUF](https://huggingface.co/phuocnguyen90/VieNeu-TTS-v3-Turbo-GGUF) |

### voice_isolator

**Voice Isolator v1** · supported

- Apache-2.0 · [inworld/voice-isolator](https://huggingface.co/inworld/voice-isolator)

| Package | Task | Download source |
| --- | --- | --- |
| `voice_isolator_offline_f32` | Download only | [Etherll/voice-isolator-GGUF](https://huggingface.co/Etherll/voice-isolator-GGUF) |
| `voice_isolator_realtime_f32` | Download only | [Etherll/voice-isolator-GGUF](https://huggingface.co/Etherll/voice-isolator-GGUF) |
| `voice_isolator_safetensors` | Download only | [inworld/voice-isolator](https://huggingface.co/inworld/voice-isolator) |

### voxcpm1

**VoxCPM1** · supported

- Apache-2.0 · [openbmb/VoxCPM-0.5B](https://huggingface.co/openbmb/VoxCPM-0.5B)

| Package | Task | Download source |
| --- | --- | --- |
| `voxcpm1_0_5b_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### voxcpm2

**VoxCPM2** · supported

- Apache-2.0 · [openbmb/VoxCPM2](https://huggingface.co/openbmb/VoxCPM2)

| Package | Task | Download source |
| --- | --- | --- |
| `voxcpm2_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxcpm2_orig` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxcpm2_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxcpm2_safetensors` | Speech | [OpenBMB/VoxCPM2](https://huggingface.co/OpenBMB/VoxCPM2) |
| `voxcpm2_vocalrender_pro` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### voxmel_tts

**VoxMel** · supported

- Apache-2.0 · [VoxDance-Lab/VoxMel-0.6B](https://huggingface.co/VoxDance-Lab/VoxMel-0.6B)

| Package | Task | Download source |
| --- | --- | --- |
| `voxmel_tts_06b_f16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxmel_tts_06b_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### voxtral_realtime

**Voxtral Mini 4B Realtime** · supported

- Apache-2.0 · [mistralai/Voxtral-Mini-4B-Realtime-2602](https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602)

| Package | Task | Download source |
| --- | --- | --- |
| `voxtral_realtime_bf16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxtral_realtime_q4_k` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxtral_realtime_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### voxtral_tts

**Voxtral 4B TTS** · supported

- CC-BY-NC-4.0 · non-commercial restrictions · [mistralai/Voxtral-4B-TTS-2603](https://huggingface.co/mistralai/Voxtral-4B-TTS-2603)

| Package | Task | Download source |
| --- | --- | --- |
| `voxtral_4b_tts_2603_bf16` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `voxtral_4b_tts_2603_q8_0` | Speech | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### wespeaker

**WeSpeaker ResNet34-LM** · experimental

- CC-BY-4.0 · [pyannote/wespeaker-voxceleb-resnet34-LM](https://huggingface.co/pyannote/wespeaker-voxceleb-resnet34-LM)

| Package | Task | Download source |
| --- | --- | --- |
| `wespeaker_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### whistle_asr

**Whistle ASR** · experimental

- Apache-2.0 · [Cactus-Compute/whistle](https://huggingface.co/Cactus-Compute/whistle/tree/b358ddadd89b7a713b5aa131f23032d3cca1b251)

| Package | Task | Download source |
| --- | --- | --- |
| `whistle_asr_f32` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### xtts_v2

**XTTS v2** · community

- [Coqui Public Model License 1.0.0](https://huggingface.co/coqui/XTTS-v2/blob/main/LICENSE.txt) · non-commercial restrictions · [coqui/XTTS-v2](https://huggingface.co/coqui/XTTS-v2)

| Package | Task | Download source |
| --- | --- | --- |
| `xtts_v2_gguf` | Download only | [onicubag/xTTSv2-GGUF](https://huggingface.co/onicubag/xTTSv2-GGUF) |
| `xtts_v2_gguf_q4_k_m` | Download only | [onicubag/xTTSv2-GGUF](https://huggingface.co/onicubag/xTTSv2-GGUF) |
| `xtts_v2_gguf_q8_0` | Download only | [onicubag/xTTSv2-GGUF](https://huggingface.co/onicubag/xTTSv2-GGUF) |

### yingmusic_singer_plus

**YingMusic-Singer-Plus** · supported

- CC-BY-4.0; [Stability AI Community License](https://github.com/ASLP-lab/YingMusic-Singer-Plus/blob/main/LICENSE-STABILITY) · additional conditions · [ASLP-lab/YingMusic-Singer-Plus](https://huggingface.co/ASLP-lab/YingMusic-Singer-Plus)

| Package | Task | Download source |
| --- | --- | --- |
| `yingmusic_singer_plus_gguf_f16` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |
| `yingmusic_singer_plus_gguf_q8_0` | Download only | [audio-cpp/audio.cpp-gguf](https://huggingface.co/audio-cpp/audio.cpp-gguf) |

### yue2

**YuE2** · supported

- 3B and VAE-RS x3: CC-BY-NC-4.0; RS-FTW 4.6B: CC-BY-NC-SA-4.0 · non-commercial restrictions · [m-a-p/YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B); [goldhub/YuE2-RS-FTW-4.6B](https://huggingface.co/goldhub/YuE2-RS-FTW-4.6B); [goldhub/YuE2-VAE-RS-x3](https://huggingface.co/goldhub/YuE2-VAE-RS-x3)

| Package | Task | Download source |
| --- | --- | --- |
| `yue2_main_bf16` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_main_q4_0` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_main_q8_0` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_rs_ftw_4_6b_bf16` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_rs_ftw_4_6b_q8_0` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_rs_ftw_4_6b_v2_bf16` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_rs_ftw_4_6b_v2_q8_0` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_vae_f16` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |
| `yue2_vae_f32` | Songs | [audio-cpp/Yue2-3B-GGUF](https://huggingface.co/audio-cpp/Yue2-3B-GGUF) |

### zipvoice

**ZipVoice** · community

- **Unclear** · [k2-fsa/ZipVoice](https://huggingface.co/k2-fsa/ZipVoice)

| Package | Task | Download source |
| --- | --- | --- |
| `zipvoice_distill_gguf` | Download only | [davidxifeng/zipvoice-gguf](https://huggingface.co/davidxifeng/zipvoice-gguf) |
| `zipvoice_distill_q8_0` | Download only | [davidxifeng/zipvoice-gguf](https://huggingface.co/davidxifeng/zipvoice-gguf) |

### zonos2

**ZONOS2** · community

- Apache-2.0 · [Zyphra/ZONOS2](https://huggingface.co/Zyphra/ZONOS2)

| Package | Task | Download source |
| --- | --- | --- |
| `zonos2_q8_0` | Download only | [Zyphra/ZONOS2-GGUF](https://huggingface.co/Zyphra/ZONOS2-GGUF) |

### zonos3

**ZONOS3-Mini** · community

- Apache-2.0 · [Zyphra/ZONOS3-Mini](https://huggingface.co/Zyphra/ZONOS3-Mini)

| Package | Task | Download source |
| --- | --- | --- |
| `zonos3_mini_ptq` | Download only | [Zyphra/ZONOS3-Mini](https://huggingface.co/Zyphra/ZONOS3-Mini) |
| `zonos3_mini_ptq_raw_reference` | Download only | [Zyphra/ZONOS3-Mini](https://huggingface.co/Zyphra/ZONOS3-Mini) |
