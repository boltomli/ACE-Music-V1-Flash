"""Build the CLI sidecar and Tauri installers from the same checkout.

Developer prerequisites: Rust, the platform's Tauri build dependencies, and
`cargo install tauri-cli --version '^2' --locked`. End users need none of these.
"""

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[2]


ENGINES = {
    "aarch64-apple-darwin": ("metal", "metal-arm64"),
    "x86_64-pc-windows-msvc": ("cpu", "cpu-windows-x64"),
    "x86_64-unknown-linux-gnu": ("cpu", "cpu-linux-x64"),
}
# The second engine of an app whose first one is for the processor: for graphics cards.
GRAPHICS = {
    "x86_64-pc-windows-msvc": ("vulkan", "vulkan-windows-x64"),
    "x86_64-unknown-linux-gnu": ("vulkan", "vulkan-linux-x64"),
}


def engine_package(package, output, base_url, target="aarch64-apple-darwin", engines=ENGINES):
    """Keep discovery offline. Only the signed app chooses the engine URL and digest."""
    server = package / ("audiocpp_server.exe" if "windows" in target else "audiocpp_server")
    with server.open("rb") as src:
        digest = hashlib.file_digest(src, "sha256").hexdigest()
    output.mkdir(parents=True, exist_ok=True)
    archive = output / f"audio-{engines[target][1]}-{digest}.gz"
    with server.open("rb") as src, archive.open("wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=6, mtime=0) as dst:
            shutil.copyfileobj(src, dst)
    url = f"{base_url.rstrip('/')}/{archive.name}" if base_url else archive.as_uri()
    if base_url == "bundled":
        url = "bundled:engine.gz"
    info = {
        "url": url,
        "size": archive.stat().st_size,
        "binary_size": server.stat().st_size,
        "sha256": digest,
    }
    descriptor = output / f"{engines[target][1]}.json"
    descriptor.write_text(json.dumps(info), encoding="utf-8")
    print(f"Separate audio.cpp engine: {archive}")
    return descriptor


def add_engine(resources, package, output, source, target, engines=ENGINES, folder="audiocpp"):
    """Pack one engine and add what the app keeps of it: where it is, its description, and itself in a trial."""
    descriptor = engine_package(package, output, source, target, engines)
    if source == "bundled":
        digest = json.loads(descriptor.read_text())["sha256"]
        resources[str(output / f"audio-{engines[target][1]}-{digest}.gz")] = f"{folder}/engine.gz"
    resources[str(package / "build.json")] = f"{folder}/build.json"
    resources[str(descriptor)] = f"{folder}/download.json"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--target", help="Rust target triple; defaults to the build host")
    parser.add_argument("--debug", action="store_true")
    parser.add_argument("--no-bundle", action="store_true", help="Compile only, without installers")
    parser.add_argument("--cli-binary", type=Path, help="Stage an existing CLI built for this target")
    parser.add_argument("--stage-only", action="store_true", help="Prepare the CLI for desktop tests")
    parser.add_argument("--bundles", help="Comma-separated Tauri formats, e.g. dmg or deb,rpm")
    parser.add_argument("--online-webview", action="store_true", help="Download missing WebView2 on Windows")
    parser.add_argument("--windows-sign-command", help="Command that signs the file given as %%1 (Windows)")
    parser.add_argument("--audiocpp-dir", type=Path, help="Stage the pinned model catalog and a separate engine")
    parser.add_argument("--audiocpp-graphics-dir", type=Path, help="The same engine built with Vulkan, for graphics cards")
    engine = parser.add_mutually_exclusive_group()
    engine.add_argument("--audiocpp-url", help="HTTPS release directory for this build's engine asset")
    engine.add_argument("--audiocpp-local", action="store_true", help="Local trials only. Read the separate engine on this machine")
    engine.add_argument("--audiocpp-bundled", action="store_true", help="Include the compressed engine for CI trials")
    args = parser.parse_args()
    target = args.target or subprocess.check_output(["rustc", "--print", "host-tuple"], text=True).strip()
    suffix = ".exe" if "windows" in target else ""
    binary = args.cli_binary
    if binary is None:
        profile = "debug" if args.debug else "release"
        command = ["cargo", "build", "--locked", "-p", "acemusic", "--target", target]
        if not args.debug:
            command.append("--release")
        subprocess.run(command, cwd=ROOT, check=True)
        metadata = json.loads(
            subprocess.check_output(["cargo", "metadata", "--format-version", "1", "--no-deps"], cwd=ROOT, text=True)
        )
        binary = Path(metadata["target_directory"]) / target / profile / f"acemusic{suffix}"
    sidecar = ROOT / "src/desktop/src-tauri/binaries" / f"acemusic-{target}{suffix}"
    sidecar.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(binary, sidecar)
    if args.stage_only:
        return
    command = ["cargo", "tauri", "build", "--target", target]
    if args.debug:
        command.append("--debug")
    if args.no_bundle:
        command.append("--no-bundle")
    config = {}
    if args.audiocpp_dir:
        package = args.audiocpp_dir.resolve()
        metadata = json.loads((package / "build.json").read_text())
        if (target not in ENGINES or metadata["backend"] != ENGINES[target][0]
                or metadata["revision"] != "b677fc9b75177cc4cafb23a0912c0668f74039ee"):
            parser.error("Expected the pinned audio.cpp build for the target platform")
        families = set(metadata["families"].split(","))
        if not {"ace_music", "supertonic", "moss_soundeffect"} <= families:
            parser.error("Missing an audio.cpp Setup model family")
        if args.audiocpp_url:
            url = urlsplit(args.audiocpp_url)
            if url.scheme != "https" or not url.hostname or url.query or url.fragment or url.username:
                parser.error("Use an HTTPS release directory without query, credentials or fragment")
        elif not args.audiocpp_bundled and (not args.audiocpp_local or os.environ.get("TAURI_SIGNING_PRIVATE_KEY")):
            parser.error("Specify --audiocpp-url for distribution or --audiocpp-local for local trials")
        if "apple-darwin" in target:
            server = package / "audiocpp_server"
            subprocess.run(["lipo", str(server), "-verify_arch", "arm64"], check=True)
            subprocess.run(["codesign", "--verify", "--strict", str(server)], check=True)
        output = sidecar.parent.parent / "target" / target / "engine"
        source = "bundled" if args.audiocpp_bundled else args.audiocpp_url
        resources = {}
        add_engine(resources, package, output, source, target)
        if args.audiocpp_graphics_dir:
            graphics = args.audiocpp_graphics_dir.resolve()
            wanted = {**metadata, "backend": GRAPHICS.get(target, (None,))[0]}
            if json.loads((graphics / "build.json").read_text()) != wanted:
                parser.error("Expected the same audio.cpp build with Vulkan for the target platform")
            if (graphics / "NOTICES.audio.cpp").read_bytes() != (package / "NOTICES.audio.cpp").read_bytes():
                parser.error("The two audio.cpp engines were not built from the same sources")
            add_engine(resources, graphics, output, source, target, GRAPHICS, "audiocpp/graphics")
        elif target in GRAPHICS:
            print("No --audiocpp-graphics-dir: this app runs audio.cpp on the processor alone")
        for item in ["LICENSE.audio.cpp", "NOTICES.audio.cpp", *(f"model_specs/{f}.json" for f in sorted(families))]:
            if not (package / item).is_file():
                parser.error(f"Missing audio.cpp resource {item}")
            resources[str(package / item)] = f"audiocpp/{item}"
        vad = package / "silero_vad" / "silero_vad_16k.safetensors"
        if not vad.is_file():
            parser.error("Missing audio.cpp resource silero_vad")
        resources[str(vad)] = "audiocpp/silero_vad/silero_vad_16k.safetensors"
        config["bundle"] = {"resources": resources}
    elif args.audiocpp_url or args.audiocpp_local or args.audiocpp_bundled:
        parser.error("Specify --audiocpp-dir to prepare the catalog")
    bundles = args.bundles
    if os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
        # With the updater's signing key, each installer gets a .sig file and macOS an
        # .app.tar.gz, which write_update_manifest.py lists in the release's latest.json.
        # Without it (forks, pull requests) the installers are built as before.
        config.setdefault("bundle", {})["createUpdaterArtifacts"] = True
        if "apple-darwin" in target and bundles and "app" not in bundles.split(","):
            # macOS updates replace the .app, so it is archived beside the .dmg.
            bundles = "app," + bundles
    if args.debug:
        # A debug client may read a test manifest from http://localhost (ACEMUSIC_UPDATE_URL).
        config["plugins"] = {"updater": {"dangerousInsecureTransportProtocol": True}}
    if bundles:
        command.extend(["--bundles", bundles])
    windows = {}
    if args.online_webview:
        # Only the CI trial installer overrides the offline distribution default.
        windows["webviewInstallMode"] = {"type": "downloadBootstrapper"}
    if args.windows_sign_command:
        # Tauri runs this for the application, the sidecar and each installer.
        windows["signCommand"] = args.windows_sign_command
    if windows:
        config.setdefault("bundle", {})["windows"] = windows
    if config:
        command.extend(["--config", json.dumps(config)])
    # Pass Cargo's lock requirement through the Tauri CLI to its build invocation.
    command.extend(["--", "--locked"])
    subprocess.run(command, cwd=ROOT / "src/desktop", check=True)


if __name__ == "__main__":
    main()
