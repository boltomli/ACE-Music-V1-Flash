import hashlib
import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def installer():
    spec = importlib.util.spec_from_file_location("audiocpp_install", ROOT / "src/tools/audiocpp/install.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PatchesTest(unittest.TestCase):
    def test_every_patch_was_checked_against_the_pinned_revision(self):
        install = installer()
        for patch in install.PATCHES:
            with self.subTest(patch=patch):
                self.assertEqual(
                    install.checked_revision(patch),
                    install.PIN,
                    f"PIN moved: run `python src/tools/audiocpp/install.py --check-patches`, fix {patch} "
                    "if it no longer applies, then set its first line to the new PIN",
                )

    def test_a_changed_patch_has_a_new_name(self):
        # An update goes on using an installed engine whose notices name the same patches. A patch
        # that changes at the same revision therefore needs another name, or nobody gets it.
        digests = {
            "euler-constructor.patch": "30de4609a669037b",
            "natural-duration.patch": "21c8f671d65f32aa",
            "task-progress.patch": "989af95596775081",
        }
        for name, digest in digests.items():
            text = (ROOT / "src/tools/audiocpp" / name).read_text(encoding="utf-8").split("\n", 1)[1]
            with self.subTest(patch=name):
                self.assertEqual(hashlib.sha256(text.encode()).hexdigest()[:16], digest)
        self.assertEqual(sorted(digests), sorted(installer().PATCHES))

    def test_the_patches_are_the_files_in_the_folder(self):
        install = installer()
        self.assertEqual(sorted(install.PATCHES), sorted(p.name for p in (ROOT / "src/tools/audiocpp").glob("*.patch")))


if __name__ == "__main__":
    unittest.main()
