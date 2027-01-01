---
name: film-editing
description: Before you edit a project with edit_project: titles, lyrics, cuts on the beat, effects, transitions, speeds, clips made on the timeline
for: large
---
# Editing a film

## How to go about it
1. The project stands in the lines on how things stand, or read_project shows it. Note the length, the tracks from the topmost layer down, and "No picture from … to …".
2. Decide the parts of the film before the first change: what is seen in the intro, the verses, the chorus, the end.
3. Change it in groups with edit_project. All changes of one call are made, or none. Give the order as a list, and names with 'as' to use in it as '$name'.
4. look_at_project at the times you touched, if you have it. Texts at the edge, black gaps and bad cuts show only there.
5. undo_project_change takes back your last change and leaves the work of others.

Times are seconds, 'end', 'after:CLIP' or 'before:CLIP'.

## Operations
- **place** {source, start, length?, from?, track?, as?, and any look}. Sources: {kind: "song", id}, {kind: "stem", id, stem}, {kind: "video" | "image" | "audio", file}, {kind: "theme", id}, {kind: "text", text, style?}, {kind: "effect", id}, {kind: "code", code}. Without a track it goes where there is room.
- **move** {clip, to | by, track?}, **trim** {clip, start?, end?}, **split** {clip, at, as?}, **swap** {clip, source}, **remove** {clips, ripple?}. With ripple, what follows closes the gap.
- **set** {clip | clips, looks}: how it looks, sounds and moves.
- **gap** {at, length}: opens time, or closes it when negative.
- **track** {add | track, …}: a new one, or volume, pan, mute, hidden of one.
- **project** {name, shape, fps, volume, background, marks}.
- **compound** {clips, name}: several clips as one. **inside** {clip, ops} changes it, **dissolve** {clip} takes it apart.

## Looks for set and place
- Place: x, y from the middle in parts of the frame, scale, angle, opacity, fit fill or whole, crop, flipX, blend.
- Sound: volume, fadeIn, fadeOut. Speed: speed, or curve montage, hero, bullet, jump, flashin, flashout.
- Colors: bright, contrast, color, warmth, tint, vignette, grain, and filter {id, amount}: clear, airy, vivid, sunny, cream, rose, cold, forest, teal, dusk, night, neon, cinema, retro, washed, sepia, grey, noir.
- join {id, length} on the later of two clips that touch: dissolve, black, white, blur, near, far, left, right, up, down, spin, cover, coverup, wipe, wipeleft, circle, blinds, tear, cells.
- enter, leave: fade, soft, grow, shrink, toleft, toright, toup, todown, spin, pop, and for texts type, letters. They last as long as fadeIn and fadeOut.
- loop {id, length}: sway, breathe, shake, turn, float, blink. keys {"scale": [[0, 1], [4, 1.2]]} move a value over time.
- mask {shape, x, y, w, h, feather}, chroma "#1eb442" for a green wall.

Text styles: title, caption, outline, sing, neon, serif, type.
Effects change every layer under their track, with an amount from 0 to 1: grade, blur, mosaic, glow, sharpen, vignette, mono, negative, film, vhs, leak, halftone, split, glitch, shake, pulse, flash, radial, wave, mirror, kaleido. shake, pulse and flash follow the beat of the song.

## A title and two themes under a song
The song is on the timeline and 60 seconds long.
```json
[{"op": "place", "source": {"kind": "theme", "id": "rain"}, "start": 0, "length": 30, "as": "one"},
 {"op": "place", "source": {"kind": "theme", "id": "train"}, "start": "after:$one", "length": 30, "join": {"id": "dissolve", "length": 1}, "as": "two"},
 {"op": "place", "source": {"kind": "text", "text": "Last Train Home", "style": "title"}, "start": 1, "length": 4, "fadeIn": 0.6, "fadeOut": 0.6, "enter": "toup"},
 {"op": "set", "clip": "$two", "filter": {"id": "night", "amount": 0.6}}]
```

## A cut on the chorus, with a beat
```json
[{"op": "place", "source": {"kind": "theme", "id": "city"}, "start": 0, "length": 40, "as": "city"},
 {"op": "split", "clip": "$city", "at": 24, "as": "chorus"},
 {"op": "swap", "clip": "$chorus", "source": {"kind": "theme", "id": "tunnel"}},
 {"op": "place", "source": {"kind": "effect", "id": "pulse", "amount": 0.4}, "start": 24, "length": 16},
 {"op": "place", "source": {"kind": "text", "text": "Turn it up", "style": "neon"}, "start": 24, "length": 3, "y": 0.3, "enter": "pop", "fadeIn": 0.3}]
```

## Lyrics, clips and sounds
- caption_project with 'lyrics' writes the sung words on a track of their own, each at its time. Correct single lines with set and text.
- make_for_project makes speech, sounds, music, pictures and clips on the timeline. A line of speech is as long as its words.
- Under speech, turn the music down to about 0.3.

## Taste
Cut on the first beat of a bar. One new idea for each section is enough. Keep titles between 2 and 5 seconds, texts within the inner 80 percent, and in 9:16 away from the lowest fifth. Use one kind of transition, and more than two effects at a time never. Leave black only on purpose.

export_project when the user wants the file. Look at the whole film before.
