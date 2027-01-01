// The words of a new song: read while they are written, offered as tags, and sent by the simple form.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../web', name), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, '');
const words = read('spin-words.js') + read('spin-mix.js');

function context() {
  const nodes = new Map();
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: '', textContent: '', dataset: {}, classList: { add(name) { this[name] = true; }, remove(name) { delete this[name]; } }, reportValidity() { this.reported = true; } });
    return nodes.get(id);
  };
  const ctx = vm.createContext({ t: (key) => key, language: 'en', serverText: (text) => text, document: { getElementById: $ }, setTimeout: (done) => done() });
  // Spin's lists are spread over two files that share helpers by name.
  vm.runInContext(`{${words}\nObject.assign(globalThis, {GENRES, INSTRUMENTS, VIBES, SUBJECTS, shuffled});}`, ctx);
  vm.runInContext(`{${read('steady.js')}\n${read('song-words.js').replace(/^const \$ = .*$/m, 'const $ = (id) => document.getElementById(id);')}\nObject.assign(globalThis, {written, suggest, tagged, SongWords});}`, ctx);
  return Object.assign(ctx, { $ });
}
const ctx = context();
const written = (text) => ({ ...ctx.written(text) });

test('the description and the lyrics are told apart', () => {
  assert.deepEqual(written('Warm folk, 90 BPM.\n---\n[Verse]\nA\n\n\n\n[Chorus]\nB\n'), { caption: 'Warm folk, 90 BPM.', lyrics: '[Verse]\nA\n\n[Chorus]\nB', complete: true });
  assert.deepEqual(written('**Description:** Soft\npiano\n\n---\n\nLyrics:\n[Verse]\nA'), { caption: 'Soft piano', lyrics: '[Verse]\nA', complete: true });
  assert.deepEqual(written('Techno.\n---\n'), { caption: 'Techno.', lyrics: '', complete: true });
});

test('what is not finished yet reads as far as it goes', () => {
  assert.deepEqual(written('Warm fo'), { caption: 'Warm fo', lyrics: '', complete: false });
  assert.equal(written('Warm folk.\n--').caption, 'Warm folk.');
});

test('tags go with the genre that is written and never repeat what is there', () => {
  const name = (kind, key) => key;
  let seed = 1;
  const roll = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let round = 0; round < 40; round++) {
    const text = 'citypop, female, bass', tags = [...ctx.suggest(text, name, roll)];
    assert.equal(tags.length, 7);
    assert.equal(new Set(tags).size, 7);
    for (const tag of tags) assert.ok(!text.includes(tag), tag);
    const [low, high] = ctx.GENRES.citypop.bpm, tempo = Number(/^(\d+) BPM$/.exec(tags[0])[1]);
    assert.ok(tempo >= low && tempo <= high);
    assert.ok(!tags.some((tag) => ['male', 'duet'].includes(tag) || tag in ctx.GENRES));
  }
  assert.ok(![...ctx.suggest('citypop, 104 BPM', name, roll)].some((tag) => / BPM$/.test(tag)));
  assert.ok([...ctx.suggest('', name, roll)].filter((tag) => tag in ctx.GENRES).length >= 3);
});

test('a tag is added the way the language separates words', () => {
  assert.equal(ctx.tagged('', '钢琴', 'zh'), '钢琴');
  assert.equal(ctx.tagged('民谣 ', '钢琴', 'zh'), '民谣，钢琴');
  assert.equal(ctx.tagged('民谣，', '钢琴', 'zh'), '民谣，钢琴');
  assert.equal(ctx.tagged('Folk.', 'Piano', 'en'), 'Folk. Piano');
  assert.equal(ctx.tagged('フォーク', 'ピアノ', 'ja'), 'フォーク、ピアノ');
});

function writer({ chosen = { name: 'Small', edits: true }, sings = true, quiet = false, answers = [] } = {}) {
  const page = context(), asked = [], fields = { caption: { value: '' }, lyrics: { value: '' } };
  page.$('form').dataset.mode = 'simple';
  page.$('form').elements = { ...fields, plan_caption: { value: '' } };
  page.$('idea-instrumental').checked = quiet;
  const self = Object.assign(Object.create(page.SongWords.prototype), {
    tempo: () => 0,
    sings, before: {}, helper: { models: { chosen }, refresh: async () => {} }, show() {}, tags() {},
    ask: async (path, data) => { if (data) asked.push(data); return answers.shift() || { state: '' }; },
  });
  return { page, self, asked, fields };
}
const said = (text) => ({ state: '', draft: '', messages: [{ role: 'user', text: 'idea' }, { role: 'assistant', text }] });

