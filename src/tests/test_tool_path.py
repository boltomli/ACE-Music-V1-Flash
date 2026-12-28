"""FFmpeg from Homebrew or MacPorts is found when the app was opened from Finder on macOS."""

import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from acemusic.cover import library
from acemusic.host.encoding import child_environment
from acemusic.host.tools import tool_path


# The PATH launchd gives an app opened from Finder or the Dock.
LAUNCHD_PATH = os.pathsep.join(["/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"])
HOMEBREW = "/opt/homebrew/bin"


def folders(*existing):
    """Patch ``os.path.isdir`` so that only ``existing`` exist."""
    return patch("acemusic.host.tools.os.path.isdir", side_effect=lambda folder: folder in existing)


class ToolPath(unittest.TestCase):
    def test_macos_adds_the_package_manager_folders_that_exist(self):
        with patch("sys.platform", "darwin"), folders(HOMEBREW, "/usr/local/bin", "/opt/local/bin"):
            path = tool_path(LAUNCHD_PATH)
        # The user's entries keep their order and come first; /usr/local/bin is not repeated.
        self.assertEqual(path.split(os.pathsep), [*LAUNCHD_PATH.split(os.pathsep), HOMEBREW, "/opt/local/bin"])

    def test_macos_skips_folders_that_do_not_exist(self):
        with patch("sys.platform", "darwin"), folders():
            self.assertEqual(tool_path(LAUNCHD_PATH), LAUNCHD_PATH)

    def test_macos_with_an_empty_path_still_finds_homebrew(self):
        with patch("sys.platform", "darwin"), folders(HOMEBREW):
            self.assertEqual(tool_path(""), HOMEBREW)

    def test_other_systems_keep_the_path_unchanged(self):
        for platform in ("linux", "win32"):
            with patch("sys.platform", platform), folders(HOMEBREW, "/usr/local/bin", "/opt/local/bin"):
                self.assertEqual(tool_path(LAUNCHD_PATH), LAUNCHD_PATH)

    def test_the_default_is_this_process_path(self):
        with patch("sys.platform", "darwin"), folders(HOMEBREW), patch.dict(os.environ, {"PATH": LAUNCHD_PATH}):
            self.assertEqual(tool_path(), os.pathsep.join([LAUNCHD_PATH, HOMEBREW]))


class ChildEnvironment(unittest.TestCase):
    def test_a_child_on_macos_finds_homebrew(self):
        with patch("sys.platform", "darwin"), folders(HOMEBREW):
            environment = child_environment({"PATH": LAUNCHD_PATH})
        self.assertIn(HOMEBREW, environment["PATH"].split(os.pathsep))

    def test_no_path_is_invented_on_other_systems(self):
        with patch("sys.platform", "linux"):
            self.assertNotIn("PATH", child_environment({}))

    def test_the_sheetsage2_runner_gets_the_macos_path(self):
        """SheetSage2's ``load_audio`` and the runner's ``ffprobe`` read the PATH they are given."""
        seen = {}

        def run(command, **options):
            seen.update(options["env"])
            raise RuntimeError("stop")

        with TemporaryDirectory() as folder:
            python = Path(folder) / "python"
            python.write_text("")
            with (
                patch("sys.platform", "darwin"),
                folders(HOMEBREW),
                patch.dict(os.environ, {"PATH": LAUNCHD_PATH}),
                patch.object(library, "environment_python", return_value=python),
                patch.object(library.subprocess, "run", side_effect=run),
                self.assertRaises(RuntimeError),
            ):
                library.SheetSage2().run(Path(folder), "--check")
        self.assertIn(HOMEBREW, seen["PATH"].split(os.pathsep))


class DecodeAudio(unittest.TestCase):
    def test_an_upload_finds_ffmpeg_from_homebrew(self):
        ffmpeg = HOMEBREW + "/ffmpeg"
        commands = []

        def which(name, path=None):
            return ffmpeg if HOMEBREW in (path or "").split(os.pathsep) else None

        def run(command, **options):
            commands.append(command)
            return type("Done", (), {"returncode": 1})()

        with (
            patch("sys.platform", "darwin"),
            folders(HOMEBREW),
            patch.dict(os.environ, {"PATH": LAUNCHD_PATH}),
            patch.object(library.shutil, "which", side_effect=which),
            patch.object(library.subprocess, "run", side_effect=run),
        ):
            with self.assertRaisesRegex(ValueError, "could not be read"):
                library.decode_audio(b"not audio that libsndfile reads")
        self.assertEqual(commands[0][0], ffmpeg)


if __name__ == "__main__":
    unittest.main()
