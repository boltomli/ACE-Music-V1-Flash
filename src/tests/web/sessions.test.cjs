// Drive the page's event loop with delayed HTTP replies and no audio device.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { setImmediate: nextTurn } = require('node:timers/promises');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/app.js'), 'utf8');
function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first, start);
  return source.slice(first, last);
}

function element() {
  return {
    dataset: {}, children: [],
    append(...nodes) { this.children.push(...nodes); },
    prepend(...nodes) { this.children.unshift(...nodes); },
    replaceChildren() { this.children = []; },
    cloneNode: element, querySelectorAll: () => [],
    setAttribute() {}, removeAttribute() {}, addEventListener() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
  };
}

function page(api) {
  const elements = new Map();
  const ctx = vm.createContext({ mini: null,
    knownLength() {},
    api, epoch: 1, active: { id: 'A', status: 'paused' }, modelReady: true,
    autoplay: false, reference: null, versions: new Map(),
    player: {
      frontier: 0, chunks: [],
      append(start, end) { this.chunks.push([start, end]); this.frontier = end / 48000; },
      finish() { this.finished = true; },
    },
    $(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    t: (key, values) => values?.name ?? key, statusText: state => state,
    serverText: String, error(message) { if (message) assert.fail(message); },
    showGenerate() {}, showScoreActions() {}, drawTimeline() {}, showSong() {}, showLyrics() {},
    showAudio() {}, mark() {}, loadHistory() {}, dropSongText() {}, forgetSource() {},
    // The library list grew a bulk-selection layer; these slices do not run it.
    resetRendered() {}, noteRendered() {}, syncSelectionUI() {},
  });
  // Use the actual handlers without running the page's model setup.
  vm.runInContext([
    section('function changeState(', 'function metaText('),
    section('const SETTLED=', 'function openVersion('),
    section('async function control(', '$("form").addEventListener("submit"'),
    section('const deleteDialog=', '$("change-cover").onclick'),
  ].join('\n'), ctx);
  ctx.versions.set(ctx.active.id, ctx.active);
  ctx.changeState('paused');
  return ctx;
}

const json = data => ({ json: async () => data });
const status = (seq, status) => ({ event: 'status', seq, status });

test('an editor link to a missing song clears only its own hash', async () => {
  const ctx = page();
  const id = 'b'.repeat(32), current = ctx.active, problems = [], opened = [];
  const location = new URL('https://example.org/?client=desktop&session=' + current.id);
  const original = location.href, state = { row: 2 };
  const missing = { ok: false, status: 404, ...json({ error: 'unknown session or range' }) };
  const found = { ok: true, ...json({ id }) };
  Object.assign(ctx, {
    URL, location, window: { history: { state, replaceState(saved, _, url) {
      assert.equal(saved, state);
      location.href = url.href;
    } } },
    rendered: new Map(), visuals: null, unloaded: () => false, notePageVersion() {},
    showProblem: message => problems.push(message),
    openStems: song => opened.push(['studio', song.id]),
    openVisuals: song => opened.push(['video', song.id]),
  });
  vm.runInContext([
    section('let fault=', 'function secureAudioNotice('),
    section('async function api(', 'let answered='),
    section('function songGone(', 'async function playSong('),
    section('async function openStudioFromAddress(', 'window.addEventListener("hashchange"'),
  ].join('\n'), ctx);

  for (const page of ['studio', 'video']) {
    location.hash = `#${page}=${id}`;
    ctx.fetch = async () => found;
    await ctx.openStudioFromAddress();
    assert.equal(location.hash, `#${page}=${id}`);
    ctx.versions.set(id, { song: { title: page } });
    ctx.fetch = async () => missing;
    await ctx.openStudioFromAddress();
    assert.equal(location.href, original);
    assert.equal(ctx.active, current);
    assert.equal(ctx.versions.has(id), false);
    assert.equal(ctx.$('notice').textContent, page);
  }
  assert.deepEqual(opened, [['studio', id], ['video', id]]);

  let release;
  location.hash = '#studio=' + id;
  ctx.fetch = () => new Promise(resolve => { release = resolve; });
  const pending = ctx.openStudioFromAddress();
  location.hash = '#video=' + id;
  release(missing);
  await pending;
  assert.equal(location.hash, '#video=' + id);
  assert.equal(vm.runInContext('fault', ctx), '');
  assert.deepEqual(problems, []);

  ctx.fetch = async () => ({ ok: false, status: 500, ...json({ error: 'offline' }) });
  await ctx.openStudioFromAddress();
  ctx.fetch = async path => path === '/api/sessions/' + id ? found : missing;
  ctx.openVisuals = () => ctx.api('/editor');
  await ctx.openStudioFromAddress();
  assert.deepEqual(problems, ['offline', 'unknown session or range']);
  assert.equal(location.hash, '#video=' + id);
});

test('only correctable session inputs stay under Generate when the form is visible', async () => {
  const ctx = page();
  const form = ctx.$('form'), notice = ctx.$('notice'), problems = [];
  const missing = 'caption is required and combined text must fit 4096 characters';
  const long = 'The description and lyrics must fit 4096 characters together';
  const caption = { value: '   ' };
  form.elements = { caption, duration: { validity: {} }, max_duration: { validity: {} } };
  form.reportValidity = () => true;
  let dialog = null, scrolls = 0;
  notice.checkVisibility = () => true;
  notice.scrollIntoView = () => { scrolls++; };
  Object.assign(ctx, {
    document: { querySelector(selector) { assert.equal(selector, 'dialog[open]'); return dialog; } },
    performance, workspace: '', needsKey: false, preparingClips: false,
    leaveSpinSongs() {}, wholeSongModel: () => false, formReady: () => true, songWords: null, formRequest: () => ({ caption: caption.value }),
    unloaded: () => false, notePageVersion() {}, serverText: message => 'translated: ' + message,
    showProblem: message => problems.push(message),
  });
  vm.runInContext([
    section('let fault=', 'function secureAudioNotice('),
    section('function showGenerate(', 'let autoplay='),
    section('async function api(', 'let answered='),
    section('async function startSong(', '// Songs per run:'),
  ].join('\n'), ctx);

  async function submit(status, message) {
    ctx.fetch = async () => ({ ok: false, status, ...json({ error: message }) });
    await ctx.startSong();
    assert.equal(ctx.$('generate').disabled, false);
    assert.equal(ctx.$('plan-preview').disabled, false);
  }
  for (const [input, message] of [['   ', missing], ['x'.repeat(4097), long]]) {
    caption.value = input;
    await submit(400, message);
    assert.equal(notice.textContent, 'translated: ' + message);
    assert.equal(caption.value, input);
  }
  assert.deepEqual(problems, []);
  await submit(400, 'Other refusal');
  assert.equal(notice.textContent, '');
  await submit(500, long);
  dialog = {};
  await submit(400, missing);
  dialog = null;
  notice.checkVisibility = () => false;
  await submit(400, long);
  delete notice.checkVisibility;
  await submit(400, missing);
  assert.equal(scrolls, 2);
  assert.deepEqual(problems, ['Other refusal', long, missing, long, missing].map(message => 'translated: ' + message));
});

test('a finished song stays deletable across pages while its PCM is still loading', async () => {
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const ctx = page(async url => {
    if (url.endsWith('/events?since=0&progress=1')) {
      const events = Array.from({ length: 256 }, (_, i) => ({ event: 'plan', seq: i + 1 }));
      events[0] = status(1, 'running');
      events[255] = status(256, 'paused');
      return json({ status: 'complete', events });
    }
    if (url.endsWith('/events?since=256&progress=1')) {
      const audio = { event: 'audio', seq: 258, start: 0, end: 1 };
      return json({
        status: 'complete',
        events: [status(257, 'running'), audio, status(259, 'complete')],
      });
    }
    if (url.includes('/pcm?')) return { arrayBuffer: () => delayed };
    assert.equal(url, '/api/sessions/A');
    return json({ song: {} });
  });
  ctx.setTimeout = callback => callback();
  ctx.changeState('complete');
  const pending = ctx.watch(ctx.active, ctx.epoch, 0, true);
  await nextTurn();
  assert.equal(ctx.active.cursor, 257);
  assert.equal(ctx.active.status, 'complete');
  assert.equal(ctx.$('delete-song').disabled, false);
  release(new ArrayBuffer(8));
  await pending;
  assert.equal(ctx.player.finished, true);
});

test('a late response for a resumed song cannot change the next song', async () => {
  let reply;
  const ctx = page(() => new Promise(resolve => { reply = resolve; }));
  const pending = ctx.watch(ctx.active, ctx.epoch, 0, true);
  ctx.epoch++;
  ctx.active = { id: 'B' };
  ctx.changeState('complete');
  reply(json({ status: 'running', events: [] }));
  await pending;
  assert.equal(ctx.active.status, 'complete');
  assert.equal(ctx.$('delete-song').disabled, false);
});

test('Stop during PCM replay keeps the stopped state and loads each chunk once', async () => {
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const audio = { event: 'audio', seq: 2, start: 0, end: 1 };
  const reads = [];
  const ctx = page(async url => {
    if (url.endsWith('/events?since=0&progress=1')) {
      return json({ status: 'paused', events: [status(1, 'running'), audio, status(3, 'paused')] });
    }
    if (url.endsWith('/stop')) return json({ status: 'stopped' });
    if (url.endsWith('/events?since=1&progress=1')) {
      return json({ status: 'stopped', events: [audio, status(3, 'paused'), status(4, 'stopped')] });
    }
    if (url.includes('/pcm?')) {
      const result = reads.length ? new ArrayBuffer(8) : delayed;
      reads.push(url);
      return { arrayBuffer: () => result };
    }
    assert.equal(url, '/api/sessions/A');
    return json({ song: {} });
  });
  const pending = ctx.watch(ctx.active, ctx.epoch, 0, true);
  await nextTurn();
  assert.equal(reads.length, 1);
  assert.equal(ctx.active.status, 'paused');
  await ctx.control('stop');
  assert.equal(ctx.active.status, 'stopped');
  await nextTurn();
  release(new ArrayBuffer(8));
  await pending;
  assert.equal(ctx.active.status, 'stopped');
  assert.equal(ctx.active.cursor, 4);
  assert.deepEqual(ctx.player.chunks, [[0, 1]]);
  assert.equal(ctx.player.finished, true);
});

function confirmDelete(ctx) {
  ctx.askDeleteSong(ctx.active.id, 'Current song');
  return ctx.$('delete-song-confirm').onclick();
}

for (const mode of ['track', 'preview']) {
  test('deletion waits for the current ' + mode + ' range and prevents the next one', async () => {
    let finishRead, finishDelete;
    const bytes = new Promise(resolve => { finishRead = resolve; });
    const removed = new Promise(resolve => { finishDelete = resolve; });
    const requests = [];
    const ctx = page(async url => {
      assert.match(url, /\/A\/pcm\?/);
      // Both mixes must use the same pending-read guard during deletion.
      assert.ok(url.includes('mix=' + mode));
      requests.push('read');
      return { arrayBuffer: () => bytes };
    });
    ctx.changeState('complete');
    ctx.changeLibrary = async (action, { id }) => {
      requests.push([action, id]);
      await removed;
    };
    ctx.showSongFull = () => {};
    ctx.displayVersion = version => { ctx.active = version; ctx.epoch++; };
    ctx.active.mix = mode;
    const loading = ctx.consume({ event: 'audio', start: 0, end: 960000 }, ctx.active, ctx.epoch);
    await nextTurn();
    const deleting = confirmDelete(ctx);
    await nextTurn();
    assert.deepEqual(requests, ['read']);
    finishRead(new ArrayBuffer(8));
    await nextTurn();
    assert.deepEqual(requests, ['read', ['delete_song', 'A']]);
    finishDelete();
    await Promise.all([loading, deleting]);
    assert.equal(ctx.active, null);
    assert.equal(requests.length, 2);
  });
}

test('a failed delete releases waiting reads and keeps the song playable', async () => {
  let rejectDelete;
  const removal = new Promise((_, reject) => { rejectDelete = reject; });
  const requests = [];
  const ctx = page(async url => {
    requests.push(url);
    return { arrayBuffer: async () => new ArrayBuffer(8) };
  });
  ctx.changeLibrary = () => removal;
  const errors = [];
  ctx.error = message => { if (message) errors.push(message); };
  const deleting = confirmDelete(ctx);
  const loading = ctx.consume({ event: 'audio', start: 0, end: 1 }, ctx.active, ctx.epoch);
  await nextTurn();
  assert.equal(requests.length, 0);
  rejectDelete(new Error('Access denied'));
  await Promise.all([deleting, loading]);
  assert.deepEqual(errors, ['Access denied']);
  assert.equal(ctx.$('delete-song').disabled, false);
  assert.equal(ctx.active.id, 'A');
  assert.deepEqual(ctx.player.chunks, [[0, 1]]);
});

test('switching songs during deletion allows the new song to load immediately', async () => {
  let finishDelete;
  const removal = new Promise(resolve => { finishDelete = resolve; });
  const ctx = page(async url => {
    assert.match(url, /\/B\/pcm\?/);
    return { arrayBuffer: async () => new ArrayBuffer(8) };
  });
  ctx.changeLibrary = () => removal;
  const deleting = confirmDelete(ctx);
  ctx.active = { id: 'B' };
  ctx.epoch++;
  await ctx.consume({ event: 'audio', start: 0, end: 1 }, ctx.active, ctx.epoch);
  assert.deepEqual(ctx.player.chunks, [[0, 1]]);
  finishDelete();
  await deleting;
  assert.equal(ctx.active.id, 'B');
  assert.equal(ctx.versions.has('A'), false);
});

test('history confirms deletion by ID without opening the orphan or clearing playback', async () => {
  const deleted = [];
  const ctx = page(async url => {
    assert.ok(url.startsWith('/api/sessions?'));
    return json({ sessions: [
      { id: 'B', title: 'Stranded', status: 'queued', orphaned: true, updated: 1 },
      { id: 'C', title: 'Waiting', status: 'queued', updated: 1 },
    ] });
  });
  Object.assign(ctx, {
    document: { createElement: element }, URLSearchParams, language: 'en',
    workspace: '', playlist: '', sort: 'liked', libraryKind: '', libraryModel: '', showModelFilter() {}, ICON: {}, THUMB: '',
    clock: () => '0:00', neighbour() {},
    changeLibrary(action, { id }) { deleted.push([action, id]); },
  });
  vm.runInContext(section('let historyTimer,', '$("history-query").oninput'), ctx);
  await ctx.loadHistory();
  const [orphan, waiting] = ctx.$('history-list').children;
  assert.equal(waiting.children.at(-1).className, 'song-rate');
  const remove = orphan.children.at(-1);
  remove.onclick();
  assert.equal(ctx.$('delete-song-message').textContent, 'Stranded');
  ctx.$('delete-song-cancel').onclick();
  await ctx.$('delete-song-confirm').onclick();
  assert.deepEqual(deleted, []);
  remove.onclick();
  await ctx.$('delete-song-confirm').onclick();
  assert.deepEqual(deleted, [['delete_song', 'B']]);
  assert.equal(ctx.active.id, 'A');
});

test('a finished song is deleted from its library row; one being made has no delete button', async () => {
  const deleted = [];
  const ctx = page(async url => {
    assert.ok(url.startsWith('/api/sessions?'));
    return json({ sessions: [
      { id: 'D', title: 'Done', status: 'complete', rating: 0, updated: 1 },
      { id: 'R', title: 'Running', status: 'running', rating: 0, updated: 1 },
    ] });
  });
  Object.assign(ctx, {
    document: { createElement: element }, URLSearchParams, language: 'en',
    workspace: '', playlist: '', sort: 'liked', libraryKind: '', libraryModel: '', showModelFilter() {}, ICON: {}, THUMB: '',
    clock: () => '0:00', neighbour() {},
    changeLibrary(action, { id }) { deleted.push([action, id]); },
  });
  vm.runInContext(section('let historyTimer,', '$("history-query").oninput'), ctx);
  await ctx.loadHistory();
  const [done, running] = ctx.$('history-list').children;
  assert.equal(done.children.at(-1).className, 'song-rate');
  const remove = done.children.at(-1).children.at(-1);
  assert.match(remove.className, /row-delete/);
  assert.equal(running.children.at(-1).children.some(button => /row-delete/.test(button.className || '')), false);
  remove.onclick();
  assert.equal(ctx.$('delete-song-message').textContent, 'Done');
  await ctx.$('delete-song-confirm').onclick();
  assert.deepEqual(deleted, [['delete_song', 'D']]);
});

test('song attribution follows saved options, including legacy Flash and uploaded references', () => {
  const ctx = page(() => assert.fail('source should not require a per-song request'));
  Object.assign(ctx, {
    document: {createElement: element},
    lastInfo: {model: 'yue2'},
    t: (key, values) => values ? 'Seed ' + values.seed : key,
  });
  vm.runInContext([
    section('function generationModel(', 'const BACKEND_NAMES='),
    section('function songSource(', '// Days the user folded away'),
  ].join('\n'), ctx);
  for (const [options, label] of [
    [{seed: 18}, 'Flash'],
    [{model: 'yue2'}, 'YuE2'],
    [{model: 'ace-step-1.0'}, 'ACE-Step 1.0'],
    [{model: 'ace-step-1.5', step_dit: 'turbo'}, 'ACE-Step 1.5'],
    [{upload: true}, 'library.uploaded'],
  ]) {
    assert.equal(ctx.songSource(options, true).textContent, label);
  }
  ctx.showSongSource({model: 'ace-step-1.5', step_dit: 'xl-sft', step_lm: '4B',
                      step_vae: 'scragvae', reference_id: 'upload', seed: 0});
  const tag = ctx.$('song-source').children[0];
  assert.equal(tag.textContent, 'ACE-Step 1.5 XL · SFT');
  assert.equal(tag.title, 'ACE-Step 1.5 XL · SFT · 4B LM · ScragVAE');
  assert.equal(ctx.$('seed').textContent, 'Seed 0');
  const styled = {model: 'flash', lora: {name: 'Studio', scale: 0.75}};
  const compact = ctx.songSource(styled, true);
  assert.equal(compact.dataset.lora, 'true');
  assert.equal(compact.textContent, 'Flash');
  assert.match(compact.title, /LoRA · Studio × 0.75/);
  assert.equal(ctx.songSource(styled).textContent, 'Flash · Studio × 0.75');
  assert.equal(ctx.songSource({model: 'flash'}).dataset.lora, undefined);
  ctx.showSongSource({upload: 'private.wav', seed: 123});
  assert.equal(ctx.$('song-source').children[0].textContent, 'library.uploaded');
  assert.equal(ctx.$('seed').textContent, '');
  ctx.showSongSource(null);
  assert.equal(ctx.$('song-source').children.length, 0);
});

test('a pasted score becomes the reference and is kept for the same model only', () => {
  const saved = new Map();
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, Object.assign(element(), { textContent: '', value: '', hidden: false, focus() {} }));
    return elements.get(id);
  };
  $('form').elements = { yue2_cot: { value: '' }, lyrics: { value: '' } };
  const ctx = vm.createContext({ mini: null,
    $, songWords: null, t: key => key, serverText: String, showSources() {}, showGenerate() {}, showOutput() {}, wholeSongModel: () => false,
    sourceClips: { voice: {} }, store: (key, value) => saved.set(key, value), stored: key => saved.get(key),
    localStorage: { removeItem: key => saved.delete(key) },
    // Flash reports no model name; a score is anything with a K: line here.
    inspectABC: source => (/^K:/m.test(source) ? { bars: 2, limit: 8.004 } : null),
    reference: null, lastInfo: {},
  });
  vm.runInContext(section('/** Quarter notes per minute', '// Uploads have no generated plan') +
    section('function showSpeed()', '// Choose a file instead of dragging'), ctx);
  $('abc-paste').value = 'no score here';
  $('abc-paste-use').onclick();
  assert.equal($('abc-paste-error').textContent, 'score.unparsed');
  assert.equal(ctx.reference, null);
  $('reference-paste').onclick();
  assert.equal($('abc-dialog').open, true);
  $('abc-paste').value = 'X:1\nK:C\nCDEF|GABc|\n';
  $('abc-paste-use').onclick();
  assert.equal($('abc-dialog').open, false);
  assert.equal(ctx.reference.title, 'reference.pasted');
  assert.equal(ctx.reference.seconds, 8);
  assert.equal(ctx.reference.id, null);
  assert.equal(JSON.parse(saved.get('reference')).model, 'flash');
  // A cover sings the score: a singer chosen before it gives way.
  assert.equal(ctx.sourceClips.voice, null);
  // A reload brings it back for Flash, not for a model that covers audio or another one.
  assert.equal(ctx.savedReference(undefined).abc, 'X:1\nK:C\nCDEF|GABc|');
  assert.equal(ctx.savedReference('ace-step-1.5'), null);
  assert.equal(ctx.savedReference('yue2'), null);
  assert.equal($('reference-paste').hidden, false);
  ctx.reference = null;
  ctx.showReference();
  assert.equal(saved.has('reference'), false);
});

