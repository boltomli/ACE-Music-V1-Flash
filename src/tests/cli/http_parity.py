"""HTTP behaviour of the Rust service against the reference recorded from the original Python service.

ACEMUSIC_TEST_PYTHON=/path/to/inference/python python src/tests/cli/http_parity.py

Every test drives two services with the same model fixture (no weights or GPU) and compares each
`paired` response, after normalizing IDs, paths and times, with `golden/<Test>.<method>.json`. Those
files were recorded from the original Python service before it was removed (2026-11-29); the second
service of each test is another Rust instance so both follow the same request sequence.
"""

import hashlib
import json
import io
import wave
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[3]
PYTHON = os.environ.get("ACEMUSIC_TEST_PYTHON", sys.executable)
FIXTURE = Path(__file__).with_name("model_fixture.py")
BINARY = ROOT / "target/debug/acemusic"
GOLDEN = Path(__file__).with_name("golden")


def to_json(value):
    """Bytes (audio, pages) are kept as their SHA-256 and length: still an exact comparison."""
    if isinstance(value, bytes):
        return {"sha256": hashlib.sha256(value).hexdigest(), "bytes": len(value)}
    if isinstance(value, dict):
        return {k: to_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [to_json(v) for v in value]
    return value


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class ServicePair(unittest.TestCase):
    maxDiff = None
    warmup_gate = False

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.ports = [port(), port()]
        self.processes = []
        self.logs = []
        self.launches = []
        self.identifiers = [{}, {}]
        self.start_reference()
        commands = self.root / "commands.json"
        commands.write_text("{}")
        wrapper = self.root / "python"
        wrapper.write_text(
            f'#!{PYTHON}\nimport runpy,sys\nsys.path.insert(0,{str(ROOT)!r})\nrunpy.run_path({str(FIXTURE)!r},run_name="__main__")\n'
        )
        wrapper.chmod(0o755)
        self.addCleanup(self.close)
        for index in range(2):
            out = self.root / str(index)
            env = dict(
                os.environ,
                ACEMUSIC_PYTHON=str(wrapper),
                XDG_CONFIG_HOME=str(out / "config"),
                PYTHONPATH=str(ROOT),
            )
            if self.warmup_gate:
                env["ACEMUSIC_TEST_WARMUP_GATE"] = str(self.root / f"warmup-{index}")
            arguments = [
                "--out",
                str(out / "audio"),
                "--port",
                str(self.ports[index]),
                "--commands",
                str(commands),
                "--fixed-window",
            ]
            command = [str(BINARY), "serve"]
            log = (self.root / f"{index}.log").open("wb")
            self.logs.append(log)
            self.launches.append((command + arguments, env))
            self.processes.append(subprocess.Popen(command + arguments, env=env, stdout=log, stderr=log))
        self.wait(
            lambda: all(
                self.request(i, "/api/info")[1].get("readiness") == ("warming" if self.warmup_gate else "ready")
                for i in range(2)
            )
        )

    def stop_services(self):
        for process in self.processes:
            if process.poll() is None:
                process.send_signal(signal.SIGINT)
                process.wait(timeout=8)

    def restart_services(self):
        self.processes = [
            subprocess.Popen(command, env=env, stdout=self.logs[index], stderr=self.logs[index])
            for index, (command, env) in enumerate(self.launches)
        ]
        self.wait(lambda: all(self.request(i, "/api/info")[1].get("readiness") == "ready" for i in range(2)))

    def close(self):
        for process in self.processes:
            if process.poll() is None:
                process.send_signal(signal.SIGINT)
                try:
                    process.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
        for log in self.logs:
            log.close()

    def wait(self, predicate):
        end = time.monotonic() + 8
        while time.monotonic() < end:
            try:
                if predicate():
                    return
            except OSError:
                pass
            time.sleep(0.02)
        self.fail("\n".join((self.root / f"{i}.log").read_text() for i in range(2)))

    def request(self, index, path, data=None, headers=None):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.ports[index]}" + path,
            data=data if isinstance(data, bytes) else None if data is None else json.dumps(data).encode(),
            headers=headers or {"Content-Type": "application/json"},
        )
        try:
            response = urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=5)
        except urllib.error.HTTPError as error:
            response = error
        with response:
            payload = response.read()
            if "application/json" in response.headers.get("Content-Type", ""):
                payload = json.loads(payload)
            return response.status, payload

    def normalize(self, index, value):
        if isinstance(value, dict):
            # IDs, wall-clock timings and paths necessarily differ between isolated services.
            return {
                k: self.normalize(index, v)
                for k, v in value.items()
                if k not in ("created", "updated", "elapsed", "warmup_seconds")
            }
        if isinstance(value, (list, tuple)):
            return [self.normalize(index, v) for v in value]
        if isinstance(value, str):
            for real, logical in self.identifiers[index].items():
                value = value.replace(real, logical)
            value = value.replace(str((self.root / str(index)).resolve()), "<root>")
            value = value.replace(str(self.root / str(index)), "<root>")
        return value

    def start_reference(self):
        """Load this test's reference replies."""
        self.comparisons = 0
        golden = GOLDEN / f"{type(self).__name__}.{self._testMethodName}.json"
        self.reference = json.loads(golden.read_text())

    def paired(self, path, data=None):
        results = [self.request(i, path, data) for i in range(2)]
        reply = to_json(self.normalize(1, results[1][1]))
        reference = self.reference[self.comparisons]
        self.assertEqual(reference["path"], path)
        self.assertEqual(reference["body"], reply, path)
        self.assertEqual(reference["status"], results[1][0], path)
        self.comparisons += 1
        return results

    def same(self, first, second, label=None):
        """Compare one value from each service at the same point, against the recorded reference."""
        reply = to_json(self.normalize(1, second))
        self.assertEqual(self.reference[self.comparisons]["value"], reply, label)
        self.comparisons += 1

    def create(self, caption="test", **options):
        keys = []
        for i in range(2):
            status, job = self.request(
                i,
                "/api/sessions",
                dict(caption=caption, seed=5, duration=0.32, **options),
            )
            self.assertEqual(status, 200, job)
            keys.append(job["id"])
            self.identifiers[i][job["id"]] = "song"
        if caption != "hold":
            self.wait(
                lambda: all(self.request(i, f"/api/sessions/{keys[i]}")[1]["status"] == "complete" for i in range(2))
            )
        return keys

    def wait_for_first_pcm(self, groups):
        """Send controls at the same observable compute boundary on both services."""
        self.wait(
            lambda: all(
                any(
                    event["event"] == "first_pcm"
                    for event in self.request(index, f"/api/sessions/{key}/events")[1]["events"]
                )
                for index in range(2)
                for key in groups[index]
            )
        )


