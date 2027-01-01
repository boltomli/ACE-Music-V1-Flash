"""Install a pinned audio.cpp build and optional models outside the app.

Only the local user runs this tool. The service never downloads or builds code.
"""

import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

HERE = Path(__file__).resolve().parent
CATALOG = json.loads((HERE / "catalog.json").read_text(encoding="utf-8"))
UPSTREAM = "https://github.com/0xShug0/audio.cpp.git"
PIN = "b677fc9b75177cc4cafb23a0912c0668f74039ee"
FAMILIES = "full"
DEVICES = ("cpu", "cuda", "metal", "hip", "vulkan")
SERVER = "audiocpp_server.exe" if os.name == "nt" else "audiocpp_server"
VAD = Path("assets/framework/models/silero_vad")


# Applied in this order at PIN (euler-constructor only off macOS). Each patch's first
# line names the revision it was last checked against; src/tests/test_audiocpp_patches.py
# fails when PIN moves past it, so a pin bump cannot silently drop one.
PATCHES = ("euler-constructor.patch", "natural-duration.patch", "task-progress.patch")


def checked_revision(patch):
    """The audio.cpp commit a patch was last checked against, from its first line."""
    match = re.match(r"Checked against audio\.cpp ([0-9a-f]{40})\n", (HERE / patch).read_text(encoding="utf-8"))
    return match and match.group(1)


def check_patches(revision, source=None):
    """Apply every patch to a clean checkout of `revision`, in order; exit on the first failure."""
    with tempfile.TemporaryDirectory(prefix="audiocpp-patches-") as temp:
        def run(*command):
            subprocess.run(command, cwd=temp, check=True, stdout=subprocess.DEVNULL)

        run("git", "init", "-q")
        run("git", "fetch", "-q", "--depth=1", str(source) if source else UPSTREAM, revision)
        run("git", "checkout", "-q", "--detach", revision)
        for patch in PATCHES:
            if subprocess.call(["git", "apply", "--check", HERE / patch], cwd=temp):
                raise SystemExit(f"{patch} does not apply to audio.cpp {revision}: update it, then its first line")
            run("git", "apply", HERE / patch)
            print(f"{patch} applies to {revision}")


def write_notices(source, output, patches):
    """Preserve attribution for the server and vendored libraries in one file."""
    paths = sorted(
        path for folder in ("external", "assets", "src")
        for path in (source / folder).rglob("*")
        if path.is_file() and path.name.upper().startswith(("LICENSE", "COPYING", "THIRD_PARTY_NOTICES"))
    )
    with output.open("wb") as notices:
        notices.write(b"audio.cpp, Copyright 2026 ShugoAI LLC\n")
        notices.write(b"Silero VAD v6.2 weights (silero_vad), MIT, https://github.com/snakers4/silero-vad\n")
        for patch in patches:
            notices.write(f"ACE Music modification: {patch}\n".encode())
        for path in paths:
            notices.write(f"\n--- {path.relative_to(source).as_posix()} ---\n".encode())
            notices.write(path.read_bytes())


def installed(target, settings):
    """Whether `target` already holds this build. Anything else there is left alone."""
    if not target.exists():
        return False
    manifest = target / "build.json"
    if (target / SERVER).is_file() and manifest.exists():
        existing = json.loads(manifest.read_text(encoding="utf-8"))
        if existing.pop("model_set", None) == "full":
            existing["families"] = "full"
        if existing == settings:
            print(f"Reusing {target}")
            return True
    raise SystemExit(f"Different or incomplete build at {target}. Choose another --build-id.")


def share_objects(source):
    """Let two engines come out of one build folder.

    ggml gives GGML_USE_VULKAN to everything that links it, and only its own registry reads
    it. Kept there, the second engine compiles the Vulkan backend and nothing again.
    """
    lists = source / "external/ggml/src/CMakeLists.txt"
    text = lists.read_text(encoding="utf-8")
    everywhere = "target_compile_definitions(ggml PUBLIC ${backend_use})"
    if text.count(everywhere) != 1:
        raise SystemExit("ggml defines its backends in another way: update share_objects")
    lists.write_text(text.replace(everywhere, everywhere.replace("PUBLIC", "PRIVATE")), encoding="utf-8", newline="\n")


