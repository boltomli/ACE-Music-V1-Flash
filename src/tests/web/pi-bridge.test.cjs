// The extension that daemon/pi.rs loads into pi, with a stand-in for what pi gives an extension.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {pathToFileURL} = require('node:url');

const bridge = import(pathToFileURL(path.resolve(__dirname, '../../crates/acemusic/src/daemon/pi-bridge.mjs')));
const KEY = 'sk-"quoted"-key';
const place = {name: 'place', description: 'Put it there', inputSchema: {type: 'object', properties: {what: {type: 'string'}}}};
const look = {name: 'look', description: 'See it', inputSchema: {type: 'object'}};

/** pi with the bridge in it. `answer` is what the service says to a dialog. */
async function started(answer) {
  Object.assign(process.env, {ACEMUSIC_KEY_FAR: KEY, ACEMUSIC_KEY_NONE: ''});
  const pi = {tools: {}, hooks: {}, active: null, asked: [], noted: []};
  const context = {ui: {
    input: async (title, text) => { pi.asked.push([title, text]); return answer(title, text); },
    notify: (text) => { pi.noted.push(text); },
  }};
  (await bridge).default({
    registerTool: (tool) => { pi.tools[tool.name] = tool; },
    on: (name, act) => { assert(!pi.hooks[name], name); pi.hooks[name] = act; },
    setActiveTools: (names) => {
      for (const name of names) if (!pi.tools[name]) throw new Error(`Unknown tool ${name}`);
      pi.active = names;
    },
  });
  pi.tell = (name, event = {}) => pi.hooks[name]({type: name, ...event}, context);
  pi.call = (name, given) => pi.tools[name].execute('c1', given, undefined, undefined, context);
  return pi;
}

test('Every request has its own rules and tools, and the service hears that the bridge is there', async () => {
  const requests = [{rules: 'Be kind.', tools: [place, look]}, {rules: 'Write.', tools: []}];
  const pi = await started(() => JSON.stringify(requests.shift()));
  // There are none before the service gives them.
  assert.deepEqual(pi.tools, {});
  pi.tell('session_start');
  assert.deepEqual(pi.noted, ['acemusic.ready']);
  assert.deepEqual(await pi.tell('input', {text: 'Hello'}), {action: 'continue'});
  assert.deepEqual(pi.active, ['place', 'look']);
  assert.deepEqual(Object.values(pi.tools).map((tool) => [tool.name, tool.defaultActive, tool.executionMode]), [['place', false, 'sequential'], ['look', false, 'sequential']]);
  assert.equal(pi.tools.place.parameters.properties.what.type, 'string');
  assert.deepEqual(await pi.tell('before_agent_start'), {systemPrompt: 'Be kind.'});
  // What is said meanwhile belongs to the same request.
  assert.deepEqual(await pi.tell('input', {text: 'Louder', streamingBehavior: 'steer'}), {action: 'continue'});
  await pi.tell('input', {text: 'A song'});
  assert.deepEqual([pi.active, await pi.tell('before_agent_start')], [[], {systemPrompt: 'Write.'}]);
  assert.deepEqual(pi.asked.map(([title]) => title), ['acemusic.request', 'acemusic.request']);
});

