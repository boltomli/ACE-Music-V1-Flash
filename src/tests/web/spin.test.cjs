// Spin's recipes, template lyrics and the stream of songs, with a page that answers at once.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { pathToFileURL } = require('node:url');
const os = require('node:os');

const web = path.resolve(__dirname, '../../web');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'spin-test-'));
test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
const words = path.join(folder, 'spin-words.mjs');
fs.copyFileSync(path.join(web, 'spin-words.js'), words);
fs.writeFileSync(path.join(folder, 'i18n.mjs'), 'export const t = (key) => key; export const language = "en"; export const serverText = (text) => text;');
for (const name of ['spin', 'spin-mix', 'spin-swirl']) fs.writeFileSync(path.join(folder, `${name}.mjs`), fs.readFileSync(path.join(web, `${name}.js`), 'utf8')
  .replace(/"\/([\w-]+)\.js"/g, '"./$1.mjs"'));
const load = (name) => import(pathToFileURL(path.join(folder, name)).href);

globalThis.localStorage = { saved: {}, getItem(key) { return this.saved[key] ?? null; }, setItem(key, value) { this.saved[key] = value; } };

test('every subject has enough lines to fill a song, and no line is written twice', async () => {
  const { WORDS, SUBJECTS } = await load('spin-words.mjs');
  for (const [language, bank] of Object.entries(WORDS)) {
    assert.deepEqual(Object.keys(bank), SUBJECTS);
    const lines = Object.values(bank).flat().flatMap((group) => [...group.v, ...group.c, ...group.b]);
    assert.equal(new Set(lines).size, lines.length, language);
    for (const group of Object.values(bank).flat()) assert.ok(group.v.length >= 6 && group.c.length >= 5 && group.b.length === 2);
    for (const groups of Object.values(bank)) assert.equal(groups.length, 4);
  }
});

test('a song has two verses, one chorus three times and a bridge, and the seed decides it', async () => {
  const { WORDS, SUBJECTS, dice, writeLyrics } = await load('spin-words.mjs');
  for (const language of Object.keys(WORDS)) for (const subject of SUBJECTS) for (let seed = 0; seed < 20; seed++) {
    const text = writeLyrics(language, subject, dice(seed)), parts = text.split('\n\n').map((part) => part.split('\n'));
    assert.deepEqual(parts.map(([tag]) => tag), ['[Verse 1]', '[Chorus]', '[Verse 2]', '[Chorus]', '[Bridge]', '[Final Chorus]', '[Outro]']);
    assert.deepEqual(parts[1], parts[3]);
    assert.deepEqual(parts[1].slice(1), parts[5].slice(1));
    assert.equal(new Set([...parts[0], ...parts[2]]).size, 10, 'the verses repeat no line');
    assert.equal(text, writeLyrics(language, subject, dice(seed)));
  }
  assert.notEqual(writeLyrics('en', 'sea', dice(1)), writeLyrics('en', 'sea', dice(2)));
  assert.equal(writeLyrics('en', 'sea', dice(1), 'My own line').match(/Chorus\]\nMy own line\n/g).length, 3);
});

test('two songs in a row on one subject share no line', async () => {
  const { WORDS, SUBJECTS, dice, writeLyrics } = await load('spin-words.mjs');
  const linesOf = (text) => text.split('\n').filter((line) => line && !line.startsWith('['));
  for (const language of Object.keys(WORDS)) for (const subject of SUBJECTS) {
    const before = [];
    for (let seed = 0; seed < 12; seed++) {
      const text = writeLyrics(language, subject, dice(seed), '', before), last = linesOf(before.at(-1) || '');
      assert.deepEqual(linesOf(text).filter((line) => last.includes(line)), []);
      before.push(text);
    }
  }
});

const part = (kind, name, level = 0.5, more = {}) => ({ kind, name, level, ...more });
const mixOf = async (parts, changes = {}) => { const { emptyMix } = await load('spin-mix.mjs'); return { ...emptyMix('en'), parts, ...changes }; };

