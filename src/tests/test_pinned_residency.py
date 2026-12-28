"""Unit tests for PinnedBudget, contiguous-slab Resident transfers, and DiT condition residency."""

from collections import OrderedDict
import gc
import importlib.util
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import weakref

if not importlib.util.find_spec("torch"):
    raise unittest.SkipTest("the PyTorch environment provides torch")

import torch  # noqa: E402
from torch import nn  # noqa: E402

from acemusic.backend.pytorch.dit import AceMusicFlashDiT, DECODER_BYTES, encoders_fit_pinned  # noqa: E402
from acemusic.backend.pytorch.residency import GIB, PinnedBudget, Resident  # noqa: E402


class _MultiDtypeModule(nn.Module):
    def __init__(self):
        super().__init__()
        self.proj = nn.Linear(8, 8, bias=True).to(torch.bfloat16)
        self.other = nn.Linear(8, 8, bias=False).to(torch.bfloat16)
        # Shared / aliased weight stays one tensor on device.
        self.other.weight = self.proj.weight
        self.register_buffer("odd_bf16", torch.tensor([1.0, 2.0, 3.0], dtype=torch.bfloat16))
        self.register_buffer("scale_f32", torch.tensor([1.5, 2.5], dtype=torch.float32))
        self.register_buffer("indices_i64", torch.tensor([0, 3, 7], dtype=torch.int64))
        self.register_buffer("empty_buf", torch.empty(0, dtype=torch.float32))


class _Tower(nn.Module):
    def __init__(self, width=8, *, fail=False):
        super().__init__()
        self.proj = nn.Linear(width, width, bias=False).to(torch.bfloat16)
        self.fail = fail

    def positions(self, length, dtype):
        return torch.arange(length, dtype=dtype)

    def forward(self, tokens, positions):
        if self.fail:
            raise RuntimeError("encoder boom")
        return self.proj(tokens)


class PinnedBudgetTests(unittest.TestCase):
    def test_encoders_are_pinned_only_when_every_parked_model_fits(self):
        mib = 1024**2
        tensors = {
            "prompt_encoder.transformer.w": torch.empty(mib, dtype=torch.uint8, device="meta"),
            "prompt_encoder.embed_tokens.weight": torch.empty(100 * mib, dtype=torch.uint8, device="meta"),
            "lyrics_encoder.norm.weight": torch.empty(mib, dtype=torch.uint8, device="meta"),
            "model.transformer.w": torch.empty(3 * mib, dtype=torch.uint8, device="meta"),
        }
        everything = 5 * mib + DECODER_BYTES
        for limit, take_turns, fits in (
            (everything, True, True),
            (everything - 1, True, False),  # enough for the encoders, but not next to the DiT
            (2 * mib, False, True),  # the DiT and decoder stay on the GPU
            (2 * mib - 1, False, False),
        ):
            with (
                self.subTest(limit=limit, take_turns=take_turns),
                patch("acemusic.backend.pytorch.dit.default_budget", return_value=PinnedBudget(limit)),
            ):
                self.assertEqual(encoders_fit_pinned(tensors, take_turns=take_turns), fits)

    def test_dit_and_decoder_are_pinned_whatever_the_budget(self):
        from acemusic.backend.pytorch.worker import take_turns

        budgets = []

        def resident(module, device, *, budget=None):
            budgets.append(budget)
            return Mock()

        models = SimpleNamespace(model=Mock()), SimpleNamespace(model=Mock())
        with (
            patch.dict(os.environ, {"ACEMUSIC_PINNED_RAM_GIB": "0"}),
            patch("acemusic.backend.pytorch.residency.Resident", resident),
            patch("acemusic.backend.pytorch.worker.gpu_api"),
        ):
            take_turns(*models, torch.device("cuda"))
        self.assertEqual(len(budgets), 2)
        for budget in budgets:
            self.assertTrue(budget.try_claim(64 * GIB))

    def test_auto_budget_leaves_os_headroom_and_enforces_claims(self):
        with patch("acemusic.backend.pytorch.residency.available_host_memory_bytes", return_value=12 * GIB):
            with patch.dict(os.environ, {"ACEMUSIC_PINNED_RAM_GIB": "auto"}, clear=False):
                budget = PinnedBudget()
        # (12 - 4) * 0.6 = 4.8 GiB
        self.assertEqual(budget.limit_bytes, int(4.8 * GIB))
        self.assertTrue(budget.try_claim(2 * GIB))
        self.assertTrue(budget.try_claim(2 * GIB))
        self.assertFalse(budget.try_claim(1 * GIB))
        budget.release(2 * GIB)
        self.assertTrue(budget.try_claim(1 * GIB))
        self.assertEqual(budget.claimed_bytes, 3 * GIB)

    def test_zero_override_disables_pinning(self):
        with patch.dict(os.environ, {"ACEMUSIC_PINNED_RAM_GIB": "0"}, clear=False):
            budget = PinnedBudget()
        self.assertEqual(budget.limit_bytes, 0)
        self.assertFalse(budget.try_claim(1024))
        self.assertTrue(budget.try_claim(0))

    def test_non_finite_and_negative_budget_overrides_fall_back_to_auto(self):
        with patch("acemusic.backend.pytorch.residency.available_host_memory_bytes", return_value=12 * GIB):
            for raw in ("inf", "1e999", "-inf", "nan", "-2", "1e308"):
                with patch.dict(os.environ, {"ACEMUSIC_PINNED_RAM_GIB": raw}, clear=False):
                    budget = PinnedBudget()
                self.assertEqual(budget.limit_bytes, int(4.8 * GIB), raw)


