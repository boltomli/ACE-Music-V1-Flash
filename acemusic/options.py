"""Generation options of one request, as the command line, the service and saved songs hold them."""

import math
import re
import secrets

from .lm.contract import MAX_DURATION_SECONDS, is_instrumental_lyric, prepare_user_prompt, usable_caption
from .solver import DEFAULT_SAMPLER, default_steps


# Default language-model sampling per stage. The window
# penalty multiplies (negative) or divides (positive) the logit of every token among the last
# `window` tokens of the stage by `penalty` once per occurrence; window 0 turns it off.
SAMPLING_DEFAULTS = {
    "plan": {"temperature": 1.0, "top_k": 30, "top_p": 0.9, "penalty": 1.0, "window": 0},
    "abc": {"temperature": 0.7, "top_k": 30, "top_p": 0.9, "penalty": 1.005, "window": 100},
    "music": {"temperature": 1.0, "top_k": 100, "top_p": 0.95, "penalty": 1.2, "window": 50},
}
SAMPLING_RANGES = {
    "temperature": (0.05, 2.0),
    "top_k": (1, 1000),
    "top_p": (0.01, 1.0),
    "penalty": (1.0, 2.0),
    "window": (0, 100),
}


def validate_sampling(values: dict) -> dict:
    """Sampling of every stage: the request's values where given, the defaults elsewhere.

    A request names them either nested (``{"sampling": {"music": {"top_k": 50}}}``) or flat, as
    a form posts them (``{"sampling.music.top_k": "50"}``).
    """
    nested = values.get("sampling") or {}
    out = {}
    for stage, defaults in SAMPLING_DEFAULTS.items():
        out[stage] = {}
        for name, default in defaults.items():
            value = (nested.get(stage) or {}).get(name, values.get(f"sampling.{stage}.{name}"))
            value = default if value is None or value == "" else float(value)
            low, high = SAMPLING_RANGES[name]
            if not low <= value <= high:
                raise ValueError(f"sampling {name} must be between {low} and {high}")
            if isinstance(default, int):
                if not float(value).is_integer():
                    raise ValueError(f"sampling {name} must be a whole number")
                value = int(value)
            out[stage][name] = value
    return out


def score_metas(abc: str) -> dict:
    """Key, metre and tempo of an ABC score, written the way the plan writes them.

    The plan spells keys as "B♭ major" or "F# minor", gives the metre as its numerator and the
    tempo in quarter notes per minute. A header the plan has no spelling for is left out. The
    key's mode may stand apart ("K:D minor") and the tempo may name its note value ("Q:3/8=180")
    or stand alone in quarter notes ("Q:60"), as the song page reads them; a header neither form
    matches is left out.
    """
    metas = {}
    key = re.search(r"^K:\s*([A-G])([#b]?)\s*(m|min|minor|maj|major)?\s*$", abc, re.M)
    if key:
        mode = "minor" if key[3] in ("m", "min", "minor") else "major"
        metas["keyscale"] = f"{key[1]}{key[2].replace('b', '♭')} {mode}"
    metre = re.search(r"^M:\s*(\d+)/(\d+)\s*$", abc, re.M)
    if metre:
        metas["timesignature"] = metre[1]
    tempo = re.search(r"^Q:\s*(?:(\d+)/(\d+)\s*=\s*)?(\d+(?:\.\d+)?)\s*$", abc, re.M)
    if tempo:
        bpm = float(tempo[3]) * (4 * int(tempo[1]) / int(tempo[2]) if tempo[1] else 1)
        metas["bpm"] = int(bpm) if bpm.is_integer() else round(bpm, 1)
    return metas


