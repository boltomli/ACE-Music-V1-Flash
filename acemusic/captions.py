"""Captions from a recognizer's words: short lines that can be read while they are said.

A line of a caption is shorter than a line of lyrics, ends at a mark or a pause, never leaves
its last word alone, and stays a moment for a reader unless the next one begins.
"""

import re

from .lyrics import WIDE, _breaks, _letters
from .lyrics import _join as joined

PAUSE = 0.6
# The longest line in characters, as subtitles are commonly set.
LONGEST = 42
LONGEST_WIDE = 18
SECONDS = 6.0
STAYS = 0.25
SHORTEST = 0.4
EDGE = re.compile(r"^[\s,.;:，。、；：…]+|[\s,;:，。、；：]+$")


def _spelled(text, words):
    """The words as the text writes them, with the marks that belong to them."""
    position, spelled = 0, []
    lowered = text.lower()
    for word in words:
        begin = None
        for letter in _letters(word["word"]):
            found = lowered.find(letter, position)
            if found < 0 or found - position > 24:
                begin = None
                break
            begin = found if begin is None else begin
            position = found + 1
        if begin is None:
            return words
        end = position
        while end < len(text) and not text[end].isalnum() and not text[end].isspace():
            end += 1
        spelled.append({**word, "word": text[begin:end]})
        position = end
    return spelled


def _size(line):
    text = joined(line)
    return len(text) / (LONGEST_WIDE if WIDE.search(text) else LONGEST)


def _halves(line):
    """A line that is too long, cut at its widest pause near the middle."""
    if len(line) < 2 or (_size(line) <= 1 and line[-1]["end"] - line[0]["start"] <= SECONDS):
        return [line]
    whole = _size(line)

    def cost(at):
        balance = abs(_size(line[:at]) / whole - 0.5)
        return balance - min(0.3, line[at]["start"] - line[at - 1]["end"])

    at = min(range(1, len(line)), key=cost)
    return _halves(line[:at]) + _halves(line[at:])


def captions(text, words):
    """[{start, end, text}] from `words` ([{word, start, end}]) and the text they came from."""
    if not words:
        return []
    marks = _breaks(text, words)
    lines, current = [], []
    for index, word in enumerate(_spelled(text, words)):
        if current and word["start"] - current[-1]["end"] > PAUSE:
            lines.append(current)
            current = []
        current.append(word)
        if index in marks:
            lines.append(current)
            current = []
    if current:
        lines.append(current)
    # Two short parts of one sentence are read as one line.
    merged = []
    for line in lines:
        before = merged[-1] if merged else None
        if (
            before
            and _size(before + line) <= 1
            and line[0]["start"] - before[-1]["end"] < 0.3
            and not re.search(r"[.!?。！？]$", before[-1]["word"])
        ):
            before.extend(line)
        else:
            merged.append(list(line))
    lines = [part for line in merged for part in _halves(line)]
    result = []
    for index, line in enumerate(lines):
        start, end = line[0]["start"], line[-1]["end"] + STAYS
        end = max(end, start + SHORTEST)
        if index + 1 < len(lines):
            end = min(end, lines[index + 1][0]["start"])
        shown = re.sub(r"([\u3000-\u303f\uff00-\uff65]) ", r"\1", EDGE.sub("", joined(line)))
        if shown.endswith(".") and not shown.endswith(".."):
            shown = shown[:-1]
        if shown and end > start:
            result.append({"start": round(start, 3), "end": round(end, 3), "text": shown})
    return result