def build(args, target):
    """Stage on the destination volume so an interrupted build stays invisible."""
    wanted = [(args.backend, target)]
    if args.vulkan_output:
        wanted.append(("vulkan", args.vulkan_output.resolve()))
    wanted = [
        (backend, folder) for backend, folder in wanted
        if not installed(folder, dict(revision=args.revision, backend=backend, families=args.families))
    ]
    if not wanted:
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent, prefix=".build-") as temp:
        source = Path(temp) / "src"
        source.mkdir()
        output = source.parent / "build"

        def run(*command):
            subprocess.run(command, cwd=source, check=True)

        run("git", "init", "-q")
        run("git", "fetch", "--depth=1", args.source or UPSTREAM, args.revision)
        run("git", "checkout", "--detach", args.revision)
        patches = []
        # GCC 11 finds the empty braced initializer ambiguous with the copy constructor.
        # The upstream constructor already defaults its config to the same empty value.
        if args.revision == PIN and sys.platform != "darwin":
            run("git", "apply", HERE / "euler-constructor.patch")
            patches.append("YingMusic default sampler constructor (euler-constructor.patch)")
        if args.families == "full" or "ace_music" in args.families.split(","):
            patch = HERE / "natural-duration.patch"
            if not subprocess.call(["git", "apply", "--check", patch], cwd=source):
                run("git", "apply", patch)
                patches.append("Flash duration selection (natural-duration.patch)")
            elif args.revision == PIN:
                raise SystemExit("Could not apply the Flash natural-duration patch")
            else:
                print("Flash patch does not apply. Unrestricted Flash requires natural_duration support.")
        # Chunk counters for the Studio's progress bars (GET /v1/tasks/progress); ACE Music's own patch.
        patch = HERE / "task-progress.patch"
        if not subprocess.call(["git", "apply", "--check", patch], cwd=source):
            run("git", "apply", patch)
            patches.append("Task progress reporting (task-progress.patch)")
        elif args.revision == PIN:
            raise SystemExit("Could not apply the task progress patch")
        else:
            print("Task progress patch does not apply. The Studio then shows elapsed time without a percentage.")

        if args.vulkan_output:
            share_objects(source)
        for backend, folder in wanted:
            compile_engine(args, backend, source, output, patches, run)
            folder.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(output / "bin", folder)


def compile_engine(args, backend, source, output, patches, run):
    """One engine in `output/bin`, with what is shipped beside it."""
    settings = dict(revision=args.revision, backend=backend, families=args.families)
    flags = [
        f"-DENGINE_ENABLE_{device.upper()}={'ON' if backend == device else 'OFF'}"
        for device in DEVICES
        if device != "cpu"
    ]
    if args.portable:
        # Distribute one executable, independent of the runner CPU and OpenMP DLLs.
        flags.extend(("-DENGINE_ENABLE_NATIVE_CPU=OFF", "-DENGINE_ENABLE_CPU_ALL_VARIANTS=OFF"))
        if os.name == "nt":
            flags.append("-DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded")
    if backend == "metal" or args.portable:
        flags.extend(("-DENGINE_ENABLE_OPENMP=OFF", "-DGGML_OPENMP=OFF"))
    if backend == "cuda" and not args.portable and not os.environ.get("CUDAARCHS"):
        # The default list has only PTX for A100 and H100, which the driver must compile
        # at load time and cannot when the CUDA toolkit is newer than the driver.
        flags.append("-DCMAKE_CUDA_ARCHITECTURES=native")
    run(
        "cmake",
        "-S",
        ".",
        "-B",
        output,
        "-G",
        "Ninja",
        "-DCMAKE_BUILD_TYPE=Release",
        "-DAUDIOCPP_MODEL_SET=" + ("full" if args.families == "full" else "custom"),
        f"-DAUDIOCPP_MODELS={args.families}",
        *flags,
    )
    run("cmake", "--build", output, "--target", "audiocpp_server", "--parallel", str(args.jobs))
    binaries = output / "bin"
    if not (binaries / SERVER).is_file():
        raise SystemExit("Build did not produce audiocpp_server")
    shutil.copytree(source / "model_specs", binaries / "model_specs", dirs_exist_ok=True)
    # The Studio finds sung passages with Silero VAD and Qwen3-ASR chunks long vocals with it.
    shutil.copytree(source / VAD, binaries / "silero_vad", dirs_exist_ok=True)
    shutil.copy2(source / "LICENSE", binaries / "LICENSE.audio.cpp")
    write_notices(source, binaries / "NOTICES.audio.cpp", patches)
    if args.families == "full":
        settings["model_set"] = "full"
        settings["families"] = ",".join(sorted(p.stem for p in (source / "model_specs").glob("*.json")))
    (binaries / "build.json").write_text(json.dumps(settings), encoding="utf-8")


