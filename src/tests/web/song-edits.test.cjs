// Text typed about one song stays with it when the current song changes, a save fails or
// replies arrive late. Runs the page's own handlers with delayed replies.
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
async function settle() { for (let turn = 0; turn < 8; turn++) await nextTurn(); }

// `windowFocused: false` is a page in the background: its focused box gets no blur event.
function page({ windowFocused = true } = {}) {
  const elements = new Map(), requests = [], errors = [], beacons = [], pageEvents = {};
  const document = { activeElement: null };
  const element = id => {
    const listeners = {};
    const fire = type => { listeners[type]?.forEach(fn => fn({ target: box })); box[`on${type}`]?.({ target: box }); };
    let edited = false;
    const box = {
      dataset: {}, style: {}, textContent: '',
      setAttribute() {}, addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
      closest: () => ({ querySelector: () => null }),
      focus() { document.activeElement?.blur(); document.activeElement = box; edited = false; },
      blur() {
        if (document.activeElement !== box) return;
        document.activeElement = null;
        if (!windowFocused) return;
        if (edited) fire('change');
        fire('blur');
      },
      type(text) {
        if (id === 'song-caption' || id === 'song-lyrics') box.textContent = text; else box.value = text;
        edited = true;
        fire('input');
      },
    };
    if (id === 'song-caption' || id === 'song-lyrics') {
      Object.defineProperty(box, 'innerText', { get: () => box.textContent });
    } else box.value = '';
    return box;
  };
  const $ = id => {
    if (!elements.has(id)) elements.set(id, element(id));
    return elements.get(id);
  };
  const ctx = vm.createContext({
    $, document, versions: new Map(), active: null, spin: null, mini: null, epoch: 0, setTimeout, clearTimeout,
    window: { addEventListener: (type, fn) => { pageEvents[type] = fn; } },
    fetch: (url, init) => {
      if (init.keepalive) { beacons.push([url, JSON.parse(init.body)]); return Promise.resolve({ ok: true }); }
      return new Promise(resolve => requests.push({ url, init, reply: song => resolve({ ok: true, json: async () => song }) }));
    },
    // Each request waits for the test: reply() saves it, fail() refuses it.
    api: (url, changes) => new Promise((resolve, reject) => {
      const id = url.split('/')[3];
      requests.push({
        id, changes,
        reply() { resolve({ json: async () => (saved[id] = { ...saved[id], ...changes }) }); },
        fail(message) { reject(new Error(message)); },
      });
    }),
    t: key => key, flash() {}, neighbour() {}, loadHistory() {},
    timedLyrics: { show(song, text, empty) { $('song-lyrics').textContent = text || empty; } },
    error: message => { if (message) errors.push(message); },
  });
  vm.runInContext([
    section("// The current song's title, rating", '// Pressing the rating'),
    section('$("song-title").onkeydown', '$("song-workspace").onchange'),
    section('async function coverChanged(', 'let pictures;'),
    section('function showLyrics() {', '// The states a song stays in'),
    section('function displayVersion(', '  $("history-list")') + 'showSong(); showLyrics(); }',
  ].join('\n'), ctx);
  const saved = {};
  for (const id of ['A', 'B']) {
    saved[id] = { title: `Song ${id}`, comment: `About ${id}`, rating: 0 };
    ctx.versions.set(id, { id, song: saved[id], options: { upload: `${id}.wav`, caption: `Style ${id}`, lyrics: `Words ${id}` } });
  }
  const open = id => ctx.displayVersion(ctx.versions.get(id) ?? null);
  open('A');
  return { ctx, $, open, requests, errors, beacons, pageEvents, sent: () => requests.map(({ id, changes }) => [id, changes]) };
}

for (const windowFocused of [true, false]) {
  for (const [field, before] of [['title', 'Song B'], ['comment', 'About B'], ['caption', 'Style B'], ['lyrics', 'Words B']]) {
    test(`a ${field} being typed when the song changes is saved to its own song` + (windowFocused ? '' : ' in a background window'), async () => {
      const { ctx, $, open, requests, sent } = page({ windowFocused });
      const box = $(`song-${field}`);
      box.focus();
      box.type('For A');
      open('B');
      await settle();
      assert.deepEqual(JSON.parse(JSON.stringify(sent())), [['A', { [field]: 'For A' }]]);
      // The box shows the new song, and further keys do not go into it.
      assert.equal(box.value ?? box.textContent, before);
      assert.equal(ctx.document.activeElement, null);
      requests[0].reply();
      await settle();
      assert.equal(box.value ?? box.textContent, before);
      assert.equal(ctx.versions.get('B').options[field] ?? ctx.versions.get('B').song[field], before);
      assert.equal(requests.length, 1);
      open('A');
      assert.equal(box.value ?? box.textContent, 'For A');
    });
  }
}

test('leaving a box without typing sends nothing', async () => {
  const { $, open, requests } = page();
  for (const field of ['title', 'comment', 'caption', 'lyrics']) { $(`song-${field}`).focus(); $(`song-${field}`).blur(); }
  $('song-comment').focus();
  open('B');
  assert.equal($('song-comment').value, 'About B');
  await settle();
  assert.equal(requests.length, 0);
});

