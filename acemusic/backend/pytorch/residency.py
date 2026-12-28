"""Keep a host copy of a module's weights so that leaving the GPU costs no download."""

import ctypes
import math
import os
from threading import Lock
import weakref

import torch

from ...host.accelerator import gpu_api, is_gpu_type
from ...host.logging_setup import get_logger

log = get_logger("residency")

GIB = 1024**3
MIB = 1024**2
_ALIGN_BYTES = 64


def _cgroup_available_bytes() -> int | None:
    """Return remaining cgroup v2 memory headroom on Linux when a finite limit is set."""
    try:
        with open("/sys/fs/cgroup/memory.max", encoding="utf-8") as handle:
            raw_max = handle.read().strip()
        if raw_max == "max":
            return None
        limit = int(raw_max)
        with open("/sys/fs/cgroup/memory.current", encoding="utf-8") as handle:
            current = int(handle.read().strip())
        return max(0, limit - current)
    except (OSError, ValueError):
        return None


def available_host_memory_bytes() -> int | None:
    """Return currently available physical host RAM in bytes, or None if unknown."""
    if os.name == "nt":

        class _MemoryStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_ulong),
                ("dwMemoryLoad", ctypes.c_ulong),
                ("ullTotalPhys", ctypes.c_ulonglong),
                ("ullAvailPhys", ctypes.c_ulonglong),
                ("ullTotalPageFile", ctypes.c_ulonglong),
                ("ullAvailPageFile", ctypes.c_ulonglong),
                ("ullTotalVirtual", ctypes.c_ulonglong),
                ("ullAvailVirtual", ctypes.c_ulonglong),
                ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
            ]

        status = _MemoryStatusEx()
        status.dwLength = ctypes.sizeof(_MemoryStatusEx)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return int(status.ullAvailPhys)
        return None
    avail = None
    try:
        with open("/proc/meminfo", encoding="utf-8") as handle:
            for line in handle:
                if line.startswith("MemAvailable:"):
                    parts = line.split()
                    if len(parts) >= 2:
                        avail = int(parts[1]) * 1024
                        break
    except OSError:
        return None
    cg_avail = _cgroup_available_bytes()
    if avail is not None and cg_avail is not None:
        return min(avail, cg_avail)
    return avail


class PinnedBudget:
    """Process-local cap on logical page-locked host RAM reservations.

    Reservations track exact 64-byte-aligned logical slab (or unslabbable tensor) byte
    counts. PyTorch's caching pinned-host allocator rounds allocations up to power-of-two
    blocks and retains freed blocks in its cache, so physical pinned footprint can exceed
    the logical reservation limit.
    """

    def __init__(self, limit_bytes: int | None = None):
        if limit_bytes is None:
            limit_bytes = self._resolve_limit()
        self.limit_bytes = max(0, int(limit_bytes))
        self._claimed = 0
        self._lock = Lock()

    @staticmethod
    def _resolve_limit() -> int:
        raw = (os.environ.get("ACEMUSIC_PINNED_RAM_GIB") or "auto").strip().lower()
        if raw not in ("", "auto"):
            try:
                gib = float(raw)
                scaled = gib * GIB
                if not (math.isfinite(gib) and gib >= 0 and math.isfinite(scaled)):
                    raise ValueError("non-finite or negative pinned RAM budget")
                return int(scaled)
            except (ValueError, OverflowError):
                log.warning("Invalid ACEMUSIC_PINNED_RAM_GIB={!r}; using auto pinned-RAM budget", raw)
        avail = available_host_memory_bytes()
        if avail is None:
            return 4 * GIB
        avail_gib = avail / GIB
        # Leave at least 4 GiB unpinned for OS headroom and cap the default at 8 GiB.
        budget_gib = min(max(0.0, avail_gib - 4.0) * 0.6, 8.0)
        return int(budget_gib * GIB)

    @property
    def claimed_bytes(self) -> int:
        with self._lock:
            return self._claimed

    def set_limit(self, limit_bytes: int) -> None:
        with self._lock:
            self.limit_bytes = max(0, int(limit_bytes))

    def try_claim(self, nbytes: int) -> bool:
        """Reserve ``nbytes`` of logical pinned RAM if within the configured budget."""
        if nbytes <= 0:
            return True
        with self._lock:
            if self._claimed + nbytes > self.limit_bytes:
                return False
            self._claimed += nbytes
            return True

    def release(self, nbytes: int) -> None:
        if nbytes <= 0:
            return
        with self._lock:
            self._claimed = max(0, self._claimed - nbytes)


