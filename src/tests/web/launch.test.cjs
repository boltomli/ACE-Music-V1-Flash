// Run the settings form against the launch and service replies it edits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { Node, parse } = require('./markup.cjs');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/app.js'), 'utf8');
const html = fs.readFileSync(path.resolve(__dirname, '../../web/index.html'), 'utf8');
const optionTable = import('data:text/javascript;base64,' + fs.readFileSync(path.resolve(__dirname, '../../web/song-options.js')).toString('base64'));
const settings = source.slice(source.indexOf('const LAUNCH_SWITCHES='), source.indexOf('function runtimeFacts()'));

function context() {
  const fields = new Map();
  return vm.createContext({
    document: {
      querySelector: () => ({ value: 'manual' }),
      querySelectorAll: () => [],
    },
    $(key) {
      if (!fields.has(key)) fields.set(key, { value: '', addEventListener() {} });
      return fields.get(key);
    },
  });
}

test('manual edits preserve hidden choices without saving environment overrides', () => {
  const page = context();
  page.launch = {
    recommended: { runtime: 'vllm', low_vram: false },
    applied: { low_vram: true },
    saved: { mode: 'manual', with_drafter: false, compile_audio: true, kv_cache_memory_bytes: 2 ** 30 },
  };
  vm.runInContext(settings + '\nlaunchPlan=launch; fillLaunch(savedChoices(launch));', page);
  page.$('launch-loop-depth').value = '2';
  const save = () => vm.runInContext('launchChoices()', page);
  assert.equal(save().with_drafter, false);
  assert.equal(save().compile_audio, true);
  assert.equal(save().low_vram, false);
  assert.equal(save().kv_cache_memory_bytes, 2 ** 30);
  page.$('launch-kv_cache_mib').value = '';
  assert.equal('kv_cache_memory_bytes' in save(), false);
  page.document.querySelector = () => ({ value: 'auto' });
  page.document.querySelector = () => ({ value: 'off' });
});

test('CLI vLLM budgets take precedence and warn only when the value changed', () => {
  const page = context();
  vm.runInContext(settings, page);
  const launch = {
    saved: { mode: 'manual', gpu_memory_utilization: 0.5, kv_cache_memory_bytes: 2 ** 30 },
    applied: {},
  };
  const actual = page.appliedChoices(launch, {
    'gpu-memory-utilization': '0.50',
    'kv-cache-memory-bytes': String(2 ** 29),
  });
  assert.equal(actual.kv_cache_memory_bytes, 2 ** 29);
  assert.deepEqual(Array.from(page.overriddenChoices(launch, actual)), ['kv_cache_memory_bytes']);
});

test('ACE-Step has one selector and keeps both Flash tuning and CLI overrides', () => {
  const page = context();
  page.launch = {saved:{mode:'manual',precision:'int8',loop_depth:2}};
  page.DESKTOP_CLIENT = false;
  page.t = (key)=>key;
  page.$('directories-note').dataset = {};
  page.$('launch-step').querySelectorAll = () => [];
  const radios=['flash','ace-step-1.5','ace-step-1.0','yue2'].map(value=>({value}));
  page.document.querySelectorAll = selector => selector.includes('generation-model') ? radios : [];
  vm.runInContext(settings + '\nlaunchPlan=launch; showGenerationModel(launch);', page);
  const model=page.$('launch-model');
  assert.equal(model.value, 'flash');
  assert.equal(radios[0].checked, true);
  radios[1].checked=true;
  radios[1].onchange();
  assert.equal(model.value, 'ace-step-1.5');
  assert.equal(page.$('launch-flash').hidden, true);
  const save=()=>vm.runInContext('launchChoices()', page);
  assert.equal(save().step_lm, '4B');
  assert.equal(save().step_dit, 'xl-sft');
  assert.equal(save().step_vae, 'official');
  page.$('launch-step-vae').value='scragvae';
  model.onchange();
  assert.equal(save().step_vae, 'scragvae');
  assert.match(page.$('step-install').textContent,/--step-vae scragvae$/);
  page.$('launch-step-vae').value='official';
  assert.equal(save().precision, 'int8');
  for (const size of ['2B','4B']) for (const variant of ['sft','turbo']) {
    page.$('launch-step-size').value=size;
    page.$('launch-step-variant').value=variant;
    model.onchange();
    const dit=(size==='4B'?'xl-':'')+variant;
    assert.equal(save().step_dit, dit);
    assert.ok(page.$('step-install').textContent.endsWith('--step-dit '+dit));
  }
  model.value='yue2';
  model.onchange();
  assert.equal(save().model,'yue2');
  assert.equal(page.$('launch-native').hidden,false);
  assert.equal(page.$('launch-step').hidden,true);
  assert.equal(page.$('launch-flash').hidden,true);
  model.value='ace-step-1.0';
  model.onchange();
  assert.equal(save().model,'ace-step-1.0');
  assert.equal(page.$('launch-step10').hidden,false);
  assert.equal(page.$('launch-native').hidden,true);
  assert.equal(page.$('launch-step').hidden,true);
  assert.equal(page.$('launch-flash').hidden,true);
  page.launch.model_source='cli';
  vm.runInContext('showGenerationModel(launch)',page);
  assert.equal(model.disabled,true);
  assert.ok(radios.every(radio=>radio.disabled));
  assert.equal(save().model,undefined);
});

