// The small window of the desktop client: what the music page tells it, and what it shows and asks.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const web = path.resolve(__dirname, '../../web');
const { parse } = require('./markup.cjs');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8');
const script = (text) => 'data:text/javascript,' + encodeURIComponent(text);
const pets = import(script(read('pets.js')));
const source = import(script(read('desktop-mini.js').replace('"/pets.js"', JSON.stringify(script(read('pets.js'))))));

const song = { song: 's1', title: 'Night Train', cover: '/c.png', playing: true, state: 'Playing', beat: 0.5, position: 30, length: 120,
  status: 'complete', part: null, ready: true, previous: false, next: true };

test('the music page speaks only while the small window is there, and only of what changed', async () => {
  const { startMini } = await source;
  const channel = { sent: [], postMessage(text) { this.sent.push(JSON.parse(text)); } }, asked = [], done = [], events = new EventTarget();
  let state = { title: 'A' };
  const mini = startMini({ channel, events, ask: (address) => asked.push(address), read: () => state,
    act: { toggle: () => done.push('toggle'), seek: (to) => done.push(to) } });
  mini.send();
  assert.deepEqual(channel.sent, []);
  channel.onmessage({ data: { do: 'hello' } });
  mini.send(); mini.send();
  assert.deepEqual(channel.sent, [{ title: 'A' }]);
  state = { title: 'B' }; mini.send();
  assert.equal(channel.sent.length, 2);
  for (const data of [{ do: 'toggle' }, { do: 'seek', to: 12 }, { do: 'constructor' }, { do: 'unknown' }]) channel.onmessage({ data });
  assert.deepEqual(done, ['toggle', 12]);
  channel.onmessage({ data: { do: 'bye' } });
  state = { title: 'C' }; mini.send();
  assert.equal(channel.sent.length, 2);
  // A window opened again hears everything, also what has not changed.
  channel.onmessage({ data: { do: 'hello' } });
  assert.deepEqual(channel.sent.at(-1), { title: 'C' });
  events.dispatchEvent(Object.assign(new Event('desktop-mini'), { detail: 'pet' }));
  assert.deepEqual(asked, ['/__desktop/mini?look=pet']);
});

test('the beat is taken from the low notes alone', async () => {
  const { beat } = await source, width = 48000 / 2048;
  const bins = (from, to) => Uint8Array.from({ length: 1024 }, (_, i) => i * width >= from && i * width < to ? 255 : 0);
  assert.equal(beat(null), 0);
  assert.equal(beat({ bins: bins(0, 24000), width }), 1);
  assert.equal(beat({ bins: bins(400, 24000), width }), 0);
});

/** mini.js running against its own markup, in a window of the given width. */
async function small(width, storage = {}) {
  const known = await pets;
  const document = parse(read('mini.html')), heard = {}, asked = [], told = [], styles = {};
  const all = document.querySelectorAll('*');
  for (const node of all) {
    node.style = { setProperty: (name, value) => { styles[name] = value; } };
    node.on = {};
    node.addEventListener = (name, run) => { node.on[name] = run; };
    const { toggle } = node.classList;
    const has = (name) => node.className.split(' ').includes(name);
    node.classList = { toggle: (name, on) => toggle(name, on), add: (name) => toggle(name, true), remove: (name) => toggle(name, false), contains: has };
  }
  const body = document.querySelector('body'), root = document.querySelector('html');
  let clock = 1e6, tick;
  const soon = [];
  class Clock extends Date { static now() { return clock; } }
  const ctx = vm.createContext({
    document: { body, documentElement: root, getElementById: (id) => all.find((node) => node.id === id), querySelector: (q) => document.querySelector(q), querySelectorAll: (q) => document.querySelectorAll(q) },
    location: { assign: (address) => asked.push(address) }, localStorage: { getItem: (key) => storage[key] ?? null, setItem(key, value) { storage[key] = value; } }, matchMedia: () => ({ matches: false }),
    BroadcastChannel: class { constructor() { ctx.channel = this; } postMessage(message) { told.push({ ...message }); } },
    addEventListener: (name, run) => { heard[name] = run; }, setInterval: (run) => { tick = run; }, Date: Clock, innerWidth: width, innerHeight: { 300: 520, 364: 136 }[width] || 196,
    ...known, readTimes: () => known.readTimes(ctx.localStorage), saveTimes: (times) => known.saveTimes(times, ctx.localStorage),
    setTimeout: (run, ms) => { soon.push([clock + ms, run]); return soon.length - 1; }, clearTimeout: (n) => { if (soon[n]) soon[n][0] = Infinity; },
    t: (key, values = {}) => [key, ...Object.values(values)].join(' '), applyStatic() {}, clock: (seconds) => String(Math.floor(seconds)), CHANNEL: 'acemusic-mini', console,
  });
  ctx.window = ctx;
  vm.runInContext(read('mini.js').replace(/^import .*$/gm, ''), ctx);
  return { ctx, body, document, asked, told, styles, heard, say: (state) => ctx.channel.onmessage({ data: JSON.stringify(state) }),
    at: (id) => all.find((node) => node.id === id), later(ms) { clock += ms; for (const wait of soon) if (wait[0] <= clock) { wait[0] = Infinity; wait[1](); } tick(); } };
}

