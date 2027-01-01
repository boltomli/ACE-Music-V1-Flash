# Service and model executor protocol

English · [简体中文](i18n/zh/docs/ENGINE_PROTOCOL.md) · [日本語](i18n/ja/docs/ENGINE_PROTOCOL.md) · [한국어](i18n/ko/docs/ENGINE_PROTOCOL.md)

The Rust service (`acemusic serve`) owns HTTP, the queue, public task state and the library. A resident Python process, `acemusic/engine.py`, owns the models, their parameters and the audio computations. They talk over the executor's stdin and stdout in JSON Lines, protocol version `1`, at most 4 MiB per message. stdout carries protocol messages only; logs go to stderr. Audio and tensors stay in files.

Every stream is UTF-8, on every platform: the service starts each Python process in Python's UTF-8 mode (`PYTHONUTF8=1`, `PYTHONIOENCODING=utf-8`; see `acemusic/host/encoding.py`), and each protocol process reconfigures its own streams before the first message. A caption, a plan or a path in any script therefore crosses the pipes unchanged, whatever the system code page is (gbk, cp1252, cp1251).

```mermaid
flowchart LR
    C[CLI / web page] --> H[Rust: HTTP, queue, task state]
    H --> F[JSON / JSONL song records]
    H --> E[Python model executor]
    E --> M[language model, DiT, audio decoder]
    E --> A[audio and computation checkpoint files]
    E -->|progress and results| H
```

## Requests

A request carries `version`, `request`, `op` and `data`; the response carries the same `request` and either `result` or `error`. Model calls have no fixed timeout. If the executor exits, every waiting request is woken with an error.

| Operation | Purpose |
| --- | --- |
| `hello` | model information and readiness |
| `normalize` / `normalize_next` | validate and normalize request options; later batch items keep the seed-increment rule for collisions |
| `start` | run the single song or concurrent group the service chose; the executor keeps no queue of its own |
| `cancel` | ask a given id/attempt to pause at the next safe point |
| `encode` | write a checkpoint with the latents and music tokens of an uploaded song; runs in its own process while no song is computed |
| `make_reference` | write the voice or style clip of a song, as latents and music tokens, into its folder; runs like `encode` |
| `retake` | copy a song from a cut point (`Session.fork` / `fork_score`), with a part replaced (`Session.replace`) or to be rendered again (`Session.rerender`); the service cancels the source only after the copy succeeds |
| `import` | read the metadata of older `state.npz` songs, at most 32 per page |
| `validate` | on first access to a restored song, check its computation files and PCM length |
| `initialize` | switch the language model's precision, falling back to the previous one on failure |
| `upload` / `export` / `pcm` / `cover` / `visuals` / `score` / `cover_check` | audio, image and transcription work; the library records are the service's |
| `shutdown` | save and stop the model workers |

Option defaults, limits, capacity and the compatibility key for decoding songs together come from Python. The service chooses which songs run from these results and does not restate model rules.

## Progress reports

Song reports carry `job`, `attempt` and a consecutive `sequence`. A new run of the same song gets a new attempt; the service ignores reports from older attempts and duplicates, and rejects gaps. Public event numbers are assigned by the service and stored in the songs' JSONL event files.

| Report | What the service does |
| --- | --- |
| `started` | marks the song running and keeps its seed |
| `progress` | records the progress event; an audio range must continue from the last committed sample |
| `checkpoint` | records the computation file, saved state and sample count for restarts |
| `finished` | turns the saved completed or paused result into the public final state |
| `idle` | the whole group has ended: applies `stop_after`, frees the slot and dispatches the next group |
| `hardware` | retains OS-level device and GPU memory facts for the startup tree; never reports host RAM as dedicated GPU VRAM |
| `model_warmup` | retains cumulative request seconds and status by `component` (`lm`, `dit`, `decoder`); only private startup requests enable timing, and worker events stay outside song streams |
| `model_load` | service-level event without a job: logs and retains each loader's `name`, `path`, `backend`, `status`, measured `seconds` and optional `error` for `/api/startup`; worker load events never enter song event streams |
| `capabilities` / `warmup_metrics` | updates model information, readiness and warm-up timing; with `readiness: failed`, `cause` is the line of a log that says why |

A member of a group may pause first; the group keeps its slot until all members end. A member asked to stop becomes `stopped` when the group ends. Retake keeps the cut-point alignment, the score prefix and the first-audio flag.

## File ownership and restarts

- The service writes `session.json`, `song.json`, `events.jsonl`, `library.json`, `prompts.json`, the settings and browser timing. JSON files are written to a temporary file and renamed. Appending an event and saving the state are two writes, not one transaction.
- The executor writes `compute-ATTEMPT.npz`, `audio.f32` and media files. The NPZ holds options, token cursors, latents, pending audio, the first packet latent, the committed length, retake data and the first-audio flag; it does not hold the public task state, which comes back with each checkpoint report.
- Songs made by earlier versions gain only a `session.json` on first import; their JSON, events and computation files are left as they are, and their `state.npz` is restored by `Session.restore`.
- A restart forgets the in-memory queue and restores each song's last saved state. A song saved as running is shown as paused when its details are read; the history keeps the saved state until it is loaded. A PCM file whose length does not match is reported and left untouched.
- If the executor exits unexpectedly, the service stops accepting songs and marks the active ones failed; it does not replay GPU work.
- The service takes the port and the library lock before it starts the models. On shutdown it asks the executor to save, waits up to 30 seconds, then ends the process tree it created: a process group on Unix, a Job Object with `KILL_ON_JOB_CLOSE` on Windows. On Windows the executor starts the models only after the service confirms it is inside the Job Object.

The protocol is for local use only. Windows process ownership follows the [Job Objects documentation](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects).
