"""Opt-in Mac model acceptance; writes evidence and reaps only its own service.

ACEMUSIC_PYTHON=/path/to/inference/python python src/tests/cli/real_service.py
"""

import json
import os
from pathlib import Path
import signal
import subprocess
import time
import urllib.request

REPO = Path(__file__).resolve().parents[3]
OUT = Path(os.environ.get("ACEMUSIC_TEST_OUT", REPO / "outputs/rust-production-validation/real-service"))
OUT.mkdir(parents=True, exist_ok=True)
BINARY = Path(os.environ.get("ACEMUSIC_TEST_BINARY", REPO / "target/debug/acemusic"))
PORT = int(os.environ.get("ACEMUSIC_TEST_PORT", "8778"))
HOST = f"http://127.0.0.1:{PORT}"
ENV = dict(
    os.environ,
    ACEMUSIC_HOST=HOST,
    XDG_CONFIG_HOME=str(OUT / "config"),
    HF_HUB_OFFLINE="1",
    NO_PROXY="127.0.0.1,localhost",
    no_proxy="127.0.0.1,localhost",
)
results = []


def http(path, data=None):
    request = urllib.request.Request(
        HOST + path,
        data=None if data is None else json.dumps(data).encode(),
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=120) as response:
        return json.load(response)


def wait(predicate, seconds=180):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if predicate():
                return
        except OSError:
            pass
        time.sleep(0.1)
    raise AssertionError("Timed out; see service.log")


def call(label, args, expected=0):
    started = time.monotonic()
    process = subprocess.run([str(BINARY), *map(str, args)], env=ENV, capture_output=True, timeout=180)
    record = dict(
        label=label,
        seconds=round(time.monotonic() - started, 3),
        exit=process.returncode,
    )
    results.append(record)
    (OUT / f"{len(results):02}-stdout.txt").write_bytes(process.stdout)
    (OUT / f"{len(results):02}-stderr.txt").write_bytes(process.stderr)
    (OUT / "results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2))
    print(label, record, flush=True)
    assert process.returncode == expected, process.stderr.decode()
    return json.loads(process.stdout) if "--json" in args and process.stdout else process.stdout


log = (OUT / "service.log").open("wb")
service = subprocess.Popen(
    [
        str(BINARY),
        "serve",
        "--out",
        str(OUT / "service"),
        "--models",
        str(REPO / "models"),
        "--port",
        str(PORT),
    ],
    env=ENV,
    stdout=log,
    stderr=log,
)
try:
    start = time.monotonic()
    wait(lambda: http("/api/info")["readiness"] in ("ready", "failed"))
    info = http("/api/info")
    assert info["readiness"] == "ready", info
    print("Native service warmup", round(time.monotonic() - start, 2), "s", flush=True)
    assert not (OUT / "service/service.sqlite3").exists()
    first = call(
        "Native service real generation",
        [
            "run",
            "Warm acoustic folk, fingerpicked guitar, gentle female vocal",
            "--lyrics",
            "[Verse]\nMorning light across the sea\nA quiet song comes back to me",
            "--duration",
            "20",
            "--abc",
            "--seed",
            "1129",
            "-o",
            OUT / "first.flac",
            "--json",
        ],
    )
    key = first["id"]
    detail = call("Details and score", ["show", key, "--json"])
    assert detail["id"] == key and detail["status"] == "complete"
    options = http(f"/api/sessions/{key}")["options"]
    assert (options["sampler"], options["steps"]) == ("midpoint", 16)
    call("MP3 export", ["export", key, "-o", OUT / "song.mp3", "--json"])
    call("WAV export", ["export", key, "-o", OUT / "song.wav", "--json"])
    retake = call(
        "Audio retake",
        [
            "retake",
            key,
            "--at",
            "5",
            "--seed",
            "1130",
            "-o",
            OUT / "retake.flac",
            "--json",
        ],
    )
    upload = call("Upload and tags", ["upload", OUT / "first.flac", "--json"])
    http(
        f"/api/sessions/{upload['id']}/song",
        {"caption": "Acoustic folk", "lyrics": "Morning light"},
    )
    with urllib.request.urlopen(HOST + f"/api/sessions/{key}/cover") as response:
        (OUT / "cover.png").write_bytes(response.read())
    print("Cover rendering OK", flush=True)
    batch = http(
        "/api/sessions",
        dict(
            caption="Instrumental jazz piano",
            duration=90,
            seed=1131,
            batch=2,
            concurrency=2,
        ),
    )
    ids = batch["batch"]
    wait(lambda: len(http("/api/info")["running"]) == 2)
    # A long plan or a busy machine can put the first packet past page one.
    cursor = 0

    def heard_audio():
        global cursor
        events = http(f"/api/sessions/{ids[0]}/events?since={cursor}")["events"]
        if events:
            cursor = events[-1]["seq"]
        return any(e["event"] == "audio" for e in events)

    wait(heard_audio)
    paused = call("Pause one of two concurrent songs", ["pause", ids[0], "--json"])
    assert paused["status"] == "paused"
    assert http(f"/api/sessions/{ids[1]}")["status"] == "running"
    wait(lambda: http(f"/api/sessions/{ids[1]}")["status"] == "complete")
    resumed = call("Resume checkpoint", ["resume", ids[0], "-o", OUT / "resumed.flac", "--json"])
    assert resumed["seconds"] > 30
    import numpy as np
    import soundfile as sf

    integrity = []
    for name in ["first.flac", "song.mp3", "song.wav", "retake.flac", "resumed.flac"]:
        audio, rate = sf.read(OUT / name, always_2d=True)
        assert rate == 48000 and audio.shape[1] == 2 and np.isfinite(audio).all()
        assert np.sqrt(np.mean(audio**2)) > 1e-5
        integrity.append(dict(file=name, seconds=len(audio) / rate, rate=rate, channels=2, finite=True))
    events = http(f"/api/sessions/{retake['id']}/events")["events"]
    fork = next(e for e in events if e["event"] == "fork")
    prefix = fork["cut_frame"] * 1920 * 2
    original = np.fromfile(OUT / "service/versions" / key / "audio.f32", dtype="<f4")
    revised = np.fromfile(OUT / "service/versions" / retake["id"] / "audio.f32", dtype="<f4")
    assert np.array_equal(original[:prefix], revised[:prefix])
    (OUT / "integrity.json").write_text(
        json.dumps(
            dict(
                audio=integrity,
                retake_retained_seconds=fork["seconds"],
                prefix_exact=True,
            ),
            indent=2,
        )
    )
    assert not http("/api/info")["busy"]
    print(
        "All real generation, concurrency, pause/resume and audio checks passed.",
        flush=True,
    )
finally:
    if service.poll() is None:
        service.send_signal(signal.SIGTERM)
        try:
            service.wait(timeout=45)
        except subprocess.TimeoutExpired:
            service.kill()
            service.wait()
    log.close()
    print("Owned service exited:", service.returncode, flush=True)
