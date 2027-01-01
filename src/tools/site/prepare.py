"""Write the pages of the documentation website from the Markdown in this repository.

    npm ci && npm run build   # in this folder: the site, in dist/
    npm run dev               # the same with a local server that follows changes to the design

README.md, docs/ and the skill are the only source: nothing is written twice. Each "## " section
of the app guide becomes a page, so a new section there is a new page here. A new file in docs/
needs a line in MENU, and a link that leads nowhere stops the build. text.json holds the few words
around the guides.
"""

import html
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import posixpath
import re
import shutil
import sys
from urllib.parse import unquote, urljoin, urlsplit


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
CATALOG = ROOT / "src/crates/acemusic/assets/pictures.json"
REPOSITORY = "https://github.com/ACE-Music/ACE-Music-V1-Flash"
SITE, BASE = "https://ace-music.github.io", "/ACE-Music-V1-Flash"
TEXT = json.loads((HERE / "text.json").read_text(encoding="utf-8"))
TAGS = {"en": "en", "zh": "zh-CN", "ja": "ja", "ko": "ko"}  # what a browser calls them
APP = "docs/APP.md"
OVERVIEW = "app"

# The menu. An entry is a section of the app guide ("app/…", the English heading as GitHub writes
# it), or a page's address with the English file it is made of; None is a page made here.
MENU = {
    "start": [("install", "docs/INSTALL.md"), "app/open-it", "app/the-first-start-of-the-desktop-app", "app/the-screen",
              ("changelog", "docs/CHANGELOG.md")],
    "make": ["app/make-a-song", "app/write-lyrics-and-descriptions", "app/online-language-models",
             "app/spin-new-songs-one-after-another", "app/songs-made-online", "app/start-from-an-example", "app/cover-a-song",
             ("prompting", "docs/PROMPTING.md"), ("covers", "docs/COVER.md")],
    "finish": ["app/listen-and-download", "app/lyrics-in-time-with-the-song", "app/pause-stop-and-regenerate", "app/the-score", "app/the-studio", "app/change-or-clone-a-voice"],
    "show": ["app/the-editor", "app/artwork", "app/music-videos"],
    "every": ["app/the-library", "app/settings", "app/the-desktop-window-and-the-tray", "app/stop-ace-music",
              "app/when-something-is-wrong"],
    "models": [("models", "docs/MODELS.md"), ("audiocpp", "docs/AUDIOCPP.md"), ("sdcpp", "docs/SDCPP.md"),
               ("image-models", None), ("packages", "docs/catalog/models.md")],
    "results": [("results", "docs/RESULTS.md"), ("speed", None), ("reproduce", "docs/REPRODUCE.md"),
                ("profile", "docs/PROFILE.md"), ("how-it-works", "docs/HOW_IT_WORKS.md")],
    "reference": [("cli", "docs/CLI.md"), ("cli-reference", "skills/acemusic/references/cli.md"), ("api", "docs/API.md")],
    "agents": [("agents", "skills/acemusic/SKILL.md"), ("agents/workflows", "skills/acemusic/references/workflows.md"),
               ("agents/http-api", "skills/acemusic/references/http-api.md")],
    "machines": [("service", "skills/acemusic/references/service.md"), ("backends", "acemusic/backend/README.md"),
                 ("musa", "docs/MUSA.md"), ("hygon-dcu", "docs/HYGON_DCU.md"), ("desktop", "docs/desktop.md")],
    "project": [("development", "docs/DEVELOPMENT.md"), ("engine-protocol", "docs/ENGINE_PROTOCOL.md"),
                ("acknowledgements", "docs/ACKNOWLEDGEMENTS.md")],
}
# What the home page shows first, in this order. The words and the picture are the section's own.
SHOWN = ["app/make-a-song", "app/spin-new-songs-one-after-another", "app/the-studio", "app/change-or-clone-a-voice", "app/the-score",
         "app/cover-a-song", "app/artwork", "app/music-videos", "app/the-editor", "app/the-library"]
# Closed in the menu until somebody looks for them.
CLOSED = {"models", "results", "reference", "machines", "project"}

