---
name: covers-and-remixes
description: Before you change a song that is there: covers, remixes, another tempo, retakes, one bad line, other words, longer or shorter
---
# Changing a song that is there

Every tool here makes a new song. The original stays as it is.

| Wish | Tool |
| --- | --- |
| Same melody and words, another style or tempo | remix_song |
| Same melody, new arrangement, perhaps new words | make_song with 'cover' |
| The chorus stronger, the verses softer | remix_song with the old style in the description and notes in the tags, such as [Chorus - Full Band, Belted]. If the song cannot be remixed, make_song with the same words, and say that the melody changes |
| The beginning is good, the rest is not | retake_song from that second on |
| One line or part is bad, or other words there | replace_part |
| A few seconds more, or a part taken out | replace_part |
| The same wish, another try | make_song with the same text |
| A paused song | continue_song |

## Which model can do it
- Flash does all of these.
- ACE-Step 1.5 makes covers straight from the recording, without a score. It has no remix, retake or replaced parts.
- YuE2 makes covers from the melody. ACE-Step 1.0 makes new songs only.
- Online, only V1.1 Preview makes covers. Remixes, retakes and replaced parts need Flash on this computer.
- Flash, YuE2 and V1.1 Preview follow the song's score. A song made with a score has one. Any other song, also an upload, is transcribed first, which needs SheetSage2. Its licence is non-commercial, and the user has to request access to its two models on Hugging Face.

If the model in use cannot do it and Flash is installed, say so and change to Flash with use_model.

## Remix
The description is followed word for word, so name everything the new style needs, and what has to go:
"Liquid drum and bass, chopped breakbeats, deep reese bass, airy pads, no guitars, female vocal, 174 BPM."
- The melody keeps the nearest pace: a song at 74 BPM becomes one at 174 with a melody sung at 87.
- Another tempo changes the length.
- 'melody_only', if your tool has it, leaves the chords to the model, for a result further from the original.
- 'instrumental' gives the melody to an instrument.
- An upload has no lyrics until somebody writes them down. Without them the remix has no words.

## Cover
Describe the new style, voice and instruments only. The cover is as long as the original and keeps its lyrics unless you give others. New words need the same number of lines, with about as many syllables in each, so that they fit the melody.

## Retake
Choose the cut a moment before the place where it goes wrong, best at the end of a phrase. Other lyrics or another description apply to the part that is written again. A stopped song can go on this way too.

## Replace a part
- Start where the line starts, and end where it ends. transcribe_song gives the words of a separated song with their times.
- To change words, give the lyrics of the whole song with only that line changed.
- A part cannot start at the very beginning, because the model needs music to go on from.
- 'from' and 'to' at the same second with a 'length' insert music there. A 'length' of 0 cuts the part out.
- Everything outside the part stays the original, except for a short blend at the joins.

## Uploaded songs
The user uploads a song on the page. For a retake or a replaced part it needs a description and the audio encoder (4.4 GB). The program then works with an estimate of the recording, and what is newly written may sound a little different.

## When it is not right yet
Another try costs less than another plan: make a second take with the same words before you change the description. After two tries that miss in the same way, change one thing, such as the instruments or the length of a line. When the user calls a version better, go on from that one.
