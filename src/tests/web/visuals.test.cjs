// The parts of the music videos that need no graphics card, encoder or browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const cache = new Map();

// Load a page module with its "/name.js" imports resolved; `stubs` replace whole modules.
function load(name, stubs = {}) {
  if (cache.has(name)) return cache.get(name);
  const url = (file) => stubs[file] ? 'data:text/javascript,' + encodeURIComponent(stubs[file]) : source(file);
  const source = (file) => {
    const text = fs.readFileSync(path.join(web, file), 'utf8').replace(/from "\/([\w-]+\.js)"/g, (_, other) => `from ${JSON.stringify(url(other))}`);
    return 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
  };
  cache.set(name, import(source(name)));
  return cache.get(name);
}

// What the page's modules read of modules that need a browser.
const PAGE = {
  'i18n.js': 'export const t = (key) => key, serverText = (text) => text, language = "en";',
  'score.js': 'export const inspectABC = () => null;', 'studio.js': 'export const withoutChords = (abc) => abc;',
};

const RATE = 48000;
// Clicks on every beat over a held note, louder on the bar.
function rhythm(bpm, seconds, offset = 0) {
  const samples = new Float32Array(RATE * seconds), beat = 60 / bpm;
  for (let k = 0; offset + k * beat < seconds; k++) {
    const start = Math.round((offset + k * beat) * RATE);
    for (let i = 0; i < 2400 && start + i < samples.length; i++) {
      samples[start + i] += (k % 4 ? 0.5 : 0.8) * Math.exp(-i / 400) * Math.sin(i * 0.02 * (k % 2 ? 9 : 1));
    }
  }
  return samples;
}

test('the tempo and the first beat are found from the sound', async () => {
  const { analyse } = await load('visuals-analysis.js');
  for (const [bpm, offset] of [[92, 0.2], [120, 0.31], [140, 0.05]]) {
    const song = analyse([rhythm(bpm, 30, offset)], RATE);
    assert.ok(Math.abs(60 / song.beat - bpm) < 0.5, `${bpm} read as ${60 / song.beat}`);
    const off = ((song.phase - offset) % song.beat + song.beat) % song.beat;
    assert.ok(Math.min(off, song.beat - off) < 0.05, `first beat ${off} s away`);
    assert.equal(song.raw.length, song.frames * song.bands);
    assert.equal(song.sections[0], 0);
  }
});

test('a silent or very short recording still gives a film', async () => {
  const { analyse } = await load('visuals-analysis.js');
  const { planCuts } = await load('visuals-gl.js');
  for (const seconds of [0.5, 3, 20]) {
    const song = analyse([new Float32Array(RATE * seconds)], RATE);
    for (const line of [song.bass, song.level, song.strength]) assert.ok(line.every(Number.isFinite));
    assert.ok(song.beat > 0.3 && song.beat < 1 && song.phase >= 0);
    assert.equal(planCuts(song, ['xmas'])[0].time, 0);
  }
});

test('the written melody prefers the singer', async () => {
  const { staffStep, writtenMelody } = await load('visuals-analysis.js');
  assert.deepEqual([64, 65, 67, 71, 72, 76].map(staffStep), [10, 11, 12, 14, 15, 17]);
  assert.equal(staffStep(40), staffStep(64), 'a low voice is written an octave up');
  const grid = { beat: 1, phase: 0 };
  const notes = [{ time: 0, length: 1, pitch: 64, track: 0 }, { time: 0, length: 1, pitch: 76, track: 1 }, { time: 1, length: 3, pitch: 67, track: 1 }, { time: 1, length: 3, pitch: 72, track: 1 }];
  assert.deepEqual([...writtenMelody(notes, 8, grid)], [10, 0, 15, 0, 0, 0, 0, 0]);
});

