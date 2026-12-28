// Recording: what the microphone heard, cut to the moment the project began to play.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const record = import(url(read('project-record.js').replace('"/project-edit.js"', JSON.stringify(url(read('project-edit.js')))).replace('"/i18n.js"', JSON.stringify(url('export const t = (name) => name;')))));
const piece = (frame, length) => ({frame, data: Int16Array.from({length}, (_, i) => frame + i)});

test('a take begins with its first sample and keeps its time where a piece is lost', async () => {
  const {takeOf} = await record;
  assert.deepEqual([...takeOf([piece(0, 4), piece(4, 4), piece(8, 4)], 6)], [6, 7, 8, 9, 10, 11]);
  assert.deepEqual([...takeOf([piece(4, 2), piece(8, 2)], 4)], [4, 5, 0, 0, 8, 9]);
  assert.deepEqual([...takeOf([piece(6, 2)], 4)], [0, 0, 6, 7], 'the microphone was late');
  assert.equal(takeOf([piece(0, 4)], 9).length, 0);
});

test('it is written as a WAV file of one channel', async () => {
  const {wavOf} = await record, bytes = Buffer.from(await wavOf(Int16Array.of(1, -2, 3)).arrayBuffer());
  assert.equal(bytes.length, 50);
  assert.equal(bytes.toString('latin1', 0, 4) + bytes.toString('latin1', 8, 16) + bytes.toString('latin1', 36, 40), 'RIFFWAVEfmt data');
  assert.deepEqual([bytes.readUInt32LE(4), bytes.readUInt16LE(22), bytes.readUInt32LE(24), bytes.readUInt32LE(40), bytes.readInt16LE(46)], [42, 1, 48000, 6, -2]);
});
