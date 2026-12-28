"""Windowed ACE-Step 1.5 decoding from a 5 Hz code stream."""

from dataclasses import dataclass

import numpy as np

from ...timeline import FRAME_RATE, SAMPLES_PER_FRAME, Timeline, Window
from .. import step15
from .audio import decode_latents, run_diffusion, torch_cover, whole_length

# All starts align with both the five-frame detokenizer and two-frame DiT patches.
FRAMES_PER_CODE = FRAME_RATE // step15.RATE
# A fixed gain leaves headroom for peaks that arrive after playback starts.
OUTPUT_GAIN = 0.45
# The DiT sees the song from its start: see ``Decoder``. 600 seconds is the longest song.
FIRST, HOP, CONTEXT, HISTORY = 14, 20, 8, 600
# The last words of a window are sung without knowing what follows, so the next window
# makes them again. They are inside CONTEXT, which is not published before that.
REDO = 4 * FRAME_RATE
FADE = 16


@dataclass(frozen=True)
class StepWindow(Window):
    hold: int
    history: int

    @property
    def skip(self):
        """Previously published frames needed by DiT but not by the VAE."""
        return max(0, self.overlap - self.hold)

    @property
    def stable_pcm_end(self):
        return (self.end if self.final else self.end - self.hold) * SAMPLES_PER_FRAME


