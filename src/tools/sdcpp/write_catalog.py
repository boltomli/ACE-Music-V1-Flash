"""Write src/crates/acemusic/assets/pictures.json: every image and video model Setup offers for
stable-diffusion.cpp, with each file pinned by revision, size and SHA-256.

The families, their licenses and settings are kept by hand in families.json. This asks
Hugging Face for the files, likes and release dates, and GitHub for the recommended
engine release. Afterwards draw what changed with check_models.py: a model whose files,
settings or engine differ from its last checked picture fails the tests. Models already pinned keep their revision unless --refresh is given, so
adding a family never moves the files of another.

    python src/tools/sdcpp/write_catalog.py [--engine master-1282-96eeca1] [--refresh]
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import date
import json
from pathlib import Path
import re
import urllib.request

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "crates/acemusic/assets/pictures.json"
RELEASES = "https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/tags/"
# The end of each platform's archive name; the macOS one carries the version it was built on.
ASSETS = {
    "macos-aarch64": r"-bin-Darwin-macOS-(\d+)[\d.]*-arm64\.zip$",
    "linux-x86_64": r"-bin-Linux-Ubuntu-([\d.]+)-x86_64-vulkan\.zip$",
    "windows-x86_64": r"-bin-win-vulkan-x64\.zip$",
}
# What a Linux build needs, by the Ubuntu it was built on: 38 is glibc 2.38.
# `ubuntu_glibc` in pictures.rs says the same for versions installed later.
GLIBC = {"22.04": 35, "24.04": 38}
# File names several repositories use for different files: each is kept in a folder of its own.
COMMON = {"model.safetensors", "diffusion_pytorch_model.safetensors", "tokenizer.json"}


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "acemusic-catalog"})
    with urllib.request.urlopen(request, timeout=60) as reply:
        return json.load(reply)


def engine(tag):
    found = {}
    for asset in get(RELEASES + tag)["assets"]:
        for platform, pattern in ASSETS.items():
            if match := re.search(pattern, asset["name"]):
                found[platform] = {"url": asset["browser_download_url"], "size": asset["size"],
                                   "sha256": asset["digest"].removeprefix("sha256:")}
                if platform.startswith("macos"):
                    found[platform]["macos"] = int(match[1])
                elif platform.startswith("linux"):
                    found[platform]["glibc"] = GLIBC[match[1]]
    missing = ASSETS.keys() - found.keys()
    if missing:
        raise SystemExit(f"{tag} has no build for {', '.join(sorted(missing))}")
    return found


def repositories(names):
    def one(name):
        return name, get(f"https://huggingface.co/api/models/{name}?blobs=true")
    with ThreadPoolExecutor(8) as pool:
        return dict(pool.map(one, sorted(names)))


def weight(source, repository, old):
    name, path = source.split("::")
    kept = next((w for w in old if w["repository"] == name and w["path"] == path), None)
    if kept:
        return kept
    info = repository[name]
    file = next((f for f in info["siblings"] if f["rfilename"] == path), None)
    if file is None or "lfs" not in file:
        raise SystemExit(f"{source}: not found")
    if info.get("gated"):
        raise SystemExit(f"{source}: needs an accepted license; use a public copy")
    result = {"repository": name, "revision": info["sha"], "path": path,
              "size": file["lfs"]["size"], "sha256": file["lfs"]["sha256"]}
    if path.rsplit("/", 1)[-1] in COMMON:
        result["folder"] = re.sub(r"[^a-z0-9]+", "-", name.split("/")[-1].lower() + "-" + path.rpartition("/")[0].lower()).strip("-")
    return result


def original(name):
    try:
        info = get(f"https://huggingface.co/api/models/{name}?expand[]=likes&expand[]=createdAt")
    except OSError:
        return {}
    return {"likes": info.get("likes", 0), "released": info.get("createdAt", "")[:10], "source": "huggingface"}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--engine", help="Release to recommend; default: the one recommended now")
    parser.add_argument("--refresh", action="store_true", help="Pin every file at its newest revision")
    args = parser.parse_args()
    spec = json.loads((HERE / "families.json").read_text(encoding="utf-8"))
    before = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.exists() else {}
    old = [] if args.refresh else list(before.get("files", {}).values())
    parts, families = spec["parts"], spec["families"]
    sources = set(parts.values()) | {v for f in families.values() for v in f["variants"].values()}
    known = {f"{w['repository']}::{w['path']}" for w in old}
    repository = repositories({s.split("::")[0] for s in sources - known})
    files, names = {}, {}
    for source in sorted(sources):
        entry = weight(source, repository, old)
        name = "/".join(filter(None, [entry.get("folder"), entry["path"].rsplit("/", 1)[-1]]))
        if name in files:
            raise SystemExit(f"Two files are called {name}")
        files[name], names[source] = entry, name
    with ThreadPoolExecutor(8) as pool:
        ranked = dict(zip(families, pool.map(original, [f["original"] for f in families.values()])))
    models = {}
    for family, data in families.items():
        for index, (label, source) in enumerate(data["variants"].items()):
            key = family if index == 0 else f"{family}-{label.lower()}"
            models[key] = {"family": family, "variant": label, "files": {
                data.get("main", "diffusion-model"): names[source],
                **{option: names[parts[part]] for option, part in data["parts"].items()}}}
    listed = {}
    for family, data in families.items():
        kept = {k: data[k] for k in ("title", "about", "recommended", "license", "commercial", "terms", "tags")
                if k in data}
        # The catalog says every setting, so an engine that changes a default changes no picture.
        settings = {"steps": data["steps"], "cfg": data["cfg"],
                    **{k: data[k] for k in ("side", "metal_tensor", "clip") if k in data},
                    "options": {"sampling-method": "euler", **data.get("options", {})}}
        listed[family] = {**kept, "settings": settings, "page": "https://huggingface.co/" + data["original"], "ranking": ranked[family]}
    tag = args.engine or before["pin"]
    result = {"pin": tag, "license": "MIT", "fetched": date.today().isoformat(),
              "engine": engine(tag) if args.engine or "engine" not in before else before["engine"],
              "families": listed, "models": models, "files": files}
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(listed)} families, {len(models)} models, {len(files)} files")


if __name__ == "__main__":
    main()
