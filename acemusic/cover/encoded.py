"""The generation state of an uploaded song that has been encoded into latents and music tokens.

A generated song's state comes from its language model. An upload has none, so its plan is written
here from the description and lyrics the user gave it, at the moment a new version is made: editing
them afterwards needs no second encoding.
"""

import yaml

from ..lm.conditions import dit_language
from ..lm.contract import MAX_DURATION_SECONDS, MUSIC_TOKEN_VOCAB
from ..lm.stages import PLAN_FIELDS
from ..timeline import FRAME_RATE

MAX_FRAMES = MAX_DURATION_SECONDS * FRAME_RATE


def encoded_state(tokens, first: int) -> dict:
    """A finished music stage. The language model writes the prompt itself (``prefix`` is empty)."""
    tokens = [int(token) for token in tokens]
    return {
        "stage": "music",
        "prefix": None,
        "ids": [first + token for token in tokens],
        "music_tokens": tokens,
        "music_id_range": [first, first + MUSIC_TOKEN_VOCAB - 1],
        "lm_complete": True,
    }


def describe(state: dict, options: dict) -> dict:
    """``state`` with the plan and the DiT condition of the song's current description."""
    caption = str(options.get("caption") or "").strip()
    if not caption:
        raise ValueError("Describe the uploaded song first: its description guides the new audio")
    lyrics = options.get("lyrics") or ""
    metadata = {
        "caption": caption,
        "duration": round(len(state["music_tokens"]) / FRAME_RATE),
        "language": dit_language(None, lyrics),
    }
    # The recording's tempo, key and metre are unknown; the plan says so in the model's own words.
    fields = {name: metadata.get(name, "N/A") for name in PLAN_FIELDS}
    plan = "<think>\n" + yaml.safe_dump(fields, allow_unicode=True, sort_keys=False) + "</think>"
    condition = {
        "caption": caption,
        "lyrics": lyrics,
        "duration_seconds": len(state["music_tokens"]) / FRAME_RATE,
        "bpm": None,
        "timesignature": None,
        "keyscale": None,
        "vocal_language": metadata["language"],
        "caption_source": "given",
    }
    return {**state, "plan": plan, "metadata": metadata, "condition": condition}