test('every chosen theme appears, in order, and only a Flash film gets the V1 ending', async () => {
  const { planCuts, frameSize } = await load('visuals-gl.js');
  const song = { sections: [0, 40], duration: 120, beat: 0.5, phase: 0 };
  const picks = ['xmas', 'city', 'rain', 'ink'], cuts = planCuts(song, picks);
  assert.deepEqual([...new Set(cuts.map((cut) => cut.theme))], picks);
  assert.ok(cuts.every((cut, i) => !i || cut.time > cuts[i - 1].time));
  assert.equal(planCuts(song, ['fflow']).at(-1).theme, 'fneon');
  assert.notEqual(planCuts(song, ['fflow', 'ink']).at(-1).theme, 'fneon');
  assert.deepEqual([frameSize('16:9', 1080), frameSize('9:16', 720), frameSize('1:1', 1080)], [[1920, 1080], [720, 1280], [1080, 1080]]);
});

test('every theme has a shader, a palette and a name', async () => {
  const { THEMES, ENDING, SCENES, CITY } = await load('visuals-themes.js');
  const { REAL } = await load('visuals-real.js'), { PICTURES } = await load('visuals-pictures.js');
  const drawn = ['path', 'orbit'];   // lines in the dark room, not a scene of their own
  assert.equal(THEMES.length, 41);
  const names = fs.readFileSync(path.join(web, 'i18n.js'), 'utf8');
  for (const theme of [...THEMES, ENDING]) {
    const source = theme.id === 'city' ? CITY.fragment : drawn.includes(theme.id) ? REAL.room : REAL[theme.id] || PICTURES[theme.id] || SCENES[theme.id];
    assert.ok(source.trim().startsWith('#version 300 es'), theme.id);
    assert.equal(theme.palette.length, 4);
    if (theme !== ENDING) assert.ok(names.includes(`"visuals.theme.${theme.id}"`) && names.includes(`"visuals.group.${theme.group}"`), theme.id);
  }
  // A long comment folded over two lines once became code.
  for (const [id, source] of Object.entries({ ...SCENES, ...REAL, ...PICTURES })) assert.ok(!/^\s+[a-z]+ [a-z]+ [a-z]+ [a-z]+ /m.test(source.replace(/\/\/.*/g, '')), id);
});

test('a film uses the pictures drawn for its shape, in the order of the song', async () => {
  const { choose, MOST } = await load('visuals-pictures.js');
  const picture = (url, width, height, batch) => ({ url, width, height, batch });
  const wide = [3, 2, 1].map((n) => picture(`w${n}`, 1280, 720, 'b')), square = picture('s', 1024, 1024, 'c');
  assert.deepEqual(choose([square, ...wide, picture('old', 1280, 720, 'a')], 1, 'cover'), ['w1', 'w2', 'w3']);
  assert.deepEqual(choose([square, ...wide], 0, 'cover'), ['s']);
  assert.deepEqual(choose([square], -1, 'cover'), ['s']);
  assert.deepEqual(choose([], 1, 'cover'), ['cover']);
  assert.deepEqual(choose([], 1), []);
  assert.equal(choose(Array.from({ length: 12 }, (_, n) => picture(`${n}`, 1280, 720, 'b')), 1).length, MOST);
});

// Boxes of an MP4 file as {type, at, body}, going into those that hold others.
function boxes(bytes, at = 0, end = bytes.length, out = []) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  while (at < end) {
    let size = view.getUint32(at), head = 8;
    const type = Buffer.from(bytes.subarray(at + 4, at + 8)).toString();
    if (size === 1) { size = Number(view.getBigUint64(at + 8)); head = 16; }
    out.push({ type, at, head, size, body: new DataView(bytes.buffer, bytes.byteOffset + at + head, size - head) });
    if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts'].includes(type)) boxes(bytes, at + head, at + size, out);
    at += size;
  }
  assert.equal(at, end, 'boxes fill the file');
  return out;
}

