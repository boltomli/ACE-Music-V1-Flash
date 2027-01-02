---
name: capability-gateway
description: Orders production jobs (pictures, videos, speech, sounds, songs) from an outside project through a running ACE Music Capability Gateway over HTTP or MCP. Use when another project or agent needs to make one picture, one video clip, one line of speech, one sound effect or one song on a machine that already runs ACE Music, and needs to submit the job, follow its state, cancel a job that has not started, or pick the finished file up. Not for editing a film project or managing the song library; that is the `acemusic` command.
metadata:
  version: "0.1.0"
  repository: https://github.com/ACE-Music/ACE-Music-V1-Flash
---

# Capability Gateway: production jobs from another project

The gateway (`capability-serve.py`, next to `lan-serve.py` in the repository root)
is a small standalone program: it keeps a persistent queue, runs **strictly one job
at a time**, and answers `/api/capabilities/*` for outside callers. It talks to a
running `acemusic` service through that service's ordinary HTTP routes, so nothing
is changed inside ACE Music itself.

Start it next to a running service:

```sh
ACEMUSIC_CAP_TOKEN=your-token python3 capability-serve.py \
    --listen 127.0.0.1:23766 --upstream 127.0.0.1:23765
```

By default the gateway opens **local capabilities only**: the catalog lists the models
installed on this machine that are not made online, an order naming an online model is
refused, and `paid` is refused too. Start it with `--online` to also open the online
models; then an online video or an ACE Music API song needs `"paid": true`.

Jobs survive a restart: a job that was being made when the gateway died is
reported `failed` ("interrupted by service restart"), queued jobs wait again.
Every finished job's webhook (if one was given) is delivered with retries.

## Connecting through MCP

`capability-mcp.py` (same folder) turns the routes into six tools for any MCP
client:

```json
{"mcpServers": {"acemusic-capabilities": {
  "command": "python3",
  "args": ["/path/to/repo/capability-mcp.py"],
  "env": {"ACEMUSIC_CAP_URL": "http://127.0.0.1:23766",
          "ACEMUSIC_CAP_TOKEN": "your-token"}}}}
```

| Tool | What it does |
| --- | --- |
| `capabilities_catalog` | models of every kind (local ones only unless `--online`), styles, whether anything is billed, queue state |
| `capability_submit` | order one job; answers at once with `{id, status: "queued"}` |
| `capability_status` | one job's state; `wait_seconds` keeps the call open until it ends |
| `capability_events` | the job's event log from a `since` cursor |
| `capability_cancel` | take back a job that has not started (a making job answers that it is making) |
| `capability_download` | save a finished job's file under a folder, answer with its path |

## Connecting over plain HTTP

Every call needs `Authorization: Bearer your-token` when the gateway was started
with a token.

```sh
# what can be made here
curl -H "Authorization: Bearer $T" http://127.0.0.1:23766/api/capabilities

# order a job (answers 202 at once)
curl -X POST -H "Authorization: Bearer $T" -H "Content-Type: application/json" \
  http://127.0.0.1:23766/api/capabilities/jobs \
  -d '{"kind":"speech","text":"The gateway is running.","callback":"http://your.host/hook"}'

# follow it, then pick the file up
curl -H "Authorization: Bearer $T" http://127.0.0.1:23766/api/capabilities/jobs/ID
curl -H "Authorization: Bearer $T" "http://127.0.0.1:23766/api/capabilities/jobs/ID/events?since=0"
curl -H "Authorization: Bearer $T" -o out.wav \
  "http://127.0.0.1:23766/api/capabilities/jobs/ID/file?name=song.wav"

# take back a job that has not started
curl -X POST -H "Authorization: Bearer $T" \
  http://127.0.0.1:23766/api/capabilities/jobs/ID/cancel
```

The file route answers `Range` requests with `206`, like the service's own routes.

## What a job says

`kind` is one of `picture`, `video`, `speech`, `sound`, `music`; `text` describes
what to make. Fields of one kind (a field of another kind is refused):

| kind | extra fields |
| --- | --- |
| speech | `voice`, `speed` (0.5–2), `instruct`, `model`, `seed` |
| sound | `seconds` (0.5–600), `avoid`, `model`, `seed` |
| music | `seconds`, `lyrics`, `seed` |
| picture | `style`, `model`, `seed` |
| video | `style`, `seconds`, `from`, `last`, `model`, `seed` |

`from`/`last` (video frames) are a file URL or a `data:image/jpeg;base64` picture.
Top level also takes `paid` and `callback`. Speech text is up to 5000 characters,
other kinds 2000.

State is `queued → making → done | failed | cancelled`. Only a queued job can be
cancelled; a making job answers 409 and runs to the end — nothing is interrupted.
The queue holds 200 jobs.

**Money:** by default this gateway only opens local models and refuses anything billed.
With `--online`, anything made online and billed (an online video model, or the ACE
Music API for songs) is refused without `paid: true`; ask the user first, then order
again with `"paid": true`.

## One entry for the page and the gateway

With `--chain` the gateway answers `/api/capabilities/*` itself and forwards
everything else to the service byte for byte; point `lan-serve.py` at the
gateway's port and one LAN entry carries the page, the gateway and the service:

```sh
python3 capability-serve.py --listen 127.0.0.1:23768 --upstream 127.0.0.1:23765 --chain
python3 lan-serve.py --listen auto:23767 --upstream 127.0.0.1:23768
```

Through that entry an outside project sends its Bearer token along with the
lan-serve login cookie, the way it already does for any other `/api/` call.