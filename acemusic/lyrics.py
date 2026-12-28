"""Lines of lyrics from a recognizer's words, with the time of each line.

The recognizer's text keeps its punctuation; its timed words do not. A line ends at
a sentence or clause mark in the text, at a pause in the singing, or when it grows too
long to read at a glance.
"""

import re
import unicodedata

PAUSE = 0.8
# The longest line in characters: CJK lines are fewer, wider characters.
LONGEST = 64
LONGEST_WIDE = 24
# Chinese and Japanese are written without spaces; other words, Korean too, are joined with one.
CLOSED = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]")
WIDE = re.compile(r"[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]")


def _letters(text):
    return [c for c in unicodedata.normalize("NFKC", text).lower() if c.isalnum()]


def _breaks(text, words):
    """Indices of the words that a punctuation mark in the text follows."""
    marks, position, letters = set(), 0, unicodedata.normalize("NFKC", text).lower()
    for index, word in enumerate(words):
        for letter in _letters(word["word"]):
            found = letters.find(letter, position)
            if found < 0:
                return marks
            position = found + 1
        following = letters[position : position + 3].lstrip()
        if following and unicodedata.category(following[0]).startswith("P"):
            marks.add(index)
    return marks


def _join(words):
    text = ""
    for word in words:
        piece = word["word"].strip()
        if text and not (CLOSED.search(text[-1]) and CLOSED.search(piece[:1])):
            text += " "
        text += piece
    return text


def _long(text):
    return len(text) > (LONGEST_WIDE if WIDE.search(text) else LONGEST)


def lines(text, words):
    """[{start, end, text}] in time order from `words` ([{word, start, end}])."""
    marks = _breaks(text, words)
    result, current = [], []
    for index, word in enumerate(words):
        if current and (word["start"] - current[-1]["end"] > PAUSE or _long(_join(current + [word]))):
            result.append(current)
            current = []
        current.append(word)
        if index in marks:
            result.append(current)
            current = []
    if current:
        result.append(current)
    return [{"start": line[0]["start"], "end": line[-1]["end"], "text": _join(line)} for line in result]
