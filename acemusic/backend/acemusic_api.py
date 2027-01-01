"""Songs made by the ACE Music API (https://acemusic.ai/api-docs/), with the user's own key.

Nothing is loaded here: a song is one task of the service. Each task is billed once, so its
idempotency key and its body are written to the song's folder before they are sent. A lost
connection, a pause or a restart then goes on with the same task and never pays twice.

The key is read for each request from the file the settings page writes, else from
``ACE_API_KEY``. It is sent to the API's address alone and never logged, saved or returned.
"""

from io import BytesIO
import json
import os
from pathlib import Path
import re
import ssl
from threading import Thread
from time import monotonic, time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener
from uuid import uuid4

import numpy as np

from ..host.logging_setup import get_logger
from .whole_song import WholeSong, assignment, audio_options

log = get_logger("api")

MODEL = "acemusic-api"
VERSIONS = ("acemusic1.0", "acemusic1.1-preview")
SCORES = ("acemusic1.1-preview",)  # the versions that follow a given score
ADDRESS = "https://api.acemusic.ai"
RATE = 48000
POLL = 5.0
# A key names its task for 24 hours; a request older than that could be billed again.
KEY_LIFETIME = 23 * 3600
SILENCE = 30 * 60  # give up waiting, and pause the song, after this long without an answer
LARGEST = 512 * 2**20
# The last frames of an MP3 that is still arriving are not whole yet.
UNSETTLED = 4 * 1152


class Refused(Exception):
    """An answer of the API that is not a success."""

    def __init__(self, status, error):
        message = error.get("message") or f"The ACE Music API answered {status}"
        # What the user can put right is said in the page's language.
        if status == 401 and error.get("type") != "missing" or error.get("code") in ("key_disabled", "key_revoked"):
            message = "The ACE Music API does not accept this key"
        elif status == 402:
            message = "The ACE Music API balance is too low for this song. Top it up and try again"
        super().__init__(message)
        self.status = status
        wait = error.get("retry_after_sec")
        self.wait = float(wait) if isinstance(wait, (int, float)) and 0 <= wait <= 3600 else None
        self.retryable = error.get("retryable", status == 429 or status >= 500) is True


class Unreachable(Exception):
    """The task exists, but its song cannot be fetched now."""


class _NoRedirect(HTTPRedirectHandler):
    """The API does not redirect; following one would carry the key to another address."""

    def redirect_request(self, *_):
        return None


def _tls():
    context = ssl.create_default_context()
    # A standalone Python can look for certificates where this system keeps none.
    if not context.cert_store_stats()["x509_ca"] and not ssl.get_default_verify_paths().capath:
        import certifi

        context.load_verify_locations(certifi.where())
    return context


def address():
    base = os.environ.get("ACE_API_BASE_URL", "").strip().rstrip("/") or ADDRESS
    parts = urlsplit(base)
    if parts.scheme != "https" and parts.hostname not in ("127.0.0.1", "localhost"):
        raise ValueError("ACE_API_BASE_URL must start with https://")
    return base


def api_key():
    try:
        saved = json.loads(Path(os.environ["ACEMUSIC_KEYS"]).read_text(encoding="utf-8"))["acemusic"]
    except (KeyError, OSError, ValueError, TypeError):
        saved = None
    return str(saved or os.environ.get("ACE_API_KEY") or "").strip()


def sung(lyrics):
    """Whether any line is to be sung: section tags alone make an instrumental."""
    return any(re.sub(r"\[[^\]]*\]", "", line).strip() for line in lyrics.splitlines())