_DEFAULT_BUDGET_LOCK = Lock()
_DEFAULT_BUDGET: PinnedBudget | None = None
_DEFAULT_BUDGET_ENV: str | None = None


def default_budget() -> PinnedBudget:
    """Shared process-level pinned RAM budget, updating its limit if ACEMUSIC_PINNED_RAM_GIB changes."""
    global _DEFAULT_BUDGET, _DEFAULT_BUDGET_ENV
    env_val = os.environ.get("ACEMUSIC_PINNED_RAM_GIB")
    with _DEFAULT_BUDGET_LOCK:
        if _DEFAULT_BUDGET is None:
            _DEFAULT_BUDGET = PinnedBudget()
            _DEFAULT_BUDGET_ENV = env_val
        elif env_val != _DEFAULT_BUDGET_ENV:
            _DEFAULT_BUDGET.set_limit(PinnedBudget._resolve_limit())
            _DEFAULT_BUDGET_ENV = env_val
        return _DEFAULT_BUDGET


def _align_elements(offset: int, element_size: int) -> int:
    step = max(1, _ALIGN_BYTES // max(1, element_size))
    rem = offset % step
    return offset if rem == 0 else offset + (step - rem)


def _normalize_device(device) -> torch.device:
    dev = torch.device(device)
    if dev.index is None:
        if is_gpu_type(dev.type):
            api = gpu_api(dev.type)
            if api.is_available():
                return torch.device(dev.type, api.current_device())
        elif dev.type == "xpu" and hasattr(torch, "xpu") and torch.xpu.is_available():
            return torch.device("xpu", torch.xpu.current_device())
    return dev


def _same_device(a: torch.device, b: torch.device) -> bool:
    if a.type != b.type:
        return False
    if a.type == "mps":
        return True
    return a.index == b.index


def _is_shared_memory(device: torch.device) -> bool:
    if device.type == "xpu" and hasattr(torch, "xpu") and torch.xpu.is_available():
        return bool(getattr(torch.xpu.get_device_properties(device), "is_integrated_gpu", False))
    return False


def _can_use_pinned_host(device: torch.device) -> bool:
    if is_gpu_type(device.type):
        return bool(gpu_api(device.type).is_available())
    if device.type == "xpu":
        return bool(hasattr(torch, "xpu") and torch.xpu.is_available() and not _is_shared_memory(device))
    return False


class Resident:
    """A module that visits a discrete accelerator from a host copy of its weights.

    Leaving the device drops the device tensors, and returning uploads from the host copy
    instead of downloading on leave. When ``pin=True`` on a supported discrete GPU and
    ``PinnedBudget`` admits the aligned total, ``slab=True`` groups dense weights and
    buffers by dtype into one 64-byte-aligned pinned host slab per eligible dtype (plus
    individual fallbacks for empty/sparse/quantized tensors), reducing hundreds of small
    copies to one bulk DMA transfer per dtype. Whenever pinning is disabled, unsupported
    (CPU, MPS, integrated/shared memory), denied by the budget, or fails at allocation,
    original module tensors (such as read-only file mappings) are preserved directly
    without allocating anonymous host slabs.
    """

    def __init__(self, module, device, *, pin=True, budget: PinnedBudget | None = None, slab: bool = True):
        self.device = _normalize_device(device)
        self._module_ref = weakref.ref(module)
        module._acemusic_resident = weakref.ref(self)

        self.slots = []
        self._raw_slots = []
        self._host_views = {}
        self._slab_entries = []
        self._host_slabs = {}
        self._gpu_slabs = {}
        self._gpu_views = {}
        self._fallback_slots = []
        self._fallback_device_tensors = []
        self._pending_event = None
        self._upload_stream = None
        self._budget = budget or default_budget()
        self._claimed_bytes = 0
        self.pinned_bytes = 0
        self.pinned = False
        self._slab_backed = False
        self._closed = False

        unique = {}
        order = []
        raw_slots = []
        total_bytes = 0

        for owner in module.modules():
            for store in (owner._parameters, owner._buffers):
                for name, tensor in store.items():
                    if tensor is None:
                        continue
                    is_param = isinstance(tensor, torch.nn.Parameter)
                    tid = id(tensor)
                    if tid not in unique:
                        unique[tid] = tensor
                        order.append(tid)
                        total_bytes += tensor.numel() * tensor.element_size()
                    raw_slots.append((store, name, tid, is_param))

        self._raw_slots = raw_slots
        self.total_bytes = total_bytes
        self.on_device = bool(unique) and all(_same_device(t.device, self.device) for t in unique.values())

        can_pin = bool(order and pin and _can_use_pinned_host(self.device) and total_bytes > 0)
        if slab and can_pin:
            grouped, offsets, fallback_tids, slab_bytes = self._plan_slabs(unique, order)
            if slab_bytes > 0 and self._try_claim_budget(slab_bytes):
                if self._try_init_pinned_slabs(unique, order, raw_slots, grouped, offsets, fallback_tids):
                    if not self.on_device:
                        self._apply_slots(self._host_views)
                    return
        elif can_pin:
            pin_bytes = sum(t.numel() * t.element_size() for t in unique.values() if t.numel() > 0)
            if pin_bytes > 0 and self._try_claim_budget(pin_bytes):
                if self._try_init_pinned_tensors(unique, order, raw_slots):
                    if not self.on_device:
                        self._apply_slots(self._host_views)
                    return

        self._init_unpinned_passthrough(unique, order, raw_slots)
        if not self.on_device and order:
            self._apply_slots(self._host_views)

    @property
    def slab_backed(self) -> bool:
        return self._slab_backed

    def _try_claim_budget(self, nbytes: int) -> bool:
        if self._budget.try_claim(nbytes):
            self._claimed_bytes = nbytes
            self.pinned_bytes = nbytes
            return True
        log.info(
            "Pinned RAM budget full ({:.1f} / {:.1f} MiB used); keeping {:.1f} MiB unpinned",
            self._budget.claimed_bytes / MIB,
            self._budget.limit_bytes / MIB,
            nbytes / MIB,
        )
        return False

    def _release_budget(self) -> None:
        if self._claimed_bytes:
            self._budget.release(self._claimed_bytes)
            self._claimed_bytes = 0
            self.pinned_bytes = 0

    @staticmethod
    def _to_cpu_host(tensor: torch.Tensor) -> torch.Tensor:
        return tensor.detach().to("cpu")

    @staticmethod
    def _plan_slabs(unique, order):
        grouped = {}
        elem_sizes = {}
        offsets = {}
        fallback_tids = []
        for tid in order:
            tensor = unique[tid]
            if tensor.numel() == 0 or tensor.layout != torch.strided or tensor.is_sparse or tensor.is_quantized:
                fallback_tids.append(tid)
                continue
            dtype = tensor.dtype
            elem_size = tensor.element_size()
            offset = _align_elements(grouped.get(dtype, 0), elem_size)
            offsets[tid] = (dtype, offset, tensor.numel(), tensor.shape)
            grouped[dtype] = offset + tensor.numel()
            elem_sizes[dtype] = elem_size
        slab_bytes = sum(count * elem_sizes[dtype] for dtype, count in grouped.items())
        return grouped, offsets, fallback_tids, slab_bytes

    def _try_init_pinned_slabs(self, unique, order, raw_slots, grouped, offsets, fallback_tids) -> bool:
        temp_slabs = {}
        temp_views = {}
        temp_entries = []
        temp_fallback = []
        fallback_set = set(fallback_tids)
        try:
            for dtype, count in grouped.items():
                temp_slabs[dtype] = torch.empty(count, dtype=dtype, device="cpu", pin_memory=True)
            for tid in order:
                tensor = unique[tid]
                if tid in offsets and tid not in fallback_set:
                    dtype, offset, numel, shape = offsets[tid]
                    view = temp_slabs[dtype][offset : offset + numel].view(shape)
                    src = tensor.detach().contiguous() if tensor.device.type == "cpu" else tensor.detach()
                    view.copy_(src)
                    temp_views[tid] = view
                    temp_entries.append((tid, dtype, offset, numel, shape))
                else:
                    host = self._to_cpu_host(tensor)
                    temp_views[tid] = host
                    temp_fallback.append((tid, host))
        except (RuntimeError, MemoryError) as exc:
            log.warning("pin_memory failed ({}); keeping original unpinned host tensors", exc)
            temp_views.clear()
            temp_entries.clear()
            temp_fallback.clear()
            temp_slabs.clear()
            self._release_budget()
            return False

        self._host_slabs = temp_slabs
        self._host_views = temp_views
        self._slab_entries = temp_entries
        self._fallback_slots = temp_fallback
        self.slots = [(store, name, temp_views[tid], is_param) for store, name, tid, is_param in raw_slots]
        self.pinned = True
        self._slab_backed = True
        return True

    def _try_init_pinned_tensors(self, unique, order, raw_slots) -> bool:
        temp_views = {}
        temp_fallback = []
        try:
            for tid in order:
                host = unique[tid].detach().to("cpu")
                if host.numel() > 0:
                    host = host.pin_memory()
                temp_views[tid] = host
                temp_fallback.append((tid, host))
        except (RuntimeError, MemoryError) as exc:
            log.warning("pin_memory failed ({}); keeping original unpinned host tensors", exc)
            temp_views.clear()
            temp_fallback.clear()
            self._release_budget()
            return False

        self._host_views = temp_views
        self._fallback_slots = temp_fallback
        self.slots = [(store, name, temp_views[tid], is_param) for store, name, tid, is_param in raw_slots]
        self.pinned = True
        self._slab_backed = False
        return True

    def _init_unpinned_passthrough(self, unique, order, raw_slots) -> None:
        host_views = {}
        fallback_slots = []
        for tid in order:
            host = self._to_cpu_host(unique[tid])
            host_views[tid] = host
            fallback_slots.append((tid, host))
        self._host_views = host_views
        self._fallback_slots = fallback_slots
        self.slots = [(store, name, host_views[tid], is_param) for store, name, tid, is_param in raw_slots]
        self.pinned = False
        self._slab_backed = False

    def _apply_slots(self, targets) -> None:
        for store, name, tid, is_param in self._raw_slots:
            target = targets[tid]
            if is_param:
                store[name].data = target.detach() if target.requires_grad else target
            else:
                store[name] = target

    def _ensure_open(self) -> None:
        if self._closed:
            raise RuntimeError("Resident has been closed")

    def _validate_stream(self, stream):
        if stream is None:
            return None
        if not is_gpu_type(self.device.type):
            raise ValueError(f"async streams are only supported on GPU devices, not {self.device}")
        stream_device = getattr(stream, "device", None)
        if stream_device is not None and not _same_device(_normalize_device(stream_device), self.device):
            raise ValueError(f"stream device {stream_device} does not match resident device {self.device}")
        return stream

    def _place(self, on_device, stream=None):
        self._ensure_open()
        if not on_device:
            if not self.on_device and not self._gpu_slabs and not self._gpu_views and not self._fallback_device_tensors:
                return
            self._pending_event = None
            self._upload_stream = None
            self._apply_slots(self._host_views)
            self._gpu_slabs.clear()
            self._gpu_views.clear()
            self._fallback_device_tensors.clear()
            self.on_device = False
            return

        if self.on_device:
            return
        if self.device.type == "cpu":
            self.on_device = True
            return

        is_gpu = is_gpu_type(self.device.type)
        use_stream = stream is not None and is_gpu
        api = gpu_api(self.device.type) if is_gpu else None
        upload_stream = stream if use_stream else (api.current_stream(self.device) if is_gpu else None)
        ctx = api.stream(stream) if use_stream else None

        temp_gpu_slabs = {}
        temp_gpu_views = {}
        temp_fallback_device_tensors = []
        placed = {}
        event = None

        if ctx is not None:
            ctx.__enter__()
        try:
            for dtype, host_slab in self._host_slabs.items():
                gpu_slab = torch.empty(host_slab.numel(), dtype=dtype, device=self.device)
                gpu_slab.copy_(host_slab, non_blocking=self.pinned or use_stream)
                temp_gpu_slabs[dtype] = gpu_slab
            for tid, dtype, offset, numel, shape in self._slab_entries:
                view = temp_gpu_slabs[dtype][offset : offset + numel].view(shape)
                temp_gpu_views[tid] = view
                placed[tid] = view
            for tid, host in self._fallback_slots:
                dev_tensor = host.to(self.device, non_blocking=True)
                temp_fallback_device_tensors.append(dev_tensor)
                placed[tid] = dev_tensor
            if is_gpu and (self.pinned or use_stream or bool(temp_fallback_device_tensors)):
                event = api.Event()
                event.record(upload_stream)
        except BaseException:
            placed.clear()
            temp_gpu_views.clear()
            temp_fallback_device_tensors.clear()
            temp_gpu_slabs.clear()
            raise
        finally:
            if ctx is not None:
                ctx.__exit__(None, None, None)

        self._gpu_slabs = temp_gpu_slabs
        self._gpu_views = temp_gpu_views
        self._fallback_device_tensors = temp_fallback_device_tensors
        self._upload_stream = upload_stream
        self._pending_event = event
        self._apply_slots(placed)
        self.on_device = True

    def enter(self, stream=None):
        """Place the module on the target device and ensure it is ready on ``stream``."""
        self._ensure_open()
        stream = self._validate_stream(stream)
        if not self.on_device:
            self._place(True, stream=stream)
        self.wait(stream=stream)

    def prefetch(self, stream):
        """Asynchronously upload host weights onto ``stream`` if not already on device."""
        self._ensure_open()
        stream = self._validate_stream(stream)
        if not self.on_device:
            self._place(True, stream=stream)

    def wait(self, stream=None):
        """Make ``stream`` (or the current device stream) wait for any pending async upload."""
        self._ensure_open()
        stream = self._validate_stream(stream)
        if not is_gpu_type(self.device.type):
            return
        api = gpu_api(self.device.type)
        target_stream = stream if stream is not None else api.current_stream(self.device)
        distinct_stream = self._upload_stream is None or target_stream != self._upload_stream

        event = self._pending_event
        if event is not None:
            if distinct_stream:
                target_stream.wait_event(event)
            if event.query():
                self._pending_event = None

        if distinct_stream:
            for gpu_slab in self._gpu_slabs.values():
                gpu_slab.record_stream(target_stream)
            for dev_tensor in self._fallback_device_tensors:
                if dev_tensor.device.type == self.device.type:
                    dev_tensor.record_stream(target_stream)

    def leave(self):
        self._ensure_open()
        if self._pending_event is not None:
            self.wait()
        self._place(False)

    def _drop_references(self) -> None:
        self._pending_event = None
        self._upload_stream = None
        self._gpu_slabs.clear()
        self._gpu_views.clear()
        self._fallback_device_tensors.clear()
        self._host_slabs.clear()
        self._host_views.clear()
        self._slab_entries.clear()
        self._fallback_slots.clear()
        self._raw_slots.clear()
        self.slots.clear()
        self._release_budget()
        self.pinned = False
        self._slab_backed = False

    def close(self):
        if self._closed:
            return
        if self._pending_event is not None and is_gpu_type(self.device.type):
            self._pending_event.synchronize()
        if not self.on_device and self.pinned:
            slab_ptrs = {s.untyped_storage().data_ptr() for s in self._host_slabs.values()}
            slab_tids = {tid for tid, *_ in self._slab_entries}
            copied_cache = {}
            for store, name, tid, is_param in self._raw_slots:
                if name not in store:
                    continue
                current = store[name]
                host = self._host_views.get(tid)
                if current is None or host is None or current.device.type != "cpu" or host.numel() == 0:
                    continue
                owned = tid in slab_tids if self._slab_backed else True
                if not owned:
                    continue
                if current.data_ptr() != host.data_ptr() and current.untyped_storage().data_ptr() not in slab_ptrs:
                    continue
                if tid not in copied_cache:
                    copied_cache[tid] = torch.empty_like(host, device="cpu").copy_(host)
                if is_param:
                    store[name].data = copied_cache[tid]
                else:
                    store[name] = copied_cache[tid]
        module = self._module_ref() if self._module_ref is not None else None
        if module is not None:
            cur = getattr(module, "_acemusic_resident", None)
            if isinstance(cur, weakref.ref) and cur() is self:
                try:
                    delattr(module, "_acemusic_resident")
                except AttributeError:
                    pass
        self._drop_references()
        self._closed = True

    def __del__(self):
        if self._closed:
            return
        try:
            self._drop_references()
            self._closed = True
        except Exception:
            pass
