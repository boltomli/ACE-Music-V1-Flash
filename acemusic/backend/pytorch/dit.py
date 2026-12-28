"""Run the DiT with the release weights and its flow sampler."""

from collections import OrderedDict
import json
import math
import os
import threading
from pathlib import Path
from time import perf_counter
import warnings
import weakref

import numpy as np
from safetensors import safe_open
import torch
from torch import nn
from transformers import AutoTokenizer

from ...lm.conditions import Condition, format_condition
from ...host.accelerator import gpu_api, is_gpu_type
from ...host.logging_setup import get_logger
from ...lora import merge_flash_dit
from ...timeline import WINDOW_FRAMES
from . import compiled
from . import encoder_quant
from .compiled import Compiled
from .dit_model import FlowText2Music
from .dit_noise import seeded_noise
from ...solver import DEFAULT_SAMPLER, evaluations
from .dit_sampling import flow_sample
from .dit_tower import Tower, kernel_name, load_kernels
from .residency import GIB, Resident, default_budget

log = get_logger("dit")

# The audio decoder's weights in float32 (0.67 GiB); float16 takes half.
DECODER_BYTES = int(0.7 * GIB)


def map_tensors(path):
    """Map a safetensors file read-only and return zero-copy tensors.

    On Windows, safetensors' PyTorch loader slices a ``torch.UntypedStorage``
    file mapping, and reading such a slice of a file above 4 GiB is an access
    violation (torch 2.14, safetensors 0.8). A read-only NumPy mapping has no
    such limit and does not charge the whole file to the commit limit.

    Each tensor has a mapping of its own, so freeing a tensor (once it has been
    copied to the GPU, say) unmaps its pages. With one mapping for the whole file,
    any tensor still alive (the host-side embedding tables) kept every page read
    during loading in the process's working set.
    """
    with open(path, "rb") as file:
        length = int.from_bytes(file.read(8), "little")
        header = json.loads(file.read(length))
    header.pop("__metadata__", None)
    dtypes = {"BF16": torch.bfloat16, "F16": torch.float16, "F32": torch.float32, "I64": torch.int64}
    tensors = {}
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning)  # the mapping is read-only by design
        for name, entry in header.items():
            begin, end = (8 + length + offset for offset in entry["data_offsets"])
            dtype = dtypes[entry["dtype"]]
            if end == begin:
                # A zero-length mapping would map the whole file on Windows.
                tensors[name] = torch.empty(entry["shape"], dtype=dtype)
                continue
            data = np.memmap(path, dtype=np.uint8, mode="r", offset=begin, shape=(end - begin,))
            tensors[name] = torch.from_numpy(data).view(dtype).reshape(entry["shape"])
    return tensors


def shared_memory(device):
    """Whether the GPU's memory is system RAM (an integrated Intel GPU).

    There a host copy of a weight is a second copy in the same RAM, not a saving: nothing
    is parked in host memory, and the text encoders, which run once per song, wait in
    their read-only file mapping between songs.
    """
    device = torch.device(device)
    if device.type != "xpu":
        return False
    return bool(getattr(torch.xpu.get_device_properties(device), "is_integrated_gpu", False))


def release_pages(tensors):
    """Windows: take the pages of file-mapped host tensors out of this process's working set.

    They stay in the system file cache, which Windows counts as cached rather than in use
    and hands to whoever needs it; the next read finds them there or on disk. VirtualUnlock
    on pages that were never locked does exactly this (and reports ERROR_NOT_LOCKED).
    Only for tensors backed by a file mapping: private pages would go to the page file.
    """
    if os.name != "nt":
        return
    import ctypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.VirtualUnlock.argtypes = [ctypes.c_void_p, ctypes.c_size_t]
    kernel32.VirtualUnlock.restype = ctypes.c_int
    for tensor in tensors:
        if tensor.device.type == "cpu" and tensor.numel():
            kernel32.VirtualUnlock(tensor.data_ptr(), tensor.numel() * tensor.element_size())


