// This page has native setup access. The existing music web page does not.
const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);
Object.assign(STRINGS, launcherTranslations);
let language = preferredLanguage(Object.keys(STRINGS), 'language');
const t = (key, values = {}) =>
  (STRINGS[language][key] ?? STRINGS.en[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '');
// What the native side reports, in this page's language where it is a known message.
const localize = (message) => nativeText(message, t);

const STEPS = ['computer', 'configuration', 'models', 'launch'];
const SWITCHES = ['low_vram', 'split_vocab', 'decoder_half'];
const PRECISIONS = ['bf16', 'int8', 'int4', 'fp8', 'mxfp8'];
// A number and its unit keep their order inside right-to-left text.
const ordered = (text) => (document.documentElement.dir === 'rtl' ? `\u2066${text}\u2069` : text);
const gib = (bytes) => bytes / 2 ** 30;
function decimal(value, digits) {
  const text = value.toFixed(digits);
  return language === 'de' ? text.replace('.', ',') : text;
}
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
let polling = false;
let problem = null;         // why the start stopped, as the native side reported it
let lastLine = '';          // the latest line of the setup log
let started = 0;            // when the current launch began, for the elapsed time
let reached = 0;            // the furthest step the user has seen
let tuningChanged = false;
let onboarding = null;      // what the native side found: computer, recommendation, saved settings
let inspection = null;      // what the chosen models folder holds
// On Apple silicon only streamed or staged is chosen: MLX quantizes the language model
// when it loads it, and the memory switches belong to the NVIDIA runtime.
const mlx = () => onboarding?.recommended?.runtime === 'mlx';

// ---- the rail and the pages ----

function go(step) {
  const index = STEPS.indexOf(step);
  reached = Math.max(reached, index);
  const launching = step === 'launch';
  $('page-news').hidden = true;
  $('steps').hidden = false;
  STEPS.forEach((name, position) => {
    $(`page-${name}`).hidden = name !== step;
    const entry = document.querySelector(`#steps [data-step="${name}"]`);
    entry.classList.toggle('current', position === index);
    entry.classList.toggle('done', position < index);
    // Steps already seen can be returned to; nothing can be changed while it starts.
    entry.querySelector('button').disabled = launching || position > reached || name === 'launch';
  });
  $(`page-${step}`).querySelector('.body').scrollTop = 0;
}

// ---- what is new: once after an update, before the service starts ----

// The version the texts below describe. A release with nothing to show leaves them as they
// are, and its first start then goes straight on.
// A release of fixes introduces nothing of its own: it shows this page to those who skipped the
// release before it, and to nobody who has read it.
const NEWS = { version: '0.4.1', releases: ['0.4.1', '0.4.2', '0.4.3', '0.4.4'], items: ['online', 'edit', 'upload', 'step15'] };
let news = null;

/** The version to introduce: only after an update, never on a first setup or a second start. */
function newsFor(state) {
  return state.settings.onboarded && NEWS.releases.includes(state.version) && !NEWS.releases.includes(state.settings.news_seen)
    ? NEWS.version : null;
}

function showNews(version = news) {
  news = version;
  if (!news) return;
  for (const name of STEPS) $(`page-${name}`).hidden = true;
  $('steps').hidden = true;
  $('page-news').hidden = false;
  $('news-title').textContent = t('news.title', { version: news });
  $('news-list').replaceChildren(...NEWS.items.map((item) => {
    const row = element('li', '', '');
    row.append(element('h2', '', t(`news.${item}.title`)), element('p', '', t(`news.${item}.text`)));
    return row;
  }));
}

async function leaveNews(next) {
  news = null;
  // Not being able to save this only means the page is shown once more.
  await invoke('news_seen').catch(() => {});
  await next();
}
$('news-continue').addEventListener('click', () => leaveNews(start).catch((error) => showError(String(error))));
$('news-setup').addEventListener('click', () => leaveNews(showWizard).catch((error) => showError(String(error))));

/** Start the service with the saved choices, or go to it when it already runs. */
async function start() {
  reached = STEPS.length - 1;
  await begin('begin_setup');
}

// ---- launch: the environment setup and the service start ----

function elapsed() {
  if (!polling) return;
  const seconds = Math.floor((Date.now() - started) / 1000);
  $('elapsed').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  setTimeout(elapsed, 1000);
}

function showProgress() {
  go('launch');
  $('launch-title').textContent = t('title.preparing');
  $('description').textContent = t('description');
  $('message').textContent = t('starting');
  problem = null;
  lastLine = '';
  $('status-card').hidden = false;
  $('error-card').hidden = true;
  $('log-box').open = false;
}

// A silent start with the models in a folder macOS guards: the service is waiting for the
// user to allow access in a system prompt, which may be hidden behind this window.
let hint = null;
function showHint(value = hint) {
  hint = value || null;
  $('permission-hint').hidden = !hint;
  if (hint) $('permission-hint').textContent = t('permission.prompt', { folder: t(`permission.${hint}`) });
}

function showError(error) {
  go('launch');
  $('launch-title').textContent = t('title.attention');
  $('description').textContent = t('attention.lead');
  problem = error;
  $('error-text').textContent = localize(error);
  $('status-card').hidden = true;
  $('error-card').hidden = false;
  showHint(null);
  $('log-box').open = Boolean($('log').textContent);
  polling = false;
}

async function begin(command, parameters) {
  showProgress();
  try {
    await invoke(command, parameters);
    if (!polling) {
      polling = true;
      started = Date.now();
      elapsed();
      await poll();
    }
  } catch (error) {
    showError(String(error));
  }
}

async function poll() {
  try {
    const state = await invoke('setup_status');
    const log = $('log');
    const follow = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    log.textContent = state.lines.join('\n');
    if (follow) log.scrollTop = log.scrollHeight;
    lastLine = state.lines.at(-1) || '';
    $('message').textContent = lastLine ? localize(lastLine) : t('starting');
    showHint(state.hint);
    if (state.error) {
      showError(state.error);
      return;
    }
    if (state.ready) {
      // The music page starts in a language chosen here, once per new choice; afterwards it
      // keeps its own saved choice.
      let sent = null;
      try { sent = localStorage.getItem('language-sent'); } catch { /* Storage is optional. */ }
      const chosen = sent !== chosenLanguage() ? chosenLanguage() : null;
      await invoke('open_studio', { language: chosen });
      try { if (chosen) localStorage.setItem('language-sent', chosen); } catch { /* Storage is optional. */ }
      polling = false;
      return;
    }
    setTimeout(poll, 300);
  } catch (error) {
    showError(String(error));
  }
}

// ---- the interface language ----

// The language picked on this page, or null while the page follows the system.
function chosenLanguage() {
  let saved = null;
  try { saved = localStorage.getItem('language'); } catch { /* Storage is optional. */ }
  return Object.hasOwn(STRINGS, saved ?? '') ? saved : null;
}

// Put every text on the page in the current language, including what is already shown.
function applyLanguage() {
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : language;
  document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-text]').forEach((node) => { node.textContent = t(node.dataset.text); });
  $('language').value = language;
  $('language').setAttribute('aria-label', t('language'));
  $('token').placeholder = t('download.token');
  $('sheetsage2').title = t('models.sheet');
  $('audio-encoder').title = t('models.encoder_info');
  $('models').placeholder = t('models.placeholder');
  showNews();
  if (onboarding) {
    for (const tile of document.querySelectorAll('.package-tile')) tile.refresh();
    catalogText();
    showHardware();
    showPlan();
    showModels();
    if (!downloading) showOffer();
  }
  if (!$('page-launch').hidden) {
    $('launch-title').textContent = t(problem ? 'title.attention' : 'title.preparing');
    $('description').textContent = t(problem ? 'attention.lead' : 'description');
    if (problem) $('error-text').textContent = localize(problem);
    else $('message').textContent = lastLine ? localize(lastLine) : t('starting');
    showHint();
  }
}

function setLanguage(code) {
  language = code;
  try { localStorage.setItem('language', code); } catch { /* Storage is optional. */ }
  applyLanguage();
}

for (const [code, name] of Object.entries(LANGUAGE_NAMES)) {
  if (Object.hasOwn(STRINGS, code)) $('language').append(new Option(name, code));
}
// The native side keeps the choice too: its menus and dialogs follow it, and it is there when
// this page's storage is not.
$('language').addEventListener('change', () => {
  setLanguage($('language').value);
  invoke('set_language', { language }).catch(() => {});
});

// ---- this computer ----

function note(list, text, kind) {
  list.append(element('li', kind, text));
}

// One line of a card: what it is on the left, what was found on the right.
function fact(list, name, value, kind) {
  list.append(element('dt', '', name), element('dd', kind, value));
}

const shortName = (name) => name.replace(/^NVIDIA\s+/i, '').replace(/^GeForce\s+/i, '');