test('one idea becomes a song, and the advanced form shows it unless it holds words of its own', async () => {
  const { page, self, asked, fields } = writer({ answers: [{ state: 'thinking', revision: 1 }, { state: 'writing', revision: 2, draft: 'Folk.\n---\n[Ver' }, said('Folk.\n---\n[Verse]\nSnow'), said('Rock.\n---\n[Verse]\nFire'), said('Jazz.\n---\n[Verse]\nRain')] });
  page.$('idea').value = ' snow ';
  assert.deepEqual({ ...await self.song() }, { caption: 'Folk.', lyrics: '[Verse]\nSnow' });
  assert.deepEqual(asked.map(({ place, text, want }) => [place, text, want]), [['write', 'snow', undefined]]);
  await self.song();
  assert.deepEqual([fields.caption.value, fields.lyrics.value], ['Rock.', '[Verse]\nFire']);
  fields.lyrics.value = 'My own';
  await self.song();
  assert.deepEqual([fields.caption.value, fields.lyrics.value], ['Rock.', 'My own']);
});

test('writing says when it waits for the music models', async () => {
  const { page, self } = writer({ answers: [{ state: 'waiting', revision: 1 }, { state: 'writing', revision: 2 }, said('Folk.')] });
  const told = [], note = page.$('caption-note');
  Object.defineProperty(note, 'textContent', { set: (text) => { if (told.at(-1) !== text) told.push(text); }, get: () => told.at(-1) });
  assert.equal(await self.write('caption', { text: 'snow' }), 'Folk.');
  assert.deepEqual(told, ['words.writing', 'helper.waiting', 'words.writing', '']);
});

test('an instrumental needs no model, and a cover keeps the words of its song', async () => {
  const quiet = writer({ chosen: null, quiet: true });
  quiet.page.$('idea').value = 'rain on a roof';
  assert.deepEqual({ ...await quiet.self.song() }, { caption: 'rain on a roof', lyrics: '[Instrumental]' });
  assert.equal(quiet.asked.length, 0);
  assert.equal(quiet.self.blocked, false);
  const none = writer({ chosen: null });
  none.page.$('idea').value = 'rain';
  assert.equal(none.self.blocked, true);
  assert.equal(await none.self.song(), null);
  const cover = writer({ answers: [said('Slow jazz.')] });
  cover.page.$('idea').value = 'as jazz';
  assert.deepEqual({ ...await cover.self.song('[Verse]\nOld') }, { caption: 'Slow jazz.', lyrics: '[Verse]\nOld' });
  assert.deepEqual([cover.asked[0].want, cover.asked[0].lyrics], ['description', '[Verse]\nOld']);
});

test('nothing is made of a failed, an empty or a stopped answer', async () => {
  const failed = writer({ answers: [{ state: '', error: 'Too long' }] });
  failed.page.$('idea').value = 'x';
  assert.equal(await failed.self.song(), null);
  assert.equal(failed.page.$('idea-note').textContent, 'Too long');
  const empty = writer({ answers: [said('Only a description.')] });
  empty.page.$('idea').value = 'x';
  assert.equal(await empty.self.song(), null);
  assert.equal(empty.page.$('idea-note').textContent, 'words.none');
  const blank = writer();
  assert.equal(await blank.self.song(), null);
  assert.equal(blank.page.$('idea').reported, true);
  // Stopped while it was writing the lyrics: what stood there comes back.
  const { self, fields } = writer({ answers: [{ state: 'writing', revision: 1, draft: '[Verse]\nHalf' }, said('[Verse]\nHalf')] });
  fields.lyrics.value = '[Verse]\nMine';
  const ask = self.ask;
  self.ask = async (path, data) => { if (!data) self.stopped = true; return ask(path, data); };
  await self.fill('lyrics', { text: 'shorter' }, (text) => text);
  assert.equal(fields.lyrics.value, '[Verse]\nMine');
});

test('lyrics are changed only by a model that can', async () => {
  const able = writer({ answers: [said('[Verse]\nNew')] });
  able.fields.lyrics.value = '[Verse]\nOld';
  await able.self.lyric('shorter');
  assert.equal(able.asked[0].lyrics, '[Verse]\nOld');
  assert.equal(able.fields.lyrics.value, '[Verse]\nNew');
  const anew = writer({ chosen: { name: 'ACE-Step 1.5', edits: false }, answers: [said('[Verse]\nNew')] });
  Object.assign(anew.fields.caption, { value: 'folk about snow' });
  anew.fields.lyrics.value = '[Verse]\nOld';
  await anew.self.lyric('');
  assert.deepEqual([anew.asked[0].text, anew.asked[0].lyrics], ['folk about snow', undefined]);
});

test('a speech model that was loaded before the page has no help for songs', () => {
  const app = read('app.js'), told = [];
  const slice = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
  const page = vm.createContext({
    SongWords: class { model(facts) { told.push({ ...facts }); } }, setupPrompts() {}, localAi: {}, api() {}, songWords: null,
    lastInfo: { model: 'audiocpp', audio_kind: 'tts', readiness: 'ready' },
  });
  vm.runInContext(slice('function wordsFor(', 'function showModelReadiness(') + slice('songWords=new SongWords(', 'const providers='), page);
  assert.deepEqual(told, [{ music: false, sings: false, name: 'audiocpp', loaded: true }]);
});

