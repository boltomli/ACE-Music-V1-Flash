"""Measure Studio save-version time and tracked allocations with synthetic noise.

Run PYTHONPATH=. python src/tools/dev/bench_mixdown.py from the checkout.
Point PYTHONPATH at another checkout to measure it with the same fixture.
"""

import argparse
import hashlib
import statistics
import tracemalloc
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter

import numpy as np
import soundfile as sf

from acemusic.audio_output import OPUS, RATE
from acemusic.engine import Executor


def benchmark(root, seconds, repeats):
    executor = object.__new__(Executor)
    executor.root = root
    song = root / "song"
    song.mkdir()
    target = root / "version"
    target.mkdir()
    rng = np.random.default_rng(42)
    tracks = [{"source": {"song": True}, "volume": 0.4}]
    with (song / "audio.f32").open("wb") as raw:
        for _ in range(seconds):
            rng.standard_normal((RATE, 2), dtype=np.float32).astype("<f4").tofile(raw)
    for index, volume in enumerate((0.65, 1.15)):
        name = f"{index}.opus"
        with sf.SoundFile(song / name, "w", RATE, 2, **OPUS) as stem:
            for _ in range(seconds):
                stem.write(rng.uniform(-0.5, 0.5, (RATE, 2)).astype(np.float32))
        tracks.append({"source": {"file": f"song/{name}", "scale": 0.79}, "volume": volume})

    data = {"id": "song", "target": "version", "tracks": tracks, "samples": seconds * RATE}
    executor.media("mixdown", data)
    times = []
    for _ in range(repeats):
        start = perf_counter()
        executor.media("mixdown", data)
        times.append(perf_counter() - start)
    tracemalloc.start()
    try:
        result = executor.media("mixdown", data)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    with (target / "audio.f32").open("rb") as output:
        digest = hashlib.file_digest(output, "sha256").hexdigest()
    print(f"{seconds}s: {statistics.median(times):.3f}s, {peak / 2**20:.2f} MiB, {result}, {digest}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds", type=int, default=180)
    parser.add_argument("--repeats", type=int, default=3)
    args = parser.parse_args()
    with TemporaryDirectory() as directory:
        benchmark(Path(directory), args.seconds, args.repeats)
