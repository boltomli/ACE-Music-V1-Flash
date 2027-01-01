"""Turn 5 Hz codes into waveform with the ACE-Step components in Diffusers."""

import gc
import hashlib
import json
import math
from contextlib import contextmanager
from pathlib import Path

from ...timeline import SAMPLE_RATE, SAMPLES_PER_FRAME
from ..fp16 import fit, number_format
from ..song_checkpoint import GIB, weight_bytes
from .cover import initial_state, schedule
from .lm import CODEBOOK, RATE, validate

# Decode Oobleck latents in bounded 10-second tiles with 16 frames of edge context
# (matching cover.py's encoder window and mlx/oobleck.py's receptive-field halo).
VAE_DECODE_TILE = 250
VAE_DECODE_HALO = 16
# What the DiT and the VAE need beside their weights: for ten minutes of music on an H100, Turbo
# took 2.4 GiB and XL 3.1 GiB.
WORKING_MEMORY = 3 * GIB

DIT_RELEASES = json.loads((Path(__file__).parents[2] / "data" / "step15_dit.json").read_text(encoding="utf-8"))
# Initial selection shared by the settings and download previews. An explicit
# checkpoint passed to the offline probe still determines its own recipe.
DEFAULT_LM_SIZE = "4B"
DEFAULT_DIT = "xl-sft"


