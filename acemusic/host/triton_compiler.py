"""Point Triton on Windows at the C compiler its own wheel carries."""

from importlib.util import find_spec
import os
from pathlib import Path
import sys
import sysconfig

_COMPILER = Path("runtime", "tcc", "tcc.exe")


def use_bundled_compiler():
    """Run before the first Triton kernel is built. An explicit ``CC`` stays as it is.

    Triton looks for its TinyCC among the packages of the running environment. After an
    update those are in the environment of the earlier version (``share_packages`` in
    runtime.rs), so the compiler has to be found next to Triton itself. Processes started
    from this one, such as vLLM's engine, inherit the variable.
    """
    if sys.platform != "win32" or os.environ.get("CC"):
        return
    if (Path(sysconfig.get_path("platlib")) / "triton" / _COMPILER).is_file():
        return
    spec = find_spec("triton")
    for folder in (spec.submodule_search_locations or []) if spec else []:
        compiler = Path(folder) / _COMPILER
        if compiler.is_file():
            os.environ["CC"] = str(compiler)
            return