test('text whose save failed stays with its song and is sent again', async () => {
  const { ctx, $, open, requests, errors, sent } = page();
  $('song-comment').focus();
  $('song-comment').type('Keep the bridge');
  $('song-comment').blur();
  await settle();
  requests[0].fail('Service stopped');
  await settle();
  assert.deepEqual(errors, ['Service stopped']);
  ctx.showSong();   // for example a rating or a new cover arrives
  assert.equal($('song-comment').value, 'Keep the bridge');
  open('B');
  await settle();
  assert.equal($('song-comment').value, 'About B');
  requests[1].fail('Service stopped');
  await settle();
  open('A');
  assert.equal($('song-comment').value, 'Keep the bridge');
  $('song-comment').focus();
  $('song-comment').blur();
  await settle();
  requests[2].reply();
  await settle();
  assert.deepEqual(sent().map(([id, changes]) => [id, changes.comment]), Array(3).fill(['A', 'Keep the bridge']));
  assert.equal(ctx.versions.get('A').song.comment, 'Keep the bridge');
});

test('saves of one song go in order, and an earlier reply leaves newer text alone', async () => {
  const { ctx, $, requests } = page();
  $('song-comment').focus();
  $('song-comment').type('First');
  $('song-comment').blur();
  $('song-comment').focus();
  $('song-comment').type('Second');
  $('song-comment').blur();
  await settle();
  assert.equal(requests.length, 1);   // the second save waits for the first
  requests[0].reply();
  await settle();
  assert.equal($('song-comment').value, 'Second');
  assert.equal(requests[1].changes.comment, 'Second');
  // Going back to the text that is still saved must be sent too: a save is under way.
  $('song-comment').focus();
  $('song-comment').type('First');
  $('song-comment').blur();
  requests[1].reply();
  await settle();
  requests[2].reply();
  await settle();
  assert.equal(ctx.versions.get('A').song.comment, 'First');
  assert.equal(requests.length, 3);
});

function comment($, text) {
  $('song-comment').focus();
  $('song-comment').type(text);
  $('song-comment').blur();
}

test('the same text typed again is kept when only its last save fails', async () => {
  const { ctx, $, requests } = page();
  for (const text of ['A', 'B', 'A']) comment($, text);
  await settle();
  requests[0].reply();
  await settle();
  requests[1].reply();
  await settle();
  requests[2].fail('Service stopped');
  await settle();
  assert.equal(ctx.versions.get('A').song.comment, 'B');
  assert.equal($('song-comment').value, 'A');
  $('song-comment').focus();
  $('song-comment').blur();
  await settle();
  assert.equal(requests[3].changes.comment, 'A');
});

test('a failed save is not reported or sent again once newer text has its own', async () => {
  const { ctx, $, requests, errors } = page();
  comment($, 'Old');
  comment($, 'New');
  await settle();
  requests[0].fail('Service stopped');
  await settle();
  requests[1].reply();
  await settle();
  assert.equal(ctx.versions.get('A').song.comment, 'New');
  assert.equal(requests.length, 2);
  assert.deepEqual(errors, []);
});

test('leaving the box and changing songs during a save do not send it twice', async () => {
  const { $, open, requests, beacons, pageEvents } = page();
  comment($, 'Once');
  $('song-comment').focus();
  $('song-comment').blur();
  for (const id of ['B', 'A', 'B']) open(id);
  await settle();
  assert.equal(requests.length, 1);
  // Its reply may never come once the page closes, so closing sends it once more.
  pageEvents.pagehide();
  assert.equal(beacons.length, 1);
});

test('deleting a song drops the text typed for it', async () => {
  const { ctx, $, requests, errors } = page();
  Object.assign(ctx, {
    changeLibrary: async () => {}, pendingDeletes: new Map(), forgetSource() {}, autoplay: false, showSongFull() {},
  });
  vm.runInContext(section('async function deleteSong(', '// The service has a new cover'), ctx);
  $('song-comment').type('Too late');
  await ctx.deleteSong('A');
  await settle();
  assert.equal(ctx.active, null);
  assert.equal(requests.length, 0);
  assert.deepEqual(errors, []);
});

test('closing the page sends text that is not saved yet', async () => {
  const { $, beacons, pageEvents } = page();
  $('song-title').type('New name ');
  $('song-comment').type('Last words');
  pageEvents.pagehide();
  assert.deepEqual(beacons, [
    ['/api/sessions/A/song', { title: 'New name' }], ['/api/sessions/A/song', { comment: 'Last words' }],
  ]);
});

test('a cover that arrives after the song changed stays with its song', async () => {
  const { ctx, $, open, requests } = page();
  ctx.api = () => new Promise(resolve => requests.push({ reply: song => resolve({ json: async () => ({ song }) }) }));
  const changed = vm.runInContext('coverChanged("A")', ctx);
  await settle();
  open('B');
  requests[0].reply({ title: 'Older title', cover: '/new' });
  await changed;
  assert.equal(ctx.versions.get('A').song.title, 'Song A');
  assert.equal(ctx.versions.get('A').song.cover, '/new');
  assert.equal(ctx.versions.get('B').song.title, 'Song B');
  assert.equal($('song-title').value, 'Song B');
});
