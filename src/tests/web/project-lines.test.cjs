// Captions as files and as a list: what is read, what is written, and how lines are parted and joined.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const edit = url(read('project-edit.js'));
const lines = import(url(read('project-lines.js').replace('"/project-edit.js"', JSON.stringify(edit)).replace('"/i18n.js"', JSON.stringify(url('export const t = (key) => key;'))).replace('"/project-lanes.js"', JSON.stringify(url('export const clock = 0;')))));
const S = 48000;

test('caption files of four kinds give the same lines', async () => {
  const {readLines} = await lines;
  const wanted = [{start: 1.5, end: 4, text: 'one <&'}, {start: 3661, end: 3662.25, text: 'two\nrows'}];
  assert.deepEqual(readLines('\uFEFF1\r\n00:00:01,500 --> 00:00:04,000\r\n<i>one</i> &lt;&amp;\r\n\r\n2\r\n01:01:01,000 --> 01:01:02,250\r\ntwo\r\nrows\r\n'), wanted);
  assert.deepEqual(readLines('WEBVTT\n\nNOTE by hand\n\n00:01.500 --> 00:04.000 align:start\n<v Ann>one &lt;&amp;\n\n01:01:01.000 --> 01:01:02.250\ntwo\nrows'), wanted);
  assert.deepEqual(readLines('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:04.00,Default,,0,0,0,,{\\an8}one <&\nDialogue: 0,1:01:01.00,1:01:02.25,Default,,0,0,0,,two\\Nrows'), wanted);
  // A line of an LRC lasts until the next; one with several times is said again; an empty one ends it.
  assert.deepEqual(readLines('[ti:Song]\n[00:01.00][00:05.00]again\n[00:03.50]other\n[00:07.00]\n[00:30.00]last'), [
    {start: 1, end: 3.5, text: 'again'}, {start: 3.5, end: 5, text: 'other'}, {start: 5, end: 7, text: 'again'}, {start: 30, end: 34, text: 'last'}]);
  assert.deepEqual(readLines('[offset:500]\n[00:01.00]a\n[00:01.00]b\n[00:02.00]c').map(({start, text}) => [start, text]), [[0.5, 'a\nb'], [1.5, 'c']]);
  assert.deepEqual(readLines('no captions at all\n12:30 lunch'), []);
});

test('files in older encodings are read', async () => {
  const {decoded} = await lines;
  assert.equal(decoded(new Uint8Array(Buffer.from('夜航', 'utf8'))), '夜航');
  assert.equal(decoded(Uint8Array.of(0xd2, 0xb9, 0xba, 0xbd)), '夜航');                       // GB 18030
  assert.equal(decoded(Uint8Array.of(0xff, 0xfe, ...Buffer.from('夜航', 'utf16le'))), '夜航');
});

const film = (clips) => ({tracks: [{id: 't', kind: 'text'}, {id: 'u', kind: 'text'}, {id: 'h', kind: 'text', hidden: true}], marks: [], clips: clips.map(([id, start, length, text, more, track = 't']) => ({id, track, start: start * S, length: length * S, from: 0, source: {kind: 'text', text, ...more}}))});

test('what is written can be read again, and a part of the film begins at nought', async () => {
  const {writeLines, readLines} = await lines;
  const project = film([['b', 5, 1.25, 'two\n\n\nrows', {caption: true}], ['a', 1, 3, ' one ', {caption: true}], ['x', 0, 9, 'A title', {}, 'u'], ['y', 0, 9, 'Unseen', {caption: true}, 'h'], ['z', 3700, 1, 'late', {caption: true}]]);
  assert.equal(writeLines(project), '1\n00:00:01,000 --> 00:00:04,000\none\n\n2\n00:00:05,000 --> 00:00:06,250\ntwo\nrows\n\n3\n01:01:40,000 --> 01:01:41,000\nlate\n');
  assert.deepEqual(readLines(writeLines(project)).map(({text}) => text), ['one', 'two\nrows', 'late']);
  assert.equal(writeLines(project, 'srt', {from: 2 * S, to: 5.5 * S}), '1\n00:00:00,000 --> 00:00:02,000\none\n\n2\n00:00:03,000 --> 00:00:03,500\ntwo\nrows\n');
  assert.equal(writeLines(project, 'lrc'), '[00:01.00]one\n[00:04.00]\n[00:05.00]two rows\n[00:06.25]\n[61:40.00]late\n[61:41.00]\n');
  assert.equal(writeLines(film([])), '');
});

test('a line is parted where the cursor is and joined again', async () => {
  const {partLine, joinLine} = await lines;
  let project = film([['a', 1, 4, 'one two', {caption: true}], ['b', 6, 1, '下一句', {caption: true}]]);
  const parted = partLine(project, 'a', 4), [a, b] = [...parted.project.clips].sort((x, y) => x.start - y.start);
  assert.deepEqual([a.source.text, a.start, a.length, b.source.text, b.start, b.length, b.id], ['one', S, 2 * S, 'two', 3 * S, 2 * S, parted.id]);
  const joined = joinLine(parted.project, b.id);
  assert.deepEqual([joined.id, joined.at, joined.project.clips.length], ['a', 4, 2]);
  assert.deepEqual(joined.project.clips.find(({id}) => id === 'a').source.text, 'one two');
  assert.equal(joined.project.clips.find(({id}) => id === 'a').length, 4 * S);
  assert.equal(joinLine(project, 'a').id, null);
  for (const at of [0, 7]) assert.equal(partLine(project, 'a', at).id, null);
  // No blank between two parts of a sentence that is written without them.
  project = joinLine(film([['a', 1, 1, '灯一盏', {}], ['b', 2, 1, '一盏', {}]]), 'b').project;
  assert.equal(project.clips[0].source.text, '灯一盏一盏');
});

test('words that light up keep their times when their line is parted, joined or changed', async () => {
  const {partLine, joinLine, replaceIn, findIn} = await lines;
  const words = [[0, 'oh'], [S, 'my'], [3 * S, 'love']], project = film([['a', 1, 4, 'oh my love', {words}]]);
  const parted = partLine(project, 'a', 6), b = parted.project.clips.find(({id}) => id === parted.id), a = parted.project.clips.find(({id}) => id === 'a');
  assert.deepEqual([a.length, a.source.words, b.start, b.from, b.source.words], [3 * S, words.slice(0, 2), 4 * S, 3 * S, words.slice(2)]);
  assert.deepEqual(joinLine(parted.project, parted.id).project.clips[0].source.words, words);
  assert.equal(findIn('Oh my. (oh)', 'oh'), 2);
  assert.equal(findIn('a.b', '.'), 1);
  const changed = replaceIn(project, new Set(['a']), 'LOVE', '$& you').clips[0].source;
  assert.deepEqual([changed.text, changed.words[2][1]], ['oh my $& you', '$& you']);
  assert.equal(replaceIn(project, new Set(), 'love', 'x').clips[0], project.clips[0]);
});
