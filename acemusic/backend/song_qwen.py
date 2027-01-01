"""The language model of ``song_lm`` for vLLM: a Qwen3, also inside a checkpoint with other models."""

from vllm.model_executor.models.qwen3 import Qwen3ForCausalLM

from .fp16 import fit
from .pytorch.nvrtc import expose_nvrtc_builtins
from .quantize import pack, width
from .song_checkpoint import WEIGHTS
from ..lora import read


def own_weights(weights, model, bits=16, careful=0, device=None):
    """The language model's weights, with the chosen LoRA merged into those that it changes.

    With 8 or 4 ``bits`` they are packed here, so a model needs no second file for every width.
    """
    pairs = {name: pair for name, pair in read(model, "pt").items() if WEIGHTS.fullmatch(name)}
    for name, weight in weights:
        if WEIGHTS.fullmatch(name):
            pair = pairs.pop(name, None)
            wanted = width(name, bits, careful)
            if pair is not None or wanted != 16:
                # Only what is worked on. A second embedding on the card would be 1 GiB.
                weight = weight.to(device)
            if pair is not None:
                weight = pair.torch_weight(name, weight)
            if wanted == 16:
                yield name, weight
                continue
            for part, value in pack(weight, wanted).items():
                yield name.removesuffix("weight") + part, value
    if pairs:
        raise ValueError(f"{model} has no LoRA target {next(iter(pairs))}")


class SongLanguageModel(Qwen3ForCausalLM):
    """``song_lm.Checkpoint`` writes the model's name into the configuration that vLLM reads."""

    def __init__(self, *, vllm_config, prefix=""):
        self.compiler_libraries = expose_nvrtc_builtins(vllm_config.model_config.quantization)
        super().__init__(vllm_config=vllm_config, prefix=prefix)

    def load_weights(self, weights):
        device = self.model.embed_tokens.weight.device
        config = self.config
        weights = own_weights(weights, config.ace_model, config.ace_bits, config.ace_careful, device)
        loaded = super().load_weights(weights)
        fit(self.model, self.model.embed_tokens)
        return loaded