class SlabResidentTests(unittest.TestCase):
    def test_cpu_or_unpinned_preserves_values_aliasing_and_original_storage(self):
        mod = _MultiDtypeModule()
        orig_ptrs = {
            "w": mod.proj.weight.untyped_storage().data_ptr(),
            "b": mod.proj.bias.untyped_storage().data_ptr(),
            "odd": mod.odd_bf16.untyped_storage().data_ptr(),
            "s": mod.scale_f32.untyped_storage().data_ptr(),
            "i": mod.indices_i64.untyped_storage().data_ptr(),
        }
        expected_w = mod.proj.weight.detach().clone()
        expected_b = mod.proj.bias.detach().clone()
        expected_s = mod.scale_f32.detach().clone()
        expected_i = mod.indices_i64.detach().clone()

        res = Resident(mod, torch.device("cpu"), pin=False, slab=True)
        self.assertTrue(res.on_device)
        self.assertFalse(res.pinned)
        self.assertFalse(res.slab_backed)
        self.assertEqual(len(res.slots), 7)
        res.leave()
        self.assertFalse(res.on_device)
        self.assertIs(mod.other.weight, mod.proj.weight)
        self.assertEqual(mod.proj.weight.untyped_storage().data_ptr(), orig_ptrs["w"])
        self.assertEqual(mod.proj.bias.untyped_storage().data_ptr(), orig_ptrs["b"])
        self.assertEqual(mod.odd_bf16.untyped_storage().data_ptr(), orig_ptrs["odd"])
        self.assertEqual(mod.scale_f32.untyped_storage().data_ptr(), orig_ptrs["s"])
        self.assertEqual(mod.indices_i64.untyped_storage().data_ptr(), orig_ptrs["i"])
        self.assertTrue(torch.equal(mod.proj.weight, expected_w))
        self.assertTrue(torch.equal(mod.proj.bias, expected_b))
        self.assertTrue(torch.equal(mod.scale_f32, expected_s))
        self.assertTrue(torch.equal(mod.indices_i64, expected_i))
        res.enter()
        self.assertTrue(res.on_device)
        self.assertIs(mod.other.weight, mod.proj.weight)
        self.assertTrue(torch.equal(mod.proj.weight, expected_w))

    def test_frozen_module_unpinned_preserves_host_snapshots_and_storage_cpu(self):
        mod = _MultiDtypeModule().requires_grad_(False)
        orig_ptrs = {
            "w": mod.proj.weight.untyped_storage().data_ptr(),
            "b": mod.proj.bias.untyped_storage().data_ptr(),
            "odd": mod.odd_bf16.untyped_storage().data_ptr(),
            "s": mod.scale_f32.untyped_storage().data_ptr(),
            "i": mod.indices_i64.untyped_storage().data_ptr(),
        }
        expected_w = mod.proj.weight.detach().clone()
        expected_b = mod.proj.bias.detach().clone()
        expected_s = mod.scale_f32.detach().clone()

        res = Resident(mod, torch.device("cpu"), pin=False, slab=False)
        self.assertTrue(res.on_device)
        for snap in res._host_views.values():
            self.assertEqual(snap.device.type, "cpu")
            self.assertNotIsInstance(snap, nn.Parameter)
        for _ in range(2):
            res.leave()
            self.assertFalse(res.on_device)
            self.assertIs(mod.other.weight, mod.proj.weight)
            self.assertEqual(mod.proj.weight.untyped_storage().data_ptr(), orig_ptrs["w"])
            self.assertEqual(mod.proj.bias.untyped_storage().data_ptr(), orig_ptrs["b"])
            self.assertEqual(mod.odd_bf16.untyped_storage().data_ptr(), orig_ptrs["odd"])
            self.assertEqual(mod.scale_f32.untyped_storage().data_ptr(), orig_ptrs["s"])
            self.assertEqual(mod.indices_i64.untyped_storage().data_ptr(), orig_ptrs["i"])
            self.assertTrue(torch.equal(mod.proj.weight, expected_w))
            self.assertTrue(torch.equal(mod.proj.bias, expected_b))
            self.assertTrue(torch.equal(mod.scale_f32, expected_s))
            res.enter()
            self.assertTrue(res.on_device)
        res.close()

    def test_non_strided_sparse_csr_excluded_from_slab_planning(self):
        class _SparseModule(nn.Module):
            def __init__(self):
                super().__init__()
                self.linear = nn.Linear(4, 4, bias=False).to(torch.bfloat16)
                self.register_buffer("csr", torch.eye(4, dtype=torch.float32).to_sparse_csr())

        mod = _SparseModule().requires_grad_(False)
        unique = {id(mod.linear.weight): mod.linear.weight, id(mod.csr): mod.csr}
        order = list(unique.keys())
        grouped, offsets, fallback_tids, slab_bytes = Resident._plan_slabs(unique, order)
        self.assertIn(id(mod.linear.weight), offsets)
        self.assertIn(id(mod.csr), fallback_tids)
        self.assertNotIn(id(mod.csr), offsets)
        self.assertEqual(list(grouped.keys()), [torch.bfloat16])
        self.assertGreater(slab_bytes, 0)

    def test_budget_denied_pin_error_and_shared_xpu_preserve_original_storage(self):
        for label, patch_ctx, kwargs in (
            (
                "budget_denied",
                patch("acemusic.backend.pytorch.residency._can_use_pinned_host", return_value=True),
                {"pin": True, "budget": PinnedBudget(limit_bytes=0), "slab": True},
            ),
            (
                "shared_xpu",
                patch.multiple(
                    "acemusic.backend.pytorch.residency",
                    _is_shared_memory=lambda dev: True,
                    _can_use_pinned_host=lambda dev: False,
                ),
                {"pin": True, "budget": PinnedBudget(limit_bytes=64 * 1024 * 1024), "slab": True},
            ),
        ):
            mod = _MultiDtypeModule()
            orig_w_ptr = mod.proj.weight.untyped_storage().data_ptr()
            orig_s_ptr = mod.scale_f32.untyped_storage().data_ptr()
            with patch_ctx:
                res = Resident(mod, torch.device("cpu"), **kwargs)
            self.assertFalse(res.pinned, label)
            self.assertFalse(res.slab_backed, label)
            self.assertEqual(res._host_slabs, {}, label)
            self.assertEqual(mod.proj.weight.untyped_storage().data_ptr(), orig_w_ptr, label)
            self.assertEqual(mod.scale_f32.untyped_storage().data_ptr(), orig_s_ptr, label)

    def test_partial_pin_failure_rolls_back_slabs_and_per_tensor_keeping_original_storage(self):
        # Slab mode: 1st dtype succeeds with pin_memory=True, 2nd raises RuntimeError.
        mod = _MultiDtypeModule()
        orig_w_ptr = mod.proj.weight.untyped_storage().data_ptr()
        orig_s_ptr = mod.scale_f32.untyped_storage().data_ptr()
        budget = PinnedBudget(limit_bytes=64 * 1024 * 1024)
        real_empty = torch.empty
        created_refs = []
        pin_calls = 0

        def flaky_empty(*args, **kwargs):
            nonlocal pin_calls
            if kwargs.get("pin_memory"):
                pin_calls += 1
                if pin_calls >= 2:
                    raise RuntimeError("simulated pin_memory failure")
                # Use unpinned CPU tensor in unit test so it works with or without CUDA driver overhead.
                t = real_empty(*args, **{**kwargs, "pin_memory": False})
                created_refs.append(weakref.ref(t.untyped_storage()))
                return t
            return real_empty(*args, **kwargs)

        with patch("acemusic.backend.pytorch.residency._can_use_pinned_host", return_value=True):
            with patch("acemusic.backend.pytorch.residency.torch.empty", side_effect=flaky_empty):
                res = Resident(mod, torch.device("cpu"), pin=True, budget=budget, slab=True)

        self.assertFalse(res.pinned)
        self.assertFalse(res.slab_backed)
        self.assertEqual(budget.claimed_bytes, 0)
        self.assertEqual(mod.proj.weight.untyped_storage().data_ptr(), orig_w_ptr)
        self.assertEqual(mod.scale_f32.untyped_storage().data_ptr(), orig_s_ptr)
        gc.collect()
        self.assertTrue(all(ref() is None for ref in created_refs))

        # Per-tensor mode (slab=False): 1st tensor pin_memory succeeds, 2nd raises RuntimeError.
        mod2 = _MultiDtypeModule()
        orig_w2_ptr = mod2.proj.weight.untyped_storage().data_ptr()
        pin_tensor_refs = []
        tensor_pin_calls = 0

        def flaky_pin_memory(tensor_self):
            nonlocal tensor_pin_calls
            tensor_pin_calls += 1
            if tensor_pin_calls >= 2:
                raise RuntimeError("simulated per-tensor pin failure")
            cloned = tensor_self.clone()
            pin_tensor_refs.append(weakref.ref(cloned.untyped_storage()))
            return cloned

        with patch("acemusic.backend.pytorch.residency._can_use_pinned_host", return_value=True):
            with patch.object(torch.Tensor, "pin_memory", flaky_pin_memory):
                res2 = Resident(mod2, torch.device("cpu"), pin=True, budget=budget, slab=False)

        self.assertFalse(res2.pinned)
        self.assertFalse(res2.slab_backed)
        self.assertEqual(budget.claimed_bytes, 0)
        self.assertEqual(mod2.proj.weight.untyped_storage().data_ptr(), orig_w2_ptr)
        gc.collect()
        self.assertTrue(all(ref() is None for ref in pin_tensor_refs))

    def test_indexed_cuda_device_distinction_and_stream_validation(self):
        mod = _MultiDtypeModule()
        with patch("torch.cuda.is_available", return_value=True):
            with patch("torch.cuda.current_device", return_value=0):
                res_default = Resident(mod, "cuda", pin=False, slab=False)
                self.assertEqual(res_default.device, torch.device("cuda:0"))

        # Module claiming tensors on cuda:0 is NOT resident on cuda:1.
        t0 = SimpleNamespace(
            device=torch.device("cuda:0"),
            numel=lambda: 4,
            element_size=lambda: 2,
            dtype=torch.bfloat16,
            shape=(2, 2),
            is_sparse=False,
            is_quantized=False,
            requires_grad=False,
        )

        class _FakeMod:
            def modules(self):
                return [SimpleNamespace(_parameters={"w": t0}, _buffers={})]

        fake_mod = _FakeMod()
        with patch("acemusic.backend.pytorch.residency.Resident._to_cpu_host", return_value=torch.zeros(2, 2)):
            with patch("acemusic.backend.pytorch.residency.Resident._apply_slots"):
                res_other = Resident(fake_mod, torch.device("cuda:1"), pin=False, slab=False)
        self.assertFalse(res_other.on_device)

        wrong_stream = SimpleNamespace(device=torch.device("cuda:1"))
        with patch("torch.cuda.is_available", return_value=True):
            with patch("torch.cuda.current_device", return_value=0):
                r = Resident(_MultiDtypeModule(), "cuda:0", pin=False, slab=False)
                with self.assertRaises(ValueError):
                    r.enter(stream=wrong_stream)
                with self.assertRaises(ValueError):
                    r.prefetch(wrong_stream)

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required for DMA slab test")
    def test_slab_resident_cuda_async_stream_aligned_budget_and_close_lifetime(self):
        device = torch.device("cuda:0")
        mod = _MultiDtypeModule().to(device)
        expected_w = mod.proj.weight.detach().cpu().clone()
        expected_s = mod.scale_f32.detach().cpu().clone()

        # BF16 (buffers on root visited before child submodules):
        # odd_bf16 (3) -> 0..3 (padded to 32), proj.weight (64) -> 32..96, proj.bias (8) -> 96..104 => 208 bytes;
        # F32: 2 * 4 = 8; I64: 3 * 8 = 24 => 240 bytes (vs 182 raw bytes).
        expected_aligned_bytes = 104 * 2 + 2 * 4 + 3 * 8
        budget = PinnedBudget(limit_bytes=64 * 1024 * 1024)
        res = Resident(mod, device, pin=True, budget=budget, slab=True)
        self.assertTrue(res.pinned)
        self.assertTrue(res.slab_backed)
        self.assertEqual(budget.claimed_bytes, expected_aligned_bytes)
        self.assertEqual(res.pinned_bytes, expected_aligned_bytes)

        bf16_storage_ref = weakref.ref(res._host_slabs[torch.bfloat16].untyped_storage())
        stream = torch.cuda.Stream(device=device)
        res.leave()
        self.assertEqual(mod.proj.weight.device.type, "cpu")

        # prefetch(stream) followed by ordinary enter() guarantees readiness on default stream.
        res.prefetch(stream)
        self.assertIsNotNone(res._pending_event)
        res.enter()
        self.assertEqual(mod.proj.weight.device.type, "cuda")
        self.assertIs(mod.other.weight, mod.proj.weight)
        self.assertTrue(torch.equal(mod.proj.weight.detach().cpu(), expected_w))
        self.assertTrue(torch.equal(mod.scale_f32.detach().cpu(), expected_s))

        # Leave so module params point into pinned host slabs, then close() must materialize
        # independent pageable CPU copies while freeing pinned slabs and keeping module usable.
        res.leave()
        res.close()
        gc.collect()
        self.assertEqual(budget.claimed_bytes, 0)
        self.assertIsNone(bf16_storage_ref())
        self.assertFalse(hasattr(mod, "_acemusic_resident"))
        self.assertEqual(mod.proj.weight.device.type, "cpu")
        self.assertFalse(mod.proj.weight.is_pinned())
        self.assertEqual(mod.proj.weight.shape, expected_w.shape)
        self.assertTrue(torch.equal(mod.proj.weight, expected_w))
        self.assertTrue(torch.equal(mod.scale_f32, expected_s))
        self.assertIs(mod.other.weight, mod.proj.weight)
        self.assertEqual(mod.empty_buf.shape, (0,))
        out = mod.proj(torch.ones(2, 8, dtype=torch.bfloat16))
        self.assertEqual(out.shape, (2, 8))
        self.assertTrue(torch.isfinite(out).all())
        with self.assertRaises(RuntimeError):
            res.enter()

        # GC of a parked pinned resident must release budget without corrupting module weights.
        mod_gc = _MultiDtypeModule().requires_grad_(False)
        expected_gc_w = mod_gc.proj.weight.detach().clone()
        expected_gc_s = mod_gc.scale_f32.detach().clone()
        res_gc = Resident(mod_gc, device, pin=True, budget=budget, slab=True)
        res_gc.enter()
        res_gc.leave()
        del res_gc
        gc.collect()
        self.assertEqual(budget.claimed_bytes, 0)
        self.assertEqual(mod_gc.proj.weight.shape, expected_gc_w.shape)
        self.assertTrue(torch.equal(mod_gc.proj.weight, expected_gc_w))
        self.assertTrue(torch.equal(mod_gc.scale_f32, expected_gc_s))
        self.assertIs(mod_gc.other.weight, mod_gc.proj.weight)
        out_gc = mod_gc.proj(torch.ones(2, 8, dtype=torch.bfloat16))
        self.assertEqual(out_gc.shape, (2, 8))
        self.assertTrue(torch.isfinite(out_gc).all())

        # Tiny budget triggers graceful unpinned fallback preserving original storage on CPU.
        mod_cpu = _MultiDtypeModule()
        expected_cpu = mod_cpu.proj.weight.detach().clone()
        orig_ptr = mod_cpu.proj.weight.untyped_storage().data_ptr()
        tight = PinnedBudget(limit_bytes=8)
        res2 = Resident(mod_cpu, device, pin=True, budget=tight, slab=True)
        self.assertFalse(res2.pinned)
        self.assertFalse(res2.slab_backed)
        self.assertEqual(mod_cpu.proj.weight.untyped_storage().data_ptr(), orig_ptr)
        res2.enter()
        self.assertTrue(torch.equal(mod_cpu.proj.weight.detach().cpu(), expected_cpu))
        res2.leave()
        self.assertEqual(mod_cpu.proj.weight.untyped_storage().data_ptr(), orig_ptr)

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required for multi-stream wait test")
    def test_multi_stream_wait_keeps_pending_event_until_completed_and_slab_false_prefetch(self):
        device = torch.device("cuda:0")
        mod = _MultiDtypeModule().to(device)
        budget = PinnedBudget(limit_bytes=64 * 1024 * 1024)
        res = Resident(mod, device, pin=True, budget=budget, slab=True)
        copy_stream = torch.cuda.Stream(device=device)
        consumer1 = torch.cuda.Stream(device=device)
        consumer2 = torch.cuda.Stream(device=device)
        consumer3 = torch.cuda.Stream(device=device)
        res.leave()
        res.prefetch(copy_stream)
        event = res._pending_event
        self.assertIsNotNone(event)
        self.assertEqual(res._upload_stream, copy_stream)

        bf16_gpu_slab = res._gpu_slabs[torch.bfloat16]
        recorded_streams = []
        orig_record_stream = bf16_gpu_slab.record_stream

        def spy_record_stream(s):
            recorded_streams.append(s)
            return orig_record_stream(s)

        with patch.object(bf16_gpu_slab, "record_stream", side_effect=spy_record_stream):
            with patch.object(event, "query", side_effect=[False, True]):
                res.wait(consumer1)
                self.assertIs(res._pending_event, event)
                res.wait(consumer2)
                self.assertIsNone(res._pending_event)
            # Even after _pending_event has finished, new consumer streams must still be recorded.
            res.enter(stream=consumer3)
        self.assertEqual(recorded_streams, [consumer1, consumer2, consumer3])
        res.close()

        # Implicit current-stream upload via `with torch.cuda.stream(...)` also records pending event
        # and synchronizes when a distinct stream calls enter(stream=...).
        mod_implicit = _MultiDtypeModule().requires_grad_(False)
        res_implicit = Resident(mod_implicit, device, pin=True, budget=budget, slab=True)
        with torch.cuda.stream(copy_stream):
            torch.cuda._sleep(50_000_000)
            res_implicit.enter()
        self.assertEqual(res_implicit._upload_stream, copy_stream)
        self.assertIsNotNone(res_implicit._pending_event)
        with patch.object(consumer1, "wait_event", wraps=consumer1.wait_event) as mock_wait_event:
            res_implicit.enter(stream=consumer1)
            mock_wait_event.assert_called_once()
        torch.cuda.synchronize(device)
        res_implicit.close()

        # Pageable fallback preserves non_blocking=True during enter().
        mod_pageable = _MultiDtypeModule().requires_grad_(False)
        res_pageable = Resident(mod_pageable, device, pin=False, slab=False)
        to_calls = []
        orig_to = torch.Tensor.to

        def spy_to(tensor_self, *args, **kwargs):
            to_calls.append((args, kwargs))
            return orig_to(tensor_self, *args, **kwargs)

        with patch.object(torch.Tensor, "to", spy_to):
            res_pageable.enter()
        self.assertTrue(to_calls)
        self.assertTrue(all(kw.get("non_blocking") is True for _, kw in to_calls))
        res_pageable.close()

        # slab=False honors stream and creates pending event.
        mod2 = _MultiDtypeModule().to(device)
        expected_w = mod2.proj.weight.detach().cpu().clone()
        res_per = Resident(mod2, device, pin=True, budget=budget, slab=False)
        self.assertTrue(res_per.pinned)
        self.assertFalse(res_per.slab_backed)
        res_per.leave()
        res_per.prefetch(copy_stream)
        self.assertIsNotNone(res_per._pending_event)
        res_per.enter()
        self.assertTrue(torch.equal(mod2.proj.weight.detach().cpu(), expected_w))
        res_per.close()

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required for GPU upload rollback test")
    def test_partial_gpu_upload_failure_rolls_back_and_retries(self):
        device = torch.device("cuda:0")
        mod = _MultiDtypeModule()
        expected_w = mod.proj.weight.detach().clone()
        budget = PinnedBudget(limit_bytes=64 * 1024 * 1024)
        res = Resident(mod, device, pin=True, budget=budget, slab=True)
        self.assertFalse(res.on_device)

        real_empty = torch.empty
        cuda_allocs = 0

        def fail_second_gpu_slab(*args, **kwargs):
            nonlocal cuda_allocs
            dev = kwargs.get("device")
            if dev is not None and torch.device(dev).type == "cuda":
                cuda_allocs += 1
                if cuda_allocs >= 2:
                    raise RuntimeError("simulated CUDA OOM on second slab")
            return real_empty(*args, **kwargs)

        with patch("acemusic.backend.pytorch.residency.torch.empty", side_effect=fail_second_gpu_slab):
            with self.assertRaises(RuntimeError):
                res.enter()

        self.assertFalse(res.on_device)
        self.assertEqual(res._gpu_slabs, {})
        self.assertEqual(res._gpu_views, {})
        self.assertEqual(res._fallback_device_tensors, [])
        self.assertEqual(mod.proj.weight.device.type, "cpu")

        # leave() after failed upload cleans safely, and retry enter() succeeds.
        res.leave()
        res.enter()
        self.assertTrue(res.on_device)
        self.assertEqual(mod.proj.weight.device.type, "cuda")
        self.assertTrue(torch.equal(mod.proj.weight.detach().cpu(), expected_w))
        res.close()

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required for mixed-device slab test")
    def test_mixed_device_module_parks_all_tensors_and_enters_together(self):
        device = torch.device("cuda:0")
        mod = _MultiDtypeModule()  # weights on CPU
        mod.scale_f32 = mod.scale_f32.to(device)  # straggler buffer on CUDA (like rotary inv_freq)

        res = Resident(mod, device, pin=False, slab=True)
        self.assertFalse(res.on_device)
        self.assertEqual(mod.scale_f32.device.type, "cpu")
        res.enter()
        self.assertTrue(res.on_device)
        self.assertEqual(mod.proj.weight.device.type, "cuda")
        self.assertEqual(mod.scale_f32.device.type, "cuda")
        res.leave()
        self.assertFalse(res.on_device)
        self.assertEqual(mod.proj.weight.device.type, "cpu")
        self.assertEqual(mod.scale_f32.device.type, "cpu")

    @unittest.skipUnless(torch.cuda.is_available(), "CUDA required for frozen CUDA residency test")
    def test_frozen_module_unpinned_two_cycle_upload_leave_cuda(self):
        device = torch.device("cuda:0")
        for label, res_kwargs in (
            ("unpinned", {"pin": False, "slab": False}),
            ("budget_denied_fallback", {"pin": True, "budget": PinnedBudget(limit_bytes=0), "slab": True}),
        ):
            mod = _MultiDtypeModule().requires_grad_(False)
            orig_ptrs = {
                "w": mod.proj.weight.untyped_storage().data_ptr(),
                "b": mod.proj.bias.untyped_storage().data_ptr(),
                "odd": mod.odd_bf16.untyped_storage().data_ptr(),
                "s": mod.scale_f32.untyped_storage().data_ptr(),
                "i": mod.indices_i64.untyped_storage().data_ptr(),
            }
            expected = {
                "w": mod.proj.weight.detach().clone(),
                "b": mod.proj.bias.detach().clone(),
                "odd": mod.odd_bf16.detach().clone(),
                "s": mod.scale_f32.detach().clone(),
                "i": mod.indices_i64.detach().clone(),
            }
            res = Resident(mod, device, **res_kwargs)
            self.assertFalse(res.pinned, label)
            self.assertFalse(res.on_device, label)

            for cycle in range(2):
                res.enter()
                self.assertTrue(res.on_device, (label, cycle))
                self.assertEqual(mod.proj.weight.device.type, "cuda", (label, cycle))
                self.assertTrue(torch.equal(mod.proj.weight.detach().cpu(), expected["w"]), (label, cycle))
                for snap in res._host_views.values():
                    self.assertEqual(snap.device.type, "cpu", (label, cycle))
                host_ptrs = {snap.untyped_storage().data_ptr() for snap in res._host_views.values()}
                for ptr in orig_ptrs.values():
                    self.assertIn(ptr, host_ptrs, (label, cycle))

                res.leave()
                self.assertFalse(res.on_device, (label, cycle))
                self.assertIs(mod.other.weight, mod.proj.weight, (label, cycle))
                self.assertEqual(mod.proj.weight.device.type, "cpu", (label, cycle))
                self.assertEqual(mod.proj.weight.untyped_storage().data_ptr(), orig_ptrs["w"], (label, cycle))
                self.assertEqual(mod.proj.bias.untyped_storage().data_ptr(), orig_ptrs["b"], (label, cycle))
                self.assertEqual(mod.odd_bf16.untyped_storage().data_ptr(), orig_ptrs["odd"], (label, cycle))
                self.assertEqual(mod.scale_f32.untyped_storage().data_ptr(), orig_ptrs["s"], (label, cycle))
                self.assertEqual(mod.indices_i64.untyped_storage().data_ptr(), orig_ptrs["i"], (label, cycle))
                self.assertTrue(torch.equal(mod.proj.weight, expected["w"]), (label, cycle))
                self.assertTrue(torch.equal(mod.proj.bias, expected["b"]), (label, cycle))
                self.assertTrue(torch.equal(mod.odd_bf16, expected["odd"]), (label, cycle))
                self.assertTrue(torch.equal(mod.scale_f32, expected["s"]), (label, cycle))
                self.assertTrue(torch.equal(mod.indices_i64, expected["i"]), (label, cycle))

            res.close()


