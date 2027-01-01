"""Where the language model of YuE2 or ACE-Step 1.5 runs, with how many bits and how much memory.

vLLM writes the tokens where it runs, in Flash's worker process (``song_worker``), and PyTorch
otherwise. The card is shared with the audio models, which PyTorch runs. On smaller cards the
weights are INT8 or INT4 (``quantize``). Where the card cannot hold both, vLLM leaves it between
songs: it sleeps, with its weights in the computer's memory, or it ends where it cannot sleep
(Windows, or too little memory).
"""

import gc
import importlib.util

from .song_checkpoint import GIB
from .song_worker import SongWorker, command
from ..host.logging_setup import get_logger

# What vLLM takes beside the weights and the cache: the CUDA contexts of its two processes, the
# captured graph and the memory of one prefill. Measured with YuE2 and ACE-Step 1.5's 4B model.
OVERHEAD = int(1.25 * GIB)
# What PyTorch keeps on the card beside its models once it has worked.
LEFT_BEHIND = GIB // 2
# The context grows in steps of this many tokens.
STEP = 256
# Memory the computer keeps for everything else while the weights of a sleeping engine wait in it.
SPARE_RAM = 6 * GIB
log = get_logger("song-lm")


def available(device=None):
    """Whether vLLM is installed and ``device`` is the GPU that it would use."""
    if importlib.util.find_spec("vllm") is None or str(device or "auto") not in ("auto", "cuda", "cuda:0"):
        return False
    import torch

    return torch.cuda.is_available()


