// The providers of online language models in Settings, against a service that is only a script.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { Node, parse } = require('./markup.cjs');

const root = path.resolve(__dirname, '../../..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const words = 'export const t=(k,v)=>v?k+JSON.stringify(v):k,serverText=(x)=>x,language="en";';
const asks = 'export const confirmed=async(question)=>confirm(question);';
const load = (file) => import('data:text/javascript;base64,' + Buffer.from(read(file)
  .replace('"/ask.js"', JSON.stringify('data:text/javascript,' + encodeURIComponent(asks)))
  .replace('"/steady.js"', JSON.stringify('data:text/javascript,' + encodeURIComponent(read('src/web/steady.js'))))
  .replace(/from "\/i18n\.js"/, `from ${JSON.stringify('data:text/javascript,' + encodeURIComponent(words))}`)
  .replace(/from "\/pictures\.js"/, 'from "data:text/javascript,export const size=(n)=>n+%27 B%27;"')).toString('base64'));
const module_ = load('src/web/language-providers.js'), assistant = load('src/web/local-ai.js'), videos = load('src/web/providers.js');

// What this page uses of the DOM beyond the nodes of markup.cjs.
let active = null, scrolled = 0;
const within = (box, node) => { for (let at = node; at; at = at.parentNode) if (at === box) return true; return false; };
Object.defineProperties(Node.prototype, {
  firstChild: { get() { return this.childNodes[0]; } }, lastChild: { get() { return this.childNodes.at(-1); } },
  replaceChildren: { value(...nodes) { for (const node of [...this.childNodes]) node.remove(); this.append(...nodes); } },
  insertBefore: { value(node, next) { if (next) next.before(node); else this.append(node); } },
  prepend: { value(node) { this.insertBefore(node, this.childNodes[0]); } },
  focus: { value(how) { active = this; if (!how?.preventScroll) scrolled += 1; } }, scrollIntoView: { value() {} },
});

/** The assistant, which knows these models. */
async function assistantWith(models) {
  const { LocalAi } = await assistant, helper = Object.create(LocalAi.prototype);
  return Object.assign(helper, { listeners: [], asked: 0, answered: 0, models, refresh: async () => {} });
}
const far = (...list) => ({ name: 'pi', address: 'pi', models: list.map(([id, name]) => ({ id, name, tools: true })) });

/** The part of Settings with a service in this state; `ask` answers for it and `asked` keeps what it was told. */
async function pane(answer, { helper, shared = () => undefined, changed } = {}) {
  const { LanguageProviders } = await module_;
  helper ||= await assistantWith();
  const page = new Node('div', { id: 'language-providers' }), body = new Node('body'), asked = [];
  for (const id of ['list', 'note', 'pi']) page.append(new Node('div', { id: `language-providers-${id}` }));
  active = null;
  globalThis.document = { body, createElement: (tag) => new Node(tag), getElementById: (id) => id === 'language-providers' ? page : page.children.find((one) => one.id === id),
    get activeElement() { return active && within(page, active) ? active : body; } };
  const ask = async (at, data) => { assert.equal(at, '/api/language/providers'); if (data) asked.push(data); return structuredClone(await answer(data)); };
  const one = new LanguageProviders({ ask, helper, shared, changed });
  const at = (name) => all(page).find((node) => node.dataset.at === name);
  return { one, page, asked, at, text: () => said(page) };
}
const all = (node) => node.children.flatMap((child) => [child, ...all(child)]);
const said = (node) => node.hidden ? '' : [node.text, ...node.childNodes.map(said)].filter(Boolean).join(' | ');
const rest = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); await new Promise((done) => setImmediate(done)); };
const type = (field, value) => { field.value = value; field.oninput(); };
const submit = (field) => { for (let at = field; at; at = at.parentNode) if (at.tag === 'form') return at.onsubmit({ preventDefault() {} }); };

const model = (id, chosen = true) => ({ id, name: id.toUpperCase(), vision: false, context: 1000, chosen });
const deepseek = (change) => ({ id: 'deepseek', preset: 'deepseek', name: 'DeepSeek', builtin: true, protocol: 'openai-completions', url: '', on: true, key: true, saved: true, keyless: false,
  env: 'DEEPSEEK_API_KEY', keys: 'https://far.example/keys', models: [model('chat'), model('think')], ...change });
const mine = (change) => ({ id: 'custom-1a2b3c4d', preset: null, name: 'Mine', builtin: false, protocol: 'openai-completions', url: 'http://10.0.0.8/v1', on: true, key: false, saved: false, keyless: true,
  env: '', keys: '', models: [], ...change });
const PRESETS = [{ id: 'deepseek', name: 'DeepSeek', builtin: true, protocol: 'openai-completions', url: '', keys: 'https://far.example/keys' },
  { id: 'mistral', name: 'Mistral', builtin: true, protocol: '', url: '', keys: '' }, { id: 'cloud', name: 'Cloud', builtin: false, protocol: 'openai-completions', url: 'https://cloud.example/v1', keys: '' }];
const service = (providers = [], pi = {}) => ({ pi: { pin: '1.12.0', installed: '1.12.0', own: false, supported: true, needs_system: null, size: 62, job: null, starting: false, ...pi },
  protocols: ['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai'], presets: PRESETS, providers });

