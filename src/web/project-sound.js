// The sound of a project: many tracks mixed while they play, and the same mix written to a file.
// Sound is read in short stretches just ahead of the playhead, so an hour of it needs no more
// memory than a minute, and a change made while it plays is heard in a quarter of a second.
import {insideOf, isCompound} from "/project-compound.js";
import {RATE, bringsSound, endOf, heard, lengthOf, onTrack, partOf, soundOf as heardIn, sourceAt, valueAt} from "/project-edit.js";

const BLOCK = RATE / 4;          // the stretch mixed at a time
const AHEAD = 1.2, HIDDEN = 3;   // seconds prepared ahead; a page in the background is woken less often
const PIECE = 4 * RATE;          // the stretch read from a source at a time
const KEPT = 96 << 20;           // bytes of read sound kept in memory
const EDGE = 96;                 // two milliseconds, so that a cut does not click
const HALF_PI = Math.PI / 2;

/**
 * The project with the sound of its videos beside them: each track of pictures plays it as a track
 * of its own. In a transition both are heard for as long as both are seen, one fading into the other.
 */
export function withOwn(project) {
  const kinds = new Map(project.tracks.map((track) => [track.id, track])), own = project.clips.filter((clip) => clip.own && bringsSound(clip.source) && kinds.get(clip.track)?.kind === "picture");
  if (!own.length) return project;
  const ids = [...new Set(own.map(({track}) => track))], tracks = ids.map((id) => ({id: `${id}~`, kind: "sound", volume: 1, pan: 0, mute: Boolean(kinds.get(id).mute), solo: false}));
  const heardOf = (clip, before, after) => {
    // Half of the transition lies on either side of the cut. A clip that was only split goes on as it was.
    const half = (join) => join ? Math.floor(join.length / 2) : 0, first = half(before && !goesOn(before, clip) && clip.join), last = half(!goesOn(clip, after) && after?.join), keys = clip.keys?.volume;
    return {id: `${clip.id}~`, track: `${clip.track}~`, start: clip.start - first, speed: clip.speed, curve: clip.curve, pitch: clip.pitch, ...partOf(clip, -first, clip.length + last), volume: clip.volume, even: clip.even, off: clip.off,
      fadeIn: first ? 2 * first : clip.soundIn, fadeOut: last ? 2 * last : clip.soundOut, ...keys && {keys: {volume: first ? keys.map(([time, ...key]) => [time + first, ...key]) : keys}}, source: heardIn(clip.source)};
  };
  const clips = ids.flatMap((id) => {
    const row = onTrack(project, id);
    return row.flatMap((clip, i) => clip.own && bringsSound(clip.source) ? [heardOf(clip, row[i - 1] && endOf(row[i - 1]) === clip.start ? row[i - 1] : null, row[i + 1]?.start === endOf(clip) ? row[i + 1] : null)] : []);
  });
  return {...project, tracks: [...project.tracks, ...tracks], clips: [...project.clips, ...clips]};
}

/** What tells one recording from another. */
export const sourceKey = (source) => isCompound(source) ? `compound:${source.id}/${source.stamp}` : source.url || `${source.kind}:${source.id}${source.stem ? `/${source.stem}` : ""}`;

/** Whether `next` goes on exactly where `clip` ends: the cut between them is not heard. */
export const goesOn = (clip, next) => Boolean(clip && next) && endOf(clip) === next.start && sourceKey(clip.source) === sourceKey(next.source)
  && !clip.curve && !next.curve && Boolean(clip.pitch) === Boolean(next.pitch) && (clip.speed || 1) === (next.speed || 1) && Math.abs(clip.from + clip.length * (clip.speed || 1) - next.from) <= 1;

/** How loud a clip is `at` samples after its start; `rise` and `fall` are the lengths of its fades. */
export function loudness(clip, at, rise, fall) {
  let gain = valueAt(clip, "volume", at, 1);
  if (at < rise) gain *= Math.sin(at / rise * HALF_PI);
  if (clip.length - at < fall) gain *= Math.sin((clip.length - at) / fall * HALF_PI);
  return gain;
}

/** Beyond this a voice played faster cannot keep its pitch. */
export const PITCHED = 4;
/** Whether a clip that is faster or slower sounds as high as its source. A hair of speed is not heard. */
const keepsPitch = (clip) => !clip.pitch && (clip.curve || (Math.abs((clip.speed || 1) - 1) > 0.03 && clip.speed <= PITCHED));

