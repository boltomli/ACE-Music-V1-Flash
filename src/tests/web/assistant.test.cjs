// The panel of the assistant, against a service that is only a script.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { Node } = require('./markup.cjs');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../../web', name), 'utf8');
const module_ = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const STAND_INS = {
  '/i18n.js': module_('export const t=(k,v)=>v?k+JSON.stringify(v):k, serverText=(x)=>x, hasWords=(x)=>!x.startsWith("raw"), language="en";'),
  '/pictures.js': module_('export const size=(n)=>n+" B";'),
  '/player.js': module_('export const clock=(n)=>n+" s";'),
};
const file = (name) => module_(read(name).replace(/from "(\/[\w-]+\.js)"/g, (_, from) => `from "${STAND_INS[from] ||= file(from.slice(1))}"`));
const text = import(file('assistant-text.js')), cards = import(file('assistant-cards.js')), panel_ = import(file('assistant.js'));

// What the panel uses of the DOM beyond the nodes of markup.cjs.
let active = null, body = null;
const { append } = Node.prototype;
const written = (what) => { if (typeof what !== 'string') return what; const node = new Node('#text'); node.text = what; return node; };
Object.defineProperties(Node.prototype, {
  append: { value(...nodes) { append.apply(this, nodes.map(written)); } },
  replaceChildren: { value(...nodes) { for (const node of [...this.childNodes]) node.remove(); this.append(...nodes); } },
  replaceWith: { value(node) { this.before(node); this.remove(); } },
  contains: { value(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false; } },
  isConnected: { get() { return body.contains(this); } },
  focus: { value() { const before = active; active = this; if (before !== this) before?.onblur?.(); } },
  select: { value() {} },
  requestSubmit: { value() { return this.onsubmit({ preventDefault() {} }); } },
});
const all = (node) => node.children.flatMap((child) => [child, ...all(child)]);
const said = (node) => node.hidden ? '' : [node.text, ...node.childNodes.map(said)].filter(Boolean).join(' | ');
const settle = async () => { for (let turn = 0; turn < 3; turn += 1) await new Promise((done) => setImmediate(done)); };

const MODELS = { servers: [{ address: 'pi', models: [{ id: 'far/big', name: 'Big', tools: true }, { id: 'far/small', name: 'Small', tools: false }] }], chosen: { server: 'pi', model: 'far/big', name: 'Big' } };
const view = (change) => ({ id: 'a1', title: 'A song', revision: 1, state: '', messages: [], draft: '', progress: null, asking: null, queued: [], error: '', ...change });
const user = (words) => ({ role: 'user', text: words, at: 1 }), answer = (words) => ({ role: 'assistant', text: words, at: 2 });
const step = (name, change) => ({ role: 'step', name, state: 'done', ...change });
const failure = (message, status) => Object.assign(Error(message), { status });

/** The panel beside a page. `service` answers what it asks, and `asked` keeps what it was told. */
async function panel(service, { app = {}, models = MODELS, gone = '', beside = true, talk = '', session = {} } = {}) {
  const { Assistant } = await panel_, asked = [], heard = [], stores = [{ 'acemusic-assistant': talk }, session];
  active = null; body = new Node('body');
  const opener = new Node('button', { id: 'helper-open' });
  body.append(opener);
  globalThis.document = { body, documentElement: new Node('html'), createElement: (tag) => Object.assign(new Node(tag), { style: {}, scrollHeight: 0, scrollTop: 0, clientHeight: 0 }),
    getElementById: (id) => id === 'helper-open' ? opener : null, get activeElement() { return active?.isConnected ? active : body; } };
  [globalThis.localStorage, globalThis.sessionStorage] = stores.map((store) => ({ getItem: (key) => store[key] ?? null, setItem(key, value) { store[key] = value; }, removeItem(key) { delete store[key]; } }));
  globalThis.matchMedia = () => ({ matches: beside });
  const log = (name) => (...about) => { heard.push([name, ...about]); };
  const one = new Assistant({
    api: async (at, data) => { if (data) asked.push(data); const reply = await service(at, data); return { json: async () => structuredClone(reply) }; },
    models: { models, gone, hear() {}, refresh: async () => {}, change: async (data) => { heard.push(['model', data]); }, select: () => new Node('select') },
    sight: () => ({ song: 's1' }), current: () => ({ id: 's1', title: 'Snow' }), playing: () => false, length: async () => 0, free: () => true, upload: async () => ({ id: 'u1', title: 'Mine' }),
    ...Object.fromEntries(['play', 'song', 'stems', 'pictures', 'film', 'project', 'made', 'settings', 'restarted'].map((name) => [name, log(name)])), ...app,
  });
  await one.open();
  const write = (words) => { one.field.value = words; one.field.oninput(); };
  return { one, asked, heard, opener, store: stores[0], write, say: async (words) => { write(words); one.form.requestSubmit(); await settle(); }, seen: () => said(one.talk),
    button: (label, at = one.panel) => all(at).find((node) => node.tag === 'button' && !node.disabled && (node.textContent === label || node.title === label || node.ariaLabel?.startsWith(label))) };
}

