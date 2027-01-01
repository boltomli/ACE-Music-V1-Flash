"""Choose native CI work from the GitHub event and the complete Git diff."""

import json
import os
from pathlib import Path
import subprocess


PLATFORMS = {
    "macos": ("macos-15", "aarch64-apple-darwin", "dmg", "dmg", "dmg/*.dmg"),
    "windows": ("windows-latest", "x86_64-pc-windows-msvc", "nsis", "nsis,msi", "nsis/*.exe"),
    "linux": ("ubuntu-22.04", "x86_64-unknown-linux-gnu", "deb", "deb,rpm,appimage", "deb/*.deb"),
}
PLATFORM_CONFIGS = {f"src/desktop/src-tauri/tauri.{name}.conf.json": name for name in PLATFORMS}
CHECKS = {"check-cli", "check-desktop"}
PACKAGES = {"package-cli", "package-desktop"}
FULL = CHECKS | PACKAGES | {"test-installer"}
# The CLI serves these launcher assets through daemon/web_files.rs too.
SHARED_LAUNCHER = {
    "src/desktop/launcher/locale.js",
    "src/desktop/launcher/licenses.js",
    "src/desktop/launcher/model-picker.css",
    "src/desktop/launcher/ace-step.png",
    "src/desktop/launcher/yue-mark.svg",
}


def affected_tasks(paths, platform):
    """Union the tasks so a mixed change or a rename checks both components."""
    tasks = set()
    for path in paths:
        if path in {".github/workflows/desktop.yml", "src/tools/plan_desktop_ci.py"}:
            return FULL.copy()
        if path in SHARED_LAUNCHER:
            tasks.update(CHECKS)
        elif path.startswith(("src/desktop/launcher/", "src/tests/web/")):
            if platform == "linux":
                tasks.add("check-desktop")
        elif path == "src/crates/acemusic/src/daemon/windows_job.rs":
            if platform == "windows":
                tasks.update(CHECKS)
        elif path in PLATFORM_CONFIGS:
            if platform == PLATFORM_CONFIGS[path]:
                tasks.update({"check-desktop", "package-desktop"})
        elif path.startswith("src/desktop/src-tauri/src/"):
            tasks.add("check-desktop")
        elif path.startswith(("src/desktop/", "src/tools/audiocpp/")) or path == "src/tools/build_desktop.py":
            tasks.update({"check-desktop", "package-desktop"})
        elif path in {"src/cpp/ci/linux-x64-vulkan.sh", "src/cpp/ci/windows-x64-vulkan.ps1"}:
            # The SDK that the engine for graphics cards is built with.
            if path.startswith(f"src/cpp/ci/{platform}-"):
                tasks.add("package-desktop")
        elif path.startswith("src/tests/cli/") or path in {
            "src/tools/write_cli_reference.py",
            "src/tests/test_runtime_install.py",
            "src/tests/test_pi_service.py",
            "src/tests/assistant_service.py",
            "src/tests/fake_pi.mjs",
        }:
            tasks.add("check-cli")
        elif path.startswith(("src/crates/", "acemusic/", "src/web/", ".cargo/")) or path in {
            "Cargo.lock",
            "Cargo.toml",
            "pyproject.toml",
            "uv.lock",
            ".gitattributes",
            "rust-toolchain",
            "rust-toolchain.toml",
            "skills/acemusic/references/cli.md",
        }:
            tasks.update(CHECKS)
        elif path in {"src/tools/build_native_archive.py", "src/tests/test_native_archive.py"}:
            tasks.add("test-installer")
        elif path == ("src/tools/install.ps1" if platform == "windows" else "src/tools/install.sh"):
            tasks.add("test-installer")
    return tasks


def build_matrix(event_name, event, ref, paths=()):
    rows = []
    tagged = ref.startswith("refs/tags/")
    manual = event_name == "workflow_dispatch"
    inputs = event.get("inputs", {})
    for platform, (runner, target, default_bundle, all_bundles, installer) in PLATFORMS.items():
        if manual:
            if inputs.get("platform", "linux") not in {"all", platform}:
                continue
            product = inputs.get("product", "desktop")
            tasks = set()
            if product in {"desktop", "both"}:
                tasks.add("package-desktop")
            if product in {"cli", "both"}:
                tasks.add("package-cli")
        elif tagged or paths is None:
            # A new branch or an unavailable comparison gets the full native checks.
            tasks = FULL
        else:
            tasks = affected_tasks(paths, platform)
        if not tasks:
            continue
        full_formats = tagged or inputs.get("full_formats") == "true"
        offline = platform == "windows" and (tagged or inputs.get("offline_webview") == "true")
        rows.append(
            {
                "platform": platform,
                "os": runner,
                "target": target,
                "suffix": ".exe" if platform == "windows" else "",
                "tasks": sorted(tasks),
                "bundles": all_bundles if full_formats else default_bundle,
                "offline": offline,
                "installer": installer,
                "needs_rust": bool(tasks - {"test-installer"}),
            }
        )
    return {"include": rows}


def changed_paths(event_name, event):
    if event_name == "pull_request":
        pr = event["pull_request"]
        comparison = f"{pr['base']['sha']}...{pr['head']['sha']}"
    else:
        before = event["before"]
        if before == "0" * 40:
            return None
        comparison = f"{before}..{event['after']}"
    # Disabling rename detection returns both affected paths, including deletions.
    diff = subprocess.run(
        ["git", "diff", "--name-only", "--no-renames", "-z", comparison, "--"],
        stdout=subprocess.PIPE,
    )
    if diff.returncode:
        return None
    return os.fsdecode(diff.stdout).split("\0")[:-1]


def main():
    event_name = os.environ["GITHUB_EVENT_NAME"]
    ref = os.environ["GITHUB_REF"]
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    paths = ()
    if event_name != "workflow_dispatch" and not ref.startswith("refs/tags/"):
        paths = changed_paths(event_name, event)
    matrix = build_matrix(event_name, event, ref, paths)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as out:
        print("matrix=" + json.dumps(matrix), file=out)
        print("has_work=" + str(bool(matrix["include"])).lower(), file=out)
    with Path(os.environ["GITHUB_STEP_SUMMARY"]).open("a", encoding="utf-8") as out:
        print("### Native CI tasks\n", file=out)
        for row in matrix["include"]:
            print(f"- {row['platform']}: {', '.join(row['tasks'])}", file=out)
        if not matrix["include"]:
            print("No native build inputs changed.", file=out)


if __name__ == "__main__":
    main()
