// A compound clip: some clips of a project as one, with tracks of its own. What is in it lies in its
// source, so it is cut, moved and saved like any other clip. `id` says which compound it is: copies
// have the same one, and a change inside one of them is made in all. `stamp` is new with every change.
import {DEEPEST, SHORTEST, addTrack, bringsSound, clipOf, endOf, isFree, lengthOf, newId, onTrack, partOf, place, playedAt, soundOf, sourceAt, tidy, together, trackOf} from "/project-edit.js";

export const isCompound = (source) => source?.kind === "compound" || source?.kind === "compoundsound";
export const depthOf = (source) => isCompound(source) ? 1 + Math.max(0, ...source.clips.map((clip) => depthOf(clip.source))) : 0;
/** Whether a source is the compound `id`, or has it in it. */
export const holds = (source, id) => isCompound(source) && (source.id === id || source.clips.some((clip) => holds(clip.source, id)));

/** What is in a compound, as a project. */
export function insideOf({width, height, tracks, clips, marks}, fps = 30) { return {version: 1, name: "", width, height, fps, volume: 1, tracks, clips, ...marks && {marks}}; }
const insides = new WeakMap(), flats = new WeakMap();
/** The same for one clip on a timeline: each clip in it knows that clip as `within`, and has an id of its own there. */
export function inside(clip, fps) {
  let found = insides.get(clip);
  if (!found || found.fps !== (fps ?? found.fps)) insides.set(clip, found = {...insideOf(clip.source, fps), clips: clip.source.clips.map((one) => ({...one, id: `${clip.id}/${one.id}`, within: clip}))});
  return found;
}
/** The place in a compound that is seen `at` samples after the start of its clip. */
export const placeIn = (clip, at) => Math.max(0, Math.min(clip.source.length - 1, Math.round((clip.from || 0) + sourceAt(clip, at))));
/** Every clip of a project and of the compounds in it, each with the times of its own timeline. */
export const everyClip = (project) => project.clips.flatMap((clip) => isCompound(clip.source) ? [clip, ...everyClip(inside(clip))] : [clip]);

/** The clips in a compound as they are seen through its clip: cut to its ends, at the times of its timeline. */
function pieces(clip, clips = inside(clip).clips) {
  const from = clip.from || 0, to = from + sourceAt(clip, clip.length);
  return clips.flatMap((one) => {
    const a = Math.max(0, Math.ceil(from - one.start)), b = Math.min(one.length, Math.floor(to - one.start));
    if (b - a < 1) return [];
    const start = Math.round(clip.start + playedAt(clip, one.start + a - from)), length = Math.max(1, Math.round(clip.start + playedAt(clip, one.start + b - from)) - start), part = partOf(one, a, b), pace = (b - a) / length;
    const {keys, ...rest} = one, moved = keys && Object.fromEntries(Object.entries(keys).map(([name, list]) => [name, list.map(([time, ...key]) => [Math.round((time - a) / pace), ...key])]));
    return [{...rest, ...part, start, length, ...Math.abs(pace - 1) > 1e-6 && {speed: (part.speed ?? one.speed ?? 1) * pace}, ...moved && {keys: moved}}];
  });
}
/** The clips of a project with those in its compounds in their place, at the times of the project. */
export function flat(project) {
  let found = flats.get(project);
  if (!found) flats.set(project, found = project.clips.flatMap((clip) => isCompound(clip.source) ? pieces(clip, flat(inside(clip))) : [clip]));
  return found;
}

/** Make one clip of some. Gives {project, clip}, or {why} when that cannot be. */
export function compound(project, ids, name) {
  ids = together(project, ids);
  const chosen = project.clips.filter((clip) => ids.has(clip.id) && !trackOf(project, clip.track).locked);
  if (!chosen.length) return {why: "none"};
  if (chosen.some(({source}) => source.kind === "pending")) return {why: "wait"};
  if (chosen.some(({source}) => depthOf(source) >= DEEPEST)) return {why: "deep"};
  const start = Math.min(...chosen.map((clip) => clip.start)), end = Math.max(...chosen.map(endOf)), rows = project.tracks.filter(({id}) => chosen.some(({track}) => track === id)), seen = rows.some(({kind}) => kind !== "sound");
  let inner = {...insideOf({...project, marks: undefined, clips: chosen.map((clip) => ({...clip, start: clip.start - start})), tracks: rows.map(({solo, ...track}) => ({...track, ...track.kind === "sound" && {solo: false}}))}, project.fps)};
  for (const missing of ["picture", "sound"]) if (!inner.tracks.some(({kind}) => kind === missing)) inner = addTrack(inner, missing).project;
  inner = tidy(inner);
  const sound = chosen.some((clip) => clip.own || trackOf(project, clip.track).kind === "sound"), {tracks, clips} = inner;
  const source = {kind: seen ? "compound" : "compoundsound", id: newId(), stamp: newId(), name, length: end - start, width: project.width, height: project.height, ...!sound && {sound: false}, tracks, clips};
  let next = {...project, clips: project.clips.filter((clip) => !chosen.includes(clip))};
  // On the lowest track of pictures it was made of, or the topmost of sounds. With something in the way there it goes to the next, or gets a new one.
  const kind = seen ? "picture" : "sound", own = rows.filter((track) => track.kind === kind), {tracks: all} = project, reach = !own.length ? [] : seen ? all.slice(0, all.indexOf(own.at(-1)) + 1).toReversed() : all.slice(all.indexOf(own[0]));
  const home = reach.filter((track) => track.kind === kind && !track.locked).find(({id}) => isFree(next, id, start, end - start));
  let track = home?.id;
  if (!track) { const made = addTrack(next, kind, {}, project.tracks.indexOf(rows[0])); next = made.project; track = made.track.id; }
  return place(next, source, {start, track, ...seen && sound && {own: true}});
}

