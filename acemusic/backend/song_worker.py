"""The other end of Flash's language-model worker for YuE2 and ACE-Step 1.5.

``pytorch/lm_song.py`` is the process. Like Flash's pipeline this starts it, sends it one job at a
time, cancels a job and reads what is left of its answer, and starts it again after it has ended.
"""

from dataclasses import dataclass
from queue import Empty
import subprocess
import sys
from uuid import uuid4

from ..host.failure import FOLLOWS
from ..host.logging_setup import get_logger
from ..process import Worker

log = get_logger("song-lm")
# How often a waiting song looks whether somebody cancelled it.
LOOK_SECONDS = 0.1


@dataclass(frozen=True)
class Sampling:
    """The tokens ``allowed``, and the one that ``end``s the answer, drawn as the model wants it."""

    allowed: range
    max_tokens: int
    seed: int
    end: int | None = None
    min_tokens: int = 0
    temperature: float = 1.0
    top_p: float = 1.0
    top_k: int = 0
    penalty: float = 1.0  # For tokens among the last ``window`` ones, once for each time.
    window: int = 0

    def job(self):
        """For the worker, with the ids that are not allowed as the two ranges it can mask.

        The end may lie among the allowed ids, right before them, or above them.
        """
        first, stop, end = self.allowed.start, self.allowed.stop, self.end
        if end is None or end in self.allowed:
            below, above = (0, first - 1), stop
        elif end == first - 1:
            below, above = (0, end - 1), stop
        elif end >= stop and first == 0:
            below, above = (stop, end - 1), end + 1
        else:
            raise ValueError("These tokens need more than two masked ranges")
        return dict(
            block=list(below) if below[0] <= below[1] else None,
            above=above,
            end=end,
            min_tokens=self.min_tokens,
            max_tokens=self.max_tokens,
            seed=self.seed,
            temperature=self.temperature,
            top_p=self.top_p,
            top_k=self.top_k,
            penalty=self.penalty,
            window=self.window,
        )


def cancel(process, key, packets):
    """End a job and read the rest of its answer, or the next job would get these tokens.

    Whether the process is still good for the next one.
    """
    try:
        process.send({"control": "cancel", "job_id": key})
    except (OSError, ValueError):
        pass  # It has ended. The reader says so.
    while True:
        reply = packets.get()
        if isinstance(reply, Exception) or reply["event"] in ("error", "result"):
            return not isinstance(reply, Exception) and reply["event"] == "result"


def reason(process, message):
    """As in Flash's pipeline: where a message only says that the engine ended, its log says why."""
    return FOLLOWS.search(message) and process.cause() or message


class SongWorker:
    """One worker process. ``command`` are its arguments, ``logfile`` takes its diagnostics."""

    def __init__(self, command, logfile):
        self.command, self.logfile = command, logfile
        self.process = None
        self.asleep = False

    @property
    def running(self):
        return self.process is not None and self.process.process.poll() is None

    def start(self):
        self.close()
        self.logfile.parent.mkdir(parents=True, exist_ok=True)
        self.process = Worker(self.command, self.logfile, quiet=True, name="lm")
        try:
            self.process.wait_ready()
        except RuntimeError as error:
            message = reason(self.process, str(error))
            self.close()
            raise RuntimeError(message) from error
        except BaseException:
            self.close()
            raise

    def write(self, prompt, sampling, on_tokens=None, cancelled=None):
        """The tokens after ``prompt``. ``on_tokens`` gets them as they come and may raise."""
        key, tokens = uuid4().hex, []
        # The service may close this from another thread while a song is being written.
        process = self.process
        process.send(dict(job_id=key, cancel=key, prompt=list(prompt), sampling=sampling.job()))
        packets, reader = process.stream()
        open_job, failed = True, False
        try:
            while True:
                if cancelled is not None and cancelled():
                    raise InterruptedError
                try:
                    reply = packets.get(timeout=LOOK_SECONDS)
                except Empty:
                    continue
                if isinstance(reply, Exception):
                    open_job, failed = False, True
                    raise RuntimeError(reason(process, str(reply))) from reply
                if reply["event"] == "error":
                    open_job, failed = False, True
                    raise RuntimeError(reason(process, reply["message"]))
                if reply["event"] == "result":
                    open_job = False
                    return tokens
                if reply["event"] == "delta":
                    tokens.extend(reply["ids"])
                    if on_tokens is not None:
                        on_tokens(reply["ids"])
        finally:
            if open_job:
                failed = not cancel(process, key, packets)
            reader.join()
            if failed:
                # With a dead engine the process ends by itself, a moment later. Nobody may ask it again.
                self.close()

    def sleep(self, asleep):
        """Move the weights to the computer's memory, or back to the card."""
        if asleep == self.asleep:
            return
        self.process.send({"sleep": asleep})
        while (reply := self.process.read())["event"] != "result":
            if reply["event"] == "error":
                raise RuntimeError(reason(self.process, reply["message"]))
        self.asleep = asleep

    def close(self):
        worker, self.process, self.asleep = self.process, None, False
        if worker is not None:
            worker.close()


def command(checkpoint, *, bits, context, cache, share, sleeps):
    """How Flash starts its worker, with the module for these models."""
    arguments = [
        sys.executable, "-m", "acemusic.backend.pytorch.lm_song",
        "--checkpoint", str(checkpoint.path),
        "--model", checkpoint.name,
        "--bits", str(bits),
        "--careful", str(checkpoint.careful),
        "--context", str(context),
        "--kv-cache-memory-bytes", str(int(cache)),
        "--gpu-memory-utilization", str(share),
        *(["--sleeps"] if sleeps else []),
    ]  # fmt: skip
    log.debug("language model: {}", subprocess.list2cmdline(arguments))
    return arguments