def encoders_fit_pinned(tensors, *, take_turns):
    """Whether both text encoders may be pinned: only when the budget holds every parked model.

    The encoders upload once per new text, but in low-VRAM mode the DiT and the audio decoder
    upload for every window, and they are always pinned. With less RAM than all of them need,
    the encoders stay in their file mapping, which the OS can page out.
    """
    encoders = others = 0
    for key, tensor in tensors.items():
        size = tensor.numel() * tensor.element_size()
        if not key.startswith(("prompt_encoder.", "lyrics_encoder.")):
            others += size
        elif ".embed_tokens." not in key:  # the token tables never leave the host
            encoders += size
    needed = encoders + (others + DECODER_BYTES if take_turns else 0)
    limit = default_budget().limit_bytes
    if needed > limit:
        log.info(
            "text encoders stay unpinned: pinning every parked model takes {:.1f} GiB, the budget is {:.1f} GiB",
            needed / GIB,
            limit / GIB,
        )
    return needed <= limit


class AceMusicFlashDiT:
    """Encode text conditions and predict a whole song or one streaming window."""

    def __init__(self, assets: Path, device):
        assets = Path(assets)
        self.device = torch.device(device)
        config = json.loads((assets / "config.json").read_text())
        if config["patch_size"] != 1:
            raise ValueError("Flash requires a Patch1 DiT checkpoint")
        self.settings = config["sampler"]
        self.patch = 1
        self.tokenizer = AutoTokenizer.from_pretrained(assets / "tokenizer", local_files_only=True)
        # ACEMUSIC_LOW_VRAM=1: the two text encoders (2.8 GiB) run once per song, so they
        # wait in host memory and visit the GPU only while a new condition is encoded, and
        # the DiT and decoder take turns on the card.
        # ACEMUSIC_PARK_ENCODERS=1 parks only the two one-shot BF16 text encoders in their
        # file mapping while keeping the DiT backbone and audio decoder resident on the GPU
        # (freeing 1.89 GiB of VRAM without quantizing the encoders).
        # An integrated GPU always parks the encoders that way, in their file mapping, and
        # never moves the DiT out of device memory (shared_memory).
        self.shared = shared_memory(self.device)
        gpu = is_gpu_type(self.device.type) or self.device.type == "xpu"
        self.low_vram = self.shared or (gpu and os.environ.get("ACEMUSIC_LOW_VRAM") == "1")
        self.park_encoders = self.low_vram or (gpu and os.environ.get("ACEMUSIC_PARK_ENCODERS") == "1")
        kernels = load_kernels(self.device)
        self.gdn_backend = kernel_name(kernels[1])
        self.conv_backend = kernel_name(kernels[0]) if kernels[0] is not None else None
        self.text_cache = {"prompt": OrderedDict(), "lyric": OrderedDict()}

        if os.name == "nt":
            tensors = map_tensors(assets / "weights.safetensors")
        else:
            with safe_open(str(assets / "weights.safetensors"), framework="pt", device="cpu") as archive:
                tensors = {key: archive.get_tensor(key) for key in archive.keys()}
        merged = merge_flash_dit(tensors)
        if merged:
            log.info("DiT LoRA merged into {} layers", merged)

        def load_tower(prefix, norm, spec, *, bidirectional, host=False):
            # host=True keeps the weights where `tensors` has them (on Windows, the file mapping).
            place = (lambda tensor: tensor) if host else (lambda tensor: tensor.to(self.device))
            state = {
                key.removeprefix(prefix): place(tensors.pop(key)) for key in tuple(tensors) if key.startswith(prefix)
            }
            return Tower(
                spec,
                state,
                place(tensors.pop(norm)),
                self.device,
                bidirectional=bidirectional,
                kernels=kernels,
            )

        self.encoders = {}
        self._residents = {}
        # Every Linear of both encoders is stored at 4 bits by default (all of them; 8 bits
        # keeps ``mlp.down_proj`` wide), the token tables never quantized and always on the
        # host (encoder_quant.py).
        encoder_bits = encoder_quant.requested_bits() if encoder_quant.available() else 0
        pin_encoders = (
            self.park_encoders
            and not self.shared
            and os.environ.get("ACEMUSIC_PIN_ENCODERS", "1") == "1"
            and encoders_fit_pinned(tensors, take_turns=self.low_vram)
        )
        for name, prefix in (("prompt", "prompt_encoder"), ("lyric", "lyrics_encoder")):
            # Low-VRAM mode: the encoders (2.8 GiB) run once per song. Their host copy is the
            # read-only file mapping itself, so they take no anonymous RAM. On this 16 GB
            # laptop the WSL LM pushes anonymous copies to the pagefile, and the first
            # upload of a song then waited 4.3 s on page-ins. A visit uploads the tower and
            # dropping the device tensors parks it; nothing is ever downloaded.
            tower = load_tower(
                f"{prefix}.transformer.",
                f"{prefix}.norm.weight",
                config["text_tower"],
                bidirectional=False,
                host=self.park_encoders,
            )
            # The table stays on the host in every mode: it costs 485 MiB per encoder and a
            # song looks up a few hundred rows, so a lookup uploads those rows instead.
            embedding = nn.Embedding.from_pretrained(tensors.pop(f"{prefix}.embed_tokens.weight"))
            self.encoders[name] = (embedding, tower)
            if self.park_encoders:
                self._residents[name] = Resident(tower, self.device, pin=pin_encoders, slab=pin_encoders)
            if encoder_bits and not self.park_encoders:
                # Parking already frees the whole tower, and bitsandbytes modules do not move
                # between devices cleanly, so the two are never combined.
                replaced = encoder_quant.quantize(tower, encoder_bits)
                log.debug("{} encoder: {} Linear layers at {} bits", name, replaced, encoder_bits)
        self._on_before_encode = None
        self._on_after_encode = None

        backbone = load_tower(
            "model.transformer.",
            "model.final_norm.weight",
            config["tower"],
            bidirectional=True,
        )
        # The empty-text embeddings serve guidance; generation here runs at guidance scale one.
        for key in ("prompt_null_emb", "lyrics_null_emb"):
            tensors.pop(key)
        self.silence = tensors.pop("silence_latents")[0].to(self.device)
        state = {key.removeprefix("model."): value for key, value in tensors.items()}
        with torch.device("meta"):
            model = FlowText2Music(config["tower"]["hidden_size"], config["text_tower"]["hidden_size"], state)
        model.load_state_dict(state, strict=True, assign=True)
        model.transformer = backbone
        self.model = model.to(self.device).eval().requires_grad_(False)
        # TorchInductor only with ACEMUSIC_COMPILE=1 (compiled.py): the audio decoder
        # compiles by default, but prompt, lyrics and window lengths differ from song to
        # song, so here each new sequence length would cost a compile of its own.
        self.forward = Compiled(self.model, "DiT", dynamic=True) if compiled.enabled(self.device) else self.model

    def _park(self, name, device):
        """Move one text encoder between the GPU and host memory (low-VRAM mode)."""
        is_cpu = torch.device(device).type == "cpu"
        resident = self._residents.get(name)
        if resident is not None:
            resident.leave() if is_cpu else resident.enter()
        else:
            for module in self.encoders[name]:
                module.to(device)
        if is_cpu:
            if is_gpu_type(self.device.type) or self.device.type == "xpu":
                gpu_api(self.device.type).empty_cache()
            if self.shared:
                hosts = (
                    [host for _, _, host, _ in resident.slots]
                    if resident is not None
                    and not getattr(resident, "pinned", False)
                    and not getattr(resident, "slab_backed", False)
                    else []
                )
                release_pages(hosts + [self.encoders[name][0].weight])

    def prefetch_condition(self):
        """Start paging the parked encoder towers in from their file mapping (low-VRAM mode).

        The coordinator calls this when a song starts, so the page-ins overlap the plan stage instead
        of delaying the first upload, which needs them right after the plan stage ends. It returns at
        once; a background thread reads the pages.
        """
        pageable_residents = [
            resident
            for resident in self._residents.values()
            if not getattr(resident, "pinned", False) and not getattr(resident, "slab_backed", False)
        ]
        ranges = [
            (host.data_ptr(), host.numel() * host.element_size())
            for resident in pageable_residents
            for _, _, host, _ in resident.slots
            if host.device.type == "cpu"
        ]
        if not ranges:
            return {"prefetch": False}
        thread = getattr(self, "_prefetching", None)
        if thread is not None and thread.is_alive():
            return {"prefetch": "running"}

        def read_pages():
            if os.name == "nt":
                # One prefetch request lets Windows issue large reads; touching then waits.
                import ctypes

                class Range(ctypes.Structure):
                    _fields_ = [("address", ctypes.c_void_p), ("size", ctypes.c_size_t)]

                entries = (Range * len(ranges))(*ranges)
                kernel32 = ctypes.WinDLL("kernel32")
                kernel32.GetCurrentProcess.restype = ctypes.c_void_p
                kernel32.PrefetchVirtualMemory.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_size_t,
                    ctypes.c_void_p,
                    ctypes.c_ulong,
                ]
                kernel32.PrefetchVirtualMemory(kernel32.GetCurrentProcess(), len(ranges), entries, 0)
            for resident in pageable_residents:
                for _, _, host, _ in resident.slots:
                    if host.device.type == "cpu":
                        flat = host.view(-1)
                        flat[:: max(1, 4096 // flat.element_size())].sum()

        self._prefetching = threading.Thread(target=read_pages, name="encoder-prefetch", daemon=True)
        self._prefetching.start()
        return {"prefetch": True, "bytes": sum(size for _, size in ranges)}

    def _sync(self):
        if is_gpu_type(self.device.type) or self.device.type == "xpu":
            gpu_api(self.device.type).synchronize(self.device)
        elif self.device.type == "mps":
            torch.mps.synchronize()

    def _conditions(self, request):
        """Tokenize and encode caption and lyrics with their respective causal towers."""
        texts = format_condition(Condition(**request))
        hidden = []
        hits = {}
        home = None
        encode_token = None
        entered_encode = False
        was_on = False
        need_encode = any(text not in self.text_cache[name] for name, text in zip(("prompt", "lyric"), texts))
        on_before = getattr(self, "_on_before_encode", None)
        on_after = getattr(self, "_on_after_encode", None)
        if (on_before is None) != (on_after is None):
            raise ValueError("_on_before_encode and _on_after_encode must be configured as a pair")
        model_resident = None
        if on_before is None:
            res_ref = getattr(self.model, "_acemusic_resident", None)
            if isinstance(res_ref, weakref.ref):
                model_resident = res_ref()
            elif res_ref is not None:
                model_resident = res_ref
        if self.low_vram and not self.shared and need_encode:
            # An encoder takes the room of the DiT while it runs, then gives it back. Not on an
            # integrated GPU, where the DiT's host copy would be a second copy in the same RAM.
            if on_before is not None:
                encode_token = on_before()
                entered_encode = True
            elif model_resident is not None:
                was_on = model_resident.on_device
                model_resident.leave()
                if was_on and (is_gpu_type(self.device.type) or self.device.type == "xpu"):
                    gpu_api(self.device.type).empty_cache()
            else:
                home = next(self.model.parameters()).device
                self.model.to("cpu")
        # ACEMUSIC_PROFILE_CONDITION=1 synchronizes between phases to time them.
        profile = os.environ.get("ACEMUSIC_PROFILE_CONDITION") == "1"
        phases = self.condition_phases = {}

        def mark(label, began):
            if profile:
                self._sync()
                phases[label] = round(perf_counter() - began, 4)
            return perf_counter()

        try:
            for name, text, limit in zip(("prompt", "lyric"), texts, (512, 2048)):
                cache = self.text_cache[name]
                hits[name] = text in cache
                if not hits[name]:
                    began = perf_counter()
                    embed, tower = self.encoders[name]
                    ids = self.tokenizer(
                        text, add_special_tokens=False, truncation=True, max_length=limit, return_tensors="pt"
                    ).input_ids.to(embed.weight.device)
                    began = mark(f"{name}_tokenize", began)
                    if profile and name in self._residents:
                        # Read one element per 4 KiB page of the host copy: page-in cost alone.
                        for _, _, host, _ in self._residents[name].slots:
                            flat = host.view(-1)
                            flat[:: max(1, 4096 // flat.element_size())].float().sum()
                        began = mark(f"{name}_pagein", began)
                    tokens = None
                    try:
                        if self.park_encoders:
                            self._park(name, self.device)
                        began = mark(f"{name}_upload", began)
                        tokens = embed(ids).to(self.device)
                        encoded = tower(tokens, tower.positions(ids.shape[1], tokens.dtype))
                        if not torch.isfinite(encoded).all():
                            # bitsandbytes' int8 path quantizes activations, and an activation large
                            # enough makes that GEMM return NaN without raising (encoder_quant.py).
                            raise RuntimeError(
                                f"The {name} encoder produced a non-finite condition with "
                                f"ACEMUSIC_ENCODER_BITS={encoder_quant.requested_bits()}; "
                                f"set it to 4 (the default) or 0 to keep the encoders in bfloat16"
                            )
                        cache[text] = encoded
                        began = mark(f"{name}_encode", began)
                    finally:
                        if self.park_encoders:
                            if tokens is not None:
                                del tokens
                            self._park(name, torch.device("cpu"))
                            mark(f"{name}_park", began)
                    if len(cache) > 8:
                        cache.popitem(last=False)
                cache.move_to_end(text)
                hidden.append(cache[text])
        finally:
            if entered_encode:
                on_after(encode_token)
            elif model_resident is not None:
                if was_on:
                    model_resident.enter()
            elif home is not None:
                self.model.to(home)
        return hidden, hits

    @torch.inference_mode()
    def prepare_condition(self, condition):
        """Warm the two encoders before the first music-token window arrives."""
        started = perf_counter()
        _, hits = self._conditions(condition)
        self._sync()
        finished = perf_counter()
        result = {"seconds": finished - started, "finished_at": finished, "cache_hits": hits}
        if self.condition_phases:
            result["phases"] = self.condition_phases
        return result

    @torch.inference_mode()
    def generate(
        self,
        music_tokens,
        condition,
        reference,
        *,
        seed=None,
        redo=0,
        steps=16,
        scale=1.0,
        sampler=DEFAULT_SAMPLER,
        full_context=False,
        noise=None,
        tail=None,
        tail_redo=0,
        base=None,
        strength=1.0,
    ):
        """Denoise a single music-token sequence. Session steps count solver intervals.

        ``tail`` holds the latent after the generated part, as ``reference`` holds the one before
        it; its first ``tail_redo`` rows are generated too and blended into it. ``base`` is a
        latent of the whole window to start from: ``strength`` is the share of noise it gets.
        """
        started = perf_counter()
        device = self.device
        frames = len(music_tokens)
        reference = torch.as_tensor(reference, device=device, dtype=torch.float32)
        if reference.ndim != 2 or reference.shape[1] != 128 or not 0 <= redo <= len(reference):
            raise ValueError("Invalid reference or overlap for DiT generation")
        tail = reference[:0] if tail is None else torch.as_tensor(tail, device=device, dtype=torch.float32)
        if tail.ndim != 2 or tail.shape[1] != 128 or not 0 <= tail_redo <= len(tail):
            raise ValueError("Invalid tail for DiT generation")
        locked, after = len(reference) - redo, frames - len(tail) + tail_redo
        # The latents may meet without a gap only when their margins are generated again.
        if len(reference) + len(tail) > frames or locked >= after:
            raise ValueError("Invalid reference or overlap for DiT generation")
        if base is not None:
            base = torch.as_tensor(base, device=device, dtype=torch.float32)
            if base.shape != (frames, 128) or not 0 < strength <= 1:
                raise ValueError("Invalid base latent for DiT generation")
        if not full_context and frames > WINDOW_FRAMES:
            raise ValueError("music-token input exceeds one streaming window")
        if scale != 1.0:
            raise ValueError("The evaluated Flash DiT recipe uses guidance scale one")
        (prompt, lyric), hits = self._conditions(condition)
        self._sync()
        condition_seconds = perf_counter() - started

        # The full-song recipe repeats the final token and inserts one silence row for odd lengths.
        padded = frames + (frames % 2 if full_context else 0)
        source = self.silence.repeat(math.ceil(padded / len(self.silence)), 1)[:padded]
        codes = torch.as_tensor(music_tokens, dtype=torch.long, device=device)
        codes = torch.cat((codes, codes[-1:].expand(padded - frames)))
        if noise is None:
            rows = frames if full_context else WINDOW_FRAMES
            # Both release backends replay the same saved session seed.
            # A saved run can supply its exact noise through the noise argument.
            if seed is None:
                noise = torch.randn((rows, 128), device=device)[:frames]
            else:
                noise = seeded_noise(rows, seed).to(device)[:frames]
        else:
            noise = torch.as_tensor(noise, dtype=torch.float32, device=device)
            if not full_context and noise.shape == (WINDOW_FRAMES, 128):
                noise = noise[:frames]
            if noise.shape != (frames, 128):
                raise ValueError("Expected one row of noise per music-token frame")
        initial = torch.cat((noise, source[frames:]))
        mask = torch.arange(padded, device=device) < frames
        chunk_mask = mask.long()
        if base is not None:
            base = torch.cat((base, source[frames:]))
        window = self.model.prepare_window(source, chunk_mask, codes, prompt, lyric)

        def velocity(x0, eps, raw_t):
            """State-pair callback, with the released overlap convention for continuation."""
            state = (1 - raw_t) * x0 + raw_t * eps
            if locked:
                state[:locked] = (1 - raw_t) * reference[:locked] + raw_t * noise[:locked]
            if after < frames:
                state[after:frames] = (1 - raw_t) * tail[tail_redo:] + raw_t * noise[after:]
            value = torch.where(mask[:, None], state, source)
            time = torch.tensor([raw_t], device=device)
            return self.forward(value, source, chunk_mask, codes, time, prompt, lyric, prepared=window).float()

        nfe = evaluations(sampler, steps)
        native_sampler = "euler" if sampler in ("euler16", "euler50") else sampler
        shift = self.settings["shift"]
        result = flow_sample(native_sampler, velocity, initial, nfe, shift, base, strength)[:frames]
        result[:locked] = reference[:locked]
        if redo:
            blend = torch.linspace(0, 1, redo, device=device)[:, None]
            result[locked : len(reference)] = torch.lerp(reference[locked:], result[locked : len(reference)], blend)
        if len(tail):
            result[after:] = tail[tail_redo:]
        if tail_redo:
            blend = torch.linspace(1, 0, tail_redo, device=device)[:, None]
            begin = frames - len(tail)
            result[begin:after] = torch.lerp(tail[:tail_redo], result[begin:after], blend)
        self._sync()
        return result, {
            "frames": frames,
            "model_frames": padded,
            "steps": steps,
            "nfe": nfe,
            "sampler": sampler,
            "condition_cache_hit": all(hits.values()),
            "condition_seconds": condition_seconds,
            "seconds": perf_counter() - started,
            "gdn_backend": self.gdn_backend,
            "conv_backend": self.conv_backend,
            "shift": shift,
            "guidance": "none",
            "cfg_scale": scale,
        }