test('the strongest genre leads a song, and levels are heard in the description', async () => {
  const { recipe, GENRES } = await load('spin-mix.mjs');
  const line = [part('genre', 'jazz', 0.3), part('genre', 'rock', 0.8), part('instrument', 'erhu', 0.1), part('instrument', 'Kalimba', 1)];
  for (let seed = 0; seed < 50; seed++) {
    const song = recipe(await mixOf(line), seed);
    assert.equal(song.genre, 'rock');
    assert.ok(GENRES.rock.styles.some((style) => song.caption.startsWith(style)), song.caption);
    assert.ok(/a touch of Swing jazz/.test(song.caption) && /a subtle hint of erhu/.test(song.caption) && /Kalimba front and center/.test(song.caption));
    assert.ok(song.caption.indexOf('Kalimba') < song.caption.indexOf('erhu'), 'the louder one comes first');
  }
  const past = [];
  for (let seed = 0; seed < 40; seed++) past.push(recipe(await mixOf([part('genre', 'rock'), part('genre', 'house')]), seed, past.slice(-12)));
  past.slice(1).forEach((song, i) => assert.notEqual(song.genre, past[i].genre, 'equals take turns'));
  past.slice(3).forEach((song, i) => assert.ok(!past.slice(i, i + 3).some((before) => before.subject === song.subject)));
  assert.ok(recipe(await mixOf([part('genre', 'polka')]), 1).caption.startsWith('polka, '), 'a genre in the listener\'s own words');
  assert.ok(recipe(await mixOf([]), 1).genre, 'without ingredients there is still a song');
});

test('voice, vibe, speed and words reach the song', async () => {
  const { recipe, GENRES, VIBES, vibeAt } = await load('spin-mix.mjs');
  const pop = [part('genre', 'pop')], voice = { type: 'female', words: 'zh', pitch: 3, tone: 'raspy' };
  const sung = recipe(await mixOf([...pop, part('subject', 'sea'), part('line', 'Hold on')], { voice }), 3);
  assert.ok(/female vocals, high register, raspy tone, sung in Mandarin/.test(sung.caption));
  assert.equal(sung.subject, 'sea');
  assert.ok(sung.lyrics.includes('[Chorus]\nHold on\n'));
  const played = recipe(await mixOf(pop, { voice: { ...voice, type: 'none' } }), 3);
  assert.equal(played.lyrics, '');
  assert.ok(/instrumental, no vocals/.test(played.caption) && !/register|raspy|sung in/.test(played.caption));
  for (let seed = 0; seed < 50; seed++) {
    const [slow, fast] = [recipe(await mixOf(pop, { tempo: 0 }), seed), recipe(await mixOf(pop, { tempo: 4 }), seed)], [low, high] = GENRES.pop.bpm;
    assert.ok(slow.bpm >= low && slow.bpm <= low + 3 && fast.bpm <= high && fast.bpm >= high - 3);
  }
  for (const [name, [x, y]] of Object.entries(VIBES)) assert.equal(vibeAt({ x, y }), name);
  assert.ok(/euphoric.*energetic, full arrangement/.test(recipe(await mixOf(pop, { vibe: { x: 1, y: 1 } }), 1).caption));
});

test('a library song gives its style, then its words, then its melody', async () => {
  const { recipe, useOf } = await load('spin-mix.mjs');
  assert.deepEqual([0, 0.39, 0.4, 0.74, 0.75, 1].map(useOf), ['inspired', 'inspired', 'loose', 'loose', 'cover', 'cover']);
  const source = { title: 'Old', caption: 'Slow piano ballad', lyrics: '[Verse]\nOld words', abc: 'X:1', seconds: 90 };
  const garage = await mixOf([part('genre', 'garage')]), plain = await mixOf([]);
  const inspired = recipe(garage, 1, [], { ...source, level: 0.2 }), loose = recipe(garage, 1, [], { ...source, level: 0.5 }), cover = recipe(garage, 1, [], { ...source, level: 0.9 });
  assert.ok(inspired.caption.includes('in the spirit of: Slow piano ballad') && inspired.lyrics !== source.lyrics && !inspired.score);
  assert.ok(loose.lyrics === source.lyrics && !loose.score && loose.bpm);
  assert.deepEqual([cover.lyrics, cover.score, cover.duration, cover.bpm], [source.lyrics, 'X:1', 90, null]);
  assert.ok(!cover.caption.includes('piano ballad') && /UK garage|Future garage/.test(cover.caption), 'a cover changes the style');
  assert.ok(recipe(plain, 1, [], { ...source, level: 0.9 }).caption.startsWith('Slow piano ballad'), 'unless none was chosen');
  assert.ok(!recipe(garage, 1, [], { ...source, abc: undefined, level: 0.9 }).score, 'without a score the words stay');
});

