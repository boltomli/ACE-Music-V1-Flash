// The main track, groups, transitions, a video's own sound and the keys, as CapCut has them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const load = (name) => import('data:text/javascript;base64,' + fs.readFileSync(path.join(web, name)).toString('base64'));
const model = load('project-edit.js'), keys = load('project-keys.js');
const S = 48000, video = (name, sound = true) => ({kind: 'video', url: `/api/projects/a/media?file=${name}.mp4`, name, length: 10 * S, sound});

/** Three videos of 4 s one after another on the main track, and a text over the third. */
async function film() {
  const m = await model;
  let project = m.newProject(), clip;
  const ids = [];
  for (const name of ['a', 'b', 'c']) { ({project, clip} = m.place(project, video(name), {start: m.lengthOf(project), length: 4 * S, own: true})); ids.push(clip.id); }
  ({project, clip} = m.place(project, {kind: 'text', text: 'Hi'}, {start: 9 * S, length: S}));
  return {m, project, ids, text: clip.id};
}
const row = (m, project) => m.onTrack(project, m.mainOf(project).id).map(({source, start, length}) => [source.name, start / S, length / S]);

test('the main track has no gaps, and what lies over a clip goes with it', async () => {
  const {m, project, ids, text} = await film();
  assert.ok(m.isPacked(project));
  const without = m.pack(project, m.remove(project, new Set([ids[0]])));
  assert.deepEqual(row(m, without), [['b', 0, 4], ['c', 4, 4]]);
  assert.equal(m.clipOf(without, text).start, 5 * S);
  assert.equal(m.clipOf(m.pack(project, m.remove(project, new Set([ids[0]])), {linked: false}), text).start, 9 * S);
  // Longer or shorter, the others follow; carried to another place, they make room.
  const shorter = m.pack(project, m.trim(project, ids[0], 'end', 2 * S, {loose: true}));
  assert.deepEqual(row(m, shorter), [['a', 0, 2], ['b', 2, 4], ['c', 6, 4]]);
  const longer = m.pack(project, m.trim(project, ids[0], 'end', 7 * S, {loose: true}));
  assert.deepEqual(row(m, longer), [['a', 0, 7], ['b', 7, 4], ['c', 11, 4]]);
  assert.deepEqual(row(m, m.insert(project, new Set([ids[2]]), S)), [['c', 0, 4], ['a', 4, 4], ['b', 8, 4]]);
});

test('gaps are closed one at a time or all together', async () => {
  const {m, project, ids} = await film(), apart = m.remove(project, new Set([ids[1]])), track = m.mainOf(apart).id;
  assert.deepEqual(m.gapOf(apart, track, 5 * S), {from: 4 * S, to: 8 * S});
  assert.equal(m.gapOf(apart, track, S), null);
  assert.deepEqual(row(m, m.closeGap(apart, track, 5 * S)), [['a', 0, 4], ['c', 4, 4]]);
  assert.deepEqual(row(m, m.closeGap(apart, track)), [['a', 0, 4], ['c', 4, 4]]);
});

test('a transition goes to the nearest cut, beside the selected clip first, and to all of them', async () => {
  const {m, project, ids} = await film();
  assert.equal(m.nearestCut(project, 5 * S).id, ids[1]);
  assert.equal(m.nearestCut(project, 5 * S, {selected: new Set([ids[2]])}).id, ids[2]);
  assert.equal(m.nearestCut(m.newProject(), 0), null);
  const all = m.joinAll(project, m.mainOf(project).id, {id: 'wipe', length: 9 * S});
  assert.deepEqual(all.clips.map(({join}) => join?.length / S || 0), [0, 4, 4, 0]);
  // Cut in two, the transition stays with the part that has it.
  const {project: cut, right} = m.split(all, 6.5 * S, new Set([ids[1]]));
  assert.equal(m.clipOf(cut, ids[1]).join.id, 'wipe');
  assert.equal(m.clipOf(cut, [...right][0]).join, undefined);
});

test('a project of before keeps its looks: what faded over the clip before is a transition', async () => {
  const {m, project, ids} = await film(), old = {...project, clips: project.clips.map((clip) => ids.includes(clip.id) ? {...clip, fadeIn: S, ...clip.id === ids[2] && {enter: 'slide'}} : clip)};
  const [a, b, c] = m.readProject(JSON.parse(JSON.stringify(old))).clips;
  assert.deepEqual([a.fadeIn, a.join], [S, undefined]);
  assert.deepEqual([b.fadeIn, b.join], [undefined, {id: 'dissolve', length: S}]);
  assert.deepEqual([c.enter, c.join], [undefined, {id: 'cover', length: S}]);
});

