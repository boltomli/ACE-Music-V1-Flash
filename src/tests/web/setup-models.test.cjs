// Exercise the desktop picker without invoking a hub, Python or the local service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const launcher = path.resolve(__dirname, '../../desktop/launcher');
const source = fs.readFileSync(path.join(launcher, 'launcher.js'), 'utf8');
const picker = source.slice(source.indexOf('function stepChoices()'), source.indexOf('async function askOffer()'));

function setup() {
  const fields = new Map();
  const choices = { 'step-lm':'4B', 'step-size':'4B', 'step-variant':'sft', 'step-vae':'official' };
  const weights = { step15:[['4B','xl-sft','official']], yue2:true, step10:true, sheetsage2:true, audio_encoder:false };
  const inspection = {
    ...weights, weights, path:'/models', exists:true, dit:true, decoder:true, drafter:true,
    precisions:[], mlx:['int4'], mlx_bits:4, sheetsage2:false,
  };
  const page = vm.createContext({ ordered:(text)=>text,
    onboarding: { recommended: { runtime: "mlx" } },
    inspection, choices, mlx:()=>true, radio:name=>choices[name], setRadio:()=>{},
    t:key=>key, note:()=>{}, fact:(list,name,status)=>{list.rows[name]=status;},
    $(id) {
      if (!fields.has(id)) fields.set(id, { value:'', replaceChildren(){ this.rows={}; } });
      return fields.get(id);
    },
  });
  vm.runInContext(picker,page);
  page.$('models').value=inspection.path;
  page.$('flash').checked=true;
  return page;
}

test('Setup keeps existing Flash files and expands only the selected recipes', () => {
  const page=setup();
  page.showModels();
  assert.equal(page.$('step-options').hidden,true);
  page.$('step15').checked=true;
  page.$('step10').checked=true;
  page.$('yue2').checked=true;
  page.showModels();
  assert.equal(page.$('step-options').hidden,false);
  assert.equal(page.$('begin').disabled,false);
  assert.equal(page.addonsOnly(),true);
  page.choices['step-vae']='scragvae';
  page.showModels();
  assert.equal(page.$('models-status').rows['ACE-Step 1.5'],'models.missing');
  assert.equal(page.$('begin').disabled,true);
  page.$('step15').checked=false;
  page.$('sheetsage2').checked=true;
  page.showModels();
  assert.equal(page.$('models-status').rows['SheetSage2 + MERT'],'models.runtime');
  assert.equal(page.$('begin').disabled,true);
  page.inspection.sheetsage2=true;
  page.showModels();
  assert.equal(page.$('begin').disabled,false);
  vm.runInContext('offer={remaining_bytes:0,needs_install:false}; showOffer()',page);
  assert.equal(page.$('download-card').hidden,true);
});

test('the bottom bar offers the download until the chosen models are here', () => {
  const page = setup();
  Object.assign(page.onboarding, { audio_pin: 'pin', audio_models: { supertonic: { kind: 'tts', label: 'Supertonic 3' } } });
  page.refreshStartup = () => {};
  page.$('supertonic').checked = true;
  page.inspection.audio_engine_ready = false;
  page.inspection.audiocpp = [];
  const offered = (value) => vm.runInContext(`offer=${JSON.stringify(value)}; showOffer(); showModels()`, page);
  const shown = () => [page.$('fetch').hidden, page.$('begin').hidden];
  // The hub has not answered: the button is there and waits.
  offered(null);
  assert.deepEqual(shown(), [false, true]);
  assert.equal(page.$('fetch').disabled, true);
  offered({ remaining_bytes: 433 * 2 ** 20, needs_install: true, folders: ['audio.cpp'] });
  assert.deepEqual(shown(), [false, true]);
  assert.equal(page.$('fetch').disabled, false);
  assert.equal(page.$('fetch').textContent, 'download.install · 433 MiB');
  // The bar names the model that is missing, and says that the engine comes with it.
  page.t = (key, values) => values?.names ? key + ' ' + values.names : key;
  vm.runInContext("modelNames.supertonic='Supertonic 3 · audio.cpp'; showModels()", page);
  assert.equal(page.$('begin-hint').textContent, 'begin.hint.missing Supertonic 3 begin.hint.engine');
  page.inspection.audio_engine_ready = true;
  page.inspection.audiocpp = ['supertonic'];
  offered({ remaining_bytes: 0, needs_install: false });
  assert.deepEqual(shown(), [true, false]);
  assert.equal(page.$('begin').disabled, false);
});