test('a model is found by any of its words, and one the user chose is never lost', async () => {
  const { matching, merged, added, offered, PROTOCOLS } = await module_;
  const list = [{ id: 'far/deepseek-v3:free', name: 'DeepSeek: V3 (free)' }, { id: 'far/qwen-3', name: 'Qwen 3' }];
  assert.deepEqual(matching(list, ' free DEEPSEEK ').map(({ id }) => id), ['far/deepseek-v3:free']);
  assert.equal(matching(list, '').length, 2);
  assert.equal(matching(list, 'deepseek qwen').length, 0);
  // At first the service decides which are chosen; after that the user has.
  assert.deepEqual(merged([], [model('a')]).chosen, null);
  const again = merged([model('own'), model('a'), model('b', false), model('gone', false)], [model('a'), model('b'), model('new')]);
  assert.deepEqual([again.models.map(({ id }) => id), again.chosen], [['own', 'a', 'b', 'new'], ['own', 'a']]);
  assert.ok(again.models.every((one) => !('chosen' in one)));
  assert.deepEqual(merged([model('a', false)], [model('a')]).chosen, []);
  // At another address only what its list names is still chosen, and the service decides when nothing is left.
  assert.deepEqual(merged([model('own'), model('a'), model('b', false)], [model('a'), model('b')], true).chosen, ['a']);
  assert.deepEqual([merged([model('own')], [model('b')], true).chosen, merged([model('own')], [model('b')], true).models.length], [null, 1]);
  const long = merged([model('own'), model('m999')], Array.from({ length: 1000 }, (_, at) => model(`m${at}`)));
  assert.deepEqual([long.models.length, long.models.slice(0, 3).map(({ id }) => id), long.chosen], [1000, ['own', 'm999', 'm0'], ['own', 'm999']]);
  assert.deepEqual(added([model('a', false), model('b')], 'c').chosen, ['b', 'c']);
  assert.deepEqual(offered(service([deepseek(), mine({ preset: 'cloud' })])).map(({ id }) => id), ['mistral']);
  assert.deepEqual(Object.keys(PROTOCOLS), service().protocols);
});

test('pi is installed first, with its progress, a way to stop and another try', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state = service([], { installed: null });
  const { one, asked, at, text } = await pane(() => state);
  await one.refresh();
  assert.match(text(), /^pi · 62 B \| language_providers\.pi\.about \| project\.license ↗ \| language_providers\.pi\.install/);
  assert.equal(at('add'), undefined, 'a provider comes after it');
  state = service([], { installed: null, job: { running: true, done: 25, total: 100, error: null } });
  await at('pi').onclick(); await rest();
  assert.deepEqual(asked, [{ install: true }]);
  assert.match(text(), /25% \| compose\.stop/);
  assert.ok(at('preset:deepseek'), 'a key can be entered meanwhile');
  state.pi.job.done = 50;
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /50%/);
  // It is unpacked and tried after that, which is over too soon to be stopped.
  state.pi.job.done = 100;
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /pi\.finishing/);
  assert.doesNotMatch(text(), /100%/);
  assert.equal(at('pi').getAttribute('aria-disabled'), 'true');
  await at('pi').onclick();
  assert.equal(asked.length, 1);
  state = service([], { installed: null, job: { running: false, done: 50, total: 100, error: 'The connection broke' } });
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /The connection broke \| project\.license ↗ \| report\.retry/);
  state.pi.job = { running: true, done: 0, total: 0, error: null };
  await at('pi').onclick(); at('pi').focus();
  state = service();
  t.mock.timers.tick(1000); await rest();
  assert.equal(document.activeElement.dataset.at, 'preset:deepseek', 'what comes next has the cursor');
  assert.match(text(), /\| pi 1\.12\.0 \| language_providers\.pi\.remove$/);
  one.leave();
});

test('where pi cannot run it says so, and another pi is nobody\'s to install or remove', async () => {
  for (const [pi, expected] of [[{ installed: null, needs_system: 'Windows 11' }, /pi\.system\{"system":"Windows 11"\}/], [{ installed: null, supported: false }, /pi\.unsupported/]]) {
    const { one, at, text } = await pane(() => service([], pi));
    await one.refresh();
    assert.match(text(), expected);
    assert.equal(at('pi'), undefined);
  }
  const { one, page, at } = await pane(() => service([], { installed: null, own: true }));
  await one.refresh();
  assert.ok(at('preset:deepseek') && !at('pi'));
  assert.equal(page.children.find(({ id }) => id === 'language-providers-pi').hidden, true);
});

test('a provider that pi knows needs its key alone, which the page forgets once it is saved', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state = service();
  const { one, page, asked, at, text } = await pane((data) => data?.save ? { ...state = service([deepseek({ models: [] })], { starting: true }), saved: 'deepseek' } : state);
  await one.refresh();
  at('preset:mistral').onclick();
  assert.ok(at('key:') && !at('url:'), 'no address and no protocol');
  at('add').onclick();
  at('preset:deepseek').onclick();
  const key = at('key:');
  assert.equal(document.activeElement, key);
  assert.equal(key.type, 'password');
  const save = all(page).find((node) => node.type === 'submit');
  assert.equal(save.disabled, true);
  type(key, ' sk-test ');
  assert.equal(save.disabled, false);
  await submit(key); await rest();
  assert.deepEqual(asked, [{ save: { preset: 'deepseek', key: 'sk-test' } }]);
  assert.ok(all(page).every((node) => !String(node.value ?? '').includes('sk-test')) && key.value === '');
  assert.equal(document.activeElement.dataset.at, 'edit:deepseek');
  assert.equal(document.activeElement.getAttribute('aria-expanded'), 'true');
  assert.equal(document.activeElement.getAttribute('aria-label'), 'project.tab.edit DeepSeek');
  assert.match(text(), /pi\.version\{"version":"1\.12\.0"\}/);
  // pi starts again with the key and tells the models a moment later.
  assert.match(text(), /language_providers\.reading/);
  state = service([deepseek()]);
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /CHAT \| language_providers\.test \| THINK/);
  assert.match(text(), /providers\.on · language_providers\.models\{"n":2\}/);
  one.leave();
  assert.equal(one.state, null);
});

