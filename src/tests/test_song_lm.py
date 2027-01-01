"""Where YuE2 and ACE-Step 1.5 write their tokens, and with how much memory, without vLLM, weights or a GPU."""

import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from acemusic.backend import song_lm
from acemusic.backend import song_checkpoint
from acemusic.backend.song_checkpoint import GIB, Checkpoint
from acemusic.backend.song_lm import SongLM
from acemusic.backend.song_worker import Sampling, SongWorker

CONFIG = dict(
    hidden_size=2048,
    intermediate_size=6144,
    num_hidden_layers=28,
    num_attention_heads=16,
    num_key_value_heads=8,
    head_dim=128,
    vocab_size=184704,
    rms_norm_eps=1e-6,
    rope_theta=1000000,
    max_position_embeddings=32768,
    architectures=["Other"],
)


def fake_torch(*, cuda=True, total=24 * GIB):
    torch = Mock()
    torch.device = lambda name: SimpleNamespace(type=str(name).split(":")[0])
    torch.cuda.is_available.return_value = cuda
    torch.cuda.get_device_properties.return_value = SimpleNamespace(total_memory=total)
    return torch


class SongLMTest(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name)
        (self.path / "config.json").write_text(json.dumps(CONFIG))
        # Only the header is read: 2 GiB of language model beside 1 GiB of something else.
        header = {
            "__metadata__": {},
            "model.norm.weight": dict(dtype="F32", shape=[GIB]),
            "model.layers.0.nar_mlp.up_proj.weight": dict(dtype="F32", shape=[GIB // 2]),
        }
        text = json.dumps(header).encode()
        (self.path / "model.safetensors").write_bytes(len(text).to_bytes(8, "little") + text)

    def checkpoint(self, **values):
        given = dict(longest=16384, shortest=8192, audio=8 * GIB, pytorch=Mock())
        return Checkpoint("yue2", self.path, **{**given, **values})

    def language(self, *, installed=True, torch=None, checkpoint=None, **options):
        self.torch = torch or fake_torch()
        modules = patch.dict(sys.modules, torch=self.torch)
        modules.start()
        self.addCleanup(modules.stop)
        with patch.object(song_lm.importlib.util, "find_spec", return_value=installed or None):
            return SongLM(checkpoint or self.checkpoint(), "cuda", logs=self.path / "logs", **options)

    def test_a_checkpoint_counts_its_own_weights_and_describes_them_to_vllm(self):
        checkpoint = self.checkpoint()
        self.assertEqual(checkpoint.size(), 2 * GIB)
        self.assertEqual(song_checkpoint.weight_bytes(self.path.glob("*.safetensors")), 3 * GIB)
        self.assertEqual(checkpoint.token(), 28 * 2 * 8 * 128 * 2)
        config = checkpoint.described()
        self.assertEqual(config["architectures"], [song_checkpoint.ARCHITECTURE])
        self.assertEqual((config["ace_model"], config["vocab_size"]), ("yue2", 184704))
        self.assertNotIn("quantization_config", config)
        self.assertEqual(checkpoint.described(8)["quantization_config"]["format"], "pack-quantized")

    def test_vllm_is_the_choice_where_it_runs(self):
        self.assertEqual(self.language().backend, "vllm")
        self.assertEqual(self.language(runtime="transformers").backend, "transformers")
        self.assertEqual(self.language(installed=False).backend, "transformers")
        self.assertEqual(self.language(torch=fake_torch(cuda=False)).backend, "transformers")
        with self.assertRaisesRegex(ValueError, "not installed"):
            self.language(installed=False, runtime="vllm")

    def test_the_width_follows_the_card(self):
        # 2 GiB of weights, 1.75 GiB of cache, 1.25 GiB of overhead and 8 GiB of audio models.
        checkpoint, sizes = self.checkpoint(), {16: 2 * GIB, 8: int(1.1 * GIB), 4: int(0.6 * GIB)}
        with patch.object(Checkpoint, "size", lambda self, bits=16: sizes[bits]):
            for gib, options, bits, leaves in (
                (16, {}, 16, False),
                (13, {}, 8, False),
                (12, {}, 8, True),
                # INT4 where the language model alone does not fit in INT8.
                (4.5, {}, 4, True),
                (16, dict(leaves=True), 16, True),
                (16, dict(bits=4), 4, False),
                (12, dict(bits=16), 16, True),
                # PyTorch has nothing but the released weights.
                (13, dict(runtime="transformers"), 16, True),
            ):
                language = self.language(torch=fake_torch(total=gib * GIB), checkpoint=checkpoint, **options)
                with self.subTest(gib=gib, options=options):
                    self.assertEqual((language.bits, language.leaves), (bits, leaves))

    def test_the_context_follows_the_free_memory(self):
        token = self.checkpoint().token()
        language = self.language(leaves=True)
        context, cache, share = language.plan(20 * GIB, 24 * GIB)
        self.assertEqual(context, 16384)
        # vLLM gets more than the context needs, for it keeps blocks for itself.
        self.assertGreater(cache, context * token)
        self.assertAlmostEqual(share, (2 * GIB + cache) / (24 * GIB))
        # Less memory gives a shorter context in whole steps, with room for what PyTorch keeps.
        free = 2 * GIB + song_lm.OVERHEAD + song_lm.LEFT_BEHIND + 10_000 * token
        context, cache, _ = language.plan(free, 24 * GIB)
        self.assertEqual(context % song_lm.STEP, 0)
        self.assertTrue(9_000 < context < 10_000, context)
        self.assertLessEqual(2 * GIB + song_lm.OVERHEAD + cache, free)
        # Then with narrower weights, unless somebody chose their width.
        with patch.object(Checkpoint, "size", lambda self, bits=16: 2 * GIB * bits // 16):
            self.assertGreaterEqual(language.plan(4 * GIB, 24 * GIB)[0], 8192)
            self.assertEqual(language.bits, 8)
            with self.assertRaisesRegex(RuntimeError, r"needs 2\.7 GiB of graphics memory; 2\.0 GiB are free"):
                language.plan(2 * GIB, 24 * GIB)
            with self.assertRaisesRegex(RuntimeError, r"needs 4\.2 GiB of graphics memory; 4\.0 GiB are free"):
                self.language(leaves=True, bits=16).plan(4 * GIB, 24 * GIB)
        # A cache and a share set by hand are used as they are.
        language = self.language(cache=9_000 * token, share=0.5)
        self.assertEqual(language.plan(20 * GIB, 24 * GIB), (8704, 9_000 * token, 0.5))

    def started(self, language, workers, sleeps=True):
        """Lets ``start`` take the next of ``workers`` for a process of its own, or raise it."""
        self.torch.cuda.mem_get_info.return_value = (20 * GIB, 24 * GIB)
        self.commands = []

        def worker(command, logfile):
            self.commands.append(command)
            taken = workers.pop(0)
            if isinstance(taken, Exception):
                # The process has started and ends with this.
                return Mock(start=Mock(side_effect=taken))
            return taken

        for change in (
            patch.object(song_lm, "SongWorker", side_effect=worker),
            patch.object(SongLM, "can_sleep", return_value=sleeps),
            patch.dict(sys.modules, torch=self.torch),
        ):
            change.start()
            self.addCleanup(change.stop)

    def worker(self, **values):
        """A process that runs, with weights that are where ``sleep`` left them."""
        worker = Mock(spec=SongWorker, running=True, asleep=False)

        def sleep(asleep):
            worker.asleep = asleep

        worker.sleep.side_effect = sleep
        worker.write.return_value = [1, 2]
        worker.configure_mock(**values)
        return worker

    def test_a_sleeping_engine_wakes_and_one_that_cannot_sleep_starts_again(self):
        language, worker = self.language(leaves=True), self.worker()
        self.started(language, [worker])
        self.assertTrue(language.away)
        self.assertTrue(language.wake())
        self.assertFalse(language.away)
        self.assertIn("--sleeps", self.commands[0])
        language.rest()
        language.rest()
        self.assertTrue(language.away)
        self.assertTrue(language.wake())
        self.assertFalse(language.away)
        self.assertEqual([call.args[0] for call in worker.sleep.call_args_list], [True, True, False])
        self.assertEqual(len(self.commands), 1)

        workers = [self.worker(), self.worker()]
        language = self.language(leaves=True)
        self.started(language, list(workers), sleeps=False)
        language.wake()
        self.assertNotIn("--sleeps", self.commands[0])
        language.rest()
        workers[0].close.assert_called_once_with()
        workers[0].sleep.assert_not_called()
        language.wake()
        self.assertIs(language.worker, workers[1])

    def test_an_engine_beside_the_audio_models_stays(self):
        language, worker = self.language(), self.worker()
        self.started(language, [worker])
        language.load()
        language.rest()
        worker.sleep.assert_not_called()
        worker.close.assert_not_called()
        self.assertNotIn("--sleeps", self.commands[0])
        self.assertIs(language.worker, worker)

    def test_an_engine_that_does_not_start_with_its_sleep_mode_starts_without_it(self):
        language, worker, second = self.language(leaves=True), self.worker(), self.worker()
        self.started(language, [RuntimeError("no sleep mode"), worker, second])
        self.assertTrue(language.wake())
        self.assertIs(language.worker, worker)
        language.rest()
        worker.close.assert_called_once_with()
        self.assertTrue(language.wake())
        self.assertIs(language.worker, second)
        # Tried once, not before every song.
        self.assertEqual(["--sleeps" in command for command in self.commands], [True, False, False])

    def test_an_engine_that_cannot_wake_up_or_sleep_is_replaced(self):
        language, first, second = self.language(leaves=True), self.worker(), self.worker()
        self.started(language, [first, second, self.worker()])
        language.wake()
        language.rest()
        first.sleep.side_effect = RuntimeError("out of memory")
        self.assertTrue(language.wake())
        first.close.assert_called_once_with()
        self.assertIs(language.worker, second)
        self.assertEqual(language.backend, "vllm")
        # The audio needs the card, so an engine that cannot leave it ends.
        second.sleep.side_effect = RuntimeError("not enough memory")
        language.rest()
        second.close.assert_called_once_with()
        self.assertTrue(language.away)
        self.assertTrue(language.wake())

    def test_pytorch_takes_over_when_vllm_does_not_start(self):
        language = self.language()
        self.started(language, [RuntimeError("no kernel for this card")])
        language.load()
        self.assertEqual(language.backend, "transformers")
        self.assertIs(language.model, language.checkpoint.pytorch.return_value)
        self.assertIsNone(language.write([1], Sampling(range(5), 10, 1)))
        # It is not tried again for every song.
        self.assertEqual(len(self.commands), 1)
        # Somebody who asked for vLLM hears that it does not run.
        language = self.language(runtime="vllm")
        self.started(language, [RuntimeError("no kernel for this card")])
        with self.assertRaisesRegex(RuntimeError, "no kernel"):
            language.load()

    def test_a_song_that_does_not_fit_into_the_context_is_left_to_pytorch(self):
        language, worker = self.language(leaves=True), self.worker()
        self.started(language, [worker])
        self.assertIsNone(language.write([1] * 200, Sampling(range(5), 16384, 1)))
        # The card is free for PyTorch, and the next song is vLLM's again.
        worker.write.assert_not_called()
        self.assertTrue(worker.asleep)
        self.assertEqual(language.backend, "vllm")
        self.assertEqual(language.write([1] * 200, Sampling(range(5), 8000, 1)), [1, 2])
        # PyTorch's copy goes too when the audio models need the card, though the worker sleeps already.
        language.rest()
        language.pytorch()
        self.assertFalse(language.away)
        language.rest()
        self.assertTrue(language.away)
        self.assertIs(language.worker, worker)

    @patch.object(Checkpoint, "size", lambda self, bits=16: 2 * GIB * bits // 16)
    def test_a_long_song_never_has_two_copies_of_the_model_on_the_card(self):
        # Both fit beside the audio, in 16 bits or only in 8: then PyTorch needs the place of the audio.
        for total, moves in ((24 * GIB, 0), (13 * GIB, 1)):
            language, first, second = self.language(torch=fake_torch(total=total)), self.worker(), self.worker()
            self.started(language, [first, second])
            self.assertEqual((language.leaves, language.bits), (False, 8 if moves else 16))
            order = Mock()
            language.make_room, first.close = order.make_room, order.close
            language.checkpoint.pytorch.side_effect = lambda order=order: order.load()
            language.load()
            long = Sampling(range(5), 16384, 1)
            self.assertIsNone(language.write([1] * 200, long))
            copy = language.pytorch()
            self.assertEqual([call[0] for call in order.mock_calls], ["close"] + ["make_room"] * moves + ["load"])
            # PyTorch writes on where the codes got stuck, without vLLM coming back beside it.
            self.assertIsNone(language.write([1] * 300, long))
            self.assertIs(language.pytorch(), copy)
            self.assertEqual(len(self.commands), 1)
            # The next song is vLLM's again, without the copy.
            language.rest()
            self.assertTrue(language.away)
            self.assertEqual(language.write([1], Sampling(range(5), 10, 1)), [1, 2])
            self.assertIs(language.worker, second)
            self.assertIsNone(language.model)

    @patch.object(Checkpoint, "size", lambda self, bits=16: 2 * GIB * bits // 16)
    def test_pytorch_waits_for_the_audio_models_to_leave_when_it_takes_over_later(self):
        language, worker = self.language(torch=fake_torch(total=13 * GIB)), self.worker()
        self.started(language, [worker, RuntimeError("the driver was replaced")])
        language.make_room = Mock()
        language.load()
        language.rest()
        self.assertFalse(language.leaves or language.away)
        # Its process ends between two songs and does not start again.
        worker.running = False
        self.assertTrue(language.away)
        language.load()
        language.make_room.assert_called_once_with()
        self.assertEqual((language.backend, language.leaves), ("transformers", True))

    def test_a_dead_engine_is_not_asked_again(self):
        for error, kept in ((RuntimeError("The language model engine stopped"), False), (InterruptedError(), True)):
            language, worker, second = self.language(), self.worker(), self.worker()
            self.started(language, [worker, second])

            def write(*args, worker=worker, error=error, kept=kept):
                worker.running = kept
                raise error

            worker.write.side_effect = write
            with self.assertRaises(type(error)):
                language.write([1], Sampling(range(5), 10, 1))
            self.assertEqual(language.worker is worker, kept)
        # One that ended between two songs is replaced before the next one.
        worker.running = False
        self.assertEqual(language.write([1], Sampling(range(5), 10, 1)), [1, 2])
        worker.close.assert_called_once_with()
        self.assertIs(language.worker, second)

    def test_a_service_that_ends_during_a_song_gives_the_reason_of_the_song(self):
        language, worker = self.language(), self.worker()

        def write(*_):
            language.close()
            worker.running = False
            raise RuntimeError("model worker exited")

        worker.write.side_effect = write
        self.started(language, [worker])
        with self.assertRaisesRegex(RuntimeError, "model worker exited"):
            language.write([1], Sampling(range(5), 10, 1))


class OwnWeightsTest(unittest.TestCase):
    def test_other_models_are_left_out_and_the_adapter_is_merged(self):
        class Qwen3ForCausalLM:
            pass

        class Weight(int):
            def to(self, device):
                return f"{self} on {device}"

        qwen3 = SimpleNamespace(Qwen3ForCausalLM=Qwen3ForCausalLM)
        with patch.dict(sys.modules, {"vllm.model_executor.models.qwen3": qwen3}):
            sys.modules.pop("acemusic.backend.song_qwen", None)
            from acemusic.backend import song_qwen
        self.addCleanup(sys.modules.pop, "acemusic.backend.song_qwen", None)
        head, norm, acoustic = "lm_head.weight", "model.norm.weight", "model.layers.3.nar_mlp.up_proj.weight"
        pair = Mock(torch_weight=lambda name, weight: (name, weight))
        # The adapter also changes the acoustic model, which PyTorch takes care of.
        weights = lambda *names: [(name, Weight(i)) for i, name in enumerate(names, 1)]  # noqa: E731
        with patch.object(song_qwen, "read", return_value={head: pair, acoustic: pair}) as read:
            merged = list(song_qwen.own_weights(weights(norm, acoustic, head), "yue2", device="card"))
            # Only what is worked on is on the card twice.
            self.assertEqual(merged, [(norm, 1), (head, (head, "3 on card"))])
            read.assert_called_once_with("yue2", "pt")
            with self.assertRaisesRegex(ValueError, "no LoRA target lm_head.weight"):
                list(song_qwen.own_weights(weights(norm), "yue2"))
        first, last = (f"model.layers.{i}.mlp.up_proj.weight" for i in (0, 9))
        with (
            patch.object(song_qwen, "read", return_value={}),
            patch.object(song_qwen, "pack", lambda weight, bits: {"weight_packed": (weight, bits)}),
        ):
            packed = list(song_qwen.own_weights(weights(head, first, last), "ace-step-1.5", 4, 6, "card"))
        self.assertEqual(
            packed,
            [
                (head, 1),
                (first.replace("weight", "weight_packed"), ("2 on card", 8)),
                (last.replace("weight", "weight_packed"), ("3 on card", 4)),
            ],
        )


if __name__ == "__main__":
    unittest.main()