function showHardware() {
  const { hardware, recommended } = onboarding;
  const gpu = hardware.gpus[0];
  const notes = $('computer-notes');
  const facts = $('facts');
  notes.replaceChildren();
  facts.replaceChildren();
  $('vram').hidden = true;
  $('tier').hidden = true;
  if (!gpu) {
    $('gpu-name').textContent = t('hardware.none');
    note(notes, t('hardware.none.detail'));
  } else {
    const total = gib(gpu.total_bytes);
    $('gpu-name').textContent = shortName(gpu.name);
    if (recommended && !mlx()) {
      $('tier').hidden = false;
      $('tier').textContent = t(hardware.simulated ? 'tier.simulated' : 'tier', { tier: recommended.tier });
    }
    if (gpu.free_bytes != null && gpu.total_bytes > 0) {
      const used = gib(gpu.total_bytes - gpu.free_bytes);
      $('vram').hidden = false;
      $('vram-used').style.width = `${Math.min(100, (used / total) * 100)}%`;
      $('vram-used-text').textContent = t('hardware.used', { used: decimal(used, 1) });
      $('vram-free-text').textContent = t('hardware.free', { free: decimal(gib(gpu.free_bytes), 1) });
      if (used > 2) note(notes, t('other.programs', { used: decimal(used, 1) }), 'warning');
    }
    fact(facts, t(hardware.unified_memory ? 'hardware.unified' : 'hardware.vram'), ordered(`${decimal(total, 1)} GiB`));
    if (gpu.driver) fact(facts, t('hardware.driver'), gpu.driver);
  }
  hardware.gpus.slice(1).forEach((other) =>
    fact(facts, t('hardware.other'), ordered(`${shortName(other.name)} · ${Math.round(gib(other.total_bytes))} GiB`)));
  // Shared memory is one memory: it is listed once.
  if (hardware.ram_bytes && !(gpu && hardware.unified_memory)) fact(facts, t('hardware.memory'), ordered(`${Math.round(gib(hardware.ram_bytes))} GiB`));
  fact(facts, t('hardware.system'), ordered(`${{ macos: 'macOS', windows: 'Windows', linux: 'Linux' }[hardware.os] || hardware.os} · ${{ aarch64: 'ARM64', x86_64: 'x64' }[hardware.arch] || hardware.arch}`));
  if (recommended && !recommended.supported) note(notes, t('plan.unsupported'), 'warning');
}

// ---- how the models will run ----

// The choices as the form shows them, and the same from a plan or a saved launch object.
const choicesOf = (source) => (mlx() ? { staged: Boolean(source.staged) } : {
  precision: source.precision,
  staged: Boolean(source.staged),
  ...Object.fromEntries(SWITCHES.map((name) => [name, Boolean(source[name])])),
});
const radio = (name) => document.querySelector(`input[name="${name}"]:checked`)?.value;
const setRadio = (name, value) => {
  const input = document.querySelector(`input[name="${name}"][value="${value}"]`);
  if (input) input.checked = true;
};

function formChoices() {
  if (mlx()) return { staged: radio('staged') === 'true' };
  return {
    precision: radio('precision'),
    staged: radio('staged') === 'true',
    ...Object.fromEntries(SWITCHES.map((name) => [name, $(name).checked])),
  };
}

function fillForm(choices) {
  if (choices.precision) setRadio('precision', choices.precision);
  setRadio('staged', String(choices.staged));
  SWITCHES.forEach((name) => { $(name).checked = Boolean(choices[name]); });
}

const sameChoices = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const generation = (staged) => t(staged ? 'short.staged' : 'short.streamed');

function showPlan() {
  const plan = onboarding.recommended;
  const notes = $('notes');
  const facts = $('plan-facts');
  notes.replaceChildren();
  facts.replaceChildren();
  if (!plan) {
    $('plan-origin').textContent = t('origin.default');
    $('plan-title').textContent = t('plan.none.title');
    $('plan-text').textContent = t('plan.none');
    $('adjust').hidden = true;
    $('reset').hidden = true;
    return;
  }
  const chosen = formChoices();
  const recommended = choicesOf(plan);
  const same = sameChoices(chosen, recommended);
  const switches = SWITCHES.filter((name) => chosen[name]).map((name) => t(`switch.${name}`));
  const chip = mlx() ? '.mlx' : '';
  $('plan-origin').textContent = t(same ? 'origin.recommended' : 'origin.yours');
  $('plan-origin').classList.toggle('accent', same);
  $('plan-title').textContent = mlx()
    ? generation(chosen.staged)
    : `${chosen.precision.toUpperCase()} · ${generation(chosen.staged)}`;
  $('plan-text').textContent = same
    ? t(`plan.recommended${chip}`, { tier: plan.tier })
    : t(`plan.yours${chip}`, { tier: plan.tier, precision: plan.precision.toUpperCase(), generation: generation(plan.staged) });
  fact(facts, t('choice.precision'), mlx() ? t('precision.mlx', { bits: mlxBits() }) : t(`precision.${chosen.precision}`));
  fact(facts, t('choice.generation'), t(chosen.staged ? 'generation.staged' : 'generation.streamed'));
  if (!mlx()) fact(facts, t('choice.memory'), switches.length ? switches.join(t('separator')) : t('switch.none'));
  if (same) {
    fact(facts, t('basis'), t(`basis.${plan.basis}.badge${chip}`));
    if (plan.basis !== 'measured') note(notes, t(`basis.${plan.basis}${chip}`));
    if (mlx() && plan.staged) note(notes, t('plan.slow.mlx'));
  }
  $('reset').hidden = same;
  $('generation-note').textContent = t(chosen.staged ? 'generation.staged' : 'generation.streamed');
  if (mlx()) return;
  // Under the choices, what the selected one means.
  const missing = Boolean(inspection?.exists && !inspection.precisions.includes(chosen.precision));
  $('precision-note').textContent = t(`precision.${chosen.precision}`) + (missing ? ` ${t('mark.missing')}` : '');
  $('precision-note').classList.toggle('warning', missing);
}

function fillPrecisions() {
  const list = $('precisions');
  const current = radio('precision');
  list.replaceChildren();
  for (const precision of PRECISIONS) {
    const label = element('label', 'pill');
    const input = element('input');
    input.type = 'radio';
    input.name = 'precision';
    input.value = precision;
    label.append(input, element('span', '', precision.toUpperCase()));
    if (onboarding.recommended?.precision === precision) label.classList.add('recommended');
    if (inspection?.exists && !inspection.precisions.includes(precision)) label.classList.add('absent');
    list.append(label);
  }
  if (current) setRadio('precision', current);
}

// ---- model files ----

function stepChoices() {
  if (!$('step15').checked) return {};
  const prefix = radio('step-size') === '4B' ? 'xl-' : '';
  return { step_lm: radio('step-lm'), step_dit: prefix + radio('step-variant'), step_vae: radio('step-vae') };
}

// Cards reflect only recipes supported by the installed engine. Keep all
// panels mounted so that changing tabs never drops an explicit selection.
const modelNames = {
  flash: 'V1 Flash', yue2: 'YuE2', 'ace-step-1.5': 'ACE-Step 1.5', 'ace-step-1.0': 'ACE-Step 1.0',
  'flash-q4': 'Flash GGUF · Q4', 'flash-q8': 'Flash GGUF · Q8', 'flash-f16': 'Flash GGUF · F16',
  supertonic: 'Supertonic 3', 'moss-sfx': 'MOSS SoundEffect v2',
};
// One list for every family that audio.cpp, sd.cpp and llama.cpp run, found by what it is for, what it can do and how it
// is licensed, and sorted by our picks, popularity, release date or size.
const featured = ['ace_music', 'ace_step', 'yue2', 'heartmula', 'supertonic', 'pocket_tts', 'qwen3_tts', 'kokoro_tts',
  'moss_soundeffect', 'stable_audio', 'htdemucs', 'bs_roformer', 'mel_band_roformer', 'htdemucs_6stems', 'deformer',
  'rosvot', 'muscriptor', 'dettato', 'qwen3_asr', 'soulx_singer', 'seed_vc', 'controlfoley', 'minimax_h3'];
