#!/usr/bin/env python3
"""Capability gateway: production jobs (picture, video, speech, sound, music) for other projects.

This is the demo-narrowed Capability Gateway from CAPABILITY_GATEWAY_PLAN.md, kept entirely
in this one new file: nothing in the service is changed. It listens for `/api/capabilities/*`
requests, keeps a persistent FIFO queue, and runs **strictly serially** -- at most one job is
`making` at a time, and the next starts only when it ends. Every job is saved under
`--store` (default `outputs/capabilities`) as `jobs/{id}/job.json` plus an `events.jsonl`
cursor log, and a finished job's files are served back over HTTP with Range support.

Execution goes through the running `acemusic` service's ordinary HTTP API, so the gateway
adds no new execution path of its own:

* `music` becomes a song (`POST /api/sessions`) and its audio is fetched when it completes;
* `speech`, `sound`, `picture` and `video` are ordered through a throwaway project
  (`POST /api/projects` + `/make`, the same route the editor uses), polled until the clip
  is delivered, and the clip's file is fetched; the project is deleted afterwards.

State machine: `queued -> making -> done | failed | cancelled`. Only a `queued` job can be
cancelled; a `making` job answers 409 and runs to the end -- the gateway never interrupts
anything. When the gateway starts again, jobs that were `making` are marked `failed`
("interrupted by service restart") and their webhook is sent; `queued` jobs wait again.

Authentication: with `ACEMUSIC_CAP_TOKEN` (or `--token`) set, every `/api/capabilities/*`
request needs `Authorization: Bearer <token>`; without one it answers 401. Without a token
the gateway trusts its listeners like the service trusts loopback, so bind it carefully.

    python3 capability-serve.py --listen 0.0.0.0:23766 --upstream 127.0.0.1:23765

The token never goes into a URL or query; put TLS in front when crossing a network.
"""

import argparse
import base64
import hmac
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ---------------------------------------------------------------------------
# What a request may say (the WORDS table of daemon/project_make.rs, minus the
# places that say where a clip goes on a timeline).
# ---------------------------------------------------------------------------

WORDS = {
    "kind", "text", "model", "voice", "speed", "instruct", "avoid", "seconds",
    "lyrics", "style", "from", "last", "seed",
}
TOP_LEVEL = WORDS | {"paid", "callback"}
KNOWN = {
    "speech": {"voice", "speed", "instruct", "model", "seed"},
    "sound": {"seconds", "avoid", "model", "seed"},
    "music": {"seconds", "lyrics", "seed"},
    "picture": {"style", "model", "seed"},
    "video": {"style", "seconds", "from", "last", "model", "seed"},
}
KINDS = tuple(KNOWN)
QUEUE_LIMIT = 200
EVENT_LIMIT = 256
RATE = 48000.0
WEBHOOK_TRIES = (2.0, 10.0, 30.0)
MEDIA_TYPES = {
    ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
    ".webp": "image/webp", ".webm": "video/webm", ".mp4": "video/mp4",
    ".mov": "video/quicktime", ".wav": "audio/wav", ".flac": "audio/flac",
    ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".opus": "audio/opus",
    ".m4a": "audio/mp4",
}

# The wording of the service's billing gates (crate::mcp), so a refusal reads the same.
CLIPS_BILLED = (
    "This is made online and billed to the user's account. "
    "Ask the user first, then ask again with 'paid'"
)
SONG_BILLED = (
    "Nothing was ordered. This song would be made online by the ACE Music API and "
    "billed to the user's key (prices: https://acemusic.ai/api-docs/pricing/). "
    "Ask the user, and after a clear yes ask again with paid: true"
)

DATA_IMAGE = re.compile(r"^data:image/(jpeg|jpg|png);base64,", re.IGNORECASE)


class Refused(Exception):
    """A request that cannot be accepted; the message goes to the client as 400."""

    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def new_id():
    return uuid.uuid4().hex


def now():
    return time.time()


# ---------------------------------------------------------------------------
# The job store: one folder per job, like daemon/store.rs but far smaller.
# ---------------------------------------------------------------------------


