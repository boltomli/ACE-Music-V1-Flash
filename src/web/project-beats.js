// The beats of a sound, found by listening to it: marks on its clip that cuts and pictures catch on.
import {RATE} from "/project-edit.js";

const PIECE = 4 * RATE, LESS = 2;      // half of the samples are enough to hear a beat
const found = new Map();

/** The beats of a source as samples of it: `all` of them, and the `strong` ones that begin a bar. */
export function beatsOf(source, sounds) {
  const key = source.url || `${source.kind}:${source.id}`;
  if (!found.has(key)) { const ready = listen(source, sounds); found.set(key, ready); ready.catch(() => found.delete(key)); }
  return found.get(key);
}

async function listen(source, sounds) {
  const mono = new Float32Array(Math.floor(source.length / LESS)), heard = {...source, ...source.kind === "video" && {kind: "audio"}};
  for (let from = 0; from < source.length; from += PIECE) {
    const [left, right] = await sounds.read(heard, from, Math.min(PIECE, source.length - from));
    for (let i = 0, at = from / LESS; i + 1 < left.length && at < mono.length; i += LESS) mono[at++] = (left[i] + left[i + 1] + right[i] + right[i + 1]) / 4;
  }
  const beats = await findBeats(mono, RATE / LESS);
  return Object.fromEntries(Object.entries(beats).map(([name, times]) => [name, times.map((time) => Math.round(time * RATE))]));
}

/** The beats of samples in seconds, looked for away from the page's own thread. */
export async function findBeats(mono, rate) {
  const worker = new Worker("/visuals-worker.js", {type: "module"});
  try {
    const {beats, error} = await new Promise((done, failed) => { worker.onmessage = ({data}) => done(data); worker.onerror = (event) => failed(new Error(event.message)); worker.postMessage({beats: mono, rate}, [mono.buffer]); });
    if (error) throw new Error(error);
    return beats;
  } finally { worker.terminate(); }
}
