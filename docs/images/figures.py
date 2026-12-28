"""Draw the README figures, each in a light and a dark version.

    python docs/images/figures.py

GitHub shows an SVG through <img>, which keeps it from reading the page's theme, so every
figure is written twice and the README picks one with <picture>. The backgrounds are
transparent. One colour has one meaning in the three diagrams: orange is the language model
and its music tokens, blue is the audio models and the audio, grey is everything else.
In the speed and quality charts orange is Flash.
"""

from pathlib import Path

FONT = "-apple-system, 'Segoe UI', 'PingFang SC', Helvetica, Arial, sans-serif"
THEMES = {
    "light": dict(
        ink="#1f2328",
        dim="#59636e",
        line="#8c959f",
        panel="#f6f8fa",
        edge="#d1d9e0",
        lm="#bc4c00",
        lm_fill="#fff1e5",
        lm_soft="#f6c9a3",
        audio="#2950ff",
        audio_fill="#eef1ff",
        audio_soft="#b9c5ff",
    ),
    "dark": dict(
        ink="#f0f6fc",
        dim="#9198a1",
        line="#6e7681",
        panel="#161b22",
        edge="#3d444d",
        lm="#ff8f3f",
        lm_fill="#2b1a0c",
        lm_soft="#7a4a24",
        audio="#94a8ff",
        audio_fill="#141a33",
        audio_soft="#3b4a8f",
    ),
}


class Figure:
    """Collects SVG elements for one theme."""

    def __init__(self, width, height, label, theme):
        self.width, self.height, self.label = width, height, label
        self.c = THEMES[theme]
        self.parts = []

    def add(self, markup):
        self.parts.append(markup)

    def text(self, x, y, words, size=13, fill="ink", weight=400, anchor="middle"):
        self.add(
            f'<text x="{x}" y="{y}" font-size="{size}" fill="{self.c[fill]}" '
            f'font-weight="{weight}" text-anchor="{anchor}">{words}</text>'
        )

    def box(self, x, y, w, h, fill="panel", edge="edge", rx=10, dash=None, width=1.2):
        dashed = f' stroke-dasharray="{dash}"' if dash else ""
        self.add(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{self.c[fill]}" '
            f'stroke="{self.c[edge]}" stroke-width="{width}"{dashed}/>'
        )

    def arrow(self, path, colour="line"):
        self.add(
            f'<path d="{path}" fill="none" stroke="{self.c[colour]}" stroke-width="1.4" '
            f'marker-end="url(#head-{colour})"/>'
        )

    def svg(self):
        heads = "".join(
            f'<marker id="head-{name}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" '
            f'markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="{self.c[name]}"/></marker>'
            for name in ("line", "lm", "audio")
        )
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.width} {self.height}" '
            f'role="img" aria-label="{self.label}" font-family="{FONT}">\n'
            f"<title>{self.label}</title>\n<defs>{heads}</defs>\n" + "\n".join(self.parts) + "\n</svg>\n"
        )


