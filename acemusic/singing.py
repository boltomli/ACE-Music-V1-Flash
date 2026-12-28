"""Metadata for singing synthesis: lyric syllables placed on the notes of a sung track.

SoulX-Singer sings from segments of aligned tokens and notes: one phoneme token per
note (`zh_ni3`, `en_W-OW1`, `<SP>` for a rest), a note type (1 rest, 2 a syllable's
first note, 3 a note the previous syllable is held across), durations in seconds and
the segment's place in the song in milliseconds. ROSVOT gives a vocal's notes and which
notes form one word; this module puts the lyrics' syllables on those words in order.

Mandarin is read with pypinyin. English is limited to common vocables; other English
words are reported so the lyrics can be edited.
"""

import json
import re
from functools import lru_cache
from pathlib import Path

# Vocables that appear in otherwise Mandarin lyrics, in the CMU ARPAbet the model reads.
VOCABLES = {
    "oh": "OW1", "o": "OW1", "woah": "W-OW1", "whoa": "W-OW1", "wo": "W-OW1", "ooh": "UW1", "oo": "UW1",
    "ah": "AA1", "aah": "AA1", "yeah": "Y-AE1", "ya": "Y-AA1", "yo": "Y-OW1", "la": "L-AA1", "na": "N-AA1",
    "hey": "HH-EY1", "hoo": "HH-UW1", "uh": "AH1", "mm": "M", "hmm": "HH-M", "eh": "EH1", "ay": "AY1",
    "oh-oh": "OW1", "da": "D-AA1", "doo": "D-UW1", "ba": "B-AA1", "dum": "D-AH1-M", "shoo": "SH-UW1",
}
HANZI = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
WORD = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]|[A-Za-z]+(?:'[A-Za-z]+)?")
SEGMENT_SECONDS = 12.0
REST = 0.3


# Readings the phone set spells differently from pypinyin.
SPELLINGS = {"shui2": "shei2"}


@lru_cache(maxsize=1)
def _mandarin():
    path = Path(__file__).with_name("data") / "soulx_mandarin.json"
    return frozenset(json.loads(path.read_text(encoding="utf-8"))["syllables"])


def _known(syllable):
    """The phone set's spelling of a toned syllable, or its nearest tone, or None."""
    known = _mandarin()
    syllable = SPELLINGS.get(syllable, syllable)
    if syllable in known:
        return syllable
    base, tone = syllable[:-1], syllable[-1:]
    # Tone sandhi and neutral tones are often missing: 不 bu2 is listed as bu4.
    order = {"1": "4253", "2": "4315", "3": "2415", "4": "1235", "5": "4123"}.get(tone, "41235")
    return next((base + t for t in order if base + t in known), None)


def _reader():
    """pypinyin, which the app installs with the singing model, possibly while this runs."""
    import importlib

    try:
        return importlib.import_module("pypinyin")
    except ImportError:
        importlib.invalidate_caches()
    try:
        return importlib.import_module("pypinyin")
    except ImportError:
        raise RuntimeError(
            "Singing synthesis reads Mandarin with pypinyin. Install it in the service's Python: "
            "pip install \"pypinyin>=0.53,<1\""
        ) from None


def _pinyin(text):
    pypinyin = _reader()
    Style, lazy_pinyin = pypinyin.Style, pypinyin.lazy_pinyin

    # SoulX's Mandarin tokens are g2pM's: tone digits, 5 for the neutral tone and u: for ü.
    out = []
    for syllable in lazy_pinyin(text, style=Style.TONE3, neutral_tone_with_five=True, errors="ignore"):
        known = _known(syllable.replace("v", "u:"))
        out.append("zh_" + known if known else "<SP>")
    return out


def syllables(lyrics):
    """Sung lines of `lyrics`, each a list of (text, token) syllables.

    Section labels in brackets are dropped. Raises ValueError naming English words that
    are not common vocables.
    """
    lines, unknown = [], []
    for raw in lyrics.splitlines():
        line = re.sub(r"\[[^\]]*\]|\([^)]*\)|（[^）]*）", " ", raw)
        words = WORD.findall(line)
        if not words:
            continue
        hanzi = "".join(w for w in words if HANZI.fullmatch(w))
        tokens = iter(_pinyin(hanzi)) if hanzi else iter(())
        out = []
        for word in words:
            if HANZI.fullmatch(word):
                token = next(tokens, None)
                if token:
                    out.append((word, token))
            elif word.lower() in VOCABLES:
                out.append((word, "en_" + VOCABLES[word.lower()]))
            else:
                unknown.append(word)
        if out:
            lines.append(out)
    if unknown:
        names = ", ".join(list(dict.fromkeys(unknown))[:5])
        raise ValueError(
            f"Singing synthesis reads Mandarin lyrics and vocables such as oh or la for now. Edit these words: {names}"
        )
    if not lines:
        raise ValueError("No Mandarin lyrics to sing")
    return lines


def words(notes):
    """ROSVOT JSON notes grouped by word: [[(start, end, pitch), ...], ...], rests left out."""
    grouped, current, index = [], [], None
    for note in notes:
        if not note.get("pitch"):
            continue
        if note.get("word_index") != index and current:
            grouped.append(current)
            current = []
        index = note.get("word_index")
        current.append((float(note["start"]), float(note["end"]), int(note["pitch"])))
    if current:
        grouped.append(current)
    return grouped


def _phrases(groups):
    """Word groups split where the singer rests for at least REST seconds."""
    phrases, current = [], []
    for group in groups:
        if current and group[0][0] - current[-1][-1][1] >= REST:
            phrases.append(current)
            current = []
        current.append(group)
    if current:
        phrases.append(current)
    return phrases


def _spread(groups, sung):
    """Notes with tokens for one run of words and syllables of any two lengths.

    Equal counts pair one to one. With more syllables than words a word's notes are
    shared out, splitting its first note when it has too few; with fewer, the words left
    over hold the previous syllable.
    """
    out = []
    count, total = len(groups), len(sung)
    if total < count:
        # Syllable j starts on word j * count / total, so the first word always sings.
        owners = {j * count // total: j for j in range(total)}
    for i, group in enumerate(groups):
        if total < count:
            mine = [sung[owners[i]]] if i in owners else []
        else:
            mine = sung[i * total // count : (i + 1) * total // count]
        if not mine:
            token = out[-1][3] if out else "<SP>"
            out.extend((s, e, p, token, 3 if out else 1) for s, e, p in group)
            continue
        notes = list(group)
        while len(notes) < len(mine):
            # Split the longest note in two until every syllable has one.
            k = max(range(len(notes)), key=lambda j: notes[j][1] - notes[j][0])
            s, e, p = notes[k]
            notes[k : k + 1] = [(s, (s + e) / 2, p), ((s + e) / 2, e, p)]
        share = len(notes) / len(mine)
        for j, (s, e, p) in enumerate(notes):
            owner = min(int(j / share), len(mine) - 1)
            first = j == 0 or min(int((j - 1) / share), len(mine) - 1) != owner
            out.append((s, e, p, mine[owner][1], 2 if first else 3))
    return out


def align(notes, lines):
    """Every sung note with its token and type, lyric lines matched to phrases when they agree."""
    groups = words(notes)
    if not groups:
        raise ValueError("No sung notes found in this track")
    phrases = _phrases(groups)
    if len(phrases) == len(lines):
        out = []
        for phrase, line in zip(phrases, lines):
            out.extend(_spread(phrase, line))
        return out
    return _spread(groups, [s for line in lines for s in line])


# The model gives every note at least one 20 ms frame per phone; shorter notes are merged.
SHORTEST = 0.04


def _settle(tokens, pitches, types, durations):
    """Fold notes shorter than SHORTEST into a neighbour, keeping the total length."""
    rows = [list(row) for row in zip(tokens, pitches, types, durations)]
    i = 0
    while i < len(rows):
        token, _, kind, duration = rows[i]
        phones = len(token.split("-")) + 1 if token.startswith("en_") else 1
        if duration >= SHORTEST * phones or len(rows) == 1:
            i += 1
            continue
        nxt = rows[i + 1] if i + 1 < len(rows) else None
        if i > 0 and (kind != 2 or nxt is None or nxt[0] != token or nxt[2] != 3):
            # A held note or rest joins what came before; an onset is kept by taking time from it.
            if kind == 2 and rows[i - 1][3] > SHORTEST * phones + SHORTEST:
                need = SHORTEST * phones - duration
                rows[i - 1][3] -= need
                rows[i][3] += need
                i += 1
                continue
            rows[i - 1][3] += duration
            del rows[i]
            continue
        if nxt is not None:
            # A syllable's first note absorbs the next note, which holds the same syllable or is a rest.
            rows[i][3] += nxt[3]
            del rows[i + 1]
            continue
        i += 1
    return [list(column) for column in zip(*rows)]


def segments(placed, length, language="Mandarin", limit=SEGMENT_SECONDS):
    """SoulX-Singer target segments over the song's timeline from aligned notes.

    Segments break at rests and last at most about `limit` seconds; gaps inside a
    segment become `<SP>` rests. `length` is the song's length in seconds.
    """
    groups, current = [], []
    for note in placed:
        if current and (
            note[0] - current[-1][1] >= REST and note[1] - current[0][0] > limit / 2 or note[1] - current[0][0] > limit
        ):
            groups.append(current)
            current = []
        current.append(note)
    if current:
        groups.append(current)
    result = []
    for number, group in enumerate(groups):
        start = max(0.0, group[0][0] - 0.1)
        if result:
            start = max(start, result[-1]["time"][1] / 1000)
        nxt = groups[number + 1][0][0] if number + 1 < len(groups) else length
        end = min(nxt, group[-1][1] + 0.1, length)
        tokens, pitches, types, durations = ["<SP>"], [0], [1], [group[0][0] - start]
        cursor = group[0][0]
        for s, e, p, token, kind in group:
            if s - cursor > 0.02:
                tokens.append("<SP>"), pitches.append(0), types.append(1), durations.append(s - cursor)
            elif s < cursor:
                s = cursor
            tokens.append(token), pitches.append(p), types.append(kind), durations.append(max(e - s, 0.01))
            cursor = max(cursor, e)
        if end - cursor > 0.02:
            tokens.append("<SP>"), pitches.append(0), types.append(1), durations.append(end - cursor)
        tokens, pitches, types, durations = _settle(tokens, pitches, types, durations)
        end = start + sum(durations)
        result.append({
            "index": f"vocal_{round(start * 1000)}_{round(end * 1000)}",
            "language": language,
            "time": [round(start * 1000), round(end * 1000)],
            "duration": " ".join(f"{d:.3f}" for d in durations),
            "text": " ".join(t if t == "<SP>" else t.split("_", 1)[1] for t in tokens),
            "phoneme": " ".join(tokens),
            "note_pitch": " ".join(map(str, pitches)),
            "note_type": " ".join(map(str, types)),
        })
    return result


def reference(segments_list, seconds=(6.0, 16.0)):
    """The segment that best serves as a voice reference: sung and between 6 and 16 s.

    Returns the segment re-timed to start at zero, with its place in the song in seconds.
    """
    def sung(segment):
        types = segment["note_type"].split()
        return sum(t != "1" for t in types)

    def length(segment):
        return (segment["time"][1] - segment["time"][0]) / 1000

    fitting = [s for s in segments_list if seconds[0] <= length(s) <= seconds[1]] or segments_list
    best = max(fitting, key=lambda s: (sung(s), length(s)))
    start, end = best["time"][0] / 1000, best["time"][1] / 1000
    timed = {**best, "time": [0, best["time"][1] - best["time"][0]], "index": "reference"}
    return timed, start, end
