// The choice of a video model: what is offered first, and when clips can be made.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'src/web/video-models.js'), 'utf8')
  .replace(/from "\/i18n\.js"/, 'from "data:text/javascript,export const t=(k)=>k,serverText=(x)=>x;"');
const module_ = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const video = { seconds: 5 };
const overview = (change = {}) => ({
  supported: true, engine: true, video_model: 'fast',
  models: [{ id: 'picture', installed: true }, { id: 'big', video, installed: false }, { id: 'fast', video, installed: false, recommended: true },
    { id: 'cloud', video, online: true, installed: false }], ...change,
});

test('models of this computer and of services stand apart, the recommended one first', async () => {
  const { grouped, first } = await module_;
  const ids = (state) => grouped(state).map(({ id, models }) => [id, models.map((model) => model.id)]);
  assert.deepEqual(ids(overview()), [['here', ['fast', 'big']], ['online', ['cloud']]]);
  assert.equal(first(overview()), 'fast');
  // Where clips would take too long, no download is suggested first.
  assert.deepEqual(ids(overview({ slow_video: true })).map(([id]) => id), ['online', 'here']);
  assert.equal(first(overview({ slow_video: true })), 'cloud');
  // The one in use is shown wherever it runs; on a slow computer, once it was chosen.
  const used = overview({ slow_video: true });
  used.models[2].installed = true;
  assert.equal(first(used), 'cloud');
  used.video_chosen = true;
  assert.equal(first(used), 'fast');
});

test('a model of a service needs its key and nothing of this computer', async () => {
  const { usable } = await module_;
  const bare = { supported: false, engine: false };
  assert.equal(usable(bare, { online: true, installed: true }), true);
  assert.equal(usable(bare, { online: true, installed: false }), false);
  assert.equal(usable(bare, { installed: true }), false);
  assert.equal(usable({ supported: true, engine: true }, { installed: true }), true);
  assert.equal(usable(bare, undefined), false);
});

test('an online model without a key leads to Settings, and its lengths can be chosen', async () => {
  const { VideoModels } = await module_;
  const maker = Object.create(VideoModels.prototype);
  maker.overview = overview();
  maker.id = 'cloud';
  assert.deepEqual([maker.needsKey, maker.ready], [true, false]);
  maker.overview.models[3].installed = true;
  assert.deepEqual([maker.needsKey, maker.ready], [false, true]);
  maker.id = 'big';
  assert.equal(maker.needsKey, false, 'a model of this computer is downloaded instead');
  assert.deepEqual([maker.lengths, maker.length], [[5], 5]);
  maker.overview.models[1].video = { seconds: 6, lengths: [4, 6, 8] };
  maker.length = 8;
  assert.equal(maker.length, 8);
  maker.length = 5;
  assert.equal(maker.length, 6, 'a length it does not have falls back to its usual one');
});