def loop(theme):
    """The looped transformer: a token passes the prelude, the recurrent block twice, the coda."""
    f = Figure(
        1000, 300, "A token passes the eight prelude layers, the eight recurrent-block layers twice, and the eight coda layers", theme
    )
    mid = 160

    def layers(x, name, numbers, group):
        """One block of eight layers; every fourth layer uses full attention."""
        edge = "lm" if group == "lm" else "edge"
        fill = "lm_fill" if group == "lm" else "panel"
        f.box(x, mid - 60, 190, 120, fill=fill, edge=edge, width=1.6 if group == "lm" else 1.2)
        for i in range(8):
            full = i % 4 == 3
            colour = f.c["lm" if group == "lm" else "dim"]
            f.add(
                f'<rect x="{x + 11 + i * 22}" y="{mid - 44}" width="14" height="88" rx="3" '
                f'fill="{colour if full else "none"}" stroke="{colour}" stroke-width="1.2"/>'
            )
        f.text(x + 95, mid + 82, name, 13, "lm" if group == "lm" else "ink", 600)
        f.text(x + 95, mid + 100, numbers, 12, "dim")

    f.box(20, mid - 28, 100, 56)
    f.text(70, mid - 2, "Song", 13, weight=600)
    f.text(70, mid + 15, "so far", 12, "dim")
    layers(160, "Prelude", "layers 0–7", "plain")
    layers(410, "Recurrent block", "layers 8–15, run twice", "lm")
    layers(650, "Coda", "layers 16–23", "plain")
    f.box(880, mid - 28, 100, 56)
    f.text(930, mid - 2, "Next", 13, weight=600)
    f.text(930, mid + 15, "token", 12, "dim")

    f.arrow(f"M120 {mid}H158")
    f.arrow(f"M350 {mid}H368")
    f.arrow(f"M392 {mid}H408", "lm")
    f.arrow(f"M600 {mid}H648")
    f.arrow(f"M840 {mid}H878")
    # The way back: out of the recurrent block, over it, and into the input write before it.
    f.arrow(f"M624 {mid}V70Q624 50 604 50H400Q380 50 380 70V{mid - 13}", "lm")
    f.add(f'<circle cx="380" cy="{mid}" r="11" fill="{f.c["lm_fill"]}" stroke="{f.c["lm"]}" stroke-width="1.6"/>')
    f.text(380, mid + 5, "+", 15, "lm", 700)
    f.text(380, mid + 82, "Input", 12, "lm", 600)
    f.text(380, mid + 100, "write", 12, "dim")

    # One token's route, drawn as a moving dot. It rests at the end before the next round.
    route = f"M120 {mid}H624V70Q624 50 604 50H400Q380 50 380 70V{mid}H880"
    f.add(
        f'<circle r="6" fill="{f.c["lm"]}" stroke="{f.c["ink"]}" stroke-width="1.5"><animateMotion dur="8s" repeatCount="indefinite" '
        f'calcMode="linear" keyPoints="0;1;1" keyTimes="0;0.8;1" path="{route}"/></circle>'
    )
    for words, values in (("pass 1 of 2", "0;1;0;0"), ("pass 2 of 2", "0;0;1;1")):
        f.add(
            f'<text x="502" y="38" font-size="13" font-weight="600" fill="{f.c["lm"]}" text-anchor="middle" '
            f'opacity="0">{words}<animate attributeName="opacity" dur="8s" repeatCount="indefinite" '
            f'calcMode="discrete" values="{values}" keyTimes="0;0.16;0.5;1"/></text>'
        )

    y = 284
    f.add(
        f'<rect x="290" y="{y - 11}" width="10" height="14" rx="2" fill="none" stroke="{f.c["dim"]}" stroke-width="1.2"/>'
    )
    f.text(308, y, "gated linear attention", 12, "dim", anchor="start")
    f.add(
        f'<rect x="470" y="{y - 11}" width="10" height="14" rx="2" fill="{f.c["dim"]}" stroke="{f.c["dim"]}" stroke-width="1.2"/>'
    )
    f.text(488, y, "full attention, every fourth layer", 12, "dim", anchor="start")
    return f.svg()


