"""Refresh the offline size and integrity index for the shared audio.cpp GGUF repository."""

import argparse
import json
from pathlib import Path
import re
from urllib.request import urlopen

REPO = "audio-cpp/audio.cpp-gguf"


def write_index(revision, rows):
    files = {}
    for entry in rows:
        if entry["type"] != "file":
            continue
        content = entry.get("lfs", entry)
        digest = content["oid"]
        if not re.fullmatch("[0-9a-f]{64}" if "lfs" in entry else "[0-9a-f]{40}", digest):
            raise ValueError(f"Invalid digest for {entry['path']}")
        files[entry["path"]] = [content["size"], digest]
    index = {"repository": REPO, "revision": revision, "files": files}
    # A line per file keeps revision changes reviewable.
    output = Path(__file__).with_name("gguf-index.json")
    lines = [json.dumps(path, ensure_ascii=False) + ": " + json.dumps(files[path]) for path in sorted(files)]
    header = json.dumps({k: index[k] for k in ("repository", "revision")})[:-1]
    output.write_text(header + ', "files": {\n  ' + ',\n  '.join(lines) + '\n}}\n', encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision", help="Full commit hash of the GGUF repository")
    args = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{40}", args.revision):
        parser.error("Provide a full commit hash")
    with urlopen(f"https://huggingface.co/api/models/{REPO}/tree/{args.revision}?recursive=true", timeout=30) as reply:
        if reply.headers.get("Link"):
            raise ValueError("Incomplete repository listing. Refusing to replace the index.")
        write_index(args.revision, json.load(reply))
