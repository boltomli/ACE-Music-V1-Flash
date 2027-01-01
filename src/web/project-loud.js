// How loud something sounds, as broadcasters and players measure it (ITU-R BS.1770, in LUFS), so
// that clips recorded at different levels can be made equally loud.
export const LEVEL = -14;            // what the large players bring everything to
const RATE = 48000, STEP = RATE / 10, ABSOLUTE = -70;

/** One of the two filters that hear as an ear does. */
function filtered(data, [b0, b1, b2, a1, a2]) {
  const out = new Float32Array(data.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x = data[i], y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y; out[i] = y;
  }
  return out;
}
const HEAD = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const LOW = [1, -2, 1, -1.99004745483398, 0.99007225036621];
const inLufs = (power) => -0.691 + 10 * Math.log10(power);

/** The loudness of a stereo recording at 48 kHz; -Infinity when nothing is heard in it. Quiet parts between the loud ones do not count. */
export function loudness(channels) {
  const steps = Math.floor(channels[0].length / STEP), power = new Float64Array(Math.max(1, steps));
  for (const channel of channels) {
    const heard = filtered(filtered(channel, HEAD), LOW);
    for (let s = 0; s < power.length; s++) { let sum = 0; const end = Math.min(heard.length, (s + 1) * STEP); for (let i = s * STEP; i < end; i++) sum += heard[i] * heard[i]; power[s] += sum / Math.max(1, end - s * STEP); }
  }
  // Four steps are one block of 0.4 seconds; something shorter is one block by itself.
  const blocks = power.length < 4 ? [power.reduce((sum, value) => sum + value, 0) / power.length] : Array.from({length: power.length - 3}, (_, s) => (power[s] + power[s + 1] + power[s + 2] + power[s + 3]) / 4);
  const mean = (list) => list.reduce((sum, value) => sum + value, 0) / list.length, over = (list, floor) => list.filter((value) => value > 0 && inLufs(value) > floor);
  const first = over(blocks, ABSOLUTE);
  if (!first.length) return -Infinity;
  return inLufs(mean(over(first, inLufs(mean(first)) - 10)));
}

/** The factor that brings a recording to `level` without its peaks being cut. */
export function evened(channels, level = LEVEL) {
  const now = loudness(channels);
  if (now === -Infinity) return 1;
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < channel.length; i++) { const value = Math.abs(channel[i]); if (value > peak) peak = value; }
  return Math.min(10 ** ((level - now) / 20), 0.98 / peak);
}
