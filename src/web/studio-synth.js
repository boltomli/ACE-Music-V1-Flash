// Studio MIDI playback: small Web Audio instruments chosen by what a track is.
// Nothing here loads samples; every voice is built from oscillators and noise.

/** The instrument a track's notes play with, from its name and the part the transcriber wrote. */
export function instrumentFor(name, part = {}) {
  if (part.drums) return "drums";
  const key = String(name || "").toLowerCase();
  if (/^(vocal|singing|lead|voice|dialog)/.test(key)) return "voice";
  if (/^drum|percussion|^kit/.test(key)) return "drums";
  if (/^bass/.test(key)) return "bass";
  if (/^guitar/.test(key)) return "guitar";
  if (/^piano|^keys/.test(key)) return "piano";
  if (/^string|^synth|^pad/.test(key)) return "pad";
  return "keys";
}

export const INSTRUMENTS = ["voice", "drums", "bass", "guitar", "piano", "keys", "pad"];

/** General MIDI drum notes the kit plays, with the name the roll shows. */
export const DRUM_NAMES = {
  35: "Kick 2", 36: "Kick", 37: "Side stick", 38: "Snare", 39: "Clap", 40: "Snare 2",
  41: "Floor tom", 42: "Hi-hat", 43: "Floor tom 2", 44: "Pedal hat", 45: "Low tom", 46: "Open hat",
  47: "Mid tom", 48: "High tom", 49: "Crash", 50: "High tom 2", 51: "Ride", 52: "China",
  53: "Ride bell", 54: "Tambourine", 55: "Splash", 56: "Cowbell", 57: "Crash 2", 59: "Ride 2",
};

const frequency = (pitch) => 440 * 2 ** ((pitch - 69) / 12);

let noiseBuffer = null;
function noise(ctx) {
  if (noiseBuffer?.sampleRate === ctx.sampleRate) return noiseBuffer;
  noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuffer;
}

function envelope(ctx, at, end, {attack = 0.005, decay = 0.2, sustain = 0.6, release = 0.15, peak = 1}) {
  const gain = ctx.createGain();
  const g = gain.gain;
  g.setValueAtTime(0, at);
  g.linearRampToValueAtTime(peak, at + attack);
  g.setTargetAtTime(peak * sustain, at + attack, decay / 3);
  g.setValueAtTime(peak * sustain, Math.max(at + attack, end));
  g.setTargetAtTime(0, Math.max(at + attack, end), release / 3);
  return gain;
}

function osc(ctx, type, hz, at, stop, detune = 0) {
  const node = ctx.createOscillator();
  node.type = type; node.frequency.value = hz; node.detune.value = detune;
  node.start(at); node.stop(stop);
  return node;
}