class Store:
    def __init__(self, root):
        self.root = Path(root)
        (self.root / "jobs").mkdir(parents=True, exist_ok=True)
        self.lock = threading.Lock()

    def folder(self, job_id):
        return self.root / "jobs" / job_id

    def save(self, job, events=()):
        """Write job.json and append the events; both are durable before returning."""
        with self.lock:
            folder = self.folder(job["id"])
            folder.mkdir(parents=True, exist_ok=True)
            temporary = folder / f"job-{new_id()}.tmp"
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(job, handle, ensure_ascii=False)
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, folder / "job.json")
            if events:
                path = folder / "events.jsonl"
                with open(path, "a", encoding="utf-8") as handle:
                    for event in events:
                        handle.write(json.dumps(event, ensure_ascii=False) + "\n")
                    handle.flush()
                    os.fsync(handle.fileno())

    def load(self, job_id):
        with self.lock:
            path = self.folder(job_id) / "job.json"
            if not path.is_file():
                return None
            with open(path, encoding="utf-8") as handle:
                return json.load(handle)

    def jobs(self):
        with self.lock:
            found = []
            for entry in sorted((self.root / "jobs").iterdir()):
                path = entry / "job.json"
                if entry.is_dir() and path.is_file():
                    try:
                        with open(path, encoding="utf-8") as handle:
                            found.append(json.load(handle))
                    except (json.JSONDecodeError, OSError):
                        continue
            found.sort(key=lambda job: job.get("created", 0.0))
            return found

    def events(self, job_id, since):
        with self.lock:
            path = self.folder(job_id) / "events.jsonl"
            found = []
            if not path.is_file():
                return found
            with open(path, encoding="utf-8") as handle:
                for line in handle:
                    line = line.strip()
                    if not line:
                        continue
                    try:
                        event = json.loads(line)
                    except json.JSONDecodeError:
                        continue  # a line cut off by a full disk or a power loss
                    if event.get("seq", 0) <= since:
                        continue
                    found.append(event)
                    if len(found) >= EVENT_LIMIT:
                        break
            return found

    def last_seq(self, job_id):
        with self.lock:
            # The sequence only needs the very last line.
            path = self.folder(job_id) / "events.jsonl"
            last = 0
            if path.is_file():
                with open(path, "rb") as handle:
                    handle.seek(max(0, path.stat().st_size - 65536))
                    for line in handle.read().split(b"\n"):
                        line = line.strip()
                        if not line:
                            continue
                        try:
                            last = max(last, json.loads(line).get("seq", 0))
                        except json.JSONDecodeError:
                            continue
            return last


# ---------------------------------------------------------------------------
# The upstream service client.
# ---------------------------------------------------------------------------


