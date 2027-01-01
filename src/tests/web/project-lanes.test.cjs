// Clips catch on the edges of others first, then on the sections and beats of the song.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const address = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name, swaps = {}) => Object.entries(swaps).reduce((text, [from, to]) => text.replaceAll(`"${from}"`, `"${to}"`), fs.readFileSync(path.join(web, name), 'utf8'));
const edit = address(read('project-edit.js')), compound = address(read('project-compound.js', {'/project-edit.js': edit}));
const RATE = 48000;

test('a clip catches on edges, then on beats where they are wide enough apart', async () => {
  const {Lanes} = await import(address(read('project-lanes.js', {'/project-compound.js': compound, '/project-edit.js': edit})));
  const project = {tracks: [], clips: [{id: 'v', start: 0, length: 5 * RATE}]};
  const beats = Array.from({length: 40}, (_, i) => Math.round(i * 0.5 * RATE)), asked = [];
  const lanes = Object.assign(Object.create(Lanes.prototype), {zoom: 200, aim() {}, state: () => ({project, snap: true, time: 0, marks: (but) => { asked.push(but); return {beats, sections: [8 * RATE]}; }})});
  const at = (seconds) => lanes.caught([0], Math.round(seconds * RATE), new Set(['m'])) / RATE;
  assert.equal(at(5.03), 5);
  assert.equal(at(6.47), 6.5);
  assert.equal(at(6.3), 6.3);
  assert.ok(asked[0].has('m'));
  lanes.zoom = 40;
  assert.equal(at(6.4), 6.5);
  assert.equal(at(6.3), 6.3);
  // Seen from far away every moment is near some beat: only the sections hold then.
  lanes.zoom = 20;
  assert.equal(at(6.8), 6.8);
  assert.equal(at(7.8), 8);
  lanes.free = true;
  assert.equal(at(7.8), 7.8);
});

test('a length just under a full minute never reads 60 seconds', async () => {
  const {clock} = await import(address(read('project-lanes.js', {'/project-compound.js': compound, '/project-edit.js': edit})));
  assert.deepEqual([59.4, 59.5, 119.7, 125].map((seconds) => clock(seconds * RATE, 0)), ['0:59', '1:00', '2:00', '2:05']);
  assert.deepEqual([59.94, 59.96, 60, 119.97].map((seconds) => clock(seconds * RATE)), ['0:59.9', '1:00.0', '1:00.0', '2:00.0']);
});

test('beats of a song follow its clip, cut and at another speed', async () => {
  const stand = (names) => address(names.map((name) => `export const ${name} = [];`).join(''));
  const {Scene} = await import(address(read('project-scene.js', {'/project-compound.js': compound, '/project-edit.js': edit, '/project-effects.js': stand(['effectOf']), '/visuals-edit.js': stand(['cutsOf', 'marks']), '/visuals-pictures.js': stand(['choose']), '/visuals-themes.js': stand(['THEMES'])})));
  const clip = {id: 's', start: 10 * RATE, length: 2 * RATE, from: 4 * RATE, speed: 2, source: {kind: 'song', id: 'a'}};
  const scene = new Scene({project: () => ({clips: [clip]})});
  scene.songs.set('a', {ready: Promise.resolve(), marks: {beats: [3, 4, 5, 6, 8, 9], sections: [6]}});
  assert.deepEqual(scene.marks(), {beats: [10, 10.5, 11, 12].map((time) => time * RATE), sections: [11 * RATE]});
  assert.deepEqual(scene.marks(new Set(['s'])), {beats: [], sections: []});
});
