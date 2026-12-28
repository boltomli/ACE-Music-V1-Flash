const {test} = require('node:test'), assert = require('node:assert/strict'), {readFileSync} = require('node:fs'), {join} = require('node:path');
const read = (name) => readFileSync(join(__dirname, '../../web', name), 'utf8'), url = (code) => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const editAt = url(read('project-edit.js')), edit = import(editAt), comp = import(url(read('project-compound.js').replace('"/project-edit.js"', JSON.stringify(editAt))));
const S = 48000, film = (length = 60 * S) => ({kind: 'video', url: '/api/projects/x/media?file=a.mp4', length});
async function start() {
  const e = await edit, c = await comp, pic = {...e.newTrack('picture'), id: 'pic'}, over = {...e.newTrack('picture'), id: 'over'}, snd = {...e.newTrack('sound'), id: 'snd'}, txt = {...e.newTrack('text'), id: 'txt'};
  const clip = (id, track, at, length, more = {}) => ({id, track, start: at * S, length: length * S, from: 0, source: film(), ...more});
  const project = {...e.newProject(), tracks: [txt, over, pic, snd], clips: [clip('a', 'pic', 0, 4, {own: true}), clip('b', 'pic', 4, 4, {join: {id: 'dissolve', length: S}}), clip('c', 'pic', 8, 4), clip('t', 'txt', 3, 4, {source: {kind: 'text', text: 'Hi'}}), clip('s', 'snd', 2, 8, {source: {kind: 'song', id: 'abc', length: 100 * S}})]};
  return {e, c, project};
}

test('some clips become one on the lowest picture track, and come back as they were', async () => {
  const {e, c, project} = await start(), {project: next, clip} = c.compound(project, new Set(['b', 't', 's']), 'One');
  assert.deepEqual([clip.track, clip.start, clip.length, clip.own, clip.source.kind], ['over', 2 * S, 8 * S, true, 'compound'], 'the main track is taken there, so it lies above');
  assert.deepEqual(clip.source.clips.map(({id, start, join}) => [id, start / S, Boolean(join)]), [['b', 2, false], ['t', 1, false], ['s', 0, false]], 'a transition needs the clip before it');
  const back = c.dissolve(next, clip.id);
  assert.deepEqual(back.project.clips.map(({id, track, start, length}) => [id, track, start / S, length / S]).sort(), [['a', 'pic', 0, 4], ['b', 'pic', 4, 4], ['c', 'pic', 8, 4], ['s', 'snd', 2, 8], ['t', 'txt', 3, 4]]);
  assert.equal(e.readProject(JSON.parse(JSON.stringify(next))).clips.find(({id}) => id === clip.id).source.clips.length, 3);
});

test('neighbours on the main track become one there', async () => {
  const {c, project} = await start(), {project: next, clip} = c.compound(project, new Set(['a', 'b']), 'x');
  assert.deepEqual([clip.track, clip.start, clip.length / S], ['pic', 0, 8]);
  assert.ok(clip.source.clips[1].join, 'the transition between them stays');
  assert.equal(next.clips.length, 4);
});

test('what is dissolved is what its clip shows, as fast as it shows it', async () => {
  const {c, project} = await start(), {project: next, clip} = c.compound(project, new Set(['a', 'b']), 'x');
  const cut = {...next, clips: next.clips.map((one) => one.id === clip.id ? {...one, from: 2 * S, length: 2 * S, speed: 2} : one)}, {project: back} = c.dissolve(cut, clip.id);
  assert.deepEqual(back.clips.filter(({id}) => 'ab'.includes(id)).map(({id, start, length, from, speed}) => [id, start / S, length / S, from / S, speed]), [['a', 0, 1, 2, 2], ['b', 1, 1, 0, 2]]);
});

test('a change inside is made in every copy, and one that showed all of it still does', async () => {
  const {e, c, project} = await start(), made = c.compound(project, new Set(['b']), 'x'), copied = e.paste(made.project, [made.clip], 20 * S), path = [made.clip.id];
  const outer = c.compound(copied.project, copied.ids, 'y').project, view = c.viewOf(outer, path);
  assert.deepEqual([view.width, view.clips[0].id, view.volume], [1920, 'b', 1]);
  const next = c.putInside(outer, path, {...view, clips: [{...view.clips[0], length: 2 * S}]}), here = e.clipOf(next, made.clip.id), there = next.clips.find(({source}) => source.name === 'y');
  assert.deepEqual([here.length / S, here.source.length / S, here.source.id === made.clip.source.id, here.source.stamp !== made.clip.source.stamp], [2, 2, true, true]);
  assert.deepEqual([there.source.clips[0].length / S, there.length / S, there.source.clips[0].source.clips[0].length / S], [2, 2, 2]);
  assert.ok(c.holds(there.source, made.clip.source.id));
  assert.equal(c.viewOf(next, ['gone']), null);
});

test('clips in compounds are found at the times of the project', async () => {
  const {c, project} = await start(), {project: next, clip} = c.compound(project, new Set(['s', 'c']), 'x');
  const moved = {...next, clips: next.clips.map((one) => one.id === clip.id ? {...one, start: 30 * S} : one)}, song = c.flat(moved).find(({source}) => source.kind === 'song');
  assert.deepEqual([song.id, song.start / S, song.length / S, song.within.id], [`${clip.id}/s`, 30, 8, clip.id]);
});

test('compounds are not deeper than the limit, and nothing unfinished goes in', async () => {
  const {e, c, project} = await start();
  let now = project, ids = new Set(['c']), made;
  for (let i = 0; i < e.DEEPEST; i++) { made = c.compound(now, ids, 'x'); now = made.project; ids = new Set([made.clip.id]); }
  assert.equal(c.compound(now, ids, 'x').why, 'deep');
  assert.ok(e.readProject(now).clips.some(({source}) => c.depthOf(source) === e.DEEPEST));
  const waits = {...project, clips: [{...project.clips[0], source: {kind: 'pending', of: 'video'}}]};
  assert.equal(c.compound(waits, new Set(['a']), 'x').why, 'wait');
});

test('sounds alone become a sound, and the sound of a compound can be taken out', async () => {
  const {e, c, project} = await start(), {clip} = c.compound(project, new Set(['s']), 'x');
  assert.deepEqual([clip.track, clip.source.kind, clip.own], ['snd', 'compoundsound', undefined]);
  const film = c.compound(project, new Set(['a']), 'x'), out = e.takeSound(film.project, film.clip.id), sound = out.clips.find(({source}) => source.kind === 'compoundsound');
  assert.equal(sound.source.id, film.clip.source.id);
  assert.deepEqual(c.dissolve(out, sound.id).project.clips.filter(({id}) => id === 'a').map(({source, track}) => [source.kind, e.trackOf(out, track)?.kind ?? 'sound']), [['audio', 'sound']]);
});
