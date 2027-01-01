// Drive the bulk-selection block of the page with a stubbed DOM and service calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/app.js'), 'utf8');
const first = source.indexOf('// --- Bulk selection:');
const last = source.indexOf('// --- End bulk selection');
assert.ok(first >= 0 && last > first, 'the bulk-selection block must be delimited by its banner comments');
const block = source.slice(first, last);

const COPY = {
  'library.select': 'Select',
  'library.selected_count': '{n} selected',
  'library.delete_selected': 'Delete {n}',
  'library.download_selected': 'Download {n}',
  'library.packing': 'Preparing…',
  'library.bulk_download_partial': 'Downloaded {done}. {skipped} have no audio yet.',
  'library.bulk_delete_confirm': 'Permanently delete {n} songs and their files from the library? This cannot be undone.',
  'library.bulk_delete_partial': 'Deleted {done}, but {failed} songs could not be deleted.',
};

function row(id) {
  const marks = new Set();
  const check = { checked: false };
  return {
    dataset: { session: id },
    classList: { toggle(name, on) { on ? marks.add(name) : marks.delete(name); } },
    querySelector: (selector) => selector === '.song-check' ? check : null,
    check,
  };
}

function page(items, rows) {
  const elements = new Map();
  const notices = [];
  const deleted = [];
  const state = { deleteResults: null, dialogOpen: false, reloads: 0 };
  let listClick = null;
  let keydown = null;
  const ctx = vm.createContext({
    SETTLED: ['complete', 'paused', 'stopped', 'failed'],
    t(key, values = {}) {
      assert.ok(COPY[key], `missing copy for ${key}`);
      return COPY[key].replace(/\{(\w+)\}/g, (_, name) => String(values[name]));
    },
    error: (message) => notices.push(message),
    loadHistory: async () => { state.reloads += 1; },
    deleteSong: async (id) => { deleted.push(id); return state.deleteResults ? state.deleteResults.includes(id) : true; },
    deleteDialog: { dataset: {}, open: false, showModal() { this.open = true; }, close() { this.open = false; } },
    document: {
      querySelector: () => state.dialogOpen ? { open: true } : null,
    },
    window: { addEventListener(type, fn) { if (type === 'keydown') keydown = fn; } },
    $(id) {
      if (!elements.has(id)) {
        elements.set(id, {
          dataset: {}, hidden: false, textContent: '', disabled: false, value: '',
          attributes: {},
          setAttribute(name, value) { this.attributes[name] = value; },
          addEventListener(type, fn) { if (id === 'history-list' && type === 'click') listClick = fn; },
          classList: { toggle() {} },
          querySelectorAll: (selector) => id === 'history-list' && selector === 'li.song' ? rows : [],
        });
      }
      return elements.get(id);
    },
  });
  vm.runInContext(block, ctx);
  for (const item of items) ctx.noteRendered(item);
  return { ctx, state, notices, deleted, rows, elements, keydown: () => keydown, listClick: () => listClick };
}

function click(p, rowEl, shift = false) {
  p.listClick()({
    target: { closest: (selector) => selector === 'li.song' ? rowEl : null },
    preventDefault() {}, stopPropagation() {}, shiftKey: shift,
  });
}

test('chosen songs download as one archive in the chosen format', async () => {
  const rows = [row('a'), row('b')];
  const p = page([{ id: 'a', status: 'complete' }, { id: 'b', status: 'complete' }], rows);
  const calls = [], links = [];
  p.ctx.api = async (path, data) => { calls.push([path, JSON.parse(JSON.stringify(data))]); return { json: async () => ({ url: '/api/archives/x.zip', songs: 1, skipped: 1 }) }; };
  p.ctx.document.createElement = () => ({ click() { links.push(this.href); }, remove() {} });
  p.ctx.document.body = { append() {} };
  p.elements.get('select-mode').onclick();
  assert.equal(p.elements.get('bulk-download').disabled, true);
  p.elements.get('bulk-select-all').onclick();
  assert.equal(p.elements.get('bulk-download').textContent, 'Download 2');
  p.elements.get('download-format') || p.ctx.$('download-format');
  p.elements.get('download-format').value = 'mp3';
  const done = p.ctx.bulkDownload();
  assert.equal(p.elements.get('bulk-download').textContent, 'Preparing…');
  await done;
  assert.deepEqual(calls, [['/api/archives', { ids: ['a', 'b'], format: 'mp3' }]]);
  assert.deepEqual(links, ['/api/archives/x.zip']);
  assert.deepEqual(p.notices, ['Downloaded 1. 1 have no audio yet.']);
  assert.equal(p.elements.get('bulk-download').disabled, false);
});

test('selecting mode shows the bar and leaving it clears the choice', () => {
  const a = row('A');
  const p = page([{ id: 'A', status: 'complete' }], [a]);
  p.ctx.setSelecting(true);
  assert.equal(p.elements.get('bulk-bar').hidden, false);
  assert.equal(p.elements.get('select-mode').attributes['aria-pressed'], 'true');
  click(p, a);
  assert.equal(p.ctx.selectedSongs().length, 1);
  p.ctx.setSelecting(false);
  assert.equal(p.ctx.selectedSongs().length, 0);
  assert.equal(p.elements.get('bulk-bar').hidden, true);
});

test('a row click toggles its song and syncs the checkbox and the count', () => {
  const a = row('A');
  const p = page([{ id: 'A', status: 'complete' }], [a]);
  p.ctx.setSelecting(true);
  click(p, a);
  assert.equal(a.check.checked, true);
  assert.equal(p.elements.get('bulk-count').textContent, '1 selected');
  click(p, a);
  assert.equal(a.check.checked, false);
  assert.equal(p.elements.get('bulk-count').textContent, '0 selected');
});