def pipeline(theme):
    """Text to sound through three models, and how the windows of a streamed song overlap."""
    f = Figure(
        1000,
        420,
        "Description and lyrics go through the language model, the DiT and the "
        "audio decoder; streaming windows overlap by 256 frames",
        theme,
    )
    top, h = 24, 132
    mid = top + h / 2
    f.box(20, top + 26, 130, 80)
    f.text(85, mid - 4, "Description", 13, weight=600)
    f.text(85, mid + 14, "and lyrics", 12, "dim")

    f.box(220, top, 330, h, "lm_fill", "lm", width=1.6)
    f.text(385, top + 26, "Language model", 14, "lm", 700)
    f.text(385, top + 44, "looped transformer, 2B", 12, "dim")
    for i, (name, note, dash) in enumerate(
        (
            ("Plan", "tempo, key, length", None),
            ("Score", "ABC, optional", "4 3"),
            ("Music tokens", "25 per second", None),
        )
    ):
        x = 232 + i * 104
        f.box(x, top + 62, 98, 54, "panel", "lm", 8, dash)
        f.text(x + 49, top + 85, name, 12.5, weight=600)
        f.text(x + 49, top + 102, note, 10.5, "dim")

    f.box(640, top + 16, 150, 100, "audio_fill", "audio", width=1.6)
    f.text(715, mid - 12, "DiT", 14, "audio", 700)
    f.text(715, mid + 7, "flow matching", 12, "dim")
    f.text(715, mid + 24, "16 steps a window", 12, "dim")
    f.box(860, top + 16, 120, 100, "audio_fill", "audio", width=1.6)
    f.text(920, mid - 12, "Audio", 14, "audio", 700)
    f.text(920, mid + 6, "decoder", 14, "audio", 700)
    f.text(920, mid + 25, "48 kHz stereo", 12, "dim")

    f.arrow(f"M150 {mid}H218")
    f.arrow(f"M550 {mid}H638", "lm")
    f.text(594, mid - 9, "tokens", 11.5, "lm")
    f.arrow(f"M790 {mid}H858", "audio")
    f.text(824, mid - 9, "latent", 11.5, "audio")

    # Streaming: each row is one thing on the same axis of frames.
    x0, scale = 170, 780 / 1792

    def at(frame):
        return round(x0 + frame * scale, 1)

    rows = {"tokens": 212, "w1": 250, "w2": 282, "w3": 314}
    for frame in (0, 768, 1280, 1792):
        f.add(f'<path d="M{at(frame)} 200V346" stroke="{f.c["edge"]}" stroke-width="1" stroke-dasharray="3 4"/>')
        f.text(at(frame), 364, f"{frame}", 11.5, "dim")
        f.text(at(frame), 380, f"{frame / 25:g} s", 11.5, "dim")
    f.text(20, 364, "frame", 11.5, "dim", anchor="start")
    f.text(20, 380, "song time", 11.5, "dim", anchor="start")
    f.text(20, rows["tokens"] + 13, "Music tokens", 12.5, "lm", 600, "start")
    f.add(f'<rect x="{at(0)}" y="{rows["tokens"]}" width="{at(1792) - at(0)}" height="18" rx="4" fill="{f.c["lm"]}"/>')
    for name, key, start in (("Window 1", "w1", 0), ("Window 2", "w2", 512), ("Window 3", "w3", 1024)):
        y = rows[key]
        f.text(20, y + 13, name, 12.5, "audio", 600, "start")
        new_from = start + 256 if start else start
        if start:
            f.add(
                f'<rect x="{at(start)}" y="{y}" width="{at(new_from) - at(start)}" height="18" rx="4" '
                f'fill="{f.c["audio_soft"]}"/>'
            )
        f.add(
            f'<rect x="{at(new_from)}" y="{y}" width="{at(start + 768) - at(new_from)}" height="18" rx="4" '
            f'fill="{f.c["audio"]}"/>'
        )
    y = 408
    f.add(f'<rect x="{x0}" y="{y - 11}" width="22" height="12" rx="3" fill="{f.c["audio"]}"/>')
    f.text(x0 + 30, y, "audio heard for the first time", 12, "dim", anchor="start")
    f.add(f'<rect x="{x0 + 250}" y="{y - 11}" width="22" height="12" rx="3" fill="{f.c["audio_soft"]}"/>')
    f.text(x0 + 280, y, "256 frames rendered again as context", 12, "dim", anchor="start")
    return f.svg()