test('what a model writes becomes text and never markup', async () => {
  globalThis.document = { createElement: (tag) => new Node(tag) };
  const { shown } = await text, box = new Node('div');
  box.append(...shown('<img src=x onerror=alert(1)> **loud** [bad](javascript:alert(1)) [good](https://a.example/x_y) and https://b.example/z.'));
  assert.deepEqual(all(box).map(({ tag }) => tag), ['p', 'strong', 'a', 'a']);
  assert.equal(box.textContent, '<img src=x onerror=alert(1)> loud [bad](javascript:alert(1)) good and https://b.example/z.');
  assert.deepEqual(all(box).filter(({ tag }) => tag === 'a').map(({ href, rel }) => [href, rel]), [['https://a.example/x_y', 'noopener noreferrer'], ['https://b.example/z', 'noopener noreferrer']]);
});

test('lists, code, headings and tables are drawn as what they are', async () => {
  globalThis.document = { createElement: (tag) => new Node(tag) };
  const { shown } = await text, box = new Node('div');
  box.append(...shown('# Plan\n\n1. one\n   - inside\n2. two\n\n```\n[Verse]\n**as it is**\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n\nThe end'));
  assert.deepEqual(box.children.map(({ tag }) => tag), ['p', 'ol', 'pre', 'div', 'p']);
  assert.deepEqual(box.children[1].children.map(said), ['one | inside', 'two']);
  assert.equal(box.querySelector('code').textContent, '[Verse]\n**as it is**');
  assert.deepEqual(box.querySelectorAll('tr').map((row) => row.children.map(({ textContent }) => textContent)), [['a', 'b'], ['1', '2']]);
});

/** The names of the tools as the service has them: those of the command line it shares, and its own. */
function tools() {
  const crate = path.resolve(__dirname, '../../crates/acemusic/src'), rust = (name) => fs.readFileSync(path.join(crate, name), 'utf8').split('#[cfg(test)]')[0];
  const agent = fs.readdirSync(path.join(crate, 'daemon/agent'), { recursive: true }).filter((name) => name.endsWith('.rs')).map((name) => rust(path.join('daemon/agent', name))).join('\n');
  const shared = [...rust('mcp.rs').matchAll(/"name": "([a-z_]+)", "description"/g)], own = [...agent.matchAll(/\btool\(\s*"([a-z_]+)"/g)];
  const without = /!\[([^\]]+)\]\.contains\(&name\(tool\)\)/.exec(agent)[1];
  return [...new Set([...shared, ...own].map(([, name]) => name))].filter((name) => !without.includes(`"${name}"`)).sort();
}

test('every step, state and note has its words', async () => {
  const { STEPS } = await cards, source = read('assistant.js') + read('assistant-cards.js'), words = read('i18n.js');
  assert.deepEqual([...STEPS].sort(), tools());
  const notes = /NOTES = \[([^\]]*)\]/.exec(source)[1].match(/\w+/g), kinds = [.../KINDS = \{([^}]*)\}/.exec(source)[1].matchAll(/"([\w.]+)"/g)].map(([, key]) => key);
  const keys = [...STEPS.map((name) => `helper.step.${name}`), ...notes.map((name) => `helper.note.${name}`), ...['working', 'done', 'failed', 'declined'].map((name) => `helper.state.${name}`), 'helper.step_failed', 'helper.thinking', 'helper.waiting', 'helper.shortening', ...kinds];
  for (const key of keys) assert.ok(words.includes(`"${key}":`), key);
});

test('a message goes with what is open, and the answer is read until it is the turn of the user', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asks = [], replies = [view({ revision: 2, state: 'writing', messages: [user('Hello')], draft: 'Hi' }), view({ revision: 3, messages: [user('Hello'), answer('Hi there')], draft: '' })];
  const { say, seen, asked, store } = await panel(async (at, data) => { if (data) return view({ state: 'thinking', messages: [user('Hello')] }); asks.push(at); return replies.shift(); });
  await say('Hello');
  assert.deepEqual(asked, [{ text: 'Hello', sight: { song: 's1' } }]);
  assert.match(seen(), /Hello \| Hi$/);
  t.mock.timers.tick(300); await settle();
  assert.match(seen(), /Hello \| Hi there$/);
  assert.deepEqual(asks, ['/api/assistant?talk=a1&since=1', '/api/assistant?talk=a1&since=2']);
  t.mock.timers.tick(60000); await settle();
  assert.equal(asks.length, 2, 'nothing is asked once it is done');
  assert.equal(store['acemusic-assistant'], 'a1', 'the conversation is opened again after a reload');
});

