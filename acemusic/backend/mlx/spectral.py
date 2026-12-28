"""Centred STFT and inverse STFT with a Hann window, equal to ``torch.stft`` and ``torch.istft``."""

from functools import lru_cache
import math

import mlx.core as mx


@lru_cache(maxsize=8)
def hann(size):
    return 0.5 - 0.5 * mx.cos(mx.arange(size, dtype=mx.float32) * (2 * math.pi / size))


def stft(x, size, hop, *, reflect=False):
    """Audio [n, samples] to complex [n, 1 + samples // hop, size // 2 + 1]."""
    half = size // 2
    if reflect:
        x = mx.concatenate([x[:, half:0:-1], x, x[:, -2 : -half - 2 : -1]], axis=1)
    else:
        x = mx.pad(x, [(0, 0), (half, half)])
    count = 1 + (x.shape[1] - size) // hop
    x = mx.contiguous(x)
    frames = mx.as_strided(x, (x.shape[0], count, size), (x.shape[1], hop, 1))
    return mx.fft.rfft(frames * hann(size), axis=-1)


def _overlap_add(frames, hop):
    """[n, t, size] to [n, t * hop + size rounded up to whole hops]."""
    n, t, size = frames.shape
    parts = -(-size // hop)
    frames = mx.pad(frames, [(0, 0), (0, 0), (0, parts * hop - size)]).reshape(n, t, parts, hop)
    # Part k of frame i lands on hop i + k: one shifted sum per part.
    total = mx.zeros((n, t + parts, hop), dtype=frames.dtype)
    for part in range(parts):
        total[:, part : part + t] += frames[:, :, part]
    return total.reshape(n, -1)


def istft(spectrum, size, hop, samples):
    """Complex [n, frames, size // 2 + 1] to audio [n, samples]."""
    window = hann(size)
    # A real signal has no imaginary part at 0 Hz or Nyquist. A predicted spectrum can have one,
    # and FFT libraries differ in whether they ignore it.
    edge = mx.real(spectrum[..., :: size // 2]).astype(mx.complex64)
    spectrum = mx.concatenate((edge[..., :1], spectrum[..., 1:-1], edge[..., 1:]), axis=-1)
    frames = mx.fft.irfft(spectrum, n=size, axis=-1) * window
    envelope = _overlap_add(mx.broadcast_to(mx.square(window), (1, frames.shape[1], size)), hop)
    half = size // 2
    return _overlap_add(frames, hop)[:, half : half + samples] / envelope[:, half : half + samples]
