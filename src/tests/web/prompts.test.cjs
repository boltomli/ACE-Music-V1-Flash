// What the dice draws: the examples that belong to the form that is shown.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../../..');
const json = (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const files = { '/examples.json': json('acemusic/data/examples.json'), '/step-examples.json': json('src/web/step-examples.json'), '/wsb.json': [] };

/** The page with its real examples. `throws` presses the dice that often and gives what each one left. */
async function dice({ language = 'en', filters = {}, mine = [], ...form } = {}) {
  const nodes = new Map(), fields = { caption: { value: '' }, lyrics: { value: '' } };
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { value: '', dataset: {}, addEventListener() {}, close() {}, elements: fields });
    return nodes.get(id);
  };
  const taken = [];
  const page = { simple: false, sings: true, quiet: false, writes() { return this.sings && !this.quiet; },
    random() { taken.push({ made: true }); }, take(idea, quiet) { taken.push({ idea, quiet }); },
    filled() { taken.push({ caption: fields.caption.value, lyrics: fields.lyrics.value }); }, ...form };
  const ctx = vm.createContext({ document: { getElementById: $, querySelectorAll: () => [] }, uiLanguage: language, t: (key) => key, Intl,
    localStorage: { getItem: () => JSON.stringify(filters), setItem() {} },
    fetch: async (name) => ({ ok: true, json: async () => name === '/api/prompts' ? { prompts: mine } : structuredClone(files[name]) }) });
  vm.runInContext(fs.readFileSync(path.join(root, 'src/web/prompts.js'), 'utf8').replace(/^import .*$/gm, '').replace(/^export /gm, ''), ctx);
  ctx.setupPrompts(page);
  await new Promise((done) => setTimeout(done, 5));
  return { page, $, async throws(times = 200, id = 'random') { taken.length = 0; for (let n = 0; n < times; n++) await $(id).onclick(); return taken.slice(); } };
}
const ideas = files['/step-examples.json'].filter(({ lyrics }) => !lyrics);

test('there are ideas for the simple form and whole songs for the advanced one', () => {
  assert.equal(ideas.length, 200);
  assert.ok(files['/examples.json'].every(({ lyrics }) => lyrics.trim()));
});

test('the advanced form always gets lyrics with the description', async () => {
  const { throws } = await dice();
  const songs = await throws(600);
  assert.equal(songs.length, 600);
  for (const { caption, lyrics } of songs) assert.ok(caption && lyrics.trim(), caption);
  const inWindow = await throws(200, 'prompt-random');
  assert.ok(inWindow.every(({ lyrics }) => lyrics?.trim()));
});

test('the simple form gets an idea in the language of the page', async () => {
  for (const language of ['zh', 'ja', 'ko', 'en', 'de', 'fr']) {
    const { throws } = await dice({ language, simple: true }), known = new Map(ideas.map((row) => [row.caption, row.language]));
    let last;
    for (const { idea, quiet } of await throws()) {
      assert.equal(known.get(idea), language);
      assert.equal(quiet, false);
      assert.notEqual(idea, last);
      last = idea;
    }
  }
});

test('the simple form makes up an idea where no example fits', async () => {
  for (const form of [{ language: 'vi' }, { quiet: true }, { sings: false }, { filters: { collection: 'Flash' } }]) {
    const { throws } = await dice({ simple: true, ...form });
    assert.ok((await throws(20)).every(({ made }) => made), JSON.stringify(form));
  }
});

test('the filters of the library hold for both forms', async () => {
  const korean = await dice({ filters: { language: 'ko' } });
  const all = [...files['/examples.json'], ...files['/step-examples.json']].filter(({ language }) => language === 'ko');
  for (const { caption, lyrics } of await korean.throws()) assert.ok(lyrics.trim() && all.some((row) => row.caption.trim() === caption.trim()));
  const simple = await dice({ simple: true, language: 'zh', filters: { language: 'instrumental' } });
  for (const { idea, quiet } of await simple.throws(60)) assert.ok(quiet && ideas.some((row) => row.caption === idea && row.language === 'instrumental'));
});

test('what a filter leaves is drawn also when it belongs to the other form', async () => {
  const only = await dice({ filters: { language: 'bn' } });
  assert.deepEqual((await only.throws(3)).map(({ lyrics }) => lyrics), ['', '', '']);
  const mine = [{ id: 'a', name: 'A', caption: 'Rain', lyrics: '' }, { id: 'b', name: 'B', caption: 'Sun', lyrics: '[Verse]\nSun' }];
  const saved = { filters: { source: 'mine' }, mine };
  assert.ok((await (await dice(saved)).throws(20)).every(({ caption }) => caption === 'Sun'));
  assert.ok((await (await dice({ ...saved, simple: true })).throws(1)).every(({ idea, quiet }) => idea === 'Rain' && quiet === undefined));
  assert.equal((await (await dice({ ...saved, mine: mine.slice(0, 1) })).throws(1))[0].caption, 'Rain');
});

test('a model that does not sing takes any description', async () => {
  const { throws } = await dice({ sings: false });
  assert.ok((await throws(400)).some(({ lyrics }) => !lyrics));
});
