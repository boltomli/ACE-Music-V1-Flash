// The lyrics of a song in time with its sound: which line is lit, where a click goes, and what the
// buttons offer while a model listens.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../web', name), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const TEXT = '[Verse]\nHello there\n\n[Chorus] Again\nNobody sang this';
const LINES = [{ row: 1, text: 'Hello there', start: 0.5, end: 2 }, { row: 3, text: 'Again', start: 65, end: 67 }];
const turn = () => new Promise((done) => setImmediate(done));

function page({ replies = [], setup = null, tools = { asr: { 'qwen3-asr': { available: true } } } } = {}) {
  const nodes = new Map(), calls = [], errors = [], seeks = [], waits = [];
  const element = () => {
    const attributes = new Map();
    return {
      children: [], scrolls: 0, top: 10,
      replaceChildren(...list) { this.children = list; },
      setAttribute(name, value) { attributes.set(name, value); }, removeAttribute(name) { attributes.delete(name); }, get lit() { return attributes.has('aria-current'); },
      contains(other) { return other === this; }, getBoundingClientRect() { return { top: this.top, bottom: this.top + 20 }; }, scrollIntoView() { this.scrolls += 1; },
    };
  };
  const $ = (id) => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  const document = { getElementById: $, activeElement: null, createTextNode: (text) => ({ textContent: text }), createElement: element };
  const selection = { isCollapsed: true };
  const ctx = vm.createContext({ document, innerHeight: 800, getSelection: () => selection, setTimeout: (done) => waits.push(done), t: (key) => key, serverText: (text) => `said: ${text}` });
  vm.runInContext(`{${read('steady.js')}\n${read('studio.js')}\n${read('timed-lyrics.js').replace(/^const \$ = .*$/m, 'const $ = (id) => document.getElementById(id);')}\nObject.assign(globalThis, {TimedLyrics, pieces});}`, ctx);
  const api = async (url, body) => {
    calls.push(body === undefined ? url : [url, { ...body }]);
    if (url.endsWith('/stems')) return { json: async () => ({ tools, engine: true }) };
    if (url.endsWith('.lrc')) return { text: async () => '[00:00.50]Hello there' };
    const reply = replies.length > 1 ? replies.shift() : replies[0];
    if (reply instanceof Error) throw reply;
    return { json: async () => reply };
  };
  const saved = [], view = new ctx.TimedLyrics({ api, setup, seek: (at) => seeks.push(at), save: (...file) => saved.push(file), fail: (error) => errors.push(error.message) });
  return { $, ctx, view, calls, errors, seeks, saved, document, selection, tick: async () => { await turn(); waits.splice(0).forEach((done) => done()); await turn(); }, text: () => $('song-lyrics').children.map(({ textContent }) => textContent).join('') };
}
const known = { lines: LINES, sung: 3, track: 'mix', source: 'mix', job: null }, none = { ...known, lines: [], track: null };
const song = { id: 'a', status: 'complete' };

test('every part of the page that the module uses is there once', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../../web/index.html'), 'utf8'), module = read('timed-lyrics.js');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
  for (const [, id] of module.matchAll(/\$\("([^"]+)"\)/g)) assert.equal(ids.filter((other) => other === id).length, 1, id);
  assert.deepEqual(ids.filter((id, at) => ids.indexOf(id) !== at), []);
});

test('the lyrics stay the same text, and lines with a time are pieces of their own', () => {
  const { ctx } = page(), parts = [...ctx.pieces(TEXT, LINES)];
  assert.equal(parts.map((part) => part.text ?? part).join(''), TEXT);
  assert.deepEqual(parts.filter((part) => part.line).map(({ text, line }) => [text, line.start]), [['Hello there', 0.5], ['[Chorus] Again', 65]]);
  // Words that were changed since are not taken for the old ones.
  assert.deepEqual([...ctx.pieces('[Verse]\nOther words', LINES)], ['[Verse]\nOther words']);
  assert.deepEqual([...ctx.pieces('', LINES)], []);
});

test('the line that is sung is lit, and the page follows somebody who reads', async () => {
  const { $, view, text } = page({ replies: [known] });
  view.show(song, TEXT);
  await turn();
  assert.equal(text(), TEXT);
  const [first, second] = $('song-lyrics').children.filter(({ className }) => className === 'sung');
  view.follow(0.1, true);
  assert.deepEqual([first.lit, second.lit], [false, false]);
  view.follow(1, true);
  assert.deepEqual([first.lit, second.lit, first.scrolls], [true, false, 0]);
  view.follow(66, true);
  assert.deepEqual([first.lit, second.lit, second.scrolls], [false, true, 1]);
  second.top = 2000;
  view.follow(1, true);
  assert.deepEqual([first.lit, first.scrolls], [true, 0], 'the lyrics are out of sight: the page stays');
  assert.deepEqual([$('lyrics-sync').hidden, $('lyrics-save').hidden, $('lyrics-stop').hidden], [true, false, true]);
});