def processes(theme):
    """Who talks to whom: entry points, the Rust service, the Python executor, the model workers."""
    f = Figure(
        1000, 300, "Entry points talk to the Rust service, which drives a Python executor and two model workers", theme
    )
    entries = ("Command line", "Web page", "HTTP API", "Desktop app", "Agent skill")
    for i, name in enumerate(entries):
        y = 22 + i * 58
        f.box(20, y, 150, 42, rx=8)
        f.text(95, y + 26, name, 13, weight=600)
        f.add(f'<path d="M170 {y + 21}H214" stroke="{f.c["line"]}" stroke-width="1.4" fill="none"/>')
    # The entry points join one line into the service.
    f.add(f'<path d="M214 43V275" stroke="{f.c["line"]}" stroke-width="1.4" fill="none"/>')
    f.arrow("M214 159H258")

    f.box(260, 99, 190, 120)
    f.text(355, 150, "Rust service", 14, weight=700)
    f.text(355, 170, "HTTP, queue, library", 12, "dim")
    f.box(540, 99, 200, 120)
    f.text(640, 141, "Python executor", 14, weight=700)
    f.text(640, 161, "stages, token timeline,", 12, "dim")
    f.text(640, 178, "streaming windows", 12, "dim")
    f.arrow("M450 159H538")
    f.text(495, 150, "JSON lines", 11.5, "dim")

    f.box(820, 34, 160, 104, "lm_fill", "lm", width=1.6)
    f.text(900, 66, "Language model", 13.5, "lm", 700)
    f.text(900, 84, "worker", 13.5, "lm", 700)
    f.text(900, 108, "MLX · vLLM · llama.cpp", 11.5, "dim")
    f.box(820, 180, 160, 104, "audio_fill", "audio", width=1.6)
    f.text(900, 218, "Audio worker", 13.5, "audio", 700)
    f.text(900, 238, "DiT and decoder", 12, "dim")
    f.text(900, 258, "MLX · PyTorch · ggml", 11.5, "dim")
    f.arrow("M740 139H780Q790 139 790 129V96Q790 86 800 86H818", "lm")
    f.arrow("M740 179H780Q790 179 790 189V222Q790 232 800 232H818", "audio")
    return f.svg()


# One row per machine from the README speed table: (machine, setup, first audio s, its deviation,
# real-time factor, its deviation, and the same four numbers with a score when both were measured).
# Streaming, one song at a time.
# The S5000 (FP8 DiT MLP + FP16 decoder), the H20, the A800, the M5 Max and the RX 9070 XT were
# run with a score; their plain numbers are that run with the time of the score stage taken out
# (2.98 s, 1.44 s, 2.71 s, 4.57 s and 14.95 s), so they have no deviation.
SPEED = (
    ("MTT S5000, 80 GB", "vLLM FP8, FP8 DiT MLP + FP16 decoder", 2.9, None, 0.095, None, (5.9, 0.111)),
    ("NVIDIA H20", "vLLM, INT4", 4.4, None, 0.116, None, (5.9, 0.123)),
    ("RTX 5090, 32 GB", "vLLM, INT4", 4.4, 0.3, 0.127, 0.010, (7.0, 0.150)),
    ("NVIDIA A800, 80 GB", "vLLM, INT4", 5.3, None, 0.159, None, (8.0, 0.172)),
    ("RTX 4090, 24 GB", "vLLM, INT4", 5.9, 0.5, 0.177, 0.012, (9.2, 0.201)),
    ("NVIDIA A100, 40 GB", "vLLM, INT4", 6.9, 0.5, 0.198, 0.009, (17.3, 0.251)),
    ("Apple M5 Max, 48 GB", "MLX, 4-bit", 6.1, None, 0.232, None, (10.7, 0.252)),
    ("RTX 3080 Ti, 12 GB", "vLLM, INT4", 6.9, 0.7, 0.280, 0.020, (18.6, 0.335)),
    ("RTX 2080 Ti, 11 GB", "C++ with CUDA, INT4", 9.4, 1.0, 0.469, 0.038, (22.7, 0.535)),
    ("RTX 5060 Laptop, 8 GB", "vLLM, INT4, low memory", 12.0, 1.5, 0.564, 0.060, (31.5, 0.668)),
    ("Radeon RX 9070 XT, 16 GB", "vLLM, INT4, ROCm", 14.1, None, 0.464, None, (29.1, 0.532)),
)


