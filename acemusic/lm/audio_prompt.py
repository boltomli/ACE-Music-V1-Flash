"""What the audio tokenizer's PyTorch and MLX versions share: its prompt, windows and LoRA targets.

HoppouAI's LM Audio Tokenizer is a LoRA on the released BF16 language model plus a small projector.
The latent enters the user turn, one row per frame, and the assistant turn returns every token of
the window in one pass. It was trained with a loop depth of 2, whatever depth generation uses.
"""

from . import contract

LOOP_DEPTH = 2
WINDOW, STRIDE = 5000, 4000  # frames: 200 s, with 40 s shared by neighbours
EDGE = 400  # frames over which a window's vote grows from its edge
ALPHA = 64
TARGETS = (
    "linear_attn.in_proj_qkv",
    "linear_attn.in_proj_z",
    "linear_attn.out_proj",
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "mlp.gate_proj",
    "mlp.up_proj",
    "mlp.down_proj",
)


def prompt(caption, lyrics):
    """The text before and after the audio rows. A missing caption or lyric is left out."""
    parts = []
    if caption:
        parts.append(f"# Caption\n{caption}\n")
    if lyrics:
        parts.append(f"# Lyric\n{lyrics}\n")
    body = "\n".join(parts) + ("\n" if parts else "") + "# Audio\n"
    chat = contract.build_chat_prompt("\0")
    before, after = chat.split("\0")
    return before + body, after + "\n"


def windows(frames):
    """Start of each window. The last one ends with the song instead of running past it."""
    if frames <= WINDOW:
        return [0]
    return [*range(0, frames - WINDOW, STRIDE), frames - WINDOW]