/** `length` samples of a clip from `at` after its start, as fast as it is played and before its volume. */
function played(clip, at, length, read) {
  const speed = clip.speed || 1;
  if (speed === 1 && !clip.curve) return read(clip.source, Math.floor(clip.from + at), length);
  return keepsPitch(clip) ? stretched(clip, at, length, read) : wound(clip, at, length, read);
}

/** Faster and higher, or slower and lower, as a tape is: a curve through four samples. */
async function wound(clip, at, length, read) {
  const place = (k) => clip.from + sourceAt(clip, at + k), first = Math.floor(place(0)) - 1, sound = await read(clip.source, first, Math.ceil(place(length)) - first + 4);
  if (!sound) return null;
  const out = [new Float32Array(length), new Float32Array(length)];
  for (let k = 0; k < length; k++) {
    const x = place(k) - first, n = Math.floor(x), t = x - n;
    for (let c = 0; c < 2; c++) {
      const data = sound[c], a = data[n - 1], b = data[n], d = data[n + 1], e = data[n + 2];
      out[c][k] = b + 0.5 * t * (d - a + t * (2 * a - 5 * b + 4 * d - e + t * (3 * (b - d) + e - a)));
    }
  }
  return out;
}

// Faster or slower at the same pitch: short pieces of the source are laid over each other at the
// new speed, each moved a little to where it goes on best from the one before it. How far they are
// moved depends on the pieces before, so these moves are worked out in runs that begin anew every
// few seconds: any stretch of the sound can be made alone and is always the same.
const HOP = 960, SHIFT = 576, RUN = 400;
const CHAINS = new Map();
async function stretched(clip, at, length, read) {
  const {source, curve, from} = clip, speed = clip.speed || 1, base = curve ? 0 : Math.round(from / speed);
  // At one speed the pieces lie at the same places of the source however the clip is cut.
  const centre = (k) => Math.round(curve ? from + sourceAt(clip, k * HOP) : k * HOP * speed), time = at + base, first = Math.floor(time / HOP), last = Math.floor((time + length - 1) / HOP) + 1;
  const key = `${sourceKey(source)} ${speed}${curve ? ` ${from} ${clip.length} ${JSON.stringify(curve.points)}` : ""}`, chains = CHAINS.get(key) || new Map();
  CHAINS.delete(key); CHAINS.set(key, chains);
  if (CHAINS.size > 60) CHAINS.delete(CHAINS.keys().next().value);
  const chain = (k) => { const run = Math.floor(k / RUN); return chains.get(run) || chains.set(run, [0]).get(run); };
  // The first piece whose place is not known yet; what it goes on from has to be read as well.
  let start = first;
  for (let k = last; k >= first; k--) { const known = chain(k), i = k - Math.floor(k / RUN) * RUN; if (known.length <= i) start = Math.min(start, Math.floor(k / RUN) * RUN + known.length - 1); }
  const low = centre(start) - HOP - SHIFT, sound = await read(source, low, centre(last) + HOP + SHIFT + 1 - low);
  if (!sound) return null;
  const [left, right] = sound, mono = (i) => left[i] + right[i];
  for (let k = start + 1; k <= last; k++) {
    const run = Math.floor(k / RUN), i = k - run * RUN, known = chain(k);
    if (known.length !== i) continue;
    const goal = centre(k - 1) + known[i - 1] - low, usual = centre(k) - HOP - low;
    const fits = (by, step) => { let sum = 0, power = 1e-9; for (let n = 0; n < HOP; n += step) { const value = mono(usual + by + n); sum += value * mono(goal + n); power += value * value; } return sum / Math.sqrt(power); };
    let best = 0, most = fits(0, 4) + 1e-9;
    for (let by = -SHIFT; by <= SHIFT; by += 6) { const value = fits(by, 4); if (value > most) { most = value; best = by; } }
    const near = best; most = fits(near, 2);
    for (let by = Math.max(-SHIFT, near - 5); by <= Math.min(SHIFT, near + 5); by++) { const value = fits(by, 2); if (value > most) { most = value; best = by; } }
    known.push(best);
  }
  const out = [new Float32Array(length), new Float32Array(length)];
  for (let k = first; k <= last; k++) {
    const place = centre(k) - HOP + chain(k)[k - Math.floor(k / RUN) * RUN] - low, begin = (k - 1) * HOP - time;
    for (let n = Math.max(0, -begin); n < 2 * HOP && begin + n < length; n++) {
      const weight = 0.5 - 0.5 * Math.cos(Math.PI * n / HOP);
      out[0][begin + n] += left[place + n] * weight; out[1][begin + n] += right[place + n] * weight;
    }
  }
  return out;
}

