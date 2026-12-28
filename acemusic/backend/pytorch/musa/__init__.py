"""MUSA (Moore Threads S5000) accelerated audio models and vLLM logits processors."""

from importlib.util import find_spec


def _has_module(name: str) -> bool:
    try:
        return find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def available() -> bool:
    """Whether the MUSA audio acceleration dependencies (Triton and MATE) are installed."""
    return _has_module("triton") and _has_module("mate")


def audio_classes():
    """Import and return ``(MusaFlashDiT, MusaFlashAudioDecoder)`` on demand."""
    from .audio_decoder import MusaFlashAudioDecoder
    from .dit import MusaFlashDiT

    return MusaFlashDiT, MusaFlashAudioDecoder
