// The numbers behind the "Real data" pictures: the song's path through the model's space, how
// each moment resembles every other, the hits a ball lands on, and the text of a session.
// Pure functions, run in visuals-worker.js; the same song always gives the same picture.
import {driftAt} from "/visuals-analysis.js";

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
/** A repeatable number in 0..1 for an index. */
export const chance = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Rows by frames in bytes, as `count` averaged moments of `rows` values around zero. */
function moments({rows, frames, data}, count, blur) {
  const out = new Float32Array(count * rows), sums = new Float64Array(frames + 1);
  for (let r = 0; r < rows; r++) {
    for (let f = 0; f < frames; f++) sums[f + 1] = sums[f] + data[r * frames + f];
    const mean = sums[frames] / frames;
    let spread = 0;
    for (let i = 0; i < count; i++) {
      const at = (i + 0.5) / count * frames, from = clamp(Math.floor(at - blur), 0, frames - 1), to = clamp(Math.ceil(at + blur), from + 1, frames);
      const value = out[i * rows + r] = (sums[to] - sums[from]) / (to - from) - mean;
      spread += value * value / count;
    }
    const scale = 1 / (Math.sqrt(spread) + 1);
    for (let i = 0; i < count; i++) out[i * rows + r] *= scale;
  }
  return out;
}

/**
 * The song as a line in space: the three directions in which its latent varies most. Music that
 * comes back comes back to the same place, so a chorus draws over itself.
 */
export function songPath(picture, seconds) {
  const {rows, frames} = picture, count = clamp(Math.round(seconds * 24), 64, 4096);
  const values = moments(picture, count, frames / seconds * 0.5);
  const path = new Float32Array(count * 4), axes = [];
  for (let axis = 0; axis < 3; axis++) {
    let v = Float64Array.from({length: rows}, (_, r) => chance(r + axis * 91) - 0.5);
    for (let turn = 0; turn < 40; turn++) {
      const next = new Float64Array(rows);
      for (let i = 0; i < count; i++) {
        let along = 0;
        for (let r = 0; r < rows; r++) along += values[i * rows + r] * v[r];
        for (let r = 0; r < rows; r++) next[r] += values[i * rows + r] * along;
      }
      for (const other of axes) { const along = next.reduce((sum, x, r) => sum + x * other[r], 0); for (let r = 0; r < rows; r++) next[r] -= along * other[r]; }
      const length = Math.hypot(...next) || 1;
      v = next.map((x) => x / length);
    }
    axes.push(v);
    let widest = 0;
    for (let i = 0; i < count; i++) {
      let along = 0;
      for (let r = 0; r < rows; r++) along += values[i * rows + r] * v[r];
      path[i * 4 + axis] = along;
    }
    const sizes = Float32Array.from({length: count}, (_, i) => Math.abs(path[i * 4 + axis])).sort();
    widest = sizes[Math.floor(count * 0.985)] || 1;
    for (let i = 0; i < count; i++) { const x = path[i * 4 + axis] / widest; path[i * 4 + axis] = x / Math.sqrt(1 + 0.18 * x * x); }
  }
  // Two more passes round the corners that one mean leaves.
  const reach = Math.max(1, Math.round(count / seconds * 0.22));
  for (let turn = 0; turn < 2; turn++) for (let axis = 0; axis < 3; axis++) {
    const line = Float32Array.from({length: count}, (_, i) => path[i * 4 + axis]);
    for (let i = 0; i < count; i++) {
      let sum = 0, all = 0;
      for (let k = -reach; k <= reach; k++) if (line[i + k] !== undefined) { sum += line[i + k]; all++; }
      path[i * 4 + axis] = sum / all * (turn ? 1 : 1.12);
    }
  }
  for (let i = 0; i < count; i++) path[i * 4 + 3] = i / count * seconds;
  return path;
}

/** How alike every two moments sound, `size` by `size` bytes: repeats show as diagonal lines. */
export function likeness(picture, seconds, size = 512) {
  const {rows, frames} = picture, values = moments(picture, size, frames / size * 1.6), out = new Uint8Array(size * size);
  for (let i = 0; i < size; i++) {
    let length = 0;
    for (let r = 0; r < rows; r++) length += values[i * rows + r] ** 2;
    length = Math.sqrt(length) || 1;
    for (let r = 0; r < rows; r++) values[i * rows + r] /= length;
  }
  const plain = new Float32Array(size * size);
  for (let i = 0; i < size; i++) for (let j = 0; j <= i; j++) {
    let sum = 0;
    for (let r = 0; r < rows; r++) sum += values[i * rows + r] * values[j * rows + r];
    plain[i * size + j] = plain[j * size + i] = sum;
  }
  // Averaging along the diagonal keeps what repeats in order and drops single lookalikes.
  const line = new Float32Array(size * size), reach = Math.max(1, Math.round(size / seconds * 1.6));
  for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
    let sum = 0, count = 0;
    for (let k = -reach; k <= reach; k++) if (i + k >= 0 && j + k >= 0 && i + k < size && j + k < size) { sum += plain[(i + k) * size + j + k]; count++; }
    line[i * size + j] = sum / count;
  }
  const order = Float32Array.from(line).sort(), low = order[Math.floor(order.length * 0.45)], high = order[Math.floor(order.length * 0.985)];
  for (let i = 0; i < out.length; i++) out[i] = 255 * clamp((line[i] - low) / (high - low || 1), 0, 1) ** 1.4;
  return out;
}