test('MLX Setup reuses the scanned width and requests the saved width for empty folders', () => {
  const page = setup();
  page.onboarding.settings = { mlx_bits: 8 };
  page.$('yue2').checked = true;
  for (const bits of [4, 8, 16, null]) {
    page.inspection.mlx_bits = bits;
    page.showModels();
    assert.equal(page.$('begin').disabled, bits === null);
    assert.equal(page.addonsOnly(), bits !== null);
    assert.equal(vm.runInContext('downloadRequest().precision', page),
      bits === 16 ? 'bf16' : bits === 4 ? 'int4' : 'int8');
  }
});

test('both pickers order the models consistently and only Setup offers transcription', () => {
  for (const [file,type] of [['index.html','checkbox'],['../../web/index.html','radio']]) {
    const markup=fs.readFileSync(path.join(launcher,file), 'utf8');
    const tiles=[...markup.matchAll(/<label class="model-tile">([\s\S]+?)<\/label>/g)];
    const names = ['V1 Flash','YuE2','ACE-Step 1.5','ACE-Step 1.0'];
    if (type==='checkbox') names.push('SheetSage2','models.encoder');
    assert.deepEqual(tiles.map(([,tile])=>tile.match(/<bdi(?: data-text="(.*?)")?>(.*?)<\/bdi>/)).map(([,key,name])=>key||name),names);
    for (const [,tile] of tiles) {
      assert.ok(tile.includes('type="'+type+'"'));
      const image=tile.match(/<img[^>]+src="\/?([^"]+)"/)[1];
      assert.ok(fs.statSync(path.join(launcher,image)).size>0);
    }
  }
});

test('the audio encoder is an add-on to the installed Flash', () => {
  const page = setup();
  page.$('audio-encoder').checked = true;
  page.showModels();
  assert.equal(page.$('models-status').rows['models.encoder'],'models.missing');
  assert.equal(page.$('encoder-info').hidden,false);
  assert.equal(page.$('begin').disabled,true);
  assert.equal(page.addonsOnly(),true);
  page.inspection.weights.audio_encoder = true;
  page.showModels();
  assert.equal(page.$('begin').disabled,false);
});

