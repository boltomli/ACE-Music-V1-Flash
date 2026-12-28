"""ACE-Step 1.0 inference modules adapted from ace-step/ACE-Step (Apache-2.0).

Source revision 74121a5d8a9af2fd651ba70869e78868442f6329. The transformer,
attention, lyric encoder and vocabulary retain the release layout and weights.
Imports are relative. The vocoder is decode-only and omits the training mel
frontend, so inference needs neither librosa nor torchaudio. See LICENSE.txt.
"""
