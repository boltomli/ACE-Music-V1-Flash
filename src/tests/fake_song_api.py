"""A stand-in for the ACE Music API: tasks, playback stream and downloads, on this computer alone."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
import json
import re
from threading import Thread
from time import monotonic, sleep

import numpy as np
import soundfile

KEY = "ace-test-key"


def recording(seconds, kind):
    time = np.arange(int(48000 * seconds)) / 48000
    tone = 0.3 * np.stack([np.sin(2 * np.pi * 220 * time), np.sin(2 * np.pi * 330 * time)], 1)
    data = BytesIO()
    soundfile.write(data, tone.astype("f4"), 48000, format=kind)
    return data.getvalue()


class SongApi:
    """``refusals`` are answered first, one a request; ``working`` is how long a song takes."""

    def __init__(self, seconds=12, working=0.0, queued=0.0, refusals=(), failures=(), port=0):
        self.seconds, self.working, self.queued = seconds, working, queued
        self.refusals, self.failures = list(refusals), list(failures)
        self.tasks, self.keys, self.requests, self.reachable = {}, {}, [], True
        self.mp3, self.flac = recording(seconds, "MP3"), recording(seconds, "FLAC")
        api = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *_):
                pass

            def reply(self, status, value, kind="application/json"):
                data = value if isinstance(value, bytes) else json.dumps(value).encode()
                self.send_response(status)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def refuse(self, status, message, **more):
                self.reply(status, {"error": {"type": "x", "message": message, "retryable": status >= 429, **more}})

            def allowed(self):
                if not api.reachable:
                    self.close_connection = True
                    self.connection.close()
                    return False
                if self.headers["Authorization"] != f"Bearer {KEY}":
                    self.refuse(401, f"Invalid API key {self.headers['Authorization']}")
                    return False
                if api.refusals:
                    status, message, more = api.refusals.pop(0)
                    self.refuse(status, message, **more)
                    return False
                return True

            def do_POST(self):
                body = self.rfile.read(int(self.headers["Content-Length"]))
                api.requests.append((self.headers["Idempotency-Key"], json.loads(body)))
                if not self.allowed():
                    return
                key = self.headers["Idempotency-Key"]
                # The real service fails a score without its two voices. Nothing is charged.
                score = json.loads(body)["params"].get("abc")
                if score and not re.search(r"^V: Vocal\nV: Ins\nK:.*\n(% .*\n)?V: ", score.replace(' clef=treble name="Vocal Melody" snm="Vocal"', "").replace(' clef=treble name="Ins Melody" snm="Inst."', ""), re.M):
                    return self.refuse(400, "abc: bars come before any voice")
                if key not in api.keys:
                    api.keys[key] = f"t_{len(api.keys) + 1}"
                    api.tasks[api.keys[key]] = (monotonic(), json.loads(body)["params"], api.failures and api.failures.pop(0))
                self.reply(202, {"task_id": api.keys[key], "status": "queued"})

            def do_GET(self):
                if self.path.startswith("/v1/dl/"):
                    return self.reply(200, api.flac, "audio/flac")
                if self.path.startswith("/stream/"):
                    return self.stream()
                if not self.allowed():
                    return
                if self.path.startswith("/v1/tasks?"):
                    return self.reply(200, {"tasks": []})
                name = self.path.rsplit("/", 1)[1]
                if name not in api.tasks:
                    return self.refuse(404, "Task not found")
                begun, params, failure = api.tasks[name]
                age = monotonic() - begun
                state = {"task_id": name, "status": "queued", "result": None, "error": None}
                if age >= api.queued:
                    state["status"] = "running"
                    if params.get("stream"):
                        state |= {"status": "streaming", "result": {"songs": [{"stream_url": f"{api.url}/stream/{name}"}]}}
                # A failure comes in the middle of the work.
                if age >= api.queued + api.working * (0.5 if failure else 1):
                    if failure:
                        state |= {"status": "failed", "result": None, "error": failure}
                    else:
                        song = {"audio_url": f"{api.url}/v1/dl/mp3", "wav_url": None,
                                "flac_url": f"{api.url}/v1/dl/flac", "duration_sec": api.seconds}
                        state |= {"status": "succeeded", "result": {"songs": [song], "warnings": []}}
                self.reply(200, state)

            def stream(self):
                self.send_response(200)
                self.send_header("Content-Type", "audio/mpeg")
                self.end_headers()
                pieces = 20
                size = len(api.mp3) // pieces + 1
                try:
                    for start in range(0, len(api.mp3), size):
                        self.wfile.write(api.mp3[start : start + size])
                        self.wfile.flush()
                        sleep(api.working / pieces * 0.8)
                except OSError:
                    pass

        self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        self.server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


if __name__ == "__main__":
    import sys

    api = SongApi(seconds=60, working=25, queued=6, port=int(sys.argv[1]))
    print(api.url, flush=True)
    while True:
        sleep(3600)
