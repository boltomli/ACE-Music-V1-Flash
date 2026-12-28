"""What a music video draws from a saved song."""

import base64
import json
from pathlib import Path
import tempfile
import unittest

import numpy as np

from acemusic.timeline import SAMPLES_PER_FRAME
from acemusic.visuals import latent_picture, model_data


class Visuals(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)

    def save(self, state, frames, **arrays):
        metadata = json.dumps({"state": state, "committed": frames * SAMPLES_PER_FRAME})
        np.savez(self.folder / "state.npz", metadata=metadata, **arrays)

    def test_tokens_latent_and_score_end_with_the_audio(self):
        latent = np.random.default_rng(0).normal(size=(40, 128)).astype(np.float32)
        self.save({"music_tokens": list(range(40)), "abc": " X:1\nK:C\nC| \n"}, 30, latent=latent)
        data = model_data(self.folder, "state.npz")
        self.assertEqual(data["tokens"], list(range(30)))
        self.assertEqual(data["abc"], "X:1\nK:C\nC|")
        self.assertEqual((data["latent"]["rows"], data["latent"]["frames"]), (128, 30))
        self.assertEqual(len(base64.b64decode(data["latent"]["data"])), 128 * 30)
        json.dumps(data)

    def test_the_first_packet_stands_in_until_the_song_has_its_own_latent(self):
        self.save({}, 4, latent=np.empty((0, 128), np.float32), first_packet_latent=np.ones((6, 128), np.float32))
        data = model_data(self.folder, "state.npz")
        self.assertEqual((data["tokens"], data["latent"]["frames"]), ([], 4))

    def test_uploads_and_other_models_have_empty_fields(self):
        empty = {"rate": 25, "tokens": [], "latent": None, "abc": ""}
        self.assertEqual(model_data(self.folder, None), empty)
        self.assertEqual(model_data(self.folder, "gone.npz"), empty)
        self.save(None, 0)
        self.assertEqual(model_data(self.folder, "state.npz"), empty)

    def test_channels_that_move_together_are_neighbours(self):
        time = np.linspace(0, 20, 200)
        slow, fast = np.sin(time), np.sin(7 * time)
        # Four channels, two of each movement, interleaved in the file.
        picture = latent_picture(np.stack([slow, fast, slow * 0.5, fast * 0.9], axis=1))
        likeness = np.corrcoef(picture.astype(float))
        self.assertGreater(likeness[0, 1], 0.99)
        self.assertGreater(likeness[2, 3], 0.99)
        self.assertLess(abs(likeness[1, 2]), 0.5)


if __name__ == "__main__":
    unittest.main()
