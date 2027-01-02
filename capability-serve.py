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

By default the gateway opens **local capabilities only**: the catalog lists the models
installed on this machine that are not made online, an order naming an online model is
refused, and `paid` is refused too -- nothing here is billed. Started with `--online` the
gateway also opens the online models, and then an online video or an ACE Music API song
needs `"paid": true`, the agreement of the user to pay for it; the gateway never decides
that itself.

Authentication: with `ACEMUSIC_CAP_TOKEN` (or `--token`) set, every `/api/capabilities/*`
request needs `Authorization: Bearer <token>`; without one it answers 401. Without a token
the gateway trusts its listeners like the service trusts loopback, so bind it carefully.

    python3 capability-serve.py --listen 0.0.0.0:23766 --upstream 127.0.0.1:23765

With `--chain` the gateway becomes the middle of one entry: it answers
`/api/capabilities/*` itself and forwards everything else to the service byte for
byte, with the same head rewriting lan-serve.py does (the service takes only
loopback names in `Host`). Point lan-serve at this port and a single LAN entry
carries the page, the gateway and the service together:

    python3 capability-serve.py --listen 127.0.0.1:23768 --upstream 127.0.0.1:23765 --chain
    python3 lan-serve.py --listen auto:23767 --upstream 127.0.0.1:23768

Through that entry an outside project sends its Bearer token along with the
lan-serve login cookie, the way it already does for any other `/api/` call.

