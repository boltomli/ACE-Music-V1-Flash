"""Deterministic protocol peer for native service tests; never imports model libraries."""

import json
import os
from pathlib import Path
import sys
import threading
import time

out = Path(sys.argv[sys.argv.index("--out") + 1])
root = out / "versions"
(out / "engine.pid").write_text(str(os.getpid()))
(out / "engine-args.json").write_text(json.dumps(sys.argv[1:]))
with (out / "engine-starts.jsonl").open("a") as launches:
    launches.write(json.dumps({"pid": os.getpid(), "loop_depth": os.environ.get("ACEMUSIC_LOOP_DEPTH")}) + "\n")
info = dict(
    loop_depth=int(os.environ.get("ACEMUSIC_LOOP_DEPTH", "2")),
    readiness="warming" if os.environ.get("FAKE_WARMUP_GATE") else "ready",
    max_batch=2,
    flash_precision=(sys.argv[sys.argv.index("--bits") + 1] if "--bits" in sys.argv else "4") + "-bit",
    can_initialize=True,
    mode="live",
    sampling_defaults={},
    warmup_seconds=0,
)
if os.environ.get("ACEMUSIC_DEFER_MODELS") == "1":
    info["readiness"] = "cold"
if os.environ.get("FAKE_MODEL"):
    info["model"] = os.environ["FAKE_MODEL"]
# Model-switch tests opt in by preparing a fake YuE2 checkpoint.
if "--yue2" in sys.argv and (out.parent / "fail-yue2").exists():
    info["readiness"] = "failed"
if "--lora" in sys.argv:
    path = Path(sys.argv[sys.argv.index("--lora") + 1])
    if path.stem == "broken":
        info.update(readiness="failed", lora_error="Incompatible test adapter")
    else:
        info["lora"] = dict(name=path.stem, scale=float(sys.argv[sys.argv.index("--lora-scale") + 1]), sha256="abc")
if "--dit-lora" in sys.argv:
    path = Path(sys.argv[sys.argv.index("--dit-lora") + 1])
    scale = float(sys.argv[sys.argv.index("--dit-lora-scale") + 1])
    info["dit_lora"] = dict(name=path.stem, scale=scale, sha256="def")
# Failures of the next starts, one for each: {"cause": …} is told, {"dies": …} is only in the log.
failures = out.parent / "warmup-failures.json"
if failures.exists() and (left := json.loads(failures.read_text())):
    failing = left.pop(0)
    failures.write_text(json.dumps(left))
    info["readiness"] = "warming"
else:
    failing = None
lock = threading.Lock()
active = {}
threads = []
# Studio tasks by the ID the service gave them, which is what a cancel names.
track_stops = {}


def send(value):
    with lock:
        print(json.dumps(dict(version=1, **value)), flush=True)


def run(spec):
    sequence = 0

    def fact(kind, **values):
        nonlocal sequence
        sequence += 1
        send(
            dict(
                kind=kind,
                job=spec["id"],
                attempt=spec["attempt"],
                sequence=sequence,
                **values,
            )
        )

    fact("started")
    if spec["options"]["caption"] == "crash":
        os._exit(9)
    if spec["options"]["caption"] == "progress":
        fact("progress", data=dict(event="generation_progress", stage="first_window", current=128, total=384))
    if spec["options"]["caption"] == "lost":
        checkpoint = f"compute-{spec['attempt']}.npz"
        (root / spec["id"] / checkpoint).write_text("fake checkpoint")
        fact("checkpoint", file=checkpoint, samples=0)
        fact("progress", data=dict(event="error", message="The connection was lost"))
        time.sleep(1)
        fact("finished", outcome="paused")
        return
    event = active[spec["id"]]
    event.wait(spec["options"].get("duration", 0.3))
    checkpoint = f"compute-{spec['attempt']}.npz"
    (root / spec["id"] / checkpoint).write_text("fake checkpoint")
    samples = 4800 if spec["options"]["caption"] == "audible" else 0
    if samples:
        fact("progress", data=dict(event="audio", start=0, end=samples))
    fact("checkpoint", file=checkpoint, samples=samples)
    fact("finished", outcome="paused" if event.is_set() else "complete")


def group(specs):
    workers = [threading.Thread(target=run, args=(spec,)) for spec in specs]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    active.clear()
    send(dict(kind="idle"))


