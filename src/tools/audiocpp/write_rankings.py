"""Write src/tools/audiocpp/rankings.json: when each audio.cpp model family was released,
how popular it is and whether its weights allow commercial use, for sorting and filtering
the Setup catalog.

Reads docs/model_licenses.md and the model specs' history from an audio.cpp checkout with
`git show`, so the checkout's working tree is never touched, then asks Hugging Face and
GitHub for each original repository's likes or stars and creation date. Families missing
here still appear in Setup; they sort after the ranked ones.

    python src/tools/audiocpp/write_rankings.py --upstream ~/timedomain/audio.cpp
"""
import argparse
from datetime import date
import json
from pathlib import Path
import re
import subprocess
import time
import urllib.error
import urllib.request

from install import PIN

OUTPUT = Path(__file__).with_name("rankings.json")
LINK = re.compile(r"\]\((https://(huggingface\.co|github\.com)/([^/#)\s]+/[^/#)\s]+))")
USE = {"Yes": "yes", "No": "no", "Conditional": "conditional"}


def git(upstream, *args):
    return subprocess.run(["git", "-C", str(upstream), *args], check=True,
                          capture_output=True, text=True).stdout


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "acemusic-catalog"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=30) as reply:
                return json.load(reply)
        except urllib.error.HTTPError as error:
            if error.code in (401, 403, 404):
                return None
            time.sleep(2 + attempt * 3)
        except OSError:
            time.sleep(2 + attempt * 3)
    return None


def repository(host, name):
    """(likes or stars, ISO creation date) of one original repository, or None."""
    if host == "huggingface.co":
        info = get(f"https://huggingface.co/api/models/{name}?expand[]=likes&expand[]=createdAt")
        return info and (info.get("likes", 0), info.get("createdAt", "")[:10])
    info = get(f"https://api.github.com/repos/{name}")
    return info and (info.get("stargazers_count", 0), info.get("created_at", "")[:10])


def families(upstream):
    for line in git(upstream, "show", f"{PIN}:docs/model_licenses.md").splitlines():
        if not line.startswith("| `"):
            continue
        cells = [cell.strip() for cell in line.split("|")[1:-1]]
        family = cells[0].split("`")[1]
        yield family, cells[1], cells[3]


def added(upstream, family):
    dates = git(upstream, "log", "--diff-filter=A", "--format=%cs", PIN, "--",
                f"model_specs/{family}.json").split()
    return dates[-1] if dates else None


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--upstream", type=Path, required=True, help="audio.cpp git checkout")
    args = parser.parse_args()
    rows = {}
    for family, original, use in families(args.upstream):
        links = {(host, name.removesuffix(".git")) for _, host, name in LINK.findall(original)}
        found = [(host, *result) for host, name in sorted(links) if (result := repository(host, name))]
        row = {
            "commercial": USE.get(use.split()[0] if use else "", "unknown"),
            "added": added(args.upstream, family),
        }
        # Hugging Face likes and GitHub stars are not on one scale: a family with both
        # counts only its Hugging Face originals.
        source = "huggingface.co" if any(host == "huggingface.co" for host, *_ in found) else "github.com"
        found = [(likes, created) for host, likes, created in found if host == source]
        if found:
            # A family with several originals (variants) counts all their likes and is as
            # new as its newest variant.
            row["source"] = source.split(".")[0]
            row["likes"] = sum(likes for likes, _ in found)
            row["released"] = max(created for _, created in found) or None
        if family in rows:
            # Several rows are variants of one family (Qwen3-ASR and the Fourier 2B
            # checkpoint): commercial if any variant is, popular and new as all together.
            earlier = rows[family]
            if earlier["commercial"] == "yes" or row["commercial"] == "unknown":
                row["commercial"] = earlier["commercial"]
            if "likes" in earlier:
                row["source"] = row.get("source", earlier["source"])
                row["likes"] = row.get("likes", 0) + earlier["likes"]
                row["released"] = max(filter(None, (row.get("released"), earlier.get("released"))), default=None)
        rows[family] = row
        print(family, row, flush=True)
    OUTPUT.write_text(json.dumps({"revision": PIN, "fetched": date.today().isoformat(),
                                  "families": rows}, indent=1, sort_keys=True) + "\n")
    print(f"{len(rows)} families, {sum('likes' in r for r in rows.values())} with popularity")


if __name__ == "__main__":
    main()
