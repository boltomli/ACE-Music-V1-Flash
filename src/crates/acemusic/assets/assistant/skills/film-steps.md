---
name: film-steps
description: Before you edit a project: titles, lyrics, cuts, effects, transitions
for: small
---
# Editing a film

Each tool makes one change, and the user sees it at once.

1. Read the project in the lines on how things stand, or with read_project.
2. Make one change after the other. Use the ids that the answers give you.
3. Say in a sentence what has changed.
4. undo_project_change takes back your last change.

| Wish | Tool |
| --- | --- |
| Something new on the timeline | place |
| Cut a clip in two | split |
| To another time or track | move |
| Longer or shorter | trim |
| Take it away | remove |
| Look, loudness, speed, words of a text | change |
| From one clip to the next | transition |
| Name, shape or background of the film | project |
| Lyrics or speech as captions | caption_project |
| A picture, a clip, speech or a sound that is not there yet | make_for_project |
| The finished file | export_project |

## Examples
A background that moves with the music, for 30 seconds:
```tool
place {"kind": "theme", "what": "rain", "start": 0, "length": 30}
```
A title, then lower on the picture and coming in from below:
```tool
place {"kind": "text", "what": "Last Train Home", "style": "title", "start": 1, "length": 4}
change {"clips": ["ID"], "y": 0.3, "fadeIn": 0.6, "enter": "toup"}
```
Another look from second 24 on: split, then change the right half, whose id is in the answer.
```tool
split {"clip": "ID", "at": 24}
change {"clips": ["ID"], "filter": "night"}
```
A soft change between two clips that touch, on the later one:
```tool
transition {"clip": "ID", "kind": "dissolve", "length": 1}
```
A pulse on the beat, over everything below it:
```tool
place {"kind": "effect", "what": "pulse", "start": 24, "length": 16}
```

## Good to know
- Times are seconds of the film. x and y are measured from the middle: y 0.5 is the lower edge, x -0.5 the left one.
- volume 1 is as recorded. Under speech, turn the music down to 0.3.
- Titles stand for 2 to 5 seconds. One kind of transition is enough for a film.
- Where no clip lies on a picture track, the film is black: "No picture from … to …" in the project says where.
- For the shapes: 9:16 is for telephones, 16:9 for wide screens, 1:1 for posts.
