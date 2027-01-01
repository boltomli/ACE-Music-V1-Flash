// A project as data, and every change a person can make to it. A project is tracks of clips; a clip
// shows or plays a part of a file, a song, a stem, a theme or a text, and never changes it. Each
// function takes a project and gives a new one that shares what did not change, so keeping a
// hundred steps to take back costs little. Nothing here touches the page.
//
// Times are whole samples at 48 kHz: a cut is exact in the sound, and a frame at 24, 25, 30, 50
// or 60 a second begins on a whole one, so no rounding adds up over a long film.
export const RATE = 48000;
export const SHORTEST = RATE / 20;             // a clip is never shorter than this
export const STILL = 5 * RATE;                 // how long a picture or a theme stays at first
const BRIEF = 3 * RATE;                        // and a text or an effect
export const SHAPES = {"16:9": [1920, 1080], "9:16": [1080, 1920], "1:1": [1080, 1080]};
/** Every shape a project can have. Themes are drawn for the nearest of SHAPES. */
export const SIZES = {...SHAPES, "4:5": [1080, 1350], "3:4": [1080, 1440], "4:3": [1440, 1080], "21:9": [2520, 1080]};
/** How a value goes from one key to the next. The first is that of pictures, the second that of loudness. */
export const EASES = ["smooth", "line", "in", "out", "hold"];
/** What of a clip is its look, for a copy of it without the clip. */
export const LOOKS = ["x", "y", "scale", "angle", "opacity", "bright", "contrast", "color", "warmth", "tint", "highlights", "shadows", "sharpen", "grain", "faded", "vignette", "filter", "chroma", "amount", "blend", "mask", "crop", "flipX", "flipY", "fit", "behind", "enter", "leave", "loop", "fadeIn", "fadeOut", "volume"];
/** The ways a clip comes in and goes out, and how it moves all the time it is there. */
export const MOVES = ["fade", "soft", "grow", "shrink", "toleft", "toright", "toup", "todown", "spin", "pop"];
/** Ways for texts alone: letter by letter. */
export const WRITES = ["type", "letters"];
export const LOOPS = ["sway", "breathe", "shake", "turn", "float", "blink"];
/** What `enter` was called while a transition was a clip's fade over the one before it. */
const OLD = {dissolve: "dissolve", slide: "cover", rise: "coverup", wipe: "wipe", zoom: "near"};
export const LONGEST_JOIN = 5 * RATE;
/** How slow and how fast a clip can be played, and what a point of a speed curve can be. */
export const SPEEDS = [0.1, 100], CURVED = [0.1, 10];
const BRIEFEST = RATE / 10;                    // a clip made faster is never shorter than this
/** Speeds that change within a clip: points of [part of what is shown, speed]. */
export const PACES = {
  custom: [[0, 1], [0.25, 1], [0.5, 1], [0.75, 1], [1, 1]],
  montage: [[0, 0.9], [0.22, 0.9], [0.4, 6], [0.58, 0.5], [0.76, 5], [0.88, 0.9], [1, 0.9]],
  hero: [[0, 1], [0.2, 5], [0.4, 0.5], [0.6, 0.5], [0.8, 5], [1, 1]],
  bullet: [[0, 5], [0.3, 5], [0.42, 0.5], [0.58, 0.5], [0.7, 5], [1, 5]],
  jump: [[0, 0.9], [0.4, 0.9], [0.5, 8], [0.6, 0.9], [1, 0.9]],
  flashin: [[0, 5], [0.35, 5], [0.6, 1], [1, 1]],
  flashout: [[0, 1], [0.4, 1], [0.65, 5], [1, 5]],
};
/** The kinds of tracks. Those that are seen lie over each other in any order, a higher one over a lower; the sounds are below them. */
export const KINDS = ["text", "effect", "picture", "sound"];

/** What a source is, by its kind: the track it goes on, and whether it has an end of its own. */
export const SOURCES = {
  text: {track: "text"}, effect: {track: "effect"}, theme: {track: "picture"}, image: {track: "picture"}, code: {track: "picture"}, video: {track: "picture", ends: true},
  compound: {track: "picture", ends: true}, compoundsound: {track: "sound", ends: true},
  song: {track: "sound", ends: true}, stem: {track: "sound", ends: true}, audio: {track: "sound", ends: true}, pending: {},
};
/** How deep compound clips can lie in each other. */
export const DEEPEST = 5;
/** What of a source is heard: the sound of a video, or of a compound clip. */
const HEARD = {video: "audio", compound: "compoundsound"};
export const bringsSound = (source) => source.kind in HEARD;
export const soundOf = (source) => ({...source, kind: HEARD[source.kind] || source.kind});
/** What can be made on the timeline, and the kind of track it goes on. While it is made, a clip of the kind `pending` holds its place. */
export const MADE = {speech: "sound", sound: "sound", music: "sound", picture: "picture", video: "picture"};
const trackKind = (source) => source.kind === "pending" ? MADE[source.of] : SOURCES[source.kind]?.track;