test('when pi does not start it says why, and starts again by hand', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state = service([deepseek({ models: [] })], { error: 'pi does not start: no answer' }), times = 0;
  const { one, asked, at, text } = await pane((data) => { times += 1; if (data?.retry) state = service([deepseek({ models: [] })], { starting: true }); return state; });
  await one.refresh();
  assert.match(text(), /^pi \| pi does not start: no answer \| report\.retry \| DeepSeek/);
  at('edit:deepseek').onclick();
  assert.match(text(), /language_providers\.unread \| report\.retry/);
  t.mock.timers.tick(5000); await rest();
  assert.equal(times, 1, 'nobody asks for ever');
  at('again').focus();
  await at('again').onclick(); await rest();
  assert.deepEqual(asked, [{ retry: true }]);
  // Its row stays while pi starts, so that nothing moves.
  assert.match(text(), /^pi \| language_providers\.reading \| report\.retry/);
  assert.equal(at('pi').getAttribute('aria-disabled'), 'true');
  await at('pi').onclick();
  assert.equal(asked.length, 1);
  state = service([deepseek({ models: [] })], { error: 'pi does not start: again' });
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /pi does not start: again/);
  await at('pi').onclick(); await rest();
  state = service([deepseek()]);
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /CHAT/);
  assert.doesNotMatch(text(), /unread|pi does not start/);
  // One that is turned off, or that has no key, has nothing to tell.
  for (const change of [{ on: false }, { key: false, saved: false }]) {
    state = service([deepseek({ models: [], ...change })]);
    await one.refresh();
    assert.doesNotMatch(text(), /unread|reading/);
  }
});

test('a refused key stays in its field for another try, and the reason stands beside the name', async () => {
  const { one, at, text } = await pane((data) => { if (data) throw Error('This is not an API key'); return service(); });
  await one.refresh();
  at('preset:deepseek').onclick();
  type(at('key:'), 'nonsense');
  await submit(at('key:')); await rest();
  assert.match(text(), /DeepSeek \| This is not an API key/);
  assert.equal(at('key:').value, 'nonsense');
});

test('a key the video models use already, or one of the environment, need not be entered again', async () => {
  const known = { ...service(), saved: 'deepseek', presets: PRESETS.map((one) => ({ ...one, env: 'DEEPSEEK_API_KEY' })) };
  for (const [state, options, expected] of [[{ ...service(), saved: 'deepseek' }, { shared: (id) => id === 'deepseek' ? { id, key: true } : undefined }, /DeepSeek \| providers\.on/],
    [known, {}, /providers\.env\{"env":"DEEPSEEK_API_KEY"\}/]]) {
    const { one, page, asked, at, text } = await pane(() => state, options);
    await one.refresh();
    at('preset:deepseek').onclick();
    assert.match(text(), expected);
    assert.equal(all(page).find((node) => node.type === 'submit').disabled, false);
    await submit(at('key:')); await rest();
    assert.deepEqual(asked, [{ save: { preset: 'deepseek' } }]);
  }
});

test('a provider is entered while pi is on its way, and its models are tested once it is there', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const running = { installed: null, job: { running: true, done: 1, total: 10, error: null } };
  let state = service([], running);
  const { one, asked, at } = await pane((data) => { if (data?.save) state = service([mine({ models: [model('a')] })], running); return { ...state, saved: 'custom-1a2b3c4d' }; });
  await one.refresh();
  at('preset:').onclick();
  type(at('url:'), 'http://10.0.0.8/v1');
  await submit(at('url:')); await rest();
  assert.equal(asked.length, 1);
  assert.ok(at('model:a') && !at('test:a'));
  state = service([mine({ models: [model('a')] })]);
  t.mock.timers.tick(1000); await rest();
  assert.ok(at('test:a'));
  one.leave();
});

test('nothing typed is lost while the rest is drawn anew', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let state = service([mine({ models: [model('a')] })], { installed: '1.9.2', job: { running: true, done: 1, total: 10, error: null } });
  const { one, at, text } = await pane(() => state);
  await one.refresh();
  at('edit:custom-1a2b3c4d').onclick();
  const name = at('name:custom-1a2b3c4d'), key = at('key:custom-1a2b3c4d');
  name.focus(); type(name, 'Another'); type(key, 'half a k');
  state = service([mine({ name: 'Mine', models: [model('a'), model('b')] })]);
  t.mock.timers.tick(1000); await rest();
  assert.match(text(), /models\{"n":2\}/);
  assert.equal(at('name:custom-1a2b3c4d'), name);
  assert.deepEqual([name.value, key.value, document.activeElement], ['Another', 'half a k', name]);
  one.leave();
});

test('an address of one\'s own: its list is fetched at once, and a model can be entered by hand', async () => {
  let state = service(), found = () => { throw Error('Mine tells no list of models'); };
  const { one, asked, at, text } = await pane((data) => {
    if (data?.find) return { ...state, found: found() };
    if (data?.save) state = service([mine({ ...state.providers[0], ...data.save, id: 'custom-1a2b3c4d', models: (data.save.models || []).map((one) => ({ ...one, chosen: !data.save.chosen || data.save.chosen.includes(one.id) })) })]);
    return { ...state, saved: 'custom-1a2b3c4d' };
  });
  await one.refresh();
  at('preset:').onclick();
  type(at('name:'), 'Mine'); type(at('url:'), ' http://10.0.0.8/v1 ');
  await submit(at('url:')); await rest();
  assert.deepEqual(asked, [{ save: { name: 'Mine', protocol: 'openai-completions', url: 'http://10.0.0.8/v1' } }, { find: 'custom-1a2b3c4d' }]);
  assert.match(text(), /Mine tells no list of models/);
  type(at('query'), 'my-model');
  assert.equal(at('add-model').disabled, false);
  await submit(at('query')); await rest();
  assert.deepEqual(asked.at(-1), { save: { id: 'custom-1a2b3c4d', models: [{ id: 'my-model', name: 'my-model' }], chosen: ['my-model'] } });
  assert.equal(at('query').value, '');
  assert.doesNotMatch(text(), /tells no list/);
  // Enter adds nothing while it only searches.
  const count = asked.length;
  type(at('query'), 'my-'); await submit(at('query')); await rest();
  assert.equal(asked.length, count);
  found = () => [model('a'), model('b')];
  await at('find').onclick(); await rest();
  assert.deepEqual([asked.at(-1).save.models.map(({ id }) => id), asked.at(-1).save.chosen], [['my-model', 'a', 'b'], ['my-model']]);
});