test('the sound of a video is taken out and put back', async () => {
  const {m, project, ids} = await film(), loud = m.setClips(project, new Set([ids[0]]), {volume: 0.5, soundIn: S});
  const apart = m.takeSound(loud, ids[0]), sound = apart.clips.find(({source}) => source.kind === 'audio');
  assert.equal(m.clipOf(apart, ids[0]).own, undefined);
  assert.deepEqual([sound.start, sound.length, sound.volume, sound.fadeIn], [0, 4 * S, 0.5, S]);
  assert.equal(m.clipOf(m.putSound(apart, ids[0]), ids[0]).own, true);
});

test('clips of a group are chosen together', async () => {
  const {m, project, ids} = await film(), made = m.setGroup(project, new Set([ids[0], ids[2]]), 'g');
  assert.deepEqual([...m.grouped(made, new Set([ids[0]]))].sort(), [ids[0], ids[2]].sort());
  assert.equal(m.grouped(m.setGroup(made, new Set([ids[0], ids[2]]), null), new Set([ids[0]])).size, 1);
});

test('the keys are those of the two sets, wherever a letter lies with Alt or Shift', async () => {
  const {COMMANDS, commandOf, keysOf} = await keys, press = (key, code, more = {}) => ({key, code, ...more});
  assert.equal(commandOf(press('b', 'KeyB', {metaKey: true}), 0, true), 'cut');
  assert.equal(commandOf(press('b', 'KeyB', {ctrlKey: true}), 0, false), 'cut');
  assert.equal(commandOf(press('k', 'KeyK', {metaKey: true}), 1, true), 'cut');
  assert.equal(commandOf(press('q', 'KeyQ'), 0, true), 'cutLeft');
  assert.equal(commandOf(press(' ', 'Space'), 0, true), 'play');
  assert.equal(commandOf(press('Z', 'KeyZ', {metaKey: true, shiftKey: true}), 0, true), 'redo');
  assert.equal(commandOf(press('≈', 'KeyX', {altKey: true}), 0, true), 'noRange');
  assert.equal(commandOf(press('Â', 'KeyM', {altKey: true, shiftKey: true}), 0, true), 'prevMark');
  assert.equal(commandOf(press('˚', 'KeyK', {altKey: true, shiftKey: true}), 0, true), 'key');
  assert.equal(commandOf(press('+', 'Equal', {metaKey: true, shiftKey: true}), 0, true), 'closer');
  assert.equal(commandOf(press('`', 'Backquote'), 0, true), 'linked');
  assert.equal(commandOf(press('d', 'KeyD'), 0, true), undefined);
  // No key stands for two things in one set.
  for (const set of [1, 2]) { const all = Object.values(COMMANDS).flat().flatMap((one) => one[set].split('|')); assert.equal(new Set(all).size, all.length); }
  assert.ok(keysOf('cut', 0).endsWith('B'));
});

test('a person gives a command another key, and the one that had it is found', async () => {
  const k = await keys, kept = new Map();
  globalThis.localStorage = {getItem: (name) => kept.get(name) ?? null, setItem: (name, value) => kept.set(name, String(value))};
  try {
    const press = (key, more) => ({key, code: `Key${key.toUpperCase()}`, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more});
    assert.equal(k.commandOf(press('g'), 0, true), undefined);
    assert.equal(k.holderOf('Q', 'mark', {}, 0), 'cutLeft');
    k.setOwnKeys({mark: 'Q', cutLeft: ''}, 0);
    assert.equal(k.commandOf(press('q'), 0, true), 'mark');
    assert.equal(k.commandOf(press('m'), 0, true), undefined);
    assert.equal(k.commandOf(press('q'), 1, true), 'cutLeft', 'the other set stays as it was');
    assert.equal(k.keysOf('cutLeft', 0), '');
    assert.equal(k.holderOf('Shift+Alt+K', 'mark', {}, 0), 'key');
    assert.equal(k.holderOf('Alt+Shift+K', 'mark', {}, 0), 'key');
    k.setOwnKeys({}, 0);
    assert.equal(k.commandOf(press('q'), 0, true), 'cutLeft');
  } finally { delete globalThis.localStorage; }
});