def finish_warmup():
    gate = Path(os.environ["FAKE_WARMUP_GATE"])
    while not gate.exists():
        time.sleep(0.02)
    if os.environ.get("FAKE_STARTUP_PROGRESS"):
        for name, seconds in [("Language model", 1.25), ("DSpark drafter", 0.75), ("DiT", 2.5), ("Audio decoder", 0.5)]:
            send(
                dict(
                    kind="model_load",
                    data=dict(name=name, backend="fixture", path="/fixture/" + name, status="loaded", seconds=seconds),
                )
            )
        send(
            dict(
                kind="hardware",
                data=dict(
                    device="Fixture Mac",
                    platform="macOS · arm64",
                    gpus=[
                        dict(
                            name="Fixture GPU",
                            memory_kind="Unified memory",
                            total_bytes=48 * 2**30,
                            available_bytes=20 * 2**30,
                            available_estimate=True,
                        )
                    ],
                ),
            )
        )
        for component, seconds in [("lm", 4.2), ("dit", 2.3), ("decoder", 1.1)]:
            send(dict(kind="model_warmup", data=dict(component=component, status="warmed", seconds=seconds)))
    info["readiness"] = "failed" if os.environ.get("FAKE_WARMUP_FAIL") else "ready"
    send(dict(kind="capabilities", data=info))


def track_work(message):
    """The stems of a song, or what a model makes of one of them: files with nothing to hear in them."""
    op, data = message["op"], message["data"]
    folder = root / data["id"]
    stopped = track_stops[data["job"]].wait(float(os.environ.get("FAKE_TRACK_SECONDS", 0)))
    sound = {"peak": 0.5, "rms": 0.1}
    kind = data["recipe"]["kind"]
    if stopped or os.environ.get("FAKE_TRACK_FAIL") == kind:
        send(dict(request=message["request"], error="The model ran out of memory"))
        return
    if op == "separate":
        names = ("vocals", "drums", "bass", "other")
        (folder / data["folder"]).mkdir()
        for name in names:
            (folder / data["folder"] / f"{name}.opus").write_bytes(name.encode())
        stems = [{"name": name, **sound} for name in names]
        result = {"stems": stems, "scale": 1, "gain": 1, "sections": [], "seconds": 0.1, "duration": 0.1}
    elif kind in ("midi", "asr"):
        place = folder / {"midi": "notes", "asr": "lyrics"}[kind]
        place.mkdir(exist_ok=True)
        part = {"name": "Voice", "notes": [{"start": 0, "end": 1, "pitch": 60}]}
        lines = [{"start": 0.5, "end": 2, "text": "Hello"}, {"start": 65.25, "end": 67, "text": "again"}]
        words = [{"word": "Hello", "start": 0.5, "end": 2}, {"word": "again", "start": 65.25, "end": 67}]
        heard = {"language": "English", "model": data["model"], "lines": lines, "words": words}
        written = {"parts": [part]} if kind == "midi" else heard
        (place / f"{data['track']}.json").write_text(json.dumps(written))
        if kind == "midi":
            (place / f"{data['track']}.mid").write_bytes(b"MThd")
        result = {"seconds": 0.1}
    else:
        (folder / "stems" / f"{data['output']}.opus").write_text(json.dumps(data))
        result = {"name": data["output"], **sound, "seconds": 0.1}
    send(dict(request=message["request"], result=result))


def wake():
    """The models are loaded only now that somebody needs them."""
    time.sleep(0.5)
    cause = os.environ.get("FAKE_WAKE_FAIL")
    info.update(readiness="failed", cause=cause) if cause else info.update(readiness="ready")
    send(dict(kind="capabilities", data=info))


def fail_warmup():
    time.sleep(0.2)
    if "dies" in failing:
        print(failing["dies"], file=sys.stderr, flush=True)
        os.abort()
    info.update(readiness="failed", cause=failing["cause"])
    send(dict(kind="capabilities", data=info))


send(dict(kind="capabilities", data=info))
if failing:
    threading.Thread(target=fail_warmup, daemon=True).start()
elif os.environ.get("FAKE_WARMUP_GATE"):
    threading.Thread(target=finish_warmup, daemon=True).start()
