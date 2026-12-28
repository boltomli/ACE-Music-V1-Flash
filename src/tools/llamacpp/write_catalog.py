"""Write src/crates/acemusic/assets/writers.json: the language models Setup offers for writing
songs, run by llama.cpp, with each file pinned by revision, size and SHA-256.

The families are kept by hand in families.json; the first variant is the one on offer first.
This asks Hugging Face for the files, likes and release dates, and GitHub for the engine's
builds. A file already pinned keeps its revision unless --refresh is given. After a change of
the engine or a model, let each model write a few songs before it is offered.

    python src/tools/llamacpp/write_catalog.py [--engine b13368] [--refresh]
"""

import argparse
from datetime import date
import json
from pathlib import Path
import re
import urllib.request

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "crates/acemusic/assets/writers.json"
RELEASES = "https://api.github.com/repos/ggml-org/llama.cpp/releases/tags/"
# Each platform's archive, and the oldest system its programs start on: read from the
# published files with `otool -l` (minos) and `objdump -T` (GLIBC_2.x).
ASSETS = {
    "macos-aarch64": (r"-bin-macos-arm64\.tar\.gz$", {"macos": 13}),
    "linux-x86_64": (r"-bin-ubuntu-vulkan-x64\.tar\.gz$", {"glibc": 34}),
    "windows-x86_64": (r"-bin-win-vulkan-x64\.zip$", {}),
}


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "acemusic-catalog"})
    with urllib.request.urlopen(request, timeout=60) as reply:
        return json.load(reply)


def engine(tag):
    assets, found = get(RELEASES + tag)["assets"], {}
    for platform, (pattern, needs) in ASSETS.items():
        asset = next((a for a in assets if re.search(pattern, a["name"])), None)
        if asset is None:
            raise SystemExit(f"{tag} has no build for {platform}")
        found[platform] = {
            "url": asset["browser_download_url"],
            "size": asset["size"],
            "sha256": asset["digest"].removeprefix("sha256:"),
            **needs,
        }
    return found


def weight(source, old):
    repository, path = source.split("::")
    kept = next((w for w in old if w["repository"] == repository and w["path"] == path), None)
    if kept:
        return kept
    info = get(f"https://huggingface.co/api/models/{repository}?blobs=true")
    file = next((f for f in info["siblings"] if f["rfilename"] == path), None)
    if file is None or "lfs" not in file or info.get("gated"):
        raise SystemExit(f"{source}: not a file anybody can download")
    return {
        "repository": repository,
        "revision": info["sha"],
        "path": path,
        "size": file["lfs"]["size"],
        "sha256": file["lfs"]["sha256"],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--engine", help="Release to pin; default: the one pinned now")
    parser.add_argument("--refresh", action="store_true", help="Pin every file at its newest revision")
    args = parser.parse_args()
    before = json.loads(OUTPUT.read_text(encoding="utf-8")) if OUTPUT.exists() else {}
    old = [] if args.refresh else [w for m in before.get("models", {}).values() for w in m["files"]]
    families, models = {}, {}
    for family, data in json.loads((HERE / "families.json").read_text(encoding="utf-8")).items():
        info = get(f"https://huggingface.co/api/models/{data['original']}?expand[]=likes&expand[]=createdAt")
        families[family] = {
            **{
                k: data[k] for k in ("title", "about", "recommended", "license", "commercial", "languages") if k in data
            },
            "page": "https://huggingface.co/" + data["original"],
            "ranking": {"likes": info["likes"], "released": info["createdAt"][:10], "source": "huggingface"},
        }
        for index, (variant, sources) in enumerate(data["variants"].items()):
            key = family if index == 0 else f"{family.rsplit('-', 1)[0]}-{variant.lower()}"
            models[key] = {"family": family, "variant": variant, "files": [weight(s, old) for s in sources]}
    tag = args.engine or before["pin"]
    result = {
        "pin": tag,
        "license": "MIT",
        "fetched": date.today().isoformat(),
        "engine": before["engine"] if tag == before.get("pin") else engine(tag),
        "families": families,
        "models": models,
    }
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{tag}: {len(models)} models")


if __name__ == "__main__":
    main()
