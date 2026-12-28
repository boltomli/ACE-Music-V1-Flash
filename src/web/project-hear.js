// What is said or sung in a project, as a small file for a model that writes it down. It is the mix
// itself, so that a clip that is cut, moved or faster is heard where and as it plays.
import {insideOf, isCompound} from "/project-compound.js";
import {RATE, bringsSound, heard, newId, trackOf} from "/project-edit.js";
import {render} from "/project-sound.js";
import {encodeWav} from "/studio.js";

export const WORDS_RATE = 16000;
const SONGS = ["song", "stem"], TAPS = 63;

/** The clips in which somebody may speak, or with `sung` those of songs. Of a song with stems the voice is enough. */
export function voices(project, sung = false, wanted = null) {
  const rows = new Set([...heard(project), ...project.tracks.filter(({kind, mute}) => kind === "picture" && !mute)].map(({id}) => id));
  const list = project.clips.filter(({id, track, source, off, own}) => !off && rows.has(track) && (!wanted || wanted.has(id)) && (isCompound(source) ? (own || source.kind === "compoundsound") && voices(insideOf(source), sung).length : sung ? SONGS.includes(source.kind) : source.kind === "audio" || bringsSound(source) && own));
  const alone = list.filter(({source}) => source.stem?.startsWith("vocals"));
  return sung && alone.length ? alone : list;
}

/** One channel with a third of the samples. What lies above the new rate is taken out before. */
export function thinned([left, right], by = RATE / WORDS_RATE) {
  const middle = (TAPS - 1) / 2, cut = 0.92 / by, taps = Float64Array.from({length: TAPS}, (_, i) => { const x = i - middle; return (x ? Math.sin(Math.PI * cut * x) / (Math.PI * x) : cut) * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (TAPS - 1))); });
  const out = new Float32Array(Math.floor(left.length / by));
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let k = 0; k < TAPS; k++) { const at = i * by + k - middle; if (at >= 0 && at < left.length) sum += taps[k] * (left[at] + right[at]) / 2; }
    out[i] = sum;
  }
  return out;
}

/** What is said, as a WAV file that begins with the project. Null when nobody could speak in it. */
export async function spoken(project, sounds, {sung, clips, progress, signal} = {}) {
  const list = voices(project, sung, clips && new Set(clips));
  if (!list.length) return null;
  const kept = new Set(list.map(({track}) => track));
  // The voice alone and at its full volume: a fader on it is for the ear.
  const spoken = (clip) => isCompound(clip.source) ? {...clip, source: {...clip.source, stamp: newId(), clips: voices(insideOf(clip.source), sung).map(spoken)}} : clip;
  const only = {...project, clips: list.map(spoken), tracks: project.tracks.filter(({id}) => kept.has(id)).map((track) => ({...track, volume: Math.max(track.volume || 0, 0.5)}))};
  const to = Math.max(...list.map(({start, length}) => start + length));
  return new File([encodeWav([thinned(await render(only, sounds, {to, progress, signal}))], WORDS_RATE)], "voice.wav", {type: "audio/wav"});
}

/** The lines as clips of text on one track: none reaches into the next one. */
export function captionClips(lines, style = "caption") {
  return lines.map(({start, end, text}, i) => ({source: {kind: "text", text, style, caption: true}, start: Math.round(start * RATE), length: Math.max(Math.round(RATE / 10), Math.round((Math.min(end, lines[i + 1]?.start ?? end) - start) * RATE)), y: 0.34})).filter(({source}) => source.text);
}
/** Whether a clip is one of the lines of a caption, which look alike. */
export const captionsWith = (project, clip) => clip?.source.caption ? project.clips.filter(({source, track}) => source.caption && track === clip.track && !trackOf(project, track).locked) : clip ? [clip] : [];
