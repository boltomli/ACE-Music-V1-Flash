---
name: models
description: Before you recommend, install or change a model, or when somebody asks what this computer can do
---
# Which model for what

list_models tells what there is, what is installed and what fits this computer. It is always right; the lines here help to choose. Sizes are downloads.

## Songs
| Model | Good for | Length | Size, licence |
| --- | --- | --- | --- |
| Flash | nearly everything; plays while it is made; the only one with remix, retake, replaced parts, and the singer or style of another song | up to 600 s | about 13 GB, Community License |
| ACE-Step 1.5 | covers straight from a recording, and new arrangements | 10 to 600 s | 20 GB with XL SFT and the 4B language model, 7.7 GB with Turbo and 0.6B; MIT |
| YuE2 | Mandarin pop, covers from a melody | up to 360 s | 7.8 GB, non-commercial with exceptions for individual creators |
| ACE-Step 1.0 | plain songs from tags and lyrics | 10 to 240 s | 8.3 GB, Apache-2.0 |
| Flash GGUF (audio.cpp) | the smallest Flash; new songs only | up to 600 s | flash-q4 4.9 GB, flash-q8 6.8 GB |
| ACE Music V1, V1.1 Preview | computers without a graphics card; every song is billed; V1.1 also makes covers | 30 to 360 s | online |

ACE-Step 1.5: start with XL SFT and the 4B language model. Turbo takes 8 steps instead of 50 and is much quicker.

## Pictures and clips
- FLUX.2 klein 4B (5.3 GB, Apache-2.0): recommended, quick, photographs and art.
- Z-Image-Turbo (6.7 GB, Apache-2.0): realistic, natural light.
- Anima Turbo (5.6 GB, non-commercial): anime.
- Qwen-Image (18.0 GB, Apache-2.0): follows long descriptions closely.
- FastWan 2.2 5B (10.5 GB, Apache-2.0): recommended for clips; five seconds, 832 × 480.
- LTX-2.3 distilled (25.6 GB): clips with the most detail, less movement; 16 GB of graphics memory or more. Commercial use is free up to a revenue limit.
- MiniMax H3 Flash (33.1 GB): clips with sound of their own.
- Online clip models such as Seedance 2.6, Kling 4.0, Wan 3.0 and Veo 3.1 Fast need the user's key and are billed for each clip.

## Voices and sounds
- Speech: Kokoro 82M (0.2 GB, Apache-2.0, 54 voices, several languages); Supertonic 3 (0.5 GB, runs on the processor).
- Sound effects: MOSS-SoundEffect v2 (4.0 GB, Apache-2.0).
- Stems, other voices, lyrics and notes: see the guide 'voices-and-stems'.

## Language models on this computer
Qwen3.5 4B (2.7 GB) for little memory, Qwen3.5 9B (5.7 GB) recommended, Qwen3.8 27B (16.6 GB), Qwen4 35B-A3B (35.2 GB) with the best lyrics in our trials. The user chooses which one the assistant runs on.

## What a small graphics card can do
- 6 to 8 GB: Flash. The service chooses a smaller precision by itself, and at 6 GB it renders after writing, so there is nothing to hear until the end. YuE2 from 8 GB. FLUX.2 klein and FastWan at 480p.
- 10 to 12 GB: Flash with ease.
- 16 GB: also LTX-2.3 and MiniMax H3 Flash, with patience.
- 24 GB: everything here, and MiniMax H3 Flash 768p.
- No graphics card: songs and clips online with a key; speech with Supertonic.
- Mac with Apple silicon: Flash, ACE-Step and YuE2 run. Clips take very long there, so an online model is better.

## How to choose
1. What is installed and can do it comes first, even if another would be a little better.
2. If something is missing, propose one model: the recommended one, unless the wish or the memory speaks against it. Say its size.
3. If the user wants to sell the result, name the licence and leave out the non-commercial ones.
4. install_model downloads after the panel has asked. Large ones take long; the user can go on in the meantime.
5. If the user has the files already, use_model_folder looks in the folder they name; the service then starts again.
6. use_model chooses the installed model for a kind of work. Only another music model restarts the service: change it when no song is being made.