test('stage counters follow the active song and never invent a percentage for automatic length', async () => {
  const ctx = page(async () => json({
    status: 'paused', events: [], progress: { stage: 'first_window', current: 128, total: 384 },
  }));
  await ctx.watch(ctx.active, ctx.epoch);
  assert.equal(ctx.$('progress-label').textContent, 'progress.first');
  assert.equal(ctx.$('progress-percent').textContent, '33%');
  ctx.active.progress = { stage: 'dit', current: 4, total: 8 };
  ctx.changeState('running');
  assert.equal(ctx.$('progress-label').textContent, 'DiT');
  assert.equal(ctx.$('progress-percent').textContent, '50%');
  ctx.active.progress = { stage: 'music', current: 750, total: null };
  ctx.showGenerationProgress();
  assert.equal(ctx.$('progress-count').textContent, '750');
  assert.equal(ctx.$('progress-percent').hidden, true);
  ctx.changeState('complete');
  assert.equal(ctx.$('generation-progress').hidden, true);
  ctx.active = { id: 'B' };
  ctx.changeState('running');
  assert.equal(ctx.$('generation-progress').hidden, true);
});

function uploadPage() {
  const ctx = page(async () => json({ song: {} }));
  ctx.active.options = { upload: 'track.wav' };
  ctx.metadataCells = new Map(['bpm', 'keyscale', 'timesignature', 'duration', 'language'].map(key => [key, {}]));
  Object.assign(ctx, { clock: String, rawABC: '', submitted: 0, requestScore() {} });
  vm.runInContext(section('function metaText(', 'function showLyrics(') +
    section('async function songScore(', 'async function showSongScore('), ctx);
  return ctx;
}

