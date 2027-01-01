// The passage of a song that gives a new one its singer or its style. No browser and no service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const data = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const load = () => import(data(read('passage.js')
  .replace('"/editor.js"', JSON.stringify(data(read('editor.js'))))
  .replace('"/i18n.js"', JSON.stringify(data('export const t = (key) => key;')))
  .replace('"/player.js"', JSON.stringify(data('export const clock = (seconds) => String(Math.floor(seconds));')))));

globalThis.ResizeObserver ||= class { observe() {} };
globalThis.devicePixelRatio ||= 1;

function card() {
  const canvas = { style: {}, clientWidth: 0, clientHeight: 0, attributes: {}, setPointerCapture() {}, setAttribute(name, value) { this.attributes[name] = value; }, getBoundingClientRect: () => ({ left: 0, width: 100 }) };
  const parts = { canvas, output: {}, '.glyph': {}, '.source-auto': {} };
  return { open: false, hidden: false, parts, querySelector: (name) => parts[name] };
}

async function passage(kind = 'style') {
  const { Passage } = await load(), node = card(), told = [];
  const it = new Passage(node, kind, { changed: () => told.push('changed'), hearing() {}, failed: (error) => told.push(error.message) });
  return { it, node, told, text: () => node.parts.output.textContent };
}

test('a passage is as long as a clip and stays inside the song', async () => {
  const { passageAt } = await load();
  assert.deepEqual(passageAt(31.24, 95), { start: 31.2, end: 51.2 });
  assert.deepEqual(passageAt(-4, 95), { start: 0, end: 20 });
  assert.deepEqual(passageAt(94, 95.04), { start: 75, end: 95 });
  assert.deepEqual(passageAt(5, 12), { start: 0, end: 12 });
});

test('the waveform keeps the loudest sample of every hundredth of a second', async () => {
  const { peaksOf } = await load(), samples = new Float32Array(8000);
  samples[100] = -0.5; samples[7999] = 0.25;
  const peaks = peaksOf(samples, 8000);
  assert.equal(peaks.length, 100);
  assert.deepEqual([peaks[0], peaks[1], peaks[99]], [0, 0.5, 0.25]);
});

test('the window is dragged, and a click beside it brings it there', async () => {
  const { it, told } = await passage();
  const song = { id: 'a', card: { length: 100 }, made: { start: 40, end: 60 } };
  it.show(song);
  it.picker.show({ duration: 100 });
  it.draw();
  const at = (x) => ({ button: 0, pointerId: 1, clientX: x });
  it.picker.press(at(50)); it.picker.move(at(65)); it.picker.release();
  assert.equal(song.start, 55);
  it.picker.press(at(10)); it.picker.release();
  assert.equal(song.start, 0);
  it.picker.key({ key: 'ArrowRight', preventDefault() {} });
  assert.equal(song.start, 1);
  assert.equal(told.length, 3);
});

test('the card tells which passage is used, and the choice can be given back', async () => {
  const { it, node, text } = await passage();
  const song = { id: 'a', card: { length: 100 }, made: { start: 40, end: 60 } };
  it.show(song);
  assert.equal(text(), 'clips.auto · 40–60');
  assert.equal(node.parts['.source-auto'].hidden, true);
  it.choose(12.5);
  assert.equal(text(), '12–32');
  // What was prepared may end earlier, where the singing pauses.
  song.made = { start: 12.48, end: 30, chosen: true };
  it.show(song);
  assert.equal(text(), '12–30');
  node.parts['.source-auto'].onclick();
  assert.equal(song.start, null);
  assert.equal(text(), 'clips.auto');
  // All of a short song is taken: there is nothing to choose.
  it.show({ id: 'b', card: { length: 18 }, made: null });
  assert.equal(node.hidden, true);
});

test('a passage that was chosen before is offered again with its song', async () => {
  const { it, text } = await passage('voice'), before = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ voice: { start: 30, end: 47, chosen: true }, style: { start: 1, end: 21 } }) });
  try {
    const song = { id: 'a', card: { length: 100 } };
    it.show(song);
    await new Promise((done) => setTimeout(done));
    assert.equal(song.start, 30);
    assert.equal(text(), '30–47');
  } finally { globalThis.fetch = before; }
});
