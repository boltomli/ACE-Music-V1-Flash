# HTTP API

English · [简体中文](i18n/zh/docs/API.md) · [日本語](i18n/ja/docs/API.md) · [한국어](i18n/ko/docs/API.md)

The service that holds the models answers HTTP on this computer. The page, the desktop app and the `acemusic` command all use the API described here, so anything they do, a program of yours can do too.

- [Basics](#basics)
- [A complete example](#a-complete-example)
- [Service state](#service-state)
- [Make a song](#make-a-song)
- [Follow a song](#follow-a-song)
- [Get the audio](#get-the-audio)
- [Control a song](#control-a-song)
- [Scores and covers](#scores-and-covers)
- [Pictures](#pictures)
- [Music videos](#music-videos)
- [Projects](#projects)
- [Stems](#stems)
- [Library](#library)
- [Prompts](#prompts)
- [Settings](#settings)
- [Performance profile](#performance-profile)
- [Errors](#errors)

## Basics

| | |
| --- | --- |
| Address | `http://127.0.0.1:23765`. When another program holds that port the service takes the next free one up to 23784; `acemusic ps` prints the address in use. |
| Reach | The service listens on this computer only. There is no login and no key. To use it from another machine, forward the port yourself, for example with an SSH tunnel. The page streams audio through an AudioWorklet, which browsers offer only on `https` or `localhost` pages: an SSH tunnel opened on `localhost` keeps live playback, while plain `http` on another address plays only from a buffer. |
| Host and Origin | To keep web pages in your browser away from the API, the service answers only requests whose `Host` is `localhost`, `127.0.0.1` or `[::1]` (any port), and refuses a `POST` whose `Origin` is a different site. Command line tools such as `curl` and an SSH tunnel (`ssh -L`) need nothing extra. A reverse proxy must send a loopback `Host`, or list its own names in `ACEMUSIC_ALLOWED_HOSTS` (comma-separated) when the service starts. |
| Methods | `GET` reads, `POST` changes. No other method is used. |
| Bodies | Requests and replies are JSON in UTF-8, except audio, images and uploads. A `POST` with no fields takes `{}` or an empty body. A JSON request is limited to 64 kB. |
| Start | The API does not start the service. Start it with `acemusic service start` or by opening the desktop app. |

The examples below use `curl` and [`jq`](https://jqlang.github.io/jq/), with the address in a variable:

```sh
ACE=http://127.0.0.1:23765
```

## A complete example

Start a song, wait until it is finished, and download it.

```sh
ID=$(curl -s -X POST $ACE/api/sessions \
  -d '{"caption": "Warm jazz piano, brushed drums", "duration": 30, "seed": 7}' | jq -r .id)

until [ "$(curl -s $ACE/api/sessions/$ID | jq -r .status)" = complete ]; do sleep 2; done

curl -s $ACE/api/sessions/$ID/flac -o piano.flac
```

The same in Python, with the progress printed as it arrives:

```python
import json, time, urllib.request

ACE = "http://127.0.0.1:23765"

def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(ACE + path, data=data)) as reply:
        return json.load(reply)

song = call("/api/sessions", {"caption": "Warm jazz piano, brushed drums", "duration": 30})
seen = 0
while True:
    page = call(f"/api/sessions/{song['id']}/events?since={seen}")
    for event in page["events"]:
        seen = event["seq"]
        if event["event"] == "audio":
            print(f"{event['end'] / 48000:.1f} s of audio")
    if page["status"] in ("complete", "stopped", "failed", "paused"):
        break
    time.sleep(1)

with urllib.request.urlopen(f"{ACE}/api/sessions/{song['id']}/flac") as audio:
    open("piano.flac", "wb").write(audio.read())
```

## Service state

### `GET /api/identity`

Tells this service from another program on the same port.

```json
{"service": "acemusic", "version": "0.4.0", "build": "3f9c2a7be41d8056"}
```

`build` names the sources the service was built from; two builds of one version differ.

### `GET /api/info`

What the service has loaded and what it is doing.

```json
{
  "readiness": "ready",
  "busy": false,
  "current": null,
  "running": [],
  "queued": [],
  "lm_backend": "mlx",
  "flash_precision": "4-bit",
  "audio_backend": "mlx",
  "audio_device": "gpu",
  "can_initialize": true,
  "warmup_seconds": 8.9,
  "sampling_defaults": {
    "plan":  {"temperature": 1.0, "top_k": 30,  "top_p": 0.9,  "penalty": 1.0,   "window": 0},
    "abc":   {"temperature": 0.7, "top_k": 30,  "top_p": 0.9,  "penalty": 1.005, "window": 100},
    "music": {"temperature": 1.0, "top_k": 100, "top_p": 0.95, "penalty": 1.2,   "window": 50}
  }
}
```

| Field | Meaning |
| --- | --- |
| `readiness` | `warming` while the models load, `ready`, `failed`, or `cold` when the service was started for a profile and has not loaded the models yet |
| `failure` | Only while `readiness` is `failed`: `cause`, the line of the log that says why, and `kind`: `graphics` (graphics memory), `memory`, `crash` (the graphics driver) or `other` |
| `smaller` | Only when the recommended configuration did not start here: its `cause` and `kind`, the `steps` that were given up (`no_drafter`, `staged`, `precision`), and `retrying` while the models are being started again |
| `busy` | A song is being generated |
| `current`, `running` | ID of the first song being generated, and the IDs of all of them |
| `queued` | IDs of the songs waiting |
| `lm_backend`, `flash_precision` | Language-model runtime and precision |
| `audio_backend`, `audio_device` | Runtime and device of the DiT and the audio decoder |
| `can_initialize` | Whether [`/api/model/initialize`](#post-apimodelinitialize) works on this service |
| `sampling_defaults` | Language-model sampling per stage, used when a request gives none |

A request that needs the models while `readiness` is not `ready` is answered with status 503.

### `GET /api/startup`

How loading went: one entry per model with `name`, `path`, `backend`, `status` (`loading`, `loaded`, `failed`), the measured `seconds`, and `error` on failure; `warmup` seconds per component; `hardware` (device, GPUs, total and available memory); `models_root`; `readiness`; and `seconds`, the total so far.

### `GET /api/launch`

The hardware that was found, the configuration recommended for it and what this launch applied.

After a failed model switch, the restored service includes `model_restored: true` in this response. The optional `log` field gives the service log path. An adapter failure reports `lora_error` separately.

```json
{
  "hardware": {"os": "macos", "arch": "aarch64", "ram_bytes": 51539607552, "unified_memory": true,
               "gpus": [{"index": 0, "vendor": "apple", "name": "Apple M5 Max", "total_bytes": 51539607552}]},
  "recommended": {"runtime": "mlx", "tier": "Apple Max and Ultra", "precision": "int4", "staged": false},
  "mode": "auto",
  "applied": {"staged": false},
  "notes": []
}
```

### `POST /api/launch`

`{"recommended": true}` starts the service again with the recommended configuration after it had to use less, or after a failed start (202, `{"restarting": true}`).

### `GET /api/logs`

The end of the service's log, as **Settings** › **Logs and feedback** shows it. `errors=1` returns only the lines that report a fault. User names, personal folders, email addresses and keys are removed from every line.

```json
{
  "available": true,
  "system": [["ACE Music", "0.4.0"], ["System", "macOS 26.3 · arm64"]],
  "lines": [{"text": "13:03:30.439 | SUCCESS | engine | models ready", "error": false}]
}
```

`available` is false when the service runs in a terminal, which then shows the log. `GET /api/logs/export` returns the longer logs of the service, the installer and the model processes as one text file, cleaned the same way. A service started with `--tunnel` does not have these routes.

### `GET /api/service/config`

The options this service was started with, as strings (`models`, `out`, `staged`, `bits`, `backend`, `lm-backend`, …). `acemusic service start` reads it to check that a running service matches the options it was given.

### `POST /api/model/wake`

Starts loading the models when `readiness` is `cold`. Replies `{"accepted": true}`.

### `POST /api/model/initialize`

`{"weight_bits": 4}` reloads the language model at 4, 8 or 16 bits. It works on the MLX backend, when no song is running or queued. The reply has status 202 and the body of `/api/info`; read `/api/info` until `readiness` is `ready` again. The precision that loads is saved as `mlx_bits` in the settings file, and the next start loads it again unless `--bits` is given.

### `POST /api/shutdown`

Stops the service and frees the models' memory. The reply, status 202, is `{"shutting_down": true}`. The service then stops taking new songs, lets the running one save its state, and ends its model processes. The request being accepted does not mean the service has ended yet: it has ended when the port refuses connections.

```sh
curl -s -X POST $ACE/api/shutdown
```

## Make a song

### `POST /api/sessions`

Starts a song. Only `caption` is required.

```sh
curl -s -X POST $ACE/api/sessions -d '{
  "caption": "Synth pop, bright female vocal, 118 BPM",
  "lyrics": "[Verse]\nNeon on the water\n\n[Chorus]\nStay a little longer",
  "duration": 150,
  "seed": 42,
  "abc": true
}'
```

```json
{
  "id": "71e7e6b03f0445e683e8959004475084",
  "status": "running",
  "options": {"caption": "Synth pop, bright female vocal, 118 BPM", "duration": 150, "seed": 42, "abc": true},
  "song": {"title": "Synth pop, bright female vocal, 118 BPM", "rating": 0, "workspace": "default",
           "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=draft"},
  "batch": ["71e7e6b03f0445e683e8959004475084"]
}
```

`options` returns the request with every default filled in. `status` is `queued` when another song is being generated. `batch` lists the IDs of all songs this request started.

| Field | Type | Meaning |
| --- | --- | --- |
| `caption` | text | What the song should sound like: style, instruments, mood, voice, tempo |
| `lyrics` | text | Lyrics with section tags such as `[Verse]`; empty for an instrumental |
| `duration` | seconds | Omit for automatic length. ACE-Step and YuE2 also accept `-1`. Flash accepts 0.08–600 seconds, YuE2 accepts 1–360 whole seconds, ACE-Step 1.5 accepts 10–600 and 1.0 accepts 10–240. |
| `yue2_cot` | text | Native YuE2 only. `full` plans melody and chords, `melody` plans just the melody, and `off` skips ABC. Defaults to `full` for new songs and `melody` with a supplied score. A score requires `full` or `melody`. |
| `max_duration` | seconds | Upper limit; a smaller `max_duration` also limits `duration` |
| `seed` | integer | Sampling seed. Missing or negative: the service draws one and reports it in `options.seed`. |
| `abc` | boolean | `true`: write a score before the music |
| `music` | boolean | `false`: write the score only, no audio |
| `score` | text | An ABC score to follow instead of writing one. Its tempo, key and metre go into the plan. |
| `reference_id` | text | ACE-Step 1.5 only. The full ID of a finished library song with audio, to cover it directly from the recording. Leave out `score` and `abc`. |
| `score_octaves` | -2 to 2 | Move the vocal line of `score` by whole octaves before following it, for a cover sung by another voice: `1` lets a woman sing a man's song, `-1` the reverse. The moved score is what the song keeps. |
| `score_semitones` | -12 to 12 | Move the whole of `score` to another key by semitones before following it: the key, every note and the chord names. A man's song is often sung by a woman a fourth or fifth higher (5 or 7). |
| `score_speed` | 0.5 to 2 | Play `score` this many times faster, instead of `score_bpm`. `duration` changes with it in the same way. |
| `score_bpm` | 30 to 300 | Play `score` at another tempo. The melody keeps the pace nearest to its own: the tempo given, half or double. `duration` is then the original song's length and changes with the tempo. |
| `score_chords` | boolean | `false`: take the chord names out of `score`, so that the model chooses the chords |
| `score_instrumental` | boolean | `true`: give the sung melody of `score` to an instrument and make the song without words, whatever `lyrics` holds |
| `voice` | song ID | Flash only. Sing the song with the voice of this song, whose voice clip must exist (see [References](#post-apisessionsidreference)). Needs `lyrics` and `music`, refuses `score`, and turns `abc` on. |
| `style` | song ID | Flash only. Follow the style of this song, whose style clip must exist |
| `style_slot`, `style_turn` | boolean | Give the style clip in the prompt's reference slot (default `true`), in an earlier chat turn (default `false`), or both |
| `bpm`, `keyscale`, `timesignature` | number, text, text or number | Replace the plan's tempo, key (`"B♭ major"`) and metre (`"3/4"`, or the beats per bar; `6` alone is 6/8). A score the model writes opens with the same values; a given `score` is moved to the given `bpm` |
| `language` | text | The vocal language as one code such as `en` or `ko`, written into the plan |
| `plan_caption` | text | A description that replaces the one the model writes in its plan, up to 2048 characters. The music tokens and the DiT follow it; `metadata.condition.caption_source` is then `given`. Placeholders such as `N/A` and model markers such as `</think>` are refused. |
| `plan_caption_prompt` | boolean | `true`: after the plan, the score and music stages also read `plan_caption` in place of `caption`. Needs `plan_caption`; the description, lyrics and their headings must fit 4096 characters. Default `false`. |
| `streaming` | boolean | Flash defaults to `true`. For ACE-Step 1.5, set `true` to stream. YuE2 and ACE-Step 1.0 always render the whole song. |
| `think` | boolean | ACE-Step 1.5 only. `false`: the language model writes only the plan, without music tokens, and the DiT makes the whole song from it. No streaming, no `reference_id`. Default `true`. |
| `batch` | integer | Number of songs to start, with seeds `seed`, `seed + 1`, … |
| `concurrency` | 1 to 4 | How many queued new songs may be generated together. Default 1. |
| `workspace` | text | ID of the library workspace the song goes to |
| `sampling` | object | Language-model sampling per stage (`plan`, `abc`, `music`), for example `{"music": {"temperature": 0.9, "top_k": 80}}`. Fields: `temperature`, `top_k`, `top_p`, `penalty`, `window`. |
| `hissyfilter` | 0 to 1 | Strength of the optional [filter after the audio decoder](COVER.md#continue-or-re-render-an-uploaded-song). Default 0, off. Status 400 when `/api/info` has no `hissyfilter: true` |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | | DiT solver (`ab3`, `euler16`), steps, guidance, frames recomputed at a window seam, and bars per score update. The defaults are the evaluated recipe. |
| `audiocpp_options` | object | Options of the selected audio.cpp model; see [CLI and API](AUDIOCPP.md#cli-and-api) |

A song's `status` is one of:

| Status | Meaning |
| --- | --- |
| `created`, `queued` | Accepted and waiting |
| `running` | Being generated |
| `pausing`, `paused` | Pause requested, and paused; `resume` continues it |
| `stopped` | Ended early; what was generated is kept |
| `complete` | Finished |
| `failed` | An error ended it; the last `error` event says why |

### Preview and edit a Flash plan

Send a description with `"abc": false` and `"music": false`, without a score.
This creates a library entry with no audio. Read the final `metadata` event.
For the song, send a new request with the original `caption`, lyrics and resolved seed.
Copy the plan's description to `plan_caption` and set any of `language`, `bpm`,
`duration`, `keyscale` and `timesignature`. Omit a field to let Flash choose it.
Set `music` to true and select `abc` independently.

The web page exports a UTF-8 JSON file with `format` set to
`acemusic-generation-inputs`, `version` set to 1, and two objects.

- `options` holds the direct Flash inputs for one song, including edited plan fields and a numeric seed. Exporting a draft resolves a random seed and displays it in the form.
- `runtime` records `model` (`flash`) and available precision, loop depth and window settings. These settings stay local on import. An active LoRA adds `lora` with `name`, `sha256` and `scale`. A Flash DiT LoRA adds `dit_lora` with the same fields. A missing or null field means no adapter.

Import checks the file (up to 64 KiB) and the current adapter's digest and strength before replacing the form. The adapter can have a different local filename. Import never starts generation or switches adapters. Uploads, covers and requests with a supplied score cannot be exported in this format.

### `GET /api/sessions/{id}`

The same object without `batch`: `id`, `status`, `options` and `song` (`title`, `rating`, `workspace`, `cover`).

## Follow a song

### `GET /api/sessions/{id}/events?since=N`

Add `&progress=1` to read the latest `progress` alongside the events. It is `null` between stages and after completion. The `stage` is `first_window` (streaming music tokens), `music` (full-song tokens) or `dit` (steps in the current pass). Divide `current` by `total` for the stage fraction. Automatic YuE2 songs have no known full length until the model stops, so `total` can be `null`. The snapshot does not advance the event cursor.

Returns the events after number N, at most 256 at a time, and the song's status.

```json
{
  "events": [
    {"seq": 1, "event": "status", "status": "running", "seed": 42, "elapsed": 0.0},
    {"seq": 10, "event": "metadata", "elapsed": 1.5,
     "metadata": {"bpm": 118, "keyscale": "A major", "timesignature": 4, "duration": 150,
                  "language": "en", "caption": "…"}},
    {"seq": 23, "event": "audio", "start": 0, "end": 215040, "sample_rate": 48000, "elapsed": 9.7}
  ],
  "status": "running"
}
```

Poll with `since` set to the `seq` of the last event you have. Every event carries `seq`, `event`, `id` and, for a generated song, `elapsed`, the seconds since the song started.

| `event` | Fields | Meaning |
| --- | --- | --- |
| `status` | `status` | The song changed state. The first one carries `seed`; the last carries `samples`. |
| `metadata` | `metadata` | The plan: `bpm`, `keyscale`, `timesignature`, `duration`, `language`, `caption` |
| `abc` | `text` | The score so far |
| `abc_final` | `text` | The finished score |
| `lm_progress` | `stage`, `tokens`, `seconds` | Tokens written so far in the current stage (`plan`, `abc` or `music`). Each one replaces the one before; do not add them up. |
| `stage_end` | `stage`, `reason`, `seconds`, `tokens` | A stage is finished |
| `dit`, `decoder` | `start`, `end`, `seconds` | One window is through the DiT or the audio decoder. `start` and `end` are frames, 25 per second. |
| `audio` | `start`, `end`, `sample_rate` | Samples `start` to `end` can now be fetched |
| `first_pcm` | `samples` | The first audio is ready |
| `fork` | `source`, `seed` | This song is a retake of `source` |
| `warning`, `error` | `message` | |

Other events may appear; ignore the ones you do not know. The length of the audio so far is the `end` of the last `audio` event divided by 48000.

## Get the audio

### `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg`

The song as a file: 48 kHz stereo, loudness-matched to −16 LUFS. It works for a finished song and for a paused or stopped one, which gives what was generated. A song with no audio yet answers 400. `/m4a` is AAC and needs FFmpeg, except on a Mac.

```sh
curl -s $ACE/api/sessions/$ID/mp3 -o song.mp3
```

### `GET /api/export/formats`

The download formats of this computer: `formats`, a list with `id` (`flac`, `mp3`, `wav`, `m4a`, `opus`, `ogg`), `media` (the content type), `available` and `reason`, which says what is missing when `available` is `false` and is `null` otherwise.

### `POST /api/archives` and `GET /api/archives/{name}`

Packs the audio of several songs into one ZIP. `POST` takes `ids`, up to 200 song IDs, and `format` (default `flac`). It replies when the ZIP is ready with `url`, the address to fetch it from, `songs`, the number of songs in it, and `skipped`, the number left out because they have no audio or could not be exported. The ZIP can be fetched for an hour.

### `GET /api/sessions/{id}/pcm?start=S&end=E`

Raw samples S to E, for playing a song while it is generated. The body is 32-bit float, little-endian, stereo interleaved, at 48 kHz: 8 bytes per sample frame. A request covers at most 32 seconds (1 536 000 frames) and cannot go past the `end` of the last `audio` event.

```sh
curl -s "$ACE/api/sessions/$ID/pcm?start=0&end=480000" -o first-10s.f32
ffplay -f f32le -ar 48000 -ch_layout stereo first-10s.f32
```

`mix=preview` (the default while a song is generated) returns the audio as it arrives; `mix=track` (the default once it is complete or stopped) returns it with the final loudness.

### `GET /api/sessions/{id}/cover`

The song's cover image. `POST` the bytes of a PNG, JPEG or WebP image, with the matching `Content-Type`, to replace it.

## Control a song

Each of these takes `{}` and replies with the song's object.

| Request | Effect |
| --- | --- |
| `POST /api/sessions/{id}/pause` | Pause at the next safe point. The status goes to `pausing`, then `paused`. |
| `POST /api/sessions/{id}/resume` | Continue a paused song |
| `POST /api/sessions/{id}/stop` | End the song and keep what was generated |

### `POST /api/sessions/{id}/retake`

Starts a new song that keeps the beginning of this one and writes the rest again. The original stays. Pause or stop a running song first.

| Body | Keeps |
| --- | --- |
| `{"seconds": 30, "seed": 43}` | The first 30 seconds of audio. The cut is rounded down to a whole music token, 80 ms. |
| `{"abc_prefix": "X:1\n…", "seed": 43}` | The given opening bars of the score |
| `{"rerender": true, "seed": 43}` | The music tokens; all of the audio is made again. The song must be complete. `strength` (above 0, up to 1) below 1 starts from the song's own latent; lower stays closer to it. |
| `{"seconds": 30, "until": 45, "seed": 43}` | Everything outside 30 to 45 seconds. `length` sets the seconds of new music: without it the part keeps its length, 0 cuts it out, and with `until` equal to `seconds` the music is inserted. `next_line` is the number, from 1, of the line of the lyrics sung right after the part, which lets the model read what follows; the default is the line after the changed words, or 0, which turns it off, when they begin a verse. The song must be complete. Times are rounded to 80 ms, and up to 0.64 seconds next to each join is rendered again. |

The reply is the new song's object. Its `fork` event names the source and the real cut. `lyrics` and `caption` replace the song's text for whatever is made again, except with `abc_prefix`; the new song then has no score. `until` and `strength` need the PyTorch or MLX audio backend. `hissyfilter` changes the filter's strength for the new song; without it the source's setting stays.

An uploaded song needs a description and one `encode` first.

### `POST /api/sessions/{id}/encode`

Makes the audio latent and music tokens of an uploaded song, after which its object has `song.encoded: true`. The body is `{}`. The reply comes when the song is encoded: `checkpoint`, `frames` (25 per second), `encoder_seconds`, `tokenizer_seconds` and `seconds`. A running song finishes first. Status 400 when the [audio encoder](COVER.md#continue-or-re-render-an-uploaded-song) isn't installed.

### `POST /api/sessions/{id}/reference`

Makes a clip of a finished song for `voice` or `style` in a new song. `GET` on the same path returns the clips that exist.

```json
{"kind": "voice", "start": 48, "lyrics": "the words sung in the clip"}
```

`kind` is `voice` or `style`. Without `start` the service chooses the passage. A voice needs the song's separated vocal, and its words: from `lyrics`, or from the vocal's transcription ([Stems](#stems)). The reply has `start`, `end` and `seconds`, the time the encoding took, and for a voice the `lyrics`. Status 400 names what is missing.

## Scores and covers

### `POST /api/sessions/{id}/score`

Returns the song's score.

```json
{"abc": "X:1\nM:4/4\nL:1/8\nK:C\nCDEF GABc|", "source": "song", "seconds": 30.0}
```

`source` is `song` when the song was generated with a score. Otherwise SheetSage2 transcribes the audio, the reply has `source: "sheetsage2"`, and the score is kept with the song. The song must be finished. Without SheetSage2 the reply is status 409 with `{"error": "Install SheetSage2 first", "install": true}`.

### Make a cover

A cover is a new song that follows another song's score:

```sh
ABC=$(curl -s -X POST $ACE/api/sessions/$ID/score | jq -r .abc)
curl -s -X POST $ACE/api/sessions -d "$(jq -n --arg abc "$ABC" \
  '{caption: "Jazz trio, brushed drums, gentle vocal", score: $abc, duration: 30}')"
```

Give the original's length as `duration`, and its lyrics as `lyrics` to keep them.

### `GET /api/cover` and `POST /api/cover/setup`

`GET /api/cover` says whether SheetSage2 is set up: `ready`, `folder`, `device`, `error`. `POST /api/cover/setup` with `{"folder": "/path/to/folder"}` checks a folder that holds `SheetSage2/`, `MERT-v2-FullSong/` and `.venv/`, and remembers it when it works. [COVER.md](COVER.md) describes the installation.

## Pictures

Artwork and video clips made by a model with stable-diffusion.cpp. One picture or clip is drawn at a time, and none while the models work.

| Request | Effect |
| --- | --- |
| `GET /api/pictures` | `models` (`id`, `name`, `license`, `size`, `download`: bytes still to fetch, `installed`, and `video` with `width`, `height` and `seconds` for a video model, and `online` (true for a model of an [online provider](APP.md#video-models-of-an-online-service), with the `provider` that would run it, `last` when a clip can end with a picture, and the `lengths` in `video`)), `providers` (each with its `models`, `key`: whether there is a key, and `preferred`: used first; the key itself is never returned), `problems` (recipes of your own that cannot be used, with the reason), `styles`, the chosen `model` and `video_model`, `install` with its progress, the installed engine `versions`, the `version` in use and the `recommended_version`, `supported` and, where there is no engine, the `reason` |
| `GET /api/pictures/versions` | The newest published engine versions for this computer: `version`, `published`, `size`, `installed`. Asks GitHub |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}`, `{"provider": ID, "key": KEY}` | Downloads a model or an engine version, stops that, chooses an installed one, or keeps the key of a provider (an empty key removes it). `{"provider": ID, "prefer": true}` uses that provider first |
| `GET /api/encoder` | The audio encoder of uploaded songs: `installed`, `download` (bytes still to fetch) and `install`, the download with its `status` (`running`, `complete`, `cancelled` or `failed`), `error`, `bytes` and `bytes_done` |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | Starts or stops that download. The service goes on working meanwhile |
| `GET /api/sessions/{id}/pictures` | The song's `pictures`, newest first, `used`, a `suggestion` (`style`, `scene`) and `status`: `idle`, `waiting` or `drawing`, with `done`, `total` and `progress`. `error` tells why the last drawing failed. `?turn=N` suggests another scene |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed", "kind", "from", "last", "seconds", "look"}` | Begins drawing. All fields are optional; `count` is 1 to 8, `shape` is `square`, `wide` or `tall`. With `"kind": "video"` a video model makes clips: WebM on this computer, MP4 online. `from` lists the pictures they begin with and `last` is the one they end with, each the name of a picture of the song or a `data:image/jpeg;base64,` address. `seconds` is one of the model's `lengths`. A `scene` without `style` is used as it is; `look` holds words about the style only, and the scenes then come from the song |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | Makes a picture the song's cover, or deletes it |
| `POST /api/sessions/{id}/pictures/original` | Brings back the cover the song came with |
| `POST /api/sessions/{id}/pictures/cancel` | Stops drawing; finished pictures stay |

## Music videos

The page draws and encodes music videos itself. The service hands it what the model wrote and keeps the file.

| Request | Result |
| --- | --- |
| `GET /api/sessions/{id}/visuals` | `rate` (25 frames per second), `tokens` (one music token per frame), `latent` (`rows`, `frames` and `data`: the latent as 8-bit values in base64, row by row; related channels are next to each other), `abc` (the written score) and `seconds` (the time the song took to make). For uploads and songs of other models the fields are empty and `latent` is `null` |
| `POST /api/sessions/{id}/video?at=N` | Stores the body, up to 16 MiB, at byte N of a new film. A piece at 0 starts over; later pieces may not leave a gap |
| `POST /api/sessions/{id}/video?finish=N` | Publishes the film when all N bytes have arrived, and returns `{"video": N}` |
| `POST /api/sessions/{id}/video?cancel=1` | Drops an unfinished film; an earlier one stays |
| `GET /api/sessions/{id}/video` | The last exported MP4 file |
| `GET /api/sessions/{id}/video?info=1` | `{"video": bytes}`, or `null` when there is none |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | Also `making`, how far the video that `acemusic video` asked for is: `done` from 0 to 1, `finished` or `error` |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`, the cuts made on the page, or `null`. `POST` saves them |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | Adds a picture or video to use in the film, in pieces like the film itself; `finish=N` ends it, `cancel=1` drops it, `remove=1` deletes it |
| `GET /api/sessions/{id}/video/media` | The added files; with `?file=NAME`, one of them |

## Projects

The projects of [the editor](APP.md#the-editor). Times in `ops` are seconds; inside `project` they are samples at 48 kHz. Everybody who changes a project gives a name in `by`.

| Request | Result |
| --- | --- |
| `GET /api/projects` | The projects, the one changed last first: `id`, `name`, `revision`, `updated`, `width`, `height`, `length` (samples), `clips` (how many), `film` (the song whose music video it is) |
| `POST /api/projects` `{"project", "film"}` | Makes a project from the whole of it. Returns `id`, `revision` and `project` |
| `GET /api/projects/{id}` | `project` with its tracks and clips, and `revision` |
| `GET /api/projects/{id}/outline` | The project in short, for an agent: tracks, clips and `length` in seconds, `files`, `revision`, `agents` at work and `making` |
| `POST /api/projects/{id}/edits` `{"ops", "by", "note", "base", "doing", "dry_run", "request"}` | Does all of the operations or none. `base` is the revision they were decided on; `dry_run` changes nothing; the same `request` sent twice is done once. Returns `revision`, `changed`, `removed`, `made` and `notes`. 409 with `conflicts` and `now` when somebody else has changed the same clip since |
| `POST /api/projects/{id}` `{"base", "by", "note", "set", "tracks", "order", "clips"}` | What the page sends: new and different tracks and clips by their ids, `null` for those gone. 409 with `conflicts` as above |
| `POST /api/projects/{id}/undo` `{"by", "revision"}` | Takes back the last change of `by`, or the one of `revision` |
| `GET /api/projects/{id}/changes?since=N` | `changes` after revision N, each with `by` and `note`, and `revision`, `agents`, `making` |
| `POST /api/projects/{id}/agents` `{"by", "doing"}` | Says who is at work and on what; an empty `doing` leaves. `GET` lists them |
| `GET /api/projects/{id}/make` | What can be made here (`speech`, `sound`, `music`, `picture`, `video`, with their models) and the `jobs` |
| `POST /api/projects/{id}/make` `{"items", "by", "paid"}` | Makes 1 to 40 clips and puts them in their places. Returns `clips` (ids) at once; follow `making`. Without `paid`, online models are refused. `{"cancel": CLIP}` stops one |
| `GET /api/projects/{id}/look?at=1,2.5` | Frames of the film in one JPEG, at the times `at` (up to 48), or `count` of them between `from` and `to`; `width` is that of each frame |
| `POST /api/projects/{id}/export` `{"quality", "fps", "from", "to"}` | Writes the film; `quality` is 480, 720, 1080, 1440 or 2160, `fps` 24, 25, 30, 50 or 60 (default: those of the project). `GET` tells how far it is: `done` from 0 to 1, `finished` (bytes) or `error` |
| `GET /api/projects/{id}/film` | The exported MP4 |
| `POST /api/projects/{id}/media?file=NAME&at=N` | Stores a file in pieces of up to 16 MiB; `finish=N` ends it. NAME is 32 hexadecimal digits and the ending of the file. `GET` returns it |
| `POST /api/projects/{id}/files` `{"file", "name"}` | Makes a stored file known to the project, under its own `name`. `GET` lists the files |
| `POST /api/projects/{id}/copy` `{"name"}` | Makes a second project of it, with files of its own, under `name`. Returns `id` and `revision` |
| `POST /api/projects/{id}/sound?at=N` | Takes a finished mix as a WAV file in pieces, as `media` does; `format=flac`, `mp3`, `m4a`, `opus` or `ogg` writes it in that format, and `GET` returns it once |
| `POST /api/projects/{id}/delete` `{}` | Deletes the project and its files |

The operations of `edits` and the fields of `make` are described in [the agent skill](../skills/acemusic/SKILL.md#edit-a-film-on-many-tracks). `look`, `export` and adding a video or a sound need Chrome, Edge, Chromium or Brave on the computer of the service.

## Stems

### `GET /api/sessions/{id}/stems`

The song's tracks, the task running on them, and the audio.cpp models installed for each kind of work:

```json
{"status": "complete", "model": "htdemucs", "family": "htdemucs", "license": "MIT (Meta Demucs)", "scale": 0.904, "seconds": 8.11,
 "stems": [{"name": "vocals", "file": "vocals.opus", "url": "/api/sessions/ID/stems/vocals.opus", "export": "/api/sessions/ID/stems/vocals/audio", "peak": 0.73, "rms": 0.09, "score": false, "notes": true},
           {"name": "vocals-sung", "url": "/api/sessions/ID/stems/vocals-sung.opus", "export": "/api/sessions/ID/stems/vocals-sung/audio", "peak": 0.56, "rms": 0.08, "score": false, "notes": false,
            "derived": {"from": "vocals", "kind": "svs", "model": "soulx-svs", "family": "soulx_singer", "license": "Apache-2.0", "reference": {"song": "ID2", "track": "vocals"}}}],
 "sections": [{"start": 0.0, "label": "A"}, {"start": 16.8, "label": "B"}],
 "job": {"kind": "svs", "track": "vocals", "status": "complete", "model": "soulx-svs", "output": "vocals-sung", "seconds": 169.06},
 "models": {"htdemucs": {"family": "htdemucs", "backend": "metal", "license": "MIT (Meta Demucs)", "available": true}},
 "tools": {"midi": {"rosvot": {"family": "rosvot", "backend": "metal", "license": "Apache-2.0 (checkpoints), MIT (code)", "available": true}},
           "svc": {"soulx-svc": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}},
           "svs": {"soulx-svs": {"family": "soulx_singer", "backend": "metal", "license": "Apache-2.0", "available": true}}},
 "transcription": true}
```

`status` is `none`, `running`, `complete`, `failed` or `cancelled`. Stems are stored as Opus at `scale` so that none clips; multiplied by `1 / scale` they add up to the song. Sections with the same `label` sound alike. When a later separation failed or was cancelled, the earlier stems stay and `last_attempt` says what happened. `transcription` says whether SheetSage2 is set up. `engine` says whether an audio.cpp engine is installed. Each model in `models` and `tools` has `available`, and when it is false, `reason`: `engine` (no audio.cpp engine is installed) or `build` (the installed engines do not include its family or device). A model whose weights are missing is not listed. A slow separation model has `slow: true` and `pace`, the seconds of work per second of audio where it was measured (DeFormer on Apple Metal), or `null`.

A track with `derived` was made in the Studio from the track `from`: `kind` `svc` is a voice conversion, `svs` singing synthesis. `notes` says whether the track has an audio.cpp transcription. `job` is the last track task on this song (`kind` `midi`, `svc` or `svs`); while its `status` is `running`, separation and other tasks wait. `tools` lists the installed models per kind of task with their licenses; each license applies to what the model makes.

### `POST /api/sessions/{id}/stems`

`{"model": "htdemucs"}` starts a separation of a finished song and returns the running state; poll the GET until `status` changes. While a separation runs, the state has `progress`, and while a track task runs, `job.progress`: `{"kind", "steps", "step", "step_index", "stage", "done", "total", "piece", "pieces", "fraction", "started", "step_started", "unit", "advanced", "updated"}`. `done` of `total` are the chunks, windows or segments the model has finished in the current step, as the audio.cpp engine counts them; `fraction` is the share of the whole task done, or `null` while the current step cannot count its work. `piece` of `pieces` is set when a long track is sent to the model in pieces. `unit` is `chunk` when `done` counts pieces of the audio, which take about the same time each, or `phase` when it counts a model's fixed stages (ROSVOT), from which no time left should be estimated; `advanced` is when the count last moved. Times are Unix seconds. `model` may be left out when one model is installed. `POST /api/sessions/{id}/stems/cancel` stops a separation or a track task.

### Tracks

| Request | What it does |
| --- | --- |
| `GET …/stems/{name}.opus` | The stored track, Opus at `scale` |
| `GET …/stems/{name}/audio.{format}` | The track at the song's level in a download format: `flac`, `mp3`, `wav`, `m4a` (AAC), `opus` or `ogg` (Vorbis) |
| `POST …/stems/{name}/notes` `{"model": "rosvot"}` | Transcribes the track to MIDI with an audio.cpp model from `tools.midi`. `{name}` `mix` transcribes the whole song. Returns the running state; poll the GET until `job.status` changes |
| `GET …/stems/{name}/notes` | The kept transcription: `model`, `family`, `license`, `seconds`, `parts` (`name`, `program`, `drums`, `notes` as `[start, end, MIDI pitch, velocity]` in seconds) |
| `GET …/stems/{name}/notes.mid` | The same transcription as a standard MIDI file |
| `POST …/stems/{name}/lyrics` `{"model": "qwen3-asr"}` | Transcribes the lyrics of a vocal track with an audio.cpp model from `tools.asr`; an optional `language` (for example `"Chinese"`) skips language detection. Returns the running state; poll the GET until `job.status` changes |
| `GET …/stems/{name}/lyrics` | The kept lyrics: `model`, `family`, `license`, `seconds`, `language`, `text`, `lines` (`start`, `end` in seconds, `text`) and `words` (`word`, `start`, `end`) |
| `GET /api/sessions/{id}/timed-lyrics` | The song's own lyrics with their times: `lines` (`row`: the line of `lyrics` from 0, `text`, `start`, `end` in seconds, `estimated`), `sung` (how many lines have words to sing), `track` (`vocals` or `mix`, where the words were heard; `null` before), `source` (the track that would be listened to now; `null` without audio), `model`, `language` and `job` (as in the stems) |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": "qwen3-asr"}` | Listens to the song with a model from `tools.asr`, to the voice alone when it is separated; both fields are optional. Poll the GET until `job.status` is not `running`; `stems/cancel` stops it |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | The timed lyrics as an LRC file; status 400 before there are times |
| `POST …/stems/{name}/convert` | Gives a vocal track another voice and keeps the melody, words and timing; see below. The result is a new track `{name}-{family}` |
| `POST …/stems/{name}/sing` | Sings the lyrics again on the vocal's melody in another voice; see below. The result is a new track `{name}-sung` |
| `POST …/stems/references` | The body is an audio file (at most 50 MB, shorter than 10 minutes). Returns `{"upload": "ref-…"}` to use as a voice reference |
| `POST …/stems/{name}/delete` `{}` | Removes a track made in the Studio; separated stems are replaced by separating again |
| `POST …/stems/save` `{"tracks": [{"name": "drums", "volume": 1.0}, …]}` | Mixes the tracks at their volumes (0 to 2) into a new song in the library and returns it. `song.studio` names the source song and the tracks |

`convert` takes `{"model": "soulx-svc", "reference": {"song": "ID2", "track": "vocals"}, "pitch_shift": 0}`. The reference is another song's separated track, or `{"upload": "ref-…"}`; `convert` uses its loudest 30 s. `pitch_shift` is in semitones, from −24 to 24.

`sing` takes the same fields and `lyrics`, the words to sing; the song's own lyrics are used when it is left out. `reference.lyrics` gives the words the reference sings; it is required with an uploaded reference, and with a library song it replaces that song's lyrics or their transcription. The vocal's notes and the reference's notes are read with ROSVOT, which must be installed; one sung phrase of 6 to 16 s from the reference sets the voice. Lyrics are Mandarin, plus vocables such as oh, yeah or la; other English words are refused with the list of words to change.

### `POST /api/sessions/{id}/stems/{name}/score`

Transcribes one stem with SheetSage2 and keeps the result. The reply has `abc` and `notes`, a list of `[start, end, MIDI pitch]` with times in seconds. The GET returns the kept result, or `{"abc": null}`.

## Library

### `GET /api/sessions`

Lists the library, 20 songs a page.

```sh
curl -s "$ACE/api/sessions?q=jazz&sort=newest&offset=0"
```

```json
{
  "sessions": [
    {"id": "71e7e6b03f0445e683e8959004475084", "title": "Evening piano", "caption": "Warm jazz piano",
     "status": "complete", "seconds": 30.0, "seed": 7, "rating": 1, "workspace": "default",
     "updated": 1796208991.9, "cover": "/api/sessions/71e7e6b03f0445e683e8959004475084/cover?v=final"}
  ],
  "more": false
}
```

| Parameter | Meaning |
| --- | --- |
| `source` | Add `source=1` to include a `source` object in each row. Uploads return `{"upload": true}` without the filename. Generated songs return `model` and any recorded `step_lm`, `step_dit` and `step_vae` values. |
| `q` | Search text |
| `offset` | Number of songs to skip; add 20 while `more` is `true` |
| `sort` | `newest` (default), `oldest`, `liked` |
| `workspace`, `playlist` | Only songs of that workspace or playlist, by ID |

### `POST /api/sessions/{id}/song`

Changes a song's library entry: any of `title`, `rating` (1 liked, −1 disliked, 0 neither), `workspace` and `comment` (the listener's note, at most 4000 characters; an empty string or `null` removes it); for an uploaded song also `caption` and `lyrics`. Replies with the entry. A song with a comment carries it as `song.comment` in `GET /api/sessions/{id}` and as `comment` in the library rows, and the library search (`q`) also matches it.

```sh
curl -s -X POST $ACE/api/sessions/$ID/song -d '{"title": "Evening piano", "rating": 1}'
```

### `POST /api/library/upload`

Adds an audio file to the library. The body is the file itself, up to 300 MB. `X-Filename` gives its name and `X-Workspace` the workspace, both URL-encoded. Title, description and lyrics come from the file's tags.

```sh
curl -s -X POST $ACE/api/library/upload -H 'X-Filename: original.flac' --data-binary @original.flac
```

### `GET /api/library` and `POST /api/library`

Workspaces separate projects; playlists collect songs.

```json
{"workspaces": [{"id": "default", "name": ""}],
 "playlists": [{"id": "534613cd7703", "name": "Favourites", "songs": []}]}
```

`POST` takes an `action` and replies with the same object after the change.

| `action` | Other fields |
| --- | --- |
| `create_workspace`, `create_playlist` | `name` |
| `rename_workspace`, `rename_playlist` | `id`, `name` |
| `delete_workspace`, `delete_playlist` | `id` |
| `add_song`, `remove_song` | `id` (the playlist), `song` |
| `delete_song` | `id` — Permanently deletes the song, its library files and all playlist entries. Wait until generation has finished or paused. |

## Prompts

### `GET /examples.json`

The 200 built-in examples: `id`, `language`, `family`, `style`, `caption`, `lyrics`.

### `GET /api/prompts` and `POST /api/prompts`

`GET` returns `{"prompts": [...]}`, the prompts you saved, newest first.

```json
{"id": "m66160a", "created": 1796208994.1, "name": "Evening", "caption": "Warm jazz piano",
 "lyrics": "", "language": "", "style": ""}
```

| `action` | Other fields | Reply |
| --- | --- | --- |
| `save` | `caption`, `lyrics`, `name`, `language`, `style` | The saved prompt. Saving the same description and lyrics again returns the one already there. |
| `update` | `id` and the fields to change | The prompt |
| `delete` | `id` | |

## Settings

### `GET /api/models/installed`

Checks the active models directory locally. Returns availability flags for `flash`, `step10`, and `yue2`. Each `step15` entry is an installed `[LM, DiT, VAE]` combination.

### `GET /api/settings` and `POST /api/settings`

`GET` returns the folders in use: `{"models": DIR, "audio": DIR}`.

`POST` with `{"models": DIR, "audio": DIR}` saves the folders and restarts the service on them; the reply is status 202 with `{"restarting": true}`. The service checks the files required by the selected model. It is refused while a song is being generated.

To switch models, keep the current folders and saved tuning. Set `launch.model` to `flash`, `yue2`, `ace-step-1.5` or `ace-step-1.0`. For the [ACE Music API](APP.md#songs-made-online) set `acemusic-api`, with `launch.api_model` as `acemusic1.0` or `acemusic1.1-preview`; it needs an API key first. For 1.5 copy one installed combination into `step_lm`, `step_dit` and `step_vae` in that order.

An optional `launch` object in the same request saves how the models run: `{"mode": "auto"}` for the configuration chosen for the GPU, or `{"mode": "manual", …}` with any of `precision`, `staged`, `low_vram`, `split_vocab`, `decoder_half`.

Set `launch.loop_depth` to 1, 2 or 3 in either mode to choose the number of passes through the recurrent block. The default is 2. For example, `{"mode":"auto","loop_depth":1}` keeps the recommended hardware settings. Saving restarts the workers to allocate each pass its own cache. `GET /api/launch` reports the effective `loop_depth` and its source. A tunnel reports the running worker’s depth in `GET /api/info`. Launch settings are managed locally on its upstream service. A service started with `--loop-depth` takes that value first, followed by `ACEMUSIC_LOOP_DEPTH`, the saved setting and the default.

### `GET /api/downloads` and `POST /api/downloads`

`{"source": "auto"}`: where models, engines and packages are downloaded from: `auto`, `official` or `mirror`. See [Download sources](INSTALL.md#download-sources). Saving does not restart the service.

### `GET /api/desktop` and `POST /api/desktop`

What the desktop client shows while its window is minimized or closed, and the pet of this computer: `{"minimized": "pet", "pet": {"id": "cat", "shiny": false, "look": {"size": "s", "colour": "mint", "pattern": "dots", "wear": "bow"}, "number": "7F3K-92QD", "born": "2026-12-28T04:00:00+00:00", "left": 2}}`. `minimized` is `pet`, `player` or `none`. `pet` is null until the first one hatches; `left` says how often another one can still be drawn.

`POST` takes `minimized`, or `pet` with `id`, `shiny` and `look`, which counts as a draw. The service gives the pet its number and birthday and refuses a fourth one. Saving does not restart the service.

### `GET /api/update` and `POST /api/update`

Whether a newer release of ACE Music is published. `GET` reports what is known without reaching the network:

```json
{"current": "0.1.0", "auto": true, "auto_download": false, "skipped": null, "checked": true,
 "latest": "0.2.0", "available": true, "notes": null,
 "url": "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/tag/v0.2.0", "error": null}
```

`checked` is false until this service has asked; `latest`, `available`, `notes`, `url` and `error` come with the answer. `POST` saves `auto` (check at start; `check_updates` in `settings.json`), `auto_download` (the desktop client downloads a release it finds by itself; `auto_download_updates`, off unless turned on) and `skip` (a version not to offer again, or `null`; `skipped_update`), and with `"check": true` asks now: the release's `latest.json`, or GitHub's latest-release API for a release without one. The request carries no information about the computer. `ACEMUSIC_UPDATE_URL` names another manifest, for tests or a mirror.

| Request | Result |
| --- | --- |
| `GET /api/assistants` | The assistants found on this computer: `id`, `name`, `connected`. `POST {"id": "claude", "connect": true}` gives one the skill, `false` takes it out |
| `GET /api/language` | Language models on this computer, and [online ones](APP.md#online-language-models) with the server `pi`: `servers` with their `models`, the `chosen` one, the `library` of writing models that can be downloaded and a running `pull`. While `starting` is true, more online models may follow; `missing` names the chosen online model when it is gone. `POST {"server", "model"}` chooses, `{"address"}` adds a server with the OpenAI protocol, `{"pull"}` downloads a model of the library by its ID, `{"stop": true}` ends that |
| `GET /api/language/providers` | What online language models need: `pi`, the program that speaks with them (`installed`, `pin`: the version this release installs, `size`, `job` with `done` and `total` during a download, `error`: why it did not start), the `protocols` and `presets` to begin with, and the user's `providers` with their `models`. Of a key only `key` is told: whether there is one. `POST` answers the same and does one of: `{"install": true}`, `{"stop": true}`, `{"uninstall": true}` and `{"retry": true}`, which starts it again after an error, for pi; `{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` changes a provider, or adds one without `id` (fields left out stay as they are, so a key goes along to a new `url`, an empty `key` removes it; `saved` is its ID); `{"remove": ID}`; `{"find": ID}` asks the provider for its models (`found`); `{"test": {"id", "model"}}` asks a model for one short reply, which the provider may charge (`tested`) |
| `GET /api/assistant/talks` | The conversations with the page's own assistant, newest first: `talks` with `id`, `title`, `changed` (seconds since 1970) and `state` |
| `GET /api/assistant?talk=ID` | One conversation: `title`, `state`, `messages`, `draft` (the reply being written), `progress` (`text`, `done`, `total`), `queued`, `error`, `revision`. `state` is empty when it is the user's turn, otherwise `waiting`, `thinking`, `writing`, `working`, `shortening`, `asking` or `leaving` (the service starts again with another music model, and the conversation goes on). With `since=REVISION` the answer has `messages` only when they changed. A message has the `role` `user`, `assistant`, `step` (a tool with its `name`, `state`, `about` and a `card` of what it made) or `note`. `asking` is a question that only the user answers: its number `ask`, `kind` (`pay`, `install` or `folder`, a folder with models), `name`, `bytes` and `license`. `POST {"text", "talk", "sight", "songs"}` says something, or begins a conversation without `talk`; `sight` is what is open (`project`, `at`, `selected`, `song`) and `songs` are IDs to go with it, `pictures` up to four JPEG files (`title`, `data` in base64) and `skills` names of added skills. With `talk`, `{"agree": true, "ask": NUMBER}` answers the question, `{"stop": true}` ends the work and returns what was not said yet as `unsaid`, `{"again": true}` tries again after an error, `{"title"}` renames and `{"delete": true}` deletes. |
| `GET /api/assistant/picture?talk=ID&name=NAME` | A picture that was attached in a conversation, as JPEG. The messages name them in `pictures` |
| `GET /api/assistant/skills` | The skills the user has added: `skills` with `name` and `about`. `POST {"files": [{"path", "data"}]}` adds every skill in a folder, with paths inside it and base64 data, and returns their names as `added`; `{"remove": NAME}` removes one |
| `GET /api/assistant?place=write` | The help with lyrics in the song form, with the same `state`, `messages`, `draft`, `error` and `revision`. `POST {"place": "write", "text", "want"}` asks for `caption`, `description` (in English) or `lyrics`, and without `want` the answer is a description, a line `---` and lyrics; `caption`, `lyrics` and `instrumental` tell what the form holds. `{"stop": true}` and `{"clear": true}` end or empty it |
| `GET /api/models` | Every model the program can use: `models` with `id`, `name`, `kind`, `about`, `installed`, `used`, `recommended`, `download` in bytes, `license`, `commercial`, `gated`, `online` and `reason`, which says why one cannot run here, and `installs`, the downloads. `POST {"install": ID}` downloads a model, `{"cancel": ID}` ends that and `{"use": ID}` takes an installed one into use; another music model starts the service again (`restarting`) |

## Performance profile

The service runs one benchmark at a time, when no song is running or queued.

| Request | Result |
| --- | --- |
| `GET /api/profile/options` | Devices, backends, installed precisions, concurrency levels and the ten selectable songs; `defaults` names the four preselected. `unavailable` maps each backend that cannot start to the reason it gave, such as a missing weight file or package |
| `POST /api/profile` `{}` | Starts the four-song run. `{"full": true}` runs the configuration matrix; `{"selection": {...}}` runs chosen `samples`, `bits`, `modes` and `concurrency` on one device. Status 202 with the report ID. |
| `GET /api/profile` | The latest report, or `null` |
| `GET /api/profile?id=ID` | One report with its per-song timings. `compact=1` for polling; `compare=ID` adds the changes against another report; `id=reference` is the bundled M5 Max measurement. |
| `GET /api/profile/history` | Saved reports, newest first |
| `GET /api/profile/report.md?id=ID` | The report as Markdown |
| `POST /api/profile/stop` `{"id": ID}` | Stops the run at a safe point and keeps its measurements |

[PROFILE.md](PROFILE.md) explains the numbers.

## Errors

An error reply is JSON with one field, and `install` in the SheetSage2 case:

```json
{"error": "caption is required"}
```

| Status | When |
| --- | --- |
| 400 | The request is wrong, or the song named in a `POST` does not exist |
| 403 | The `Host` is not a loopback name, or a `POST` came from another site's page (see [Basics](#basics)) |
| 404 | The song named in a `GET` does not exist (`{"error": "unknown session or range"}`), or the path is not part of the API (an HTML page) |
| 409 | SheetSage2 is needed and not installed |
| 502 | A model process failed while handling the request |
| 503 | The models are still loading, or their process is gone |

Song IDs are 32 hexadecimal characters. The API takes full IDs; the short forms the command accepts are resolved by the command.