def with_tempo(abc: str, bpm: float) -> str:
    """The score at another tempo: every tempo it states, a change inside it included, moves with
    the first one. The notes stay as written, and the music model plays them at the tempo of the
    score, whatever the plan says (issue #319)."""
    own = score_metas(abc).get("bpm")
    if own is None:
        header = re.search(r"^K:", abc, re.M)
        unwritten = header and not re.search(r"^Q:", abc[: header.start()], re.M)
        return f"{abc[: header.start()]}Q:1/4={bpm:.15g}\n{abc[header.start() :]}" if unwritten else abc
    if abs(own - bpm) < 0.1:
        return abc

    def moved(line):
        return f"{line[1]}{round(float(line[2]) * bpm / own, 1):.15g}"

    return re.sub(r"((?:^|\[)Q:\s*(?:\d+/\d+\s*=\s*)?)(\d+(?:\.\d+)?)", moved, abc, flags=re.M)


def metre_fraction(text) -> tuple[int, int] | None:
    """A time signature as beats and note value: "3/4", or "6" alone, which is 6/8.

    None for anything a score's header could not hold.
    """
    written = re.fullmatch(r"\s*(\d{1,2})\s*(?:/\s*(\d{1,2})\s*)?", str(text or ""))
    if not written:
        return None
    beats = int(written[1])
    value = int(written[2]) if written[2] else 8 if beats in (6, 9, 12) else 4
    return (beats, value) if beats and value in (1, 2, 4, 8, 16) else None


def score_header(options: dict) -> dict:
    """The lines of a score's header that the request's metre, tempo and key fix (M, Q, K).

    The reverse of ``score_metas``. A value a header has no spelling for is left out.
    """
    lines = {}
    metre = metre_fraction(options.get("timesignature"))
    if metre:
        lines["M"] = f"{metre[0]}/{metre[1]}"
    if options.get("bpm"):
        lines["Q"] = f"1/4={format(float(options['bpm']), '.15g')}"
    key = re.fullmatch(
        r"([A-Ga-g])\s*([#♯b♭]?)\s*(m|min|minor|maj|major)?", str(options.get("keyscale") or "").strip(), re.I
    )
    if key:
        minor = key[3] and (key[3] == "m" or key[3].lower() in ("min", "minor"))
        lines["K"] = key[1].upper() + key[2].replace("♯", "#").replace("♭", "b") + ("m" if minor else "")
    return lines


def resolve_seed(seed):
    """Draw a missing or negative seed once so the saved inputs are reproducible."""
    return secrets.randbits(32) if seed is None or seed == "" or int(seed) < 0 else int(seed)