// Studio models work on a song's tracks: separation, transcription to MIDI, voice conversion,
// singing synthesis and lyrics transcription. None of them starts the service.
const studioKinds = ['sep', 'midi', 'svc', 'svs', 'asr'];
const USE_COLORS = {
  music: '#ff5c8a', words: '#facc15', speech: '#4d8dff', sfx: '#ffb84d', stems: '#2fd2a2', midi: '#a78bfa', voice: '#ff7a45',
  sing: '#f472b6', asr: '#38bdf8', restore: '#84cc16', chat: '#22d3ee', analysis: '#94a3b8', artwork: '#c084fc', clip: '#fb7185', video: '#e879f9',
  other: '#71717a',
};
const CAPABILITIES = {
  speaker_reference: 'clone', voice_design: 'design', built_in_voices: 'voices', emotion_control: 'emotion',
  style_control: 'style', long_form: 'long', lyrics: 'lyrics', instrumental: 'instrumental', multi_speaker: 'multi',
  word_timestamps: 'timestamps', partial_results: 'streaming', singing: 'singing', prompt_editing: 'editing',
};
const SIZES = [['s', '< 1 GB', 0, 2 ** 30], ['m', '1–4 GB', 2 ** 30, 4 * 2 ** 30], ['l', '4–10 GB', 4 * 2 ** 30, 10 * 2 ** 30], ['xl', '> 10 GB', 10 * 2 ** 30, Infinity]];
const LICENSES = { yes: 'ok', conditional: 'conditional', no: 'nc' };
const STATUSES = ['supported', 'experimental', 'community', 'testing'];
// What the web page's "add a model" links ask for, as a filter.
const TASK_USES = { music: 'music', tts: 'speech', sfx: 'sfx', sep: 'stems', picture: 'artwork', clip: 'clip', write: 'words' };
const ANALYSIS = ['classify', 'diar', 'speaker', 'vad', 'wake_word', 'turn'];
let implicitFlash = false;
let families = [];
// What an image model is good at (its tags in the catalog), and whether it draws in a few steps.
const PICTURE_CAPS = ['fast', 'photo', 'art', 'anime', 'text'];
// The Studio's "Install engine" opens Setup with ?task=studio; see chooseStudioModels().
let studioRequest = false;
const filters = { uses: new Set(), caps: new Set(), langs: new Set(), sizes: new Set(), license: new Set(), status: new Set(), local: false, query: '', sort: 'rec' };

function audioSelections() {
  return Object.keys(onboarding.audio_models || {}).filter(id => $(id)?.checked);
}

// What sd.cpp draws and llama.cpp writes stands beside whatever makes the music, and so does pi, which
// speaks with language models that run online; none starts the service. Each has its cards, its selection
// and its downloads under the same name.
const BESIDE = {
  pictures: { kind: 'picture', engine: 'sd.cpp', ready: 'picture_engine_ready', system: 'models.sd.system', unsupported: 'models.sd.unsupported' },
  writers: { kind: 'text', engine: 'llama.cpp', ready: 'writer_engine_ready', system: 'models.llama.system', unsupported: 'models.llama.unsupported' },
  online: { kind: 'text', engine: 'pi', about: 'models.pi.about', ready: 'online_ready', system: 'models.pi.system', unsupported: 'models.pi.unsupported' },
};
const ENGINES = ['audio.cpp', ...Object.values(BESIDE).map(({ engine }) => engine)];
const besideModels = name => onboarding[name]?.models || {};
const besideSelections = name => Object.keys(besideModels(name)).filter(id => $(id)?.checked);
const besideSelected = () => Object.keys(BESIDE).flatMap(besideSelections);

// Their models in the shape of audio.cpp's cards: one library shows all.
function besideCards(name) {
  const { kind, engine } = BESIDE[name];
  return Object.entries(besideModels(name)).map(([id, card]) => [id, {
    ...card, kind, beside: name, label: `${card.title} ${card.variant}`, format: card.variant, backend: engine,
  }]);
}

const downloaded = id => ['audiocpp', ...Object.keys(BESIDE)].some(name => inspection?.[name]?.includes(id));

// A model that makes songs is in the folder. Making them online is offered only without one:
// pressing it would take somebody away from the model they have, to one that asks for a key.
const makesSongsHere = () => Boolean(inspection && (inspection.yue2 || inspection.step10 || inspection.step15.length
  || inspection.audiocpp?.some(id => onboarding.audio_models?.[id]?.kind === 'music')
  || (inspection.dit && inspection.decoder && (mlx() ? inspection.mlx_bits && inspection.drafter : inspection.precisions.length))));
const nothingChosen = () => !playableModels().length && !audioSelections().length && !besideSelected().length;

function playableModels() {
  return [
    $('flash').checked && 'flash', $('yue2').checked && 'yue2',
    $('step15').checked && 'ace-step-1.5', $('step10').checked && 'ace-step-1.0',
    // Studio models run beside the engine for one song at a time; they never start the service.
    ...audioSelections().filter(id => !onboarding.audio_models[id].download_only && !studioKinds.includes(onboarding.audio_models[id].kind)),
  ].filter(Boolean);
}

// Show only declared family languages. Keep unlabelled packages in the unfiltered list.
function languageCodes(card) {
  if (!Array.isArray(card.languages)) return [];
  // Family specs mix locale tags, dialect names (ar-MSA) and free text.
  // Pass only the primary language to Intl, even for non-standard dialects.
  return [...new Set(card.languages.flatMap(value => {
    const match = /^([a-z]{2,3})(?:[-_][a-z]+)?$/i.exec(value);
    return match ? [match[1].toLowerCase()] : [];
  }))];
}

// The entry of BESIDE that runs a family, if one does.
const besideOf = family => family.variants[0][1].beside;

function describe(family) {
  const about = BESIDE[besideOf(family)]?.about;
  return about ? t(about) : pictureDescription(family.description, language);
}

// What a family is for. The package kind decides the Studio tools; the family's declared
// tasks and capabilities decide the rest.
function usesOf(card) {
  if (card.kind === 'picture') return [card.video ? 'clip' : 'artwork'];
  if (card.kind === 'text') return ['words'];
  const tasks = new Set(card.tasks || []);
  const caps = card.capabilities || {};
  if (card.kind === 'other' && tasks.has('sfx') && !tasks.has('music')) return ['video'];
  const uses = new Set();
  const byKind = { music: 'music', tts: 'speech', sfx: 'sfx', sep: 'stems', midi: 'midi', svc: 'voice', svs: 'sing', asr: 'asr' };
  if (byKind[card.kind]) uses.add(byKind[card.kind]);
  if (!studioKinds.includes(card.kind)) {
    if (tasks.has('music')) uses.add('music');
    if (['tts', 'clone', 'design'].some(task => tasks.has(task))) uses.add('speech');
    if (tasks.has('vc') || tasks.has('svc')) uses.add('voice');
  }
  if (tasks.has('asr') || tasks.has('align')) uses.add('asr');
  if ((caps.s2s || []).includes('audio_enhancement')) uses.add('restore');
  if (tasks.has('s2s') && (caps.s2s || []).includes('speaker_reference') && !tasks.has('vc') && !tasks.has('svc')) uses.add('chat');
  if (ANALYSIS.some(task => tasks.has(task)) || (tasks.has('midi') && card.kind !== 'midi' && !uses.has('midi'))) uses.add('analysis');
  if (!uses.size) uses.add('other');
  return [...uses];
}

function capabilitiesOf(card) {
  if (card.kind === 'picture') return [...(card.steps <= 8 ? ['fast'] : []), ...card.tags];
  return [...new Set(Object.values(card.capabilities || {}).flat().map(name => CAPABILITIES[name]).filter(Boolean))];
}

// Hugging Face likes and GitHub stars are on different scales: rank each within its site.
function rankPopularity(list) {
  // Image and language models collect far more likes than audio models, so each kind is ranked
  // among itself.
  const scale = f => f.ranking?.likes == null ? null : besideOf(f) || f.ranking.source;
  for (const site of ['huggingface', 'github', ...Object.keys(BESIDE)]) {
    const ranked = list.filter(f => scale(f) === site).sort((a, b) => a.ranking.likes - b.ranking.likes);
    ranked.forEach((family, index) => { family.hot = (index + 1) / ranked.length; });
  }
}

function familyMatches(family, skip) {
  const f = filters;
  if (skip !== 'uses' && f.uses.size && !family.uses.some(use => f.uses.has(use))) return false;
  if (skip !== 'caps' && f.caps.size && ![...f.caps].every(cap => family.caps.includes(cap))) return false;
  if (skip !== 'langs' && f.langs.size && !family.langs.some(code => f.langs.has(code))) return false;
  if (skip !== 'sizes' && f.sizes.size && !family.variants.some(([, card]) =>
    SIZES.some(([key, , low, high]) => f.sizes.has(key) && card.size >= low && card.size < high))) return false;
  if (skip !== 'license' && f.license.size && !f.license.has(family.ranking?.commercial)) return false;
  if (skip !== 'status' && f.status.size && !f.status.has(family.status)) return false;
  if (f.local && !family.variants.some(([id]) => downloaded(id))) return false;
  if (f.query && !f.query.split(/\s+/).every(word => family.text.includes(word))) return false;
  return true;
}

const sorters = {
  rec: (a, b) => a.featured - b.featured || (b.hot ?? -1) - (a.hot ?? -1),
  hot: (a, b) => (b.hot ?? -1) - (a.hot ?? -1),
  new: (a, b) => (b.ranking?.released || '').localeCompare(a.ranking?.released || ''),
  small: (a, b) => a.size - b.size,
};

