"""FP16 on cards without BF16: the choice of the format, and models that would leave its range."""

import importlib.util
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from acemusic.backend.fp16 import SCALE, fit, number_format


class NumberFormatTest(unittest.TestCase):
    def test_cards_before_the_rtx_30_series_get_fp16(self):
        for device, major, hip, wanted in (
            ("cuda", 7, None, "float16"),
            ("cuda:1", 8, None, "bfloat16"),
            # The numbers of AMD cards mean something else.
            ("cuda", 7, "7.0", "bfloat16"),
            ("mps", None, None, "bfloat16"),
            ("cpu", None, None, "float32"),
        ):
            torch = Mock(float32="float32", float16="float16", bfloat16="bfloat16")
            torch.device = lambda name: SimpleNamespace(type=name.split(":")[0])
            torch.cuda.get_device_properties.return_value.major = major
            torch.version.hip = hip
            with self.subTest(device=device, major=major, hip=hip), patch.dict(sys.modules, torch=torch):
                self.assertEqual(number_format(device), wanted)


@unittest.skipUnless(importlib.util.find_spec("torch"), "requires PyTorch")
class FitTest(unittest.TestCase):
    def stack(self, merged=False):
        """A small transformer that reads its hidden state through norms alone, as ACE-Step's do."""
        import torch
        from torch import nn

        class Norm(nn.Module):
            def __init__(self):
                super().__init__()
                self.eps = 1e-6

            def forward(self, x):
                wide = x.float()
                return (wide * torch.rsqrt(wide.pow(2).mean(-1, keepdim=True) + self.eps)).to(x.dtype)

        class MLP(nn.Module):
            def __init__(self):
                super().__init__()
                if merged:
                    self.gate_up_proj = nn.Linear(8, 32, bias=False)
                else:
                    self.gate_proj = nn.Linear(8, 16, bias=False)
                    self.up_proj = nn.Linear(8, 16, bias=False)
                self.down_proj = nn.Linear(16, 8, bias=False)

            def forward(self, x):
                gate, up = self.gate_up_proj(x).chunk(2, -1) if merged else (self.gate_proj(x), self.up_proj(x))
                self.inside = torch.sigmoid(gate) * up
                return self.down_proj(self.inside)

        class Layer(nn.Module):
            def __init__(self):
                super().__init__()
                self.input_layernorm, self.mlp = Norm(), MLP()
                self.self_attn = nn.Module()
                self.self_attn.o_proj = nn.Linear(8, 8)
                self.self_attn.q_norm = Norm()

            def forward(self, x):
                x = x + self.self_attn.o_proj(self.self_attn.q_norm(self.input_layernorm(x)))
                return x + self.mlp(self.input_layernorm(x))

        class Stack(nn.Module):
            def __init__(self):
                super().__init__()
                self.embed_tokens = nn.Embedding(10, 8)
                self.layers = nn.ModuleList(Layer() for _ in range(3))
                self.norm = Norm()

            def forward(self, ids):
                x = self.embed_tokens(ids)
                for layer in self.layers:
                    x = layer(x)
                self.state = x
                return self.norm(x)

        torch.manual_seed(1)
        stack = Stack()
        with torch.no_grad():
            for layer in stack.layers:
                layer.mlp.down_proj.weight.mul_(40_000)
                (layer.mlp.gate_up_proj if merged else layer.mlp.up_proj).weight.mul_(20)
        return stack

    def test_a_hidden_state_beyond_the_range_gives_the_same_result(self):
        import torch

        ids = torch.arange(10)
        for merged in (False, True):
            stack = self.stack(merged)
            with self.subTest(merged=merged), torch.no_grad():
                wanted = stack(ids)
                self.assertGreater(stack.state.abs().max(), 70_000)
                stack.half()
                self.assertFalse(torch.isfinite(stack(ids)).all() and stack.state.isfinite().all())
                fit(stack, stack.embed_tokens)
                got = stack(ids)
                self.assertTrue(stack.state.isfinite().all())
                self.assertLess((got.float() - wanted).abs().max(), 0.01)
                # Norms inside the attention do not read the hidden state.
                self.assertEqual(stack.layers[0].self_attn.q_norm.eps, 1e-6)
                self.assertEqual(stack.norm.eps, 1e-6 * SCALE**2)

    def test_other_formats_stay_as_they_are(self):
        import torch

        stack = self.stack().to(torch.bfloat16)
        before = {name: value.clone() for name, value in stack.state_dict().items()}
        fit(stack, stack.embed_tokens)
        self.assertTrue(all(torch.equal(value, before[name]) for name, value in stack.state_dict().items()))
        self.assertEqual((stack.norm.eps, len(stack.embed_tokens._forward_hooks)), (1e-6, 0))


if __name__ == "__main__":
    unittest.main()
