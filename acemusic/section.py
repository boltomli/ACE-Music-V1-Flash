"""Replace part of a finished song: coordinates, joins and the files a replacement needs.

``[start, end)`` of the source becomes ``frames`` new frames, so one operation replaces a section
(``frames`` equal to its length), inserts music (``start == end``) and cuts a part out
(``frames == 0``). The language model writes the new music tokens after the kept ones, and the
tokens after the section stay. The DiT then renders the new frames in one pass with up to
``CONTEXT`` kept frames on each side. It also renders ``MARGIN`` frames of the kept music next to
each join again, which blends the two. All other audio is the source's own samples.
"""

from dataclasses import dataclass

import numpy as np

from .timeline import CONTEXT, FRAME_RATE, SAMPLES_PER_FRAME

MARGIN = 16  # frames rendered again on each side of the section, as Timeline's redo
FADE = 960  # samples (20 ms) from the source's audio to the decoder's at the outer edge of a margin
FILE = "section.npz"


@dataclass(frozen=True)
class Section:
    """Frame positions in the source (``start``, ``end``, ``total``) and the new length ``frames``."""

    start: int
    end: int
    frames: int
    total: int

    @classmethod
    def at(cls, seconds: float, until: float, length: float | None, total: int, limit: int):
        """The section between two times. Positions fall on pairs of frames, the DiT's patches."""
        for value in (seconds, until, length or 0):
            if not np.isfinite(value) or value < 0:
                raise ValueError("Section times must be zero or more seconds")
        duration = total / FRAME_RATE
        if seconds > until:
            raise ValueError("The section ends before it starts")
        if until > duration + 0.08:
            raise ValueError(f"The section ends after the song, which has {duration:.2f} seconds")

        def pair(value):
            # The end of a song of odd length counts as a whole position.
            return total if value >= duration - 0.02 else min(round(value * FRAME_RATE / 2) * 2, total)

        start, end = pair(seconds), pair(until)
        frames = end - start if length is None else round(length * FRAME_RATE / 2) * 2
        if start == end and not frames:
            raise ValueError("Choose a section of at least 0.08 seconds, or give the length of the music to insert")
        if frames and not start:
            # The model writes forwards: an opening made without the song sounds like another song.
            raise ValueError("New music needs some of the song before it. The start can only be cut")
        if not start + frames + total - end:
            raise ValueError("Nothing of the song would be left")
        if total - end + start + frames > limit:
            raise ValueError(f"The song would be longer than {limit // FRAME_RATE} seconds")
        if start % 2:
            # Only the end of the song can be odd: music added there starts at the pair before it.
            start -= 1
            frames += 1
        return cls(start, end, frames, total)

    @property
    def before(self):
        """Frames of the margin before the section."""
        return 0 if self.cut_edge else min(MARGIN, self.start)

    @property
    def after(self):
        """Frames of the margin after the section."""
        return 0 if self.cut_edge else min(MARGIN, self.total - self.end)

    @property
    def cut_edge(self):
        """A part cut from the start or the end of the song leaves no join to render."""
        return not self.frames and (self.start == 0 or self.end == self.total)

    def files(self, latent: np.ndarray, pcm: np.ndarray) -> dict:
        """What the source has to provide after the section and at the first join."""
        kept = (self.start - self.before) * SAMPLES_PER_FRAME
        rest = (self.end + self.after) * SAMPLES_PER_FRAME
        return {
            "latent": latent[self.end :],
            "head": pcm[kept : kept + FADE],
            "lead": pcm[rest - FADE : rest] if self.after else pcm[:0],
            "rest": pcm[rest:],
        }


def render_plan(section: dict, latent: np.ndarray, after: np.ndarray) -> dict:
    """The one DiT window of a replacement, from the kept latents before and after it."""
    start, frames = section["start"], section["frames"]
    begin = max(0, start - CONTEXT)
    tail = after[:CONTEXT]
    return {
        "begin": begin,
        "end": start + frames + len(tail),
        "reference": latent[begin:start],
        "tail": tail,
    }


def join(section: dict, decoded: np.ndarray, begin: int, files: dict) -> np.ndarray:
    """The decoder's audio between the kept parts, faded into the source's own at both edges."""
    first = (section["start"] - section["before"] - begin) * SAMPLES_PER_FRAME
    last = (section["start"] + section["frames"] + section["after"] - begin) * SAMPLES_PER_FRAME
    audio = decoded[first:last].astype(np.float32, copy=True)
    rise = np.linspace(0, 1, FADE, dtype=np.float32)[:, None]
    if section["before"]:
        audio[:FADE] = audio[:FADE] * rise + files["head"] * (1 - rise)
    if len(files["lead"]) == FADE:  # a recording can end inside its last frame
        audio[-FADE:] = audio[-FADE:] * (1 - rise) + files["lead"] * rise
    return audio


def soften(pcm: np.ndarray, *, start: bool) -> np.ndarray:
    """A short fade where a cut made a new start or end of the song."""
    pcm = np.array(pcm, dtype=np.float32)
    size = min(FADE, len(pcm))
    if size:
        rise = np.linspace(0, 1, size, dtype=np.float32)[:, None]
        if start:
            pcm[:size] *= rise
        else:
            pcm[-size:] *= rise[::-1]
    return pcm