test('only the messages that changed are drawn again', async () => {
  const { one } = await panel(async () => view()), first = [user('Make a song'), step('make_song', { state: 'working', about: 'folk' })];
  one.take(view({ messages: first }));
  const [asked, working] = one.said.children;
  one.take(view({ revision: 2, messages: [first[0], step('make_song', { about: 'folk', card: { songs: [{ id: 's1', title: 'Snow', seconds: 40 }] } }), answer('Done')] }));
  assert.equal(one.said.children[0], asked);
  assert.notEqual(one.said.children[1], working);
  assert.equal(said(one.said), 'Make a song | helper.step.make_song | folk | Snow | 40 s | Done');
  one.take({ id: 'a1', revision: 2, state: '' });
  assert.equal(one.said.children.length, 3, 'a short reply changes nothing');
});

test('while it works the button stops it, and what is sent waits its turn', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = view({ state: 'working', messages: [user('One')] });
  const { one, say, write, asked, seen } = await panel(async (at, data) => {
    if (data?.text === 'Two') now = { ...now, revision: 2, queued: ['Two'] };
    if (data?.stop) return { ...now = { ...now, revision: 3, state: '', queued: [] }, unsaid: ['Two'] };
    return now;
  });
  await say('One');
  assert.equal(one.send.dataset.does, 'stop');
  write('Two');
  assert.equal(one.send.dataset.does, 'send');
  await say('Two');
  assert.match(seen(), /Two \| helper\.queued/);
  one.form.requestSubmit(); write('Three'); await settle();
  assert.deepEqual(asked.at(-1), { talk: 'a1', stop: true });
  assert.equal(one.field.value, 'Two\n\nThree', 'what waited can be changed and sent again');
  assert.equal(one.send.dataset.does, 'send');
});

test('Enter sends, but not while an input method uses it or with Shift', async () => {
  const { one, write, asked } = await panel(async () => view()), press = (more) => one.field.onkeydown({ key: 'Enter', preventDefault() {}, ...more });
  write('ni');
  press({ isComposing: true }); press({ shiftKey: true }); await settle();
  assert.equal(asked.length, 0);
  press(); await settle();
  assert.equal(asked[0].text, 'ni');
});

test('a question tells the size and the license, and is answered once with its number', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asking = { ask: 7, kind: 'install', name: 'Kokoro', bytes: 300, license: 'See https://a.example/terms', packages: true };
  const { one, asked, seen, button } = await panel(async () => view({ revision: 3, state: 'working' }));
  one.take(view({ state: 'asking', asking }));
  assert.match(seen(), /helper\.install\{"name":"Kokoro"\} \| 300 B \| +· +\| helper\.install\.packages \| +· +\| project\.license/);
  const terms = one.places.asking.querySelector('a');
  assert.deepEqual([terms.textContent, terms.href, terms.rel], ['project.license', 'https://a.example/terms', 'noopener noreferrer'], 'an address is a short link');
  const yes = button('helper.install.yes');
  yes.onclick(); assert.equal(yes.disabled, true); await settle();
  assert.deepEqual(asked, [{ talk: 'a1', agree: true, ask: 7 }]);
  assert.doesNotMatch(seen(), /Kokoro/);
  one.take(view({ revision: 4, state: 'asking', asking: { ask: 8, kind: 'pay', name: 'A film of *snow*' } }));
  assert.match(seen(), /helper\.pay\{\} \| A film of \*snow\* \| helper\.pay\.yes \| song\.cancel/);
  button('song.cancel').onclick(); await settle();
  assert.deepEqual(asked[1], { talk: 'a1', agree: false, ask: 8 });
  one.take(view({ revision: 5, state: 'asking', asking: { ask: 9, kind: 'pay', name: 'Veo · fal', from_now_on: true } }));
  assert.match(seen(), /helper\.pay\.from_now_on\{\} \| Veo · fal/);
  one.take(view({ revision: 6, state: 'asking', asking: { ask: 10, kind: 'install', name: 'Kokoro', license: 'MIT' } }));
  assert.match(seen(), /helper\.install\{.* \| project\.license MIT/);
  one.take(view({ revision: 7, state: 'asking', asking: { ask: 11, kind: 'folder', name: 'D:\\Models' } }));
  assert.match(seen(), /helper\.folder.*D:\\Models/s);
});

test('after an error it can be tried again', async () => {
  const { one, asked, seen, button } = await panel(async () => view({ revision: 2, messages: [user('Hi'), answer('Now it works')] }));
  one.take(view({ messages: [user('Hi')], error: 'The model did not answer' }));
  assert.match(seen(), /The model did not answer \| report\.retry/);
  button('report.retry').onclick(); await settle();
  assert.deepEqual(asked, [{ talk: 'a1', again: true }]);
  assert.match(seen(), /Now it works$/);
});

