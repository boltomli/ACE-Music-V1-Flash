"""Verify refiner K/V reads against the native mixers."""

from importlib.util import find_spec
import unittest
from unittest.mock import patch

if find_spec("torch") is None or find_spec("transformers") is None:
    raise unittest.SkipTest("PyTorch and Transformers are optional release dependencies")

import torch
from transformers import Qwen3_5TextConfig
from transformers.models.qwen3_5 import modeling_qwen3_5 as qwen

from acemusic.backend.pytorch.dit_tower import _refiner_layer, _load_refiner_buffers


def refiner_state(width):
    """Create a nonzero, repeatable test refiner without model weights."""
    generator = torch.Generator().manual_seed(60_000)
    state = {}
    for i in range(18, 24):
        for name in ("refiner_key", "refiner_value"):
            state[f"layers.{i}.{name}"] = torch.randn(16, width, generator=generator).bfloat16()
        state[f"layers.{i}.refiner_scale"] = torch.tensor(0.125)
    return state


def native_reference(layer, hidden, positions, reverse, audio_start):
    """Tap the actual native kernel's query and compute the reference read."""
    captures = []
    normalized = layer.input_layernorm(hidden)
    if hasattr(layer, "self_attn"):
        rotate = qwen.apply_rotary_pos_emb

        def capture(*args, **kwargs):
            q, k = rotate(*args, **kwargs)
            captures.append(q.transpose(1, 2))
            return q, k

        with patch.object(qwen, "apply_rotary_pos_emb", capture):
            mixed, _ = layer.self_attn(normalized, position_embeddings=positions, attention_mask=None)
    else:
        mixer = layer.linear_attn
        owner = mixer if hasattr(mixer, "chunk_gated_delta_rule") else qwen
        kernel_name = "chunk_gated_delta_rule" if owner is mixer else "torch_chunk_gated_delta_rule"
        recurrence = getattr(owner, kernel_name)

        def capture(q, *args, **kwargs):
            captures.append(q)
            return recurrence(q, *args, **kwargs)

        with patch.object(owner, kernel_name, capture):
            mixed = mixer(normalized if reverse is None else normalized[:, reverse])
    (query,) = captures
    if reverse is not None:
        query, mixed = query[:, reverse], mixed[:, reverse]
    _, _, heads, width = query.shape
    keys = layer.refiner_key.unflatten(-1, (heads, width)).transpose(0, 1)
    values = layer.refiner_value.unflatten(-1, (heads, width)).transpose(0, 1)
    q = query[:, audio_start:].transpose(1, 2)
    # The reference rounds scores and probabilities to BF16.
    # Fused SDPA can accumulate at higher precision; bound the read itself before
    # the small layer scale could hide a wrong head layout or softmax axis.
    scores = (q @ keys.transpose(-1, -2)) * width**-0.5
    reference_read = scores.float().softmax(-1).to(values.dtype) @ values
    delta = torch.nn.functional.scaled_dot_product_attention(q, keys[None], values[None])
    relative_error = (delta.float() - reference_read.float()).norm() / reference_read.float().norm().clamp_min(1e-12)
    if relative_error > 0.01:
        raise AssertionError(f"Refiner read differs from the reference by {relative_error:.2%}")
    delta = delta.transpose(1, 2).flatten(2)
    updated = mixed.clone()
    updated[:, audio_start:] += (layer.refiner_scale * delta).to(mixed.dtype)
    residual = hidden + updated
    return residual + layer.mlp(layer.post_attention_layernorm(residual))


class RefinerTorchTest(unittest.TestCase):
    @torch.inference_mode()
    def test_native_queries_and_audio_boundary(self):
        torch.manual_seed(7)
        config = Qwen3_5TextConfig(
            hidden_size=32,
            intermediate_size=64,
            num_hidden_layers=4,
            head_dim=8,
            num_attention_heads=4,
            num_key_value_heads=2,
            linear_num_key_heads=4,
            linear_num_value_heads=4,
            linear_key_head_dim=8,
            linear_value_head_dim=8,
            layer_types=["linear_attention", "linear_attention", "linear_attention", "full_attention"],
            attn_implementation="sdpa",
        )
        hidden = torch.randn(1, 9, 32).bfloat16()
        ids = torch.arange(9)[None]
        positions = qwen.Qwen3_5TextRotaryEmbedding(config)(hidden, ids)
        state = refiner_state(32)
        for i in (0, 1, 3):
            with self.subTest(layer=i):
                layer = qwen.Qwen3_5DecoderLayer(config, i).bfloat16().eval()
                if hasattr(layer, "self_attn"):
                    layer.self_attn.is_causal = False
                else:
                    # The raw HF constructor leaves this parameter uninitialized;
                    # the release normally obtains its value from safetensors.
                    gdn = layer.linear_attn
                    gdn.A_log.zero_()
                    # Mirror the CPU Tower loader on hosts that also have GPU-only FLA kernels.
                    if hasattr(gdn, "chunk_gated_delta_rule"):
                        gdn.causal_conv1d_fn = None
                        gdn.chunk_gated_delta_rule = qwen.torch_chunk_gated_delta_rule
                        gdn.norm = qwen.Qwen3_5RMSNormGated(gdn.head_v_dim, eps=config.rms_norm_eps).bfloat16()
                for name in ("refiner_key", "refiner_value", "refiner_scale"):
                    layer.register_buffer(name, state[f"layers.18.{name}"])
                reverse = ids[0].flip(0) if i == 1 else None
                original = layer(hidden if reverse is None else hidden[:, reverse], position_embeddings=positions)
                if reverse is not None:
                    original = original[:, reverse]
                result = _refiner_layer(layer, hidden, positions, None, reverse, 4, attention="sdpa")
                reference = native_reference(layer, hidden, positions, reverse, 4)
                torch.testing.assert_close(result, reference, rtol=0, atol=0)
                torch.testing.assert_close(result[:, :4], original[:, :4], rtol=0, atol=0)
                self.assertFalse(torch.equal(result[:, 4:], original[:, 4:]))

    def test_reject_missing_partial_and_mistyped_refiner(self):
        layers = torch.nn.ModuleList(torch.nn.Identity() for _ in range(24))
        self.assertFalse(_load_refiner_buffers(layers, {}, False))
        with self.assertRaisesRegex(ValueError, "no refiner.*audio sounds wrong"):
            _load_refiner_buffers(layers, {}, True)
        state = refiner_state(2048)
        for invalid in (
            {**state, "layers.18.refiner_scale": torch.tensor(1.0).half()},
            {key: val for key, val in state.items() if "18.refiner_key" not in key},
        ):
            with self.assertRaises(ValueError):
                _load_refiner_buffers(layers, invalid, True)


if __name__ == "__main__":
    unittest.main()
