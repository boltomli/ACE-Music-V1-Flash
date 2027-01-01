// The page shown once after an update, and the setup failure it can lead to. No service, no models.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const launcher = path.resolve(__dirname, '../../desktop/launcher');
const read = (file) => fs.readFileSync(path.join(launcher, file), 'utf8');
const source = read('launcher.js');

function page() {
  const nodes = new Map(), calls = [], started = [];
  const $ = (id) => {
    if (!nodes.has(id)) nodes.set(id, { hidden: true, textContent: '', rows: [], replaceChildren(...rows) { this.rows = rows; }, addEventListener(_, run) { this.click = run; } });
    return nodes.get(id);
  };
  const ctx = vm.createContext({
    $, STEPS: ['computer', 'configuration', 'models', 'launch'], reached: 0,
    t: (key, values = {}) => key + (values.version ? `(${values.version})` : ''),
    element: (tag, _, text) => ({ tag, text, children: [], append(...nodes) { this.children.push(...nodes); } }),
    invoke: async (command) => { calls.push(command); }, begin: async (command) => { started.push(command); },
    showWizard: async () => { started.push('wizard'); }, showError: assert.fail,
  });
  vm.runInContext(source.slice(source.indexOf('const NEWS ='), source.indexOf('// ---- launch: the environment')), ctx);
  return { ctx, $, calls, started, version: vm.runInContext('NEWS.version', ctx) };
}

test('an update is introduced once, and never to someone who is setting up', () => {
  const { ctx, version } = page();
  const state = (onboarded, news_seen, now = version) => ({ version: now, settings: { onboarded, news_seen } });
  assert.equal(ctx.newsFor(state(true, null)), version);
  assert.equal(ctx.newsFor(state(true, '0.3.3')), version);
  assert.equal(ctx.newsFor(state(true, version)), null);
  assert.equal(ctx.newsFor(state(false, null)), null);
  // The releases after it: for those who skipped this one only.
  for (const later of ['0.4.2', '0.4.3', '0.4.4']) {
    assert.equal(ctx.newsFor(state(true, '0.4.0', later)), version);
    assert.equal(ctx.newsFor(state(true, version, later)), null);
    assert.equal(ctx.newsFor(state(true, later, later)), null);
  }
  assert.equal(ctx.newsFor(state(true, '0.4.2', '0.4.3')), null);
  // A release this text does not describe shows nothing instead of old news.
  assert.equal(ctx.newsFor(state(true, version, '9.9.9')), null);
});

for (const [button, next] of [['news-continue', 'begin_setup'], ['news-setup', 'wizard']]) {
  test(`${button} remembers the page and goes on`, async () => {
    const { ctx, $, calls, started, version } = page();
    ctx.showNews(version);
    assert.equal($('page-news').hidden, false);
    assert.equal($('news-title').textContent, `news.title(${version})`);
    assert.equal($('news-list').rows.length, 4);
    await $(button).click();
    assert.deepEqual(calls, ['news_seen']);
    assert.deepEqual(started, [next]);
  });
}

test('the news and the setup failure are written in all thirteen languages', () => {
  const text = read('strings.js') + read('translations.js');
  const keys = ['title', 'lead', 'hint', 'setup'].concat(['online', 'edit', 'upload', 'step15'].flatMap((item) => [`${item}.title`, `${item}.text`])).map((key) => `news.${key}`);
  for (const key of [...keys, 'download.error.setup']) {
    const values = [...text.matchAll(new RegExp(`"${key.replaceAll('.', '\\.')}": (".*"),`, 'g'))].map((match) => JSON.parse(match[1]));
    assert.equal(new Set(values).size, 13, key);
  }
});
