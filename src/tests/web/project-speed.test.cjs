// Clips played faster, slower, and at a speed that changes, in the picture and in the sound.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js'));
const compound = url(read('project-compound.js').replace('"/project-edit.js"', JSON.stringify(edit)));
const model = import(edit), sound = import(url(read('project-sound.js').replace('"/project-compound.js"', JSON.stringify(compound)).replace('"/project-edit.js"', JSON.stringify(edit))));
const RATE = 48000, video = {kind: 'video', url: '/api/projects/a/media?file=a.mp4', length: 60 * RATE};
const put = (m, more) => m.place(m.newProject(), video, {start: RATE, from: 5 * RATE, length: 10 * RATE, own: true, ...more});
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what || ''} ${a} is not ${b}`);
/** A tone of `hertz`, as a recording without an end. */
const tone = (hertz) => async (_, from, count) => [0, 1].map(() => Float32Array.from({length: count}, (_, i) => Math.sin((from + i) / RATE * hertz * 2 * Math.PI)));
const crossings = (data) => { let count = 0; for (let i = 1; i < data.length; i++) if (data[i - 1] < 0 && data[i] >= 0) count++; return count / data.length * RATE; };

test('every curve shows all of what the clip showed, and both ways of asking agree', async () => {
  const m = await model;
  for (const [id, points] of Object.entries(m.PACES)) {
    const {project, clip} = put(m), made = m.clipOf(m.setCurve(project, clip.id, {id, points}), clip.id);
    near(m.sourceAt(made, made.length), 10 * RATE, 2, id);
    near(made.length, 10 * RATE / m.meanOf(points), 2, id);
    let last = -1;
    for (let at = 0; at <= made.length; at += 4801) {
      const place = m.sourceAt(made, at);
      assert.ok(place > last || !at, id); last = place;
      near(m.playedAt(made, place), at, 0.5, id);
    }
    assert.equal(m.clipOf(m.setCurve(m.setCurve(project, clip.id, {id, points}), clip.id, null), clip.id).curve, undefined);
  }
});

test('cutting and trimming a clip with a curve moves no moment of it', async () => {
  const m = await model, {project, clip} = put(m), curved = m.setCurve(project, clip.id, {id: 'montage', points: m.PACES.montage}), whole = m.clipOf(curved, clip.id);
  const shownAt = (made, time) => { const one = made.clips.find((other) => other.start <= time && m.endOf(other) > time); return one.from + m.sourceAt(one, time - one.start); };
  const cut = m.split(curved, whole.start + Math.round(whole.length * 0.37)).project;
  assert.equal(cut.clips.length, 2);
  const shorter = m.trim(m.trim(curved, clip.id, 'start', whole.start + RATE), clip.id, 'end', m.endOf(whole) - RATE);
  for (let time = whole.start; time < m.endOf(whole); time += 3701) {
    near(shownAt(cut, time), shownAt(curved, time), 96, 'cut');
    if (time >= whole.start + RATE && time < m.endOf(whole) - RATE) near(shownAt(shorter, time), shownAt(curved, time), 96, 'trimmed');
  }
  // Drawn out again it reaches the ends of the recording and no further.
  const longest = m.clipOf(m.trim(curved, clip.id, 'end', 500 * RATE), clip.id);
  near(longest.from + m.sourceAt(longest, longest.length), video.length, 10);
});

test('the speed goes as far as the clip allows', async () => {
  const m = await model, {project, clip} = put(m);
  assert.equal(m.clipOf(m.setSpeed(project, clip.id, 1000), clip.id).speed, 100);
  assert.equal(m.clipOf(m.setSpeed(project, clip.id, 1000), clip.id).length, RATE / 10);
  assert.equal(m.clipOf(m.setSpeed(project, clip.id, 0.01), clip.id).length, 100 * RATE);
});

test('faster and slower at the same pitch, unless the voice may change', async () => {
  const m = await model, {mixBlock} = await sound;
  for (const speed of [0.5, 0.8, 1.5, 2, 3.3]) {
    const {project, clip} = m.place(m.newProject(), {...video, kind: 'audio', url: `${video.url}${speed}`}, {from: 5 * RATE, length: 10 * RATE}), fast = m.setSpeed(project, clip.id, speed);
    const [left] = await mixBlock(m.onTrack(fast, clip.track), RATE, RATE, tone(440));
    near(crossings(left), 440, 6, `at ${speed}`);
    near(Math.max(...left), 1, 0.05, `at ${speed}`);
    const [higher] = await mixBlock(m.onTrack(m.setClips(fast, new Set([clip.id]), {pitch: true}), clip.track), RATE, RATE, tone(440));
    near(crossings(higher), 440 * speed, 2, `changed at ${speed}`);
  }
});

test('stretched sound is the same whichever part is asked for first, and after a cut', async () => {
  const m = await model, noise = async (_, from, count) => [0, 1].map((c) => Float32Array.from({length: count}, (_, i) => { const x = Math.sin((from + i + c) * 12.9898) * 43758.5453; return x - Math.floor(x) - 0.5; }));
  const make = async (curve) => {
    const {mixBlock} = await import(`${url(read('project-sound.js').replace('"/project-compound.js"', JSON.stringify(compound)).replace('"/project-edit.js"', JSON.stringify(edit)))}#${Math.random()}`);
    const {project, clip} = m.place(m.newProject(), {...video, kind: 'audio'}, {from: 5 * RATE, length: 12 * RATE});
    return {mixBlock, clip, project: curve ? m.setCurve(project, clip.id, {id: 'jump', points: m.PACES.jump}) : m.setSpeed(project, clip.id, 1.5)};
  };
  for (const curve of [false, true]) {
    const a = await make(curve), b = await make(curve), row = m.onTrack(a.project, a.clip.track), at = 3 * RATE;
    const [whole] = await a.mixBlock(row, 0, 5 * RATE, noise), [part] = await b.mixBlock(m.onTrack(b.project, b.clip.track), at, 9000, noise);
    assert.deepEqual(part, whole.slice(at, at + 9000));
    if (curve) continue;
    const [cut] = await a.mixBlock(m.onTrack(m.split(a.project, 2 * RATE).project, a.clip.track), 0, 5 * RATE, noise);
    assert.deepEqual(cut, whole);
  }
});