test('a new address keeps the key when none is entered, and says so before', async () => {
  const { one, asked, at, text } = await pane((data) => ({ ...service([mine({ key: true, saved: true, url: data?.save?.url || 'https://one.example/v1', models: [model('a')] })]), saved: 'custom-1a2b3c4d', found: [model('a')] }));
  await one.refresh();
  at('edit:custom-1a2b3c4d').onclick();
  type(at('url:custom-1a2b3c4d'), 'https://one.example/v2');
  assert.doesNotMatch(text(), /moved/);
  type(at('url:custom-1a2b3c4d'), 'https://two.example/v1');
  assert.match(text(), /language_providers\.moved/);
  type(at('key:custom-1a2b3c4d'), 'new');
  assert.doesNotMatch(text(), /moved/);
  type(at('key:custom-1a2b3c4d'), '');
  await submit(at('url:custom-1a2b3c4d')); await rest();
  assert.deepEqual(asked.slice(0, 2), [{ save: { id: 'custom-1a2b3c4d', name: 'Mine', protocol: 'openai-completions', url: 'https://two.example/v1' } }, { find: 'custom-1a2b3c4d' }]);
});

test('of a long list a part is drawn, the user picks, and the chosen ones stand first the next time', async () => {
  const { DRAWN } = await module_;
  const many = Array.from({ length: 400 }, (_, n) => model(`m-${n}`, false));
  let state = service([deepseek({ models: many })]);
  const { one, asked, at, page, text } = await pane((data) => {
    if (data?.save) state.providers[0].models = many.map((one) => ({ ...one, chosen: data.save.chosen.includes(one.id) }));
    return state;
  });
  const drawn = () => all(page).filter((node) => node.dataset.at?.startsWith('model:')).map((node) => node.dataset.at.slice(6));
  await one.refresh();
  at('edit:deepseek').onclick();
  assert.match(text(), /language_providers\.none \|.*language_providers\.many\{"n":400\}/);
  assert.equal(drawn().length, DRAWN);
  type(at('query'), 'm-39');
  assert.deepEqual(drawn(), ['m-39', ...Array.from({ length: 10 }, (_, n) => `m-39${n}`)]);
  assert.equal(at('test:m-390'), undefined, 'nothing to test before it is chosen');
  const above = () => { const [, ...parts] = all(page).find((node) => node.className === 'language-provider').children; return parts.map((node) => node.className === 'language-models' ? '' : said(node)); };
  const [before, row] = [above(), at('model:m-391')];
  assert.match(before.join(), /many\{"n":400\}/);
  Object.assign(at('model:m-390'), { checked: true }).onchange();
  assert.deepEqual(above(), before);
  // The cursor may be somewhere above, which is drawn anew when the answer is there.
  at('edit:deepseek').focus(); scrolled = 0;
  await rest();
  assert.deepEqual([above(), document.activeElement.dataset.at, scrolled], [before, 'edit:deepseek', 0], 'the list does not jump under the pointer');
  active = null;
  assert.equal(at('model:m-391'), row, 'a row that says the same is the same');
  assert.deepEqual(asked, [{ save: { id: 'deepseek', chosen: ['m-390'] } }]);
  assert.ok(at('test:m-390'));
  type(at('query'), '');
  assert.equal(drawn()[0], 'm-0', 'what is ticked stays where it is');
  at('all').onclick();
  assert.equal(drawn().length, 400);
  assert.equal(document.activeElement.dataset.at, `model:m-${DRAWN}`);
  at('edit:deepseek').onclick(); at('edit:deepseek').onclick();
  assert.equal(drawn()[0], 'm-390');
  assert.doesNotMatch(text(), /many/);
});

/** A provider with three models; what is saved waits until its turn in `waiting` comes. */
async function slowly() {
  const models = ['a', 'b', 'c'].map((id) => model(id, false)), waiting = [];
  let state = service([deepseek({ models })]);
  return { ...await pane((data) => data?.save ? new Promise((done) => waiting.push(() => { state = service([deepseek({ models: models.map((one) => ({ ...one, chosen: data.save.chosen.includes(one.id) })) })]); done(state); })) : state), waiting };
}

test('ticks made while one is being saved go together with the next', async () => {
  const { one, asked, at, text, waiting } = await slowly();
  await one.refresh();
  at('edit:deepseek').onclick();
  for (const id of ['a', 'b', 'c']) Object.assign(at(`model:${id}`), { checked: true }).onchange();
  Object.assign(at('model:b'), { checked: false }).onchange();
  assert.equal(asked.length, 1);
  waiting.shift()(); await rest();
  assert.deepEqual(asked.map(({ save }) => save.chosen), [['a'], ['a', 'c']]);
  waiting.shift()(); await rest();
  assert.equal(asked.length, 2);
  assert.match(text(), /models\{"n":2\}/);
  assert.deepEqual(['a', 'b', 'c'].map((id) => at(`model:${id}`).checked), [true, false, true]);
});

test('what was ticked is saved when Settings are closed at once, and is seen when they are opened again', async () => {
  const { one, asked, at, waiting } = await slowly();
  await one.refresh();
  at('edit:deepseek').onclick();
  for (const id of ['a', 'b']) Object.assign(at(`model:${id}`), { checked: true }).onchange();
  one.leave();
  waiting.shift()(); await rest();
  assert.deepEqual(asked.map(({ save }) => save.chosen), [['a'], ['a', 'b']]);
  assert.equal(one.state, null);
  // The answer to this one is still on its way.
  const opened = one.refresh();
  await rest();
  waiting.shift()(); await opened; await rest();
  at('edit:deepseek').onclick();
  assert.deepEqual(['a', 'b', 'c'].map((id) => at(`model:${id}`).checked), [true, true, false]);
  assert.equal(asked.length, 2);
});