/**
 * Mix `count` samples of a track from `start`: two channels, or null when it is silent there.
 * `read(source, from, count)` gives the samples of a source, silence outside of it.
 */
export async function mixBlock(row, start, count, read) {
  let out = null;
  for (let i = 0; i < row.length; i++) {
    const clip = row[i];
    if (clip.start >= start + count || endOf(clip) <= start || clip.off || clip.source.missing || clip.source.kind === "pending") continue;
    const from = Math.max(start, clip.start), length = Math.min(start + count, endOf(clip)) - from, at = from - clip.start;
    const rise = clip.fadeIn || (goesOn(row[i - 1], clip) ? 0 : EDGE), fall = clip.fadeOut || (goesOn(clip, row[i + 1]) ? 0 : EDGE);
    const sound = await played(clip, at, length, read);
    if (!sound) continue;
    out ||= [new Float32Array(count), new Float32Array(count)];
    const flat = !clip.keys?.volume?.length, even = clip.even || 1, level = (clip.volume ?? 1) * even, quiet = clip.length - fall;
    for (let c = 0; c < 2; c++) {
      const to = out[c], data = sound[c], offset = from - start;
      for (let k = 0; k < length; k++) {
        const gain = flat && at + k >= rise && at + k <= quiet ? level : even * loudness(clip, at + k, rise, fall);
        to[offset + k] += data[k] * gain;
      }
    }
  }
  return out;
}

/** Reads any source of a project in stretches, and keeps the last ones. */
export class Sounds {
  constructor({media = () => import("/mediabunny.js")} = {}) { this.media = media; this.open = new Map(); this.pieces = new Map(); this.bytes = 0; this.files = new Map(); this.read = this.read.bind(this); }

  /** `count` samples from `from`, two channels. Rejects when the source cannot be read. */
  async read(source, from, count) {
    const out = [new Float32Array(count), new Float32Array(count)], gain = source.gain ?? 1;
    const last = Math.min(from + count, source.length || Infinity);
    const wanted = [];
    for (let n = Math.floor(Math.max(0, from) / PIECE); n * PIECE < last; n++) wanted.push(n);
    await Promise.all(wanted.map(async (n) => {
      const piece = await this.piece(source, n);
      if (!piece) return;
      const start = Math.max(from, n * PIECE), end = Math.min(last, n * PIECE + piece[0].length);
      for (let c = 0; c < 2; c++) for (let i = start; i < end; i++) out[c][i - from] = piece[c][i - n * PIECE] * gain;
    }));
    return out;
  }

  piece(source, n) {
    const key = `${sourceKey(source)} ${n}`;
    let entry = this.pieces.get(key);
    if (entry) { this.pieces.delete(key); this.pieces.set(key, entry); return entry.ready; }
    entry = {bytes: 0, ready: this.load(source, n)};
    this.pieces.set(key, entry);
    entry.ready.then((piece) => {
      if (this.pieces.get(key) !== entry) return;
      this.bytes += entry.bytes = piece ? piece[0].length * 8 : 0;
      for (const [old, {bytes}] of this.pieces) { if (this.bytes <= KEPT) break; if (old !== key && bytes) { this.pieces.delete(old); this.bytes -= bytes; } }
    }, () => this.pieces.delete(key));   // asked for again, it may be there
    return entry.ready;
  }