/** Put what is in a compound clip back on the tracks, as far as the clip shows it. Gives {project, ids}. */
export function dissolve(project, id) {
  const clip = clipOf(project, id);
  if (!isCompound(clip?.source) || trackOf(project, clip.track).locked) return {project, ids: new Set()};
  const {source} = clip, only = source.kind === "compoundsound", mate = (other) => other !== clip && clip.link && other.link === clip.link && other.source.id === source.id;
  let next = {...project, clips: project.clips.filter((other) => other !== clip && !mate(other))};
  const taken = new Set(next.clips.map((other) => other.id)), renamed = source.clips.some((one) => taken.has(one.id)), names = new Map(), ids = new Set();
  const fresh = (name) => !renamed || !name ? name : names.get(name) || names.set(name, newId()).get(name);
  let all = pieces(clip, source.clips), {tracks} = source;
  if (only) {
    // The sound that was taken out of a compound: its videos come back as their sound.
    const rows = tracks.filter(({kind}) => kind === "picture").map(({id: row}) => ({id: `${row}~`, kind: "sound", name: "", volume: 1, pan: 0, mute: false, solo: false, locked: false})), kinds = new Map(tracks.map((track) => [track.id, track.kind]));
    all = all.flatMap((one) => kinds.get(one.track) === "sound" ? [one] : one.own && bringsSound(one.source) ? [(({own, soundIn, soundOut, join, ...rest}) => ({...rest, track: `${one.track}~`, fadeIn: soundIn, fadeOut: soundOut, source: soundOf(one.source)}))(one)] : []);
    tracks = [...tracks.filter(({kind}) => kind === "sound"), ...rows];
  }
  let at = project.tracks.findIndex((track) => track.id === clip.track);
  for (const track of tracks) {
    const row = all.filter((one) => one.track === track.id && one.length >= SHORTEST);
    if (!row.length) continue;
    const own = trackOf(next, track.id), free = own?.kind === track.kind && !own.locked && row.every((one) => isFree(next, own.id, one.start, one.length));
    let home = own?.id;
    if (!free) { const {id: old, ...settings} = track, made = addTrack(next, track.kind, settings, track.kind === "sound" ? undefined : at); next = made.project; home = made.track.id; if (track.kind !== "sound") at++; }
    const back = row.map((one) => ({...one, id: fresh(one.id), track: home, ...one.link && {link: fresh(one.link)}, ...one.group && {group: fresh(one.group)}}));
    for (const one of back) ids.add(one.id);
    next = {...next, clips: [...next.clips, ...back]};
  }
  return {project: tidy(next), ids};
}

// ---- working inside of one ----

/** The compound at a path of clip ids, or null when it is not there any more. */
export function compoundAt(project, path) {
  let here = project, clip = null;
  for (const id of path) { clip = here.clips.find((one) => one.id === id); if (!isCompound(clip?.source)) return null; here = clip.source; }
  return clip;
}
/** What the timeline shows inside of the compound at `path`; the project itself without one. */
export function viewOf(project, path) {
  if (!path.length) return project;
  const clip = compoundAt(project, path);
  return clip && {...insideOf(clip.source, project.fps), name: project.name};
}
/** The project with `view` in the compound at `path`, and in every copy of it. A clip that showed all of it goes on doing so. */
export function putInside(project, path, view, {loose = false} = {}) {
  if (!path.length) return view;
  const {source: old} = compoundAt(project, path), stamp = newId(), length = Math.max(SHORTEST, lengthOf(view));
  const sound = view.clips.some((clip) => clip.own || trackOf(view, clip.track).kind === "sound"), {sound: was, marks: gone, ...kept} = old;
  const fresh = {...kept, stamp, length, ...!sound && {sound: false}, tracks: view.tracks, clips: view.clips, ...view.marks?.length && {marks: view.marks}};
  const main = loose && project.tracks.findLast(({kind}) => kind === "picture")?.id;
  const walk = (here, top) => {
    let changed = false;
    const clips = here.clips.map((clip) => {
      const {source} = clip;
      if (!isCompound(source)) return clip;
      const next = source.id === old.id ? {...fresh, kind: source.kind, name: source.name} : (() => { const inner = walk(source, false); return inner === source ? source : {...inner, stamp, length: Math.max(SHORTEST, lengthOf(inner))}; })();
      if (next === source) return clip;
      changed = true;
      const speed = clip.speed || 1, shown = clip.length * speed, all = !clip.from && Math.abs(shown - source.length) <= Math.max(1, speed), from = clip.from + SHORTEST * speed > next.length ? 0 : clip.from || 0;
      const after = onTrack(here, clip.track).find((other) => other.start >= endOf(clip)), room = top && clip.track === main || !after ? Infinity : after.start - clip.start;
      const lasts = all ? Math.round(next.length / speed) : Math.min(clip.length, Math.floor((next.length - from) / speed));
      const out = {...clip, source: next, from, length: Math.max(SHORTEST, Math.min(lasts, room))};
      if (next.sound === false) delete out.own; else if (source.sound === false && source.kind === "compound") out.own = true;
      return out;
    });
    return changed ? {...here, clips} : here;
  };
  return walk(project, true);
}