test('saved upload events restore the initial score header and recorded length without a new plan', async () => {
  const ctx = uploadPage();
  await ctx.consume({event:'status', status:'complete', samples:48000*92}, ctx.active, 1, true);
  const text = 'X:1\nM:6/8\nQ:3/8=60\nK:Bbm % intro\nCDEF|\nK:C\nQ:1/4=180';
  await ctx.consume({event:'abc', text}, ctx.active, 1, true);
  assert.deepEqual([...ctx.metadataCells.values()].map(cell => cell.textContent), ['90','B♭ min','6/8','92','—']);
  assert.equal(ctx.active.plan, undefined);
  assert.deepEqual(ctx.active.options, {upload:'track.wav'});
});

test('score replies preserve manual values and never update another song', async () => {
  const ctx = uploadPage();
  ctx.active.options.bpm = 98;
  ctx.active.options.language = 'en';
  ctx.$('song-caption').textContent = 'editing';
  ctx.fetch = async () => ({ok:true, ...json({abc:'M:3/8\nQ:120\nK:F#', seconds:115})});
  await ctx.songScore('A');
  assert.deepEqual([...ctx.metadataCells.values()].map(cell => cell.textContent), ['98','F# maj','3/8','115','EN']);
  assert.equal(ctx.$('song-caption').textContent, 'editing');
  const late = ctx.songScore('A');
  ctx.active = {id:'B', options:{upload:'next.wav'}};
  ctx.showUploadMetadata(ctx.active, 'M:0/8\nQ:1/0=100\nK:Ddor', 0);
  await late;
  assert.ok([...ctx.metadataCells.values()].every(cell => cell.textContent === '—'));
});

