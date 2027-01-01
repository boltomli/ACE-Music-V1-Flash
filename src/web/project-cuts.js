// Where one shot of a video ends and the next one begins, so that a film somebody brings can be
// taken apart. Every picture is made very small and compared with the one before it.
import {RATE, playedAt} from "/project-edit.js";

const WIDE = 32, HIGH = 18, LEAST = 0.4;      // seconds a shot lasts at least
const AROUND = 12;

/**
 * The places where the picture changes all at once, out of [time, how different it is from the one
 * before, from 0 to 1]. A pan or a flicker is a run of differences; a cut stands out from the ones around it.
 */
export function cutsIn(steps, least = LEAST) {
  const found = [];
  steps.forEach(([time, value], i) => {
    if (value < 0.07) return;
    const near = steps.slice(Math.max(0, i - AROUND), i + AROUND + 1).filter((_, k, all) => all[k] !== steps[i]).map(([, other]) => other).sort((a, b) => a - b);
    const usual = near.length ? near[Math.floor(near.length * 0.75)] : 0;
    if (value < 3 * usual + 0.03) return;
    const last = found.at(-1);
    if (last && time - last[0] < least) { if (value > last[1]) found[found.length - 1] = [time, value]; } else found.push([time, value]);
  });
  return found.map(([time]) => time);
}

/** How different two small pictures are, by their colors and by how those are spread. */
export function difference(a, b) {
  const bins = new Int32Array(48);
  let moved = 0;
  for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { moved += Math.abs(a[i + c] - b[i + c]); bins[c * 16 + (a[i + c] >> 4)]++; bins[c * 16 + (b[i + c] >> 4)]--; }
  const pixels = a.length / 4;
  // Something large that moves changes the places and not the colors; a cut changes both.
  return (moved / (pixels * 3 * 255) + bins.reduce((sum, value) => sum + Math.abs(value), 0) / (pixels * 6)) / 2;
}

/** Where a clip shows a new shot: times after its start, in samples. */
export async function findCuts({clip, files, progress = () => {}, signal}) {
  const facts = await files.video(clip.source.url), sink = facts.sink?.();
  if (!sink) throw new Error("WebCodecs");
  const from = (clip.from || 0) / RATE, seconds = Math.min(clip.length * (clip.speed || 1) / RATE, facts.seconds - from), page = new OffscreenCanvas(WIDE, HIGH), draw = page.getContext("2d", {alpha: false, willReadFrequently: true}), steps = [];
  let before = null, told = 0;
  for await (const sample of sink.samples(from, from + seconds)) {
    const time = sample.timestamp;
    sample.draw(draw, 0, 0, WIDE, HIGH); sample.close();
    signal?.throwIfAborted();
    const {data} = draw.getImageData(0, 0, WIDE, HIGH);
    if (before) steps.push([time, difference(before, data)]);
    before = data;
    if (performance.now() - told > 200) { told = performance.now(); progress(Math.min(1, (time - from) / seconds)); await new Promise((next) => setTimeout(next)); }
  }
  return cutsIn(steps).map((time) => Math.round(playedAt(clip, (time - from) * RATE))).filter((at) => at > 0 && at < clip.length);
}