test('the words of the moment are told without tags, and nothing in a pause', async () => {
  const { view } = page({ replies: [known] });
  assert.equal(view.words(1), '');
  view.show(song, TEXT);
  assert.equal(view.words(1), '');
  await turn();
  assert.deepEqual([0.1, 1, 2.1, 30, 66, 67.1].map((at) => view.words(at)), ['', 'Hello there', '', '', 'Again', '']);
  view.show({ id: 'b', status: 'complete' }, TEXT);
  assert.equal(view.words(1), '', 'not those of the song before');

  // A breath between two lines is no pause.
  const near = page({ replies: [{ ...known, lines: [LINES[0], { ...LINES[1], start: 5 }] }] });
  near.view.show(song, TEXT);
  await turn();
  assert.equal(near.view.words(4), 'Hello there');
});

test('a click on a line goes there, but marking or editing words does not', async () => {
  const { $, view, seeks, selection } = page({ replies: [known] });
  view.show(song, TEXT);
  await turn();
  const box = $('song-lyrics'), [, line] = box.children.filter(({ className }) => className === 'sung');
  box.onclick({ target: line });
  box.onclick({ target: box });
  selection.isCollapsed = false;
  box.onclick({ target: line });
  selection.isCollapsed = true;
  box.isContentEditable = true;
  box.onclick({ target: line });
  assert.deepEqual(seeks, [65]);
});

test('a song is listened to when somebody asks, with its progress', async () => {
  const at = (status, fraction) => ({ ...none, job: { status, progress: { fraction } } });
  const { $, view, calls, tick, errors } = page({ replies: [none, at('running'), at('running', 0.4), { ...known, job: { status: 'complete' } }] });
  view.show(song, TEXT);
  await turn();
  assert.deepEqual([$('lyrics-sync').hidden, $('lyrics-sync').textContent, $('lyrics-save').hidden], [false, 'lyrics.sync', true]);
  $('lyrics-sync').onclick();
  await turn();
  await turn();
  assert.deepEqual(calls.slice(1, 3), ['/api/sessions/a/stems', ['/api/sessions/a/timed-lyrics', {}]]);
  assert.deepEqual([$('lyrics-sync').textContent, $('lyrics-sync').disabled, $('lyrics-stop').hidden], ['lyrics.syncing 40%', true, false]);
  $('lyrics-stop').onclick();
  assert.deepEqual(calls.at(-1), ['/api/sessions/a/stems/cancel', {}]);
  await tick();
  assert.deepEqual([$('lyrics-sync').hidden, $('lyrics-save').hidden, $('lyrics-stop').hidden], [true, false, true]);
  assert.deepEqual(errors, []);
});

test('a missing model, a failure and words that were not heard are said', async () => {
  const missing = page({ replies: [none], tools: { asr: {} }, setup() {} });
  missing.view.show(song, TEXT);
  await turn();
  missing.$('lyrics-sync').onclick();
  await turn();
  assert.deepEqual([missing.$('timed-lyrics-note').hidden, missing.$('timed-lyrics-said').textContent, missing.$('lyrics-setup').hidden], [false, 'studio.no_asr', false]);
  assert.equal(missing.calls.length, 2, 'nothing was started');

  const failed = page({ replies: [none, none, { ...none, job: { status: 'failed', error: 'No room' } }] });
  failed.view.show(song, TEXT);
  await turn();
  failed.$('lyrics-sync').onclick();
  await turn();
  await turn();
  assert.deepEqual(failed.errors, ['said: No room']);

  const unheard = page({ replies: [none, none, { ...none, track: 'mix', job: { status: 'complete' } }] });
  unheard.view.show(song, TEXT);
  await turn();
  unheard.$('lyrics-sync').onclick();
  await turn();
  await turn();
  assert.equal(unheard.$('timed-lyrics-said').textContent, 'lyrics.unheard');
});

test('songs without lyrics or sound are not asked about, and an answer that comes late is dropped', async () => {
  const { $, view, calls, text } = page({ replies: [known] });
  view.show(null, '');
  view.show({ id: 'b', status: 'running' }, TEXT);
  view.show({ id: 'c', status: 'complete' }, '', 'No lyrics');
  assert.deepEqual([calls.length, text(), $('lyrics-sync').hidden], [0, 'No lyrics', true]);
  view.show(song, TEXT);
  view.show({ id: 'd', status: 'complete' }, 'Other');
  await turn();
  assert.equal(text(), 'Other');
  assert.equal(calls.length, 2);

  const written = page({ replies: [{ ...none, source: null }] });
  written.view.show(song, TEXT);
  await turn();
  assert.equal(written.$('lyrics-sync').hidden, true, 'a score alone has no singing');
});

test('the file is saved with the words of the service, and words being written are left alone', async () => {
  const { $, view, saved, document, text } = page({ replies: [known] });
  view.show(song, TEXT);
  await turn();
  await $('lyrics-save').onclick();
  await turn();
  assert.deepEqual(saved.map(([words, { id }]) => [words, id]), [['[00:00.50]Hello there', 'a']]);
  document.activeElement = $('song-lyrics');
  view.show(song, 'Written since');
  assert.equal(text(), TEXT);
});
