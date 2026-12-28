"""One song version on disk: options, token cursor, events and committed audio."""

from copy import deepcopy
import json
from pathlib import Path
import re
from threading import Event, RLock
from time import perf_counter
from uuid import uuid4

import numpy as np

from . import reference
from .lm.contract import MAX_DURATION_SECONDS, code_generation_budget, finish_section_tokens, music_id_count
from .options import validate_options
from .section import FILE as SECTION_FILE, Section, soften
from .timeline import FRAME_RATE, SAMPLE_RATE, SAMPLES_PER_FRAME, Timeline


SOURCE_FILE = "variation.npy"


class Session:
    """Persist a version's exact token cursor, events and committed audio."""

    def __init__(self, root: Path, options: dict, key: str | None = None):
        self.id = key or uuid4().hex
        self.directory = root / self.id
        self.directory.mkdir(exist_ok=True)
        self.options = options
        self.timeline = Timeline(options["redo"], fixed_window=options.get("fixed_window", False))
        self.state = None
        self.events = []
        self.lock = RLock()
        self.listening_lock = RLock()
        self.listening_frames = -1
        self.listening_gain = 1.0
        self.status = "created"
        self.started = perf_counter()
        self.first_pcm = False
        self._last_progress = None
        # The language model's cancel key; only the C++ runtime's native program creates and
        # watches this file. The request itself is kept in memory: ``cancelled``.
        self.cancel = self.directory / "cancel"
        self.cancelled = Event()
        # Set by the pipeline while this version's language-model job runs: forwards a cancel.
        self.on_cancel = None
        self.pcm = self.directory / "audio.f32"
        self.pcm.touch(exist_ok=True)

    def request_cancel(self):
        """Stop this version's generation: its audio loop sees it at once, its language model next."""
        with self.lock:
            if self.cancelled.is_set():
                return
            self.cancelled.set()
            if self.on_cancel is not None:
                self.on_cancel()

    def music_progress(self, count, total, first_window=None, *, finished=False):
        """Only count audio codes. A duration cap alone does not predict an ending."""
        if first_window and self.options.get("streaming", True):
            if self.timeline.committed:
                return
            total = min(first_window, total) if total else first_window
            count = min(count, total)
            stage = "first_window"
        else:
            stage = "music"
        self._report_progress(stage, count, count if finished else total)

    def dit_progress(self, step, total):
        """The scheduler may shorten a cover or start another streaming window."""
        self._report_progress("dit", step, total)

    def _report_progress(self, stage, current, total):
        now = perf_counter()
        last = self._last_progress
        # Match UI polling without sending a message per token. Never skip
        # a change of stage, a new window or the last update.
        if last and last[0] == stage and last[2] == total:
            if current == last[1] or (current > last[1] and current != total and now - last[3] < 0.2):
                return
        self._last_progress = (stage, current, total, now)
        self.emit("generation_progress", stage=stage, current=current, total=total)

    def emit(self, event: str, **fields):
        """Publish contiguous sequence numbers and the time relative to this version."""
        with self.lock:
            entry = dict(
                event=event, id=self.id, seq=len(self.events) + 1, elapsed=perf_counter() - self.started, **fields
            )
            with (self.directory / "events.jsonl").open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")
            self.events.append(entry)

    def save(self):
        """Write recovery data without exposing a partially written cursor."""
        with self.lock:
            state_file = self.directory / "state.npz"
            tmp = self.directory / "state.tmp.npz"
            metadata = json.dumps(
                {
                    "id": self.id,
                    "options": self.options,
                    "state": self.state,
                    "status": self.status,
                    "committed": self.timeline.committed,
                    "retake": self.timeline.retake,
                },
                ensure_ascii=False,
            )
            np.savez(
                tmp,
                metadata=metadata,
                latent=self.timeline.latent,
                pending=self.timeline.pending,
                first_packet_latent=self.timeline.first_packet_latent,
            )
            tmp.replace(state_file)

    @classmethod
    def saved_metadata(cls, checkpoint_path: Path):
        """Read the history header without loading latent or PCM arrays."""
        with np.load(checkpoint_path, allow_pickle=False) as checkpoint:
            return json.loads(checkpoint["metadata"].item())

    @classmethod
    def restore(cls, root: Path, key: str):
        """Load the most recently saved pause or completion point."""
        directory = root / key
        with np.load(directory / "state.npz", allow_pickle=False) as checkpoint:
            saved = json.loads(checkpoint["metadata"].item())
            version = cls(root, saved["options"], key)
            version.state = saved["state"]
            version.timeline.latent = checkpoint["latent"]
            version.timeline.validate_latent()
            version.timeline.pending = checkpoint["pending"]
            # An uploaded song is audio only: no DiT latent stands behind it.
            if saved["committed"] and not len(version.timeline.latent) and not saved["options"].get("upload"):
                # Some snapshots keep the first DiT result only in the worker output.
                if "first_packet_latent" in checkpoint:
                    prefix = checkpoint["first_packet_latent"]
                else:
                    prefix = np.load(directory / "window.npy", allow_pickle=False)
                frames = saved["committed"] // SAMPLES_PER_FRAME
                if prefix.ndim != 2 or prefix.shape[1] != version.timeline.latent_dim or len(prefix) < frames:
                    raise ValueError("stored first-packet latent does not cover the published audio")
                version.timeline.first_packet_latent = prefix[:frames].copy()
        if version.pcm.stat().st_size != saved["committed"] * 8:
            raise ValueError("stored PCM length does not match the saved cursor")
        version.timeline.committed = saved["committed"]
        version.timeline.retake = saved.get("retake", False)
        version.status = saved["status"]
        if version.status == "running":
            version.status = "paused"
        version.events = [json.loads(line) for line in (directory / "events.jsonl").read_text().splitlines()]
        if version.events:
            # Continue the timeline after restart without mixing in offline time.
            version.started = perf_counter() - version.events[-1]["elapsed"]
        version.first_pcm = version.timeline.committed > 0
        return version

    def append(self, start: int, values: np.ndarray, *, retained=False):
        """Append samples once and give the client a seekable absolute range."""
        if not len(values):
            return
        with self.lock, self.pcm.open("ab") as stream:
            if stream.tell() != start * 8:
                raise RuntimeError("PCM append would overwrite the committed prefix")
            # Write the buffer directly: retained PCM can span minutes of a mapped song.
            stream.write(np.ascontiguousarray(values, dtype="<f4"))
        self.emit("audio", start=start, end=start + len(values), sample_rate=SAMPLE_RATE, retained=retained)
        if not retained and not self.first_pcm:
            self.first_pcm = True
            self.emit("first_pcm", samples=len(values))

    def _retake_options(self, seed: int, overrides=None) -> dict:
        """Keep the model settings that produced the saved cursor, including for score edits."""
        options = validate_options({**self.options, **(overrides or {}), "seed": seed})
        # The executor owns these fields. Older recordings can omit them.
        for key in ("loop_depth", "lora", "dit_lora"):
            if key in self.options:
                options[key] = deepcopy(self.options[key])
        return options

    def fork(self, root: Path, seed: int, seconds: float, *, overrides=None):
        """Start a version at an even music-token frame and copy only the immutable prefix."""
        with self.lock:
            if not self.state or self.state["stage"] != "music":
                raise ValueError("audio Retake requires a music-token generation cursor")
            if not 0 <= seconds <= self.timeline.committed / SAMPLE_RATE:
                raise ValueError("cut is outside the committed audio")
            frame = int(seconds * FRAME_RATE) // 2 * 2
            overrides = overrides or {}
            if set(overrides) - {"duration", "max_duration"}:
                raise ValueError("Only duration and max_duration may be overridden in audio Retake")
            if overrides and self.options["abc"]:
                raise ValueError("Duration overrides currently require audio-only Retake")
            options = self._retake_options(seed, overrides)
            if overrides:
                limit = options["duration"] or options["max_duration"] or MAX_DURATION_SECONDS
                if code_generation_budget(limit) <= frame:
                    raise ValueError("The new duration must extend beyond the retained audio")
            samples = self.timeline.committed
            if self.pcm.stat().st_size != samples * 8:
                raise ValueError("stored PCM length does not match the saved cursor")
            # Timeline copies just its overlap. The rest of the discarded tail need not be read.
            pcm = np.memmap(self.pcm, mode="r", dtype="<f4", shape=(samples, 2)) if samples else np.empty((0, 2), "<f4")
            branch = self._branch(root, options)
            branch.timeline = self.timeline.fork(frame, pcm)
            branch.append(0, pcm[: branch.timeline.committed], retained=True)
            del pcm
            branch.state = self._music_state()
            if overrides and options["duration"] is not None:
                branch.state["retake_plan_duration"] = options["duration"]
            raw = branch.state["music_tokens"][:frame]
            # Preserve actual token IDs, including any non-music separators in the prefix.
            position = music_id_count(branch.state["ids"], *branch.state["music_id_range"], frame)
            branch.state["ids"] = branch.state["ids"][:position]
            branch.state["music_tokens"] = raw
            branch.state.pop("lm_complete", None)
            branch._announce()
            branch.emit(
                "fork", source=self.id, cut_frame=frame, seconds=frame / FRAME_RATE, seed=branch.options["seed"]
            )
            branch.save()
            return branch

    def _music_state(self) -> dict:
        """A copy of the state without what only this version's own rendering needed."""
        own = ("section", "section_retries", "no_end", "voice_retries", "variation_strength")
        return {key: deepcopy(value) for key, value in self.state.items() if key not in own}

    def _announce(self):
        """Report the plan and score a new version keeps."""
        self.emit("plan", text=self.state.get("plan", ""))
        self.emit("metadata", metadata=self.state.get("metadata", {}))
        if self.state.get("abc"):
            self.emit("abc", text=self.state["abc"])
            self.emit("stage_end", stage="abc", reason="retained")

    def _whole_latent(self) -> np.ndarray:
        """The latent of a finished song, one row for every music token."""
        state, latent = self.state or {}, self.timeline.latent
        finished = state.get("stage") == "music" and state.get("lm_complete") and not state.get("section")
        if not finished or not len(latent) or len(latent) != len(state["music_tokens"]):
            raise ValueError("This needs a finished song")
        return latent

    def replace(
        self, root: Path, seed: int, seconds: float, until: float, length: float | None, next_line: int | None = None
    ):
        """Start a version with the music between two times replaced, lengthened or left out.

        ``next_line`` is the line of the lyrics, from 1, that the kept music after the section
        starts with. The language model then reads that music and its words too.
        """
        with self.lock:
            latent = self._whole_latent()
            samples = self.timeline.committed
            if self.pcm.stat().st_size != samples * 8:
                raise ValueError("stored PCM length does not match the saved cursor")
            section = Section.at(seconds, until, length, len(latent), MAX_DURATION_SECONDS * FRAME_RATE)
            branch = self._branch(root, self._retake_options(seed))
            state = branch.state = self._music_state()
            tokens, ids, span = state["music_tokens"], state["ids"], state["music_id_range"]
            head, rest = (music_id_count(ids, *span, frame) for frame in (section.start, section.end))
            state["section"] = dict(
                start=section.start, frames=section.frames, before=section.before, after=section.after,
                ids=ids[rest:], tokens=tokens[section.end :], next_line=next_line,
            )  # fmt: skip
            state.update(ids=ids[:head], music_tokens=tokens[: section.start])
            total = section.start + section.frames + section.total - section.end
            if state.get("condition"):
                state["condition"]["duration_seconds"] = total / FRAME_RATE
            if branch.options.get("duration"):
                branch.options["duration"] = total / FRAME_RATE
            state.pop("lm_complete", None)
            if not section.frames:
                # Nothing to write: the kept tokens are the whole song.
                finish_section_tokens(state)
                state["lm_complete"] = True
            pcm = np.memmap(self.pcm, mode="r", dtype="<f4", shape=(samples, 2))
            np.savez(branch.directory / SECTION_FILE, **section.files(latent, pcm))
            kept = pcm[: (section.start - section.before) * SAMPLES_PER_FRAME]
            if section.cut_edge and section.start:
                kept = soften(kept, start=False)
            branch.append(0, kept, retained=True)
            branch.timeline.committed = len(kept)
            branch.timeline.latent = latent[: section.start].copy()
            del pcm, kept
            branch._announce()
            branch.emit(
                "fork",
                source=self.id,
                cut_frame=section.start,
                seconds=section.start / FRAME_RATE,
                until=section.end / FRAME_RATE,
                length=section.frames / FRAME_RATE,
                seed=branch.options["seed"],
            )
            branch.save()
            return branch

    def rerender(self, root: Path, seed: int, strength: float | None = None):
        """Start a version with this song's music tokens and all of its audio made again.

        A ``strength`` below 1 starts from this song's latent with that share of noise.
        """
        if strength is not None and not 0 < strength <= 1:
            raise ValueError("Variation strength must be above 0 and at most 1")
        with self.lock:
            state = self.state or {}
            if state.get("stage") != "music" or not state.get("lm_complete") or not state.get("music_tokens"):
                raise ValueError("Rendering again requires a song whose music tokens are complete")
            branch = self._branch(root, self._retake_options(seed))
            branch.state = self._music_state()
            if strength is not None and strength < 1:
                np.save(branch.directory / SOURCE_FILE, self._whole_latent(), allow_pickle=False)
                branch.state["variation_strength"] = strength
            branch._announce()
            extra = {} if strength is None else {"strength": strength}
            branch.emit(
                "fork", source=self.id, cut_frame=0, seconds=0.0, seed=branch.options["seed"], rerender=True, **extra
            )
            branch.save()
            return branch

    def fork_score(self, root: Path, seed: int, prefix: str):
        """Reuse the model's own ABC prefix and regenerate its dependent audio."""
        with self.lock:
            if not self.state or not self.state.get("condition") or not self.options["abc"]:
                raise ValueError("ABC Retake requires an existing score")
            state = self._music_state()
            latest = next((e["text"] for e in reversed(self.events) if e["event"] == "abc"), "")
            source = state.get("abc") or latest
            ends_at_boundary = prefix.rstrip().endswith(("|", "]", ":")) or re.search(r"^K:[^\n]*\n\s*\Z", prefix, re.M)
            if not prefix or not source.startswith(prefix) or not ends_at_boundary:
                raise ValueError("The selected bars are not a complete prefix of the original score")
            if state["stage"] != "abc":
                state["prefix"] = state.pop("abc_prompt_ids")
                state["ids"] = state.pop("abc_tokens")
            state.pop("abc", None)
            state.pop("lm_complete", None)
            state.update(stage="abc", music_tokens=[], abc_cut=prefix)
            branch = self._branch(root, self._retake_options(seed))
            branch.state = state
            branch.emit("plan", text=state.get("plan", ""))
            branch.emit("metadata", metadata=state["metadata"])
            branch.emit("fork", source=self.id, seed=branch.options["seed"])
            branch.save()
            return branch

    def _branch(self, root, options):
        """A new version with its own copy of the reference clips this song was made with."""
        branch = self.new_branch(root, options)
        reference.copy(self.directory, branch.directory)
        return branch

    def new_branch(self, root, options):
        """A new session for a retake; the executor overrides this to use the ID the Rust service chose."""
        return Session(root, options)
