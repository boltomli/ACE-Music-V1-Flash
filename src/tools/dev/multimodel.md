# Checking the local music models

Start with the [installation guide](../../../docs/INSTALL.md#models). The CLI, desktop and service use the same [file manifest](../../../acemusic/data/addons.json) and [recipe selection](../../crates/acemusic/src/addons.rs). Preview the download with `acemusic download --model ace-step-1.5 --dry-run --json`. The default 4B LM, XL SFT DiT, text encoder and official VAE require 18.58 GiB in an empty folder. ScragVAE is an optional, separate download.

## Where to look

| Model | Execution path | Check |
| --- | --- | --- |
| Flash | [Streaming workers](../../../acemusic/pipeline.py) and [timeline](../../../acemusic/timeline.py) | Verify streaming and whole-song playback with the default 16 midpoint steps. |
| YuE2 | [Native model and decoder](../../../acemusic/backend/yue2/) | Check whole-song output for melody with chords, melody alone and direct audio. For automatic length, verify that the end token stops generation before the configured limit. |
| ACE-Step 1.5 | [LM, DiT and streaming](../../../acemusic/backend/step15/) | Check Turbo and SFT independently. The LM uses no CFG. Turbo uses 8 steps without guidance. SFT uses 50 steps and guidance 7. |
| ACE-Step 1.0 | [Text encoder, DiT and audio decoder](../../../acemusic/backend/step10/) | This model renders the whole song. With automatic duration the seed controls the length. |

On Apple silicon all four can share the managed MLX environment. [Runtime selection](../../crates/acemusic/src/runtime.rs) checks verified interpreters before installing dependencies. The 1.5 vLLM environment includes the 1.5 PyTorch dependencies, so Transformers can reuse it when the dedicated environment is absent. Only a supported backend selection enables vLLM.

## Acceptance checks

1. Inspect an empty folder and an existing installation. Confirm that a second download plans zero bytes. Test a partial download, a missing runtime and an offline restart separately. Verify that the quick switch lists only usable combinations and that cancelling leaves the running service unchanged.
2. Hold the description, lyrics and seed fixed across models. Use a full song for listening. Compare an automatic run with an explicit duration. Record the backend, precision, device, weights and memory policy for each run.
3. For a 1.5 cover, use the same recording, lyrics and seed for whole and streamed output. Verify source codes and continuous source conditioning. Pause after the first window, resume and compare the published PCM prefix byte for byte. The completed checkpoint should omit the temporary source latent.
4. Match loudness on listening copies. Whole output uses a global peak and streaming keeps the decoder gain. Check vocals, rhythm, joins and the ending. To isolate VAE differences, decode identical DiT latents with both decoders. Changing the VAE for a full cover can also change the source encoding.
5. Run the [repository checks](../../../AGENTS.md). The [1.5 replay](step15_stream.py) and [LM event adapter](step15_stream_lm.py) are used by the streaming tests. Keep private evaluation prompts and recordings outside the release.
