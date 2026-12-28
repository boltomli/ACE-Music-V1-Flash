"""The Hissyfilter's place in the audio worker, shared by the PyTorch and MLX networks.

A network supplies ``apply_filter(audio, strength)`` for [samples, 2] of any length and
``join(pieces)``.
"""

RATE = 48_000
FRAME = 1920
# The network sees 0.68 s to each side: 64 STFT hops and half a window. Audio closer than MARGIN
# to a cut was computed from missing context, so it is computed again or thrown away.
MARGIN = RATE * 3 // 4
FADE = RATE // 2
# 10 s at a time: memory grows with this length, not with the song.
CHUNK = RATE * 10


def spans(total):
    """``(start, end)`` of each pass over a long recording; neighbours share two margins and a fade."""
    result, start = [], 0
    while True:
        end = min(total, start + CHUNK)
        start = max(0, end - CHUNK)  # a short tail reaches back instead
        result.append((start, end))
        if end == total:
            return result
        start += CHUNK - 2 * MARGIN - FADE


class FilteredDecoder:
    """The audio decoder with the filter behind it, for one strength.

    A window is decoded from ``MARGIN`` before the first wanted sample, and the first piece is held
    back by the same amount, so a published sample never depends on where the decoder stopped.
    """

    def __init__(self, decoder, model, strength):
        self.decoder, self.model, self.strength = decoder, model, strength

    def iter_pcm(self, latent, *, start_sample=0):
        total = len(latent) * FRAME
        origin = max(0, start_sample - MARGIN)
        pieces, held, position = [], origin, start_sample
        for piece in self.decoder.iter_pcm(latent, start_sample=origin):
            pieces.append(piece)
            held += len(piece)
            # Whole frames: the first packet is saved with the latent that covers it.
            stable = held if held == total else (held - MARGIN) // FRAME * FRAME
            if stable > position:
                filtered = self.model.apply_filter(self.model.join(pieces), self.strength)
                yield filtered[position - origin : stable - origin]
                position = stable

    def decode(self, latent, *, start_sample=0):
        origin = max(0, start_sample - MARGIN)
        audio = self.decoder.decode(latent, start_sample=origin)
        if start_sample == len(latent) * FRAME:
            return audio[:0]
        return self.model.apply_filter(audio, self.strength)[start_sample - origin :]


def lazy(load):
    """A function from ``(decoder, strength)`` to a filtered decoder; loads the weights once."""
    model = None

    def wrap(decoder, strength):
        nonlocal model
        if model is None:
            model = load()
        return FilteredDecoder(decoder, model, strength)

    return wrap