test('the page loads the language names before the words that use them', () => {
  const text = read('mini.html');
  assert.ok(text.indexOf('src="/locale.js"') > 0 && text.indexOf('src="/locale.js"') < text.indexOf('src="/mini.js"'));
});

test('the width of the window decides between the pet and the player', async () => {
  assert.equal((await small(176)).body.dataset.look, 'pet');
  assert.equal((await small(364)).body.dataset.look, 'player');
  assert.deepEqual((await small(176)).told, [{ do: 'hello' }]);
});

test('the player shows the play bar and asks the music page', async () => {
  const { say, at, document, told, asked, styles } = (await small(364));
  say(song);
  assert.equal(at('title').textContent, 'Night Train');
  assert.equal(at('now').textContent, '30');
  assert.equal(at('length').textContent, '120');
  assert.equal(styles['--played'], '25%');
  const button = (name) => document.querySelectorAll(`[data-do=${name}]`);
  assert.deepEqual([button('previous')[0].disabled, button('toggle')[0].disabled, button('next')[0].disabled], [true, false, false]);
  button('next')[1].onclick();
  assert.deepEqual(told.at(-1), { do: 'next' });
  // While the handle is held, the song does not pull it away.
  at('seek').value = 60; at('seek').oninput({ target: { value: '60' } });
  assert.deepEqual(told.at(-1), { do: 'seek', to: 60 });
  say({ ...song, position: 31 });
  assert.equal(at('seek').value, '60');
  at('seek').onchange();
  say({ ...song, position: 61 });
  assert.equal(at('seek').value, '61');
  for (const node of document.querySelectorAll('[data-ask]')) node.onclick();
  assert.deepEqual([...new Set(asked)].sort(), ['/__desktop/main', '/__desktop/mini?look=pet', '/__desktop/mini?look=player']);
});

test('the line that is sung is under the title and said by the pet, after its own words', async () => {
  const player = await small(364);
  player.say({ ...song, line: 'The rain is over' });
  assert.equal(player.at('state').textContent, 'The rain is over');
  player.say({ ...song, line: '' });
  assert.equal(player.at('state').textContent, 'Playing');

  const { say, at, later } = await small(176);
  say(song);
  assert.equal(at('bubble').hidden, true);
  say({ ...song, line: 'The rain is over' });
  assert.deepEqual([at('bubble').hidden, at('bubble').textContent], [false, 'The rain is over']);
  // A song that is ready is told first.
  say({ ...song, playing: false, status: 'running' });
  say({ ...song, line: 'The rain is over' });
  assert.equal(at('bubble').textContent, 'mini.ready Night Train');
  later(6000);
  assert.equal(at('bubble').textContent, 'The rain is over');
  say({ ...song, line: '' });
  assert.equal(at('bubble').hidden, true);
});