class SongLM:
    """Writes the tokens of one song at a time and leaves the card where the audio needs it.

    ``runtime`` is what the person chose: "vllm", another name for PyTorch, or None for vLLM
    where it runs. ``bits`` is the width of the weights, ``cache`` and ``share`` are vLLM's memory
    where somebody set them by hand. The worker writes its diagnostics to lm.log in ``logs``.
    ``make_room`` takes the audio models off the card: PyTorch has the weights in 16 bits, and there
    may be no room for them beside the audio where vLLM has narrower ones.
    """

    def __init__(
        self, checkpoint, device, *, logs, runtime=None, bits=None, leaves=False, cache=None, share=None, make_room=None
    ):
        self.checkpoint = checkpoint
        self.device = device
        self.logfile = logs / "lm.log"
        self.demanded = runtime == "vllm"
        if self.demanded and not available(device):
            raise ValueError("vLLM is not installed here or cannot use this device")
        self.fast = self.demanded or (runtime is None and available(device))
        self.cache, self.share = cache, share
        self.context = 0
        self.worker = self.model = None
        self.sleeps, self.sleepless = False, False
        self.chosen = bits
        self.bits, together = self.width(bits)
        self.leaves = leaves or not together
        self.make_room = make_room

    @property
    def backend(self):
        return "vllm" if self.fast else "transformers"

    def width(self, chosen=None):
        """The bits of a weight, and whether the card then holds the audio models at work as well.

        The most precise width that lets both stay on the card. Where none does, INT8: it writes
        almost the same tokens as BF16 and is moved to and from the card in half the time. INT4
        is for cards that INT8 does not fit on.
        """
        if not self.fast:
            return 16, self.fits(16, self.checkpoint.audio)
        for bits in (chosen,) if chosen else (16, 8):
            if self.fits(bits, self.checkpoint.audio):
                return bits, True
        return chosen or (8 if self.fits(8) else 4), False

    def fits(self, bits, audio=0):
        """Whether the card has the memory for the language model, beside ``audio`` bytes."""
        import torch

        device = torch.device("cuda" if self.device in (None, "auto") else self.device)
        if device.type != "cuda" or not torch.cuda.is_available():
            return True
        total = torch.cuda.get_device_properties(device).total_memory
        cache = self.checkpoint.longest * self.checkpoint.token()
        need = self.checkpoint.size(bits) + cache + OVERHEAD + (audio or LEFT_BEHIND)
        # The desktop and other programs use the card as well.
        return need <= 0.95 * total

    def plan(self, free, total):
        """vLLM's context, the cache for it in bytes and its share of the card.

        Where other programs left too little room, the weights get narrower, unless somebody
        chose their width.
        """
        size, token = self.checkpoint.size(self.bits), self.checkpoint.token()
        # vLLM divides the cache into blocks and keeps some for itself, so it gets more than the
        # context needs, which is a whole number of steps.
        spare = STEP * token
        room = (self.cache or free - size - OVERHEAD) - spare
        context = min(self.checkpoint.longest, int(room) // token // STEP * STEP)
        if context < self.checkpoint.shortest:
            if self.bits > 4 and not self.chosen:
                self.bits //= 2
                return self.plan(free, total)
            need = size + OVERHEAD + spare + self.checkpoint.shortest * token
            raise RuntimeError(f"vLLM needs {need / GIB:.1f} GiB of graphics memory; {free / GIB:.1f} GiB are free")
        if self.leaves and not self.cache:
            # The audio models leave something behind on the card after the first song.
            context = max(self.checkpoint.shortest, min(context, int(room - LEFT_BEHIND) // token // STEP * STEP))
        cache = self.cache or context * token + spare
        # vLLM only checks that this share is free, after its processes took their own part.
        return context, cache, self.share or min(0.98, (size + cache) / total)

    def start(self):
        import torch

        torch.cuda.empty_cache()
        self.context, cache, share = self.plan(*torch.cuda.mem_get_info(0))
        self.sleeps = self.leaves and not self.sleepless and self.can_sleep()

        def started():
            options = dict(bits=self.bits, context=self.context, cache=cache, share=share, sleeps=self.sleeps)
            worker = SongWorker(command(self.checkpoint, **options), self.logfile)
            worker.start()
            return worker

        try:
            self.worker = started()
        except Exception as error:
            if not self.sleeps:
                raise
            log.warning("vLLM did not start with its sleep mode ({}). It ends after every song instead", error)
            # Loading takes more memory with it. The next song does not try that again.
            self.sleeps, self.sleepless = False, True
            self.worker = started()
        log.info("{} in vLLM with {}-bit weights, for {} tokens", self.checkpoint.name, self.bits, self.context)

    def can_sleep(self):
        try:
            import psutil
            from vllm.device_allocator.cumem import cumem_available
        except (ImportError, OSError, AssertionError):
            return False
        return cumem_available and psutil.virtual_memory().available > self.checkpoint.size(self.bits) + SPARE_RAM

    def wake(self):
        """Have vLLM ready on the card. Whether it is; where it cannot run, PyTorch takes over."""
        if not self.fast:
            return False
        try:
            if self.worker is not None and not self.worker.running:
                log.warning("the language model's process has ended; starting it again")
                self.close()
            if self.worker is not None and self.worker.asleep:
                import torch

                # What PyTorch has kept of the models that left the card.
                torch.cuda.empty_cache()
                try:
                    self.worker.sleep(False)
                except Exception as error:
                    # Something else took its place on the card. A new engine fits into what is left.
                    log.info("vLLM starts again, for it could not wake up: {}", error)
                    self.close()
            if self.worker is None:
                self.start()
            return True
        except Exception as error:
            self.close()
            if self.demanded:
                raise
            self.fast = False
            self.bits, together = self.width()
            self.leaves = self.leaves or not together
            log.opt(exception=error).warning(
                "vLLM cannot run {} here, so PyTorch writes its songs, more slowly: {}", self.checkpoint.name, error
            )
            return False

    @property
    def away(self):
        """Whether nothing is on the card, so that the next song has to load the model first."""
        return (self.worker is None or self.worker.asleep or not self.worker.running) and self.model is None

    def ready(self, tokens=0):
        """Have vLLM on the card with room for that many. Where it has not, PyTorch writes the song."""
        # PyTorch goes on with a song that it has begun.
        if self.model is not None or not self.wake():
            return False
        if tokens <= self.context:
            return True
        log.info("this song needs a longer context than vLLM has room for here; PyTorch writes it")
        self.step_aside()
        return False

    def load(self, tokens=0):
        """Load what will write the songs before the first one, or one song of that many tokens."""
        if not self.ready(tokens) and self.checkpoint.pytorch:
            self.pytorch()

    def write(self, prompt, sampling, on_tokens=None, cancelled=None):
        """The tokens after ``prompt``, or None where PyTorch has to write them.

        ``on_tokens`` gets them as they come.
        """
        if not self.ready(len(prompt) + sampling.max_tokens):
            return None
        # A service that ends closes this from another thread while a song is being written.
        worker = self.worker
        try:
            return worker.write(prompt, sampling, on_tokens, cancelled)
        finally:
            if not worker.running:
                # Its engine failed. The next song starts a new one rather than asking this one.
                self.close()

    def pytorch(self):
        """The model for PyTorch, loaded when it is needed. vLLM is not on the card then."""
        if self.model is None:
            if self.make_room is not None and not self.fits(16, self.checkpoint.audio):
                self.make_room()
            self.model = self.checkpoint.pytorch()
        return self.model

    def rest(self):
        """Leave the card to the audio models until the next song."""
        if self.model is not None and (self.leaves or self.fast):
            # Where vLLM writes the songs, this was one that is too long for it.
            self.model = None
            gc.collect()
        if self.leaves:
            self.step_aside()

    def step_aside(self):
        """Take vLLM off the card: asleep where it can sleep, and ended otherwise."""
        if self.worker is not None and self.sleeps and self.worker.running:
            try:
                self.worker.sleep(True)
                gc.collect()
                return
            except Exception as error:
                log.warning("vLLM could not leave the card and ends instead: {}", error)
        self.close()

    def close(self):
        worker, self.worker, self.model = self.worker, None, None
        if worker is not None:
            worker.close()
        gc.collect()
