// The desktop client's small window: a pet or a mini player in place of the minimized main window.
// The music page plays the song and says what the play bar shows (desktop-mini.js); the client
// moves the window and changes its size (mini.rs), asked by opening an address below /__desktop/.
import {t, applyStatic} from "/i18n.js";
import {clock} from "/player.js";
import {CHANNEL} from "/desktop-mini.js";
import {PET_IDS, MOMENTS, drawPet, petCard, petName, levelOf, readTimes, saveTimes, SONG_MADE} from "/pets.js";

const $ = (id) => document.getElementById(id);
const body = document.body, figure = $("figure"), root = document.documentElement;
const PET_WIDTH = 250, CARD_HEIGHT = 300;    // a narrower window holds the pet, a higher one its card
const SLEEPY = 3 * 60 * 1000;  // nothing plays, nothing is made, nobody comes near
const BUSY = ["queued", "running", "pausing"];
const ask = (path) => location.assign("/__desktop/" + path);

const FULL = 10;               // seconds between two notes of the time spent with a pet

let now = {}, cheering = 0, poked = 0, seeking = false, lively = Date.now();
let rhythm = null, bpm = 0, pet = "", drawn = "", grown = 0, counted = Date.now(), unsaved = 0;
const times = readTimes();
const channel = new BroadcastChannel(CHANNEL);
const tell = (message) => channel.postMessage(message);
const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

