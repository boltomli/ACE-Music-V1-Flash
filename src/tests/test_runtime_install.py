"""Exercise native setup with a fake uv; no downloads, dependencies or models.

The fixture writes a stand-in interpreter after a successful sync. This checks
process invocation, environment isolation, retries and concurrent installation.
"""

import json
import os
import platform
import shutil
from pathlib import Path
import subprocess
import sys
import tempfile
import tomllib
import unittest
from unittest.mock import patch

from acemusic.host.windows_cache import _long_rename_fails, configure_vllm_cache

ROOT = Path(__file__).resolve().parents[2]
BINARY = ROOT / "target/debug/acemusic"

FAKE_UV = r"""
import json, os, pathlib, sys, time
root = pathlib.Path(os.environ["FIXTURE_ROOT"])
if "--version" in sys.argv:
    print("uv 0.13.12")
    sys.exit(0)
with (root / "calls.jsonl").open("a") as out:
    out.write(json.dumps({"args": sys.argv[1:], "env": dict(os.environ)}) + "\n")
# uv reads UV_PYTHON_PREFERENCE as --python-preference, which conflicts with --managed-python.
if "--managed-python" in sys.argv and "UV_PYTHON_PREFERENCE" in os.environ:
    print("error: the argument `--managed-python` cannot be used with `--python-preference`", file=sys.stderr)
    sys.exit(2)
if sys.argv[1] == "venv":
    import subprocess
    sys.exit(subprocess.call([sys.executable, "-m", "venv", "--without-pip", sys.argv[-1]]))
print("fixture dependency progress", file=sys.stderr, flush=True)
time.sleep(0.15)
lock = pathlib.Path("uv.lock").read_text(encoding="utf-8")
with (root / "places.jsonl").open("a") as out:
    out.write(json.dumps([
        "https://files.pythonhosted.org/packages/" in lock,
        "https://mirrors.aliyun.com/pypi/packages/" in lock,
        "https://pypi.tuna.tsinghua.edu.cn/packages/" in lock,
        os.environ.get("UV_PYTHON_INSTALL_MIRROR", ""),
    ]) + "\n")
unreachable = root / "unreachable"
if unreachable.exists() and unreachable.read_text() in lock:
    print("  × Failed to download `numpy==2.3.5`\n  operation timed out", file=sys.stderr)
    sys.exit(1)
if os.environ.get("FIXTURE_FAIL"):
    print("fixture download failed", file=sys.stderr)
    sys.exit(2)
python = pathlib.Path(os.environ["UV_PROJECT_ENVIRONMENT"]) / "bin/python"
python.parent.mkdir(parents=True, exist_ok=True)
# The interpreter of a real environment is a link: writing through it would replace the
# Python this test runs with.
python.unlink(missing_ok=True)
# Setup runs a dependency probe and, for vLLM, a separate drafter conversion.
python.write_text(
    f"#!{sys.executable}\n"
    '''
import json
from pathlib import Path
import sys

args = sys.argv[1:]
if "-c" in args:
    compile(args[args.index("-c") + 1], "<setup>", "exec")
    print("fixture environment verified")
elif args[:4] == ["-I", "-u", "-m", "acemusic.backend.pytorch.lm_reduce_drafter"]:
    Path("conversion.json").write_text(json.dumps(args[4:]))
else:
    sys.exit(f"Unexpected interpreter arguments: {args}")
'''
)
python.chmod(0o755)
"""