test('what was not heard is still there to send', async () => {
  const { one, say, seen } = await panel(async () => { throw failure('Say what you want', 400); });
  await say('Hello');
  assert.equal(one.field.value, 'Hello');
  assert.match(seen(), /Say what you want/);
});

test('the conversation goes on by itself when the service comes back', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let there = true;
  const messages = [user('Use the other model')], asks = [];
  const { one, seen, say, heard } = await panel(async (at, data) => {
    if (!there) throw failure('Failed to fetch');
    if (data) return view({ state: 'leaving', messages });
    asks.push(at);
    return asks.length === 1 ? view({ state: 'leaving', messages }) : view({ revision: 5, messages: [...messages, { role: 'note', kind: 'model_ready', name: 'Flash' }, answer('It is there')] });
  });
  await say('Use the other model');
  assert.match(seen(), /helper\.leaving$/);
  there = false;
  t.mock.timers.tick(300); await settle();
  assert.match(seen(), /Use the other model \| helper\.leaving$/, 'the conversation stays');
  assert.equal(one.send.disabled, true);
  there = true;
  t.mock.timers.tick(2000); await settle();
  assert.match(asks[1], /since=-1$/);
  assert.match(seen(), /helper\.note\.model_ready\{"name":"Flash"\} \| It is there$/);
  assert.deepEqual(heard, [['restarted']], 'the page looks which music model there is');
});

test('while something goes on behind it the conversation is read slowly until that is told', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = [{ id: 'a1', revision: 1, state: '' }, view({ revision: 2, messages: [user('Install it'), answer('It is installed')] })], asks = [];
  const { one, seen } = await panel(async (at) => { asks.push(at); return asks.length === 1 ? view({ later: true, messages: [user('Install it')] }) : replies.shift(); });
  one.show('a1'); await settle();
  assert.match(seen(), /Install it \| helper\.later$/);
  assert.equal(one.send.dataset.does, 'send', 'it is the turn of the user');
  t.mock.timers.tick(300); await settle(); assert.equal(asks.length, 1);
  t.mock.timers.tick(1700); await settle(); assert.equal(asks.length, 2);
  t.mock.timers.tick(2000); await settle();
  assert.match(seen(), /Install it \| It is installed$/);
  t.mock.timers.tick(60000); await settle(); assert.equal(asks.length, 3);
});

test('the end of work in the background is told in the words of the page, and what it changed is shown', async () => {
  const { one, seen, heard } = await panel(async () => view()), before = [user('Install it'), step('make_song', { card: { songs: [{ id: 's2', title: 'New' }] } })], word = { role: 'note', kind: 'later', text: 'The download of Good has ended' };
  one.take(view({ later: true, messages: before }));
  heard.length = 0;
  const [asked, made] = one.said.childNodes;
  one.take(view({ revision: 2, state: 'thinking', messages: [...before, word] }));
  assert.match(seen(), /helper\.note\.later\S* \| helper\.thinking$/);
  assert.doesNotMatch(seen(), /Good/, 'its text is for the model');
  assert.deepEqual(heard.splice(0), [['made', [], ['s1']]]);
  assert.equal(one.said.childNodes[0], asked);
  assert.notEqual(one.said.childNodes[1], made, 'the song can have a picture now');
  one.take(view({ revision: 3, messages: [...before, word, word] }));
  assert.equal(heard.length, 1, 'the same word twice is two ends');
  one.take(view({ revision: 4, messages: [...before, word, word, { role: 'note', kind: 'later', name: 'Good', text: 'x' }] }));
  assert.match(seen(), /helper\.note\.later.*\nGood$/);
});

test('what could not be reached is read anew when the service is back', async () => {
  let there = false;
  const { one, seen, say } = await panel(async (at) => {
    if (!there) throw failure('gone');
    return at.endsWith('/talks') ? { talks: [{ id: 'a1', title: 'A song', changed: 1, state: '' }] } : view({ messages: [user('One'), answer('Two')] });
  });
  one.take(view({ messages: [user('One')] }));
  await say('More');
  assert.match(seen(), /One \| gone$/);
  await one.list(true);
  assert.match(said(one.talks), /gone/);
  there = true; one.back(); await settle();
  assert.doesNotMatch(said(one.talks), /gone/);
  assert.match(said(one.talks), /A song/);
  one.list(false);
  assert.match(seen(), /One \| Two$/);
  assert.equal(one.field.value, 'More');
});