test('shift+click selects every row between the anchor and the click', () => {
  const [a, b, c] = [row('A'), row('B'), row('C')];
  const p = page([
    { id: 'A', status: 'complete' }, { id: 'B', status: 'complete' }, { id: 'C', status: 'running' },
  ], [a, b, c]);
  p.ctx.setSelecting(true);
  click(p, a);
  click(p, c, true);
  assert.equal(p.ctx.selectedSongs().length, 3);
});

test('select all covers every listed song and deselect empties the choice', () => {
  const p = page([
    { id: 'A', status: 'complete' }, { id: 'B', status: 'paused' },
  ], [row('A'), row('B')]);
  p.ctx.setSelecting(true);
  p.elements.get('bulk-select-all').onclick();
  assert.equal(p.ctx.selectedSongs().length, 2);
  p.elements.get('bulk-deselect').onclick();
  assert.equal(p.ctx.selectedSongs().length, 0);
});

test('bulk delete uses the refreshed status of songs that stay selected', async () => {
  const rows = [row('A'), row('B')];
  const p = page([{ id: 'A', status: 'running' }, { id: 'B', status: 'paused' }], rows);
  p.ctx.setSelecting(true);
  p.elements.get('bulk-select-all').onclick();

  // A finished and B resumed while the library was open.
  p.ctx.resetRendered();
  p.ctx.noteRendered({ id: 'A', status: 'complete' });
  p.ctx.noteRendered({ id: 'B', status: 'running' });
  p.ctx.syncSelectionUI();
  assert.equal(p.elements.get('bulk-count').textContent, '2 selected');
  await p.ctx.bulkDelete();
  assert.deepEqual(p.deleted, ['A']);
});

test('bulk delete skips unfinished songs and reports what could not go', async () => {
  const p = page([
    { id: 'A', status: 'complete' }, { id: 'B', status: 'running' }, { id: 'C', status: 'paused' },
  ], [row('A'), row('B'), row('C')]);
  p.ctx.setSelecting(true);
  p.elements.get('bulk-select-all').onclick();
  p.state.deleteResults = ['A'];
  await p.ctx.bulkDelete();
  assert.deepEqual(p.deleted, ['A', 'C']);
  assert.equal(p.notices.at(-1), 'Deleted 1, but 2 songs could not be deleted.');
  assert.equal(p.elements.get('bulk-bar').hidden, true);
  assert.ok(p.state.reloads >= 1);
});

test('escape leaves selection mode and ctrl+a selects every listed song', () => {
  const p = page([
    { id: 'A', status: 'complete' }, { id: 'B', status: 'complete' },
  ], [row('A'), row('B')]);
  p.ctx.setSelecting(true);
  p.state.dialogOpen = true;
  p.keydown()({ key: 'a', ctrlKey: true, preventDefault() {} });
  assert.equal(p.ctx.selectedSongs().length, 0);   // a dialog keeps the shortcuts to itself
  p.state.dialogOpen = false;
  p.keydown()({ key: 'a', ctrlKey: true, preventDefault() {} });
  assert.equal(p.ctx.selectedSongs().length, 2);
  p.keydown()({ key: 'Escape' });
  assert.equal(p.elements.get('bulk-bar').hidden, true);
});

test('clicking the checkbox does not cancel the native checked state', () => {
  const a = row('A');
  const p = page([{ id: 'A', status: 'complete' }], [a]);
  p.ctx.setSelecting(true);
  p.listClick()({
    target: { closest: () => a, matches: selector => selector === '.song-check' },
    preventDefault() { assert.fail('would undo the checkbox click'); }, stopPropagation() {},
  });
  assert.equal(a.check.checked, true);
  assert.equal(p.ctx.selectedSongs().length, 1);
});

test('select all leaves text input and editable content alone', () => {
  const p = page([{ id: 'A', status: 'complete' }], [row('A')]);
  p.ctx.setSelecting(true);
  for (const target of [{ matches: s => s.includes('input') }, { isContentEditable: true }]) {
    p.keydown()({ key: 'a', metaKey: true, target, preventDefault() { assert.fail('editing text'); } });
  }
  assert.equal(p.ctx.selectedSongs().length, 0);
});

test('a filtered list cannot reuse the previous shift anchor', () => {
  const rows = [row('A'), row('B')];
  const p = page([{ id: 'A', status: 'complete' }, { id: 'B', status: 'complete' }], rows);
  p.ctx.setSelecting(true);
  click(p, rows[1]);
  rows.pop();
  p.ctx.resetRendered();
  p.ctx.noteRendered({ id: 'A', status: 'complete' });
  p.ctx.syncSelectionUI();
  click(p, rows[0], true);
  assert.equal(p.ctx.selectedSongs().length, 1);
  assert.equal(p.ctx.selectedSongs()[0].id, 'A');
});

test('selection forgets songs that leave the list', () => {
  const a = row('A');
  const p = page([{ id: 'A', status: 'complete' }], [a]);
  p.ctx.setSelecting(true);
  click(p, a);
  assert.equal(p.ctx.selectedSongs().length, 1);
  p.ctx.resetRendered();
  p.ctx.noteRendered({ id: 'B', status: 'complete' });
  p.ctx.syncSelectionUI();
  assert.equal(p.ctx.selectedSongs().length, 0);
});
