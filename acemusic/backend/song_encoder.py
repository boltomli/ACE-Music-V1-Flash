"""Turn a recording into a Flash latent and music tokens, in a process of its own.

``engine.py`` starts this once per uploaded song, so the encoder and the tokenizer's language model
leave the GPU as soon as the song is done. The two load one after the other.

    python -m acemusic.backend.song_encoder --backend mlx --audio audio.f32 --encoder DIR
        --decoder models/decoder --lm models/lm --text text.json --out encoded.npz
"""

import argparse
import json
import os
from pathlib import Path
import sys
from time import perf_counter

import numpy as np

from ..host.encoding import utf8_streams
from ..lm.audio_prompt import LOOP_DEPTH
from ..lora import DIT_ENV, ENV

# The exit status that asks the engine to free the GPU and try again.
OUT_OF_MEMORY = 75

# The RMS level Flash's own songs have. On three 60 s renders of one token sequence at -19 to
# -7 dBFS, the tokenizer recovered the most tokens at -13 dBFS twice and at -10 dBFS once.
LEVEL = 10 ** (-13 / 20)


def tokenizer_gain(audio):
    """The factor that brings a recording to ``LEVEL``; silence stays as it is."""
    rms = float(np.sqrt(np.mean(np.square(audio, dtype=np.float64))))
    return LEVEL / rms if rms > 1e-5 else 1.0


def pytorch(device):
    """The networks' loaders, the call that frees the GPU, and the out-of-memory errors."""
    from ..host.accelerator import enable_gpu_compatibility, gpu_api, is_gpu_type

    enable_gpu_compatibility()
    import torch

    from .pytorch.audio_tokenizer import tokenize
    from .pytorch.latent_encoder import load_encoder
    from .pytorch.worker import select_device

    device = select_device(device)

    def encoder(weights, decoder):
        net = load_encoder(weights, decoder, device)
        return lambda audio: net.encode(torch.from_numpy(audio)).float().cpu().numpy()

    def tokens(latent, *paths, caption, lyrics):
        ids, first = tokenize(torch.from_numpy(latent), *paths, caption, lyrics, device=device)
        return ids.numpy(), first

    def free():
        if is_gpu_type(device.type):
            gpu_api(device.type).empty_cache()

    return encoder, tokens, free, lambda error: isinstance(error, torch.OutOfMemoryError)


def mlx(_device):
    # As the audio worker: direct convolutions, not Winograd.
    os.environ.setdefault("MLX_CONV_WINOGRAD", "0")
    import mlx.core as mx

    from .mlx.audio_tokenizer import tokenize
    from .mlx.latent_encoder import LatentEncoder

    mx.set_cache_limit(1 << 30)

    def tokens(latent, *paths, caption, lyrics):
        return tokenize(latent, *paths, caption, lyrics)

    # MLX has no error class of its own for this: Metal reports "Insufficient Memory".
    return LatentEncoder, tokens, mx.clear_cache, lambda error: "memory" in str(error).lower()


def encode(args):
    # Read when the language model is built; generation may use another depth.
    os.environ["ACEMUSIC_LOOP_DEPTH"] = str(LOOP_DEPTH)
    # The tokenizer adapts the released language model, not one with the user's LoRA.
    for name in (ENV, DIT_ENV):
        os.environ.pop(name, None)
    load_encoder, tokenize, free, out_of_memory = {"pytorch": pytorch, "mlx": mlx}[args.backend](args.device)
    text = json.loads(args.text.read_text(encoding="utf-8")) if args.text else {}
    try:
        started = perf_counter()
        audio = np.fromfile(args.audio, dtype="<f4").reshape(-1, 2).T.copy()
        encoder = load_encoder(args.encoder / "ms2" / "ms2_latent_encoder.safetensors", args.decoder)
        latent = encoder(audio)
        # The saved latent keeps the song's own level; the tokenizer hears it at Flash's.
        gain = np.float32(tokenizer_gain(audio))
        leveled = latent if gain == 1 else encoder(audio * gain)
        encoded = perf_counter()
        del encoder
        free()
        folder = args.encoder / "tokenizer"
        tokens, first = tokenize(
            leveled,
            args.lm,
            folder / "flash-audiotok-lm-lora.safetensors",
            folder / "flash-audiotok-lm-projector.safetensors",
            caption=text.get("caption", ""),
            lyrics=text.get("lyrics", ""),
        )
    except RuntimeError as error:
        if not out_of_memory(error):
            raise
        print(f"Not enough GPU memory to encode the song: {error}", file=sys.stderr)
        return OUT_OF_MEMORY
    if not np.isfinite(latent).all():
        raise ValueError("the encoder returned a non-finite latent")
    np.savez(args.out, latent=latent, tokens=tokens, first=first, seconds=(encoded - started, perf_counter() - encoded))
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--backend", choices=("pytorch", "mlx"), default="pytorch")
    parser.add_argument("--audio", type=Path, required=True, help="48 kHz stereo float32 samples")
    parser.add_argument("--encoder", type=Path, required=True, help="the audio-encoder models folder")
    parser.add_argument("--decoder", type=Path, required=True)
    parser.add_argument("--lm", type=Path, required=True, help="the BF16 language model folder")
    parser.add_argument("--text", type=Path, help="JSON with the song's caption and lyrics")
    parser.add_argument("--device", help="PyTorch device")
    parser.add_argument("--out", type=Path, required=True)
    utf8_streams()
    sys.exit(encode(parser.parse_args()))


if __name__ == "__main__":
    main()
