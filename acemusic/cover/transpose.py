"""Move an ABC score for a cover sung by another voice: the vocal line by octaves, or the whole
score to another key.

A cover follows its score note for note, so the melody stays in the register of whoever sang
the original. SheetSage2 writes the sung pitch, and a male lead sits about an octave below a
female one; given a man's score, the model sings it as a man whatever the description asks.

- ``shift_vocal`` moves the vocal voice by whole octaves and leaves the key, the chords and the
  accompaniment voice as they are.
- ``retime`` gives the score another tempo, and ``melody_only`` takes its chord names out, for a
  remix in another style.
- ``transpose`` moves everything by semitones, as a singer changes key: the K: field, every note
  of every voice, and the chord names, spelled in the new key.
"""

import math
import re

# Tokens in a line of music. Quoted chord names and annotations, "!...!" and "+...+"
# decorations, "[X:...]" inline fields and "(3::2" tuplets come first so their letters
# and colons are not read as notes or repeat bars.
_TOKEN = re.compile(
    r'(?P<quote>"[^"]*")|(?P<deco>![^!\n]*!|\+[^+\n]*\+)|\[(?P<field>[A-Za-z]):(?P<value>[^\]\n]*)\]'
    r"|\(\d+(?::\d*)*|(?P<bar>\||::+)|(?P<acc>\^\^|__|\^|_|=)?(?P<letter>[A-Ga-g])(?P<marks>[,']*)"
)
_FIELD = re.compile(r"^([A-Za-z]):(.*)$")
_VOICE = re.compile(r"^\s*V:\s*(\S+)(.*)$")

