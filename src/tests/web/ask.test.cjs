// What the page asks a person, in a browser and in the desktop client, whose webview draws neither
// confirm() nor prompt(); and answers of the service that are asked for again.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Node } = require('./markup.cjs');

const web = path.resolve(__dirname, '../../web');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const words = 'data:text/javascript,' + encodeURIComponent('export const t=(key)=>key;');
let loaded = 0;
/** A module as the page at this address loads it. */
async function load(name, search = '') {
  globalThis.location = { search };
  return import('data:text/javascript;base64,' + Buffer.from(`${read(name).replace('"/i18n.js"', JSON.stringify(words))}\n//${loaded += 1}`).toString('base64'));
}

class Element extends Node {
  showModal() { this.open = true; }
  close(value) { if (!this.open) return; this.open = false; if (value !== undefined) this.returnValue = value; this.onclose?.(); }
  focus() { Element.active = this; }
  select() {}
}
/** The dialog that is open, and a press on one of its buttons: what a form with method=dialog does. */
function client() {
  const body = new Element('body');
  globalThis.document = { body, createElement: (tag) => new Element(tag) };
  return { body, dialog: () => body.children.find(({ tag }) => tag === 'dialog'), press(value) { const dialog = this.dialog(); dialog.close(dialog.querySelectorAll('button').find((one) => one.value === value).value); } };
}

test('no page asks with a window that the desktop client does not have', () => {
  for (const file of fs.readdirSync(web).filter((name) => name.endsWith('.js') && !['abcjs.js', 'ask.js', 'i18n.js', 'translations.js'].includes(name)))
    assert.doesNotMatch(read(file), /(?<![\w.$])(?:window\.)?(?:confirm|prompt|alert)\(/, file);
});

test('a browser asks with its own windows', async () => {
  const asked = [], { confirmed, entered } = await load('ask.js');
  globalThis.confirm = (text) => { asked.push(text); return asked.length > 1; };
  globalThis.prompt = (text, value) => { asked.push([text, value]); return 'B'; };
  assert.equal(await confirmed('sure?'), false);
  assert.equal(await confirmed('sure?'), true);
  assert.equal(await entered('name', 'A'), 'B');
  assert.deepEqual(asked, ['sure?', 'sure?', ['name', 'A']]);
});

test('the desktop client waits for an answer, and only OK is a yes', async () => {
  const { confirmed } = await load('ask.js', '?client=desktop');
  globalThis.confirm = () => { throw new Error('never shown there'); };
  const page = client();
  let answer, waiting = confirmed('sure?\nThe model goes too.').then((value) => { answer = value; });
  await new Promise(setImmediate);
  assert.equal(answer, undefined);
  assert.equal(page.dialog().open, true);
  assert.equal(page.dialog().querySelector('p').textContent, 'sure?\nThe model goes too.');
  page.press('');
  await waiting;
  assert.equal(answer, false);
  assert.equal(page.dialog(), undefined, 'nothing stays on the page');
  waiting = confirmed('sure?');
  page.press('ok');
  assert.equal(await waiting, true);
  waiting = confirmed('sure?');
  page.dialog().close();                                 // the Escape key
  assert.equal(await waiting, false);
});

test('the desktop client takes a line of text', async () => {
  const { entered } = await load('ask.js', '?client=desktop'), page = client();
  let waiting = entered('name', 'Old');
  const field = page.dialog().querySelector('input');
  assert.equal(field.value, 'Old');
  assert.equal(Element.active, field);
  field.value = 'New';
  page.press('ok');
  assert.equal(await waiting, 'New');
  waiting = entered('name');
  assert.equal(page.dialog().querySelector('input').value, '');
  page.press('');
  assert.equal(await waiting, null);
});

test('an answer that does not come is asked for again, a refusal is not', async () => {
  const { steady } = await load('steady.js');
  let times = 0;
  assert.equal(await steady(async () => { if ((times += 1) < 3) throw new Error('gone'); return times; }, 5, 0), 3);
  times = 0;
  await assert.rejects(steady(async () => { times += 1; throw new Error('gone'); }, 5, 0), /gone/);
  assert.equal(times, 5);
  times = 0;
  await assert.rejects(steady(async () => { times += 1; throw Object.assign(new Error('no such song'), { status: 404 }); }, 5, 0), /no such song/);
  assert.equal(times, 1);
});
