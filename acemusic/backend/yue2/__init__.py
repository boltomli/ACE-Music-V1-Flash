"""YuE2 audio geometry. Importing the coordinator must not load torch or the wheel."""

import hashlib
import json
from pathlib import Path
import sys

TAIL = 64
TILE = 128
HALO = 16


# Use the same pinned archive and digest as the CLI and desktop downloader.
_inventory = json.loads((Path(__file__).parents[2] / "data/addons.json").read_text(encoding="utf-8"))
_wheel = next(
    file
    for part in _inventory
    if part["directory"] == "yue2"
    for file in part["files"]
    if file["path"].endswith(".whl")
)
WHEEL = _wheel["path"]


def load_yue2(root):
    """Import only the official pure Python package, leaving Flash dependencies in place."""
    archive = root / WHEEL
    if hashlib.sha256(archive.read_bytes()).hexdigest() != _wheel["sha256"]:
        raise ValueError(f"Invalid {archive}. Run acemusic setup --model yue2")
    # Python can import a pure Python wheel directly. Only the package's own
    # __path__ needs to point at it after import, never the model directory.
    sys.path.insert(0, str(archive))
    try:
        import yue2

        return yue2
    finally:
        sys.path.pop(0)
