# The `acemusic` command

English · [简体中文](i18n/zh/docs/CLI.md) · [日本語](i18n/ja/docs/CLI.md) · [한국어](i18n/ko/docs/CLI.md)

`acemusic` makes songs from a terminal. It talks to a service on this computer that keeps the models in memory, and starts that service by itself when it is not running. The same service serves the [page and the desktop app](APP.md) and the [HTTP API](API.md), so a song made in one shows up in the others.

This guide goes through the commands by task. Every option of every command is in the [generated reference](../skills/acemusic/references/cli.md), which is the output of `--help`.

- [Before the first song](#before-the-first-song)
- [Make a song](#make-a-song)
- [Lyrics, length and seed](#lyrics-length-and-seed)
- [Edit the plan](#edit-the-plan)
- [Examples and saved prompts](#examples-and-saved-prompts)
- [The library](#the-library)
- [Save audio](#save-audio)
- [Scores](#scores)
- [Pause, continue, stop, regenerate](#pause-continue-stop-regenerate)
- [Covers](#covers)
- [Stems](#stems)
- [Timed lyrics](#timed-lyrics)
- [Artwork](#artwork)
- [Music videos](#music-videos)
- [The service](#the-service)
- [Models and this computer](#models-and-this-computer)
- [Measure speed](#measure-speed)
- [Scripts and agents](#scripts-and-agents)
- [Without the service](#without-the-service)
- [Environment variables](#environment-variables)
- [When something fails](#when-something-fails)

## Before the first song

The one-line installer in [INSTALL.md](INSTALL.md) installs the program, prepares its Python environment and downloads the models. Done by hand, these are three commands:

```sh
acemusic setup       # the Python environment; loads no model
acemusic download    # the model files this computer loads
acemusic run "Warm jazz piano" -o piano.flac
```

`acemusic --help` lists the commands and `acemusic COMMAND --help` one command's options. `acemusic --version` prints the version.

## Make a song

```sh
acemusic run "warm indie folk, fingerpicked guitar, soft female vocal" -o folk.flac
```

The description says what the song should sound like: style, instruments, mood, voice, tempo. The first `run` starts the service and waits while the models load; later ones start at once.

While it works, the terminal shows the plan the model wrote (caption, tempo, key, metre, length, language), a progress bar of generated seconds against planned seconds, and the time each stage took. When the song is finished it is saved to the file given with `-o`, and the command prints the path.

| Where the audio goes | Command |
| --- | --- |
| A file | `acemusic run "…" -o song.flac` |
| Another format | `-o song.mp3`, `-o song.wav`, `-o song.m4a` (AAC), `-o song.opus`, `-o song.ogg` (Vorbis), or `--format mp3` |
| A pipe or a redirect | `acemusic run "…" > song.flac`, or `-o -` |
| The current folder | on a terminal, `run` without `-o` saves the song as a FLAC file named after its title |

Every song is also kept in the library. The audio is written when the song is complete. To listen while it is being made, open the page (`acemusic ps` prints its address) and press play.

Ctrl-C during `run` stops that song and leaves the service running. What was generated so far stays in the library.

## Lyrics, length and seed

```sh
acemusic run "synth pop, bright female vocal, 118 BPM" \
  --lyrics-file lyrics.txt --duration 150 --seed 42 -o pop.flac
```

| Option | Meaning |
| --- | --- |
| `--lyrics TEXT` | Lyrics given on the command line |
| `--lyrics-file FILE` | Lyrics from a UTF-8 file; `-` reads them from standard input, so `cat lyrics.txt \| acemusic run "…" --lyrics-file -` works |
| `--duration SECONDS` | Target length, up to 600. Without it the model decides. A song can end before the target; the result reports the real length. |
| `--seed N` | Sampling seed. The same seed gives the same song only with the same models, backend, precision and concurrency. |
| `--whole-song` | Render the audio once after all music tokens, instead of in windows as they arrive |
| `--no-think` | ACE-Step 1.5: the language model writes only the plan, and the DiT makes the song from it without music tokens |
| `--concurrency N` | 1 to 4. Lets the service generate this song together with other queued songs that ask for the same number. It does not make N songs. |

Lyrics use section tags on their own lines. Leave the lyrics out for an instrumental.

```text
[Verse]
Morning light on the kitchen floor
Coffee steam and an open door

[Chorus]
Stay a little longer
```

## Edit the plan

Before any music, the model writes a plan: description, tempo, key, metre, length and language. The music tokens and the DiT follow the plan, so editing it changes the song without changing your prompt.

```sh
acemusic plan "warm R&B, female vocal" --lyrics-file words.txt --seed 42 -o song.plan.yaml
# edit song.plan.yaml, then
acemusic run "warm R&B, female vocal" --lyrics-file words.txt --seed 42 --plan song.plan.yaml -o song.flac
```

| Option | Meaning |
| --- | --- |
| `acemusic plan … -o FILE` | Writes only the plan, one `field: value` line each. It still adds a library entry with no audio. With `--score` or `--cover` it also reads that score. |
| `acemusic plan --from ID` | Writes the plan of a song already made; generates nothing |
| `--plan FILE` | Fixes the file's fields. Delete a line to let the model choose that field; lines starting with `#` are comments. `--duration` given as well wins over the file's. |
| `--plan-caption TEXT`, `--plan-caption-file FILE` | Replaces only the plan's description. Cannot be combined with `--plan`, which carries its own. |
| `--plan-caption-prompt` | After the plan, the score and music stages also read the edited description in place of the one you gave `run`. Off by default. |

The fields are `bpm`, `caption`, `duration`, `keyscale` (like `B♭ minor` or `F# major`), `language` (one code such as `en`) and `timesignature` (the beats per bar, such as `4`). A long description can crowd out the tempo, key and length in the DiT's 512-token text input; keep it to a few sentences.

## Examples and saved prompts

The program carries 200 example prompts in 30 languages, plus instrumentals. They work without the service.

```sh
acemusic examples                               # all of them
acemusic examples --language en --style jazz    # filter
acemusic run --example 009 -o duet.flac         # make that one
```

```text
ID    LANGUAGE   STYLE   DESCRIPTION
009   en         Jazz    Jazz with Rock Elements singing a Duet (male + female); …
```

`--language` takes a language code or `instrumental`; `--style` matches part of a style name.

Keep your own description and lyrics as a prompt. Saved prompts are shared with the page.

```sh
acemusic prompt save "Warm jazz piano" --name "Evening piano" --language instrumental --style jazz
acemusic examples --mine                        # saved prompts; their IDs begin with m
acemusic run --example m66160a -o evening.flac
acemusic prompt rm m66160a
```

Deleting a prompt does not delete songs made from it.

## The library

Every song is kept in the library, with its description, lyrics, plan, seed and score.

```sh
acemusic list                 # the 20 newest songs
acemusic list --limit 0       # all of them
acemusic show 71e7e6b0        # one song's details
```

```text
ID         TITLE           LENGTH   STATUS     MODIFIED
71e7e6b0   Evening piano   0:30     complete   2026-12-02 18:56
```

A song is named by its ID, by the start of its ID as `list` shows it, or by its exact title. Titles can repeat, so scripts should use IDs.

| Command | What it does |
| --- | --- |
| `acemusic show SONG` | Title, status, plan, description and lyrics |
| `acemusic show SONG --lyrics` | Only the lyrics; `--caption` only the description, `--score` only the score |
| `acemusic edit SONG --title "New title"` | Rename a song |
| `acemusic upload FILE` | Add an audio file to the library. Title, description and lyrics come from the file's tags. Up to 300 MB. |
| `acemusic edit SONG --description "…" --lyrics-file lyrics.txt` | Change an uploaded song's description and lyrics |

## Save audio

```sh
acemusic export 71e7e6b0 -o song.mp3
acemusic export 71e7e6b0 --format wav > song.wav
```

`export` saves a song from the library as FLAC, MP3, WAV, AAC (`.m4a`), Opus or Ogg Vorbis (`.ogg`): 48 kHz stereo, loudness-matched to −16 LUFS. The format follows the file extension unless `--format` names one. AAC needs FFmpeg, except on a Mac. A stopped song can be exported too; the file holds what was generated.

## Scores

With `--abc` the model writes a musical score in [ABC notation](https://abcnotation.com/) before the music and then follows it.

```sh
acemusic run "acoustic guitar ballad" --abc -o song.flac     # writes song.flac and song.abc
acemusic score 71e7e6b0                                      # print a saved song's score
acemusic score 71e7e6b0 -o song.mid                          # save it as MIDI
```

| Option on `run`, `resume`, `retake`, `export` | Meaning |
| --- | --- |
| `--score-format abc\|midi\|musicxml` | Format of the score saved beside the audio; ABC by default |
| `--score-output FILE` | Where to save the score; the format follows the extension (`.abc`, `.mid`, `.midi`, `.xml`, `.musicxml`) |

A song without a score gets no score file. `acemusic score SONG` on such a song transcribes it, which needs [SheetSage2](COVER.md).

ABC needs no extra tool. MIDI uses `abc2midi` and MusicXML uses `abc2xml`; install them yourself and, when they are not on `PATH`, name them with `ACEMUSIC_ABC2MIDI` and `ACEMUSIC_ABC2XML`. The details are in [Score exports](../skills/acemusic/references/workflows.md#score-exports).

To make a song that follows a score you already have, give the file and a length:

```sh
acemusic run "string quartet, warm hall" --score melody.abc --duration 120 -o quartet.flac
```

## Pause, continue, stop, regenerate

`run` holds its terminal until the song is finished. These commands are for a second terminal or a script.

```sh
acemusic ps                         # what is being generated
acemusic pause 71e7e6b0             # pause it; the waiting run exits with status 1
acemusic resume 71e7e6b0 -o song.flac
acemusic stop 71e7e6b0              # end it and keep what was generated
```

Without a song, `pause`, `stop` and `resume` act on the song being generated. `pause` and `stop` keep the models loaded and never start a service that is not running. `stop` ends a song; to shut the service down, use `acemusic service stop`.

`retake` keeps the beginning of a song and writes the rest again, as a new song. The original stays.

```sh
acemusic retake 71e7e6b0 --at 30 --seed 43 -o variation.flac
```

The cut is rounded down to a whole music token, 80 ms: `--at 5` cuts at 4.96 s.

`retake --lyrics-file` and `--description` change the text for the part that is written again.

`replace` writes one part of a finished song again and keeps the rest, also as a new song:

```sh
acemusic replace 71e7e6b0 --from 28.5 --to 33 --lyrics-file changed.txt -o new-line.flac
acemusic replace 71e7e6b0 --from 46 --to 46 --length 8 -o with-a-break.flac
acemusic replace 71e7e6b0 --from 30 --to 46 --length 0 -o shorter.flac
```

The first command replaces 4.5 seconds, the second inserts 8 seconds and the third cuts 16 seconds out. Notes:

- To change words, pass the whole song's lyrics with that line changed, and start the section where the line starts. A section that starts in an instrumental break can stay instrumental.
- Times are rounded to 80 ms. Up to 0.64 seconds next to each join is rendered again to blend the parts. All other audio is the original's, sample for sample.
- The model reads the music and the words that follow the section when it knows which line they start with. It takes the line after the words you changed, unless they begin a verse: there the new words were often left out when the model had read ahead. `--next-line` gives another one, as the line's number in the lyrics, and 0 turns this off. Without a line, the new part can run ahead into the words that follow, most often on uploaded songs.
- A section can't start at 0, because the model needs music to continue from. Only cutting the start works there.
- New lyrics or a new description drop the score from the new song, because it holds the old ones.
- It needs the PyTorch or MLX audio backend. An uploaded song has to be [encoded](COVER.md#continue-or-re-render-an-uploaded-song) first.

`rerender` makes all of the audio again from the same music tokens. `--strength` below 1 starts from the song's own latent, so lower values stay closer to it:

```sh
acemusic rerender 71e7e6b0 --strength 0.3 -o close.flac
```

On an RTX 3090, replacing 15 seconds of a 90-second song took 5.2 seconds with the models loaded.

## Covers

A cover keeps a song's melody and chords and writes a new arrangement from your description. The melody comes from the song's score; for an uploaded song, SheetSage2 transcribes it first.

```sh
acemusic sheetsage2                                   # is SheetSage2 set up?
acemusic sheetsage2 /path/to/sheetsage2-folder        # check a folder and remember it
acemusic run "jazz trio, brushed drums, gentle vocal" --cover original.flac -o cover.flac
acemusic run "8-bit chiptune" --cover 71e7e6b0 -o chip.flac
```

`--cover` takes an audio file or a song in the library. The cover has the length of the original and, unless you give lyrics, its lyrics. Setting up SheetSage2 is described in [COVER.md](COVER.md).

## Remixes

`remix` makes a song again in another style. It keeps the words and the score, which is the melody and the chords, and writes everything else from your description:

```sh
acemusic remix 71e7e6b0 "Liquid drum and bass, chopped breakbeats, deep reese bass, no guitars" --bpm 174 -o dnb.flac
acemusic remix 71e7e6b0 "Deep house, warm pads, four on the floor kick" --bpm 124 --melody-only -o house.flac
```

- `--bpm` sets a new tempo. The melody keeps the nearest pace, so a song at 74 BPM becomes drum and bass at 174 with a melody sung at 87, not at more than twice its speed. The length changes with the tempo.
- `--speed` makes the song that many times faster than it is, 0.5 to 2, instead of `--bpm`. `--speed 1.2` is 20% faster.
- `--melody-only` drops the chords, so the model can choose its own. The result moves further from the original.
- `--instrumental` makes a version without singing: an instrument plays the sung melody.
- The description is used word for word. Name the drums, the bass and the lead instruments, and what should be gone. How well a style comes out depends on how well the model knows it.
- `--lyrics-file` gives the remix other words. An uploaded song has no lyrics until you add them, here or with `acemusic edit`, and without them the remix is made without words.
- A song without a score needs SheetSage2, as covers do. Remixes need Flash.

On an RTX 3090, remixes of 60-second songs took 14 to 22 seconds with the models loaded.

To keep the style and only vary the sound, use `rerender --strength`.

## Voice and style references

A new song can take its singer from one song and its style from another. Both take a song of the library or an audio file, and need Flash with PyTorch or MLX audio and the [audio encoder](COVER.md#continue-or-re-render-an-uploaded-song).

```sh
acemusic run "Synthwave, gated drums, clear male vocal" --lyrics-file words.txt --voice 71e7e6b0 -o same-singer.flac
acemusic run "Mid-tempo indie pop" --lyrics-file words.txt --style mix.flac --style-as both -o same-style.flac
acemusic remix 71e7e6b0 "Synthwave, retro analog synths" --style 0c425714 -o styled.flac
acemusic reference 71e7e6b0 --as voice --start 48           # choose another passage
```

`--voice` uses up to 20 seconds of the song's vocal. The language model and the DiT continue from it, so the new song is sung by a similar voice, and the clip itself is cut off before the song starts. No voice conversion is involved.

- The vocal is separated with an audio.cpp model first, and its words are read with an audio.cpp recognizer. [Stem separation](AUDIOCPP.md#stem-separation) describes both. The result is kept, so this happens once per song. Without a recognizer, give the words of the passage with `acemusic reference SONG --as voice --lyrics "..."`.
- The words have to match the clip. With wrong or missing words the model sings the clip's words instead of yours.
- The new song needs lyrics. It can't follow a given score, so `--voice` doesn't work with `--score` or `--cover`, and the finished song has no score.
- The match is a likeness, not a copy, and it varies by seed. Try another seed when the voice or the words are off.

`--style` uses the loudest 20 seconds of the whole mix. `--style-as` sets how the language model gets it: `slot` puts it in the prompt's reference slot (the default), `turn` in an earlier chat turn, and `both` does both. With `both` the model leaves out new lyrics more often. The description still counts, so describe the same style.

`acemusic reference` prepares a clip without making a song. `--start` chooses where it begins. A song made with either reference is rendered whole, so it doesn't play while it's being made.

## Stems

`separate` splits a song in the library into stems with an audio.cpp separation model and keeps them with the song. [Stem separation](AUDIOCPP.md#stem-separation) lists the models and how to install them.

```sh
acemusic separate 71e7e6b0 --list                     # installed separation models and their licenses
acemusic separate 71e7e6b0 -o stems/                  # separate, then save stems/<song>-vocals.flac and the rest
acemusic separate 71e7e6b0 --model bs-roformer-sw --again
```

With one model installed, `--model` is not needed. A song that was separated before returns its stems at once; `--again`, or another `--model`, separates it again. `--cancel` stops a running separation, and the earlier stems stay. `--json` prints the stems, the sections and the time it took. The page's [Studio](APP.md#the-studio) opens the same stems.

## Timed lyrics

`lyrics` times the lyrics of a song in the library to its singing and writes them as an LRC file. It needs an installed [lyrics transcription model](AUDIOCPP.md), such as Qwen3-ASR.

```sh
acemusic lyrics 71e7e6b0                              # print the lines with their times
acemusic lyrics 71e7e6b0 -o song.lrc                  # save them
acemusic lyrics 71e7e6b0 --language Japanese --again  # listen again, in a given language
```

The model listens to the song once, to its voice alone when the song has stems; after that the times are there at once. The command says how many lines have a time and how many of these are estimated. `--json` prints the lines with `start` and `end` in seconds. [Lyrics in time with the song](APP.md#lyrics-in-time-with-the-song) describes the same on the page.

## Artwork

`picture` draws artwork for a song in the library with an image model on this computer and keeps the pictures with the song. [Artwork](APP.md#artwork) describes the models and what they need.

```sh
acemusic picture --list                                # image models, their licenses and the styles
acemusic picture --install flux2-klein                 # download a model and the engine
acemusic picture --engines                             # installed and newest sd.cpp versions
acemusic picture --engine master-1288-addada6          # switch, installing it if needed
acemusic picture 71e7e6b0 -o covers/ --use             # draw four, save them, use the first as the cover
acemusic picture 71e7e6b0 --style oil --scene "a red boat in fog" --count 2
acemusic picture --install fastwan-5b                  # download a video model
acemusic picture 71e7e6b0 --video --count 4            # make four video clips
```

Without `--style` and `--scene`, both are chosen from the song. `--shape wide` and `--shape tall` make pictures for a music video. `--video` makes [video clips](APP.md#video-clips-made-by-a-model) with a video model instead, wide unless you say otherwise; `--from NAME` sets pictures of the song in motion. With `--model` an [online model](APP.md#video-models-of-an-online-service) such as `seedance-26-flash` makes them, once a provider's key is entered in **Settings** › **Providers** or set where the service starts, and charges your account; `--seconds` sets the length of a clip and `--last NAME` the picture it ends with. A clip described with `--scene` and no `--style` is made from your words alone. A picture waits while a song is made. `--cancel` stops drawing. `--json` prints each picture's scene, seed and file.

## Music videos

`video` makes a music video of a finished song, drawn from its sound, as on the page. [Music videos](APP.md#music-videos) describes the themes.

```sh
acemusic video --list                                  # the themes
acemusic video 71e7e6b0 -o song.mp4                    # the whole song, 1080p
acemusic video 71e7e6b0 --themes aurora,rhythm --ratio 9:16 --length 30
acemusic video 71e7e6b0 --clips                        # filled with the song's video clips
```

Without `--themes`, it uses the cuts you made on the page, or chooses themes. Chrome, Edge, Chromium or Brave draws the video without a window; when none of them is installed, your usual browser opens and has to stay open until the video is done.

## The service

One service holds the models for the command, the page and the desktop app. A command that needs it starts it in the background.

```sh
acemusic ps                 # is it running, and what is it doing?
acemusic service start      # start it now and wait until the models are ready
acemusic service stop       # shut it down and free the models' memory
acemusic serve              # run it in this terminal; Ctrl-C shuts it down
```

```text
HOST                     STATE   LANGUAGE MODEL   AUDIO     SHEETSAGE2      NOW
http://127.0.0.1:23765   ready   mlx              mlx gpu   not installed   idle
```

`ps` only looks; it never starts the service. `STATE` is `warming` while the models load, `ready`, or `failed`.

There are four ways to stop the service, and each frees the models' memory:

| From | How |
| --- | --- |
| A terminal | `acemusic service stop` |
| The terminal that runs `acemusic serve` | Ctrl-C |
| The page | **Settings**, then **Stop the service** |
| The desktop app | **Quit Completely** in the menu of its icon in the menu bar or the tray, or right-click the desktop pet |

If the service is ended from outside (the process is killed, or the computer shuts down), its model processes end with it.

The service listens on this computer only, at `http://127.0.0.1:23765`. When another program holds that port it takes the next free one up to 23784, and the commands find it by themselves. `--port` names a port; later commands then need `ACEMUSIC_HOST`:

```sh
acemusic service start --port 8776
ACEMUSIC_HOST=http://127.0.0.1:8776 acemusic ps
```

`service start` and `serve` take options that choose the models and how they run: `--models DIR`, `--out DIR` (where songs are kept), `--backend`, `--lm-backend`, `--bits`, `--precision`, `--staged` and more. They apply to that launch and are not saved. A service that is already running keeps the options it started with; stop it first to change them. The [service guide](../skills/acemusic/references/service.md) explains each option, the backends and the files the service writes.

A service started in the background logs to `~/.config/acemusic/service.log`.

## Models and this computer

```sh
acemusic hardware             # the GPU and the configuration chosen for it
acemusic download --dry-run   # what would be downloaded, and how much is missing
acemusic download             # download it
```

```text
System    macos aarch64
Memory    48 GiB
GPU 0     Apple M5 Max · 48.0 GiB unified memory

Recommended (Apple Max and Ultra class)
  Language model   4-bit unless --bits or the page asks for another
  Generation       streamed
```

| Option on `download` | Meaning |
| --- | --- |
| `--models DIR` | Folder to download into; it is remembered as the models folder |
| `--source huggingface\|modelscope\|auto` | Where to download from. `auto` takes the [source that answers best](INSTALL.md#download-sources), Hugging Face first. |
| `--precision bf16\|int8\|int4\|fp8\|mxfp8` | Another language-model precision than the one chosen for this GPU |
| `--model flash\|ace-step-1.5\|yue2\|ace-step-1.0` | The music model to download; `flash` unless given |
| `--sheetsage2` | Also download SheetSage2 and MERT for [covers](COVER.md) (non-commercial license) |
| `--dry-run` | Show what would be downloaded and stop |

A download that is interrupted continues where it stopped when the command is run again.

`acemusic setup` prepares the Python environment the models run in. `--with-drafter` also prepares the draft model that speeds up the language model on NVIDIA GPUs. Developers who manage their own environment set `ACEMUSIC_PYTHON` to its interpreter instead.

`acemusic update` asks GitHub whether a newer release is published and prints how to install it. It installs nothing itself.

### Songs made online

```sh
export ACE_API_KEY=…
acemusic service start --model acemusic-api --api-model acemusic1.1-preview
acemusic run "Upbeat synth pop, bright female vocal, 120 BPM" --lyrics-file words.txt -o song.flac
```

The [ACE Music API](APP.md#songs-made-online) makes the songs and bills each one to your key. Nothing is downloaded. `--api-model` is `acemusic1.0` (the default) or `acemusic1.1-preview`; only the second follows `--score` and `--cover`. A key entered in **Settings** › **Providers** is used before `ACE_API_KEY`. `--duration` takes 30 to 360 seconds. Write the tempo, key and meter in the description. `pause` and `resume` never order a song twice. A song you `stop` is still billed.

## Measure speed

```sh
acemusic profile              # four fixed songs on this computer; asks before it starts
acemusic profile --yes -o report.md
acemusic profile --full       # also compare precisions, streaming and concurrency
acemusic profile --list       # saved reports
acemusic profile --show latest
```

The report gives, for each song, the time of every stage, the language model's tokens per second, the realtime factor and the memory peak. [PROFILE.md](PROFILE.md) explains how to read it.

## Scripts and agents

Every client command takes `--json`, which prints one JSON result on standard output; progress and errors go to standard error. `--quiet` hides the progress.

```sh
acemusic run "Acoustic folk, soft female vocal, 96 BPM" \
  --duration 120 --abc --seed 42 -o folk.flac --json --quiet > result.json
```

```json
{
  "id": "cccccccccccccccccccccccccccccccc",
  "title": "Morning light",
  "seconds": 30.0,
  "file": "/home/me/folk.flac",
  "format": "flac",
  "plan": {"bpm": 96, "keyscale": "C major", "timesignature": 4, "duration": 30},
  "seed": 42,
  "score_file": "/home/me/folk.abc",
  "score_format": "abc"
}
```

Keep the `id` and use it in later commands. Save audio with `-o` when you read JSON, so the two do not share standard output.

| Exit status | Meaning |
| --- | --- |
| 0 | The command succeeded |
| 1 | It failed, or the song it waited for was paused or stopped |
| 2 | The arguments are wrong |
| 130 | Interrupted with Ctrl-C |

The output contracts, in full, are in [CLI workflows](../skills/acemusic/references/workflows.md). The repository also carries an [agent skill](../skills/acemusic/SKILL.md) that teaches a coding agent these commands.

In **Settings** › **AI assistants**, one click gives this skill to ChatGPT, Claude, Cursor or Gemini CLI. `acemusic mcp` serves the same commands as tools to assistants that support MCP.

## Without the service

`python -m acemusic.generate` makes one song in one process, without the service. It is for development: the models load for that song and are gone when it ends. It takes the backend options of `acemusic serve`.

| Option | Meaning |
| --- | --- |
| `--bits 4\|8\|16` | Language-model precision |
| `--backend`, `--lm-backend` | Choose the backend yourself |
| `--staged` | Run the language model to the end before the audio models start |
| `--quiet` | Keep the model processes' logs in the song's `logs/` folder instead of also printing them |

## Environment variables

| Variable | Meaning |
| --- | --- |
| `ACEMUSIC_HOST` | Address of the service the commands talk to, for example `http://127.0.0.1:8776` |
| `ACEMUSIC_PYTHON` | Python interpreter of your own model environment; skips the managed one |
| `ACEMUSIC_RUNTIME_DIR` | Where the managed Python environment lives |
| `ACEMUSIC_UV` | The `uv` program `setup` uses |
| `ACEMUSIC_MODEL_REPOSITORY` | Another model repository for `download` |
| `ACE_API_KEY` | Key for [songs made online](APP.md#songs-made-online), used when none is entered in Settings; read when the service starts |
| `HF_TOKEN`, `HF_ENDPOINT`, `MODELSCOPE_API_TOKEN`, `MODELSCOPE_DOMAIN` | Access token and mirror for the two hubs |
| `ACEMUSIC_ABC2MIDI`, `ACEMUSIC_ABC2XML` | The score converters |
| `ACEMUSIC_AUDIOCPP_SERVER` | Absolute path of your own [audio.cpp](AUDIOCPP.md) server program; used instead of the installed versions |
| `ACEMUSIC_SD_CLI` | Path of your own `sd-cli` program for [artwork](SDCPP.md); used instead of the installed versions |
| `ACEMUSIC_PI` | Path of your own [pi](https://github.com/earendil-works/pi) program for [online language models](APP.md#online-language-models); used instead of the installed version |
| `ACEMUSIC_ALLOWED_HOSTS` | Host names, separated by commas, that the service also answers to, for a reverse proxy; read when the service starts |
| `ACEMUSIC_AUDIO_IPC` | `file` passes audio between the model processes in files instead of shared memory; for a computer where shared memory causes trouble |
| `ACEMUSIC_LOG_LEVEL` | How much the model processes log: `DEBUG`, `INFO` (default), `WARNING` or `ERROR` |
| `ACEMUSIC_UPDATE_URL` | Address of another update manifest, for a mirror or a test |
| `ACEMUSIC_INSTALL_DIR`, `ACEMUSIC_RELEASE_BASE_URL` | For the [install scripts](INSTALL.md): the folder to install into, and the address to download the release files from |
| `ACEMUSIC_LOW_VRAM`, `ACEMUSIC_SPLIT_VOCAB`, `ACEMUSIC_DECODER_HALF`, `ACEMUSIC_AUDIO_VRAM_GIB`, `ACEMUSIC_AUTO_CONFIG` | Memory switches of the NVIDIA runtime; see the [service guide](../skills/acemusic/references/service.md#launch-configuration-chosen-for-the-gpu) |
| `NO_COLOR` | Any value turns colours off |

Settings are saved in `~/.config/acemusic/settings.json` (under `XDG_CONFIG_HOME` when it is set).

## When something fails

| What you see | What to do |
| --- | --- |
| `acemusic: command not found` | The install directory, `~/.local/bin` by default, is not on `PATH`. Add it, or run the program by its full path. |
| `ps` says the service is not running | Normal before the first song. `acemusic service start` starts it. |
| The state stays `warming` | The models are loading. If nothing moves, read `~/.config/acemusic/service.log`. |
| The state is `failed` | `acemusic ps --json` names the cause under `failure`. Settings that need less memory were already tried. Fix the cause, then start again; `service.log` and the logs in the songs folder's `logs/` say more. |
| The models are not found | `acemusic download`, or `acemusic service start --models DIR` for a folder you already have |
| A process was killed for memory | Stop other services that hold models, choose a smaller precision, or start with `--staged` |
| `score` or `--cover` asks for SheetSage2 | Set it up as in [COVER.md](COVER.md) and check with `acemusic sheetsage2` |
