"""What YuE2 and ACE-Step 1.5 say about their language models, which have the architecture of Qwen3.

Import-light: the service's process, the language-model worker and vLLM's own processes read it.
"""

from dataclasses import dataclass
import json
import math
from pathlib import Path
import re
from typing import Callable

from .quantize import configuration, packed_size, width

GIB = 2**30
ARCHITECTURE = "AceSongLanguageModel"
# The weights of a Qwen3. A checkpoint may hold other models too.
WEIGHTS = re.compile(
    r"model\.(embed_tokens|norm)\.weight|lm_head\.weight|model\.layers\.\d+\."
    r"(input_layernorm|post_attention_layernorm|self_attn\.(q|k|v|o)_proj|self_attn\.(q|k)_norm"
    r"|mlp\.(gate|up|down)_proj)\.weight"
)


def weight_bytes(files, wanted=lambda name: True, bits=lambda name: 16):
    """What the weights in these safetensors files take, from their headers. ``bits`` tells their width."""
    total = 0
    for path in files:
        with open(path, "rb") as file:
            header = json.loads(file.read(int.from_bytes(file.read(8), "little")))
        for name, tensor in header.items():
            if name != "__metadata__" and wanted(name):
                total += packed_size(math.prod(tensor["shape"]), bits(name))
    return total


@dataclass(frozen=True)
class Checkpoint:
    name: str  # As in the settings; a LoRA is chosen for this name.
    path: Path
    careful: int = 0  # The first layers that an INT4 model keeps in INT8.
    longest: int = 0  # The context wanted, and the least that a song can be written with.
    shortest: int = 0
    audio: int = 0  # Bytes that the audio models take on the card while they work.
    pytorch: Callable | None = None  # Loads the model for PyTorch, where the caller does not do it.

    def config(self):
        return json.loads((self.path / "config.json").read_text(encoding="utf-8"))

    def size(self, bits=16):
        files = self.path.glob("*.safetensors")
        return weight_bytes(files, WEIGHTS.fullmatch, lambda name: width(name, bits, self.careful))

    def token(self):
        """The bytes that the key/value cache takes for one token."""
        config = self.config()
        head = config.get("head_dim") or config["hidden_size"] // config["num_attention_heads"]
        return config["num_hidden_layers"] * 2 * config["num_key_value_heads"] * head * 2

    def described(self, bits=16):
        """The configuration of the Qwen3 alone, for vLLM."""
        kept = (
            "hidden_size", "intermediate_size", "num_hidden_layers", "num_attention_heads", "num_key_value_heads",
            "head_dim", "vocab_size", "rms_norm_eps", "rope_theta", "max_position_embeddings",
        )  # fmt: skip
        config = self.config()
        return dict(
            {name: config[name] for name in kept},
            architectures=[ARCHITECTURE],
            model_type="qwen3",
            hidden_act="silu",
            tie_word_embeddings=bool(config.get("tie_word_embeddings")),
            attention_bias=False,
            attention_dropout=0.0,
            use_sliding_window=False,
            torch_dtype="bfloat16",
            ace_model=self.name,
            ace_bits=bits,
            ace_careful=self.careful,
            **({} if bits == 16 else {"quantization_config": configuration(bits, self.careful)}),
        )