  async load(source, n) {
    const start = n * PIECE, end = Math.min(start + PIECE, source.length || Infinity);
    if (end <= start) return null;
    if (isCompound(source)) {
      // A compressor and an echo need to have heard what came before.
      const project = insideOf(source), lead = source.tracks.some(({eq, squeeze, space}) => squeeze || space || eq?.some(Boolean)) ? Math.min(start, 2 * RATE) : 0;
      return (await render(project, this, {from: start - lead, to: end})).map((data) => data.slice(lead));
    }
    if (source.kind === "song") {
      const response = await fetch(`/api/sessions/${source.id}/pcm?start=${start}&end=${end}&mix=track`);
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText);
      const both = new Float32Array(await response.arrayBuffer()), length = both.length >> 1;
      const left = new Float32Array(length), right = new Float32Array(length);
      for (let i = 0; i < length; i++) { left[i] = both[2 * i]; right[i] = both[2 * i + 1]; }
      return [left, right];
    }
    const key = sourceKey(source);
    if (!this.files.has(key)) { const file = this.file(source); this.files.set(key, file); file.catch(() => this.files.delete(key)); }
    return (await this.files.get(key))(start, end);
  }

  /** A function that gives the samples of a file between two places. */
  async file(source) {
    // A stem has to start on the same sample as the others, and is short: it is decoded whole.
    if (source.kind !== "stem" && "AudioDecoder" in globalThis) {
      const stream = await this.stream(source).catch(() => null);
      if (stream) return stream;
    }
    const response = await fetch(source.url);
    if (!response.ok) throw new Error(response.statusText);
    const sound = await new OfflineAudioContext(2, 1, RATE).decodeAudioData(await response.arrayBuffer());
    // Half the memory of the decoded sound, with room above full scale for loud files.
    const channels = [0, sound.numberOfChannels - 1].map((c) => Int16Array.from(sound.getChannelData(c), (value) => Math.max(-32768, Math.min(32767, Math.round(value * 16384)))));
    return (start, end) => channels.map((data) => Float32Array.from(data.subarray(start, end), (value) => value / 16384));
  }

  /** Decode only what is asked for, or null when the browser cannot decode this file. */
  async stream(source) {
    const {ALL, AudioBufferSink, Input, UrlSource} = await this.media();
    const track = await new Input({source: new UrlSource(source.url), formats: ALL}).getPrimaryAudioTrack();
    if (!track || !await track.canDecode()) return null;
    const sink = new AudioBufferSink(track), pad = 0.1;
    return async (start, end) => {
      // Decoders need a moment before the sound is right; the pad is thrown away.
      const from = Math.max(0, start / RATE - pad), length = end - start, before = Math.round((start / RATE - from) * RATE);
      const context = new OfflineAudioContext(2, before + length, RATE);
      for await (const {buffer, timestamp} of sink.buffers(from, end / RATE + pad)) {
        const node = new AudioBufferSourceNode(context, {buffer}), at = timestamp - from;
        node.connect(context.destination);
        node.start(Math.max(0, at), Math.max(0, -at));
      }
      const done = await context.startRendering();
      return [0, 1].map((c) => done.getChannelData(c).slice(before));
    };
  }

  /**
   * The lowest and highest sample of each hundredth of a second, for the picture of a sound, as
   * signed bytes. `drawn()` is called as it grows. The sound itself is not kept for it.
   */
  shape(source, drawn = () => {}) {
    const key = sourceKey(source), step = RATE / 100;
    let shape = this.open.get(key);
    if (shape) { if (!shape.done) shape.drawn.add(drawn); return shape; }
    const total = Math.ceil((source.length || 0) / step);
    shape = {data: new Int8Array(total * 2), ready: 0, done: false, drawn: new Set([drawn])};
    this.open.set(key, shape);
    shape.finished = (async () => {
      for (let n = 0; n * PIECE < source.length; n++) {
        const held = this.pieces.get(`${key} ${n}`), piece = await (held ? held.ready : this.load(source, n)), gain = source.gain ?? 1;
        for (let i = 0; i < PIECE / step; i++) {
          let low = 0, high = 0;
          for (const data of piece || []) for (let k = i * step, end = Math.min(data.length, k + step); k < end; k += 2) { const value = data[k]; if (value < low) low = value; else if (value > high) high = value; }
          const at = (n * PIECE / step + i) * 2;
          if (at < shape.data.length) { shape.data[at] = Math.max(-127, low * gain * 127); shape.data[at + 1] = Math.min(127, high * gain * 127); }
        }
        shape.ready = Math.min(total, (n + 1) * PIECE / step);
        for (const tell of shape.drawn) tell();
      }
      shape.done = true;
      shape.drawn.clear();
    })().catch((error) => { shape.error = error; this.open.delete(key); });
    return shape;
  }
}