test('an MP4 file points at every picture and sound where they were written', async () => {
  const { Mp4Writer, join } = await load('visuals-mp4.js');
  const pieces = [], writer = new Mp4Writer((bytes) => pieces.push(bytes));
  writer.track('video', { clock: 30000 });
  writer.track('audio', { clock: 48000, skip: 2112 });
  const media = [];
  const add = (name, size, fields) => { const bytes = new Uint8Array(size).fill(media.length + 1); media.push({ name, bytes }); writer.add(name, bytes, fields); };
  // Picture 3 was left out by the encoder: the one before stays twice as long.
  for (const [i, time] of [0, 1000, 2000, 4000].entries()) {
    add('video', 50 + i, { time, length: 1000, key: i === 0 });
    add('audio', 20 + i, { time: i * 1024, length: 1024 });
    add('audio', 30 + i, { time: i * 1024 + 512, length: 1024 });
  }
  const patch = writer.finish({ video: { codec: 'avc1.640028', width: 1920, height: 1080, description: new Uint8Array([1, 100, 0, 40]), colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: true } },
    audio: { codec: 'mp4a.40.2', rate: 48000, channels: 2, description: new Uint8Array([0x11, 0x90]) } });
  const file = join(pieces);
  file.set(patch.bytes, patch.at);
  const all = boxes(file), of = (type) => all.filter((box) => box.type === type).map((box) => box.body);
  assert.deepEqual(all.slice(0, 3).map((box) => box.type), ['ftyp', 'mdat', 'moov']);
  assert.equal(of('trak').length, 2);
  for (const [t, name] of ['video', 'audio'].entries()) {
    const sizes = of('stsz')[t], chunks = of('stco')[t], perChunk = name === 'video' ? 1 : 2;
    let sample = 0;
    const mine = media.filter((entry) => entry.name === name);
    for (let c = 0; c < chunks.getUint32(4); c++) {
      let at = chunks.getUint32(8 + 4 * c);
      for (let k = 0; k < perChunk; k++, sample++) {
        const size = sizes.getUint32(12 + 4 * sample);
        assert.deepEqual(file.subarray(at, at + size), mine[sample].bytes);
        at += size;
      }
    }
    assert.equal(sample, mine.length);
  }
  const lengths = of('stts')[0];
  assert.deepEqual([4, 8, 12, 16, 20, 24, 28].map((at) => lengths.getUint32(at)), [3, 2, 1000, 1, 2000, 1, 1000]);
  assert.equal(of('ctts').length, 0);
  assert.deepEqual([of('stss')[0].getUint32(4), of('stss')[0].getUint32(8)], [1, 1]);
  assert.equal(of('elst')[0].getUint32(12), 2112, 'the encoder\'s silence is not played');
  // WebKit names the range of the canvas; the encoder wrote the narrow one, and black would be gray.
  const colors = Buffer.from(file).indexOf('colrnclx');
  assert.deepEqual([...file.subarray(colors + 8, colors + 15)], [0, 1, 0, 13, 0, 1, 0]);
});

test('Opus sound without a header from the browser still makes a file', async () => {
  const { Mp4Writer, OPUS_HEAD, join } = await load('visuals-mp4.js');
  const pieces = [], writer = new Mp4Writer((bytes) => pieces.push(bytes));
  writer.track('video', { clock: 30000 });
  writer.track('audio', { clock: 48000, skip: 312 });
  writer.add('video', new Uint8Array(9), { time: 0, length: 1000, key: true });
  writer.add('audio', new Uint8Array(5), { time: 0, length: 960 });
  const patch = writer.finish({ video: { codec: 'vp09.00.40.08', width: 1920, height: 1080 }, audio: { codec: 'opus', rate: 48000, channels: 2 } });
  const file = join(pieces);
  file.set(patch.bytes, patch.at);
  const at = Buffer.from(file).indexOf('dOps') + 4;
  assert.deepEqual([...file.subarray(at, at + 11)], [0, 2, 1, 56, 0, 0, 0xbb, 0x80, 0, 0, 0]);
  assert.equal(OPUS_HEAD.length, 19);
});