test('an order is told in the words of the page, and after the answer the cursor is in the field', async () => {
  let heard = false;
  const { one, seen, button } = await panel(async () => { if (!heard) throw failure('gone'); return view({ revision: 3 }); });
  const items = [{ model: 'V1 (Far)', kind: 'song', count: 2, seconds: 168, about: 'folk' }, { model: 'Veo', kind: 'video', count: 1, seconds: null, about: '' }];
  one.take(view({ state: 'asking', asking: { ask: 1, kind: 'pay', name: 'raw bill', items } }));
  const lines = one.places.asking.querySelectorAll('.helper-order').map((line) => line.textContent);
  assert.deepEqual(lines, ['project.kind.song × 2 · V1 (Far) · 168 s · folk', 'project.kind.video × 1 · Veo']);
  assert.doesNotMatch(seen(), /raw bill/);
  const yes = button('helper.pay.yes'), press = () => { yes.focus(); return yes.onclick(); };
  await press();
  assert.equal(document.activeElement, yes, 'it was not heard');
  heard = true; await press();
  assert.equal(document.activeElement, one.field);
});

test('a step that was declined is not done, and what is meant for a model is not shown', async () => {
  const { one, seen, heard } = await panel(async () => view());
  one.take(view({ messages: [step('make_song', { declined: true }), step('make_song', { state: 'failed', error: 'raw, use list_songs' }), step('make_song', { state: 'failed', error: 'The disk is full' })] }));
  assert.equal(seen(), 'helper.step.make_song | helper.state.declined | helper.step.make_song | helper.step_failed | helper.step.make_song | The disk is full');
  assert.equal(one.said.children[0].dataset.state, 'declined');
  assert.equal(one.said.querySelector('i').ariaLabel, 'helper.state.declined');
  assert.deepEqual(heard, [], 'nothing is different after it');
});

test('what is typed is still there after a reload, until it is sent', async () => {
  const session = {}, service = async () => view(), first = await panel(service, { session });
  first.write('For nobody yet'); first.one.enter('a1'); first.write('Half a thou');
  const next = await panel(service, { session, talk: 'a1' });
  assert.equal(next.one.field.value, 'For nobody yet');
  next.one.start(); await settle();
  assert.equal(next.one.field.value, 'Half a thou');
  await next.say('Whole');
  const last = await panel(service, { session, talk: 'a1' });
  last.one.start(); await settle();
  assert.equal(last.one.field.value, '');
});

test('a song without a length on its card gets the one the library knows', async () => {
  const { one, seen } = await panel(async () => view(), { app: { length: async (id) => id === 's2' ? 90 : 0 } });
  one.take(view({ messages: [step('make_song', { card: { songs: [{ id: 's2', title: 'New' }, { id: 's3', title: 'Still made' }] } })] }));
  await settle();
  assert.match(seen(), /New \| 90 s \| Still made$/);
});

test('lists and quotations have the direction of their text', async () => {
  globalThis.document = { createElement: (tag) => new Node(tag) };
  const { shown } = await text, dirs = (words) => shown(words).map(({ dir }) => dir);
  assert.deepEqual(dirs('- one\n\n> two'), ['ltr', 'ltr']);
  assert.deepEqual(dirs('1. أغنية\n\n> أغنية'), ['rtl', 'rtl']);
});

test('a conversation that is gone makes room for a new one', async () => {
  const { one, seen, store } = await panel(async () => { throw failure('Not found', 404); }, { talk: 'b2' });
  one.start(); await settle();
  assert.equal(one.seen.id, '');
  assert.match(seen(), /helper\.idea\.write/);
  assert.equal(store['acemusic-assistant'], undefined);
});

test('what is typed stays with its conversation', async () => {
  const { one, write } = await panel(async (at) => view({ id: /talk=(\w+)/.exec(at)[1] }));
  await one.show('a1'); write('for the first');
  await one.show('b2'); assert.equal(one.field.value, ''); write('for the second');
  await one.show('a1'); assert.equal(one.field.value, 'for the first');
  one.begin(); assert.equal(one.field.value, '');
  await one.show('b2'); assert.equal(one.field.value, 'for the second');
});

test('what was made is shown by the page, but nothing old and nothing against the user', async () => {
  let free = true;
  const project = step('new_project', { card: { project: { id: 'p1', title: 'Film' } } });
  const { one, heard } = await panel(async () => view({ messages: [project] }), { app: { free: () => free } });
  one.take(view({ messages: [project] }));
  assert.deepEqual(heard.splice(0), [['made', [], []], ['project', 'p1']]);
  await one.show('a1');
  one.take(view({ revision: 2, messages: [project] }));
  assert.deepEqual(heard, [], 'a conversation that is only opened changes nothing');
  one.take(view({ revision: 3, messages: [project, step('list_songs', { card: { songs: [{ id: 's9', title: 'Old' }] } })] }));
  assert.deepEqual(heard, [], 'looking changes nothing');
  free = false;
  one.take(view({ revision: 4, messages: [project, step('make_song', { card: { songs: [{ id: 's2', title: 'New' }] } }), step('draw_artwork', { card: { pictures: { song: 's2', title: 'New', names: ['a.jpg'] } } }), step('open_project', { card: { project: { id: 'p2' } } })] }));
  assert.deepEqual(heard, [['made', ['s2'], ['s2']]]);
});

