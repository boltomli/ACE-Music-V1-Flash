"""Regressions that can otherwise make a faster-looking report measure the wrong work."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from acemusic.backend.cpp.lm import AceMusicFlashLoopLM as CppLM
from acemusic.lm.stages import Cancel
from acemusic.options import SAMPLING_DEFAULTS
from acemusic.profile import device as device_module
from acemusic.profile.device import Unavailable, configuration, language_model_for, routes
from acemusic.profile.memory import MemoryProbe, Sampler
from acemusic.profile.metrics import Sample, failure, occupied
from acemusic.profile.runner import Benchmark, Cancellation, RECIPE, load_suite, matrix, skip_reason
from acemusic.profile.selection import catalog


class ProfileTest(unittest.TestCase):
    def test_nvidia_memory_probe_accepts_pytorch_uuid_and_preserves_selectors(self):
        # Some PyTorch versions omit the prefix required by nvidia-smi.
        uuid = "12345678-abcd-1234-abcd-123456789abc"
        for selector, expected in (
            (uuid, f"GPU-{uuid}"),
            (f"GPU-{uuid}", f"GPU-{uuid}"),
            (f"MIG-{uuid}", f"MIG-{uuid}"),
            ("0", "0"),
        ):
            with self.subTest(selector=selector), patch("acemusic.profile.memory.output", return_value="16259") as query:
                probe = MemoryProbe({"gpu": {"runtime": "cuda", "uuid": selector}})
                self.assertEqual(probe.gpu_mib(), 16259)
                query.assert_called_once_with(
                    ["nvidia-smi", "--id", expected, "--query-gpu=memory.used", "--format=csv,noheader,nounits"]
                )

    def test_non_cuda_memory_probe_preserves_bare_uuid(self):
        uuid = "12345678-abcd-1234-abcd-123456789abc"
        probe = MemoryProbe({"gpu": {"runtime": "musa", "uuid": uuid}})
        self.assertEqual(probe.gpu_id, uuid)

    def test_live_rate_tracks_token_deltas_and_finalizes_each_stage(self):
        with TemporaryDirectory() as temp:
            sample = Sample(Path(temp), {"seed": 1, "redo": 16, "duration": None}, "01")
            for tokens, seconds in [(0, 0.0), (60, 0.5), (100, 1.0)]:
                sample.emit("lm_progress", stage="abc", tokens=tokens, seconds=seconds)
            reading = sample.live_sample(sample.started)
            self.assertEqual(reading["live_stage"]["tok_s"], 80)
            self.assertNotIn("generation_seconds", reading)
            sample.emit("stage_end", stage="abc", tokens=100, seconds=1.0)
            sample.emit("lm_progress", stage="music", tokens=0, seconds=0.0)
            reading = sample.live_sample(sample.started)
            self.assertEqual(reading["stages"]["abc"]["tok_s"], 100)
            self.assertIsNone(reading["live_stage"]["tok_s"])

    def test_full_song_suite_preserves_original_inputs_and_model_selected_duration(self):
        cases = load_suite()["samples"]
        self.assertEqual([c["index"] for c in cases], [0, 50, 101, 161])
        self.assertEqual([c["seed"] for c in cases], [20261128 + c["index"] for c in cases])
        self.assertEqual(sum(c["kind"] == "instrumental" for c in cases), 1)
        for case in cases:
            self.assertTrue(case["caption"])
            options = dict(RECIPE, **case)
            self.assertTrue(options["abc"] and options["music"])
            self.assertNotIn("duration", options)
            self.assertNotIn("max_duration", options)

    def test_auto_routes_select_only_one_backend(self):
        args = SimpleNamespace(commands=None, backend=None)
        mac = {"unified_memory": True, "gpu": {"runtime": "metal"}}
        with patch("acemusic.profile.device.configuration") as probe:
            self.assertEqual(routes(args, mac), ["mlx"])
            probe.assert_called_once_with(args, mac, "mlx", 4)
            for runtime in ("cuda", "rocm"):
                self.assertEqual(routes(args, {"unified_memory": False, "gpu": {"runtime": runtime}}), ["pytorch"])
            probe.side_effect = Unavailable("missing weights")
            self.assertEqual(routes(args, mac), ["cpp"])
        args.backend = "cpp"
        self.assertEqual(routes(args, mac), ["cpp"])

    def test_a_fallback_to_the_cpp_audio_programs_says_why(self):
        """The C++ decoder is much slower; a run only measures it after naming what was missing."""
        args = SimpleNamespace(commands=None, backend=None)
        device = {"unified_memory": False, "gpu": {"runtime": "rocm"}}
        with patch(
            "acemusic.profile.device.configuration",
            side_effect=Unavailable("Missing models/decoder/config.json"),
        ):
            with patch.object(device_module.log, "warning") as warned:
                self.assertEqual(routes(args, device), ["cpp"])
        message = str(warned.call_args)
        self.assertIn("pytorch", message)
        self.assertIn("models/decoder/config.json", message)
        self.assertIn("slower", message)

    def test_a_catalog_with_no_route_carries_the_reason_each_backend_gave(self):
        """Without a device to select, the CLI has to say which file or package is missing."""
        args = SimpleNamespace(commands=None, backend=None, models=Path("models"), audio_python="/opt/venv/bin/python")
        device = {
            "unified_memory": False,
            "gpu": {"runtime": "rocm"},
            "arch": "x86_64",
            "audio_environment": {"packages": {"torch": "2.14.0"}, "gpu": {"runtime": "rocm"}},
            "revision": "abc123",
        }
        with (
            patch("acemusic.profile.selection.detect", return_value=device),
            patch("acemusic.profile.selection.routes", return_value=["pytorch"]),
            patch(
                "acemusic.profile.selection.configuration",
                side_effect=Unavailable("CUDA/ROCm torch is required for the PyTorch audio models"),
            ),
        ):
            options = catalog(args)
        self.assertEqual(options["devices"], [])
        self.assertEqual(set(options["unavailable"]), {"pytorch", "cpp"})
        self.assertIn("CUDA/ROCm torch", options["unavailable"]["pytorch"])
        # The interpreter and the packages it has are reported with the failure, so a
        # service that kept an older environment is visible.
        self.assertEqual(options["python"], "/opt/venv/bin/python")
        self.assertEqual(options["packages"], {"torch": "2.14.0"})
        self.assertEqual(options["revision"], "abc123")
        self.assertNotIn("probe_error", options)

    def test_a_native_route_does_not_warn_about_the_cpp_programs(self):
        args = SimpleNamespace(commands=None, backend=None)
        device = {"unified_memory": False, "gpu": {"runtime": "rocm"}}
        with patch("acemusic.profile.device.configuration"):
            with patch.object(device_module.log, "warning") as warned:
                self.assertEqual(routes(args, device), ["pytorch"])
        warned.assert_not_called()

    def test_cpp_finishes_decoding_a_forced_plan_prefix_before_sampling(self):
        # Fixed-duration songs continue from a partially written plan. The
        # real tokenizer and sampler both read replies from the same C++ process.
        class Program:
            streaming = False
            replies = iter(("token 31 41", "end stop 99"))

            def send(self, command):
                self.streaming = command.startswith("sample ")

            def line(self):
                return next(self.replies)

        program = Program()
        model = object.__new__(CppLM)
        model.program = program
        model.first, model.last = 100, 110
        model.text_limit, model.think_id = 50, 99
        model.stops = [98]
        model.sampling = SAMPLING_DEFAULTS
        state = {"stage": "plan", "prefix": [7], "ids": [23]}
        events = []

        def decode(ids):
            self.assertFalse(program.streaming, "Detokenize would consume a reply for sample")
            self.assertEqual(ids, [23])
            return "duration: 16\n"

        def emit(event, **values):
            events.append(values)

        with TemporaryDirectory() as folder, patch.object(model, "decode", side_effect=decode):
            stop = model.sample(state, seed=1, limit=8, cancel=Cancel(Path(folder) / "stop"), emit=emit)
        self.assertEqual(stop, ("stop", 99))
        self.assertEqual(state["ids"], [23, 31])
        self.assertEqual(events[0]["text"], "duration: 16\nA")

    def test_concurrent_tokens_use_the_union_of_stage_times(self):
        # The two requests overlap by 3 seconds. A resumed plan pass adds one more second.
        self.assertEqual(occupied([(6, 7), (0, 4), (1, 5)]), 6)

    def test_concurrency_and_audio_oom_have_different_scope(self):
        rows = matrix(["mlx", "cpp"])
        self.assertEqual(len(rows), 36)
        self.assertEqual([r["concurrency"] for r in rows[:6]], [1, 2, 4] * 2)
        self.assertTrue(skip_reason(rows[2], [(rows[1], "ar")]))
        self.assertFalse(skip_reason(rows[6], [(rows[1], "ar")]))  # INT8 ×1 is still viable.
        self.assertFalse(skip_reason(rows[5], [(rows[1], "ar")]))  # Whole-song uses a different schedule.
        self.assertFalse(skip_reason(rows[2], [(rows[1], "decoder")]))
        self.assertFalse(skip_reason(rows[18], [(rows[0], "lm_load")]))
        self.assertTrue(all(skip_reason(row, [(rows[6], "ar")]) for row in rows[12:18]))

    def test_only_first_int8_load_is_observed_oom(self):
        launches = []

        class Worker:
            ready = {"backend": "fixture"}

            def wait_ready(self):
                if launches[-1] == 8:
                    raise RuntimeError("CUDA out of memory")

        class Fixture:
            max_batch = 4

            def __init__(self, bits, logs, on_load=None, quiet=False):
                launches.append(bits)
                self.workers = dict.fromkeys(("lm", "dit", "decoder"), Worker())

            def run(self, warm):
                warm.status = "complete"
                warm.timeline.committed = 1

            def close(self):
                pass

        with TemporaryDirectory() as folder, Cancellation(Path(folder) / "cancel") as stop:
            bench = Benchmark(SimpleNamespace(full=True, models=Path(folder)), stop, lambda *unused: None)

            def loaded(args, device, backend, bits):
                return SimpleNamespace(bits=bits, commands=None), {}, {"format": str(bits)}

            module = "acemusic.profile.runner."
            with (
                patch(module + "detect", return_value={"gpu": {}}),
                patch(module + "routes", return_value=["mlx"]),
                patch(module + "configuration", side_effect=loaded),
                patch(module + "worker_commands", side_effect=lambda config: config.bits),
                patch(module + "MeasuredPipeline", Fixture),
                patch.object(bench, "measure_row", side_effect=lambda row, *_: row.update(status="unsupported")),
            ):
                bench.run(Path(folder))
        self.assertEqual(launches, [4, 8])
        self.assertEqual(bench.rows[6]["status"], "oom")
        self.assertEqual(bench.rows[6]["stage"], "lm_load")
        self.assertTrue(all(row["status"] == "skipped" for row in bench.rows[7:]))

    def test_peak_increase_includes_shared_startup_and_requires_two_readings(self):
        sampler = Sampler(None, None, baseline=2048, startup_peak=5120)
        sampler.peaks["device_used_mib"] = 4096
        self.assertEqual(sampler.readings()["device_peak_increase_mib"], 3072)
        sampler.peaks["device_used_mib"] = 6144
        self.assertEqual(sampler.readings()["device_peak_increase_mib"], 4096)
        sampler.baseline = None
        self.assertIsNone(sampler.readings()["device_peak_increase_mib"])
        self.assertIsNone(Sampler(None, None, baseline=2048).readings()["device_peak_increase_mib"])

    def test_device_capacity_never_invents_an_oom(self):
        self.assertEqual(failure("ar", "model worker exited: -9")["status"], "error")
        self.assertEqual(failure("ar", "model worker exited: -9", diagnostics="HIP out of memory")["status"], "oom")
        self.assertEqual(failure("dit", "", "MemoryError")["status"], "oom")

    def test_vllm_resolves_the_actual_packed_checkpoint_on_an_8_gib_gpu(self):
        device = dict(
            ar_environment={"packages": {"vllm": "test"}},
            audio_environment={"packages": {}, "gpu": {"name": "test"}},
            gpu={"runtime": "cuda", "total_mib": 8192},
        )
        with TemporaryDirectory() as folder:
            root = Path(folder)
            args = SimpleNamespace(
                models=root,
                target=None,
                dit=None,
                decoder=None,
                drafter=None,
                backend=None,
                gpu_memory_utilization=None,
                kv_cache_memory_bytes=12 * 1024**3,
            )
            for name in ("lm", "lm-int4", "dit", "decoder"):
                (root / name).mkdir()
            (root / "lm/config.json").write_text("{}")
            packed = root / "lm-int4"
            (packed / "config.json").write_text(
                json.dumps({"quantization_config": {"config_groups": {"weights": {"weights": {"num_bits": 4}}}}})
            )
            (packed / "model.safetensors").touch()
            (packed / "loop").mkdir()
            (packed / "loop/weights.safetensors").touch()
            (root / "dit/weights.safetensors").touch()
            config, env, metadata = configuration(args, device, "pytorch", 4)
            self.assertEqual(config.target, packed)
            self.assertIsNone(config.bits)
            self.assertEqual(env["ACEMUSIC_LOW_VRAM"], "1")
            self.assertLess(config.kv_cache_memory_bytes, args.kv_cache_memory_bytes)
            self.assertEqual(metadata["format"], "compressed-tensors INT4")
            with self.assertRaisesRegex(Unavailable, "INT8"):
                configuration(args, device, "pytorch", 8)

    def test_a_card_without_vllm_profiles_the_captured_graph_runtime(self):
        """No vLLM build: the released checkpoint runs in torch, so the bits are INTx, not GGUF."""
        device = dict(
            ar_environment={"packages": {"torch": "test"}},
            audio_environment={"packages": {"torch": "test"}, "gpu": {"name": "test"}},
            gpu={"runtime": "rocm", "total_mib": 16304},
        )
        with TemporaryDirectory() as folder:
            root = Path(folder)
            args = SimpleNamespace(
                models=root,
                target=None,
                dit=None,
                decoder=None,
                drafter=None,
                backend=None,
                gpu_memory_utilization=None,
                kv_cache_memory_bytes=12 * 1024**3,
            )
            for name in ("lm", "dit", "decoder", "lm/loop"):
                (root / name).mkdir(parents=True)
            for name in (
                "lm/config.json",
                "dit/config.json",
                "decoder/config.json",
                "lm/model.safetensors",
                "lm/loop/weights.safetensors",
                "dit/weights.safetensors",
            ):
                (root / name).touch()
            config, env, metadata = configuration(args, device, "pytorch", 8)
            self.assertEqual(config.lm_backend, "nanovllm")
            # The released weights are packed as the worker loads them, so --bits means INT8.
            self.assertEqual(config.target, root / "lm")
            self.assertEqual(config.bits, 8)
            self.assertEqual(metadata["format"], "INT8")
            self.assertEqual(metadata["weights"], str(root / "lm/model.safetensors"))
            self.assertIsNone(metadata["drafter"])
        self.assertEqual(language_model_for("pytorch", {"ar_environment": {"packages": {"torch": "t"}}}), "nanovllm")
        self.assertEqual(language_model_for("pytorch", {"ar_environment": {"packages": {"vllm": "t"}}}), "vllm")
        self.assertEqual(language_model_for("pytorch", {"ar_environment": {"packages": {}}}), "cpp")
        self.assertEqual(matrix(["pytorch"], {"ar_environment": {"packages": {"torch": "t"}}})[0]["precision"], "INT4")
        self.assertEqual(matrix(["pytorch"], {"ar_environment": {"packages": {}}})[0]["precision"], "Q4_K_M")

    def test_the_captured_graph_runtime_prefers_a_packed_checkpoint(self):
        """A pack-quantized checkpoint beats runtime packing of the bfloat16 release."""
        device = dict(
            ar_environment={"packages": {"torch": "test"}},
            audio_environment={"packages": {"torch": "test"}, "gpu": {"name": "test"}},
            gpu={"runtime": "rocm", "total_mib": 65520},
        )
        with TemporaryDirectory() as folder:
            root = Path(folder)
            args = SimpleNamespace(
                models=root,
                target=None,
                dit=None,
                decoder=None,
                drafter=None,
                backend=None,
                gpu_memory_utilization=None,
                kv_cache_memory_bytes=12 * 1024**3,
            )
            for name in ("lm/loop", "lm-int4/loop", "dit", "decoder"):
                (root / name).mkdir(parents=True)
            for name in (
                "lm/config.json",
                "lm/model.safetensors",
                "lm/loop/weights.safetensors",
                "lm-int4/model.safetensors",
                "lm-int4/loop/weights.safetensors",
                "dit/config.json",
                "dit/weights.safetensors",
                "decoder/config.json",
            ):
                (root / name).touch()
            (root / "lm/config.json").write_text("{}")
            (root / "lm-int4/config.json").write_text(
                json.dumps({"quantization_config": {"config_groups": {"weights": {"weights": {"num_bits": 4}}}}})
            )
            config, _, metadata = configuration(args, device, "pytorch", 4)
            self.assertEqual(config.lm_backend, "nanovllm")
            self.assertEqual(config.target, root / "lm-int4")
            # The worker refuses a --bits that repeats the width the checkpoint carries.
            self.assertIsNone(config.bits)
            self.assertEqual(metadata["format"], "compressed-tensors INT4")

            # Sixteen bits keeps the bfloat16 release and its explicit width: an unset one
            # would let the worker fall back to its four-bit default.
            config, _, metadata = configuration(args, device, "pytorch", 16)
            self.assertEqual(config.target, root / "lm")
            self.assertEqual(config.bits, 16)
            self.assertEqual(metadata["format"], "BF16")

            # Nothing is packed at eight bits here, so that width still packs at runtime.
            config, _, metadata = configuration(args, device, "pytorch", 8)
            self.assertEqual(config.target, root / "lm")
            self.assertEqual(config.bits, 8)
            self.assertEqual(metadata["format"], "INT8")
