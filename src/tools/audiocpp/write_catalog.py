"""Generate docs/catalog/models.md without network access.

Use the pinned audio.cpp checkout and the ACEMUSIC_TEST_CARDS JSON exported
by the desktop inventory_matches_native_manager test.
"""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import re
import subprocess

from install import PIN, UPSTREAM

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = ROOT / "docs/catalog/models.md"
SOURCE = UPSTREAM.removesuffix(".git") + "/blob/" + PIN
TASKS = {
    "music": "Songs", "tts": "Speech", "sfx": "Sounds", "sep": "Stems", "midi": "MIDI",
    "svc": "Voice conversion", "svs": "Singing synthesis", "asr": "Lyrics", "other": "Other",
}
# Original model cards can differ from the distributor's summary. Recheck on upgrades.
CONFLICTS = {
    "underdog_bark3": "Original model cards say CC-BY-NC-4.0. The conversion index says CC-BY-4.0.",
    "latentsync": "The model card says OpenRAIL++. Check the separate InsightFace weight restrictions.",
}
EXTRA = {
    "kokoro_tts": "The speech runtime uses [eSpeak NG](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) via [espeakng-loader](https://pypi.org/project/espeakng-loader/).",
    "piper_tts": "Check the [Lessac dataset terms](https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/) for this voice.",
    "rvc": "The base model terms do not establish rights to bundled voices.",
    "mulacover": "Review restrictions on generated output as well as weights.",
}


def references(upstream):
    rows = defaultdict(list)
    for line in (upstream / "docs/model_licenses.md").read_text(encoding="utf-8").splitlines():
        if not line.startswith("| `"):
            continue
        family, original, license_name, use, _, _ = (s.strip() for s in line.split("|")[1:-1])
        for key in re.findall(r"`(\w+)`", family):
            qualifier = family.partition("(")[2].rstrip(")")
            prefix = f"{qualifier} — " if qualifier else ""
            if key in CONFLICTS:
                label = "**Check conflicting terms**"
            elif use == "Unclear":
                label = "**Unclear**"
            else:
                label = license_name
                if use == "No":
                    label += " · non-commercial restrictions"
                elif use == "Conditional":
                    label += " · additional conditions"
            rows[key].append(f"- {prefix}{label} · {original}")
    return rows


def render(cards, upstream):
    terms = references(upstream)
    grouped = defaultdict(dict)
    tasks = defaultdict(set)
    for card in cards.values():
        package = card["package"]
        grouped[card["family"]][package] = card
        tasks[package].add("Download only" if card["download_only"] else TASKS[card["kind"]])
    missing = grouped.keys() - terms.keys()
    if missing:
        raise ValueError(f"Missing license review for {sorted(missing)}")
    lines = [
        "# Model packages and licenses", "",
        f"Setup lists {len(tasks)} distinct packages across {len(grouped)} families. "
        "Search for a package ID in **More models**. A task means the app has a generation recipe or a Studio tool for it. "
        "Hardware, access approval and dependencies still matter. Download-only packages have no generation form.", "",
        f"[audio.cpp {PIN[:12]}]({SOURCE}/LICENSE) uses Apache-2.0. "
        f"This index adapts its [weight references and restrictions]({SOURCE}/docs/model_licenses.md) "
        "(© 2026 ShugoAI LLC). Follow the original publisher's terms for the exact checkpoint, "
        "voices, dependencies and outputs. A conversion or a missing license grants no extra rights.", "",
        "## ACE Music", "",
        "- [Flash Community License](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)",
        "- [YuE2](https://huggingface.co/m-a-p/YuE2-3B) and [YuE2 VAE](https://huggingface.co/m-a-p/YuE2-Vae) · CC-BY-NC-4.0",
        "- [SheetSage2](https://huggingface.co/m-a-p/SheetSage2) and [MERT](https://huggingface.co/m-a-p/MERT-v2-FullSong) · CC-BY-NC-4.0",
        "- [ACE-Step 1.0](https://huggingface.co/ACE-Music/ACE-Step-v1-3.5B) · Apache-2.0",
        "- [ACE-Step 1.5](https://huggingface.co/ACE-Music/Ace-Step1.5) and optional [ScragVAE](https://huggingface.co/scragnog/Ace-Step-1.5-ScragVAE) · MIT",
        "", "## audio.cpp", "",
    ]
    for family, packages in sorted(grouped.items()):
        first = next(iter(packages.values()))
        lines += [f"### {family}", "", f"**{first['title']}** · {first['status']}", "", *terms[family]]
        for note in (CONFLICTS, EXTRA):
            if family in note:
                lines.append("- " + note[family])
        lines += ["", "| Package | Task | Download source |", "| --- | --- | --- |"]
        for key, card in sorted(packages.items()):
            repo = card["repo"]
            task = ", ".join(sorted(tasks[key]))
            access = " · access required" if card["gated"] else ""
            lines.append(f"| `{key}` | {task} | [{repo}](https://huggingface.co/{repo}){access} |")
        lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path)
    parser.add_argument("cards", type=Path)
    args = parser.parse_args()
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=args.upstream, text=True).strip()
    if revision != PIN:
        parser.error("Use the pinned audio.cpp checkout")
    output = render(json.loads(args.cards.read_text(encoding="utf-8")), args.upstream)
    OUTPUT.parent.mkdir(exist_ok=True)
    OUTPUT.write_text(output, encoding="utf-8")
