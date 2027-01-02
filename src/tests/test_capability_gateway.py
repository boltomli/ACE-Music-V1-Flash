#!/usr/bin/env python3
"""Integration tests for capability-serve.py, the Capability Gateway.

No models are involved: a fake upstream stands in for the running `acemusic` service
(it answers the same HTTP routes the gateway calls), and the gateway itself is started
as a subprocess exactly as a person would start it. What is tested is the gateway's own
mechanism -- the token gate, request validation, the persistent FIFO queue, strict
serial execution, cancellation, events, file delivery with Range, webhooks, restart
recovery and the billing gates.

    python -m unittest discover -s src/tests -t src
"""

import base64
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "capability-serve.py"
TOKEN = "test-token-123"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


# ---------------------------------------------------------------------------
# The fake service: the routes capability-serve.py talks to, and nothing else.
# ---------------------------------------------------------------------------


class FakeService:
    WORK = 0.25  # seconds one clip or song takes

    def __init__(self):
        self.projects = {}
        self.sessions = {}
        self.requests = []  # what the forwarded side saw, for the chain tests
        self.lock = threading.Lock()
        self.windows = []  # (begun, ended) of each make, to prove serial running
        self.order_texts = []  # the text of every make, in the order they arrived
        self.window_lock = threading.Lock()
        self.hang = False  # recovery test: work that never finishes
        self.break_make = False  # failure test: the make route answers 500
        self.pictures = {
            "supported": True, "engine": True,
            "styles": ["cinematic", "anime"],
            "models": [
                {"id": "pic-local", "name": "Local picture", "installed": True,
                 "online": False},
                {"id": "vid-local", "name": "Local video", "installed": True,
                 "online": False, "video": {"seconds": 5, "lengths": [5, 10]}},
            ],
        }
        self.makers = {"speech": [{"id": "voice-a", "name": "Voice A"}],
                       "sound": [{"id": "sfx-a", "name": "Sfx A"}],
                       "music": {"ready": True, "reason": None, "online": False},
                       "picture": [], "video": []}
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), self.handler_factory())
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def stop(self):
        self.server.shutdown()
        self.server.server_close()

    def record(self, method, path, headers, body):
        with self.lock:
            self.requests.append({
                "method": method, "path": path,
                "host": headers.get("Host"),
                "x_test": headers.get("X-Test"),
                "cookie": headers.get("Cookie"),
                "origin": headers.get("Origin"),
                "authorization": headers.get("Authorization"),
                "body": body.decode("latin-1", "replace")})

    def echo(self, path, headers, body):
        """What a forwarded request looked like, so the chain tests can check it."""
        return {"echo": path, "host": headers.get("Host"),
                "x_test": headers.get("X-Test"), "cookie": headers.get("Cookie"),
                "origin": headers.get("Origin"),
                "authorization": headers.get("Authorization"),
                "body": body.decode("latin-1", "replace")}

    def handler_factory(self):
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, fmt, *args):
                pass

            def send(self, status, value):
                body = json.dumps(value).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def raw(self, status, data, media="application/octet-stream"):
                self.send_response(status)
                self.send_header("Content-Type", media)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def body(self):
                length = int(self.headers.get("Content-Length") or 0)
                return self.rfile.read(length)

            def json_body(self):
                return json.loads(self.body() or b"{}")

            def do_GET(self):
                path, _, query = self.path.partition("?")
                fake.record("GET", self.path, self.headers, b"")
                if path == "/api/pictures":
                    return self.send(200, fake.pictures)
                parts = path.strip("/").split("/")
                # /api/projects/{id}[/make|/outline|/media]
                if parts[:2] == ["api", "projects"] and len(parts) >= 3:
                    project = fake.projects.get(parts[2])
                    if project is None:
                        return self.send(404, {"error": "no project"})
                    action = parts[3] if len(parts) > 3 else ""
                    if action == "make" and len(parts) == 4:
                        return self.send(200, fake.makers)
                    if action == "outline":
                        making = [entry for entry in project["making"]]
                        return self.send(200, {"making": making})
                    if action == "media":
                        from urllib.parse import parse_qs, urlparse
                        name = (parse_qs(urlparse(self.path).query).get("file")
                                or [""])[0]
                        data = project["media"].get(name)
                        if data is None:
                            return self.send(404, {"error": "no such file"})
                        return self.raw(200, data)
                    return self.send(200, {"project": project["project"]})
                # /api/sessions/{id}[/flac]
                if parts[:2] == ["api", "sessions"] and len(parts) >= 3:
                    session = fake.sessions.get(parts[2])
                    if session is None:
                        return self.send(404, {"error": "no song"})
                    if len(parts) > 3 and parts[3] == "flac":
                        return self.raw(200, b"FAKE-FLAC-BYTES", "audio/flac")
                    return self.send(200, {"id": parts[2], "status": session["status"],
                                           "options": {}, "song": {}})
                return self.send(200, fake.echo(self.path, self.headers, b""))

            def do_POST(self):
                path, _, query = self.path.partition("?")
                parts = path.strip("/").split("/")
                raw = self.body()
                fake.record("POST", self.path, self.headers, raw)
                # The media upload carries raw bytes, not JSON; everything else is JSON.
                is_media = (parts[:2] == ["api", "projects"] and len(parts) >= 4
                            and parts[3] == "media")
                data = {} if is_media else json.loads(raw or b"{}")
                if path == "/api/projects":
                    pid = base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("=")
                    fake.projects[pid] = {"project": data["project"], "files": [],
                                          "media": {}, "making": []}
                    return self.send(200, {"id": pid, "revision": 1})
                if parts[:2] == ["api", "projects"] and len(parts) >= 3:
                    project = fake.projects.get(parts[2])
                    if project is None:
                        return self.send(404, {"error": "no project"})
                    action = parts[3] if len(parts) > 3 else ""
                    if action == "":
                        return self.send(404, {"error": "not found"})
                    if action == "make":
                        if fake.break_make:
                            return self.send(500, {"error": "the model could not load"})
                        return self.send(200, fake.order(parts[2], project, data))
                    if action == "files":
                        name = data.get("file")
                        if name and name not in project["files"]:
                            project["files"].append(name)
                        return self.send(200, {"files": project["files"]})
                    if action == "media":
                        from urllib.parse import parse_qs, urlparse
                        name = (parse_qs(urlparse(self.path).query).get("file")
                                or [""])[0]
                        project["media"][name] = raw
                        return self.send(200, {"file": name})
                    if action == "delete":
                        fake.projects.pop(parts[2], None)
                        return self.send(200, {"deleted": True})
                if path == "/api/sessions":
                    sid = base64.urlsafe_b64encode(os.urandom(16)).decode().rstrip("=")
                    fake.sessions[sid] = {"status": "queued", "begun": time.time()}
                    threading.Thread(target=fake.sing, args=(sid,), daemon=True).start()
                    return self.send(200, {"id": sid, "status": "queued",
                                           "batch": [sid]})
                return self.send(200, fake.echo(self.path, self.headers, raw))

        return Handler

    def order(self, pid, project, data):
        """One clip ordered through the editor's make route."""
        kind = data.get("kind")
        clip = base64.urlsafe_b64encode(os.urandom(12)).decode().rstrip("=")
        seconds = float(data.get("seconds") or (5 if kind == "video" else 2))
        self.order_texts.append(data.get("text"))
        project["project"]["clips"].append(
            {"id": clip, "source": {"kind": "pending", "of": kind, "name": kind}})
        project["making"].append({"clip": clip, "kind": kind, "state": "waiting",
                                  "done": None, "error": None})
        threading.Thread(target=self.work, args=(pid, project, clip, kind, seconds),
                         daemon=True).start()
        return {"clips": [clip], "making": project["making"], "revision": 2}

    def work(self, pid, project, clip, kind, seconds):
        window = [time.time(), None]
        with self.window_lock:
            self.windows.append(window)
        if self.hang:
            for entry in project["making"]:
                if entry["clip"] == clip:
                    entry["state"] = "making"
            return
        time.sleep(self.WORK)
        for entry in project["making"]:
            if entry["clip"] == clip:
                entry["state"] = "making"
                entry["done"] = 0.5
        time.sleep(self.WORK)
        name = f"{clip}.{'jpg' if kind == 'picture' else 'mp4' if kind == 'video' else 'wav'}"
        if kind == "picture":
            source = {"kind": "image", "url": f"/api/projects/{pid}/media?file={name}",
                      "width": 1024, "height": 1024, "model": "pic-local"}
        elif kind == "video":
            source = {"kind": "video", "url": f"/api/projects/{pid}/media?file={name}",
                      "width": 1280, "height": 720, "length": int(seconds * 30),
                      "model": "vid-local"}
        else:
            source = {"kind": "audio", "url": f"/api/projects/{pid}/media?file={name}",
                      "length": int(seconds * 48000), "model": "voice-a"}
        project["media"][name] = b"made-bytes-for-" + clip.encode()
        project["files"].append(name)
        for index, clip_row in enumerate(project["project"]["clips"]):
            if clip_row["id"] == clip:
                project["project"]["clips"][index]["source"] = source
        project["making"] = [entry for entry in project["making"]
                             if entry["clip"] != clip]
        window[1] = time.time()

    def sing(self, sid):
        time.sleep(self.WORK)
        self.sessions[sid]["status"] = "running"
        time.sleep(self.WORK)
        self.sessions[sid]["status"] = "complete"