FENCE = re.compile(r"\s*(`{3,}|~{3,})")
ANCHOR = re.compile(r'<a id="([^"]+)">')
LANGUAGE_ROW = re.compile(r"^(?=.*English)(?=.*简体中文)(?=.*日本語)(?=.*한국어).* · .*$", re.M)
PICTURE = re.compile(r'<picture>\s*<source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)"\s*/?>\s*'
                     r'<img ([^>]*?)src="([^"]+)"([^>]*?)/?>\s*</picture>')
DEMO = re.compile(r'<details>\s*<summary>(.*?)</summary>\s*<p align="center"><img ([^>]*)></p>\s*</details>', re.S)
# Code, a Markdown link or image, and the address in an HTML attribute.
LINK = re.compile(r'(`+)(?:.*?)\1|(\]\()([^)\s]+)(\))|(\b(?:href|src)=")([^"]+)(")')


def slug(text):
    """GitHub's anchor for a heading."""
    text = re.sub(r"<[^>]+>", "", html.unescape(text)).strip().lower()
    return re.sub(r"[^\w\- ]", "", text).replace(" ", "-")


def source_of(guide, language):
    """The file of a guide in one language. The list of model packages is written once."""
    if language == "en" or guide == "docs/catalog/models.md":
        return guide
    return f"docs/i18n/{language}/{guide.replace('SKILL.md', 'guide.md')}"


def guide_of(path):
    """The English guide a file is, or is a translation of."""
    match = re.fullmatch(r"docs/i18n/\w+/(.*)", path)
    return match[1].replace("skills/acemusic/guide.md", "skills/acemusic/SKILL.md") if match else path


def lines_outside_code(text):
    """Every line with whether it is prose."""
    fence = None
    for line in text.split("\n"):
        mark = FENCE.match(line)
        if mark and fence is None:
            fence = mark[1]
            yield line, False
        elif mark and line.strip().startswith(fence):
            fence = None
            yield line, False
        else:
            yield line, fence is None


def headings(text):
    return [line for line, prose in lines_outside_code(text) if prose and re.match(r"#+ ", line)]


def sections(text):
    """The text before the first "## " heading, then each section with the anchors above it."""
    parts = [[]]
    for line, prose in lines_outside_code(text):
        if prose and line.startswith("## "):
            head = []
            while parts[-1] and (not parts[-1][-1].strip() or ANCHOR.match(parts[-1][-1])):
                head.insert(0, parts[-1].pop())
            parts.append(head)
        parts[-1].append(line)
    return ["\n".join(part).strip("\n") for part in parts]


def title(text):
    return headings(text)[0].lstrip("#").strip()


def plain(text):
    """Markdown without its marks."""
    text = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", text)
    return html.unescape(re.sub(r"<[^>]+>", "", re.sub(r"[`*]", "", text))).strip()


def anchors(text):
    return set(ANCHOR.findall(text)) | {slug(line.lstrip("#")) for line in headings(text)}


def summary(text):
    """The first plain paragraph under the heading."""
    body = text.split(headings(text)[0], 1)[1]
    for block in re.split(r"\n\s*\n", body):
        if re.match(r"\s*([-*|>#<`~]|\d+\.)", block) and not re.match(r"\s*(\*\*|`\w)", block):
            continue
        if block.strip():
            return plain(" ".join(block.split()))
    return ""


def short(text, most=190):
    """The whole sentences of a paragraph that fit."""
    kept = ""
    for sentence in re.findall(r".+?(?:[.!?:](?=\s|$)|[。！？：]|$)\s*", text):
        if kept and len(kept) + len(sentence.strip()) > most:
            break
        kept += sentence
    return re.sub(r"[:：]$", "", kept.strip())


def body(text, promote=False):
    """A guide as a page: the title and the language row are the site's own."""
    text = re.sub(r"\A---\n.*?\n---\n", "", text, flags=re.S)
    text = LANGUAGE_ROW.sub("", text)
    text = PICTURE.sub(r'<img class="light-only" \2src="\3"\4><img class="dark-only" \2src="\1"\4>', text)
    # A page about one thing shows it moving at once; on GitHub the demos are folded.
    text = DEMO.sub(r'<figure class="demo"><img loading="lazy" \2><figcaption>\1</figcaption></figure>', text)
    out, titled = [], False
    for line, prose in lines_outside_code(text):
        if prose and re.match(r"#+ ", line):
            if not titled:
                titled = True
                continue
            if promote:
                line = line[1:]
        out.append(line)
    return "\n".join(out).strip("\n")