function chip(label, color, on, count, toggle) {
  const button = element('button', 'chip' + (on ? ' on' : '') + (count === 0 && !on ? ' empty' : ''));
  button.type = 'button';
  button.setAttribute('aria-pressed', String(on));
  if (color) {
    button.style.setProperty('--tone', color);
    button.append(element('i', 'dot'));
  }
  button.append(element('span', '', label));
  if (count != null) button.append(element('em', '', String(count)));
  button.onclick = toggle;
  return button;
}

function flip(set, key) {
  set.has(key) ? set.delete(key) : set.add(key);
  filterCatalog();
}

const languageName = code => {
  try { return new Intl.DisplayNames([language], { type: 'language' }).of(code) || code; } catch { return code; }
};

function renderFilters() {
  const uses = $('catalog-uses');
  const base = families.filter(family => familyMatches(family, 'uses'));
  uses.replaceChildren(chip(t('models.all'), '#f5f5f7', !filters.uses.size, base.length, () => { filters.uses.clear(); filterCatalog(); }));
  for (const [use, color] of Object.entries(USE_COLORS)) {
    if (!families.some(family => family.uses.includes(use))) continue;
    const count = base.filter(family => family.uses.includes(use)).length;
    uses.append(chip(t('models.use.' + use), color, filters.uses.has(use), count, () => flip(filters.uses, use)));
  }
  const facets = $('catalog-facets');
  facets.replaceChildren();
  const counted = (skip, test) => families.filter(family => familyMatches(family, skip) && test(family)).length;
  const row = (label, chips) => {
    if (!chips.length) return;
    const line = element('div', 'chips');
    line.append(...chips);
    facets.append(element('span', 'facet-label', t(label)), line);
  };
  const present = list => list.filter(([, count, on]) => count > 0 || on);
  row('models.facet.caps', present([...new Set([...Object.values(CAPABILITIES), ...PICTURE_CAPS])].map(cap =>
    [cap, counted('caps', family => family.caps.includes(cap)), filters.caps.has(cap)]))
    .map(([cap, count, on]) => chip(t('models.cap.' + cap), null, on, count, () => flip(filters.caps, cap))));
  const spoken = {};
  for (const family of families) for (const code of family.langs) spoken[code] = (spoken[code] || 0) + 1;
  const common = Object.entries(spoken).sort((a, b) => b[1] - a[1]).slice(0, 14).map(([code]) => code);
  for (const code of filters.langs) if (!common.includes(code)) common.push(code);
  const languages = common.map(code => [code, counted('langs', family => family.langs.includes(code)), filters.langs.has(code)]);
  // Nothing found speaks a language, as with picture models: no row of zeros.
  if (languages.some(([, count, on]) => count || on)) {
    row('models.facet.lang', languages.map(([code, count, on]) => chip(languageName(code), null, on, count, () => flip(filters.langs, code))));
  }
  row('models.facet.size', SIZES.map(([key, label, low, high]) =>
    chip(label, null, filters.sizes.has(key), counted('sizes', family => family.variants.some(([, card]) => card.size >= low && card.size < high)), () => flip(filters.sizes, key))));
  row('models.facet.license', present(Object.keys(LICENSES).map(key =>
    [key, counted('license', family => family.ranking?.commercial === key), filters.license.has(key)]))
    .map(([key, count, on]) => chip(t('models.license.' + key), null, on, count, () => flip(filters.license, key))));
  row('models.facet.status', present(STATUSES.map(key =>
    [key, counted('status', family => family.status === key), filters.status.has(key)]))
    .map(([key, count, on]) => chip(t('models.' + key), null, on, count, () => flip(filters.status, key))));
  const local = element('button', 'switch' + (filters.local ? ' on' : ''));
  local.type = 'button';
  local.setAttribute('role', 'switch');
  local.setAttribute('aria-checked', String(filters.local));
  local.append(element('span', 'track'), element('span', '', t('models.only_local')));
  local.onclick = () => { filters.local = !filters.local; filterCatalog(); };
  const line = element('div', 'chips');
  line.append(local);
  facets.append(element('span', 'facet-label', t('models.facet.local')), line);
}

function renderActive() {
  const box = $('catalog-active');
  box.replaceChildren();
  const add = (label, remove) => {
    const tag = element('span', 'active-filter', label);
    const close = element('button', '', '×');
    close.type = 'button';
    close.setAttribute('aria-label', t('models.clear') + ' · ' + label);
    close.onclick = remove;
    tag.append(close);
    box.append(tag);
  };
  filters.uses.forEach(key => add(t('models.use.' + key), () => flip(filters.uses, key)));
  filters.caps.forEach(key => add(t('models.cap.' + key), () => flip(filters.caps, key)));
  filters.langs.forEach(key => add(languageName(key), () => flip(filters.langs, key)));
  filters.sizes.forEach(key => add(SIZES.find(size => size[0] === key)[1], () => flip(filters.sizes, key)));
  filters.license.forEach(key => add(t('models.license.' + key), () => flip(filters.license, key)));
  filters.status.forEach(key => add(t('models.' + key), () => flip(filters.status, key)));
  if (filters.local) add(t('models.only_local'), () => { filters.local = false; filterCatalog(); });
  if (filters.query) add('“' + filters.query + '”', () => { filters.query = ''; $('catalog-search').value = ''; filterCatalog(); });
  if (box.children.length > 1) {
    const clear = element('button', 'link-button', t('models.clear'));
    clear.type = 'button';
    clear.onclick = () => {
      for (const key of ['uses', 'caps', 'langs', 'sizes', 'license', 'status']) filters[key].clear();
      filters.local = false;
      filters.query = '';
      $('catalog-search').value = '';
      filterCatalog();
    };
    box.append(clear);
  }
  box.hidden = !box.children.length;
}

