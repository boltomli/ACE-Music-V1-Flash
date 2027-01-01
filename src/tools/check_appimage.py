"""Check that an AppImage brings what WebKit plays songs with.

WebKit makes its player from GStreamer elements, which are plugins. An AppImage without them
starts and shows the page, and every song ends in "Failed to start the audio device", also
where the system has the plugins. Run it on Linux:

    python src/tools/check_appimage.py ACE-Music.AppImage
"""

import argparse
import ctypes
import os
from pathlib import Path
import subprocess
import sys
import tempfile

# Sound that is made in the page, its way to the speakers, and the kinds of files somebody plays.
ELEMENTS = """appsrc appsink audioconvert audioresample volume autoaudiosink pulsesink alsasink playbin3 decodebin3
    wavparse flacparse flacdec mpegaudioparse mpg123audiodec oggdemux opusdec vorbisdec qtdemux matroskademux
    vp8dec vp9dec videoconvert""".split()


def missing(folder):
    """The elements that the unpacked AppImage in `folder` does not have by itself."""
    library = ctypes.CDLL(str(folder / "usr/lib/libgstreamer-1.0.so.0"))
    library.gst_init(None, None)
    library.gst_element_factory_find.restype = ctypes.c_void_p
    return [name for name in ELEMENTS if not library.gst_element_factory_find(name.encode())]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("appimage", type=Path)
    parser.add_argument("--unpacked", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.unpacked:
        if lost := missing(args.appimage):
            sys.exit(f"The AppImage lacks these GStreamer elements: {', '.join(lost)}")
        print(f"The AppImage has all {len(ELEMENTS)} GStreamer elements it is checked for")
        return
    with tempfile.TemporaryDirectory() as folder:
        image = args.appimage.resolve()
        image.chmod(image.stat().st_mode | 0o111)
        subprocess.run([image, "--appimage-extract"], cwd=folder, check=True, stdout=subprocess.DEVNULL)
        root = Path(folder) / "squashfs-root"
        # Its libraries and plugins alone: those of this computer would hide what is missing.
        environment = os.environ | {
            "LD_LIBRARY_PATH": str(root / "usr/lib"),
            "GST_PLUGIN_SYSTEM_PATH_1_0": str(root / "usr/lib/gstreamer-1.0"),
            "GST_PLUGIN_SCANNER_1_0": str(root / "usr/lib/gstreamer1.0/gstreamer-1.0/gst-plugin-scanner"),
            "GST_REGISTRY_1_0": str(Path(folder) / "registry.bin"),
        }
        sys.exit(subprocess.run([sys.executable, __file__, "--unpacked", root], env=environment).returncode)


if __name__ == "__main__":
    main()