/** The way of a track's sound to the speakers. Parts a track does not use are not made. */
function strip(context, out) {
  const input = new GainNode(context), gain = new GainNode(context), pan = new StereoPannerNode(context), meter = new AnalyserNode(context, {fftSize: 1024});
  let parts = "", nodes = [];
  pan.connect(gain); gain.connect(out.dry); gain.connect(meter);
  return {input, meter, set(track, on, now) {
    const eq = track.eq || [0, 0, 0], squeeze = track.squeeze || 0, space = track.space || 0;
    const wanted = `${eq.some(Boolean)}${squeeze > 0}${space > 0}`;
    if (wanted !== parts) {
      parts = wanted;
      input.disconnect(); nodes.forEach((node) => node.disconnect());
      nodes = [];
      if (eq.some(Boolean)) nodes.push(new BiquadFilterNode(context, {type: "lowshelf", frequency: 180}), new BiquadFilterNode(context, {type: "peaking", frequency: 1400, Q: 0.7}), new BiquadFilterNode(context, {type: "highshelf", frequency: 6500}));
      if (squeeze > 0) nodes.push(new DynamicsCompressorNode(context, {attack: 0.008, release: 0.18, knee: 12}), new GainNode(context));
      [input, ...nodes, pan].reduce((from, to) => (from.connect(to), to));
      if (space > 0) { const send = new GainNode(context); gain.connect(send); send.connect(out.space()); nodes.push(send); }
    }
    let i = 0;
    const slide = (param, value) => { if (now === null) param.value = value; else param.setTargetAtTime(value, now, 0.012); };
    if (eq.some(Boolean)) eq.forEach((value) => slide(nodes[i++].gain, value));
    if (squeeze > 0) { const node = nodes[i++]; slide(node.threshold, -36 * squeeze); slide(node.ratio, 1 + 5 * squeeze); i++; }
    if (space > 0) slide(nodes[i++].gain, space);
    slide(pan.pan, track.pan || 0);
    slide(gain.gain, on ? track.volume ?? 1 : 0);
  }, close() { [input, gain, pan, meter, ...nodes].forEach((node) => node.disconnect()); }};
}

/** The desk: a strip for each sound track, a room they share, and the volume of all of it. */
export class Desk {
  constructor(context, end = context.destination) {
    this.context = context; this.strips = new Map();
    this.master = new GainNode(context); this.meter = new AnalyserNode(context, {fftSize: 1024});
    this.master.connect(end); this.master.connect(this.meter);
    this.out = {dry: this.master, space: () => this.room ||= this.makeRoom()};
  }

  makeRoom() {
    const {context} = this, length = Math.round(context.sampleRate * 1.8), buffer = new AudioBuffer({length, numberOfChannels: 2, sampleRate: context.sampleRate});
    // The same room each time, so that a file sounds like what was heard.
    let seed = 1;
    for (let c = 0; c < 2; c++) { const data = buffer.getChannelData(c); for (let i = 0; i < length; i++) { seed = (seed * 16807) % 2147483647; data[i] = (seed / 1073741824 - 1) * Math.exp(-i / length * 6.5) * Math.min(1, i / 400); } }
    const room = new ConvolverNode(context, {buffer});
    room.connect(this.master);
    return room;
  }

  set(project, now = null) {
    const on = new Set(heard(project).map(({id}) => id)), kept = new Set();
    for (const track of project.tracks) {
      if (track.kind !== "sound") continue;
      kept.add(track.id);
      const fresh = !this.strips.has(track.id);
      if (fresh) this.strips.set(track.id, strip(this.context, this.out));
      this.strips.get(track.id).set(track, on.has(track.id), fresh ? null : now);
    }
    for (const [id, made] of this.strips) if (!kept.has(id)) { made.close(); this.strips.delete(id); }
    if (now === null) this.master.gain.value = project.volume ?? 1; else this.master.gain.setTargetAtTime(project.volume ?? 1, now, 0.012);
  }

  /** How loud a track, or everything, is at this moment: its highest sample. */
  level(id) {
    const meter = id ? this.strips.get(id)?.meter : this.meter;
    if (!meter) return 0;
    const data = this.samples ||= new Float32Array(1024);
    meter.getFloatTimeDomainData(data);
    let most = 0;
    for (const value of data) most = Math.max(most, Math.abs(value));
    return most;
  }
}

