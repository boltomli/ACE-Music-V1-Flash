"""Text and lyric conditioning, flow matching and stereo decoding for ACE-Step 1.0."""

from contextlib import contextmanager
from pathlib import Path
import random
import re

import numpy as np

from ...lm.conditions import dit_language
from ...timeline import SAMPLE_RATE
from ..whole_song import WholeSong, assignment, audio_options

MODEL = "ace-step-1.0"
RATE = 44100
STRIDE = 8 * 512
STEPS = 60
GUIDANCE = 15.0
# The release's omega=10 changes the step around its mean, not the DC level.
OMEGA = 0.9 + 0.2 / (1 + np.exp(-1.0))


def guidance_active(i, steps):
    return steps // 4 <= i < 3 * steps // 4


@contextmanager
def weak_queries(modules):
    """ERG weakens only the second branch. Never leave hooks on the resident model."""
    def weaken(module, args, output):
        output[1:] *= 0.01
        return output

    handles = []
    try:
        for module in modules:
            handles.append(module.register_forward_hook(weaken))
        yield
    finally:
        for handle in handles:
            handle.remove()


def apg(positive, negative, momentum, scale):
    """Project per channel over both the frequency and time dimensions."""
    import torch

    axes = (-2, -1)
    momentum = positive.float() - negative.float() - 0.75 * momentum
    norm = torch.linalg.vector_norm(momentum, dim=axes, keepdim=True)
    delta = momentum * (2.5 / norm.clamp_min(2.5))
    unit = torch.nn.functional.normalize(positive.float(), dim=axes)
    delta = delta - (delta * unit).sum(dim=axes, keepdim=True) * unit
    return (positive + (scale - 1) * delta).to(positive.dtype), momentum


def normalize(values):
    options = audio_options(values, 10, 240)
    if options["duration"] is None:
        # The original 1.0 pipeline draws 30–240 seconds without a music LM.
        # Keep the draw reproducible and resolve it once before queueing.
        limit = options["max_duration"] or 240
        options["duration"] = random.Random(options["seed"]).randint(min(30, limit), limit)
    if any(options.get(key) is not None for key in ("bpm", "keyscale", "timesignature")):
        raise ValueError("For ACE-Step 1.0, include tempo, key and meter in the description")
    options.pop("sampling")
    options.update(sampler="flow_match_euler", steps=STEPS, cfg_scale=GUIDANCE)
    return assignment(options, values.get("batch"), model=MODEL)


def lyrics_ids(tokenizer, lyrics):
    """Preserve the release line breaks, section tags and Mandarin tone numbers."""
    if not lyrics.strip():
        return [0]
    language = dit_language(None, lyrics)
    ids = [261]
    for line in lyrics.split("\n"):
        line = line.strip().lower().replace('"', "")
        if line:
            lang = "en" if line.startswith("[") or language == "zxx" else language
            if re.search(r"[\u4e00-\u9fff]", line) and lang != "ja":
                from pypinyin import Style, lazy_pinyin

                line = "".join(lazy_pinyin(line, style=Style.TONE3, neutral_tone_with_five=True))
                lang = "zh-cn"
            elif lang == "zh":
                lang = "en"
            text = f"[{lang}]" + re.sub(r"\s+", "[SPACE]", line)
            ids.extend(tokenizer.encode(text).ids)
        ids.append(2)
    if len(ids) > 4096:
        raise ValueError("Shorten the lyrics for ACE-Step 1.0")
    return ids


def resample(stereo, seconds):
    from scipy.signal import resample_poly

    # The latent length rounds up to cover the final incomplete 4096-sample block.
    pcm = resample_poly(stereo[: seconds * RATE], 160, 147, axis=0)
    if pcm.shape != (seconds * SAMPLE_RATE, 2) or not np.isfinite(pcm).all() or not np.any(pcm):
        raise ValueError("Invalid ACE-Step 1.0 audio")
    return np.clip(pcm, -1, 1).astype(np.float32, copy=False)