test('a generated song keeps its own metadata when transcribed', async () => {
  const ctx = uploadPage();
  ctx.active.options = {abc:false};
  ctx.metadataCells.get('bpm').textContent = '75';
  ctx.fetch = async () => ({ok:true, ...json({abc:'Q:1/4=150\nK:C', seconds:20})});
  await ctx.songScore('A');
  assert.equal(ctx.metadataCells.get('bpm').textContent, '75');
});

test('Generate audio from a transcribed score makes a cover, not an ABC Retake', () => {
  const ctx = vm.createContext({ active: null });
  vm.runInContext(section('let scoreShown=false;', 'function showScoreActions('), ctx);
  ctx.active = { options: { abc: true } };
  assert.equal(ctx.modelScore(), true);
  // An uploaded song's score is SheetSage2's.
  ctx.active = { options: { abc: true, upload: 'song.flac' } };
  assert.equal(ctx.modelScore(), false);
  // So is a generated song's when its model wrote no complete bar.
  ctx.active = { options: { abc: true } };
  vm.runInContext('scoreTranscribed=true', ctx);
  assert.equal(ctx.modelScore(), false);
});

test('input export explains unsupported versions and resets on the next selection', () => {
  const buttons = { 'reuse-inputs': element(), 'export-inputs': element() };
  const ctx = vm.createContext({ $: id => buttons[id], t: key => key });
  vm.runInContext(section('function planOnly(', 'function modelScore(') +
    section('const INPUT_FILE_FORMAT=', 'function applyGenerationInputs('), ctx);
  const select = section('  $("reuse-inputs").disabled=!version;', '  if(planOnly(version)) $("reuse-inputs")');
  const button = buttons['export-inputs'];
  for (const options of [{ score: 'supplied' }, { upload: true }, { reference_id: 'ref' }, { model: 'other' }]) {
    ctx.version = { options };
    vm.runInContext(select, ctx);
    assert.equal(button.disabled, true);
    assert.equal(button.title, 'inputs.direct_only');
  }
  ctx.version = { options: { model: 'flash', abc: true, music: true } };
  vm.runInContext(select, ctx);
  assert.equal(button.disabled, false);
  assert.equal(button.title, '');
  ctx.version = { options: { abc: false, music: false } };
  vm.runInContext(select, ctx);
  assert.equal(button.disabled, true);
  assert.equal(button.title, '');
  ctx.version.plan = { caption: "Preview" };
  vm.runInContext(select, ctx);
  assert.equal(button.disabled, false);
  ctx.version = null;
  vm.runInContext(select, ctx);
  assert.equal(button.disabled, true);
  assert.equal(button.title, '');
});

test('portable generation inputs round-trip without local paths or automatic generation', () => {
  const ctx = vm.createContext({t: key => key});
  vm.runInContext(section('const INPUT_FILE_FORMAT=', 'function applyGenerationInputs('), ctx);
  const source = {caption:'Folk',lyrics:'[Verse] Hello',abc:false,music:true,streaming:false,
    seed:123,duration:280,max_duration:600,bpm:96,sampler:'ab3',steps:15,redo:16,
    concurrency:3,score_batch:4,cfg_scale:1,keyscale:'Eb major',timesignature:'4',
    flash_precision:'8-bit',loop_depth:3,fixed_window:true,folder:'/private/path'};
  const saved=ctx.generationInputFile(source);
  assert.equal(saved.version,1);
  assert.equal(saved.runtime.flash_precision,'8-bit');
  assert.equal(saved.runtime.loop_depth,3);
  assert.equal(saved.options.folder,undefined);
  assert.equal(saved.options.flash_precision,undefined);
  assert.equal(saved.options.streaming,false);
  assert.equal(saved.options.abc,false);
  const loaded=ctx.readGenerationInputFile(JSON.stringify(saved));
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)),JSON.parse(JSON.stringify(saved.options)));
  assert.throws(()=>ctx.generationInputFile({...source,reference_id:'other'}),/inputs.direct_only/);
  assert.throws(()=>ctx.generationInputFile({...source,model:'yue2'}),/inputs.direct_only/);
  assert.throws(()=>ctx.readGenerationInputFile('not JSON'),/inputs.invalid/);
  assert.throws(()=>ctx.readGenerationInputFile(JSON.stringify({...saved,version:2})),/inputs.invalid/);
  assert.throws(()=>ctx.readGenerationInputFile(JSON.stringify({...saved,options:{...saved.options,streaming:'false'}})),/inputs.invalid/);
  assert.throws(()=>ctx.readGenerationInputFile(JSON.stringify({...saved,options:{...saved.options,duration:601}})),/inputs.invalid/);
});

