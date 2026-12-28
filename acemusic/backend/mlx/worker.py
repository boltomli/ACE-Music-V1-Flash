"""Run the DiT and the audio decoder in one MLX worker."""

import argparse
import os
from pathlib import Path
import sys

import mlx.core as mx
import numpy as np

from ...host.loading import model_load, report_model_loads
from ...host.encoding import utf8_streams
from ...host.logging_setup import configure, get_logger
from ..audio import audio_handler, serve_requests

log = get_logger("audio/mlx")


def memory():
    """MLX allocator figures after a request, in MiB; release cached Metal buffers."""
    peak = round(mx.get_peak_memory() / 1024**2)
    mx.clear_cache()
    return {
        "mlx_memory_mib": {
            "active": round(mx.get_active_memory() / 1024**2),
            "cache": round(mx.get_cache_memory() / 1024**2),
            "peak": peak,
        }
    }


def serve(args):
    """Load both models once. Keep model diagnostics off the JSON reply stream."""
    output = sys.stdout
    sys.stdout = sys.stderr
    # Loader events and replies are read as UTF-8 whatever the machine's code page is.
    utf8_streams(output, sys.stderr)
    configure("audio/mlx")
    from .audio_decoder import AceMusicFlashAudioDecoder
    from .dit import AceMusicFlashDiT

    log.info("MLX audio worker on the GPU, sharing unified memory with the language model")
    mx.set_default_device(mx.gpu)
    # The language model and this worker share unified memory. Retain enough scratch for
    # the decoder's large activations during a request, and release freed buffers afterwards.
    cache_mb = int(os.environ.get("ACEMUSIC_MLX_CACHE_LIMIT_MB", "2048"))
    mx.set_cache_limit(max(0, cache_mb) * 1024**2)
    with report_model_loads(output, "mlx"):
        with model_load("DiT", args.dit):
            dit = AceMusicFlashDiT(args.dit)
        with model_load("Audio decoder", args.decoder):
            decoder = AceMusicFlashAudioDecoder(args.decoder)
    mx.clear_cache()
    post_filter = None
    if args.hissyfilter:
        from .hissyfilter import loader

        post_filter = loader(args.hissyfilter)
    handle = audio_handler(
        dit, decoder, backend="mlx", to_array=mx.array, to_numpy=np.asarray, measure=memory, post_filter=post_filter
    )
    serve_requests(
        output,
        {"ready": "audio", "backend": "mlx", "device": "gpu", "text_encoder_bits": dit.text_encoder_bits},
        handle,
    )


def main():
    """Start the MLX audio worker from command-line model paths."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dit", type=Path, required=True)
    parser.add_argument("--decoder", type=Path, required=True, help="audio decoder model directory")
    parser.add_argument(
        "--hissyfilter", type=Path, help="Hissyfilter weights, loaded for the first song that uses them"
    )
    serve(parser.parse_args())


if __name__ == "__main__":
    main()