def speed(theme):
    """First audio and real-time factor per machine, fastest first."""
    f = Figure(
        1000, 484, "Time to first audio and real-time factor on eleven machines; all are faster than real time", theme
    )
    top, step = 52, 36
    panels = (
        # title, left edge, width, axis maximum, ticks, column of SPEED, deviation column, index in the with-score pair
        ("First audio, seconds (lower is better)", 250, 300, 60, (0, 20, 40, 60), 2, 3, 0),
        ("Real-time factor (lower is better)", 640, 320, 1.0, (0, 0.25, 0.5, 0.75, 1.0), 4, 5, 1),
    )
    for title, left, width, top_value, ticks, column, deviation, pair in panels:
        f.text(left, 20, title, 12.5, "ink", 600, "start")
        for tick in ticks:
            x = left + tick / top_value * width
            f.add(f'<path d="M{x:.1f} 40V{top + len(SPEED) * step - 6}" stroke="{f.c["edge"]}" stroke-width="1"/>')
            f.text(x, top + len(SPEED) * step + 10, tick, 11.5, "dim")
        for i, row in enumerate(SPEED):
            y = top + i * step
            value, spread, scored = row[column], row[deviation], row[6]
            digits = 3 if pair else 1
            if value is not None:
                reach = left + value / top_value * width
                f.add(f'<rect x="{left}" y="{y}" width="{reach - left:.1f}" height="13" rx="3" fill="{f.c["lm"]}"/>')
                high = reach
                if spread is not None:
                    low, high = left + (value - spread) / top_value * width, left + (value + spread) / top_value * width
                    f.add(
                        f'<path d="M{low:.1f} {y + 6.5}H{high:.1f}M{low:.1f} {y + 3}V{y + 10}M{high:.1f} {y + 3}V{y + 10}" '
                        f'stroke="{f.c["ink"]}" stroke-width="1.2" fill="none"/>'
                    )
                f.text(high + 6, y + 11, f"{value:.{digits}f}", 12, "ink", anchor="start")
            if scored:
                reach = left + scored[pair] / top_value * width
                f.add(
                    f'<rect x="{left + 0.7}" y="{y + 16.7}" width="{reach - left - 1.4:.1f}" height="8.6" rx="3" '
                    f'fill="none" stroke="{f.c["lm"]}" stroke-width="1.4"/>'
                )
                f.text(reach + 6, y + 25.5, f"{scored[pair]:.{digits}f}", 11.5, "dim", anchor="start")
    # Real time: a factor of 1 means the song takes as long to write as to play.
    edge = 640 + 320
    f.text(edge, 34, "real time", 11.5, "dim")
    for i, row in enumerate(SPEED):
        y = top + i * step
        f.text(228, y + 11, row[0], 13, "ink", 600, "end")
        f.text(228, y + 25, row[1], 11, "dim", anchor="end")
    y = top + len(SPEED) * step + 30
    f.add(f'<rect x="250" y="{y - 11}" width="22" height="12" rx="3" fill="{f.c["lm"]}"/>')
    f.text(280, y, "without a score (mean, bar ends ± one standard deviation)", 12, "dim", anchor="start")
    f.add(
        f'<rect x="640.7" y="{y - 9.3}" width="20.6" height="8.6" rx="3" fill="none" stroke="{f.c["lm"]}" stroke-width="1.4"/>'
    )
    f.text(670, y, "with a score written first (mean)", 12, "dim", anchor="start")
    return f.svg()


# SongBench mean on WildSongBench (192 prompts, the lower-PER song of two per prompt) for models
# with public weights: (model, note, value, kind). "paper" rows are table 2 of the YuE2 paper,
# "ours" rows we measured. YuE2 is the one we measured with the decoder it ships now; the paper's
# own YuE2 number (6.732, earlier decoder) is in docs/RESULTS.md.
QUALITY = (
    ("ACE Music v1 Flash", "measured, Mac release", 6.582, "flash"),
    ("YuE2", "measured, current decoder", 6.494, "ours"),
    ("LeVo 2", "paper", 6.325, "paper"),
    ("MM Music 3", "paper", 6.283, "paper"),
    ("HeartMuLa", "paper", 6.248, "paper"),
    ("Muse", "paper", 6.035, "paper"),
    ("ACE-Step 1.5", "paper", 6.012, "paper"),
    ("DiffRhythm 2", "paper", 5.243, "paper"),
    ("YuE1", "paper", 4.917, "paper"),
    ("SongBloom", "paper", 4.235, "paper"),
)