def validate_options(values: dict) -> dict:
    """Validate request controls before starting any model."""
    out = {
        "caption": str(values.get("caption") or "").strip(),
        "lyrics": str(values.get("lyrics") or "").strip(),
        "abc": bool(values.get("abc", True)),
        "music": bool(values.get("music", True)),
    }
    # One sentence for each fault. A filled description that is too long is not "missing".
    if not out["caption"]:
        raise ValueError("caption is required and combined text must fit 4096 characters")
    if len(out["caption"]) + len(out["lyrics"]) > 4096:
        raise ValueError("The description and lyrics must fit 4096 characters together")
    for name in ("duration", "max_duration"):
        value = values.get(name)
        if value is None or value == "":
            out[name] = None
            continue
        seconds = float(value)
        if not math.isfinite(seconds) or seconds < 0.08:
            raise ValueError(f"{name} must be finite and at least 0.08")
        out[name] = min(seconds, MAX_DURATION_SECONDS)
    # A user can set a shorter ceiling for this song.
    if out["duration"] is not None and out["max_duration"] is not None:
        out["duration"] = min(out["duration"], out["max_duration"])
    bpm = values.get("bpm")
    out["bpm"] = None if bpm is None or bpm == "" else float(bpm)
    if out["bpm"] is not None and not 0.08 <= out["bpm"] <= 300:
        raise ValueError("bpm must be finite and between 0.08 and 300")
    for name in ("keyscale", "timesignature"):
        out[name] = str(values.get(name) or "").strip() or None
        # Each override is placed on one line of the model's plan.
        if out[name] and re.search(r"[\r\n]|</?think>|<\|[^|]*\|>", out[name]):
            raise ValueError(f"{name} must be a single value without model markers")
    # The plan's vocal language, a code such as "en". Only kept when given, like plan_caption.
    language = str(values.get("language") or "").strip().lower()
    if language:
        if not re.fullmatch(r"[a-z]{2,3}", language):
            raise ValueError("language must be a code such as en or ko")
        out["language"] = language
    # A description that replaces the one the model writes in its plan. The DiT is conditioned
    # on the plan's description, and the music tokens follow the plan. Only kept when given, so
    # requests without it keep their stored options unchanged.
    # A boolean only: a string such as "false" must not switch on a change to generation.
    caption_prompt = values.get("plan_caption_prompt", False)
    if caption_prompt is None:
        caption_prompt = False
    if not isinstance(caption_prompt, bool):
        raise ValueError("plan_caption_prompt must be true or false")
    plan_caption = " ".join(str(values.get("plan_caption") or "").split())
    if plan_caption:
        if len(plan_caption) > 2048:
            raise ValueError("plan_caption must fit 2048 characters")
        # The model drops a placeholder caption, and the DiT would fall back to the original.
        if usable_caption(plan_caption) is None:
            raise ValueError("plan_caption must be a description, not a placeholder such as N/A")
        # Model markers would end the plan early or break its YAML.
        if re.search(r"</?think>|<\|[^|]*\|>", plan_caption):
            raise ValueError("plan_caption cannot contain model markers such as </think>")
        out["plan_caption"] = plan_caption
        # Also put it in the model's prompt in place of the caption once the plan is written,
        # so the score and music tokens see only the given description. The whole prompt
        # must fit: past 4096 characters it would lose lyrics without a word.
        if caption_prompt:
            prepare_user_prompt(plan_caption, out["lyrics"], strict=True)
            out["plan_caption_prompt"] = True
    elif caption_prompt:
        raise ValueError("plan_caption_prompt needs plan_caption")
    out["seed"] = resolve_seed(values.get("seed"))
    out["redo"] = int(values.get("redo", 16))
    if out["redo"] not in (12, 16, 32):
        raise ValueError("redo must be 12, 16 or 32")
    out["sampler"] = values.get("sampler", DEFAULT_SAMPLER)
    if out["sampler"] not in ("euler", "euler50", "euler16", "ab3", "midpoint"):
        raise ValueError("unknown sampler")
    raw_steps = float(values.get("steps") or default_steps(out["sampler"]))
    if not 1 <= raw_steps <= 100 or not raw_steps.is_integer():
        raise ValueError("DiT steps must be an integer from 1 to 100")
    out["steps"] = int(raw_steps)
    if values.get("flash_precision") in ("BF16", "8-bit", "4-bit", "FP8", "MXFP8"):
        out["flash_precision"] = values["flash_precision"]
    if values.get("fixed_window") is True:
        out["fixed_window"] = True
    # Streaming renders windows while the music tokens arrive; otherwise the whole song is
    # rendered once after the last token.
    out["streaming"] = values.get("streaming", True) not in (False, "false", "off", "0", 0)
    raw_cfg = values.get("cfg_scale")
    out["cfg_scale"] = 1.0 if raw_cfg in (None, "") else float(raw_cfg)  # evaluated: no guidance
    if not 1 <= out["cfg_scale"] <= 20:
        raise ValueError("DiT guidance scale must be between 1 and 20")
    # The optional filter after the audio decoder; kept only when on.
    strength = values.get("hissyfilter")
    strength = 0.0 if strength in (None, "", False) else float(strength)
    if not 0 <= strength <= 1:
        raise ValueError("Hissyfilter strength must be between 0 and 1")
    if strength:
        out["hissyfilter"] = strength
    out["sampling"] = validate_sampling(values)
    # A given musical score (ABC), for a cover: the language model writes its plan, then takes
    # this score in place of writing one, and goes on to the music tokens.
    score = str(values.get("score") or "").strip()
    if score:
        from .lm.stages import completed_abc_prefix

        # A cover for another voice: the whole score can move to another key by semitones, and
        # the vocal line by whole octaves (up one to have a man's song sung by a woman). The
        # moved score is what is kept with the song, so the shifts themselves are not stored
        # and a retake does not move it again.
        from .cover.transpose import melody_only, retime, shift_vocal, transpose

        for name, limit in (("score_semitones", 12), ("score_octaves", 2)):
            amount = values.get(name) or 0
            if not float(amount).is_integer() or not -limit <= int(amount) <= limit:
                raise ValueError(f"{name} must be a whole number from -{limit} to {limit}")
        score = transpose(score, int(values.get("score_semitones") or 0))
        score = shift_vocal(score, int(values.get("score_octaves") or 0))
        # A remix in another style can have its own tempo and choose its own chords. The length
        # given with a new tempo is the original song's, and changes with it.
        tempo, speed = (
            None if values.get(name) in (None, "") else float(values[name]) for name in ("score_bpm", "score_speed")
        )
        if tempo is not None and speed is not None:
            raise ValueError("Give score_bpm or score_speed, not both")
        if tempo is not None or speed is not None:
            if tempo is not None and not 30 <= tempo <= 300:
                raise ValueError("score_bpm must be between 30 and 300")
            if speed is not None and not 0.5 <= speed <= 2:
                raise ValueError("score_speed must be between 0.5 and 2")
            score, faster = retime(score, tempo, speed=speed)
            if out["duration"] is not None:
                out["duration"] = min(round(out["duration"] / faster, 2), out["max_duration"] or MAX_DURATION_SECONDS)
            out["bpm"] = None
        if values.get("score_chords", True) in (False, "false"):
            score = melody_only(score)
        complete = completed_abc_prefix(score + "\n")
        if not complete:
            raise ValueError("The musical score needs a K: header and at least one complete bar")
        out["score"] = complete
        out["abc"] = True
        if out.get("bpm"):
            out["score"] = complete = with_tempo(complete, float(out["bpm"]))
        # The plan is written before the score, with the score's key, metre and tempo as its
        # values, as given values are; values the request gives itself win.
        for name, value in score_metas(complete).items():
            if out.get(name) is None:
                out[name] = value
    # Reference clips of library songs, by song ID; kept only when given. The voice sings the new
    # song. The style clip can stand in the prompt's reference slot, in an earlier turn, or both.
    for name in ("voice", "style"):
        song = str(values.get(name) or "").strip()
        if song:
            if not re.fullmatch(r"[0-9a-f]{32}", song):
                raise ValueError(f"{name} must be the ID of a song in the library")
            if not out["music"]:
                raise ValueError(f"A {name} reference needs music")
            out[name] = song
    if out.get("voice"):
        if is_instrumental_lyric(out["lyrics"]):
            raise ValueError("A voice reference needs lyrics to sing")
        if out.get("score"):
            raise ValueError("A voice reference cannot be combined with a given score")
        # The new words are followed reliably only with a score.
        out["abc"] = True
    if out.get("style"):
        for name, default in (("style_slot", True), ("style_turn", False)):
            value = values.get(name, default)
            if not isinstance(value, bool):
                raise ValueError(f"{name} must be true or false")
            out[name] = value
        if not (out["style_slot"] or out["style_turn"]):
            raise ValueError("Use the style reference in the reference slot, as a chat turn, or both")
    # Concurrency: how many queued new songs may be generated at once (the language model
    # decodes them together); 1 makes them one after another.
    out["concurrency"] = int(values.get("concurrency") or 1)
    if not 1 <= out["concurrency"] <= 4:
        raise ValueError("Concurrency must be 1 to 4")
    out["score_batch"] = int(values.get("score_batch", 4))
    if out["score_batch"] not in (4, 8):
        raise ValueError("ABC render batch must be 4 or 8 bars")
    return out
