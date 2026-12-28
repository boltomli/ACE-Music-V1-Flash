// The cuts of a music video as a person edits them. A clip is what the picture shows from its
// `time` until the next clip begins: a theme, or a picture or video of the person's own. Every
// function takes the clips and gives new ones, so a step can be taken back.
import {beatTimes, driftAt} from "/visuals-analysis.js";
import {ENDING, THEMES} from "/visuals-themes.js";

export const SHORTEST = 0.4;       // seconds a clip lasts at least
export const STILL_SECONDS = 4;    // how long an added picture stays
const groupOf = Object.fromEntries(THEMES.map(({id, group}) => [id, group]));

let made = 0;
/** A name for a clip that no other has, in this visit or a saved one. */
export const newId = () => `${Date.now().toString(36)}-${(++made).toString(36)}`;

/**
 * The film nobody has edited: a new theme on each section of the song, in the order they were
 * picked. A list only of Flash scenes closes on the V1 sign.
 */
export function planClips(song, picks, {from = 0, to = song.duration} = {}) {
  const {beat, phase} = song, bar = beat * 4, short = to - from <= 60, apart = short ? 2.4 : 5;
  const starts = [from, ...song.sections.filter((time) => time > from + apart && time < to - apart)];
  const wanted = Math.max(starts.length, Math.min(picks.length, Math.floor((to - from) / (short ? 3.6 : 9))));
  while (starts.length < wanted) {
    // More themes than sections: divide the longest one on a bar line.
    let longest = 0, length = 0;
    starts.forEach((start, i) => {
      const span = (starts[i + 1] ?? to) - start;
      if (span > length) { length = span; longest = i; }
    });
    const even = phase + Math.round((starts[longest] + length / 2 - phase) / bar) * bar, middle = even + driftAt(song, even);
    if (starts.some((start) => Math.abs(start - middle) < apart)) break;
    starts.push(middle);
    starts.sort((a, b) => a - b);
  }
  const clips = starts.map((time, i) => ({id: newId(), time, theme: picks[i % picks.length], shot: i}));
  if (to - from > 30 && picks.every((id) => groupOf[id] === "flash")) clips.push({id: newId(), time: to - 6.5, theme: ENDING.id, shot: 0});
  return clips;
}

/**
 * The film made of video clips: each for as many bars as it lasts, a new one on every section,
 * and none twice in a row. `media` are {url, kind, name, seconds}, in the order of the song.
 */
export function planMedia(song, media, {from = 0, to = song.duration} = {}) {
  const bar = song.beat * 4, clips = [], sections = song.sections.filter((time) => time > from + 1 && time < to - 1);
  let index = 0;
  for (let time = from; time < to - 1;) {
    const {seconds = 5, ...what} = media[index % media.length];
    // On a bar line, by the beat as it is heard.
    const even = song.phase + Math.floor((time + seconds - driftAt(song, time) - song.phase + 0.01) / bar) * bar;
    let end = even + driftAt(song, even);
    if (!(end > time + 1)) end = time + seconds;
    const section = sections.find((start) => start > time + 1 && start < end + 1);
    if (section) end = Math.min(section, time + seconds + 1);
    clips.push({id: newId(), time, theme: "media", shot: 0, offset: 0, hard: true, media: what});
    time = end;
    index++;
    // The second time round begins with another clip, so the same two do not always meet.
    if (media.length > 2 && index % media.length === 0) media = [...media.slice(1), media[0]];
  }
  return clips;
}

/** The clips inside the film with where they start and end; `index` is a clip's place in `clips`. */
export function shown(clips, {from, to}) {
  return clips.map((clip, index) => ({clip, index, start: Math.max(from, index ? clip.time : from), end: Math.min(to, clips[index + 1]?.time ?? to)}))
    .filter(({start, end}) => end > start + 1e-6);
}

