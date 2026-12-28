# Changelog

English · [简体中文](i18n/zh/docs/CHANGELOG.md) · [日本語](i18n/ja/docs/CHANGELOG.md) · [한국어](i18n/ko/docs/CHANGELOG.md)

Notable changes to ACE Music V1 Flash. Versions follow [Semantic Versioning](https://semver.org).

<a id="unreleased"></a>

## Unreleased

## 0.4.3

- **A pet on your desktop.** Minimize or close the window and a pet takes its place: it dances to the beat, falls asleep, grows with the music you hear, and each of the 24 kinds has a moment of its own. Yours hatches from an egg, with a number, colors and clothes that hardly anybody else has. A mini player does the same job without the fur. See [The desktop pet](APP.md#the-desktop-pet).
- **Quit completely, and a menu in the menu bar.** Closing the window of the desktop app no longer ends it. **Quit Completely** ends the app, the service and the models at once; it is in the menu of the icon in the menu bar or the tray, next to **Open**, **Settings** and **Check for Updates**. See [The desktop window and the tray](APP.md#the-desktop-window-and-the-tray).
- **Downloads find their way.** When Hugging Face, GitHub or PyPI cannot be reached or crawls, ACE Music takes a mirror by itself, goes on where the download stopped, and checks every file. It covers models, engines, Python packages and updates; choose the source yourself in Setup or Settings. See [Download sources](INSTALL.md#download-sources).
- **Windows with an NVIDIA card: the language model starts again after an update.** After the update from 0.4.1 to 0.4.2 the warm-up could stop with "Failed to find C compiler". The compiler comes with the installed packages, and it is now found when they belong to an earlier version.
- **Lyrics and descriptions written on your computer.** **Simple** makes a whole song from one sentence. In **Advanced**, **Expand** writes a description out, tags are one click away, and **Write lyrics** or **Change lyrics** works on the words. It runs offline with a model from Setup, with ACE-Step 1.5 itself, or with Ollama and LM Studio. See [Write lyrics and descriptions](APP.md#write-lyrics-and-descriptions).
- **One bar for reference songs.** Reference song, singer and style are chosen in one place, each says what it does, and a chosen song is shown as a card that says **Cover**, **Singer** or **Style**.
- **Generation settings in one window.** What to generate, the plan, the sound and the advanced values stand in groups, each model shows only what it has, and the line in the form names what you changed. See [Make a song](APP.md#make-a-song).
- **An assistant in the editor that runs on your computer.** Say what to change in your project; it works with the same language models, without the internet. See [AI assistants](APP.md#ai-assistants).
- **Tracks as in a video editor.** The editor's timeline has an **Add track** button for video, text, effects and sound. Tracks are dragged up and down by their names, texts, pictures and effects lie in any order, and a clip dropped between two tracks gets one of its own. See [Tracks, masks and effects](APP.md#tracks-masks-and-effects).
- **Effects, masks and keyframes.** 21 effects on tracks of their own, six shapes of masks for every clip, nine blend modes, flip and crop, and keyframes for position, size, rotation, opacity, volume, color and the strength of an effect. Clips and masks are scaled and turned with handles on the picture. Agents can use all of it through `acemusic project edit`.
- **Stems, notes and voices in the editor.** The Studio is no longer a page of its own. Separate a song, edit the notes of a stem, transcribe its words and change its voice under the same timeline as your videos and texts, with a mixer, and save the mix as a new song. See [The Studio](APP.md#the-studio).
- **The basics of cutting.** Ripple, markers, freeze frame, replacing a file, turning clips off, copying a look, volume drawn on the clip, five ways to go from key to key, guides on the picture, four more shapes, a background color, full screen, and outline, spacing and more for texts. See [Cut and arrange](APP.md#cut-and-arrange).
- **The editor works like CapCut.** Transitions lie on the cut and are dragged there; the main track closes its gaps; videos carry their own sound; reverse, mirror, rotate, animations, groups, ranges, split mode and preview axis are new; menus, panels and shortcuts are where CapCut has them, with its Final Cut Pro X and Premiere Pro sets. See [Transitions](APP.md#transitions).
- **Compound clips, captions and more from CapCut.** Make one clip of several and open it with a double click. Speech and lyrics become captions with a model on this computer. Also new: speeds from 0.1 to 100 times and along a curve, automatic beats, masks drawn with a pen, recording your voice, and shortcuts of your own. A clip that is played faster or slower now keeps its pitch; **Pitch follows speed** brings the old sound back. See [Cut and arrange](APP.md#cut-and-arrange) and [Captions](APP.md#captions).
- `acemusic remix` and **Remix** under **More** make a song again in another style, with its melody and words, a new tempo and, if you like, new chords. See [the CLI guide](CLI.md#remixes).
- A new song can take its singer from one song and its style from another: `acemusic run --voice` and `--style`, or **Singer** and **Style** in Create. `acemusic reference` chooses the passage. See [the CLI guide](CLI.md#voice-and-style-references).
- With staged loading on vLLM, the process of the language model could stay behind after a song and keep graphics memory, until the next song ran out of it. It is ended with its worker now. Thanks to [@GootGame](https://github.com/GootGame) and [@hexwander](https://github.com/hexwander).
- Setup on Windows goes on when uv's download folder is a broken link, or when PowerShell is not in `PATH`. With `ACEMUSIC_RUNTIME_DIR` the downloads go to that folder too, not to the system drive. Thanks to [@ychph](https://github.com/ychph).
- A missing description, or one that is too long together with the lyrics, is shown next to **Generate** and no longer as a failure to report. Thanks to [@sep-zxy](https://github.com/sep-zxy).
- **Report a problem** no longer opens an error page of GitHub when the log is long.
- The service no longer keeps a processor core busy while it waits for something to do. A start of the desktop app that takes long no longer ends with "the service did not start" while the service is still starting.

## 0.4.2

- **One editor for sound and picture.** **Editor** opens a timeline with as many tracks as you need: songs, stems, speech, sounds, videos, pictures, texts and the 41 themes. Cut, move, fade, change speed and color, mix with tone, compression and reverb, and export MP4 or WAV. Music videos and the mix of the Studio open there too, and earlier cuts are carried over. See [The editor](APP.md#the-editor).
- **Make clips on the timeline.** Speech, sounds, music, pictures and videos are made where you need them, with the model you choose. A video can go on from the last one.
- **Agents can edit with you.** `acemusic project` lets several agents work on one project at the same time while you watch and edit along. They see the picture, draw with code and take back only their own changes. The commands are in [the agent skill](../skills/acemusic/SKILL.md#edit-a-film-on-many-tracks).
- **MiniMax H3**, an open video model that makes sound along with the picture, runs on this computer in three sizes of work: H3 Flash at 480p or 768p, and the full model. It is also offered online through fal, OpenRouter, Replicate and WaveSpeed, with H3 Max at the first two.
- Uploaded songs: the first edit on the page offers to download the audio encoder and goes on when it is there. Before, a browser named only a command.
- Models can be added in Setup while the service runs. Before, every new file waited for the service to stop, and the audio encoder could not be installed on Windows (error 33). The service is stopped only when a file it uses is replaced, and never while it makes a song.
- Without a key for the ACE Music API, Spin, covers and edits lead to the place where it is entered instead of showing an error to report. With a music model on the computer, the same place leads back to it, and Setup no longer offers **Use online**, which switched to the online model without asking. Models on this computer never need a key.
- A description and lyrics that are too long together are no longer called a missing description. A melody without a key line can be sent to the ACE Music API.
- YuE2 fits on 8 GB graphics cards. Its language model and its acoustic model now take turns on cards with less than 12 GB, with the same result. Before, both were loaded at once and an 8 GB card ran out of memory at the first song. Smaller cards are told so before anything is loaded.
- On Linux, FFmpeg and other programs of the system no longer load a library of the AppImage after an update, or when ACE Music was started from another AppImage. Covers could fail there with an undefined symbol in `libcurl`.
- The page, the desktop app and Setup are available in German, translated by [@bapcules](https://github.com/bapcules).
- When a picture or a video clip cannot be drawn, the page says why, for example that a buffer did not fit in memory. Before, it showed only `exit status: 1`.
- A download started right after another one or right after the service ended no longer says now and then that the models folder is in use.
- Updates keep what is already installed. The audio.cpp engine and the Python packages are used again when the new version needs the same ones, so an update takes seconds and works offline. Before, every version installed both again.
- Replacing or inserting a part no longer fails with "The language model keeps ending the song inside this section". When new attempts end early again and again, the part is written to its full length anyway.
- A cover follows the tempo you enter. The score it sings from is moved to that tempo, and its length with it. Before, only the plan had the new tempo and the music kept the original one.
- A picture or video model that needs more memory than a Mac has is refused before the download, with both numbers.
- A song that was deleted elsewhere is closed with a clear message, instead of “unknown session or range”. Covers find the SheetSage2 add-on in the models folder without another setup. Closing the program during the warm-up is no longer logged as a failure.

## 0.4.1

- **Songs made online by ACE Music V1 and V1.1 Preview.** The [ACE Music API](APP.md#songs-made-online) runs both with your own API key, without a model or graphics card on your computer. Enter the key in **Settings** › **Providers** and choose the model in the model menu. Songs play while they are made and are kept in the library like any other. Spin works with them too, and is careful with what it orders. From a terminal: `acemusic service start --model acemusic-api`. Without a model on the computer, the page and Setup now show this way in, and assistants connected through `acemusic mcp` ask before they order a song. Each song is billed to your key.
- Download and `acemusic export` can save a song, or one stem, as Ogg Vorbis (`.ogg`). It is 48 kHz stereo, like FLAC, MP3, WAV, M4A and Opus.
- Uploaded songs can be continued and rendered again. The optional audio encoder (`acemusic setup --audio-encoder`) turns an upload into latents and music tokens with `acemusic encode` or on its first edit in the page. `acemusic rerender` makes a finished song's audio again from its tokens. The encoder runs on PyTorch and on MLX. See [Covers](COVER.md).
- Part of a finished song can be replaced, with new lyrics if you like. Music can also be inserted, or a part cut out. Use `acemusic replace` or **Edit this song**, where you select the part on the waveform. All audio outside the joins stays the original's. `acemusic rerender --strength` and **Variation strength** set how far a new rendering moves from the song, and `retake` takes new lyrics. PyTorch and MLX audio only. See [the CLI guide](CLI.md).
- The Hissyfilter is an optional filter after the audio decoder, off by default, for any Flash song. `acemusic setup --audio-encoder` installs it. Use the switch next to the DiT settings, or `--hissyfilter`. PyTorch and MLX audio only. See [Covers](COVER.md).
- ACE-Step, YuE2 and audio.cpp refuse `--hissyfilter`. The filter runs only after the Flash audio decoder.
- ACE-Step 1.5 songs no longer get stuck repeating one sound or a short passage as often. Before the music, its language model now writes a full plan: a description of its own, tempo, key, meter, language and length, as in the original ACE-Step 1.5. Values you enter are kept. A song made without streaming that still gets stuck is written again from an earlier point or from the start. It also draws the music codes the way the original does in practice, without a top-p limit: that limit was what got many songs stuck.
- ACE-Step 1.5 can make songs without thinking: turn off **Thinking** on the page, or use `--no-think` or `"think": false`. The language model then writes only the plan, and the DiT makes the whole song from it.
- Streamed ACE-Step 1.5 songs sing their lyrics in order. The DiT used to get only the music codes of the current window together with all of the lyrics, and sang later lines too early. Every window is now made as part of the whole song.
- ACE-Step 1.5 on a Mac that uses 4-bit weights (4B language model, less than 24 GB of memory) follows the description and lyrics again: the first six layers of the language model stay at 8 bits, for 0.3 GB more memory.
- With a score, Flash keeps to the time signature, tempo and key you enter. They now stand in the header of the score as well as in the plan. Before, only the plan had them, and the score could still be written in the time signature, tempo or key usual for the style.
- Smaller fixes. An exported `.opus` file dropped on the page is taken as audio. The desktop app asks where to save M4A, Opus and Ogg files before it makes them, as it does for the other formats. Hearing the original around a cut follows the volume and mute of the player. The button that exports the inputs of a song is off, and says why, for versions whose inputs cannot be exported. Studio finds the sections of long songs with far less memory.

## 0.4.0

- **Artwork drawn on this computer.** **Change artwork** draws new covers for a song with one of 39 image models, from FLUX.2 klein and Z-Image-Turbo to Stable Diffusion, in twelve styles, with a scene suggested from its title, description and lyrics. The models are in the same library as the audio.cpp ones, with the same search and filters; they run through stable-diffusion.cpp, without Python, and give way to songs. [Engine versions](SDCPP.md#update-or-roll-back) stay side by side, so you can update and go back, and you can add models of your own. In [music videos](APP.md#music-videos), three themes are made of the pictures, and one button draws a set that follows the lyrics. `acemusic picture` does the same from a terminal. See [Artwork](APP.md#artwork).
- **Music videos.** **Video** in **Current song** turns any finished song into a film drawn from the song itself, with 41 themes, three filters, three shapes and your choice of colors, and saves the whole song or its best 15 to 60 seconds as an MP4. In the **Real data** themes everything on screen is the song's own notes, tokens and latent. In **Flash writing a song**, the notes, the token numbers and the waveform are the real ones. Themes need no video model, download or FFmpeg. See [Music videos](APP.md#music-videos).
- **Video clips made by a model.** **Visuals** › **Video** now has two clearly separate ways: **Made by a model** and **Drawn from the sound**. For the first, FastWan 2.2 or LTX-2.3 makes clips of five seconds on your computer, from words or from a picture, and they are cut to the song's sections and beats. Choose the model in place: Seedance, Kling, Wan or Veo online, or one of this computer with its download. The API keys of six providers, fal.ai first, are entered in **Settings** › **Providers**. A **Style guide** with 48 example pictures helps to write the description, and a clip can begin and end with a picture of yours. `acemusic picture --video` and `acemusic video --clips` do the same from a terminal. See [Video clips made by a model](APP.md#video-clips-made-by-a-model).
- **Spin.** New songs one after another, changed while you listen. Start from a disc or a song you have; the ingredients stand in the middle of the player: genres and instruments with a level, a vibe between dark and bright, calm and energetic, the voice, the speed, the lyrics, and songs of your library from inspiration to cover. The next song is written from the new mix at once. Mixes can be saved and gone back to, a timer stops it, and one button saves a song's best 15 seconds as a tall clip. Lyrics come from written lines in Chinese or English, so no other model is needed. The next song is always written ahead, and pressing **Next song** early never stops the music. A dial sets the speed; key, rhythm and tags of your own can be chosen; the picture behind moves with the drums, and one button leaves only that picture and the music.
- **Music videos you can cut yourself.** A timeline with the video and the sound: split, drag, reorder and undo, put in your own pictures and videos, and export up to 4K. Choosing themes in order still arranges the film by itself. A song playing in Spin becomes a music video with one click, and `acemusic video` makes one from a terminal.
- **AI assistants.** **Settings** finds ChatGPT, Claude, Cursor and Gemini CLI on this computer and connects them with one click, so that they can write songs and make music videos for you. See [AI assistants](APP.md#ai-assistants).
- **Visuals tab and a library of everything.** **Visuals**, beside **Songs**, **Speech** and **Sounds**, makes artwork and music videos for any song. Pictures and videos now stand in the library beside the songs, which can be filtered by kind and by model.
- **Download several songs at once.** **Select** in the library now also downloads the chosen songs as one ZIP, in the format you download songs in.
- **Settings in nine groups, and problems reported in one step.** **Settings** › **Logs and feedback** shows the log. When something fails, **Report a problem…** opens a GitHub issue already filled in with the error, your system and the log. You read and submit it yourself; your name, folders and keys are removed first.
- **Easier to use.** The page fits phones in every language, Arabic reads from right to left throughout, and the keyboard stays inside full-screen pages. When the local service stops, the page says so and reconnects by itself.
- Flash can load a LoRA for its DiT, alone or next to a language model LoRA. Choose either in the **LoRA** dialog, or start with `--dit-lora` and `--dit-lora-scale`. PyTorch and MLX audio only.
- Studio finds the lyrics aligner for transcription again.
- On Windows with two AMD GPUs, the larger one is chosen, and the language model precision you choose is used.
- On PyTorch in low-VRAM mode, new descriptions and lyrics are encoded faster when the computer has about 13 GB of free memory. With less, nothing changes.
- The waveform of a song keeps one scale while it loads or is being made, instead of shrinking with every piece that arrives.
- The desktop app notices when the service of an earlier version is still running and offers to restart it, instead of showing the earlier page.
- In Setup, the button at the bottom downloads the chosen models, with their size, and becomes **Start** when they are here; the line beside it names what is missing. Before, **Start** stayed grey and the download was below the whole library. The links from artwork and video open Setup on those models. Where **Speech** and **Settings** have no download button, they say where to open Setup.

## 0.3.4

- After an update, the desktop app shows once what is new before it starts.
- Select several songs in the library, with Shift+click for a range, and delete them together.
- After regenerating from a point, loop the seconds around the cut and switch between the new take and the original. A retake without a score can also use the duration on the left.
- On iPhone and iPad, songs play in Safari when the ring/silent switch is set to silent.
- When preparing a model's environment fails, Setup shows the last lines the installer printed instead of saying the download did not finish, and keeps them in `setup.log`.
- ACE-Step 1.5 on PyTorch decodes long songs in 10-second tiles. In staged mode it releases the DiT first, and CUDA now honors that mode when low-VRAM mode is off.
- Text typed about a song is saved to that song, even when you open another one while typing.
- **Save as a new version** in the Studio keeps the notes you hear when a track plays its MIDI.
- MIDI files that start faster than 120 BPM keep their tempo, and covers read scores that write `K:D minor` or `Q:60`.
- On Linux and macOS, streaming passes audio between ACE Music's processes in shared memory instead of temporary files. Set `ACEMUSIC_AUDIO_IPC=file` to go back to files.
- Flash runs faster on the Moore Threads MTT S5000, and the [setup guide](MUSA.md) and measurements are updated.
- The manual SheetSage2 steps name the revisions that work together, and the check says how to fix a folder that has another one.

## 0.3.3

- **The Studio** splits any finished song in the library into stems and lets you work on them. Choose from HTDemucs (4 or 6 stems), BS-RoFormer, Mel-Band RoFormer, DBS (music, speech and effects) and DeFormer (12 stems). Then transcribe a track to MIDI and edit it in a piano roll, transcribe the vocal's lyrics, change the vocal's voice, or replace it with synthesized singing on new words. Export a track, the mix or the notes, or save the result as a new song. The models run through audio.cpp; install them from Setup, where each one shows its license. See [The Studio](APP.md#the-studio).
- Long Studio tasks show a progress bar that counts the model's chunks and estimates the time left, and **Cancel** stops them within a second. Stems are kept with the song as Opus.
- On macOS, the downloaded app is no longer reported as damaged. macOS asks once to confirm opening it (**Open Anyway** in Privacy & Security). If macOS is asking for access to a model folder in Downloads, Documents or Desktop, the loading screen now says so.
- The desktop window reopens at its last size and position.
- Reference song takes an upload button, dropped WAV and other audio files, and a pasted or dropped ABC score, which is kept across reloads.
- Export the score as ABC text or as the drawn staff. Scores in 6/8 and cut time play at the tempo they state, and the piano roll draws its bar lines in the score's metre.
- When the model chooses them, the plan's tempo, key and metre follow its own score. Moving a score to another key keeps chord spellings, key modifiers, repeat bars and inline voices valid.
- Each song in the library can have a comment, which library search also finds.
- When vLLM's engine stops, the song ends with an error instead of waiting forever. A missing tinytag is reported by name. A native install checks that a Python found next to it can run ACE Music before skipping runtime setup.

## 0.3.2

- Playback and WAV, FLAC and MP3 exports interpolate corrupt stretches of up to 100 ms per channel. Longer gaps report their location. The original recording stays intact.
- Desktop exports now allow up to 30 minutes for the service to prepare the file before the transfer begins.
- Editing a piano roll note preserves the pitch of later notes affected by its accidental. Drop an exported inputs JSON file on the page to reuse the settings.
- On Linux, Flash uses native vLLM sampling when the detected CUDA compiler lacks `--compress-mode`. Windows asks the system to return DLL load errors to the worker without a blocking dialog.
- When a model switch fails and the previous selection is restored, the page shows a notice and the service log path when available.
- On ROCm, Flash falls back to the native Qwen3.5 adapter when vLLM lacks the AMD implementation. This lets Flash start on builds such as vLLM 0.33 for Hygon DCUs.
- The new [Hygon DCU guide](HYGON_DCU.md) covers manual setup and song generation on Linux with DTK 26.10 or 26.04.

## 0.3.1

- Playback processes finished audio in four-second blocks to keep temporary memory use down. On NVIDIA GPUs, low-VRAM mode reuses decoder buffers within each request and releases unused blocks when the request ends.
- The player skips redundant waveform and library updates. The playback bar now glows steadily while a song plays.
- Browsers that reject 48 kHz output or cannot load the audio worklet can fall back to the device sample rate or buffered playback. Seeking in buffered mode reuses audio already received. Waiting for playback permission no longer stalls song updates.
- When a batch returns incomplete results, affected songs now report an error instead of leaving the queue waiting. Audio Retake reads only the prefix and overlap it needs.
- Flash accounts for the selected NVIDIA card when choosing a plan. NanoVLLM now rounds the window penalty like PyTorch on CUDA.
- Playback no longer queues behind exports or score transcription. If Web Audio is silent, open the system player on a completed or stopped song to listen to an MP3.
- Narrow touch screens keep playback controls in view. Controls use the selected language while the score renderer loads. Uploaded songs show their duration and any tempo, meter and key available in the score.

## 0.3.0

- Create songs, speech and sound effects in one workspace. Browse the optional audio.cpp catalog by family, language and size. Review licenses before downloading and in the model menu.
- Resolve common downloads offline and use the macOS system proxy. Keep compatible custom builds when reopening Setup. Switching interface language preserves drafts and voice choices.
- Reduce motion in Settings. Cancelling Flash or ACE-Step 1.5 now sends the complete request ID to vLLM.
- When updating, wait for the local service port to close even if the model stops answering during shutdown. If shutdown fails, the dialog shows the command error.
- Windows waits for the service process to exit before replacing its executable. If installation fails, choose **Check for Updates** before quitting to retry without downloading again.

**Upgrading on Windows** — If an older version stops at 100%, quit ACE Music and run the [0.3.0 installer](https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/download/v0.3.0/ACE-Music-Windows-x64-setup.exe) over your existing installation. The new updater takes effect after you install 0.3.0.

## 0.2.2

- Change the vocal octave of a cover while keeping the accompaniment in place, or transpose the whole score. SheetSage2 releases unused Metal buffers during long transcriptions on Apple silicon.
- Choose where to save desktop audio before encoding begins. Cancelling skips the export. The desktop app saves JSON inputs directly, fixing an invalid HTTP address error on Windows. The delete button stays visible in compact libraries.
- Upgrading the CLI preserves models and settings. Native startup checks that a nearby Python installation actually contains ACE Music.
- Downloads use the saved model and folder, reuse compatible local MLX weights and report missing files. Manual MLX precision works with automatic tuning turned off.
- On Windows, the Flash worker tests long vLLM cache paths before warmup. If only the long rename fails, it uses regular compilation without vLLM AOT.
- Desktop updates can download automatically after you opt in. Quitting with the service still running defers installation.

## 0.2.1

- Load a local LoRA adapter for Flash, YuE2 or ACE-Step 1.0 / 1.5. Adjust its strength or remove it from Compose.
- Preview a Flash plan without generating audio. Edit its six fields in Compose, or use `acemusic plan` and `acemusic run --plan`.
- Save and import JSON inputs for original Flash songs. Import checks the active LoRA and fills the form without starting a song.
- Retry stalled Flash music generation from the last good tokens. Split the final PyTorch decoder convolution into smaller blocks on ROCm to limit its temporary memory.
- Improve Windows song deletion, multi-GPU selection, startup on 8 GB Turing GPUs, decoder precision selection and seeking during playback. Retakes keep the original loop depth.

## 0.2.0

- Install YuE2, ACE-Step 1.5 and ACE-Step 1.0 alongside Flash. Switch installed models from Compose and configure them in Settings.
- Filter prompts by source, check generation progress and see which model made each song. Uploaded tracks have their own label. Adjust playback volume independently of exports.
- Reduce memory use on Apple silicon and Intel GPUs and reuse work during PyTorch audio generation.
- Improve service recovery, FFmpeg discovery on macOS and startup from Linux AppImages. The local API now rejects requests from other sites.

## 0.1.2

- Settings shows the active backend, hardware and memory limits. You can adjust the audio budget and vLLM cache, and see when launch arguments override saved limits. Editing the form preserves manual drafter and audio compilation choices.
- Use `acemusic profile --save report.json` to save a benchmark with its launch settings. CUDA memory readings now work when PyTorch reports a GPU UUID without its prefix.
- Generate a cover from the transcribed score of an uploaded song. Playback controls follow the selected song during replay, switching and stopping. Stranded queue entries can be deleted after a restart.
- Turing GPUs such as the T4 and RTX 20 series use FP16 by default. Transformers now receives the cache argument supported by the installed version.
- The planning stage excludes music tokens on vLLM, nano-vLLM and Transformers. Audio prefetch failures report the original error and cancel the pending language model request.

## 0.1.1

- Added desktop updates and a CLI update check. Apple silicon downloads the MLX-quantized language model. The audio decoder converts to FP16 before transfer to the GPU.

## 0.1.0

- The `acemusic` program: command line, background service, web page, library and HTTP API.
- One-line install for macOS, Linux and Windows (`install.sh`, `install.ps1`).
- Three backends: MLX on Apple silicon, vLLM and PyTorch on NVIDIA and AMD GPUs, C++ on llama.cpp and ggml for other devices.
- Streaming generation, scores in ABC notation, covers from a transcribed score, retakes, and FLAC, MP3 and WAV export.
- `acemusic profile` to benchmark a computer, and an agent skill in `skills/acemusic`.
