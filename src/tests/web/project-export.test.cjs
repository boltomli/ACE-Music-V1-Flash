// How loud a clip is and what is known about a file before it is written.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js'));
const compound = url(read('project-compound.js').replace('"/project-edit.js"', JSON.stringify(edit)));
const loud = import(url(read('project-loud.js'))), model = import(edit), sound = import(url(read('project-sound.js').replace('"/project-compound.js"', JSON.stringify(compound)).replace('"/project-edit.js"', JSON.stringify(edit))));
const RATE = 48000;
const tone = (level, seconds) => { const data = Float32Array.from({length: seconds * RATE}, (_, i) => level * Math.sin(2 * Math.PI * 997 * i / RATE)); return [data, data]; };

test('loudness is measured as broadcasters do', async () => {
  const {loudness} = await loud, near = (a, b) => assert.ok(Math.abs(a - b) < 0.1, `${a} is not ${b}`);
  // EBU Tech 3341, case 1 and 2: a sine of -23 dBFS on both sides is -23 LUFS.
  near(loudness(tone(10 ** (-23 / 20), 20)), -23);
  near(loudness(tone(10 ** (-33 / 20), 20)), -33);
  // Case 3: what is much quieter than the rest does not count.
  const quiet = tone(10 ** (-36 / 20), 10)[0], full = tone(10 ** (-23 / 20), 60)[0], row = new Float32Array(80 * RATE);
  row.set(quiet); row.set(full, 10 * RATE); row.set(quiet, 70 * RATE);
  near(loudness([row, row]), -23);
  assert.equal(loudness([new Float32Array(RATE), new Float32Array(RATE)]), -Infinity);
  near(loudness(tone(0.1, 0.2)), -20);
});

test('clips are brought to one level, and no peak is cut', async () => {
  const {evened, loudness} = await loud, scaled = (channels, by) => channels.map((data) => data.map((value) => value * by));
  for (const level of [0.02, 0.1, 0.5]) { const given = tone(level, 3); assert.ok(Math.abs(loudness(scaled(given, evened(given))) + 14) < 0.05); }
  const clicks = [0, 1].map(() => { const data = new Float32Array(RATE); for (let i = 0; i < RATE; i += 12000) data[i] = 0.5; return data; });
  assert.ok(Math.abs(evened(clicks) * 0.5 - 0.98) < 1e-6);
  assert.equal(evened([new Float32Array(RATE), new Float32Array(RATE)]), 1);
});

test('an evened clip keeps the volume and the fades of its own', async () => {
  const m = await model, {mixBlock, withOwn} = await sound, ones = async (_, from, count) => [0, 1].map(() => new Float32Array(count).fill(0.1));
  const source = {kind: 'audio', url: '/api/projects/a/media?file=b.wav', length: 4 * RATE};
  const {project, clip} = m.place(m.newProject(), source, {start: 0, volume: 0.5, fadeOut: RATE});
  const plain = await mixBlock(m.onTrack(project, clip.track), 0, 4 * RATE, ones), up = m.setClips(project, new Set([clip.id]), {even: 3});
  const even = await mixBlock(m.onTrack(up, clip.track), 0, 4 * RATE, ones);
  for (const at of [RATE, 3 * RATE, 3.5 * RATE]) assert.ok(Math.abs(even[0][at] - 3 * plain[0][at]) < 1e-6);
  // Another recording in its place is as loud as that one is.
  assert.equal(m.clipOf(m.swap(up, clip.id, {...source, url: '/api/projects/a/media?file=c.wav'}), clip.id).even, undefined);
  // A video takes it along when its sound becomes a clip of its own, and back.
  const film = m.place(m.newProject(), {kind: 'video', url: '/api/projects/a/media?file=d.mp4', length: 4 * RATE, sound: true}, {own: true, even: 2});
  assert.equal(withOwn(film.project).clips.at(-1).even, 2);
  const apart = m.takeSound(film.project, film.clip.id), sounds = apart.clips.find(({source}) => source.kind === 'audio');
  assert.deepEqual([m.clipOf(apart, film.clip.id).even, sounds.even], [undefined, 2]);
});

test('the window tells the size of a file and offers what the project can be', () => {
  const code = read('project-export.js'), part = (name) => /export const (.*)/.exec(code.split('\n').find((line) => line.startsWith(`export const ${name}`)))[0].replaceAll('export ', '');
  const {sizeFor, inMegabytes} = new Function(`const even = (value) => Math.round(value / 2) * 2;${part('sizeFor')};${part('inMegabytes')}; return {sizeFor, inMegabytes};`)();
  assert.deepEqual(sizeFor({width: 1920, height: 1080}, 2160), {width: 3840, height: 2160});
  assert.deepEqual(sizeFor({width: 1080, height: 1350}, 480), {width: 480, height: 600});
  assert.equal(inMegabytes(8e6, 3), '3.0 MB'); assert.equal(inMegabytes(8e6, 60), '60 MB'); assert.equal(inMegabytes(8e6, 2500), '2.5 GB');
});
