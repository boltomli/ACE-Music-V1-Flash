"""Zero-copy POSIX shared-memory IPC helpers for coordinator <-> audio worker transfers.

Transfers window reference latents, DiT latents, and decoded stereo PCM through reusable
``multiprocessing.shared_memory`` segments on POSIX hosts (Linux and macOS), avoiding
per-window ``.npy`` disk round-trips. Automatically falls back to ``.npy`` files on
Windows, in restricted environments where shared memory cannot be allocated, when an
array exceeds the slot capacity (e.g. a long whole-song render), or when disabled via
``ACEMUSIC_AUDIO_IPC=file``.
"""

from multiprocessing import shared_memory
import os
import weakref

import numpy as np

# ACEMUSIC_AUDIO_IPC:
#   "" / "auto" (default): fused audio RPC + POSIX shared memory (falls back to .npy on Windows)
#   "fused": fused audio RPC + in-worker latent cache over .npy files (no shared memory)
#   "file" / "0" / "off": classic separate .npy file protocol
MODE_ENV = "ACEMUSIC_AUDIO_IPC"

# Default reusable slot capacities (~24 MiB total, fits even inside Docker's default 64 MiB /dev/shm).
# Streaming windows are at most 768 frames (~192 KiB latent, ~11.8 MiB stereo float32 PCM).
DEFAULT_SLOT_BYTES = {
    "ref": 4 * 1024 * 1024,
    "lat": 4 * 1024 * 1024,
    "pcm": 16 * 1024 * 1024,
}


def ipc_mode() -> str:
    """Return the normalized ``ACEMUSIC_AUDIO_IPC`` mode string."""
    return os.environ.get(MODE_ENV, "").strip().lower()


def fused_supported() -> bool:
    """Whether fused audio RPC and in-worker latent caching are enabled."""
    return ipc_mode() not in ("0", "false", "off", "file")


def shm_supported() -> bool:
    """Whether POSIX shared-memory array transport should be used."""
    return os.name == "posix" and ipc_mode() not in ("0", "false", "off", "file", "fused")


def _cleanup_segments(segments: dict):
    """Close and unlink coordinator-owned shared-memory segments (idempotent)."""
    for shm in list(segments.values()):
        try:
            shm.close()
        except Exception:
            pass
        try:
            shm.unlink()
        except FileNotFoundError:
            pass
        except Exception:
            pass
    segments.clear()


class ShmBufferPool:
    """Coordinator-owned pool of reusable float32 shared-memory slots.

    Allocation is deferred until the first transfer and degrades silently to ``None``
    (file fallback) if shared memory is unavailable in the host environment.
    """

    def __init__(self, slot_bytes: dict[str, int] | None = None):
        self._slot_bytes = dict(DEFAULT_SLOT_BYTES if slot_bytes is None else slot_bytes)
        self._segments: dict[str, shared_memory.SharedMemory] = {}
        self._failed = False
        self._finalizer = weakref.finalize(self, _cleanup_segments, self._segments)

    def _ensure(self) -> bool:
        if self._segments:
            return True
        if self._failed:
            return False
        created: dict[str, shared_memory.SharedMemory] = {}
        try:
            for slot, size in self._slot_bytes.items():
                created[slot] = shared_memory.SharedMemory(create=True, size=size)
        except OSError:
            _cleanup_segments(created)
            self._failed = True
            return False
        self._segments.update(created)
        return True

    def slot_spec(self, slot: str) -> dict | None:
        """Describe ``slot`` for the worker so it can check capacity before writing."""
        if not self._ensure():
            return None
        shm = self._segments.get(slot)
        if shm is None:
            return None
        return {"name": shm.name, "nbytes": shm.size, "pid": os.getpid()}

    def write(self, slot: str, array) -> dict | None:
        """Copy ``array`` into ``slot`` as contiguous float32; return ``None`` if it does not fit."""
        if not self._ensure():
            return None
        shm = self._segments.get(slot)
        if shm is None:
            return None
        arr = np.ascontiguousarray(array, dtype=np.float32)
        if arr.nbytes > shm.size:
            return None
        if arr.size:
            view = np.ndarray(arr.shape, dtype=np.float32, buffer=shm.buf)
            np.copyto(view, arr)
        return {"name": shm.name, "shape": list(arr.shape), "dtype": "float32", "pid": os.getpid()}

    def read(self, slot: str, shape, dtype: str = "float32") -> np.ndarray:
        """Return an independent NumPy copy of the array written to ``slot``."""
        shm = self._segments[slot]
        dt = np.dtype(dtype)
        shape_tuple = tuple(shape)
        if not shape_tuple or any(dim == 0 for dim in shape_tuple):
            return np.empty(shape_tuple, dtype=dt)
        return np.ndarray(shape_tuple, dtype=dt, buffer=shm.buf).copy()

    def close(self):
        """Close and unlink all shared-memory segments owned by this pool."""
        if self._finalizer.alive:
            self._finalizer()


class ShmWorkerClient:
    """Worker-side cache of attached coordinator shared-memory segments."""

    def __init__(self):
        self._handles: dict[str, shared_memory.SharedMemory] = {}

    def _attach(self, name: str, owner_pid: int | None = None) -> shared_memory.SharedMemory:
        shm = self._handles.get(name)
        if shm is None:
            shm = shared_memory.SharedMemory(name=name)
            # In a separate worker process, the coordinator owns segment creation and unlinking;
            # unregistering prevents spurious resource_tracker warnings or premature unlinks.
            if owner_pid != os.getpid():
                try:
                    from multiprocessing import resource_tracker

                    resource_tracker.unregister(shm._name, "shared_memory")
                except Exception:
                    pass
            self._handles[name] = shm
        return shm

    def read(self, spec: dict) -> np.ndarray:
        """Read an independent NumPy copy from a shared-memory descriptor."""
        shape = tuple(spec["shape"])
        dtype = np.dtype(spec.get("dtype", "float32"))
        if not shape or any(dim == 0 for dim in shape):
            return np.empty(shape, dtype=dtype)
        shm = self._attach(spec["name"], spec.get("pid"))
        return np.ndarray(shape, dtype=dtype, buffer=shm.buf).copy()

    def write(self, spec: dict, array) -> list[int] | None:
        """Write ``array`` into the described slot if it fits, returning its shape or ``None``."""
        arr = np.ascontiguousarray(array, dtype=np.float32)
        if arr.nbytes > int(spec["nbytes"]):
            return None
        if arr.size:
            shm = self._attach(spec["name"], spec.get("pid"))
            view = np.ndarray(arr.shape, dtype=np.float32, buffer=shm.buf)
            np.copyto(view, arr)
        return list(arr.shape)

    def close(self):
        """Close all attached handles without unlinking coordinator-owned segments."""
        for shm in list(self._handles.values()):
            try:
                shm.close()
            except Exception:
                pass
        self._handles.clear()