class HttpParity(ServicePair):
    def test_chained_retake_cancels_a_reserved_branch(self):
        for index in range(2):
            (self.root / str(index) / "audio/slow-cancel").touch()
        sources = self.create("hold")
        self.wait_for_first_pcm([[key] for key in sources])
        branches = [[], []]
        for index in range(2):
            source = sources[index]
            for number, seconds in enumerate((0.08, 0.0)):
                status, branch = self.request(
                    index,
                    f"/api/sessions/{source}/retake",
                    {
                        "seed": 6 + number,
                        "seconds": seconds,
                    },
                )
                self.assertEqual(status, 200, branch)
                source = branch["id"]
                branches[index].append(source)
                self.identifiers[index][source] = f"branch-{number}"
        self.wait_for_first_pcm([[keys[1]] for keys in branches])
        for index in range(2):
            self.assertEqual(
                self.request(index, f"/api/sessions/{branches[index][0]}")[1]["status"],
                "paused",
            )
        for number in range(2):
            replies = [self.request(index, f"/api/sessions/{branches[index][number]}/events") for index in range(2)]
            self.same(replies[0], replies[1])
        self.paired("/api/info")

    def test_prompt_json_text_conversions_match_original(self):
        for value in (123, True, ["a", None, False], {"second": 2, "first": "word"}):
            keys = []
            for index in range(2):
                status, prompt = self.request(
                    index,
                    "/api/prompts",
                    {
                        "action": "save",
                        "caption": value,
                        "lyrics": value,
                    },
                )
                self.assertEqual(status, 200, prompt)
                keys.append(prompt["id"])
                self.identifiers[index][prompt["id"]] = f"prompt-{len(self.identifiers[index])}"
            self.paired("/api/prompts")
            replies = [
                self.request(
                    index,
                    "/api/prompts",
                    {
                        "action": "update",
                        "id": keys[index],
                        "caption": None,
                        "lyrics": False,
                    },
                )
                for index in range(2)
            ]
            self.same(replies[0], replies[1])

    def test_original_prompt_files_are_read_and_deduplicated(self):
        prompts = {
            "prompts": [
                {"id": "m111111", "caption": "same", "lyrics": "words", "name": "new"},
                {"id": "m222222", "caption": "same", "lyrics": "words", "name": "old"},
                {"id": "m333333", "caption": "other", "lyrics": "", "name": "other"},
            ]
        }
        for index in range(2):
            (self.root / str(index) / "audio/versions/prompts.json").write_text(json.dumps(prompts))
        replies = self.paired("/api/prompts")
        self.assertEqual(len(replies[0][1]["prompts"]), 2)
        self.paired("/api/prompts", {"action": "update", "id": "m111111", "name": "edited"})

    def test_library_does_not_add_new_name_or_membership_restrictions(self):
        for index in range(2):
            _, library = self.request(index, "/api/library", {"action": "create_playlist", "name": None})
            key = library["playlists"][-1]["id"]
            self.identifiers[index][key] = "playlist"
            status, result = self.request(
                index,
                "/api/library",
                {
                    "action": "add_song",
                    "id": key,
                    "song": "not-present",
                },
            )
            self.assertEqual(status, 200, result)
        self.paired("/api/library")

    def test_title_brackets_and_empty_title_fallback(self):
        for lyrics in ("[Verse] Hello", "Unmatched [word", "word] still sung"):
            keys = self.create(lyrics=lyrics)
            replies = [self.request(index, f"/api/sessions/{keys[index]}/song", {"title": ""}) for index in range(2)]
            self.same(replies[0], replies[1])
            details = [self.request(index, f"/api/sessions/{keys[index]}") for index in range(2)]
            self.same(details[0], details[1])

    def test_cover_upload_errors_and_pcm_bounds(self):
        keys = self.create()
        for suffix in (
            "/pcm?start=-1&end=1",
            "/pcm?start=0&end=999999",
            "/pcm?start=0&end=1&mix=invalid",
        ):
            replies = [self.request(index, f"/api/sessions/{keys[index]}{suffix}") for index in range(2)]
            self.same(replies[0], replies[1])
        for media in ("image/png", "image/jpeg", "image/webp", "image/gif"):
            replies = [
                self.request(
                    index,
                    f"/api/sessions/{keys[index]}/cover",
                    b"test-image",
                    {"Content-Type": media},
                )
                for index in range(2)
            ]
            self.same(replies[0], replies[1])
            if media != "image/gif":
                self.same(
                    self.request(0, f"/api/sessions/{keys[0]}/cover"), self.request(1, f"/api/sessions/{keys[1]}/cover")
                )
        self.paired("/api/library/upload", b"")

    def test_transcription_result_events_and_second_read(self):
        keys = self.create(abc=False)
        for index in range(2):
            status, result = self.request(
                index,
                "/api/cover/setup",
                {"folder": str(self.root / str(index) / "sheetsage")},
            )
            self.assertEqual(status, 200, result)
            self.assertTrue(result["ready"])
        for _ in range(2):
            replies = [self.request(index, f"/api/sessions/{keys[index]}/score", {}) for index in range(2)]
            self.same(replies[0], replies[1])
        events = [self.request(index, f"/api/sessions/{keys[index]}/events") for index in range(2)]
        self.same(events[0], events[1])

    def test_warmup_metrics_preserve_original_fields_and_events(self):
        paths = [self.root / str(index) / "audio/versions/warmup-metrics.json" for index in range(2)]
        self.wait(lambda: all(path.exists() for path in paths))
        metrics = [json.loads(path.read_text()) for path in paths]
        for data in metrics:
            self.assertGreaterEqual(data.pop("seconds"), 0)
            for event in data["stages"]:
                event.pop("id")
        self.same(metrics[0], metrics[1])

    def test_model_reload_and_fallback_both_fail(self):
        for index in range(2):
            for bits in (4, 8):
                (self.root / str(index) / f"audio/fail-lm-{bits}").touch()
            self.assertEqual(self.request(index, "/api/model/initialize", {"weight_bits": 8})[0], 202)
        self.wait(lambda: all(self.request(index, "/api/info")[1]["readiness"] == "failed" for index in range(2)))
        self.paired("/api/info")
        self.paired("/api/sessions", {"caption": "test"})

    def test_model_reload_failure_restores_previous_precision(self):
        for index in range(2):
            (self.root / str(index) / "audio/fail-lm-8").touch()
            self.assertEqual(self.request(index, "/api/model/initialize", {"weight_bits": 8})[0], 202)
        self.wait(lambda: all(self.request(index, "/api/info")[1]["readiness"] == "ready" for index in range(2)))
        self.paired("/api/info")
        self.assertEqual(self.request(1, "/api/info")[1]["flash_precision"], "4-bit")

    def test_settings_validation_keeps_previous_directories(self):
        before = [self.request(index, "/api/settings") for index in range(2)]
        self.paired(
            "/api/settings",
            {"models": "/acemusic-missing-models", "audio": "/not-created"},
        )
        for index in range(2):
            self.assertEqual(self.request(index, "/api/settings"), before[index])

    def test_create_reserves_workers_before_returning(self):
        keys = self.create("hold")
        # No polling here: the create response itself is the reservation boundary.
        for index in range(2):
            info = self.request(index, "/api/info")[1]
            self.assertTrue(info["busy"])
            self.assertEqual(info["current"], keys[index])
            self.assertEqual(info["queued"], [])

    def test_retake_inherits_title_workspace_but_not_rating_or_cover(self):
        keys = self.create()
        branches = []
        for index in range(2):
            self.request(
                index,
                f"/api/sessions/{keys[index]}/song",
                {
                    "title": "Source title",
                    "workspace": "studio",
                    "rating": 1,
                },
            )
            self.request(
                index,
                f"/api/sessions/{keys[index]}/cover",
                b"image bytes",
                {
                    "Content-Type": "image/png",
                },
            )
            status, branch = self.request(
                index,
                f"/api/sessions/{keys[index]}/retake",
                {
                    "seconds": 0.08,
                    "seed": 9,
                },
            )
            self.assertEqual(status, 200, branch)
            branches.append(branch["id"])
            self.identifiers[index][branch["id"]] = "branch"
        self.wait(
            lambda: all(
                self.request(index, f"/api/sessions/{branches[index]}")[1]["status"] == "complete" for index in range(2)
            )
        )
        replies = [self.request(index, f"/api/sessions/{branches[index]}") for index in range(2)]
        self.same(replies[0], replies[1])
        self.assertEqual(replies[0][1]["song"]["rating"], 0)

    def test_generation_detail_history_options_and_audio(self):
        keys = self.create()
        for suffix in (
            "",
            "/events",
            "/flac",
            "/mp3",
            "/wav",
            "/pcm?start=0&end=4800&mix=preview",
            "/score",
        ):
            responses = [
                self.request(
                    i,
                    f"/api/sessions/{keys[i]}" + suffix,
                    {} if suffix == "/score" else None,
                )
                for i in range(2)
            ]
            self.same(responses[0][0], responses[1][0], suffix)
            self.same(responses[0][1], responses[1][1], suffix)
        self.paired("/api/sessions")
        self.paired("/api/info")

    def test_parameter_validation_messages_and_codes(self):
        for data in (
            {},
            {"caption": "x", "duration": 0},
            {"caption": "x", "concurrency": 5},
            {"caption": "x", "steps": 1.5},
            {"caption": "x", "cfg_scale": 30},
            {"caption": "x", "sampling": {"music": {"top_p": 2}}},
        ):
            self.paired("/api/sessions", data)

    def test_prompt_crud_and_empty_update(self):
        ids = []
        for i in range(2):
            _, value = self.request(i, "/api/prompts", dict(action="save", caption="Prompt", lyrics="Words"))
            ids.append(value["id"])
            self.identifiers[i][value["id"]] = "prompt"
        self.paired("/api/prompts")
        self.paired("/api/prompts", dict(action="save", caption="Prompt", lyrics="Words"))
        for changes in (
            {"action": "update", "caption": ""},
            {"action": "update", "caption": "Back"},
            {"action": "delete"},
        ):
            replies = [self.request(i, "/api/prompts", dict(changes, id=ids[i])) for i in range(2)]
            self.same(replies[0][1], replies[1][1])
            self.same(replies[0][0], replies[1][0])
        self.paired("/api/prompts")

    def test_successful_resume_clears_the_previous_pause(self):
        keys = self.create("hold")
        self.wait_for_first_pcm([[key] for key in keys])
        for index in range(2):
            self.request(index, f"/api/sessions/{keys[index]}/pause", {})
        self.wait(lambda: all(not self.request(index, "/api/info")[1]["busy"] for index in range(2)))
        for index in range(2):
            status, result = self.request(index, f"/api/sessions/{keys[index]}/resume", {})
            self.assertEqual(status, 200, result)
        self.wait(
            lambda: all(
                self.request(index, f"/api/sessions/{keys[index]}")[1]["status"] == "complete" for index in range(2)
            )
        )
        replies = [self.request(index, f"/api/sessions/{keys[index]}/events") for index in range(2)]
        self.same(replies[0], replies[1])

    def test_pause_resume_busy_and_terminal_control(self):
        keys = self.create("hold")
        self.wait(lambda: all(self.request(i, f"/api/sessions/{keys[i]}")[1]["status"] == "running" for i in range(2)))
        for i in range(2):
            self.request(i, f"/api/sessions/{keys[i]}/pause", {})
        self.wait(lambda: all(self.request(i, f"/api/sessions/{keys[i]}")[1]["status"] == "paused" for i in range(2)))
        other = []
        for i in range(2):
            _, value = self.request(i, "/api/sessions", dict(caption="hold", seed=6, duration=0.32))
            other.append(value["id"])
        self.wait(lambda: all(self.request(i, f"/api/sessions/{other[i]}")[1]["status"] == "running" for i in range(2)))
        replies = [self.request(i, f"/api/sessions/{keys[i]}/resume", {}) for i in range(2)]
        self.same(replies[0][0], replies[1][0])
        self.same(replies[0][1], replies[1][1])

    def test_grouping_scans_past_incompatible_queued_song(self):
        records = [[], []]
        for i in range(2):
            for label, concurrency in [("blocker", 1), ("a", 2), ("b", 1), ("c", 2)]:
                _, job = self.request(
                    i,
                    "/api/sessions",
                    dict(caption="hold", seed=5, duration=0.32, concurrency=concurrency),
                )
                records[i].append(job["id"])
                self.identifiers[i][job["id"]] = label
                if label == "blocker":
                    self.wait(lambda: self.request(i, f"/api/sessions/{job['id']}")[1]["status"] == "running")
            self.request(i, f"/api/sessions/{records[i][0]}/stop", {})
        self.wait(lambda: all(records[i][1] in self.request(i, "/api/info")[1]["running"] for i in range(2)))
        self.paired("/api/info")
        for i in range(2):
            self.assertEqual(
                self.request(i, "/api/info")[1]["running"],
                [records[i][1], records[i][3]],
            )

    def test_one_group_member_pauses_before_the_other_finishes(self):
        groups = []
        for i in range(2):
            status, job = self.request(
                i,
                "/api/sessions",
                dict(caption="hold", seed=5, duration=0.32, batch=2, concurrency=2),
            )
            self.assertEqual(status, 200, job)
            groups.append(job["batch"])
            for number, key in enumerate(job["batch"]):
                self.identifiers[i][key] = f"member-{number}"
        self.wait(
            lambda: all(
                self.request(i, f"/api/sessions/{key}")[1]["status"] == "running" for i in range(2) for key in groups[i]
            )
        )
        self.wait_for_first_pcm(groups)
        for i in range(2):
            self.request(i, f"/api/sessions/{groups[i][0]}/pause", {})
        self.wait(
            lambda: all(self.request(i, f"/api/sessions/{groups[i][0]}")[1]["status"] == "paused" for i in range(2))
        )
        for i in range(2):
            self.assertEqual(self.request(i, f"/api/sessions/{groups[i][1]}")[1]["status"], "running")
        self.paired("/api/info")
        events = [self.request(i, f"/api/sessions/{groups[i][0]}/events")[1] for i in range(2)]
        self.same(events[0], events[1])

    def test_live_retake_and_invalid_cut_preserve_source_behavior(self):
        keys = self.create("hold")
        self.wait(
            lambda: all(
                any(
                    event["event"] == "audio"
                    for event in self.request(i, f"/api/sessions/{keys[i]}/events")[1]["events"]
                )
                for i in range(2)
            )
        )
        invalid = [self.request(i, f"/api/sessions/{keys[i]}/retake", {"seed": 9, "seconds": 10}) for i in range(2)]
        self.same(invalid[0], invalid[1])
        self.assertEqual(invalid[0][0], 400)
        self.paired("/api/sessions")
        for i in range(2):
            self.assertEqual(self.request(i, f"/api/sessions/{keys[i]}")[1]["status"], "running")
        branches = []
        for i in range(2):
            status, branch = self.request(i, f"/api/sessions/{keys[i]}/retake", {"seed": 9, "seconds": 0.08})
            self.assertEqual(status, 200, branch)
            branches.append(branch["id"])
            self.identifiers[i][branch["id"]] = "branch"
        self.wait(lambda: all(self.request(i, f"/api/sessions/{keys[i]}")[1]["status"] == "paused" for i in range(2)))
        self.wait(
            lambda: all(self.request(i, f"/api/sessions/{branches[i]}")[1]["status"] == "running" for i in range(2))
        )
        for selected in (keys, branches):
            for suffix in ("/events", "/pcm?start=0&end=3840&mix=preview"):
                replies = [self.request(i, f"/api/sessions/{selected[i]}{suffix}") for i in range(2)]
                self.same(replies[0], replies[1])
        self.paired("/api/info")

    def test_stopped_group_member_waits_for_the_whole_group(self):
        groups = []
        for index in range(2):
            status, job = self.request(
                index,
                "/api/sessions",
                {
                    "caption": "hold",
                    "seed": 5,
                    "duration": 0.32,
                    "batch": 2,
                    "concurrency": 2,
                },
            )
            self.assertEqual(status, 200, job)
            groups.append(job["batch"])
            for number, key in enumerate(job["batch"]):
                self.identifiers[index][key] = f"member-{number}"

        self.wait(
            lambda: all(
                self.request(index, f"/api/sessions/{key}")[1]["status"] == "running"
                for index in range(2)
                for key in groups[index]
            )
        )
        self.wait_for_first_pcm(groups)
        for index in range(2):
            self.request(index, f"/api/sessions/{groups[index][0]}/stop", {})
        self.wait(
            lambda: all(
                self.request(index, f"/api/sessions/{groups[index][0]}")[1]["status"] == "paused" for index in range(2)
            )
        )
        self.paired("/api/info")
        for index in range(2):
            self.assertEqual(
                self.request(index, f"/api/sessions/{groups[index][1]}")[1]["status"],
                "running",
            )
            self.request(index, f"/api/sessions/{groups[index][1]}/stop", {})
        self.wait(lambda: all(not self.request(index, "/api/info")[1]["running"] for index in range(2)))
        for number in range(2):
            replies = [self.request(index, f"/api/sessions/{groups[index][number]}/events") for index in range(2)]
            self.same(replies[0], replies[1])
            self.assertEqual(replies[0][1]["status"], "stopped")

    def test_abc_prefix_retake(self):
        keys = self.create(abc=True)
        branches = []
        for i in range(2):
            status, branch = self.request(
                i,
                f"/api/sessions/{keys[i]}/retake",
                {"seed": 9, "abc_prefix": "X:1\nM:4/4\nL:1/8\nK:C\n", "music": True},
            )
            self.assertEqual(status, 200, branch)
            branches.append(branch["id"])
            self.identifiers[i][branch["id"]] = "abc-branch"
        self.wait(
            lambda: all(self.request(i, f"/api/sessions/{branches[i]}")[1]["status"] == "complete" for i in range(2))
        )
        for suffix in ("", "/events", "/score"):
            replies = [
                self.request(
                    i,
                    f"/api/sessions/{branches[i]}{suffix}",
                    {} if suffix == "/score" else None,
                )
                for i in range(2)
            ]
            self.same(replies[0], replies[1])

    def test_batch_count_and_seed_rules(self):
        for batch, seed, expected in [
            (0, 5, 1),
            ("2", 5, 2),
            (2, None, 2),
            (2, 2**80, 2),
        ]:
            outputs = []
            for i in range(2):
                status, result = self.request(
                    i,
                    "/api/sessions",
                    dict(caption="test", seed=seed, batch=batch, duration=0.16),
                )
                self.assertEqual(status, 200, result)
                ids = result["batch"]
                self.assertEqual(len(ids), expected)
                self.wait(
                    lambda: all(self.request(i, f"/api/sessions/{key}")[1]["status"] == "complete" for key in ids)
                )
                outputs.append([self.request(i, f"/api/sessions/{key}")[1]["options"] for key in ids])
            self.same(outputs[0], outputs[1])

    def test_library_workspace_playlist_and_search(self):
        keys = self.create()
        workspaces = []
        playlists = []
        for i in range(2):
            _, library = self.request(i, "/api/library", dict(action="create_workspace", name="Studio"))
            workspace = library["workspaces"][-1]["id"]
            workspaces.append(workspace)
            self.identifiers[i][workspace] = "workspace"
            self.request(
                i,
                f"/api/sessions/{keys[i]}/song",
                dict(title="海边", workspace=workspace, rating=1),
            )
            _, library = self.request(i, "/api/library", dict(action="create_playlist", name="Favorites"))
            playlist = library["playlists"][-1]["id"]
            playlists.append(playlist)
            self.identifiers[i][playlist] = "playlist"
            self.request(i, "/api/library", dict(action="add_song", id=playlist, song=keys[i]))
        self.paired("/api/library")
        self.paired("/api/sessions?q=%E6%B5%B7")
        for i in range(2):
            self.request(i, "/api/library", dict(action="delete_workspace", id=workspaces[i]))
        self.paired("/api/library")
        self.paired("/api/sessions")

    def test_upload_default_name_encoded_workspace_and_event_contract(self):
        content = io.BytesIO()
        with wave.open(content, "wb") as wav:
            wav.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
            wav.writeframes(b"\0\0" * 4800)
        results = []
        keys = []
        for i in range(2):
            status, job = self.request(
                i,
                "/api/library/upload",
                content.getvalue(),
                {"Content-Type": "audio/wav", "X-Workspace": "studio%20one"},
            )
            self.assertEqual(status, 200, job)
            self.identifiers[i][job["id"]] = "upload"
            keys.append(job["id"])
            results.append(job)
        self.same(results[0], results[1])
        events = [self.request(i, f"/api/sessions/{keys[i]}/events")[1] for i in range(2)]
        self.same(events[0], events[1])

    def test_queued_control_preserves_existing_python_semantics(self):
        queues = []
        blockers = []
        for i in range(2):
            _, blocker = self.request(i, "/api/sessions", dict(caption="hold", seed=5, duration=0.32))
            blockers.append(blocker["id"])
            self.wait(lambda: self.request(i, f"/api/sessions/{blocker['id']}")[1]["status"] == "running")
            _, queued = self.request(i, "/api/sessions", dict(caption="test", seed=5, duration=0.32))
            queues.append(queued["id"])
            self.identifiers[i][queued["id"]] = "queued"
        for action in ("pause", "stop"):
            replies = [self.request(i, f"/api/sessions/{queues[i]}/{action}", {}) for i in range(2)]
            self.same(replies[0][1], replies[1][1])
            self.same(replies[0][0], replies[1][0])
        for i in range(2):
            self.request(i, f"/api/sessions/{blockers[i]}/stop", {})
        self.wait(
            lambda: all(self.request(i, f"/api/sessions/{queues[i]}")[1]["status"] == "complete" for i in range(2))
        )

    def test_model_initialize_validation_and_async_acceptance(self):
        for bits in (None, 3, True, "4"):
            self.paired("/api/model/initialize", {"weight_bits": bits})
        replies = [self.request(i, "/api/model/initialize", {"weight_bits": 8}) for i in range(2)]
        for status, value in replies:
            self.assertEqual(status, 202)
            self.assertEqual(value["readiness"], "warming")
        self.wait(lambda: all(self.request(i, "/api/info")[1]["readiness"] == "ready" for i in range(2)))
        self.paired("/api/info")
        self.assertEqual(self.request(1, "/api/info")[1]["flash_precision"], "8-bit")

    def test_settings_restart_response_and_directory_persistence(self):
        replies = []
        for i in range(2):
            models = self.root / str(i) / "models"
            for name in ("lm", "dit", "decoder"):
                (models / name).mkdir(parents=True)
            replies.append(
                self.request(
                    i,
                    "/api/settings",
                    {
                        "models": str(models),
                        "audio": str(self.root / str(i) / "new-audio"),
                    },
                )
            )
        self.same(replies[0], replies[1])
        self.assertEqual(replies[0], (202, {"restarting": True}))
        self.wait(
            lambda: all(
                self.request(i, "/api/settings")[1]["audio"] == str((self.root / str(i) / "new-audio").resolve())
                for i in range(2)
            )
        )
        self.wait(lambda: all(self.request(i, "/api/info")[1]["readiness"] == "ready" for i in range(2)))
        self.paired("/api/settings")

    def test_request_size_error_matches_python(self):
        results = [self.request(i, "/api/sessions", b"x" * 64001) for i in range(2)]
        self.same(results[0], results[1])
        self.assertEqual(results[0], (400, {"error": "request too large"}))

    def test_metrics_and_missing_song_error_contract(self):
        keys = self.create()
        for body in (
            {"kind": "audio_playable", "seconds": 0.1},
            {"kind": "unknown", "seconds": 0.1},
        ):
            results = [self.request(i, f"/api/sessions/{keys[i]}/metrics", body) for i in range(2)]
            self.same(results[0], results[1])
        self.paired("/api/sessions/" + "f" * 32)
        self.paired("/api/sessions/" + "f" * 32 + "/pause", {})