test('plan inputs and LoRA round-trip by identity, without accepting a local path', () => {
  const ctx = vm.createContext({t: key => key});
  vm.runInContext(section('const INPUT_FILE_FORMAT=', 'function applyGenerationInputs('), ctx);
  const lora = {name:'Folk', sha256:'ab'.repeat(32), scale:0.75};
  const options = {caption:'Folk', lyrics:'', abc:false, music:true, streaming:true, seed:9,
    plan_caption:'Soft guitar', language:'zh', plan_caption_prompt:true,
    bpm:99.5, keyscale:'A minor', timesignature:'4', duration:90};
  const file = ctx.generationInputFile({...options, lora:{...lora, path:'/private/local'}});
  const text = JSON.stringify(file);
  assert.ok(!text.includes('/private'));
  const read = (source, adapter) => ctx.readGenerationInputFile(JSON.stringify(source), adapter);
  const result = read(file, {...lora, name:'Renamed'});
  assert.deepEqual(JSON.parse(JSON.stringify(result)), options);
  assert.throws(() => read(file), /inputs.lora/);
  assert.throws(() => read(file, {...lora, scale:1}), /inputs.lora/);
  assert.throws(() => read(file, {...lora, sha256:'00'.repeat(32)}), /inputs.lora/);
  for (const bad of [{scale:0}, {scale:2.1}, {name:'../unsafe'}, {sha256:'abc'}]) {
    assert.throws(() => read({...file, runtime:{model:'flash', lora:{...lora,...bad}}}), /inputs.invalid/);
  }
  const legacy = {...file, runtime:{model:'flash'}};
  assert.equal(read(legacy).seed,9);
  assert.throws(() => read(legacy,lora), /inputs.remove_lora/);
  const both = ctx.generationInputFile({...options, lora, dit_lora:{...lora, name:'Tape'}});
  const readBoth = (a, b) => ctx.readGenerationInputFile(JSON.stringify(both), a, b);
  assert.equal(readBoth(lora, lora).seed, 9);
  assert.throws(() => readBoth(lora), /inputs.lora/);
  for (const bad of [{language:'English'}, {plan_caption:'N/A'}, {plan_caption:'</think>'},
    {plan_caption_prompt:'false'}, {plan_caption:undefined}, {keyscale:'C\nbpm: 90'}]) {
    assert.throws(() => read({...legacy,options:{...options,...bad}}), /inputs.invalid/);
  }
});

test('a file dropped on the page is imported like one chosen with the button', async () => {
  const elements = new Map();
  const listeners = {};
  const applied = [];
  const notices = [];
  const ctx = vm.createContext({
    $(id) {
      if (!elements.has(id)) elements.set(id, { reset() {} });
      return elements.get(id);
    },
    window: { addEventListener(type, fn) { listeners[type] = fn; } },
    SONG_TYPE: 'application/x-ace-song', t: key => key, error: message => notices.push(message), notice: message => notices.push(message),
    wholeSongModel: () => false, showReference() {}, fillSampling() {},
    applyGenerationInputs: options => applied.push(options.caption),
    reference: { id: 'song' }, samplingDefaults: null, lastInfo: null,
  });
  vm.runInContext(section('const INPUT_FILE_FORMAT=', 'function applyGenerationInputs(') +
    section('async function importGenerationInputs(', 'function changeState('), ctx);
  const inputs = caption => ({ size: 200, text: async () => JSON.stringify({
    format: 'acemusic-generation-inputs', version: 1, runtime: { model: 'flash' },
    options: { caption, lyrics: '', abc: false, music: true, streaming: true, seed: 1 },
  }) });
  const drag = (types, files = []) => ({
    dataTransfer: { types, files, dropEffect: 'none' }, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; },
  });

  const over = drag(['Files']);
  listeners.dragover(over);
  assert.equal(over.defaultPrevented, true);
  assert.equal(over.dataTransfer.dropEffect, 'copy');
  // A library song dragged by its cover can carry the image as a file.
  const song = drag(['application/x-ace-song', 'text/uri-list', 'Files'], [inputs('Cover')]);
  listeners.dragover(song);
  listeners.drop(song);
  assert.equal(song.defaultPrevented, false);

  const drop = drag(['Files'], [inputs('Dropped')]);
  listeners.drop(drop);
  await nextTurn();
  assert.equal(drop.defaultPrevented, true);
  assert.deepEqual(applied, ['Dropped']);
  assert.equal(ctx.reference, null);
  assert.equal(notices.at(-1), 'inputs.imported');

  // A drop target that takes files of its own claims the drop first.
  const claimed = drag(['Files'], [inputs('Claimed')]);
  claimed.preventDefault();
  listeners.drop(claimed);
  // A folder arrives as a file that cannot be read.
  const folder = { size: 0, text: async () => { throw new Error('NotFoundError'); } };
  listeners.drop(drag(['Files'], [folder]));
  await nextTurn();
  assert.deepEqual(applied, ['Dropped']);
  assert.equal(notices.at(-1), 'inputs.invalid');

  const input = { files: [inputs('Chosen')], value: 'inputs.json' };
  ctx.$('inputs-file').onchange({ target: input });
  await nextTurn();
  assert.equal(input.value, '');
  assert.deepEqual(applied, ['Dropped', 'Chosen']);
});

// What the drops land on: `kind` is that of the card or of the entry in the bar, if any.
function sourcesPage(listeners) {
  const ctx = page(), taken = [];
  Object.assign(ctx.$('sources'), { addEventListener: (type, fn) => { listeners[type] = fn; }, querySelectorAll: () => [] });
  Object.assign(ctx, {
    SONG_TYPE: 'application/x-ace-song', lastInfo: { model: 'flash' }, sourceClips: {}, notes: [], taken,
    wholeSongModel: () => ctx.lastInfo.model !== 'flash',
    sourceNote: text => ctx.notes.push(text), takeSong: (kind, { id, title }) => taken.push([kind, id, title]),
  });
  vm.runInContext(section('function sourceOf(', 'function sourceNote(') + section('function scoreCovers(', '// Spin asks for one song') +
    section('// Choose a file instead of dragging', '// Upload a song into the library.'), ctx);
  return ctx;
}
const place = kind => ({ closest: () => kind ? { dataset: { kind } } : null });

test('a song file is chosen for each use in browsers without drag & drop', async () => {
  const requests = [];
  let refreshed = 0;
  const ctx = sourcesPage({});
  Object.assign(ctx, {
    t: (key, values) => key === 'library.uploading' ? `uploading ${values.name}` : key,
    serverText: String, ownWorkspace: () => 'default', loadHistory() { refreshed++; },
    fetch: async (url, init) => {
      requests.push([url, init.headers['X-Filename']]);
      return { ok: true, json: async () => ({ id: 'U1', song: { title: 'My Track' } }) };
    },
  });
  const field = ctx.$('source-file');
  field.click = () => { field.clicked = true; };
  ctx.chooseFile('style');
  assert.equal(field.clicked, true);

  const input = { files: [{ name: 'track.mp3', type: 'audio/mpeg' }], value: 'track.mp3' };
  await field.onchange({ target: input });
  assert.deepEqual(requests, [['/api/library/upload', 'track.mp3']]);
  assert.equal(input.value, '');
  assert.deepEqual(ctx.taken, [['style', 'U1', 'My Track']]);
  assert.equal(refreshed, 1);

  // A refused upload reports the server's reason, and the next one is taken.
  ctx.fetch = async () => ({ ok: false, json: async () => ({ error: 'The audio file must be smaller than 300 MB' }) });
  for (const name of ['huge.wav', 'huge.flac']) await field.onchange({ target: { files: [{ name, type: '' }], value: '' } });
  assert.deepEqual(ctx.notes, ['uploading track.mp3', 'uploading huge.wav', 'The audio file must be smaller than 300 MB', 'uploading huge.flac', 'The audio file must be smaller than 300 MB']);
  assert.equal(ctx.taken.length, 1);
});