test('nobody asks on once Settings are closed, also before the first answer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let times = 0, answer;
  const { one } = await pane(() => { times += 1; return new Promise((done) => { answer = done; }); });
  const opened = one.refresh();
  one.leave();
  answer(service([deepseek({ models: [] })], { starting: true })); await opened;
  assert.equal(one.state, null);
  t.mock.timers.tick(5000); await rest();
  assert.equal(times, 1);
});

test('an answer that is older than a change does not undo it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const old = service([deepseek({ models: [] })], { starting: true }), waiting = [];
  let state = old, slow = false;
  const { one, at } = await pane((data) => {
    if (data?.save) return state = service([deepseek({ on: false, models: [] })]);
    return slow ? new Promise((done) => waiting.push(done)) : state;
  });
  await one.refresh();
  slow = true;
  t.mock.timers.tick(1000); await rest();
  assert.equal(waiting.length, 1);
  await Object.assign(at('on:deepseek'), { checked: false }).onchange();
  slow = false;
  waiting.pop()(old); await rest();
  assert.equal(at('on:deepseek').checked, false);
  one.leave();

  const { LocalAi } = await assistant, helper = Object.create(LocalAi.prototype), answers = [];
  Object.assign(helper, { app: {}, asked: 0, answered: 0, showModels() {}, draw() {}, know(models) { this.models = models; }, ask: () => new Promise((done) => answers.push(done)) });
  const before = helper.refresh(), chosen = helper.change({ server: 'pi', model: 'a' });
  answers[0]('old'); await before;
  assert.equal(helper.models, undefined);
  const after = helper.refresh();
  answers[2]('newest'); await after;
  answers[1]('new'); await chosen;
  assert.equal(helper.models, 'newest');
});

test('a test tells how long the answer took, or what went wrong', async () => {
  let good = true;
  const state = service([deepseek()]);
  const { one, asked, at, text } = await pane((data) => { if (!data) return state; if (!good) throw Error('DeepSeek did not accept the API key'); return { ...state, tested: { seconds: 1.24, said: 'Hello' } }; });
  await one.refresh();
  at('edit:deepseek').onclick();
  const running = at('test:chat').onclick();
  assert.match(text(), /CHAT \| language_providers\.testing/);
  assert.equal(at('test:chat').disabled, true);
  await running;
  assert.deepEqual(asked, [{ test: { id: 'deepseek', model: 'chat' } }]);
  assert.match(text(), /CHAT \| language_providers\.works\{"seconds":"1\.2"\}/);
  assert.equal(document.activeElement.dataset.at, 'test:chat');
  good = false;
  await at('test:think').onclick();
  assert.match(text(), /THINK \| DeepSeek did not accept the API key/);
});

test('a provider is turned off at once, and removed after one question', async () => {
  let state = service([deepseek()]), sure = false;
  const questions = [];
  globalThis.confirm = (question) => { questions.push(question); return sure; };
  const { one, asked, at, page } = await pane((data) => {
    if (data?.save) state = service([deepseek({ on: data.save.on })]);
    if (data?.remove) state = service();
    return state;
  });
  await one.refresh();
  assert.equal(at('on:deepseek').getAttribute('role'), 'switch');
  await Object.assign(at('on:deepseek'), { checked: false }).onchange();
  assert.deepEqual(asked, [{ save: { id: 'deepseek', on: false } }]);
  at('edit:deepseek').onclick();
  const remove = () => all(page).find((node) => node.textContent === 'language_providers.remove' && node.tag === 'button').onclick();
  await remove();
  assert.equal(asked.length, 1);
  sure = true;
  await remove();
  assert.deepEqual(asked.at(-1), { remove: 'deepseek' });
  assert.equal(questions[1], 'language_providers.remove.sure{"name":"DeepSeek"}\nlanguage_providers.remove.key');
  assert.equal(document.activeElement.dataset.at, 'preset:deepseek');
});

/** The assistant's own part of Settings; `seen(models)` is what it shows of them. */
async function choice(models) {
  const page = new Node('div');
  for (const id of ['local-ai-about', 'local-ai-use', 'language-providers-intro', 'local-ai-models', 'local-ai-note']) page.append(new Node('div', { id }));
  for (const box of page.children) box.contains = () => false;
  globalThis.document = { createElement: (tag) => new Node(tag), getElementById: (id) => page.children.find((one) => one.id === id), activeElement: null };
  const helper = await assistantWith(models), library = { supported: true, needs_system: null, models: {} };
  const seen = (now) => { helper.know({ servers: models.servers, library, missing: null, chosen: null, ...now }); helper.showModels(); return page.children.map(said).join(' | '); };
  return { helper, seen, at: (name) => all(page).find((node) => node.dataset.at === name) };
}

