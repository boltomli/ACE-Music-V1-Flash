// What the desktop client asks over the page in its window. No browser: the few parts of the DOM
// that question.js uses are stood in for here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../desktop/src-tauri/src/question.js'), 'utf8').trimEnd();

class Element {
  constructor(tag, page) { Object.assign(this, { tag, page, children: [], style: {}, listeners: {}, parent: null, disabled: false, open: false }); }
  append(...nodes) { for (const node of nodes) { if (node instanceof Element) node.parent = this; this.children.push(node); } }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((node) => node !== this); this.parent = null; }
  get isConnected() { return this === this.page.html || Boolean(this.parent?.isConnected); }
  attachShadow() { this.shadow = new Element('#shadow', this.page); this.shadow.parent = this; return this.shadow; }
  get activeElement() { return this.page.focused; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(name, run) { this.listeners[name] = run; }
  focus() { this.page.focused = this; }
  showModal() { this.open = true; }
  close() { this.open = false; }
  all(tag) { return this.children.flatMap((node) => node instanceof Element ? [...(node.tag === tag ? [node] : []), ...node.all(tag)] : []).concat(this.shadow?.all(tag) ?? []); }
  get words() { return [this.textContent ?? '', ...this.children.map((node) => node.words ?? node)].join(''); }
}

function page() {
  const own = { focused: null };
  own.html = new Element('html', own);
  const context = vm.createContext({ document: { createElement: (tag) => new Element(tag, own), documentElement: own.html }, CSSStyleSheet: class { replaceSync() {} } });
  context.window = context;
  return {
    say: (question) => vm.runInContext(`(${source})(${JSON.stringify({ versions: null, picture: '', grave: false, stays: false, ...question })})`, context),
    dialogs: () => own.html.all('dialog').filter((dialog) => dialog.open),
    press(label) { own.html.all('button').find((button) => button.textContent === label).onclick(); },
    key(name) { this.dialogs().at(-1).listeners[name === 'Escape' ? 'cancel' : 'keydown']({ key: name, preventDefault() {}, stopPropagation() {} }); },
    get focused() { return own.focused; },
  };
}
const restart = { id: 1, text: 'ACE Music 0.4.5 has been downloaded\n\nInstalling restarts it.', buttons: ['Restart', 'When I quit'], versions: ['0.4.4', '0.4.5'], stays: true };

test('a question is drawn once, again after the page was loaded anew, and answered once', () => {
  const first = page();
  assert.equal(first.say(restart), 'open');
  assert.equal(first.say(restart), 'open');
  assert.equal(first.dialogs().length, 1);
  const [dialog] = first.dialogs();
  assert.equal(dialog.all('h2')[0].textContent, 'ACE Music 0.4.5 has been downloaded');
  assert.match(dialog.words, /0\.4\.4 → 0\.4\.5/);
  // What it proposes stands last.
  assert.deepEqual(dialog.all('button').map((button) => button.textContent), ['When I quit', 'Restart']);
  const loadedAgain = page();
  assert.equal(loadedAgain.say(restart), 'open');
  loadedAgain.press('When I quit');
  assert.equal(loadedAgain.dialogs().length, 0);
  assert.equal(loadedAgain.say(restart), 1);
  assert.equal(loadedAgain.dialogs().length, 0);
});

test('the window says that it is at work until the client ends or has something else to say', () => {
  const window = page();
  window.say(restart);
  window.press('Restart');
  assert.equal(window.say(restart), 0);
  assert.equal(window.dialogs().length, 1);
  assert.ok(window.dialogs()[0].all('button').every((button) => button.disabled));
  window.key('Escape');
  assert.equal(window.say(restart), 0);
  window.say({ id: 2, text: 'Could not update\n\nNo space left', buttons: ['OK'] });
  assert.equal(window.dialogs().length, 1);
  assert.match(window.dialogs()[0].words, /No space left/);
});

test('Enter takes what is proposed, but never what loses something, and Escape leaves it', () => {
  const window = page();
  window.say({ ...restart, stays: false });
  window.key('Enter');
  assert.equal(window.say(restart), 0);
  const force = { id: 3, text: 'The service did not stop\n\ntimed out\n\nEnd it by force?', buttons: ['End by Force', 'Cancel'], grave: true };
  window.say(force);
  assert.equal(window.focused.textContent, 'Cancel');
  window.key('Enter');
  assert.equal(window.say(force), 'open');
  window.key('Escape');
  assert.equal(window.say(force), -1);
});

test('two questions at once each get their own answer', () => {
  const window = page();
  window.say(restart);
  const quit = { id: 4, text: 'A song is being generated\n\nIt would stop.', buttons: ['Quit', 'Cancel'], grave: true };
  window.say(quit);
  assert.equal(window.dialogs().length, 2);
  window.press('Cancel');
  assert.equal(window.say(quit), 1);
  assert.equal(window.say(restart), 'open');
});

test('every dialog text of the client begins with a title of its own', () => {
  const catalog = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../desktop/src-tauri/src/menu_text.json'), 'utf8'));
  for (const [language, text] of Object.entries(catalog))
    for (const key of ['update_available', 'update_ready', 'update_ready_busy', 'update_failed', 'other_version', 'quit_busy', 'stop_failed', 'stop_failed_running', 'stop_failed_force', 'save_failed']) {
      const [title, ...rest] = text[key].split('\n\n');
      assert.ok(title.length <= 90 && rest.length && !/[.。।:：]$|\{error\}/.test(title), `${language} ${key}`);
    }
});
