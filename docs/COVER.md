# Make a cover

English · [简体中文](i18n/zh/docs/COVER.md) · [日本語](i18n/ja/docs/COVER.md) · [한국어](i18n/ko/docs/COVER.md)

Drag a library song into **Reference song** and describe the arrangement you want. You can also run `acemusic run "Jazz trio" --cover song.wav -o cover.flac`. The active model determines how it follows the song.

- **ACE-Step 1.5 and XL** use both 5 Hz music codes and continuous audio features from the recording. For a native 1.5 song with a compatible checkpoint, the service reuses the saved codes. No SheetSage2 setup is needed. The duration rounds up to a whole second, with a minimum of 10 seconds and a maximum of 600. A shorter duration uses the start of the recording.
- **YuE2** uses the song's ABC score, transcribed by SheetSage2 if needed. Melody-only mode lets the model choose new chords. Select melody and chords to keep the score's chord symbols. The default cover length rounds up to a whole second, capped at 360 seconds. Enter `-1` to let the model choose the ending.
- **Flash** follows an editable ABC score. **ACE-Step 1.0** does not support covers.

## Cover from a score with Flash

A cover keeps a song's melody and chords and changes everything else: style, instruments, voice, lyrics. The model plans the new song from your description, then follows a musical score you give it instead of writing its own, and writes the music from there. The score's tempo, key and metre go into the plan. Enter a BPM to sing it at another tempo.

**On the page**: upload the song with **Upload audio** in the library (or pick a song you made), open it and press **Make a cover**. An uploaded song takes its title, lyrics and description (comment) from the file's tags when it has them; otherwise they stay empty, and you can write them in the song view. The first time, the page shows how to install SheetSage2 (below) and asks for its folder; **Check** runs it once to confirm. SheetSage2 then turns the song into a score, which is kept with the song and opens in the score panel, where you can play and edit it. A song this model made with a score uses its own. Then drag the song from the library onto **Reference song** in Create (its lyrics fill an empty lyrics field), write a description, and press **Generate**: the cover follows the score and is as long as the song. A song is transcribed once: dragging it in again, or generating again, reuses its score, and the reference stays when the page is reloaded. A score from elsewhere can be pasted with **Paste ABC** on **Reference song**, or dropped there as an `.abc` file.

The rest of this section does the same from the command line.