def verify(path, item):
    if path.stat().st_size == item["size"]:
        with path.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() == item["sha256"]:
                return
    raise SystemExit(f"Size or SHA-256 mismatch for {path}")


def fetch(directory, label, item):
    """Download one catalog file into the model folder, or check the copy already there."""
    weights = directory / item["url"].rsplit("/", 1)[1]
    if weights.exists():
        verify(weights, item)
        return weights
    print(f"Fetching {label} ({item['size'] / 1e9:.2f} GB)", flush=True)
    with tempfile.TemporaryDirectory(dir=directory) as temp:
        part = Path(temp) / weights.name
        with urllib.request.urlopen(item["url"], timeout=90) as response, part.open("wb") as stream:
            shutil.copyfileobj(response, stream, length=1024 * 1024)
        verify(part, item)
        part.rename(weights)
    return weights


def add_model(root, name, backend):
    item = CATALOG[name]
    directory = root / "audio.cpp"
    directory.mkdir(parents=True, exist_ok=True)
    recipe = directory / f"{name}.json"
    config = {"backend": backend, "path": item["url"].rsplit("/", 1)[1], **item["recipe"]}
    if "aligner" in item:
        # A lyrics recognizer gets its word times from a forced aligner beside it.
        config["aligner"] = item["aligner"]["url"].rsplit("/", 1)[1]
    if recipe.exists() and json.loads(recipe.read_text(encoding="utf-8")) != config:
        raise SystemExit(f"Keeping existing custom recipe {recipe}. Use another model directory.")
    fetch(directory, name, item)
    if "aligner" in item:
        fetch(directory, f"{name} aligner", item["aligner"])
    if not recipe.exists():
        with recipe.open("x", encoding="utf-8") as stream:
            json.dump(config, stream, indent=2)
    print(f"Verified {name}")
    if item["recipe"].get("kind") == "svs" and importlib.util.find_spec("pypinyin") is None:
        # The desktop app adds this to its own environments; a checkout's is its owner's.
        print('Singing synthesis also needs pypinyin in the service\'s Python: pip install "acemusic[singing]"')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--portable", action="store_true", help="Build a standalone desktop engine")
    parser.add_argument("--output", type=Path, help="Stage a desktop build in this directory")
    parser.add_argument(
        "--vulkan-output", type=Path, help="With a portable CPU build: also stage the same engine for graphics cards here"
    )
    parser.add_argument("--backend", choices=DEVICES)
    parser.add_argument("--check-patches", action="store_true", help="Only check that ACE Music's patches apply to --revision")
    parser.add_argument("--revision", default=PIN, help="Full 40-character upstream Git commit")
    parser.add_argument("--build-id", help="Optional private build name for another device or model set")
    parser.add_argument("--source", type=Path, help="Trusted local Git checkout for an offline build")
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--families", default=FAMILIES, help="full (default) or comma-separated audio.cpp family IDs")
    parser.add_argument("--models", type=Path, help="Same model directory as the app")
    parser.add_argument("--add", choices=sorted(CATALOG), action="append", default=[])
    args = parser.parse_args()
    if not re.fullmatch("[0-9a-f]{40}", args.revision):
        parser.error("Use a full lowercase commit SHA")
    if args.check_patches:
        check_patches(args.revision, args.source.resolve(strict=True) if args.source else None)
        return
    if args.backend is None:
        parser.error("the following arguments are required: --backend")
    if args.vulkan_output and not (args.portable and args.output and args.backend == "cpu"):
        parser.error("--vulkan-output needs --portable, --output and --backend cpu")
    name = args.build_id or args.revision[:12]
    if not re.fullmatch("[A-Za-z0-9_-]{1,64}", name) or name == "external":
        parser.error("Invalid build ID")
    if name == PIN[:12] and args.revision != PIN:
        parser.error("The recommended build ID is reserved for the pinned revision")
    if args.jobs < 1 or not re.fullmatch(r"[a-z0-9_]+(,[a-z0-9_]+)*", args.families):
        parser.error("Expected a positive job count and a comma-separated list of families")
    if args.source:
        args.source = args.source.resolve(strict=True)
    if args.add and args.models is None:
        parser.error("--add requires --models")
    for model in args.add:
        if args.families != "full" and CATALOG[model]["recipe"]["family"] not in args.families.split(","):
            parser.error(f"Build does not include {model}")
    target = args.output.resolve() if args.output else Path.home() / ".local/share/acemusic/audiocpp" / name
    build(args, target)
    print(f"Installed audio.cpp build {name}")
    for model in args.add:
        add_model(args.models, model, args.backend)


if __name__ == "__main__":
    main()