const bufferOf = (channels) => { const buffer = new AudioBuffer({length: channels[0].length, numberOfChannels: 2, sampleRate: RATE}); channels.forEach((data, c) => buffer.copyToChannel(data, c)); return buffer; };
/** What of a project changes the sound of a track's clips; the rest is changed on the desk. */
const soundOf = (row) => JSON.stringify(row.map(({start, length, from, source, volume, even, fadeIn, fadeOut, speed, curve, pitch, keys, off}) => [start, length, from, sourceKey(source), source.gain, volume, even, fadeIn, fadeOut, speed, curve?.points, pitch, keys?.volume, off]));

/** Plays a project. Its time is that of the sound card, and the picture follows it. */
export class Playback {
  constructor(sounds, {ended = () => {}, failed = () => {}, waiting = () => {}} = {}) {
    Object.assign(this, {sounds, ended, failed, waiting});
    this.playing = false; this.at = 0; this.loop = null; this.rows = new Map(); this.runs = []; this.nodes = new Set(); this.round = 0;
  }

  /** The project as it is now. What is already playing goes on; only what changed is prepared again. */
  set(project) {
    project = withOwn(project);
    this.project = project; this.length = lengthOf(project);
    let changed = false;
    const rows = new Map();
    for (const {id} of project.tracks.filter(({kind}) => kind === "sound")) {
      const row = onTrack(project, id), sound = soundOf(row);
      if (this.rows.get(id)?.sound !== sound) changed = true;
      rows.set(id, {row, sound});
    }
    changed ||= rows.size !== this.rows.size;
    this.rows = rows;
    this.desk?.set(project, this.context.currentTime);
    if (changed && this.playing) this.again();
  }

  start() {
    if (this.context) return;
    this.context = new AudioContext({sampleRate: RATE, latencyHint: "interactive"});
    this.desk = new Desk(this.context);
    if (this.project) this.desk.set(this.project);
  }

  /** The place in the project that is heard now, in samples. */
  get time() {
    if (!this.playing) return this.at;
    const now = this.context.currentTime - (this.context.outputLatency || this.context.baseLatency || 0);
    let run = this.runs[0];
    for (const next of this.runs) if (next.when <= now) run = next;
    if (!run) return this.at;
    while (this.runs.length > 1 && this.runs[1].when <= now) this.runs.shift();
    return Math.min(run.end ?? this.length, run.at + Math.max(0, Math.round((now - run.when) * RATE)));
  }

  async play(at = this.at) {
    this.start();
    this.stop();
    const round = this.round;
    this.at = this.loop && (at < this.loop.from || at >= this.loop.to) ? this.loop.from : Math.max(0, Math.round(at));
    if (this.at >= this.length) this.at = 0;
    this.playing = true;
    // The sound of the first moment is read before time begins to run.
    const first = await this.block(this.at).catch((error) => { this.failed(error); return []; });
    await this.context.resume();
    if (round !== this.round) return;
    const when = this.context.currentTime + 0.03;
    this.head = this.at; this.when = when; this.runs = [{when, at: this.at}];
    this.put(first, when);
    this.step(first.count);
    this.timer = setInterval(() => this.fill(), 100);
    this.fill();
  }

  /** Mix one stretch of every track. */
  async block(at) {
    const end = this.loop && at < this.loop.to ? this.loop.to : Infinity, count = Math.min(BLOCK, end - at);
    const parts = await Promise.all([...this.rows].map(async ([id, {row}]) => {
      try { return [id, await mixBlock(row, at, count, this.sounds.read)]; }
      catch (error) { this.failed(error); return [id, null]; }     // one lost file does not silence the others
    }));
    return Object.assign(parts.filter(([, sound]) => sound), {count});
  }

  put(parts, when) {
    for (const [id, sound] of parts) {
      const to = this.desk.strips.get(id);
      if (!to) continue;
      const node = new AudioBufferSourceNode(this.context, {buffer: bufferOf(sound)});
      node.connect(to.input);
      node.start(when);
      node.when = when;
      this.nodes.add(node);
      node.onended = () => { node.disconnect(); this.nodes.delete(node); };
    }
  }

  step(count) {
    this.head += count; this.when += count / RATE;
    if (this.loop && this.head === this.loop.to) { this.runs.push({when: this.when, at: this.loop.from}); this.runs.at(-2).end = this.loop.to; this.head = this.loop.from; }
  }