/** What the film draws: every clip, and a new camera every few bars inside a long theme, sooner in a `short` film. */
export function cutsOf(song, clips, range = {from: 0, to: song.duration}, short = range.to - range.from <= 60) {
  const shotLength = Math.max(short ? 6 : 11, song.beat * (short ? 8 : 16)), cuts = [];
  for (const {clip, start, end} of shown(clips, range)) {
    if (clip.media) {
      // A clip that begins before the film does is already that far into its video.
      cuts.push({...clip, theme: "media", time: start, end, offset: (clip.offset || 0) + Math.max(0, start - clip.time), shot: clip.shot || 0});
      continue;
    }
    let shot = clip.shot || 0;
    for (let time = start; time === start || time < end - (short ? 3 : 7); time += shotLength) {
      cuts.push({time, theme: clip.theme, shot: shot++, end: Math.min(end, time + shotLength), ...time === start && clip.hard && {hard: true}});
    }
  }
  return cuts;
}

/** Four themes that need nothing but the song; the same ones each time. */
export async function suggested(seed) {
  const {dice, shuffled} = await import("/spin-words.js");
  return shuffled(THEMES.filter(({group}) => !["flash", "own", "holiday"].includes(group)).map(({id}) => id), dice(Number(seed) || 1)).slice(0, 4);
}

export const planCuts = (song, picks, range) => cutsOf(song, planClips(song, picks, range), range);

/** The clip on screen at `time`. */
export function indexAt(clips, time) {
  return Math.max(0, clips.findLastIndex((clip) => clip.time <= time + 1e-6));
}

/** Cut the clip at `time` in two. Null when one half would be too short to see. */
export function split(clips, time, range) {
  const at = shown(clips, range).find(({start, end}) => time > start && time < end);
  if (!at || time - at.start < SHORTEST || at.end - time < SHORTEST) return null;
  const {clip, index, start} = at, second = {...clip, id: newId(), time, shot: (clip.shot || 0) + 1, hard: true};
  if (clip.media?.kind === "video") second.offset = (clip.offset || 0) + time - (index ? clip.time : start);
  return clips.toSpliced(index + 1, 0, second);
}

/** Take a clip out. The one before it stays on screen for longer; the first gives its place to the next. */
export function remove(clips, index) {
  if (clips.length < 2) return null;
  const out = clips.toSpliced(index, 1);
  if (index === 0) out[0] = {...out[0], time: clips[0].time};
  return out;
}

/** Move where a clip begins, and so where the one before it ends. */
export function moveStart(clips, index, time, range) {
  if (index < 1) return clips;
  const low = Math.max(range.from, index > 1 ? clips[index - 1].time : range.from) + SHORTEST, high = Math.min(range.to, clips[index + 1]?.time ?? range.to) - SHORTEST;
  if (high < low) return clips;
  const clip = clips[index], to = Math.max(low, Math.min(high, time));
  const moved = {...clip, time: to};
  // The video stays where it is under the cut, as if a curtain were drawn over it.
  if (clip.media?.kind === "video") moved.offset = Math.max(0, (clip.offset || 0) + to - clip.time);
  return clips.with(index, moved);
}

/** Put a clip at another place in the order. Every clip keeps its length. */
export function reorder(clips, index, place, range) {
  const list = shown(clips, range), from = list.findIndex((entry) => entry.index === index);
  if (from < 0 || place === from || place < 0 || place >= list.length) return clips;
  const moved = list.toSpliced(from, 1);
  moved.splice(place, 0, list[from]);
  let time = range.from;
  return moved.map(({clip, start, end, index: was}) => {
    const next = {...clip, time};
    if (clip.media?.kind === "video" && was) next.offset = (clip.offset || 0) + start - clip.time;
    time += end - start;
    return next;
  });
}

/** Show something else in a clip: `{theme}` or `{media}`. */
export function replace(clips, index, what) {
  const {id, time, hard, shot = 0} = clips[index];
  return clips.with(index, {id, time, shot, ...hard && {hard}, ...what.media ? {theme: "media", media: what.media, offset: 0} : {theme: what.theme}});
}

