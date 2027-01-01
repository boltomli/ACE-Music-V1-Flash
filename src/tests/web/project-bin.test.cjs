// The files that wait beside the timeline: what is there, what is picked, and what may go.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js')), stub = (text) => JSON.stringify(url(text));
const compound = url(read('project-compound.js').replace('"/project-edit.js"', JSON.stringify(edit)));
const files = url(read('project-files.js').replace('"/project-lines.js"', stub('export const LINES = ["srt", "lrc"];')));
const bin = import(url(read('project-bin.js').replace('"/i18n.js"', stub('export const t = (key, {name = ""} = {}) => `${key} ${name}`.trim();')).replace('"/project-compound.js"', JSON.stringify(compound)).replace('"/project-edit.js"', JSON.stringify(edit))
  .replace('"/project-files.js"', JSON.stringify(files)).replace('"/project-keys.js"', stub('export const keysOf = 0;')).replace('"/project-lanes.js"', stub('export const clock = 0;')).replace('"/project-lines.js"', stub('export const LINES = ["srt", "lrc"];'))));
const at = (name) => `/api/projects/p/media?file=${name}`, S = 48000;

/** An editor without a page, that remembers what it is asked. */
async function editor(clips = []) {
  const {Bin} = await bin, told = [], put = [];
  const it = {id: 'p', project: {}, whole: {tracks: [], clips}, panel: {tab: 'files', show() {}}, begin() {}, endTrial() {}, sheet() {}, say: (text) => told.push(text), fail: (error) => told.push(error.message),
    maker: {ask: async (path, body) => { put.push(body); return {files: []}; }}, captions: {read: async (file) => { told.push(`captions ${file.name}`); }},
    files: {video: async (address) => address.includes('bad') ? {} : address.includes('mp4') ? {seconds: 2, width: 640, height: 360, sound: true} : {seconds: 3}},
    upload: async (file, ending, tell) => { tell(50); return at(`${file.name.split('.')[0]}.${ending}`); }, addMedia: async (list, where) => { it.placed = [list.map(({name}) => name), where]; }};
  return {it, pool: new Bin(it), told, put};
}

test('files that are brought wait in the bin, and go on the timeline only where they were dropped', async () => {
  const {it, pool, told, put} = await editor();
  assert.ok(pool.empty);
  await pool.bring([{name: 'a.MP4'}, {name: 'words.srt'}, {name: 'b.jpeg'}, {name: 'notes.txt'}, {name: 'c.wav'}, {name: 'bad.mov'}]);
  assert.deepEqual(pool.kept, [{kind: 'video', url: at('a.mp4'), name: 'a.MP4', length: 2 * S, width: 640, height: 360, sound: true}, {kind: 'image', url: at('b.jpg'), name: 'b.jpeg'}, {kind: 'audio', url: at('c.wav'), name: 'c.wav', length: 3 * S}]);
  assert.deepEqual(put.map(({file}) => file), ['a.mp4', 'b.jpg', 'c.wav']);
  assert.deepEqual(told, ['captions words.srt', 'project.file.unknown notes.txt', 'visuals.media.unreadable']);
  assert.deepEqual([it.placed, pool.coming, pool.empty], [undefined, [], false]);
  await pool.bring([{name: 'd.png'}, {name: 'e.png'}], {start: S});
  assert.deepEqual(it.placed, [['d.png', 'e.png'], {start: S}]);
});

test('several files are picked as in a file manager and taken in the order they were picked', async () => {
  const {pool} = await editor();
  await pool.bring(['a', 'b', 'c', 'd'].map((name) => ({name: `${name}.png`})));
  const names = (url) => pool.taken(at(url)).map(({name}) => name[0]).join('');
  assert.equal(pool.pick({}, at('c.png')), false);
  assert.equal(names('c.png'), 'c');
  assert.equal(names('a.png'), 'a', 'one that is not picked goes alone');
  assert.equal(pool.pick({ctrlKey: true}, at('a.png')), true);
  assert.equal(names('a.png'), 'ca');
  pool.pick({metaKey: true}, at('c.png'));
  assert.equal(names('a.png'), 'a');
  pool.pick({}, at('d.png')); pool.pick({shiftKey: true}, at('b.png'));
  assert.equal(names('d.png'), 'dbc', 'a row is taken from the oldest on');
});

test('what is on the timeline is shown as used and is not taken away', async () => {
  const clip = (source, id) => ({id, track: 't', start: 0, length: S, from: 0, source}), whole = [clip({kind: 'video', url: at('back.mp4'), forward: {source: {kind: 'video', url: at('a.mp4'), name: 'a'}}}, '1'),
    clip({kind: 'compound', id: 'k', tracks: [{id: 'u', kind: 'picture'}], clips: [clip({kind: 'image', url: at('in.png'), name: 'in'}, '3')]}, '2')];
  const {it, pool, put} = await editor(whole);
  pool.kept = [{kind: 'image', url: at('idle.png'), name: 'idle'}];
  assert.deepEqual([...pool.all().values()].map(({name}) => name), ['idle', 'a', 'in']);
  assert.ok(pool.used().has(at('a.mp4')) && pool.used().has(at('in.png')) && !pool.used().has(at('idle.png')));
  await pool.remove([at('idle.png'), at('in.png')]);
  assert.deepEqual([...pool.all().keys()], [at('a.mp4'), at('in.png')]);
  assert.deepEqual(put, [{remove: at('idle.png')}]);
  it.whole = {tracks: [], clips: []};
  assert.ok(pool.empty);
});