# Q3O on the same benchmark: Qwen3-Omni's rating of how closely a song follows its description.
# Same layout and sources as QUALITY.
CONTROL = (
    ("ACE Music v1 Flash", "measured, Mac release", 4.791, "flash"),
    ("YuE2", "measured, current decoder", 4.682, "ours"),
    ("ACE-Step 1.5", "paper", 4.581, "paper"),
    ("MM Music 3", "paper", 4.436, "paper"),
    ("Muse", "paper", 4.404, "paper"),
    ("DiffRhythm 2", "paper", 4.087, "paper"),
    ("LeVo 2", "paper", 3.946, "paper"),
    ("YuE1", "paper", 3.730, "paper"),
    ("HeartMuLa", "paper", 3.491, "paper"),
    ("SongBloom", "paper", 3.029, "paper"),
)


def dot_card(theme, rows, label, title, low, high, ticks):
    """One dot per open-weight model on WildSongBench, best first, Flash in orange."""
    f = Figure(560, 500, label, theme)
    left, width, top, step = 214, 280, 62, 39.6
    f.text(16, 24, title, 15, "ink", 600, "start")
    f.text(16, 43, "WildSongBench, 192 prompts, open-weight models, higher is better", 12, "dim", anchor="start")
    bottom = top + len(rows) * step
    for tick in ticks:
        x = left + (tick - low) / (high - low) * width
        f.add(f'<path d="M{x:.1f} {top - 6}V{bottom - 8}" stroke="{f.c["edge"]}" stroke-width="1"/>')
        f.text(x, bottom + 8, tick, 12, "dim")
    for i, (name, note, value, kind) in enumerate(rows):
        y = top + i * step + 10
        x = left + (value - low) / (high - low) * width
        flash = kind == "flash"
        if flash:
            f.add(f'<rect x="8" y="{y - 17}" width="544" height="32" rx="6" fill="{f.c["lm_fill"]}"/>')
        f.text(200, y - 1, name, 13.5, "lm" if flash else "ink", 700 if flash else 600, "end")
        f.text(200, y + 12, note, 10.5, "dim", anchor="end")
        f.add(
            f'<path d="M{left} {y}H{x:.1f}" stroke="{f.c["lm" if flash else "line"]}" stroke-width="1.2" stroke-dasharray="2 3"/>'
        )
        if kind == "paper":
            f.add(
                f'<circle cx="{x:.1f}" cy="{y}" r="5.5" fill="{f.c["panel"]}" stroke="{f.c["dim"]}" stroke-width="1.6"/>'
            )
        else:
            f.add(f'<circle cx="{x:.1f}" cy="{y}" r="{7 if flash else 6}" fill="{f.c["lm" if flash else "dim"]}"/>')
        f.text(
            x + 12,
            y + 4.5,
            f"{value:.3f}",
            13 if flash else 12,
            "lm" if flash else "ink",
            700 if flash else 400,
            "start",
        )
    y = bottom + 34
    f.add(f'<circle cx="24" cy="{y - 4}" r="6" fill="{f.c["dim"]}"/>')
    f.text(36, y, "measured by us", 11.5, "dim", anchor="start")
    f.add(f'<circle cx="150" cy="{y - 4}" r="5.5" fill="{f.c["panel"]}" stroke="{f.c["dim"]}" stroke-width="1.6"/>')
    f.text(162, y, "reported in the YuE2 paper", 11.5, "dim", anchor="start")
    return f.svg()


def quality(theme):
    """SongBench mean: how good the song is as music."""
    label = "SongBench mean on WildSongBench for ten open-weight models; Flash is highest at 6.582"
    return dot_card(theme, QUALITY, label, "Quality: SongBench mean", 4.0, 7.0, (4, 5, 6, 7))


def control(theme):
    """Q3O: how closely the song follows its description."""
    label = "Q3O prompt adherence on WildSongBench for ten open-weight models; Flash is highest at 4.791"
    return dot_card(theme, CONTROL, label, "Control: the song follows its prompt (Q3O)", 3.0, 5.0, (3, 4, 5))


# WSB192 with score. Each row uses the same weights.
PASSES = (1, 2, 3)
SECOND_PASS = (
    ("Quality", "SongBench mean", 3, {1: 6.4633, 2: 6.484, 3: 6.5085}),
    ("Prompt adherence", "Q3O", 3, {1: 4.7868, 2: 4.7409, 3: 4.7562}),
    ("Musicality", "SongBench musicality", 3, {1: 5.6287, 2: 5.6584, 3: 5.6768}),
)


