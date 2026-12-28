"""Draw one picture or clip with every model of the catalog, and keep the record of what was checked.

A model is offered only with a picture somebody looked at: checks.json holds, for each one,
the engine release and a digest of the files and settings that drew it. Changing any of them
makes the record stale, and a test fails until the model is drawn and accepted again.

    # on a Linux or macOS computer with a GPU; weights are fetched, used and removed again
    python src/tools/sdcpp/check_models.py draw WORK --engine /path/to/sd-cli [MODEL ...]
    # look at WORK/out/*.jpg and *.webm, then record the good ones
    python src/tools/sdcpp/check_models.py accept WORK --device "NVIDIA H100, Vulkan" [MODEL ...]
    python src/tools/sdcpp/check_models.py status

`draw` without names takes every model whose record is missing or stale. It needs only
Python and curl, so this file, pictures.json and checks.json can be copied to the computer.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import time

HERE = Path(__file__).resolve().parent
CHECKS = HERE / "checks.json"
PROMPT = ("Oil painting on canvas, thick visible brushstrokes, deep layered colour. A red umbrella on a rainy "
          "night street, warm shop windows reflected in the wet pavement. One clear subject, strong "
          "composition, plenty of depth, the picture fills the whole frame.")
CLIP_PROMPT = ("Analogue film still with soft grain. A red umbrella on a rainy night street, warm shop windows reflected "
               "in the wet pavement. One continuous shot. The camera pushes in slowly; the light, the air and "
               "everything loose in the scene keep moving naturally.")


def catalog():
    beside = HERE / "pictures.json"
    path = beside if beside.exists() else HERE.parents[1] / "crates/acemusic/assets/pictures.json"
    return json.loads(path.read_text(encoding="utf-8"))


def digest(book, model):
    """What a picture depends on besides the engine: the files by content, and the settings."""
    entry = book["models"][model]
    known = {"files": {part: book["files"][name]["sha256"] for part, name in entry["files"].items()},
             "settings": book["families"][entry["family"]]["settings"]}
    return hashlib.sha256(json.dumps(known, sort_keys=True).encode()).hexdigest()[:16]


def stale(book, checks):
    return [model for model in book["models"]
            if (checks.get(model, {}).get("engine"), checks.get(model, {}).get("digest"))
            != (book["pin"], digest(book, model))]


def output(book, model):
    video = "clip" in book["families"][book["models"][model]["family"]]["settings"]
    return f"{model}.{'webm' if video else 'jpg'}"


def arguments(book, model, weights):
    entry = book["models"][model]
    settings = book["families"][entry["family"]]["settings"]
    side = settings.get("side", 1024)
    values = {part: weights / name for part, name in entry["files"].items()}
    values |= {"cfg-scale": settings["cfg"], **settings["options"], "steps": settings["steps"],
               "width": side, "height": side, "seed": 7, "prompt": PROMPT}
    flags = []
    if clip := settings.get("clip"):
        # As `command` in pictures.rs asks for a clip.
        values |= {"mode": "vid_gen", "video-frames": clip["frames"], "fps": clip["fps"],
                   "width": clip["width"], "height": clip["height"], "prompt": CLIP_PROMPT}
        flags = ["--vae-tiling", "--diffusion-fa", "--offload-to-cpu"]
    return flags + [text for name, value in values.items() for text in (f"--{name}", str(value))]


def fetch(entry, target, room):
    if target.exists() and target.stat().st_size == entry["size"]:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    while shutil.disk_usage(target.parent).free < entry["size"] + room:
        time.sleep(5)
    part = target.with_name(target.name + ".part")
    url = f"https://huggingface.co/{entry['repository']}/resolve/{entry['revision']}/{entry['path']}"
    subprocess.run(["curl", "-sfL", "--retry", "5", "-C", "-", "-o", str(part), url], check=True)
    found = hashlib.sha256()
    with part.open("rb") as stream:
        while block := stream.read(1 << 24):
            found.update(block)
    if found.hexdigest() != entry["sha256"]:
        raise ValueError(f"{target.name}: checksum differs")
    part.rename(target)


def draw(book, models, work, engine, room):
    weights, out = work / "weights", work / "out"
    weights.mkdir(parents=True, exist_ok=True)
    out.mkdir(exist_ok=True)
    # Models that share a text encoder are drawn one after the other, so it can go early.
    models = sorted(models, key=lambda m: sorted(v for k, v in book["models"][m]["files"].items()
                                                 if k not in ("model", "diffusion-model")))
    uses = [set(book["models"][model]["files"].values()) for model in models]
    with ThreadPoolExecutor(8) as pool:
        jobs = {}
        for name in (name for use in uses for name in sorted(use)):
            if name not in jobs:
                jobs[name] = pool.submit(fetch, book["files"][name], weights / name, room)
        for index, model in enumerate(models):
            result = {"model": model, "engine": book["pin"], "digest": digest(book, model)}
            try:
                for name in uses[index]:
                    jobs[name].result()
                start = time.time()
                run = subprocess.run([engine, *arguments(book, model, weights), "--output", str(out / output(book, model))],
                                     capture_output=True, text=True, errors="replace", timeout=900)
                result["seconds"] = round(time.time() - start, 1)
                errors = [line for line in run.stdout.replace("\r", "\n").splitlines() if line.startswith("[E]")]
                if run.returncode or not (out / output(book, model)).exists():
                    result["error"] = " ".join(errors[-3:]) or f"exit code {run.returncode}"
            except Exception as error:  # one model that fails leaves the others to be drawn
                result["error"] = str(error)
            (out / f"{model}.json").write_text(json.dumps(result), encoding="utf-8")
            print(json.dumps(result), flush=True)
            later = set().union(*uses[index + 1:])
            for name in uses[index] - later:
                (weights / name).unlink(missing_ok=True)


def accept(book, models, work, device):
    checks = json.loads(CHECKS.read_text(encoding="utf-8")) if CHECKS.exists() else {}
    for model in models or sorted(path.stem for path in (work / "out").glob("*.json")):
        result = json.loads((work / "out" / f"{model}.json").read_text(encoding="utf-8"))
        if "error" in result or (result["engine"], result["digest"]) != (book["pin"], digest(book, model)):
            print(f"{model}: {result.get('error', 'drawn with other settings, files or engine')}")
            continue
        checks[model] = {"engine": result["engine"], "digest": result["digest"], "seconds": result["seconds"],
                         "device": device, "date": date.today().isoformat()}
    kept = {model: checks[model] for model in book["models"] if model in checks}
    CHECKS.write_text(json.dumps(kept, indent=1) + "\n", encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=["draw", "accept", "status"])
    parser.add_argument("work", nargs="?", type=Path)
    parser.add_argument("models", nargs="*")
    parser.add_argument("--engine", help="The sd-cli of the recommended release")
    parser.add_argument("--device", help="Where the pictures were drawn")
    parser.add_argument("--keep-free", type=float, default=50, help="GB of disk to leave free")
    args = parser.parse_intermixed_args()
    book = catalog()
    checks = json.loads(CHECKS.read_text(encoding="utf-8")) if CHECKS.exists() else {}
    if args.action == "status":
        print("\n".join(stale(book, checks)) or "Every model is checked")
    elif args.action == "draw":
        if not args.work or not args.engine:
            parser.error("draw needs WORK and --engine")
        draw(book, args.models or stale(book, checks), args.work.resolve(), args.engine, args.keep_free * 1e9)
    else:
        if not args.work or not args.device:
            parser.error("accept needs WORK and --device")
        accept(book, args.models, args.work, args.device)


if __name__ == "__main__":
    main()
