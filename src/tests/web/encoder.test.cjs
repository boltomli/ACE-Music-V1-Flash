// The audio encoder is offered where an uploaded song was to be edited, and the edit goes on
// once it is there. A missing API key leads to where it is entered, from every page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../web', name), 'utf8');

function card(answers) {
  const boxes = {}, asked = [];
  const $ = (id) => (boxes[id] ??= { hidden: id === 'encoder-setup' });
  const context = vm.createContext({
    document: { getElementById: $ }, setTimeout: (next) => setImmediate(next),
    size: (bytes) => `${bytes} B`, serverText: (text) => text,
    t: (key, values) => `${key}${values ? JSON.stringify(values) : ''}`,
  });
  const source = read('encoder.js').replace(/^import .*$/gm, '').replace(/^export /gm, '');
  vm.runInContext(`${source}\nthis.make = (ask) => new EncoderSetup({ask}); this.missing = missing;`, context);
  const setup = context.make(async (route, body) => {
    asked.push(body ? JSON.parse(JSON.stringify(body)) : 'state');
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return answer;
  });
  return { $, asked, setup, missing: context.missing };
}
const running = (done) => ({ installed: false, download: 900, install: { status: 'running', bytes: 900, bytes_done: done } });
const idle = { installed: false, download: 900, install: null };

test('the edit goes on after the download, once', async () => {
  const { $, asked, setup } = card([idle, running(0), running(450), { installed: true, download: 0, install: { status: 'complete' } }]);
  let edits = 0;
  const shown = [];
  Object.defineProperty($('encoder-progress'), 'value', { set: (value) => shown.push(value) });
  await setup.offer(() => edits++);
  assert.equal($('encoder-setup').hidden, false);
  assert.match($('encoder-install').textContent, /900 B/);
  assert.deepEqual([$('encoder-install').hidden, $('encoder-stop').hidden, edits], [false, true, 0]);
  await $('encoder-install').onclick();
  assert.deepEqual(asked, ['state', { install: true }, 'state', 'state']);
  assert.deepEqual(shown.slice(1, 3), [0, 0.5]);
  assert.deepEqual([edits, $('encoder-setup').hidden], [1, true]);
});

test('a failed or stopped download can be started again and edits nothing', async () => {
  const failed = { ...idle, install: { status: 'failed', error: 'no space left' } };
  const { $, setup } = card([idle, failed, new Error('gone'), { ...idle, install: { status: 'cancelled' } }]);
  await setup.offer(() => assert.fail('nothing to edit with'));
  await $('encoder-install').onclick();
  assert.equal($('encoder-note').textContent, 'no space left');
  await $('encoder-install').onclick();
  assert.equal($('encoder-note').textContent, 'gone');
  assert.match($('encoder-install').textContent, /900 B/, 'the size stays known');
  assert.equal($('encoder-install').disabled, false);
  await $('encoder-stop').onclick();
  assert.deepEqual([$('encoder-note').textContent, $('encoder-install').hidden], ['', false]);
});

test('another song leaves the card behind, whatever arrives later', async () => {
  const { $, setup } = card([running(1), running(2), { installed: true, download: 0, install: null }]);
  const offered = setup.offer(() => assert.fail('the other song was edited'));
  setup.leave();
  await offered;
  assert.equal($('encoder-setup').hidden, true);
});

test('only the missing encoder is taken for one', () => {
  const { missing } = card([]);
  const engine = fs.readFileSync(path.resolve(__dirname, '../../../acemusic/engine.py'), 'utf8');
  const said = engine.match(/f"(Install the audio encoder first[^"]*)"/)[1];
  assert.ok(missing(said));
  assert.ok(!missing('The audio encoder requires Flash'));
});

test('a missing API key is entered, not reported', () => {
  const app = read('app.js');
  const source = app.slice(app.indexOf('function problem('), app.indexOf('// Browsers offer the AudioWorklet'));
  const said = [];
  const context = vm.createContext({ serverText: (text) => `[${text}]`, enterSongKey: () => said.push('key'), showProblem: (text) => said.push(text) });
  vm.runInContext(`let needsKey = false;\n${source}`, context);
  context.problem('[Enter an ACE Music API key first]');
  context.problem('[CUDA out of memory]');
  assert.deepEqual(said, ['key', '[CUDA out of memory]']);
  for (const file of ['acemusic/backend/acemusic_api.py', 'src/crates/acemusic/src/daemon/switch.rs']) {
    assert.ok(fs.readFileSync(path.resolve(__dirname, '../../..', file), 'utf8').includes('"Enter an ACE Music API key first"'), file);
  }
  // Covers and retries start songs too, so the check stands in the one place they share.
  const start = app.slice(app.indexOf('async function startSong('));
  assert.ok(start.indexOf('needsKey') < start.indexOf('"/api/sessions"'));
  // Spin says its problems through the same door.
  assert.match(app.slice(app.indexOf('spin=new Spin({')).slice(0, 200), /\n {2}problem,\n/);
});

test('with a model on this computer the missing key is not the only way on', async () => {
  const app = read('app.js');
  const slice = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  const source = slice('const madeHere=', 'async function chooseModel') + slice('async function showStart(', '$("generation-model").onclick');
  async function start(info, found) {
    const boxes = {}, $ = (id) => (boxes[id] ??= { dataset: {}, close() {} });
    const context = vm.createContext({ $, found, lastInfo: info, DESKTOP_CLIENT: true, t: (key) => key, chooseModel: () => 'local',
      onlineModel: (one) => one?.model === 'acemusic-api', openProviders: async () => 'closed',
      api: async () => ({ json: async () => found }),
      installedChoices: (all) => [...all.local, { model: 'acemusic-api' }] });
    vm.runInContext(`let needsKey = false, localSongs = false, startState = "";\n${source}\nthis.key = enterSongKey; this.show = showStart; this.needs = () => needsKey;`, context);
    await context.show();
    return { $, context };
  }
  const audiocpp = { models: { 'flash-q4': 'music', kokoro: 'tts' } };
  const online = { model: 'acemusic-api', readiness: 'ready' };
  for (const [local, offered] of [[[{ model: 'flash' }], true], [[{ model: 'audiocpp', audiocpp: 'flash-q4' }], true], [[{ model: 'audiocpp', audiocpp: 'kokoro' }], false], [[], false]]) {
    const { $, context } = await start(online, { api: { key: false }, local, audiocpp });
    assert.equal($('start-guide').hidden, false);
    assert.equal($('start-local').hidden, !offered);
    assert.equal($('start-add').hidden, offered, 'without one, a model can be downloaded');
    await context.key();
    assert.equal($('providers-local').hidden, !offered);
  }
  // A model on this computer asks for no key, with or without one saved.
  for (const key of [false, true]) {
    const { $, context } = await start({ model: 'flash', readiness: 'ready' }, { api: { key }, local: [{ model: 'flash' }], audiocpp });
    assert.equal(context.needs(), false);
    assert.equal($('start-guide').hidden, true);
  }
});