  async fill() {
    if (this.time >= this.length && !(this.loop && this.loop.to <= this.length)) { this.at = this.length; this.stop(); this.ended(); return; }
    if (this.filling) return;
    this.filling = true;
    const round = this.round;
    try {
      while (this.playing && round === this.round && this.when < this.context.currentTime + (document.hidden ? HIDDEN : AHEAD)) {
        if (!this.loop && this.head >= this.length) break;
        const slow = setTimeout(() => this.waiting(true), 400), parts = await this.block(this.head);
        clearTimeout(slow); this.waiting(false);
        if (round !== this.round) break;
        // Reading took longer than what was prepared: time stands still until there is sound.
        if (this.when < this.context.currentTime + 0.01) { this.when = this.context.currentTime + 0.03; this.runs.push({when: this.when, at: this.head}); this.runs.at(-2).end = this.head; }
        this.put(parts, this.when);
        this.step(parts.count);
      }
    } finally { this.filling = false; }
    if (round !== this.round && this.playing) this.fill();
  }

  /** Throw away what was prepared after the next moment, and mix it as the project is now. */
  again() {
    if (!this.runs.length) return;
    const soon = this.context.currentTime + 0.06, late = [...this.nodes].filter((node) => node.when > soon);
    const from = this.runs.findLast((run) => run.when <= soon) || this.runs[0];
    // Stretches follow each other from the start of a run; the first one not begun is replaced.
    const passed = Math.max(0, Math.ceil((soon - from.when) * RATE / BLOCK)) * BLOCK, when = from.when + passed / RATE;
    if (from.end !== undefined && from.at + passed >= from.end) { this.replay(); return; }
    if (when >= this.when) return;
    late.forEach((node) => { node.onended = null; node.stop(); node.disconnect(); this.nodes.delete(node); });
    this.round++;
    this.runs = this.runs.filter((run) => run.when <= soon);
    delete this.runs.at(-1).end;
    this.head = from.at + passed; this.when = when;
    this.fill();
  }

  replay() { this.play(this.time); }

  setLoop(loop) { this.loop = loop && loop.to - loop.from >= BLOCK / 5 ? loop : null; if (this.playing) this.replay(); }

  seek(at) { at = Math.max(0, Math.min(this.length || 0, Math.round(at))); if (this.playing) this.play(at); else this.at = at; }

  pause() { const {time} = this; this.stop(); this.at = time; }

  stop() {
    this.round++; this.playing = false;
    clearInterval(this.timer);
    this.waiting(false);
    for (const node of this.nodes) { node.onended = null; node.stop(); node.disconnect(); }
    this.nodes.clear(); this.runs = [];
  }

  close() { this.stop(); this.context?.close(); this.context = this.desk = null; }
}

/** The mix of a project, or a part of it, as two channels: exactly what playing it gives. */
export async function render(project, sounds, {from = 0, to = lengthOf(project), progress = () => {}, signal} = {}) {
  project = withOwn(project);
  const length = Math.max(1, to - from), context = new OfflineAudioContext(2, length, RATE), desk = new Desk(context);
  desk.set(project);
  const rows = heard(project).map(({id}) => [id, onTrack(project, id)]), stretch = 20 * BLOCK;
  // An echo of what lies before the part belongs to it, but a cut into the song does not wait for it.
  const feed = async (at) => {
    for (let place = at; place < Math.min(length, at + stretch); place += BLOCK) {
      signal?.throwIfAborted();
      const count = Math.min(BLOCK, length - place);
      await Promise.all(rows.map(async ([id, row]) => {
        const sound = await mixBlock(row, from + place, count, sounds.read);
        if (!sound) return;
        const node = new AudioBufferSourceNode(context, {buffer: bufferOf(sound)});
        node.connect(desk.strips.get(id).input);
        node.start(place / RATE);
      }));
    }
    progress(Math.min(1, (at + stretch) / length));
  };
  await feed(0);
  let failure = null;
  if (context.suspend && context.resume) {
    // Read the next stretch only when the last one is mixed, so that a long film fits in memory.
    for (let at = stretch; at < length; at += stretch) context.suspend(at / RATE).then(() => feed(at)).catch((error) => { failure ??= error; }).then(() => context.resume());
  } else for (let at = stretch; at < length; at += stretch) await feed(at);
  const done = await context.startRendering();
  if (failure) throw failure;
  return [done.getChannelData(0), done.getChannelData(1)];
}