/** Lay a clip of `length` seconds over what is there from `time` on. */
export function insert(clips, what, time, length, range) {
  const from = Math.max(range.from, Math.min(range.to - SHORTEST, time)), to = Math.min(range.to, from + Math.max(SHORTEST, length));
  const list = shown(clips, range), added = {id: newId(), time: from, shot: 0, hard: true, ...what.media ? {theme: "media", media: what.media, offset: 0} : {theme: what.theme}};
  const before = list.filter(({start}) => start < from - SHORTEST / 2).map(({clip, start}) => ({...clip, time: start, ...clip.media?.kind === "video" && {offset: (clip.offset || 0) + Math.max(0, start - clip.time)}}));
  const after = list.filter(({end}) => end > to + SHORTEST / 2).map(({clip, start}, i) => {
    const begin = Math.max(start, to);
    return {...clip, ...start < from && {id: newId()}, time: begin, ...i === 0 && {hard: true}, ...clip.media?.kind === "video" && {offset: (clip.offset || 0) + begin - clip.time}};
  });
  if (!before.length) added.time = range.from;
  return {clips: [...before, added, ...after], index: before.length};
}

/** Times worth cutting at: the sections, the beats, and `also`. */
export function marks(song) {
  return {beats: beatTimes(song), sections: song.sections.slice(1)};
}

/** The nearest of `times` (in order) within `reach` seconds, else the time itself. */
export function snap(time, times, reach) {
  let low = 0, high = times.length;
  while (low < high) { const middle = (low + high) >> 1; if (times[middle] < time) low = middle + 1; else high = middle; }
  const near = [times[low - 1], times[low]].filter((value) => value !== undefined).sort((a, b) => Math.abs(a - time) - Math.abs(b - time))[0];
  return near !== undefined && Math.abs(near - time) <= reach ? near : time;
}

/** The steps that can be taken back and made again. A step is any value that can be written as JSON. */
export class Steps {
  constructor(first) { this.list = [JSON.stringify(first)]; this.at = 0; }
  add(step) {
    const text = JSON.stringify(step);
    if (text === this.list[this.at]) return false;
    this.list.splice(this.at + 1, Infinity, text);
    if (this.list.length > 200) this.list.shift();
    this.at = this.list.length - 1;
    return true;
  }
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.list.length - 1; }
  move(by) {
    const to = this.at + by;
    if (to < 0 || to >= this.list.length) return null;
    this.at = to;
    return JSON.parse(this.list[to]);
  }
}

/** A saved edit as it can be used, or null: a file may be from another version or damaged. */
export function readEdit(edit, duration) {
  if (!edit || edit.version !== 1 || !Array.isArray(edit.clips)) return null;
  const known = new Set([...THEMES.map(({id}) => id), ENDING.id]), number = (value, other) => Number.isFinite(value) ? value : other;
  const clips = edit.clips.filter((clip) => clip && Number.isFinite(clip.time) && clip.time >= 0 && clip.time < duration
    && (clip.media ? /^\/api\/sessions\/[\w-]+\//.test(clip.media.url) && ["image", "video"].includes(clip.media.kind) : known.has(clip.theme)))
    .sort((a, b) => a.time - b.time)
    .map(({id, time, theme, shot, hard, media, offset, fit}) => ({id: String(id || newId()), time, theme: media ? "media" : theme, shot: number(shot, 0), ...hard && {hard: true},
      ...media && {media: {url: media.url, kind: media.kind, name: String(media.name || "")}, offset: Math.max(0, number(offset, 0))}, ...fit === "whole" && {fit}}));
  if (!clips.length) return null;
  const from = Math.max(0, number(edit.range?.from, 0)), to = Math.min(duration, number(edit.range?.to, duration));
  return {...edit, clips, range: to - from >= 1 ? {from, to} : {from: 0, to: duration}, picks: (edit.picks || []).filter((id) => known.has(id) && id !== ENDING.id)};
}
