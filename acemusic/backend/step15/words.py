"""The words of a song by ACE-Step 1.5's own language model.

It was trained on two requests beside the one for music: an idea becomes a description and
lyrics (`create_sample` in the release), and a short description with lyrics becomes a detailed
one (`format_sample`). As for music, it first writes a plan, whose fields keep it on the subject.
"""

from collections import Counter
import re
from types import SimpleNamespace
import unicodedata

from ...lm.contract import cot_retry_seed
from .lm import MusicTokens, chat_text, plan_text, sample

CREATE = "Expand the user's input into a more detailed and specific musical description:"
FORMAT = "Format the user's input into a more detailed and specific musical description:"
# A song of four minutes has about 700 tokens of lyrics.
LYRIC_TOKENS = 1000
LYRIC_ATTEMPTS = 24
# Its descriptions have about 90 words; a few are only a phrase.
CAPTION_ATTEMPTS, CAPTION_WORDS = 3, 15
# As often as a line of a chorus may come back.
SAME_LINE = 10

# The model draws from every token, so words of other alphabets slip into its lines, and it was
# also trained on lyrics spelled in Latin letters, each line under a tag such as [zh].
SPELLED = re.compile(r"\[(zh|yue|ja|ko|th|vi|ru|ar|hi)\]")
ALPHABETS = {"CJK", "HIRAGANA", "KATAKANA", "HANGUL", "LATIN", "CYRILLIC", "ARABIC", "THAI", "HEBREW", "GREEK",
             "DEVANAGARI", "BENGALI", "TAMIL", "TELUGU", "GEORGIAN", "ARMENIAN", "LAO", "KHMER", "MYANMAR"}  # fmt: skip
EAST_ASIAN = {"zh": {"CJK"}, "yue": {"CJK"}, "ja": {"CJK", "HIRAGANA", "KATAKANA"}, "ko": {"CJK", "HANGUL"}}
OTHERS = {"ru": {"CYRILLIC"}, "uk": {"CYRILLIC"}, "ar": {"ARABIC"}, "th": {"THAI"}, "el": {"GREEK"}, "he": {"HEBREW"},
          "hi": {"DEVANAGARI", "LATIN"}}  # fmt: skip


def unreadable(text, language=None):
    """Where the lyrics leave their language, or None."""
    tag = SPELLED.search(text)
    end = tag.start() if tag else None
    if language is None:
        return end
    own = EAST_ASIAN.get(language) or OTHERS.get(language) or {"LATIN"}
    for at, letter in enumerate(text[:end]):
        if letter.isascii() or not letter.isalpha():
            continue
        alphabet = re.split(r"[ -]", unicodedata.name(letter, ""))[0]
        if alphabet in ALPHABETS and alphabet not in own:
            return at
    return end


def stuck(text):
    lines = Counter(line for line in map(str.strip, text.split("\n")) if line and not line.startswith("["))
    return bool(lines) and max(lines.values()) > SAME_LINE


class Lyrics(MusicTokens):
    """Text tokens as they come. They end where they stop being lyrics somebody can read."""

    def __init__(self, prompt, text, tokenizer, kept, language):
        super().__init__(prompt, text)
        self.decode = lambda: kept + tokenizer.decode(self.tokens)
        self.language = language
        self.wrong = False

    def on_codes(self, codes):
        if len(self.tokens) % 8 < len(codes):
            text = self.decode()
            self.wrong = self.wrong or unreadable(text, self.language) is not None or stuck(text)


def write_lyrics(args, tokenizer, model, allowed, chat, language, cancelled):
    """Lyrics after this chat. A line that leaves the language is taken back and written again."""
    # The chat ends each answer with this token.
    (end,) = tokenizer.encode("<|im_end|>", add_special_tokens=False)
    text = range(allowed.start)
    kept, reached, back = "", -1, 0
    for attempt in range(LYRIC_ATTEMPTS):
        prompt = tokenizer.encode(chat + kept, add_special_tokens=False)
        words = Lyrics(prompt, text, tokenizer, kept, language)
        room = LYRIC_TOKENS - len(tokenizer.encode(kept, add_special_tokens=False))
        ids = sample(
            SimpleNamespace(backend=args.backend, seed=cot_retry_seed(args.seed, attempt) % 2**63),
            prompt,
            text,
            max(room, 64),
            model=model,
            streamer=words,
            cancelled=lambda: cancelled() or words.wrong,
            stop=end,
        )
        if cancelled():
            raise InterruptedError
        written = kept + tokenizer.decode(ids[: ids.index(end)] if end in ids else ids)
        if end not in ids and not words.wrong:
            # Long enough: it ends with the last whole line.
            written = written.rpartition("\n")[0]
        wrong = unreadable(written, language)
        if stuck(written):
            kept, reached, back = "", -1, 0
        elif wrong is not None:
            lines = written[:wrong].split("\n")[:-1]
            # Wrong at the same place again: what leads there goes too.
            back = back + 2 if len(lines) <= reached else 0
            reached = max(reached, len(lines))
            kept = "".join(f"{line}\n" for line in lines[: max(0, len(lines) - back)])
        elif written.strip():
            return re.sub(r"\n{3,}", "\n\n", written).strip()
    raise ValueError("ACE-Step 1.5 wrote no readable lyrics. Try again, or use a writing model")


def write_words(args, tokenizer, model, allowed, request, cancelled):
    """The description, and the lyrics unless only the description is wanted."""
    caption, lyrics = (request.get("caption") or "").strip(), (request.get("lyrics") or "").strip()
    idea, want = (request.get("idea") or "").strip(), request.get("want") or "song"
    instrumental, language = bool(request.get("instrumental")), request.get("language")
    if want == "caption" and lyrics:
        chat = chat_text(tokenizer, FORMAT, f"# Caption\n{caption or idea}\n\n# Lyric\n{lyrics}")
    else:
        # New lyrics follow the description that is there.
        query = "\n".join(filter(None, [idea, caption if caption != idea else ""]))
        chat = chat_text(tokenizer, CREATE, f"{query}\n\ninstrumental: {str(instrumental).lower()}")
    given = {"language": language} if language and not instrumental else {}
    for attempt in range(CAPTION_ATTEMPTS):
        seed = SimpleNamespace(backend=args.backend, seed=args.seed + attempt)
        values, plan, _ = plan_text(seed, tokenizer, model, allowed, chat, given, cancelled, every=True)
        description = " ".join(values["caption"].split())
        if len(description.split()) >= CAPTION_WORDS and unreadable(description, "en") is None:
            break
    # A tempo the user named is often lost.
    tempo = re.search(r"\b(\d{2,3})\s*BPM\b", f"{idea} {caption}", re.IGNORECASE)
    if tempo and not re.search(rf"\b{tempo[1]}\b", description):
        description += f" {tempo[1]} BPM."
    if want == "caption" or instrumental:
        return {"caption": description, "lyrics": ""}
    chat += f"<think>\n{plan}</think>\n\n# Lyric\n"
    return {
        "caption": description,
        "lyrics": write_lyrics(args, tokenizer, model, allowed, chat, language, cancelled),
    }