class Upstream:
    def __init__(self, base):
        self.base = base.rstrip("/")

    def call(self, method, path, body=None, timeout=120):
        url = self.base + path
        data = None
        headers = {"Accept": "application/json"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(url, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as reply:
                return json.loads(reply.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            try:
                message = json.loads(error.read().decode("utf-8")).get("error")
            except Exception:
                message = None
            raise Refused(message or f"upstream {error.code}", error.code) from None

    def bytes_of(self, path, timeout=600):
        request = urllib.request.Request(self.base + path)
        with urllib.request.urlopen(request, timeout=timeout) as reply:
            return reply.read()


# ---------------------------------------------------------------------------
# The gateway.
# ---------------------------------------------------------------------------


class Gateway:
    def __init__(self, args, store, upstream, token, port):
        self.args = args
        self.store = store
        self.upstream = upstream
        self.token = token
        self.port = port
        self.queue = []  # job ids in FIFO order
        self.making = None
        self.condition = threading.Condition()
        self.closing = False
        self.catalog_cache = None  # (taken, value)
        self.thread = threading.Thread(target=self.dispatch, daemon=True, name="capability-dispatch")

    # -- queue ------------------------------------------------------------

    def start(self):
        self.recover()
        self.thread.start()

    def recover(self):
        """A job that was making is not replayed; it failed with the service before it."""
        for job in self.store.jobs():
            if job["status"] == "making":
                job["status"] = "failed"
                job["error"] = "interrupted by service restart"
                job["updated"] = now()
                self.store.save(job, [self.event(job, "status", "failed",
                                                 error=job["error"])])
                self.deliver_webhook(job)
            elif job["status"] == "queued":
                self.queue.append(job["id"])

    def event(self, job, name, status=None, **extra):
        event = {"seq": self.store.last_seq(job["id"]) + 1, "event": name,
                 "job": job["id"], "status": status or job["status"], "at": now()}
        event.update(extra)
        return event

    def queue_state(self):
        with self.condition:
            return {"queued": len(self.queue), "making": 1 if self.making else 0}

    def check_number(self, data, name, low, high):
        value = data.get(name)
        if value is None:
            return
        if isinstance(value, bool) or not isinstance(value, (int, float)) \
                or not (low <= value <= high):
            raise Refused(f"'{name}' is a number from {low} to {high}")

    def submit(self, data):
        if not isinstance(data, dict):
            raise Refused("A job is an object")
        unknown = set(data) - TOP_LEVEL
        if unknown:
            raise Refused(f"'{sorted(unknown)[0]}' is not known here: use {', '.join(sorted(TOP_LEVEL))}")
        kind = data.get("kind")
        if kind not in KNOWN:
            raise Refused(f"'kind' is {'、'.join(KINDS[:-1])} or {KINDS[-1]}")
        text = (data.get("text") or "").strip() if isinstance(data.get("text"), str) else ""
        if not text:
            raise Refused("'text' says what is to be made")
        most = 5000 if kind == "speech" else 2000
        if len(text) > most:
            raise Refused(f"'text' is longer than {most} characters")
        for name in sorted(set(data) - {"kind", "text", "paid", "callback"}):
            if name not in KNOWN[kind]:
                raise Refused(f"'{name}' does not belong to a {kind}: it takes "
                              f"{', '.join(sorted(KNOWN[kind]))}")
        self.check_number(data, "seconds", 0.5, 600.0)
        self.check_number(data, "seed", 0.0, 2_147_483_647.0)
        if kind == "speech":
            self.check_number(data, "speed", 0.5, 2.0)
        if kind in ("picture", "video") and data.get("style") is not None:
            styles = self.catalog()["kinds"]["picture"].get("styles") or []
            if data["style"] not in styles:
                raise Refused(f"Unknown style: {data['style']}")
        for name in ("from", "last"):
            value = data.get(name)
            if value is None:
                continue
            if not isinstance(value, str) or not (
                value.startswith(("http://", "https://")) or DATA_IMAGE.match(value)
            ):
                raise Refused(f"'{name}' is a file URL or a data:image/jpeg;base64 picture")
        if data.get("callback") is not None:
            callback = data["callback"]
            if not isinstance(callback, str) or not callback.startswith(("http://", "https://")):
                raise Refused("'callback' is an http or https address")
        paid = data.get("paid") == True  # noqa: E712
        self.bill_gate(kind, data, paid)
        with self.condition:
            if self.closing:
                raise Refused("Service is shutting down", 503)
            if len(self.queue) + (1 if self.making else 0) >= QUEUE_LIMIT:
                raise Refused(f"Too many jobs wait: at most {QUEUE_LIMIT}")
            job = {
                "id": new_id(),
                "kind": kind,
                "status": "queued",
                "model": data.get("model"),
                "params": {name: value for name, value in data.items()
                           if name not in ("paid", "callback")},
                "callback": data.get("callback"),
                "paid": paid,
                "song_id": None,
                "created": now(),
                "updated": now(),
                "progress": None,
                "result": None,
                "error": None,
            }
            self.store.save(job, [self.event(job, "status", "queued")])
            self.queue.append(job["id"])
            self.condition.notify_all()
        return {"id": job["id"], "status": "queued"}

    def bill_gate(self, kind, data, paid):
        """What costs money is only made for somebody who said yes to that."""
        catalog = self.catalog()
        if kind == "music" and catalog["kinds"]["music"].get("online") and not paid:
            raise Refused(SONG_BILLED)
        if kind == "video" and not paid:
            models = catalog["kinds"]["video"].get("models") or []
            chosen = data.get("model")
            online = any(model.get("online") for model in models
                         if chosen is None or model.get("id") == chosen)
            if online:
                raise Refused(CLIPS_BILLED)

    def cancel(self, job_id):
        with self.condition:
            job = self.store.load(job_id)
            if job is None:
                raise Refused("No job " + job_id, 404)
            if job["status"] == "queued" and job_id in self.queue:
                self.queue.remove(job_id)
                job["status"] = "cancelled"
                job["updated"] = now()
                self.store.save(job, [self.event(job, "status", "cancelled")])
                return job
            raise Refused("Only a queued job can be cancelled; this one is "
                          + job["status"], 409)

    # -- dispatching ------------------------------------------------------

    def dispatch(self):
        while True:
            with self.condition:
                while not self.queue and not self.closing:
                    self.condition.wait(1.0)
                if self.closing or not self.queue:
                    return
                job_id = self.queue.pop(0)
                self.making = job_id
                self.condition.notify_all()
            job = self.store.load(job_id)
            if job is None or job["status"] != "queued":
                with self.condition:
                    self.making = None
                    self.condition.notify_all()
                continue
            job["status"] = "making"
            job["updated"] = now()
            self.store.save(job, [self.event(job, "status", "making")])
            try:
                self.run(job)
                job["status"] = "done"
                job["error"] = None
            except Refused as error:
                job["status"] = "failed"
                job["error"] = str(error)
            except Exception as error:  # the shape of any failure reaches the client
                job["status"] = "failed"
                job["error"] = str(error) or error.__class__.__name__
            job["updated"] = now()
            self.store.save(job, [self.event(job, "status", job["status"],
                                             error=job["error"])])
            with self.condition:
                self.making = None
                self.condition.notify_all()
            self.deliver_webhook(job)

    def progress(self, job, part):
        if part is None:
            return
        job["progress"] = max(0.0, min(0.99, float(part)))
        self.store.save(job)

    def run(self, job):
        kind = job["kind"]
        if kind == "music":
            self.run_music(job)
        else:
            self.run_project(job)

    # -- the adapters: the service's own routes, one job at a time ---------

    def minimal_project(self, width=1280, height=720):
        """An empty project the make route accepts; clips go on tracks it creates."""
        return {"version": 1, "width": width, "height": height, "fps": 30,
                "tracks": [], "clips": [], "marks": [], "background": None,
                "name": "capability gateway"}

    def run_project(self, job):
        params = job["params"]
        kind = job["kind"]
        project = self.upstream.call("POST", "/api/projects",
                                     {"project": self.minimal_project()})
        project_id = project["id"]
        try:
            request = {"kind": kind, "text": params["text"], "by": "capability-gateway"}
            for name in ("model", "voice", "speed", "instruct", "avoid", "seconds",
                         "style", "seed"):
                if params.get(name) is not None:
                    request[name] = params[name]
            if job["paid"]:
                request["paid"] = True
            frames = {}
            for name in ("from", "last"):
                value = params.get(name)
                if value is not None:
                    frames[name] = self.upload_frame(project_id, value)
                    request[name] = frames[name]
            ordered = self.upstream.call("POST", f"/api/projects/{project_id}/make", request)
            clip = ordered["clips"][0]
            entry = self.await_clip(project_id, clip, job)
            file_name, seconds, width, height = self.collect(project_id, entry, job)
            job["result"] = {"files": [{"name": file_name, "seconds": seconds,
                                        "width": width, "height": height}]}
            job["model"] = job["model"] or entry.get("model")
        finally:
            try:
                self.upstream.call("POST", f"/api/projects/{project_id}/delete")
            except Refused:
                pass

    def upload_frame(self, project_id, value):
        """A file URL or a data: picture, uploaded where the make route can find it."""
        if value.startswith("data:"):
            head, _, body = value.partition(",")
            match = DATA_IMAGE.match(head + ",")
            extension = "jpg" if match.group(1).lower() in ("jpeg", "jpg") else "png"
            try:
                raw = base64.b64decode(body, validate=True)
            except Exception:
                raise Refused(f"'from'/'last' data picture could not be read") from None
        else:
            extension = "jpg"
            try:
                raw = urllib.request.urlopen(value, timeout=60).read()
            except Exception:
                raise Refused(f"'from'/'last' file could not be downloaded") from None
        if not raw:
            raise Refused("'from'/'last' picture is empty")
        name = f"{new_id()}.{extension}"
        query = urllib.parse.urlencode({"file": name})
        request = urllib.request.Request(
            f"{self.upstream.base}/api/projects/{project_id}/media?{query}",
            data=raw, method="POST",
            headers={"Content-Type": "application/octet-stream"})
        try:
            with urllib.request.urlopen(request, timeout=120) as reply:
                reply.read()
        except urllib.error.HTTPError as error:
            raise Refused(f"the picture could not be added: {error.code}") from None
        self.upstream.call("POST", f"/api/projects/{project_id}/files", {"file": name})
        return name

    def await_clip(self, project_id, clip, job):
        """Watch the project until the clip is delivered or the making fails."""
        deadline = time.monotonic() + 3600.0
        while time.monotonic() < deadline:
            if self.closing:
                raise Refused("Service is shutting down", 503)
            outline = self.upstream.call("GET", f"/api/projects/{project_id}/outline")
            for making in outline.get("making", []):
                if making.get("clip") == clip:
                    if making.get("state") == "failed":
                        raise Refused(making.get("error") or "the clip could not be made")
                    self.progress(job, making.get("done"))
            saved = self.upstream.call("GET", f"/api/projects/{project_id}")
            for candidate in saved["project"]["clips"]:
                if candidate["id"] == clip and candidate["source"]["kind"] != "pending":
                    return candidate["source"]
            time.sleep(0.4)
        raise Refused("The clip took longer than an hour")

    def collect(self, project_id, source, job):
        """Fetch the delivered file into the job's folder."""
        url = source.get("url")
        if not url or not url.startswith(f"/api/projects/{project_id}/media?file="):
            raise Refused("The made clip has no file to fetch")
        raw = self.upstream.bytes_of(url)
        folder = self.store.folder(job["id"]) / "files"
        folder.mkdir(parents=True, exist_ok=True)
        name = urllib.parse.urlparse(url).query
        name = urllib.parse.parse_qs(name).get("file", [f"{new_id()}.bin"])[0]
        name = Path(name).name  # never a path
        with open(folder / name, "wb") as handle:
            handle.write(raw)
        seconds = source.get("length")
        seconds = seconds / RATE if isinstance(seconds, (int, float)) and seconds else None
        return name, seconds, source.get("width"), source.get("height")

    def run_music(self, job):
        params = job["params"]
        request = {"caption": params["text"], "lyrics": params.get("lyrics") or "",
                   "seed": params.get("seed")}
        if params.get("seconds") is not None:
            request["duration"] = params["seconds"]
        song = self.upstream.call("POST", "/api/sessions", request)
        song_id = song["id"]
        job["song_id"] = song_id
        self.store.save(job)
        target = (params.get("seconds") or 0.0) * RATE
        deadline = time.monotonic() + 7200.0
        while time.monotonic() < deadline:
            if self.closing:
                raise Refused("Service is shutting down", 503)
            current = self.upstream.call("GET", f"/api/sessions/{song_id}")
            status = current.get("status")
            if status in ("complete", "stopped"):
                break
            if status == "failed":
                raise Refused("The song could not be made; the library says why")
            time.sleep(0.4)
        else:
            raise Refused("The song took longer than two hours")
        raw = self.upstream.bytes_of(f"/api/sessions/{song_id}/flac")
        folder = self.store.folder(job["id"]) / "files"
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / "song.flac", "wb") as handle:
            handle.write(raw)
        seconds = current.get("samples")
        seconds = seconds / RATE if isinstance(seconds, (int, float)) and seconds else None
        job["result"] = {"files": [{"name": "song.flac", "seconds": seconds}]}

    # -- webhook ------------------------------------------------------------

    def deliver_webhook(self, job):
        callback = job.get("callback")
        if not isinstance(callback, str) or not callback.startswith(("http://", "https://")):
            return
        files = [entry["name"] for entry in (job.get("result") or {}).get("files", [])]
        payload = {
            "job": job["id"],
            "kind": job["kind"],
            "status": job["status"],
            "files": [{"name": name,
                       "url": f"http://127.0.0.1:{self.port}/api/capabilities/jobs/"
                              f"{job['id']}/file?name={urllib.parse.quote(name)}"}
                      for name in files],
        }
        if job.get("error"):
            payload["error"] = job["error"]

        def send():
            body = json.dumps(payload).encode("utf-8")
            for attempt, wait in enumerate(WEBHOOK_TRIES, start=1):
                try:
                    request = urllib.request.Request(
                        callback, data=body, method="POST",
                        headers={"Content-Type": "application/json"})
                    with urllib.request.urlopen(request, timeout=30) as reply:
                        reply.read()
                    self.note_webhook(job, "delivered", attempt)
                    return
                except Exception:
                    self.note_webhook(job, "delivery failed", attempt)
                    if attempt < len(WEBHOOK_TRIES):
                        time.sleep(wait)

        threading.Thread(target=send, daemon=True, name=f"webhook-{job['id'][:8]}").start()

    def note_webhook(self, job, state, attempt):
        try:
            job = self.store.load(job["id"])
            if job:
                self.store.save(job, [self.event(job, "webhook", state=state,
                                                 attempt=attempt)])
        except OSError:
            pass

    # -- the catalog ----------------------------------------------------------

    def catalog(self):
        with self.condition:
            if self.catalog_cache and time.monotonic() - self.catalog_cache[0] < 30:
                return self.catalog_cache[1]
        pictures = self.upstream.call("GET", "/api/pictures")
        models = pictures.get("models") or []
        list_of = lambda video: [
            {"id": model["id"], "name": model.get("name"), "online": model.get("online") == True,
             "seconds": (model.get("video") or {}).get("seconds"),
             "lengths": (model.get("video") or {}).get("lengths")}
            for model in models
            if model.get("installed") == True
            and (model.get("video") is not None) == video
            and (model.get("online") == True or pictures.get("supported") == True
                 and pictures.get("engine") == True)
        ]
        # Speech and sound models are listed by the editor's own route; it needs a
        # project, so one is made for the question and deleted after.
        speech = sound = []
        music = {"ready": False, "online": False}
        try:
            project = self.upstream.call("POST", "/api/projects",
                                         {"project": self.minimal_project(640, 640)})
            try:
                makers = self.upstream.call("GET", f"/api/projects/{project['id']}/make")
                speech = makers.get("speech") or []
                sound = makers.get("sound") or []
                music = makers.get("music") or music
            finally:
                try:
                    self.upstream.call("POST", f"/api/projects/{project['id']}/delete")
                except Refused:
                    pass
        except Refused:
            pass
        value = {
            "kinds": {
                "picture": {"models": list_of(False), "styles": pictures.get("styles") or []},
                "video": {"models": list_of(True)},
                "speech": [{"id": model["id"], "name": model.get("name")} for model in speech],
                "sound": [{"id": model["id"], "name": model.get("name")} for model in sound],
                "music": {"ready": music.get("ready") == True,
                          "reason": music.get("reason"),
                          "online": music.get("online") == True},
            },
            "billed": bool(music.get("online")) or any(
                model.get("online") for model in models),
            "queue": self.queue_state(),
        }
        with self.condition:
            self.catalog_cache = (time.monotonic(), value)
        return value


# ---------------------------------------------------------------------------
# The HTTP surface.
# ---------------------------------------------------------------------------


def byte_range(header, whole):
    """The first and last byte of a Range header, like daemon/api.rs byte_range."""
    if not header.startswith("bytes=") or "-" not in header:
        return None
    start, _, end = header[len("bytes="):].partition("-")
    last = whole - 1
    if not start:
        try:
            count = int(end)
        except ValueError:
            return None
        if count <= 0:
            return None
        return (max(0, whole - count), last)
    try:
        first = int(start)
        second = int(end) if end else None
    except ValueError:
        return None
    if second is not None and second < first:
        return None
    if first > last:
        return None
    return (first, min(last, second if second is not None else last))


class Handler(BaseHTTPRequestHandler):
    gateway = None  # set in main
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # -- replies -----------------------------------------------------------

    def send_json(self, status, value, extra_headers=None):
        body = json.dumps(value, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (extra_headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 8 << 20:
            raise Refused("request too large", 413)
        return self.rfile.read(length)

    # -- routing -------------------------------------------------------------

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_HEAD(self):
        self.route("GET")

    def route(self, method):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if not (path == "/api/capabilities" or path.startswith("/api/capabilities/")):
                raise Refused("Not found", 404)
            if self.gateway.token and not self.authenticated():
                raise Refused("token required", 401)
            if method == "GET" and path == "/api/capabilities":
                return self.send_json(200, self.gateway.catalog_view())
            if method == "POST" and path == "/api/capabilities/jobs":
                data = json.loads(self.read_body() or b"{}")
                job = self.gateway.submit(data)
                return self.send_json(202, job)
            rest = path[len("/api/capabilities/jobs/"):] if path.startswith(
                "/api/capabilities/jobs/") else None
            if rest is not None:
                job_id, _, action = rest.partition("/")
                if not re.fullmatch(r"[0-9a-f]{32}", job_id):
                    raise Refused("Not found", 404)
                job = self.gateway.store.load(job_id)
                if job is None:
                    raise Refused("No job " + job_id, 404)
                if method == "GET" and not action:
                    return self.send_json(200, self.gateway.public(job))
                if method == "GET" and action == "events":
                    since = int((query.get("since") or ["0"])[0])
                    events = self.gateway.store.events(job_id, max(0, since))
                    return self.send_json(200, {"events": events, "status": job["status"]})
                if method == "POST" and action == "cancel":
                    self.read_body()
                    job = self.gateway.cancel(job_id)
                    return self.send_json(200, self.gateway.public(job))
                if method == "GET" and action == "file":
                    return self.serve_file(job, (query.get("name") or [""])[0])
            raise Refused("Not found", 404)
        except Refused as error:
            return self.send_json(error.status, {"error": str(error)})
        except json.JSONDecodeError:
            return self.send_json(400, {"error": "the body is not JSON"})
        except (BrokenPipeError, ConnectionResetError):
            pass

    def authenticated(self):
        header = self.headers.get("Authorization") or ""
        if not header.lower().startswith("bearer "):
            return False
        # A plain comparison is fine for a demo token; production wants a constant-time one.
        return hmac.compare_digest(header[len("bearer "):].strip(), self.gateway.token)

    def serve_file(self, job, name):
        files = [entry["name"] for entry in (job.get("result") or {}).get("files", [])]
        if name not in files:
            raise Refused(f"'{name}' is not one of this job's files", 400)
        path = self.gateway.store.folder(job["id"]) / "files" / Path(name).name
        if not path.is_file():
            raise Refused("The file is gone", 404)
        size = path.stat().st_size
        media = MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")
        start, end = 0, size - 1
        status = 200
        header = self.headers.get("Range")
        if header:
            found = byte_range(header, size)
            if found is None:
                # Answered with the whole file, like the service does.
                pass
            else:
                start, end = found
                status = 206
        self.send_response(status)
        self.send_header("Content-Type", media)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as handle:
            handle.seek(start)
            remaining = end - start + 1
            while remaining > 0:
                chunk = handle.read(min(65536, remaining))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                remaining -= len(chunk)


def public(job):
    value = {"id": job["id"], "kind": job["kind"], "status": job["status"],
             "model": job.get("model"), "progress": job.get("progress"),
             "created": job.get("created"), "updated": job.get("updated")}
    if job.get("result"):
        value["result"] = job["result"]
    if job.get("error"):
        value["error"] = job["error"]
    return value


Gateway.public = staticmethod(public)


def catalog_view(self):
    value = self.catalog()
    value["queue"] = self.queue_state()
    return value


Gateway.catalog_view = catalog_view


# ---------------------------------------------------------------------------
# Starting up.
# ---------------------------------------------------------------------------


def announced_service():
    """The URL a running service announced (the same file acemusic's own clients read)."""
    home = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
        os.environ.get("HOME") or os.environ.get("USERPROFILE") or ".", ".config")
    path = Path(home) / "acemusic" / "service.json"
    try:
        with open(path, encoding="utf-8") as handle:
            return json.load(handle).get("url")
    except (OSError, json.JSONDecodeError, AttributeError):
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--listen", default="127.0.0.1:23766",
                        help="address to listen on, host:port (default 127.0.0.1:23766)")
    parser.add_argument("--upstream", default=None,
                        help="the acemusic service, host:port or http:// URL "
                             "(default: the announced running service)")
    parser.add_argument("--store", default=None,
                        help="where jobs are kept (default outputs/capabilities)")
    parser.add_argument("--token", default=None,
                        help="Bearer token; ACEMUSIC_CAP_TOKEN wins when both are set")
    args = parser.parse_args()

    token = os.environ.get("ACEMUSIC_CAP_TOKEN") or args.token
    if not token:
        print("No token set: every caller of this port may submit and cancel jobs.",
              file=sys.stderr)
    upstream = args.upstream or announced_service()
    if not upstream:
        print("No running acemusic service found; start one or pass --upstream",
              file=sys.stderr)
        return 2
    if not upstream.startswith(("http://", "https://")):
        upstream = "http://" + upstream
    store = Path(args.store or "outputs/capabilities")

    gateway = Gateway(args, Store(store), Upstream(upstream), token,
                      int(args.listen.rsplit(":", 1)[1]))
    Handler.gateway = gateway
    gateway.start()

    host, _, port = args.listen.rpartition(":")
    server = ThreadingHTTPServer((host or "127.0.0.1", int(port)), Handler)
    print(f"capability gateway at {args.listen}; jobs in {store}; upstream {upstream}",
          file=sys.stderr)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        with gateway.condition:
            gateway.closing = True
            gateway.condition.notify_all()
        server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())