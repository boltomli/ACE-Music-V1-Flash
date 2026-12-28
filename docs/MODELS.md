# Choose an audio model

English · [简体中文](i18n/zh/docs/MODELS.md) · [日本語](i18n/ja/docs/MODELS.md) · [한국어](i18n/ko/docs/MODELS.md)

For a first song, start with **Flash**. For narration or a sound effect, choose a model in the corresponding group. The model determines which inputs you see.

## Music

| Model | When to use it |
| --- | --- |
| **Flash** | The default for a wide range of genres, detailed prompts and experimental sounds. Listen as Flash generates. |
| **YuE2** | Try Mandarin pop with melody and chords, melody alone or no ABC score. |
| **ACE-Step 1.5** | For covers or new arrangements. Start with the 4B LM and XL SFT, or choose Turbo for fewer steps. |
| **ACE-Step 1.0** | Generate directly from tags and lyrics, without a music language model. |
| **ACE Music V1, V1.1 Preview** | [Made online](APP.md#songs-made-online) with your own API key and billed per song. No download or graphics card. |

For a [cover](COVER.md), choose **ACE-Step 1.5** to work directly from a recording. Choose **Flash** to edit the melody or chords before generating, or **YuE2** to follow the melody and let the model choose new chords. Flash and YuE2 can use SheetSage2 to transcribe a recording if you have no ABC score. SheetSage2 is a transcription tool. ACE-Step 1.0 generates new music only.

## Optional audio.cpp models

| Task | Model and install ID | What to enter |
| --- | --- | --- |
| Music | Flash GGUF · `flash-q4`, `flash-q8`, `flash-f16` | Describe the song and add lyrics for vocals. Leave length blank on the recommended build for a full song. Q4 has the smallest download. |
| Text to speech | Kokoro 82M · Q8_0 GGUF | For English narration, try `af_heart` at speed 1. The model is 181 MiB and offers 54 voices. |
| Text to speech | Supertonic 3 · `supertonic` | Enter the exact words to read. Choose a voice and speed. The default recipe uses the CPU. |
| Sound effects | MOSS-SoundEffect v2 · `moss-sfx` | Try “Rain on a train window, distant thunder”. Exclude voices with the negative prompt and set the length in seconds. |

The built-in C++ backend runs Flash. **audio.cpp** uses its own engine and weights. For LoRA, editable scores, retakes or covers, use a native model that supports the feature. Other text-to-audio families may need a new recipe or input mapping.

## Install and switch

Search the **Model library** in Setup by name or package ID. **More filters** narrows it by ability, language, size, license or status. Language tags describe a family. Check the selected variant for exact voice support. Open **Licenses** below your selection or in the running model menu to review terms. The index distinguishes generation recipes from downloads and flags unclear terms. [Model packages and licenses](catalog/models.md)

1. Open **Setup → Model files**. The **ACE Music** group at the top contains the native models. In the **Model library** below, choose what the model is for, such as **Songs**, **Speech** or **Sound effects**. Cards marked **Download only** save files without enabling generation.
2. For narration, select **Speech → Kokoro 82M → Q8_0 GGUF** and click **Download and install**. The first install includes the shared engine. If you selected several models, choose **Kokoro 82M** under **Start with** and click **Start**.
3. In the editor, choose **Speech**, enter text, select a voice and click **Generate**. To switch, choose an installed model when the queue is empty and confirm the restart. Each tab keeps its draft. All three share the library.
4. If a model is missing, check the model folder, installed build and device support. A model selected by a command-line launch flag stays locked until you restart the service without that flag.

![Kokoro selected in Setup, with the engine and model ready to download](images/setup-kokoro.png)

![Kokoro on the Speech tab with a completed 49.2-second narration ready to download as FLAC](images/kokoro-speech.png)

The same library holds the image models that draw artwork and the video models that make clips. See [Image models with sd.cpp](SDCPP.md).

[audio.cpp](AUDIOCPP.md) · [Installation](INSTALL.md)
