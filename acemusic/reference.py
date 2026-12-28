"""Reference clips: a singer or a style taken from a library song for a new one.

A clip is about 20 s of a song as audio latents and music tokens, followed by one second of
silence. It is prepared once per song and kind, and a new song keeps its own copy.

A voice clip is the separated vocal. The language model continues from its tokens, so the clip is
the start of the song it writes and the new music has the clip's singer. The clip ends where the
singing pauses: after a cut note, the new song would first finish that note. The model also needs
the words of the clip; without them it does not sing the new ones.

A style clip is the whole mix. Its tokens go into the prompt of the plan and music stages, in the
reference slot, in an earlier chat turn, or both. The clip's words stay out: the model would sing them.
"""

import json
from pathlib import Path

import numpy as np

from .timeline import FRAME_RATE, SAMPLE_RATE, SAMPLES_PER_FRAME

KINDS = ("voice", "style")
SECONDS = 20
SHORTEST = 3
SILENCE_FRAMES = 26  # one second, in the pairs of frames the DiT works on
FADE = SAMPLE_RATE // 50
# Levels are measured every 10 ms. A pause is 0.3 s at least 25 dB below the loud passages.
HOP = SAMPLE_RATE // 100
PAUSE = 30
ROOM = 8  # for the last sound to die away
QUIET_DB = 25


def file_name(kind: str) -> str:
    if kind not in KINDS:
        raise ValueError("A reference is a voice or a style")
    return f"reference-{kind}.npz"


def levels(audio) -> np.ndarray:
    count = len(audio) // HOP
    power = np.square(audio[: count * HOP], dtype=np.float32).reshape(count, -1).mean(axis=1)
    return 10 * np.log10(power + 1e-12)


