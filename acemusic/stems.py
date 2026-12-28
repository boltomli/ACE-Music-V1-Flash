"""Stems of one library song: section markers and the files the Studio page plays.

Separation itself runs in audio.cpp (`backend.audiocpp.separate`). This module
only measures the mix and writes what came back, without loudness changes, so
the stems still add up to the song.
"""

from pathlib import Path

import numpy as np

RATE = 48000
HOP = 0.25  # seconds between feature frames
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"


def features(audio, rate=RATE):
    """Log band energies and a chroma per frame, standardized per dimension."""
    audio = np.asarray(audio)
    size, hop = 8192, int(rate * HOP)
    if len(audio) < size:
        return np.zeros((0, 44), dtype="float32")
    frames = np.lib.stride_tricks.sliding_window_view(audio, size, axis=0)[::hop]
    window = np.hanning(size).astype("float32")
    frequencies = np.fft.rfftfreq(size, 1 / rate)
    edges = np.geomspace(40, min(16000, rate / 2 - 1), 33)
    band = np.digitize(frequencies, edges) - 1
    valid = (frequencies >= 55) & (frequencies <= 5000)
    pitch = np.zeros_like(frequencies, dtype=int)
    pitch[valid] = np.round(12 * np.log2(frequencies[valid] / 440)).astype(int) % 12
    groups = [np.flatnonzero(band == b) for b in range(32)]
    pitches = [np.flatnonzero(valid & (pitch == p)) for p in range(12)]
    data = np.empty((len(frames), 44), dtype=np.float32)
    batch_size = 32  # 1 MiB of mono float32 samples per FFT batch.
    for start in range(0, len(frames), batch_size):
        # Downmix only samples used by this batch, not the entire recording.
        block = frames[start : start + batch_size].astype(np.float32, copy=False)
        if block.ndim == 2:
            mono = block
        elif block.shape[1] == 2:
            mono = block[:, 0] + block[:, 1]
            mono *= 0.5
        else:
            mono = block.mean(axis=1)
        power = np.abs(np.fft.rfft(mono * window, axis=1))
        np.square(power, out=power)
        batch = data[start : start + len(block)]
        for column, bins in enumerate(groups):
            batch[:, column] = power[:, bins].sum(axis=1)
        batch[:, :32] = np.log10(batch[:, :32] + 1e-10)
        chroma = batch[:, 32:]
        for column, bins in enumerate(pitches):
            chroma[:, column] = power[:, bins].sum(axis=1)
        chroma /= chroma.sum(axis=1, keepdims=True) + 1e-12
        chroma *= 4
    # Two seconds of smoothing keep note changes from looking like new sections.
    kernel = np.ones(8) / 8
    data = np.stack([np.convolve(column, kernel, mode="same") for column in data.T], axis=1)
    return ((data - data.mean(axis=0)) / (data.std(axis=0) + 1e-6)).astype("float32")


def novelty(data, half):
    """Foote's checkerboard novelty over the cosine self-similarity matrix."""
    if half == 0:
        return np.zeros(len(data))
    unit = data / (np.linalg.norm(data, axis=1, keepdims=True) + 1e-9)
    # The checkerboard is w w.T for a signed Gaussian w. For each local
    # feature window X, w.T (X X.T) w = ||w.T X||². Never form the song-wide
    # similarity matrix. The even window ends at i + half - 1, inclusive.
    weights = np.exp(-0.5 * np.linspace(-2, 2, 2 * half) ** 2)
    weights[half:] *= -1
    padded = np.pad(unit, ((half, half - 1), (0, 0)), mode="edge")
    windows = np.lib.stride_tricks.sliding_window_view(padded, 2 * half, axis=0)
    contrast = np.einsum("ijk,k->ij", windows, weights)
    return np.einsum("ij,ij->i", contrast, contrast)


