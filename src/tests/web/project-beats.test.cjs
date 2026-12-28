// Beats: found in a recording, and marked on a clip so that they stay on the music.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const load = (name) => import('data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(web, name), 'utf8')).toString('base64'));
const model = load('project-edit.js'), analysis = load('visuals-analysis.js'), RATE = 48000;

test('the beats of a drum are found, and the first of each bar', async () => {
  const {beatsOf} = await analysis, rate = 24000, beat = 0.48, mono = new Float32Array(rate * 24);
  for (let k = 0; 0.3 + k * beat < 23.8; k++) {
    const at = Math.round((0.3 + k * beat) * rate), low = k % 4 === 1;
    for (let i = 0; i < rate * 0.12 && at + i < mono.length; i++) mono[at + i] += Math.exp(-i / rate * 30) * (low ? 0.8 * Math.sin(i / rate * 2 * Math.PI * 60) : 0.3 * Math.sin(i * i * 12.9898));
  }
  const {all, strong} = beatsOf(mono, rate);
  assert.ok(all.length > 44 && all.length < 53, String(all.length));
  for (const time of all) { const off = ((time - 0.3) % beat + beat) % beat; assert.ok(Math.min(off, beat - off) < 0.06, String(time)); }
  assert.ok(Math.abs(strong.length - all.length / 4) <= 1);
  for (const time of strong.slice(1, -1)) { const bar = 4 * beat, off = ((time - 0.3 - beat) % bar + bar) % bar; assert.ok(Math.min(off, bar - off) < 0.06, String(time)); }
  assert.deepEqual(beatsOf(new Float32Array(rate * 5), rate), {all: [], strong: []});
});

test('beats stay on the music when a clip is cut, trimmed, moved or played faster', async () => {
  const m = await model, source = {kind: 'audio', url: '/api/projects/a/media?file=a.wav', length: 20 * RATE};
  let {project, clip} = m.place(m.newProject(), source, {start: RATE, from: 2 * RATE, length: 10 * RATE});
  project = m.setBeats(project, clip.id, [1, 3, 5, 30].map((second) => second * RATE));
  assert.deepEqual(m.beatsIn(m.clipOf(project, clip.id)), [2 * RATE, 4 * RATE], 'only those that are heard');
  assert.ok(m.edges(project).includes(4 * RATE));
  assert.deepEqual(m.beatsIn(m.clipOf(m.setSpeed(project, clip.id, 2), clip.id)), [1.5 * RATE, 2.5 * RATE]);
  const cut = m.split(project, 3 * RATE).project;
  assert.deepEqual(m.onTrack(cut, clip.track).map(m.beatsIn), [[2 * RATE], [4 * RATE]]);
  // By hand: another one, and the same again takes it away.
  const more = m.toggleBeat(project, clip.id, 6 * RATE);
  assert.deepEqual(m.beatsIn(m.clipOf(more, clip.id)), [2 * RATE, 4 * RATE, 6 * RATE]);
  assert.deepEqual(m.beatsIn(m.clipOf(m.toggleBeat(more, clip.id, 6 * RATE), clip.id)), [2 * RATE, 4 * RATE]);
  assert.equal(m.clipOf(m.setBeats(project, clip.id, null), clip.id).beats, undefined);
  assert.equal(m.clipOf(m.swap(project, clip.id, {...source, url: '/api/projects/a/media?file=b.wav'}), clip.id).beats, undefined);
});