**1. Install SheetSage2 and turn the song into a score.** [SheetSage2](https://huggingface.co/m-a-p/SheetSage2) is downloaded and run by you; this repository does not include it. It needs access to its repository and to its [MERT-v2-FullSong](https://huggingface.co/m-a-p/MERT-v2-FullSong) encoder on Hugging Face (about 2.7 GB together), Python 3.10 or 3.11 and FFmpeg. Its weights are CC BY-NC 4.0 (non-commercial). Keep it in a folder of its own, laid out as the page expects:

```sh
mkdir sheetsage2 && cd sheetsage2
hf download m-a-p/SheetSage2 --revision fc5537d158e6045d5f45b3410c831fce638ca4c1 --local-dir SheetSage2
hf download m-a-p/MERT-v2-FullSong --revision ef3b0e441d17b9f6ecd3b031d8d6d2d8f25fc683 --local-dir MERT-v2-FullSong
python3.11 -m venv .venv
.venv/bin/pip install torch==2.8.0 torchaudio==2.8.0 -r SheetSage2/requirements.txt
.venv/bin/python SheetSage2/infer.py song.mp3 --output cover-score
```

Both downloads name a revision. SheetSage2 checks the SHA-256 of MERT-v2's code and weights against the revision its `config.json` names (`base_model_revision`) and refuses any other with "MERT-v2 parent integrity check failed"; MERT-v2's main branch has moved on since (`modeling_mert2.py` changed on 2026-12-20). `acemusic sheetsage2 FOLDER` reports an encoder of another revision and the command that replaces it. They are the revisions `acemusic setup --sheetsage2` installs (`acemusic/data/addons.json`).

On Windows the same steps are `py -3.11 -m venv .venv`, `.venv\Scripts\pip install ...` and `.venv\Scripts\python SheetSage2\infer.py ...`.

The service runs SheetSage2 in that environment, one process per song (`acemusic/cover/sheetsage2_runner.py`), so its dependencies never mix with this package's. On a GPU it needs memory beside the music models: about 6 GB peak on an H100 by SheetSage2's own measurement.

On NVIDIA, install PyTorch from its CUDA index as the SheetSage2 card shows. On a Mac, PyTorch from PyPI works and `--device mps` uses the GPU: on an M5 Max a 60-second song took 9 to 11 s on Metal and 23 s on the CPU, after 3 to 23 s of loading, and both gave the same score (FFmpeg 7.0 from Homebrew).

Full mode, as above, writes the score layout the model was trained on: a vocal and an instrumental voice, with chord names. Transcribing a song this model made gave back its own score in 30 of 31 vocal bars. `--melody-only` leaves the chords out, which gives the accompaniment more freedom. Listen to the song while you look over the score: transcription mistakes carry into the cover.

**2. Generate the cover** from `cover-score/score.abc`:

```sh
acemusic run "Acoustic folk, fingerpicked guitar, soft female vocal" \
  --score cover-score/score.abc --duration 185 --lyrics-file lyrics.txt -o cover.flac
```

`acemusic run "…" --cover song.mp3` does both steps at once: it uploads the song, has SheetSage2 transcribe it (after `acemusic sheetsage2 FOLDER` has set it up), and makes the cover as long as the original.

Give `--duration` the length of the original song. A cover made this way and transcribed again kept the vocal pitches in 30 of 31 bars and the chords in all of them. On the page, an imported or edited score can also start a cover: **Generate audio** then makes a new song from the form. Over HTTP, `POST /api/library/upload` takes an audio file as the body and adds it to the library, `POST /api/sessions/{id}/score` returns a song's score (transcribing it with SheetSage2 when it has none), and that ABC goes as `score` with the other fields of `/api/sessions`.

## Continue or re-render an uploaded song

An upload is audio only. The optional audio encoder turns it into what Flash works with, an audio latent and music tokens, so **Edit this song** works on it:

The first edit on the page offers to download it (4.4 GB) and goes on when it is there. It can also be selected as **Audio encoder** on the setup screen of the desktop app. On the command line:

```sh
acemusic setup --audio-encoder
acemusic upload song.mp3
acemusic edit SONG_ID --description "Folk, male vocal, acoustic guitar" --lyrics-file words.txt
acemusic encode SONG_ID
acemusic retake SONG_ID --at 30 -o continued.flac
acemusic rerender SONG_ID --hissyfilter 1 -o again.flac
```

On the page, open the uploaded song and use **Edit this song**: the first edit encodes it. Fill in the description first: a new version cannot be made without one. The description and lyrics also help the tokenizer. They can change after encoding, and new versions use the current text.

- `retake` keeps the recording up to the cut and generates the rest. `rerender` keeps the music tokens and makes all of the audio again. It also works on generated songs.
- The tokens are an estimate of the recording. A re-render follows its melody, harmony and timing but isn't a copy, and voices and details change. Its tempo and key aren't measured, so the plan leaves them out.
- Songs of up to 600 seconds can be encoded. Encoding waits for a running song. If the GPU has no room for it next to the loaded models, the service unloads them and loads them again afterwards.
- On an RTX 3090, a 60-second song took 10.4 seconds to encode with the models loaded. Tokenizing a 60-second latent peaked at 4.7 GiB of GPU memory, and a 224-second one at 6.1 GiB.
- The encoder runs with MLX on Apple silicon and with PyTorch elsewhere. On one 60-second song the two gave the same token for 96.1% of the frames. On an M1 MacBook Air with 16 GB, encoding a 61.4-second song took 86.0 seconds. A Mac with less than 24 GiB of memory unloads the models before it encodes.
- The tokenizer adapts the BF16 language model, so setup downloads `lm/` (3.9 GB) when it's missing.

**Hissyfilter** comes with the same setup. It's an optional filter behind the audio decoder, off by default, for any Flash song: use the switch next to the DiT settings, or `--hissyfilter` with a strength from 0 to 1. It needs the PyTorch or MLX audio backend. Restart the service after installing it.

The weights are the [MS2 latent encoder](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-MS2-Latent-Encoder), the [LM audio tokenizer](https://huggingface.co/HoppouAI/ACE-Music-v1-Flash-LM-Audio-Tokenizer) and the [Hissyfilter](https://huggingface.co/mcnameface/ACE-Music-v1-Flash-hissyfilter), under the ACE Music v1 Flash Community License. Their pages add that all three are for research, learning and personal use only.
