"""Write src/crates/acemusic/assets/pi.json: the release of pi that speaks with the language
models that run online, with each platform's archive pinned by size and SHA-256.

This asks GitHub for the release. After a change let the assistant answer once with each
protocol: what pi says in RPC mode and its options are read by daemon/pi.rs.

    python src/tools/pi/write_catalog.py [--release 1.12.0]
"""

import argparse
from datetime import date
import json
from pathlib import Path
import urllib.request

HERE = Path(__file__).resolve().parent
OUTPUT = HERE.parents[1] / "crates/acemusic/assets/pi.json"
RELEASES = "https://api.github.com/repos/earendil-works/pi/releases/tags/v"
# Each platform's archive, and the oldest system its program starts on. pi is compiled by Bun,
# whose documentation of the installation names them: macOS 13, and 17 for glibc 2.17.
ASSETS = {
    "macos-aarch64": ("pi-darwin-arm64.tar.gz", {"macos": 13}),
    "macos-x86_64": ("pi-darwin-x64.tar.gz", {"macos": 13}),
    "linux-aarch64": ("pi-linux-arm64.tar.gz", {"glibc": 17}),
    "linux-x86_64": ("pi-linux-x64.tar.gz", {"glibc": 17}),
    "windows-aarch64": ("pi-windows-arm64.zip", {}),
    "windows-x86_64": ("pi-windows-x64.zip", {}),
}


def builds(version):
    request = urllib.request.Request(RELEASES + version, headers={"User-Agent": "acemusic-catalog"})
    with urllib.request.urlopen(request, timeout=60) as reply:
        assets = {asset["name"]: asset for asset in json.load(reply)["assets"]}
    found = {}
    for platform, (name, needs) in ASSETS.items():
        if name not in assets:
            raise SystemExit(f"{version} has no build for {platform}")
        asset = assets[name]
        found[platform] = {
            "url": asset["browser_download_url"],
            "size": asset["size"],
            "sha256": asset["digest"].removeprefix("sha256:"),
            **needs,
        }
    return found


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--release", help="Release to pin; default: the one pinned now")
    args = parser.parse_args()
    version = args.release or json.loads(OUTPUT.read_text(encoding="utf-8"))["pin"]
    result = {
        "pin": version,
        "license": "MIT",
        "fetched": date.today().isoformat(),
        "builds": builds(version),
    }
    OUTPUT.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{version}: {len(result['builds'])} builds")


if __name__ == "__main__":
    main()
