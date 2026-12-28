"""Triton on Windows finds its compiler when its packages belong to an earlier version."""

import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from acemusic.host.triton_compiler import use_bundled_compiler


class TritonCompiler(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.own, self.shared = Path(folder.name, "own"), Path(folder.name, "earlier version")
        self.own.mkdir()

    def compiler(self, packages):
        file = packages / "triton" / "runtime" / "tcc" / "tcc.exe"
        file.parent.mkdir(parents=True)
        (packages / "triton" / "__init__.py").touch()
        file.touch()
        return str(file)

    def chosen(self, platform="win32", **environment):
        """The CC that a worker would have, with the shared packages on its import path."""
        with (
            patch.dict(os.environ, environment, clear=True),
            patch.dict(sys.modules),
            patch.object(sys, "path", [str(self.own), str(self.shared)]),
            patch.object(sys, "platform", platform),
            patch("acemusic.host.triton_compiler.sysconfig.get_path", return_value=str(self.own)),
        ):
            sys.modules.pop("triton", None)
            use_bundled_compiler()
            return os.environ.get("CC")

    def test_the_compiler_of_shared_packages_is_used(self):
        compiler = self.compiler(self.shared)
        self.assertEqual(self.chosen(), compiler)

    def test_triton_finds_the_compiler_of_its_own_environment_itself(self):
        self.compiler(self.own)
        self.assertIsNone(self.chosen())

    def test_an_explicit_compiler_stays(self):
        self.compiler(self.shared)
        self.assertEqual(self.chosen(CC="cl"), "cl")

    def test_other_systems_and_missing_packages_change_nothing(self):
        self.assertIsNone(self.chosen())
        self.compiler(self.shared)
        self.assertIsNone(self.chosen(platform="linux"))


if __name__ == "__main__":
    unittest.main()
