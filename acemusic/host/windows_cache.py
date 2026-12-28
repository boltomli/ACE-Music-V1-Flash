"""Check whether the Windows worker can publish a vLLM 0.33 AOT cache entry."""

import os
from pathlib import Path
import sys
import tempfile


# vLLM uses a SHA-256 directory. Torch adds two more keys on AOTAutograd save.
_AOT_ENTRY = Path(
    "torch_compile_cache", "torch_aot_compile", "a" * 64, "inductor_cache", "aotautograd", "b" * 52, "c" * 51
)


def _units(path):
    return len(str(path).encode("utf-16-le", errors="surrogatepass")) // 2


def _long_rename_fails(root):
    """Compare two renames in a private directory. Never modify a cached graph."""
    length = _units(root / _AOT_ENTRY)
    if length < 260:
        return False
    root.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root, prefix="ace-") as directory:
        # Match the destination length without creating vLLM's actual cache tree.
        source = Path(directory) / "test.tmp"
        source.touch()
        target = source.with_name("x" * (length - _units(directory) - 1))
        try:
            source.replace(target)
        except OSError as error:
            if getattr(error, "winerror", None) not in (3, 206):
                raise
            source.replace(source.with_name("short"))
            return True
    return False


def configure_vllm_cache():
    """Run before vLLM imports and spawns workers. Respect explicit compile settings."""
    if sys.platform != "win32" or "VLLM_USE_AOT_COMPILE" in os.environ:
        return
    if os.getenv("VLLM_DISABLE_COMPILE_CACHE") == "1" or os.getenv("VLLM_FORCE_AOT_LOAD") == "1":
        return
    try:
        cache = Path(os.getenv("XDG_CACHE_HOME", Path.home() / ".cache"))
        root = Path(os.getenv("VLLM_CACHE_ROOT", cache / "vllm")).expanduser().absolute()
        if not _long_rename_fails(root):
            return
    except (OSError, RuntimeError):
        # A permission or disk error cannot establish a path length problem.
        return
    os.environ["VLLM_USE_AOT_COMPILE"] = "0"
    print("Windows rejected a long vLLM cache path. Using torch.compile without vLLM AOT.", file=sys.stderr)
