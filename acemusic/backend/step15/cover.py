"""Encode a library recording to the same 5 Hz codes used by the 1.5 LM."""

import json
import re

import numpy as np

from ...audio_output import committed_pcm
from ...timeline import FRAME_RATE, SAMPLE_RATE, SAMPLES_PER_FRAME
from .lm import RATE, validate


def saved_codes(path, options):
    """Preserve the 5 Hz sequence of a native 1.5 song across DiT variants."""
    name = options.get("reference_checkpoint")
    if not name:
        return None
    if not isinstance(name, str) or not re.fullmatch(r"compute-[0-9a-f]{32}\.npz", name):
        raise ValueError("Invalid reference checkpoint")
    file = path.parent / name
    if file.resolve() != file:
        raise ValueError("Invalid reference checkpoint path")
    with np.load(file, allow_pickle=False) as saved:
        header = json.loads(saved["metadata"].item())
    if header["id"] != options["reference_id"] or header["options"].get("model") != "ace-step-1.5":
        raise ValueError("Unexpected source model or song")
    state = header["state"]
    if not state.get("think", True):
        # The DiT made this song without codes, so they come from its recording.
        return None
    validate(state)
    count = options["duration"] * RATE
    if len(state["codes"]) < count:
        raise ValueError("Reference codes do not cover the requested duration")
    return state["codes"][:count]


def schedule(params, strength=0.0):
    """Start at the original ACE-Step step nearest to the requested noise level."""
    grid = np.linspace(1, 0, params["num_inference_steps"] + 1)
    shift = params["shift"]
    grid = shift * grid / (1 + (shift - 1) * grid)
    start = np.argmin(np.abs(grid[:-1] - (1 - strength)))
    return grid[start:]


def initial_state(noise, source, t):
    """Keep raw audio detail alongside the discrete semantic condition."""
    if source.shape != noise.shape:
        raise ValueError("Reference frames do not match the diffusion window")
    return float(t) * noise + (1 - float(t)) * source


def source_path(root, key):
    # The HTTP caller supplies a library ID, never a path on the host.
    if root is None or not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{32}", key):
        raise ValueError("Expected a reference song ID")
    path = root.resolve() / key / "audio.f32"
    if path.resolve() != path or not path.is_file() or path.stat().st_size < 8:
        raise ValueError("Reference song has no local audio")
    return path


def source_seconds(root, key):
    samples = source_path(root, key).stat().st_size // 8
    # The existing 1.5 timeline expects whole seconds. Preserve the last note.
    return max(10, (samples + SAMPLE_RATE - 1) // SAMPLE_RATE)


def encode_source(audio, seconds, encode, cancelled):
    """Run the convolutional VAE in bounded windows, discarding the edge context."""
    frames = seconds * FRAME_RATE
    latent = np.empty((frames, 128), dtype=np.float32)
    peak = 0.0
    for start in range(0, frames, 250):
        if cancelled():
            raise InterruptedError
        end = min(frames, start + 250)
        left, right = max(0, start - 16), min(frames, end + 16)
        pcm = audio[left * SAMPLES_PER_FRAME : right * SAMPLES_PER_FRAME]
        if len(pcm):
            if not np.isfinite(pcm).all():
                raise ValueError("Invalid reference audio")
            peak = max(peak, float(np.abs(pcm).max()))
        missing = (right - left) * SAMPLES_PER_FRAME - len(pcm)
        if missing:
            pcm = np.pad(pcm, ((0, missing), (0, 0)))
        moments = encode(pcm)
        latent[start:end] = moments[start - left : end - left]
    if not peak or not np.isfinite(latent).all():
        raise ValueError("Silent or invalid reference audio")
    return latent


def cover_codes(session, pipe, backend):
    """Use one posterior draw per source frame, independent of DiT window boundaries."""
    options = session.options
    path = source_path(session.directory.parent, options["reference_id"])
    original = saved_codes(path, options)
    audio = committed_pcm(path)
    seconds = options["duration"]
    cancelled = session.cancelled.is_set
    if backend == "mlx":
        from .mlx import SourceEncoder

        encoder = SourceEncoder(pipe.vae.root)
        moments = encode_source(audio, seconds, encoder, cancelled)
        del encoder
    else:
        import torch

        def encode(pcm):
            with torch.inference_mode():
                x = torch.tensor(pcm.T[None], device=pipe.vae.device, dtype=pipe.vae.dtype)
                posterior = pipe.vae.encode(x).latent_dist
                return posterior.parameters[0].T.float().cpu().numpy()

        moments = encode_source(audio, seconds, encode, cancelled)

    mean, scale = np.split(moments, 2, axis=1)
    # Oobleck's diagonal Gaussian uses softplus, not log variance. The VAE
    # and diffusion noise must never reuse the same random sequence.
    rng = np.random.default_rng([options["seed"], 1])
    latent = mean + (np.logaddexp(scale, 0) + 1e-4) * rng.standard_normal(mean.shape, dtype=np.float32)
    session.cover_latent = latent
    if original is not None:
        return original

    codes = []
    for start in range(0, len(latent), 250):
        if cancelled():
            raise InterruptedError
        tile = latent[start : start + 250]
        if backend == "mlx":
            codes.extend(pipe.source_tokens(tile))
        else:
            with torch.inference_mode():
                x = torch.tensor(tile[None], device=pipe.transformer.device, dtype=pipe.transformer.dtype)
                _, indices = pipe.audio_tokenizer.tokenize(x)
                codes.extend(indices.flatten().tolist())
    if len(codes) != seconds * RATE:
        raise ValueError("Unexpected reference token count")
    return codes
