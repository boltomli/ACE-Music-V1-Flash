// What was made on the older pages, as a project of the editor: the cuts of a music video, and the
// mix of a song's stems. Everything here takes what was saved and gives a new project; what was
// saved is only read and never changed.
import {RATE, SHAPES, SHORTEST, addTrack, newProject, onTrack, place, remove, tidy, trackOf} from "/project-edit.js";
import {shown} from "/visuals-edit.js";

const DISSOLVE = 1.8;      // seconds one picture of a music video takes to dissolve into the next
const whole = (seconds) => Math.round(seconds * RATE);

/** The addresses of the videos in a music video, whose lengths `filmProject` needs. */
export const videosOf = (edit) => [...new Set(edit.clips.filter(({media}) => media?.kind === "video").map(({media}) => media.url))];

/**
 * A music video as a project. `song` is the source of its sound, `edit` what `readEdit` gives and
 * `files` tells {length, width, height} of each video by its address. A video that cannot be read
 * leaves its place empty.
 */
export function filmProject(song, edit, {files = new Map(), title = song.name} = {}) {
  const from = whole(edit.range.from), end = Math.min(whole(edit.range.to) - from, song.length - from), short = end <= 60 * RATE;
  let project = newProject({name: song.name, ratio: SHAPES[edit.ratio] ? edit.ratio : "16:9"});
  const track = project.tracks.find(({kind}) => kind === "picture").id;
  const put = (source, options) => { ({project} = place(project, source, options)); };
  put(song, {start: 0, from, length: end});
  const clips = shown(edit.clips, edit.range), look = {...edit.palette && {palette: edit.palette}, ...edit.style && {filter: edit.style}};
  clips.forEach(({clip, start: begins, end: ends}, i) => {
    const start = whole(begins) - from, length = Math.min(end, whole(ends) - from) - start;
    if (length < SHORTEST) return;
    const rise = i ? clip.hard ? 0 : Math.min(DISSOLVE * RATE, length * 0.6) : short ? 0 : 1.2 * RATE, fall = i === clips.length - 1 ? 0.8 * RATE : 0;
    const fades = {fadeIn: Math.round(Math.min(rise, length / 2)), fadeOut: Math.round(Math.min(fall, length / 2))};
    if (i && fades.fadeIn) { fades.join = {id: "dissolve", length: fades.fadeIn}; fades.fadeIn = 0; } else if (fades.fadeIn) fades.enter = "fade";
    const {media} = clip, more = {track, ...clip.fit && {fit: clip.fit}};
    if (!media) { put({kind: "theme", id: clip.theme, shot: clip.shot || 0, ...look}, {start, length, track, ...fades}); return; }
    if (media.kind === "image") { put({kind: "image", url: media.url, name: media.name}, {start, length, ...more, ...fades}); return; }
    const file = files.get(media.url);
    if (!(file?.length >= SHORTEST)) return;
    // A video shorter than its clip starts again, as often as it takes.
    let into = whole((clip.offset || 0) + Math.max(0, begins - clip.time)) % file.length;
    for (let done = 0; length - done >= SHORTEST;) {
      if (file.length - into < SHORTEST) into = 0;
      const piece = Math.min(length - done, file.length - into);
      put({kind: "video", url: media.url, name: media.name, length: file.length, width: file.width, height: file.height}, {start: start + done, length: piece, from: into, ...more, ...!done && fades.join && {join: fades.join}, fadeIn: done ? 0 : Math.min(fades.fadeIn, piece / 2 | 0), ...!done && fades.enter && {enter: fades.enter}, fadeOut: done + piece >= length ? Math.min(fades.fadeOut, piece / 2 | 0) : 0});
      done += piece; into = 0;
    }
  });
  // The title the film opened with, as a text that can be changed.
  if (title && end > 12 * RATE) put({kind: "text", text: title, style: "title"}, short ? {start: whole(0.1), length: whole(2.5), fadeIn: whole(0.4), fadeOut: whole(0.7)} : {start: whole(0.5), length: whole(5.1), fadeIn: whole(1.2), fadeOut: whole(1.4)});
  return tidy(project);
}

/**
 * Put the stems of a song, each on a track of its own, in the place of its clip. `mix` is how the
 * Stems page plays them, as {name, volume, mute, solo} in the order of the tracks; without it every
 * separated stem is heard as it is. With `keep` the clip stays, turned off, to compare the stems with.
 */
export function splitStems(project, clip, {stems, scale = 1}, {name = (stem) => stem, mix = null, keep = false} = {}) {
  const at = project.tracks.findIndex(({id}) => id === clip.track), made = [];
  const list = mix ? mix.map((one) => ({...one, stem: stems.find((other) => other.name === one.name)})).filter(({stem}) => stem) : stems.filter(({derived}) => !derived).map((stem) => ({stem}));
  let next = project;
  for (const {stem, volume = 1, mute = false, solo = false} of list) {
    const {id, start, length, from, source, track: home, link, off, ...more} = clip, added = addTrack(next, "sound", {name: name(stem.name), volume, mute, solo});
    made.push(added.track.id);
    next = place(added.project, {kind: "stem", id: source.id, stem: stem.name, name: source.name, url: stem.url, gain: 1 / (scale || 1), length: source.length}, {...more, start, length, from, track: added.track.id}).project;
  }
  if (!made.length) return project;
  next = keep ? {...next, clips: next.clips.map((other) => other.id === clip.id ? {...other, off: true} : other)} : remove(next, new Set([clip.id]));
  // The stems lie where the song was; its own track goes when nothing else is on it.
  const rest = next.tracks.filter(({id}) => !made.includes(id));
  rest.splice(keep ? at + 1 : at, 0, ...made.map((id) => trackOf(next, id)));
  return {...next, tracks: rest.filter(({id}) => id !== clip.track || onTrack(next, id).length)};
}

/** The clips a new voice of a stem takes the place of: those that are heard, or else the ones that are off. */
export function madeFrom(project, song, stem) {
  const all = project.clips.filter(({source}) => source.kind === "stem" && source.id === song && source.stem === stem), on = all.filter(({off}) => !off);
  return on.length ? on : all;
}

/** The project as it is heard: with `compare` the songs that were taken apart play instead of their stems and notes, and a clip in `silent` is left out. */
export function heardAs(project, {compare = false, silent = null} = {}) {
  const whole = new Set(compare ? project.clips.filter(({source, off}) => source.kind === "song" && off).map(({source}) => source.id) : []);
  if (!whole.size && !silent) return project;
  const part = ({source}) => source.kind === "stem" ? whole.has(source.id) : whole.has(source.notes?.song);
  return {...project, clips: project.clips.map((clip) => clip.id === silent || part(clip) ? {...clip, off: true} : clip.off && clip.source.kind === "song" && whole.has(clip.source.id) ? {...clip, off: false} : clip)};
}
