"""ACE-Step 1.5 prompt, the LM's plan, code sampling and the 5 Hz code format."""

import json
import math
import re
from types import SimpleNamespace

import numpy as np
import yaml

from ...lm.contract import cot_retry_seed, usable_caption
from ..fp16 import fit, number_format
from ..song_checkpoint import Checkpoint
from ..song_lm import SongLM
from ..song_worker import Sampling


FORMAT = "ace-step-1.5-5hz-v1"
RATE = 5
# The release asks for top_p 0.9, but its vLLM engine never applies it: prepare_sample in
# nanovllm/engine/model_runner.py passes top_p on only when a request sets it to 1. Its songs
# are drawn from every code. With one prompt, cutting at 0.9 made 9 of our 12 songs get stuck,
# against 2 of 12 without it and 1 of 12 in the release.
LM_SAMPLING = dict(temperature=0.85, top_p=1.0, top_k=0)
CODEBOOK = 64_000
LM_INSTRUCTION = "Generate audio semantic tokens based on the given conditions:"


def audio_ids(tokenizer):
    """Only the FSQ codebook is legal, even if the LM has more added tokens."""
    vocab = tokenizer.get_vocab()
    first = vocab.get("<|audio_code_0|>")
    if first is None or any(vocab.get(f"<|audio_code_{i}|>") != first + i for i in range(CODEBOOK)):
        raise ValueError("Expected contiguous ACE-Step 1.5 audio code IDs")
    return range(first, first + CODEBOOK)


def chat_text(tokenizer, instruction, content):
    return tokenizer.apply_chat_template(
        [
            {"role": "system", "content": f"# Instruction\n{instruction}\n\n"},
            {"role": "user", "content": content},
        ],
        tokenize=False,
        add_generation_prompt=True,
    )


def chat_prompt(tokenizer, caption, lyrics):
    return chat_text(tokenizer, LM_INSTRUCTION, f"# Caption\n{caption}\n\n# Lyric\n{lyrics}\n")


def prompt_ids(tokenizer, caption, lyrics, metadata):
    prompt = chat_prompt(tokenizer, caption, lyrics)
    plan = yaml.safe_dump(metadata, allow_unicode=True, sort_keys=True).strip()
    return tokenizer.encode(f"{prompt}<think>\n{plan}\n</think>\n\n", add_special_tokens=False)


# The plan's fields in the order the LM was trained to write them, with the values the
# original release lets it write (acestep/constants.py).
PLAN_FIELDS = {
    "bpm": lambda v: type(v) is int and 30 <= v <= 300,
    "caption": lambda v: usable_caption(v) is not None,
    "duration": lambda v: type(v) is int and 10 <= v <= 600,
    "keyscale": lambda v: isinstance(v, str) and re.fullmatch(r"[A-G][#b♯♭]? (major|minor)", v),
    "language": lambda v: isinstance(v, str) and re.fullmatch(r"[a-z]{2,3}|unknown", v),
    "timesignature": lambda v: v in (2, 3, 4, 6),
}
PLAN_TOKENS = 1024
PLAN_ATTEMPTS = 8


def plan_line(key, value):
    return yaml.safe_dump({key: value}, allow_unicode=True, width=math.inf)


def read_plan(text, given):
    """Read complete fields up to the first one that is missing, invalid or not as given.

    Returns the values read, the text they were read from, and the key to write next
    (None for a complete plan).
    """
    found = list(re.finditer(rf"(?m)^({'|'.join(PLAN_FIELDS)}):", text))
    values, end = {}, 0
    for i, (key, valid) in enumerate(PLAN_FIELDS.items()):
        if i >= len(found) or found[i][1] != key or found[i].start() != end:
            return values, text[:end], key
        stop = found[i + 1].start() if i + 1 < len(found) else len(text)
        body = text[found[i].end() : stop]
        if not body.endswith("\n"):
            return values, text[:end], key
        try:
            value = yaml.safe_load(text[end:stop])[key]
        except (yaml.YAMLError, TypeError):
            # A description may hold a colon the LM did not quote, or follow its own without a space.
            value = " ".join(body.split())
        # YAML reads the code for Norwegian as a boolean.
        value = "no" if key == "language" and value is False else value
        if key == "caption":
            value = usable_caption(value)
        if value != given[key] if key in given else not valid(value):
            return values, text[:end], key
        values[key] = value
        end = stop
    return values, text[:end], None


