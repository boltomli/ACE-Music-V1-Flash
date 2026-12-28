// What the cover window shows in each state, without a browser or a picture model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'src/web/pictures.js'), 'utf8')
  .replace(/from "\/i18n\.js"/, 'from "data:text/javascript,export const t=(k)=>k,serverText=(x)=>x,language=%27en%27;"')
  .replace(/from "\/video-models\.js"/, 'from "data:text/javascript,export class VideoModels{}"')
  .replace(/from "\/clip-frames\.js"/, 'from "data:text/javascript,export class ClipFrames{}"')
  .replace(/from "\/style-guide\.js"/, 'from "data:text/javascript,export const looksOnly=()=>false,styleGuide=()=>({});"');
const module_ = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('the window offers the next step that is possible', async () => {
  const { stage } = await module_;
  const overview = { supported: true, engine: true, models: [{ installed: true }], install: null };
  const idle = { status: 'idle' };
  assert.equal(stage(overview, idle), 'ready');
  assert.equal(stage({ ...overview, models: [{ installed: true, video: {} }] }, idle), 'install', 'a video model draws no covers');
  assert.equal(stage(overview, { status: 'waiting' }), 'drawing');
  assert.equal(stage({ ...overview, engine: false }, idle), 'install');
  assert.equal(stage({ ...overview, models: [{ installed: false }] }, idle), 'install');
  assert.equal(stage({ ...overview, install: { status: 'running' } }, idle), 'installing');
  assert.equal(stage({ ...overview, install: { status: 'failed' } }, idle), 'ready');
  // A new engine version arrives beside the one in use, which goes on drawing.
  assert.equal(stage({ ...overview, install: { status: 'running', version: 'master-2' } }, idle), 'ready');
  assert.equal(stage({ ...overview, supported: false }, idle), 'unsupported');
  // A clip can come from a service, on a computer that cannot draw at all.
  const bare = { ...overview, supported: false, engine: false };
  assert.equal(stage(bare, idle, { ready: true }), 'ready');
  assert.equal(stage(bare, idle, { ready: false }), 'models');
  assert.equal(stage(bare, { status: 'drawing' }, { ready: true }), 'drawing');
});

test('weights without their engine are not downloaded again', async () => {
  const { waiting } = await module_;
  const models = [{ id: 'a', installed: true }, { id: 'b' }, { id: 'mine', installed: true, own: true }];
  assert.equal(waiting({ engine: false, model: 'a', models }).id, 'a');
  for (const state of [{ engine: true, model: 'a' }, { engine: false, model: 'b' }, { engine: false, model: 'mine' }]) assert.equal(waiting({ ...state, models }), undefined);
});

test('sizes read as the hub writes them', async () => {
  const { size } = await module_;
  assert.equal(size(5293871164), '5.3 GB');
  assert.equal(size(48797770), '49 MB');
});

const catalog = JSON.parse(read('src/crates/acemusic/assets/pictures.json'));

test('every image model can be found by its words, its use and its license', async () => {
  const { offered } = await module_;
  const models = Object.entries(catalog.models).map(([id, model]) => {
    const { about, ...family } = catalog.families[model.family];
    return { id, ...model, ...family, description: about };
  });
  const names = (query) => offered(models, query).map(([model]) => model.family);
  assert.equal(names('').length, Object.keys(catalog.families).length, 'one row a family, whatever its sizes');
  assert.equal(names('')[0], 'flux2-klein', 'the recommended one is first');
  assert.ok(names('flux').length >= 8);
  assert.deepEqual(names('ANIME non-commercial'), ['anima', 'anima-turbo']);
  assert.deepEqual(names('nothing like this'), []);
});

test('an update check offers the newest engine and the recommended one, never one that is installed', async () => {
  const { newer } = await module_;
  const found = ['master-3', 'master-2', 'master-1'].map((version) => ({ version }));
  const offer = (installed) => newer(found, installed, 'master-1').map((item) => item.version);
  assert.deepEqual(offer([]), ['master-3', 'master-1']);
  assert.deepEqual(offer(['master-1']), ['master-3']);
  assert.deepEqual(offer(['master-1', 'master-3']), []);
  assert.deepEqual(offer(['external']), []);
  assert.deepEqual(newer(undefined, [], 'master-1'), []);
});

test('every ability and style of the service has its words, and a sample', () => {
  const texts = read('src/web/i18n.js'), setup = read('src/desktop/launcher/strings.js');
  for (const { tags } of Object.values(catalog.families)) {
    for (const tag of tags) assert.ok(setup.includes(`"models.cap.${tag}"`), tag);
  }
  const { styles } = JSON.parse(read('src/crates/acemusic/assets/picture-scenes.json'));
  for (const style of Object.keys(styles)) assert.ok(texts.includes(`"pictures.style.${style}"`), style);
  assert.ok(fs.statSync(path.join(root, 'src/web/pictures-styles.jpg')).size < 200_000);
});