test('the model in use can be chosen above the providers once there is an online one', async () => {
  const { online } = await assistant;
  assert.deepEqual(online({ id: 'far/team/big', name: 'Big · 2 · Far' }), ['Big · 2', 'Far']);
  assert.deepEqual(online({ id: 'far/team/big', name: 'Big' }), ['Big', 'far']);
  const { helper, seen, at } = await choice({ servers: [{ name: 'ACE Music', address: 'acemusic', models: [] }, far(['deepseek/chat', 'Chat · DeepSeek'], ['custom-1a2b3c4d/a', 'A · Mine'])] }), changes = [];
  helper.change = async (data) => { changes.push(data); };
  assert.match(seen(), /^helper\.about \| helper\.model \| helper\.choose \| writer\.choose/, 'none is taken without the user, who is told first of all');
  assert.deepEqual(all(at('use')).filter(({ tag }) => tag === 'optgroup').map(({ label, children }) => [label, children[0].textContent]), [['DeepSeek', 'Chat'], ['Mine', 'A']]);
  await Object.assign(at('use'), { value: '["pi","deepseek/chat"]' }).onchange();
  assert.deepEqual(changes, [{ server: 'pi', model: 'deepseek/chat' }]);
  // The row is there while pi starts, so that nothing moves when its models come. Without any it is not.
  const none = [{ name: 'ACE Music', address: 'acemusic', models: [] }];
  assert.match(seen({ servers: none, starting: true }), /^helper\.about \| helper\.model \| helper\.model\.about \| writer\.choose/);
  clearTimeout(helper.again);
  assert.equal(at('use').disabled, true);
  assert.doesNotMatch(seen({ servers: none }), /helper\.model/);
  // What went wrong is said where it was asked for.
  Object.assign(helper, { change: Object.getPrototypeOf(helper).change, ask: async () => { throw Error('no'); } });
  await helper.change({ model: 'deepseek/chat', server: 'pi' });
  assert.match(seen(), /helper\.model \| no \|/);
  await helper.change({ address: 'nonsense' });
  assert.match(seen(), /helper\.model \| helper\.choose \|.* \| no$/);
});

test('a choice stays as it was made while it is saved', async () => {
  const { LocalAi } = await assistant;
  const helper = await assistantWith({ chosen: { server: 'pi', model: 'a/one', name: 'One · A' }, missing: null, servers: [far(['a/one', 'One · A'], ['a/two', 'Two · A'])] });
  let answer;
  Object.assign(helper, { change: LocalAi.prototype.change, showModels() {}, ask: () => new Promise((done, fail) => { answer = { done, fail }; }) });
  const picked = () => helper.select().children.flatMap((group) => group.children).find((one) => one.selected)?.textContent;
  assert.equal(picked(), 'One');
  let saved = helper.change({ server: 'pi', model: 'a/two' });
  assert.equal(picked(), 'Two');
  answer.fail(Error('no')); await saved;
  assert.equal(picked(), 'One', 'it was not saved');
  saved = helper.change({ server: 'pi', model: 'a/two' });
  answer.done({ ...helper.models, chosen: { server: 'pi', model: 'a/two', name: 'Two · A' } }); await saved;
  assert.equal(picked(), 'Two');
});

test('a model that was chosen and is gone is named, and nothing is promised without one', async () => {
  const { helper, seen } = await choice({ servers: [far(['deepseek/chat', 'Chat · DeepSeek'])], chosen: { server: 'pi', model: 'deepseek/think', name: 'Think · DeepSeek' } });
  assert.match(seen({ chosen: helper.models.chosen }), /^helper\.online\.about\{"name":"DeepSeek"\}/);
  // The name is known from before; without it the id has to do.
  assert.match(seen({ missing: 'deepseek/think' }), /^helper\.about \| .*helper\.model \| helper\.gone\{"name":"Think"\} \| writer\.choose/);
  seen({ missing: 'far/team/big' });
  assert.equal(helper.gone, 'team/big');
  assert.match(seen({ servers: [], missing: 'far/big' }), /helper\.gone\{"name":"big"\}/);
  assert.match(seen({ chosen: { server: 'http://127.0.0.1:11434', model: 'a', name: 'a' } }), /^helper\.local\.about/);
  assert.match(seen({ chosen: { server: 'http://10.0.0.8:8080', model: 'a', name: 'a' } }), /^helper\.online\.about\{"name":"10\.0\.0\.8:8080"\}/);
});

test('whatever ends the model in use says so before', async () => {
  const helper = await assistantWith({ missing: null, chosen: { server: 'pi', model: 'deepseek/chat', name: 'Chat · DeepSeek' }, servers: [far(['deepseek/chat', 'Chat · DeepSeek'])] });
  const questions = [], ends = 'language_providers.in_use{"name":"Chat"}';
  globalThis.confirm = (question) => { questions.push(question); return false; };
  const { one, asked, at, page } = await pane(() => service([deepseek(), mine({ models: [model('a')] })]), { helper });
  await one.refresh();
  await Object.assign(at('on:deepseek'), { checked: false }).onchange();
  assert.equal(at('on:deepseek').checked, true);
  at('edit:deepseek').onclick();
  await Object.assign(at('model:chat'), { checked: false }).onchange();
  assert.equal(at('model:chat').checked, true);
  await all(page).find((node) => node.textContent === 'language_providers.remove' && node.tag === 'button').onclick();
  await at('uninstall').onclick();
  assert.deepEqual(questions, [`language_providers.off.sure{"name":"DeepSeek"}\n${ends}`, 'language_providers.untick.sure{"name":"CHAT"}',
    `language_providers.remove.sure{"name":"DeepSeek"}\nlanguage_providers.remove.key\n${ends}`, `language_providers.pi.sure\n${ends}`]);
  assert.equal(asked.length, 0);
  // Nothing else needs a question.
  Object.assign(at('model:think'), { checked: false }).onchange();
  await Object.assign(at('on:custom-1a2b3c4d'), { checked: false }).onchange(); await rest();
  assert.deepEqual([questions.length, asked.length], [4, 2]);
});

test('what went wrong with pi is said although it has no row', async () => {
  globalThis.confirm = () => true;
  const { one, page, at, text } = await pane((data) => { if (data?.uninstall) throw Error('pi could not be removed'); return service([deepseek()]); });
  await one.refresh();
  await at('uninstall').onclick();
  assert.equal(page.children[1].textContent, 'pi could not be removed');
  assert.equal(document.activeElement.dataset.at, 'uninstall');
  // Without pi the row says it.
  const other = await pane((data) => { if (data) throw Error('Not enough space'); return service([], { installed: null }); });
  await other.one.refresh();
  await other.at('pi').onclick();
  assert.match(other.text(), /Not enough space/);
  assert.equal(other.page.children[1].textContent, '');
});