test('a song or a WAV dropped on a use is taken for it, and covered elsewhere', async () => {
  const listeners = {}, requests = [], ctx = sourcesPage(listeners);
  Object.assign(ctx, {
    t: key => key, serverText: String, loadHistory() {}, ownWorkspace: () => 'My workspace',
    fetch: async (url, init) => {
      requests.push([url, init.body, init.headers['X-Workspace']]);
      return { ok: true, json: async () => ({ id: 'upload' }) };
    },
  });
  const drop = (kind, file, song = '') => ({
    target: place(kind),
    dataTransfer: { types: song ? [ctx.SONG_TYPE, 'Files'] : ['Files'], files: [file],
      getData: type => type === ctx.SONG_TYPE ? song : '' },
    defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
  });
  const wav = { name: 'Demo.WAV', type: '' };
  listeners.dragover(drop('', wav));
  assert.equal(ctx.$('sources').dataset.over, 'true');
  const audio = drop('voice', wav);
  listeners.drop(audio);
  assert.equal(audio.defaultPrevented, true); // The page must not try to read it as JSON.
  assert.equal(ctx.$('sources').dataset.over, undefined);
  listeners.drop(drop('voice', wav));         // while the first is on its way
  await nextTurn();
  assert.deepEqual(requests, [['/api/library/upload', wav, 'My%20workspace']]);
  assert.deepEqual(ctx.taken, [['voice', 'upload', 'Demo.WAV']]);
  const json = drop('', { name: 'inputs.json', type: 'application/json' });
  listeners.drop(json);
  assert.equal(json.defaultPrevented, false);
  const song = JSON.stringify({ id: 'library', title: 'Song', seconds: 3 });
  listeners.drop(drop('style', wav, song));
  listeners.drop(drop('', wav, song));
  assert.deepEqual(ctx.taken.slice(1), [['style', 'library', 'Song'], ['cover', 'library', 'Song']]);
  assert.equal(requests.length, 1);
  // A singer cannot follow a given score, and the models without clips only cover.
  ctx.reference = { id: 'library' };
  listeners.drop(drop('voice', wav, song));
  Object.assign(ctx, { reference: null, lastInfo: { model: 'ace-step-1.5' } });
  listeners.drop(drop('style', wav, song));
  assert.equal(ctx.taken.length, 3);
});

test('a dropped score is covered, and inputs JSON is left to the page importer', async () => {
  const slot = {}, window = {}, uploads = [], scores = [], imported = [], ctx = sourcesPage(slot);
  Object.assign(ctx, {
    window: { addEventListener(type, fn) { window[type] = fn; } },
    importGenerationInputs: file => imported.push(file.name),
  });
  vm.runInContext(section('window.addEventListener("dragover"', 'function changeState('), ctx);
  Object.assign(ctx, {
    uploadSource: (kind, file) => uploads.push([kind, file.name]),
    useScore: (source, title) => scores.push([source, title]),
  });
  // The browser runs the slot's listener first, then the page's.
  const drop = async file => {
    const event = {
      target: place('cover'),
      dataTransfer: { types: ['Files'], files: [file], getData: () => '' },
      defaultPrevented: false, preventDefault() { this.defaultPrevented = true; },
    };
    await slot.drop(event);
    window.drop(event);
    return event.defaultPrevented;
  };
  const text = (name, body, type = '') => ({ name, type, size: body.length, text: async () => body });

  assert.equal(await drop(text('Tune.ABC', 'X:1\nK:C\nCDEF|')), true);
  assert.equal(await drop({ name: 'Demo.wav', type: 'audio/wav' }), true);
  // An exported Opus file often has no MIME type. It is audio, not generation inputs.
  assert.equal(await drop({ name: 'song.opus', type: '' }), true);
  assert.equal(await drop(text('inputs.json', '{}', 'application/json')), true);
  assert.deepEqual(scores, [['X:1\nK:C\nCDEF|', 'Tune']]);
  assert.deepEqual(uploads, [['cover', 'Demo.wav'], ['cover', 'song.opus']]);
  assert.deepEqual(imported, ['inputs.json']);
  const html = fs.readFileSync(path.resolve(__dirname, '../../web/index.html'), 'utf8');
  for (const id of ['source-file', 'upload-file']) {
    const accept = html.match(new RegExp(`id="${id}"[^>]*accept="([^"]*)"`));
    assert.ok(accept && accept[1].split(',').includes('.opus'), id);
  }

  // 1.5 covers the recording: a score dropped there is not taken as a reference.
  ctx.lastInfo = { model: 'ace-step-1.5' };
  await drop(text('Tune.abc', 'X:1\nK:C\nCDEF|'));
  assert.equal(scores.length, 1);
  assert.deepEqual(imported, ['inputs.json', 'Tune.abc']);
});

test('a saved preview can be reused without changing the original session', () => {
  const ctx = vm.createContext({});
  vm.runInContext(section('function planOnly(', 'function modelScore(') +
    section('function versionInputs(', 'function saveGenerationInputs('), ctx);
  const session = {options:{caption:'Brief', abc:false, music:false, seed:7},
    plan:{caption:'Strings', language:'en, ko', bpm:100, duration:30, keyscale:'F major', timesignature:'3'}};
  const next = ctx.versionInputs(session);
  assert.equal(next.music,true);
  assert.equal(next.caption,'Brief');
  assert.equal(next.plan_caption,'Strings');
  assert.equal(next.language,'en');
  assert.equal(next.bpm,100);
  assert.equal(session.options.music,false);
  session.options.music=true;
  assert.equal(ctx.versionInputs(session),session.options);
});

test('audio Retake only forwards form durations when explicitly enabled', () => {
  const calls = [], errors = [];
  const field = value => ({value, reportValidity: () => true});
  const elements = {
    "retake": {},
    "retake-seed": {value: "27"},
    "cut": {value: "12.48"},
    "retake-use-duration": {checked: false},
    "retake-lyrics": {value: "", addEventListener() {}}, "retake-next": {},
    "replace-section": {}, "rerender": {},
    "form": {elements: {duration: field("280"), max_duration: field("600")}},
  };
  const ctx = vm.createContext({
    $: id => elements[id],
    t: key => key,
    lastInfo: null,
    active: {options: {abc: false}},
    editSong: payload => calls.push(["retake", JSON.parse(JSON.stringify(payload))]),
    editStatus: message => errors.push(message),
  });
  vm.runInContext(section("function seedForRetake()", '$("compare-loop").onclick'), ctx);
  elements.retake.onclick();
  assert.deepEqual(calls[0], ["retake", {seconds: 12.48, seed: 27}]);
  elements["retake-use-duration"].checked = true;
  elements.retake.onclick();
  assert.deepEqual(calls[1], ["retake", {seconds: 12.48, seed: 27, duration: 280, max_duration: 600}]);
  elements.form.elements.max_duration.value = "";
  elements.retake.onclick();
  assert.deepEqual(calls[2], ["retake", {seconds: 12.48, seed: 27, duration: 280}]);
  ctx.active.options.abc = true;
  elements.retake.onclick();
  assert.equal(calls.length, 3);
  assert.equal(errors.length, 1);
});

test('compact layouts keep the library row delete action visible', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../web/style.css'), 'utf8');
  assert.ok(css.includes('.song-rate .rate:not(.row-delete) { display:none }'));
  assert.ok(!css.includes('.song-rate { display:none }'));
  assert.match(css, /\.song-rate \.rate:not\(\.row-delete\) \{ display:none \}\s*\.song-rate \.row-delete \{ opacity:1 \}/);
});

