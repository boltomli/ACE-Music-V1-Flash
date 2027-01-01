// Where the shots of a video begin, and texts that are written letter by letter.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js'));
const cuts = import(url(read('project-cuts.js').replace('"/project-edit.js"', JSON.stringify(edit)))), text = import(url(read('project-text.js').replace('"/project-edit.js"', JSON.stringify(edit))));
const RATE = 48000;

test('a cut stands out from the pictures around it', async () => {
  const {cutsIn} = await cuts, steps = (values) => values.map((value, i) => [i / 25, value]);
  const still = Array(100).fill(0.005), moving = Array(100).fill(0.09);
  still[40] = 0.4; moving[60] = 0.5;
  assert.deepEqual(cutsIn(steps(still)), [40 / 25]);
  assert.deepEqual(cutsIn(steps(moving)), [60 / 25], 'a camera that moves is no row of cuts');
  // A flash is one change, there and back.
  const flash = Array(100).fill(0.005); flash[30] = 0.5; flash[32] = 0.45;
  assert.deepEqual(cutsIn(steps(flash)), [30 / 25]);
  assert.deepEqual(cutsIn([]), []);
});

test('what moves in a picture differs less than another picture', async () => {
  const {difference} = await cuts;
  const page = (paint) => { const data = new Uint8ClampedArray(32 * 18 * 4); for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) data.set([...paint(x, y), 255], (y * 32 + x) * 4); return data; };
  const one = page((x) => x < 8 ? [250, 40, 40] : [30, 30, 60]), moved = page((x) => x >= 10 && x < 18 ? [250, 40, 40] : [30, 30, 60]), other = page((x, y) => [y * 12, 200, 130]);
  assert.equal(difference(one, one), 0);
  assert.ok(difference(one, other) > 2 * difference(one, moved));
});

test('a text comes and goes letter by letter', async () => {
  const {lettersOf, textKey, written} = await text, clip = {length: 4 * RATE, fadeIn: RATE, enter: 'type', fadeOut: 2 * RATE, leave: 'letters', source: {kind: 'text', text: 'Hi'}};
  assert.deepEqual(written(clip, RATE / 2), {kind: 'type', x: 0.5});
  assert.equal(written(clip, 1.5 * RATE), null);
  assert.deepEqual(written(clip, 3 * RATE), {kind: 'letters', x: 0.5});
  assert.equal(written({...clip, enter: 'fade'}, RATE / 2), null);
  assert.notEqual(textKey(clip, 0, 100), textKey(clip, RATE / 2, 100));
  assert.equal(textKey(clip, 1.2 * RATE, 100), textKey(clip, 1.8 * RATE, 100), 'one drawing while all of it is there');
  assert.deepEqual(lettersOf('né👩‍👧'), [['n', 0], ['é', 1], ['👩‍👧', 2]]);
  assert.deepEqual(lettersOf('مرحبا '), [['مرحبا ', 0]], 'letters that join stay a word');
});