test('pi is told where the skills of the user are, and the model only what each is for', async () => {
  const request = {rules: 'Be kind.', tools: [{name: 'read_skill', description: 'Read', inputSchema: {type: 'object'}}]};
  const requests = [request, {rules: 'Write.', tools: []}, request], pi = await started(() => JSON.stringify(requests.shift()));
  process.env.ACEMUSIC_SKILLS = path.join(__dirname, 'nothing-here');
  assert.deepEqual(await pi.tell('resources_discover'), {}, 'there is no folder before the first one is added');
  process.env.ACEMUSIC_SKILLS = __dirname;
  assert.deepEqual(await pi.tell('resources_discover'), {skillPaths: [__dirname]});
  const skills = [{name: 'lofi', description: 'Slow\n beats', filePath: '/secret/lofi/SKILL.md'}, {name: 'hidden', description: 'Only by hand', disableModelInvocation: true}];
  await pi.tell('input', {text: 'A song'});
  const {systemPrompt} = await pi.tell('before_agent_start', {systemPromptOptions: {skills}});
  assert.match(systemPrompt, /^Be kind\.\n\n# Skills the user has added\n[^\n]*read_skill[^\n]*\n- lofi: Slow beats$/);
  // The form for a song has no tool to read them with.
  await pi.tell('input', {text: 'Words'});
  assert.deepEqual(await pi.tell('before_agent_start', {systemPromptOptions: {skills}}), {systemPrompt: 'Write.'});
  await pi.tell('input', {text: 'Again'});
  assert.deepEqual(await pi.tell('before_agent_start', {systemPromptOptions: {skills: []}}), {systemPrompt: 'Be kind.'});
  delete process.env.ACEMUSIC_SKILLS;
});

test('Nothing is sent when the service gives no rules', async () => {
  const answers = {
    'it was stopped': () => undefined,
    'pi is ending': () => { throw new Error('closed'); },
    'it is no JSON': () => '{',
    'it has no tools': () => JSON.stringify({rules: 'Be kind.'}),
  };
  for (const [why, answer] of Object.entries(answers)) {
    const pi = await started(answer);
    assert.deepEqual(await pi.tell('input', {text: 'Hello'}), {action: 'handled'}, why);
  }
});

test('A tool runs in the service, and what went wrong there is an error for the model', async () => {
  const answers = [{rules: '', tools: [place, look]}, {text: 'Done'}, {text: 'The picture follows.', picture: 'AAAA'}, {error: 'There is no clip x'}, {text: 'Wait', last: true}, {error: 'Not now', last: true}];
  const pi = await started(() => answers.length ? JSON.stringify(answers.shift()) : undefined);
  await pi.tell('input', {text: 'Hello'});
  assert.deepEqual((await pi.call('place', {what: 'Hi'})).content, [{type: 'text', text: 'Done'}]);
  assert.deepEqual(pi.asked.slice(1), [['acemusic.call', JSON.stringify({id: 'c1', name: 'place', given: {what: 'Hi'}})]]);
  assert.deepEqual((await pi.call('look', {})).content[1], {type: 'image', data: 'AAAA', mimeType: 'image/jpeg'});
  await assert.rejects(pi.call('place', {}), /There is no clip x/);
  // pi ends the request only when a tool says so, which an error cannot.
  for (const text of ['Wait', 'Not now']) assert.deepEqual(await pi.call('place', {}), {content: [{type: 'text', text}], details: undefined, terminate: true});
  await assert.rejects(pi.call('place', {}), /Stopped by the user/);
});

test('An answer that came to the limit of the model stays, and is told to the user', async () => {
  const pi = await started(() => undefined);
  const cut = (...content) => pi.tell('message_end', {message: {role: 'assistant', content, stopReason: 'length'}});
  const thought = {type: 'thinking', thinking: 'Hm'}, words = {type: 'text', text: 'Verse one'}, call = {type: 'toolCall', name: 'place'};
  assert.deepEqual((await cut(thought, words)).message, {role: 'assistant', content: [thought, words], stopReason: 'stop'});
  assert.deepEqual(pi.noted, ['acemusic.cut']);
  for (const content of [[], [thought], [thought, {type: 'text', text: ' '}]]) {
    const {message} = await cut(...content);
    assert.deepEqual([message.stopReason, /its limit/.test(message.errorMessage)], ['error', true]);
  }
  // pi has the model write a call anew that broke off.
  assert.equal(await cut(words, call), undefined);
  assert.equal(pi.noted.length, 1);
});

test('Of the pictures in a conversation the model sees only the newest', async () => {
  const pi = await started(() => undefined);
  const text = {type: 'text', text: 'The picture follows.'}, seen = {role: 'toolResult', content: [text, {type: 'image', data: 'AAAA'}]};
  const messages = [{role: 'user', content: 'Look'}, seen, {role: 'assistant', content: []}, seen, {role: 'toolResult', content: [text]}];
  const {messages: told} = await pi.tell('context', {messages});
  assert.deepEqual(told, [messages[0], {role: 'toolResult', content: [text]}, ...messages.slice(2)]);
  assert.equal(messages[1].content.length, 2);
});

test('How things stand is told once, beside what the user said last', async () => {
  const pi = await started(() => undefined);
  const line = '(From ACE Music, not from the user: how things stand now.)', user = (content) => ({role: 'user', content});
  const parts = (text) => user([{type: 'text', text}, {type: 'image', data: 'AAAA'}]);
  const retold = '(From ACE Music, not from the user: this was said in this conversation before.)\nUser: Hello\n(That was before.)\nAnd now?';
  const said = {role: 'assistant', content: [{type: 'text', text: `I read ${line}`}]};
  const messages = [user(`${retold}\n\n${line}\nNo project is open.`), said, parts(`Look\n\n${line}\nThe project a is open.`), user(`Shorter\n\n${line}\nThe project b is open.`), said, user('Louder')];
  const before = JSON.stringify(messages);
  const {messages: told} = await pi.tell('context', {messages});
  assert.deepEqual(told, [user(retold), said, parts('Look'), ...messages.slice(3)]);
  assert.equal(JSON.stringify(messages), before);
});

test('A key that a provider repeats does not get into the file of the conversation', async () => {
  const pi = await started(() => undefined);
  const refused = {role: 'assistant', content: [], stopReason: 'error', errorMessage: `401 Wrong key ${KEY}, ${KEY}`,
    diagnostics: [{type: 'far', timestamp: 1, error: {message: `no ${KEY}`}}]};
  const {message} = await pi.tell('message_end', {message: refused});
  assert(!JSON.stringify(message).includes('quoted'));
  assert.deepEqual(message, {...refused, errorMessage: '401 Wrong key …, …', diagnostics: [{type: 'far', timestamp: 1, error: {message: 'no …'}}]});
  // What has none stays as it is, and so does every other message.
  const busy = {role: 'assistant', content: [], stopReason: 'error', errorMessage: 'busy'};
  assert.equal(JSON.stringify((await pi.tell('message_end', {message: busy})).message), JSON.stringify(busy));
  assert.equal(await pi.tell('message_end', {message: {role: 'user', content: 'Hello'}}), undefined);
});
