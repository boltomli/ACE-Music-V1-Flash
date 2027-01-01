---
name: artwork-and-clips
description: Before you draw a cover or pictures, or have a video model make clips of a few seconds
---
# Pictures and video clips

draw_artwork draws for a song of the library. In a project, make_for_project makes pictures and clips right on the timeline.

## How to write a scene
In English, one sentence or two: a subject, what it does, where it is, the light, the distance.
"A lone lighthouse keeper climbs a spiral stair with a lantern, rain on the windows, warm light from below, seen from far down."
- One clear subject. Several things of equal weight become a muddle.
- Concrete, not abstract: not "loneliness", but "one lit window in a dark block of flats".
- Never put lyrics or a title into it, and ask for no words, letters or signs. Words come out misspelled. A title belongs on the cover by hand, or into a film as a text.
- No real people, no brands, no characters of others.
- Take the scene from what the song is about, not from its instruments. A singer at a microphone is the weakest idea.

## Pictures for a song
- Without a scene, each picture shows another one that suits the song. This is a good start: four of them, then ask which one comes closest.
- With a scene, all pictures of that call show it, each a little differently. For different scenes, call the tool once for each with a count of 1.
- The style is chosen from the genre of the song, or by you with 'style': photo, film, oil, watercolor, ink, anime, poster, riso, collage, clay, render, neon. It is added to your scene, so describe what is seen and leave the technique out.
- square for a cover, wide or tall for a film. The first picture becomes the cover. The user can choose another in the artwork window.

## Clips
With 'video', draw_artwork makes clips for make_music_video with 'clips'. A clip you describe without a 'style' is made of your words alone, so also say how it looks and what moves:
"Shot on 16mm film, soft grain. A paper boat drifts down a flooded street at dusk, the camera glides beside it."
- One continuous shot, one movement of the subject, one of the camera: pushes in slowly, glides sideways, rises, circles.
- Looks that work: stop-motion clay, cut paper, hand-painted 2D animation, a moving oil painting, Chinese ink wash on rice paper, 16mm film, black and white film noir, neon reflected on wet ground.
- Light that works: golden hour, blue hour, moonlight, a single spotlight, beams with floating dust, a black silhouette against a bright sky.
- A clip lasts about five seconds on this computer, and one takes from half a minute to many minutes, by the graphics card. Try one clip before you make ten.
- 'from', if your tool has it, names pictures of the song that the clips begin with, which sets a cover in motion.
- Online models make clips of up to 15 seconds and are billed for each.

## Alike from picture to picture
A model remembers nothing between two calls. Write the same sentence for the look and the same words for the person each time: "a girl with short black hair in a yellow raincoat", never "she".

In a project, clips can hold on to each other:
```json
{"items": [
  {"kind": "picture", "text": "A red boat in a harbour at dawn, wide shot, 16mm film", "as": "boat"},
  {"kind": "video", "text": "The boat leaves the harbour, the camera pushes in slowly", "from": "$boat", "as": "leaves"},
  {"kind": "video", "text": "The boat reaches open water, gulls circle above", "from": "$leaves"}
]}
```
- 'from' is what a clip begins with. After a picture it moves that picture; after a clip it goes on from its last frame. People and places stay alike this way.
- 'last' is what a clip ends with. Only online models can do that.
- Draw the picture first and look at it, because a picture is quicker to repeat than a clip.

## Which model
For pictures FLUX.2 klein 4B (5.3 GB) is recommended: quick and free for commercial use. Z-Image-Turbo is good for photographs, Anima Turbo for anime (non-commercial). For clips FastWan 2.2 5B (10.5 GB) is recommended. More is in the guide 'models'. Songs come first: pictures and clips wait while a song is made.