def write_plan(args, tokenizer, model, allowed, caption, lyrics, given, cancelled):
    """Let the LM write its plan before the codes, as the original release does.

    Codes written after a plan with fields left out often fall into a loop. Values the user
    gave are put in their place in the plan, so everything after them follows them. The LM
    writes the rest, including its own description of the song. A field with a value the
    release does not allow is written again. Returns the plan and the number of tokens.
    """
    chat = chat_prompt(tokenizer, caption, lyrics)
    values, _, count = plan_text(args, tokenizer, model, allowed, chat, given, cancelled)
    return values, count


def plan_text(args, tokenizer, model, allowed, chat, given, cancelled, *, every=False):
    """The plan that follows this chat: its values, its text and the number of tokens.

    With ``every`` the name of a field the LM left out is written for it, as the release does.
    Asked for new words it often goes from the tempo to the length without a description.
    """
    chat += "<think>\n"
    (end,) = tokenizer.encode("</think>", add_special_tokens=False)
    text, count = "", 0
    for attempt in range(PLAN_ATTEMPTS + len(given)):
        values, text, key = read_plan(text, given)
        while key in given:
            values, text, key = read_plan(text + plan_line(key, given[key]), given)
        if key is None:
            return values, text, count
        if every and attempt:
            # Its descriptions begin like this. After the name alone it often lists tags.
            text += "caption: A" if key == "caption" else f"{key}:"
        prompt = tokenizer.encode(chat + text, add_special_tokens=False)
        # Audio codes follow the text vocabulary, so the plan cannot contain any.
        ids = sample(
            SimpleNamespace(backend=args.backend, seed=cot_retry_seed(args.seed, attempt) % 2**63),
            prompt,
            range(allowed.start),
            PLAN_TOKENS,
            model=model,
            cancelled=cancelled,
            stop=end,
        )
        if cancelled():
            raise InterruptedError
        count += len(ids)
        closed = end in ids
        written = tokenizer.decode(ids[: ids.index(end)] if closed else ids)
        text += written.rstrip("\n") + "\n" if closed else written
    values, text, key = read_plan(text, given)
    if key is None:
        return values, text, count
    raise ValueError(f"The language model did not write a usable plan ({key})")


def conditioning(args):
    """Pass through user-supplied musical constraints, leaving unknown ones unset."""
    metadata = dict(caption=args.caption, duration=args.seconds, language=args.language)
    for name in ("bpm", "keyscale", "timesignature"):
        value = getattr(args, name)
        if value is not None:
            metadata[name] = value
    return metadata


class AudioOnly:
    """Match the vLLM allowlist in a single conditional forward pass."""

    def __init__(self, allowed):
        self.allowed = allowed

    def __call__(self, input_ids, scores):
        scores[:, : self.allowed.start] = -math.inf
        scores[:, self.allowed.stop :] = -math.inf
        return scores


def load_lm(path, device_name):
    """The causal LM for PyTorch, used where vLLM does not run."""
    from transformers import AutoModelForCausalLM

    from acemusic.backend.pytorch.worker import select_device

    device = select_device(device_name)
    model = AutoModelForCausalLM.from_pretrained(path, local_files_only=True, dtype=number_format(device))
    fit(model.model, model.model.embed_tokens)
    return model.eval().to(device)


# With 4-bit weights in the first layers the codes of this LM have little to do with the prompt: on
# MLX the 4B LM gave its own 16-bit codes a loss of 10.0 to 12.5 instead of 3.5 to 8.4, where
# chance is 11.1. With 8 bits in six layers the loss is within 0.2 of 16-bit, for 0.3 GB.
CAREFUL = 6


def language_model(path, device, *, audio=0, **options):
    """The LM on the layer that every song model shares; ``audio`` is what the DiT takes on the card."""
    checkpoint = Checkpoint(
        "ace-step-1.5",
        path,
        # Ten minutes are 3,000 codes, after a plan and at most 4,096 characters of text.
        longest=12_288,
        shortest=6_144,
        audio=audio,
        careful=CAREFUL,
        pytorch=lambda: load_lm(path, device),
    )
    return SongLM(checkpoint, device, **options)