function filterCatalog() {
  if (!families.length) return;
  renderFilters();
  renderActive();
  const grid = $('cpp-grid');
  const shown = families.filter(family => familyMatches(family)).sort(sorters[filters.sort]);
  const before = new Set([...grid.children].filter(tile => !tile.hidden));
  for (const family of families) family.tile.hidden = !shown.includes(family);
  grid.append(...shown.map(family => family.tile));
  shown.slice(0, 24).forEach((family, index) => {
    family.tile.refresh();
    if (!before.has(family.tile) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      family.tile.animate([{ opacity: 0, transform: 'translateY(8px) scale(.985)' }, { opacity: 1, transform: 'none' }],
        { duration: 320, delay: index * 16, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
    }
  });
  shown.slice(24).forEach(family => family.tile.refresh());
  $('catalog-count').textContent = t('models.count', { shown: shown.length, total: families.length });
  $('catalog-empty').hidden = shown.length > 0;
  // Said where these models are being looked at, not to everyone who picks a voice.
  const kinds = new Set(shown.map(besideOf));
  const problem = kinds.size === 1 && besideProblem([...kinds][0]);
  $('beside-unsupported').hidden = !problem;
  $('beside-unsupported').textContent = problem || '';
}

// Why this computer runs none of these models, or nothing.
function besideProblem(name) {
  if (!name || onboarding[name].supported) return '';
  const system = onboarding[name].needs_system;
  return system ? t(BESIDE[name].system, { system }) : t(BESIDE[name].unsupported);
}

function placeSortThumb() {
  const sort = $('catalog-sort');
  const on = sort.querySelector('[aria-checked="true"]');
  if (!on || !on.offsetWidth) return;
  const thumb = sort.querySelector('.thumb');
  thumb.style.width = on.offsetWidth + 'px';
  thumb.style.transform = `translateX(${on.offsetLeft - 3}px)`;
}

function setSort(key) {
  filters.sort = key;
  for (const button of $('catalog-sort').querySelectorAll('button')) {
    button.setAttribute('aria-checked', String(button.dataset.sort === key));
    button.tabIndex = button.dataset.sort === key ? 0 : -1;
  }
  placeSortThumb();
  filterCatalog();
}

// One tile per family. Changing the package of a checked tile updates the
// download and the startup choice together.
function familyCard(family, active) {
  const { variants } = family;
  const tile = element('div', 'package-tile');
  tile.style.setProperty('--tone', USE_COLORS[family.uses[0]]);
  const beside = besideOf(family);
  const label = element('label');
  const check = element('input');
  check.type = 'checkbox';
  const head = element('span', 'tile-head');
  const mark = element('span', 'tile-mark', (family.title.match(/[\p{L}\p{N}]/u) || ['?'])[0]);
  mark.setAttribute('aria-hidden', 'true');
  const names = element('span', 'tile-names');
  const title = element('strong', '', family.title);
  const badges = element('span', 'badges');
  names.append(title, badges);
  head.append(mark, names, check);
  const description = element('span', 'tile-description');
  const tags = element('span', 'tags');
  const stats = element('span', 'stats figures');
  const menu = element('select');
  const link = element('a', 'package-link', '↗');
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  const rank = ([id, card]) => {
    if (id === active) return 0;
    if (['flash-q4', 'supertonic', 'moss-sfx'].includes(id)) return 1;
    if (card.download_only) return 5;
    if (card.recommended) return 2;
    return id.includes('q8_0') ? 3 : 4;
  };
  // Beside the music models only the recommended size comes before the others.
  variants.sort(beside ? ([, a], [, b]) => Number(b.recommended) - Number(a.recommended) : (a, b) => rank(a) - rank(b));
  const first = variants[0][1];
  for (const [id, card] of variants) {
    const variant = card.label.replace(first.title, '').trim() || card.format.toUpperCase();
    menu.append(new Option(variant, id));
    const engine = beside ? BESIDE[beside].engine : 'audio.cpp';
    modelNames[id] = id === engine ? card.label : `${card.label} · ${engine}`;
  }
  let picked = false;
  function updatePackage() {
    variants.forEach(([, item], index) => {
      const option = menu.options[index];
      option.label = option.text + (item.size ? ' · ' + amount(item.size) : '');
    });
    // The size that is here already, until another one is asked for.
    if (!picked && !check.checked && !downloaded(menu.value)) {
      const here = variants.find(([id]) => downloaded(id));
      if (here) menu.value = here[0];
    }
    const card = variants.find(([id]) => id === menu.value)[1];
    description.textContent = describe(family);
    const absent = besideProblem(beside) || (card.memory ? t('models.memory', { needed: Math.ceil(gib(card.size)), memory: Math.round(gib(card.memory)) }) : '');
    check.disabled = Boolean(absent);
    if (absent && check.checked) check.checked = false;
    tile.classList.toggle('absent', Boolean(absent));
    tile.title = absent;
    check.id = menu.value;
    check.setAttribute('aria-label', family.title);
    menu.setAttribute('aria-label', family.title + ' · ' + t('step.models'));
    menu.title = card.label;
    link.href = card.page || 'https://huggingface.co/' + card.repo;
    link.title = link.href.replace('https://huggingface.co/', '');
    link.setAttribute('aria-label', family.title + ' · ' + (link.hostname === 'github.com' ? 'GitHub' : 'Hugging Face'));
    tags.replaceChildren();
    for (const use of family.uses) {
      const tag = element('span', 'use', t('models.use.' + use));
      tag.style.setProperty('--tone', USE_COLORS[use]);
      tags.append(tag);
    }
    for (const cap of family.caps.slice(0, 4)) tags.append(element('span', '', t('models.cap.' + cap)));
    if (family.langs.length) {
      tags.append(element('span', '', family.langs.length > 3
        ? t('models.languages_n', { count: family.langs.length }) : family.langs.map(languageName).join(' · ')));
    }
    const ranking = family.ranking || {};
    const have = variants.some(([id]) => downloaded(id));
    const badge = (text, kind) => element('span', 'badge ' + kind, text);
    badges.replaceChildren(...[
      family.fresh && badge(t('models.new'), 'new'),
      have && badge(t('models.downloaded'), 'have'),
      LICENSES[ranking.commercial] && badge(t('models.license.' + ranking.commercial), LICENSES[ranking.commercial]),
      ['experimental', 'community', 'testing'].includes(card.status) && badge(t('models.' + card.status), 'plain'),
      card.download_only && badge(t('models.files_only'), 'plain'),
      card.gated && badge(t('models.access'), 'plain'),
    ].filter(Boolean));
    stats.replaceChildren(...[
      ranking.likes != null && element('span', '', (ranking.source === 'github' ? '★ ' : '♥ ') + compact(ranking.likes)),
      ranking.released && element('span', '', t('models.released', { date: month(ranking.released) })),
      card.size && element('span', '', amount(card.size)),
      element('span', 'backend', card.download_only ? '' : beside ? card.backend : card.backend.toUpperCase()),
    ].filter(Boolean));
    tile.classList.toggle('chosen', check.checked);
  }
  check.checked = variants.some(([id]) => id === active);
  if (check.checked) menu.value = active;
  menu.onchange = event => {
    event.stopPropagation();
    picked = true;
    updatePackage();
    if (check.checked) check.dispatchEvent(new Event('change', { bubbles: true }));
  };
  check.addEventListener('change', () => tile.classList.toggle('chosen', check.checked));
  tile.refresh = updatePackage;
  updatePackage();
  label.append(head, description, tags, stats);
  tile.append(label, menu, link);
  return tile;
}

// A release month in the page's language, from an ISO date.
const month = iso => new Intl.DateTimeFormat(language, { year: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso));
const compact = number => new Intl.NumberFormat(language, { notation: 'compact', maximumFractionDigits: 1 }).format(number);

function setupAudioCards(saved, explicit) {
  const catalog = onboarding.audio_models || {};
  const requested = new URLSearchParams(location.search).get('task');
  studioRequest = requested === 'studio';
  const active = !explicit && saved.model === 'audiocpp' && catalog[saved.audiocpp] ? saved.audiocpp : null;
  implicitFlash = !explicit && (!onboarding.settings.onboarded || Boolean(requested)) && $('flash').checked;
  if (active) $('flash').checked = false;
  $('startup-model').replaceChildren();
  const groups = new Map();
  for (const [id, card] of [...Object.entries(catalog), ...Object.keys(BESIDE).flatMap(besideCards)]) {
    if (!card.family) continue;
    if (!groups.has(card.family)) groups.set(card.family, []);
    groups.get(card.family).push([id, card]);
  }
  families = [];
  [...groups].forEach(([name, variants]) => {
    const card = variants.find(([, c]) => c.recommended)?.[1] || variants[0][1];
    const family = {
      name, variants, title: card.title, description: card.description || '', status: card.status,
      ranking: card.ranking, uses: usesOf(card), caps: capabilitiesOf(card),
      langs: languageCodes(card), size: Math.min(...variants.map(([, c]) => c.size || Infinity)),
      featured: featured.includes(name) ? featured.indexOf(name) : card.beside && card.recommended ? 99 : 100,
    };
    // New: added to audio.cpp, or released for the others, within a month of when the rankings were fetched.
    const fetched = card.beside ? onboarding[card.beside].fetched : onboarding.rankings_date;
    const since = card.beside ? card.ranking.released : card.ranking?.added;
    family.fresh = Boolean(fetched && since && (new Date(fetched) - new Date(since)) / 864e5 <= 30);
    families.push(family);
    return family;
  });
  catalogText();
  rankPopularity(families);
  for (const family of families) family.tile = familyCard(family, active);
  $('cpp-grid').replaceChildren(...families.map(family => family.tile));
  $('cpp-library').hidden = !families.length;
  filters.uses.clear();
  if (TASK_USES[requested]) filters.uses.add(TASK_USES[requested]);
  setSort(filters.sort);
  if (requested && TASK_USES[requested]) requestAnimationFrame(() => $('cpp-library').scrollIntoView({ block: 'start' }));
}

// Words that depend on the page's language: search terms, placeholders and the note.
function catalogText() {
  for (const family of families) {
    family.text = [family.name, family.title, family.description, ...family.variants.flatMap(([id, c]) => [id, c.package, c.label, c.repo, c.license]),
      { pictures: 'sd.cpp stable-diffusion.cpp', writers: 'llama.cpp', online: 'api key' }[besideOf(family)] || 'audio.cpp',
      describe(family),
      ...family.uses.map(use => t('models.use.' + use)), ...family.caps.map(cap => t('models.cap.' + cap)),
      ...family.langs.map(languageName)].join(' ').toLowerCase();
  }
  $('catalog-note').textContent = onboarding.rankings_date ? t('models.popularity', { date: onboarding.rankings_date }) : '';
  $('catalog-search').placeholder = t('models.search');
  $('catalog-search').setAttribute('aria-label', t('models.search'));
  $('catalog-sort').setAttribute('aria-label', t('models.sort'));
  requestAnimationFrame(placeSortThumb);
}

function refreshStartup(preferred) {
  if (!onboarding.audio_models) return;
  const selected = playableModels();
  const list = $('startup-model');
  // A model that only draws, writes or separates is no choice here, and keeps the one that was made.
  const current = selected.includes(preferred) ? preferred : list.value;
  list.replaceChildren(...selected.map(id => new Option(modelNames[id], id)));
  if (selected.includes(current)) list.value = current;
  $('startup-row').hidden = selected.length < 2;
  const audio = audioSelections();
  const added = [...audio, ...besideSelected()];
  const licenses = $('package-licenses');
  licenses.hidden = !added.length;
  if (added.length) {
    $('package-links').replaceChildren(
      ...(audio.length ? modelLicenses.audio(audio.map(id => onboarding.audio_models[id])) : []),
      ...Object.keys(BESIDE).flatMap(name => {
        const cards = besideSelections(name).map(id => besideModels(name)[id]);
        return cards.length ? modelLicenses.beside(name, cards) : [];
      }));
  }
  const summary = $('selected-models');
  summary.replaceChildren();
  summary.hidden = !added.length;
  for (const id of [...selected.filter(id => !audio.includes(id)), ...added]) {
    const item = element('button', '', modelNames[id] + '  ×');
    item.type = 'button';
    item.onclick = () => $({ 'ace-step-1.5': 'step15', 'ace-step-1.0': 'step10' }[id] || id).click();
    summary.append(item);
  }
  filterCatalog();
}

// The scan accounts for an existing checkpoint of a different width.
// With an empty folder, download the last selected width or the default.
function mlxBits() {
  return inspection?.mlx_bits ?? onboarding.settings?.mlx_bits ?? 4;
}

function showModels(preferred) {
  refreshStartup(preferred);
  const list = $('models-status');
  const notes = $('models-notes');
  list.replaceChildren();
  notes.replaceChildren();
  const lm = mlx() ? Boolean(inspection?.mlx_bits) : Boolean(inspection?.precisions.length);
  const flash = $('flash').checked;
  const step = stepChoices();
  const matchesStep = ([lm, dit, vae]) => lm === step.step_lm && dit === step.step_dit && vae === step.step_vae;
  const stepReady = inspection?.step15.some(matchesStep);
  $('step-options').hidden = !step.step_lm;
  const native = $('yue2').checked;
  const step10 = $('step10').checked;
  const sheet = $('sheetsage2').checked;
  const encoder = $('audio-encoder').checked;
  // Keep the displayed rows and the Start button on the same selection.
  const extras = [];
  if (native) {
    extras.push(['YuE2', inspection?.weights.yue2, inspection?.yue2]);
  }
  if (step.step_lm) extras.push(['ACE-Step 1.5', inspection?.weights.step15.some(matchesStep), stepReady]);
  if (step10) extras.push(['ACE-Step 1.0', inspection?.weights.step10, inspection?.step10]);
  if (sheet) extras.push(['SheetSage2 + MERT', inspection?.weights.sheetsage2, inspection?.sheetsage2]);
  if (encoder) extras.push([t('models.encoder'), inspection?.weights.audio_encoder, inspection?.weights.audio_encoder]);
  const audio = audioSelections();
  if (onboarding.saved_engine && audio.includes(onboarding.saved_engine[0])) {
    extras.push(['audio.cpp · ' + onboarding.saved_engine[1], true, true]);
  }
  if (audio.some(id => id !== onboarding.saved_engine?.[0] && !onboarding.audio_models[id].download_only)) {
    const ready = inspection?.audio_engine_ready;
    extras.push([`audio.cpp · ${onboarding.audio_pin}`, ready, ready, 'models.pending_engine']);
  }
  for (const id of audio) {
    const installed = inspection?.audiocpp?.includes(id);
    extras.push([modelNames[id], installed, installed, 'models.pending_weights']);
  }
  for (const [name, { engine, ready }] of Object.entries(BESIDE)) {
    const chosen = besideSelections(name);
    if (!chosen.length) continue;
    const there = inspection?.[ready];
    extras.push([`${engine} · ${onboarding[name].version || onboarding[name].pin}`, there, there, 'models.pending_engine']);
    // pi is its own engine: one row, not two.
    for (const id of chosen.filter(id => id !== engine)) {
      const installed = inspection?.[name]?.includes(id);
      extras.push([modelNames[id], installed, installed, 'models.pending_weights']);
    }
  }
  const flashReady = !flash || (lm && (!mlx() || inspection.drafter)
    && inspection.dit && inspection.decoder);
  const filesFound = flashReady && extras.every(([, present]) => present);
  const ready = playableModels().length > 0 && filesFound && extras.every(([, , usable]) => usable);
  // pi is a program and comes from GitHub.
  $('third-party').hidden = !audio.length && besideSelected().every(id => id === 'pi') && !sheet && !encoder && !step.step_lm && !step10 && !native;
  // Show each license only once, including dependencies of the selected recipe.
  $('weight-licenses').hidden = !flash && !sheet && !encoder && !step.step_lm && !step10 && !native
    && !audio.some(id => id.startsWith('flash-') || id === 'supertonic' || id === 'moss-sfx');
  $('flash-license').hidden = !flash && !audio.some(id => id.startsWith('flash-'));
  $('supertonic-license').hidden = !audio.includes('supertonic');
  $('moss-license').hidden = !audio.includes('moss-sfx');
  $('step15-license').hidden = !step.step_lm;
  $('step10-license').hidden = !step10;
  $('scrag-license').hidden = step.step_vae !== 'scragvae';
  $('sheet-license').hidden = $('mert-license').hidden = !sheet;
  $('encoder-license').hidden = $('tokenizer-license').hidden = $('hissyfilter-license').hidden = !encoder;
  $('vae-license').hidden = !native;
  $('sheet-info').hidden = !sheet;
  $('encoder-info').hidden = !encoder;
  $('yue2-license').hidden = !native;
  if (!inspection) {
    note(notes, t('models.none'));
  } else if (!inspection.exists) {
    note(notes, t('models.create_folder'));
  } else {
    // File detection is independent of the managed runtime on a new computer.
    const found = (present, usable = present) => {
      if (!present) return [t('models.missing'), 'warning'];
      return usable ? [t('models.found'), ''] : [t('models.runtime'), 'warning'];
    };
    if (flash) {
      if (mlx()) {
        fact(list, t('models.lm'), ...found(lm));
        fact(list, t('models.drafter'), ...found(inspection.drafter));
      } else {
        fact(list, t('models.lm'),
          lm ? inspection.precisions.map((name) => name.toUpperCase()).join(' · ') : t('models.missing'),
          lm ? '' : 'warning');
      }
      fact(list, t('models.dit'), ...found(inspection.dit));
      fact(list, t('models.decoder'), ...found(inspection.decoder));
      if (!lm) note(notes, t(mlx() ? 'models.lm.none.mlx' : 'models.lm.none'), 'warning');
      if (mlx() && !inspection.drafter) note(notes, t('models.drafter.none'), 'warning');
      const wanted = onboarding.recommended && !mlx() ? formChoices().precision : null;
      if (wanted && inspection.loads && inspection.loads !== wanted) {
        note(notes, inspection.loads === 'bf16'
          ? t('models.oversize', { wanted: wanted.toUpperCase() })
          : t('models.substitute', { wanted: wanted.toUpperCase(), loads: inspection.loads.toUpperCase() }), 'warning');
      }
    }
    for (const [name, present, usable, pending] of extras) {
      if (!present && pending) fact(list, name, t(pending));
      else fact(list, name, ...found(present, usable));
    }
  }
  $('begin').disabled = downloading || !ready;
  showNextAction();
  if (!playableModels().length) {
    $('begin-hint').textContent = t('models.pick_start');
    return;
  }
  // Name what is missing: the rows that say so stand below the whole library.
  const missing = [...(flashReady ? [] : ['ACE Music V1 Flash']),
    ...extras.filter(([name, present]) => !present && !/^(audio|sd|llama)\.cpp · /.test(name)).map(([name]) => name.replace(/ · (audio|sd|llama)\.cpp$/, ''))];
  const engine = extras.some(([name, present]) => !present && name.startsWith('audio.cpp · '));
  if (inspection && missing.length) {
    const names = missing.slice(0, 3).join(t('separator')) + (missing.length > 3 ? ` +${missing.length - 3}` : '');
    $('begin-hint').textContent = t('begin.hint.missing', { names }) + (engine ? ' ' + t('begin.hint.engine') : '');
    return;
  }
  $('begin-hint').textContent = t(ready ? 'begin.hint.ready'
    : filesFound ? 'begin.hint.runtime' : 'begin.hint.models');
}

let inspectTimer;
let scanNumber = 0;
async function inspect() {
  clearTimeout(inspectTimer);
  const scan = ++scanNumber;
  const path = $('models').value.trim();
  const result = path
    ? await invoke('inspect_models', { path, precision: onboarding.recommended && !mlx() ? formChoices().precision : null })
    : null;
  if (scan !== scanNumber || path !== $('models').value.trim()) return;
  inspection = result;
  if (studioRequest && result) chooseStudioModels(result);
  fillPrecisions();
  if (onboarding.recommended) showPlan();
  showModels();
  $('online-card').hidden = makesSongsHere();
  askOffer();
}

// Tick the Studio models already in the folder (or HTDemucs when there are none), one
// package per family, so the plan lists the audio.cpp engine they run on and Start installs it.
function chooseStudioModels(result) {
  studioRequest = false;
  // Studio models run beside the music model: keep Flash or the saved engine chosen.
  implicitFlash = false;
  const studio = Object.keys(onboarding.audio_models || {}).filter(id => studioKinds.includes(onboarding.audio_models[id].kind));
  const have = studio.filter(id => result.audiocpp?.includes(id));
  for (const id of have.length ? have : studio.filter(id => id === 'htdemucs')) {
    const tile = families.find(family => family.variants.some(([variant]) => variant === id))?.tile;
    const check = tile?.querySelector('input[type="checkbox"]'), menu = tile?.querySelector('select');
    if (!check || check.checked) continue;
    menu.value = id;
    tile.refresh();
    check.checked = true;
    check.dispatchEvent(new Event('change', { bubbles: true }));
  }
  requestAnimationFrame(() => $('models-status').scrollIntoView({ block: 'center' }));
}

// ---- downloading the model files ----

let offer = null;           // what the hub would send for the current choices
let asked = 0;              // the latest question to the hub; earlier answers are dropped
let downloading = false;
let failure = null;         // why the last download ended, shown until something is changed

// Reuse Flash both on first setup and when returning from Settings. A missing
// audio model or a new precision still goes through the full download plan.
function addonsOnly() {
  if (!$('flash').checked) return true;
  if (!inspection || inspection.path !== $('models').value.trim()) return false;
  if (!audioSelections().length && !besideSelected().length && !$('sheetsage2').checked && !$('audio-encoder').checked && !$('step15').checked && !$('step10').checked && !$('yue2').checked) return false;
  if (!(inspection.dit && inspection.decoder)) return false;
  if (mlx()) return inspection.drafter && Boolean(inspection.mlx_bits);
  return onboarding.recommended ? inspection.precisions.includes(formChoices().precision) : inspection.precisions.length > 0;
}

const downloadRequest = () => ({
  addons_only: addonsOnly(),
  audiocpp: audioSelections(),
  pictures: besideSelections('pictures'),
  writers: besideSelections('writers'),
  pi: besideSelections('online').length > 0,
  path: $('models').value.trim(),
  precision: mlx() ? (mlxBits() === 16 ? 'bf16' : `int${mlxBits()}`) : onboarding.recommended ? formChoices().precision : null,
  yue2: $('yue2').checked,
  step10: $('step10').checked,
  ...stepChoices(),
  sheetsage2: $('sheetsage2').checked,
  audio_encoder: $('audio-encoder').checked,
  source: radio('source') || '',
  token: $('token').value.trim() || null,
});

// Sizes as people read them: megabytes until there is a gigabyte.
const amount = (bytes) => ordered(bytes < 2 ** 30 ? `${Math.round(bytes / 2 ** 20)} MiB` : `${decimal(gib(bytes), 2)} GiB`);

// The download card stands below the whole library. While the chosen models still have to be
// fetched, the bar at the bottom offers that download in the place of Start.
function showNextAction() {
  const fetching = $('begin').disabled && !downloading && !$('download-card').hidden;
  const size = $('download-size').textContent;
  $('fetch').hidden = !fetching;
  $('begin').hidden = fetching;
  $('fetch').disabled = $('download').disabled;
  $('fetch').textContent = $('download').textContent + (size ? ` · ${size}` : '');
}

// A failure is {kind, message} from the native side, or anything else as text.
function showOffer(error = failure) {
  const runtimeOnly = offer?.needs_install && !offer.remaining_bytes && !offer.unknown_size;
  $('download-title').textContent = t(runtimeOnly ? 'download.runtime' : 'download.title');
  const kind = error?.kind || (error ? 'other' : null);
  const hubName = error?.hub || 'Hugging Face';
  // A complete local installation can go straight to Start.
  $('download-card').hidden = Boolean(offer && !offer.remaining_bytes && !offer.needs_install && !error && !downloading);
  $('download-error').hidden = !error;
  $('download-error-text').textContent = error ? t(`download.error.${kind}`, { hub: hubName }) : '';
  $('download-error-detail').textContent = error ? (error.message ?? String(error)) : '';
  // A private repository needs a token: it can be typed here.
  if (kind === 'private' || kind === 'forbidden') {
    $('token-row').hidden = false;
    if (kind === 'private') $('token').focus();
  }
  const retry = !offer && Boolean(error);
  $('download').disabled = !retry && (!offer || (!offer.remaining_bytes && !offer.needs_install));
  $('download').textContent = t(retry ? 'retry' : runtimeOnly ? 'download.runtime'
    : offer?.needs_install ? 'download.install' : 'download.begin');
  if (!offer) {
    $('download-size').textContent = '';
    $('download-text').textContent = error ? t('download.unavailable') : t('download.asking');
    showNextAction();
    return;
  }
  setRadio('source', offer.source);
  // A partial size (e.g. just the engine) would understate the download.
  $('download-size').textContent = !offer.unknown_size && offer.remaining_bytes ? amount(offer.remaining_bytes) : '';
  showNextAction();
  const folders = (offer.folders || []).map(id => onboarding.audio_models?.[id]?.label || modelNames[id] || id).join(t('separator'));
  if (offer.folders?.some(name => ENGINES.includes(name))) {
    // An engine is installed separately from the user's weights folder.
    $('download-text').textContent = t('download.selection') + ' · ' + folders;
    return;
  }
  const message = offer.unknown_size ? 'download.offer' : !offer.remaining_bytes ? 'download.complete'
    : offer.remaining_bytes < offer.bytes ? 'download.partly' : 'download.offer';
  $('download-text').textContent = t(message, { folders, path: offer.path, remaining: amount(offer.remaining_bytes) });
}

async function askOffer() {
  if (downloading) return;
  const question = ++asked;
  if (nothingChosen()) {
    $('download-card').hidden = true;
    showNextAction();
    return;
  }
  $('download-card').hidden = false;
  offer = null;
  showOffer();
  let timer;
  try {
    // Mixed native installs can still need a remote listing. A stalled hub
    // must leave a working Retry action, never a permanently disabled button.
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject({ kind: 'unreachable', message: t('download.unavailable') }), 30000);
    });
    const answer = await Promise.race([invoke('models_offer', { request: downloadRequest() }), timeout]);
    if (question !== asked) return;
    offer = answer;
    showOffer();
  } catch (error) {
    if (question === asked) {
      failure = error;
      showOffer(error);
    }
  } finally {
    clearTimeout(timer);
  }
}