test('only desktop audio links carry a Save As suggestion', () => {
  for (const desktop of [false, true]) {
    let click;
    const link = new URL('http://localhost/api/sessions/id/flac');
    vm.runInNewContext(section('$("download").addEventListener("click"', "// The header's own star"), {
      $: () => ({ addEventListener: (_, fn) => { click = fn; } }),
      nudge() {}, DESKTOP_CLIENT: desktop, URLSearchParams,
      active: { song: { title: '音楽 #1 & 2' } },
    });
    click({ currentTarget: link });
    assert.equal(link.pathname, '/api/sessions/id/flac');
    assert.equal(new URLSearchParams(link.hash.slice(1)).get('title'), desktop ? '音楽 #1 & 2' : null);
  }
});

test('desktop inputs travel in the fragment and browsers keep blob downloads', () => {
  const data = { options: { lyrics: '第一行\nTwo + # & %' } };
  const title = 'Song #1 + 中文';
  for (const desktop of [true, false]) {
    let navigation, clicked;
    const ctx = vm.createContext({
      generationInputFile: () => data, DESKTOP_CLIENT: desktop, Blob, URLSearchParams,
      location: { search: '?client=desktop&save_inputs=1', assign: url => { navigation = url; } },
      URL: { createObjectURL: () => 'blob:local' }, setTimeout() {}, t: key => key,
      document: { body: { append() {} }, createElement: () => ({
        click() { clicked = this.href; }, remove() {},
      }) },
    });
    vm.runInContext(section('function saveGenerationInputs(', '$("export-inputs").onclick'), ctx);
    ctx.saveGenerationInputs({}, title);
    if (desktop) {
      assert.equal(clicked, undefined);
      const [path, fragment] = navigation.split('#');
      assert.equal(path, '/__desktop/inputs');
      const fields = new URLSearchParams(fragment);
      assert.deepEqual(JSON.parse(fields.get('json')), data);
      assert.equal(fields.get('title'), title);
      ctx.generationInputFile = () => ({ lyrics: '长'.repeat(23000) });
      assert.throws(() => ctx.saveGenerationInputs({}, title), /inputs.invalid/);
    } else {
      assert.equal(navigation, undefined);
      assert.equal(clicked, 'blob:local');
    }
  }
});

test('desktop scores travel in the fragment and browsers keep blob downloads', () => {
  const abc = 'X:1\nT:Song #1\nK:C\nC D E F |]\n';
  for (const desktop of [true, false]) {
    let navigation, clicked, name;
    const ctx = vm.createContext({
      DESKTOP_CLIENT: desktop, Blob, URLSearchParams,
      location: { search: '?client=desktop&save_score=1', assign: url => { navigation = url; } },
      URL: { createObjectURL: () => 'blob:local' }, setTimeout() {}, t: key => key,
      document: { body: { append() {} }, createElement: () => ({
        click() { clicked = this.href; name = this.download; }, remove() {},
      }) },
    });
    vm.runInContext(section('function saveText(', 'const scoreTitle='), ctx);
    ctx.saveText(abc, 'Song/#1 + 中文', 'abc', 'text/vnd.abc');
    if (desktop) {
      assert.equal(clicked, undefined);
      const [path, fragment] = navigation.split('#');
      assert.equal(path, '/__desktop/score');
      const fields = new URLSearchParams(fragment);
      assert.deepEqual([fields.get('title'), fields.get('format'), fields.get('text')], ['Song/#1 + 中文', 'abc', abc]);
      assert.throws(() => ctx.saveText('a'.repeat(1_000_001), 't', 'abc', 'text/plain'), /score.too_large/);
    } else {
      assert.equal(navigation, undefined);
      assert.equal(clicked, 'blob:local');
      assert.equal(name, 'Song_#1 + 中文.abc');
    }
  }
});

test('autoplay waiting for permission does not block the next PCM range', async () => {
  const ctx = page(async () => ({ arrayBuffer: async () => new ArrayBuffer(8) }));
  ctx.autoplay = true;
  ctx.windowDecoded = true;
  ctx.active.options = {};
  ctx.startsPlayback = () => true;
  let attempts = 0;
  ctx.player.setPlaying = () => { attempts++; return new Promise(() => {}); };
  await ctx.consume({ event: 'audio', start: 0, end: 960000 }, ctx.active, ctx.epoch);
  assert.equal(attempts, 1);
  assert.deepEqual(ctx.player.chunks, [[0, 480000], [480000, 960000]]);
});

/** The library list over a service that answers with `answers`, one after another. */
function library(answers) {
  const asked = [], ctx = page(async url => {
    asked.push(new URL(url, 'http://localhost').searchParams);
    const answer = answers.shift();
    if (answer instanceof Error || !answer) throw answer || new Error('offline');
    return json(await answer);
  });
  Object.assign(ctx, {
    document: { createElement: element }, URLSearchParams, language: 'en',
    workspace: '', playlist: '', sort: 'liked', libraryKind: '', libraryModel: '', showModelFilter() {}, ICON: {}, THUMB: '',
    clock: () => '0:00', neighbour() {},
  });
  vm.runInContext(section('let historyTimer,', '$("history-query").oninput') + ';const shown=()=>({more:historyMore,offset:historyOffset});', ctx);
  let near = false;
  ctx.nearEnd = () => near && asked.length < 20;       // so that a list that never stops asking ends here
  return { ctx, asked, near(value) { near = value; }, ids: () => ctx.$('history-list').children.map(row => row.dataset.session), shown: () => JSON.parse(JSON.stringify(vm.runInContext('shown()', ctx))) };
}
const songs = (...ids) => ids.map(id => ({ id, title: id, status: 'complete', rating: 0, updated: 1 }));

test('a page of the library that does not come is not asked for without an end', async () => {
  const { ctx, asked, near, ids, shown } = library([{ sessions: songs('a', 'b'), more: true }, new Error('offline'), { sessions: songs('c'), more: false }]);
  await ctx.loadHistory();
  near(true);
  await ctx.loadHistory(true);
  await nextTurn();
  assert.equal(asked.length, 2);
  assert.deepEqual(shown(), { more: true, offset: 2 }, 'scrolling asks again');
  await ctx.loadHistory(true);
  assert.deepEqual(ids(), ['a', 'b', 'c']);
  assert.equal(asked[2].get('offset'), '2');
});

test('songs are not listed twice after the library could not be read anew', async () => {
  const { ctx, ids, shown } = library([{ sessions: songs('a', 'b'), more: true }, new Error('offline')]);
  await ctx.loadHistory();
  await ctx.loadHistory();
  assert.deepEqual(ids(), ['a', 'b']);
  assert.equal(shown().more, false, 'the next page may be one of another list');
});

test('the song that was clicked last is the one that opens', async () => {
  const replies = {}, opened = [], gone = [];
  const ctx = page(url => new Promise((resolve, reject) => { replies[url.at(-1)] = { resolve: () => resolve(json({ id: url.at(-1) })), reject }; }));
  Object.assign(ctx, { secureAudioNotice() {}, openVersion: version => opened.push(version.id), console });
  ctx.player.initialize = async () => {};
  ctx.player.toggle = async () => opened.push('toggle');
  vm.runInContext(section('let opening=0', '// The song before or after the current one') + section('/** Deleted elsewhere', 'let opening=0'), ctx);
  ctx.songGone = id => gone.push(id);
  const first = ctx.playSong('B'), second = ctx.playSong('C');
  replies.C.resolve();
  await second;
  replies.B.resolve();
  await first;
  assert.deepEqual(opened, ['C']);
  const late = ctx.playSong('D');
  await ctx.playSong('A');                               // the current one: it plays or pauses
  replies.D.reject(Object.assign(new Error('unknown session or range'), { status: 404 }));
  await late;
  assert.deepEqual(opened, ['C', 'toggle']);
  assert.deepEqual(gone, [], 'nobody waits for it any more');
});

