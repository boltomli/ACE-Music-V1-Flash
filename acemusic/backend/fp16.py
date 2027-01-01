"""FP16 for models that were released in BF16.

NVIDIA cards before the RTX 30 series only have FP16. It is more precise than BF16 but ends at
65,504, and the hidden state that runs through ACE-Step 1.5's transformers has single values
above 1,000,000. The transformers read that state through RMS norms alone, for which its size
makes no difference. So ``fit`` makes everything that is added to it smaller by one factor: the
model computes the same as before, and every value stays far inside the range.
"""

SCALE = 1 / 128
# What each layer adds to the hidden state comes from its attention, and from the product inside
# its MLP, which reaches 63,904 by itself. vLLM keeps the factors of that product in one matrix.
WRITERS = ("o_proj", "to_out.0", ".up_proj", "gate_up_proj")


def number_format(device):
    """The dtype of a model on ``device``: BF16, or FP16 on NVIDIA cards before the RTX 30 series.

    PyTorch says that those cards support BF16. They only imitate it, and PyTorch has no
    memory-saving attention for it there: every attention matrix is then stored whole, which
    does not fit on the card (issue 368).
    """
    import torch

    device = torch.device(device)
    if device.type == "cpu":
        return torch.float32
    if device.type == "cuda" and not torch.version.hip and torch.cuda.get_device_properties(device).major < 8:
        return torch.float16
    return torch.bfloat16


def fit(stack, start):
    """Keep the hidden state of ``stack.layers`` inside FP16. ``start`` computes the first one.

    Call it on loaded weights, after an adapter was merged. Models in another format stay as
    they are.
    """
    import torch

    if start.weight.dtype != torch.float16:
        return
    start.register_forward_hook(lambda module, inputs, output: output * SCALE)
    readers = [*stack.children()]
    for layer in stack.layers:
        readers.extend(layer.children())
        for name, module in layer.named_modules():
            if name.endswith(WRITERS):
                with torch.no_grad():
                    for part, weight in module.named_parameters(recurse=False):
                        if part not in ("weight", "bias", "weight_scale"):
                            continue  # integers, which have their size from weight_scale
                        if name.endswith("gate_up_proj"):
                            weight = weight[len(weight) // 2 :]
                        weight.mul_(SCALE)
    for norm in readers:
        # The norms protect themselves from a state of zeros with a small number, squared as they are.
        for name in ("eps", "variance_epsilon"):
            if hasattr(norm, name):
                setattr(norm, name, getattr(norm, name) * SCALE**2)