def sample(args, prompt, allowed, count, *, model, streamer=None, cancelled=None, stop=None, settings=LM_SAMPLING):
    """Sample ``count`` tokens of ``allowed``, or fewer when one of them is ``stop``.

    Once ``cancelled`` says so it returns what there is, on every runtime.
    """
    if args.backend == "mlx":
        tokens = []
        for token in model.sample(prompt, allowed, count, args.seed, settings, cancelled):
            tokens.append(token)
            if streamer is not None:
                streamer.put_tokens([token])
            if token == stop:
                break
        if streamer is not None:
            streamer.end()
        return tokens
    wanted = Sampling(allowed, count, args.seed, end=stop, **settings)
    written = []

    def publish(ids):
        written.extend(ids)
        if streamer is not None:
            streamer.put_tokens(ids)

    try:
        ids = model.write(prompt, wanted, publish, cancelled)
    except InterruptedError:
        if cancelled is None or not cancelled():
            raise
        return written
    if ids is not None:
        if streamer is not None:
            streamer.end()
        return ids

    import torch

    model = model.pytorch()
    torch.manual_seed(args.seed)
    output = model.generate(
        torch.tensor([prompt], device=model.device),
        logits_processor=[AudioOnly(allowed)],
        streamer=streamer,
        stopping_criteria=[lambda ids, scores: cancelled()] if cancelled is not None else None,
        max_new_tokens=count,
        do_sample=True,
        **settings,
        **({"eos_token_id": stop} if stop is not None else {}),
    )
    return output[0, len(prompt) :].tolist()


def repeat_start(codes):
    """Where the codes got stuck, or None while the song still moves on.

    Stuck means 20 seconds made of a few codes, or 30 seconds that repeat an earlier
    passage code by code. In songs that move on, 20 seconds have over 60 different codes
    of 100, and at most about half of the codes match any earlier passage.
    """
    codes = np.asarray(codes)
    if len(codes) >= 100 and len(np.unique(codes[-100:])) < 40:
        return len(codes) - 100
    start = len(codes) - 150
    for lag in range(1, start + 1):
        if np.mean(codes[start:] == codes[start - lag : -lag]) >= 0.8:
            return start
    return None


def validate(data):
    if data["format"] != FORMAT:
        raise ValueError("Expected ACE-Step 1.5 codes, not a Flash or YuE2 checkpoint")
    seconds = data["metadata"]["duration"]
    # Without thinking the LM writes only the plan, and the DiT makes the song without codes.
    codes = data["codes"] if data.get("think", True) else [0] * RATE * int(seconds)
    if type(seconds) is not int or not 10 <= seconds <= 600 or len(codes) != seconds * RATE:
        raise ValueError("Expected exactly five codes per second for 10–600 seconds")
    if any(type(code) is not int or not 0 <= code < CODEBOOK for code in codes):
        raise ValueError("Invalid ACE-Step 1.5 code")


def load_tokenizer(path):
    from transformers import AutoTokenizer

    config = json.loads((path / "config.json").read_text())
    if config.get("architectures") != ["Qwen3ForCausalLM"]:
        raise ValueError("Use a causal ACE-Step LM such as 0.6B or 4B. Verify 1.7B weight names before loading.")
    return AutoTokenizer.from_pretrained(path, local_files_only=True)


class MusicTokens:
    """Transformers first sends the entire prompt. Only subsequent IDs are music."""

    def __init__(self, prompt, allowed):
        self.prompt = prompt
        self.allowed = allowed
        self.tokens = []

    def put(self, ids):
        if self.prompt is not None:
            if ids.tolist() != [self.prompt]:
                raise ValueError("Expected a single prompt")
            self.prompt = None
            return
        self.put_tokens(ids.flatten().tolist())

    def put_tokens(self, tokens):
        """vLLM gives us generated IDs directly, without a prompt or a tensor."""
        if not tokens or any(token not in self.allowed for token in tokens):
            raise ValueError("Unexpected LM output outside the ACE-Step codebook")
        self.tokens.extend(tokens)
        codes = [token - self.allowed.start for token in tokens]
        self.on_codes(codes)

    def on_codes(self, codes):
        raise NotImplementedError

    def end(self):
        pass