class Edition:
    """The pages in one language."""

    def __init__(self, language):
        self.language, self.text = language, TEXT[language]
        self.root = f"{BASE}/" + ("" if language == "en" else f"{language}/")
        self.pages = {}     # address: (file, title, summary, Markdown)
        self.sections = []  # the app guide's pages
        self.anchors = {}   # guide: {anchor: address of the page that has it}
        self.homes = {}     # guide: address a link without an anchor leads to
        self.images = set()

    def read(self, guide):
        return (ROOT / source_of(guide, self.language)).read_text(encoding="utf-8")

    def add(self, address, guide, text, promote=False, name=None):
        file = source_of(guide, self.language) if guide else None
        self.pages[address] = (file, name or plain(title(text)), summary(text), body(text, promote))

    def load(self):
        english = sections((ROOT / APP).read_text(encoding="utf-8"))[1:]
        names, parts = [slug(title(part)) for part in english], sections(self.read(APP))
        if len(parts) != len(names) + 1:
            raise SystemExit(f"{source_of(APP, self.language)} has {len(parts) - 1} sections, the English one {len(names)}")
        self.homes[APP] = OVERVIEW
        self.anchors[APP] = {}
        for name, part in zip([None, *names], parts):
            address = f"app/{name}" if name else OVERVIEW
            self.add(address, APP, part, promote=bool(name), name=None if name else self.text["overview"])
            self.anchors[APP].update(dict.fromkeys(anchors(part), address))
            if name:
                self.anchors[APP][name] = address
                self.sections.append(address)
        for guide in guides():
            address, file = guide
            text = self.read(file)
            self.homes[file] = address
            self.anchors[file] = dict.fromkeys(anchors(text), address)
            self.add(address, file, text)
        self.pages["image-models"] = (None, self.text["images"]["title"], "", self.image_models())
        self.homes["README.md"], self.anchors["README.md"] = "", {}

    def image_models(self):
        book, say = json.loads(CATALOG.read_text(encoding="utf-8")), self.text["images"]
        rows = []
        for name, family in book["families"].items():
            sizes = []
            for model in book["models"].values():
                if model["family"] == name:
                    size = sum(book["files"][file]["size"] for file in model["files"].values())
                    sizes.append(f"{model['variant']}&nbsp;{size / 1e9:.1f}&nbsp;GB")
            star = " ★" if family.get("recommended") else ""
            released = family.get("ranking", {}).get("released", "")[:7]
            use = say["commercial"].get(family.get("commercial"), "")
            tags = ", ".join(say["tags"][tag] for tag in family["tags"])
            rows.append(f"| [{family['title']}]({family['page']}){star} | {tags} | {'<br>'.join(sizes)} | "
                        f"{family['settings']['steps']} | <span class=\"date\">{released}</span> | {family['license']}<br>{use} |")
        intro = say["intro"].format(families=len(book["families"]), models=len(book["models"]), pin=book["pin"])
        intro = intro.replace("(SDCPP)", f"({self.root}sdcpp/)")
        return "\n".join([intro, "", "| " + " | ".join(say["columns"]) + " |", "| --- | --- | --- | ---: | --- | --- |", *rows])

    def address(self, page, anchor=""):
        return self.root + (f"{page}/" if page else "") + (f"#{anchor}" if anchor else "")

    def resolve(self, source, target):
        """Where a link written for GitHub leads on the site."""
        if re.match(r"[a-z]+:", target):
            return target
        path, _, anchor = target.partition("#")
        full = posixpath.normpath(posixpath.join(posixpath.dirname(source), unquote(path))) if path else source
        guide = guide_of(full)
        if guide in self.homes:
            if not anchor:
                return self.address(self.homes[guide])
            if anchor in self.anchors[guide]:
                page = self.anchors[guide][anchor]
                return self.address(page, "" if page == f"app/{anchor}" else anchor)
            if guide != "README.md":
                raise SystemExit(f"{source}: {target} leads to no heading or anchor")
            return f"{REPOSITORY}/blob/main/{full}#{anchor}"
        if not (ROOT / full).exists():
            raise SystemExit(f"{source}: {target} does not exist")
        if full.startswith("docs/images/"):
            self.images.add(full)
            return f"{BASE}/images/{posixpath.basename(full)}"
        kind = "tree" if (ROOT / full).is_dir() else "blob"
        return f"{REPOSITORY}/{kind}/main/{full}" + (f"#{anchor}" if anchor else "")

    def links(self, source, text):
        def change(match):
            if match[2]:
                return match[2] + self.resolve(source, match[3]) + match[4]
            if match[5]:
                return match[5] + self.resolve(source, match[6]) + match[7]
            return match[0]
        return "\n".join(LINK.sub(change, line) if prose else line for line, prose in lines_outside_code(text))

    def home(self):
        """What the front page shows, all of it from the guides."""
        shown = []
        for address in SHOWN:
            _, name, about, text = self.pages[address]
            pictures = re.findall(r'src="([^"]+\.(?:jpg|png|gif|webp))"', text)
            if not pictures:
                raise SystemExit(f"{address} is on the front page and needs a picture in {APP}")
            pictures.sort(key=lambda path: path.endswith((".gif", ".webp")))  # a still picture first
            image = self.resolve(source_of(APP, self.language), pictures[0])
            shown.append({"title": name, "about": short(about), "image": image, "href": self.address(address)})
        parts = sections(self.read("README.md"))
        order = [title(part) for part in sections((ROOT / "README.md").read_text(encoding="utf-8"))[1:]]
        source = source_of("README.md", self.language)
        install, measured = (parts[1 + order.index(name)] for name in ("Install", "Evaluation"))
        commands = re.findall(r"^```(?:sh|powershell)\n(.*?)\n```", install, re.M | re.S)[:2]
        files = dict(re.findall(r"\((https://\S+?/download/ACE-Music-(macOS|Windows|Linux)[^)]*)\)", install))
        facts = [[plain(name).rstrip(".。："), plain(rest)] for name, rest in re.findall(r"^- \*\*(.+?)\*\*[:：]?\s*(.+)$", measured, re.M)]
        figures = [{"light": self.resolve(source, light), "dark": self.resolve(source, dark), "alt": re.search(r'alt="([^"]*)"', before + after)[1]}
                   for dark, before, light, after in PICTURE.findall(measured)]
        columns = [{"title": self.text["groups"][group], "pages": [
            {"title": self.text["speed"], "href": self.address("speed")} if address == "speed"
            else {"title": self.text["menu"].get(address, self.pages[address][1]), "href": self.address(address)} for address in addresses]}
            for group, addresses in menu().items()]
        return {"text": {key: value for key, value in self.text.items() if isinstance(value, str)}, "root": self.root, "base": BASE,
                "shown": shown, "commands": [re.sub(r"\s+#.*", "", command) for command in commands],
                "files": {system: link for link, system in files.items()}, "facts": facts, "figures": figures, "columns": columns,
                "version": version(), "links": {name: self.address(page) for name, page in {
                    "first": "app/make-a-song", "changelog": "changelog", "videos": "app/music-videos", "results": "results", "speed": "speed", "install": "install"}.items()}}

    def write(self, target):
        """The pages under `target`; returns the front page's content."""
        self.load()
        for address, (source, name, about, text) in self.pages.items():
            meta = {"title": name, "editUrl": f"{REPOSITORY}/edit/main/{source}" if source else False}
            if address in self.text["menu"]:  # a title that says too little beside the others
                meta["sidebar"] = {"label": self.text["menu"][address]}
            if about:
                meta["description"] = short(about)
            text = self.links(source, text) if source else text
            path = target / f"{address}.md"
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(f"---\n{json.dumps(meta, ensure_ascii=False)}\n---\n\n{text}\n", encoding="utf-8")
        # src/components/Home.astro draws the front page where the theme would put its banner.
        front = {"title": "ACE Music V1 Flash", "description": self.text["lead"], "template": "splash", "hero": {}, "editUrl": False, "pagefind": False}
        (target / "index.md").write_text(f"---\n{json.dumps(front, ensure_ascii=False)}\n---\n", encoding="utf-8")
        return self.home()


