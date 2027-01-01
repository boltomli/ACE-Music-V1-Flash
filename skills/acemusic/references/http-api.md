# ACE Music HTTP API

The service (`acemusic serve`, default `http://127.0.0.1:23765`) is what the page and the `acemusic` command use. This page is the compact table of the requests; [docs/API.md](../../../docs/API.md) describes the same API with examples. Requests and replies are JSON unless noted; an error reply is `{"error": "message"}` with status 400 (a bad request, or an unknown song in a POST), 404 (an unknown song in a GET), 409 (SheetSage2 not installed), 502 (SheetSage2 failed) or 503 (models still loading).

## Contents

- [Service](#service)
- [Songs](#songs)
- [Following a song](#following-a-song)
- [Library](#library)
- [Covers](#covers)
- [Stems](#stems)
- [Projects](#projects)

## Service

| Request | Reply |
| --- | --- |
| `GET /api/info` | `readiness` (`warming`, `ready`, `failed`), `smaller` (`cause`, `kind`, `steps`) when the recommended configuration did not start and less is used, `failure` (`cause`, `kind`) while `failed`, `busy`, `current` (id of the first song being generated), `running` (ids of all songs being generated), `queued` (ids), `lm_backend`, `flash_precision`, `audio_backend`, `audio_device`, `sampling_defaults` |
| `GET /api/identity` | `{"service": "acemusic", "version", "build"}`: tells this service from another program on the same port |
| `GET /api/startup` | `models` (latest loader state per name/path/backend), `models_root`, `warmup` (per-component accumulated worker seconds and status), `hardware` (device/platform, GPUs with memory kind and total/available bytes; null fields are unavailable; Apple available memory is an estimate sampled at startup), `readiness`, `seconds` (reported loading and warmup duration; final when ready). Model states contain `name`, `path`, `backend`, `status` (`loading`, `loaded`, `failed`), measured `seconds` on completion, and `error` on failure. An empty list means no loader measurements have arrived. |
| `GET /api/service/config` | Read-only launch options (string values), resolved model/audio directories, and available runtime backend/device/precision. Used to check explicit `service start` options when reusing a service; omitted values cannot be confirmed. |
| `POST /api/shutdown` `{}` | Requests graceful service shutdown (202, `{"shutting_down":true}`); stops new generation admission and runs the same executor/worker cleanup as Ctrl-C. Acceptance is not completion. Subsequent settings writes are rejected so they cannot turn shutdown into a restart. |
| `GET /api/models/installed` | Checks the active models directory locally. Returns availability flags for `flash`, `step10`, and `yue2`. Each `step15` entry is an installed `[LM, DiT, VAE]` combination. |
| `GET /api/settings` | `models`, `audio`: the folders in use |
| `POST /api/settings` `{"models": DIR, "audio": DIR, "launch": {...}}` | Saves the folders and restarts the service on them (202). `launch` is optional and leaves the saved launch choices alone when absent: `{"mode": "auto"}` for the configuration chosen for the GPU, or `{"mode": "manual", ...}` with any of `precision`, `staged`, `low_vram`, `split_vocab`, `decoder_half`. An unknown field or a wrong type is refused. `GET /api/launch` reports the recommendation and what was applied. |
| `GET /api/launch` | The hardware that was found, the configuration recommended for it and what this launch applied |
| `POST /api/launch` `{"recommended": true}` | Starts the service again with the recommended configuration (202), after it had to use less or failed |
| `GET /api/logs?errors=1` | `lines` (`text`, `error`): the end of the service's log without user names, folders or keys, only faults with `errors=1`; `system` facts; `available` is false when the log goes to a terminal |
| `GET /api/logs/export` | The longer logs as one text file, cleaned the same way |
| `GET /api/downloads`, `POST /api/downloads` `{"source": NAME}` | Where downloads come from: `auto`, `official` or `mirror` |
| `GET /api/desktop` | `minimized`: what the desktop shows while its window is away (`pet`, `player` or `none`); `pet`: the pet of this computer, or null |
| `POST /api/desktop` `{"minimized": NAME}` or `{"pet": {"id", "shiny", "look"}}` | Saves the choice, or a pet that was drawn, three at most; the service is not restarted |
| `GET /api/update` | `current` (this version), `auto` (check at start), `skipped` (a version the user skipped, or null), `checked` (whether this service has asked since it started); after a check also `latest`, `available`, `url` (the release page), `notes` and `error`. Does not reach the network |
| `POST /api/update` `{"auto": BOOL, "skip": VERSION \| null, "check": true}` | Saves `auto` and `skip` to the settings file; with `check: true` asks GitHub for the newest release (the release's `latest.json`, else the latest-release API) and returns the new status |
| `POST /api/model/initialize` `{"weight_bits": 4 \| 8 \| 16}` | Reloads the language model at another precision (MLX backend only; 202); the next start keeps it |

## Performance profile

The local service owns one benchmark at a time. A new run requires an idle song queue. A service started for profiling alone defers normal model loading until the next generation client requests it.

| Request | Result |
| --- | --- |
| GET /api/profile/options | Locally available devices, backends, installed precisions, supported concurrency and ten selectable samples. `defaults` lists the four preselected sample IDs. `unavailable` maps each backend that cannot start to the reason it gave (a missing weight file, a missing package), so a client with no device to offer can say what to install; `python` and `packages` name the interpreter the routes were checked in and the MLX, PyTorch and vLLM versions it has. |
| POST /api/profile with {"selection": {...}} | Run on one catalog device ID using selected `samples`, `bits`, `modes` and `concurrency` arrays. Only checked combinations are measured. |
| POST /api/profile with {} for four songs or {"full":true} for the configuration matrix | HTTP 202 with the report ID and a boolean indicating whether this request created the run |
| GET /api/profile | Latest report, or JSON null before the first run |
| GET /api/profile?id=ID | A specific report, including its per-song timings. Add compact=1 for progress polling and compare=ID for changes in realtime factor, stage tok/s and memory peaks against a saved report |
| GET /api/profile/history | IDs, dates, versions and terminal states, newest first |
| GET /api/profile?id=reference | Bundled M5 Max measurements for seven configurations and the ten reference songs each |
| GET /api/profile/report.md?id=ID | Download a Markdown report with per-configuration and per-song results. Accepts `reference` and local report IDs |
| POST /api/profile/stop with the report ID in the id field | Stops the matching run at a safe point and keeps its measurements |
| POST /api/model/wake with an empty JSON object | Starts normal model warmup when readiness is cold |

Sample counts distinguish actual attempts from resolved work, which includes unsupported or skipped cells. Each default configuration uses four fixed songs on the selected backend. The archived reference uses ten. The report contains stage token counts, measured time intervals, aggregate rates, audio and memory figures, and the reason for any skip or failure. Missing measurements are null. Only successful complete rows qualify for recommendations or historical speed comparisons.

## Songs

`POST /api/sessions` starts a song and returns `{"id", "status", "options", "song", "batch"}`. A song waits when another is being generated. Fields (only `caption` is required):

| Field | Meaning |
| --- | --- |
| `caption` | Description: style, instruments, mood, voice, tempo |
| `lyrics` | Lyrics with section tags; empty for an instrumental |
| `duration`, `max_duration` | Seconds, at least 0.08. Values above 600 use 600. A shorter `max_duration` also caps `duration`. |
| `seed` | Integer; missing or negative draws one |
| `abc` | `true`: write a score before the music |
| `music` | `false`: score only |
| `score` | ABC input for Flash or YuE2. Flash also uses its tempo, key and metre in the plan |
| `score_instrumental` | `true`: an instrument plays the sung melody of `score`, and nobody sings |
| `score_bpm`, `score_speed`, `score_chords` | For a remix on Flash: a new tempo for `score`, 30 to 300, or how many times faster it plays, 0.5 to 2 (`duration` is then the original length and changes with it). `score_bpm` keeps the melody at the nearest pace, half or double, so a higher number can slow it down; `false` takes its chord names out |
| `voice`, `style` | Flash only. Song IDs whose voice or style the new song takes; make their clips with `/reference` first. `voice` needs `lyrics` and refuses `score` |
| `style_slot`, `style_turn` | Where the style clip goes: the reference slot (default `true`), an earlier chat turn (default `false`) |
| `score_octaves` | −2 to 2: moves the vocal line of `score` by octaves before following it |
| `score_semitones` | −12 to 12: moves the whole `score` to another key before following it |
| `reference_id` | ACE-Step 1.5 only. Full ID of a completed library recording with audio |
| `bpm`, `keyscale`, `timesignature` | Replace the plan's values (`keyscale` like `B♭ major`, `timesignature` like `3/4`, or the beats per bar), and in the header of the score the model writes. With a given `score`, `bpm` moves the score to that tempo; key and metre stay as its notes are written |
| `language` | The plan's vocal language, one code such as `en` |
| `plan_caption` | Replaces the plan's description (up to 2048 characters); the music tokens and the DiT follow it. Placeholders (`N/A`) and model markers are refused. |
| `plan_caption_prompt` | `true`: the stages after the plan read `plan_caption` in place of `caption`. Needs `plan_caption`; description, lyrics and headings must fit 4096 characters. Default `false`. |
| `streaming` | `false`: render the audio once at the end |
| `think` | ACE-Step 1.5 only. `false`: the language model writes only the plan and the DiT makes the whole song from it, without music tokens, streaming or `reference_id` |
| `batch` | Number of songs, with seeds `seed`, `seed+1`, … |
| `concurrency` | 1–4: how many queued new songs may be generated at once (the language model decodes them together); default 1, one after another |
| `workspace` | Library workspace id |
| `sampler`, `steps`, `cfg_scale`, `redo`, `score_batch` | DiT and display settings; the defaults are the evaluated recipe |
| `sampling` | Per-stage language-model sampling, e.g. `{"music": {"temperature": 1.0, "top_k": 100}}` (stages `plan`, `abc`, `music`); defaults in `/api/info` |

| Request | Reply |
| --- | --- |
| `GET /api/sessions/{id}` | `{"id", "status", "options", "song": {"title", "rating", "workspace", "cover"}}` |
| `GET /api/sessions/{id}/flac`, `/mp3`, `/wav`, `/m4a`, `/opus`, `/ogg` | The audio file: loudness-matched to −16 LUFS, 48 kHz stereo. `/m4a` (AAC) needs FFmpeg, except on a Mac |
| `GET /api/export/formats` | `formats`: `id`, `media`, `available` and, when a format is not available, the `reason` |
| `GET /api/sessions/{id}/pcm?start=S&end=E` | Raw samples S to E (at most 32 s), float32 little-endian, stereo interleaved |
| `POST /api/sessions/{id}/pause`, `/stop`, `/resume` `{}` | The song's new state |
| `POST /api/sessions/{id}/retake` `{"seconds": S, "seed": N}` | A new song that keeps the first S seconds |
| `POST /api/sessions/{id}/retake` `{"rerender": true, "seed": N}` | A new song with the same music tokens and new audio. Every form takes `hissyfilter` (0 to 1) |
| `POST /api/sessions/{id}/retake` `{"seconds": A, "until": B, "seed": N}` | A new song with A to B seconds written again. `length`: seconds of new music (0 cuts the part out; with B equal to A it is inserted). `lyrics` and `caption` change the text for the new part. `next_line`: number of the lyrics line sung right after it, so the model reads what follows; default: the line after the changed words, or 0 (none) when they begin a verse |
| `POST /api/sessions/{id}/encode` `{}` | Latents and music tokens for an uploaded song, so it can be retaken: `{"frames", "seconds", ...}`. Its `song.encoded` is then `true` |
| `POST /api/sessions/{id}/reference` `{"kind": "voice"}` | A clip of the song for `voice` or `style` in a new song; `start` and `lyrics` are optional. A voice needs the separated vocal and its words. `GET` lists the clips |
| `POST /api/sessions/{id}/retake` `{"abc_prefix": TEXT, "seed": N}` | A new song that keeps the given opening bars of the score |
| `POST /api/sessions/{id}/song` `{"title", "rating", "workspace", "comment"}` | Changes the library entry; `comment` is a note of at most 4000 characters (empty removes it); `caption` and `lyrics` for uploaded songs |
| `GET`/`POST /api/sessions/{id}/cover` | The cover image; POST the image bytes to replace it |
| `POST /api/archives` `{"ids", "format"}` | Packs the audio of up to 200 songs into one ZIP. Returns its `url`, which can be fetched for an hour, `songs` and `skipped` (without audio, or not exported) |
| `GET /api/archives/{name}` | The ZIP file, at the `url` of the reply above |
| `GET /api/pictures` | `models` (`id`, `name`, `license`, `size`, `download`: bytes still to fetch, `installed`), `problems` (recipes of your own that cannot be used, with the reason), `styles`, the chosen `model`, `install` with its progress, the installed engine `versions`, the `version` in use and the `recommended_version`, `supported` and, where there is no engine, the `reason` |
| `GET /api/pictures/versions` | The newest published engine versions for this computer: `version`, `published`, `size`, `installed`. Asks GitHub |
| `POST /api/pictures` `{"install": ID}`, `{"install_version": VERSION}`, `{"cancel": true}`, `{"model": ID}`, `{"version": VERSION}` | Downloads a model or an engine version, stops that, or chooses an installed one |
| `GET /api/encoder` | The audio encoder of uploaded songs: `installed`, `download` (bytes still to fetch) and `install`, the download with its `status` (`running`, `complete`, `cancelled` or `failed`), `error`, `bytes` and `bytes_done` |
| `POST /api/encoder` `{"install": true}`, `{"cancel": true}` | Starts or stops that download. The service goes on working meanwhile |
| `GET /api/sessions/{id}/pictures` | The song's `pictures`, newest first, `used`, a `suggestion` (`style`, `scene`) and `status`: `idle`, `waiting` or `drawing`, with `done`, `total` and `progress`. `error` tells why the last drawing failed. `?turn=N` suggests another scene |
| `POST /api/sessions/{id}/pictures` `{"style", "scene", "count", "shape", "model", "seed"}` | Begins drawing. All fields are optional; `count` is 1 to 8, `shape` is `square`, `wide` or `tall` |
| `POST /api/sessions/{id}/pictures/{name}/use`, `/delete` | Makes a picture the song's cover, or deletes it |
| `POST /api/sessions/{id}/pictures/original` | Brings back the cover the song came with |
| `POST /api/sessions/{id}/pictures/cancel` | Stops drawing; finished pictures stay |
| `GET /api/sessions/{id}/visuals` | What the model wrote, for the page's music videos: `rate`, `tokens`, `latent` (`rows`, `frames`, base64 `data`) or `null`, `abc`, `seconds` |
| `GET /api/sessions/{id}/video` | The music video last exported from the page, as MP4; `?info=1` returns `{"video": bytes}` or `null` |
| `POST /api/sessions/{id}/video?at=N`, `?finish=N`, `?cancel=1` | Stores a piece of a new film (up to 16 MiB) at byte N, publishes the film of N bytes, or drops an unfinished one |
| `GET /api/sessions/{id}/video?info=1&run=RUN` | Also `making`, how far the video that `acemusic video` asked for is: `done` from 0 to 1, `finished` or `error` |
| `GET /api/sessions/{id}/video/edit` | `{"edit": …}`, the cuts made on the page, or `null`. `POST` saves them |
| `POST /api/sessions/{id}/video/media?file=NAME&at=N` | Adds a picture or video to use in the film, in pieces like the film itself; `finish=N` ends it, `cancel=1` drops it, `remove=1` deletes it |
| `GET /api/sessions/{id}/video/media` | The added files; with `?file=NAME`, one of them |
| `GET /api/assistants` | The assistants found on this computer: `id`, `name`, `connected`. `POST {"id": "claude", "connect": true}` gives one the skill, `false` takes it out |
| `GET /api/language` | Language models on this computer, and [online ones](../../../docs/APP.md#online-language-models) with the server `pi`: `servers` with their `models`, the `chosen` one, the `library` of writing models that can be downloaded and a running `pull`. While `starting` is true, more online models may follow; `missing` names the chosen online model when it is gone. `POST {"server", "model"}` chooses, `{"address"}` adds a server with the OpenAI protocol, `{"pull"}` downloads a model of the library by its ID, `{"stop": true}` ends that |
| `GET /api/language/providers` | What online language models need: `pi`, the program that speaks with them (`installed`, `pin`: the version this release installs, `size`, `job` with `done` and `total` during a download, `error`: why it did not start), the `protocols` and `presets` to begin with, and the user's `providers` with their `models`. Of a key only `key` is told: whether there is one. `POST` answers the same and does one of: `{"install": true}`, `{"stop": true}`, `{"uninstall": true}` and `{"retry": true}`, which starts it again after an error, for pi; `{"save": {"id", "preset", "name", "protocol", "url", "key", "on", "models", "chosen"}}` changes a provider, or adds one without `id` (fields left out stay as they are, an empty `key` removes it; `saved` is its ID); `{"remove": ID}`; `{"find": ID}` asks the provider for its models (`found`); `{"test": {"id", "model"}}` asks a model for one short reply, which the provider may charge (`tested`) |
| `GET /api/assistant/talks` | The conversations with the page's own assistant, newest first: `talks` with `id`, `title`, `changed` (seconds since 1970) and `state` |
| `GET /api/assistant?talk=ID` | One conversation: `title`, `state`, `messages`, `draft` (the reply being written), `progress` (`text`, `done`, `total`), `queued`, `error`, `revision`. `state` is empty when it is the user's turn, otherwise `waiting`, `thinking`, `writing`, `working`, `shortening`, `asking` or `leaving` (the service starts again with another music model, and the conversation goes on). With `since=REVISION` the answer has `messages` only when they changed. A message has the `role` `user`, `assistant`, `step` (a tool with its `name`, `state`, `about` and a `card` of what it made) or `note`. `asking` is a question that only the user answers: its number `ask`, `kind` (`pay`, `install` or `folder`, a folder with models), `name`, `bytes` and `license`. `POST {"text", "talk", "sight", "songs"}` says something, or begins a conversation without `talk`; `sight` is what is open (`project`, `at`, `selected`, `song`) and `songs` are IDs to go with it, `pictures` up to four JPEG files (`title`, `data` in base64) and `skills` names of added skills. With `talk`, `{"agree": true, "ask": NUMBER}` answers the question, `{"stop": true}` ends the work and returns what was not said yet as `unsaid`, `{"again": true}` tries again after an error, `{"title"}` renames and `{"delete": true}` deletes. |
| `GET /api/assistant/picture?talk=ID&name=NAME` | A picture that was attached in a conversation, as JPEG. The messages name them in `pictures` |
| `GET /api/assistant/skills` | The skills the user has added: `skills` with `name` and `about`. `POST {"files": [{"path", "data"}]}` adds every skill in a folder, with paths inside it and base64 data, and returns their names as `added`; `{"remove": NAME}` removes one |
| `GET /api/assistant?place=write` | The help with lyrics in the song form, with the same `state`, `messages`, `draft`, `error` and `revision`. `POST {"place": "write", "text", "want"}` asks for `caption`, `description` (in English) or `lyrics`, and without `want` the answer is a description, a line `---` and lyrics; `caption`, `lyrics` and `instrumental` tell what the form holds. `{"stop": true}` and `{"clear": true}` end or empty it |
| `GET /api/models` | Every model the program can use: `models` with `id`, `name`, `kind`, `about`, `installed`, `used`, `recommended`, `download` in bytes, `license`, `commercial`, `gated`, `online` and `reason`, which says why one cannot run here, and `installs`, the downloads. `POST {"install": ID}` downloads a model, `{"cancel": ID}` ends that and `{"use": ID}` takes an installed one into use; another music model starts the service again (`restarting`) |

A song's `status` is `created`, `queued`, `running`, `pausing`, `paused`, `stopped`, `complete` or `failed`.

## Following a song

Add `&progress=1` to the events URL for a live `progress` snapshot. Use `current / total` within each `stage` (`first_window` or `music` for token counts, `dit` for steps per pass). Show only the count when `total` is null. The snapshot can be null and never advances the event cursor.

`GET /api/sessions/{id}/events?since=N` returns `{"events": [...], "status"}`, at most 256 events from number N. Poll with the count you have. Each event has `event`, `seq` and `elapsed` (seconds since the song started) and:

| `event` | Fields |
| --- | --- |
| `status` | `status` |
| `metadata` | `metadata`: the plan (`bpm`, `keyscale`, `timesignature`, `duration`, `caption`, `language`) |
| `abc`, `abc_final` | `text`: the score so far, or the finished score |
| `lm_progress` | `stage` (`plan`, `abc`, `music`), `tokens`, `seconds`: cumulative newly generated output IDs and wall time in the current sampling pass; emitted at its start, at most twice per second while tokens arrive, and on pause |
| `stage_end` | `stage` (`plan`, `abc`, `music`), `reason`, `seconds`, `tokens`: completed sampling pass; supplied scores and old records may omit `tokens` |
| `audio` | `start`, `end`: new samples at 48 kHz now available |
| `dit`, `decoder` | A completed DiT or audio decoder window: `start`, `end` in frames (25 per second), `seconds` for that window; decoder time includes its first-piece pass |
| `first_pcm` | `elapsed`: when the first new audio became available |
| `warning`, `error` | `message` |

Events carry `elapsed`, the engine time used by the web and CLI timelines. Timing and token
fields are observations; they do not affect sampling or task state. Progress token counts
replace the previous count for that pass; do not sum successive `lm_progress` packets.
For a stage's overall rate, sum tokens and seconds from its completed passes, adding only the
latest snapshot of any active pass. Retained prefixes on resume are excluded from new counts.

## Library

| Request | Reply |
| --- | --- |
| `GET /api/sessions?q=&offset=&workspace=&playlist=&sort=newest` | `{"sessions": [20 rows], "more"}` with `id`, `title`, `caption`, `status`, `seconds`, `updated`, `seed`, `rating`, `workspace`. A queued song left outside the queue after restart also has `"orphaned": true`. Add `source=1` to include a `source` object in each row. Uploads return `{"upload": true}` without the filename. Generated songs return `model` and any recorded `step_lm`, `step_dit` and `step_vae` values. |
| `POST /api/library/upload` (body: the audio file; headers `X-Filename`, `X-Workspace`, URL-encoded) | A new song with only audio; title, description and lyrics come from the file's tags |
| `GET /api/library` | Workspaces and playlists |
| `POST /api/library` `{"action": …}` | `create_workspace` / `create_playlist` `{name}`, `rename_…` `{id, name}`, `delete_…` `{id}`, `add_song` / `remove_song` `{id, song}` |
| `POST /api/library` `{"action":"delete_song","id":…}` | Permanently deletes the song, its library files and all playlist entries. Wait until generation has finished or paused. An orphaned song can be deleted by ID even if its details cannot be opened. |
| `GET /examples.json` | The 200 example prompts: `id`, `language`, `family`, `style`, `caption`, `lyrics` |
| `GET /api/prompts` | `{"prompts": [...]}`: saved prompts, newest first; each has `id` (`m…`), `name`, `caption`, `lyrics`, `language`, `style`, `created` |
| `POST /api/prompts` `{"action": …}` | `save` `{caption, lyrics, name, language, style}` (the same description and lyrics return the prompt already saved), `update` `{id, …fields}`, `delete` `{id}` |

## Covers

| Request | Reply |
| --- | --- |
| `POST /api/sessions/{id}/score` `{}` | `{"abc", "source", "seconds"}`: the song's own score (`source: "song"`), or SheetSage2's (`"sheetsage2"`, kept with the song). 409 `{"install": true}` when SheetSage2 is not installed |
| `GET /api/cover` | SheetSage2: `ready`, `folder`, `device`, `error` |
| `POST /api/cover/setup` `{"folder": DIR}` | Checks a SheetSage2 folder (`SheetSage2/`, `MERT-v2-FullSong/`, `.venv/`) and saves it when it works |

## Stems

| Request | Reply |
| --- | --- |
| `GET /api/sessions/{id}/stems` | `status` (`none`, `running`, `complete`, `failed`, `cancelled`), `model`, `family`, `license`, `stems` (`name`, `file`, `url`, `export`, `peak`, `rms`, `score`, `notes`, and `derived` (`from`, `kind`, `model`, `family`, `license`, `reference`) for a track made in the Studio), `scale`, `sections` (`start`, `label`), `seconds`, `error`; `last_attempt` when a later run failed or was cancelled and the stems shown are the earlier ones; `job` (the last track task: `kind` `midi`, `svc` or `svs`, `track`, `status`, `model`, `output`, `seconds`, `error`); `models` (installed separation models: `family`, `backend`, `license`, `available`); `tools` (the same per kind: `midi`, `svc`, `svs`); `transcription` (SheetSage2 configured) |
| `POST /api/sessions/{id}/stems` `{"model": ID}` | Starts a separation and returns the running state; `model` may be omitted when exactly one is installed. Poll the GET until `status` is not `running` |
| `POST /api/sessions/{id}/stems/cancel` `{}` | `{"cancelled": true}` when a separation or a track task was running |
| `GET /api/sessions/{id}/stems/{name}.opus` | One track, 48 kHz stereo Opus stored at `scale` |
| `GET /api/sessions/{id}/stems/{name}/audio.{format}` | One track at the song's level as `flac`, `mp3`, `wav`, `m4a`, `opus` or `ogg` |
| `POST /api/sessions/{id}/stems/{name}/notes` `{"model": ID}` | Transcribes the track (`mix`: the whole song) to MIDI with a model from `tools.midi`. Poll the GET until `job.status` is not `running` |
| `GET /api/sessions/{id}/stems/{name}/notes` | `model`, `family`, `license`, `seconds`, `parts` (`name`, `program`, `drums`, `notes` as `[start, end, pitch, velocity]` in seconds) |
| `GET /api/sessions/{id}/stems/{name}/notes.mid` | The transcription as a MIDI file |
| `POST /api/sessions/{id}/stems/{name}/lyrics` `{"model": ID, "language"}` | Transcribes the lyrics of a vocal track with a model from `tools.asr`; `language` is optional. Poll the GET until `job.status` is not `running` |
| `GET /api/sessions/{id}/stems/{name}/lyrics` | The kept lyrics: `model`, `family`, `license`, `seconds`, `language`, `text`, `lines` (`start`, `end`, `text`) and `words` (`word`, `start`, `end`) |
| `GET /api/sessions/{id}/timed-lyrics` | The song's own lyrics with their times: `lines` (`row`: the line of `lyrics` from 0, `text`, `start`, `end` in seconds, `estimated`), `sung` (how many lines have words to sing), `track` (`vocals` or `mix`, where the words were heard; `null` before), `source` (the track that would be listened to now; `null` without audio), `model`, `language` and `job` (as in the stems) |
| `POST /api/sessions/{id}/timed-lyrics` `{"model": ID, "language"}` | Listens to the song with a model from `tools.asr`, to the voice alone when it is separated; both fields are optional. Poll the GET until `job.status` is not `running`; `stems/cancel` stops it |
| `GET /api/sessions/{id}/timed-lyrics.lrc` | The timed lyrics as an LRC file; status 400 before there are times |
| `POST /api/sessions/{id}/stems/{name}/convert` `{"model", "reference", "pitch_shift"}` | Voice conversion of a vocal track into the new track `{name}-{family}` (`job.output`). `reference` is `{"song": ID, "track": "vocals"}` or `{"upload": "ref-…"}`; `pitch_shift` in semitones (−24 to 24) |
| `POST /api/sessions/{id}/stems/{name}/sing` `{"model", "reference", "lyrics", "pitch_shift"}` | Sings `lyrics` (default: the song's) on the vocal's melody in the reference voice, as the new track `{name}-sung`. Needs ROSVOT. Mandarin and vocables such as oh or la; an uploaded reference takes `reference.lyrics` |
| `POST /api/sessions/{id}/stems/references` (body: an audio file, ≤ 50 MB, < 10 min) | `{"upload": "ref-…"}` |
| `POST /api/sessions/{id}/stems/{name}/delete` `{}` | Removes a track made in the Studio |
| `POST /api/sessions/{id}/stems/save` `{"tracks": [{"name", "volume"}]}` | Mixes the tracks (volume 0 to 2) into a new library song and returns it |
| `GET /api/sessions/{id}/stems/{name}/score` | `{"abc", "notes", "source", "stem"}` when the stem was transcribed with SheetSage2, else `{"abc": null}` |
| `POST /api/sessions/{id}/stems/{name}/score` `{}` | Transcribes the stem with SheetSage2 and keeps the result: `abc`, `notes` (`[start, end, MIDI pitch]` in seconds), `transcribe_seconds` |

Check `GET /api/info` before posting to `/api/sessions`. For ACE-Step 1.5 use `reference_id` and omit `score` and `abc`. The server reads the recording and infers its length. For Flash or YuE2 send the source's `score` and `duration` (whole seconds up to 360 for YuE2). ACE-Step 1.0 does not support covers.

## Projects

The projects of [the editor](../../../docs/APP.md#the-editor). Times in `ops` are seconds; inside `project` they are samples at 48 kHz. Everybody who changes a project gives a name in `by`.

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

The operations of `edits` and the fields of `make` are described in [the agent skill](../SKILL.md#edit-a-film-on-many-tracks). `look`, `export` and adding a video or a sound need Chrome, Edge, Chromium or Brave on the computer of the service.
