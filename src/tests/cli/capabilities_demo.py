#!/usr/bin/env python3
"""Opt-in acceptance for the Capability Gateway, with the real models behind it.

The gateway itself is started here; the `acemusic` service it talks to must already
be running (the page, or `acemusic serve`). Nothing is reaped that this script did
not start. Evidence lands in `outputs/capabilities-demo/`.

    python src/tests/cli/capabilities_demo.py                 # speech, cancel, webhook
    python src/tests/cli/capabilities_demo.py --music         # ... plus one song
    python src/tests/cli/capabilities_demo.py --upstream 127.0.0.1:23765

Every check prints its result; the script exits non-zero on the first failure.
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "capability-serve.py"
OUT = Path(os.environ.get("ACEMUSIC_TEST_OUT", REPO / "outputs/capabilities-demo"))
TOKEN = "capabilities-demo-token"
GATEWAY_PORT = int(os.environ.get("ACEMUSIC_CAP_PORT", "23766"))

checks = []


def check(label, ok, detail=""):
    checks.append({"label": label, "ok": bool(ok), "detail": detail})
    print(("PASS " if ok else "FAIL ") + label + (f"  {detail}" if detail else ""),
          flush=True)
    if not ok:
        raise SystemExit(1)


class Client:
    def __init__(self, port):
        self.base = f"http://127.0.0.1:{port}"

    def call(self, method, path, body=None):
        data = json.dumps(body).encode() if body is not None else None
        request = urllib.request.Request(self.base + path, data=data, method=method)
        request.add_header("Authorization", f"Bearer {TOKEN}")
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with urllib.request.urlopen(request, timeout=60) as reply:
                return reply.status, json.loads(reply.read() or b"{}")
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read() or b"{}")

    def submit(self, **request):
        return self.call("POST", "/api/capabilities/jobs", request)

    def job(self, job_id):
        return self.call("GET", f"/api/capabilities/jobs/{job_id}")

    def events(self, job_id, since=0):
        return self.call("GET", f"/api/capabilities/jobs/{job_id}/events?since={since}")

    def cancel(self, job_id):
        return self.call("POST", f"/api/capabilities/jobs/{job_id}/cancel", {})

    def wait(self, job_id, statuses, seconds=900):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            status, value = self.job(job_id)
            if status == 200 and value.get("status") in statuses:
                return value
            time.sleep(1.0)
        raise SystemExit(f"job {job_id} never reached {statuses}")

    def file(self, job_id, name, part=None):
        request = urllib.request.Request(
            self.base + f"/api/capabilities/jobs/{job_id}/file?name={name}")
        request.add_header("Authorization", f"Bearer {TOKEN}")
        if part:
            request.add_header("Range", part)
        with urllib.request.urlopen(request, timeout=120) as reply:
            return reply.status, reply.read(), dict(reply.headers)


class Receiver:
    """A webhook endpoint of its own, so delivery is seen, not assumed."""

    def __init__(self):
        self.received = []
        self.lock = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                pass

            def do_POST(self):
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length)
                with outer.lock:
                    outer.received.append(json.loads(body))
                self.send_response(200)
                self.send_header("Content-Length", "2")
                self.end_headers()
                self.wfile.write(b"ok")

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def wait_for(self, count=1, seconds=60):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            with self.lock:
                if len(self.received) >= count:
                    return list(self.received)
            time.sleep(0.2)
        raise SystemExit("the webhook never arrived")


def announced_service():
    home = os.environ.get("XDG_CONFIG_HOME") or os.path.join(
        os.environ.get("HOME") or os.environ.get("USERPROFILE") or ".", ".config")
    try:
        with open(Path(home) / "acemusic" / "service.json", encoding="utf-8") as handle:
            return json.load(handle).get("url")
    except (OSError, json.JSONDecodeError, AttributeError):
        return None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--upstream", default=None,
                        help="the running acemusic service, host:port or http:// URL")
    parser.add_argument("--music", action="store_true",
                        help="also make one song (slow)")
    args = parser.parse_args()

    upstream = args.upstream or announced_service()
    if not upstream:
        raise SystemExit("No running acemusic service found; start one or pass --upstream")
    if not upstream.startswith(("http://", "https://")):
        upstream = "http://" + upstream

    OUT.mkdir(parents=True, exist_ok=True)
    store = tempfile.mkdtemp(prefix="capabilities-demo-", dir=OUT)
    env = dict(os.environ, ACEMUSIC_CAP_TOKEN=TOKEN)
    gateway = subprocess.Popen(
        [sys.executable, str(SCRIPT), "--listen", f"127.0.0.1:{GATEWAY_PORT}",
         "--upstream", upstream, "--store", store],
        env=env, stdout=(OUT / "gateway.log").open("wb"),
        stderr=subprocess.STDOUT)
    client = Client(GATEWAY_PORT)
    try:
        # -- the catalog ------------------------------------------------------
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            try:
                status, catalog = client.call("GET", "/api/capabilities")
                if status == 200:
                    break
            except OSError:
                pass
            time.sleep(0.2)
        check("catalog answers", status == 200)
        check("catalog lists the five kinds",
              set(catalog["kinds"]) == {"picture", "video", "speech", "sound", "music"})
        (OUT / "catalog.json").write_text(json.dumps(catalog, indent=2))

        # -- the token gate ----------------------------------------------------
        request = urllib.request.Request(client.base + "/api/capabilities")
        try:
            with urllib.request.urlopen(request, timeout=10) as reply:
                check("without a token the port refuses", False, f"got {reply.status}")
        except urllib.error.HTTPError as error:
            check("without a token the port refuses", error.code == 401)

        # -- one speech job, end to end -----------------------------------------
        receiver = Receiver()
        status, job = client.submit(kind="speech", text="The gateway is running.",
                                    callback=f"http://127.0.0.1:{receiver.port}/hook")
        check("speech accepted", status == 202 and job["status"] == "queued")
        job_id = job["id"]
        status, events = client.events(job_id)
        check("events begin at queued",
              status == 200 and events["events"][0]["event"] == "status"
              and events["events"][0]["status"] == "queued")
        final = client.wait(job_id, ("done", "failed"))
        check("speech done", final["status"] == "done", final.get("error") or "")
        name = final["result"]["files"][0]["name"]
        status, raw, headers = client.file(job_id, name)
        check("the file is fetched", status == 200 and len(raw) > 1000,
              f"{len(raw)} bytes of {name}")
        (OUT / name).write_bytes(raw)
        status, raw, headers = client.file(job_id, name, part="bytes=0-1023")
        check("Range works", status == 206 and len(raw) == 1024)
        received = receiver.wait_for(1)
        check("webhook delivered",
              received[0]["job"] == job_id and received[0]["status"] == "done")

        # -- serial running and cancellation -------------------------------------
        status, first = client.submit(kind="speech", text="First of two.")
        status, second = client.submit(kind="speech", text="Second of two.")
        time.sleep(0.5)  # the dispatcher takes the first; the second waits
        status, value = client.cancel(second["id"])
        if status == 200:
            check("a queued job is cancelled", value["status"] == "cancelled")
            check("cancel twice is refused", client.cancel(second["id"])[0] == 409)
        else:
            # The first was so quick that the second was already being made.
            check("cancel of a making job is refused", status == 409)
            client.wait(second["id"], ("done", "failed"))
            check("cancel of a finished job is refused",
                  client.cancel(second["id"])[0] == 409)
        client.wait(first["id"], ("done", "failed"))

        # -- validation ------------------------------------------------------------
        status, value = client.submit(kind="film", text="x")
        check("an unknown kind is refused", status == 400)
        status, value = client.submit(kind="speech", text="x", seconds=9)
        check("a field of another kind is refused", status == 400)
        status, value = client.submit(kind="speech", text="")
        check("empty text is refused", status == 400)

        # -- one song, when asked for ------------------------------------------------
        if args.music:
            status, song = client.submit(kind="music", text="A short demo song.",
                                         seconds=30)
            check("music accepted", status == 202)
            final = client.wait(song["id"], ("done", "failed"), seconds=3600)
            check("music done", final["status"] == "done", final.get("error") or "")
            status, raw, _ = client.file(song["id"], "song.flac")
            check("the song is fetched", status == 200 and len(raw) > 10000,
                  f"{len(raw)} bytes")
            (OUT / "song.flac").write_bytes(raw)

        check("all checks passed", True, f"{len(checks)} checks")
        (OUT / "results.json").write_text(json.dumps(checks, indent=2))
    finally:
        gateway.terminate()
        gateway.wait(timeout=10)
    return 0


if __name__ == "__main__":
    sys.exit(main())