def sections(audio, rate=RATE, bpm=None, beats=4, shortest=8.0):
    """Section starts in seconds, labelled so that similar sections share a letter.

    With a known tempo every boundary is moved to the nearest bar line.
    """
    data = features(audio, rate)
    seconds = len(audio) / rate
    if len(data) < 4 * shortest / HOP:
        return [{"start": 0.0, "label": "A"}] if seconds else []
    half = int(round(shortest / HOP / 2))
    curve = novelty(data, half)
    gap = int(shortest / HOP)
    threshold = curve.mean() + 0.5 * curve.std()
    peaks = []
    limit = max(1, int(seconds // shortest))
    eligible = np.zeros(len(curve), dtype=bool)
    eligible[gap : len(curve) - gap + 1] = True
    for i in np.argsort(curve)[::-1]:
        if curve[i] < threshold or len(peaks) >= limit:
            break
        if eligible[i]:
            peaks.append(int(i))
            # Exclude only closer peaks; exactly one gap away is allowed.
            eligible[i - gap + 1 : i + gap] = False
    starts = [p * HOP + 8192 / rate / 2 for p in sorted(peaks)]
    if bpm and 30 <= bpm <= 300:
        bar = 60 / bpm * max(1, int(beats))
        starts = [round(start / bar) * bar for start in starts]
    starts = sorted({round(s, 3) for s in starts if shortest / 2 < s < seconds - shortest / 2})
    bounds = [0.0, *starts, seconds]
    profiles = []
    next_label = 0
    result = []
    for begin, end in zip(bounds, bounds[1:]):
        frames = data[int(begin / HOP) : max(int(begin / HOP) + 1, int(end / HOP))]
        # The median ignores the frames that straddle a boundary or the song's edges.
        profile = np.median(frames, axis=0)
        profile /= np.linalg.norm(profile) + 1e-9
        scores = [float(profile @ other) for other in profiles]
        best = int(np.argmax(scores)) if scores else -1
        if best >= 0 and scores[best] > 0.8:
            label = result[best]["label"]
        else:
            label = LETTERS[next_label]
            next_label = min(next_label + 1, len(LETTERS) - 1)
        profiles.append(profile)
        result.append({"start": round(begin, 3), "label": label})
    return result


def write(stems, folder):
    """One 192 kbps Opus file per stem at 48 kHz like the song, and the scale they were stored at.

    A stem can peak above full scale even when the song does not. Every stem is then
    stored at the same lower scale, so none clips and they still add up to the song
    once multiplied by 1 / scale.
    """
    from .audio_output import OPUS

    import soundfile as sf

    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    loudest = max((float(np.abs(pcm).max()) for pcm in stems.values() if len(pcm)), default=0.0)
    scale = 1.0 if loudest <= 0.999 else 0.999 / loudest
    written = []
    for name, pcm in stems.items():
        path = folder / f"{name}.opus"
        sf.write(str(path), np.clip(pcm * scale, -1, 1), RATE, **OPUS)
        peak = float(np.abs(pcm).max()) if len(pcm) else 0.0
        rms = float(np.sqrt(np.mean(np.square(pcm, dtype="float64")))) if len(pcm) else 0.0
        written.append({"name": name, "file": path.name, "peak": round(peak, 6), "rms": round(rms, 6)})
    return written, round(scale, 6)


def _check_rate(rate):
    if rate != RATE:
        raise ValueError(f"Expected a 48 kHz stem, got {rate} Hz")


def read(path, scale=1.0, length=None):
    """A stored stem back at the song's level, trimmed or padded to the song's length."""
    import soundfile as sf

    pcm, rate = sf.read(str(path), dtype="float32", always_2d=True)
    _check_rate(rate)
    if pcm.shape[1] == 1:
        pcm = np.repeat(pcm, 2, axis=1)
    pcm = pcm[:, :2] / np.float32(scale or 1.0)
    if length is not None:
        pcm = pcm[:length] if len(pcm) >= length else np.pad(pcm, ((0, length - len(pcm)), (0, 0)))
    return np.ascontiguousarray(pcm, dtype="float32")


def _mix_blocks(tracks, samples):
    """Yield a borrowed stereo buffer valid until the next iteration; short stems add silence."""
    from .audio_output import BLOCK

    for source, _, _ in tracks:
        _check_rate(source.samplerate)
    # Decoder scratch is shared across tracks, including repeated copies of a stem.
    size = min(samples, BLOCK)
    scratch = np.empty(size * max((source.channels for source, _, _ in tracks), default=2), dtype=np.float32)
    accumulator = np.empty((size, 2), dtype=np.float32)
    for start in range(0, samples, BLOCK):
        count = min(BLOCK, samples - start)
        mix = accumulator[:count]
        mix.fill(0)
        for source, scale, volume in tracks:
            buffer = scratch[: count * source.channels].reshape(count, source.channels)
            pcm = source.read(out=buffer)[:, :2]
            if len(pcm) != count and source.format == "RAW":
                raise ValueError("Recording ended during Studio mixdown")
            # Mono broadcasts to both channels. Keep the two float32 roundings
            # separate to match read() followed by the Studio volume control.
            pcm /= np.float32(scale or 1.0)
            pcm *= np.float32(volume)
            mix[: len(pcm)] += pcm
        yield mix


def write_mix(tracks, samples, destination):
    """Publish a library recording only after every decoder and output block succeeds."""
    from tempfile import TemporaryDirectory

    destination = Path(destination)
    with TemporaryDirectory(dir=destination.parent) as folder:
        temporary = Path(folder) / destination.name
        peak = 0.0
        with temporary.open("wb") as output:
            for block in _mix_blocks(tracks, samples):
                # Preserve NaNs like the full-array reduction without allocating abs(block).
                magnitude = np.maximum(block.max(), -block.min())
                peak = float(np.maximum(peak, magnitude))
                block.astype("<f4", copy=False).tofile(output)
        temporary.replace(destination)
    return {"samples": samples, "peak": round(peak, 4)}


def reference(pcm, seconds=30.0, rate=RATE):
    """The loudest stretch of a voice reference, at most `seconds` long.

    Voice-cloning models read a short reference; the stretch with the most energy is the
    one most likely to be sung rather than silence or a quiet intro.
    """
    pcm = np.asarray(pcm, dtype="float32")
    size = int(seconds * rate)
    if len(pcm) <= size:
        return pcm
    hop = rate // 2
    energy = np.square(pcm[: len(pcm) // hop * hop].mean(axis=1)).reshape(-1, hop).sum(axis=1)
    window = max(1, size // hop)
    sums = np.convolve(energy, np.ones(window), mode="valid")
    start = int(np.argmax(sums)) * hop
    return pcm[start : start + size]


def match_level(voice, source, rate=RATE):
    """Scale a converted vocal so it sits in the mix where the original vocal did.

    Levels are compared only where the original sings, and the change is bounded.
    """
    hop = rate // 10
    count = min(len(voice), len(source)) // hop
    if not count:
        return voice
    a = np.sqrt(np.mean(np.square(source[: count * hop].mean(axis=1)).reshape(count, hop), axis=1))
    b = np.sqrt(np.mean(np.square(voice[: count * hop].mean(axis=1)).reshape(count, hop), axis=1))
    sung = a > a.max() * 0.05
    if not sung.any() or not b[sung].any():
        return voice
    gain = float(np.clip(np.sqrt(np.mean(a[sung] ** 2) / max(np.mean(b[sung] ** 2), 1e-12)), 0.25, 4.0))
    return (voice * np.float32(gain)).astype("float32")


def write_one(pcm, folder, name, scale):
    """Add one track to a song's stems at the stems' shared scale."""
    import soundfile as sf
    from .audio_output import OPUS

    folder = Path(folder)
    path = folder / f"{name}.opus"
    sf.write(str(path), np.clip(pcm * np.float32(scale), -1, 1), RATE, **OPUS)
    peak = float(np.abs(pcm).max()) if len(pcm) else 0.0
    rms = float(np.sqrt(np.mean(np.square(pcm, dtype="float64")))) if len(pcm) else 0.0
    return {"name": name, "file": path.name, "peak": round(peak, 6), "rms": round(rms, 6)}