def guides():
    """(address, English file) of every page that is a whole file."""
    return [entry for entries in MENU.values() for entry in entries if isinstance(entry, tuple) and entry[1]]


def menu():
    """Every group's addresses. A section of the app guide that MENU does not name yet joins everyday use."""
    groups = {group: [entry if isinstance(entry, str) else entry[0] for entry in entries] for group, entries in MENU.items()}
    named = {address for entries in groups.values() for address in entries}
    found = [f"app/{slug(title(part))}" for part in sections((ROOT / APP).read_text(encoding="utf-8"))[1:]]
    if missing := {address for address in named if address.startswith("app/")} - set(found):
        raise SystemExit(f"{APP} has no section for {', '.join(sorted(missing))}")
    groups["every"][:0] = [address for address in found if address not in named]
    groups["start"].insert(1, OVERVIEW)
    return groups


def version():
    """The newest version the changelog describes."""
    return re.search(r"^## (\d+\.\d+\.\d+)", (ROOT / "docs/CHANGELOG.md").read_text(encoding="utf-8"), re.M)[1]


def unlisted():
    """Guides in docs/ that no page is made of."""
    return sorted({f"docs/{path.name}" for path in (ROOT / "docs").glob("*.md")} - {file for _, file in guides()} - {APP})


def sidebar():
    def item(address):
        if address == "speed":
            return {"label": TEXT["en"]["speed"], "translations": {TAGS[code]: TEXT[code]["speed"] for code in TEXT if code != "en"}, "link": "/speed/"}
        return {"slug": address}
    return [{"label": TEXT["en"]["groups"][group], "translations": {TAGS[code]: TEXT[code]["groups"][group] for code in TEXT if code != "en"},
             "collapsed": group in CLOSED, "items": [item(address) for address in addresses]} for group, addresses in menu().items()]