function reduced() {
  try {
    const saved = localStorage.getItem("reduce-motion");
    if (saved !== null) return saved === "true";
  } catch { /* the system's choice then */ }
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** What is being made, in words: the state, and how far when that is known. */
function making() {
  if (!BUSY.includes(now.status)) return "";
  const part = now.part == null ? "" : ` ${Math.floor(100 * now.part)}%`;
  return t("status." + now.status) + part;
}

function mood() {
  if (Date.now() < cheering) return "cheer";
  if (now.playing) return "play";
  if (BUSY.includes(now.status)) return "work";
  return Date.now() - lively > SLEEPY ? "sleep" : "idle";
}

/** Put the class on the body for a while. */
const ends = {};
function feel(name, ms) {
  body.classList.add(name);
  clearTimeout(ends[name]);
  ends[name] = setTimeout(() => body.classList.remove(name), ms);
}

const HATCHING = 3600;
let hatching = 0, wanted = 0, laid = 0, told = "";
/** The pet of this person, as the time spent with it has made it, or its card. The first time it
    comes out of its egg on the card, which then says what it is. The music page draws which one it
    is when it hears that one is needed. */
function draw() {
  if (now.pet === undefined || Date.now() < hatching) return;       // not answered yet, or coming
  if (!now.pet) { if (Date.now() - wanted > 5000) { wanted = Date.now(); tell({do: "pet"}); } return; }
  const id = PET_IDS.includes(now.pet.id) ? now.pet.id : PET_IDS[0], {shiny, look = {}} = now.pet, level = levelOf(times[id]), whole = JSON.stringify([id, level, shiny, look]);
  const card = body.dataset.look === "card";
  if ((card ? told : drawn) === whole) return;
  times[id] ??= readTimes()[id];               // it may have hatched in the settings
  const born = times[id] === undefined, egg = born && !body.classList.contains("still");
  if (born && !card) {
    if (!laid) { laid = Date.now(); ask("mini?look=card"); }
    if (Date.now() - laid < 2000) return;       // without a card it hatches where it is
  }
  if (card) $("about").innerHTML = petCard(now.pet, {t, level, egg, locale: root.lang || undefined});
  else figure.innerHTML = drawPet(id, {level, shiny, look: look || {}, egg});
  if (born) { times[id] = 0; saveTimes(times); hello = true; }
  if (egg) { hatching = Date.now() + HATCHING; feel("hatching", HATCHING); }
  else if (!card && !drawn) feel("arrived", 450);
  if (!card && hello) { hello = false; greeted = Math.max(Date.now(), hatching) + 4500; }
  pet = id;
  const state = egg ? "egg" : whole;            // drawn again without the shell
  if (card) told = state; else drawn = state;
}

// What has just happened, for the moments of the pets: each is known for a second and a half.
const JUST = 1500, seen = {}, last = (() => { try { return JSON.parse(localStorage.getItem("pet-moments")) || {}; } catch { return {}; } })();
const note = (what) => { seen[what] = Date.now(); };
let hello = false, greeted = 0, own = 0, heardSince = 0, silentSince = Date.now(), pokes = [], switches = [];
/** Let the pet have its own moment when it has come. */
function moment() {
  const at = Date.now(), date = new Date(at), [rest, come] = MOMENTS[pet] || [];
  if (!come || body.dataset.look !== "pet" || at < Math.max(hatching, greeted, grown, own)) return;
  // Something that happens may do so again at once; something that lasts comes back after a while.
  if (at - (last[pet] || 0) < Math.max(rest * 60e3, 9000)) return;
  const is = {hour: date.getHours(), day: date.getDay(), bpm: now.playing ? bpm : -1, position: now.position || 0, pokes: pokes.filter((time) => at - time < 2500).length,
    switched: switches.filter((time) => at - time < 30e3).length, silent: now.playing ? 0 : (at - silentSince) / 60e3, listened: now.playing ? (at - heardSince) / 60e3 : 0, excited: body.classList.contains("excited")};
  for (const what of Object.keys(seen)) is[what] = at - seen[what] < JUST;
  if (!come(is)) return;
  own = at + 4500;
  last[pet] = at;
  lively = at;
  switches = [];
  try { localStorage.setItem("pet-moments", JSON.stringify(last)); } catch { /* it may come again sooner */ }
  feel("own", 4500);
}
/** What has changed between two reports of the music page. */
function compare(before) {
  const same = before.song === now.song, back = (before.position || 0) - (now.position || 0), ends = before.length && before.position > before.length - 1;
  if (now.playing && !before.playing) { heardSince = Date.now(); if (now.position < 1.5) note("started"); }
  if (!now.playing && before.playing) { silentSince = Date.now(); note(ends || now.position > now.length - 1 ? "ended" : "paused"); }
  if (same && now.playing && back > 2) note(ends || Date.now() - seen.ended < 3000 ? "again" : "rewound");
  if (!same && before.song && now.playing) { switches.push(Date.now()); if (now.position < 1.5) note("started"); }
  if (same && now.liked && !before.liked) note("liked");
}
/** How lively the music is next to what it has been: the dance is as wide, and it shows in the face. */
let short = 0, long = 0;
function energy() {
  const low = now.playing ? now.beat || 0 : 0;
  short += .08 * (low - short);
  long += (long < short ? .02 : .004) * (short - long);
  const zest = now.playing ? Math.max(.6, Math.min(1.5, short / Math.max(long, .12))) : 1;
  root.style.setProperty("--zest", zest.toFixed(2));
  if (now.playing && short > .3 && zest > 1.12) feel("excited", 2500);
}

/** Time counts for the pet that is on the desktop while music plays; a song made counts more. */
function grow(seconds) {
  if (!pet || !seconds) return;
  const before = levelOf(times[pet]);
  times[pet] = (times[pet] || 0) + seconds;
  if (levelOf(times[pet]) > before) { grown = Date.now() + 5000; cheering = Math.max(cheering, grown); }
  unsaved += seconds;
  if (unsaved >= FULL) { unsaved = 0; saveTimes(times); }
}
function count() {
  const at = Date.now(), seconds = Math.min(5, Math.round((at - counted) / 1000));
  counted = at;
  if (now.playing && body.dataset.look === "pet") grow(seconds);
}

const BAR = 4, SLOW = 1.1;     // beats; seconds from beat to beat when a song has none
/** The song's place in beats, counted from the first of a bar. Between and beyond the beats that
    were found it goes on at their speed. */
function beatAt({all, strong}, seconds) {
  const usual = (all.at(-1) - all[0]) / (all.length - 1);
  let i = all.length - 1;
  while (i >= 0 && all[i] > seconds) i--;
  const from = i < 0 ? all[0] : all[i], gap = i < 0 || i + 1 === all.length ? usual : all[i + 1] - from;
  return {tempo: usual, beat: Math.max(i, 0) + (seconds - from) / gap - Math.max(0, all.indexOf(strong[0]))};
}
/** Hold the dance on the song's beats: they move on by themselves and are only set right here. */
function dance() {
  const known = rhythm?.song === now.song ? rhythm : null, steady = known?.all.length > 8;
  const place = steady ? beatAt(known, now.position + (Date.now() - now.at) / 1000) : null;
  const slower = place?.tempo < .34 ? 2 : 1;           // a very fast song is danced at half its speed
  const tempo = place ? place.tempo * slower : known ? SLOW : .5;
  bpm = place ? 60 / place.tempo : 0;
  root.style.setProperty("--tempo", `${tempo.toFixed(4)}s`);
  if (!place || !now.playing || !figure.getAnimations) return;
  const bar = BAR * tempo * 1000, at = ((place.beat / slower % BAR) + BAR) % BAR * tempo * 1000;
  for (const movement of figure.getAnimations({subtree: true})) {
    if (!movement.animationName?.startsWith("dance-")) continue;
    const off = (((movement.currentTime || 0) - at) % bar + bar) % bar;
    if (Math.min(off, bar - off) > 25) movement.currentTime = at + bar;
  }
}

function show() {
  body.dataset.look = innerWidth < PET_WIDTH ? "pet" : innerHeight > CARD_HEIGHT ? "card" : "player";
  if (body.dataset.look !== "player") draw();
  moment();
  const busy = making(), feeling = mood();
  body.dataset.playing = String(Boolean(now.playing));
  if (body.dataset.mood !== feeling) body.dataset.mood = feeling;
  if (body.dataset.look === "pet") dance();
  root.style.setProperty("--beat", feeling === "play" ? now.beat || 0 : 0);
  for (const button of document.querySelectorAll("[data-do]")) {
    const able = Boolean(now[{toggle: "ready"}[button.dataset.do] || button.dataset.do]);
    if (button.disabled === able) button.disabled = !able;
    if (button.dataset.do !== "toggle") continue;
    const name = t(now.playing ? "mini.pause" : "now.play");
    if (button.title !== name) { button.title = name; button.setAttribute("aria-label", name); }
  }

  const ring = figure.querySelector(".ring");
  if (ring) {
    ring.classList.toggle("unknown", now.part == null);
    ring.style.strokeDasharray = now.part == null ? "" : `${100 * now.part} 100`;
  }
  const said = Date.now() < hatching ? "" : Date.now() < greeted ? t("pet.hello", {name: now.pet.shiny ? t("pet.shiny", {name: petName(pet)}) : petName(pet)}) : Date.now() < own ? t("pet.say." + pet) : Date.now() < grown ? t("pet.grown", {name: petName(pet), level: levelOf(times[pet])}) : feeling === "cheer" ? t("mini.ready", {title: now.title}) : Date.now() < poked ? now.title || t("mini.empty") : busy || now.line;
  $("bubble").hidden = !said;
  setText($("bubble"), said);

  setText($("title"), now.title || t("mini.empty"));
  setText($("state"), busy || now.line || now.state || "");
  const cover = $("art");
  cover.hidden = !now.cover;
  if (now.cover && cover.getAttribute("src") !== now.cover) cover.src = now.cover;
  const length = now.length || 0, seek = $("seek");
  seek.disabled = !now.ready;
  if (Number(seek.max) !== length) seek.max = length;
  if (!seeking) seek.value = now.position || 0;
  const at = Number(seek.value);
  seek.style.setProperty("--played", `${length ? 100 * at / length : 0}%`);
  setText($("now"), clock(at));
  setText($("length"), clock(length));
}

channel.onmessage = ({data}) => {
  if (typeof data !== "string") return;
  const before = now, said = JSON.parse(data);
  if (said.rhythm) { rhythm = said.rhythm; show(); return; }
  now = said;
  if (now.playing || BUSY.includes(now.status)) lively = Date.now();
  // A song that was being made is finished.
  if (now.song === before.song && BUSY.includes(before.status) && now.status === "complete") {
    cheering = Date.now() + 5000;
    note("made");
    grow(SONG_MADE);
  }
  compare(before);
  energy();
  show();
};

/** Where the pointer is from the window's top left corner; the client says so ten times a second. */
window.pointer = (x, y) => {
  const inside = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight;
  if (inside) lively = Date.now();
  body.classList.toggle("over", inside);
  const dx = x - 88, dy = y - 100, far = Math.hypot(dx, dy) || 1, reach = Math.min(1, far / 90);
  root.style.setProperty("--look-x", `${(4 * reach * dx / far).toFixed(1)}px`);
  root.style.setProperty("--look-y", `${(5 * reach * dy / far).toFixed(1)}px`);
  if (far < 62 && stroke.turn(x)) { lively = Date.now(); feel("loved", 2600); note("loved"); show(); }
};

/** Counts how often something goes back and forth within two seconds. */
function strokes(least, times) {
  let last = null, way = 0, turns = [];
  return {turn(x) {
    if (last === null) last = x;
    if (Math.abs(x - last) < least) return false;
    const to = Math.sign(x - last);
    if (way && to !== way) turns.push(Date.now());
    [last, way] = [x, to];
    turns = turns.filter((at) => Date.now() - at < 2000);
    if (turns.length < times) return false;
    turns = [];
    return true;
  }};
}
const stroke = strokes(14, 3), shake = strokes(40, 4);
/** The window is at x on the screen; the client says so while it moves. */
let dragged = false;
window.carried = (x) => {
  if (!dragged) return;         // it was put there, not carried
  lively = Date.now();
  feel("held", 350);
  note("held");
  if (shake.turn(x)) { feel("dizzy", 3200); note("dizzy"); }
};
root.addEventListener("pointerenter", () => { lively = Date.now(); body.classList.add("over"); });
root.addEventListener("pointerleave", () => body.classList.remove("over"));

for (const button of document.querySelectorAll("[data-do]")) button.onclick = () => tell({do: button.dataset.do});
for (const button of document.querySelectorAll("[data-ask]")) button.onclick = () => ask(button.dataset.ask);
$("seek").oninput = (event) => { seeking = true; tell({do: "seek", to: Number(event.target.value)}); show(); };
$("seek").onchange = () => { seeking = false; };

// Anywhere but on a control the window is dragged. A press that does not move is a click.
let held = null;
addEventListener("pointerdown", (event) => {
  held = event.button === 0 && !event.target.closest("button,input") ? event : null;
});
addEventListener("pointermove", (event) => {
  if (!held || !event.buttons || Math.hypot(event.screenX - held.screenX, event.screenY - held.screenY) < 4) return;
  held = null;          // the system moves the window from here and the page hears no more of it
  dragged = true;
  ask("mini/drag");
});
figure.addEventListener("click", () => {
  if (!held) return;
  held = null;
  poked = Date.now() + 2600;
  pokes = [...pokes.slice(-8), Date.now()];
  lively = Date.now();
  body.classList.remove("poked");
  void figure.offsetWidth;
  feel("poked", 420);
  show();
});
addEventListener("dblclick", (event) => { if (!event.target.closest("button,input")) ask("main"); });
addEventListener("contextmenu", (event) => { event.preventDefault(); ask("mini/menu"); });
addEventListener("dragstart", (event) => event.preventDefault());
addEventListener("resize", show);
addEventListener("pagehide", () => { saveTimes(times); tell({do: "bye"}); });

applyStatic();
body.classList.toggle("still", reduced());
setInterval(() => { count(); show(); }, 1000);
show();
tell({do: "hello"});