def window(audio, kind: str, start: float | None = None, heard: dict | None = None) -> tuple[int, int]:
    """First and last sample of the clip, on latent frames; ``start`` is where the user wants it.

    A transcription in ``heard`` leads the choice of a voice clip to a passage whose words are known.
    """
    if len(audio) < SHORTEST * SAMPLE_RATE:
        raise ValueError(f"A reference needs at least {SHORTEST} seconds of audio")
    level = levels(audio)
    active = level > max(np.percentile(level, 90) - QUIET_DB, -60)
    if not active.any():
        raise ValueError("No voice was found in this song" if kind == "voice" else "This song is silent")
    longest, shortest = SECONDS * 100, SHORTEST * 100
    total = np.concatenate([[0], np.cumsum(active)])
    first = None if start is None else int(start * 100)
    if first is not None and not 0 <= first <= len(level) - shortest:
        raise ValueError(f"The reference must start at least {SHORTEST} seconds before the end of the song")
    if kind == "style":
        begin = first or 0
        if first is None and len(level) > longest:
            # The loudest passage has the most of the arrangement in it.
            power = np.concatenate([[0], np.cumsum(10 ** (level / 10))])
            begin = int(np.argmax(power[longest:] - power[:-longest]))
        end = min(begin + longest, len(level))
    else:
        singing = np.flatnonzero(active)
        # The end of every sung passage: silence follows it, or the recording is over.
        ends = [i + 1 for i in singing if not active[i + 1 : i + 1 + PAUSE].any()]
        if first is not None:
            ends = [end for end in ends if first + shortest <= end <= first + longest]
            if not ends:
                raise ValueError("The singing does not pause within 20 seconds of this start. Choose another start")
        ends = [end for end in ends if end >= shortest] or [len(level)]
        begins = [max(0, end + ROOM - longest) if first is None else first for end in ends]
        # Recognizers skip passages. The model would sing words of the clip that it was not given.
        value = active * np.where(understood(heard, len(level)), 1, -1) if heard else active
        worth = np.concatenate([[0], np.cumsum(value)])
        end, begin = max(zip(ends, begins), key=lambda span: worth[span[0]] - worth[span[1]])
        if total[end] - total[begin] < shortest // 2:
            raise ValueError("Too little singing was found for a voice reference")
        if first is None:
            # Start between two passages rather than inside a word, when that leaves enough.
            quiet = np.flatnonzero(~active[begin : end - 8 * 100]) if end - begin > 8 * 100 else []
            begin += int(quiet[0]) if len(quiet) else 0
        end = min(end + ROOM, len(level))
    begin_frame = begin * HOP // SAMPLES_PER_FRAME
    end_frame = min(
        -(-end * HOP // SAMPLES_PER_FRAME), begin_frame + SECONDS * FRAME_RATE, len(audio) // SAMPLES_PER_FRAME
    )
    # The DiT works on pairs of frames.
    end_frame -= (end_frame - begin_frame) % 2
    return begin_frame * SAMPLES_PER_FRAME, end_frame * SAMPLES_PER_FRAME


def understood(heard: dict, count: int) -> np.ndarray:
    """Where the transcription has words, for each level; pauses up to a second belong to them."""
    known = np.zeros(count, bool)
    for word in heard.get("words") or heard.get("lines") or []:
        known[max(0, int(float(word["start"]) * 100) - 50) : int(float(word["end"]) * 100) + 50] = True
    return known


def clip(audio, begin: int, end: int) -> np.ndarray:
    """The passage with short fades and the silence that keeps it apart from the new song."""
    passage = np.array(audio[begin:end], dtype=np.float32)
    ramp = np.linspace(0, 1, FADE, dtype=np.float32)[:, None]
    passage[:FADE] *= ramp
    passage[-FADE:] *= ramp[::-1]
    return np.concatenate([passage, np.zeros((SILENCE_FRAMES * SAMPLES_PER_FRAME, 2), np.float32)])


def words_between(record: dict, begin: float, end: float) -> str:
    """The transcribed words sung between two times, on the transcription's lines."""
    lines = []
    for line in record.get("lines") or []:
        first, last = float(line["start"]), float(line["end"])
        if last <= begin or first >= end:
            continue
        inside = [
            word["word"] for word in record.get("words") or []
            if first - 0.01 <= float(word["start"]) < last + 0.01 and begin <= (float(word["start"]) + float(word["end"])) / 2 < end
        ]  # fmt: skip
        # A recognizer without spaces between words (Chinese, say) writes them in the line's text.
        separator = " " if " " in line["text"].strip() else ""
        whole = first >= begin and last <= end
        text = line["text"].strip() if whole or not record.get("words") else separator.join(w.strip() for w in inside)
        if text:
            lines.append(text)
    return "\n".join(lines)


def save(path: Path, kind: str, latent, tokens, first: int, details: dict):
    temporary = path.with_suffix(".tmp.npz")
    np.savez(
        temporary,
        latent=np.asarray(latent, np.float32),
        tokens=np.asarray(tokens, np.int64),
        details=json.dumps({**details, "kind": kind, "first": int(first)}, ensure_ascii=False),
    )
    temporary.replace(path)


def load(directory: Path, kind: str) -> dict | None:
    """The clip a song was given, or ``None``."""
    path = directory / file_name(kind)
    if not path.is_file():
        return None
    with np.load(path, allow_pickle=False) as saved:
        latent, tokens = saved["latent"], saved["tokens"]
        details = json.loads(saved["details"].item())
    if latent.ndim != 2 or latent.shape != (len(tokens), 128) or not len(tokens) or len(tokens) % 2:
        raise ValueError("The reference clip is damaged. Prepare it again")
    return {**details, "latent": latent, "tokens": [int(token) for token in tokens]}


def voice_lyrics(clip: str, song: str) -> str:
    """The words of a voice clip and of the song that goes on from it.

    The clip gets a section heading, unless its words were given with one.
    """
    clip = clip.strip()
    if not clip.startswith("["):
        clip = f"[Verse]\n{clip}"
    return f"{clip}\n\n{song}"


def for_song(directory: Path, options: dict) -> dict:
    """The clips ``options`` ask for, read from the song's own folder."""
    clips = {}
    for kind in KINDS:
        if options.get(kind):
            clips[kind] = load(directory, kind)
            if clips[kind] is None:
                raise ValueError(f"The {kind} reference of this song is missing. Choose it again")
    return clips


def for_language_model(clips: dict, options: dict) -> dict:
    """What the language model's stages need of the clips; no field when there are none."""
    if not clips:
        return {}
    job = {}
    if "voice" in clips:
        job["voice"] = {name: clips["voice"][name] for name in ("tokens", "lyrics")}
    if "style" in clips:
        job["style"] = {
            "tokens": clips["style"]["tokens"],
            "slot": options.get("style_slot", True),
            "turn": options.get("style_turn", False),
        }
    return {"references": job}


def audible(clips: dict) -> dict | None:
    """The clip the DiT hears before the song: the voice when there is one."""
    return clips.get("voice") or clips.get("style")


def copy(source: Path, target: Path):
    for kind in KINDS:
        path = source / file_name(kind)
        if path.is_file():
            (target / file_name(kind)).write_bytes(path.read_bytes())
