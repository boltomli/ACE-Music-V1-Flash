"""Compare full M4 Pro decoding against the streaming grid with the same weights and latent frames."""

import os
import sys
from time import perf_counter

import mlx.core as mx
import numpy as np

from acemusic.backend.mlx.audio_decoder import AceMusicFlashAudioDecoder

if os.environ.get("MLX_CONV_WINOGRAD") != "0":
    sys.exit("Run with MLX_CONV_WINOGRAD=0 to use direct convolutions.")
mx.set_cache_limit(2 << 30)
d = AceMusicFlashAudioDecoder(sys.argv[1])
print(mx.device_info()["device_name"])
assert mx.device_info().get("device_name") == "Apple M4 Pro"
assert not d.tensor and (d.chunk, d.overlap, d.chunk_batch) == (128, 32, 1)
print("frames  reference_s  full_decode_s  max_abs_error")
x = mx.random.normal((960, 128), key=mx.random.key(42))
mx.eval(x)
for length in (128, 345, 960):
    a = x[:length]
    start = perf_counter()
    reference = np.asarray(mx.concatenate(list(d.iter_pcm(a))))
    middle = perf_counter()
    result = np.asarray(d.decode(a))
    end = perf_counter()
    print(length, middle - start, end - middle, float(np.max(np.abs(reference - result))))
    assert result.shape == (length * 1920, 2) and np.isfinite(result).all()
    assert result.tobytes() == reference.tobytes()
    if length == 345:
        assert np.asarray(d.decode(a, start_sample=12345)).tobytes() == reference[12345:].tobytes()