class WindowsCompileCacheTest(unittest.TestCase):
    def test_probe_cleans_up_on_this_filesystem(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / "vllm-cache-for-a-long-user-name"
            limited = _long_rename_fails(root)
            self.assertFalse(list(root.iterdir()))
            if sys.platform != "win32":
                self.assertFalse(limited)

    def test_only_a_length_failure_selects_the_non_aot_path(self):
        original = Path.replace
        attempts = []

        def limited(source, target):
            attempts.append(target)
            if len(str(target)) >= 260:
                error = OSError("path too long")
                error.winerror = 3
                raise error
            return original(source, target)

        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ):
            root = Path(directory) / "long-user-name" / ".cache" / "vllm"
            os.environ["VLLM_CACHE_ROOT"] = str(root)
            for name in ("VLLM_USE_AOT_COMPILE", "VLLM_DISABLE_COMPILE_CACHE", "VLLM_FORCE_AOT_LOAD"):
                os.environ.pop(name, None)
            with patch.object(sys, "platform", "win32"):
                with patch.object(Path, "replace", side_effect=PermissionError):
                    configure_vllm_cache()
                    self.assertNotIn("VLLM_USE_AOT_COMPILE", os.environ)
                with patch.object(Path, "replace", limited):
                    configure_vllm_cache()
                    self.assertEqual(os.environ["VLLM_USE_AOT_COMPILE"], "0")
                    self.assertEqual(len(attempts), 2)
                    self.assertEqual(attempts[-1].name, "short")
                    os.environ["VLLM_USE_AOT_COMPILE"] = "1"
                    configure_vllm_cache()
                    self.assertEqual(os.environ["VLLM_USE_AOT_COMPILE"], "1")
                    self.assertEqual(len(attempts), 2)
            self.assertFalse(list(root.iterdir()))

    def test_non_windows_does_not_touch_the_cache(self):
        with patch.object(sys, "platform", "linux"), patch("acemusic.host.windows_cache._long_rename_fails") as probe:
            configure_vllm_cache()
            probe.assert_not_called()


