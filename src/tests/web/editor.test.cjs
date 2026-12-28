// Choosing a part of a song on its waveform. No browser and no service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/editor.js'), 'utf8');
const load = () => import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

function canvas() {
  return { style: {}, clientWidth: 0, clientHeight: 0, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, width: 100 }) };
}

test('times fall on the steps the model edits in, inside the song', async () => {
  const { snap } = await load();
  assert.equal(snap(10.05), 10);
  assert.equal(snap(10.08), 10.08);
  assert.equal(snap(-3), 0);
  assert.equal(snap(99, 60), 60);
});

test('a drag selects in either direction, and an edge cannot cross the other', async () => {
  const { dragged, SHORTEST } = await load();
  assert.deepEqual(dragged({ kind: 'new', at: 20 }, 12, 60), { start: 12, end: 20 });
  assert.deepEqual(dragged({ kind: 'start', start: 12, end: 20 }, 16, 60), { start: 16, end: 20 });
  const crossed = dragged({ kind: 'end', start: 12, end: 20 }, 3, 60);
  assert.equal(crossed.start, 12);
  assert.ok(crossed.end - crossed.start >= SHORTEST - 0.08);
  // Moving keeps the length and stops at the song's ends.
  assert.deepEqual(dragged({ kind: 'move', start: 12, end: 20, at: 15 }, 80, 60), { start: 52, end: 60 });
  assert.deepEqual(dragged({ kind: 'move', start: 12, end: 20, at: 15 }, 0, 60), { start: 0, end: 8 });
});

test('dragging selects, a click seeks, and a point mode places the point', async () => {
  global.ResizeObserver = class { observe() {} };
  global.devicePixelRatio = 1;
  const { RegionPicker } = await load();
  const calls = [];
  const picker = new RegionPicker(canvas(), {
    onSelect: ({ start, end }) => { calls.push(['select', start, end]); picker.show({ start, end }); },
    onPoint: (at) => calls.push(['point', at]), onSeek: (at) => calls.push(['seek', at]),
  });
  picker.show({ duration: 100, mode: 'rewrite', start: 0, end: 0 });
  const at = (clientX) => ({ clientX, button: 0, pointerId: 1 });
  picker.press(at(20)); picker.move(at(22)); picker.release(at(22));
  assert.deepEqual(calls, [['seek', 22]]);
  picker.press(at(20)); picker.move(at(40)); picker.release(at(40));
  assert.deepEqual(calls.at(-1), ['select', 20, 40]);
  // The edge at 40 is taken hold of, the other one stays.
  picker.press(at(41)); picker.move(at(60)); picker.release(at(60));
  assert.deepEqual(calls.at(-1), ['select', 20, 60]);
  picker.show({ mode: 'continue' });
  picker.press(at(30));
  assert.deepEqual(calls.at(-1), ['point', 30]);
});

test('the line after an edit is found, past headings and at the end', async () => {
  const { lineAfterEdit, sungLines } = await load();
  const old = '[Verse]\none\ntwo\n\n[Chorus]\nthree\nthree';
  assert.deepEqual(sungLines(old), [[2, 'one'], [3, 'two'], [6, 'three'], [7, 'three']]);
  assert.equal(lineAfterEdit(old, old + '\n'), 0);
  assert.equal(lineAfterEdit(old, old.replace('two', 'new')), 6);
  // The first line of a verse: reading ahead would leave the new words out.
  assert.equal(lineAfterEdit(old, old.replace('one', 'new')), 0);
  assert.equal(lineAfterEdit(old, old.replace('one\ntwo', 'new\nwords')), 0);
  assert.equal(lineAfterEdit('one\ntwo', 'new\ntwo'), 0);
  assert.equal(lineAfterEdit(old, old.replace('one\n', '')), 2);
  assert.equal(lineAfterEdit(old, old.replace(/three$/, 'new')), 8);
  assert.equal(lineAfterEdit(old, old.replace('two', 'two\nadded')), 7);
});