def second_pass(theme):
    """One bar chart, three dimensions: the measured value of each pass count, higher is better.

    Each group uses the same zoom span. Its printed range makes the truncated baseline explicit.
    """
    label = (
        "One, two and three passes through the recurrent block with the same weights: SongBench mean, Q3O "
        "prompt adherence and SongBench musicality"
    )
    f = Figure(1000, 356, label, theme)
    left, right, base, tallest = 20, 980, 280, 200
    styles = {
        1: dict(fill=f.c["dim"], stroke=f.c["dim"], ink="dim", weight=400),
        2: dict(fill=f.c["lm"], stroke=f.c["lm"], ink="lm", weight=700),
        3: dict(fill=f.c["lm"], stroke=f.c["lm"], ink="ink", weight=400, opacity=0.4),
    }
    f.text(left, 20, "Passes through the recurrent block, same weights; higher is better", 12.5, "ink", 600, "start")
    f.text(left, 38, "Zoomed axes: each group spans 0.12 points. Ranges are shown below.", 11.5, "dim", anchor="start")
    group = (right - left) / len(SECOND_PASS)
    bar, gap = 72, 14
    axis_starts = {"SongBench mean": 6.40, "Q3O": 4.70, "SongBench musicality": 5.57}
    span = 0.12
    for column, (name, measure, digits, values) in enumerate(SECOND_PASS):
        middle = left + group * (column + 0.5)
        shown = [n for n in PASSES if n in values]
        first = middle - (len(shown) * bar + (len(shown) - 1) * gap) / 2
        floor = axis_starts[measure]
        assert all(floor <= v <= floor + span for v in values.values())
        f.add(f'<path d="M{middle - group / 2 + 24:.1f} {base}H{middle + group / 2 - 24:.1f}" stroke="{f.c["line"]}" stroke-width="1"/>')
        for i, n in enumerate(shown):
            value, s = values[n], styles[n]
            x, height = first + i * (bar + gap), (value - floor) / span * tallest
            f.add(
                f'<rect x="{x:.1f}" y="{base - height:.1f}" width="{bar}" height="{height:.1f}" rx="3" '
                f'fill="{s["fill"]}" fill-opacity="{s.get("opacity", 1)}" stroke="{s["stroke"]}" stroke-width="1.4"/>'
            )
            f.text(x + bar / 2, base - height - 8, f"{value:,.{digits}f}", 13, s["ink"], s["weight"])
        f.text(middle, base + 22, name, 13.5, "ink", 600)
        f.text(middle, base + 40, f"{measure} · {floor:.2f}–{floor + span:.2f}", 11.5, "dim")
    y = 346
    x = left
    names = {1: "one pass", 2: "two passes, as Flash runs", 3: "three passes"}
    # The legend names only the pass counts that have bars.
    for n in [n for n in PASSES if any(n in row[3] for row in SECOND_PASS)]:
        words = names[n]
        s = styles[n]
        f.add(f'<rect x="{x}" y="{y - 11}" width="22" height="12" rx="3" fill="{s["fill"]}" fill-opacity="{s.get("opacity", 1)}" stroke="{s["stroke"]}" stroke-width="1.4"/>')
        f.text(x + 30, y, words, 12, "dim", anchor="start")
        x += 48 + len(words) * 6.0
    return f.svg()


# WildSongBench overall index and time to first audio for a ~180 s song, as tabulated in
# docs/RESULTS.md ("Quality and speed overview"). Overall = mean of the YuE2 Appendix A.4 quality
# and alignment indices. Flash is the best of its eight measured recipes per metric; YuE2 is our
# re-measurement with its released default VAE. (name, overall index, seconds, kind, source)
def main():
    folder = Path(__file__).parent
    for name, draw in (
        ("loop", loop),
        ("pipeline", pipeline),
        ("processes", processes),
        ("speed", speed),
        ("quality", quality),
        ("control", control),
        ("second-pass", second_pass),
    ):
        for theme in THEMES:
            (folder / f"{name}-{theme}.svg").write_text(draw(theme), encoding="utf-8")


if __name__ == "__main__":
    main()
