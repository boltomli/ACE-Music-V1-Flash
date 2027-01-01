// What the editor knows about stems: notes, lyrics, models, progress and sound files, without a browser or a sound device.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');

const web = path.resolve(__dirname, '../../web');
globalThis.ABCJS = require(path.join(web, 'vendor/abcjs-basic-min.js'));

async function load() {
  const source = fs.readFileSync(path.join(web, 'studio.js'), 'utf8')
    .replace('from "/score.js"', `from ${JSON.stringify(pathToFileURL(path.join(web, 'score.js')).href)}`)
    .replace('import {t} from "/i18n.js";', 'const t = (key) => key;');
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('a mix is written as a 16-bit stereo WAV that clips instead of wrapping', async () => {
  const { encodeWav } = await load();
  const bytes = encodeWav([Float32Array.from([0, 1, -1, 2]), Float32Array.from([0.5, 0, 0, -2])], 48000);
  const view = new DataView(bytes.buffer);
  assert.equal(Buffer.from(bytes.slice(0, 4)).toString(), 'RIFF');
  assert.equal(view.getUint32(24, true), 48000);
  assert.equal(view.getUint16(22, true), 2);
  assert.equal(view.getUint32(40, true), 16);
  const samples = [...Array(8)].map((_, i) => view.getInt16(44 + 2 * i, true));
  assert.deepEqual(samples, [0, 16383, 32767, 0, -32768, 0, 32767, -32768]);
});

test('the piano roll reads note times in seconds from a transcribed score', async () => {
  const { rollNotes } = await load();
  const notes = rollNotes('X:1\nM:4/4\nL:1/4\nQ:1/4=120\nK:C\nC D E2|\n');
  assert.deepEqual(notes.map((n) => n.pitch), [60, 62, 64]);
  assert.deepEqual(notes.map((n) => n.time), [0, 0.5, 1]);
  assert.deepEqual(notes.map((n) => n.length), [0.5, 0.5, 1]);
  assert.deepEqual(rollNotes(''), []);
});

test('section markers become spans that end at the next marker', async () => {
  const { sectionSpans } = await load();
  assert.deepEqual(sectionSpans([{ start: 20, label: 'B' }, { start: 0, label: 'A' }, { start: 99, label: 'Z' }], 40),
    [{ label: 'A', start: 0, end: 20 }, { label: 'B', start: 20, end: 40 }]);
});

test('download names keep the title and drop characters file systems refuse', async () => {
  const { fileName } = await load();
  assert.equal(fileName('Rain: "live"/2', 'vocals', 'flac'), 'Rain live 2 - vocals.flac');
  assert.equal(fileName('', 'drums+bass', 'wav'), 'acemusic - drums+bass.wav');
});

test('the Studio page ships its controls and every string in all languages', () => {
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  const scripts = ['studio.js', 'project-studio.js', 'project-mixer.js'].map((name) => fs.readFileSync(path.join(web, name), 'utf8')).join('\n');
  // Every part the script reaches for is on the page.
  for (const [, id] of scripts.matchAll(/\$\("([\w-]+)"\)/g)) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /id="song-studio"/);
  const used = new Set([...scripts.matchAll(/t\("((?:studio|project)\.[\w.]+)"/g)]
    .map((m) => m[1]).concat([...html.matchAll(/(?:data-i18n="|:)((?:studio|project)\.[\w.]+)/g)].map((m) => m[1])));
  const catalogs = fs.readFileSync(path.join(web, 'i18n.js'), 'utf8') + fs.readFileSync(path.join(web, 'translations.js'), 'utf8');
  for (const key of used) {
    assert.equal(catalogs.split(`"${key}":`).length - 1, 13, key);
  }
});

test('chord symbols do not become piano roll notes', async () => {
  const { rollNotes } = await load();
  const notes = rollNotes('X:1\nM:4/4\nL:1/4\nQ:1/4=120\nK:C\n"C"C "G"D "Am"E2|\n');
  assert.deepEqual(notes.map((n) => n.pitch), [60, 62, 64]);
});

test('timed notes win over the score and export as a MIDI file in seconds', async () => {
  const { stemNotes, writeMidi } = await load();
  const notes = stemNotes({ abc: 'X:1\nK:C\nC|\n', notes: [[1, 1.5, 60], [0.25, 0.5, 67]] });
  assert.deepEqual(notes, [{ time: 1, length: 0.5, pitch: 60 }, { time: 0.25, length: 0.25, pitch: 67 }]);
  const midi = writeMidi(notes);
  const parsed = Buffer.from(midi);
  assert.equal(parsed.subarray(0, 4).toString(), 'MThd');
  assert.equal(parsed.readUInt16BE(12), 480);
  assert.equal(parsed.subarray(14, 18).toString(), 'MTrk');
  assert.equal(parsed.readUInt32BE(18), midi.length - 22);
  // After the tempo: G4 on at 240 ticks, off at 480, then C4 on at 960 and off at 1440.
  const body = [...parsed.subarray(29, 29 + 16)];
  assert.deepEqual(body, [0x81, 0x70, 0x90, 67, 96, 0x81, 0x70, 0x80, 67, 0, 0x83, 0x60, 0x90, 60, 96, 0x83]);
});

test('each kind of track starts with its own transcriber, among those installed', async () => {
  const { defaultTranscriber } = await load();
  const all = [
    { id: 'rosvot', family: 'rosvot', available: true },
    { id: 'muscriptor', family: 'muscriptor', available: true },
    { id: 'dettato', family: 'dettato', available: true },
    { id: 'sheetsage2', family: 'sheetsage2', available: true },
  ];
  assert.equal(defaultTranscriber('vocals', all), 'rosvot');
  assert.equal(defaultTranscriber('vocals-sung', all), 'rosvot');
  assert.equal(defaultTranscriber('drums', all), 'dettato');
  assert.equal(defaultTranscriber('piano', all), 'muscriptor');
  assert.equal(defaultTranscriber('mix', all), 'sheetsage2');
  // A model without a build to run it is skipped; nothing installed leaves no choice.
  assert.equal(defaultTranscriber('vocals', [{ ...all[0], available: false }, all[2]]), 'dettato');
  assert.equal(defaultTranscriber('vocals', []), '');
});

test('every part of an audio.cpp transcription lands on the piano roll', async () => {
  const { partNotes } = await load();
  const notes = partNotes({ parts: [
    { name: 'Singing', notes: [[0.5, 1.0, 60, 90]] },
    { name: 'Drums', drums: true, notes: [[0, 0.1, 36, 120], [1, 1.1, 38, 100]] },
  ] });
  assert.deepEqual(notes, [
    { time: 0.5, length: 0.5, pitch: 60, velocity: 90, part: 0 },
    { time: 0, length: 0.1, pitch: 36, velocity: 120, part: 1 },
    { time: 1, length: 0.10000000000000009, pitch: 38, velocity: 100, part: 1 },
  ]);
  assert.deepEqual(partNotes(null), []);
});

test('vocal tracks get lyrics: their lines become the words to sing and follow the playhead', async () => {
  const { isVocal, lyricsText, currentLine } = await load();
  assert.ok(isVocal({ name: 'vocals' }) && isVocal({ name: 'lead_vocal' }));
  assert.ok(isVocal({ name: 'vocals-sung', derived: { from: 'vocals' } }));
  assert.ok(!isVocal({ name: 'drums' }) && !isVocal({ name: 'instrumental' }));
  const lines = [{ start: 1, end: 2, text: ' Hello ' }, { start: 3, end: 4, text: '' }, { start: 5, end: 6, text: '这是歌' }];
  assert.equal(lyricsText(lines), 'Hello\n这是歌');
  assert.equal(lyricsText(null), '');
  assert.equal(currentLine(lines, 0.5), -1);
  assert.equal(currentLine(lines, 1.5), 0);
  assert.equal(currentLine(lines, 4.5), 1, 'between lines the last one begun stays');
  assert.equal(currentLine(lines, 60), 2);
});

test('progress shows chunks done, and a time left only once some work is timed', async () => {
  const { progressView, clock } = await load();
  assert.equal(progressView(null), null);
  const first = progressView({ steps: ['separate'], step: 'separate', step_index: 0, done: 1, total: 24, fraction: 0.0417, started: 100, updated: 110 });
  assert.equal(first.percent, 4);
  assert.equal(first.chunks, '1/24');
  assert.equal(first.left, null, 'one chunk is not enough to estimate');
  const later = progressView({ steps: ['separate'], step: 'separate', step_index: 0, done: 6, total: 24, fraction: 0.25, started: 100, updated: 160 });
  assert.equal(later.left, 180);
  const unknown = progressView({ steps: ['transcribe', 'filter'], step: 'transcribe', step_index: 0, done: null, total: null, fraction: null, started: 0, updated: 12 });
  assert.equal(unknown.percent, null);
  assert.equal(unknown.left, null);
  assert.equal(unknown.elapsed, 12);
  assert.equal(unknown.count, 2);
  assert.equal(clock(65.4), '1:05');
  assert.equal(clock(0), '0:00');
});

test('a missing engine or model is named, with an install action, in all thirteen languages', async () => {
  const { readiness, readinessKey, modelLabel } = await load();
  const runs = { family: 'htdemucs', available: true, reason: null };
  const noEngine = { family: 'htdemucs', available: false, reason: 'engine' };
  const otherBuild = { family: 'deformer', available: false, reason: 'build' };
  // Engine missing: every installed model names the engine, never a model choice.
  assert.equal(readiness({ htdemucs: noEngine, 'bs-roformer': noEngine }, false), 'engine');
  assert.equal(readiness({ htdemucs: noEngine }, undefined), 'engine', 'an older service still reads as engine missing');
  // An engine that lacks this family: install the engine again.
  assert.equal(readiness({ deformer: otherBuild }, true), 'build');
  // Model missing: nothing of this kind is installed, engine or not.
  assert.equal(readiness({}, true), 'download');
  assert.equal(readiness(undefined, false), 'download');
  // One runnable model is enough.
  assert.equal(readiness({ htdemucs: runs, deformer: otherBuild }, true), null);
  assert.equal(modelLabel('htdemucs', runs), 'htdemucs');
  assert.equal(modelLabel('htdemucs', noEngine), 'htdemucs · studio.no_engine');
  assert.equal(modelLabel('deformer', otherBuild), 'deformer · studio.wrong_build');

  const keys = new Set(['studio.install_engine', 'studio.get_models',
    'studio.engine_hint', 'studio.no_engine', 'studio.wrong_build']);
  for (const kind of ['sep', 'midi', 'svc', 'svs', 'asr']) {
    for (const reason of ['engine', 'build', 'download']) keys.add(readinessKey(reason, kind));
  }
  assert.equal(readinessKey('download', 'sep'), 'studio.no_models');
  assert.equal(readinessKey('download', 'asr'), 'studio.no_asr');
  assert.equal(readinessKey('engine', 'svc'), 'studio.need_engine');
  const catalogs = fs.readFileSync(path.join(web, 'i18n.js'), 'utf8') + fs.readFileSync(path.join(web, 'translations.js'), 'utf8');
  for (const key of keys) {
    const values = [...catalogs.matchAll(new RegExp(`"${key.replace('.', '\\.')}": ("(?:[^"\\\\]|\\\\.)*")`, 'g'))].map((m) => JSON.parse(m[1]));
    assert.equal(values.length, 13, key);
    // zh and en are in i18n.js, in that order; the other nine are translations of the English.
    const english = values[1];
    assert.ok(values.filter((value) => value === english).length === 1, `${key} is translated in every language`);
  }
});

test('the Studio opens with HTDemucs or BS-RoFormer and marks DeFormer slow with an estimate', async () => {
  const { defaultSeparator, modelLabel } = await load();
  const on = (family, extra = {}) => ({ family, available: true, reason: null, ...extra });
  const deformer = on('deformer', { slow: true, pace: 7.3 });
  // Alphabetical order would put DeFormer or DBS first; the default is chosen, not listed first.
  assert.equal(defaultSeparator({ dbs: on('dbs'), deformer, htdemucs: on('htdemucs'), 'bs-roformer': on('bs_roformer') }), 'htdemucs');
  assert.equal(defaultSeparator({ deformer, 'bs-roformer': on('bs_roformer') }), 'bs-roformer');
  assert.equal(defaultSeparator({ deformer, 'my-demucs': on('htdemucs') }), 'my-demucs');
  assert.equal(defaultSeparator({ deformer, dbs: on('dbs') }), 'dbs', 'a slow model is the last choice');
  assert.equal(defaultSeparator({ deformer }), 'deformer');
  assert.equal(defaultSeparator({ htdemucs: { family: 'htdemucs', available: false, reason: 'engine' } }), '');
  // The label says slow, and how long for this song where the pace was measured.
  assert.equal(modelLabel('htdemucs', on('htdemucs'), 147), 'htdemucs');
  assert.equal(modelLabel('deformer', deformer, 147), 'deformer · studio.slow_about');
  assert.equal(modelLabel('deformer', deformer, 0), 'deformer · studio.slow', 'before the song has loaded');
  assert.equal(modelLabel('deformer', on('deformer', { slow: true, pace: null }), 147), 'deformer · studio.slow');
  for (const key of ['studio.slow', 'studio.slow_about', 'studio.voice_reference_lyrics_hint']) {
    const found = (fs.readFileSync(path.join(web, 'i18n.js'), 'utf8') + fs.readFileSync(path.join(web, 'translations.js'), 'utf8'))
      .split(`"${key}":`).length - 1;
    assert.equal(found, 13, `${key} in all thirteen languages`);
  }
});

test('an old cancelled separation does not cover the message of a task that ended after it', async () => {
  const { endedSeparation } = await load();
  const cancelled = { status: 'cancelled', model: 'deformer', finished: 100 };
  // Just cancelled, with earlier stems kept: say so.
  assert.equal(endedSeparation({ status: 'complete', last_attempt: cancelled }), 'cancelled');
  assert.equal(endedSeparation({ status: 'complete', last_attempt: cancelled, job: { status: 'complete', finished: 90 } }), 'cancelled');
  // A MIDI, lyrics or voice task ended since: its own message stands.
  assert.equal(endedSeparation({ status: 'complete', last_attempt: cancelled, job: { status: 'complete', finished: 130 } }), null);
  // No earlier stems: the separation record itself failed.
  assert.equal(endedSeparation({ status: 'failed', finished: 100, error: 'x' }), 'failed');
  assert.equal(endedSeparation({ status: 'complete' }), null);
  assert.equal(endedSeparation({ status: 'none' }), null);
});

test('time left never grows while the page waits, and is not guessed from phases or a stalled count', async () => {
  const { progressView } = await load();
  // Singing synthesis as recorded in the app: step 2 reads the reference voice with ROSVOT,
  // whose 0/4 are phases, for 34 s. The estimate used to climb from 0:18 to 2:32.
  const singing = (updated) => progressView({
    steps: ['notes', 'reference_notes', 'sing'], step: 'reference_notes', step_index: 1, stage: 'transcribe',
    done: 0, total: 4, unit: 'phase', fraction: 0.2, started: 0, step_started: 3.9, advanced: 4.8, updated,
  });
  for (const at of [6, 12, 20, 37]) {
    assert.equal(singing(at).left, null, `no estimate from phases at ${at} s`);
    assert.equal(singing(at).elapsed, at);
  }
  // A chunk count gives an estimate taken at the last count, which only runs down.
  const deformer = (updated, done, advanced) => progressView({
    steps: ['separate'], step: 'separate', step_index: 0, done, total: 14, unit: 'chunk',
    fraction: done / 14, started: 0, step_started: 0, advanced, updated,
  });
  const lefts = [32, 36, 40, 46].map((at) => deformer(at, 2, 31.4).left);
  for (let i = 1; i < lefts.length; i++) assert.ok(lefts[i] < lefts[i - 1], `runs down: ${lefts}`);
  assert.ok(Math.abs(lefts[0] - (31.4 * 6 - 0.6)) < 0.01);
  // A DeFormer window takes 15.7 s: 25 s without a count is still moving, 40 s is stalled.
  assert.notEqual(deformer(56.4, 2, 31.4).left, null);
  assert.equal(deformer(72, 2, 31.4).left, null, 'a stalled count shows elapsed only');
  // MuScriptor large windows (9.5 s) and Seed-VC frames (a count every 7 s) keep an estimate.
  const windows = progressView({ steps: ['transcribe'], step: 'transcribe', step_index: 0, done: 2, total: 6, unit: 'chunk', fraction: 0.333, started: 0, step_started: 0, advanced: 18.7, updated: 27 });
  assert.notEqual(windows.left, null);
  const frames = progressView({ steps: ['convert'], step: 'convert', step_index: 0, done: 822, total: 2093, piece: 1, pieces: 2, unit: 'chunk', fraction: 0.196, started: 0, step_started: 0, advanced: 24.6, updated: 31 });
  assert.notEqual(frames.left, null);
  // A later step that has counted nothing yet (as when the reference voice starts): elapsed only.
  const waiting = (updated) => progressView({ steps: ['a', 'b'], step: 'b', step_index: 1, done: null, total: null, unit: null, fraction: 0.5, started: 0, step_started: 20, advanced: 20, updated });
  assert.equal(waiting(20.5).left, null);
  assert.equal(waiting(40).left, null);
  // A count that stalls for 10 s at a step's first chunk (no time per chunk yet): elapsed only.
  const first = (updated) => progressView({ steps: ['a', 'b'], step: 'b', step_index: 1, done: 0, total: 3, unit: 'chunk', fraction: 0.4, started: 0, step_started: 44, advanced: 45, updated });
  assert.notEqual(first(47).left, null);
  assert.equal(first(60).left, null);
  // A service from before `advanced` and `unit` behaves as before.
  assert.ok(Math.abs(progressView({ steps: ['separate'], step: 'separate', step_index: 0, done: 6, total: 24, fraction: 0.25, started: 100, updated: 160 }).left - 180) < 0.01);
});

test('no part of the editor keeps a value under the name of one of its methods', () => {
  for (const name of fs.readdirSync(web).filter((file) => /^(project|studio)[\w-]*\.js$/.test(file))) {
    for (const body of fs.readFileSync(path.join(web, name), 'utf8').split(/^(?:export )?class /m).slice(1)) {
      const own = body.split(/^}/m)[0], methods = new Set([...own.matchAll(/^ {2}(?:async )?(\w+)\([^\n]*\{/gm)].map((found) => found[1]));
      for (const [, field] of own.matchAll(/\bthis\.(\w+)\s*=(?!=|\s*this\.\1\.bind)/g)) assert.ok(!methods.has(field), `${name}: ${field}`);
    }
  }
});

test('the window for a new voice is not inside the notes, which are hidden until somebody opens them', () => {
  const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8');
  assert.ok(html.indexOf('<dialog id="studio-voice"') < html.indexOf('<div id="studio"'));
  const notes = html.slice(html.indexOf('<div id="studio"'));
  assert.ok(!notes.slice(0, notes.indexOf('<script') > 0 ? notes.indexOf('<script') : undefined).includes('studio-voice'));
});
