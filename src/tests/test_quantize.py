"""Integer weights for vLLM: which ones are packed, how large they are and what they mean."""

import importlib.util
import unittest
from unittest.mock import patch

from acemusic.backend.quantize import configuration, packed_size, width


class WidthTest(unittest.TestCase):
    def test_projections_are_packed_and_the_careful_layers_keep_eight_bits(self):
        name = "model.layers.{}.self_attn.q_proj.weight"
        self.assertEqual([width(name.format(i), 4, 6) for i in (0, 5, 6, 35)], [8, 8, 4, 4])
        self.assertEqual([width(name.format(0), bits, 6) for bits in (8, 16)], [8, 16])
        for other in ("lm_head.weight", "model.embed_tokens.weight", "model.layers.0.self_attn.q_norm.weight"):
            self.assertEqual(width(other, 4), 16)

    def test_the_size_counts_the_scales(self):
        self.assertEqual([packed_size(3200, bits) for bits in (16, 8, 4)], [6400, 3400, 1850])

    def test_vllm_is_told_about_both_widths(self):
        self.assertEqual(list(configuration(8, 6)["config_groups"]), ["group_0"])
        groups = configuration(4, 2)["config_groups"]
        self.assertEqual([groups[name]["weights"]["num_bits"] for name in ("group_0", "group_1")], [4, 8])
        self.assertEqual(groups["group_1"]["targets"], [r"re:.*\.layers\.(0|1)\..*"])


@unittest.skipUnless(importlib.util.find_spec("compressed_tensors"), "requires compressed-tensors")
class PackTest(unittest.TestCase):
    def test_what_is_packed_unpacks_to_nearly_the_same(self):
        from compressed_tensors.compressors.pack_quantized.helpers import unpack_from_int32
        import torch

        from acemusic.backend.quantize import pack

        weight = torch.randn(16, 128, generator=torch.Generator().manual_seed(1))
        for bits, worst in ((8, 0.01), (4, 0.1)):
            parts = pack(weight, bits)
            self.assertEqual(sum(v.numel() * v.element_size() for v in parts.values()), packed_size(16 * 128, bits))
            codes = unpack_from_int32(parts["weight_packed"], bits, torch.Size((16, 128))).float().view(16, 4, 32)
            if bits == 4:
                codes -= unpack_from_int32(parts["weight_zero_point"], bits, torch.Size((16, 4)), packed_dim=0)[
                    ..., None
                ]
            restored = (codes * parts["weight_scale"].float()[..., None]).view(16, 128)
            self.assertLess((restored - weight).norm() / weight.norm(), worst)

    def test_a_matrix_in_pieces_gives_the_same_bytes(self):
        import torch

        from acemusic.backend import quantize

        weight = torch.randn(50, 128, generator=torch.Generator().manual_seed(1)).to(torch.bfloat16)
        for bits in (8, 4):
            whole = quantize.pack(weight, bits)
            # Seven rows at a time, with one left over, and a single row where a piece is smaller than that.
            for piece in (7 * 128, 100):
                with patch.object(quantize, "PIECE", piece):
                    parts = quantize.pack(weight, bits)
                self.assertEqual(list(parts), list(whole))
                for name, value in whole.items():
                    self.assertEqual(parts[name].dtype, value.dtype)
                    self.assertTrue(torch.equal(parts[name], value), (bits, piece, name))


if __name__ == "__main__":
    unittest.main()