function burst(ctx, at, length, {type = "bandpass", hz = 1000, q = 1, peak = 0.5}) {
  const source = ctx.createBufferSource();
  source.buffer = noise(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = type; filter.frequency.value = hz; filter.Q.value = q;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(peak, at);
  gain.gain.exponentialRampToValueAtTime(0.0005, at + length);
  source.connect(filter).connect(gain);
  source.start(at, Math.random() * 0.5); source.stop(at + length + 0.05);
  return gain;
}

function drum(ctx, pitch, at, velocity) {
  const v = velocity;
  const out = ctx.createGain();
  out.gain.value = 1;
  const sweep = (from, to, length, peak) => {
    const node = osc(ctx, "sine", from, at, at + length + 0.05);
    node.frequency.exponentialRampToValueAtTime(to, at + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(peak * v, at);
    gain.gain.exponentialRampToValueAtTime(0.0005, at + length);
    node.connect(gain).connect(out);
  };
  if (pitch === 35 || pitch === 36) {
    sweep(160, 42, 0.42, 1.1);
    burst(ctx, at, 0.02, {type: "lowpass", hz: 3000, peak: 0.25 * v}).connect(out);
  } else if (pitch === 38 || pitch === 40 || pitch === 37) {
    sweep(240, 160, 0.12, pitch === 37 ? 0.25 : 0.55);
    burst(ctx, at, pitch === 37 ? 0.05 : 0.22, {type: "highpass", hz: 1400, peak: 0.55 * v}).connect(out);
  } else if (pitch === 39) {
    for (const delay of [0, 0.012, 0.024]) burst(ctx, at + delay, 0.14, {hz: 1200, q: 0.8, peak: 0.5 * v}).connect(out);
  } else if (pitch === 42 || pitch === 44) {
    burst(ctx, at, 0.06, {type: "highpass", hz: 7500, peak: 0.32 * v}).connect(out);
  } else if (pitch === 46) {
    burst(ctx, at, 0.38, {type: "highpass", hz: 7000, peak: 0.28 * v}).connect(out);
  } else if ([49, 52, 55, 57].includes(pitch)) {
    burst(ctx, at, 1.4, {type: "highpass", hz: 5000, peak: 0.3 * v}).connect(out);
  } else if ([51, 53, 59].includes(pitch)) {
    burst(ctx, at, 0.6, {type: "bandpass", hz: 6500, q: 3, peak: 0.25 * v}).connect(out);
    sweep(2400, 2300, 0.4, 0.04);
  } else if (pitch >= 41 && pitch <= 50) {
    const base = 70 + (pitch - 41) * 18;
    sweep(base * 1.6, base, 0.32, 0.75);
  } else {
    burst(ctx, at, 0.1, {hz: 3000, q: 2, peak: 0.3 * v}).connect(out);
  }
  return out;
}

/** Schedule one note. Returns the node to connect; it stops itself. */
export function voice(ctx, instrument, note, at, velocity = 0.8) {
  const end = at + Math.max(0.03, note.length);
  if (instrument === "drums") return drum(ctx, note.pitch, at, velocity);
  const hz = frequency(note.pitch);
  if (instrument === "voice") {
    // Two detuned saws through "ah" formants, with vibrato that arrives after the attack.
    const env = envelope(ctx, at, end, {attack: 0.045, decay: 0.2, sustain: 0.85, release: 0.14, peak: 0.32 * velocity});
    const vibrato = osc(ctx, "sine", 5.6, at, end + 0.4);
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(0, at);
    depth.gain.linearRampToValueAtTime(hz * 0.012, at + 0.35);
    vibrato.connect(depth);
    const mix = ctx.createGain();
    for (const cents of [-7, 7]) {
      const o = osc(ctx, "sawtooth", hz, at, end + 0.4, cents);
      depth.connect(o.frequency);
      o.connect(mix);
    }
    const formants = ctx.createGain();
    for (const [f, q, g] of [[750, 6, 1], [1200, 7, 0.55], [2600, 9, 0.25]]) {
      const band = ctx.createBiquadFilter();
      band.type = "bandpass"; band.frequency.value = f; band.Q.value = q;
      const level = ctx.createGain(); level.gain.value = g * 3;
      mix.connect(band).connect(level).connect(formants);
    }
    formants.connect(env);
    return env;
  }
  if (instrument === "bass") {
    const env = envelope(ctx, at, end, {attack: 0.004, decay: 0.25, sustain: 0.55, release: 0.08, peak: 0.55 * velocity});
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.Q.value = 4;
    filter.frequency.setValueAtTime(1600, at);
    filter.frequency.exponentialRampToValueAtTime(380, at + 0.18);
    osc(ctx, "sawtooth", hz, at, end + 0.3).connect(filter);
    const sub = osc(ctx, "sine", hz / 2, at, end + 0.3);
    const subLevel = ctx.createGain(); subLevel.gain.value = 0.6;
    sub.connect(subLevel).connect(env);
    filter.connect(env);
    return env;
  }
  if (instrument === "guitar") {
    // A plucked string: a bright attack that closes quickly.
    const env = envelope(ctx, at, Math.min(end, at + 2.2), {attack: 0.002, decay: 0.9, sustain: 0.25, release: 0.2, peak: 0.3 * velocity});
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.Q.value = 1.5;
    filter.frequency.setValueAtTime(Math.min(9000, hz * 14), at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(300, hz * 2), at + 0.6);
    osc(ctx, "sawtooth", hz, at, end + 0.3).connect(filter);
    osc(ctx, "square", hz * 2, at, end + 0.3, 4).connect(filter);
    filter.connect(env);
    return env;
  }
  if (instrument === "pad") {
    const env = envelope(ctx, at, end, {attack: 0.25, decay: 0.5, sustain: 0.8, release: 0.6, peak: 0.16 * velocity});
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = 2200;
    for (const cents of [-10, 0, 10]) osc(ctx, "sawtooth", hz, at, end + 1, cents).connect(filter);
    filter.connect(env);
    return env;
  }
  if (instrument === "piano") {
    const env = envelope(ctx, at, end, {attack: 0.003, decay: 1.4, sustain: 0.12, release: 0.25, peak: 0.34 * velocity});
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass"; filter.frequency.value = Math.min(8000, hz * 8);
    osc(ctx, "triangle", hz, at, end + 0.5).connect(filter);
    const second = osc(ctx, "sine", hz * 2, at, end + 0.5, 3);
    const level = ctx.createGain(); level.gain.value = 0.35;
    second.connect(level).connect(filter);
    filter.connect(env);
    return env;
  }
  // keys: a soft electric piano, a sine with a quickly fading bell partial.
  const env = envelope(ctx, at, end, {attack: 0.004, decay: 1.0, sustain: 0.3, release: 0.3, peak: 0.36 * velocity});
  osc(ctx, "sine", hz, at, end + 0.5).connect(env);
  const bell = osc(ctx, "sine", hz * 4, at, at + 0.6);
  const bellLevel = ctx.createGain();
  bellLevel.gain.setValueAtTime(0.18, at);
  bellLevel.gain.exponentialRampToValueAtTime(0.0005, at + 0.5);
  bell.connect(bellLevel).connect(env);
  return env;
}

/**
 * Plays the notes of one track against a clock: `songTime()` is the song position now, and
 * a note at song time t starts at context time `toContext(t)`. Notes are scheduled a little
 * ahead, so moving or editing notes is heard within a fraction of a second.
 */
export class NotePlayer {
  constructor(ctx, output) {
    this.ctx = ctx; this.output = output; this.timer = null; this.cursor = 0;
  }

  start(songTime, toContext, notesOf) {
    this.stop();
    this.songTime = songTime; this.toContext = toContext; this.notesOf = notesOf;
    this.cursor = songTime();
    const tick = () => {
      const now = this.songTime(), until = now + 0.18;
      for (const {notes, instrument, output} of this.notesOf()) {
        for (const note of notes) {
          if (note.time >= this.cursor && note.time < until) {
            const node = voice(this.ctx, instrument, note, Math.max(this.ctx.currentTime, this.toContext(note.time)), (note.velocity ?? 100) / 127);
            node.connect(output || this.output);
          }
        }
      }
      this.cursor = until;
    };
    tick();
    this.timer = setInterval(tick, 40);
  }

  stop() { clearInterval(this.timer); this.timer = null; }
}

/** One note now, as a key on the roll's keyboard sounds. */
export function audition(ctx, output, instrument, pitch, length = 0.35) {
  voice(ctx, instrument, {pitch, length}, ctx.currentTime + 0.01, 0.8).connect(output);
}