test('the composer identifies the running model independently of pending settings', () => {
  const page = context();
  page.lastInfo = { model: 'flash' };
  const button = page.$('generation-model');
  const details = page.$('model-details');
  const licenses = page.$('model-license-links');
  licenses.dataset = {};
  licenses.replaceChildren = (...items) => { licenses.items = items; };
  page.document.createElement = () => ({});
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../desktop/launcher/licenses.js'), 'utf8'), page);
  button.setAttribute = (key, value) => { button[key] = value; };
  const panel = page.$('model-switcher');
  panel.hidden = true;
  page.$('installed-models').replaceChildren = () => {};
  page.t = key => key;
  page.api = async () => ({ json: () => ({ model_source:'cli' }) });
  const model = source.slice(source.indexOf('function generationModel('), source.indexOf('const wholeSongModel='));
  vm.runInContext(model, page);
  page.showRunningModel({readiness:'warming'});
  assert.equal(button.hidden, true);
  page.showRunningModel({readiness:'ready', lm_backend:'mlx', audio_backend:'mlx', flash_precision:'4-bit'});
  assert.equal(button.textContent, 'Flash');
  assert.match(licenses.items[0].href, /Flash\/blob\/main\/LICENSE$/);
  button.onclick();
  assert.equal(details.textContent, 'Flash LM → DiT → Decoder · MLX · 4-bit');
  assert.equal(button['aria-expanded'], 'true');
  page.showRunningModel({readiness:'ready'});
  assert.equal(button.textContent, 'Flash');
  assert.ok(details.textContent.includes('DiT'));
  assert.equal(panel.hidden, false);
  button.onclick();
  assert.equal(panel.hidden, true);
  for (const [id, label] of [['yue2','YuE2'],['ace-step-1.0','ACE-Step 1.0']]) {
    page.showRunningModel({model:id});
    assert.equal(button.textContent, label);
  }
  for (const xl of [false,true]) for (const variant of ['SFT','Turbo']) {
    const dit = (xl ? 'xl-' : '') + variant.toLowerCase();
    page.showRunningModel({model:'ace-step-1.5', step_dit:dit, step_lm:'0.6B'});
    assert.equal(button.textContent, 'ACE-Step 1.5' + (xl ? ' XL' : '') + ' · ' + variant);
    assert.ok(details.textContent.startsWith('0.6B LM → ' + (xl ? '4B' : '2B')));
  }
  page.showRunningModel({ model:'audiocpp', family:'kokoro_tts', audiocpp:'kokoro', audio_kind:'tts' });
  assert.match(licenses.items[0].href, /audio\.cpp\/blob\/[a-f0-9]{40}\/LICENSE$/);
  assert.match(licenses.items[1].href, /#kokoro_tts$/);
  assert.match(licenses.items[2].href, /espeak-ng/);
});

test('LoRA uses the running model for discovery and retains tuning on load and unload', async () => {
  const page = context();
  const saved = { mode: 'manual', model: 'yue2', precision: 'int8', lora: '/private/a.safetensors', lora_scale: 0.75 };
  const requests = [];
  let restarts = 0;
  Object.assign(page, {
    lastInfo: {model: 'yue2'}, t: key => key, serverText: String,
    reloadAfterRestart() { restarts++; },
    async api(route, data) {
      if (route === '/api/launch') return { json: () => ({saved}) };
      assert.equal(route, '/api/settings');
      if (data) requests.push(data.launch);
      return { json: () => ({ models: '/models', audio: '/audio' }) };
    },
  });
  page.$('lora-dialog').showModal = () => {};
  page.$('lora-path').focus = () => {};
  vm.runInContext(source.slice(source.indexOf('function generationModel('), source.indexOf('const wholeSongModel=')), page);
  await page.$('lora-open').onclick();
  const link = new URL(page.$('lora-community').href);
  assert.equal(link.searchParams.get('search'), 'YuE2 LoRA');
  assert.equal(page.$('lora-path').value, saved.lora);
  assert.equal(page.$('lora-scale').value, 0.75);
  page.$('lora-path').value = ' /new/style.safetensors ';
  page.$('lora-scale').value = '0.5';
  await page.$('lora-form').onsubmit({ preventDefault() {} });
  assert.deepEqual({...requests[0]}, {...saved, lora: '/new/style.safetensors', lora_scale: 0.5});
  await page.$('lora-open').onclick();
  await page.$('lora-remove').onclick();
  assert.equal(requests[1].lora, null);
  assert.equal('lora_scale' in requests[1], false);
  assert.equal(requests[1].precision, 'int8');
  assert.equal(restarts, 2);

  page.lastInfo = { model: 'ace-step-1.5', step_dit: 'xl-sft' };
  await page.$('lora-open').onclick();
  const xl = new URL(page.$('lora-community').href);
  assert.equal(xl.searchParams.get('search'), 'acestep-1.5-xl-sft LoRA');
});

test('Flash loads an LM and a DiT LoRA from one dialog, and an empty path unloads', async () => {
  const page = context();
  let saved = {};
  const requests = [];
  Object.assign(page, {
    lastInfo: {model: 'flash', audio_backend: 'pytorch'}, t: key => key, serverText: String, reloadAfterRestart() {},
    async api(route, data) {
      if (route === '/api/launch') return { json: () => ({saved}) };
      if (data) requests.push({...data.launch});
      return { json: () => ({ models: '/models', audio: '/audio' }) };
    },
  });
  page.$('lora-dialog').showModal = () => {};
  page.$('lora-path').focus = () => {};
  vm.runInContext(source.slice(source.indexOf('function generationModel('), source.indexOf('const wholeSongModel=')), page);
  await page.$('lora-open').onclick();
  assert.equal(page.$('dit-lora').hidden, false);
  assert.equal(page.$('lora-path').required, false);
  page.$('lora-path').value = '/style.safetensors';
  page.$('dit-lora-path').value = '/sound.safetensors';
  page.$('dit-lora-scale').value = '0.5';
  await page.$('lora-form').onsubmit({ preventDefault() {} });
  saved = {mode: 'auto', lora: '/style.safetensors', lora_scale: 1, dit_lora: '/sound.safetensors', dit_lora_scale: 0.5};
  assert.deepEqual(requests[0], saved);
  await page.$('lora-open').onclick();
  assert.equal(page.$('dit-lora-path').value, saved.dit_lora);
  page.$('lora-path').value = ' ';
  await page.$('lora-form').onsubmit({ preventDefault() {} });
  assert.deepEqual(requests[1], {mode: 'auto', lora: null, dit_lora: saved.dit_lora, dit_lora_scale: 0.5});
  await page.$('lora-open').onclick();
  await page.$('lora-remove').onclick();
  assert.deepEqual(requests[2], {mode: 'auto', lora: null, dit_lora: null});
  page.lastInfo.audio_backend = 'cpp';
  await page.$('lora-open').onclick();
  assert.equal(page.$('dit-lora').hidden, true);
});

test('models that did not start say why and what is done about it', () => {
  const page = vm.createContext({
    serviceLog: '/log', t: (key, values) => [key, ...Object.values(values || {})].join(' '),
  });
  vm.runInContext(source.slice(source.indexOf('function readinessNote('), source.indexOf('function showModelReadiness(')), page);
  const note = (info) => page.readinessNote(info).split('\n');
  const failure = { cause: 'CUDA out of memory', kind: 'graphics' };
  assert.deepEqual(note({ readiness: 'failed', failure }), ['model.failed.graphics', 'model.failed.cause CUDA out of memory', 'model.failed.log /log']);
  assert.equal(note({ readiness: 'failed', failure: { cause: 'x', kind: 'memory' } })[0], 'model.failed.memory');
  // What more memory would not help is not blamed on it, and an older service names no cause.
  assert.equal(note({ readiness: 'failed', failure: { cause: 'x', kind: 'crash' } })[0], 'model.failed.note');
  assert.deepEqual(note({ readiness: 'failed' }), ['model.failed.note', 'model.failed.log /log']);
  // A lighter start that is remembered is an ordinary one; only a new attempt is told.
  assert.deepEqual(note({ readiness: 'warming', smaller: { retrying: true } }), ['model.trying']);
  assert.deepEqual(note({ readiness: 'warming', smaller: { retrying: false } }), ['model.warming.note']);
  assert.deepEqual(note({ readiness: 'cold' }), ['model.cold']);
});

/** The form of the page as index.html has it, with the part of app.js that offers the options of a model. */
async function form() {
  const root = parse(html.slice(html.indexOf('<form id="form"'), html.indexOf('</form>') + 7)), entries = new Map();
  const page = vm.createContext({
    ...await optionTable, console, entries,
    $: (id) => { const node = root.querySelectorAll('[id]').find((one) => one.id === id); if (!node) root.append(Object.assign(new Node('div', { id }))); return node || root.children.at(-1); },
    document: {
      querySelectorAll: (selector) => root.querySelectorAll(selector),
      createElement: (tag) => Object.assign(new Node(tag), tag === 'input' || tag === 'select' ? { value: '' } : {}),
      createComment: () => new Node('#comment'),
    },
    Option: function (text, value) { return Object.assign(new Node('option', { value }), { textContent: text }); },
    sessionStorage: { getItem: (key) => entries.get(key) || null, removeItem: (key) => entries.delete(key) },
    t: (key, values) => values?.name ? `${values.name}: ${key}` : key, clock: (seconds) => `${seconds} s`, language: 'en',
    lastInfo: null, reference: null, planOpen: false, samplingDefaults: null, songWords: null, store() {},
  });
  vm.runInContext(source.slice(source.indexOf('const wholeSongModel='), source.indexOf('function showModelReadiness'))
    + source.slice(source.indexOf('function showOutput()'), source.indexOf('// The song column can take the whole window')), page);
  page.load = (info) => { page.lastInfo = info; page.showGenerationControls(info); };
  page.fields = page.$('form').elements;
  /** The rows a person can see, by group: the window's and the form's. */
  page.shown = () => Object.fromEntries(['result', 'plan', 'sound', 'more'].map((group) => [group,
    page.$('options-' + group).querySelectorAll('[data-has],label:has([data-option])').filter((row) => !row.hidden).map((row) => row.dataset.has || row.querySelector('[data-option]').dataset.option)]));
  page.row = (name) => root.querySelectorAll('[data-has]').find((row) => row.dataset.has === name);
  return page;
}

test('every option of a model has its row in the settings, and every row a model', async () => {
  const { modelOptions } = await optionTable;
  const rows = [...html.matchAll(/data-has="(\w+)"/g)].map((match) => match[1]);
  assert.equal(new Set(rows).size, rows.length);
  const models = ['flash', 'ace-step-1.5', 'ace-step-1.0', 'yue2', 'acemusic-api', 'audiocpp'];
  const known = new Set(models.flatMap((model) => Object.keys(modelOptions({ model, streaming: true, hissyfilter: true, supports_duration: true }))));
  assert.deepEqual([...known].sort(), rows.sort());
  // A model the page does not know yet is offered nothing rather than the choices of another.
  assert.deepEqual(modelOptions({ model: 'next' }), {});
  // Before the service has answered, the page is that of Flash.
  assert.deepEqual(modelOptions(), modelOptions({ model: 'flash' }));
});

test('what the program of a model cannot do is not offered', async () => {
  const { modelOptions } = await optionTable;
  assert.equal('cfg_scale' in modelOptions({ model: 'flash', audio_backend: 'mlx' }), true);
  assert.equal('cfg_scale' in modelOptions({ model: 'flash', audio_backend: 'pytorch' }), false);
  assert.equal('hissyfilter' in modelOptions({ model: 'flash' }), false);
  assert.equal('hissyfilter' in modelOptions({ model: 'flash', hissyfilter: true }), true);
  assert.equal('hissyfilter' in modelOptions({ model: 'yue2', hissyfilter: true }), false);
  assert.equal('streaming' in modelOptions({ model: 'ace-step-1.5' }), false);
  // A cached capability of the previous model must not enable playback.
  assert.equal('streaming' in modelOptions({ model: 'yue2', streaming: true }), false);
});

test('each model shows its own options, with its own limits', async () => {
  const page = await form(), { fields } = page;
  page.load({ model: 'flash' });
  assert.deepEqual(page.shown(), {
    result: ['output', 'duration', 'streaming'], plan: ['plan', 'bpm', 'keyscale', 'timesignature', 'language'],
    sound: ['sampler', 'steps', 'cfg_scale', 'redo'], more: ['seed', 'concurrency', 'max_duration', 'score_batch', 'sampling'],
  });
  assert.equal(page.$('options').dataset.few, '');
  assert.deepEqual([fields.streaming.checked, fields.duration.min, fields.duration.placeholder], [true, '0.08', 'compose.auto']);

  page.load({ model: 'ace-step-1.5', streaming: true });
  assert.deepEqual(page.shown(), { result: ['duration', 'streaming'], plan: ['bpm', 'keyscale', 'timesignature', 'think'], sound: [], more: ['seed', 'max_duration'] });
  assert.equal(page.$('options').dataset.few, 'few');
  assert.deepEqual([fields.streaming.checked, fields.duration.min, fields.max_duration.min, fields.duration.placeholder], [false, '-1', '10', '-1 · compose.auto']);
  // What is not offered is not sent either.
  assert.deepEqual([fields.steps.disabled, fields.language.disabled, page.$('flash-sampling').disabled, fields.bpm.disabled], [true, true, true, false]);
  // Asking for the state of the service again leaves a choice alone.
  fields.streaming.checked = true;
  page.load({ model: 'ace-step-1.5', streaming: true });
  assert.equal(fields.streaming.checked, true);
  // Without thinking the DiT makes the whole song at once; a cover has its tokens already.
  fields.think.checked = false;
  page.showOutput();
  assert.deepEqual([fields.think.disabled, fields.streaming.disabled], [false, true]);
  page.reference = { id: 'a' };
  page.showOutput();
  assert.deepEqual([fields.think.disabled, page.row('think').hidden, fields.streaming.disabled], [true, true, false]);
  page.reference = null;

  page.load({ model: 'yue2', streaming: true });
  assert.deepEqual(page.shown(), { result: ['yue2_cot', 'duration'], plan: [], sound: [], more: ['seed', 'max_duration'] });
  assert.deepEqual([page.$('yue2-plan').disabled, page.$('yue2-plan').hidden, fields.max_duration.min, fields.streaming.disabled], [false, false, '1', true]);

  page.load({ model: 'ace-step-1.0', streaming: false });
  assert.deepEqual(page.shown(), { result: ['duration'], plan: [], sound: [], more: ['seed', 'max_duration'] });
  assert.deepEqual([fields.duration.max, page.$('yue2-plan').disabled], ['240', true]);

  page.load({ model: 'acemusic-api', streaming: true });
  assert.deepEqual(page.shown(), { result: ['duration', 'streaming'], plan: [], sound: [], more: [] });
  assert.equal(fields.streaming.checked, true);

  page.load({ model: 'flash' });
  assert.deepEqual([fields.duration.min, fields.steps.disabled, page.$('flash-sampling').disabled], ['0.08', false, false]);
});

test('ACE-Step 1.5 playback starts at the end of the first packet without a Flash decoder event', async () => {
  const player = fs.readFileSync(path.resolve(__dirname, '../../web/player.js'), 'utf8');
  const { startsPlayback } = await import('data:text/javascript;base64,' + Buffer.from(player).toString('base64'));
  assert.equal(startsPlayback({}, false, false, 'ace-step-1.5'), false);
  assert.equal(startsPlayback({}, false, true, 'ace-step-1.5'), true);
  assert.equal(startsPlayback({}, false, true, 'acemusic-api'), true);
  for (const model of ['flash', undefined]) {
    assert.equal(startsPlayback({}, false, true, model), false);
    assert.equal(startsPlayback({}, true, true, model), true);
    assert.equal(startsPlayback({retained:true}, false, false, model), true);
  }
});

test('covers use the recording on 1.5 and the score on YuE2', async () => {
  const page = context();
  const slot = source.slice(source.indexOf('/** Quarter notes per minute'), source.indexOf('// Uploads have no generated plan')) +
    source.slice(source.indexOf('function showSpeed()'), source.indexOf('// Choose a file instead of dragging'));
  page.$('yue2-plan').dataset = {};
  const plan = { value: 'off' };
  page.$('form').elements = { yue2_cot: plan, lyrics: { value: 'Keep my lyrics' } };
  let lookups = 0;
  Object.assign(page, {
    reference: null, lastInfo: { model: 'ace-step-1.5' },
    t: key => key, showGenerate() {}, showOutput() {}, showSources() {}, wholeSongModel: () => true,
    sourceClips: {}, songWords: null, api: async () => ({ json: async () => ({ options: { lyrics: 'Its own words' } }) }),
    store() {}, localStorage: { removeItem() {} },
    async songScore() {
      lookups++;
      return { abc: 'K:C\nCDEF|', seconds: 32 };
    },
  });
  vm.runInContext(slot, page);
  const song = { id: 'a'.repeat(32), title: 'Source' };
  await page.setReference(song);
  assert.equal(lookups, 0);
  assert.equal(page.reference.direct, true);
  assert.equal(page.reference.lyrics, 'Its own words');
  page.lastInfo.model = 'yue2';
  await page.setReference(song);
  assert.equal(lookups, 1);
  assert.equal(page.reference.abc, 'K:C\nCDEF|');
  assert.equal(page.reference.direct, false);
  assert.equal(plan.value, 'melody');
  assert.equal(page.$('yue2-direct').disabled, true);
  plan.value = 'full';
  page.showReference();
  assert.equal(plan.value, 'full');
  assert.equal(page.$('form').elements.lyrics.value, 'Keep my lyrics');
  page.reference = null;
  page.showReference();
  assert.equal(plan.value, 'off');
  assert.equal(page.$('yue2-direct').disabled, false);
  page.lastInfo.model = 'ace-step-1.0';
  await page.setReference(song);
  assert.equal(page.reference, null);
});

test('quick switching shows installed recipes and waits for explicit confirmation', async () => {
  const page = context();
  const controls = source.slice(source.indexOf('function generationModel('), source.indexOf('const wholeSongModel='));
  const writes = [];
  let restarts = 0;
  let opened = false;
  Object.assign(page, {
    t: key => key,
    serverText: value => value,
    reloadAfterRestart: () => { restarts++; },
    async api(path, data) {
      assert.equal(path, '/api/settings');
      if (data) writes.push(data);
      return { json: () => ({ models:'/existing', audio:'/library' }) };
    },
  });
  vm.runInContext(controls, page);
  const found = {
    flash:true, step10:false, yue2:true,
    step15:[['4B','xl-sft','official'],['0.6B','turbo','scragvae']],
  };
  const launch = {saved:{mode:'manual', staged:true, loop_depth:3, model:'flash'}};
  assert.equal(page.installedChoices(found,{model_source:'cli'}).length,0);
  const choices = page.installedChoices(found,launch);
  assert.deepEqual(Array.from(choices,c=>c.model),['flash','yue2','ace-step-1.5','ace-step-1.5']);
  assert.equal(page.switchLabel(choices[3]),'ACE-Step 1.5 · Turbo · 0.6B LM · ScragVAE');
  const dialog = page.$('switch-dialog');
  dialog.showModal = () => { opened=true; };
  dialog.close = () => { opened=false; };
  page.confirmSwitch(choices[3],launch);
  assert.equal(opened,true);
  page.$('switch-cancel').onclick();
  assert.equal(opened,false);
  assert.equal(writes.length,0);
  page.confirmSwitch(choices[2],launch);
  await page.$('switch-confirm').onclick();
  assert.equal(restarts,1);
  assert.deepEqual(JSON.parse(JSON.stringify(writes)),[{
    models:'/existing', audio:'/library',
    launch:{mode:'manual', staged:true, loop_depth:3, model:'ace-step-1.5',
      step_lm:'4B', step_dit:'xl-sft', step_vae:'official'},
  }]);
  assert.equal(launch.saved.model,'flash');
});

test('YuE2 uses the same segmented radio controls as Flash and sends the backend mode names', () => {
  const group = html.match(/<fieldset class="segment" id="yue2-plan" disabled[\s\S]+?<\/fieldset>/)[0];
  const radios = [...group.matchAll(/type="radio" name="yue2_cot" value="(\w+)"([^>]*)>/g)];
  assert.deepEqual(radios.map(match=>match[1]),['full','melody','off']);
  assert.deepEqual(radios.filter(match=>match[2].includes('checked')).map(match=>match[1]),['full']);
  assert.match(radios[2][2], /id="yue2-direct"/);
});

test('audio.cpp respects the pin, saved build, compiled families and CLI ownership', () => {
  const page = context();
  const controls = source.slice(source.indexOf('function installedChoices('), source.indexOf('function switchLabel('));
  vm.runInContext(controls, page);
  const found = {
    flash:true, step15:[],
    audiocpp:{
      recommended:'stable', versions:['stable','other'],
      models:{voice:'tts', rain:'sfx', pop:'music'},
      supported:{stable:['pop','voice'], other:['rain']},
    },
  };
  const choices = launch => Array.from(page.installedChoices(found,launch), c=>c.audiocpp||c.model);
  assert.deepEqual(choices({}), ['flash','pop','voice']);
  assert.deepEqual(choices({saved:{audiocpp_version:'other'}}), ['flash','rain']);
  assert.deepEqual(choices({model_source:'cli'}), []);
  found.audiocpp.versions=['other'];
  assert.deepEqual(choices({}), ['flash']);
});

test('task previews only offer matching models and do not restart the service', async () => {
  const page = context();
  const rows = [];
  const calls = [];
  const inventory = {
    flash: true, step15: [],
    audiocpp: {
      recommended: 'stable', versions: ['stable'],
      models: {supertonic: 'tts', 'moss-sfx': 'sfx'},
    },
  };
  Object.assign(page, {
    DESKTOP_CLIENT: true, t: key => key, serverText: String,
    async api(path, data) {
      calls.push([path, data]);
      return {json: () => path === '/api/launch' ? {model: 'flash'} : inventory};
    },
  });
  page.document.querySelector = () => null;
  page.document.createElement = tag => ({
    tag, append(value) { this.textContent = value; },
  });
  page.$('generation-model').setAttribute = () => {};
  Object.assign(page.$('installed-models'), {
    replaceChildren() { rows.length = 0; },
    append(row) { rows.push(row); },
  });
  vm.runInContext(source.slice(source.indexOf('function generationModel('),
    source.indexOf('const wholeSongModel=')), page);
  for (const [task, name] of [['tts', 'Supertonic 3'], ['sfx', 'MOSS SoundEffect v2']]) {
    await page.openTaskModels(task, true);
    assert.deepEqual(rows.map(row => row.textContent), ['audio.cpp', name]);
    assert.equal(page.$('add-task-model').hidden, false);
  }
  assert.equal(calls.length, 4);
  // With no model installed, the desktop offers Setup and a browser says where Setup is.
  inventory.audiocpp.models = {};
  for (const desktop of [true, false]) {
    page.DESKTOP_CLIENT = desktop;
    await page.openTaskModels('tts', true);
    assert.equal(page.$('switch-status').textContent, 'create.missing');
    assert.equal(page.$('add-task-model').hidden, !desktop);
    assert.equal(page.$('task-setup-elsewhere').hidden, desktop);
  }
  assert.ok(calls.every(([path, data]) => !data && ['/api/launch', '/api/models/installed'].includes(path)));
});

test('speech and effects use the model fields and keep their drafts apart', async () => {
  const page = await form(), { fields } = page, label = page.$('caption-label');
  page.entries.set('acemusic-restart-draft-tts', JSON.stringify({ caption: 'hello', lyrics: '', seed: '7' }));
  const inForm = () => page.$('audio-task-fields').querySelectorAll('[data-option]').map((field) => field.dataset.option);
  const field = (name) => page.audioFields().find((one) => one.dataset.option === name);
  page.restoreTaskDraft('sfx');
  assert.equal(fields.caption.value, '');
  const effect = {
    model: 'audiocpp', audiocpp: 'rain', audio_kind: 'sfx', supports_duration: true, duration_max: 30, duration_default: 5,
    audiocpp_fields: { negative_prompt: { type: 'string', max_length: 512 }, num_steps: { type: 'int', min: 1, max: 100, default: 8 }, shimmer_depth: { type: 'float', min: 0, max: 1 }, loud: { type: 'bool', default: true } },
  };
  page.load(effect);
  assert.equal(label.textContent, 'task.effect');
  assert.equal(fields.lyrics.disabled, true);
  assert.deepEqual([fields.duration.max, fields.duration.placeholder], ['30', '5']);
  // What is said or heard stands in the form, the rest in its group, a field nobody has named here among the advanced ones.
  assert.deepEqual(inForm(), ['negative_prompt']);
  assert.deepEqual(page.shown(), { result: ['duration'], plan: [], sound: ['num_steps'], more: ['seed', 'shimmer_depth', 'loud'] });
  assert.equal(field('shimmer_depth').closest('label').querySelector('span').textContent, 'shimmer depth');
  assert.deepEqual({ ...page.audioTaskOptions() }, { num_steps: 8, loud: true });
  field('negative_prompt').value = 'speech';
  field('num_steps').value = '20';
  page.load(effect);
  assert.deepEqual({ ...page.audioTaskOptions() }, { negative_prompt: 'speech', num_steps: 20, loud: true });
  page.$('options-reset').onclick();
  assert.deepEqual({ ...page.audioTaskOptions() }, { negative_prompt: 'speech', num_steps: 8, loud: true });
  page.restoreTaskDraft('tts');
  assert.equal(fields.caption.value, 'hello');
  page.load({ model: 'audiocpp', audiocpp: 'voice', audio_kind: 'tts', audiocpp_fields: { speed: { type: 'float', min: 0.5, max: 2, default: 1.05 } } });
  assert.equal(label.textContent, 'task.text');
  assert.equal(fields.duration.disabled, true);
  assert.deepEqual({ ...page.audioTaskOptions() }, { speed: 1.05 });
  page.load({ model: 'audiocpp', audiocpp: 'song', audio_kind: 'music', supports_lyrics: true });
  assert.equal(fields.lyrics.disabled, false);
  assert.equal(page.$('random').hidden, false);
  // A model of songs leaves none of these rows behind.
  page.load({ model: 'flash' });
  assert.equal(page.audioFields().length, 0);
});

test('a tone made of words of the model is chosen, and any other is typed', async () => {
  // Issue 378: OmniVoice takes some words alone, and the page took any text for them.
  const page = await form(), tone = () => [...page.audioFields()].filter((one) => one.dataset.option === 'instruct');
  const words = { voice: ['female', 'male'], age: ['child', 'elderly'], delivery: ['whisper'], accent: ['british accent', 'korean accent', '四川话'] };
  const model = (version, instruct) => ({ model: 'audiocpp', audiocpp: 'omni', audiocpp_version: version, audio_kind: 'tts', audiocpp_fields: { instruct: { type: 'string', max_length: 512, ...instruct } } });
  page.load(model(1, { words }));
  assert.deepEqual(tone().map((one) => one.closest('label').querySelector('span').textContent), ['task.voice', 'task.age', 'create.tone', 'task.accent']);
  assert.deepEqual(tone()[0].children.map((one) => [one.value, one.textContent]), [['', 'compose.auto'], ['female', 'spin.voice.female'], ['male', 'spin.voice.male']]);
  assert.deepEqual(tone()[3].children.slice(1).map((one) => one.textContent), ['British English', 'Korean', '四川话']);
  assert.deepEqual({ ...page.audioTaskOptions() }, {});
  tone()[0].value = 'female'; tone()[2].value = 'whisper';
  assert.deepEqual({ ...page.audioTaskOptions() }, { instruct: 'female, whisper' });
  // The rows are drawn anew, and the choice stays.
  page.load(model(2, { words }));
  assert.deepEqual(tone().map((one) => one.value), ['female', '', 'whisper', '']);
  page.load(model(3));
  assert.deepEqual(tone().map((one) => one.type), ['text']);
});

test('a model that needs too much memory is told with the smaller ones there are', async () => {
  const begin = source.indexOf('function problem('), code = source.slice(begin, source.indexOf('// Progress and results', begin));
  const box = { textContent: '' }, gb = (n) => n * 1e9, one = (id, size, more) => ({ id, name: id.toUpperCase(), kind: 'speech', family: id, size: gb(size), reason: null, recommended: false, ...more });
  const page = vm.createContext({
    lastInfo: { audiocpp: 'big' }, $: () => box, serverText: (text) => text, showProblem: (text) => { box.textContent = text; }, t: (key, { models }) => `${key} ${models}`,
    api: async () => ({ json: async () => ({ models: [one('danish', 0.2), one('big', 4), one('same', 3.9, { family: 'big' }), one('song', 1, { kind: 'music', recommended: true }),
      one('broken', 1, { family: 'big', reason: 'no engine' }), one('usual', 0.5, { recommended: true }), one('q4', 1, { family: 'big' }), one('q8', 2, { family: 'big' }),
      one('large', 8, { recommended: true }), { id: 'flash', kind: 'speech', family: '', size: null }] }) }),
  });
  vm.runInContext(code.replace('await import("/pictures.js")', '({size:(bytes)=>bytes/1e9+" GB"})') + '\nglobalThis.room = NO_ROOM;', page);
  page.problem(page.room);
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(box.textContent, page.room + '\nmodel.smaller.names Q8 (2 GB), Q4 (1 GB), USUAL (0.5 GB)');
  page.problem('CUDA error');
  await new Promise((done) => setTimeout(done, 5));
  assert.equal(box.textContent, 'CUDA error');
  const table = fs.readFileSync(path.join(__dirname, '../../../acemusic/backend/audiocpp.py'), 'utf8');
  assert.ok(table.includes(`NO_ROOM = ${JSON.stringify(page.room)}`), 'the page knows the sentence of the engine');
});

test('a draft typed while its model loads is shown, one that is only kept is not', () => {
  const app = source.slice(source.indexOf('function restoreTaskDraft('), source.indexOf('\n}\n', source.indexOf('function restoreTaskDraft(')) + 3);
  const kept = source.slice(source.indexOf('function storeDraft('), source.indexOf('\n}\n', source.indexOf('function storeDraft(')) + 3);
  const page = context(), entries = new Map(), modes = [];
  Object.assign(page, {
    draftKey: 'draft', draftTask: null, songWords: { filled: () => modes.push('shown') }, store: (key, value) => modes.push(value), console,
    sessionStorage: { getItem: (key) => entries.get(key) || null, setItem: (key, value) => entries.set(key, value), removeItem: (key) => entries.delete(key) },
  });
  page.$('form').elements = { caption: {}, lyrics: {}, seed: {} };
  vm.runInContext(kept + app, page);
  page.storeDraft('music', 'folk', '', '-1');
  page.restoreTaskDraft('music');
  assert.deepEqual(modes, []);
  page.draftTask = null;
  page.storeDraft('music', 'jazz', '', '-1', true);
  page.restoreTaskDraft('music');
  assert.equal(page.$('form').elements.caption.value, 'jazz');
  assert.deepEqual(modes, ['advanced', 'shown']);
});

test('what differs from the start is named on the line of the settings, and goes back with one click', async () => {
  const page = await form(), { fields, $ } = page;
  const words = (name) => page.row(name).querySelector('[data-i18n]').textContent, sound = $('options-sound').querySelector('h3').textContent;
  const said = () => { page.showOptions(); return $('options-set').textContent; };
  page.samplingDefaults = { plan: { temperature: 0.8 } };
  fields['sampling.plan.temperature'].value = '0.8';
  page.load({ model: 'flash' });
  assert.equal(said(), 'compose.auto');
  assert.equal($('options-reset').disabled, true);
  const both = fields.output;
  both.value = 'both'; fields.duration.value = '180'; fields.streaming.checked = false; fields.steps.value = '24'; fields.cfg_scale.value = '2';
  const output = page.row('output').querySelectorAll('input').find((one) => one.checked).nextElementSibling.textContent;
  // The settings of a group that need explaining are named once, by their group.
  assert.equal(said(), [output, '180 s', words('streaming') + ': options.off', sound].join(' · '));
  assert.equal($('options-reset').disabled, false);
  // A plan is a card of the form, with the values that belong to it, where they are seen anyway.
  $('plan-caption').value = 'Slow folk';
  assert.equal(said(), [output, words('streaming') + ': options.off', sound].join(' · '));
  assert.equal($('plan').hidden, false);
  assert.deepEqual($('plan-values').children.map((row) => row.dataset.has), ['duration', 'bpm', 'keyscale', 'timesignature', 'language']);
  // Another model has no plan: the values go back to where they were, in their order.
  page.load({ model: 'ace-step-1.5', streaming: true });
  assert.deepEqual(page.shown(), { result: ['duration', 'streaming'], plan: ['bpm', 'keyscale', 'timesignature', 'think'], sound: [], more: ['seed', 'max_duration'] });
  assert.equal($('plan').hidden, true);
  // The name of a choice, without the words that explain it.
  fields.think.checked = false;
  assert.match(said(), /思考: options\.off/);
  page.load({ model: 'flash' });
  both.value = 'both'; fields.streaming.checked = false;
  // A cover has no plan to look at first, and makes audio.
  page.reference = {};
  assert.equal(said(), [words('streaming') + ': options.off', sound].join(' · '));
  assert.deepEqual([page.row('plan').hidden, page.row('output').hidden], [true, true]);
  page.reference = null;
  page.showOptions();
  $('options-reset').onclick();
  assert.deepEqual([both.value, fields.streaming.checked, fields.steps.value, fields.duration.value], ['audio', true, '16', '180']);
  assert.equal(said(), 'compose.auto');
});

test('a restored model reports the failed switch and the available service log', () => {
  const page = context();
  const notices = [];
  vm.runInContext(settings, page);
  Object.assign(page, {
    error: text => notices.push(text),
    t: (key, values) => values ? values.path : key,
    showGenerationModel() {},
    showServiceLog() {},
    renderRuntime() {},
    lastInfo: null,
  });
  vm.runInContext('showLaunch({model_restored:true, log:"/tmp/service.log"})', page);
  vm.runInContext('showLaunch({model_restored:true})', page);
  vm.runInContext('showLaunch({})', page);
  assert.deepEqual(notices, ['model.restored /tmp/service.log', 'model.restored']);
});

test('a voice is separated and read before its clip is made', async () => {
  const page = context();
  const code = source.slice(source.indexOf('async function clipOptions()'), source.indexOf('function showSpeed()'));
  const song = 'a'.repeat(32);
  const sourceClips = { voice: { id: song }, style: { id: song } };
  let note = '';
  Object.assign(page.$('clip-words'), { value: '', focus() {} });
  page.$('clip-style-slot').checked = false;
  page.$('clip-style-turn').checked = false;
  const posts = [];
  let state, clips, refuse;
  const usable = { available: true };
  Object.assign(page, {
    reference: null, preparingClips: false, t: key => key, serverText: text => text,
    showGenerate() {}, wholeSongModel: () => false, formReady: () => true,
    sourceClips, sourceNote(text) { note = text; }, showSources() {},
    async api(path, data) {
      const route = path.slice(`/api/sessions/${song}/`.length);
      if (data !== undefined) posts.push([route, data]);
      if (route === 'reference' && data) {
        if (refuse) throw new Error('Give the words sung from 21 to 40 s');
        clips[data.kind] = { start: data.start ?? 21, end: 40, ...(data.start === undefined ? {} : { chosen: true }) };
      }
      if (route === 'stems' && data) Object.assign(state, { status: 'complete', stems: [{ name: 'vocals' }] });
      if (route === 'stems/vocals/lyrics') Object.assign(state, { job: { status: 'complete' } });
      return { json: async () => route === 'reference' ? clips : state };
    },
  });
  const reset = asr => {
    posts.length = 0; clips = {}; refuse = false;
    state = { status: 'none', models: { other: usable, htdemucs: usable }, tools: { asr } };
  };
  vm.runInContext(code, page);

  // A style needs one of its two ways, or both.
  reset({ 'qwen3-asr-small': usable });
  assert.equal(await page.clipOptions(), null);
  assert.equal(note, 'clips.way');
  page.$('clip-style-slot').checked = page.$('clip-style-turn').checked = true;
  assert.deepEqual({ ...await page.clipOptions() }, { voice: song, style: song, style_slot: true, style_turn: true });
  assert.deepEqual(posts.map(([route, data]) => [route, data.model || data.kind]), [
    ['stems', 'htdemucs'], ['stems/vocals/lyrics', 'qwen3-asr-small'], ['reference', 'voice'], ['reference', 'style'],
  ]);
  // Clips that exist are used as they are.
  posts.length = 0;
  await page.clipOptions();
  assert.equal(posts.length, 0);
  // Another passage is prepared once, and so is the service's own choice after it.
  for (const [start, sent] of [[45, [45]], [45, []], [null, [undefined]], [null, []], [undefined, []]]) {
    posts.length = 0;
    sourceClips.style.start = start;
    await page.clipOptions();
    assert.deepEqual(posts.map(([route, data]) => [route, data.kind, data.start]), sent.map((at) => ['reference', 'style', at]));
  }
  assert.equal(sourceClips.style.made.start, 21);

  // Without a recognizer the words are asked for, then sent.
  sourceClips.style = null;
  reset({});
  refuse = true;
  assert.equal(await page.clipOptions(), null);
  assert.equal(page.$('clip-words-row').hidden, false);
  assert.equal(page.preparingClips, false);
  refuse = false;
  page.$('clip-words').value = 'la la';
  assert.deepEqual({ ...await page.clipOptions() }, { voice: song });
  assert.equal(posts.at(-1)[1].lyrics, 'la la');

  // A cover follows a score, which a voice cannot.
  page.reference = {};
  assert.deepEqual({ ...await page.clipOptions() }, {});
});