test('saved mixes are read as far as they are known, and presets are whole', async () => {
  const { readMix, emptyMix, presetMix, changes, PRESETS, GENRES, INSTRUMENTS } = await load('spin-mix.mjs');
  assert.deepEqual(readMix('nonsense', 'zh'), emptyMix('zh'));
  const read = readMix({ parts: [part('genre', 'jazz', 7), part('genre', 'Jazz'), part('potion', 'x'), part('subject', 'war'), null, part('music', 'abc'), part('music', 'abc', 0.3, { title: 'T' })],
    voice: { type: 'toString', words: 'fr', pitch: 9 }, vibe: { x: -1, y: 0.2 }, tempo: 1.5, bpm: 999, key: { root: 'H', scale: 'odd' }, rhythm: 'toString' }, 'en');
  assert.deepEqual(read, { preset: '', parts: [part('genre', 'jazz'), part('music', 'abc', 0.3, { title: 'T', list: false })], voice: { type: 'any', words: 'en', pitch: 2, tone: 'any' }, vibe: { x: 0.5, y: 0.2 }, tempo: 2, bpm: null, key: { root: '', scale: '' }, rhythm: 'any' });
  for (const name of Object.keys(PRESETS)) {
    const mix = presetMix(name, 'en');
    assert.deepEqual(readMix(JSON.parse(JSON.stringify(mix)), 'en'), mix, name);
    for (const one of mix.parts) assert.ok(one.name in (one.kind === 'genre' ? GENRES : INSTRUMENTS), one.name);
  }
  const before = await mixOf([part('genre', 'jazz'), part('genre', 'pop')]), after = await mixOf([part('genre', 'pop', 0.9), part('instrument', 'erhu')], { tempo: 3 });
  assert.deepEqual(changes(before, after).map(([verb, one]) => `${verb} ${one.name}`), ['add erhu', 'remove jazz', 'raise pop', 'change 3']);
});

