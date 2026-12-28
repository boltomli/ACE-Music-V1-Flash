"""The website is made of the guides: every guide has a place and every link leads somewhere."""

import importlib.util
from pathlib import Path
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("docs_site", ROOT / "src/tools/site/prepare.py")
site = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(site)


class DocumentationSiteTest(unittest.TestCase):
    def test_every_guide_has_a_place_in_the_menu(self):
        self.assertEqual(site.unlisted(), [], "add it to MENU in src/tools/site/prepare.py")

    def test_every_language_has_the_same_pages_and_no_dead_links(self):
        pages = {}
        for language in site.TEXT:
            with self.subTest(language), tempfile.TemporaryDirectory() as folder:
                edition = site.Edition(language)
                home = edition.write(Path(folder))  # stops at a link that leads nowhere
                pages[language] = set(edition.pages)
                self.assertIn("app/artwork", edition.pages)
                self.assertEqual(set(home["files"]), {"macOS", "Windows", "Linux"})
                self.assertEqual(len(home["commands"]), 2)
                self.assertGreaterEqual(len(home["figures"]), 2)
                self.assertGreaterEqual(len(home["facts"]), 3)
                for item in home["shown"]:
                    self.assertTrue(item["about"], item["title"])
        self.assertEqual({frozenset(names) for names in pages.values()}, {frozenset(pages["en"])})

    def test_the_site_says_the_same_things_in_every_language(self):
        def shape(value):
            return {key: shape(item) for key, item in value.items()} if isinstance(value, dict) else type(value)
        for language, text in site.TEXT.items():
            with self.subTest(language):
                self.assertEqual(shape(text), shape(site.TEXT["en"]))

    def test_links_and_headings_inside_code_are_left_alone(self):
        text = "# Title\n\n```sh\n## not a section\n```\n\n<a id=\"one\"></a>\n\n## One\n\ntext"
        self.assertEqual(len(site.sections(text)), 2)
        self.assertEqual(site.anchors(text), {"title", "one"})
        self.assertEqual(site.slug("### `GET /api/sessions/{id}/flac`, `/mp3`".lstrip("# ")), "get-apisessionsidflac-mp3")


if __name__ == "__main__":
    unittest.main()