test('a song that is deleted sings and colours no new one', async () => {
  const ctx = page(), shown = [];
  Object.assign(ctx, { sourceClips: { voice: { id: 'A' }, style: { id: 'B' } }, changeLibrary: async () => {}, showSongFull() {}, displayVersion() {}, clearClipWords: () => shown.push('words'), showSources: () => shown.push('sources'), showReference: () => shown.push('reference'), sourceNote() {} });
  vm.runInContext(section('function sourceOf(', '// Clips are Flash') + section('function dropSource(', '// The same song for another use.') + section('function forgetSource(', 'function clearClipWords('), ctx);
  ctx.reference = { id: 'B' };
  await confirmDelete(ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.sourceClips)), { voice: null, style: { id: 'B' } });
  assert.equal(ctx.reference.id, 'B');
  ctx.forgetSource('B');
  assert.equal(ctx.sourceClips.style, null);
  assert.equal(ctx.reference, null);
});

test('a library row shows the song\'s comment under its facts', async () => {
  const ctx = page(async url => {
    assert.ok(url.startsWith('/api/sessions?'));
    return json({ sessions: [
      { id: 'C', title: 'Commented', status: 'complete', rating: 0, updated: 1, comment: 'Keep the bridge' },
      { id: 'P', title: 'Plain', status: 'complete', rating: 0, updated: 1 },
    ] });
  });
  Object.assign(ctx, {
    document: { createElement: element }, URLSearchParams, language: 'en',
    workspace: '', playlist: '', sort: 'liked', libraryKind: '', libraryModel: '', showModelFilter() {}, ICON: {}, THUMB: '',
    clock: () => '0:00', neighbour() {},
  });
  vm.runInContext(section('let historyTimer,', '$("history-query").oninput'), ctx);
  await ctx.loadHistory();
  const rows = ctx.$('history-list').children;
  const notes = rows.map(row => {
    const open = row.children.find(child => child.className === 'song-open');
    return open.children.find(child => child.className === 'song-note')?.textContent;
  });
  assert.deepEqual(notes, ['Keep the bridge', undefined]);
});

test('the speed slider says the tempo of the score and the new one', () => {
  const fields = new Map(), $ = id => { if (!fields.has(id)) fields.set(id, { value: '100' }); return fields.get(id); };
  const elements = { bpm: { value: '' }, caption: { value: 'Deep house' } }, listeners = [];
  Object.assign($('form'), { elements, addEventListener: (kind, run) => listeners.push(run) });
  const ctx = vm.createContext({ mini: null, $, songWords: { simple: false }, flashModel: () => true, shownField: (name, simple) => simple ? '' : elements[name].value, reference: { abc: 'X:1\nQ:1/8=240\nK:C\n' } });
  vm.runInContext(section('/** Quarter notes per minute', '// Uploads have no generated plan') +
    section('function showSpeed()', '// The song that is covered'), ctx);
  const text = () => $('reference-speed-text').textContent, type = () => listeners.forEach(run => run());
  ctx.showSpeed();
  assert.equal(text(), '100% · 120 BPM');
  // A tempo in the description is the cover's, the plan's field comes before it and the slider before both.
  elements.caption.value = 'Deep house, 124 BPM';
  type();
  assert.equal(text(), '120 → 124 BPM');
  elements.bpm.value = '90';
  type();
  assert.equal(text(), '120 → 90 BPM');
  $('reference-speed').value = '125';
  $('reference-speed').oninput();
  assert.equal(text(), '125% · 120 → 150 BPM');
  assert.equal(ctx.coverTempo(), 0);
  $('reference-speed').value = '100';
  // The simple form shows no field for it; its idea counts.
  ctx.songWords.simple = true;
  $('idea').value = 'at 100 bpm';
  assert.equal(ctx.coverTempo(), 100);
  ctx.flashModel = () => false;
  assert.equal(ctx.coverTempo(), 0);
  ctx.reference = { abc: 'X:1\nK:C\n' };
  ctx.showSpeed();
  assert.equal($('reference-speed-row').hidden, true);
});

test('a description names one tempo, in the ways people write it', () => {
  const ctx = vm.createContext({ $: () => ({}) });
  vm.runInContext(section('/** Quarter notes per minute', '// Uploads have no generated plan'), ctx);
  for (const [text, bpm] of [
    ['Folk, 120 BPM, 90s synths', 120], ['电子舞曲，BPM 128', 128], ['bpm：96，慢', 96], ['120bpm', 120], ['92.5 BPM', 92.5],
    ['between 120 and 128 BPM', 124], ['120-128 BPM', 124], ['BPM: 90~100', 95], ['100-BPM groove', 100],
    ['a 1990s song', 0], ['1200 BPM', 0], ['BPM 1200', 0], ['starts at 90 BPM, ends at 140 BPM', 0], ['120 BPM. Keep 120 BPM', 120], ['20 BPM', 0], ['', 0],
  ]) assert.equal(ctx.describedTempo(text), bpm, text);
  // As in transpose.py: the pace of the melody nearest to its own.
  for (const [bpm, own, pace] of [[124, 100, 1.24], [150, 74, 75 / 74], [65, 120, 130 / 120]]) assert.ok(Math.abs(ctx.coverPace(bpm, own) - pace) < 1e-9);
});

test('pictures and films stand in the library beside the songs, without a player or a selection of their own', async () => {
  const shown = [], ctx = page(async url => {
    assert.match(url, /media=1&kind=image&model=flux/);
    return json({ models: [{ key: 'flux', name: 'FLUX' }], sessions: [
      { media: 'image', title: 'Harbour', song: { id: 'A', cover: '/a.png' }, caption: 'A boat', updated: 2, model_name: 'FLUX', pictures: [{ name: 'p', url: '/p.jpg' }, { name: 'q', url: '/q.jpg' }] },
      { media: 'video', title: 'Harbour', song: { id: 'A', cover: '/a.png' }, bytes: 2_500_000, updated: 1 },
      { media: 'video', title: 'Harbour', song: { id: 'A', cover: '/a.png' }, caption: 'A boat', updated: 0, model_name: 'FastWan', pictures: [{ name: 'c', url: '/c.webm' }] },
    ] });
  });
  Object.assign(ctx, {
    document: { createElement: element }, URLSearchParams, language: 'en', workspace: '', playlist: '', sort: 'liked',
    ICON: { play: '' }, THUMB: '', neighbour() {}, libraryKind: 'image', libraryModel: 'flux', showModelFilter: models => shown.push(...models),
  });
  vm.runInContext(section('/** Drawn pictures or clips', 'function showMedia(') + section('let historyTimer,', '$("history-query").oninput'), ctx);
  await ctx.loadHistory();
  const rows = ctx.$('history-list').children;
  assert.deepEqual(rows.map(row => row.dataset.media), ['image', 'video', 'video']);
  assert.equal(rows[0].children[0].children[0].src, '/p.jpg');
  assert.match(rows[2].children[0].children[0].src, /^\/c\.webm/, 'a clip shows itself, a film its song');
  assert.match(rows[0].children[1].children[2].children[0].textContent, /× 2$/);
  assert.match(rows[1].children[1].children[2].children[1] || '', /2\.5 MB/);
  assert.ok(rows.every(row => !row.dataset.session), 'next and previous go over songs only');
  assert.equal(shown[0].key, 'flux');
});
