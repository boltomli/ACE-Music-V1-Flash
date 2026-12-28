// The music page's side of the desktop client's small window (mini.html): it tells the window what
// the play bar shows and does what the window's buttons ask. The song plays here all the time.
// The client opens the window when the main one is minimized, and has the page confirm it first
// (the "desktop-mini" event), so that a page without this file is never left with an empty window.

import {PET_IDS, LEVELS, anyPet, drawLook, eggImage, isShiny, levelOf, petCard, petImage, petLabel, petName, petOfTaste, rarity, readTimes, saveTimes} from "/pets.js";

export const CHANNEL = "acemusic-mini";

const ENOUGH = 12 * 48000;     // samples in which beats can be found
const PIECE = 30 * 48000;

/** `read` gives what the window shows; `act` holds what its buttons do; `ask` opens an address of the
    client; `listen` finds the beats of a song in its first so many samples. */
export function startMini({read, act, ask, listen, channel = new BroadcastChannel(CHANNEL), events = globalThis}) {
  let open = false, told = "", listening = false;
  const heard = new Map();       // song: {sound, rhythm}
  const say = (message) => channel.postMessage(JSON.stringify(message));
  const send = () => {
    if (!open) return;
    const state = read(), now = JSON.stringify(state);
    if (now === told) return;
    told = now;
    channel.postMessage(now);
    follow(state);
  };
  // The pet dances to the beats. A song still being made is listened to again as it grows.
  const follow = async ({playing, song, sound, whole}) => {
    if (!listen || listening || !playing || !song || !(sound >= ENOUGH)) return;
    const before = heard.get(song)?.sound || 0;
    if (whole ? before === sound : sound < 1.6 * before) return;
    listening = true;
    heard.set(song, {...heard.get(song), sound});
    try {
      const rhythm = {song, ...await listen(song, sound)};
      heard.set(song, {sound, rhythm});
      if (open) say({rhythm});
    } catch (failure) { console.warn("No beats were found", failure); }
    listening = false;
  };
  channel.onmessage = ({data}) => {
    if (data.do === "hello") {
      open = true;
      told = "";
      const {rhythm} = heard.get(read().song) || {};
      if (rhythm) say({rhythm});
      send();
    }
    else if (data.do === "bye") open = false;
    else if (Object.hasOwn(act, data.do)) act[data.do](data.to);
  };
  events.addEventListener("desktop-mini", (event) => ask(`/__desktop/mini?look=${event.detail}`));
  return {send};
}

/** The beats of the first `sound` samples of a song: `all`, and the `strong` ones that begin a bar. */
export async function rhythmOf(song, sound, {get = fetch, find = async (...given) => (await import("/project-beats.js")).findBeats(...given)} = {}) {
  const mono = new Float32Array(sound >> 1);          // half of the samples are enough
  for (let from = 0; from < sound; from += PIECE) {
    const response = await get(`/api/sessions/${song}/pcm?start=${from}&end=${Math.min(sound, from + PIECE)}`);
    if (!response.ok) throw new Error(response.statusText);
    const both = new Float32Array(await response.arrayBuffer());
    for (let i = 0, at = from >> 1; i + 3 < both.length && at < mono.length; i += 4) mono[at++] = (both[i] + both[i + 1] + both[i + 2] + both[i + 3]) / 4;
  }
  return find(mono, 24000);
}

/** How strong the low notes are at the moment, 0 to 1. */
export function beat(spectrum) {
  if (!spectrum) return 0;
  const {bins, width} = spectrum;
  const from = Math.max(1, Math.round(45 / width)), to = Math.max(from + 1, Math.round(180 / width));
  let sum = 0;
  for (let i = from; i < to; i++) sum += bins[i];
  return Math.round(100 * sum / (to - from) / 255) / 100;
}

/** The pet of this person. It comes out of its egg when it is first on the desktop: the one of the
    music in the library, or any while there is none. Another one can only be drawn, and `left` says
    how often still; the service counts. The row in the settings shows it. */
export function startPet({$, t, songs, save, styles, locale = () => undefined, still = () => false, chance = Math.random, after = setTimeout}) {
  let pet = null, css = "", drawing = null, asked = 0;
  const show = () => {
    const name = pet && (pet.shiny ? t("pet.shiny", {name: petName(pet.id)}) : petName(pet.id));
    $("pet-title").textContent = name || t("mini.pet");
    $("pet-again").hidden = !(pet?.left > 0);
    $("pet-open").disabled = !pet;
    if (!pet) { $("pet-about").textContent = t("pet.unborn"); $("pet-picture").src = eggImage(PET_IDS[0]); return; }
    const time = readTimes()[pet.id] || 0, level = levelOf(time), next = LEVELS[level];
    $("pet-about").textContent = [petLabel(pet.id) ? t(petLabel(pet.id)) : "ACE Music", next ? t("pet.next", {level, minutes: Math.ceil((next - time) / 60)}) : t("pet.full", {level}), t("pet.rarity", {count: rarity(pet).toLocaleString()})].join(" · ");
    $("pet-again").textContent = asked ? t("pet.again.sure", {name}) : t("pet.again", {left: pet.left});
    if (css) $("pet-picture").src = petImage(pet.id, css, {level, shiny: pet.shiny, look: pet.look || {}, still: still()});
  };
  /** Its card, over the page. The styles of the pets are its own: they are for a page of theirs. */
  const card = async (egg = false) => {
    if (!pet) return;
    const quiet = still(), feels = quiet ? "still" : egg ? "hatching" : "", sheet = $("pet-card");
    const place = sheet.shadowRoot || sheet.attachShadow({mode: "open"}), time = readTimes()[pet.id] || 0;
    place.innerHTML = `<style>${css ||= await styles()}.still *{animation:none!important}</style><div data-mood="${egg ? "cheer" : "idle"}" class="${feels}">${petCard(pet, {t, level: levelOf(time), egg: egg && !quiet, locale: locale()})}</div>`;
    if (egg) saveTimes({[pet.id]: 0, ...readTimes()});        // it is out of its egg
    if (!$("pet-dialog").open) $("pet-dialog").showModal();
  };
  $("pet-open").onclick = () => card();
  $("pet-close").onclick = () => $("pet-dialog").close();
  const draw = async (id) => { pet = await save({id, shiny: isShiny(chance), look: drawLook(chance)}); show(); return pet; };
  /** The first one, when it is needed. */
  const born = () => drawing ||= (async () => pet || draw(petOfTaste(await songs().catch(() => []), chance)))().finally(() => { drawing = null; });
  $("pet-again").onclick = async () => {
    // It cannot be taken back, so it is asked for twice.
    if (!asked) { asked = after(() => { asked = 0; show(); }, 5000) || 1; show(); return; }
    clearTimeout(asked);
    asked = 0;
    $("pet-again").disabled = true;
    try { await draw(anyPet([pet.id], chance)); await card(true); } catch { /* `save` has said why */ }
    $("pet-again").disabled = false;
    show();
  };
  styles().then((text) => { css = text; show(); }, () => {});
  return {born, show, set(saved) { pet = saved || null; show(); }, get pet() { return pet; }};
}