function showDownloading(on) {
  downloading = on;
  $('download-choices').hidden = on;
  $('download-progress').hidden = !on;
  ['models', 'browse', 'components'].forEach((id) => { $(id).disabled = on; });
  $('runtime-change').disabled = on || onboarding.runtime.fixed;
  if (on) $('begin').disabled = true;
  showNextAction();
}

let marks = [];             // (time, bytes) of the last polls, for the rate

function downloadMessage(progress) {
  if (!progress.bytes) return t('download.connecting');
  const now = Date.now();
  if (marks.length && progress.bytes_done < marks[marks.length - 1][1]) marks = [];
  marks.push([now, progress.bytes_done]);
  if (marks.length > 12) marks.shift();
  const [then, before] = marks[0];
  const rate = now > then ? ((progress.bytes_done - before) * 1000) / (now - then) : 0;
  const values = {
    percent: decimal((100 * progress.bytes_done) / progress.bytes, 1),
    done: amount(progress.bytes_done), total: amount(progress.bytes),
    rate: `${decimal(rate / 2 ** 20, 1)} MiB/s`, file: progress.mirror ? `${progress.file} · ${progress.mirror}` : progress.file, retries: progress.retries,
  };
  if (progress.retries) return t('download.retrying', values);
  return t(progress.checking ? 'download.checking' : 'download.progress', values);
}

