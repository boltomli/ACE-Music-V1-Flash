---
name: voices-and-stems
description: Before you take a song apart, change or clone a voice, have other words sung, or write down lyrics or notes
---
# Stems, voices and words

## Take a song apart
separate_song splits a finished song, made here or uploaded, into stems. They are kept with the song, so once is enough. This comes before everything else on this page, because all of it works on the vocal alone.

| Model | Stems | Licence |
| --- | --- | --- |
| HTDemucs (62 MB) | vocals, drums, bass, other | MIT |
| HTDemucs 6s (42 MB) | the same, guitar and piano | MIT |
| BS-RoFormer SW (188 MB) | the same six | not stated by its publisher |
| Mel-RoFormer (252 MB) | as its checkpoint defines | MIT |
| DeFormer (610 MB) | 12, down to strings, wind and keys | non-commercial |

HTDemucs is quick and right for most wishes. DeFormer is slow, above all on a Mac. For a karaoke version or an instrumental, use everything but the vocals: in a project, place the stems you want and leave the others out.

## Another voice, the same singing
change_voice keeps the melody, the words, the timing and the accompaniment, and gives the vocal the voice of a reference: the vocal of another song that has been separated. About 30 seconds of clear singing are enough, and nothing is trained.
- SoulX-Singer SVC (1.6 GB, Apache-2.0) is the first choice. Seed-VC (3.1 GB, GPL-3.0) is the other.
- 'pitch' moves the singing by semitones: 12 from a low to a high voice, -12 back, and nothing between similar voices.
- It takes minutes. Say so before you begin.

## Other words on the same melody
sing_words sings new lyrics on the notes of the vocal, in the voice of a reference.
- It sings Mandarin, and vocables such as oh, yeah or la. For any other language say so, and offer replace_part with changed lyrics instead, which works in the languages of the music model.
- It needs SoulX-Singer SVS (1.2 GB) and ROSVOT (0.5 GB), which reads the notes.
- Keep the number of lines and about the number of syllables of the original.
- It has to know which words the reference sings: from that song's lyrics, or from transcribe_song.

## Write down words or notes
transcribe_song writes down what is sung, with times. Qwen3-ASR hears 30 languages and Chinese dialects (3.6 GB, or 2.3 GB for the small one, which makes more mistakes).
With 'what' set to "notes" it writes down notes as a MIDI file: those of a voice with ROSVOT, those of instruments and drums with dettato (75 MB, Apache-2.0) or MuScriptor (non-commercial).

## A voice for a new song
A song that does not exist yet needs none of this. Describe the voice in the description: register, colour and manner, such as "deep warm male baritone, close and half spoken". To have the singer of one song sing a new one, give make_song that song as 'voice'. This needs Flash and the audio encoder, and the result is a likeness.

## Whose voice
A voice belongs to a person. For a voice from the user's own recordings or of somebody they know, ask once whether that person agrees. Do not imitate the voice of a known singer, and offer a voice described in words instead. A voice that the program made up needs no question. The licence of a model also holds for what it makes: name it when the user wants to sell the result.

## In what order
1. list_models or the lines on how things stand tell which of these models are installed.
2. Install what is missing, only what this wish needs.
3. separate_song for the song, and for the reference when its voice comes from a song.
4. Then the tool for the wish. Only one of them runs at a time.