test('weight links track each selection and its third-party dependencies', () => {
  const page = setup();
  const visible = () => {
    page.showModels();
    return ['flash','step15','step10','yue2','scrag','sheet','encoder','tokenizer','hissyfilter'].filter(name=>!page.$(name+'-license').hidden);
  };
  assert.deepEqual(visible(), ['flash']);
  page.$('yue2').checked = true;
  assert.deepEqual(visible(), ['flash','yue2']);
  page.$('step15').checked = true;
  page.$('step10').checked = true;
  assert.deepEqual(visible(), ['flash','step15','step10','yue2']);
  page.choices['step-vae'] = 'scragvae';
  page.$('sheetsage2').checked = true;
  assert.deepEqual(visible(), ['flash','step15','step10','yue2','scrag','sheet']);
  page.$('flash').checked = page.$('yue2').checked = page.$('step15').checked = false;
  assert.deepEqual(visible(), ['step10','sheet']);
  page.$('audio-encoder').checked = true;
  assert.deepEqual(visible(), ['step10','sheet','encoder','tokenizer','hissyfilter']);
  const html = fs.readFileSync(path.join(launcher,'index.html'),'utf8');
  assert.ok(html.indexOf('id="weight-licenses"') > html.indexOf('src="sheetsage.svg"'));
  assert.ok(html.indexOf('id="weight-licenses"') < html.indexOf('id="step-options"'));
  const links = [...html.matchAll(/<a id="\w+-license" href="https:\/\/[^"]+"([^>]+)>/g)];
  assert.equal(links.length,13);
  for (const link of links) assert.match(link[1],/target="_blank" rel="noopener noreferrer"/);
});

test('a late model inspection cannot replace the latest folder or its download plan', async () => {
  const page = setup();
  const pending = [];
  let plans = 0;
  Object.assign(page, {
    clearTimeout, fillPrecisions() {}, showPlan() {},
    invoke: () => new Promise(resolve => pending.push(resolve)),
    askOffer: () => { plans++; },
  });
  const old = page.inspect();
  page.$('models').value = '/new';
  const latest = page.inspect();
  pending[1]({...page.inspection,path:'/new'});
  await latest;
  pending[0]({...page.inspection,path:'/models'});
  await old;
  assert.equal(plans,1);
  assert.equal(page.inspection.path,'/new');
});

test('a download-only package is fetched without becoming a startup choice', () => {
  const page = setup();
  page.onboarding.audio_models = { 'cpp-other-demo': { kind: 'other', download_only: true } };
  page.$('cpp-other-demo').checked = true;
  const request = vm.runInContext('downloadRequest()', page);
  assert.deepEqual([...request.audiocpp], ['cpp-other-demo']);
  assert.deepEqual([...page.playableModels()], ['flash']);
  page.$('flash').checked = false;
  assert.deepEqual([...page.playableModels()], []);
});

test('speech and effects share a download but only the chosen model starts', () => {
  const page = setup();
  page.onboarding.settings = { launch: { model: 'flash', mode: 'manual', lora: '/old' } };
  page.onboarding.audio_pin = 'test-pin';
  page.onboarding.audio_models = { supertonic: { kind: 'tts' }, 'moss-sfx': { kind: 'sfx' } };
  page.$('flash').checked = false;
  page.$('supertonic').checked = true;
  page.$('moss-sfx').checked = true;
  page.$('sheetsage2').checked = true;
  const request = vm.runInContext('downloadRequest()', page);
  assert.equal(request.addons_only, true);
  assert.deepEqual([...request.audiocpp], ['supertonic', 'moss-sfx']);
  assert.deepEqual([...page.playableModels()], ['supertonic', 'moss-sfx']);
  vm.runInContext(source.slice(source.indexOf('function launchChoices()'),
    source.indexOf("document.querySelectorAll('[data-go]")), page);
  page.$('startup-model').value = 'moss-sfx';
  assert.deepEqual({ ...page.launchChoices() }, {
    mode: 'auto', model: 'audiocpp', audiocpp: 'moss-sfx', audiocpp_version: 'test-pin',
  });
  page.$('moss-sfx').checked = false;
  assert.equal(page.launchChoices().audiocpp, 'supertonic');
  page.onboarding.saved_engine = ['supertonic', 'custom1'];
  assert.equal(page.launchChoices().audiocpp_version, 'custom1');
  page.onboarding.saved_engine = ['moss-sfx', 'custom1'];
  assert.equal(page.launchChoices().audiocpp_version, 'test-pin');
});

test('a stalled plan offers retry, then an unpriced package can start a download', async () => {
  const page = setup();
  page.onboarding.audio_models = { kokoro: { kind: 'tts', label: 'Kokoro 82M' } };
  page.$('flash').checked = false;
  page.$('kokoro').checked = true;
  let expire;
  Object.assign(page, {
    setTimeout: callback => { expire = callback; },
    clearTimeout() {},
    invoke: () => new Promise(() => {}),
  });
  vm.runInContext(source.slice(source.indexOf('async function askOffer()'),
    source.indexOf('function showDownloading(')), page);
  const pending = page.askOffer();
  expire();
  await pending;
  assert.equal(page.$('download').textContent, 'retry');
  assert.equal(page.$('download').disabled, false);
  page.invoke = async () => ({
    folders: ['kokoro'], unknown_size: true, needs_install: true, remaining_bytes: 0, bytes: 0,
  });
  vm.runInContext('failure=null', page);
  await page.askOffer();
  assert.equal(page.$('download').disabled, false);
  assert.equal(page.$('download').textContent, 'download.install');
  assert.equal(page.$('download-size').textContent, '');
  assert.equal(page.$('download-text').textContent, 'download.offer');
});

test('the audio.cpp library tags families by use and ability, filters them and sorts them', () => {
  const page = setup();
  const plain = value => JSON.parse(JSON.stringify(value));
  const card = (kind, tasks, capabilities = {}) => ({ kind, tasks, capabilities });
  assert.deepEqual(plain(page.usesOf(card('svs', ['music', 'svs']))), ['sing']);
  assert.deepEqual(plain(page.usesOf(card('svc', ['vc', 'svc']))), ['voice']);
  assert.deepEqual(plain(page.usesOf(card('other', ['sfx']))), ['video']);
  assert.deepEqual(plain(page.usesOf(card('tts', ['tts', 'clone'], { clone: ['speaker_reference'] }))), ['speech']);
  assert.deepEqual(plain(page.usesOf(card('other', ['s2s'], { s2s: ['audio_enhancement'] }))), ['restore']);
  assert.deepEqual(plain(page.usesOf(card('other', ['s2s'], { s2s: ['speaker_reference'] }))), ['chat']);
  assert.deepEqual(plain(page.usesOf(card('other', ['midi']))), ['analysis']);
  assert.deepEqual(plain(page.usesOf(card('other', ['codec']))), ['other']);
  assert.deepEqual(plain(page.capabilitiesOf(card('tts', [], { tts: ['long_form', 'speaker_reference'], clone: ['speaker_reference'] }))), ['long', 'clone']);

  const family = (name, extra) => ({ name, uses: [], caps: [], langs: [], variants: [], status: 'supported',
    featured: 100, size: 2 ** 30, text: name, ...extra });
  const families = [
    family('qwen', { uses: ['speech'], caps: ['clone', 'long'], langs: ['zh', 'en'], status: 'supported', featured: 6,
      ranking: { source: 'huggingface', likes: 4000, released: '2026-01-10', commercial: 'yes' },
      variants: [['cpp-qwen', { size: 2.5 * 2 ** 30 }]] }),
    family('kokoro', { uses: ['speech'], caps: ['voices'], langs: ['en'], featured: 7,
      ranking: { source: 'huggingface', likes: 7000, released: '2025-01-01', commercial: 'yes' },
      variants: [['cpp-kokoro', { size: 2 ** 28 }]], size: 2 ** 28 }),
    family('demucs', { uses: ['stems'], featured: 0, status: 'experimental',
      ranking: { source: 'github', likes: 10000, released: '2019-11-01', commercial: 'no' },
      variants: [['cpp-demucs', { size: 5 * 2 ** 30 }]], size: 5 * 2 ** 30 }),
  ];
  page.rankPopularity(families);
  // A GitHub star count is not compared with Hugging Face likes: each site is ranked on its own.
  assert.deepEqual(families.map(f => f.hot), [0.5, 1, 1]);
  const filters = vm.runInContext('filters', page);
  const shown = () => families.filter(f => page.familyMatches(f)).map(f => f.name);
  assert.deepEqual(shown(), ['qwen', 'kokoro', 'demucs']);
  filters.uses.add('speech');
  filters.uses.add('stems');
  assert.deepEqual(shown(), ['qwen', 'kokoro', 'demucs'], 'uses widen the list');
  filters.caps.add('clone');
  filters.caps.add('long');
  assert.deepEqual(shown(), ['qwen'], 'abilities narrow it: every chosen ability is required');
  filters.caps.clear();
  filters.langs.add('zh');
  assert.deepEqual(shown(), ['qwen']);
  filters.langs.clear();
  filters.sizes.add('s');
  assert.deepEqual(shown(), ['kokoro']);
  filters.sizes.clear();
  filters.license.add('no');
  assert.deepEqual(shown(), ['demucs']);
  filters.license.clear();
  filters.status.add('experimental');
  assert.deepEqual(shown(), ['demucs']);
  filters.status.clear();
  filters.local = true;
  page.inspection.audiocpp = ['cpp-kokoro'];
  assert.deepEqual(shown(), ['kokoro']);
  filters.local = false;
  filters.query = 'qw';
  assert.deepEqual(shown(), ['qwen']);
  filters.query = '';
  // Counts for a facet ignore that facet's own choice, so other options stay reachable.
  filters.uses.clear();
  filters.uses.add('stems');
  assert.equal(page.familyMatches(families[0], 'uses'), true);
  filters.uses.clear();
  const order = key => [...families].sort(vm.runInContext('sorters', page)[key]).map(f => f.name);
  assert.deepEqual(order('rec'), ['demucs', 'qwen', 'kokoro']);
  assert.deepEqual(order('hot'), ['kokoro', 'demucs', 'qwen']);
  assert.deepEqual(order('new'), ['qwen', 'kokoro', 'demucs']);
  assert.deepEqual(order('small'), ['kokoro', 'qwen', 'demucs']);
});

test("the Studio's Install engine ticks the Studio models on disk, keeps Flash, and falls back to HTDemucs", () => {
  const page = setup();
  page.Event = class { constructor(type) { this.type = type; } };
  page.requestAnimationFrame = () => {};
  page.onboarding.audio_models = {
    htdemucs: { kind: 'sep' }, 'bs-roformer': { kind: 'sep' }, rosvot: { kind: 'midi' }, supertonic: { kind: 'tts' },
  };
  const tile = (name, ids) => {
    const check = { checked: false, changes: 0, dispatchEvent() { this.changes++; } };
    const menu = { value: ids[0] };
    return { name, variants: ids.map(id => [id, {}]), check, menu,
      tile: { querySelector: selector => selector.startsWith('input') ? check : menu, refresh() { check.id = menu.value; } } };
  };
  const pick = () => {
    const list = [tile('htdemucs', ['htdemucs']), tile('bs_roformer', ['bs-roformer']), tile('rosvot', ['rosvot']), tile('supertonic', ['supertonic'])];
    page.list = list;
    vm.runInContext('families = list; implicitFlash = true; studioRequest = true', page);
    return list;
  };
  let [htdemucs, roformer, rosvot, speech] = pick();
  vm.runInContext('chooseStudioModels({ audiocpp: ["bs-roformer", "rosvot", "supertonic"] })', page);
  assert.deepEqual([htdemucs.check.checked, roformer.check.checked, rosvot.check.checked, speech.check.checked], [false, true, true, false]);
  assert.equal(roformer.check.id, 'bs-roformer');
  assert.equal(roformer.check.changes, 1, 'the plan is recomputed with the engine');
  assert.equal(vm.runInContext('implicitFlash || studioRequest', page), false, 'Flash stays chosen and this runs once');
  assert.equal(page.$('flash').checked, true);

  [htdemucs, roformer, rosvot] = pick();
  vm.runInContext('chooseStudioModels({ audiocpp: [] })', page);
  assert.deepEqual([htdemucs.check.checked, roformer.check.checked, rosvot.check.checked], [true, false, false]);
});

test('Setup installs picture models with their engine, and they never start the service', () => {
  const page = setup();
  const model = { name: 'FLUX.2 klein 4B', license: 'Apache-2.0', page: 'https://huggingface.co/x', recommended: true, size: 5e9 };
  const other = { ...model, name: 'FLUX.3', terms: 'revenue-5m', recommended: false };
  page.onboarding.pictures = { pin: 'master-1', supported: true, needs_system: null, models: { 'flux2-klein': model, 'flux3-klein': other } };
  const notes = [];
  page.note = (list, text) => notes.push(text);
  vm.runInContext("modelNames['flux2-klein'] = 'FLUX.2 · sd.cpp'; modelNames['flux3-klein'] = 'FLUX.3 · sd.cpp'", page);
  page.inspection.pictures = [];
  page.$('flux2-klein').checked = true;
  page.showModels();
  const rows = page.$('models-status').rows;
  assert.equal(rows['sd.cpp · master-1'], 'models.pending_engine');
  assert.equal(rows['FLUX.2 · sd.cpp'], 'models.pending_weights');
  assert.equal(page.$('begin').disabled, true);
  assert.equal(page.addonsOnly(), true, 'an installed Flash is not asked for again');
  assert.deepEqual([...vm.runInContext('downloadRequest().pictures', page)], ['flux2-klein']);
  assert.deepEqual(notes, []);
  page.inspection.pictures = ['flux2-klein'];
  page.inspection.picture_engine_ready = true;
  page.showModels();
  assert.equal(page.$('begin').disabled, false);
  page.$('flux3-klein').checked = true;
  page.showModels();
  assert.deepEqual(notes, []);
  // Pictures alone can be downloaded, but there is nothing to start with.
  page.$('flash').checked = false;
  assert.equal(vm.runInContext('nothingChosen()', page), false);
  assert.equal(page.$('begin').disabled, true);
});

test('Setup installs writing models with their engine beside the music model', () => {
  const page = setup();
  const model = { title: 'Qwen3.5', variant: '9B', name: 'Qwen3.5 9B', license: 'Apache-2.0', page: 'https://huggingface.co/x', recommended: true, size: 5.6e9 };
  page.onboarding.writers = { pin: 'b1', supported: true, needs_system: null, models: { 'qwen3.5-9b': model } };
  const [[id, shown]] = vm.runInContext("besideCards('writers')", page);
  assert.deepEqual([id, shown.label, shown.backend, shown.beside], ['qwen3.5-9b', 'Qwen3.5 9B', 'llama.cpp', 'writers']);
  assert.deepEqual([...page.usesOf(shown)], ['words']);
  vm.runInContext("modelNames['qwen3.5-9b'] = 'Qwen3.5 9B · llama.cpp'", page);
  page.inspection.writers = [];
  page.$('qwen3.5-9b').checked = true;
  page.showModels();
  const rows = page.$('models-status').rows;
  assert.equal(rows['llama.cpp · b1'], 'models.pending_engine');
  assert.equal(rows['Qwen3.5 9B · llama.cpp'], 'models.pending_weights');
  assert.equal(page.$('begin').disabled, true);
  assert.deepEqual([...vm.runInContext('downloadRequest().writers', page)], ['qwen3.5-9b']);
  assert.deepEqual([...vm.runInContext('playableModels()', page)], ['flash'], 'it is no model to start with');
  page.inspection.writers = ['qwen3.5-9b'];
  page.inspection.writer_engine_ready = true;
  page.showModels();
  assert.equal(page.$('begin').disabled, false);
  Object.assign(page.onboarding.writers, { supported: false, needs_system: 'macOS 13' });
  page.t = (key, values) => values?.system ? key + ' ' + values.system : key;
  assert.equal(page.besideProblem('writers'), 'models.llama.system macOS 13');
  page.onboarding.writers.needs_system = null;
  assert.equal(page.besideProblem('writers'), 'models.llama.unsupported');
  assert.equal(page.besideProblem(undefined), '');
});

test('Setup installs pi for online language models only when it was chosen', () => {
  const page = setup();
  const card = { family: 'pi', title: 'pi', variant: '1.2.3', name: 'pi', license: 'MIT', page: 'https://github.com/x', recommended: true, ranking: {}, size: 5e7 };
  page.onboarding.online = { pin: '1.2.3', supported: true, needs_system: null, models: { pi: card } };
  const [[id, shown]] = vm.runInContext("besideCards('online')", page);
  assert.deepEqual([id, shown.label, shown.backend, shown.beside], ['pi', 'pi 1.2.3', 'pi', 'online']);
  assert.deepEqual([...page.usesOf(shown)], ['words'], 'it stands with the models that write');
  assert.equal(page.describe({ variants: [[id, shown]], description: 'x' }), 'models.pi.about');
  page.inspection.online = [];
  page.showModels();
  assert.equal(page.$('begin').disabled, false, 'nothing waits for it');
  assert.equal(vm.runInContext('downloadRequest().pi', page), false);
  page.$('pi').checked = true;
  page.showModels();
  const rows = () => Object.entries(page.$('models-status').rows).filter(([name]) => name.startsWith('pi'));
  assert.deepEqual(rows(), [['pi · 1.2.3', 'models.pending_engine']], 'one row, for it has no engine beside it');
  assert.equal(page.$('begin').disabled, true);
  assert.equal(vm.runInContext('downloadRequest().pi', page), true);
  assert.deepEqual([...vm.runInContext('playableModels()', page)], ['flash'], 'it is no model to start with');
  assert.equal(page.$('third-party').hidden, true, 'it does not come from Hugging Face');
  Object.assign(page.inspection, { online: ['pi'], online_ready: true });
  page.showModels();
  assert.deepEqual(rows(), [['pi · 1.2.3', 'models.found']]);
  assert.equal(page.$('begin').disabled, false);
  page.onboarding.online.supported = false;
  assert.equal(page.besideProblem('online'), 'models.pi.unsupported');
});

test('sd.cpp models share the library, its filters and its search with audio.cpp', () => {
  const page = setup();
  const card = { family: 'flux2-klein', title: 'FLUX.2 klein 4B', variant: 'Q4', name: 'FLUX.2 klein 4B · Q4', tags: ['photo', 'art'],
    steps: 4, size: 5e9, license: 'Apache-2.0', ranking: { source: 'huggingface', likes: 16000, released: '2026-01-14', commercial: 'yes' } };
  page.onboarding.pictures = { pin: 'master-1', supported: true, models: { 'flux2-klein': card } };
  const [[id, shown]] = vm.runInContext("besideCards('pictures')", page);
  assert.deepEqual([id, shown.label, shown.backend], ['flux2-klein', 'FLUX.2 klein 4B Q4', 'sd.cpp']);
  assert.deepEqual([...page.usesOf(shown)], ['artwork']);
  assert.deepEqual([...page.usesOf({ ...shown, video: { width: 832, height: 480, seconds: 5 } })], ['clip'], 'video models have a use of their own');
  assert.deepEqual([...page.capabilitiesOf(shown)], ['fast', 'photo', 'art']);
  const picture = { uses: ['artwork'], caps: ['photo'], langs: [], text: 'flux.2 klein sd.cpp', ranking: card.ranking, variants: [[id, shown]] };
  const speech = { uses: ['speech'], caps: [], langs: [], text: 'kokoro audio.cpp', ranking: { source: 'huggingface', likes: 900 }, variants: [['kokoro', {}]] };
  page.rankPopularity([picture, speech]);
  assert.deepEqual([picture.hot, speech.hot], [1, 1], 'image models do not push audio models down by their likes');
  const filters = vm.runInContext('filters', page);
  const found = () => [picture, speech].map(family => page.familyMatches(family));
  filters.uses.add('artwork');
  assert.deepEqual(found(), [true, false]);
  filters.uses.clear();
  filters.query = 'sd.cpp';
  assert.deepEqual(found(), [true, false]);
  filters.query = '';
  filters.local = true;
  page.inspection.pictures = ['flux2-klein'];
  assert.deepEqual(found(), [true, false], 'a downloaded picture model counts as downloaded');
  filters.local = false;
});

test('Setup offers songs made online only without a music model in the folder', () => {
  const here = source.slice(source.indexOf('const makesSongsHere ='), source.indexOf('const nothingChosen ='));
  const empty = { step15: [], precisions: [], audiocpp: [] };
  const makes = (inspection, mlx = false) => vm.runInNewContext(`${here}\nmakesSongsHere()`,
    { inspection, mlx: () => mlx, onboarding: { audio_models: { song: { kind: 'music' }, voice: { kind: 'tts' } } } });
  assert.equal(makes(null), false);
  assert.equal(makes(empty), false);
  assert.equal(makes({ ...empty, audiocpp: ['voice'] }), false);
  assert.equal(makes({ ...empty, dit: true, precisions: ['int8'] }), false, 'half of Flash makes nothing');
  assert.equal(makes({ ...empty, dit: true, decoder: true, precisions: ['int8'] }), true);
  assert.equal(makes({ ...empty, dit: true, decoder: true, mlx_bits: 4, drafter: true }, true), true);
  assert.equal(makes({ ...empty, audiocpp: ['song'] }), true);
  assert.equal(makes({ ...empty, step15: [['4B', 'xl-sft', 'official']] }), true);
  assert.match(source, /\$\('online-card'\)\.hidden = makesSongsHere\(\);/);
});

test('the folder of the Python environment is changed at once, and a refusal is told', async () => {
  const nodes = {}, answers = [];
  const page = vm.createContext({
    $: (id) => nodes[id] ??= { textContent: '', hidden: true, classList: Object.assign(new Set(), { remove(name) { this.delete(name); } }), addEventListener(_, act) { this.click = act; } },
    t: (key, { folder }) => `${key} ${folder}`, localize: (text) => `told: ${text}`, looked: 0,
    invoke: async () => { const answer = answers.shift(); if (answer instanceof Error) throw answer.message; return answer; },
  });
  vm.runInContext('async function inspect() { looked++; }\n'
    + source.slice(source.indexOf("$('runtime-change').addEventListener"), source.indexOf("$('begin').addEventListener")), page);
  const change = (answer) => { answers.push(answer); return nodes['runtime-change'].click(); };
  await change({ folder: 'D:\\runtime', left: 'C:\\runtime' });
  assert.equal(nodes['runtime-folder'].textContent, 'D:\\runtime');
  assert.deepEqual([nodes['runtime-note'].textContent, nodes['runtime-note'].hidden], ['runtime.left C:\\runtime', false]);
  await change(new Error('ACE Music cannot write to E:'));
  assert.equal(nodes['runtime-folder'].textContent, 'D:\\runtime');
  assert.equal(nodes['runtime-note'].textContent, 'told: ACE Music cannot write to E:');
  assert.ok(nodes['runtime-note'].classList.has('warning'));
  // The dialog was closed: nothing changes.
  await change(null);
  assert.equal(page.looked, 1);
  await change({ folder: 'F:\\runtime', left: null });
  assert.equal(nodes['runtime-note'].hidden, true);
  assert.equal(page.looked, 2);
});