class RestartParity(ServicePair):
    def test_existing_library_preserves_files_and_original_restore_errors(self):
        self.stop_services()
        # Write original-format sessions with the actual original Session class.
        script = """
import json, sys
from pathlib import Path
from acemusic.session import Session
from acemusic.options import validate_options
for root in map(Path, sys.argv[1:]):
    for index in range(40):
        key = f"{index + 1:032x}"
        session = Session(root, validate_options({"caption": f"Legacy {index}", "seed": index}), key)
        session.status = ["running", "paused", "queued", "complete"][index % 4]
        if index != 2:
            session.emit("status", status=session.status, samples=0)
        session.save()
        if index == 1:
            session.pcm.write_bytes(b"bad PCM tail")
        if index == 3:
            (session.directory / "song.json").write_text(json.dumps({"title":"", "rating": 1, "unknown":"preserve"}))
"""
        roots = [self.root / str(i) / "audio/versions" for i in range(2)]
        subprocess.run([PYTHON, "-c", script, *map(str, roots)], check=True)
        before = {str(path.relative_to(roots[1])): path.read_bytes() for path in roots[1].glob("*/*") if path.is_file()}
        self.restart_services()
        self.paired("/api/info")
        for offset in (0, 20, 40):
            self.paired(f"/api/sessions?offset={offset}")
        for index in range(4):
            key = f"{index + 1:032x}"
            replies = self.paired(f"/api/sessions/{key}")
            self.assertEqual(replies[0][0], [200, 400, 404, 200][index])
        self.paired("/api/sessions?sort=oldest")
        for relative, content in before.items():
            self.assertEqual((roots[1] / relative).read_bytes(), content, relative)
        self.assertEqual(len(list(roots[1].glob("*/session.json"))), 40)
        self.assertFalse(self.request(1, "/api/info")[1]["queued"])

    def test_completed_and_paused_sessions_survive_restart(self):
        completed = self.create(caption="completed")
        self.wait(
            lambda: all(self.request(i, f"/api/sessions/{completed[i]}")[1]["status"] == "complete" for i in range(2))
        )
        paused = self.create(caption="hold")
        self.wait_for_first_pcm([[key] for key in paused])
        for i in range(2):
            self.request(i, f"/api/sessions/{paused[i]}/pause", {})
        self.wait(lambda: all(self.request(i, f"/api/sessions/{paused[i]}")[1]["status"] == "paused" for i in range(2)))
        self.stop_services()
        self.restart_services()
        for keys in (completed, paused):
            results = [self.request(i, f"/api/sessions/{keys[i]}") for i in range(2)]
            self.same(results[0], results[1])
        self.paired("/api/info")
        self.paired("/api/sessions")


class ColdStartParity(ServicePair):
    warmup_gate = True

    def test_cold_info_and_incomplete_warmup_are_not_ready(self):
        self.paired("/api/info")
        replies = self.paired("/api/sessions", {"caption": "test"})
        self.assertEqual(replies[0], (503, {"error": "The models are warming up"}))
        for index in range(2):
            (self.root / f"warmup-{index}").write_text("missing-windows")
        self.wait(lambda: all(self.request(index, "/api/info")[1]["readiness"] == "failed" for index in range(2)))
        self.paired("/api/info")
        replies = self.paired("/api/sessions", {"caption": "test"})
        self.assertEqual(
            replies[0],
            (
                503,
                {"error": "Model warmup failed: warmup complete, expected [(0, 768), (512, 1280)], got []"},
            ),
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
