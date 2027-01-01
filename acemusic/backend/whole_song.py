"""Shared admission, cancellation and PCM publication for whole-song adapters."""

import hashlib
import json

from ..options import validate_options


def audio_options(values, minimum, maximum, *, streaming=False):
    if values.get("score") or values.get("abc") or not values.get("music", True):
        raise ValueError("Select Flash for ABC output or use a supported reference song")
    duration = values.get("duration")
    if duration not in (None, "") and float(duration) == -1:
        duration = None
    options = validate_options(
        {
            **values,
            "abc": False,
            "concurrency": 1,
            "streaming": streaming,
            "duration": duration,
            "sampler": "midpoint",
            "steps": 16,
            "cfg_scale": 1,
        }
    )
    for key in ("duration", "max_duration"):
        seconds = options[key]
        if seconds is None:
            continue
        if not seconds.is_integer() or not minimum <= seconds <= maximum:
            raise ValueError(f"Choose a {key} of {minimum}–{maximum} whole seconds")
        options[key] = int(seconds)
    if options["seed"] >= 2**63:
        raise ValueError("Seed must be less than 2^63")
    return options


def assignment(options, batch, **revision):
    options.update(revision)
    return dict(
        options=options,
        batch_count=int(batch or 1),
        schema=1,
        model_revision=revision,
        group_key=hashlib.sha256(json.dumps(revision, sort_keys=True).encode()).hexdigest(),
        capacity=1,
    )


class WholeSong:
    """A checkpoint contains model-specific intermediate data until all audio is ready."""

    can_initialize = False
    staged = False

    def run(self, session):
        session.status = "running"
        session.emit("status", status="running", seed=session.options["seed"])
        try:
            pcm = self.render(session)
            if session.cancelled.is_set():
                raise InterruptedError
            if pcm is not None:
                session.append(0, pcm)
                session.timeline.committed = len(pcm)
            elif not session.timeline.committed:
                raise ValueError("Empty audio stream")
            session.status = "complete"
        except Exception as error:
            if not (isinstance(error, InterruptedError) and session.cancelled.is_set()):
                # What was heard stays part of the song. The engine says why it ended.
                session.save(status="failed")
                raise
            session.status = "paused"
        finally:
            self.rest()
        session.save()

    def rest(self):
        """Between songs: models that take turns on the card leave it."""
        if self.staged:
            self.close()


class MetalOwner:
    """MLX streams belong to the thread that loaded the model, across assignments."""

    can_initialize = False
    backend = "mlx"
    device = "gpu"

    def __init__(self, factory, *args):
        from concurrent.futures import ThreadPoolExecutor

        self.worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="metal")
        try:
            self.pipeline = self.worker.submit(factory, *args).result()
        except BaseException:
            self.worker.shutdown()
            raise
        self.staged = self.pipeline.staged

    def run(self, session):
        self.worker.submit(self.pipeline.run, session).result()

    def write_words(self, request, cancelled):
        return self.worker.submit(self.pipeline.write_words, request, cancelled).result()

    def close(self):
        try:
            self.worker.submit(self.pipeline.close).result()
        finally:
            self.worker.shutdown()
