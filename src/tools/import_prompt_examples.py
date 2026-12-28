"""Build prompt cards from local ACE-Step checkouts and an optional WSB prompt file.

Only copy text inputs. Inference settings, machine paths and training parameters
from example runs do not belong in the composer's prompt library.
"""

import argparse
import json
from pathlib import Path
import re

WEB = Path(__file__).resolve().parents[1] / "web"

# These sources do not share Flash's genre taxonomy. Use recognizable genre
# terms in the description and leave unclassified prompts without a style.
GENRES = {
    "Hip Hop": r"hip[ -]?hop|rap|trap|drill|说唱|嘻哈",
    "R&B": r"r&b|rnb|rhythm and blues|soul",
    "Metal": r"metal",
    "Punk": r"punk",
    "Jazz": r"jazz|swing|bebop|爵士",
    "Country": r"country|bluegrass|乡村",
    "Folk": r"folk|民谣",
    "Reggae / Ska / Dancehall": r"reggae|ska|dancehall",
    "Rock": r"rock|grunge|摇滚",
    "Blues": r"blues|蓝调",
    "Dance": r"dance|disco|funk|舞曲|放克",
    "Electronic": r"electronic|house|trance|dubstep|edm|techno|电子",
    "Pop": r"pop|流行",
    "Classical Music": r"classical|orchestral|symphonic|古典",
    "Ambient": r"ambient|氛围",
}


def language(lyrics):
    words = re.sub(r"\[[^\]]*\]", "", lyrics)
    if not words.strip():
        return "instrumental"
    if re.search("[ぁ-ヿ]", words):
        return "ja"
    return "zh" if re.search("[一-鿿]", words) else "en"


def card(key, collection, caption, lyrics, code=None):
    caption, lyrics = caption.strip(), lyrics.strip()
    if not caption or len(caption) + len(lyrics) > 4096:
        raise ValueError(f"Invalid example {key}")
    row = dict(id=key, collection=collection, language=code or language(lyrics), caption=caption, lyrics=lyrics)
    for genre, pattern in GENRES.items():
        if re.search(r"(?<![a-z])(?:" + pattern + r")(?![a-z])", caption, re.I):
            row["family"] = genre
            break
    return row


def ace_examples(step10, step15):
    for group in ("default", "zh_rap_lora"):
        for path in sorted((step10 / "examples" / group).rglob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            yield card("step10-" + path.stem, "ACE-Step 1.0", data["prompt"], data["lyrics"])
    for group in ("text2music", "simple_mode"):
        for path in sorted((step15 / "examples" / group).glob("*.json")):
            data = json.loads(path.read_text(encoding="utf-8"))
            code = data.get("language") or data.get("vocal_language")
            if data.get("instrumental"):
                code = "instrumental"
            elif code == "unknown":
                code = "und"
            yield card(
                f"step15-{group}-{path.stem}",
                "ACE-Step 1.5",
                data.get("caption") or data["description"],
                data.get("lyrics", ""),
                code,
            )


def wsb_examples(path):
    for index, line in enumerate(path.read_text(encoding="utf-8").splitlines()):
        prompt = json.loads(line)["prompt"]
        tags, lyrics = prompt.split("[start_of_user_prompt]", 1)
        yield card(f"wsb-{index:03}", "YuE2 · WSB", tags.split("[Tags]", 1)[1], lyrics)


def write(name, records, expected):
    rows = list(records)
    if len(rows) != expected or len({row["id"] for row in rows}) != expected:
        raise ValueError(f"Expected {expected} distinct examples in {name}, found {len(rows)}")
    (WEB / name).write_text(json.dumps(rows, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--step10", type=Path)
    parser.add_argument("--step15", type=Path)
    parser.add_argument("--wsb", type=Path)
    args = parser.parse_args()
    if args.step10 and args.step15:
        write("step-examples.json", ace_examples(args.step10, args.step15), 437)
    elif args.step10 or args.step15 or not args.wsb:
        parser.error("Pass both --step10 and --step15, or --wsb")
    if args.wsb:
        write("wsb.local.json", wsb_examples(args.wsb), 192)
