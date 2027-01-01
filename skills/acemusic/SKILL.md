---
name: acemusic
description: Generates full songs (48 kHz stereo, up to 10 minutes) on the local machine with ACE Music V1 Flash, from a text description and optional lyrics, through the `acemusic` command line. Also covers an existing song (keeps its melody and chords, changes style and voice), regenerates a song from a point, separates a song into stems (vocals, drums, bass and others), changes the singer's voice or clones a voice from a recording, draws cover art for a song, makes a music video (MP4) of a song, edits a film on many tracks (songs, stems, videos, pictures, texts, sounds and pictures drawn by code; speech, sounds, pictures and videos made on the timeline), alone or with several agents at once, and manages the local song library (upload, list, show, export, edit). Use when the user asks to make, compose, generate or cover a song or instrumental, to make a music video, to edit or cut a video or film project, to change or clone the voice in a song, or to manage ACE Music songs. Not for text to speech.
metadata:
  version: "0.4.4"
  repository: https://github.com/ACE-Music/ACE-Music-V1-Flash
---

# ACE Music: make songs with the `acemusic` command

`acemusic` is a client of a local service that keeps the music models loaded, as `ollama` is. `service start` explicitly starts in the background and waits for ready models. `run` and `resume` can start the local service automatically; `ps`, `pause`, `stop` and `service stop` never start it. Built-in examples work offline. The first start loads the models (tens of seconds to minutes). Results go to standard output, progress to standard error, and `--json` prints one JSON result. Operational failures exit with 1 and print `Error: …` on standard error; argument errors exit with 2.

A song or a video takes from under a minute to several minutes: give the command a long timeout or run it in the background, and wait for its result. It talks to 127.0.0.1 and may start the service, so in a sandbox that blocks either, ask to run it outside. No screen or mouse control is needed.

## Before the first song

Python 3.12+. Apple silicon Mac (MLX), Linux with an NVIDIA or AMD GPU, Windows with an NVIDIA GPU (PyTorch and vLLM) or with an AMD GPU (the captured-graph runtime with ROCm PyTorch), the C++ backend, or the portable Transformers baseline (`--lm-backend transformers`) on any device Transformers supports. About 13 GB of model files. Covers also need SheetSage2, installed separately.

1. Check the command: `acemusic --version`. If it is missing, install the native CLI or desktop distribution; installing the Python package alone does not install the command. Developers can build it with `cargo build --release --locked`. See the repository README and [service setup](references/service.md).
2. Check the service and models: `acemusic ps --json`. `"readiness": "ready"` means songs can start; `"running": false` means the next generation will start the local service. If loading fails, read `~/.config/acemusic/service.log`.
3. Model and audio directories follow command-line options (`service start --models DIR --out DIR`, or foreground `serve`), saved settings, then defaults. A source checkout defaults to `models/` and `outputs/`; a package installation uses `~/.local/share/acemusic/`. Without weights the service cannot generate: `acemusic download` fetches the ones this computer loads (`--dry-run` shows what and how much). The one-line installer in the repository README runs `setup` and `download` itself.

For model selection, precision, ports, startup failures or memory use, read [Service guide](references/service.md). `serve` accepts individual `--target`, `--drafter`, `--dit` and `--decoder` paths; `run` uses the already running service's models. Check an existing service before starting another: separate services load separate model copies. Installing this skill supplies instructions, not the CLI or weights.