test('models are looked for again when the song model changes or has loaded', () => {
  const { self } = writer();
  let asked = 0;
  self.helper.refresh = async () => { asked++; };
  const facts = { music: true, sings: true, name: 'ace-step-1.5', loaded: false };
  self.model(facts);
  assert.equal(asked, 0);
  self.model(facts);
  assert.equal(asked, 0);
  // ACE-Step 1.5 writes only once it is loaded.
  self.model({ ...facts, loaded: true });
  assert.equal(asked, 1);
  self.model({ ...facts, loaded: true, name: 'flash' });
  assert.equal(asked, 2);
});

test('a song from the simple form is made of what was chosen when it was asked for', async () => {
  const app = read('app.js'), slice = (start, end) => app.slice(app.indexOf(start), app.indexOf(end, app.indexOf(start)));
  const order = [], sent = [];
  let submit, clips = { voice: 'a' }, idea = 'snow';
  const nodes = new Map(), $ = (id) => { if (!nodes.has(id)) nodes.set(id, { value: 'none' }); return nodes.get(id); };
  Object.assign($('form'), { addEventListener(kind, run) { submit = run; }, elements: { streaming: { checked: true }, caption: { value: 'my own' }, plan_caption: { value: 'a plan' }, duration: { value: '99' }, bpm: { value: '' }, batch: { reportValidity: () => true } }, reportValidity: () => true });
  $('reference-speed').value = '100'; $('reference-exact').checked = true;
  let tempo = 0;
  const page = vm.createContext({
    $, console, modelReady: true, needsKey: false, reference: null, lastInfo: { model: 'flash' }, player: { initialize: async () => {} },
    flashModel: () => true, onlineModel: () => false, scoreTempo: () => 100, coverTempo: () => tempo, coverPace: (bpm, own) => bpm / own, store() {},
    clipOptions: async () => { order.push('clips'); return clips; },
    startSong: (options, preview, simple) => sent.push([{ ...options }, preview, simple]),
    songWords: { simple: true, quiet: false, idea: () => idea, async song(words) { order.push(['words', words]); page.songWords.simple = false; page.reference = { direct: true, id: 'other' }; return { caption: 'Folk.', lyrics: 'L' }; } },
  });
  vm.runInContext(slice('$("form").addEventListener("submit"', '// Use the same inputs for preview'), page);
  const press = async () => { order.length = sent.length = 0; page.songWords.simple = true; await submit({ preventDefault() {} }); };
  await press();
  assert.deepEqual(order, ['clips', ['words', undefined]]);
  assert.deepEqual(sent, [[{ voice: 'a', caption: 'Folk.', lyrics: 'L' }, false, true]]);
  // The length and the plan of the advanced form have no say in it.
  page.reference = { abc: 'X:1', seconds: 60, lyrics: 'Old' };
  await press();
  assert.deepEqual(order[1], ['words', 'Old']);
  assert.deepEqual([sent[0][0].duration, sent[0][0].plan_caption, sent[0][2]], [60, 'Folk.', true]);
  assert.ok(!('score_bpm' in sent[0][0] || 'score_instrumental' in sent[0][0]));
  // Another tempo and an instrument in place of the singer. The length goes with the old tempo.
  tempo = 125; page.songWords.quiet = true;
  page.reference = { abc: 'X:1', seconds: 60 };
  await press();
  assert.deepEqual([sent[0][0].duration, sent[0][0].score_bpm, sent[0][0].score_instrumental], [60, 125, true]);
  page.reference = { abc: 'X:1', seconds: 60 }; page.songWords.simple = false; $('reference-quiet').checked = false;
  page.shownField = (name) => $('form').elements[name].value;
  order.length = sent.length = 0;
  await submit({ preventDefault() {} });
  assert.deepEqual([sent[0][0].duration, sent[0][0].score_bpm, sent[0][0].score_instrumental], [99 * 1.25, 125, undefined]);
  // Nothing is written for a clip that is refused, or without an idea.
  clips = null;
  await press();
  assert.deepEqual([order, sent], [['clips'], []]);
  idea = '';
  await press();
  assert.deepEqual(order, []);
});

test('a reused song that is covered now does not bring its singer', () => {
  const app = read('app.js'), at = app.indexOf('function chooseClips('), notes = [];
  const sourceClips = { voice: null, style: null };
  const page = vm.createContext({ sourceClips, reference: null, clearClipWords() {}, showSources() {}, t: (key) => key, sourceNote: (text) => notes.push(text), sourceUsable: () => !page.reference, $: () => ({}) });
  vm.runInContext(app.slice(at, app.indexOf('\n}\n', at) + 3), page);
  page.chooseClips({ voice: 'a', style: 'b' }, 'Song');
  assert.ok(sourceClips.voice && sourceClips.style);
  page.reference = {};
  page.chooseClips({ voice: 'a', style: 'b' }, 'Song');
  assert.equal(sourceClips.voice, null);
  assert.ok(sourceClips.style);
  assert.equal(notes.at(-1), 'clips.no_singer');
});