test('a provider that has the same key as one of videos: each hears of the other', async () => {
  let state = service([deepseek()]), heard = 0;
  const { one, at } = await pane((data) => { if (data?.save) state = service([deepseek()]); return { ...state, saved: 'deepseek' }; }, { shared: (id) => id === 'deepseek' ? { id, key: true } : undefined, changed: () => { heard += 1; } });
  await one.refresh();
  at('edit:deepseek').onclick();
  type(at('key:deepseek'), 'another'); await submit(at('key:deepseek'));
  assert.equal(heard, 1);
  assert.equal(await one.both('deepseek'), 'language_providers.remove.both');
  assert.equal(await one.both('replicate'), '');
  // Its key was removed above.
  state = service([deepseek({ key: false, saved: false, models: [] })]);
  one.again(); await rest();
  assert.match(said(one.list), /DeepSeek \| language_providers\.no_key/);
  one.leave(); one.again(); await rest();
  assert.equal(one.state, null);

  const { Providers } = await videos;
  const boxes = {}, sent = [], questions = [];
  active = null;
  globalThis.document = { createElement: (tag) => new Node(tag), getElementById: (id) => (boxes[id] ??= new Node('div', { id })) };
  globalThis.confirm = (question) => { questions.push(question); return questions.length > 1; };
  let key = true, told = 0;
  const video = (id, name, more) => ({ id, name, models: ['Clip'], key: false, saved: false, keys: '', prices: '', ...more });
  const above = new Providers({ ask: async (at, data) => { if (data) { sent.push(data); key = Boolean(data.key); } return { providers: [video('fal', 'fal.ai'), video('openrouter', 'OpenRouter', { key, saved: key })] }; }, close() {}, changed: () => { told += 1; }, both: async (id) => id === 'openrouter' ? 'both use it' : '' });
  await above.refresh();
  const list = boxes['providers-list'], button = (id, words) => all(list).filter((node) => node.tag === 'button').find((node) => node.textContent === words && (!id || node.getAttribute('aria-label')?.endsWith(id)));
  button('OpenRouter', 'providers.change').onclick();
  await button('', 'providers.remove').onclick();
  assert.deepEqual([sent.length, questions], [0, ['both use it']]);
  await button('', 'providers.remove').onclick();
  assert.deepEqual([sent, told], [[{ provider: 'openrouter', key: '' }], 1]);
  assert.ok(within(list, active), 'the cursor stays in this part');
  // What is typed here stays when a key is saved below.
  button('fal.ai', 'providers.enter').onclick();
  const field = all(list).find((node) => node.tag === 'input');
  type(field, 'half a k');
  key = true;
  await above.again();
  assert.equal(all(list).find((node) => node.tag === 'input'), field);
  assert.equal(field.value, 'half a k');
  assert.match(said(list), /OpenRouter \| Clip \| providers\.on/);
  above.leave(); await above.again();
  assert.equal(list.childElementCount, 0);
});

test('the list is fetched from the provider as the form has it', async () => {
  let state = service([mine({ models: [model('a')] })]), refuse = false, found = ['a', 'b'];
  const { one, asked, at, text } = await pane((data) => {
    if (data?.save && refuse) throw Error('This is not an address');
    if (data?.save) { const { models, chosen, ...rest } = data.save; state = service([mine({ ...state.providers[0], ...rest, ...(models ? { models: models.map((one) => ({ ...one, chosen: !chosen || chosen.includes(one.id) })) } : {}) })]); }
    return { ...state, saved: 'custom-1a2b3c4d', ...(data?.find ? { found: found.map((id) => model(id)) } : {}) };
  });
  await one.refresh();
  at('edit:custom-1a2b3c4d').onclick();
  await at('find').onclick(); await rest();
  assert.deepEqual(asked.map((body) => Object.keys(body)[0]), ['find', 'save'], 'nothing to save first');
  asked.length = 0;
  type(at('key:custom-1a2b3c4d'), 'new');
  type(at('query'), 'b');
  await at('find').onclick(); await rest();
  assert.deepEqual(asked[0], { save: { id: 'custom-1a2b3c4d', name: 'Mine', protocol: 'openai-completions', url: 'http://10.0.0.8/v1', key: 'new' } });
  assert.deepEqual(asked.slice(1).map((body) => Object.keys(body)[0]), ['find', 'save']);
  assert.equal(at('key:custom-1a2b3c4d').value, '');
  assert.equal(at('query').value, 'b', 'a search goes on');
  // Nothing is asked of the old address when the new one is refused.
  asked.length = 0; refuse = true;
  type(at('url:custom-1a2b3c4d'), 'nonsense');
  await at('find').onclick(); await rest();
  assert.equal(asked.length, 1);
  assert.match(text(), /This is not an address/);
  assert.deepEqual([at('url:custom-1a2b3c4d').value, at('find').disabled], ['nonsense', false]);
  // At another address the models are others.
  asked.length = 0; refuse = false; found = ['c', 'd'];
  type(at('url:custom-1a2b3c4d'), 'http://10.0.0.9/v1');
  await submit(at('url:custom-1a2b3c4d')); await rest();
  assert.deepEqual([asked.at(-1).save.models.map(({ id }) => id), asked.at(-1).save.chosen], [['c', 'd'], null]);
});