test('every mix has a look', async () => {
  const { lookOf } = await load('spin-swirl.mjs');
  const { GENRES, PRESETS, presetMix } = await load('spin-mix.mjs');
  for (const mix of [...Object.keys(PRESETS).map((name) => presetMix(name, 'en')), await mixOf([]), ...await Promise.all(Object.keys(GENRES).map((name) => mixOf([part('genre', name), part('genre', 'polka', 0.4)])))]) {
    const look = lookOf(mix);
    assert.ok(look.kind && look.colours.length === 4 && look.colours.every((one) => /^#[0-9a-f]{6}$/.test(one)));
    assert.deepEqual(lookOf(mix), look);
  }
});

async function stream({ keep = true, parts = [], library = {}, film } = {}) {
  const { Spin } = await load('spin.mjs');
  localStorage.saved = { 'spin-keep': JSON.stringify(keep), 'spin-mix': JSON.stringify(await mixOf(parts)) };
  const saved = new Map(Object.entries(library)), played = [], removed = [], lists = new Set(), scored = [], scores = {};
  let active = null, playing = false, order = 0;
  const page = {
    api: async (url, data) => {
      if (url === '/api/sessions') { const song = { id: `s${++order}`, status: 'running', song: { rating: 0, title: `t${order}` }, sent: data }; saved.set(song.id, song); return { ...song }; }
      const heard = /sessions\/(\w+)\/events/.exec(url);
      if (heard) return { events: saved.get(heard[1]).events || [] };
      const [, id, action] = /sessions\/(\w+)(?:\/(\w+))?$/.exec(url);
      if (action === 'stop') saved.get(id).status = 'stopped';
      return structuredClone(saved.get(id));
    },
    ready: () => true, prepare() {}, workspace: async () => 'w', active: () => active, playing: () => playing, film: async () => film, playlist: (id) => ({ list: ['old1', 'old2'] })[id], score: async (id) => { scored.push(id); return scores[id] ?? null; },
    view: () => ({ show() {}, time() {}, changed() {}, waiting() {} }), toggle() {}, pause() { playing = false; },
    play(version) { active = version; playing = true; played.push(version.id); spin.shown(version.id); },
    listed: (id) => lists.has(id), rate() {}, remove: async (id) => { removed.push(id); saved.get(id).gone = true; return true; },
  };
  const spin = new Spin(page);
  const finish = (id) => { saved.get(id).status = 'complete'; };
  // Its first window has been rendered: from here on it can be heard.
  const sounds = (id) => { saved.get(id).events = [{ seq: 1, event: 'metadata', metadata: { bpm: 97 } }, { seq: 2, event: 'audio' }, { seq: 3, event: 'decoder' }, { seq: 4, event: 'audio' }]; };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { scored, scores, spin, page, saved, played, removed, lists, finish, sounds, settle };
}

/** Next, and the song that was begun for it is written at once. */
async function onward(spin, saved) {
  const from = spin.current.id;
  for (let n = 0; n < 12 && spin.current.id === from; n++) {
    if (!spin.due) await spin.advance();
    if (spin.next) saved.get(spin.next.id).status = 'complete';
    await spin.tick(); await new Promise((resolve) => setTimeout(resolve));
  }
}

test('songs follow one another, one at most is made ahead, and changes reach the next one', async () => {
  const { spin, saved, played, finish, sounds, settle } = await stream({ parts: [part('genre', 'pop')] });
  await spin.begin(spin.mix);
  try {
    assert.deepEqual(played, ['s1']);
    assert.deepEqual([saved.get('s1').sent.workspace, saved.get('s1').sent.streaming, saved.get('s1').sent.batch], ['w', true, 1]);
    spin.heard('playing', 5, 100);
    await spin.tick();
    assert.equal(saved.size, 1, 'nothing is begun while a song is being made');
    finish('s1');
    spin.heard('playing', 5, 200);
    await spin.tick(); await spin.tick();
    assert.equal(saved.size, 2, 'begun as soon as this one is made: one song ahead, not two');
    sounds('s2');
    await spin.tick();
    assert.deepEqual([spin.next.audible, played], [true, ['s1']]);
    spin.heard('ended', 200, 200); spin.heard('ended', 200, 0);     // the player reports once more after its reset
    await settle();
    assert.deepEqual(played, ['s1', 's2']);
    spin.back();
    assert.deepEqual(played, ['s1', 's2', 's1']);
    await spin.advance();
    assert.deepEqual(played, ['s1', 's2', 's1', 's2']);
    assert.equal(saved.size, 2, 'going back and forth makes nothing');
    spin.shown('s1');                       // opened from the library by hand
    assert.equal(spin.on, true);
    assert.equal(spin.current.id, 's1');
    await spin.advance();
    assert.equal(played.at(-1), 's2');
  } finally { spin.stop(); }
  assert.equal(saved.get('s2').status, 'stopped', 'the unfinished song is not left running');
});

test('a song that ends while the next one is being ordered is still followed', async () => {
  const { spin, played, finish } = await stream();
  await spin.begin(spin.mix);
  try {
    finish('s1'); spin.current.status = 'complete';
    spin.busy = true;
    spin.heard('playing', 99, 100); spin.heard('ended', 100, 100);
    assert.deepEqual(played, ['s1']);
    spin.busy = false;
    await spin.advance();
    finish('s2');
    await spin.tick(); await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(played, ['s1', 's2']);
  } finally { spin.stop(); }
});

test('only songs without a like and in no playlist are deleted, and only when asked', async () => {
  for (const keep of [true, false]) {
    const { spin, saved, removed, lists, finish, settle } = await stream({ keep });
    await spin.begin(spin.mix);
    try {
      for (let n = 1; n <= 6; n++) {
        finish(`s${n}`);
        if (n === 1) saved.get('s1').song.rating = 1;
        if (n === 2) lists.add('s2');
        await spin.advance(); await settle();
      }
      assert.deepEqual(removed, keep ? [] : ['s3', 's4']);
      assert.equal(spin.current.id, 's7');
    } finally { spin.stop(); }
  }
});

test('opening another song ends the stream; a failure ends it with its reason', async () => {
  const { spin, saved, played, finish } = await stream();
  await spin.begin(spin.mix);
  finish('s1');
  spin.heard('playing', 99, 100);
  await spin.tick();
  spin.shown('elsewhere');
  assert.equal(spin.on, false);
  assert.equal(saved.get('s2').status, 'stopped');
  await spin.begin(spin.mix);
  saved.get(played.at(-1)).status = 'failed';
  await spin.tick();
  assert.equal(spin.on, false);
  assert.equal(spin.fault, 'spin.failed');
});

test('a change replaces the song made ahead at once, and never the one that is on', async () => {
  const { spin, saved, played, removed, finish, settle } = await stream({ parts: [part('genre', 'pop')] });
  const change = (parts) => spin.apply({ ...spin.mix, parts });
  await spin.begin(spin.mix);
  try {
    change([part('genre', 'pop'), part('instrument', 'erhu')]);
    await settle(); await spin.tick();
    assert.equal(saved.size, 1, 'the song that is on is still being made');
    finish('s1');
    spin.heard('playing', 5, 200);
    await spin.tick();
    assert.equal(saved.size, 2, 'then the changed one is begun, though much is left to hear');
    assert.ok(saved.get('s2').sent.caption.includes('erhu'));
    change([part('genre', 'pop'), part('instrument', 'erhu'), part('genre', 'disco', 0.9)]);
    await settle(); await spin.tick(); await settle();
    assert.equal(saved.get('s2').status, 'stopped');
    assert.deepEqual(removed, ['s2'], 'nobody heard it, so it does not stay');
    assert.equal(spin.next.id, 's3');
    assert.deepEqual(played, ['s1'], 'the listener hears the same song all the while');
    assert.deepEqual(spin.news.map(([verb, one]) => `${verb} ${one.name}`), ['add erhu', 'add disco']);
    finish('s3'); await spin.tick();
    await spin.advance();
    assert.deepEqual(played, ['s1', 's3']);
    assert.deepEqual(spin.news, []);
    spin.replay(0);
    change([part('genre', 'metal')]);
    spin.heard('playing', 5, 200);
    await settle(); await spin.tick(); finish(spin.next.id); await spin.tick(); await spin.advance();
    assert.ok(/metal/i.test(saved.get(played.at(-1)).sent.caption), 'after a change, forward is the new mix and not an old song');
  } finally { spin.stop(); }
});

test('next pressed while the next song is being ordered is not lost', async () => {
  const { spin, page, saved, played, finish } = await stream({ parts: [part('genre', 'pop')] });
  await spin.begin(spin.mix);
  try {
    finish('s1');
    spin.heard('playing', 5, 200);
    spin.apply({ ...spin.mix, parts: [part('genre', 'rock')] });
    let go; const workspace = page.workspace;
    page.workspace = async (...all) => { await new Promise((resolve) => { go = resolve; }); return workspace(...all); };
    const ticking = spin.tick();
    while (!go) await new Promise((resolve) => setTimeout(resolve));
    page.workspace = workspace;
    await spin.advance(); await spin.advance();
    assert.deepEqual(played, ['s1']);
    go(); await ticking;
    for (let n = 0; n < 20 && saved.size < 2; n++) await new Promise((resolve) => setTimeout(resolve));
    finish('s2'); await new Promise((resolve) => setTimeout(resolve)); await spin.tick();
    for (let n = 0; n < 20 && played.length < 2; n++) await new Promise((resolve) => setTimeout(resolve));
    assert.deepEqual(played, ['s1', 's2']);
    assert.equal(saved.size, 2, 'and only one song is begun');
  } finally { spin.stop(); }
});

test('a song without words is called by its ingredients and its place', async () => {
  const { spin, page, saved } = await stream({ parts: [part('genre', 'pop')] }), named = [];
  spin.view.call = (mix, place) => `${mix.parts[0].name} #${place}`;
  page.rename = (id, title) => named.push([id, title]);
  try {
    await spin.begin({ ...spin.mix, voice: { ...spin.mix.voice, type: 'none' } });
    assert.deepEqual(named, [['s1', 'pop #1']]);
    assert.equal(spin.current.version.song.title, 'pop #1');
    spin.stop();
    await spin.begin({ ...spin.mix, voice: { ...spin.mix.voice, type: 'any' } });
    assert.equal(saved.size, 2);
    assert.equal(named.length, 1, 'a song with words is called by its first line');
  } finally { spin.stop(); }
});

test('several changes in a row begin one song, not one for each', async () => {
  const { spin, page, saved, finish, settle } = await stream({ parts: [part('genre', 'pop')] });
  page.quiet = 60;
  await spin.begin(spin.mix);
  try {
    finish('s1');
    spin.heard('playing', 5, 200);
    for (const name of ['rock', 'jazz', 'disco']) { spin.apply({ ...spin.mix, parts: [...spin.mix.parts, part('genre', name)] }); await settle(); await spin.tick(); }
    assert.equal(saved.size, 1);
    await new Promise((resolve) => setTimeout(resolve, 70));
    await spin.tick();
    assert.equal(saved.size, 2);
    assert.equal(spin.next.mix.parts.length, 4);
  } finally { spin.stop(); }
});

test('songs and playlists of the library are ingredients', async () => {
  const old = (id, abc) => ({ id, status: 'complete', song: { title: id }, options: { caption: `style of ${id}`, lyrics: `words of ${id}` } });
  const library = { old1: old('old1'), old2: old('old2') };
  const { spin, saved, scored, scores } = await stream({ library, parts: [part('music', 'list', 0.5, { title: 'L', list: true })] });
  scores.old1 = { abc: 'X:1', seconds: 61.234 };
  await spin.begin(spin.mix);
  try {
    saved.get('s1').status = 'complete';
    await spin.advance();
    assert.deepEqual([saved.get('s1').sent.lyrics, saved.get('s2').sent.lyrics], ['words of old1', 'words of old2'], 'a playlist goes round');
    assert.deepEqual(scored, [], 'only a cover needs a score');
    await spin.begin(await mixOf([part('music', 'old1', 0.9, { title: 'O', list: false })]));
    const { sent } = saved.get('s3');
    assert.deepEqual([sent.score, sent.duration, sent.abc, sent.lyrics], ['X:1', 61.23, true, 'words of old1']);
  } finally { spin.stop(); }
});

test('a mix is kept and forgotten, the timer ends the spin', async () => {
  const { spin, saved } = await stream({ parts: [part('genre', 'pop')] });
  spin.bookmark();
  assert.equal(JSON.parse(localStorage.saved['spin-saved']).length, 1);
  assert.equal(spin.bookmarked(), 0);
  spin.bookmark();
  assert.equal(spin.bookmarked(), -1);
  await spin.begin(spin.mix);
  spin.sleep(15);
  await spin.tick();
  assert.equal(spin.on, true);
  spin.until = Date.now() - 1;
  await spin.tick();
  assert.equal(spin.on, false);
  assert.equal(saved.get('s1').status, 'stopped');
  // The sheet may still be up when Spin ends: a time picked then is not the next Spin's.
  spin.sleep(15);
  assert.equal(spin.until, null);
});

test('a clip is saved from the song that was on, which is not deleted meanwhile', async () => {
  let done, taken = null;
  const saveClip = (song) => { taken = song.id; return new Promise((resolve) => { done = resolve; }); };
  const { spin, saved, removed, finish, settle } = await stream({ keep: false, film: { saveClip } });
  await spin.begin(spin.mix);
  try {
    assert.equal(await spin.clip(), null, 'an unfinished song has no clip');
    finish('s1');
    spin.heard('playing', 50, 100);
    await spin.tick();
    const saving = spin.clip();
    await settle();
    for (let n = 1; n <= 4; n++) { await onward(spin, saved); await settle(); }
    assert.equal(taken, 's1');
    assert.ok(!removed.includes('s1') && removed.includes('s2'));
    done(3e6);
    assert.deepEqual([(await saving).song.id, (await saving).bytes, spin.clipping], ['s1', 3e6, null]);
  } finally { spin.stop(); }
});

test('a mix goes on without a library song that was deleted, and a refusal is told once nothing is running', async () => {
  const gone = () => { throw Object.assign(new Error('Unknown song'), { status: 404 }); };
  const { spin, page, played } = await stream({ parts: [part('music', 'deleted', 0.9, { title: 'T' }), part('genre', 'pop')] });
  const answer = page.api;
  page.api = async (url, data) => url.endsWith('/deleted') ? gone() : answer(url, data);
  await spin.begin(spin.mix);
  assert.deepEqual([spin.on, played], [true, ['s1']]);
  spin.stop();
  // A view that is asked to show the end of Spin must not find it busy, or it waits forever.
  const seen = [];
  spin.view.show = () => seen.push([spin.on, spin.busy, spin.fault]);
  page.api = async () => { throw new Error('refused'); };
  await spin.begin(spin.mix);
  assert.deepEqual(seen.at(-1), [false, false, 'refused']);
});

test('a song deleted somewhere else is passed over', async () => {
  const { spin, saved, played, finish } = await stream();
  await spin.begin(spin.mix);
  try {
    for (const id of ['s1', 's2']) { finish(id); spin.heard('playing', 50, 100); await onward(spin, saved); }
    finish('s3');
    spin.back();
    assert.equal(spin.current.id, 's2');
    spin.lost('s2');
    assert.deepEqual([spin.current.id, spin.songs.map((song) => song.id)], ['s3', ['s1', 's3']]);
    spin.next = { id: 's9' };
    spin.lost('s9');
    assert.equal(spin.next, null);
    assert.deepEqual(played, ['s1', 's2', 's3', 's2', 's3']);
    assert.ok(saved.size === 3);
  } finally { spin.stop(); }
});

test('a melody that cannot be read is asked for once, and the words are kept', async () => {
  for (const answer of [async () => null, async () => { throw new Error('no melody'); }]) {
    const library = { old1: { id: 'old1', status: 'complete', options: { caption: 'c', lyrics: '[Verse]\nMy words' }, song: { title: 'T' } } };
    const { spin, page, saved, played, finish } = await stream({ parts: [part('music', 'old1', 0.9, { title: 'T' })], library });
    let asked = 0;
    page.score = () => { asked++; return answer(); };
    await spin.begin(spin.mix);
    for (let n = 1; n <= 3; n++) { finish(`s${n}`); spin.heard('playing', 50, 100); await onward(spin, saved); }
    assert.deepEqual([asked, spin.on, played.length], [1, true, 4]);
    assert.match(saved.get('s4').sent.lyrics, /My words/);
    spin.stop();
  }
});

test('an order under way: another disc replaces it, and its song is not played', async () => {
  const { spin, page, saved, played, finish } = await stream({ parts: [part('genre', 'pop')] });
  const answer = page.api;
  await spin.begin(spin.mix);
  try {
    finish('s1');
    spin.heard('playing', 5, 100);
    await spin.refresh(spin.current);
    let go;
    const wait = new Promise((resolve) => { go = resolve; });
    page.api = async (url, data) => { if (url === '/api/sessions') { page.api = answer; await wait; } return answer(url, data); };
    const moving = spin.advance();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await spin.begin(await mixOf([part('genre', 'metal')]));
    go(); await moving;
    for (let n = 0; n < 10 && played.length < 2; n++) { await spin.tick(); if (spin.next) finish(spin.next.id); await new Promise((resolve) => setTimeout(resolve, 2)); }
    assert.match(saved.get(spin.current.id).sent.caption, /metal/i);
    assert.equal(played.length, 2, 'the song of the old mix was not played');
  } finally { spin.stop(); }
});

test('going on never stops the music: the next song takes over once it can be heard', async () => {
  const { spin, saved, played, finish, sounds } = await stream({ parts: [part('genre', 'pop')] });
  await spin.begin(spin.mix);
  try {
    sounds('s1');
    spin.heard('playing', 5, 40);
    await spin.advance();
    assert.equal(saved.get('s1').status, 'stopped', 'the machine is free for the next one');
    assert.deepEqual([played, spin.due, spin.songs.length], [['s1'], true, 1], 'what there is of the first one plays on');
    await spin.advance(); await spin.tick();
    assert.equal(saved.size, 2, 'pressing again begins nothing more');
    saved.get('s2').events = [{ seq: 1, event: 'audio' }];
    await spin.tick();
    assert.deepEqual(played, ['s1'], 'a first short packet is not enough to play on');
    sounds('s2');
    await spin.tick(); await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual([played, spin.due, spin.current.bpm], [['s1', 's2'], false, 97]);
    // The page has not fetched its sound yet. A second press must not throw it away.
    await spin.advance();
    assert.deepEqual([spin.songs.length, spin.due], [2, true]);
    spin.heard('playing', 1, 30); spin.heard('paused', 1, 30);
    assert.equal(spin.due, false, 'who pauses meanwhile does not want it to begin');
  } finally { spin.stop(); }
  assert.equal(spin.due, false);
});

test('speed, key and rhythm chosen exactly go into the plan, and a cover keeps its own', async () => {
  const { recipe, readMix, usualBpm, changes, ROOTS, RHYTHMS } = await load('spin-mix.mjs');
  const pop = [part('genre', 'pop')], exact = await mixOf(pop, { bpm: 97, key: { root: 'A', scale: 'minor' }, rhythm: 'waltz' });
  const song = recipe(exact, 5);
  assert.deepEqual(song.plan, { bpm: 97, keyscale: 'A minor', timesignature: '3' });
  assert.match(song.caption, /3\/4 waltz feel, in A minor, medium tempo, 97 BPM/);
  assert.deepEqual(recipe(await mixOf(pop), 5).plan, {}, 'what is open stays open');
  for (let seed = 0; seed < 20; seed++) {
    const [root, scale] = recipe(await mixOf(pop, { key: { root: '', scale: 'minor' } }), seed).plan.keyscale.split(' ');
    assert.ok(ROOTS.includes(root) && scale === 'minor');
  }
  const source = { title: 'Old', caption: 'c', lyrics: 'w', abc: 'X:1', seconds: 9, level: 0.9 };
  assert.deepEqual([recipe(exact, 5, [], source).plan, recipe(exact, 5, [], source).bpm], [{}, null]);
  assert.deepEqual(readMix(JSON.parse(JSON.stringify(exact)), 'en'), exact);
  assert.deepEqual(changes(await mixOf(pop), exact).map(([, one]) => one.name), ['97 BPM', 'A minor', 'waltz']);
  assert.deepEqual(usualBpm(await mixOf(pop, { tempo: 4 })), { low: 84, high: 128, lead: 'pop', at: 128 });
  for (const { beats = '' } of Object.values(RHYTHMS)) assert.match(beats, /^[0-3]*$/);
});

test('tags of one\'s own are kept, renamed and deleted, and reach the description', async () => {
  const { recipe } = await load('spin-mix.mjs'), { Spin } = await load('spin.mjs');
  const { spin, page } = await stream();
  for (const name of [' tape warmth ', 'Tape Warmth', 'choir', '']) spin.tag({ kind: 'tag', name });
  assert.deepEqual(spin.tags.map((one) => one.name), ['tape warmth', 'choir']);
  spin.retag(spin.tags[0], 'vinyl');
  assert.deepEqual(new Spin(page).tags.map((one) => one.name), ['vinyl', 'choir'], 'they are there next time');
  spin.retag(spin.tags[0], 'Choir');
  assert.deepEqual(spin.tags.map((one) => one.name), ['choir'], 'no name twice');
  spin.retag(spin.tags[0]);
  assert.deepEqual(new Spin(page).tags, []);
  assert.match(recipe(await mixOf([part('tag', 'tape warmth', 0.7)]), 1).caption, /prominent tape warmth/);
});

test('songs that cost money are begun late, are never thrown away, and end after an hour', async () => {
  const { spin, page, saved, finish, settle } = await stream({ parts: [part('genre', 'pop')] });
  page.paid = () => true;
  page.scores = () => false;
  await spin.begin({ ...spin.mix, bpm: 120 });
  try {
    assert.ok(Math.abs(spin.until - Date.now() - 3600000) < 5000);
    const { sent } = saved.get('s1');
    assert.ok(!('bpm' in sent) && sent.caption.includes('120 BPM'), 'the speed is asked for in words');
    saved.get('s1').events = [{ seq: 1, event: 'audio' }];
    spin.current.version.options = { model: 'acemusic-api' };
    await spin.tick();
    assert.ok(spin.current.audible, 'it is heard while it is made');
    finish('s1');
    spin.heard('playing', 10, 200);
    await spin.tick(); await settle();
    assert.equal(saved.size, 1, 'nothing is ordered while there is plenty to hear');
    spin.apply({ ...spin.mix, tempo: 0, bpm: null });
    await spin.tick(); await settle();
    assert.equal(saved.size, 1, 'nor because of a change');
    spin.heard('playing', 150, 200);
    await spin.tick(); await settle();
    assert.equal(spin.next.id, 's2');
    spin.apply({ ...spin.mix, tempo: 4 });
    await spin.tick(); await settle();
    assert.equal(spin.next.id, 's2', 'a song that is paid for is heard');
    assert.equal(spin.waste.length, 0);
    assert.equal(saved.size, 2);
  } finally { spin.stop(); }
});

test('songs that cost money are not ordered while Spin is closed: it ends with the song that is on', async () => {
  const { spin, page, saved, finish, settle } = await stream({ parts: [part('genre', 'pop')] });
  page.paid = () => true;
  await spin.begin(spin.mix);
  finish('s1');
  await spin.tick();
  spin.view.hidden = true;
  spin.heard('playing', 190, 200);
  await spin.tick(); await settle();
  assert.equal(saved.size, 1, 'closed: nothing is ordered');
  spin.view.hidden = false;
  await spin.tick(); await settle();
  assert.equal(saved.size, 2, 'open again: it goes on');
  finish('s2');
  await spin.tick();
  spin.view.hidden = true;
  spin.heard('ended', 200, 200); await settle();
  assert.equal(spin.current.id, 's2', 'what is ordered is still heard');
  spin.heard('playing', 199, 200); spin.heard('ended', 200, 200); await settle();
  assert.deepEqual([spin.on, saved.size], [false, 2]);
});

test('the picture hears the drums: hits on the beat, and the count falls in with them', async () => {
  const { Pulse } = await load('spin-swirl.mjs');
  const pulse = new Pulse(), width = 48000 / 2048, bins = new Uint8Array(1024), hits = [];
  for (let frame = 0; frame < 60 * 20; frame++) {
    const time = frame / 60, since = (time - .2 + 5) % .5;          // 120 a minute, off the count at first
    bins.fill(60);
    for (let at = 1; at < 7; at++) bins[at] = 70 + 150 * Math.exp(-since * 14);
    pulse.feed(bins, width, 1 / 60, 120);
    if (pulse.since === 0) hits.push(pulse.beat);
  }
  assert.ok(Math.abs(hits.length - 40) <= 2, `${hits.length} hits`);
  for (const beat of hits.slice(-10)) assert.ok(Math.abs(beat - Math.round(beat)) < .1, String(beat));
  assert.ok(Math.abs(pulse.rate - 2) < .01 && pulse.energy > .3);
  const before = pulse.rate;
  pulse.feed(bins, width, 1 / 60, 60);
  assert.ok(before - pulse.rate < .05, 'another speed is approached, not jumped to');
  for (let frame = 0; frame < 600; frame++) pulse.feed(null, 1, 1 / 60, 120);
  assert.ok(pulse.energy < .01 && pulse.bass < .01, 'silence is at rest');
});

test('a song skipped before it had any sound leaves the history and the library', async () => {
  const { spin, removed, finish } = await stream();
  await spin.begin(spin.mix);
  await spin.advance();
  assert.deepEqual(spin.songs.map((song) => song.id), ['s2']);
  finish('s2');
  await spin.tick();
  assert.deepEqual(removed, ['s1']);
  spin.stop();
});

test('only the picture and the music: everything else steps aside, and nothing is lost', () => {
  const css = fs.readFileSync(path.resolve(__dirname, '../../web/style.css'), 'utf8');
  const page = fs.readFileSync(path.resolve(__dirname, '../../web/index.html'), 'utf8');
  const [, hidden] = css.match(/#spin\[data-pure=true\] :is\(([^{]*)\) \{ opacity:0; visibility:hidden \}/);
  for (const part of ['.spin-top', '.spin-table', '#spin-add', '#spin-history']) assert.ok(hidden.includes(part), part);
  // The button that brings them back must come with the playing controls.
  assert.ok(page.indexOf('id="spin-pure"') > page.indexOf('class="spin-buttons"'));
  assert.ok(!hidden.includes('spin-buttons'));
});