# ---------------------------------------------------------------------------
# The gateway under test, started as a person would start it.
# ---------------------------------------------------------------------------


class Gateway:
    def __init__(self, upstream, store, token=TOKEN, chain=False, online=False):
        self.upstream = upstream
        self.store = str(store)
        self.token = token
        self.chain = chain
        self.online = online
        self.port = free_port()
        self.proc = None

    def start(self):
        env = os.environ.copy()
        if self.token:
            env["ACEMUSIC_CAP_TOKEN"] = self.token
        command = [sys.executable, str(SCRIPT),
                   "--listen", f"127.0.0.1:{self.port}",
                   "--upstream", f"127.0.0.1:{self.upstream.port}",
                   "--store", self.store]
        if self.chain:
            command.append("--chain")
        if self.online:
            command.append("--online")
        self.proc = subprocess.Popen(
            command, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        deadline = time.time() + 10
        while time.time() < deadline:
            try:
                self.call("GET", "/api/capabilities")
                return
            except (urllib.error.URLError, ConnectionError, OSError):
                time.sleep(0.1)
        raise RuntimeError("the gateway did not start")

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=10)

    def url(self, path):
        return f"http://127.0.0.1:{self.port}{path}"

    def call(self, method, path, body=None, token=TOKEN, headers=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(self.url(path), data=data, method=method)
        if token:
            request.add_header("Authorization", f"Bearer {token}")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        for name, value in (headers or {}).items():
            request.add_header(name, value)
        try:
            with urllib.request.urlopen(request, timeout=30) as reply:
                raw = reply.read()
                try:
                    return reply.status, json.loads(raw), dict(reply.headers)
                except json.JSONDecodeError:
                    return reply.status, raw, dict(reply.headers)
        except urllib.error.HTTPError as error:
            raw = error.read()
            try:
                return error.code, json.loads(raw), dict(error.headers)
            except json.JSONDecodeError:
                return error.code, raw, dict(error.headers)

    def submit(self, **request):
        status, value, _ = self.call("POST", "/api/capabilities/jobs", request)
        return status, value

    def job(self, job_id):
        status, value, _ = self.call("GET", f"/api/capabilities/jobs/{job_id}")
        return status, value

    def wait(self, job_id, statuses=("done", "failed", "cancelled"), timeout=30):
        deadline = time.time() + timeout
        while time.time() < deadline:
            status, value = self.job(job_id)
            if status == 200 and value.get("status") in statuses:
                return value
            time.sleep(0.1)
        raise AssertionError(f"job {job_id} never reached {statuses}")


class WebhookReceiver:
    def __init__(self):
        self.received = []
        self.lock = threading.Lock()
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, fmt, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length)
                with fake.lock:
                    fake.received.append(json.loads(body))
                self.send_response(200)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"ok")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def wait_for(self, count=1, timeout=15):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.lock:
                if len(self.received) >= count:
                    return list(self.received)
            time.sleep(0.1)
        raise AssertionError("the webhook never arrived")

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