class StepTimeline(Timeline):
    """Keep Flash's locked prefix, PCM validation and single publication per sample."""

    latent_dim = 64
    codec_tails = (0,)

    def __init__(self, first=FIRST, hop=HOP, context=CONTEXT, history=HISTORY):
        super().__init__()
        if not 2 <= context < first or hop <= 0 or any(n % 2 for n in (first, hop, context)):
            raise ValueError("Use even seconds, with 2 <= context < first and hop > 0")
        if history < context or history % 2:
            raise ValueError("DiT history must cover the overlap and be an even number of seconds")
        self.first = first * FRAME_RATE
        self.hop = hop * FRAME_RATE
        self.context = context * FRAME_RATE
        self.history = history * FRAME_RATE
        self.redo = min(REDO, self.context // 2)

    def next_window(self, available, closed):
        """Count received 5 Hz codes, but use 25 Hz coordinates throughout the timeline."""
        frames = available * FRAMES_PER_CODE
        previous = len(self.latent)
        # Every window costs as much as the whole song, so each one doubles what is made.
        target = previous + max(self.hop, previous) if previous else self.first
        if frames <= previous or (frames < target and not closed):
            return None
        end = min(frames, target)
        overlap = min(previous, self.history)
        return StepWindow(
            previous - overlap,
            end,
            overlap,
            min(overlap, self.redo),
            closed and end == frames,
            self.context,
            self.history,
        )

    def fade_weights(self, window, samples):
        # Blend where both VAE calls have matching left and right neighbours.
        # The new window owns the editable tail, including the regenerated frames.
        locked = window.locked - window.skip
        margin = locked // 3
        start, stop = margin * SAMPLES_PER_FRAME, (locked - margin) * SAMPLES_PER_FRAME
        weight = np.ones((samples, 1), np.float32)
        weight[:start] = 0
        weight[start:stop] = np.linspace(0, 1, stop - start, dtype=np.float32)[:, None]
        return weight


class Decoder:
    """Make a window as part of the whole song.

    The text names the song's length and holds all of its lyrics. Given only the frames
    whose codes exist, the DiT sings the rest of the lyrics in them too. So it always gets
    the full length: codes as far as they exist, then silence, which is what the release
    puts where it has no codes (text to music) or makes a passage again (repaint).
    A request that already holds all ``codes`` needs no silence.
    """

    def __init__(self, pipe, params, request, cancelled=None, *, progress=None):
        self.progress = progress
        import torch

        self.pipe, self.params, self.request = pipe, params, request
        self.history = []
        self.cancelled = cancelled
        # The requested duration is known before sampling. Draw noise once on the
        # absolute timeline, exactly as in an offline run with this seed.
        self.noise = pipe.prepare_latents(
            1,
            request["metadata"]["duration"],
            pipe.transformer.dtype,
            pipe.transformer.device,
            generator=torch.Generator(device="cpu").manual_seed(request["seed"]),
        )
        if "source_latent" in request:
            # Blend once on the absolute timeline so overlapping frames agree.
            cover = torch_cover(params, request, self.noise)
            self.noise = cover["latents"]
            self.params = dict(params, timesteps=cover["timesteps"], num_inference_steps=len(cover["timesteps"]))

    def decode(self, latent):
        # Keep the VAE's native gain. The offline pipeline normalizes to a global
        # peak, which would pump the volume if done independently in each window.
        return decode_latents(self.pipe.vae, latent, self.cancelled)

    def __call__(self, window, codes):
        import torch

        with torch.inference_mode():
            return self.render(window, codes)

    def render(self, window, codes):
        import torch

        following = []

        def keep_context(pipe, index, timestep, values):
            # Carry the actual solver state at each noise level. Both Turbo and
            # SFT keep the original scheduler, guidance, and timesteps.
            if self.cancelled and self.cancelled():
                raise InterruptedError
            state = values["latents"]
            if window.overlap:
                old = self.history[index]
                state[:, : window.locked] = old[:, : window.locked]
                if index == self.params["num_inference_steps"] - 1:
                    seam = slice(window.locked, min(window.overlap, window.locked + FADE))
                    tail = state[:, seam]
                    fade = torch.linspace(0, 1, tail.shape[1], device=state.device, dtype=state.dtype)
                    tail.copy_(torch.lerp(old[:, seam], tail, fade[:, None]))
            if not window.final:
                following.append(state[:, max(0, length - window.history) : length].clone())
            if self.progress:
                self.progress(index + 1, self.params["num_inference_steps"])
            return values

        length = window.end - window.start
        if len(codes) * FRAMES_PER_CODE != length:
            raise ValueError("Music codes do not cover the window")
        if "codes" in self.request:
            codes = self.request["codes"][window.start // FRAMES_PER_CODE :]
        noise = self.noise[:, window.start :].clone()
        with whole_length(self.pipe, noise.shape[1]):
            latent = run_diffusion(
                self.pipe,
                self.params,
                keep_context,
                **step15.audio_conditions(self.request, codes),
                latents=noise,
                output_type="latent",
            ).audios[:, :length]
        self.history = following
        return latent[0].float().cpu().numpy(), self.decode(latent[:, window.skip :])


class LiveCodes:
    """Rebuild the window history on resume, without publishing any packet twice."""

    def __init__(self, session, total):
        self.session = session
        self.total = total
        self.codes = []
        self.saved = session.state.get("stream_prefix", [])

    def push(self, code):
        if self.session.cancelled.is_set():
            raise InterruptedError
        index = len(self.codes)
        if index >= self.total:
            raise ValueError("Too many music codes")
        if index < len(self.saved) and self.saved[index] != code:
            raise ValueError("Cannot resume because the LM changed the saved music prefix")
        self.codes.append(code)
        # Wait for the LM result to be validated before publishing the final packet.
        if len(self.codes) < self.total:
            self.consume(code)

    def finish(self, codes):
        if not self.codes:
            # Staged inference and a paused final decode already have all the codes.
            for code in codes:
                self.push(code)
        if self.codes != codes or len(codes) != self.total:
            raise ValueError("Live music codes disagree with the final sequence")
        self.consume(codes[-1])

    def consume(self, code):
        raise NotImplementedError

    def publish(self, offset, pcm):
        session = self.session
        if session.cancelled.is_set():
            raise InterruptedError
        if offset + len(pcm) <= session.timeline.committed:
            return
        if offset != session.timeline.committed:
            raise ValueError("Stream does not align with the saved PCM boundary")
        if "codes" not in session.state:
            session.state["stream_prefix"] = self.codes.copy()
        session.append(offset, pcm)
        session.timeline.committed += len(pcm)
        if len(self.codes) < self.total:
            session.save()


class CodeStream:
    """Decode on the LM thread so the two models never compete for device work."""

    def __init__(self, total, timeline, decode, publish):
        self.total = total
        self.timeline = timeline
        self.decode = decode
        self.publish = publish
        self.codes = []

    def push(self, code):
        if type(code) is not int or not 0 <= code < step15.CODEBOOK or len(self.codes) >= self.total:
            raise ValueError("Unexpected ACE-Step music code")
        self.codes.append(code)
        window = self.timeline.next_window(len(self.codes), len(self.codes) == self.total)
        if window is None:
            return
        start = window.start // FRAMES_PER_CODE
        latent, pcm = self.decode(window, self.codes[start:])
        offset, packet = self.timeline.accept(
            window, latent, pcm, codec_tail=0, pcm_start=window.skip * SAMPLES_PER_FRAME
        )
        self.publish(window, offset, packet)

    def finish(self):
        if len(self.codes) != self.total or self.timeline.committed != self.total * FRAMES_PER_CODE * SAMPLES_PER_FRAME:
            raise ValueError("Incomplete LM stream")
        return self.codes


def stream(source, total, timeline, decode, publish):
    """Replay a saved sequence through the same path as live callbacks."""
    receiver = CodeStream(total, timeline, decode, publish)
    for code in source:
        receiver.push(code)
    return receiver.finish()