test('the pet plays, works, cheers and falls asleep', async () => {
  const { say, body, at, later, ctx } = (await small(176));
  assert.equal(body.dataset.mood, 'idle');
  say(song);
  assert.equal(body.dataset.mood, 'play');
  say({ ...song, playing: false, status: 'running', part: 0.426 });
  assert.equal(body.dataset.mood, 'work');
  assert.equal(at('bubble').textContent, 'status.running 42%');
  say({ ...song, playing: false, status: 'complete' });
  assert.equal(body.dataset.mood, 'cheer');
  assert.equal(at('bubble').textContent, 'mini.ready Night Train');
  later(6000);
  assert.equal(body.dataset.mood, 'idle');
  assert.equal(at('bubble').hidden, true);
  later(4 * 60 * 1000);
  assert.equal(body.dataset.mood, 'sleep');
  ctx.pointer(80, 80); later(10);
  assert.equal(body.dataset.mood, 'idle');
  assert.ok(body.classList.contains('over'));
  ctx.pointer(900, 80);
  assert.ok(!body.classList.contains('over'));
  // Another song that is ready was not being made here.
  say({ ...song, song: 's2', playing: false, status: 'running' });
  say({ ...song, song: 's3', playing: false, status: 'complete' });
  assert.equal(body.dataset.mood, 'idle');
});

test('a press that moves drags the window, one that does not is a click', async () => {
  const { heard, asked, at, body } = (await small(176)), on = at('figure'), press = (x, y, target = on, button = 0) => heard.pointerdown({ button, target, screenX: x, screenY: y });
  press(10, 10); heard.pointermove({ buttons: 1, screenX: 12, screenY: 11 });
  assert.deepEqual(asked, []);
  heard.pointermove({ buttons: 1, screenX: 17, screenY: 11 }); heard.pointermove({ buttons: 1, screenX: 30, screenY: 11 });
  assert.deepEqual(asked, ['/__desktop/mini/drag']);
  on.on.click();
  assert.ok(!body.classList.contains('poked'));
  press(10, 10); on.on.click();
  assert.ok(body.classList.contains('poked'));
  heard.pointermove({ buttons: 0, screenX: 300, screenY: 11 });
  press(10, 10, body.querySelector('button')); heard.pointermove({ buttons: 1, screenX: 300, screenY: 11 });
  press(10, 10, on, 2); heard.pointermove({ buttons: 2, screenX: 300, screenY: 11 });
  assert.equal(asked.length, 1);
  heard.dblclick({ target: on });
  assert.equal(asked.at(-1), '/__desktop/main');
  let stopped = false;
  heard.contextmenu({ preventDefault() { stopped = true; } });
  assert.ok(stopped && asked.at(-1) === '/__desktop/mini/menu');
});

test('less motion, chosen in the settings, holds for the small window too', async () => {
  assert.ok((await small(176, { 'reduce-motion': 'true' })).body.classList.contains('still'));
  assert.ok(!(await small(176)).body.classList.contains('still'));
});