class CapabilityGatewayTests(unittest.TestCase):
    def setUp(self):
        # Registered first so it runs last (addCleanup is LIFO): the gateway and the
        # fake service are stopped before the temporary folder is removed, which
        # Windows requires -- a running process holds its files open.
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Path(self.temp.name) / "jobs"
        self.service = FakeService()
        self.addCleanup(self.service.stop)

    def gateway(self, **kwargs):
        gateway = Gateway(self.service, self.store, **kwargs)
        gateway.start()
        self.addCleanup(gateway.stop)
        return gateway

    # -- the unified entry: --chain forwards everything else -------------------

    def test_chain_forwards_other_routes(self):
        gateway = self.gateway(chain=True)
        # A request that is not /api/capabilities/* is relayed to the service, with
        # the Host rewritten to the loopback address the service talks to.
        status, value, _ = gateway.call("GET", "/api/info",
                                        headers={"X-Test": "relay"})
        self.assertEqual(status, 200)
        self.assertEqual(value["echo"], "/api/info")
        self.assertEqual(value["host"], f"127.0.0.1:{self.service.port}")
        self.assertEqual(value["x_test"], "relay")

    def test_chain_keeps_capabilities_local(self):
        gateway = self.gateway(chain=True)
        status, value, _ = gateway.call("GET", "/api/capabilities")
        self.assertEqual(status, 200)
        self.assertIn("kinds", value)
        # The catalog was answered by the gateway, not relayed to the service.
        self.assertFalse(any(entry["path"] == "/api/capabilities"
                             for entry in self.service.requests))

    def test_chain_forwards_a_post_body(self):
        gateway = self.gateway(chain=True)
        status, value, _ = gateway.call("POST", "/api/library/upload",
                                        {"caption": "hi"})
        self.assertEqual(status, 200)
        self.assertEqual(value["echo"], "/api/library/upload")
        self.assertEqual(json.loads(value["body"]), {"caption": "hi"})

    def test_without_chain_other_routes_are_not_found(self):
        gateway = self.gateway()
        status, value, _ = gateway.call("GET", "/api/info")
        self.assertEqual(status, 404)

    def test_chain_rewrites_origin_for_state_changing_requests(self):
        gateway = self.gateway(chain=True)
        # A POST from the page carries the LAN Origin; the relay replaces it with
        # the loopback one so the service's cross-site guard accepts it.
        status, value, _ = gateway.call("POST", "/api/settings", {"x": 1},
                                        headers={"Origin": "http://lan.example:23767"})
        self.assertEqual(status, 200)
        self.assertEqual(value["echo"], "/api/settings")
        self.assertEqual(value["origin"], f"http://127.0.0.1:{self.service.port}")

    # -- the token gate -----------------------------------------------------

    def test_token_required(self):
        gateway = self.gateway()
        status, value, _ = gateway.call("GET", "/api/capabilities", token=None)
        self.assertEqual(status, 401)
        self.assertIn("error", value)
        status, _, _ = gateway.call("GET", "/api/capabilities", token="wrong")
        self.assertEqual(status, 401)
        status, _, _ = gateway.call("GET", "/api/capabilities")
        self.assertEqual(status, 200)

    def test_without_a_token_everyone_may_call(self):
        gateway = self.gateway(token=None)
        status, _, _ = gateway.call("GET", "/api/capabilities", token=None)
        self.assertEqual(status, 200)

    # -- the catalog ----------------------------------------------------------

    def test_catalog_shape(self):
        gateway = self.gateway()
        status, value, _ = gateway.call("GET", "/api/capabilities")
        self.assertEqual(status, 200)
        kinds = value["kinds"]
        self.assertEqual(set(kinds), {"picture", "video", "speech", "sound", "music"})
        self.assertEqual([model["id"] for model in kinds["picture"]["models"]],
                         ["pic-local"])
        self.assertEqual([model["id"] for model in kinds["video"]["models"]],
                         ["vid-local"])
        self.assertIn("cinematic", kinds["picture"]["styles"])
        self.assertEqual(kinds["speech"], [{"id": "voice-a", "name": "Voice A"}])
        self.assertTrue(kinds["music"]["ready"])
        self.assertFalse(kinds["music"]["online"])
        self.assertFalse(value["billed"])
        self.assertFalse(value["online"])
        self.assertEqual(value["queue"], {"queued": 0, "making": 0})

    # -- validation -----------------------------------------------------------

    def test_unknown_kind(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="film", text="x")
        self.assertEqual(status, 400)

    def test_unknown_field(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="x", colour="red")
        self.assertEqual(status, 400)
        self.assertIn("colour", value["error"])

    def test_field_of_another_kind(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="x", seconds=3)
        self.assertEqual(status, 400)

    def test_text_limits(self):
        gateway = self.gateway()
        status, _ = gateway.submit(kind="speech", text="")
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="speech", text="a" * 5001)
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="speech", text="a" * 5000)
        self.assertEqual(status, 202)
        status, _ = gateway.submit(kind="picture", text="a" * 2001)
        self.assertEqual(status, 400)

    def test_numbers(self):
        gateway = self.gateway()
        status, _ = gateway.submit(kind="sound", text="x", seconds=0.1)
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="sound", text="x", seconds=601)
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="speech", text="x", speed=3)
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="speech", text="x", seed=-1)
        self.assertEqual(status, 400)

    def test_style_must_exist(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="picture", text="x", style="nope")
        self.assertEqual(status, 400)
        status, _ = gateway.submit(kind="picture", text="x", style="anime")
        self.assertEqual(status, 202)

    def test_video_frames(self):
        gateway = self.gateway()
        status, value, _ = gateway.call("POST", "/api/capabilities/jobs",
                                        {"kind": "video", "text": "x", "from": "ftp://x"})
        self.assertEqual(status, 400)
        picture = base64.b64encode(b"jpeg-bytes").decode()
        status, value, _ = gateway.call("POST", "/api/capabilities/jobs",
                                        {"kind": "video", "text": "x",
                                         "from": f"data:image/jpeg;base64,{picture}"})
        self.assertEqual(status, 202)

    def test_callback_must_be_a_url(self):
        gateway = self.gateway()
        status, _ = gateway.submit(kind="speech", text="x", callback="ftp://x")
        self.assertEqual(status, 400)

    # -- one job end to end ----------------------------------------------------

    def test_speech_job_end_to_end(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="hello")
        self.assertEqual(status, 202)
        self.assertEqual(value["status"], "queued")
        job_id = value["id"]
        self.assertTrue((self.store / "jobs" / job_id / "job.json").is_file())
        final = gateway.wait(job_id)
        self.assertEqual(final["status"], "done")
        files = final["result"]["files"]
        self.assertEqual(len(files), 1)
        name = files[0]["name"]
        self.assertTrue(name.endswith(".wav"))
        self.assertAlmostEqual(files[0]["seconds"], 2.0, places=1)
        status, raw, headers = gateway.call(
            "GET", f"/api/capabilities/jobs/{job_id}/file?name={name}")
        self.assertEqual(status, 200)
        self.assertTrue(raw.startswith(b"made-bytes-for-"))
        self.assertIn("audio/wav", headers.get("Content-Type", ""))

    def test_file_range(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="x")
        job_id = value["id"]
        gateway.wait(job_id)
        name = gateway.job(job_id)[1]["result"]["files"][0]["name"]
        status, raw, headers = gateway.call(
            "GET", f"/api/capabilities/jobs/{job_id}/file?name={name}",
            headers={"Range": "bytes=2-5"})
        self.assertEqual(status, 206)
        self.assertTrue(headers["Content-Range"].startswith("bytes 2-5/"))
        self.assertEqual(len(raw), 4)

    def test_file_name_must_be_the_jobs_own(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="x")
        job_id = value["id"]
        gateway.wait(job_id)
        status, value, _ = gateway.call(
            "GET", f"/api/capabilities/jobs/{job_id}/file?name=other.wav")
        self.assertEqual(status, 400)

    def test_unknown_job(self):
        gateway = self.gateway()
        status, _ = gateway.job("0" * 32)
        self.assertEqual(status, 404)

    # -- serial running ---------------------------------------------------------

    def test_jobs_run_one_at_a_time(self):
        gateway = self.gateway()
        first = gateway.submit(kind="speech", text="one")[1]["id"]
        second = gateway.submit(kind="speech", text="two")[1]["id"]
        gateway.wait(first)
        gateway.wait(second)
        windows = sorted((begin, end) for begin, end in self.service.windows
                         if end is not None)
        self.assertEqual(len(windows), 2)
        for (_, end), (begin, _) in zip(windows, windows[1:]):
            # Serial running: the next job is only ordered once the previous one
            # has been delivered, so its window begins at or after the last ended.
            self.assertGreaterEqual(begin, end - 0.05,
                                    "two jobs overlapped: the gateway must run serially")

    def test_queue_order_is_fifo(self):
        gateway = self.gateway()
        ids = [gateway.submit(kind="speech", text=str(index))[1]["id"]
               for index in range(3)]
        for job_id in ids:
            gateway.wait(job_id)
        self.assertEqual(self.service.order_texts, ["0", "1", "2"])

    # -- cancellation -----------------------------------------------------------

    def test_cancel_a_queued_job(self):
        gateway = self.gateway()
        self.service.WORK = 1.0  # keep the first job busy while the second waits
        self.addCleanup(setattr, self.service, "WORK", 0.25)
        busy = gateway.submit(kind="speech", text="busy")[1]["id"]
        waiting = gateway.submit(kind="speech", text="waiting")[1]["id"]
        status, value, _ = gateway.call("POST",
                                        f"/api/capabilities/jobs/{waiting}/cancel", {})
        self.assertEqual(status, 200)
        self.assertEqual(value["status"], "cancelled")
        gateway.wait(busy)
        status, value = gateway.job(waiting)
        self.assertEqual(value["status"], "cancelled")

    def test_cancel_a_making_job_is_refused(self):
        gateway = self.gateway()
        self.service.WORK = 1.0
        self.addCleanup(setattr, self.service, "WORK", 0.25)
        busy = gateway.submit(kind="speech", text="busy")[1]["id"]
        deadline = time.time() + 10
        while time.time() < deadline:
            status, value = gateway.job(busy)
            if value["status"] == "making":
                break
            time.sleep(0.05)
        status, value, _ = gateway.call("POST",
                                        f"/api/capabilities/jobs/{busy}/cancel", {})
        self.assertEqual(status, 409)
        gateway.wait(busy, ("done",))

    def test_cancel_a_finished_job_is_refused(self):
        gateway = self.gateway()
        job_id = gateway.submit(kind="speech", text="x")[1]["id"]
        gateway.wait(job_id)
        status, value, _ = gateway.call("POST",
                                        f"/api/capabilities/jobs/{job_id}/cancel", {})
        self.assertEqual(status, 409)

    # -- events --------------------------------------------------------------------

    def test_events_since(self):
        gateway = self.gateway()
        job_id = gateway.submit(kind="speech", text="x")[1]["id"]
        gateway.wait(job_id)
        status, value, _ = gateway.call(
            "GET", f"/api/capabilities/jobs/{job_id}/events?since=0")
        self.assertEqual(status, 200)
        events = value["events"]
        self.assertGreaterEqual(len(events), 3)
        self.assertEqual([event["event"] for event in events[0:1]], ["status"])
        seqs = [event["seq"] for event in events]
        self.assertEqual(seqs, sorted(seqs))
        last = seqs[-1]
        status, value, _ = gateway.call(
            "GET", f"/api/capabilities/jobs/{job_id}/events?since={last}")
        self.assertEqual(value["events"], [])

    # -- webhooks ---------------------------------------------------------------------

    def test_webhook_on_done(self):
        receiver = WebhookReceiver()
        self.addCleanup(receiver.stop)
        gateway = self.gateway()
        status, value = gateway.submit(kind="speech", text="x",
                                       callback=f"http://127.0.0.1:{receiver.port}/hook")
        self.assertEqual(status, 202)
        received = receiver.wait_for(1)
        payload = received[0]
        self.assertEqual(payload["job"], value["id"])
        self.assertEqual(payload["status"], "done")
        self.assertEqual(payload["kind"], "speech")
        self.assertEqual(len(payload["files"]), 1)
        self.assertIn("/api/capabilities/jobs/", payload["files"][0]["url"])

    def test_webhook_on_failure(self):
        receiver = WebhookReceiver()
        self.addCleanup(receiver.stop)
        gateway = self.gateway()
        # The make route answers 500, so the job fails and the webhook reports it.
        self.service.break_make = True
        status, value = gateway.submit(kind="speech", text="x",
                                       callback=f"http://127.0.0.1:{receiver.port}/hook")
        job_id = value["id"]
        final = gateway.wait(job_id, ("failed",))
        self.assertIn("error", final)
        received = receiver.wait_for(1)
        self.assertEqual(received[0]["status"], "failed")

    # -- restart recovery --------------------------------------------------------------

    def test_a_making_job_fails_after_a_restart(self):
        self.service.hang = True
        self.addCleanup(setattr, self.service, "hang", False)
        gateway = self.gateway()
        job_id = gateway.submit(kind="speech", text="x")[1]["id"]
        deadline = time.time() + 10
        while time.time() < deadline:
            status, value = gateway.job(job_id)
            if value["status"] == "making":
                break
            time.sleep(0.05)
        self.assertEqual(value["status"], "making")
        gateway.proc.terminate()
        gateway.proc.wait(timeout=10)
        gateway.proc = None
        again = Gateway(self.service, self.store)
        again.start()
        self.addCleanup(again.stop)
        final = again.wait(job_id, ("failed",))
        self.assertEqual(final["error"], "interrupted by service restart")

    def test_a_queued_job_waits_again_after_a_restart(self):
        self.service.WORK = 1.0
        self.addCleanup(setattr, self.service, "WORK", 0.25)
        gateway = self.gateway()
        first = gateway.submit(kind="speech", text="first")[1]["id"]
        deadline = time.time() + 10
        while time.time() < deadline:
            status, value = gateway.job(first)
            if value["status"] == "making":
                break
            time.sleep(0.05)
        second = gateway.submit(kind="speech", text="second")[1]["id"]
        gateway.proc.terminate()
        gateway.proc.wait(timeout=10)
        gateway.proc = None
        again = Gateway(self.service, self.store)
        again.start()
        self.addCleanup(again.stop)
        # The one that was making failed with the restart; the queued one still runs.
        again.wait(first, ("failed",))
        again.wait(second, ("done",), timeout=60)

    # -- music ---------------------------------------------------------------------------

    def test_music_job(self):
        gateway = self.gateway()
        status, value = gateway.submit(kind="music", text="a song", seconds=10,
                                       lyrics="la la")
        self.assertEqual(status, 202)
        final = gateway.wait(value["id"], timeout=60)
        self.assertEqual(final["status"], "done")
        files = final["result"]["files"]
        self.assertEqual([entry["name"] for entry in files], ["song.flac"])
        status, raw, _ = gateway.call(
            "GET", f"/api/capabilities/jobs/{value['id']}/file?name=song.flac")
        self.assertEqual(raw, b"FAKE-FLAC-BYTES")

    # -- video frames ----------------------------------------------------------------------

    def test_video_with_a_data_picture(self):
        gateway = self.gateway()
        picture = base64.b64encode(b"jpeg-bytes").decode()
        status, value = gateway.submit(kind="video", text="a clip", seconds=5,
                                       **{"from": f"data:image/jpeg;base64,{picture}"})
        self.assertEqual(status, 202)
        final = gateway.wait(value["id"], timeout=60)
        self.assertEqual(final["status"], "done")
        self.assertTrue(final["result"]["files"][0]["name"].endswith(".mp4"))

    # -- the billing gates --------------------------------------------------------------------

    def test_online_models_are_hidden_by_default(self):
        self.service.pictures["models"].append(
            {"id": "vid-online", "name": "Online", "installed": True, "online": True,
             "video": {"seconds": 5, "lengths": [5]}})
        self.addCleanup(self.service.pictures["models"].pop)
        closed = self.gateway()
        status, value, _ = closed.call("GET", "/api/capabilities")
        self.assertEqual(status, 200)
        self.assertFalse(value["online"])
        self.assertNotIn("vid-online",
                         [model["id"] for model in value["kinds"]["video"]["models"]])
        opened = self.gateway(online=True)
        status, value, _ = opened.call("GET", "/api/capabilities")
        self.assertEqual(status, 200)
        self.assertTrue(value["online"])
        self.assertIn("vid-online",
                      [model["id"] for model in value["kinds"]["video"]["models"]])

    def test_an_online_model_is_refused_when_closed(self):
        self.service.pictures["models"].append(
            {"id": "vid-online", "name": "Online", "installed": True, "online": True,
             "video": {"seconds": 5, "lengths": [5]}})
        self.addCleanup(self.service.pictures["models"].pop)
        gateway = self.gateway()
        status, value = gateway.submit(kind="video", text="x", model="vid-online")
        self.assertEqual(status, 400)
        self.assertIn("local", value["error"].lower())
        status, value = gateway.submit(kind="speech", text="x", paid=True)
        self.assertEqual(status, 400)
        self.assertIn("local", value["error"].lower())

    def test_online_video_needs_paid(self):
        self.service.pictures["models"].append(
            {"id": "vid-online", "name": "Online", "installed": True, "online": True,
             "video": {"seconds": 5, "lengths": [5]}})
        self.addCleanup(self.service.pictures["models"].pop)
        gateway = self.gateway(online=True)
        status, value = gateway.submit(kind="video", text="x")
        self.assertEqual(status, 400)
        self.assertIn("billed", value["error"].lower())
        status, _ = gateway.submit(kind="video", text="x", paid=True)
        self.assertEqual(status, 202)

    def test_online_music_needs_paid(self):
        self.service.makers["music"]["online"] = True
        self.addCleanup(self.service.makers["music"].update, {"online": False})
        gateway = self.gateway(online=True)
        status, value = gateway.submit(kind="music", text="x")
        self.assertEqual(status, 400)
        self.assertIn("paid", value["error"].lower())
        status, _ = gateway.submit(kind="music", text="x", paid=True)
        self.assertEqual(status, 202)

    def test_online_music_is_refused_when_closed(self):
        self.service.makers["music"]["online"] = True
        self.addCleanup(self.service.makers["music"].update, {"online": False})
        gateway = self.gateway()
        status, value = gateway.submit(kind="music", text="x")
        self.assertEqual(status, 400)
        self.assertIn("paid", value["error"].lower())


if __name__ == "__main__":
    unittest.main()