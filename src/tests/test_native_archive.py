"""Install a tiny CLI from the actual archive formats and from a local release, without models."""

import functools
import hashlib
import http.server
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest

ROOT = Path(__file__).resolve().parents[2]


class NativeArchive(unittest.TestCase):
    def test_install_and_reject_bad_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            prefix = root / "install directory"
            if os.name == "nt":
                binary = root / "acemusic.exe"
                # Windows installation runs the candidate. Build a small, standalone .NET EXE.
                (root / "fixture.cs").write_text(
                    "public class Fixture {\n"
                    "    public static int Main(string[] args) {\n"
                    '        return args.Length == 1 && args[0] == "--version" ? 0 : 1;\n'
                    "    }\n"
                    "}\n",
                    encoding="utf-8",
                )
                subprocess.run(
                    [
                        "powershell.exe",
                        "-NoProfile",
                        "-Command",
                        "Add-Type -Path fixture.cs -OutputAssembly acemusic.exe -OutputType ConsoleApplication",
                    ],
                    cwd=root,
                    check=True,
                )
                extension = "*.zip"
            else:
                binary = root / "acemusic"
                binary.write_text(
                    '#!/bin/sh\ncase "$*" in\n  --version) echo fixture ;;\n  *) exit 1 ;;\nesac\n',
                    encoding="utf-8",
                )
                binary.chmod(0o755)
                extension = "*.tar.gz"

            dist = root / "dist"
            subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "src/tools/build_native_archive.py"),
                    "--binary",
                    str(binary),
                    "--out",
                    str(dist),
                ],
                check=True,
            )
            (archive,) = dist.glob(extension)
            checksum = dist / (archive.name + ".sha256")
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            self.assertEqual(checksum.read_text().split(), [digest, archive.name])
            if os.name == "nt":
                install = [
                    "powershell.exe",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(ROOT / "src/tools/install.ps1"),
                    "-Archive",
                    str(archive),
                    "-Prefix",
                    str(prefix),
                ]
            else:
                install = ["sh", str(ROOT / "src/tools/install.sh"), "--archive", str(archive), "--prefix", str(prefix)]
            subprocess.run(install, check=True)
            installed = prefix / binary.name
            self.assertEqual(installed.read_bytes(), binary.read_bytes())

            checksum.write_text("0" * 64 + "  " + archive.name, encoding="utf-8")
            bad = subprocess.run(install, capture_output=True, text=True)
            self.assertNotEqual(bad.returncode, 0)
            self.assertIn("checksum mismatch", bad.stderr.lower())
            self.assertEqual(installed.read_bytes(), binary.read_bytes())


class OneLineInstall(unittest.TestCase):
    """Piped installers provision on first use and only replace the CLI on upgrade."""

    def test_piped_script_installs_then_sets_up_then_downloads(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            prefix = root / "install directory"
            calls = root / "calls.txt"
            # A stand-in program that records what the installer asks of it.
            if os.name == "nt":
                binary = root / "acemusic.exe"
                (root / "fixture.cs").write_text(
                    "public class Fixture {\n"
                    "    public static int Main(string[] args) {\n"
                    '        string log = System.Environment.GetEnvironmentVariable("ACEMUSIC_FIXTURE_CALLS");\n'
                    '        System.IO.File.AppendAllText(log, string.Join(" ", args) + "\\n");\n'
                    "        return 0;\n"
                    "    }\n"
                    "}\n",
                    encoding="utf-8",
                )
                subprocess.run(
                    [
                        "powershell.exe",
                        "-NoProfile",
                        "-Command",
                        "Add-Type -Path fixture.cs -OutputAssembly acemusic.exe -OutputType ConsoleApplication",
                    ],
                    cwd=root,
                    check=True,
                )
                script = "install.ps1"
            else:
                binary = root / "acemusic"
                binary.write_text('#!/bin/sh\necho "$*" >> "$ACEMUSIC_FIXTURE_CALLS"\n', encoding="utf-8")
                binary.chmod(0o755)
                script = "install.sh"

            # What a release serves: the archive, its checksum, and the install script.
            served = root / "release"
            subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "src/tools/build_native_archive.py"),
                    "--binary",
                    str(binary),
                    "--out",
                    str(served),
                ],
                check=True,
            )
            shutil.copy(ROOT / "src" / "tools" / script, served / script)
            handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(served))
            handler.log_message = lambda *args: None
            server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            address = f"http://127.0.0.1:{server.server_port}"

            environment = dict(
                os.environ,
                ACEMUSIC_RELEASE_BASE_URL=address,
                ACEMUSIC_INSTALL_DIR=str(prefix),
                ACEMUSIC_FIXTURE_CALLS=str(calls),
            )
            if os.name == "nt":
                piped = ["powershell.exe", "-NoProfile", "-Command", f"irm {address}/{script} | iex"]
            else:
                piped = ["sh", "-c", f"curl -fsSL {address}/{script} | sh"]
            result = subprocess.run(piped, env=environment, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual((prefix / binary.name).read_bytes(), binary.read_bytes())
            self.assertEqual(calls.read_text().split("\n")[:3], ["--version", "setup", "download"])
            self.assertIn("Make a song", result.stdout)

            # A release upgrade must not call setup/download on the new CLI.
            calls.unlink()
            upgraded = subprocess.run(piped, env=environment, capture_output=True, text=True)
            self.assertEqual(upgraded.returncode, 0, upgraded.stderr)
            self.assertEqual(calls.read_text().splitlines(), ["--version"])
            self.assertEqual((prefix / binary.name).read_bytes(), binary.read_bytes())
            previous = prefix / ("acemusic.previous.exe" if os.name == "nt" else "acemusic.previous")
            self.assertEqual(previous.read_bytes(), binary.read_bytes())
            self.assertIn("Existing settings and models were left unchanged", upgraded.stdout)