test('pictures sent out of order are put back by their times', async () => {
  const { pictureLengths, runs } = await load('visuals-mp4.js');
  assert.deepEqual(pictureLengths({ times: [0, 3000, 1000, 2000], lengths: [1000, 1000, 1000, 1000] }), [1000, 1000, 1000, 1000]);
  assert.deepEqual(runs([5, 5, 7, 5]), [[2, 5], [1, 7], [1, 5]]);
});

test('a random mix never repeats a theme, and the latent arrives as it was sent', async () => {
  const page = PAGE;
  const { latentOf } = await load('visuals-song.js', page), { shuffled } = await load('visuals.js', page);
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(shuffled(ids, 3, () => 0), ['a', 'b', 'c']);
  assert.equal(new Set(shuffled(ids, 9)).size, 4);
  assert.deepEqual(ids, ['a', 'b', 'c', 'd']);
  assert.equal(latentOf({ latent: null }), null);
  const { rows, frames, data } = latentOf({ latent: { rows: 2, frames: 2, data: Buffer.from([0, 9, 200, 255]).toString('base64') } });
  assert.deepEqual([rows, frames, ...data], [2, 2, 0, 9, 200, 255]);
});

// A tune of sine tones with overtones; each note starts `shift + drift * time` from where it is written.
function tune(shift, drift, seconds = 60) {
  const scale = [60, 62, 64, 67, 69, 72], notes = [], samples = new Float32Array(RATE * seconds);
  let time = 5, seed = 7;
  while (time < seconds - 6) {
    seed = (seed * 16807) % 2147483647;
    const length = [0.25, 0.5, 0.75][seed % 3], pitch = scale[seed % 6];
    notes.push({ time, length, pitch, track: 0 });
    const start = Math.round((time + shift + drift * time) * RATE), hertz = 440 * 2 ** ((pitch - 69) / 12);
    for (let i = 0; i < length * RATE; i++) samples[start + i] = 0.3 * Math.min(1, i / 300) * Math.exp(-i / 30000) * (Math.sin(2 * Math.PI * hertz * i / RATE) + 0.4 * Math.sin(4 * Math.PI * hertz * i / RATE));
    time += length + (seed % 5 ? 0 : 0.25);
  }
  return { notes, samples };
}

test('a score that starts early or late and drifts is put where it is sung', async () => {
  const { alignNotes } = await load('visuals-analysis.js');
  for (const [shift, drift] of [[-0.9, 0], [1.8, 0], [-1.4, -0.003]]) {
    const { notes, samples } = tune(shift, drift), found = alignNotes(notes, samples, samples, RATE);
    assert.ok(found, `${shift} found`);
    for (const [i, note] of found.notes.entries()) {
      const heard = notes[i].time + shift + drift * notes[i].time;
      assert.ok(Math.abs(note.time - heard) < 0.05, `${note.time} for ${heard}`);
    }
  }
});

test('a recording that does not follow the score is not made to', async () => {
  const { alignNotes } = await load('visuals-analysis.js');
  const { notes } = tune(0, 0), silence = new Float32Array(RATE * 60);
  assert.equal(alignNotes(notes, silence, silence, RATE), null);
  assert.equal(alignNotes(notes.slice(0, 5), silence, silence, RATE), null);
  const other = tune(0, 0).samples.reverse();
  assert.equal(alignNotes(notes, other, other, RATE), null);
});