class DitResidencyHookTests(unittest.TestCase):
    def _make_dit_stub(self, *, device="cpu", low_vram=True, park_encoders=False, fail_encoder=False):
        dev = torch.device(device)
        dit = object.__new__(AceMusicFlashDiT)
        dit.device = dev
        dit.shared = False
        dit.low_vram = low_vram
        dit.park_encoders = park_encoders
        dit.tokenizer = lambda text, **kw: SimpleNamespace(input_ids=torch.tensor([[1, 2]], dtype=torch.long))
        dit.text_cache = {"prompt": OrderedDict(), "lyric": OrderedDict()}
        dit.model = nn.Linear(8, 8).to(dev)
        dit.model.to = Mock(wraps=dit.model.to)
        dit.encoders = {}
        dit._residents = {}
        for name in ("prompt", "lyric"):
            emb = nn.Embedding(8, 8).to(torch.bfloat16)
            tower = _Tower(8, fail=fail_encoder and name == "prompt")
            if not park_encoders:
                tower = tower.to(dev)
            dit.encoders[name] = (emb, tower)
            if park_encoders:
                dit._residents[name] = Resident(tower, dev, pin=False, slab=False)
        dit._on_before_encode = None
        dit._on_after_encode = None
        return dit

    def test_conditions_uses_residency_callbacks_instead_of_model_to_cpu(self):
        dit = self._make_dit_stub()
        events = []
        dit._on_before_encode = lambda: (events.append("before"), True)[1]
        dit._on_after_encode = lambda token: events.append(("after", token))

        with torch.inference_mode():
            dit._conditions({"caption": "jazz", "lyrics": "la la", "duration_seconds": 30})
        dit.model.to.assert_not_called()
        self.assertEqual(events, ["before", ("after", True)])

        # Cache hit does not invoke either hook.
        events.clear()
        with torch.inference_mode():
            dit._conditions({"caption": "jazz", "lyrics": "la la", "duration_seconds": 30})
        self.assertEqual(events, [])

        # Shared device skips hooks even on cache miss.
        dit.shared = True
        with torch.inference_mode():
            dit._conditions({"caption": "blues", "lyrics": "oh", "duration_seconds": 30})
        self.assertEqual(events, [])

        # Unpaired hooks raise ValueError.
        dit.shared = False
        dit._on_after_encode = None
        with self.assertRaises(ValueError):
            dit._conditions({"caption": "folk", "lyrics": "hey", "duration_seconds": 30})

    def test_cold_cache_uses_model_resident_without_orphaned_slabs_and_parks_on_encoder_error(self):
        device = "cuda:0" if torch.cuda.is_available() else "cpu"
        budget = PinnedBudget(limit_bytes=64 * 1024 * 1024)
        dit = self._make_dit_stub(device=device, low_vram=True, park_encoders=True, fail_encoder=False)
        model_res = Resident(dit.model, device, pin=torch.cuda.is_available(), budget=budget, slab=True)
        self.assertTrue(model_res.on_device)

        observed_during_encode = []
        orig_forward = dit.encoders["prompt"][1].forward

        def spy_forward(tokens, positions):
            observed_during_encode.append((model_res.on_device, dict(model_res._gpu_slabs)))
            return orig_forward(tokens, positions)

        dit.encoders["prompt"][1].forward = spy_forward
        with torch.inference_mode():
            dit._conditions({"caption": "jazz", "lyrics": "la la", "duration_seconds": 30})

        dit.model.to.assert_not_called()
        self.assertEqual(observed_during_encode, [(False, {})])
        self.assertTrue(model_res.on_device)
        model_res.close()

        # Encoder exception parks encoder off device before restoring DiT resident.
        dit_err = self._make_dit_stub(device=device, low_vram=True, park_encoders=True, fail_encoder=True)
        err_res = Resident(dit_err.model, device, pin=torch.cuda.is_available(), budget=budget, slab=True)
        events = []
        orig_park = dit_err._park
        orig_enter = err_res.enter

        def trace_park(name, target):
            events.append(("park", name, torch.device(target).type))
            return orig_park(name, target)

        def trace_enter(*args, **kwargs):
            events.append(("dit_enter", dit_err._residents["prompt"].on_device))
            return orig_enter(*args, **kwargs)

        dit_err._park = trace_park
        err_res.enter = trace_enter

        with self.assertRaisesRegex(RuntimeError, "encoder boom"):
            with torch.inference_mode():
                dit_err._conditions({"caption": "jazz", "lyrics": "la la", "duration_seconds": 30})

        self.assertFalse(dit_err._residents["prompt"].on_device)
        self.assertEqual(dit_err._residents["prompt"]._gpu_slabs, {})
        self.assertTrue(err_res.on_device)
        self.assertEqual(
            events,
            [
                ("park", "prompt", torch.device(device).type),
                ("park", "prompt", "cpu"),
                ("dit_enter", False),
            ],
        )
        err_res.close()

    def test_prefetch_condition_and_release_pages_skip_pinned_or_slab_residents(self):
        dit = self._make_dit_stub(low_vram=True, park_encoders=True)
        pinned_res = dit._residents["prompt"]
        pinned_res.pinned = True
        pinned_res._slab_backed = True
        pageable_res = dit._residents["lyric"]

        # Both pinned and pageable residents present: only pageable slots are prefetched/touched.
        pinned_slot_tensor = pinned_res.slots[0][2]
        with patch.object(pinned_slot_tensor, "view", side_effect=AssertionError("should not touch pinned")):
            res = dit.prefetch_condition()
            self.assertTrue(res["prefetch"])
            dit._prefetching.join(timeout=2)

        # Only pinned resident present -> prefetch returns False.
        dit._residents = {"prompt": pinned_res}
        self.assertEqual(dit.prefetch_condition(), {"prefetch": False})

        # release_pages on shared=True skips pinned/slab-backed resident slots.
        dit.shared = True
        dit._residents = {"prompt": pinned_res, "lyric": pageable_res}
        with patch("acemusic.backend.pytorch.dit.release_pages") as mock_release:
            dit._park("prompt", "cpu")
            mock_release.assert_called_once_with([dit.encoders["prompt"][0].weight])
            mock_release.reset_mock()
            dit._park("lyric", "cpu")
            expected_hosts = [h for _, _, h, _ in pageable_res.slots] + [dit.encoders["lyric"][0].weight]
            mock_release.assert_called_once_with(expected_hosts)


if __name__ == "__main__":
    unittest.main()