def decode(data):
    """Stereo float samples at 48 kHz, or None before the first whole frame."""
    import soundfile

    try:
        pcm, rate = soundfile.read(BytesIO(data), dtype="float32", always_2d=True)
    except soundfile.LibsndfileError:
        return None
    if rate != RATE:
        from math import gcd

        from scipy.signal import resample_poly

        step = gcd(RATE, rate)
        pcm = resample_poly(pcm, RATE // step, rate // step, axis=0).astype("f4")
    return np.repeat(pcm, 2, axis=1) if pcm.shape[1] == 1 else pcm[:, :2]


class Live:
    """The MP3 of a song that is still being made, collected as it arrives."""

    def __init__(self, response):
        self.response = response
        self.data = bytearray()
        self.decoded = 0  # bytes behind the last decoded piece
        self.ended = self.closed = False
        Thread(target=self._read, daemon=True, name="api-stream").start()

    def _read(self):
        try:
            while not self.closed and len(self.data) < LARGEST:
                piece = self.response.read1(65536)
                if not piece:
                    break
                self.data += piece
        except Exception as error:  # the finished song replaces whatever is missing
            log.info("the playback stream ended early: {}", type(error).__name__)
        finally:
            self.ended = True
            self.response.close()

    def samples(self, start):
        """New samples from ``start`` on. Decoding a whole song again takes well under 0.1 s."""
        ended, size = self.ended, len(self.data)
        if size == self.decoded:
            return None
        pcm = decode(bytes(self.data[:size]))
        self.decoded = size
        if pcm is None:
            return None
        end = len(pcm) if ended else len(pcm) - UNSETTLED
        return pcm[start:end] if end > start else None


def two_voices(score):
    """A score as the service reads it: sections of a Vocal and an Ins block.

    Covers and the scores of Flash are written that way already. An ordinary score that names no
    voice becomes the vocal melody over a resting Ins voice. One with other voices stays as it
    is, and the service says which line it cannot read, at no cost. A melody with no K: line is
    sent in C. A note length or tempo written after the key stays on both voices.
    """
    if re.search(r"(?m)^V:|\[V:", score):
        return score
    # Notes pasted on their own have no key line. ABC reads that melody in C.
    parts = re.split(r"(?m)^(K:.*)$", score, maxsplit=1)
    if len(parts) == 1:
        header, key, body = "", "K:C", parts[0]
    else:
        header, key, body = parts
    # Metre, unit and tempo before the first note belong in the header, even when they
    # were written after the key. Leaving them out would play the notes in the wrong unit.
    prelude, tune = [], []
    for line in body.splitlines():
        stripped = line.strip()
        if not tune and (not stripped or re.match(r"[MLKQ]:", stripped)):
            if stripped:
                prelude.append(stripped)
            continue
        # X: and T: come before the metre in a normal file. They are not notes, and they
        # must not hide an M: or L: when the key line is missing.
        if not tune and re.match(r"[A-Za-z]:", stripped) and not stripped.startswith("P:"):
            continue
        tune.append(line)
    if prelude:
        header = f"{header}\n" + "\n".join(prelude)
    body = "\n".join(tune)
    fields = {m[1]: m[2].strip() for m in re.finditer(r"(?m)^([MLQ]):(.*)$", header)}
    metre = {"C": "4/4", "C|": "2/2"}.get(fields.get("M", "C"), fields.get("M"))
    beats = re.fullmatch(r"(\d+)/(\d+)", metre)
    # The unit an ABC score has when it names none.
    unit = fields.get("L") or ("1/16" if beats and int(beats[1]) / int(beats[2]) < 0.75 else "1/8")
    lines = ["X:1", "T:", f"M:{metre}", f"L:{unit}"]
    lines += [f"Q:{fields['Q']}"] if "Q" in fields else []
    lines += ["V: Vocal", "V: Ins", key]
    vocal, rests = [], []

    def close():
        if vocal:
            lines.extend(["V: Vocal", *vocal, "V: Ins", *rests])
            vocal.clear()
            rests.clear()

    for line in body.splitlines():
        line = line.strip()
        section = re.fullmatch(r"\[?P:\s*([^\]]+?)\s*\]?|%\s*(\w[^%]*)", line)
        if section:
            close()
            lines.append(f"% {(section[1] or section[2]).lower()}")
        elif re.match(r"[MLKQ]:", line):
            vocal.append(line)
            rests.append(line)
        elif line and not re.match(r"[A-Za-z]:|%", line):
            # Every line ends with a bar line there. Double and final ones are plain ones.
            line = line.split("%")[0].strip()
            line += "" if re.search(r"\|\]?$", line) else "|"
            parts = re.split(r'("[^"]*")', line)
            parts[::2] = [re.sub(r"\|[|\]]", "|", part) for part in parts[::2]]
            bars = sum(part.count("|") for part in parts[::2])
            vocal.append("".join(parts))
            if bars:
                rests.append(f"Z{bars}|")
    close()
    return "\n".join(lines) + "\n"


class Pipeline(WholeSong):
    backend = MODEL
    device = "online"

    def __init__(self, version):
        if version not in VERSIONS:
            raise ValueError(f"Unknown ACE Music API model: {version}")
        self.version = version
        self.base = address()
        https = HTTPSHandler(context=_tls())
        self.asking, self.fetching = build_opener(https, _NoRedirect), build_opener(https)

    def describe(self):
        return dict(
            api_model=self.version, streaming=True, supports_score=self.version in SCORES,
            duration_min=30, duration_max=360,
        )

    def normalize(self, values):
        if not api_key():
            raise ValueError("Enter an ACE Music API key first")
        score = values.get("score")
        if score:
            from ..lm.stages import completed_abc_prefix

            if self.version not in SCORES:
                raise ValueError("Only ACE Music V1.1 Preview follows a score")
            if not isinstance(score, str) or not completed_abc_prefix(score):
                raise ValueError("The musical score needs a K: header and at least one complete bar")
            # For a cover in another voice, as Flash moves it.
            from ..cover.transpose import for_voice

            score = for_voice(score.strip(), values)
            if len(score.encode()) > 200_000:
                raise ValueError("The ACE Music API accepts a score of up to 200 KB")
            values = dict(values, abc=False, score=None)
        if values.get("max_duration") not in (None, ""):
            raise ValueError("The ACE Music API does not support a separate maximum duration")
        options = audio_options(values, 30, 360, streaming=values.get("streaming", True))
        if any(options.get(key) is not None for key in ("bpm", "keyscale", "timesignature")):
            raise ValueError("For the ACE Music API, include tempo, key and meter in the description")
        if len(options["caption"]) > 2000:
            raise ValueError("The ACE Music API accepts a description of up to 2000 characters")
        if score:
            options["score"] = score
        # The service chooses these itself.
        for name in ("sampling", "sampler", "steps", "cfg_scale"):
            options.pop(name, None)
        return assignment(options, values.get("batch"), model=MODEL, api_model=self.version)

    def body(self, options):
        params = dict(model=options["api_model"], caption=options["caption"], formats=["flac"])
        if sung(options["lyrics"]):
            params["lyrics"] = options["lyrics"]
        else:
            params["instrumental"] = True
        if options["duration"] is not None:
            params["duration_sec"] = options["duration"]
        if options.get("score"):
            params["abc"] = two_voices(options["score"])
        if options["streaming"]:
            params["stream"] = True
        return dict(capability="song_generate", params=params)

    def call(self, path, body=None, idempotency=None):
        key = api_key()
        if not key:
            raise Refused(401, dict(message="Enter an ACE Music API key first", type="missing", retryable=False))
        headers = {"Authorization": f"Bearer {key}", "User-Agent": "acemusic", "Accept": "application/json"}
        data = None
        if body is not None:
            # The same bytes for every attempt: a key belongs to one body.
            data = json.dumps(body, ensure_ascii=False).encode()
            headers |= {"Content-Type": "application/json", "Idempotency-Key": idempotency}
        try:
            with self.asking.open(Request(self.base + path, data, headers), timeout=30) as response:
                return json.loads(response.read(8 * 2**20))
        except HTTPError as error:
            with error:
                try:
                    found = json.loads(error.read(2**20))["error"]
                    found = dict(found, message=str(found.get("message") or "").replace(key, "…")[:500])
                except (ValueError, KeyError, TypeError, OSError):
                    found = {}
            raise Refused(error.code, found) from None

    def patiently(self, session, ask, giving_up):
        """Ask until there is an answer. Waiting ends at once when the song is paused."""
        pause, silent = POLL, monotonic()
        while not session.cancelled.is_set():
            try:
                return ask()
            except Refused as error:
                if not error.retryable:
                    raise
                # A full queue is an answer: it moves on when another song is done.
                if error.status == 429:
                    silent = monotonic()
                problem, wait = error, error.wait or pause
            except (OSError, ValueError) as error:
                problem, wait = error, pause
            if monotonic() - silent > SILENCE:
                raise giving_up(f"The ACE Music API could not be reached: {problem}") from None
            log.info("asking the ACE Music API again in {:.0f} s: {}", wait, problem)
            session.cancelled.wait(wait)
            pause = min(60, pause * 2)
        raise InterruptedError

    def submit(self, session, file):
        """The song's task, made now or by an earlier attempt that was interrupted."""
        try:
            task = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            task = None
        if task and task.get("id"):
            return task
        if not task or time() - task["created"] > KEY_LIFETIME:
            task = dict(key=str(uuid4()), created=time(), body=self.body(session.options))
            # An earlier task failed after its beginning was played. The stream of this one is
            # another recording, so it is heard once it is finished.
            task["after"] = session.timeline.committed
            part = file.with_suffix(".tmp")
            with part.open("w", encoding="utf-8") as stream:
                json.dump(task, stream, ensure_ascii=False)
                stream.flush()
                os.fsync(stream.fileno())
            part.replace(file)
        reply = self.patiently(
            session, lambda: self.call("/v1/tasks", task["body"], task["key"]), Unreachable
        )
        task["id"] = str(reply["task_id"])
        part = file.with_suffix(".tmp")
        part.write_text(json.dumps(task, ensure_ascii=False), encoding="utf-8")
        part.replace(file)
        # From here on the song is paid for: a crash leaves it paused, ready to go on.
        session.save(status="paused")
        return task

    def open(self, url):
        """A signed link of the result. It needs no key, so none is sent."""
        parts = urlsplit(url)
        if parts.scheme != "https" and parts.hostname != urlsplit(self.base).hostname:
            raise ValueError("The ACE Music API returned an unusable link")
        return self.fetching.open(Request(url, headers={"User-Agent": "acemusic"}), timeout=60)

    def publish(self, session, live):
        pcm = live.samples(session.timeline.committed)
        # Two seconds at a time, and the rest at the end.
        if pcm is None or (len(pcm) < 2 * RATE and not live.ended):
            if pcm is not None:
                live.decoded = 0
            return
        session.append(session.timeline.committed, pcm)
        session.timeline.committed += len(pcm)
        session.save(status="paused")

    def finished(self, session, task):
        """Poll until the song is done, playing it meanwhile where that was asked for."""
        live, asked = None, None
        wanted = session.options["streaming"] and not task.get("after")
        try:
            while not session.cancelled.is_set():
                if asked is None or monotonic() - asked >= POLL:
                    state = self.patiently(session, lambda: self.call(f"/v1/tasks/{task['id']}"), Unreachable)
                    asked = monotonic()
                    if state["status"] in ("succeeded", "failed"):
                        return state
                    if state["status"] == "streaming" and live is None and wanted:
                        try:
                            live = Live(self.open(state["result"]["songs"][0]["stream_url"]))
                        except (OSError, ValueError, KeyError, IndexError, TypeError) as error:
                            # Listening early is a convenience; the finished song still comes.
                            log.info("no playback while the song is made: {}", type(error).__name__)
                if live:
                    self.publish(session, live)
                session.cancelled.wait(0.5 if live else min(1, POLL))
            raise InterruptedError
        finally:
            if live:
                live.closed = True

    def download(self, session, song):
        url = song.get("flac_url") or song.get("wav_url") or song["audio_url"]

        def fetch():
            data = bytearray()
            with self.open(url) as response:
                while piece := response.read(2**18):
                    if session.cancelled.is_set():
                        raise InterruptedError
                    data += piece
                    if len(data) > LARGEST:
                        raise ValueError("The ACE Music API returned too much audio")
            pcm = decode(bytes(data))
            if pcm is None or not len(pcm):
                raise ValueError("The downloaded song could not be read")
            return pcm

        def attempt():
            try:
                return fetch()
            except InterruptedError:
                raise Refused(0, dict(message="paused", retryable=False)) from None
            except HTTPError as error:
                error.close()
                gone = error.code in (404, 410)
                raise Refused(error.code, dict(
                    message="The song is no longer kept by the ACE Music API" if gone else None,
                    retryable=not gone,
                )) from None

        return self.patiently(session, attempt, Unreachable)

    def render(self, session):
        file = session.directory / "api-task.json"
        try:
            for attempt in range(3):
                state = self.finished(session, self.submit(session, file))
                if state["status"] == "succeeded":
                    break
                # A failed task is not billed. Another try is a new task.
                file.unlink()
                error = state.get("error") or {}
                if attempt == 2 or error.get("retryable") is not True:
                    raise RuntimeError(error.get("message") or "The ACE Music API could not make this song")
            result = state["result"]
            for warning in result.get("warnings") or []:
                session.emit("warning", message=str(warning)[:500])
            session.deliver(self.download(session, result["songs"][0]))
        except Unreachable as error:
            self.hold(session, error)
        except Refused as error:
            if session.cancelled.is_set():
                raise InterruptedError from None
            # Nothing was made yet, or it is gone: the song fails and says why. Otherwise it
            # is paid for, and waits for a key that works.
            if not file.is_file() or error.status in (404, 410) or not json.loads(file.read_text("utf-8")).get("id"):
                raise RuntimeError(str(error)) from None
            self.hold(session, error)

    def hold(self, session, error):
        """Pause a song that may already be paid for, so that it can be fetched later."""
        session.emit("error", message=str(error))
        session.cancelled.set()
        raise InterruptedError

    def close(self):
        pass