test('the ball reaches every plank exactly on its note', async () => {
  const { ballHits, ballAt } = await load('visuals-data.js');
  const notes = Array.from({ length: 40 }, (_, i) => ({ time: 1 + i * 0.5 + (i % 3) * 0.05, pitch: 60 + (i * 5) % 12, length: 0.4, track: 0 }));
  const song = { notes, strength: new Float32Array(1500).fill(0.5), perSecond: 50, beat: 0.5, phase: 0, duration: 30, melody: new Uint8Array(120) };
  const hits = ballHits(song), count = hits.length / 8, times = Array.from({ length: count }, (_, i) => hits[i * 4 + 2]);
  for (const note of notes) assert.ok(times.some((time) => Math.abs(time - note.time) < 1e-5), `a plank at ${note.time}`);
  for (let i = 0; i + 1 < count; i++) {
    const [x, y, time] = hits.subarray(i * 4), [, across, up, pull] = hits.subarray((count + i) * 4), wait = hits[(i + 1) * 4 + 2] - time;
    assert.ok(wait > 0);
    assert.ok(Math.abs(x + across * wait - hits[(i + 1) * 4]) < 1e-3);
    assert.ok(Math.abs(y + up * wait - pull * wait * wait / 2 - hits[(i + 1) * 4 + 1]) < 1e-3);
    assert.ok(hits[(i + 1) * 4 + 1] < y, 'the ball goes down');
  }
  assert.equal(ballAt(hits, times[7] + 0.001).plank, 7);
  assert.equal(ballAt(hits, 0).plank, 0);
});

test('music that comes back is a line beside the diagonal and returns to its place', async () => {
  const { likeness, songPath } = await load('visuals-data.js');
  // Two different halves, played twice.
  const rows = 16, frames = 1200, data = new Uint8Array(rows * frames);
  for (let r = 0; r < rows; r++) for (let f = 0; f < frames; f++) data[r * frames + f] = 128 + 90 * Math.sin((f % 600) / (9 + r * 3) + r * r);
  const size = 128, map = likeness({ rows, frames, data }, 48, size), at = (i, j) => map[i * size + j];
  let repeat = 0, other = 0;
  for (let i = 8; i < 56; i++) { repeat += at(i, i + 64); other += at(i, i + 40); assert.equal(at(i, i + 40), at(i + 40, i)); }
  assert.ok(repeat > other * 3, `${repeat} against ${other}`);
  const path = songPath({ rows, frames, data }, 48), count = path.length / 4;
  const apart = (i, j) => Math.hypot(...[0, 1, 2].map((k) => path[i * 4 + k] - path[j * 4 + k]));
  const quarter = Math.round(count * 0.2), half = count / 2;
  assert.ok(apart(quarter, quarter + half) < 0.12);
  assert.ok(path.every(Number.isFinite));
});

test('a clip takes the loudest part, starts on a beat and fades where it cuts', async () => {
  const { highlight } = await load('visuals-song.js');
  const { excerpt } = await load('visuals-export.js');
  const level = Float32Array.from({ length: 6000 }, (_, f) => (f > 3000 && f < 4200 ? 0.9 : 0.3));
  const song = { duration: 120, level, perSecond: 50, sections: [0, 30, 60, 84], beat: 0.5, phase: 0.1 };
  const { from, to } = highlight(song, 15);
  assert.ok(Math.abs(from - 60) < 0.3 && Math.abs(to - from - 15) < 1e-9);
  assert.deepEqual(highlight(song, 300), { from: 0, to: 120 });
  const whole = [new Float32Array(RATE * 20).fill(1)];
  assert.equal(excerpt(whole, 0, 20), whole, 'a whole song is left as it is');
  const [part] = excerpt(whole, 5, 10);
  assert.equal(part.length, RATE * 5);
  assert.equal(part[0], 0);
  assert.equal(part[RATE * 2], 1);
  assert.equal(part.at(-1), 0);
  assert.equal(whole[0][RATE * 5], 1, 'the recording itself is not changed');
});