def verify_dit(root, dit, turbo, layout):
    """Check an explicit release before loading it. Base and SFT can have identical configs."""
    release = DIT_RELEASES[dit]
    if turbo != (release["variant"] == "turbo"):
        raise ValueError(f"Selected {dit} is incompatible with is_turbo={turbo}")
    if layout not in release:
        raise ValueError(f"No verified {layout} export for {dit}")

    # The probe verifies the actual selected shards. Setup can reuse its download
    # integrity checks instead of hashing every weight again for each song.
    expected = release[layout]["sha256"]
    if layout == "original":
        from .weights import shards

        names = {path.name for path in shards(root)}
    else:
        names = {path.relative_to(root).as_posix() for path in (root / "transformer").glob("*.safetensors")}
    if names != set(expected):
        raise ValueError(f"Unexpected DiT weight files for {dit}")
    for name, digest in expected.items():
        with (root / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
                raise ValueError(f"DiT weights do not match {dit}: {name}")


def sampling_params(turbo):
    """The distilled DiT runs a single branch. Only non-Turbo weights use APG."""
    if type(turbo) is not bool:
        raise ValueError("Expected a boolean is_turbo in the DiT config")
    if turbo:
        return dict(num_inference_steps=8, guidance_scale=1.0, shift=3.0)
    return dict(num_inference_steps=50, guidance_scale=7.0, shift=3.0)


def recipe(root, dit=None):
    """Fail early for older text-only Diffusers exports."""
    exported = (root / "model_index.json").is_file()
    if exported:
        index = json.loads((root / "model_index.json").read_text())
        if index.get("_class_name") != "AceStepPipeline" or not all(
            index.get(key) and index[key][0] for key in ("audio_tokenizer", "audio_token_detokenizer")
        ):
            raise ValueError("Expected an ACE-Step pipeline with both audio tokenizer and detokenizer")
        fsq = json.loads((root / "audio_tokenizer/config.json").read_text())
        config = json.loads((root / "transformer/config.json").read_text())
    else:
        config = fsq = json.loads((root / "config.json").read_text())
        if config.get("model_type") != "acestep":
            raise ValueError("Expected an original ACE-Step 1.5 DiT directory")
    if math.prod(fsq["fsq_input_levels"]) != CODEBOOK or fsq["pool_window_size"] != 5:
        raise ValueError("Incompatible ACE-Step codebook")
    params = sampling_params(config.get("is_turbo"))
    if dit is not None:
        verify_dit(root, dit, config["is_turbo"], "diffusers" if exported else "original")
    return params


def check_pcm(pcm, seconds):
    """A peak-normalized WAV can still contain mostly a constant offset."""
    import numpy as np

    if pcm.shape != (seconds * SAMPLE_RATE, 2) or not np.isfinite(pcm).all():
        raise ValueError(f"Invalid audio {pcm.shape}")
    # Check each channel independently. Opposite offsets can cancel in the stereo mean.
    offset = np.abs(pcm.mean(axis=0, dtype=np.float64))
    signal = pcm.std(axis=0, dtype=np.float64)
    if np.any(signal <= offset):
        raise ValueError(f"Silent or DC-dominated audio (offset={offset}, AC RMS={signal})")


def vae_path(root, vae="official"):
    """Use the selected decoder for both reference encoding and generation."""
    if vae == "official":
        return root / "vae"
    if vae != "scragvae":
        raise ValueError("Unknown ACE-Step VAE")
    inventory = Path(__file__).parents[2] / "data" / "addons.json"
    parts = json.loads(inventory.read_text(encoding="utf-8"))
    component = next(part for part in parts if part["id"] == "scragvae")
    folder = root / Path(component["directory"]).name
    for file in component["files"]:
        path = folder / file["path"]
        if not path.is_file() or path.stat().st_size != file["size"]:
            raise FileNotFoundError(f"Incomplete ScragVAE installation: {path}")
    return folder


def audio_path(root, dit):
    if dit:
        for suffix in ("-diffusers", ""):
            path = root / f"acestep-v15-{dit}{suffix}"
            if path.is_dir():
                return path
    return root


def audio_bytes(root, dit, vae="official"):
    """What the text encoder, the DiT and the VAE take on the card while they make a song."""
    folders = (audio_path(root, dit), root / "Qwen3-Embedding-0.6B", vae_path(root, vae))
    return sum(weight_bytes(folder.rglob("*.safetensors")) for folder in folders) + WORKING_MEMORY


def load_audio(root, dit, device_name, *, vae="official"):
    root = audio_path(root, dit)
    params = recipe(root, dit)
    from acemusic.host.accelerator import enable_gpu_compatibility

    enable_gpu_compatibility()
    from acemusic.backend.pytorch.worker import select_device

    from diffusers import AceStepPipeline

    device = select_device(device_name)
    dtype = number_format(device)
    if (root / "model_index.json").is_file():
        shared = {}
        if not (root / "text_encoder").is_dir():
            # Managed downloads use one text encoder and VAE for every DiT.
            from transformers import AutoModel, AutoTokenizer

            text = root.parent / "Qwen3-Embedding-0.6B"
            shared = dict(
                tokenizer=AutoTokenizer.from_pretrained(text, local_files_only=True),
                text_encoder=AutoModel.from_pretrained(text, dtype=dtype, local_files_only=True),
            )
        if shared or vae == "scragvae":
            from diffusers import AutoencoderOobleck

            shared["vae"] = AutoencoderOobleck.from_pretrained(
                vae_path(root.parent, vae), torch_dtype=dtype, local_files_only=True
            )
        pipe = AceStepPipeline.from_pretrained(root, local_files_only=True, torch_dtype=dtype, **shared)
    else:
        from .weights import load_original

        pipe = load_original(root, dtype, vae=vae)
    from ...lora import merge_torch

    merge_torch("ace-step-1.5", pipe.transformer)
    fit(pipe.transformer, pipe.transformer.proj_in_conv)
    for encoder in (pipe.condition_encoder.lyric_encoder, pipe.condition_encoder.timbre_encoder):
        fit(encoder, encoder.embed_tokens)
    pipe.to(device)
    if pipe.sample_rate != SAMPLE_RATE or pipe.latents_per_second != RATE * 5:
        raise ValueError("Incompatible VAE geometry")
    return pipe, params


# Upstream routes both LM codes and tokenized source audio through the
# cover task. A bare text2music DiT (no codes) uses the mask instruction,
# and the release's silence latent stands where the decoded codes would be.
COVER_INSTRUCTION = "Generate audio semantic tokens based on the given conditions:"
TEXT_INSTRUCTION = "Fill the audio semantic mask based on the given conditions:"


def instruction(data):
    return COVER_INSTRUCTION if data.get("think", True) else TEXT_INSTRUCTION


def cover_prompts(data):
    """Match ACE-Step's SFT_GEN_PROMPT and separate lyric input on MLX."""
    meta = data["metadata"]
    fields = "".join(f"- {key}: {meta.get(key) or 'N/A'}\n" for key in ("bpm", "timesignature", "keyscale"))
    caption = (
        f"# Instruction\n{instruction(data)}\n\n"
        f"# Caption\n{meta['caption']}\n\n# Metas\n{fields}- duration: {meta['duration']} seconds\n<|endoftext|>\n"
    )
    lyrics = f"# Languages\n{meta['language']}\n\n# Lyric\n{data['lyrics']}<|endoftext|>"
    return caption, lyrics


def audio_conditions(data, codes):
    """Keep song metadata fixed when the available code span changes."""
    meta = data["metadata"]
    return dict(
        task_type="cover" if codes is not None else "text2music",
        instruction=instruction(data),
        prompt=meta["caption"],
        lyrics=data["lyrics"],
        vocal_language=meta["language"],
        audio_duration=meta["duration"],
        bpm=meta.get("bpm"),
        keyscale=meta.get("keyscale"),
        # The LM uses a YAML integer and the DiT uses text for the same meter.
        timesignature=str(meta["timesignature"]) if "timesignature" in meta else None,
        audio_codes="".join(f"<|audio_code_{i}|>" for i in codes) if codes is not None else None,
    )


def turbo_correction(state, residual, t):
    """Default Turbo DCW. Haar decomposition and reconstruction cancel the sqrt(2)s.

    For Euler, x_next - predicted_clean equals t_next * velocity. Filter this
    difference pairwise in time, with a zero partner for an odd final frame.
    The result is applied before locking any streamed overlap.
    """
    low, high = 0.05 * t, 0.02 * (1 - t)
    same, other = (low + high) / 2, (low - high) / 2
    even = residual[:, 0:-1:2]
    odd = residual[:, 1::2]
    result = state + same * residual
    result[:, 0:-1:2] = result[:, 0:-1:2] + other * odd
    result[:, 1::2] = result[:, 1::2] + other * even
    return result


def torch_cover(params, request, noise):
    """Diffusers accepts initial latents and the remaining nonzero sigmas."""
    import torch

    grid = schedule(params, request["cover_noise_strength"])
    source = torch.as_tensor(request["source_latent"], device=noise.device)[None]
    start = initial_state(noise.float(), source, grid[0]).to(noise.dtype)
    return dict(latents=start, timesteps=grid[:-1].tolist())


@contextmanager
def whole_length(pipe, frames):
    """Put the release's silence latent after the frames whose codes exist."""
    prepare = pipe.prepare_src_latents

    def extend(*args, **kwargs):
        import torch

        source, known = prepare(*args, **kwargs)
        if known >= frames:
            return source, known
        rest = pipe.condition_encoder.silence_latent[:, known:frames].to(source)
        return torch.cat([source, rest.expand(len(source), -1, -1)], dim=1), frames

    pipe.prepare_src_latents = extend
    try:
        yield
    finally:
        # Only the instance was changed. Remove that, so the class method shows again.
        del pipe.prepare_src_latents


def run_diffusion(pipe, params, callback, **kwargs):
    """Use the Diffusers scheduler, adding the original Turbo correction only."""
    if params["guidance_scale"] > 1:
        return pipe(**kwargs, **params, callback_on_step_end=callback)

    # The pipeline callback exposes latents but not the velocity. Capture one
    # prediction per Euler step and remove the hook even on pause or failure.
    velocity = None

    def capture(module, inputs, output):
        nonlocal velocity
        velocity = output[0]

    def correct(pipe, index, t, values):
        end = float(pipe.scheduler.sigmas[index + 1])
        if end:
            x = values["latents"]
            values["latents"] = turbo_correction(x.float(), velocity.float() * end, t).to(x.dtype)
        return callback(pipe, index, t, values) if callback else values

    handle = pipe.transformer.register_forward_hook(capture)
    try:
        return pipe(**kwargs, **params, callback_on_step_end=correct)
    finally:
        handle.remove()


def release_diffusion(pipe):
    """Free the diffusion and text towers before VAE upsampling when no later windows follow."""
    for name in ("transformer", "text_encoder", "condition_encoder", "audio_tokenizer", "audio_token_detokenizer"):
        if hasattr(pipe, name):
            setattr(pipe, name, None)
    gc.collect()
    import torch

    if torch.cuda.is_available():
        torch.cuda.empty_cache()
    elif getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        torch.mps.empty_cache()


def decode_latents(vae, latent, cancelled=None, *, tile=VAE_DECODE_TILE, halo=VAE_DECODE_HALO):
    """Run the convolutional VAE in bounded windows, discarding the edge context."""
    import numpy as np
    import torch

    frames = latent.shape[1]
    if not frames:
        return np.empty((0, 2), dtype=np.float32)
    parts = []
    with torch.inference_mode():
        for start in range(0, frames, tile):
            if cancelled and cancelled():
                raise InterruptedError
            end = min(frames, start + tile)
            left = max(0, start - halo)
            right = min(frames, end + halo)
            audio = vae.decode(latent[:, left:right].transpose(1, 2)).sample[0].T.float().cpu().numpy()
            offset = (start - left) * SAMPLES_PER_FRAME
            count = (end - start) * SAMPLES_PER_FRAME
            piece = audio[offset : offset + count]
            if offset or offset + count < len(audio):
                piece = piece.copy()
            parts.append(piece)
    return np.concatenate(parts, axis=0) if len(parts) > 1 else parts[0]


def normalize_peak(pcm):
    """Match Diffusers AceStepPipeline's -1 dBFS offline peak normalization."""
    import numpy as np

    peak = float(np.max(np.abs(pcm)))
    if peak > 1.0:
        pcm = pcm / np.float32(peak)
        peak = 1.0
    target = 10.0 ** (-1.0 / 20.0)
    return (pcm * np.float32(target / max(peak, 1e-6))).astype(np.float32, copy=False)


def decode(pipe, params, data, seed, cancelled=None, *, progress=None, staged=False):
    """Share the exact sampling path between the service and offline comparisons."""
    import torch

    def step_end(pipe, index, timestep, tensors):
        if cancelled and cancelled():
            raise InterruptedError
        if progress:
            progress(index + 1, steps)
        return tensors

    validate(data)
    if cancelled is not None and cancelled():
        raise InterruptedError
    generator = torch.Generator(device="cpu").manual_seed(seed)
    extra = {}
    if "source_latent" in data:
        noise = pipe.prepare_latents(
            1, data["metadata"]["duration"], pipe.transformer.dtype, pipe.transformer.device, generator=generator
        )
        extra = torch_cover(params, data, noise)
    steps = len(extra["timesteps"]) if "timesteps" in extra else params["num_inference_steps"]
    latent = run_diffusion(
        pipe,
        params,
        step_end if cancelled or progress else None,
        **audio_conditions(data, data.get("codes")),
        generator=generator,
        **extra,
        output_type="latent",
    ).audios
    extra.clear()
    if staged:
        # Offline decode has no later windows. Free the DiT and text encoders before upsampling.
        release_diffusion(pipe)
    pcm = decode_latents(pipe.vae, latent, cancelled)
    check_pcm(pcm, data["metadata"]["duration"])
    return normalize_peak(pcm)
