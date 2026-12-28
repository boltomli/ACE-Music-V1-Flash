// What a report about a failure contains and how it fits an address, without a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const source = read('src/web/report.js')
  .replace(/from "\/i18n\.js"/, 'from "data:text/javascript,export const t=(k)=>k,serverText=(x)=>x;"');
const module_ = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('a report names the error, the system and the log', async () => {
  const { details } = await module_;
  const text = details([['ACE Music', '0.4.0']], [{ text: 'a ``` b' }], 'It failed');
  assert.match(text, /\*\*Error\*\*\nIt failed/);
  assert.match(text, /- ACE Music: 0\.4\.0/);
  // A fence inside the log would end the block early.
  assert.match(text, /```\na ''' b\n```$/);
  assert.equal(details([], [], ''), '');
});

test('a message that names a personal folder loses it', async () => {
  const { withoutHome } = await module_;
  assert.equal(withoutHome('no /Users/mona/models/a.gguf'), 'no ~/models/a.gguf');
  assert.equal(withoutHome('/home/mona/x and C:\\Users\\mona\\x'), '~/x and ~\\x');
  assert.equal(withoutHome('GET /api/users/list'), 'GET /api/users/list');
});

test('a long log gives up its oldest lines, never what the person wrote', async () => {
  const { issueAddress, details } = await module_;
  const lines = Array.from({ length: 400 }, (_, i) => ({ text: `line ${i} 音乐` }));
  const body = '**What I was doing**\n点了生成\n\n' + details([['System', 'macOS']], lines, 'boom');
  const { url, cut } = issueAddress('boom & more', body);
  assert.ok(cut && encodeURIComponent(url).length <= 6500);
  const sent = new URL(url);
  assert.equal(sent.searchParams.get('title'), 'boom & more');
  assert.match(sent.searchParams.get('body'), /点了生成[^]*boom[^]*line 399 音乐\n```$/);
  assert.doesNotMatch(sent.searchParams.get('body'), /line 0 /);
  // Even without a log, an address stays within what GitHub accepts.
  assert.ok(encodeURIComponent(issueAddress('x', '😀'.repeat(5000)).url).length <= 6500);
  assert.equal(issueAddress('x', 'short').cut, false);
});

test('earlier faults are sent with the end of the log', async () => {
  const { relevant } = await module_;
  const lines = Array.from({ length: 100 }, (_, i) => ({ text: String(i), error: i === 3 }));
  const sent = relevant(lines);
  assert.equal(sent[0].text, '3');
  assert.equal(sent.length, 41);
});

test('every settings tab has its pane, and the song keeps its everyday buttons outside the menu', () => {
  const page = read('src/web/index.html');
  const tabs = [...page.matchAll(/data-settings="(\w+)"/g)].map((match) => match[1]);
  assert.equal(tabs.length, 9);
  for (const tab of tabs) assert.ok(page.includes(`id="settings-${tab}"`), tab);
  for (const id of ['random', 'prompts-open', 'prompt-save']) {
    const at = page.indexOf(`id="${id}"`);
    assert.ok(at > 0 && at < page.indexOf('id="input-files"'), `${id} is one click away`);
  }
});