for line in sys.stdin:
    message = json.loads(line)
    op, data = message["op"], message.get("data", {})
    try:
        if op == "shutdown":
            for event in list(active.values()):
                event.set()
            for thread in threads:
                thread.join()
            break
        if op == "hello":
            result = dict(protocol=1, info=info)
        elif op == "cover_check":
            # Status queries inspect this optional dependency without loading it.
            ready = (out / "sheetsage2").exists()
            result = {"ready": ready, "folder": data["folder"] if ready else None, "python": None}
        elif op == "import":
            result = {"records": [], "next": None}
        elif op == "validate":
            # Simulate a restart with no saved computation for the requested song.
            result = {"missing": data["id"] == os.environ.get("FAKE_MISSING_SESSION")}
        elif op in ("normalize", "normalize_next"):
            seed_context = data
            if op == "normalize_next":
                data = data["input"]
            if not data.get("caption"):
                raise ValueError("caption is required")
            result = dict(
                options=dict(data, seed=data.get("seed", 1), flash_precision="4-bit", loop_depth=info["loop_depth"]),
                schema=1,
                batch_count=int(data.get("batch") or 1),
                group_key=str(data.get("concurrency", 1)),
                capacity=min(data.get("concurrency", 1), 2),
            )
            for slot in ("lora", "dit_lora"):
                if slot in info:
                    result["options"][slot] = info[slot]
            if op == "normalize_next" and result["options"]["seed"] == seed_context["first_seed"]:
                result["options"]["seed"] += seed_context["index"]
        elif op == "upload":
            result = {
                "options": {"caption": "", "lyrics": "", "upload": data["name"]},
                "samples": 96000,
                "title": "Song",
            }
        elif op == "encode":
            result = {"checkpoint": f"compute-{data['attempt']}.npz", "frames": 50, "seconds": 1.0}
            (root / data["id"] / result["checkpoint"]).write_text("fake checkpoint")
        elif op == "retake":
            # An encoded upload arrives with its checkpoint, whatever depth it was made at.
            assert data["source"]["checkpoint"]
            result = {
                "options": {"caption": "Described", "seed": data["seed"], "duration": 0.1},
                "checkpoint": f"compute-{data['attempt']}.npz",
                "samples": 0,
            }
        elif op == "start":
            assert not active
            for spec in data["jobs"]:
                active[spec["id"]] = threading.Event()
            thread = threading.Thread(target=group, args=(data["jobs"],))
            threads.append(thread)
            thread.start()
            result = {"accepted": True}
        elif op == "export":
            (root / data["id"] / data["file"]).write_bytes(f"{data['format']} of {data['samples']}".encode())
            result = {}
        elif op == "convert":
            Path(data["file"]).write_bytes(f"{data['format']} of ".encode() + Path(data["source"]).read_bytes())
            result = {}
        elif op == "initialize":
            bits = data["weight_bits"]
            info["flash_precision"] = "BF16" if bits == 16 else f"{bits}-bit"
            result = info
        elif op == "cancel":
            if data["id"] in active:
                active[data["id"]].set()
            result = {"accepted": True}
        elif op in ("separate", "track_task"):
            track_stops.setdefault(data["job"], threading.Event())
            threading.Thread(target=track_work, args=(message,), daemon=True).start()
            continue
        elif op == "separate_cancel":
            track_stops.setdefault(data["job"], threading.Event()).set()
            result = {"cancelled": True}
        elif op == "wake":
            info["readiness"] = "warming"
            send(dict(kind="capabilities", data=info))
            threading.Thread(target=wake, daemon=True).start()
            result = {}
        elif op == "mixdown":
            (root / data["target"] / "audio.f32").write_bytes(bytes(80))
            result = {"samples": 10, "peak": 0}
        elif op == "make_reference":
            (root / data["id"] / f"reference-{data['kind']}.npz").touch()
            start = data.get("start", 31.2)
            result = {"start": start, "end": start + 18, "seconds": 0.1}
        elif op == "write_words":
            assert info["model"] == "ace-step-1.5"
            result = {"caption": f"About {data['idea']}, {data['language']}.", "lyrics": "[Verse]\nWritten"}
        elif op == "write_words_cancel":
            result = {}
        elif op == "score":
            time.sleep(1)
            result = {"abc": "X:1", "notes": [], "transcribe_seconds": 1}
        else:
            raise ValueError(f"Unsupported fake operation {op}")
        send(dict(request=message["request"], result=result))
    except Exception as error:
        send(dict(request=message["request"], error=str(error)))
