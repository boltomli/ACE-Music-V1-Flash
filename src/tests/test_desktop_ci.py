"""Regressions for the native build matrix, including mixed and embedded changes."""

import gzip
import hashlib
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest

from tools.build_desktop import ENGINES, GRAPHICS, add_engine, engine_package
from tools.plan_desktop_ci import build_matrix, FULL


class EnginePackageTest(unittest.TestCase):
    def test_trial_engines_are_portable_and_target_specific(self):
        for target, platform, suffix in (
            ("x86_64-unknown-linux-gnu", "linux", ""),
            ("x86_64-pc-windows-msvc", "windows", ".exe"),
        ):
            with self.subTest(target=target), TemporaryDirectory() as tmp:
                root = Path(tmp).resolve()
                (root / ("audiocpp_server" + suffix)).write_bytes(b"engine")
                path = engine_package(root, root / "out", "bundled", target)
                manifest = json.loads(path.read_text())
                self.assertEqual(manifest["url"], "bundled:engine.gz")
                archive = path.parent / f"audio-cpu-{platform}-x64-{manifest['sha256']}.gz"
                self.assertEqual(gzip.decompress(archive.read_bytes()), b"engine")

    def test_the_engine_for_graphics_cards_has_its_own_folder_in_the_app(self):
        for target, platform, suffix in (
            ("x86_64-unknown-linux-gnu", "linux", ""),
            ("x86_64-pc-windows-msvc", "windows", ".exe"),
        ):
            with self.subTest(target=target), TemporaryDirectory() as tmp:
                root, resources = Path(tmp).resolve(), {}
                for name, engines, folder in (("first", ENGINES, "audiocpp"), ("second", GRAPHICS, "audiocpp/graphics")):
                    (root / name).mkdir()
                    (root / name / ("audiocpp_server" + suffix)).write_bytes(name.encode())
                    add_engine(resources, root / name, root / "out", "bundled", target, engines, folder)
                places = {place: Path(path) for path, place in resources.items()}
                self.assertEqual(
                    set(places), {f"{f}/{n}" for f in ("audiocpp", "audiocpp/graphics") for n in ("engine.gz", "build.json", "download.json")}
                )
                self.assertEqual(gzip.decompress(places["audiocpp/engine.gz"].read_bytes()), b"first")
                self.assertEqual(gzip.decompress(places["audiocpp/graphics/engine.gz"].read_bytes()), b"second")
                manifest = json.loads(places["audiocpp/graphics/download.json"].read_text())
                self.assertEqual(manifest["sha256"], hashlib.sha256(b"second").hexdigest())
                self.assertEqual(
                    places["audiocpp/graphics/engine.gz"].name, f"audio-vulkan-{platform}-x64-{manifest['sha256']}.gz"
                )

    def test_a_release_holds_every_engine(self):
        workflow = (Path(__file__).resolve().parents[2] / ".github/workflows/desktop.yml").read_text()
        kept = re.search(r"engine='(\^audio-.*)'", workflow).group(1)
        for _, name in [*ENGINES.values(), *GRAPHICS.values()]:
            self.assertRegex(f"audio-{name}-{'0' * 64}.gz", kept)
        self.assertIn("for platform in metal-arm64 {cpu,vulkan}-{linux,windows}-x64; do", workflow)

    def test_local_and_release_catalog_reference_the_same_independent_engine(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            binary = b"standalone test engine"
            (root / "audiocpp_server").write_bytes(binary)
            digest = hashlib.sha256(binary).hexdigest()
            output = root / "out"
            archive = output / f"audio-metal-arm64-{digest}.gz"
            local = json.loads(engine_package(root, output, None).read_text())
            data = archive.read_bytes()
            self.assertEqual(local["url"], archive.as_uri())
            self.assertEqual(gzip.decompress(data), binary)
            self.assertEqual(local["size"], len(data))
            self.assertEqual(local["binary_size"], len(binary))
            self.assertEqual(local["sha256"], digest)
            remote = "https://example.org/engines/"
            release = json.loads(engine_package(root, output, remote).read_text())
            self.assertEqual(release, {**local, "url": remote + archive.name})
            self.assertEqual(archive.read_bytes(), data)


def pull_request(*paths):
    matrix = build_matrix("pull_request", {}, "refs/pull/1/merge", paths)
    return {row["platform"]: set(row["tasks"]) for row in matrix["include"]}


class DesktopCI(unittest.TestCase):
    def test_docs_and_launcher(self):
        self.assertEqual(pull_request("README.md", "docs/site/speed/index.html"), {})
        self.assertEqual(pull_request("src/desktop/launcher/strings.js"), {"linux": {"check-desktop"}})
        self.assertEqual(pull_request("src/tests/web/launch.test.cjs"), {"linux": {"check-desktop"}})

    def test_embedded_inputs_check_both_native_consumers(self):
        for path in (
            "src/web/app.js",
            "src/desktop/launcher/locale.js",
            "src/desktop/launcher/model-picker.css",
            "src/desktop/launcher/ace-step.png",
            "src/desktop/launcher/yue-mark.svg",
            "pyproject.toml",
            "skills/acemusic/references/cli.md",
        ):
            with self.subTest(path=path):
                tasks = pull_request(path)
                self.assertEqual(set(tasks), {"linux", "macos", "windows"})
                self.assertTrue(all(row == {"check-cli", "check-desktop"} for row in tasks.values()))

    def test_installers_alone_and_in_a_mixed_change(self):
        self.assertEqual(pull_request("src/tools/install.ps1"), {"windows": {"test-installer"}})
        tasks = pull_request("src/tools/install.sh", "src/desktop/src-tauri/src/main.rs")
        self.assertEqual(tasks["linux"], {"check-desktop", "test-installer"})
        self.assertEqual(tasks["macos"], tasks["linux"])
        self.assertEqual(tasks["windows"], {"check-desktop"})

    def test_build_changes_exercise_packaging(self):
        self.assertTrue(
            all("package-desktop" in tasks for tasks in pull_request("src/tools/build_desktop.py").values())
        )
        self.assertTrue(all("package-desktop" in tasks for tasks in pull_request("src/tools/audiocpp/install.py").values()))
        self.assertTrue(all(tasks == FULL for tasks in pull_request(".github/workflows/desktop.yml").values()))
        self.assertEqual(pull_request("src/cpp/ci/windows-x64-vulkan.ps1"), {"windows": {"package-desktop"}})
        self.assertEqual(pull_request("src/cpp/ci/linux-x64-vulkan.sh"), {"linux": {"package-desktop"}})

    def test_platform_specific_changes(self):
        tasks = pull_request("src/crates/acemusic/src/daemon/windows_job.rs")
        self.assertEqual(tasks, {"windows": {"check-cli", "check-desktop"}})
        tasks = pull_request("src/desktop/src-tauri/tauri.linux.conf.json")
        self.assertEqual(tasks, {"linux": {"check-desktop", "package-desktop"}})

    def test_manual_cli_has_no_desktop_steps(self):
        event = {"inputs": {"platform": "windows", "product": "cli"}}
        rows = build_matrix("workflow_dispatch", event, "refs/heads/main")["include"]
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["platform"], "windows")
        self.assertEqual(rows[0]["tasks"], ["package-cli"])

    def test_manual_trial_and_tag_formats(self):
        event = {"inputs": {"platform": "windows", "product": "desktop"}}
        trial = build_matrix("workflow_dispatch", event, "refs/heads/main")["include"][0]
        self.assertEqual(trial["bundles"], "nsis")
        self.assertFalse(trial["offline"])
        event["inputs"].update(offline_webview="true", full_formats="true")
        offline = build_matrix("workflow_dispatch", event, "refs/heads/main")["include"][0]
        self.assertTrue(offline["offline"])
        self.assertEqual(offline["bundles"], "nsis,msi")
        rows = build_matrix("push", {}, "refs/tags/v1")["include"]
        self.assertEqual(len(rows), 3)
        self.assertTrue(all(set(row["tasks"]) == FULL for row in rows))
        self.assertTrue(next(row["offline"] for row in rows if row["platform"] == "windows"))