test('Spin picks known themes for every style and mood, the same ones for the same song', async () => {
  const { LOOKS, MOOD_LOOKS, looksOf } = await load('spin-film.js', PAGE), { THEMES } = await load('visuals-themes.js');
  const { GENRES, VIBES } = await load('spin-mix.js');
  const known = new Set(THEMES.map(({ id }) => id));
  assert.deepEqual([Object.keys(LOOKS).sort(), Object.keys(MOOD_LOOKS).sort()], [Object.keys(GENRES).sort(), Object.keys(VIBES).sort()]);
  for (const id of Object.values({ ...LOOKS, ...MOOD_LOOKS }).flat()) assert.ok(known.has(id), id);
  const song = { genre: 'jazz', moods: ['mysterious', 'sad'], seed: 7 };
  assert.equal(new Set(looksOf(song)).size, 3);
  assert.deepEqual(looksOf(song), looksOf({ ...song }));
});

test('the beat grid follows a recording that drifts, and the notes of the game are hits one hears', async () => {
  const { analyse, beatTimes, gameNotes, driftAt } = await load('visuals-analysis.js');
  // Clicks that slow down a little all the way: a fixed grid ends up far beside them.
  const samples = new Float32Array(RATE * 60), clicks = [];
  for (let time = 0.3, k = 0; time < 59; time += 0.5 * (1 + 0.0035 * Math.sin(k / 18)), k++) {
    clicks.push(time);
    for (let i = 0; i < 2400; i++) samples[Math.round(time * RATE) + i] += 0.7 * Math.exp(-i / 400) * Math.sin(i * 0.05);
  }
  const song = analyse([samples], RATE), near = (time) => Math.min(...clicks.map((click) => Math.abs(click - time)));
  const beats = beatTimes(song).filter((time) => time > 2 && time < 56);
  assert.ok(beats.length > 90);
  assert.ok(beats.every((time, i) => !i || time > beats[i - 1]));
  const late = beats.map(near).sort((a, b) => a - b);
  assert.ok(late[Math.floor(late.length * 0.9)] < 0.05, `${late[Math.floor(late.length * 0.9)]} s beside the beat`);
  assert.equal(driftAt({}, 3), 0);
  const notes = gameNotes(song);
  assert.ok(notes.length > 20);
  for (const { time, lane } of notes) {
    assert.ok(near(time) < 0.06, `a note at ${time} where nothing sounds`);
    assert.ok(Number.isInteger(lane) && lane >= 0 && lane < 6);
  }
});

const film = { duration: 60, beat: 0.5, phase: 0, sections: [0, 20, 40] }, whole = { from: 0, to: 60 };
const lengths = (shown) => shown.map(({ start, end }) => +(end - start).toFixed(3));

test('cutting by hand: split, lengths, order, taking out and putting over', async () => {
  const E = await load('visuals-edit.js');
  const clips = E.planClips(film, ['city', 'rain', 'ocean'], whole), look = (list, range = whole) => E.shown(list, range).map(({ clip }) => clip.theme);
  assert.deepEqual(look(clips), ['city', 'rain', 'ocean']);
  const cut = E.split(clips, 30, whole);
  assert.deepEqual(lengths(E.shown(cut, whole)), [20, 10, 10, 20]);
  assert.equal(new Set(cut.map(({ id }) => id)).size, 4);
  assert.equal(E.split(clips, 20.1, whole), null);
  assert.equal(clips.length, 3);
  // An edge moves between its neighbors and never past them.
  assert.deepEqual(lengths(E.shown(E.moveStart(clips, 1, 25, whole), whole)), [25, 15, 20]);
  assert.equal(E.moveStart(clips, 1, 99, whole)[1].time, 40 - E.SHORTEST);
  assert.equal(E.moveStart(clips, 1, -5, whole)[1].time, E.SHORTEST);
  assert.equal(E.moveStart(clips, 0, 5, whole), clips);
  // Another order, the same lengths.
  const moved = E.reorder(E.moveStart(clips, 1, 5, whole), 0, 2, whole);
  assert.deepEqual(look(moved), ['rain', 'ocean', 'city']);
  assert.deepEqual(lengths(E.shown(moved, whole)), [35, 20, 5]);
  assert.deepEqual(look(E.remove(clips, 0)), ['rain', 'ocean']);
  assert.equal(E.remove(clips, 0)[0].time, 0);
  assert.equal(E.remove([clips[0]], 0), null);
  // Laid over the middle of a clip: what was there goes on behind it.
  const laid = E.insert(clips, { theme: 'fire' }, 5, 4, whole);
  assert.deepEqual(look(laid.clips), ['city', 'fire', 'city', 'rain', 'ocean']);
  assert.deepEqual(lengths(E.shown(laid.clips, whole)), [5, 4, 11, 20, 20]);
  assert.equal(laid.index, 1);
  assert.equal(new Set(laid.clips.map(({ id }) => id)).size, 5);
  assert.deepEqual(look(E.insert(clips, { theme: 'fire' }, 0, 100, whole).clips), ['fire']);
  // A part of the song shows only the clips in it.
  assert.deepEqual(lengths(E.shown(clips, { from: 10, to: 30 })), [10, 10]);
});

