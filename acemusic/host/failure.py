"""Why a model process ended: the line of its log that says so.

A model process tells its parent only that it ended. The reason is in what it, vLLM and the
graphics libraries wrote before that, often followed by errors that merely follow from it.
"""

from pathlib import Path
import re

MEMORY = re.compile(
    r"out[ _]of[ _](?:device |gpu |system |host )?memory|OutOf(?:Device|Host)?Memory|bad[ _]alloc|"
    r"cannot allocate memory|insufficient memory|not enough memory|MemoryError|"
    r"no available memory for the cache blocks|less than (?:the )?desired GPU memory utilization|reduce GPU memory used by other processes|"
    r"failed to allocate (?:[\w.-]+ ){0,6}(?:buffer|tensor)|memory allocation of \d+ bytes failed|"
    r"paging file is too small|WinError 1455|"
    r"VK_ERROR_OUT_OF_(?:DEVICE|HOST)_MEMORY|kIOGPUCommandBufferCallbackErrorOutOfMemory",
    re.IGNORECASE,
)
# "(EngineCore pid=94640) ERROR 12-18 07:22:11 [core.py:1586] " before every line of a traceback.
VLLM = re.compile(r"^\(\w+(?: \w+)* pid=\d+\)\s?|^(?:ERROR|CRITICAL|WARNING|INFO) \d\d-\d\d \d\d:\d\d:\d\d \[[^\]]+\]\s?")
# A progress bar ends without a new line, so the next message stands behind it.
BAR = re.compile(r"^.*\d+%\|.*?\[[^\]]*\](?=.)")
ENDED = re.compile(
    r"^(?:[A-Za-z_]\w*\.)*[A-Za-z_]\w*(?:Error|Exception)(?::|$)|"
    r"^Fatal Python error: |^Windows fatal exception: |^\s*what\(\):|"
    r"memory allocation of \d+ bytes failed"
)
# These only say that something else went wrong before.
FOLLOWS = re.compile(
    r"EngineDeadError|Engine core initialization failed|EngineCore encountered an issue|"
    r"model worker exited|worker startup failed|^(?:\w+\.)*(?:CancelledError|BrokenPipeError|ConnectionResetError)"
)
LONGEST = 400
TAIL = 1 << 20


def cause(text: str) -> str | None:
    """The line that names the reason in what a model process wrote, or None."""
    lines, found = [], []
    for line in text.replace("\r", "\n").splitlines():
        before = None
        while before != line:
            before, line = line, VLLM.sub("", line, count=1)
        lines.append(BAR.sub("", line).rstrip())
    for index, line in enumerate(lines):
        if not ENDED.search(line):
            continue
        if FOLLOWS.search(line):
            # What was written after this is told by processes that lost the broken one.
            if found:
                break
            continue
        line = line.strip().removeprefix("what():").strip()
        if line.endswith(":") or re.search(r"\d+ validation errors? for", line):
            # The message begins on the next line.
            line = " ".join([line, *(rest.strip() for rest in lines[index + 1:index + 3])]).strip()
        found.append(line)
    # Memory that ran out is the reason for whatever else failed.
    best = next((line for line in found if MEMORY.search(line)), found[-1] if found else None)
    return best and (best if len(best) <= LONGEST else best[:LONGEST - 1] + "…")


def told(error: Exception) -> str:
    """The message of an error, with its name where the message alone says little: a KeyError's is the key."""
    message = str(error)
    named = message and isinstance(error, (RuntimeError, ValueError, OSError))
    return message if named else f"{type(error).__name__}: {message}".rstrip(": ")


def cause_in(log, start: int = 0) -> str | None:
    """The same for a log file, from the byte where this process began to write."""
    try:
        with Path(log).open("rb") as file:
            size = file.seek(0, 2)
            file.seek(max(start if start <= size else 0, size - TAIL))
            return cause(file.read().decode("utf-8", "replace"))
    except OSError:
        return None