test('cards play and open what they show', async () => {
  const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg'];
  const show = async (options) => {
    const made = await panel(async () => view(), options);
    await made.one.show('a1');
    made.one.take(view({ revision: 2, messages: [step('make_song', { card: { songs: [{ id: 's2', title: 'New', seconds: 9 }] } }), step('draw_artwork', { card: { pictures: { song: 's2', title: 'New', names } } }), step('export_song', { card: { file: '/music/New.flac' } })] }));
    made.heard.length = 0;
    return made;
  };
  const { one, heard, seen, button } = await show();
  button('now.play: New').onclick(); button('New9 s').onclick(); button('New 1/5').onclick();
  assert.deepEqual(heard, [['play', 's2'], ['song', 's2'], ['pictures', 's2']]);
  assert.match(seen(), /New\.flac \| \/music\//);
  assert.equal(one.said.querySelectorAll('img').length, 5, 'a cover and the first four pictures');
  const more = button('helper.more{"n":1}');
  more.onclick({ currentTarget: more });
  assert.equal(one.said.querySelectorAll('img').length, 6);
  assert.equal(one.panel.hidden, false);
  const narrow = await show({ beside: false });
  narrow.button('New9 s').onclick();
  assert.equal(narrow.one.panel.hidden, true, 'in a narrow window the panel makes way');
});

test('a card never shows a broken picture', async () => {
  const { one } = await panel(async () => view());
  one.take(view({ messages: [step('draw_artwork', { card: { clips: { song: 's2', title: 'New', names: ['a.mp4'] } } }), step('make_music_video', { card: { film: { song: 's2', title: 'New', file: 'New.mp4' } } })] }));
  const [clip, film] = one.said.querySelectorAll('.media-thumb');
  assert.match(clip.querySelector('video').src, /pictures\/a\.mp4#t=0\.1$/, 'the first frame');
  clip.querySelector('video').onerror();
  assert.match(clip.querySelector('img').src, /s2\/cover$/, 'the picture of its song');
  for (const place of [clip, film]) { place.querySelector('img').onerror(); assert.equal(place.querySelectorAll('img').length, 0); assert.ok(place.querySelector('.helper-sign')); }
});

test('what the page does not know is left out', async () => {
  const { one, seen } = await panel(async () => view());
  one.take(view({ state: 'dreaming', messages: [{ role: 'note', kind: 'gossip' }, { role: 'judge', text: 'x' }, step('fly', { state: 'landed', card: { planes: [1], songs: null } }), answer('Fine')] }));
  assert.equal(seen(), 'fly | Fine');
  assert.equal(one.send.dataset.does, 'stop');
});

test('an answer that was cut goes on with one click', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { one, seen, asked, button } = await panel(async () => view({ state: 'thinking' }));
  one.take(view({ state: 'shortening', messages: [answer('Once')] }));
  assert.match(seen(), /Once \| helper\.shortening$/);
  one.take(view({ revision: 2, messages: [answer('Once'), { role: 'note', kind: 'cut' }] }));
  button('helper.go_on').onclick(); await settle();
  assert.deepEqual(asked, [{ talk: 'a1', text: 'helper.go_on', sight: { song: 's1' } }]);
});

test('songs go with a message once they are in the library', async () => {
  let arrive;
  const { one, say, asked, seen, button, write } = await panel(async () => view(), { app: { upload: (file) => file.name === 'a.txt' ? Promise.reject(Error('Only audio')) : new Promise((done) => { arrive = done; }) } });
  one.add({ id: 's1', title: 'Snow' }); one.add({ id: 's1', title: 'Snow' });
  const files = one.attach([{ name: 'mine.wav' }, { name: 'a.txt' }]); await settle();
  assert.match(said(one.places.songs), /^Snow .*library\.uploading\{"name":"mine\.wav"\}$/);
  assert.match(seen(), /Only audio/);
  await say('Sing them'); assert.equal(asked.length, 0, 'the message waits for the file');
  arrive({ id: 'u1', title: 'Mine' }); await files;
  button('helper.detach: Snow').onclick();
  write('Sing it'); one.form.requestSubmit(); await settle();
  assert.deepEqual(asked, [{ text: 'Sing it', sight: { song: 's1' }, songs: ['u1'] }]);
  assert.equal(one.songs.length, 0);
});

const PICTURE = (name) => ({ name, type: 'image/png' });
const JPEG = { jpeg: async (file) => { if (file.name === 'broken.png') throw Error('no picture'); return `data:image/jpeg;base64,${file.name}`; } };

test('pictures go with a message, four at most, and one that cannot be read says so', async () => {
  const { one, say, asked, seen } = await panel(async () => view(), { app: JPEG });
  await one.attach([PICTURE('broken.png'), PICTURE('a.png')]);
  assert.match(seen(), /clips\.frame\.unreadable/);
  assert.deepEqual(one.songs.map(({ title }) => title), ['a.png']);
  assert.match(said(one.places.limits), /helper\.blind\{"name":"Big"\}/, 'this model does not see');
  await one.attach(['b', 'c', 'd', 'e'].map(PICTURE));
  assert.match(seen(), /helper\.attach\.many\{"count":4\}/);
  await say('A cover');
  assert.deepEqual(asked, [{ text: 'A cover', sight: { song: 's1' }, pictures: ['a.png', 'b', 'c', 'd'].map((title) => ({ title, data: title })) }]);
  assert.equal(one.songs.length, 0);
});

test('a skill is chosen in the menu, goes with one message and is removed only with a second click', async () => {
  let messages = [], skills = [{ name: 'lofi', about: 'Slow beats' }, { name: 'film', about: 'Film music' }];
  const { one, say, asked, button } = await panel(async (at, data) => {
    if (!at.endsWith('/skills')) { if (data) messages = [{ ...user(data.text), skills: data.skills }]; return view({ messages }); }
    if (data?.remove) skills = skills.filter(({ name }) => name !== data.remove);
    return { skills };
  });
  one.menu.querySelector('summary').onclick(); await settle();
  assert.match(said(one.places.skills), /^lofi \| Slow beats .*film \| Film music/);
  const lofi = all(one.places.skills).find(({ title }) => title === 'Slow beats');
  lofi.onclick(); lofi.onclick();
  await say('A song');
  assert.deepEqual(asked, [{ text: 'A song', sight: { song: 's1' }, skills: ['lofi'] }]);
  assert.match(said(one.talk), /lofi/);
  lofi.onclick();
  button('project.remove: lofi').onclick();
  assert.equal(asked.length, 1);
  button('project.list.sure').onclick(); await settle();
  assert.deepEqual(asked[1], { remove: 'lofi' });
  assert.doesNotMatch(said(one.places.skills), /lofi/);
  assert.equal(one.songs.length, 0, 'it does not go with a message any more');
});

test('a folder with a skill is sent without what does not belong to it, and is chosen at once', async () => {
  const { one, asked, seen } = await panel(async (at, data) => data?.files ? { skills: [{ name: 'lofi', about: 'Slow beats' }], added: ['lofi'] } : view());
  const file = (webkitRelativePath, text) => ({ webkitRelativePath, size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
  await one.bring([file('lofi/SKILL.md', 'Text 雪'), file('lofi/.git/config', 'x'), file('lofi/node_modules/a.js', 'x'), file('lofi/references/a.md', 'A')]);
  assert.deepEqual(asked[0].files.map(({ path, data }) => [path, Buffer.from(data, 'base64').toString()]), [['lofi/SKILL.md', 'Text 雪'], ['lofi/references/a.md', 'A']]);
  assert.deepEqual(one.songs, [{ id: 'skill lofi', title: 'lofi', skill: true }]);
  await one.bring(Array(401).fill(file('lofi/a.md', 'A')));
  assert.equal(asked.length, 1); assert.match(seen(), /This folder has too many files/);
});

test('conversations are named, and deleted only with a second click', async () => {
  let talks = [{ id: 'a1', title: 'First', changed: 1, state: '' }, { id: 'b2', title: 'Second', changed: 1, state: '' }];
  const { one, asked, button } = await panel(async (at, data) => {
    if (data?.title) return view({ title: data.title });
    if (data?.delete) talks = talks.filter(({ id }) => id !== data.talk);
    return data?.delete || at.endsWith('/talks') ? { talks } : view();
  });
  await one.show('a1'); await one.list();
  button('project.list.rename: First').onclick();
  const field = one.talks.querySelector('input');
  field.value = 'Winter';
  field.onkeydown({ key: 'Enter', stopPropagation() {} }); await settle();
  assert.match(said(one.talks), /^Winter/);
  assert.equal(active, button('project.list.rename: Winter'));
  button('project.remove: Winter').onclick();
  assert.equal(asked.length, 1);
  button('project.list.sure').onclick(); await settle();
  assert.deepEqual(asked, [{ talk: 'a1', title: 'Winter' }, { talk: 'a1', delete: true }]);
  assert.match(said(one.talks), /^Second/);
  assert.equal(one.seen.id, '', 'the one that was open is left');
  one.panel.onkeydown({ key: 'Escape', stopPropagation() {} });
  assert.deepEqual([one.talks.hidden, one.panel.hidden, active], [true, false, one.field]);
});

test('without a model the panel says how to get one, and names one that only writes', async () => {
  const none = await panel(async () => view(), { models: { servers: [], chosen: null } });
  assert.match(none.seen(), /^helper\.missing\.online \| helper\.connect$/);
  none.button('helper.connect').onclick();
  assert.deepEqual(none.heard, [['settings']]);
  const some = { servers: MODELS.servers, chosen: null };
  assert.match((await panel(async () => view(), { models: some })).seen(), /helper\.choose \| writer\.choose/);
  assert.match((await panel(async () => view(), { models: some, gone: 'Think' })).seen(), /helper\.gone\{"name":"Think"\} \| writer\.choose/);
  const small = await panel(async () => view(), { models: { ...MODELS, chosen: { server: 'pi', model: 'far/small', name: 'Small' } } });
  assert.match(said(small.one.places.limits), /helper\.words_only\.about\{"name":"Small"\}/);
});

test('the first language model is downloaded right in the panel', async () => {
  const card = (name, more) => ({ name, size: 5, license: 'MIT', memory: null, recommended: false, ...more });
  const library = { supported: true, needs_system: null, models: { small: card('Small'), good: card('Good', { recommended: true }) } }, models = { servers: [], chosen: null, library, pull: null };
  const { one, heard, seen, button, write } = await panel(async () => view(), { models });
  const now = (change) => { Object.assign(models, change); one.model(); };
  assert.match(seen(), /^helper\.missing \| Good \| 5 B \|  ·  \| project\.license MIT \| helper\.download \| helper\.connect$/);
  write('A song about rain');
  button('helper.download').onclick();
  assert.deepEqual(heard, [['model', { pull: 'good' }]]);
  now({ pull: { model: 'good', running: true, done: 1, total: 4 } });
  const bar = one.places.begin.querySelector('progress');
  assert.match(seen(), /Good .*25% .*compose\.stop/);
  now({ pull: { model: 'good', running: true, done: 3, total: 4 } });
  assert.equal(one.places.begin.querySelector('progress'), bar, 'only the bar moves');
  assert.equal(Number(bar.value), 0.75);
  now({ pull: { model: 'good', running: false, done: 3, total: 4, error: 'No space left' } });
  assert.match(seen(), /Good .*No space left \| helper\.download/);
  now({ pull: { model: 'small', running: true, done: 1, total: 4 } });
  assert.match(seen(), /helper\.missing \| Small .*25%/, 'one that was begun in the settings');
  now({ pull: null, chosen: { server: 'acemusic', model: 'good', name: 'Good' } });
  assert.match(seen(), /helper\.idea\.write/);
  assert.equal(one.field.value, 'A song about rain');
  // The recommended one may need more memory than there is, and so may all of them.
  library.models.good.memory = 8; now({ chosen: null });
  assert.match(seen(), /helper\.missing \| Small/);
  library.models.small.memory = 8; one.draw(true);
  assert.match(seen(), /^helper\.missing\.online/);
});

test('suggestions fit what is open and are only written into the field', async () => {
  let project = '';
  const { one, seen, asked, button } = await panel(async () => view(), { app: { sight: () => ({ project, song: 's1' }) } });
  button('helper.idea.cover{"title":"Snow"}').onclick();
  assert.equal(one.field.value, 'helper.idea.cover{"title":"Snow"}');
  assert.equal(asked.length, 0);
  project = 'p1'; one.moved();
  assert.match(seen(), /helper\.film\.1/);
  assert.doesNotMatch(seen(), /helper\.idea/);
});

test('the button in the header says that something goes on, and closing leads back to it', async () => {
  const { one, opener } = await panel(async () => view());
  one.close(); active = opener;
  await one.open();
  assert.equal(opener.attributes['aria-expanded'], 'true');
  one.panel.onkeydown({ key: 'Escape', stopPropagation() {} });
  assert.deepEqual([one.panel.hidden, active, opener.attributes['aria-expanded']], [true, opener, 'false']);
  one.take(view({ state: 'asking', asking: { ask: 1, kind: 'pay' } }));
  assert.equal(opener.dataset.state, 'asking');
});

test('a day is written short, and an hour only today', async () => {
  const { when } = await panel_, now = new Date(2026, 5, 10, 18), at = (...day) => new Date(...day).getTime() / 1000;
  assert.match(when(at(2026, 5, 10, 9, 5), 'en', now), /^9:05/);
  assert.equal(when(at(2026, 5, 9, 9, 5), 'en', now), 'Jun 9');
  assert.equal(when(at(2025, 5, 9), 'en', now), 'Jun 9, 2025');
});