The token never goes into a URL or query; put TLS in front when crossing a network.
"""

import argparse
import base64
import hmac
import json
import os
import re
import socket
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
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
        self.online_ids = set()  # the ids of the models made online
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
        """What costs money is only made for somebody who said yes to that, and by
        default this gateway opens local capabilities only."""
        catalog = self.catalog()
        chosen = data.get("model")
        if not self.args.online:
            if chosen in self.online_ids:
                raise Refused(f"The model {chosen} is made online; this gateway only "
                              "opens local models (start it with --online to open "
                              "those)")
            if paid:
                raise Refused("This gateway only opens local models; an order that "
                              "would be billed online is not possible here")
            if kind == "music" and catalog["kinds"]["music"].get("online"):
                raise Refused(SONG_BILLED)
            return
        if kind == "music" and catalog["kinds"]["music"].get("online") and not paid:
            raise Refused(SONG_BILLED)
        if kind == "video" and not paid:
            models = catalog["kinds"]["video"].get("models") or []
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
        self.online_ids = {model["id"] for model in models
                           if model.get("online") == True}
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
        # Local capabilities only unless the gateway was started with --online.
        shown = lambda video: [model for model in list_of(video)
                               if self.args.online or not model["online"]]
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
                "picture": {"models": shown(False), "styles": pictures.get("styles") or []},
                "video": {"models": shown(True)},
                "speech": [{"id": model["id"], "name": model.get("name")} for model in speech],
                "sound": [{"id": model["id"], "name": model.get("name")} for model in sound],
                "music": {"ready": music.get("ready") == True,
                          "reason": music.get("reason"),
                          "online": music.get("online") == True},
            },
            "billed": bool(music.get("online")) or any(
                model.get("online") for model in models),
            "online": self.args.online,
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



REASONS = {200: "OK", 202: "Accepted", 206: "Partial Content", 400: "Bad Request",
           401: "Unauthorized", 404: "Not Found", 409: "Conflict",
           413: "Payload Too Large", 502: "Bad Gateway", 503: "Service Unavailable"}
JSON_TYPE = ("Content-Type", "application/json; charset=utf-8")


def authenticated(fields, token):
    header = fields.get("authorization", "")
    if not header.lower().startswith("bearer "):
        return False
    return hmac.compare_digest(header[len("bearer "):].strip(), token)


def route_request(gateway, method, path, fields, body):
    """One request to the gateway's own routes.

    Returns (status, headers, payload, stream); stream is (file, start, end) when
    the answer is a piece of a job's file, and payload is then empty.
    """
    parsed = urllib.parse.urlparse(path)
    query = urllib.parse.parse_qs(parsed.query)

    def ok(status, value, extra=()):
        payload = json.dumps(value, ensure_ascii=False).encode("utf-8")
        return status, [JSON_TYPE, *extra], payload, None

    try:
        if not (parsed.path == "/api/capabilities"
                or parsed.path.startswith("/api/capabilities/")):
            raise Refused("Not found", 404)
        if gateway.token and not authenticated(fields, gateway.token):
            raise Refused("token required", 401)
        if method == "GET" and parsed.path == "/api/capabilities":
            return ok(200, gateway.catalog_view())
        if method == "POST" and parsed.path == "/api/capabilities/jobs":
            data = json.loads(body or b"{}")
            return ok(202, gateway.submit(data))
        if parsed.path.startswith("/api/capabilities/jobs/"):
            job_id, _, action = parsed.path[len("/api/capabilities/jobs/"):].partition("/")
            if not re.fullmatch(r"[0-9a-f]{32}", job_id):
                raise Refused("Not found", 404)
            job = gateway.store.load(job_id)
            if job is None:
                raise Refused("No job " + job_id, 404)
            if method == "GET" and not action:
                return ok(200, gateway.public(job))
            if method == "GET" and action == "events":
                since = int((query.get("since") or ["0"])[0])
                events = gateway.store.events(job_id, max(0, since))
                return ok(200, {"events": events, "status": job["status"]})
            if method == "POST" and action == "cancel":
                return ok(200, gateway.public(gateway.cancel(job_id)))
            if method == "GET" and action == "file":
                return file_answer(gateway, job, (query.get("name") or [""])[0],
                                   fields.get("range", ""))
        raise Refused("Not found", 404)
    except Refused as error:
        payload = json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8")
        return error.status, [JSON_TYPE], payload, None
    except json.JSONDecodeError:
        payload = json.dumps({"error": "the body is not JSON"}).encode("utf-8")
        return 400, [JSON_TYPE], payload, None


def file_answer(gateway, job, name, range_header):
    files = [entry["name"] for entry in (job.get("result") or {}).get("files", [])]
    if name not in files:
        raise Refused(f"'{name}' is not one of this job's files", 400)
    path = gateway.store.folder(job["id"]) / "files" / Path(name).name
    if not path.is_file():
        raise Refused("The file is gone", 404)
    size = path.stat().st_size
    media = MEDIA_TYPES.get(path.suffix.lower(), "application/octet-stream")
    start, end, status = 0, size - 1, 200
    if range_header:
        found = byte_range(range_header, size)
        if found is not None:  # an unusable Range is answered with the whole file
            start, end = found
            status = 206
    headers = [("Content-Type", media), ("Accept-Ranges", "bytes")]
    if status == 206:
        headers.append(("Content-Range", f"bytes {start}-{end}/{size}"))
    return status, headers, b"", (str(path), start, end)


# -- the raw socket side: answering, and forwarding byte for byte ------------


def read_head(sock):
    data = b""
    while b"\r\n\r\n" not in data:
        chunk = sock.recv(65536)
        if not chunk:
            return b"", b""
        data += chunk
        if len(data) > 1 << 20:
            return b"", b""
    head, _, rest = data.partition(b"\r\n\r\n")
    return head, rest


def head_fields(head):
    fields = {}
    for line in head.split(b"\r\n")[1:]:
        name, _, value = line.partition(b":")
        if value:
            fields[name.decode("latin-1").strip().lower()] = value.decode("latin-1").strip()
    return fields


def rewrite_request_head(head, host, port):
    """The request head as the service should see it, as lan-serve.py rewrites it.

    The service takes only loopback names in `Host`, so the forwarder says it is
    the loopback address it talks to; a request that changes something also needs
    an `Origin` that matches that name.
    """
    authority = f"{host}:{port}"
    lines = head.split(b"\r\n")
    kept = [lines[0]]
    for line in lines[1:]:
        name = line.split(b":", 1)[0].strip().lower()
        if name == b"connection":
            continue
        if name == b"host":
            kept.append(f"Host: {authority}".encode("latin-1"))
            continue
        if name == b"origin":
            kept.append(f"Origin: http://{authority}".encode("latin-1"))
            continue
        kept.append(line)
    kept.append(b"Connection: close")
    return b"\r\n".join(kept)


def read_body(sock, fields, rest):
    """The request body, whole, from what is left of the connection."""
    length = fields.get("content-length", "")
    chunked = "chunked" in fields.get("transfer-encoding", "").lower()
    if not length and not chunked:
        return rest
    wanted = int(length) if length else 0
    if len(rest) > 8 << 20:
        raise Refused("request too large", 413)
    body = rest
    while True:
        if not chunked and len(body) >= wanted:
            return body
        if chunked and chunked_done(body):
            return unchunk(body)
        sock.settimeout(120)
        chunk = sock.recv(65536)
        if not chunk:
            return body
        body += chunk
        if len(body) > 64 << 20:
            raise Refused("request too large", 413)


def chunked_done(body):
    """Whether a chunked body has its final zero-size chunk."""
    pos = 0
    while True:
        end = body.find(b"\r\n", pos)
        if end < 0:
            return False
        try:
            size = int(body[pos:end].split(b";")[0] or b"0", 16)
        except ValueError:
            return True
        if size == 0:
            return True
        pos = end + 2 + size + 2
        if pos > len(body):
            return False


def unchunk(body):
    out = b""
    pos = 0
    while True:
        end = body.find(b"\r\n", pos)
        if end < 0:
            return out
        try:
            size = int(body[pos:end].split(b";")[0] or b"0", 16)
        except ValueError:
            return out
        if size == 0:
            return out
        out += body[end + 2:end + 2 + size]
        pos = end + 2 + size + 2


def write_response(conn, status, headers, payload, stream=None, head_only=False):
    length = (stream[2] - stream[1] + 1) if stream else len(payload)
    lines = [f"HTTP/1.1 {status} {REASONS.get(status, 'OK')}"]
    lines += [f"{name}: {value}" for name, value in headers]
    lines.append(f"Content-Length: {length}")
    lines.append("Cache-Control: no-store")
    lines.append("Connection: close")
    conn.sendall(("\r\n".join(lines) + "\r\n\r\n").encode("latin-1"))
    if head_only:
        return
    if not stream:
        if payload:
            conn.sendall(payload)
        return
    file, start, end = stream
    with open(file, "rb") as handle:
        handle.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            chunk = handle.read(min(65536, remaining))
            if not chunk:
                break
            conn.sendall(chunk)
            remaining -= len(chunk)


def send_request(client, upstream, head, rest):
    """The request, head and body, to the other side. True when the body is done."""
    fields = head_fields(head)
    length = fields.get("content-length", "")
    chunked = "chunked" in fields.get("transfer-encoding", "").lower()
    upstream.sendall(head + b"\r\n\r\n" + rest)
    if not length and not chunked:
        return True
    wanted = int(length) if length else 0
    sent = len(rest)
    if length and sent >= wanted:
        return True
    body = rest
    while True:
        client.settimeout(60)
        data = client.recv(65536)
        if not data:
            return False
        upstream.sendall(data)
        sent += len(data)
        if length and sent >= wanted:
            return True
        if chunked:
            body += data
            if chunked_done(body):
                return True


def send_response(client, upstream):
    """The answer of the service, back to the caller."""
    upstream.settimeout(120)
    head, rest = read_head(upstream)
    if not head:
        return
    while head.split(b"\r\n")[0].split(b" ")[1:2] == [b"100"]:
        head, rest = read_head(upstream)
        if not head:
            return
    lines = head.split(b"\r\n")
    kept = [lines[0]] + [line for line in lines[1:]
                         if not line.lower().startswith(b"connection:")]
    kept.append(b"Connection: close")
    client.sendall(b"\r\n".join(kept) + b"\r\n\r\n" + rest)
    fields = head_fields(head)
    wanted = int(fields.get("content-length", "") or 0)
    sent = len(rest)
    upstream.settimeout(None)
    while True:
        if wanted and sent >= wanted:
            return
        data = upstream.recv(65536)
        if not data:
            return
        client.sendall(data)
        sent += len(data)


def forward(conn, head, rest, host, port):
    """The request to the service, and its answer back, byte for byte."""
    try:
        upstream = socket.create_connection((host, port), timeout=10)
    except OSError as error:
        payload = str(error).encode("utf-8")
        return write_response(conn, 502, [("Content-Type", "text/plain; charset=utf-8")],
                              payload)
    upstream.settimeout(None)
    conn.settimeout(None)
    try:
        send_request(conn, upstream, rewrite_request_head(head, host, port), rest)
        send_response(conn, upstream)
    except OSError:
        pass
    finally:
        for sock in (conn, upstream):
            try:
                sock.close()
            except OSError:
                pass


class ConnectionHandler(socketserver.BaseRequestHandler):
    def handle(self):
        server = self.server
        conn = self.request
        try:
            conn.settimeout(60)
            head, rest = read_head(conn)
            if not head:
                return
            words = head.split(b"\r\n")[0].decode("latin-1", "replace").split()
            method = words[0] if words else ""
            path = words[1] if len(words) > 1 else "/"
            if path.split("?", 1)[0].startswith("/api/capabilities"):
                self.local(server.gateway, method, path, head, rest)
            elif server.chain:
                forward(conn, head, rest, *server.chain)
            else:
                payload = json.dumps({"error": "Not found"}).encode("utf-8")
                write_response(conn, 404, [JSON_TYPE], payload,
                               head_only=method == "HEAD")
        except Refused as error:
            try:
                payload = json.dumps({"error": str(error)}, ensure_ascii=False).encode("utf-8")
                write_response(conn, error.status, [JSON_TYPE], payload)
            except OSError:
                pass
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            try:
                conn.close()
            except OSError:
                pass

    def local(self, gateway, method, path, head, rest):
        fields = head_fields(head)
        body = read_body(self.request, fields, rest)
        status, headers, payload, stream = route_request(
            gateway, "GET" if method == "HEAD" else method, path, fields, body)
        write_response(self.request, status, headers, payload, stream,
                       head_only=method == "HEAD")


class Listener(socketserver.ThreadingTCPServer):
    daemon_threads = True
    allow_reuse_address = True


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
    parser.add_argument("--chain", action="store_true",
                        help="forward everything that is not /api/capabilities/* to "
                             "--upstream byte for byte, so one lan-serve entry can "
                             "chain the page, this gateway and the service together")
    parser.add_argument("--online", action="store_true",
                        help="also open the models made online; by default this "
                             "gateway only opens local capabilities")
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
    parsed = urllib.parse.urlparse(upstream)
    store = Path(args.store or "outputs/capabilities")

    gateway = Gateway(args, Store(store), Upstream(upstream), token,
                      int(args.listen.rsplit(":", 1)[1]))
    gateway.start()

    host, _, port = args.listen.rpartition(":")
    chain = (parsed.hostname or "127.0.0.1", parsed.port or 80) if args.chain else None
    server = Listener((host or "127.0.0.1", int(port)), ConnectionHandler)
    server.gateway = gateway
    server.chain = chain
    print(f"capability gateway at {args.listen}; jobs in {store}; upstream {upstream}"
          + ("; chaining everything else" if chain else ""), file=sys.stderr)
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