test('a slow answer leaves alone what was opened meanwhile', async () => {
  let answer, state = service();
  const { one, page, at, text } = await pane((data) => data?.save ? new Promise((done, fail) => { answer = { done, fail }; }) : state);
  await one.refresh();
  at('preset:deepseek').onclick();
  type(at('key:'), 'one');
  let saved = submit(at('key:'));
  assert.equal(all(page).find((node) => node.type === 'submit').disabled, true);
  at('add').onclick(); at('preset:mistral').onclick();
  const key = at('key:');
  key.focus(); type(key, 'two');
  answer.done({ ...state = service([deepseek()]), saved: 'deepseek' }); await saved; await rest();
  assert.match(text(), /DeepSeek \| providers\.on.*Mistral/);
  assert.deepEqual([at('key:'), key.value, document.activeElement], [key, 'two', key]);
  // What was refused meanwhile is said by its name.
  saved = submit(key);
  at('add').onclick(); at('preset:cloud').onclick();
  answer.fail(Error('This is not an API key')); await saved; await rest();
  assert.match(page.children[1].textContent, /Mistral.*This is not an API key/);
  assert.doesNotMatch(said(one.list), /This is not an API key/);
});

test('a provider is found by its other names, and Enter takes the only one', async () => {
  const more = Array.from({ length: 12 }, (_, n) => ({ id: `more-${n}`, name: `More ${n}`, builtin: true, protocol: '', url: '', keys: '' }));
  const { one, at } = await pane(() => ({ ...service(), presets: [...PRESETS, { ...PRESETS[1], id: 'dashscope', name: 'Bailian', also: ['qwen', '千问'] }, ...more] }));
  await one.refresh();
  const enter = () => at('search')?.onkeydown({ key: 'Enter', preventDefault() {} });
  type(at('search'), 'more'); enter();
  assert.ok(at('search'), 'several are found');
  type(at('search'), '千问');
  assert.deepEqual([at('preset:dashscope').hidden, at('preset:deepseek').hidden, at('preset:').hidden], [false, true, false]);
  enter();
  assert.equal(document.activeElement.dataset.at, 'key:');
});

test('a provider whose settings cannot be read can only be removed', async () => {
  let state = service([deepseek({ error: 'The settings of this provider cannot be read', on: false, models: [], protocol: '' })]);
  globalThis.confirm = () => true;
  const { one, asked, at, text } = await pane((data) => { if (data?.remove) state = service(); return state; });
  await one.refresh();
  assert.match(text(), /DeepSeek \| The settings of this provider cannot be read \| visuals\.media\.away/);
  assert.deepEqual([at('on:deepseek'), at('edit:deepseek')], [undefined, undefined]);
  await at('remove:deepseek').onclick();
  assert.deepEqual(asked, [{ remove: 'deepseek' }]);
  assert.ok(at('preset:deepseek'));
});

test('a provider that was removed in another window is gone here too', async () => {
  let state = service([deepseek(), mine()]);
  const { one, page, at } = await pane((data) => { if (data) { state = service([mine()]); throw Error('Unknown provider: deepseek'); } return state; });
  await one.refresh();
  at('edit:deepseek').onclick();
  await Object.assign(at('on:deepseek'), { checked: false }).onchange();
  assert.equal(at('edit:deepseek'), undefined);
  assert.equal(page.children[1].textContent, 'Unknown provider: deepseek');
});

test('Settings are filled again when they are opened again', async () => {
  const app = read('src/web/app.js'), slice = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)));
  const page = read('src/web/index.html'), start = page.indexOf('<dialog id="settings-dialog"');
  const root = parse(page.slice(start, page.indexOf('</dialog>', start) + 9).replace(/<hr[^>]*>/g, '')), boxes = {};
  const $ = (id) => (boxes[id] ??= all(root).find((node) => node.id === id) || new Node('div'));
  const filled = [], dialog = $('settings-dialog');
  dialog.showModal = () => { dialog.open = true; };
  for (const tab of root.querySelectorAll('[data-settings]')) tab.scrollIntoView = () => {};
  dialog.querySelector = () => ({});
  const part = (name) => ({ refresh: async () => { filled.push(name); }, know: async () => { filled.push('keys'); }, want(model) { this.wanted = model; } });
  const context = vm.createContext({ $, Boolean, document: { querySelector: () => ({}), querySelectorAll: (at) => root.querySelectorAll(at) }, stepThrough() {}, optionTabs: [], pets: null,
    providers: part('videos'), languageProviders: part('language models'), localAi: part('assistant'), assistants: part('others'),
    showDownloadSource() {}, refreshRuntime() {}, showAudioEngines: async () => {}, launchPlan: null, showPictureVersions: async () => {}, showLogs() {}, error() {} });
  vm.runInContext(slice('function openProviders(', '$("settings-dialog").addEventListener("close"') + slice('const settingsTabs=', 'stepThrough(settingsTabs') + slice('$("settings-open").onclick=', '// The desktop client opens')
    + 'this.open = openProviders; this.show = showSettingsPane;', context);
  // The online language models are with the assistants, and know the keys of the video models.
  const mine = ['keys', 'assistant', 'language models', 'others'];
  assert.ok(all($('settings-assistants')).includes($('language-providers')));
  context.show('assistants');
  assert.deepEqual(filled.splice(0), mine);
  $('settings-open').onclick();
  assert.deepEqual(filled.splice(0), mine);
  assert.equal($('settings-assistants').hidden, false);
  // Somebody who came for the key of one model sees that alone, and it is filled once.
  context.open('Clip');
  assert.deepEqual(filled.splice(0), ['videos']);
  assert.doesNotMatch(app, /\$\("settings-open"\)\.click\(\); showSettingsPane/);
});

test('every word of this part is there', () => {
  const texts = read('src/web/i18n.js');
  for (const [, key] of read('src/web/language-providers.js').matchAll(/\bsay\((?:[\w.()]+ \? )?"([\w.]+)"/g)) assert.equal(texts.split(`"language_providers.${key}"`).length, 3, key);
  for (const key of ['remove.key', 'remove.shared', 'finding', 'find', 'key.optional']) assert.ok(texts.includes(`"language_providers.${key}"`), key);
});