class Step10Pipeline(WholeSong):
    backend = "pytorch"

    def __init__(self, args):
        from ...host.accelerator import enable_gpu_compatibility

        enable_gpu_compatibility()
        import torch
        from diffusers import AutoencoderDC
        from tokenizers import Tokenizer
        from transformers import AutoTokenizer, UMT5EncoderModel
        from ..pytorch.worker import select_device
        from .ace_step_transformer import ACEStepTransformer2DModel
        from .music_vocoder import ADaMoSHiFiGANV1

        self.device = str(select_device(args.audio_device))
        self.dtype = torch.float32 if self.device == "cpu" else torch.bfloat16
        if self.device.startswith("cuda") and not torch.cuda.is_bf16_supported():
            self.dtype = torch.float16
        root = args.models / "step10"
        self.text = AutoTokenizer.from_pretrained(root / "umt5-base", local_files_only=True)
        self.lyrics = Tokenizer.from_file(str(Path(__file__).with_name("vocab.json")))
        self.encoder = (
            UMT5EncoderModel.from_pretrained(root / "umt5-base", local_files_only=True, dtype=self.dtype)
            .eval()
            .to(self.device)
        )
        self.dit = (
            ACEStepTransformer2DModel.from_pretrained(
                root / "ace_step_transformer", local_files_only=True, torch_dtype=self.dtype, low_cpu_mem_usage=False
            )
            .eval()
            .to(self.device)
        )
        from ...lora import merge_torch

        merge_torch(MODEL, self.dit)
        if self.lyrics.get_vocab_size() != self.dit.lyric_embs.num_embeddings:
            raise ValueError("ACE-Step 1.0 lyrics vocabulary does not match the DiT checkpoint")
        # The codec is small enough for float32, including on CPU.
        self.dcae = (
            AutoencoderDC.from_pretrained(root / "music_dcae_f8c8", local_files_only=True, low_cpu_mem_usage=False)
            .eval()
            .to(self.device)
        )
        self.vocoder = (
            ADaMoSHiFiGANV1.from_pretrained(root / "music_vocoder", local_files_only=True, low_cpu_mem_usage=False)
            .eval()
            .to(self.device)
        )

    def close(self):
        self.encoder = self.dit = self.dcae = self.vocoder = None

    def conditions(self, options):
        import torch

        text = self.text(options["caption"], return_tensors="pt", truncation=True, max_length=256).to(self.device)
        attention = text.attention_mask.repeat(2, 1)
        blocks = self.encoder.encoder.block
        with weak_queries(blocks[i].layer[0].SelfAttention.q for i in (8, 9)):
            hidden = self.encoder(
                input_ids=text.input_ids.repeat(2, 1), attention_mask=attention
            ).last_hidden_state

        lyrics = options["lyrics"] or ""
        ids = torch.tensor([lyrics_ids(self.lyrics, lyrics)], device=self.device).repeat(2, 1)
        layers = self.dit.lyric_encoder.encoders
        with weak_queries(layers[i].self_attn.linear_q for i in (4, 5)):
            return self.dit.encode(
                hidden,
                attention,
                hidden.new_zeros(2, 512),
                ids,
                torch.full_like(ids, int(bool(lyrics.strip()))),
            )

    def generate(self, session):
        import torch
        from diffusers import FlowMatchEulerDiscreteScheduler

        options = session.options
        hidden, mask = self.conditions(options)
        frames = (options["duration"] * RATE + STRIDE - 1) // STRIDE
        generator = torch.Generator(device="cpu").manual_seed(options["seed"])
        latent = torch.randn(1, 8, 16, frames, generator=generator, device="cpu").to(self.device, self.dtype)
        attention = hidden.new_ones(2, frames)
        scheduler = FlowMatchEulerDiscreteScheduler(num_train_timesteps=1000, shift=3.0)
        scheduler.set_timesteps(options["steps"], device=self.device)
        momentum = 0
        queries = [
            attn.to_q
            for block in self.dit.transformer_blocks[15:20]
            for attn in (block.attn, block.cross_attn)
        ]
        for i, t in enumerate(scheduler.timesteps):
            if session.cancelled.is_set():
                raise InterruptedError
            guided = guidance_active(i, options["steps"])
            batch = 2 if guided else 1
            with weak_queries(queries if guided else ()):
                velocity = self.dit.decode(
                    latent.expand(batch, -1, -1, -1), attention[:batch], hidden[:batch],
                    mask[:batch], t.expand(batch), output_length=frames,
                ).sample
            if guided:
                velocity, momentum = apg(*velocity.chunk(2), momentum, options["cfg_scale"])
            dt = (scheduler.sigmas[i + 1] - scheduler.sigmas[i]).item()
            delta = velocity.float() * dt
            latent = (latent.float() + delta + (delta - delta.mean()) * float(OMEGA - 1)).to(self.dtype)
            session.dit_progress(i + 1, len(scheduler.timesteps))
        return latent

    def decode(self, latent, session):
        # Decode the stereo mel in one pass. Bound vocoder memory with overlapping
        # 512-frame tiles and discard the less reliable edges.
        mels = self.dcae.decoder(latent.float() / 0.1786 - 1.9091)
        mels = (mels * 0.5 + 0.5) * 14 - 11
        pieces = []
        for start in range(0, mels.shape[-1], 448):
            if session.cancelled.is_set():
                raise InterruptedError
            left = max(0, start - 32)
            right = min(mels.shape[-1], start + 448 + 32)
            audio = self.vocoder.decode(mels[0, :, :, left:right]).squeeze(1)
            skip = (start - left) * 512
            pieces.append(audio[:, skip : skip + 448 * 512].T.float().cpu().numpy())
        return resample(np.concatenate(pieces), session.options["duration"])

    def render(self, session):
        import torch

        options = session.options
        session.emit("metadata", metadata=dict(caption=options["caption"], duration=options["duration"]))
        with torch.inference_mode():
            return self.decode(self.generate(session), session)
