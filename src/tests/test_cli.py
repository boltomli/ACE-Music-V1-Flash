"""What the `acemusic` program ships besides its code: the example prompts, the generated command
reference and skill. The command line itself is tested against the recorded reference in
src/tests/cli/compatibility.py."""

import importlib.util
import json
from pathlib import Path
import re
import unittest

from acemusic.options import validate_options

ROOT = Path(__file__).resolve().parents[2]
EXAMPLES = ROOT / "acemusic/data/examples.json"  # built into the program and served to the page


class ShippedFilesTest(unittest.TestCase):
    def test_composer_collections_keep_distinct_sources_and_valid_inputs(self):
        rows = json.loads((ROOT / "src/web/step-examples.json").read_text(encoding="utf-8"))
        self.assertEqual(sum(row["collection"] == "ACE-Step 1.0" for row in rows), 37)
        self.assertEqual(sum(row["collection"] == "ACE-Step 1.5" for row in rows), 400)
        self.assertEqual(len({row["id"] for row in rows}), 437)
        for row in rows:
            self.assertTrue(row["language"])
            validate_options({"caption": row["caption"], "lyrics": row["lyrics"]})

    def test_examples(self):
        """The example prompts the page and `run --example` use: 200, each complete and accepted."""
        rows = json.loads(EXAMPLES.read_text(encoding="utf-8"))
        self.assertEqual(len(rows), 200)
        self.assertEqual([row["id"] for row in rows], [f"{i:03d}" for i in range(1, 201)])
        for row in rows:
            self.assertTrue(row["caption"] and row["style"] and row["language"] and row["family"])
            validate_options({"caption": row["caption"], "lyrics": row["lyrics"]})  # the service accepts it

    def test_reference_matches_parser(self):
        """skills/acemusic/references/cli.md is what src/tools/write_cli_reference.py writes now."""
        spec = importlib.util.spec_from_file_location("write_cli_reference", ROOT / "src/tools/write_cli_reference.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        self.assertEqual(
            (ROOT / "skills/acemusic/references/cli.md").read_text(encoding="utf-8"),
            module.reference(),
            "run: python src/tools/write_cli_reference.py",
        )

    def test_skill_metadata(self):
        """The skill's name and description follow the Agent Skills limits."""
        text = (ROOT / "skills/acemusic/SKILL.md").read_text(encoding="utf-8")
        front = text.split("---")[1]
        name = re.search(r"^name: (.+)$", front, re.M)[1]
        description = re.search(r"^description: (.+)$", front, re.M)[1]
        self.assertRegex(name, r"^[a-z0-9]+(-[a-z0-9]+)*$")
        self.assertEqual(name, "acemusic")
        self.assertLessEqual(len(description), 1024)
        self.assertLess(len(text.splitlines()), 500)


if __name__ == "__main__":
    unittest.main()
