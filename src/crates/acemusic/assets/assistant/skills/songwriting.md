---
name: songwriting
description: Before you write a new song: descriptions, tags, lyrics in any language, instrumentals, length, tempo, several versions
---
# Writing a song

make_song takes a description and lyrics. Together they may have 4,096 characters. The model first plans tempo, key, metre, length and language from both, and the song follows that plan.

## The description
Always in English, also for songs in other languages. One to three sentences, about 100 to 400 characters, in this order of effect:
1. Genre, precisely: "bossa nova", "synthwave", "melodic techno", not "electronic".
2. Voice: "soft female vocal", "male tenor, belted chorus", "gospel choir behind the hook".
3. The instruments that carry it: "fingerpicked guitar, upright bass, brushed drums".
4. Mood and how it grows: "intimate verses, wide hopeful final chorus".
5. Sound: "lo-fi, vinyl crackle", "clean modern mix".
6. Tempo in BPM, and a key if one is wanted. They are hints, not guarantees.

Good: "Warm indie folk, fingerpicked guitar, soft double bass and brushed drums, close female vocal, quiet verses and a wide hopeful chorus, 84 BPM."
Weak: "A beautiful emotional song, slow but energetic, like a famous singer." It says nothing that is heard, contradicts itself and names somebody.

## Lyrics
- Each section under a tag on its own line: [Intro], [Verse 1], [Pre-Chorus], [Chorus], [Bridge], [Breakdown], [Guitar Solo], [Final Chorus], [Outro].
- A short note in the tag shapes that part: [Verse 1 - Whispered Vocal, Piano Only], [Chorus - Full Band, Stacked Harmonies]. Notes in English.
- Two singers: say so in the description, "duet of a male and a female voice", and in the tags who sings: [Verse 1 - Male Vocal], [Chorus - Duet, Harmonies].
- A tag without lines is an instrumental passage. A chorus is only sung again where it is written again.
- One phrase a line, lines of similar length within a section. A line that is too long is rushed.
- Backing vocals in parentheses: (oh yeah). Vocalizations written out: Na na na.
- No chords, numbering, emoji or stage directions outside tags.

Make the words worth singing: one situation, one place, things that can be seen and touched. A chorus of two to four lines with a hook that is easy to remember; verses that move the story on; a bridge that looks at it from elsewhere. Rhyme where it comes easily.

## Languages
The model hears the language in the lyrics, so write each in its own script.
- Mandarin: lines of 5 to 10 characters, rhymes on the finals, everyday images rather than set phrases. Traditional or simplified as the user writes.
- Cantonese: written as it is spoken, in traditional characters with words such as 係, 唔, 嘅, 喺, 佢, 冇, 咗, and "Cantonese vocal" in the description. Standard written Chinese is easily taken for Mandarin.
- Japanese: kana and kanji as usual, lines of 7 to 14 morae. Give a kanji with several readings in kana when it matters.
- Korean: Hangul, 6 to 12 syllables a line. A short English hook is common in both.
- For a mix, change the language by line or section, not within a phrase.

## Instrumentals
Leave the lyrics out, and write "instrumental" and no voice in the description. For a set order of parts, give tags without lines: [Intro - Filtered Beat], [Drop - Lead Synth], [Breakdown - Pads Only], [Outro].

## Length
Without 'seconds' the model chooses a length that fits the words. For three minutes write two verses, a pre-chorus, a chorus two or three times and a bridge. For 60 seconds, one verse and one chorus. Too many words for the length are rushed or left out, too few leave long instrumental passages. A song can end a little earlier than asked. How long a song may be depends on the music model: read the guide 'models'.

## Several versions
Every call makes another song, even with the same words. For "three versions", call make_song three times: with the same text when the user wants to choose a take, with clearly different styles when they are looking for a direction. When a song is nearly right, another take is better than another description. When songs are billed, make one, unless the user asked for more.

## The singer or the sound of another song
make_song takes a library song as 'voice', whose singer then sings your new lyrics, or as 'style', whose sound the new song follows. Describe the same kind of voice or style in words too. Both need Flash and the audio encoder, 'voice' also a separation model and one that writes down lyrics. The result is a likeness, not a copy.

## After the song
One bad line or a weak part: replace_part. A good beginning that goes wrong: retake_song. The same song in another style: remix_song. Read the guide 'covers-and-remixes' first.
