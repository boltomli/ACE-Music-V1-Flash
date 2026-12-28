// The comparison a listener can hear. No browser and no service.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const source = fs.readFileSync(path.resolve(__dirname, '../../web/compare.js'), 'utf8');

async function load() {
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

const take = 'a'.repeat(32);
const original = 'b'.repeat(32);

test('a time retake keeps its source and cut, and a score retake does not', async () => {
  const { takeLink } = await load();
  assert.deepEqual(takeLink({ event: 'fork', source: original, seconds: 42.5, seed: 7 }, take), { source: original, seconds: 42.5 });
  assert.equal(takeLink({ event: 'fork', source: original, seed: 7 }, take), null);
  assert.equal(takeLink({ event: 'fork', source: 'not-an-id', seconds: 1 }, take), null);
  assert.equal(takeLink({ event: 'fork', source: take, seconds: 1 }, take), null);
  assert.equal(takeLink({ event: 'audio', source: original, seconds: 1 }, take), null);
});

test('the loop stays inside the song and stays eight seconds when it can', async () => {
  const { loopWindow } = await load();
  assert.deepEqual(loopWindow(42, 180), { start: 38, end: 46 });
  assert.deepEqual(loopWindow(1, 180), { start: 0, end: 8 });
  assert.deepEqual(loopWindow(179, 180), { start: 172, end: 180 });
  assert.deepEqual(loopWindow(1, 3), { start: 0, end: 3 });
  assert.equal(loopWindow(1, 0), null);
});

test('looping sends the player back only after it reaches the cut window', async () => {
  const { loopSeek } = await load();
  const window = { start: 38, end: 46 };
  assert.equal(loopSeek(45.9, window, true), null);
  assert.equal(loopSeek(46, window, true), 38);
  assert.equal(loopSeek(46, window, false), null);
});

test('hearing the original fetches its cut once, and returning stops that clip', async () => {
  const { TakeAudition } = await load();
  const fetched = [];
  const played = [];
  const output = { play(samples) { played.push(samples); }, stop() { played.push('stop'); } };
  const audition = new TakeAudition({
    fetchPcm: async (id, range) => { fetched.push([id, range]); return new Float32Array([0.25, -0.25]); },
    output,
  });
  audition.open(take);
  audition.note({ event: 'fork', source: original, seconds: 42 });
  audition.loop = true;
  assert.equal(audition.seek(46, 180, true), 38);
  const sourceView = await audition.hear('source', 180);
  const again = await audition.hear('source', 180);
  assert.equal(sourceView.hidden, false);
  assert.deepEqual(fetched, [[original, { start: 38 * 48000, end: 46 * 48000 }]]);
  assert.equal(again.hearing, 'source');
  assert.equal(played.filter(item => item !== 'stop').length, 2);
  const back = await audition.hear('take', 180);
  assert.equal(back.hearing, 'take');
  assert.equal(played.at(-1), 'stop');
});

test('a missing original leaves the listener on this take', async () => {
  const { TakeAudition } = await load();
  const output = { play() { assert.fail('played a missing take'); }, stop() {} };
  const audition = new TakeAudition({
    fetchPcm: async () => { throw new Error('missing'); },
    output,
  });
  audition.open(take);
  audition.note({ event: 'fork', source: original, seconds: 42 });
  await assert.rejects(audition.hear('source', 180), /missing/);
  assert.equal(audition.hearing, 'take');
});
