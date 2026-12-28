"""Benchmark Studio section analysis without models or input files.

From the repository root: OPENBLAS_NUM_THREADS=1 PYTHONPATH=. python src/tools/dev/bench_sections.py
Use the same script with each checkout on PYTHONPATH. Inputs are allocated before tracking.
"""

import statistics
import tracemalloc
from time import perf_counter

import numpy as np

from acemusic import stems


def measure(function, *args):
    function(*args)
    times = []
    for _ in range(5):
        start = perf_counter()
        function(*args)
        times.append(perf_counter() - start)
    tracemalloc.start()
    try:
        function(*args)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    print(f"{function.__name__} n={len(args[0])}: {statistics.median(times) * 1000:.2f} ms, {peak / 2**20:.2f} MiB")


if __name__ == "__main__":
    rng = np.random.default_rng(26)
    for frames in (1200, 7200):
        measure(stems.novelty, rng.standard_normal((frames, 44), dtype=np.float32), 16)
    stereo = rng.standard_normal((180 * stems.RATE, 2), dtype=np.float32)
    measure(stems.features, stereo)
    measure(stems.sections, stereo)