The installed `acemusic` executable and its `serve` command are Rust. Python remains responsible for models, hyperparameters and audio computation. The service stores records in JSON/JSONL files; it requires no database. Read [service setup](references/service.md) for model selection, interpreter discovery and recovery. Installing this skill supplies instructions; install the program separately, then run `acemusic setup` and `acemusic download`. Building the native program requires Rust; users of prebuilt clients do not need it. `acemusic setup` uses an existing compatible uv or installs a private copy, then prepares the shared Python environment without loading models. The desktop uses the same setup code. First setup needs network access. With an NVIDIA GPU it installs the CUDA environment, and on Linux with an AMD GPU the ROCm build of vLLM. On Windows with an AMD GPU it stops and names `ACEMUSIC_PYTHON`: that machine needs a ROCm environment made by hand (*AMD GPU on Windows* in the repository's `docs/INSTALL.md`).

## Make a song

```sh
acemusic run "warm indie folk, fingerpicked acoustic guitar, soft female vocal, 96 BPM" \
  --lyrics-file lyrics.txt --duration 180 -o folk.flac --json
```

- The description is style, instruments, mood, voice and tempo. Lyrics use section tags such as `[Verse]`, `[Chorus]`, `[Bridge]`; leave them out for an instrumental.
- `--duration` sets the target in seconds. Values over 600 use 600. Without it the model chooses. The model may end a song a little earlier than asked.
- `-o` sets the file and its format (`.flac`, `.mp3`, `.wav`, `.m4a` for AAC, `.opus`, `.ogg` for Vorbis). Without `-o`, a redirected standard output receives the audio itself (`acemusic run "…" > song.flac`); on a terminal the file is named after the song.
- Short of ideas, or the user wants a demo: `acemusic examples` lists 200 example prompts (`--language ja`, `--style jazz`), and `acemusic run --example 042 -o demo.flac` uses one; a description or lyrics given as well replace the example's.
- Prompts the user keeps: `acemusic prompt save "description" --lyrics-file words.txt --name "…"` saves one (the page's prompt library shows it too), `acemusic examples --mine` lists them, `acemusic run --example m1a2b3c` uses one, `acemusic prompt rm m1a2b3c` deletes it.
- `--seed N` sets the sampling seed. Reproduction also depends on model weights, backend, precision and concurrency; a concurrent group does not reproduce each song's standalone token sequence. `--abc` writes a musical score (ABC notation) before the music.
- When a song has a score, saving audio also saves a same-named `.abc` file. Use `--score-format midi` or `--score-format musicxml` for another format, or `--score-output FILE` for a separate path. These options select export format; keep `--abc` when requesting score generation. MIDI/MusicXML need optional converters; see [Score exports](references/workflows.md#score-exports).
- The `--json` result has `id`, `title`, `seconds`, `file`, `format`, `plan` (the tempo, key, metre and duration the model planned) and `seed`. Keep the `id` for follow-up commands; an id prefix of 8 characters or the song's exact title also works.
- To change the plan before the music: `acemusic plan "description" --lyrics-file words.txt --seed N -o song.plan.yaml` writes it (and leaves a library entry with no audio), the user edits it, and `acemusic run "description" --lyrics-file words.txt --seed N --plan song.plan.yaml` follows it. `--plan-caption "…"` replaces only the plan's description; add `--plan-caption-prompt` to have the score and music stages read it in place of the original description too.
- When a score file is saved, the result also has `score_file` and `score_format`. Give the user both paths. No score fields are added when the song has no score.

Generation time depends on the device, precision, score and rendering mode. Use the measured configurations in the repository's backend guide when estimating a wait.

## Make a song online

Without a suitable GPU, or for ACE Music V1 and V1.1 Preview, the service can use the ACE Music API. **Every song costs the user money**, so ask before switching to it and before making several songs, and never repeat an order to try again: `acemusic resume ID` fetches a song that was already ordered. A stopped song is still billed.

```sh
acemusic service stop
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
```

The user enters the key in **Settings** › **Providers** or sets `ACE_API_KEY`; never ask for it in the conversation. Then use `acemusic run` as above, with these limits: length 30 to 360 seconds; tempo, key and meter go in the description; `--score` and `--cover` only with `acemusic1.1-preview`; no plan, retake, LoRA or seed.

## Cover a song

A cover keeps the melody and chords of a song and makes everything else new. It needs SheetSage2, which turns audio into a score. Check it with `acemusic sheetsage2`; when it is not installed the command prints the install steps. The user must request access to two Hugging Face models and accept their non-commercial licence, so leave that step to them.

```sh
acemusic run "jazz trio, upright bass, brushed drums, smoky male vocal" --cover original.mp3 -o jazz.flac --json
```

`--cover` takes an audio file (it is uploaded to the library first) or a library song. The cover is as long as the original and takes the original's lyrics when no lyrics are given. To follow a score you already have, use `--score song.abc` instead.

## Separate a song into stems

`acemusic separate ID -o stems/ --json` splits a library song (generated or uploaded) into stems with an audio.cpp separation model and keeps them with the song. Install a model first with the repository's `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs` (or `htdemucs-6s`, `bs-roformer-sw`, `bs-roformer`, `mel-roformer`, `dbs`, `deformer`, `deformer-s`); `acemusic separate ID --list` shows the installed ones with their licences. With one model installed, `--model` is not needed. A song separated before returns its stems at once; `--again` or another `--model` separates it again. `--cancel` stops a running separation and keeps the earlier stems.

The JSON has `stems` (`name`, `file` or `url`, `peak`, `rms`), `scale`, `sections` (`start` in seconds and a `label`; sections with the same letter sound alike), `seconds` and `model`. Stems are stored at `scale` so that none clips: multiplied by `1 / scale` they add up to the song. The web page's Studio plays, mutes and exports them.

The other Studio tasks are HTTP only (see [HTTP API](references/http-api.md#stems)): transcribing a track to MIDI (`POST …/stems/{name}/notes`, models `rosvot`, `muscriptor`, `dettato`), giving the vocal another voice (`…/convert`, `soulx-svc` or `seed-vc`), transcribing its lyrics (`…/lyrics`, `qwen3-asr` or `qwen3-asr-small`) and singing new words on its melody (`…/sing`, `soulx-svs` with `rosvot`). Install them with `install.py --backend metal --models MODELS --add NAME`. Each runs as a task of the song: poll `GET …/stems` until `job.status` is not `running`. `POST …/stems/save` makes a new library song from chosen tracks. Every model's license is in `tools` and applies to its output.

## Time the lyrics

`acemusic lyrics ID -o song.lrc --json` times the song's own lyrics to its singing and saves an LRC file. A lyrics transcription model (`qwen3-asr` or `qwen3-asr-small`) listens to the song once, to its voice alone when the song has stems. The JSON has `lines` (`text`, `start`, `end` in seconds, `estimated`), `sung` (how many lines there are to sing) and `file`; lines nobody sang are missing. Without `-o` the LRC text is printed.

## Change or clone a voice

Gives the vocal of a library song the voice of a reference recording and keeps the melody, words and accompaniment. There is no command yet; use the service, which `acemusic service start` starts. Before cloning a voice, make sure the user has the right to use it. The models are installed once with the repository's `src/tools/audiocpp/install.py --backend metal --models MODELS --add htdemucs --add soulx-svc` (`--backend cuda` with an NVIDIA GPU; it builds the engine the first time); `tools.svc` in the last reply lists the installed ones with their licenses.

```sh
api=http://127.0.0.1:23765
acemusic separate ID --json
curl -fsS --data-binary @voice.wav $api/api/sessions/ID/stems/references
curl -fsS -H 'Content-Type: application/json' -d '{"model": "soulx-svc", "reference": {"upload": "ref-…"}, "pitch_shift": 0}' $api/api/sessions/ID/stems/vocals/convert
curl -fsS $api/api/sessions/ID/stems
```

`references` returns the `ref-…` for the next call; for the voice of another separated song pass `{"song": "ID2", "track": "vocals"}` instead. Repeat the last call until `job.status` is not `running`. `job.output` names the new track, here `vocals-soulx-singer`. Then save it with the other tracks, without `vocals`, as a new library song:

```sh
curl -fsS -H 'Content-Type: application/json' -d '{"tracks": [{"name": "vocals-soulx-singer", "volume": 1}, {"name": "drums", "volume": 1}, {"name": "bass", "volume": 1}, {"name": "other", "volume": 1}]}' $api/api/sessions/ID/stems/save
```

To sing new words on the same melody, post `{"model": "soulx-svs", "reference": …, "lyrics": "…"}` to `…/stems/vocals/sing` (install `soulx-svs` and `rosvot`). It sings Mandarin and vocables such as oh or la; an uploaded reference also needs `reference.lyrics`, the words it sings. The new track is `vocals-sung`. The routes are in [HTTP API](references/http-api.md#stems).

## Draw artwork for a song

`acemusic picture ID -o covers/ --use --json` draws four pictures with an image model on this computer, saves them and makes the first one the song's cover. `acemusic picture --list` shows some sixty image models, their licenses and the styles; `acemusic picture --install flux2-klein` downloads one (5.3 GB), so ask the user first. Style and scene are chosen from the song; to decide yourself, look at the lyrics and pass `--style` and `--scene "what to draw, in English"`. Describe one clear subject and leave out words to be written on the picture, which come out misspelled. `--shape wide` or `tall` is for music videos. Pictures wait while a song is made.

## Make a music video

```sh
acemusic video ID --themes aurora,rhythm --ratio 9:16 --length 30 -o video.mp4 --json
```

The picture is drawn from the song's own sound; it needs no model. `acemusic video --list` prints the themes. They appear in the order given and change where the song's sections do; choose two to five that suit the song. Without `--themes`, the cuts the user made on the page are used, or themes are chosen. `still`, `gallery` and `blocks` show the song's own pictures: draw some first with `acemusic picture ID --shape wide` (`tall` for 9:16).

For a film of generated scenes instead, a video model makes clips of five seconds: `acemusic picture ID --video --count 4 --scene "what to see and what moves, in English"`, then `acemusic video ID --clips`. `--from NAME` sets a picture of the song in motion. It needs a video model: `acemusic picture --install fastwan-5b` downloads 10.5 GB, so ask the user first. A model that `--list` shows as online needs the user's API key, entered in Settings › Providers, and charges their account for every clip: use one only when they agreed to that, and never ask them to paste a key into the chat. `--seconds N` sets the length of its clips. A clip takes about half a minute on a data-center GPU and many minutes on a small one.

- `--ratio` is `16:9`, `9:16` or `1:1`; `--length` 15, 30 or 60 takes the best part of the song, 0 the whole song; `--quality` is 720, 1080 or 2160 lines; `--fps` 30 or 60.
- Chrome, Edge, Chromium or Brave draws it without a window. When none is installed, the usual browser opens and has to stay open until the video is done.
- The JSON has `file` and `bytes`. The film also stays with the song in the library. To cut it by hand, the user opens the song's music video on the page.

Spin (new songs one after another) runs in the web page; there is no command for it.

## Edit a film on many tracks

A project holds tracks of picture, sound and text. The person can have it open in the page while you work: they see each change as it is made, with your name on it, and can change things too. Nothing needs a screen or a mouse.

```sh
acemusic project new --name "Trailer" --song ID --json      # begin with a library song; the id is in the result
acemusic project add PROJECT clip.mp4                       # a video, picture or sound file
acemusic project edit PROJECT changes.json --by Cutter --note "Rough cut" --json
acemusic project make PROJECT "The harbour wakes before the town." --kind speech --start 2 --by Voice
acemusic project look PROJECT --by Cutter -o look.jpg       # frames of the film side by side, each with its time
acemusic project show PROJECT --json                        # tracks, clips, files, revision, who is at work
acemusic project export PROJECT -o film.mp4
```

`changes.json` is a list. All of it is done, or none of it and the error says why:

```json
[{"op": "place", "source": {"kind": "video", "file": "clip.mp4"}, "start": 0, "length": 6, "as": "a"},
 {"op": "place", "source": {"kind": "theme", "id": "ocean"}, "start": "after:$a", "length": 4, "join": {"id": "dissolve", "length": 0.5}},
 {"op": "place", "source": {"kind": "text", "text": "First light", "style": "title"}, "start": 1, "length": 3},
 {"op": "split", "clip": "$a", "at": 3.2, "as": "b"},
 {"op": "set", "clip": "$b", "scale": 1.2, "contrast": 1.1}]
```

- Times are seconds, or `"end"`, `"after:CLIP"`, `"before:CLIP"`. A clip is named by its id, or by `$name` when an earlier change of the same list made it `as` that name.
- `place` needs a `source`: `song` or `stem` (`id`, `stem`), `video`, `image` or `audio` (`file`), `theme` (`id`; `acemusic video --list` prints them), `effect` (`id`), `text` (`text`, `style`: title, caption, outline, sing, neon, serif, type) or `code`. Without `track` it goes where there is room.
- `swap` (`source`), `split`, `move` (`to` or `by`, `track`), `trim` (`start`, `end`), `remove` (`ripple` closes the gap), `gap` (opens or closes time), `track` (`add`: text, effect, picture or sound; `above` or `below` another track; or change `volume`, `pan`, `mute`, `solo`, `hidden`, `eq`, `squeeze`, `space`), `project` (`name`, `shape`, `fps`, `volume`).
- Tracks are listed from the topmost layer down. An `effect` clip changes every layer under its track while it lasts: grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido. `amount` (0 to 1) is its strength; shake, pulse and flash follow the song unless `beat` is false.
- Any clip or effect takes a `mask`: `{"shape": "circle", "x": 0, "y": 0, "w": 0.7, "h": 0.7, "feather": 0.1, "invert": false}`. Shapes: linear, band, circle, box, heart, star; `x` and `y` are parts of the clip from its middle, `w` and `h` parts of its shorter side. `blend` is one of screen, add, lighten, multiply, darken, overlay, soft, difference. `flipX` and `flipY` mirror a picture.
- `set` changes looks and sound: `volume`, `fadeIn`, `fadeOut`, `speed`, `x`, `y`, `scale`, `angle`, `opacity`, `fit`, `crop`, `bright`, `contrast`, `color`, `enter` and `leave` (how a clip comes and goes for the time of `fadeIn` and `fadeOut`: fade, soft, grow, shrink, toleft, toright, toup, todown, spin, pop; a text also type or letters, one letter after the other), `loop` (`id`: sway, breathe, shake, turn, float, blink; `length`), `keys` for movement (`{"scale": [[0, 1], [4, 1.3]]}`; the key of a mask is what differs from it: `{"mask": [[0, {"x": -0.3}], [2, {"x": 0.3}]]}`).
- Colors of a clip, or of a `grade` effect for all layers under it: `bright`, `contrast`, `color` (1 is as it was), `warmth`, `tint`, `highlights`, `shadows`, `vignette` (-1 to 1), `sharpen`, `grain`, `faded` (0 to 1), and one `filter`: `{"id": "teal", "amount": 0.8}`. Ids: clear, airy, vivid, sunny, cream, rose, cold, forest, teal, dusk, night, neon, cinema, retro, washed, sepia, grey, noir. `chroma` takes a color out, such as a green wall: `"#1eb442"` or `{"color": "#1eb442", "strength": 0.4, "feather": 0.1, "shadow": 0}`.
- `speed` is from 0.1 to 100. `curve` is a speed that changes: montage, hero, bullet, jump, flashin, flashout, or points `[[0, 1], [0.5, 4], [1, 1]]` of [part of the clip, speed from 0.1 to 10]. The sound keeps its pitch up to 4 times; `pitch: true` lets it follow. `beats` is a list of seconds of the film on a song, sound or video; `show` gives those that are marked.
- A mask of the shape `pen` has `points`: 3 to 40 of `[x, y]`, or `[x, y, in x, in y, out x, out y]` for a bend, in parts of the clip's shorter side from its middle.
- `compound` (`clips`, `name`) makes one clip of some, with tracks of its own; it takes the same looks as a video. `inside` (`clip`, `ops`) changes what is in it, with times that begin at the compound's own start; every copy changes along. `dissolve` (`clip`) puts it back on the tracks. `show` lists what is in it under `inside`.
- `acemusic project captions PROJECT --by NAME` writes down what is said, with `--lyrics` what is sung, as texts on a track of their own (`--clip`, `--language`, `--clear`).
- `join` is the transition from the clip that ends where this one begins: `{"id": "dissolve", "length": 0.5}`. Half of it lies on each clip and neither gets shorter. Ids: dissolve, black, white, blur, near, far, left, right, up, down, spin, cover, coverup, wipe, wipeleft, circle, blinds, tear, cells. Where there is a gap there is no transition.
- Look after each group of changes, at the times they touch (`--at 3.1,3.3,6`). `--dry-run` says what would happen. `undo --by NAME` takes back your own last change and leaves the others' work.

### Speech, sounds, music, pictures and videos made on the timeline

`make` asks a model of this computer, or an online one, for a clip and puts it where it is wanted. Its place is taken at once, so others can go on around it; when it is ready it is there.

```sh
acemusic project make PROJECT                               # which models are here: speech, sound, picture, video, music
acemusic project make PROJECT storyboard.json --by Visuals --no-wait --json
acemusic project make PROJECT --clip CLIP "Other words"     # make a clip again; without words, another try
```

```json
[{"kind": "picture", "text": "A red boat in a harbour at dawn, wide shot", "start": 0, "as": "boat"},
 {"kind": "video", "text": "The boat leaves the harbour, slow push in", "from": "$boat", "as": "leaves"},
 {"kind": "video", "text": "The boat reaches open water", "from": "$leaves"},
 {"kind": "speech", "text": "Every morning the harbour wakes before the town.", "start": 1},
 {"kind": "sound", "text": "gulls and water against wood", "seconds": 8, "start": 0}]
```

- Clips of one list follow each other on a track unless they have a `start`. Speech is as long as its words; the lines after it move along. `seconds` is for the others.
- `from` sets what a video begins with: a time of the film, a picture file of the project, or `$name` of an earlier clip of the list, also one that is still being made. After a video it goes on from its last frame, which keeps people and places alike from shot to shot. `last` is what it ends with, for models that can.
- `make` waits until all are done; with `--no-wait` it returns at once, and `show` lists what is being made and what failed. `--cancel CLIP` stops one.
- Every try stays among the files. `{"op": "swap", "clip": ID, "source": {"kind": "video", "file": "name (2)"}}` puts another one in its place and keeps its looks.
- Models that run online are billed to the user. Without `--paid` they are refused: tell the user what will be made, and use it only after a clear yes.

### Pictures drawn by code

A `code` clip is JavaScript that draws the frame of any moment, so it can be cut, moved and changed like a video:

```json
{"op": "place", "source": {"kind": "code", "name": "pulse", "code": "function draw(canvas, at) { const page = canvas.getContext('2d'); page.fillStyle = '#0b0d14'; page.fillRect(0, 0, at.width, at.height); page.fillStyle = '#ff8f3f'; page.beginPath(); page.arc(at.width / 2, at.height / 2, at.height * (0.1 + 0.2 * at.sound.bass), 0, 7); page.fill(); }"}, "start": 0, "length": 8}
```

- `at` has `time` and `seconds` (of the clip), `progress` (0 to 1), `frame`, `fps`, `width`, `height` and `sound` (`level`, `bass`, `mid`, `high`, `beat`, each about 0 to 1, of the song under the clip). `setup(canvas, at)` runs once before. `clamp`, `lerp`, `ease` and `random(n)` are there. The canvas also gives `webgl2` for shaders.
- Draw from `at` alone, never from the frame before: frames are asked for in any order. `Math.random()` gives the same numbers for the same frame. Use sizes relative to `at.width` and `at.height`.
- It runs apart from everything: no network, files or page. Put pictures and videos on tracks of their own. An error in the program comes back from `look`.
- For a film rendered by another program (Blender, Python, Three.js), render an MP4 and `add` it.

### Several agents on one film

Give each agent a part, its own `--by` name, and tracks or a stretch of time of its own; they work at the same time on the same project.

1. One agent makes the project, writes the plan (sections, mood, who does what) and adds the files. The others `join PROJECT --by NAME --doing "Titles"`.
2. Usual parts: **Cutter** (which picture when, on the beat), **Titles** (texts and lyrics), **Visuals** (code clips, themes, generated pictures), **Sound** (voices, effects, levels, fades, stems), **Reviewer** (only looks, and tells the others what to change, with times).
3. Everybody reads `show` first and passes its `revision` as `--base`. Changes to different clips are all kept. When somebody else has changed the same clip since, the change is refused and the reply shows the clip as it is now: decide again, do not repeat it blindly.
4. `look` is shared: agents who ask for the same times get the same picture at once. `changes PROJECT --since N` tells who did what.
5. The Reviewer looks at the whole film before `export`.

## Change or reuse songs

| Task | Command |
| --- | --- |
| List the library | `acemusic list --json` (`--limit 0` for all) |
| Details, plan, lyrics, score | `acemusic show ID --json`, or `--lyrics`, `--score`, `--caption` |
| A song's score (transcribed when it has none) | `acemusic score ID -o song.abc` |
| Export MIDI or MusicXML | `acemusic score ID -o song.mid`, or `-o song.musicxml` |
| Keep the first 30 s, write the rest again | `acemusic retake ID --at 30 -o new.flac` |
| Write 28 to 33 s again, with changed words | `acemusic replace ID --from 28 --to 33 --lyrics-file words.txt -o new.flac` |
| Insert 8 s of music, or cut a part out | `acemusic replace ID --from 46 --to 46 --length 8`, `acemusic replace ID --from 30 --to 46 --length 0` |
| The same song in another style | `acemusic remix ID "drum and bass, chopped breakbeats, reese bass, no guitars" --bpm 174 -o new.flac`; `--melody-only` frees the chords, `--instrumental` gives the melody to an instrument |
| A new song with the singer or style of another | `acemusic run "…" --lyrics-file words.txt --voice ID -o new.flac`; `--style ID`, with `--style-as slot`, `turn` or `both`. Both take a file too |
| Save audio again, another format | `acemusic export ID -o song.mp3` |
| Add an audio file to the library | `acemusic upload song.mp3 --json` (title and lyrics come from its tags) |
| Write an uploaded song's description or lyrics | `acemusic edit ID --description "…" --lyrics-file words.txt` |
| Pause, continue, stop the current song | `acemusic pause`, `acemusic resume ID -o song.flac`, `acemusic stop` |
| What the service is doing | `acemusic ps --json` |
| Whether a newer release is published | `acemusic update --json` |
| Benchmark four songs on the selected backend | `acemusic profile --json -o report.json` |
| Compare precision, streaming and AR concurrency on the selected backend | `acemusic profile --full --json` |
| Retrieve or compare benchmark reports | `acemusic profile --list` or `acemusic profile --show latest --compare ID --json` |
| Read the measured M5 Max reference or export a full report | `acemusic profile --show reference` or `acemusic profile --show latest -o report.md` |
| Shut down the service and release its models | `acemusic service stop --json` |

Songs are generated one at a time unless they ask for `--concurrency N` (2–4): queued new songs with the same concurrency and sampling settings can then be generated together (on Apple silicon and with the vLLM language model on Linux GPUs). This option permits grouping with other requests; it does not create N songs. A `run` waits its turn otherwise. Give a song ID to pause or stop a specific concurrent song. Songs stay in the library, also shown by the web page at the service's address (default http://127.0.0.1:23765).

`stop` stops a song; it leaves the service and models loaded. Use `service stop` when the user wants to close the service or release model memory; it targets the service selected by `ACEMUSIC_HOST`. It requests graceful cleanup and waits for the service to stop answering. While `run` occupies a terminal, use `pause ID` / `stop ID` from another terminal or an agent/script. The web buttons use the same per-song HTTP endpoints. Ctrl-C during `run` exits the client with 130 and stops its song. Read [Service guide](references/service.md) for service shutdown and timeouts.

For scripted output, use an explicit audio path with `--json`; do not mix binary audio and JSON on stdout. Read [Workflows](references/workflows.md) for result handling, partial exports, resume and retake.

## When something fails

- `Error: could not reach the ACE Music service`: `ACEMUSIC_HOST` points at another machine that is not running `acemusic serve`.
- `The service could not load its models`: read `~/.config/acemusic/service.log`; usually a missing `models/` folder or not enough memory.
- `A cover needs SheetSage2`: follow the printed steps; the user installs it.
- A song paused by someone else ends `run` with exit code 1 and a `resume` hint. A stopped song ends it with an `export` hint for the partial audio.

## More

- Model selection, service lifecycle, settings and troubleshooting: [references/service.md](references/service.md)
- Generation, covers, control and script output contracts: [references/workflows.md](references/workflows.md)
- Every command and option: [references/cli.md](references/cli.md)
- The HTTP API the command uses, for programs that talk to the service directly: [references/http-api.md](references/http-api.md)