/**
 * Where a ball lands, and when: on the written notes where the recording follows a score, else on
 * its loudest onsets, else on the beat where nothing else sounds. Each hit is x (the pitch), y, the
 * time and how strong it is; the ball falls a little further with every hit.
 */
export function ballHits({notes, strength, perSecond, beat, phase, drift, duration, melody}) {
  const near = (time) => { let top = 0; for (let f = Math.floor((time - 0.04) * perSecond); f <= (time + 0.05) * perSecond; f++) top = Math.max(top, strength[f] || 0); return top; };
  const wanted = [];
  if (notes) {
    const singer = Math.min(...notes.map((note) => note.track || 0)), sung = notes.filter((note) => (note.track || 0) === singer);
    wanted.push(...sung.map(({time, pitch}) => ({time, pitch, first: 0})));
    wanted.push(...notes.filter((note) => (note.track || 0) !== singer).map(({time, pitch}) => ({time, pitch, first: 1})));
  } else for (let f = 1; f < strength.length - 1; f++) {
    if (strength[f] > 0.45 && strength[f] >= strength[f - 1] && strength[f] > strength[f + 1]) wanted.push({time: f / perSecond, pitch: 0, first: 0});
  }
  const gap = Math.max(0.16, beat * 0.24), kept = [];
  const add = (hit, room) => { if (hit.time > 0.4 && hit.time < duration - 0.3 && kept.every((other) => Math.abs(other.time - hit.time) >= room)) kept.push(hit); };
  for (const hit of wanted.filter((hit) => !hit.first).sort((a, b) => a.time - b.time || b.pitch - a.pitch)) add(hit, gap);
  for (const hit of wanted.filter((hit) => hit.first).sort((a, b) => a.time - b.time || b.pitch - a.pitch)) add(hit, Math.max(gap, beat * 0.45));
  for (let time = phase; time < duration; time += beat) add({time: time + driftAt({drift}, time), pitch: 0}, beat * 0.95);
  kept.sort((a, b) => a.time - b.time);
  let last = 64;
  for (const hit of kept) {
    const step = melody[clamp(Math.round((hit.time - driftAt({drift}, hit.time) - phase) / (beat / 2)), 0, melody.length - 1)];
    if (!hit.pitch) hit.pitch = step ? 58 + step * 1.7 - 8 : last + (chance(hit.time) - 0.5) * 9;
    last = hit.pitch;
  }
  const middle = [...kept].sort((a, b) => a.pitch - b.pitch)[kept.length >> 1]?.pitch ?? 64;
  const out = new Float32Array(kept.length * 4);
  let x = 0, y = 0, side = 1;
  kept.forEach((hit, i) => {
    const wait = i ? hit.time - kept[i - 1].time : 0;
    let to = clamp((hit.pitch - middle) * 0.2, -1.9, 1.9);
    // Two notes of one pitch: step aside, so that no plank lies over the ball's way down.
    if (i && Math.abs(to - x) < 0.55) { side = to > 1.2 ? -1 : to < -1.2 ? 1 : -side; to = x + side * 0.62; }
    y -= i ? 0.34 + Math.min(1.1, wait) * 0.62 : 0;
    x = to;
    out.set([x, y, hit.time, Math.max(0.25, near(hit.time))], i * 4);
  });
  // Second row: the tilt of each plank, and the speed and pull of the way to the next one.
  const all = new Float32Array(out.length * 2), at = (i, k) => out[Math.min(kept.length - 1, i) * 4 + k];
  all.set(out);
  let into = [0, -1];
  for (let i = 0; i < kept.length; i++) {
    const wait = i + 1 < kept.length ? at(i + 1, 2) - at(i, 2) : 1, high = 0.10 + 0.62 * Math.min(1.2, wait), pull = 8 * high / wait ** 2;
    const across = (at(i + 1, 0) - at(i, 0)) / wait, up = pull * wait / 2 + (at(i + 1, 1) - at(i, 1)) / wait;
    const tilt = Math.atan2(across - into[0], Math.max(0.2, up - into[1]));
    all.set([clamp(tilt * 1.5, -0.5, 0.5), across, up, pull], out.length + i * 4);
    into = [across, up - pull * wait];
  }
  return all;
}

/** The ball's plank at `time`, and where the camera looks: the way of the last and next moment, evened out. */
export function ballAt(hits, time) {
  const count = hits.length / 8;
  const plank = (when) => {
    let low = 0, high = count - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; if (hits[middle * 4 + 2] <= when) low = middle; else high = middle - 1; }
    return low;
  };
  let x = 0, y = 0, sum = 0;
  for (let i = -12; i <= 12; i++) {
    const when = time + i / 12 * 1.1, k = plank(when), next = Math.min(count - 1, k + 1), from = hits[k * 4 + 2], span = hits[next * 4 + 2] - from;
    const part = span > 0 ? clamp((when - from) / span, 0, 1) : 0, weight = 1 + Math.cos(i / 12 * Math.PI);
    x += weight * (hits[k * 4] + (hits[next * 4] - hits[k * 4]) * part);
    y += weight * (hits[k * 4 + 1] + (hits[next * 4 + 1] - hits[k * 4 + 1]) * part);
    sum += weight;
  }
  return {plank: plank(time), x: x / sum, y: y / sum};
}