test('a video in the film keeps its place under every cut', async () => {
  const E = await load('visuals-edit.js');
  const media = { url: '/api/sessions/a/video/media?file=x.mp4', kind: 'video', name: 'x' };
  const { clips, index } = E.insert(E.planClips(film, ['city'], whole), { media }, 10, 8, whole);
  // What is seen at a moment: how far into the video the film is.
  const place = (list, time) => { const clip = list[E.indexAt(list, time)]; return (clip.offset || 0) + time - clip.time; };
  assert.equal(place(clips, 14), 4);
  assert.equal(place(E.split(clips, 13, whole), 14), 4);
  assert.equal(place(E.moveStart(clips, index, 12, whole), 14), 4);
  assert.equal(place(E.insert(clips, { theme: 'rain' }, 11, 2, whole).clips, 14), 4);
  const cut = E.cutsOf(film, clips, { from: 12, to: 30 })[0];
  assert.deepEqual([cut.theme, cut.time, cut.offset, cut.end], ['media', 12, 2, 18]);
  const { placeIn, kindOf } = await load('visuals-media.js', PAGE);
  assert.equal(placeIn({ time: 10, offset: 1 }, 14, 3), 2);     // a short video starts again
  assert.deepEqual(kindOf({ name: 'A.MOV' }), { ending: 'mov', kind: 'video' });
  assert.deepEqual(kindOf({ name: 'a', type: 'image/jpeg' }), { ending: 'jpg', kind: 'image' });
  assert.equal(kindOf({ name: 'a.txt', type: 'text/plain' }), null);
});

test('steps go back and forth, and a saved edit is read only when it can be used', async () => {
  const { Steps, planClips, readEdit, snap } = await load('visuals-edit.js');
  const steps = new Steps({ n: 0 });
  assert.equal(steps.add({ n: 0 }), false);
  steps.add({ n: 1 }); steps.add({ n: 2 });
  assert.deepEqual([steps.move(-1), steps.move(-1), steps.move(-1)], [{ n: 1 }, { n: 0 }, null]);
  steps.add({ n: 3 });
  assert.equal(steps.canRedo, false);
  assert.equal(snap(10.1, [5, 10, 15], 0.2), 10);
  assert.equal(snap(10.5, [5, 10, 15], 0.2), 10.5);
  const clips = planClips(film, ['city', 'rain'], whole), edit = JSON.parse(JSON.stringify({ version: 1, clips, range: whole, picks: ['city', 'gone'], edited: true }));
  const read = readEdit(edit, 60);
  assert.deepEqual(read.clips.map(({ time, theme }) => [time, theme]), clips.map(({ time, theme }) => [time, theme]));
  assert.deepEqual(read.picks, ['city']);
  for (const bad of [null, {}, { version: 2, clips }, { version: 1, clips: [] }, { version: 1, clips: [{ time: 'a', theme: 'city' }] }]) assert.equal(readEdit(bad, 60), null);
  // Nothing but a file kept by the service is loaded.
  assert.equal(readEdit({ version: 1, clips: [{ time: 0, media: { url: 'https://example.com/a.png', kind: 'image' } }] }, 60), null);
});