@unittest.skipUnless(os.name == "posix", "the fake interpreter uses a POSIX executable script")
class RuntimeInstallTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix="acemusic runtime 中文 ")
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.uv = self.root / "fake uv"
        self.uv.write_text(f"#!{sys.executable}\n" + FAKE_UV, encoding="utf-8")
        self.uv.chmod(0o755)
        # Linux setup probes nvidia-smi even when using the fake environment.
        gpu = self.root / "nvidia-smi"
        gpu.write_text("#!/bin/sh\necho '0, NVIDIA fixture, 24576, 24576, 580.0'\n")
        gpu.chmod(0o755)
        self.env = dict(
            os.environ,
            PATH=str(self.root) + os.pathsep + os.environ["PATH"],
            ACEMUSIC_RUNTIME_DIR=str(self.root / "runtime"),
            ACEMUSIC_UV=str(self.uv),
            FIXTURE_ROOT=str(self.root),
            XDG_CONFIG_HOME=str(self.root / "config"),
            XDG_DATA_HOME=str(self.root / "data"),
            # Nothing is asked which source answers best.
            ACEMUSIC_DOWNLOAD_SOURCE="official",
        )
        self.env.pop("UV_PYTHON_INSTALL_MIRROR", None)

        # Exercise native selection even when the test runner has its own override.
        self.env.pop("ACEMUSIC_PYTHON", None)

    def command(self, *args, **environment):
        return subprocess.Popen(
            [str(BINARY), "setup", "--json", *args],
            cwd=self.root,
            env=dict(self.env, **environment),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        )

    def complete(self, process, success=True):
        stdout, stderr = process.communicate(timeout=30)
        self.assertEqual(process.returncode == 0, success, stderr)
        return stdout, stderr

    def calls(self):
        return [json.loads(line) for line in (self.root / "calls.jsonl").read_text().splitlines()]

    def test_reuses_verified_environment_and_preserves_unrelated_files(self):
        keep = self.root / "song.flac"
        keep.write_bytes(b"existing song")
        stdout, stderr = self.complete(self.command())
        result = json.loads(stdout)
        self.assertTrue(result["ready"])
        self.assertTrue(Path(result["python"]).is_file())
        self.assertIn("fixture dependency progress", stderr)
        again, _ = self.complete(self.command())
        self.assertEqual(json.loads(again), result)
        self.assertEqual(len(self.calls()), 1)
        self.assertEqual(keep.read_bytes(), b"existing song")

    def test_the_folder_chosen_in_setup_holds_everything_uv_brings(self):
        chosen = self.root / "other drive"
        settings = self.root / "config/acemusic/settings.json"
        settings.parent.mkdir(parents=True)
        settings.write_text(json.dumps({"runtime": str(chosen)}))
        del self.env["ACEMUSIC_RUNTIME_DIR"]
        self.env.pop("UV_CACHE_DIR", None)
        stdout, _ = self.complete(self.command())
        self.assertTrue(Path(json.loads(stdout)["python"]).is_relative_to(chosen))
        (call,) = self.calls()
        for name in ("UV_CACHE_DIR", "UV_PYTHON_INSTALL_DIR"):
            self.assertTrue(Path(call["env"][name]).is_relative_to(chosen), name)
        # A folder named for this process comes before it.
        stdout, _ = self.complete(self.command(ACEMUSIC_RUNTIME_DIR=str(self.root / "runtime")))
        self.assertTrue(Path(json.loads(stdout)["python"]).is_relative_to(self.root / "runtime"))
        # The drive is not there.
        (self.root / "gone").write_text("")
        settings.write_text(json.dumps({"runtime": str(self.root / "gone/runtime")}))
        _, stderr = self.complete(self.command(), success=False)
        self.assertIn(f"ACE Music cannot write to {self.root / 'gone/runtime'}", stderr)

    def earlier_version(self, change=lambda lock: lock):
        """The environment an update finds: this version's packages under an earlier version."""
        name = "ab" * 32
        folder = self.root / "runtime" / name
        project = folder / "project"
        project.mkdir(parents=True)
        for file in ("uv.lock", "pyproject.toml"):
            text = (ROOT / file).read_text(encoding="utf-8")
            current = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]
            text = text.replace(f'name = "acemusic"\nversion = "{current}"', 'name = "acemusic"\nversion = "0.0.1"')
            (project / file).write_text(change(text) if file == "uv.lock" else text, encoding="utf-8")
        venv = folder / "venv"
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True)
        packages = next(venv.glob("lib/python*/site-packages"))
        # What setup checks, plus one package that a .pth file adds, as editable installs do.
        for package in (
            "numpy", "scipy", "soundfile", "transformers", "loguru", "yaml", "torch", "vllm", "mlx", "mlx_lm", "mlx_dspark",
            "pypinyin", "tiktoken",
        ):  # fmt: skip
            (packages / package).mkdir()
            (packages / package / "__init__.py").write_text(
                "from unittest.mock import MagicMock\n"
                "def __getattr__(name):\n"
                "    if name.startswith('__'):\n"
                "        raise AttributeError(name)\n"
                "    return MagicMock()\n"
            )
        (packages / "acemusic").mkdir()
        (packages / "acemusic/__init__.py").write_text("raise RuntimeError('the code of the earlier version')")
        (folder / "ready").write_text(name)
        return folder

    def test_an_update_uses_the_packages_that_are_installed(self):
        earlier = self.earlier_version()
        before = sorted(str(p) for p in earlier.rglob("*") if "__pycache__" not in str(p))
        stdout, stderr = self.complete(self.command())
        python = json.loads(stdout)["python"]
        self.assertIn("nothing to install", stderr)
        self.assertEqual([call["args"][0] for call in self.calls()], ["venv"])
        self.assertNotIn(earlier.name, python)
        code = "import acemusic, numpy, importlib.metadata as m; print(acemusic.__file__, numpy.__file__, m.version('acemusic'), sep='\\n')"
        found = subprocess.run([python, "-I", "-c", code], capture_output=True, text=True, check=True).stdout.split("\n")
        self.assertNotIn(earlier.name, found[0])
        self.assertIn(earlier.name, found[1])
        self.assertNotEqual(found[2], "0.0.1")
        self.assertEqual(before, sorted(str(p) for p in earlier.rglob("*") if "__pycache__" not in str(p)))
        # Ready from now on, and no longer once the packages it uses are gone.
        self.complete(self.command())
        self.assertEqual(len(self.calls()), 1)
        shutil.rmtree(earlier)
        self.complete(self.command())
        self.assertEqual(self.calls()[-1]["args"][0], "sync")

    def test_other_packages_are_installed(self):
        self.earlier_version(lambda lock: lock.replace('name = "numpy"', 'name = "numpy-other"', 1))
        self.complete(self.command())
        self.assertEqual([call["args"][0] for call in self.calls()], ["sync"])

    def test_packages_that_cannot_be_shared_are_installed(self):
        earlier = self.earlier_version()
        shutil.rmtree(next(earlier.glob("venv/lib/python*/site-packages")) / "transformers")
        stdout, stderr = self.complete(self.command())
        self.assertIn("Installing the packages again", stderr)
        self.assertEqual([call["args"][0] for call in self.calls()], ["venv", "sync"])
        self.assertTrue(json.loads(stdout)["ready"])

    def test_native_cli_ignores_unrelated_sibling_python(self):
        directory = self.root / "native bin"
        directory.mkdir()
        binary = directory / "acemusic"
        shutil.copy2(BINARY, binary)
        sibling = directory / "python"
        sibling.write_text("#!/bin/sh\nexit 1\n")
        sibling.chmod(0o755)
        # Simulate a new native release beside an unrelated Python. With no
        # weights, serve should stop at preflight after preparing the runtime.
        result = subprocess.run(
            [
                str(binary),
                "serve",
                "--port", "0",
                "--model", "flash",
                "--models", str(self.root / "models"),
                "--out", str(self.root / "songs"),
            ],
            cwd=self.root,
            env=self.env,
            capture_output=True,
            text=True,
            timeout=30,
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("fixture dependency progress", result.stderr)
        self.assertEqual(len(self.calls()), 1)
        self.assertTrue(list((self.root / "runtime").glob("*/ready")))
        self.assertEqual(sibling.read_text(), "#!/bin/sh\nexit 1\n")

    def test_model_directories_do_not_change_the_flash_installation(self):
        models = self.root / "models"
        (models / "yue2").mkdir(parents=True)
        (models / "step15").mkdir()
        (models / "yue2/model.safetensors").touch()
        settings = self.root / "config/acemusic/settings.json"
        settings.parent.mkdir(parents=True, exist_ok=True)
        settings.write_text(json.dumps({"models": str(models)}))
        for _ in range(2):
            self.complete(self.command())
        (initial,) = self.calls()
        self.assertNotIn("yue2", initial["args"])
        self.assertNotIn("step15", initial["args"])

    def test_step_default_download_plan_is_offline_and_excludes_flash(self):
        result = subprocess.run(
            [str(BINARY), "download", "--model", "ace-step-1.5", "--models", str(self.root), "--dry-run", "--json"],
            cwd=self.root,
            env=dict(self.env, HF_ENDPOINT="http://127.0.0.1:1"),
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        )
        report = json.loads(result.stdout)
        self.assertEqual((report["step_lm"], report["step_dit"]), ("4B", ["xl-sft"]))
        self.assertEqual(report["remaining_bytes"], 19_947_675_968)
        self.assertEqual(report["step_vae"], "official")
        self.assertNotIn("step15/scragvae", report["folders"])
        community = subprocess.run(
            [*result.args, "--step-vae", "scragvae"], cwd=self.root, env=self.env,
            capture_output=True, text=True, check=True, timeout=10,
        )
        report = json.loads(community.stdout)
        self.assertEqual(report["step_vae"], "scragvae")
        self.assertEqual(report["remaining_bytes"], 20_285_066_436)
        self.assertEqual(report["folders"].count("step15/scragvae"), 1)
        self.assertTrue(all(name.startswith("step15") for name in report["folders"]))
        self.assertFalse((self.root / "step15").exists())

    def test_download_preview_inherits_saved_recipe_without_changing_settings(self):
        path = self.root / "config/acemusic/settings.json"
        path.parent.mkdir(parents=True)
        models = self.root / "user models"
        original = json.dumps(
            {
                "models": str(models),
                "audio": str(self.root / "songs"),
                "launch": {
                    "model": "ace-step-1.5",
                    "step_lm": "0.6B",
                    "step_dit": "turbo",
                    "step_vae": "scragvae",
                    "mode": "off",
                    "loop_depth": 3,
                },
            }
        )
        path.write_text(original, encoding="utf-8")
        command = [str(BINARY), "download", "--dry-run", "--json"]
        env = dict(self.env, HF_ENDPOINT="http://127.0.0.1:1")
        result = subprocess.run(
            command, cwd=self.root, env=env, capture_output=True, text=True, check=True, timeout=10,
        )
        report = json.loads(result.stdout)
        self.assertEqual(Path(report["models"]), models)
        self.assertEqual(
            (report["step_lm"], report["step_dit"], report["step_vae"]),
            ("0.6B", ["turbo"], "scragvae"),
        )
        self.assertGreater(report["remaining_bytes"], 0)
        self.assertFalse(models.exists())
        self.assertEqual(path.read_text(encoding="utf-8"), original)
        override = subprocess.run(
            [*command, "--model", "yue2"], cwd=self.root, env=env, capture_output=True, text=True, check=True, timeout=10,
        )
        self.assertEqual(json.loads(override.stdout)["model"], "yue2")
        self.assertEqual(path.read_text(encoding="utf-8"), original)

    def launch_until_preflight(self, *args, **environment):
        # No weights: the native launcher must stop at preflight, before any model loads.
        process = subprocess.Popen(
            [
                str(BINARY),
                "serve",
                "--port",
                "0",
                "--out",
                str(self.root / "songs"),
                "--models",
                str(self.root / "models"),
                *args,
            ],
            cwd=self.root,
            env=dict(self.env, **environment),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        return self.complete(process, success=False)[1]

    @unittest.skipUnless(sys.platform == "darwin" and platform.machine() == "arm64", "Apple silicon")
    def test_mlx_reuse_requires_the_lm_cache_package(self):
        # The probe must find dependencies without importing or initializing Metal.
        for name in ("mlx", "mlx_dspark", "tiktoken", "pypinyin", "mlx_lm"):
            (self.root / f"{name}.py").write_text("raise AssertionError('unexpected import')", encoding="utf-8")
        env = dict(ACEMUSIC_PYTHON=sys.executable, PYTHONPATH=str(self.root))
        args = ("--model", "yue2", "--backend", "mlx")
        self.assertIn("Install YuE2", self.launch_until_preflight(*args, **env))
        # Mask even a globally installed copy in this subprocess only.
        (self.root / "sitecustomize.py").write_text('import sys\nsys.modules["mlx_lm"] = None\n', encoding="utf-8")
        self.assertIn("MLX needs", self.launch_until_preflight(*args, **env))

    @unittest.skipUnless(sys.platform == "darwin" and platform.machine() == "arm64", "Apple silicon")
    def test_native_music_shares_one_flash_environment(self):
        for model in ("ace-step-1.5", "yue2", "ace-step-1.0"):
            self.launch_until_preflight("--model", model)
        self.complete(self.command())
        (call,) = self.calls()
        self.assertEqual(call["args"][-2:], ["--extra", "mlx"])
        self.assertEqual(call["args"].count("--extra"), 1)
        self.assertNotIn("profiles", Path(call["env"]["UV_PROJECT_ENVIRONMENT"]).parts)

    def test_step10_uses_the_shared_libraries_in_its_own_environment(self):
        self.assertIn(
            "Prepare ACE-Step 1.0", self.launch_until_preflight("--backend", "pytorch", "--model", "ace-step-1.0")
        )
        (call,) = self.calls()
        self.assertEqual(call["args"][-4:], ["--extra", "step15", "--extra", "step10"])
        self.assertIn("step10", call["env"]["UV_PROJECT_ENVIRONMENT"])

    def test_standalone_step_and_yue2_share_only_the_cache(self):
        for _ in range(2):
            self.assertIn(
                "Prepare ACE-Step", self.launch_until_preflight("--backend", "pytorch", "--model", "ace-step-1.5")
            )
            self.assertIn("Install YuE2", self.launch_until_preflight("--backend", "pytorch", "--model", "yue2"))
        step, yue = self.calls()
        for call, name in ((step, "step15"), (yue, "yue2")):
            # Their language models write in vLLM, which a Mac does not have.
            extras = ["--extra", name] + ([] if sys.platform == "darwin" else ["--extra", "vllm"])
            self.assertEqual(call["args"][call["args"].index("--extra") :], extras)
            self.assertNotIn("--inexact", call["args"])
            self.assertNotIn("--no-install-project", call["args"])
        self.assertNotEqual(step["env"]["UV_PROJECT_ENVIRONMENT"], yue["env"]["UV_PROJECT_ENVIRONMENT"])
        self.assertEqual(step["env"]["UV_PYTHON_INSTALL_DIR"], yue["env"]["UV_PYTHON_INSTALL_DIR"])

    def test_failed_addon_install_preserves_flash_and_can_retry(self):
        flash, _ = self.complete(self.command())
        python = Path(json.loads(flash)["python"])
        original = python.stat().st_mtime_ns
        error = self.launch_until_preflight("--backend", "pytorch", "--model", "ace-step-1.5", FIXTURE_FAIL="yes")
        self.assertIn("fixture download failed", error)
        self.assertEqual(list((self.root / "runtime/profiles").rglob("ready")), [])
        self.assertEqual(self.complete(self.command())[0], flash)
        self.assertIn(
            "Prepare ACE-Step", self.launch_until_preflight("--backend", "pytorch", "--model", "ace-step-1.5")
        )
        self.assertEqual(python.stat().st_mtime_ns, original)
        self.assertEqual(len(self.calls()), 3)

    def test_repair_publishes_a_new_environment_only_after_success(self):
        self.launch_until_preflight("--model", "yue2")
        venv = Path(self.calls()[0]["env"]["UV_PROJECT_ENVIRONMENT"])
        python = venv / "bin/python"
        python.write_text("#!/bin/sh\nexit 1\n")
        self.launch_until_preflight("--model", "yue2", FIXTURE_FAIL="yes")
        self.assertFalse((venv.parent / "active").exists())
        for _ in range(2):
            self.assertIn("Install YuE2", self.launch_until_preflight("--model", "yue2"))
        self.assertEqual(len(self.calls()), 3)
        self.assertEqual(python.read_text(), "#!/bin/sh\nexit 1\n")
        active = (venv.parent / "active").read_text()
        self.assertEqual(venv.parent / active / "venv", Path(self.calls()[-1]["env"]["UV_PROJECT_ENVIRONMENT"]))

    def test_setup_with_existing_drafter_needs_no_hub(self):
        models = self.root / "models"
        for name in ("lm", "drafter"):
            folder = models / name
            folder.mkdir(parents=True)
            (folder / "config.json").write_text("{}")
            (folder / "model.safetensors").write_bytes(b"fixture")
        stdout, _ = self.complete(
            self.command(
                "--with-drafter",
                "--models",
                str(models),
                "--precision",
                "bf16",
                XDG_CONFIG_HOME=str(self.root / "config"),
                XDG_DATA_HOME=str(self.root / "data"),
                HF_ENDPOINT="http://127.0.0.1:1",
                MODELSCOPE_ENDPOINT="http://127.0.0.1:1",
            )
        )
        self.assertEqual(json.loads(stdout)["models"], str(models))
        saved = json.loads((self.root / "config/acemusic/settings.json").read_text())
        self.assertEqual(saved["models"], str(models))
        if sys.platform == "linux":
            conversion = json.loads((self.root / "conversion.json").read_text())
            self.assertEqual(conversion, [str(models / "drafter"), str(models / "lm")])
            self.assertEqual(saved["music_drafter_target"], str(models / "lm"))

    def test_failed_install_can_retry_and_does_not_publish_ready_marker(self):
        _, stderr = self.complete(self.command(FIXTURE_FAIL="1"), success=False)
        self.assertIn("fixture download failed", stderr)
        self.assertEqual(list((self.root / "runtime").glob("*/ready")), [])
        self.complete(self.command())
        self.assertEqual(len(self.calls()), 2)

    def test_missing_ready_marker_revalidates_without_installing_again(self):
        stdout, _ = self.complete(self.command())
        python = Path(json.loads(stdout)["python"])
        marker = python.parents[2] / "ready"
        marker.unlink()
        _, stderr = self.complete(self.command())
        self.assertIn("restored its ready marker", stderr)
        self.assertTrue(marker.is_file())
        self.assertEqual(len(self.calls()), 1)

    def test_incomplete_environment_is_repaired_instead_of_marked_ready(self):
        stdout, _ = self.complete(self.command())
        python = Path(json.loads(stdout)["python"])
        (python.parents[2] / "ready").unlink()
        python.write_text("#!/bin/sh\nexit 1\n")
        self.complete(self.command())
        self.assertEqual(len(self.calls()), 2)

    def test_two_clients_share_one_install_and_ignore_activated_environment(self):
        first = self.command(VIRTUAL_ENV="/unrelated/venv", PYTHONPATH="/unrelated/modules")
        second = self.command()
        self.complete(first)
        self.complete(second)
        calls = self.calls()
        self.assertEqual(len(calls), 1)
        self.assertNotIn("VIRTUAL_ENV", calls[0]["env"])
        self.assertNotIn("PYTHONPATH", calls[0]["env"])
        self.assertIn("--managed-python", calls[0]["args"])
        self.assertIn("--no-editable", calls[0]["args"])
        # The lock as it is: no resolution with the user's uv configuration (a mirror index).
        self.assertIn("--frozen", calls[0]["args"])
        self.assertNotIn("--locked", calls[0]["args"])
        self.assertTrue(calls[0]["env"]["UV_PROJECT_ENVIRONMENT"].startswith(str(self.root)))

    def places(self):
        return [json.loads(line) for line in (self.root / "places.jsonl").read_text().splitlines()]

    def published_lock(self):
        """What setup leaves is what was published: a later version compares it with its own."""
        lock, = (self.root / "runtime").rglob("project/uv.lock")
        self.assertEqual(lock.read_text(encoding="utf-8"), (ROOT / "uv.lock").read_text(encoding="utf-8"))

    def test_packages_come_from_a_mirror_and_from_the_next_one_when_it_fails(self):
        (self.root / "unreachable").write_text("mirrors.aliyun.com")
        _, stderr = self.complete(self.command(ACEMUSIC_DOWNLOAD_SOURCE="mirror"))
        first, second = self.places()
        self.assertEqual(first[:3], [False, True, False])
        self.assertEqual(second[:3], [False, False, True])
        python = "/https://github.com/astral-sh/python-build-standalone/releases/download"
        self.assertEqual(first[3], "https://gh-proxy.com" + python)
        self.assertEqual(second[3], "https://ghproxy.net" + python)
        self.assertIn("trying another source", stderr)
        self.published_lock()

    def test_the_official_sources_are_the_only_ones_when_chosen(self):
        (self.root / "unreachable").write_text("files.pythonhosted.org")
        self.complete(self.command(), success=False)
        self.assertEqual(self.places(), [[True, False, False, ""]])
        self.published_lock()

    def test_a_failure_of_another_kind_is_not_tried_elsewhere(self):
        self.complete(self.command(ACEMUSIC_DOWNLOAD_SOURCE="mirror", FIXTURE_FAIL="1"), success=False)
        self.assertEqual(len(self.places()), 1)
        self.published_lock()

    def test_python_preference_in_the_shell_does_not_stop_setup(self):
        # uv's documented setting; any value conflicts with --managed-python.
        stdout, _ = self.complete(self.command(UV_PYTHON_PREFERENCE="only-managed"))
        self.assertTrue(json.loads(stdout)["ready"])
        calls = self.calls()
        self.assertIn("--managed-python", calls[0]["args"])
        self.assertNotIn("UV_PYTHON_PREFERENCE", calls[0]["env"])

    def test_downloads_go_to_a_runtime_folder_that_was_chosen(self):
        # The fixture chooses the runtime folder; its downloads stay on the same drive.
        self.env.pop("UV_CACHE_DIR", None)
        stdout, _ = self.complete(self.command())
        self.assertTrue(json.loads(stdout)["ready"])
        calls = self.calls()
        self.assertEqual(
            Path(calls[0]["env"]["UV_CACHE_DIR"]),
            self.root / "runtime" / "cache",
        )

    def test_uv_cache_respects_explicit_override(self):
        custom_cache = str(self.root / "custom-uv-cache")
        stdout, _ = self.complete(self.command(UV_CACHE_DIR=custom_cache))
        self.assertTrue(json.loads(stdout)["ready"])
        calls = self.calls()
        self.assertEqual(calls[0]["env"]["UV_CACHE_DIR"], custom_cache)


if __name__ == "__main__":
    unittest.main()
