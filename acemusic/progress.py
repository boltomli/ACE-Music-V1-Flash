"""Progress of one long Studio task, written where the service reads it.

A task is a list of steps (for example "transcribe" then "filter"). Each step reports
the chunks the model has finished, as the audio.cpp server counts them, so the page can
draw a bar from work done instead of time. A step that cannot count its chunks reports
none, and the page shows its name and the elapsed time without a percentage.
"""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import threading
import time

FILE = "progress.json"

_local = threading.local()


class Progress:
    def __init__(self, path, kind, steps):
        # steps: [(name, weight)]; a step's share of the bar is its weight over the total.
        self.path = Path(path)
        self.kind = kind
        self.steps = [name for name, _ in steps]
        total = sum(weight for _, weight in steps) or 1
        self.weights = [weight / total for _, weight in steps]
        self.index = -1
        self.started = time.time()
        self.lock = threading.Lock()
        self.step_started = self.started
        self.done = self.total = None
        self.stage = None
        self.outer = (0, 1)
        self.lead = None
        # "chunk" for chunks, windows or segments of the audio, which take about the same
        # time each; "phase" for a model's fixed stages, which do not, so nothing is
        # estimated from them. `advanced` is when the count last moved.
        self.unit = None
        self.advanced = self.started

    def step(self, name, lead=None):
        """Begin a step named in the list; its chunks start again from zero.

        `lead` is (stage, share) for a model that first runs a short loop of its own, such
        as a VAD pass before recognition: that stage fills the first `share` of the step
        and the model's main loop the rest, so the bar never goes back.
        """
        with self.lock:
            self.index = self.steps.index(name)
            self.step_started = self.advanced = time.time()
            self.done = self.total = self.stage = self.unit = None
            self.outer = (0, 1)
            self.lead = lead
            self._write()

    def pieces(self, index, count):
        """The step runs the model `count` times (pieces of a long track); this is piece `index`."""
        with self.lock:
            self.outer = (index, max(count, 1))
            self.done = self.total = None
            self.advanced = time.time()
            self._write()

    def chunks(self, done, total, stage=None, unit="chunk"):
        """The model has finished `done` of `total` chunks (or phases) of the current piece."""
        with self.lock:
            if total and total > 0:
                counted = max(0, min(int(done), int(total))), int(total)
                if counted != (self.done, self.total) or (stage or self.stage) != self.stage:
                    self.advanced = time.time()
                self.done, self.total = counted
                self.unit = unit
            self.stage = stage or self.stage
            self._write()

    def fraction(self):
        """Work done over the whole task, or None while the current step cannot count."""
        if self.index < 0:
            return 0.0
        piece, count = self.outer
        inner = self.done / self.total if self.total else None
        if inner is not None and self.lead:
            stage, share = self.lead
            inner = inner * share if self.stage == stage else share + inner * (1 - share)
        if inner is None and piece == 0:
            within = None
        else:
            within = (piece + (inner or 0.0)) / count
        before = sum(self.weights[: self.index])
        if within is None:
            # A later step that has not counted yet keeps the bar at the steps already done.
            return round(before, 4) if self.index > 0 else None
        return round(before + self.weights[self.index] * within, 4)

    def snapshot(self):
        piece, count = self.outer
        return {
            "kind": self.kind,
            "steps": self.steps,
            "step": self.steps[self.index] if self.index >= 0 else None,
            "step_index": self.index,
            "stage": self.stage,
            "done": self.done,
            "total": self.total,
            "piece": piece + 1 if count > 1 else None,
            "pieces": count if count > 1 else None,
            "fraction": self.fraction(),
            "started": round(self.started, 3),
            "step_started": round(self.step_started, 3),
            "unit": self.unit,
            "advanced": round(self.advanced, 3),
            "updated": round(time.time(), 3),
        }

    def _write(self):
        temp = self.path.with_name(f".{self.path.name}.{os.getpid()}.{threading.get_ident()}")
        try:
            temp.write_text(json.dumps(self.snapshot()), encoding="utf-8")
            os.replace(temp, self.path)
        except OSError:
            temp.unlink(missing_ok=True)

    def close(self):
        # Windows refuses to delete a file the service is reading at that moment. A file
        # left behind is harmless: it is read only while a task runs, and the next replaces it.
        for attempt in range(5):
            try:
                self.path.unlink(missing_ok=True)
                return
            except OSError:
                time.sleep(0.05 * (attempt + 1))


@contextmanager
def track(directory, kind, steps):
    """Report a task's progress in `directory/progress.json` while the block runs."""
    progress = Progress(Path(directory) / FILE, kind, steps)
    previous = getattr(_local, "current", None)
    _local.current = progress
    try:
        yield progress
    finally:
        _local.current = previous
        progress.close()


def current():
    """The progress of the task running on this thread, or None."""
    return getattr(_local, "current", None)