test('there are 24 pets, each drawn whole, with music that has a name', async () => {
  const { PET_IDS, LOOKS, drawPet, petLabel, petName, LEVELS, levelOf, petImage } = await pets;
  const looks = Array.from({ length: 9 }, (_, i) => ({ look: Object.fromEntries(Object.entries(LOOKS).map(([kind, all]) => [kind, Object.keys(all)[i % Object.keys(all).length]])) }));
  assert.equal(PET_IDS.length, 24);
  assert.equal(new Set(PET_IDS.map(petName)).size, 24);
  const words = read('i18n.js');
  for (const id of PET_IDS) {
   for (const more of [{}, { shiny: true, egg: true }, ...looks]) {
    const picture = drawPet(id, { level: 4, prefix: 'x', ...more }), open = [];
    assert.doesNotMatch(picture, /undefined|NaN|\[object/, id);
    for (const [, end, name, , closed] of picture.matchAll(/<(\/?)([a-zA-Z]+)((?:\s+[\w:-]+="[^"<>]*")*)\s*(\/?)>/g)) {
      if (end) assert.equal(open.pop(), name, id); else if (!closed) open.push(name);
    }
    assert.deepEqual(open, [], id);
    // As a picture of its own it is XML: every attribute has a value.
    assert.doesNotMatch(picture.replace(/"[^"]*"/g, '""'), /<\w+(?:\s+[\w:-]+="")*\s+[\w:-]+(?=[\s/>])/, id);
    const ids = [...picture.matchAll(/ id="([^"]+)"/g)].map(([, name]) => name);
    assert.ok(ids.every((name) => name.startsWith('x-' + id)), id);
    for (const [, name] of picture.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(name), `${id} uses ${name}`);
    for (const part of ['class="eyes open"', 'class="eyes happy', 'class="eyes shut', 'class="hat"', 'class="work ring"']) assert.ok(picture.includes(part), `${id} has no ${part}`);
    if (!more.look) continue;
    assert.equal(picture.includes('coat"'), more.look.pattern !== 'none', id);
    if (more.look.wear !== 'none') assert.ok(picture.length > drawPet(id, { level: 4, prefix: 'x', look: { ...more.look, wear: 'none' } }).length + 80, `${id} ${more.look.wear}`);
   }
    if (id === PET_IDS[0]) continue;
    // Styles of Spin are named in Chinese and English; the other languages show the English word.
    assert.ok(words.split(`"${petLabel(id)}":`).length - 1 >= 2, petLabel(id));
  }
  assert.deepEqual([0, 1, ...LEVELS.slice(1)].map(levelOf), [1, 1, 2, 3, 4]);
  assert.equal(levelOf(undefined), 1);
  const image = decodeURIComponent(petImage('cat', '.a{}', { mood: 'play' }));
  assert.match(image, /^data:image\/svg\+xml[^<]*<svg [^>]+><style>\.a\{\}<\/style><g data-mood="play" class="">.*<\/g><\/svg>$/s);
});

test('a description calls the pet of the music it names first', async () => {
  const { petFor } = await pets;
  for (const [text, id] of [['Lo-fi hip hop, mellow piano', 'cat'], ['Epic orchestral film music', 'whale'], ['温暖的民谣，木吉他', 'uke'], ['国风，古筝与二胡', 'panda'], ['Heavy METAL', 'bat'],
    ['Swing jazz with a hint of rock', 'owl'], ['r&b', 'mic'], ['K-pop', 'bunny'], ['something else', 'disc'], ['', 'disc'], [undefined, 'disc']]) assert.equal(petFor(text), id, text);
});

test('the pet of the music page is on the desktop and grows with the time it is there', async () => {
  const storage = { pets: JSON.stringify({ cat: 30 * 60 - 3, owl: 9 }) }, { say, at, body, later, heard } = await small(176, storage);
  assert.equal(at('figure').innerHTML, undefined);
  say({ ...song, pet: { id: 'cat', shiny: false } });
  assert.match(at('figure').innerHTML, /pet-cat-/);
  assert.doesNotMatch(at('figure').innerHTML, /class="hat"/);
  assert.ok(body.classList.contains('arrived'));
  later(1000); later(1000);
  assert.ok(!body.classList.contains('arrived'));
  later(1000);
  assert.equal(at('bubble').textContent, 'pet.grown Mochi 2');
  assert.equal(body.dataset.mood, 'cheer');
  assert.match(at('figure').innerHTML, /class="hat"/);
  // A long gap is no time spent; neither is silence. A song made is worth more.
  later(3600e3); say({ ...song, pet: { id: 'owl', shiny: false }, playing: false }); later(1000); heard.pagehide();
  assert.deepEqual(JSON.parse(storage.pets), { cat: 30 * 60 + 5, owl: 9 });
  say({ ...song, pet: { id: 'owl', shiny: false }, playing: false, status: 'running' }); say({ ...song, pet: { id: 'owl', shiny: false }, playing: false }); heard.pagehide();
  assert.equal(JSON.parse(storage.pets).owl, 309);
  later(1000); storage.pets = JSON.stringify({ disc: 1 });
  say({ ...song, pet: { id: 'unknown', shiny: false } });
  assert.ok(at('figure').innerHTML.includes('data-dance="bob"'));
});

test('it likes to be stroked, dangles when it is carried and gets dizzy when it is shaken', async () => {
  const { ctx, body, heard, at, later } = await small(176), is = (name) => body.classList.contains(name);
  for (const x of [60, 100, 60]) ctx.pointer(x, 100);
  assert.ok(!is('loved'));
  for (const x of [100, 60]) ctx.pointer(x, 100);
  assert.ok(is('loved'));
  later(3000);
  assert.ok(!is('loved'));
  ctx.carried(500);
  assert.ok(!is('held'));       // put there by the client
  heard.pointerdown({ button: 0, target: at('figure'), screenX: 0, screenY: 0 }); heard.pointermove({ buttons: 1, screenX: 9, screenY: 0 });
  ctx.carried(500);
  assert.ok(is('held') && !is('dizzy'));
  for (const x of [600, 500, 600, 500, 600]) ctx.carried(x);
  assert.ok(is('dizzy'));
  later(4000);
  assert.ok(!is('held') && !is('dizzy'));
});

test('the dance is held on the beats of the song', async () => {
  const { ctx, say, at, styles } = await small(176), all = Array.from({ length: 40 }, (_, i) => 1.3 + i * 0.6), strong = all.filter((_, i) => i % 4 === 2);
  const movement = { animationName: 'dance-hop', currentTime: 0 }, other = { animationName: 'pet-turn', currentTime: 7 };
  at('figure').getAnimations = () => [movement, other];
  ctx.channel.onmessage({ data: JSON.stringify({ rhythm: { song: 's1', all, strong } }) });
  say({ ...song, pet: { id: 'bunny', shiny: false }, position: 1.3 + 2 * 0.6 + 0.3, at: 1e6 });     // half a beat after the first of a bar
  assert.equal(styles['--tempo'], '0.6000s');
  assert.ok(Math.abs(movement.currentTime % 2400 - 300) < 1, movement.currentTime);
  assert.equal(other.currentTime, 7);
  // Near enough is left alone; it would only stutter.
  const near = movement.currentTime += 15;
  say({ ...song, pet: { id: 'bunny', shiny: false }, position: 1.3 + 2 * 0.6 + 0.3, at: 1e6, beat: 0.1 });
  assert.equal(movement.currentTime, near);
  // Before the first beat and after the last it goes on at the same speed.
  assert.ok(Math.abs(ctx.beatAt({ all, strong }, 0.7).beat - -3) < 1e-9);
  assert.ok(Math.abs(ctx.beatAt({ all, strong }, all.at(-1) + 1.2).beat - 39) < 1e-9);
  // Another song has not been listened to yet; one without beats is danced to slowly.
  say({ ...song, song: 's2', pet: { id: 'jelly', shiny: false }, at: 1e6 });
  assert.equal(styles['--tempo'], '0.5000s');
  ctx.channel.onmessage({ data: JSON.stringify({ rhythm: { song: 's2', all: [], strong: [] } }) });
  assert.equal(styles['--tempo'], '1.1000s');
});

test('a song is listened to once while the small window is there, and again as a new one grows', async () => {
  const { startMini, rhythmOf } = await source, asked = [], rest = () => new Promise((done) => setImmediate(done));
  const channel = { sent: [], postMessage(text) { this.sent.push(JSON.parse(text)); } };
  let state = { song: 'a', playing: true, sound: 48000 * 5, whole: false };
  const mini = startMini({ channel, events: new EventTarget(), ask() {}, act: {}, read: () => ({ ...state }), listen: async (...given) => { asked.push(given); return { all: [1], strong: [1] }; } });
  mini.send(); await rest();
  assert.deepEqual(asked, []);                      // nobody is there to see it
  channel.onmessage({ data: { do: 'hello' } }); await rest();
  assert.deepEqual(asked, []);                      // too little to hear a beat
  for (const seconds of [20, 24, 40]) { state = { ...state, sound: 48000 * seconds }; mini.send(); await rest(); }
  state = { ...state, sound: 48000 * 41, whole: true }; mini.send(); await rest();
  state = { ...state, beat: 1 }; mini.send(); await rest();
  assert.deepEqual(asked.map(([, sound]) => sound / 48000), [20, 40, 41]);
  assert.deepEqual(channel.sent.at(-2), { rhythm: { song: 'a', all: [1], strong: [1] } });
  channel.sent.length = 0;
  channel.onmessage({ data: { do: 'hello' } });
  assert.deepEqual(channel.sent[0].rhythm.song, 'a');   // a window opened later is told at once

  const ranges = [], sound = 48000 * 40;
  const heard = await rhythmOf('x', sound, { get: async (address) => { ranges.push(address); const [, from, to] = /start=(\d+)&end=(\d+)/.exec(address); return { ok: true, arrayBuffer: async () => new Float32Array((to - from) * 2).fill(from > 0 ? 0.5 : 0.25).buffer }; },
    find: async (mono, rate) => ({ mono, rate }) });
  assert.deepEqual(ranges, ['/api/sessions/x/pcm?start=0&end=1440000', '/api/sessions/x/pcm?start=1440000&end=1920000']);
  assert.deepEqual([heard.rate, heard.mono.length, heard.mono[0], heard.mono[719999], heard.mono[720000], heard.mono.at(-1)], [24000, 960000, 0.25, 0.25, 0.5, 0.5]);
});

/** Numbers one after another in place of chance. */
const drawn = (...numbers) => () => numbers.length > 1 ? numbers.shift() : numbers[0];

test('which pet, whether it shines and how it looks are drawn by the odds that are set', async () => {
  const { petOfTaste, anyPet, isShiny, drawLook, rarity, SHINY_ONE_IN, LOOKS, PET_IDS } = await pets;
  const songs = [{ caption: 'jazz' }, { caption: 'Smooth jazz' }, { caption: 'metal', rating: 1 }, { caption: 'Black metal' }, { caption: 'punk', rating: -1 }, { caption: 'nothing known' }];
  assert.equal(petOfTaste(songs), 'bat');
  assert.equal(petOfTaste([{ caption: 'nothing known' }], () => 0.5), PET_IDS[12]);
  assert.equal(petOfTaste([], () => 0.999), PET_IDS[23]);
  for (let at = 0; at < 1; at += 0.02) assert.notEqual(anyPet(['disc', 'cat'], () => at), 'cat');
  assert.deepEqual([isShiny(() => 0.99 / SHINY_ONE_IN), isShiny(() => 1.01 / SHINY_ONE_IN)], [true, false]);
  assert.deepEqual(drawLook(() => 0), { size: 'm', colour: 'plain', pattern: 'none', wear: 'none' });
  assert.deepEqual(drawLook(() => 0.9999), { size: 'xs', colour: 'night', pattern: 'stars', wear: 'starglasses' });
  // As often as the numbers say, over many draws.
  let seed = 7; const chance = () => (seed = seed * 16807 % 2147483647) / 2147483647, count = {};
  for (let i = 0; i < 20000; i++) for (const [kind, name] of Object.entries(drawLook(chance))) count[`${kind} ${name}`] = (count[`${kind} ${name}`] || 0) + 1;
  for (const [kind, all] of Object.entries(LOOKS)) {
    const sum = Object.values(all).reduce((a, b) => a + b);
    for (const [name, part] of Object.entries(all)) assert.ok(Math.abs(count[`${kind} ${name}`] / 20000 - part / sum) < 0.012, `${kind} ${name}`);
  }
  const plain = { look: drawLook(() => 0) };
  assert.ok(rarity(plain) < 40);
  assert.equal(rarity({ ...plain, shiny: true }), 900);        // 64 times, without the odds of the colours
  assert.ok(rarity({ shiny: false }) === rarity(plain));
});

test('a pet comes out of its egg once, on a card that says what it is', async () => {
  const storage = {}, { ctx, say, at, body, later, told, asked, heard } = await small(176, storage), look = { size: 's', colour: 'mint', pattern: 'dots', wear: 'bow' };
  const pet = { id: 'cat', shiny: true, look, number: '7F3K-92QD', born: '2026-12-28T04:00:00Z' };
  say({ ...song, playing: false, pet: null }); later(1000);
  assert.deepEqual(told, [{ do: 'hello' }, { do: 'pet' }]);         // the music page is asked for one, once
  say({ ...song, playing: false, pet }); later(1000);
  assert.deepEqual(asked, ['/__desktop/mini?look=card']);           // the client makes room for the card
  assert.equal(at('figure').innerHTML, undefined);
  [ctx.innerWidth, ctx.innerHeight] = [300, 520]; heard.resize();
  assert.equal(body.dataset.look, 'card');
  assert.match(at('about').innerHTML, /class="egg"/);
  assert.ok(body.classList.contains('hatching'));
  later(4000);
  const card = at('about').innerHTML;
  assert.doesNotMatch(card, /class="egg"/);
  assert.match(card, /class="pet-card shiny".*Mochi.*pet\.card\.shiny.*#7F3K-92QD.*class="glitter".*2026.*pet\.size\.s<small>25%.*pet\.card\.shiny<small>1.6%.*pet\.pattern\.dots<small>16%.*pet\.wear\.bow<small>12%.*pet\.rarity [\d,]+</s);
  assert.equal(JSON.parse(storage.pets).cat, 0);
  [ctx.innerWidth, ctx.innerHeight] = [176, 196]; heard.resize();
  assert.match(at('figure').innerHTML, /class="glitter"/);
  assert.doesNotMatch(at('figure').innerHTML, /class="egg"/);
  assert.equal(at('bubble').textContent, 'pet.hello pet.shiny Mochi');
  const again = await small(176, storage);
  again.say({ ...song, playing: false, pet });
  assert.deepEqual(again.asked, []);
  assert.doesNotMatch(again.at('figure').innerHTML, /class="egg"/);
  assert.ok(again.at('bubble').hidden);
  // One that hatched in the settings meanwhile does not do so here.
  storage.pets = JSON.stringify({ cat: 0, owl: 0 });
  again.say({ ...song, playing: false, pet: { ...pet, id: 'owl' } });
  assert.doesNotMatch(again.at('figure').innerHTML, /class="egg"/);
  // Where no card opens, it hatches on the desktop itself.
  const alone = await small(176, {});
  alone.say({ ...song, playing: false, pet }); alone.later(1000); alone.later(1000);
  assert.match(alone.at('figure').innerHTML, /class="egg"/);
  // A number that is none is not written into the page.
  assert.doesNotMatch((await pets).petCard({ ...pet, number: '<img>' }, { t: (key) => key }), /<img/);
});

test('every word on a card is there in every language', async () => {
  const { LOOKS } = await pets, words = read('i18n.js');
  for (const [kind, all] of Object.entries(LOOKS)) for (const name of [...Object.keys(all).map((one) => `pet.${kind}.${one}`), `pet.card.${kind}`]) {
    assert.equal(words.split(`"${name}":`).length - 1, 13, name);
  }
});

test('every pet has a moment of its own, with a movement and words', async () => {
  const { PET_IDS, MOMENTS } = await pets, words = read('i18n.js'), styles = read('pets.css');
  assert.deepEqual(Object.keys(MOMENTS).sort(), [...PET_IDS].sort());
  for (const id of PET_IDS) {
    assert.equal(words.split(`"pet.say.${id}":`).length - 1, 13, id);
    assert.ok(styles.includes(`.own [data-pet=${id}]`), id);
  }
  for (const [, name] of styles.matchAll(/animation:\s*(own-[a-z]+)/g)) assert.ok(styles.includes(`@keyframes ${name} `), name);
  // Nothing at all has happened: no pet has its moment.
  for (const id of PET_IDS) assert.ok(!MOMENTS[id][1]({ hour: 14, day: 3, bpm: -1, position: 0, pokes: 0, switched: 0, silent: 0, listened: 0 }), id);
});

test('what happens to the song and the pet brings its moment', async () => {
  const own = async (id, act) => {
    const page = await small(176, { pets: JSON.stringify({ [id]: 5 }) }), pet = { id, shiny: false, look: {} }, said = (state) => page.say({ ...song, pet, ...state });
    said({ playing: false, position: 0 });
    await act(said, page);
    return page.body.classList.contains('own') && page.at('bubble').textContent === `pet.say.${id}`;
  };
  assert.ok(await own('cat', (say) => { say({}); say({ playing: false }); }));
  assert.ok(!await own('penguin', (say) => { say({}); say({ playing: false }); }));
  assert.ok(await own('penguin', (say) => { say({ position: 119.5 }); say({ playing: false, position: 120 }); }));
  assert.ok(await own('taiko', (say) => say({ position: 0.4 })));
  assert.ok(await own('cassette', (say) => { say({ position: 60 }); say({ position: 20 }); }));
  assert.ok(await own('disc', (say) => { say({ position: 119.6 }); say({ position: 0.2 }); }));
  assert.ok(!await own('cassette', (say) => { say({ position: 60 }); say({ position: 90 }); }));
  assert.ok(await own('mic', (say) => { say({}); say({ liked: true }); }));
  assert.ok(await own('bunny', (say) => { say({ playing: false, status: 'running' }); say({ playing: false }); }));
  assert.ok(await own('toucan', (say) => { say({}); for (const name of ['s2', 's3', 's4']) say({ song: name }); }));
  assert.ok(await own('whale', (say) => say({ position: 250, length: 300 })));
  assert.ok(await own('boombox', (_, { heard, at }) => { for (let i = 0; i < 4; i++) { heard.pointerdown({ button: 0, target: at('figure'), screenX: 1, screenY: 1 }); at('figure').on.click(); } }));
  assert.ok(await own('panda', (_, { ctx }) => { for (const x of [60, 100, 60, 100, 60]) ctx.pointer(x, 100); }));
  assert.ok(await own('jelly', (say, { later }) => { for (let i = 0; i < 45; i++) { say({ position: i }); later(60e3); } say({ position: 45 }); }));
  // It does not go on for ever, and not again at once.
  let page; await own('cat', (say, given) => { page = given; say({}); say({ playing: false }); });
  page.later(5000);
  assert.ok(!page.body.classList.contains('own'));
});

test('the settings show one pet, and another one can only be drawn while draws are left', async () => {
  const { startPet } = await source, nodes = {}, $ = (id) => nodes[id] ||= { hidden: false, textContent: '', src: '', attachShadow() { return this.shadowRoot = {}; }, showModal() { this.open = true; }, close() { this.open = false; } }, saved = [], waits = [];
  globalThis.localStorage = { store: {}, getItem(key) { return this.store[key] ?? null; }, setItem(key, value) { this.store[key] = value; } };
  let left = 3;
  const pet = startPet({ $, t: (key, values = {}) => [key, ...Object.values(values)].join(' '), songs: async () => [{ caption: 'jazz' }], styles: async () => '.a{}', still: () => false, chance: drawn(0.5),
    save: async (one) => { saved.push(one); left -= 1; return { ...one, left }; }, after: (run) => { waits.push(run); return waits.length; } });
  pet.set(null);
  assert.deepEqual([$('pet-title').textContent, $('pet-about').textContent, $('pet-again').hidden], ['mini.pet', 'pet.unborn', true]);
  await Promise.all([pet.born(), pet.born()]);
  assert.equal(saved.length, 1);
  assert.deepEqual([saved[0].id, saved[0].shiny, Object.keys(saved[0].look)], ['owl', false, ['size', 'colour', 'pattern', 'wear']]);
  await pet.born();
  assert.equal(saved.length, 1);
  assert.deepEqual([$('pet-title').textContent, $('pet-again').textContent, $('pet-again').hidden], ['Deco', 'pet.again 2', false]);
  assert.match($('pet-about').textContent, /pet\.rarity [\d,]+$/);
  // Asked for twice; left alone it forgets the first time.
  await $('pet-again').onclick();
  assert.equal($('pet-again').textContent, 'pet.again.sure Deco');
  waits.pop()();
  assert.equal($('pet-again').textContent, 'pet.again 2');
  for (let i = 0; i < 2; i++) { await $('pet-again').onclick(); await $('pet-again').onclick(); }
  assert.equal(saved.length, 3);
  assert.ok($('pet-dialog').open);
  assert.match($('pet-card').shadowRoot.innerHTML, /<style>\.a\{\}.*class="hatching".*class="pet-card.*class="egg"/s);
  $('pet-close').onclick(); $('pet-open').onclick(); await new Promise((done) => setImmediate(done));
  assert.ok($('pet-dialog').open);
  assert.doesNotMatch($('pet-card').shadowRoot.innerHTML, /class="egg"|class="hatching"/);
  assert.notEqual(saved[1].id, 'owl');
  assert.notEqual(saved[2].id, saved[1].id);
  assert.equal($('pet-again').hidden, true);
  delete globalThis.localStorage;
});