async function followDownload() {
  const status = await invoke('download_status');
  const { progress } = status;
  if (status.running) {
    $('download-bar').style.width = `${progress.bytes ? (100 * progress.bytes_done) / progress.bytes : 0}%`;
    const phase = ENGINES.find(name => progress.file?.startsWith(name + ' · ')) || t('step.models');
    $('download-message').textContent = $('begin-hint').textContent = status.installing || phase + ' · ' + downloadMessage(progress);
    setTimeout(() => followDownload().catch((error) => { showDownloading(false); showOffer(error); }), 500);
    return;
  }
  showDownloading(false);
  if (status.path && !$('models').value.trim()) $('models').value = status.path;
  failure = status.error || null;
  await inspect();
}

$('download').addEventListener('click', async () => {
  if (!offer) {
    failure = null;
    await askOffer();
    return;
  }
  // Downloading into the default folder makes it the chosen one.
  if (!$('models').value.trim() && offer) $('models').value = offer.path;
  const request = downloadRequest();
  showDownloading(true);
  $('download-bar').style.width = '0%';
  $('download-message').textContent = t('download.connecting');
  $('download-error').hidden = true;
  marks = [];
  failure = null;
  try {
    await invoke('download_models', { request });
    await followDownload();
  } catch (error) {
    showDownloading(false);
    showOffer(error);
  }
});
// The card shows the progress, a failure and the token field a private repository needs.
$('fetch').addEventListener('click', () => {
  $('download-card').scrollIntoView({ block: 'center' });
  $('download').click();
});
$('download-stop').addEventListener('click', () => invoke('stop_download'));
const changed = () => { failure = null; askOffer(); };
document.querySelectorAll('input[name="source"]').forEach((input) => input.addEventListener('change', changed));
$('token').addEventListener('change', changed);
$('catalog-search').addEventListener('input', event => {
  filters.query = event.target.value.trim().toLowerCase();
  filterCatalog();
});
$('catalog-sort').addEventListener('click', event => {
  const button = event.target.closest('button');
  if (button) setSort(button.dataset.sort);
});
$('catalog-sort').addEventListener('keydown', event => {
  if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
  event.preventDefault();
  const keys = Object.keys(sorters);
  const forward = (event.key === 'ArrowRight') !== (document.documentElement.dir === 'rtl');
  setSort(keys[(keys.indexOf(filters.sort) + (forward ? 1 : -1) + keys.length) % keys.length]);
  $('catalog-sort').querySelector('[aria-checked="true"]').focus();
});
$('catalog-filters').addEventListener('click', () => {
  const open = $('catalog-facets').hidden;
  $('catalog-facets').hidden = !open;
  $('catalog-filters').setAttribute('aria-expanded', String(open));
});
addEventListener('resize', placeSortThumb);
$('components').addEventListener('change', ({ target }) => {
  if (target.id === 'startup-model' || target.id.startsWith('catalog-')) return;
  // On first install, picking speech alone should not download Flash as well.
  if (implicitFlash && target.checked && onboarding.audio_models?.[target.id]) $('flash').checked = false;
  // A model that draws or writes says nothing about which music model is wanted.
  if (!Object.keys(BESIDE).some(name => besideModels(name)[target.id])) implicitFlash = false;
  if (nothingChosen()) {
    showModels();
    ++asked;
    offer = null;
    $('download-card').hidden = true;
    showNextAction();
    return;
  }
  const id = { step15: 'ace-step-1.5', step10: 'ace-step-1.0' }[target.id] || target.id;
  showModels(target.checked && modelNames[id] ? id : undefined);
  changed();
});

