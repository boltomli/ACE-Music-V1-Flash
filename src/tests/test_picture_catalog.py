"""The image models on offer: every setting is said, and every model was drawn with it."""
import importlib.util
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
TOOLS = ROOT / "src/tools/sdcpp"


def load(name):
    spec = importlib.util.spec_from_file_location(name, TOOLS / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PictureCatalogTest(unittest.TestCase):
    def setUp(self):
        self.tool = load("check_models")
        self.book = self.tool.catalog()

    def test_every_family_says_how_it_draws(self):
        spec = json.loads((TOOLS / "families.json").read_text(encoding="utf-8"))["families"]
        self.assertEqual(list(spec), list(self.book["families"]))
        for name, family in self.book["families"].items():
            with self.subTest(name):
                settings = family["settings"]
                self.assertLessEqual({"steps", "cfg", "options"}, settings.keys())
                self.assertIn("sampling-method", settings["options"])
                self.assertEqual((settings["steps"], settings["cfg"]), (spec[name]["steps"], spec[name]["cfg"]))
                self.assertLessEqual(spec[name].get("options", {}).items(), settings["options"].items())

    def test_every_model_was_drawn_with_these_files_settings_and_engine(self):
        checks = json.loads((TOOLS / "checks.json").read_text(encoding="utf-8"))
        self.assertEqual(self.tool.stale(self.book, checks), [],
                         "draw these with src/tools/sdcpp/check_models.py and look at the pictures")
        self.assertEqual(list(checks), list(self.book["models"]))

    def test_a_changed_setting_file_or_engine_needs_a_new_picture(self):
        model = next(iter(self.book["models"]))
        family = self.book["models"][model]["family"]
        checks = {model: {"engine": self.book["pin"], "digest": self.tool.digest(self.book, model)}}
        self.assertNotIn(model, self.tool.stale(self.book, checks))
        self.book["families"][family]["settings"]["steps"] += 1
        self.assertIn(model, self.tool.stale(self.book, checks))
        self.book["families"][family]["settings"]["steps"] -= 1
        self.assertIn(model, self.tool.stale({**self.book, "pin": "master-1-0000000"}, checks))


if __name__ == "__main__":
    unittest.main()
