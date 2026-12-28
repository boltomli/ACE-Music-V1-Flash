"""Uploaded songs' tags: what read_tags reports when tinytag is missing, and the plain read."""

import io
import sys
import unittest


class MissingTinyTag(unittest.TestCase):
    def test_a_missing_tinytag_is_named_in_the_error(self):
        # An upload used to die with a bare "No module named 'tinytag'" instead of a fix.
        from acemusic.cover.library import read_tags

        class BlockTinyTag:
            def find_spec(self, name, path=None, target=None):
                if name == "tinytag" or name.startswith("tinytag."):
                    raise ModuleNotFoundError(f"No module named {name!r}", name=name)
                return None

        blocker = BlockTinyTag()
        saved = sys.modules.pop("tinytag", None)
        sys.meta_path.insert(0, blocker)
        try:
            with self.assertRaises(ValueError) as caught:
                read_tags(b"not audio")
        finally:
            sys.meta_path.remove(blocker)
            if saved is not None:
                sys.modules["tinytag"] = saved
        message = str(caught.exception)
        self.assertIn("tinytag", message)
        self.assertIn("pip install tinytag", message)

    def test_a_file_without_tags_reads_as_empty(self):
        import numpy as np
        import soundfile

        from acemusic.cover.library import read_tags

        buffer = io.BytesIO()
        soundfile.write(buffer, np.zeros(1600, dtype="float32"), 48000, format="WAV")
        self.assertEqual(read_tags(buffer.getvalue()), {"title": "", "caption": "", "lyrics": ""})


if __name__ == "__main__":
    unittest.main()
