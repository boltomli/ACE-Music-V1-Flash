"""What the model wrote for a song, in the form the music videos draw: its tokens, its latent as
a picture and its score. The films themselves are drawn and encoded by the page."""

import base64
import json
from pathlib import Path

import numpy as np

from .timeline import FRAME_RATE, SAMPLES_PER_FRAME


def latent_picture(latent: np.ndarray) -> np.ndarray:
    """Channels by frames in 0..255. Channels that move together lie next to each other: the
    model gives them no order, and in file order the picture is only noise."""
    values = np.asarray(latent, dtype=np.float32).T
    values = values - values.mean(axis=1, keepdims=True)
    spread = values.std(axis=1, keepdims=True)
    values = values / np.maximum(spread, 1e-6)
    # Compare the channels on at most 2000 frames; more does not change the order.
    sample = values[:, :: max(1, values.shape[1] // 2000)]
    likeness = np.nan_to_num(np.corrcoef(sample)) if sample.shape[1] > 1 else np.eye(len(values))
    order = [int(np.argmax(spread))]
    left = set(range(len(values))) - set(order)
    while left:
        rest = sorted(left)
        order.append(rest[int(np.argmax(likeness[order[-1], rest]))])
        left.remove(order[-1])
    return (np.clip(values[order] / 5 + 0.5, 0, 1) * 255).astype(np.uint8)


def model_data(directory: Path, checkpoint: str | None) -> dict:
    """Uploads and songs of other models have no such data: every field is then empty."""
    empty = {"rate": FRAME_RATE, "tokens": [], "latent": None, "abc": ""}
    if not checkpoint or not (directory / checkpoint).is_file():
        return empty
    with np.load(directory / checkpoint, allow_pickle=False) as saved:
        header = json.loads(saved["metadata"].item())
        latent = saved["latent"] if "latent" in saved else np.empty((0, 0), np.float32)
        if not len(latent) and "first_packet_latent" in saved:
            latent = saved["first_packet_latent"]
    state = header.get("state") or {}
    frames = header.get("committed", 0) // SAMPLES_PER_FRAME
    latent = latent[:frames]
    result = {**empty, "tokens": (state.get("music_tokens") or [])[:frames], "abc": (state.get("abc") or "").strip()}
    if latent.ndim == 2 and latent.size:
        picture = latent_picture(latent)
        result["latent"] = {
            "rows": picture.shape[0],
            "frames": picture.shape[1],
            "data": base64.b64encode(picture.tobytes()).decode("ascii"),
        }
    return result