test('a film of video clips fills the song on its bars and sections, never the same clip twice in a row', async () => {
  const { planMedia } = await load('visuals-edit.js'), { clipsOf } = await load('visuals-pictures.js');
  const song = { duration: 60, beat: 0.5, phase: 0.2, sections: [0, 21, 40] };
  const drawn = ['c', 'b', 'a'].map((name) => ({ kind: 'video', url: `/${name}.webm`, scene: name, seconds: 5, width: 832, height: 480 }));
  const media = clipsOf([...drawn, { url: '/p.jpg', width: 1280, height: 720 }], '16:9');
  assert.deepEqual(media.map(({ name }) => name), ['a', 'b', 'c'], 'in the order they were made, without pictures');
  assert.equal(clipsOf([...drawn, { ...drawn[0], url: '/tall.webm', width: 480, height: 832 }], '9:16').length, 1);
  const clips = planMedia(song, media);
  assert.equal(clips[0].time, 0);
  assert.ok(clips.every(({ theme }) => theme === 'media') && clips.some(({ time }) => time === 21) && clips.some(({ time }) => time === 40));
  clips.slice(1).forEach((clip, i) => {
    assert.notEqual(clip.media.url, clips[i].media.url);
    assert.ok(clip.time - clips[i].time > 1 && clip.time - clips[i].time <= 6, 'a clip lasts no longer than its video');
  });
  assert.ok(60 - clips.at(-1).time <= 6);
  assert.ok(planMedia(song, media, { from: 10, to: 25 }).every(({ time }) => time >= 10 && time < 25));
});

test('the Flash scene shows the notes on their lines and the sound as it swings', async () => {
  const { staffNotes, peaks, hearNotes, PEAKS } = await load('visuals-analysis.js');
  // C major written an octave low: E4, G4 and F sharp land on the treble staff.
  const { table, first, count } = staffNotes([{ time: 0, length: 0.5, pitch: 64 }, { time: 0.5, length: 1, pitch: 67 }, { time: 2, length: 0.5, pitch: 66 }], 0.5, 4);
  assert.equal(count, 3);
  assert.deepEqual([0, 1, 2].map((i) => table[i * 4]), [0, 0.5, 2]);
  assert.equal(table[5] - table[1], 2, 'a third is two places');
  assert.deepEqual([table[2], table[6]], [1, 2], 'lengths in beats');
  assert.deepEqual([table[3], table[11]], [0, 1], 'only F sharp has a sign');
  assert.deepEqual([first[0], first[3 * 4], first[30 * 4]], [0, 1, 3]);
  assert.equal(staffNotes([], 0.5, 4).count, 0);

  const rate = 48000, up = new Float32Array(rate).map((_, i) => i < rate / 2 ? 0.5 : -0.25), wave = peaks(up, up, rate);
  assert.deepEqual([...wave.slice(20, 22)], [128, 255], 'above the middle only');
  assert.deepEqual([...wave.slice(2 * (PEAKS - 5), 2 * (PEAKS - 5) + 2)], [64, 128], 'below it, half as far');

  // A4 then C5, a second each, with overtones.
  const tone = new Float32Array(rate * 2).map((_, i) => { const f = i < rate ? 440 : 523.25; return [1, 0.5, 0.3].reduce((sum, a, k) => sum + a * 0.3 * Math.sin(2 * Math.PI * f * (k + 1) * i / rate), 0); });
  const heard = hearNotes(tone, tone, rate, { strength: new Float32Array(200), perSecond: 100 });
  assert.deepEqual([...new Set(heard.map(({ pitch }) => pitch))], [69, 72]);
  assert.ok(Math.abs(heard.find(({ pitch }) => pitch === 72).time - 1) < 0.1);
});
