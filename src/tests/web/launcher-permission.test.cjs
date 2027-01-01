// The loading screen's note about a macOS folder permission prompt. No service, no models.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const launcher = path.resolve(__dirname, '../../desktop/launcher');
const source = fs.readFileSync(path.join(launcher, 'launcher.js'), 'utf8');
const snippet = source.slice(source.indexOf('let hint = null;'), source.indexOf('function showError('));

test('a silent start in a guarded folder shows the permission note, and clears it', () => {
  const node = { hidden: true, textContent: '' };
  const page = vm.createContext({
    $: (id) => { assert.equal(id, 'permission-hint'); return node; },
    t: (key, values = {}) => `${key}${values.folder ? `(${values.folder})` : ''}`,
  });
  vm.runInContext(snippet, page);
  page.showHint(null);
  assert.equal(node.hidden, true);
  page.showHint('downloads');
  assert.equal(node.hidden, false);
  assert.equal(node.textContent, 'permission.prompt(permission.downloads)');
  // A language change redraws it from what was last shown.
  node.textContent = '';
  page.showHint();
  assert.equal(node.textContent, 'permission.prompt(permission.downloads)');
  page.showHint(null);
  assert.equal(node.hidden, true);
  // The loading screen reads the hint from every status poll and the page has its element.
  assert.match(source, /showHint\(state\.hint\)/);
  assert.match(fs.readFileSync(path.join(launcher, 'index.html'), 'utf8'), /id="permission-hint"/);
});

test('the permission note is written in all thirteen setup languages', () => {
  const text = fs.readFileSync(path.join(launcher, 'strings.js'), 'utf8') + fs.readFileSync(path.join(launcher, 'translations.js'), 'utf8');
  for (const key of ['permission.prompt', 'permission.downloads', 'permission.documents', 'permission.desktop']) {
    assert.equal(text.split(`"${key}":`).length - 1, 13, key);
  }
  const prompts = [...text.matchAll(/"permission\.prompt": (".*"),/g)].map((m) => JSON.parse(m[1]));
  assert.equal(prompts.length, 13);
  for (const prompt of prompts) assert.ok(prompt.includes('{folder}'), prompt);
  assert.equal(new Set(prompts).size, 13, 'each language has its own text');
});