LETTERS = "CDEFGAB"
NATURAL = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
ACCIDENTAL = {"^^": 2, "^": 1, "=": 0, "_": -1, "__": -2}
SPELL = {2: "^^", 1: "^", 0: "=", -1: "_", -2: "__"}
# Fifths above C of each letter, and of each mode's tonic relative to its major key.
FIFTHS = {"F": -1, "C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5}
MODES = {
    "": 0,
    "maj": 0,
    "major": 0,
    "ion": 0,
    "m": -3,
    "min": -3,
    "minor": -3,
    "aeo": -3,
    "dor": -2,
    "phr": -4,
    "lyd": 1,
    "mix": -1,
    "loc": -5,
}
_KEY = re.compile(r"^(\s*)([A-G])([#b]?)(\s*)([A-Za-z]*)(.*)$", re.DOTALL)


# --- octaves of the vocal line --------------------------------------------------------------


def _height(letter: str, marks: str) -> int:
    """Octave of a note relative to the uppercase (middle) octave."""
    return (1 if letter.islower() else 0) + marks.count("'") - marks.count(",")


def _spell(letter: str, height: int) -> str:
    if height >= 1:
        return letter.lower() + "'" * (height - 1)
    return letter.upper() + "," * -height


def _inline_voice(value: str):
    parts = value.split(None, 1)
    return (parts[0], parts[1] if len(parts) > 1 else "") if parts else None


def _voices(abc: str) -> list[tuple[str, str]]:
    """Every V: line or inline [V:...] field in order, as ``(id, attributes)``."""
    voices, in_body = [], False
    for line in abc.splitlines():
        voice = _VOICE.match(line)
        if voice:
            voices.append((voice[1], voice[2].partition("%")[0]))
            continue
        field = _FIELD.match(line)
        if field and not line.startswith("|"):
            if field[1] == "K":
                in_body = True
            continue
        if in_body:
            for match in _TOKEN.finditer(line.partition("%")[0]):
                if match["field"] == "V" and (parsed := _inline_voice(match["value"])):
                    voices.append(parsed)
    return voices


def vocal_voice(abc: str):
    """The voice ID that holds the sung melody: a voice named like a vocal, else the first one.

    None when the score declares no voices (one melody line, all of it sung).
    """
    voices = _voices(abc)
    if not voices:
        return None
    for ident, rest in voices:
        text = f"{ident} {rest}".lower()
        if "vocal" in text or "voice" in text:
            return ident
    return voices[0][0]


def _lines_by_voice(abc: str):
    """Each line with whether it is music and the voice active at the start of it."""
    declared = [ident for ident, _ in _voices(abc)]
    current, in_body = None, False
    for line in abc.split("\n"):
        voice = _VOICE.match(line)
        if voice:
            current = voice[1]
            yield line, False, current
            continue
        field = _FIELD.match(line)
        if field and not line.startswith("|"):
            if field[1] == "K" and not in_body:
                # Notes before the first V: line in the body belong to the first voice.
                in_body = True
                current = declared[0] if declared else None
            yield line, False, current
            continue
        start_voice = current
        if in_body:
            for match in _TOKEN.finditer(line.partition("%")[0]):
                if match["field"] == "V" and (parsed := _inline_voice(match["value"])):
                    current = parsed[0]
        yield line, in_body, start_voice


def shift_vocal(abc: str, octaves: int) -> str:
    """The score with its vocal voice moved by ``octaves`` (positive is up); other voices unchanged."""
    if not octaves:
        return abc
    target = vocal_voice(abc)

    lines = []
    for line, music, voice in _lines_by_voice(abc):
        if music:
            active = voice
            body, sep, comment = line.partition("%")

            def note(match):
                nonlocal active
                if match["field"] == "V":
                    if parsed := _inline_voice(match["value"]):
                        active = parsed[0]
                    return match[0]
                if match["letter"] is None or (target is not None and active != target):
                    return match[0]
                height = _height(match["letter"], match["marks"]) + octaves
                return (match["acc"] or "") + _spell(match["letter"], height)

            line = _TOKEN.sub(note, body) + sep + comment
        lines.append(line)
    return "\n".join(lines)


# --- semitones: a new key --------------------------------------------------------------------


class Key:
    """A key signature read from a K: value, and how to spell it after transposition."""

    def __init__(self, value: str):
        match = _KEY.match(value)
        if not match:
            # K:none, K:HP and the like: no signature, nothing to rename.
            self.tonic = None
            self.rest = value
            self.fifths = 0
            return
        self.lead = match[1]
        self.tonic = match[2] + match[3]
        name = match[5].lower()
        if name and not match[6].startswith("=") and (name in MODES or (len(name) >= 3 and name[:3] in MODES)):
            self.gap, self.mode, self.rest = match[4], match[5], match[6]
            mode = MODES.get(name, MODES[name[:3]])
        else:
            self.gap, self.mode, self.rest = "", "", match[4] + match[5] + match[6]
            mode = 0
        self.tonic_fifths = FIFTHS[match[2]] + 7 * {"#": 1, "b": -1, "": 0}[match[3]]
        self.fifths = self.tonic_fifths + mode

    def signature(self) -> dict:
        """Accidental of each letter the key signature sets."""
        sharps, flats = "FCGDAEB", "BEADGCF"
        if self.fifths >= 0:
            return {letter: 1 for letter in sharps[: self.fifths]}
        return {letter: -1 for letter in flats[: -self.fifths]}

    def moved(self, semitones: int) -> "Key":
        """This key a number of semitones higher, spelled with at most six sharps or five flats."""
        key = Key.__new__(Key)
        key.lead = getattr(self, "lead", "")
        key.gap = getattr(self, "gap", "")
        key.mode = getattr(self, "mode", "")
        key.rest = self.rest
        if self.tonic is None:
            key.tonic, key.fifths = None, 0
            return key
        mode = self.fifths - self.tonic_fifths
        fifths = self.fifths + 7 * semitones
        fifths = (fifths + 5) % 12 - 5  # -5 (D♭ major) to 6 (F♯ major)
        key.fifths = fifths
        key.tonic_fifths = fifths - mode
        letter = "FCGDAEB"[(key.tonic_fifths + 1) % 7]
        accidental = (key.tonic_fifths + 1) // 7
        key.tonic = letter + {1: "#", -1: "b", 0: ""}.get(
            accidental, "#" * accidental if accidental > 0 else "b" * -accidental
        )
        return key

    def value(self) -> str:
        return self.rest if self.tonic is None else self.lead + self.tonic + self.gap + self.mode + self.rest


def _steps(old: Key, new: Key, semitones: int) -> int:
    """Letter names moved by the transposition, in the direction and size of the semitones."""
    if old.tonic is None or new.tonic is None:
        steps = round(semitones * 7 / 12)
        return steps
    diff = (LETTERS.index(new.tonic[0]) - LETTERS.index(old.tonic[0])) % 7
    octaves = semitones // 12
    candidates = [diff + 7 * (octaves + k) for k in (-1, 0, 1)]
    return min(candidates, key=lambda steps: abs(steps * 12 / 7 - semitones))


def _move_chord(name: str, semitones: int, steps: int) -> str:
    """A chord name such as "Bb", "F#m7" or "C/E" in the new key; annotations are left alone."""
    text = name[1:-1]
    if not text or text[0] in "^_<>@":
        return name

    def root(match):
        letter, accidental = match[1], {"#": 1, "b": -1, "": 0}[match[2]]
        pitch = NATURAL[letter] + accidental + semitones
        index = LETTERS.index(letter) + steps
        new = LETTERS[index % 7]
        shift = (pitch - NATURAL[new] + 6) % 12 - 6
        # ABC chord symbols take at most one sharp or flat; use a neighbouring letter otherwise.
        while abs(shift) > 1:
            index += 1 if shift > 0 else -1
            new = LETTERS[index % 7]
            shift = (pitch - NATURAL[new] + 6) % 12 - 6
        return new + ("#" if shift > 0 else "b" if shift < 0 else "")

    return '"' + re.sub(r"(?:(?<=^)|(?<=/))([A-G])([#b]?)", root, text) + '"'


def transpose(abc: str, semitones: int) -> str:
    """The whole score a number of semitones higher (negative is lower), in the matching key."""
    if not semitones:
        return abc
    lines = []
    old = new = Key("C")
    steps = _steps(old, old.moved(semitones), semitones)
    voice_keys = {}

    for line, music, voice in _lines_by_voice(abc):
        field = _FIELD.match(line)
        if field and field[1] == "K" and not line.startswith("|"):
            old = Key(field[2])
            new = old.moved(semitones)
            steps = _steps(old, new, semitones)
            voice_keys.clear()
            lines.append("K:" + new.value())
            continue
        if not music:
            lines.append(line)
            continue
        # Each voice keeps the key it last read; a voice line starts a new bar.
        state = voice_keys.setdefault(voice, {"old": old, "new": new, "steps": steps})
        body, sep, comment = line.partition("%")
        lines.append(_transpose_music(body, semitones, state) + sep + comment)
    return "\n".join(lines)


def _transpose_music(body: str, semitones: int, state: dict) -> str:
    read, wrote = {}, {}  # accidentals set earlier in this bar, as read and as written

    def token(match):
        if match["quote"]:
            return _move_chord(match["quote"], semitones, state["steps"])
        if match["field"]:
            if match["field"] == "K":
                state["old"] = Key(match["value"])
                state["new"] = state["old"].moved(semitones)
                state["steps"] = _steps(state["old"], state["new"], semitones)
                read.clear()
                wrote.clear()
                return f"[K:{state['new'].value()}]"
            return match[0]
        if match["bar"]:
            read.clear()
            wrote.clear()
            return match[0]
        if match["letter"] is None:
            return match[0]
        letter = match["letter"].upper()
        height = _height(match["letter"], match["marks"])
        # The sounding pitch: an explicit accidental, else one set earlier in the bar, else the key.
        if match["acc"]:
            read[(letter, height)] = ACCIDENTAL[match["acc"]]
        accidental = read.get((letter, height), state["old"].signature().get(letter, 0))
        pitch = 12 * height + NATURAL[letter] + accidental + semitones
        # Spell it on the letter the key change moves this letter to.
        index = LETTERS.index(letter) + 7 * height + state["steps"]
        new_letter, new_height = LETTERS[index % 7], index // 7
        new_accidental = pitch - 12 * new_height - NATURAL[new_letter]
        if abs(new_accidental) >= 2:
            # A chromatic note far from the key: a single accidental on a neighbouring letter
            # reads better than a double one.
            for candidate in range(index - 1, index + 2):
                cand_letter, cand_height = LETTERS[candidate % 7], candidate // 7
                cand_acc = pitch - 12 * cand_height - NATURAL[cand_letter]
                if -1 <= cand_acc <= 1:
                    new_letter, new_height, new_accidental = cand_letter, cand_height, cand_acc
                    break
        implied = wrote.get((new_letter, new_height), state["new"].signature().get(new_letter, 0))
        prefix = ""
        if new_accidental != implied:
            prefix = SPELL[new_accidental]
            wrote[(new_letter, new_height)] = new_accidental
        return prefix + _spell(new_letter, new_height)

    return _TOKEN.sub(token, body)


# --- a remix: another tempo, a free harmony ---------------------------------------------------


def retime(abc: str, bpm: float | None = None, *, speed: float | None = None) -> tuple[str, float]:
    """The score at ``bpm`` quarter notes a minute, and how many times faster it plays.

    Styles count the same melody differently: a song written at 74 is one at 148 with notes twice
    as long. The melody keeps the pace nearest to its own: of ``bpm``, half and double of it.
    ``speed`` says instead how many times faster the whole score plays.
    """
    from ..options import with_tempo

    tempo = re.search(r"^Q:[ \t]*(\d+)/(\d+)[ \t]*=[ \t]*(\d+(?:\.\d+)?)[ \t]*$", abc, re.M)
    if not tempo:
        raise ValueError("The musical score has no tempo (a line such as Q:1/4=120)")
    old = float(tempo[3]) * 4 * int(tempo[1]) / int(tempo[2])
    if speed is not None:
        return with_tempo(abc, old * speed), speed
    pace = min((1, 0.5, 2), key=lambda factor: abs(math.log(bpm * factor / old)))
    unit = re.search(r"^L:[ \t]*1/(\d+)[ \t]*$", abc, re.M)
    # The bar lines stay, so only these bars can be counted twice as fast or as slow.
    bars = {0.5: ("2/4", "4/4"), 2: ("4/4", "2/4")}.get(pace)
    written = bpm * pace
    if (
        bars
        and unit
        and int(unit[1]) * pace >= 1
        and len(re.findall(r"\bM:", abc)) == 1 == len(re.findall(r"\bL:", abc))
    ):
        counted, count = re.subn(rf"^M:[ \t]*{bars[0]}[ \t]*$", f"M:{bars[1]}", abc, flags=re.M)
        if count:
            abc = counted.replace(unit[0], f"L:1/{int(int(unit[1]) * pace)}")
            written = bpm
    return with_tempo(abc, written), bpm * pace / old


def melody_only(abc: str) -> str:
    """The score without its chord names; annotations such as "^text" stay."""
    lines = []
    for line, music, _ in _lines_by_voice(abc):
        if music:
            body, sep, comment = line.partition("%")
            line = _TOKEN.sub(lambda match: "" if re.match(r'"[A-G]', match["quote"] or "") else match[0], body)
            line += sep + comment
        lines.append(line)
    return "\n".join(lines)