let made = 0;
export const newId = () => `${Date.now().toString(36)}${(++made).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const samples = (value) => Math.max(0, Math.round(value) || 0);
const clampTo = (value, low, high) => Math.max(low, Math.min(high, value));

/** A project with nothing on it yet. `ratio` is one of SHAPES. */
export function newProject({name = "", ratio = "16:9", fps = 30} = {}) {
  const [width, height] = SHAPES[ratio];
  return {version: 1, name, width, height, fps, volume: 1, tracks: [newTrack("picture"), newTrack("sound")], clips: []};
}

export const newTrack = (kind, settings = {}) => ({id: newId(), kind, name: "", ...kind === "sound" ? {volume: 1, pan: 0, mute: false, solo: false} : {hidden: false}, locked: false, ...settings});

export const endOf = (clip) => clip.start + clip.length;
export const lengthOf = (project) => project.clips.reduce((end, clip) => Math.max(end, endOf(clip)), 0);
export const clipOf = (project, id) => project.clips.find((clip) => clip.id === id);
export const trackOf = (project, id) => project.tracks.find((track) => track.id === id);
/** The clips of a track, first to last. */
export const onTrack = (project, track) => project.clips.filter((clip) => clip.track === track).sort((a, b) => a.start - b.start);
const locked = (project, clip) => Boolean(trackOf(project, clip.track)?.locked);
const withClips = (project, clips) => ({...project, clips});

/** Whether nothing but `but` is on `track` between two times. */
export function isFree(project, track, start, length, but = new Set()) {
  return !project.clips.some((clip) => clip.track === track && !but.has(clip.id) && clip.start < start + length && endOf(clip) > start);
}

/** The places from the top that a track of a kind can have among `tracks`: [first, last]. */
export function span(tracks, kind) { const seen = tracks.filter((track) => track.kind !== "sound").length; return kind === "sound" ? [seen, tracks.length] : [0, seen]; }

/** A new track, at the place `at` from the top. Without one a text lies over all, an effect over the topmost picture, a picture over the other pictures, and a sound is the last. */
export function addTrack(project, kind, settings, at) {
  const track = newTrack(kind, settings), {tracks} = project, [first, last] = span(tracks, kind);
  if (at === undefined) {
    const over = {text: () => true, effect: (other) => other.kind !== "text", picture: (other) => other.kind === "picture"}[kind];
    at = over ? tracks.findIndex(over) : last;
    if (at < 0) at = last;
  }
  return {project: {...project, tracks: tracks.toSpliced(clampTo(at, first, last), 0, track)}, track};
}

/** Put a track at another place from the top; what is seen stays above what is heard. */
export function moveTrack(project, id, to) {
  const from = project.tracks.findIndex((track) => track.id === id);
  if (from < 0) return project;
  const track = project.tracks[from], rest = project.tracks.toSpliced(from, 1), at = clampTo(to, ...span(rest, track.kind));
  return at === from ? project : {...project, tracks: rest.toSpliced(at, 0, track)};
}

/** A track with its clips. The last picture track and the last sound track stay. */
export function removeTrack(project, id) {
  const track = trackOf(project, id);
  if (!track || track.locked || (["picture", "sound"].includes(track.kind) && project.tracks.filter(({kind}) => kind === track.kind).length < 2)) return project;
  return {...project, tracks: project.tracks.filter((other) => other !== track), clips: project.clips.filter((clip) => clip.track !== id)};
}

export function setTrack(project, id, change) {
  return {...project, tracks: project.tracks.map((track) => track.id === id ? {...track, ...change} : track)};
}

/**
 * Put a clip down at `start`. It goes on `track` when there is room, else on the first track of
 * its kind that has room, else on a new one: nothing that is there is ever covered.
 */
export function place(project, source, {start = 0, length, track, ...more} = {}) {
  const kind = trackKind(source), {ends} = SOURCES[source.kind];
  const whole = ends && source.length ? source.length - samples(more.from) : 0;
  const lasts = Math.max(SHORTEST, samples(length ?? (whole || (["text", "effect"].includes(kind) ? BRIEF : STILL)))), at = samples(start);
  const free = (id) => { const found = trackOf(project, id); return found?.kind === kind && !found.locked && isFree(project, id, at, whole ? Math.min(lasts, whole) : lasts); };
  // The lowest picture and the topmost sound are the first ones a person sees filled.
  const list = project.tracks.filter((other) => other.kind === kind).map(({id}) => id);
  if (kind === "picture") list.reverse();
  let home = [track, ...list].find((id) => id && free(id));
  if (!home) ({project, track: {id: home}} = addTrack(project, kind));
  const clip = {id: newId(), track: home, start: at, length: whole ? Math.min(lasts, whole) : lasts, from: 0, source, ...more};
  return {project: withClips(project, [...project.clips, clip]), clip};
}

// ---- how a clip runs through its source ----
//
// `speed` is how much of the source passes in a sample, over the whole clip. With a `curve` it is
// the mean of a speed that changes: `curve.points` are [part of what is shown, speed]. A clip that
// was cut keeps the next point on either side of the cut, so that its bends stay as they were.

/** The speed of a curve at a part of what is shown: it goes gently from point to point. */
export function speedAt(points, x) {
  const next = points.findIndex(([at]) => at > x);
  if (next < 0) return points.at(-1)[1];
  if (!next) return points[0][1];
  const [a, from] = points[next - 1], [b, to] = points[next], t = (1 - Math.cos((x - a) / (b - a) * Math.PI)) / 2;
  return from * (to / from) ** t;
}
const STEPS = 512, TABLES = new WeakMap();
/** The time that has passed at each part of a curve, when all of its source takes one second at speed 1. */
function tableOf(points) {
  let table = TABLES.get(points);
  if (!table) {
    table = new Float64Array(STEPS + 1);
    let last = 1 / speedAt(points, 0);
    for (let i = 1; i <= STEPS; i++) { const now = 1 / speedAt(points, i / STEPS), middle = 1 / speedAt(points, (i - 0.5) / STEPS); table[i] = table[i - 1] + (last + 4 * middle + now) / 6 / STEPS; last = now; }
    TABLES.set(points, table);
  }
  return table;
}
/** The points of a curve as a hand can move them: from the start of the clip to its end. */
export const pointsOf = (points) => points[0][0] === 0 && points.at(-1)[0] === 1 ? points : [[0, speedAt(points, 0)], ...points.filter(([x]) => x > 0.001 && x < 0.999), [1, speedAt(points, 1)]];
/** The mean speed of a curve. */
export const meanOf = (points) => 1 / tableOf(points)[STEPS];
/** How far into what it shows a clip is `at` samples after its start; before and after the clip it goes on at the speed of that end. */
export function sourceAt(clip, at) {
  const speed = clip.speed || 1, points = clip.curve?.points;
  if (!points) return at * speed;
  const table = tableOf(points), whole = clip.length * speed, time = at / clip.length * table[STEPS];
  if (time <= 0) return time * speedAt(points, 0) * whole;
  if (time >= table[STEPS]) return whole + (time - table[STEPS]) * speedAt(points, 1) * whole;
  let low = 0, high = STEPS;
  while (high - low > 1) { const middle = (low + high) >> 1; if (table[middle] <= time) low = middle; else high = middle; }
  return (low + (time - table[low]) / (table[high] - table[low])) / STEPS * whole;
}
/** The other way round: when a clip is `offset` samples into what it shows. */
export function playedAt(clip, offset) {
  const speed = clip.speed || 1, points = clip.curve?.points;
  if (!points) return offset / speed;
  const table = tableOf(points), x = offset / (clip.length * speed), scale = clip.length / table[STEPS];
  if (x <= 0) return x / speedAt(points, 0) * scale;
  if (x >= 1) return (table[STEPS] + (x - 1) / speedAt(points, 1)) * scale;
  const i = Math.min(STEPS - 1, Math.floor(x * STEPS));
  return (table[i] + (table[i + 1] - table[i]) * (x * STEPS - i)) * scale;
}
/** What a clip has when it lasts from `a` to `b`, in samples after its start as it is: each moment that stays shows what it did. */
export function partOf(clip, a, b) {
  const first = sourceAt(clip, a), from = (clip.from || 0) + Math.round(first), points = clip.curve?.points;
  if (!points || (a === 0 && b === clip.length)) return {from, length: b - a};
  const last = sourceAt(clip, b), whole = clip.length * (clip.speed || 1), wide = last - first, moved = points.map(([x, speed]) => [(x * whole - first) / wide, speed]);
  return {from, length: b - a, speed: wide / (b - a), curve: {...clip.curve, points: moved.filter(([x], i) => (moved[i + 1]?.[0] ?? 1) > 0 && (moved[i - 1]?.[0] ?? 0) < 1)}};
}

/**
 * Another source for a clip: another try of what was made, or another file. The clip keeps its
 * place and its looks, and its length as far as the new source and the next clip allow; a sound
 * that was there whole is whole again. The sound of a video changes with it.
 */
export function swap(project, id, source) {
  const clip = clipOf(project, id), old = clip?.source;
  if (!clip || locked(project, clip) || trackKind(source) !== trackKind(old)) return project;
  const speed = clip.speed || 1, ends = SOURCES[source.kind].ends && source.length, next = onTrack(project, clip.track).find((other) => other.start >= endOf(clip))?.start ?? Infinity;
  const entire = trackKind(source) === "sound" && old.length && !clip.from && Math.floor(old.length / speed) <= clip.length + RATE / 100;
  const from = ends && clip.from + SHORTEST * speed > source.length ? 0 : clip.from, left = ends ? Math.floor((source.length - from) / speed) : Infinity;
  // A take a few frames shorter plays a hair slower rather than leave a gap before the next clip.
  const slower = trackKind(source) === "picture" && left < clip.length && clip.length - left <= clip.length / 50;
  const length = slower ? clip.length : Math.max(SHORTEST, Math.min(entire ? left : clip.length, left, next - clip.start));
  const {sound, ...kept} = source, mate = old.kind === "video" && clip.link && project.clips.find((other) => other.link === clip.link && other.id !== id && other.source.url === old.url);
  if (sound === false && clip.own) project = withClips(project, project.clips.map((other) => other === clip ? (({own, ...rest}) => rest)(clip) : other));
  const now = clipOf(project, id), fresh = {source: kept, ...kept.url !== old.url && {...clip.beats && {beats: undefined}, ...clip.even && {even: undefined}}, from, length, ...slower && {speed: Math.floor((source.length - from) / length * 1e6) / 1e6}};
  return withClips(project, project.clips.filter((other) => other !== mate || sound !== false).map((other) => other === now ? fitted({...now, ...fresh}) : other === mate ? fitted({...mate, ...fresh, source: {...kept, kind: "audio"}}) : other));
}

/** The clips that move together with `ids`: a video and the sound that came with it. */
export function together(project, ids) {
  const links = new Set(project.clips.filter((clip) => ids.has(clip.id) && clip.link).map(({link}) => link));
  return links.size ? new Set([...ids, ...project.clips.filter((clip) => links.has(clip.link)).map(({id}) => id)]) : ids;
}

/** Clips that were put in a group are chosen as one. */
export function grouped(project, ids) {
  const groups = new Set(project.clips.filter((clip) => ids.has(clip.id) && clip.group).map(({group}) => group));
  return groups.size ? new Set([...ids, ...project.clips.filter((clip) => groups.has(clip.group)).map(({id}) => id)]) : ids;
}
export const setGroup = (project, ids, group) => withClips(project, project.clips.map((clip) => ids.has(clip.id) ? group ? {...clip, group} : (({group: gone, ...rest}) => rest)(clip) : clip));

/** The step nearest to `by` at which none of the `moving` clips lands on one that stays. */
function room(project, moving, held, by) {
  const others = new Map();
  for (const clip of project.clips) if (!held.has(clip.id)) (others.get(clip.track) || others.set(clip.track, []).get(clip.track)).push(clip);
  const low = -Math.min(...moving.map(({start}) => start)), steps = [Math.max(low, by)];
  for (const clip of moving) for (const other of others.get(clip.track) || []) steps.push(other.start - endOf(clip), endOf(other) - clip.start);
  const fits = (step) => step >= low && moving.every((clip) => !(others.get(clip.track) || []).some((other) => other.start < endOf(clip) + step && endOf(other) > clip.start + step));
  return steps.sort((a, b) => Math.abs(a - by) - Math.abs(b - by)).find(fits) ?? 0;
}

/**
 * Move clips by `by` samples, and `lead` (one of them) to the track `to`. They keep their places
 * to each other. On their own tracks they stop beside the clips in the way; on another track that
 * is taken at that time, the lead clip gets a new one; so it does at the place `at` from the top.
 */
export function move(project, ids, by, {lead, to, at} = {}) {
  // Between two tracks the lead clip gets a new one there.
  const first = at !== undefined && clipOf(project, lead);
  if (first && !locked(project, first)) {
    // The only clip of a track takes its track along, so that no empty one is left behind.
    const from = project.tracks.findIndex((track) => track.id === first.track);
    if (onTrack(project, first.track).length === 1) project = moveTrack(project, first.track, at > from ? at - 1 : at);
    else ({project, track: {id: to}} = addTrack(project, project.tracks[from].kind, {}, at));
  }
  let moving = project.clips.filter((clip) => ids.has(clip.id) && !locked(project, clip));
  if (!moving.length) return project;
  const held = new Set(moving.map(({id}) => id)), chosen = moving.find(({id}) => id === lead), target = chosen && to && to !== chosen.track && trackOf(project, to);
  by = Math.max(Math.round(by), -Math.min(...moving.map(({start}) => start)));
  if (target && !target.locked && target.kind === trackOf(project, chosen.track).kind) {
    let home = target.id;
    if (!isFree(project, home, chosen.start + by, chosen.length, held)) { const made = addTrack(project, target.kind); project = made.project; home = made.track.id; }
    moving = moving.map((clip) => clip === chosen ? {...clip, track: home} : clip);
    // Two that move together never end on each other.
    if (moving.some((clip) => clip.id !== lead && clip.track === home && clip.start < endOf(chosen) && endOf(clip) > chosen.start)) moving = moving.map((clip) => clip.id === lead ? chosen : clip);
  }
  by = room(project, moving, held, by);
  const placed = new Map(moving.map((clip) => [clip.id, by || clip !== clipOf(project, clip.id) ? {...clip, start: clip.start + by} : clip]));
  return withClips(project, project.clips.map((clip) => placed.get(clip.id) || clip));
}

/** Put the clips of a track that begin at `time` or later `by` samples further on, or back when it is negative. */
const push = (clips, track, time, by, but) => by ? clips.map((clip) => clip.track === track && clip.id !== but && clip.start >= time ? {...clip, start: Math.max(0, clip.start + by)} : clip) : clips;

/**
 * Move the start or the end of a clip to `time`, as far as its neighbour and its source allow.
 * With `ripple` the clips behind it follow, so that neither a gap nor a neighbour is in the way.
 * With `loose` it may lie over its neighbours for the moment: `pack` puts them in order.
 */
export function trim(project, id, side, time, {ripple = false, loose = false} = {}) {
  const clip = clipOf(project, id);
  if (!clip || locked(project, clip)) return project;
  const row = onTrack(project, clip.track), i = row.indexOf(clip);
  const total = SOURCES[clip.source.kind].ends && clip.source.length ? clip.source.length : Infinity;
  // How far its source reaches before its start, and from its start on.
  const least = total === Infinity ? -Infinity : -Math.floor(-playedAt(clip, -clip.from)), most = total === Infinity ? Infinity : Math.floor(playedAt(clip, total - clip.from));
  const part = (a, b) => total === Infinity ? {length: b - a} : partOf(clip, a, b);
  let next;
  if (ripple) {
    const by = side === "start" ? clampTo(Math.round(time) - clip.start, least, clip.length - SHORTEST) : 0, length = side === "start" ? clip.length - by : clampTo(Math.round(time) - clip.start, SHORTEST, Math.max(SHORTEST, most));
    next = fitted({...clip, ...part(by, by + length), ...by && clip.keys && {keys: shifted(clip.keys, -by)}});
    return withClips(project, push(project.clips.map((other) => other === clip ? next : other), clip.track, endOf(clip), length - clip.length, id));
  }
  if (side === "start") {
    const low = Math.max(loose ? -Infinity : i ? endOf(row[i - 1]) : 0, total === Infinity ? loose ? -Infinity : 0 : clip.start + least);
    const start = clampTo(Math.round(time), low, endOf(clip) - SHORTEST);
    next = {...clip, ...part(start - clip.start, clip.length), start, ...clip.keys && {keys: shifted(clip.keys, clip.start - start)}};
  } else {
    const high = Math.min(loose ? Infinity : row[i + 1]?.start ?? Infinity, clip.start + most);
    next = {...clip, ...part(0, clampTo(Math.round(time), clip.start + SHORTEST, Math.max(clip.start + SHORTEST, high)) - clip.start)};
  }
  return withClips(project, project.clips.map((other) => other === clip ? fitted(next) : other));
}

/** Keys keep their place in the picture when the clip's start moves. */
const shifted = (keys, by) => Object.fromEntries(Object.entries(keys).map(([name, list]) => [name, list.map(([time, ...key]) => [time + by, ...key])]));

/** Fades never meet inside a clip. */
function fitted(clip) {
  const {fadeIn = 0, fadeOut = 0, length} = clip;
  if (fadeIn + fadeOut <= length) return clip;
  const rise = Math.min(fadeIn, length);
  return {...clip, fadeIn: rise, fadeOut: Math.min(fadeOut, length - rise)};
}

/** Cut `ids`, or every clip under `time` when there are none, in two. Gives the project and the new halves. */
export function split(project, time, ids) {
  const at = Math.round(time), right = new Set(), links = new Map();
  const clips = project.clips.flatMap((clip) => {
    if ((ids?.size && !ids.has(clip.id)) || locked(project, clip) || at - clip.start < SHORTEST || endOf(clip) - at < SHORTEST) return [clip];
    const {fadeIn, fadeOut, soundIn, soundOut, ...rest} = clip, done = at - clip.start, {join, ...later} = rest;
    const second = {...later, id: newId(), start: at, ...partOf(clip, done, clip.length), ...fadeOut && {fadeOut: Math.min(fadeOut, clip.length - done)}, ...soundOut && {soundOut}};
    // Both halves of a video keep the sound that lies under them.
    if (clip.link) { if (!links.has(clip.link)) links.set(clip.link, newId()); second.link = links.get(clip.link); }
    right.add(second.id);
    if (clip.keys) second.keys = shifted(clip.keys, -done);
    return [{...rest, ...partOf(clip, 0, done), ...fadeIn && {fadeIn: Math.min(fadeIn, done)}, ...soundIn && {soundIn}}, second];
  });
  return {project: right.size ? withClips(project, clips) : project, right};
}

/**
 * Hold the picture of a clip at `time` for `length` samples: `source` is that picture. What comes
 * after it, and the sound that belongs to it, waits as long.
 */
export function freeze(project, id, time, source, length) {
  const at = Math.round(time), clip = clipOf(project, id);
  if (!clip || locked(project, clip) || at < clip.start || at > endOf(clip)) return {project, clip: null};
  const pair = together(project, new Set([id])), rows = project.clips.filter((other) => pair.has(other.id) && !locked(project, other)).map(({track}) => track), look = {};
  for (const name of LOOKS) { const value = name === "mask" ? maskAt(clip, at - clip.start) : valueAt(clip, name, at - clip.start); if (value !== undefined && !["fadeIn", "fadeOut", "enter", "leave", "loop", "volume"].includes(name)) look[name] = value; }
  let next = split(project, at, pair).project;
  // Too near to an edge to cut there: it goes before or after the clip.
  const cut = clipOf(next, id).length < clip.length ? at : at - clip.start < clip.length / 2 ? clip.start : endOf(clip);
  for (const track of new Set(rows)) next = withClips(next, push(next.clips, track, cut, length));
  return place(next, source, {...look, track: clip.track, start: cut, length});
}

/** Take clips out. With `ripple`, what follows on the same tracks moves up into the gap. */
export function remove(project, ids, {ripple = false} = {}) {
  const gone = project.clips.filter((clip) => ids.has(clip.id) && !locked(project, clip));
  if (!gone.length) return project;
  const kept = project.clips.filter((clip) => !gone.includes(clip));
  return withClips(project, !ripple ? kept : kept.map((clip) => {
    const by = gone.reduce((sum, other) => sum + (other.track === clip.track && other.start < clip.start ? other.length : 0), 0);
    return by ? {...clip, start: clip.start - by} : clip;
  }));
}

/** Put copies of clips at `time`, with the same distances between them. */
export function paste(project, copies, time) {
  if (!copies.length) return {project, ids: new Set()};
  const first = Math.min(...copies.map(({start}) => start)), ids = new Set(), links = new Map(), groups = new Map();
  for (const {id, track, start, length, source, link, group, join, ...more} of [...copies].sort((a, b) => a.start - b.start)) {
    if (link && !links.has(link)) links.set(link, newId());
    if (group && !groups.has(group)) groups.set(group, newId());
    const put = place(project, source, {...more, track, length, start: time + start - first, ...link && {link: links.get(link)}, ...group && {group: groups.get(group)}});
    project = put.project;
    ids.add(put.clip.id);
  }
  return {project, ids};
}

// ---- the main track ----

/** The lowest track of pictures is the main one: with its magnet on, its clips lie one after the other from the beginning. */
export const mainOf = (project) => project.tracks.findLast(({kind}) => kind === "picture");
export const isPacked = (project) => { let at = 0; return onTrack(project, mainOf(project)?.id).every((clip) => { const here = clip.start === at; at = endOf(clip); return here; }); };

/**
 * `after` is `before` with a change to it. When the change is to the main track, close it up again:
 * a gap is gone and what lies over another clip follows it, in the `order` of ids given, else by
 * their starts. With `linked`, pictures, texts and effects over a clip of the main track move with
 * it, and go when it goes. The sound that came with a video always moves with it.
 */
export function pack(before, after, {linked = true, order = null} = {}) {
  const main = mainOf(after);
  if (!main || main.locked || mainOf(before)?.id !== main.id) return after;
  const old = onTrack(before, main.id), was = new Map(before.clips.map((clip) => [clip.id, clip]));
  let row = onTrack(after, main.id), at = 0;
  if (!order && row.length === old.length && row.every((clip, i) => clip.id === old[i].id && clip.start === old[i].start && clip.length === old[i].length)) return after;
  if (order) row = order.map((id) => clipOf(after, id));
  const placed = new Map(), links = new Map();
  for (const clip of row) { placed.set(clip.id, at); if (clip.link) links.set(clip.link, at - clip.start); at += clip.length; }
  const kinds = new Map(after.tracks.map((track) => [track.id, track])), stay = [], moved = [];
  for (const clip of after.clips) {
    if (placed.has(clip.id)) { stay.push(clip.start === placed.get(clip.id) ? clip : {...clip, start: placed.get(clip.id)}); continue; }
    const first = was.get(clip.id), track = kinds.get(clip.track);
    if (clip.link && links.has(clip.link)) { const by = links.get(clip.link); (by || clip.start !== first?.start || clip.length !== first?.length ? moved : stay).push(by ? {...clip, start: Math.max(0, clip.start + by)} : clip); continue; }
    const over = linked && first && first.start === clip.start && first.track === clip.track && track.kind !== "sound" && !track.locked && old.find((one) => one.start <= clip.start && endOf(one) > clip.start);
    if (!over) { stay.push(clip); continue; }
    if (!clipOf(after, over.id)) continue;
    const by = (placed.get(over.id) ?? over.start) - over.start;
    if (by) moved.push({...clip, start: Math.max(0, clip.start + by)}); else stay.push(clip);
  }
  let next = withClips(after, stay);
  // Two that lay under one another may now meet: the later one goes on another track.
  for (const clip of moved) {
    const {kind} = kinds.get(clip.track);
    let home = [clip.track, ...next.tracks.filter((track) => track.kind === kind && track !== main && !track.locked).map(({id}) => id)].find((id) => isFree(next, id, clip.start, clip.length));
    if (!home) { const made = addTrack(next, kind); next = made.project; home = made.track.id; }
    next = withClips(next, [...next.clips, home === clip.track ? clip : {...clip, track: home}]);
  }
  return next;
}

/** Put clips, one after the other, on the main track at the cut nearest to `time`; the others make room. `before` is the project they were not moved in yet. */
export function insert(project, ids, time, {linked = true, before = project} = {}) {
  const main = mainOf(project), those = project.clips.filter(({id}) => ids.has(id)).sort((a, b) => a.start - b.start), rest = onTrack(project, main.id).filter(({id}) => !ids.has(id));
  if (!those.length || main.locked) return project;
  let at = 0, slot = rest.length;
  for (const [i, {length}] of rest.entries()) { if (time < at + length / 2) { slot = i; break; } at += length; }
  const next = withClips(project, project.clips.map((clip) => ids.has(clip.id) && clip.track !== main.id ? {...clip, track: main.id} : clip));
  return pack(before, next, {linked, order: rest.map(({id}) => id).toSpliced(slot, 0, ...those.map(({id}) => id))});
}

/** The empty stretch of a track at a time, as {from, to}, when a clip comes after it. */
export function gapOf(project, track, time) {
  const row = onTrack(project, track), next = row.find(({start}) => start > time), from = row.reduce((end, clip) => clip.start <= time ? Math.max(end, endOf(clip)) : end, 0);
  return next && from <= time ? {from, to: next.start} : null;
}
/** Move what comes after a gap up to what is before it; without a time, close every gap of the track. */
export function closeGap(project, track, time) {
  if (trackOf(project, track)?.locked) return project;
  if (time !== undefined) { const gap = gapOf(project, track, time); return gap ? withClips(project, push(project.clips, track, gap.to, gap.from - gap.to)) : project; }
  let at = 0;
  const starts = new Map(onTrack(project, track).map((clip) => { const start = at; at += clip.length; return [clip.id, start]; }));
  return withClips(project, project.clips.map((clip) => starts.has(clip.id) && starts.get(clip.id) !== clip.start ? {...clip, start: starts.get(clip.id)} : clip));
}

// ---- transitions ----

/** How long a transition between two clips can be. Half of it lies on each, and neither gets shorter. */
export const joinRoom = (a, b) => Math.min(a.length, b.length, LONGEST_JOIN);
/** The cuts where one picture follows another without a gap: {id: of the later clip, track, time, room}. */
export function cutsOf(project, track) {
  return project.tracks.filter((one) => one.kind === "picture" && !one.locked && (!track || one.id === track)).flatMap(({id}) => { const row = onTrack(project, id); return row.flatMap((clip, i) => i && endOf(row[i - 1]) === clip.start ? [{id: clip.id, track: id, time: clip.start, room: joinRoom(row[i - 1], clip)}] : []); });
}
/** The cut a transition goes to: the nearest one, beside the one selected clip or on the main track when they have any. */
export function nearestCut(project, time, {selected = new Set(), track} = {}) {
  const all = cutsOf(project, track), [id] = selected, clip = selected.size === 1 && clipOf(project, id), near = (list) => list.length ? list.reduce((best, cut) => Math.abs(cut.time - time) < Math.abs(best.time - time) ? cut : best) : null;
  return clip && near(all.filter((cut) => cut.track === clip.track && (cut.id === id || cut.time === endOf(clip)))) || near(all.filter((cut) => cut.track === mainOf(project).id)) || near(all);
}
/** Put a transition before a clip, change it, or take it away with null. */
export const setJoin = (project, ids, join) => withClips(project, project.clips.map((clip) => { if (!ids.has(clip.id)) return clip; const {join: was, ...rest} = clip; return join ? {...rest, join: {...was, ...join}} : rest; }));
/** Give every cut of a track the same transition. */
export const joinAll = (project, track, {id, length}) => { const cuts = new Map(cutsOf(project, track).filter(({room}) => room >= SHORTEST).map((cut) => [cut.id, cut.room])); return withClips(project, project.clips.map((clip) => cuts.has(clip.id) ? {...clip, join: {id, length: Math.min(length, cuts.get(clip.id))}} : clip)); };

/**
 * A transition is only where two clips meet, and no longer than they allow. In a project of before,
 * it was the fade of the later clip.
 */
export function tidy(project) {
  const changed = new Map();
  for (const {id, kind} of project.tracks) if (kind === "picture") for (const [i, clip] of onTrack(project, id).entries()) {
    if (!clip.join && !clip.fadeIn && !(clip.enter in OLD)) continue;
    const before = i ? onTrack(project, id)[i - 1] : null, meets = before && endOf(before) === clip.start;
    let {join, ...next} = clip;
    if (!join && meets && next.fadeIn && (next.enter === undefined || next.enter in OLD)) { join = {id: OLD[next.enter || "dissolve"], length: next.fadeIn}; delete next.fadeIn; }
    if (next.enter in OLD) delete next.enter;
    const length = join && meets ? Math.min(Math.round(join.length), joinRoom(before, clip)) : 0;
    if (length >= SHORTEST) next.join = length === join.length ? join : {...join, length};
    if (next.join !== clip.join || next.enter !== clip.enter || next.fadeIn !== clip.fadeIn) changed.set(clip.id, next);
  }
  return changed.size ? withClips(project, project.clips.map((clip) => changed.get(clip.id) || clip)) : project;
}

// ---- the sound of a video ----

/** A video plays its own sound until it is taken out as a clip of its own, or put back. */
export function takeSound(project, id) {
  const clip = clipOf(project, id);
  if (!clip?.own || locked(project, clip)) return project;
  const {own, soundIn, soundOut, volume, even, keys, ...rest} = clip, {volume: level, ...others} = keys || {}, {width, height, ...source} = clip.source, whole = clip.source.kind === "compound" ? clip.source : source;
  const next = withClips(project, project.clips.map((other) => other === clip ? {...rest, ...Object.keys(others).length && {keys: others}} : other));
  return place(next, soundOf({...whole, kind: clip.source.kind}), {start: clip.start, length: clip.length, from: clip.from, ...clip.speed && {speed: clip.speed}, ...clip.curve && {curve: clip.curve}, ...clip.pitch && {pitch: true}, ...volume !== undefined && {volume}, ...even && {even}, ...level && {keys: {volume: level}}, ...soundIn && {fadeIn: soundIn}, ...soundOut && {fadeOut: soundOut}}).project;
}
export function putSound(project, id) {
  const clip = clipOf(project, id);
  if (!clip || locked(project, clip)) return project;
  const mate = clip.link && project.clips.find((other) => other.link === clip.link && other.id !== id && other.source.url === clip.source.url), {link, ...rest} = clip;
  return withClips(project, project.clips.filter((other) => other !== mate).map((other) => other === clip ? {...mate ? rest : clip, own: true, ...mate?.volume !== undefined && {volume: mate.volume}, ...mate?.even && {even: mate.even}} : other));
}

/** Change what clips look or sound like. */
export function setClips(project, ids, change) {
  return withClips(project, project.clips.map((clip) => ids.has(clip.id) && !locked(project, clip) ? fitted({...clip, ...change}) : clip));
}

/** Play a clip faster or slower: it shows the same part of its source in less or more time. */
export function setSpeed(project, id, speed, {loose = false} = {}) {
  const clip = clipOf(project, id);
  if (!clip || locked(project, clip)) return project;
  const shown = clip.length * (clip.speed || 1);
  speed = clampTo(speed, SPEEDS[0], Math.max(clip.speed || 1, Math.min(SPEEDS[1], shown / BRIEFEST)));
  const row = onTrack(project, clip.track), next = row[row.indexOf(clip) + 1];
  const length = Math.max(SHORTEST, Math.min(Math.round(shown / speed), (loose ? Infinity : next?.start ?? Infinity) - clip.start));
  const {curve, ...rest} = clip;
  return withClips(project, project.clips.map((other) => other === clip ? fitted({...rest, speed, length}) : other));
}
/** Give a clip a speed that changes, or null for one speed again. What it shows stays the same. */
export function setCurve(project, id, curve, {loose = false} = {}) {
  const clip = clipOf(project, id);
  if (!curve) return setSpeed(project, id, 1, {loose});
  if (!clip || locked(project, clip)) return project;
  const points = curve.points.map(([x, speed]) => [clampTo(x, 0, 1), clampTo(speed, ...CURVED)]).sort((a, b) => a[0] - b[0]);
  const row = onTrack(project, clip.track), next = loose ? Infinity : row[row.indexOf(clip) + 1]?.start ?? Infinity, shown = clip.length * (clip.speed || 1), speed = Math.min(meanOf(points), shown / SHORTEST), length = Math.round(shown / speed);
  let made = {...clip, curve: {...curve, points}, speed: shown / length, length};
  if (clip.start + length > next) made = {...made, ...partOf(made, 0, next - clip.start)};
  return withClips(project, project.clips.map((other) => other === clip ? fitted(made) : other));
}

/** Set values of clips at a time of the project: where a value already moves, this makes or changes the key there. */
export function setAt(project, ids, change, time) {
  return withClips(project, project.clips.map((clip) => {
    if (!ids.has(clip.id) || locked(project, clip)) return clip;
    const plain = {}, keys = {...clip.keys}, at = clampTo(Math.round(time - clip.start), 0, clip.length);
    for (const [name, value] of Object.entries(change)) {
      const moves = keys[name]?.length;
      if (!moves || name === "mask") plain[name] = value;
      // Another shape, or none, begins anew.
      if (moves && name === "mask" && (value?.shape !== clip.mask?.shape || value.shape === "pen" && !value.closed)) delete keys.mask;
      else if (moves) keys[name] = withKey(keys[name], at, name === "mask" ? placed(value) : value);
    }
    const {keys: was, ...rest} = clip;
    return fitted({...rest, ...plain, ...Object.keys(keys).length && {keys}});
  }));
}
const KEY = RATE / 60;                         // keys nearer to each other than this are one
const withKey = (list, at, value) => { const was = list.find(([time]) => Math.abs(time - at) <= KEY); return [...list.filter(([time]) => Math.abs(time - at) > KEY), [at, value, ...was?.[2] ? [was[2]] : []]].sort((a, b) => a[0] - b[0]); };
/** What of a mask can change over time: a key of a mask holds all of it. */
const placed = ({x = 0, y = 0, w = 0.7, h = 0.7, angle = 0, feather = 0, round = 0, points}) => ({x, y, w, h, angle, feather, round, ...points && {points}});
/** The mask of a clip `at` samples after its start. */
export const maskAt = (clip, at) => clip.mask && clip.keys?.mask?.length ? {...clip.mask, ...valueAt(clip, "mask", at)} : clip.mask;
const hold = (clip, name, value) => ({[name]: name === "mask" ? {...clip.mask, ...value} : value});
/** The key of a value at a time of the project, if there is one. */
export const keyAt = (clip, name, time) => clip.keys?.[name]?.find(([at]) => Math.abs(at - (time - clip.start)) <= KEY);
/** Put a key at a time, or take away the one that is there. Without its last key a value stays as it was there. */
export function toggleKey(project, id, name, time, usual) {
  const clip = clipOf(project, id);
  if (!clip || locked(project, clip)) return project;
  if (name === "mask" && !clip.mask) return project;
  const at = clampTo(Math.round(time - clip.start), 0, clip.length), found = keyAt(clip, name, time), value = name === "mask" ? placed(maskAt(clip, at)) : valueAt(clip, name, at, usual), {[name]: own = [], ...others} = clip.keys || {};
  const list = found ? own.filter((key) => key !== found) : withKey(own, at, value), {keys, ...rest} = clip, next = {...others, ...list.length && {[name]: list}};
  return withClips(project, project.clips.map((other) => other === clip ? {...rest, ...!list.length && hold(clip, name, value), ...Object.keys(next).length && {keys: next}} : other));
}

/** Give the values named, or all, another list of keys: `change(list, name)` gives it. A value without keys stays as its last one was. */
export function setKeys(project, id, change, names) {
  const clip = clipOf(project, id);
  if (!clip || locked(project, clip)) return project;
  const {keys, ...rest} = clip, next = {...keys};
  for (const name of names || Object.keys(next)) {
    const was = next[name] || [], list = change(was, name);
    if (list.length) next[name] = [...list].sort((a, b) => a[0] - b[0]); else { delete next[name]; if (was.length) Object.assign(rest, hold(clip, name, was[0][1])); }
  }
  return withClips(project, project.clips.map((other) => other === clip ? {...rest, ...Object.keys(next).length && {keys: next}} : other));
}
/** Move the keys at `at` samples after the start of a clip to another place in it. */
export function moveKeys(project, id, at, to, names) {
  const clip = clipOf(project, id), put = clip && clampTo(Math.round(to), 0, clip.length), near = (time) => Math.abs(time - at) <= KEY;
  return setKeys(project, id, (list) => { const moved = list.find(([time]) => near(time)); return moved ? [...list.filter((key) => key !== moved && Math.abs(key[0] - put) > KEY), [put, ...moved.slice(1)]] : list; }, names);
}
export const removeKeys = (project, id, at) => setKeys(project, id, (list) => list.filter(([time]) => Math.abs(time - at) > KEY));
/** How the values go on from the keys at `at`. */
export const easeKeys = (project, id, at, ease) => setKeys(project, id, (list) => list.map((key) => Math.abs(key[0] - at) <= KEY ? [key[0], key[1], ease] : key));

/** The marks of a project, in order: places a person wants to find again. */
export const marksOf = (project) => project.marks || [];
export const setMarks = (project, marks) => ({...project, marks: [...marks].sort((a, b) => a.time - b.time)});
/** Put a mark at a time, or take away the one that is there. */
export function toggleMark(project, time, reach = RATE / 60) {
  const at = Math.round(time), marks = marksOf(project), found = marks.find((mark) => Math.abs(mark.time - at) <= reach);
  return setMarks(project, found ? marks.filter((mark) => mark !== found) : [...marks, {id: newId(), time: at, name: ""}]);
}

// The beats of a clip are samples of its source, so they stay on the music when it is cut, moved
// or played faster.

/** The beats marked on a clip that can be seen, as times of the project. */
export const beatsIn = (clip) => (clip.beats || []).map((beat) => clip.start + Math.round(playedAt(clip, beat - (clip.from || 0)))).filter((time) => time >= clip.start && time <= endOf(clip));
/** Whether beats can be marked on a clip. */
export const hasBeats = (clip) => Boolean(clip && SOURCES[clip.source.kind]?.ends);
export const setBeats = (project, id, beats) => setClips(project, new Set([id]), {beats: beats?.length ? [...new Set(beats)].sort((a, b) => a - b) : undefined});
/** Mark a beat on a clip at a time of the project, or take away the one that is there. */
export function toggleBeat(project, id, time, reach = RATE / 60) {
  const clip = clipOf(project, id), near = (clip.beats || []).find((beat) => Math.abs(clip.start + playedAt(clip, beat - (clip.from || 0)) - time) <= reach);
  return setBeats(project, id, near === undefined ? [...clip.beats || [], Math.round((clip.from || 0) + sourceAt(clip, time - clip.start))] : clip.beats.filter((beat) => beat !== near));
}

/** A clip no longer moves with the sound that came with it. */
export function unlink(project, ids) {
  const all = together(project, ids);
  return withClips(project, project.clips.map((clip) => all.has(clip.id) && clip.link ? (({link, ...rest}) => rest)(clip) : clip));
}

/** The sound tracks heard: those set to solo, or without any all that are not muted. */
export function heard(project) {
  const list = project.tracks.filter(({kind}) => kind === "sound"), alone = list.some(({solo}) => solo);
  return list.filter(({solo, mute}) => alone ? solo : !mute);
}

/** The times worth catching on, in order: where clips but `but` begin and end, and `more`. */
export function edges(project, but = new Set(), more = []) {
  return [...new Set([0, ...more, ...marksOf(project).map(({time}) => time), ...project.clips.filter(({id}) => !but.has(id)).flatMap((clip) => [clip.start, endOf(clip), ...clip.beats ? beatsIn(clip) : []])])].sort((a, b) => a - b);
}

/** Move `by` so that one of `points` lands on the nearest of `times` within `reach`. */
export function catchOn(points, by, times, reach) {
  let best = null;
  for (const point of points) {
    const at = point + by;
    let low = 0, high = times.length;
    while (low < high) { const middle = (low + high) >> 1; if (times[middle] < at) low = middle + 1; else high = middle; }
    for (const time of [times[low - 1], times[low]]) {
      if (time !== undefined && Math.abs(time - at) <= reach && (!best || Math.abs(time - at) < Math.abs(best.time - best.at))) best = {time, at, by: by + time - at};
    }
  }
  return best ? {by: best.by, at: best.time} : {by, at: null};
}

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const FIELDS = ["name", "width", "height", "fps", "volume", "background", "marks"];

/** What makes `to` out of `from`: the new and different tracks and clips by their ids, null for those gone. Null when nothing differs. */
export function diff(from, to) {
  const patch = {};
  for (const field of FIELDS) if (!same(from[field], to[field])) (patch.set ||= {})[field] = to[field] ?? null;
  for (const name of ["tracks", "clips"]) {
    if (from[name] === to[name]) continue;
    const before = new Map(from[name].map((item) => [item.id, item])), found = {};
    for (const item of to[name]) { if (!same(before.get(item.id), item)) found[item.id] = item; before.delete(item.id); }
    for (const id of before.keys()) found[id] = null;
    if (Object.keys(found).length) patch[name] = found;
  }
  const order = (project) => project.tracks.map(({id}) => id).join();
  if (order(from) !== order(to)) patch.order = to.tracks.map(({id}) => id);
  return Object.keys(patch).length ? patch : null;
}

/** A project with a patch applied, or null when it no longer fits what others have done since. */
export function apply(project, patch) {
  const merged = (list, items) => {
    if (!items) return list;
    const known = new Set(list.map(({id}) => id));
    return [...list.filter(({id}) => items[id] !== null).map((item) => items[item.id] || item), ...Object.values(items).filter((item) => item && !known.has(item.id))];
  };
  const next = {...project, ...patch.set, tracks: merged(project.tracks, patch.tracks), clips: merged(project.clips, patch.clips)};
  if (patch.order) { const place = (id) => { const at = patch.order.indexOf(id); return at < 0 ? Infinity : at; }; next.tracks = [...next.tracks].sort((a, b) => place(a.id) - place(b.id) || 0); }
  const kinds = new Map(next.tracks.map((track) => [track.id, track.kind])), rows = new Map();
  for (const clip of next.clips) {
    if (kinds.get(clip.track) !== trackKind(clip.source)) return null;
    (rows.get(clip.track) || rows.set(clip.track, []).get(clip.track)).push(clip);
  }
  for (const row of rows.values()) { row.sort((a, b) => a.start - b.start); if (row.some((clip, i) => i && clip.start < endOf(row[i - 1]))) return null; }
  return next;
}

/**
 * The steps this person can take back. A step is what it changed, not a copy of the project: taking
 * it back leaves alone what somebody else, or an agent, has done to other clips in the meantime.
 */
export class History {
  constructor() { this.steps = []; this.at = 0; }
  /** Note the change from `before` to `after`. Changes with the same `merge` right after each other are one step. */
  add(before, after, merge = null) {
    const forth = diff(before, after);
    if (!forth) return false;
    const last = this.steps[this.at - 1];
    if (merge && last?.merge === merge && this.at === this.steps.length) {
      last.first ??= apply(before, last.back);
      if (last.first) { last.forth = diff(last.first, after); last.back = diff(after, last.first); }
      if (!last.first || !last.forth) this.steps.length = --this.at;
      return true;
    }
    if (last) delete last.first;
    this.steps.length = this.at;
    this.steps.push({forth, back: diff(after, before), merge, ...merge && {first: before}});
    if (this.steps.length > 300) this.steps.shift();
    this.at = this.steps.length;
    return true;
  }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.steps.length; }
  /** The project one step back (-1) or forth (1), or null. A step that no longer fits is dropped. */
  move(project, by) {
    while (by < 0 ? this.canUndo : this.canRedo) {
      const at = by < 0 ? this.at - 1 : this.at, step = this.steps[at], next = apply(project, by < 0 ? step.back : step.forth);
      if (next) { this.at += by; step.merge = null; return next; }
      this.steps.splice(at, 1);
      if (by < 0) this.at--;
    }
    return null;
  }
}

const SAFE = /^\/api\/(sessions|projects)\/[\w-]+\/[\w./?=&-]*$/;
const below = (a, b) => (a.kind === "sound") - (b.kind === "sound");
/** A saved project as it can be used, or null: a file may be from another version or damaged. */
export function readProject(saved, depth = 0) {
  if (saved?.version !== 1 || !Array.isArray(saved.tracks) || !Array.isArray(saved.clips)) return null;
  const number = (value, low, high, other) => Number.isFinite(value) ? clampTo(value, low, high) : other;
  const tracks = saved.tracks.filter((track) => track && track.id && KINDS.includes(track.kind)).map((track) => ({...track, id: String(track.id), name: String(track.name || ""),
    ...track.kind === "sound" && {volume: number(track.volume, 0, 4, 1), pan: number(track.pan, -1, 1, 0)}}))
    .sort(below);
  for (const kind of ["picture", "sound"]) if (!tracks.some((track) => track.kind === kind)) tracks.push(newTrack(kind));
  tracks.sort(below);
  const project = {version: 1, name: String(saved.name || ""), width: number(saved.width, 16, 7680, 1920), height: number(saved.height, 16, 7680, 1080), fps: number(saved.fps, 1, 120, 30), volume: number(saved.volume, 0, 4, 1), tracks, clips: []};
  if (/^#[0-9a-f]{6}$/i.test(saved.background)) project.background = saved.background;
  const marks = (Array.isArray(saved.marks) ? saved.marks : []).filter((mark) => mark?.id && Number.isFinite(mark.time));
  if (marks.length) project.marks = marks.map(({id, time, name}) => ({id: String(id), time: samples(time), name: String(name || "")})).sort((a, b) => a.time - b.time);
  const seen = new Set();
  for (let clip of saved.clips) {
    const kind = clip?.source?.kind, home = tracks.find(({id}) => id === clip?.track);
    if (!SOURCES[kind] || !home || home.kind !== trackKind(clip.source) || !clip.id || seen.has(clip.id)) continue;
    if (kind === "compound" || kind === "compoundsound") {
      const {source} = clip, inner = depth < DEEPEST && source.id && readProject({version: 1, ...source}, depth + 1);
      if (!inner) continue;
      const {tracks: rows, clips, width, height, marks: flags} = inner;
      clip = {...clip, source: {...source, id: String(source.id), stamp: String(source.stamp || source.id), length: Math.max(SHORTEST, samples(source.length) || lengthOf(inner)), width, height, tracks: rows, clips, ...flags && {marks: flags}}};
    }
    if (clip.source.url !== undefined && !SAFE.test(clip.source.url)) continue;
    const good = {...clip, start: samples(clip.start), length: Math.max(SHORTEST, samples(clip.length)), from: samples(clip.from)};
    if (!isFree(project, good.track, good.start, good.length)) continue;
    seen.add(clip.id);
    project.clips.push(good);
  }
  return tidy(project);
}

/** Between two values: numbers, or what is made of numbers. Points that have bends on one side only are straight on the other. */
const between = (a, b, x) => typeof a === "number" ? a + ((b ?? a) - a) * x
  : Array.isArray(a) ? !Array.isArray(b) || Array.isArray(a[0]) && a.length !== b.length ? a : Array.from({length: Math.max(a.length, b.length)}, (_, i) => between(a[i] ?? 0, b[i] ?? 0, x))
  : Object.fromEntries(Object.entries(a).map(([name, value]) => [name, between(value, b[name], x)]));
const CURVE = {smooth: (x) => x * x * (3 - 2 * x), line: (x) => x, in: (x) => x * x * x, out: (x) => 1 - (1 - x) ** 3, hold: () => 0};
/** What a clip has for `name` at `time` samples after its start: a value, or one between two keys. */
export function valueAt(clip, name, time, other) {
  const keys = clip.keys?.[name];
  if (!keys?.length) return clip[name] ?? other;
  const next = keys.findIndex(([at]) => at > time);
  if (next < 0) return keys.at(-1)[1];
  if (!next) return keys[0][1];
  const [a, from, ease] = keys[next - 1], [b, to] = keys[next], x = (time - a) / (b - a);
  // Loudness goes straight from key to key; pictures start and stop gently.
  return between(from, to, CURVE[ease || (name === "volume" ? "line" : "smooth")](x));
}
