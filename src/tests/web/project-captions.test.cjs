// Captions: what of a project is listened to, and how the lines come onto the timeline.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js'));
const compound = url(read('project-compound.js').replace('"/project-edit.js"', JSON.stringify(edit)));
const hear = import(url(read('project-hear.js').replace('"/project-compound.js"', JSON.stringify(compound)).replace('"/project-edit.js"', JSON.stringify(edit)).replace('"/project-sound.js"', JSON.stringify(url('export const render = 0;'))).replace('"/studio.js"', JSON.stringify(url('export const encodeWav = 0;')))));
const RATE = 48000;

test('speech is looked for in videos and sounds, songs only for lyrics', async () => {
  const {voices} = await hear;
  const clip = (id, track, source, more) => ({id, track, start: 0, length: RATE, source, ...more});
  const project = {tracks: [{id: 'p', kind: 'picture'}, {id: 's', kind: 'sound'}, {id: 'm', kind: 'sound', mute: true}], clips: [
    clip('film', 'p', {kind: 'video'}, {own: true}), clip('silent', 'p', {kind: 'video'}), clip('voice', 's', {kind: 'audio'}), clip('off', 's', {kind: 'audio'}, {off: true}),
    clip('muted', 'm', {kind: 'audio'}), clip('song', 's', {kind: 'song', id: 'a'}), clip('vocals', 's', {kind: 'stem', id: 'a', stem: 'vocals'}), clip('drums', 's', {kind: 'stem', id: 'a', stem: 'drums'})]};
  const ids = (...given) => voices(project, ...given).map(({id}) => id);
  assert.deepEqual(ids(), ['film', 'voice']);
  assert.deepEqual(ids(true), ['vocals'], 'the voice alone is easier to understand');
  assert.deepEqual(ids(false, new Set(['voice'])), ['voice']);
});

test('the sound keeps its tones and its times at a third of the samples', async () => {
  const {thinned} = await hear, level = (hz) => { const tone = Float32Array.from({length: RATE}, (_, i) => Math.sin(2 * Math.PI * hz * i / RATE)), out = thinned([tone, tone]); assert.equal(out.length, 16000); return Math.sqrt(out.slice(1000, 15000).reduce((sum, v) => sum + v * v, 0) / 14000); };
  assert.ok(Math.abs(level(1000) - Math.SQRT1_2) < 0.01);
  assert.ok(level(12000) < 0.01, 'what the new rate cannot hold is gone, and does not come back as another tone');
  const click = new Float32Array(RATE); click[24000] = 1;
  const out = thinned([click, click]);
  assert.equal(out.indexOf(Math.max(...out)), 8000);
});

test('lines become texts that do not overlap and look alike', async () => {
  const {captionClips, captionsWith} = await hear;
  const clips = captionClips([{start: 1, end: 3, text: 'one'}, {start: 2.5, end: 4, text: 'two'}, {start: 5, end: 6, text: ''}]);
  assert.deepEqual(clips.map(({start, length}) => [start / RATE, length / RATE]), [[1, 1.5], [2.5, 1.5]]);
  const project = {tracks: [{id: 't', kind: 'text'}, {id: 'u', kind: 'text'}], clips: [...clips.map((clip, i) => ({...clip, id: `c${i}`, track: 't'})), {id: 'x', track: 'u', source: {kind: 'text', caption: true}}, {id: 'y', track: 't', source: {kind: 'text'}}]};
  assert.deepEqual(captionsWith(project, project.clips[0]).map(({id}) => id), ['c0', 'c1']);
  assert.deepEqual(captionsWith(project, project.clips[3]).map(({id}) => id), ['y']);
});