async function showWizard() {
  tuningChanged = false;
  onboarding = await invoke('onboarding_state');
  reached = 0;
  $('models').value = onboarding.settings.models || '';
  $('runtime-folder').textContent = onboarding.runtime.folder;
  $('runtime-change').disabled = onboarding.runtime.fixed;
  const installed = onboarding.models;
  const launch = onboarding.settings.launch || {};
  const request = new URLSearchParams(location.search);
  const dit = request.get('step_dit') || launch.step_dit || 'xl-sft';
  const explicit = request.has('step_lm') || ['flash', 'yue2', 'step10'].includes(request.get('add'));
  $('step10').checked = request.get('add') === 'step10' || (!explicit && launch.model === 'ace-step-1.0');
  $('step15').checked = request.has('step_lm') || (!explicit && launch.model === 'ace-step-1.5');
  $('yue2').checked = request.get('add') === 'yue2' || (!explicit && launch.model === 'yue2');
  $('flash').checked = !$('step15').checked && !$('step10').checked && !$('yue2').checked
    && (explicit || launch.model !== 'acemusic-api');
  setupAudioCards(launch, explicit);
  setRadio('step-lm', request.get('step_lm') || launch.step_lm || '4B');
  setRadio('step-vae', request.get('step_vae') || launch.step_vae || 'official');
  setRadio('step-size', dit.startsWith('xl-') ? '4B' : '2B');
  setRadio('step-variant', dit.endsWith('turbo') ? 'turbo' : 'sft');
  $('sheetsage2').checked = request.get('add') === 'sheet' || Boolean(installed?.sheetsage2 && onboarding.settings.managed_sheet);
  $('audio-encoder').checked = request.get('add') === 'encoder' || Boolean(installed?.weights.audio_encoder);
  $('choice-precision').hidden = mlx();
  $('choice-memory').hidden = mlx();
  fillPrecisions();
  if (onboarding.recommended) {
    const saved = onboarding.settings.launch;
    // Saved manual choices are laid over the recommendation, as the service does.
    fillForm(saved?.mode === 'manual'
      ? choicesOf({ ...onboarding.recommended, ...saved })
      : choicesOf(onboarding.recommended));
    $('choices').hidden = sameChoices(formChoices(), choicesOf(onboarding.recommended));
    $('adjust').hidden = !$('choices').hidden;
  }
  showHardware();
  showPlan();
  go(location.hash === '#models' ? 'models' : 'computer');
  await inspect();
  // A download started before the page was reopened is followed again.
  if ((await invoke('download_status')).running) {
    showDownloading(true);
    await followDownload();
  }
}

function launchChoices() {
  const saved = { ...onboarding.settings.launch };
  const step = stepChoices();
  const selected = playableModels();
  const model = selected.includes($('startup-model').value) ? $('startup-model').value : selected[0];
  if (onboarding.audio_models?.[model]) {
    const version = onboarding.saved_engine?.[0] === model ? onboarding.saved_engine[1] : onboarding.audio_pin;
    return { mode: 'auto', model: 'audiocpp', audiocpp: model, audiocpp_version: version };
  }
  delete saved.audiocpp;
  delete saved.audiocpp_version;
  const shared = {
    model,
    step_lm: step.step_lm || saved.step_lm,
    step_dit: step.step_dit || saved.step_dit,
    step_vae: step.step_vae || saved.step_vae,
    loop_depth: saved.loop_depth,
  };
  if (!onboarding.recommended) return { mode: 'auto', ...saved, ...shared };
  // Opening the download step directly should preserve hidden tuning values.
  if (location.hash === '#models' && !tuningChanged) return { mode: 'auto', ...saved, ...shared };
  const chosen = formChoices();
  if (sameChoices(chosen, choicesOf(onboarding.recommended))) {
    return { mode: saved.mode === 'off' ? 'off' : 'auto', ...shared };
  }
  return { ...saved, mode: 'manual', ...chosen, ...shared };
}

document.querySelectorAll('[data-go]').forEach((button) =>
  button.addEventListener('click', () => go(button.dataset.go)));
document.querySelectorAll('#steps button').forEach((button) =>
  button.addEventListener('click', () => go(button.parentElement.dataset.step)));
$('adjust').addEventListener('click', () => { $('choices').hidden = false; $('adjust').hidden = true; });
$('reset').addEventListener('click', () => { tuningChanged = true; fillForm(choicesOf(onboarding.recommended)); showPlan(); inspect(); });
$('choices').addEventListener('change', () => { tuningChanged = true; showPlan(); inspect(); });
// Pasting a folder should refresh the list without waiting for focus to move.
// Never allow Start or Download to apply the previous directory's result.
$('models').addEventListener('input', () => {
  clearTimeout(inspectTimer);
  ++asked;
  inspection = offer = failure = null;
  $('begin').disabled = $('download').disabled = true;
  $('models-status').replaceChildren();
  $('models-notes').replaceChildren();
  $('download-card').hidden = true;
  showNextAction();
  inspectTimer = setTimeout(inspect, 250);
});
$('browse').addEventListener('click', async () => {
  const folder = await invoke('pick_folder');
  if (folder) {
    $('models').value = folder;
    await inspect();
  }
});
// Where Python goes is saved at once: a download may already install it.
$('runtime-change').addEventListener('click', async () => {
  const note = $('runtime-note');
  try {
    const chosen = await invoke('pick_runtime_folder');
    if (!chosen) return;
    $('runtime-folder').textContent = chosen.folder;
    note.textContent = chosen.left ? t('runtime.left', { folder: chosen.left }) : '';
    note.classList.remove('warning');
    await inspect();
  } catch (error) {
    note.textContent = localize(String(error));
    note.classList.add('warning');
  }
  note.hidden = !note.textContent;
});
$('begin').addEventListener('click', () =>
  begin('apply_setup', { models: $('models').value.trim() || null, sheetsage2: $('sheetsage2').checked, launch: launchChoices() }));
// The ACE Music API needs no model files; its key is asked for on the page that opens next.
$('online-start').addEventListener('click', () => {
  const saved = onboarding.settings.launch || {};
  begin('apply_setup', { models: $('models').value.trim() || null, sheetsage2: Boolean(onboarding.settings.managed_sheet),
    launch: { mode: 'auto', ...saved, model: 'acemusic-api', api_model: saved.api_model || 'acemusic1.0' } });
});
$('retry').addEventListener('click', () => begin('begin_setup'));
$('change').addEventListener('click', () => showWizard().catch((error) => showError(String(error))));

// The steps are shown the first time, and whenever the menu asks for them ("#setup").
// Afterwards, and when a service is already running, the page goes straight to it.
applyLanguage();
(async () => {
  try {
    const state = await invoke('onboarding_state');
    const saved = state.settings.language;
    if (Object.hasOwn(STRINGS, saved ?? '') && saved !== language) setLanguage(saved);
    if (['#setup', '#models'].includes(location.hash) || (!state.running && !state.settings.onboarded)) {
      await showWizard();
    } else if (newsFor(state)) {
      showNews(newsFor(state));
    } else {
      await start();
    }
  } catch (error) {
    showError(String(error));
  }
})();