def prepare():
    if unlisted():
        raise SystemExit(f"give {', '.join(unlisted())} a place in MENU in {Path(__file__).name}")
    docs, data, images = HERE / "src/content/docs", HERE / "src/data", HERE / "public/images"
    speed = [HERE / "public" / ("" if code == "en" else code) / "speed" for code in TEXT]
    for folder in (docs, data, images, *speed):
        shutil.rmtree(folder, ignore_errors=True)
    data.mkdir(parents=True)
    images.mkdir(parents=True)
    homes, used = {}, set()
    for language in TEXT:
        edition = Edition(language)
        homes[language] = edition.write(docs if language == "en" else docs / language)
        used |= edition.images
    for image in used:
        shutil.copy(ROOT / image, images)
    # The speed comparison is a page of its own, with its data inside; it takes its language from the address.
    for folder in speed:
        shutil.copytree(ROOT / "docs/site/speed", folder)
    languages = {"root" if code == "en" else code: {"label": TEXT[code]["name"], "lang": TAGS[code]} for code in TEXT}
    (data / "home.json").write_text(json.dumps(homes, ensure_ascii=False, indent=1), encoding="utf-8")
    (data / "site.json").write_text(json.dumps({"site": SITE, "base": BASE, "repository": REPOSITORY, "languages": languages, "menu": sidebar()},
                                               ensure_ascii=False, indent=1), encoding="utf-8")


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.ids, self.found = set(), []

    def handle_starttag(self, tag, attributes):
        attributes = dict(attributes)
        self.ids.add(attributes.get("id"))
        self.found += [attributes[name] for name in ("href", "src", "poster") if attributes.get(name)]


def check(output):
    """Every link of the built site leads to a file, and to an anchor that is there."""
    pages, bad = {}, []
    for path in output.rglob("*.html"):
        if path.name != "404.html":
            links = Links()
            links.feed(path.read_text(encoding="utf-8"))
            pages[f"{SITE}{BASE}/{path.relative_to(output).as_posix().removesuffix('index.html')}"] = links
    for page, links in pages.items():
        for link in links.found:
            target = urlsplit(urljoin(page, link))
            if f"{target.scheme}://{target.netloc}" != SITE:
                continue
            file = output / unquote(target.path).removeprefix(BASE).lstrip("/")
            address = f"{SITE}{target.path}"
            if not (file.is_file() or (target.path.endswith("/") and (file / "index.html").is_file())):
                bad.append(f"{page}: {link} is not there")
            elif target.fragment and address in pages and unquote(target.fragment) not in pages[address].ids:
                bad.append(f"{page}: {link} has no such anchor")
    print(f"{len(pages)} pages, {sum(len(links.found) for links in pages.values())} links, {len(bad)} lead nowhere")
    if bad:
        raise SystemExit("\n".join(sorted(set(bad))[:40]))


if __name__ == "__main__":
    if sys.argv[1:2] == ["--check"]:
        check(Path(sys.argv[2]).resolve())
    else:
        prepare()
