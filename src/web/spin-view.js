// What one sees of Spin: the discs to start from, and the player with its ingredients in the
// middle. Tap one to change it, or slide along it for more or less of it.
import {t, language} from "/i18n.js";
import {SUBJECTS} from "/spin-words.js";
import {BPM, GENRES, INSTRUMENTS, LIMITS, PRESETS, RHYTHMS, ROOTS, SCALES, STEPS, TONES, VOICES, changes, emptyMix, keyOf, known, presetMix, same, tempoOf, useOf, usualBpm, vibeAt} from "/spin-mix.js";
import {Swirl, lookOf} from "/spin-swirl.js";

const $ = (id) => document.getElementById(id);
const make = (tag, className = "", text = "") => { const node = document.createElement(tag); node.className = className; if (tag === "button") node.type = "button"; node.textContent = text; return node; };
const clock = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const within = (value) => Math.min(1, Math.max(0, value));
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const wide = matchMedia("(min-width: 1080px) and (min-height: 600px)");      // as in style.css
const LAYERS = ["spin-editor", "spin-add", "spin-history", "spin-menu", "spin-sleep"], DOCKED = ["spin-add", "spin-history"];
const WRITTEN = ["en", "zh"];         // the languages there are written lines for
const STILL = 30000;                   // nobody has touched anything for this long: only the picture stays
const SLEEPS = [0, 15, 30, 60, 120];
const TABS = ["genre", "subject", "instrument", "tag", "music"];
const ICONS = {
  genre: "M6 12.2V3.6l7-1.4v8.6M6 12.2a1.9 1.7 0 1 1-3.8 0 1.9 1.7 0 0 1 3.8 0zM13 10.8a1.9 1.7 0 1 1-3.8 0 1.9 1.7 0 0 1 3.8 0z",
  instrument: "M13.5 2.5 9 7M8.9 6.2c1.3 1.3 1 3-.3 3.3-1 .3-1 1-1.3 2.1-.5 1.7-2.7 2.3-4.1.9s-.8-3.6.9-4.1c1.1-.3 1.8-.3 2.1-1.3.3-1.3 1.5-2.1 2.7-.9z",
  subject: "M3 3.5h10M3 7h10M3 10.5h6", line: "M3 3.5h10M3 7h10M3 10.5h6",
  voice: "M8 2a2 2 0 0 0-2 2v3.5a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2zM3.8 7.5a4.2 4.2 0 0 0 8.4 0M8 11.7V14",
  vibe: "M8 2.2 9.6 6l4.2.4-3.2 2.7 1 4L8 11l-3.6 2.1 1-4L2.2 6.4 6.4 6z",
  tempo: "M3 12a6 6 0 1 1 10 0M8 9l2.5-3.5", music: "M8 2.2a5.8 5.8 0 1 0 0 11.6A5.8 5.8 0 0 0 8 2.2zM8 6.6a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z",
  key: "M10.2 9.4a3.6 3.6 0 1 0-3.6-3.6c0 .5.1.9.2 1.3L2.5 11.4v2.1h2.3v-1.6h1.6v-1.6h1.2l1-1c.5.1 1 .1 1.6.1zM11 5h.01",
  rhythm: "M2.5 13V9M5.3 13V3M8 13V7.5M10.8 13V5M13.5 13V9.5", tag: "M2.5 7.4V2.5h4.9l6.1 6.1-4.9 4.9zM5.4 5.4h.01",
  add: "M8 3v10M3 8h10",
};
function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** The name of an ingredient or a setting, in the page's language. */
export function nameOf(one) {
  if (one.kind === "genre" || one.kind === "instrument" || one.kind === "subject") return known(one) || one.kind === "subject" ? t(`spin.${one.kind}.${one.name}`) : one.name;
  if (one.kind === "music") return one.title;
  if (one.kind === "line") return `“${one.name}”`;
  if (one.kind === "voice") return t(`spin.voice.${one.name}`);
  if (one.kind === "vibe") return t(`spin.vibe.${one.name}`);
  if (one.kind === "tempo") return one.name.length > 1 ? one.name : t(`spin.tempo.${one.name}`);
  if (one.kind === "rhythm") return t(`spin.rhythm.${one.name}`);
  if (one.kind === "key") {
    const words = one.name.split(" "), scale = SCALES.includes(words.at(-1)) ? words.pop() : "", [root] = words;
    return one.name === "any" ? t("spin.key.any") : !root ? t(`spin.scale.${scale}`) : scale ? t(`spin.key.${scale}`, {key: root}) : root;
  }
  return one.name || "";
}
export const titleOf = (mix) => mix.preset ? t(`spin.preset.${mix.preset}`) : t("spin.custom");

export class SpinView {
  constructor(spin) {
    this.spin = spin;
    this.sheet = null;           // the open layer: {id, ...}
    // On a wide screen the ingredients to add stand beside the player, and a tap is enough.
    this.dock = {id: "spin-add", tab: "genre", get parts() { return spin.mix.parts; }};
    this.build();
    this.lay();
  }

  // ---- Opening and closing ----
  open(sheet) {
    if (this.hidden) this.from = document.activeElement;
    $("spin").hidden = false;
    document.body.classList.add("spin-shown");
    if (!this.swirl && !this.plain) {
      try { this.swirl = new Swirl($("spin-swirl"), () => this.spin.page.spectrum(), () => this.preview ?? (this.spin.on ? this.spin.current?.bpm ?? this.spin.current?.recipe.bpm : null)); } catch (error) { console.warn("Spin's picture", error); this.plain = true; }
    }
    this.go(sheet ?? (this.spin.on ? "player" : "start"));
    $("spin-close").focus();
  }
  // ---- Only the picture and the music ----
  /** Everything but the picture steps aside. Moving the pointer brings the playing controls for a moment. */
  pure(on = true, alone = false) {
    if (Boolean(this.bare) === on || on && this.place !== "player") return;
    const drifted = this.alone;
    this.bare = on;
    this.alone = on && alone;      // it came by itself, so any movement brings everything back
    this.touched();
    if (this.alone || drifted) {
      if (on) $("spin").dataset.pure = "true"; else delete $("spin").dataset.pure;
      this.stayLit(on);
      this.show();
      return;
    }
    this.dismiss();
    if (on) { $("spin").dataset.pure = "true"; this.wake(); } else { delete $("spin").dataset.pure; delete $("spin").dataset.awake; clearTimeout(this.resting); }
    $("spin-pure").setAttribute("aria-pressed", String(on));
    $("spin-pure").title = t(on ? "spin.pure.leave" : "spin.pure");
    $("spin-pure").setAttribute("aria-label", $("spin-pure").title);
    // The space bar pauses from here on; it must not press this button again.
    if (on) $("spin-pure").blur(); else $("spin-pure").focus();
    // The whole screen where the browser or the desktop app allows it, the whole window elsewhere.
    if (on) document.documentElement.requestFullscreen?.().then(() => { if (!this.bare) return document.exitFullscreen(); }).catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    this.stayLit(on);
    this.show();
  }
  /** Show the controls, and hide them again once nobody has moved and music plays. */
  wake() {
    this.touched();
    if (this.alone) this.pure(false);
    if (!this.bare) return;
    $("spin").dataset.awake = "true";
    clearTimeout(this.resting);
    this.resting = setTimeout(() => {
      if (!this.bare) return;
      if (this.sheet || !this.spin.page.playing()) { this.wake(); return; }
      document.activeElement?.blur?.();
      delete $("spin").dataset.awake;
    }, 2600);
  }
  /** Somebody is here. After a while without a sign of anyone, everything but the picture fades. */
  touched() {
    clearTimeout(this.still);
    if (this.hidden || this.bare) return;
    this.still = setTimeout(() => {
      // An open choice, a pause or a message is still being looked at.
      if (this.place === "player" && !this.sheet && this.spin.page.playing() && !document.querySelector("dialog[open],#problem:popover-open")) this.pure(true, true);
      else this.touched();
    }, STILL);
  }
  /** Keep the screen from going dark while it is being watched. */
  async stayLit(on) {
    this.light?.release().catch(() => {});
    this.light = null;
    if (!on) return;
    const light = await navigator.wakeLock?.request("screen").catch(() => null);
    if (this.bare) this.light = light; else light?.release().catch(() => {});
  }
  close() {
    this.pure(false);
    clearTimeout(this.still);
    $("spin").hidden = true;
    document.body.classList.remove("spin-shown");
    this.dismiss();
    this.swirl?.run(false);
    if (this.spin.songs.length) this.spin.page.left?.();
    (this.from?.isConnected ? this.from : $("spin-open")).focus();
  }
  /** Make room for the music video page, or come back from it. */
  step(back) {
    if (back) { this.open(); return; }
    this.pure(false);
    clearTimeout(this.still);
    this.dismiss();
    $("spin").hidden = true;
    document.body.classList.remove("spin-shown");
    this.swirl?.run(false);
  }
  async film(song) { try { await this.spin.film(song); } catch (error) { this.spin.page.problem(error.message); if (this.hidden) this.step(true); } }
  get hidden() { return $("spin").hidden; }

  /** "start" (the discs) or "player". */
  go(place) {
    this.place = place;
    $("spin").dataset.place = place;
    if (place !== "player") this.pure(false);
    this.touched();
    $("spin-start").hidden = place !== "start";
    $("spin-stage").hidden = place !== "player";
    this.dismiss();
    this.drawn = this.listed = null;
    if (place === "start") this.discs();
    this.show();
  }
  get docked() { return wide.matches && this.place === "player"; }
  /** What is being added to: the sheet, or the panel beside the player. */
  get adding() { return this.sheet?.id === "spin-add" ? this.sheet : this.docked ? this.dock : null; }
  /** The screen became wide or narrow. */
  lay() {
    const about = $("spin-about");
    $("spin").dataset.wide = String(wide.matches);
    (wide.matches ? $("spin-history") : document.querySelector(".spin-now")).append(about);
    about.open = wide.matches;
    if (!this.hidden) this.go(this.place);
  }
  /** Put the sheet away. Spin may have ended under it. */
  cancel() { this.dismiss(); this.show(); }
  dismiss() {
    this.sheet = this.preview = null;
    for (const id of LAYERS) {
      const docked = this.docked && DOCKED.includes(id);
      $(id).hidden = !docked;
      $(id).inert = false;
      if (!DOCKED.includes(id)) continue;
      $(id).setAttribute("role", docked ? "region" : "dialog");
      if (docked) $(id).removeAttribute("aria-modal"); else $(id).setAttribute("aria-modal", "true");
    }
    $("spin").dataset.sheet = "";
    $("spin-stage").inert = $("spin-start").inert = false;
  }
  /** One layer at a time, and what is under it cannot be reached. */
  raise(id, sheet = {}) {
    this.dismiss();
    this.sheet = {id, ...sheet};
    $(id).hidden = false;
    $("spin").dataset.sheet = id;
    $("spin-stage").inert = $("spin-start").inert = true;
    if (this.docked) for (const other of DOCKED) $(other).inert = other !== id;
    $(id).tabIndex = -1;
    $(id).focus();
  }

  // ---- The discs ----
  discs() {
    const box = $("spin-discs"), {spin} = this;
    const disc = (mix, label, run, forget) => {
      const cell = make("div", "spin-cell"), button = make("button", "spin-disc-button"), face = make("canvas", "spin-disc");
      face.width = face.height = 260;
      face.setAttribute("aria-hidden", "true");
      this.swirl?.disc(lookOf(mix), face);
      const parts = mix.parts.map((one) => nameOf(one)).slice(0, 3).join(" · ");
      button.append(face, make("b", "", label), make("span", "", parts || nameOf({kind: "vibe", name: vibeAt(mix.vibe)})));
      button.disabled = !spin.on && !spin.page.ready();
      button.onclick = run;
      cell.append(button);
      if (forget) {
        const drop = make("button", "spin-forget", "×");
        drop.title = t("spin.forget");
        drop.setAttribute("aria-label", t("spin.forget"));
        drop.onclick = () => { forget(); this.discs(); };
        cell.append(drop);
      }
      return cell;
    };
    const start = (mix) => () => { spin.begin(mix); this.go("player"); };
    const fresh = make("button", "spin-disc-button spin-fresh"), plus = make("span", "spin-disc");
    plus.append(icon("add"));
    fresh.append(plus, make("b", "", t("spin.new")), make("span", "", t("spin.new.note")));
    fresh.disabled = !spin.on && !spin.page.ready();
    fresh.onclick = () => this.add("genre", emptyMix(language));
    const cell = make("div", "spin-cell");
    cell.append(fresh);
    box.replaceChildren(cell,
      ...spin.saved.map((mix, index) => disc(mix, mix.parts.length ? nameOf(mix.parts[0]) : t("spin.custom"), start({...mix, preset: ""}), () => spin.forget(index))),
      ...Object.keys(PRESETS).map((name) => { const mix = presetMix(name, language); return disc(mix, t(`spin.preset.${name}`), start(mix)); }));
  }

  /** From the menu of a song: a Spin that starts from it. */
  fromSong(song) {
    const mix = emptyMix(language);
    mix.parts.push({kind: "music", name: song.id, title: song.title, list: false, level: .3});
    this.spin.begin(mix);
    this.open("player");
  }

  // ---- The ingredients in the player ----
  pills() {
    const {mix} = this.spin, box = $("spin-pills"), open = new Set(this.spin.news.map(([, one]) => `${one.kind}:${one.name}`));
    const key = JSON.stringify([mix, [...open], language]);
    if (this.drawn === key || this.sliding) return;
    this.drawn = key;
    const pill = (one, run) => {
      const button = make("button", "spin-pill"), label = make("span", "", nameOf(one));
      label.dir = "auto";
      button.append(icon(one.kind), label);
      button.dataset.kind = one.kind;
      if (open.has(`${one.kind}:${one.name}`)) button.dataset.new = "true";
      if (one.level != null) { button.style.setProperty("--level", one.level); this.slide(button, one); }
      button.onclick = () => { if (button.slid) { button.slid = false; return; } run(); };
      return button;
    };
    const of = (...kinds) => mix.parts.filter((one) => kinds.includes(one.kind));
    const levelled = [...of("music"), ...of("genre"), ...of("instrument"), ...of("tag")].map((one) => pill(one, () => this.edit(one)));
    const plain = of("subject", "line").map((one) => pill({kind: one.kind, name: one.name}, () => this.edit(one)));
    const settings = [
      pill({kind: "voice", name: mix.voice.type}, () => this.editVoice()),
      ...(mix.voice.type === "none" ? [] : plain),
      pill({kind: "vibe", name: vibeAt(mix.vibe)}, () => this.editVibe()),
      pill(tempoOf(mix), () => this.editTempo()),
      pill(keyOf(mix), () => this.editKey()),
      pill({kind: "rhythm", name: mix.rhythm}, () => this.editRhythm()),
    ];
    // What was left open is called by what it is.
    if (keyOf(mix).name === "any") settings.at(-2).lastChild.textContent = t("spin.key");
    if (mix.rhythm === "any") settings.at(-1).lastChild.textContent = t("spin.rhythm");
    settings[0].lastChild.textContent = mix.voice.type === "any" ? t("spin.voice") : settings[0].lastChild.textContent;
    const add = make("button", "spin-pill spin-plus");
    add.append(icon("add"), make("span", "", t("spin.add")));
    add.onclick = () => this.add("genre");
    box.replaceChildren(...levelled, ...settings, add);
    if (this.docked) this.offer();
  }

  /** Slide along a pill: more or less of it, without opening anything. */
  slide(button, one) {
    button.addEventListener("pointerdown", (down) => {
      if (down.button) return;
      const {width} = button.getBoundingClientRect(), way = document.dir === "rtl" ? -1 : 1;
      let level = one.level, sliding = false;
      button.slid = false;
      const move = (event) => {
        const gone = event.clientX - down.clientX;
        if (!sliding && Math.abs(gone) < 8) return;
        if (!sliding) { sliding = this.sliding = true; button.setPointerCapture(down.pointerId); button.dataset.sliding = "true"; $("spin-pills").dataset.sliding = "true"; }
        level = within(one.level + way * gone / Math.max(140, width));
        button.style.setProperty("--level", level);
      };
      const end = (event) => {
        button.removeEventListener("pointermove", move);
        button.removeEventListener("pointerup", end);
        button.removeEventListener("pointercancel", end);
        if (!sliding) return;
        this.sliding = false;
        this.drawn = null;
        delete $("spin-pills").dataset.sliding;
        button.slid = true;
        const {mix} = this.spin;
        if (event.type === "pointerup") this.spin.apply({...mix, parts: mix.parts.map((other) => same(other, one) ? {...other, level: Math.round(level * 100) / 100} : other)});
        this.show();
      };
      button.addEventListener("pointermove", move);
      button.addEventListener("pointerup", end);
      button.addEventListener("pointercancel", end);
    });
  }

  // ---- Changing one ingredient ----
  /** The big pill, what belongs under it, and Cancel and Done. */
  editor(kind, body, done, remove) {
    this.raise("spin-editor", {done});
    $("spin-editor").setAttribute("aria-label", t(kind));
    $("spin-editor-body").replaceChildren(...body);
    $("spin-editor-remove").hidden = !remove;
    $("spin-editor-remove").onclick = () => { this.dismiss(); remove(); };
    $("spin-editor-body").querySelector("[tabindex='0'],button")?.focus();
  }
  big(kind, over, name) {
    const box = make("div", "spin-big"), small = make("small"), strong = make("strong", "", name);
    strong.dir = "auto";
    small.append(icon(kind), make("span", "", over));
    box.append(small, strong);
    return Object.assign(box, {say: (upper, lower) => { small.lastChild.textContent = upper; if (lower != null) strong.textContent = lower; }});
  }
  /** Drag anywhere in it, or use the arrow keys. */
  pad(box, move, keys) {
    const at = (event) => {
      const {left, top, width, height} = box.getBoundingClientRect(), x = within((event.clientX - left) / width);
      move(x, within(1 - (event.clientY - top) / height));
    };
    box.tabIndex = 0;
    box.onpointerdown = (event) => { box.setPointerCapture(event.pointerId); at(event); };
    box.onpointermove = (event) => { if (box.hasPointerCapture(event.pointerId)) at(event); };
    box.onkeydown = (event) => {
      const step = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1]}[event.key];
      if (step) { event.preventDefault(); keys(...step); }
    };
  }
  row(names, prefix, chosen, pick) {
    const box = make("div", "spin-choice");
    box.setAttribute("role", "group");
    for (const name of names) {
      const button = make("button", "", prefix ? t(`${prefix}.${name}`) : {zh: "中文", en: "English"}[name]);
      button.setAttribute("aria-pressed", String(name === chosen));
      button.onclick = () => { for (const other of box.children) other.setAttribute("aria-pressed", String(other === button)); pick(name); };
      box.append(button);
    }
    return box;
  }

  edit(one) {
    const {spin} = this, drop = () => spin.apply({...spin.mix, parts: spin.mix.parts.filter((other) => !same(other, one))});
    if (one.level == null || one.kind === "subject" || one.kind === "line") { this.editor(`spin.tab.subject`, [this.big(one.kind, t("spin.tab.subject"), nameOf(one))], () => {}, drop); return; }
    let level = one.level;
    const over = () => one.kind === "music" ? t(`spin.use.${useOf(level)}`) : t(`spin.tab.${one.kind}`);
    const big = this.big(one.kind, over(), nameOf(one)), rtl = document.dir === "rtl";
    const set = (value) => {
      level = Math.round(within(value) * 100) / 100;
      big.style.setProperty("--level", level);
      big.say(over());
      big.setAttribute("aria-valuenow", String(Math.round(level * 100)));
      big.setAttribute("aria-valuetext", one.kind === "music" ? over() : `${Math.round(level * 100)}%`);
      if (note) note.textContent = t(`spin.use.${useOf(level)}.note`);
    };
    const note = one.kind === "music" ? make("p", "spin-note") : null;
    big.classList.add("spin-level");
    big.setAttribute("role", "slider");
    big.setAttribute("aria-label", nameOf(one));
    big.setAttribute("aria-valuemin", "0");
    big.setAttribute("aria-valuemax", "100");
    this.pad(big, (x) => set(rtl ? 1 - x : x), (x, y) => set(level + (x * (rtl ? -1 : 1) + y) * .05));
    set(level);
    this.editor(`spin.tab.${one.kind}`, [make("p", "spin-hint", t("spin.drag")), big, ...(note ? [note] : [])],
      () => spin.apply({...spin.mix, parts: spin.mix.parts.map((other) => same(other, one) ? {...other, level} : other)}), drop);
  }

  editVibe() {
    const {spin} = this;
    let {x, y} = spin.mix.vibe;
    const big = this.big("vibe", t("spin.vibe"), ""), grid = make("div", "spin-grid"), knob = make("i");
    const set = (nextX, nextY) => {
      x = Math.round(within(nextX) * 100) / 100;
      y = Math.round(within(nextY) * 100) / 100;
      knob.style.left = `${x * 100}%`;
      knob.style.bottom = `${y * 100}%`;
      const name = nameOf({kind: "vibe", name: vibeAt({x, y})});
      big.say(t("spin.vibe"), name);
      grid.setAttribute("aria-label", `${t("spin.vibe")}: ${name}`);
    };
    for (const side of ["energetic", "calm", "dark", "bright"]) { const label = make("span", side, t(`spin.axis.${side}`)); label.setAttribute("aria-hidden", "true"); grid.append(label); }
    const dots = make("div", "spin-dots");
    dots.append(knob);
    grid.append(dots);
    grid.setAttribute("role", "application");
    this.pad(dots, set, (right, up) => set(x + right * .08, y + up * .08));
    set(x, y);
    this.editor("spin.vibe", [big, grid], () => spin.apply({...spin.mix, vibe: {x, y}}));
  }

  /** A cover takes these from its score. */
  scored() { return this.spin.mix.parts.some((one) => one.kind === "music" && useOf(one.level) === "cover") ? [make("p", "spin-note", t("spin.cover.keeps"))] : []; }

  /** A dial like that of a car: drag the needle, or choose a step and leave the number to the genre. */
  editTempo() {
    const {spin} = this, usual = usualBpm(spin.mix), {low, high} = BPM, SWEEP = 260;
    let {tempo, bpm} = spin.mix;
    const turnOf = (value) => (value - low) / (high - low) * SWEEP - SWEEP / 2;
    const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg");
    const draw = (tag, attributes, text = "") => { const node = document.createElementNS(NS, tag); for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); node.textContent = text; svg.append(node); return node; };
    const spot = (value, r) => { const a = turnOf(value) * Math.PI / 180; return [150 + r * Math.sin(a), 150 - r * Math.cos(a)].map((one) => one.toFixed(2)); };
    const arc = (from, to, r) => `M${spot(from, r)}A${r} ${r} 0 ${turnOf(to) - turnOf(from) > 180 ? 1 : 0} 1 ${spot(to, r)}`;
    svg.setAttribute("viewBox", "0 0 300 262");
    svg.setAttribute("aria-hidden", "true");
    draw("path", {class: "rail", d: arc(low, high, 128)});
    const filled = draw("path", {class: "filled"});
    draw("path", {class: "usual", d: arc(usual.low, usual.high, 142)});
    for (let value = low; value <= high; value += 5) {
      const big = value % 25 === 0;
      const [x, y] = spot(value, big ? 106 : 112), [x2, y2] = spot(value, 119);
      draw("line", {class: big ? "tick big" : "tick", x1: x, y1: y, x2, y2});
      if (big) { const [tx, ty] = spot(value, 90); draw("text", {x: tx, y: ty, class: "number"}, value); }
    }
    const needle = draw("path", {class: "needle", d: "M147.6 96 150 24l2.4 72z"});
    const dial = make("div", "spin-dial"), centre = make("div", "spin-dial-now"), number = make("strong"), unit = make("small", "", "BPM");
    centre.append(number, unit);
    dial.append(svg, centre);
    const shown = () => bpm ?? usualBpm({...spin.mix, tempo}).at;
    const steps = this.row([...Array(STEPS).keys()], "spin.tempo", bpm ? null : tempo, (step) => { tempo = step; bpm = null; say(); });
    const say = () => {
      const value = shown();
      number.textContent = `${bpm ? "" : "≈"}${value}`;
      needle.style.transform = `rotate(${turnOf(value)}deg)`;
      filled.setAttribute("d", arc(low, Math.max(low + .1, value), 128));
      dial.dataset.exact = String(Boolean(bpm));
      dial.setAttribute("aria-valuenow", String(value));
      dial.setAttribute("aria-valuetext", `${value} BPM`);
      if (bpm) for (const button of steps.children) button.setAttribute("aria-pressed", "false");
      this.preview = value;              // the picture behind already goes at this speed
    };
    const set = (value) => { bpm = Math.round(Math.min(high, Math.max(low, value))); say(); };
    dial.tabIndex = 0;
    dial.setAttribute("role", "slider");
    dial.setAttribute("aria-label", t("spin.tempo"));
    dial.setAttribute("aria-valuemin", String(low));
    dial.setAttribute("aria-valuemax", String(high));
    const at = (event) => {
      const {left, top, width} = dial.getBoundingClientRect(), x = event.clientX - left - width / 2, y = event.clientY - top - width / 2;
      if (Math.hypot(x, y) < width * .09) return;             // too near the middle to say which way
      const turn = Math.atan2(x, -y) * 180 / Math.PI;
      // Below the dial there is a gap: stay at the end one came from.
      if (Math.abs(turn) > SWEEP / 2) { if (dial.dataset.held !== "true" || shown() < low + 20 || shown() > high - 20) set(turn < 0 ? low : high); return; }
      const value = low + (turn + SWEEP / 2) / SWEEP * (high - low);
      if (dial.dataset.held === "true" && Math.abs(value - shown()) > (high - low) * .6) return;
      set(value);
    };
    dial.onpointerdown = (event) => { dial.setPointerCapture(event.pointerId); at(event); dial.dataset.held = "true"; };
    dial.onpointermove = (event) => { if (dial.hasPointerCapture(event.pointerId)) at(event); };
    dial.onpointerup = dial.onpointercancel = () => { dial.dataset.held = "false"; };
    dial.onkeydown = (event) => {
      const by = {ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10}[event.key];
      if (by) { event.preventDefault(); set(shown() + by); }
    };
    let rolled = 0;
    dial.addEventListener("wheel", (event) => { event.preventDefault(); rolled -= event.deltaY; const by = Math.trunc(rolled / 12); if (by) { rolled -= by * 12; set(shown() + by); } }, {passive: false});
    const nudge = (by, label) => { const button = make("button", "spin-nudge", by < 0 ? "−" : "+"); button.setAttribute("aria-label", label); button.onclick = () => set(shown() + by); return button; };
    const tuned = make("div", "spin-tuned");
    tuned.append(nudge(-1, "−1 BPM"), dial, nudge(1, "+1 BPM"));
    say();
    this.editor("spin.tempo", [tuned, make("p", "spin-hint", usual.lead && Object.hasOwn(GENRES, usual.lead) ? t("spin.bpm.usual", {genre: nameOf({kind: "genre", name: usual.lead}), low: usual.low, high: usual.high}) : t("spin.bpm.genre")), steps, ...this.scored()],
      () => spin.apply({...spin.mix, tempo, bpm}));
  }

  /** The circle of fifths: major outside, minor inside, related keys side by side. */
  editKey() {
    const {spin} = this;
    let {root, scale} = spin.mix.key;
    const wheel = make("div", "spin-wheel"), centre = make("button", "spin-wheel-now"), buttons = [];
    const say = () => {
      centre.textContent = nameOf(keyOf({key: {root, scale}}));
      for (const [button, one, kind] of buttons) button.setAttribute("aria-pressed", String(one === root && (kind === scale || !scale)));
      for (const button of halves.children) button.setAttribute("aria-pressed", String(!root && button.dataset.scale === (scale || "any")));
    };
    for (const kind of SCALES) ROOTS.forEach((_, index) => {
      // The minor key inside is the relative of the major one outside it.
      const one = ROOTS[(index + (kind === "minor" ? 3 : 0)) % 12], angle = index * Math.PI / 6, far = kind === "major" ? 42 : 27.5;
      const button = make("button", kind, kind === "major" ? one : `${one}m`);
      button.style.left = `${50 + far * Math.sin(angle)}%`;
      button.style.top = `${50 - far * Math.cos(angle)}%`;
      button.setAttribute("aria-label", t(`spin.key.${kind}`, {key: one}));
      button.onclick = () => { [root, scale] = root === one && scale === kind ? ["", ""] : [one, kind]; say(); };
      buttons.push([button, one, kind]);
      wheel.append(button);
    });
    const halves = make("div", "spin-choice");
    for (const kind of ["any", ...SCALES]) {
      const button = make("button", "", t(kind === "any" ? "spin.key.any" : `spin.scale.${kind}`));
      button.dataset.scale = kind;
      button.onclick = () => { root = ""; scale = kind === "any" ? "" : kind; say(); };
      halves.append(button);
    }
    centre.onclick = () => { root = scale = ""; say(); };
    wheel.append(centre);
    say();
    this.editor("spin.key", [make("p", "spin-hint", t("spin.key")), wheel, halves, ...this.scored()], () => spin.apply({...spin.mix, key: {root, scale}}));
  }

  editRhythm() {
    const {spin} = this;
    let {rhythm} = spin.mix;
    const box = make("div", "spin-rhythms");
    for (const [name, {beats = ""}] of Object.entries(RHYTHMS)) {
      const button = make("button"), bars = make("i");
      bars.setAttribute("aria-hidden", "true");
      for (const force of beats) { const bar = make("b"); bar.style.height = `${[8, 34, 62, 100][force]}%`; bars.append(bar); }
      button.append(bars, make("span", "", t(`spin.rhythm.${name}`)));
      button.setAttribute("aria-pressed", String(name === rhythm));
      button.onclick = () => { for (const other of box.children) other.setAttribute("aria-pressed", String(other === button)); rhythm = name; };
      box.append(button);
    }
    this.editor("spin.rhythm", [make("p", "spin-hint", t("spin.rhythm")), box, ...this.scored()], () => spin.apply({...spin.mix, rhythm}));
  }

  editVoice() {
    const {spin} = this, voice = {...spin.mix.voice};
    const big = this.big("voice", t("spin.voice"), t(`spin.voice.${voice.type}`)), more = make("div", "spin-more"), steps = [...Array(STEPS).keys()];
    more.append(make("p", "spin-hint", t("spin.words")), this.row(language === "zh" ? ["zh", "en"] : WRITTEN, "", voice.words, (words) => { voice.words = words; }),
      make("p", "spin-hint", t("spin.pitch")), this.row(steps, "spin.pitch", voice.pitch, (pitch) => { voice.pitch = pitch; }),
      make("p", "spin-hint", t("spin.tone")), this.row(Object.keys(TONES), "spin.tone", voice.tone, (tone) => { voice.tone = tone; }));
    more.hidden = voice.type === "none";
    this.editor("spin.voice", [big, this.row(Object.keys(VOICES), "spin.voice", voice.type, (type) => { voice.type = type; big.say(t("spin.voice"), t(`spin.voice.${type}`)); more.hidden = type === "none"; }), more],
      () => spin.apply({...spin.mix, voice}));
  }

  // ---- Adding ----
  /** Several can be chosen before Done. With `fresh`, Done starts a new Spin from them. */
  add(tab, fresh = null) {
    const mix = fresh || this.spin.mix;
    if (this.docked && !fresh) { this.dock.tab = tab; this.offer(); $("spin-search").focus(); return; }
    this.raise("spin-add", {tab, fresh, mix, parts: mix.parts.map((one) => ({...one}))});
    $("spin-search").value = "";
    this.sheet.done = () => {
      const next = this.joined(mix, this.sheet.parts);
      if (fresh) { this.spin.begin(next); this.go("player"); } else this.spin.apply(next);
    };
    this.offer();
    if (matchMedia("(hover: hover)").matches) $("spin-search").focus();
  }
  joined(mix, parts) {
    // Someone who asks for words wants them sung.
    const words = parts.some((one) => (one.kind === "subject" || one.kind === "line") && !mix.parts.some((old) => same(old, one)));
    return {...mix, parts, voice: words && mix.voice.type === "none" ? {...mix.voice, type: "any"} : mix.voice};
  }
  toggle(one) {
    const {adding} = this, parts = [...adding.parts], index = parts.findIndex((other) => same(other, one));
    if (index >= 0) parts.splice(index, 1);
    else {
      parts.push(one);
      const alike = parts.filter((other) => other.kind === one.kind);
      if (alike.length > LIMITS[one.kind]) parts.splice(parts.indexOf(alike[0]), 1);
    }
    if (adding === this.dock) { this.spin.apply(this.joined(this.spin.mix, parts)); return; }
    adding.parts = parts;
    this.offer();
  }
  chip(one) {
    const button = make("button", "spin-chip");
    button.append(icon(one.kind), make("span", "", nameOf(one)));
    button.lastChild.dir = "auto";
    button.setAttribute("aria-pressed", String(this.adding.parts.some((other) => same(other, one))));
    button.onclick = () => this.toggle(one);
    return button;
  }
  offer() {
    const {adding: sheet} = this;
    if (!sheet) return;
    const {tab} = sheet, text = $("spin-search").value.trim(), find = text.toLowerCase();
    for (const button of $("spin-tabs").children) button.setAttribute("aria-selected", String(button.dataset.tab === tab));
    $("spin-search").placeholder = t(tab === "music" ? "spin.search.music" : tab === "subject" ? "spin.search.line" : tab === "tag" ? "spin.search.tag" : "spin.search");
    $("spin-kinds").hidden = tab !== "music";
    if (sheet !== this.dock) $("spin-add-done").disabled = sheet.fresh ? !sheet.parts.length : !changes(sheet.mix, {...sheet.mix, parts: sheet.parts}).length;
    const box = $("spin-offers");
    box.dataset.tab = tab;
    if (tab === "music") { this.music(find); return; }
    if (tab === "tag") { this.tagged(text); return; }
    const kinds = tab === "subject" ? ["subject", "line"] : [tab];
    const names = {genre: Object.keys(GENRES), instrument: Object.keys(INSTRUMENTS), subject: SUBJECTS}[tab];
    const all = [...this.spin.tags.filter((one) => one.kind === tab), ...names.map((name) => ({kind: tab, name}))].map((one) => ({...one, level: .5}));
    const mine = sheet.parts.filter((one) => kinds.includes(one.kind));
    const said = (one) => `${nameOf(one)} ${one.name} ${INSTRUMENTS[one.name] || ""}`.toLowerCase();
    const shown = [...(find && tab !== "subject" ? [] : mine), ...all.filter((one) => (find && tab !== "subject") || !mine.some((other) => same(other, one)))].filter((one) => !find || tab === "subject" || said(one).includes(find));
    const exact = shown.some((one) => nameOf(one).toLowerCase() === find || one.name.toLowerCase() === find);
    const own = text && !exact ? [this.own(tab === "subject" ? {kind: "line", name: text.slice(0, 60), level: .5} : {kind: tab, name: text.slice(0, 60), level: .5})] : [];
    box.replaceChildren(...own, ...shown.map((one) => this.chip(one)));
  }
  /** The listener's own ingredients: choose them here, or put them in order. */
  tagged(text) {
    const {spin, adding: sheet} = this, box = $("spin-offers"), find = text.toLowerCase();
    if (!spin.tags.length) this.ordering = false;
    const mine = [...sheet.parts.filter((one) => one.kind === "tag" && !spin.tags.some((other) => same(other, one))), ...spin.tags].filter((one) => nameOf(one).toLowerCase().includes(find));
    const own = text && !mine.some((one) => one.name.toLowerCase() === find) ? [this.own({kind: "tag", name: text.slice(0, 80), level: .5})] : [];
    const order = make("button", "quiet spin-order", t(this.ordering ? "spin.done" : "spin.tag.manage"));
    order.onclick = () => { this.ordering = !this.ordering; this.offer(); };
    if (this.ordering) { box.replaceChildren(order, ...mine.map((one) => this.tagRow(one))); return; }
    box.replaceChildren(...own, ...mine.map((one) => this.chip({...one, level: .5})), ...(spin.tags.length ? [order] : own.length ? [] : [make("p", "spin-note", t("spin.tag.none"))]));
  }
  tagRow(one) {
    const row = make("div", "spin-tag"), name = make("input"), drop = make("button", "", "×");
    name.value = one.name;
    name.maxLength = 80;
    name.dir = "auto";
    name.setAttribute("aria-label", t("spin.tag.rename", {name: one.name}));
    drop.title = t("spin.tag.delete", {name: one.name});
    drop.setAttribute("aria-label", drop.title);
    // The mix follows: an ingredient does not stay behind under a name that is gone.
    const become = (text) => {
      if (this.settled === name) return;
      this.settled = name;
      this.spin.retag(one, text);
      const {adding} = this, next = adding.parts.flatMap((other) => !same(other, one) ? [other] : text && !adding.parts.some((third) => third !== other && same(third, {...one, name: text})) ? [{...other, name: text}] : []);
      if (adding === this.dock) this.spin.apply({...this.spin.mix, parts: next}); else adding.parts = next;
      this.offer();
    };
    name.onkeydown = (event) => { if (event.isComposing) return; if (event.key === "Enter") name.blur(); if (event.key === "Escape") { event.stopPropagation(); name.value = one.name; name.blur(); } };
    name.onblur = () => { const text = name.value.trim(); if (text && text !== one.name) become(text); else name.value = one.name; };
    drop.onpointerdown = (event) => event.preventDefault();        // or leaving the name would save it first
    drop.onclick = () => become("");
    row.append(icon(one.kind), name, drop);
    return row;
  }
  /** Something the list does not have, in the listener's own words. */
  own(one) {
    const button = make("button", "spin-chip spin-own");
    button.append(icon("add"), make("span", "", t("spin.add.own", {text: one.name})));
    button.onclick = () => { $("spin-search").value = ""; if (one.kind !== "line") this.spin.tag(one); this.toggle(one); this.offer(); };
    return button;
  }
  async music(find) {
    const {adding: sheet, spin} = this, lists = sheet.lists ?? false, request = sheet.request = Symbol("music");
    for (const button of $("spin-kinds").children) button.setAttribute("aria-pressed", String((button.dataset.kind === "lists") === lists));
    let rows;
    try {
      rows = lists ? spin.page.playlists().filter((one) => one.songs.length && one.name.toLowerCase().includes(find)).map((one) => ({name: one.id, title: one.name, list: true, note: t("spin.songs.count", {count: one.songs.length})}))
        : (await spin.page.api(`/api/sessions?${new URLSearchParams({q: find, offset: 0, sort: "liked"})}`)).sessions.filter((one) => one.status === "complete").map((one) => ({name: one.id, title: one.title, list: false, note: one.caption || "", cover: one.cover}));
    } catch (error) { rows = []; }
    if (this.adding !== sheet || sheet.request !== request || sheet.tab !== "music") return;
    $("spin-offers").replaceChildren(...rows.map(({note, cover, ...one}) => {
      const part = {kind: "music", level: .3, ...one}, button = make("button", "spin-song"), words = make("span"), title = make("b", "", one.title);
      title.dir = "auto";
      words.append(title, make("small", "", note));
      const picture = make(cover ? "img" : "i");
      if (cover) { picture.src = cover; picture.alt = ""; picture.loading = "lazy"; }
      button.append(picture, words);
      button.setAttribute("aria-pressed", String(sheet.parts.some((other) => same(other, part))));
      button.onclick = () => this.toggle(part);
      return button;
    }), ...(rows.length ? [] : [make("p", "spin-note", t("spin.music.none"))]));
  }

  // ---- What was played ----
  /** What a song without words is called: its first ingredients and its place in the stream. */
  call(mix, place) {
    const names = mix.parts.slice(0, 3).map(nameOf).join(" · ");
    return names && `${names} #${place}`;
  }
  history() { this.raise("spin-history"); this.past(); }
  past() {
    const {spin} = this;
    $("spin-past").replaceChildren(...spin.songs.map((song, index) => ({song, index})).reverse().map(({song, index}) => {
      const row = make("div", "spin-song"), play = make("button", "spin-past-play"), words = make("span"), restore = make("button", "quiet", t("spin.restore"));
      const title = make("b", "", (index === spin.at && spin.page.active()?.song?.title) || song.version.song?.title || "…");
      title.dir = "auto";
      words.append(title, make("small", "", song.news.length ? song.news.map((one) => this.tell(one)).join(" · ") : song.mix.parts.map((one) => nameOf(one)).join(" · ")));
      play.append(words);
      play.setAttribute("aria-current", String(index === spin.at));
      play.onclick = () => { this.dismiss(); spin.replay(index); };
      restore.disabled = !changes(spin.mix, song.mix).length;
      restore.onclick = () => { this.dismiss(); spin.apply(structuredClone(song.mix)); };
      const video = make("button", "quiet", t("visuals.open"));
      video.title = t("visuals.open.title");
      video.disabled = song.status !== "complete";
      video.onclick = () => this.film(song);
      row.append(play, video, restore);
      return row;
    }));
  }

  /** A change in words: "Adding Electric guitar". */
  tell([verb, one]) { return t(`spin.now.${verb}`, {name: nameOf(one)}); }

  async saveClip() {
    const say = (text) => { $("spin-note").textContent = text; }, from = performance.now();
    this.dismiss();
    this.noted = this.spin.current;
    say(t("visuals.exporting", {percent: 0}));
    try {
      const saved = await this.spin.clip((done) => say(t("visuals.exporting", {percent: Math.floor(done * 100)})));
      if (!saved) { say(""); return; }
      const link = $("spin-clip-file");
      link.href = `/api/sessions/${saved.song.id}/video`;
      link.click();
      const took = (performance.now() - from) / 1000;
      say(t("visuals.done", {size: Math.max(1, Math.round(saved.bytes / 1e6)), time: `${Math.floor(took / 60)}:${String(Math.floor(took % 60)).padStart(2, "0")}`}));
    } catch (error) { say(t("visuals.failed", {error: error.message})); }
  }

  // ---- The page ----
  build() {
    const {spin} = this, {page} = spin;
    for (const tab of TABS) {
      const button = make("button");
      button.setAttribute("role", "tab");
      button.dataset.tab = tab;
      button.dataset.i18n = `spin.tab.${tab}`;
      button.textContent = t(button.dataset.i18n);
      button.onclick = () => { this.adding.tab = tab; $("spin-search").value = ""; this.offer(); };
      $("spin-tabs").append(button);
    }
    for (const button of $("spin-kinds").children) button.onclick = () => { this.adding.lists = button.dataset.kind === "lists"; this.offer(); };
    let typing;
    $("spin-search").oninput = () => { clearTimeout(typing); typing = setTimeout(() => this.offer(), this.adding?.tab === "music" ? 250 : 0); };
    $("spin-search").onkeydown = (event) => { if (event.key !== "Enter" || event.isComposing) return;
      clearTimeout(typing);
      this.offer();                       // what is offered is what was typed, however fast
      $("spin-offers").querySelector("button:not(.spin-order)")?.click();
    };
    const finish = () => { const sheet = this.sheet; sheet.done(); if (this.sheet === sheet) this.dismiss(); this.show(); };
    for (const id of ["spin-add", "spin-editor"]) { $(`${id}-done`).onclick = finish; $(`${id}-cancel`).onclick = () => this.cancel(); }
    for (const minutes of SLEEPS) {
      const button = make("button", "");
      button.dataset.minutes = minutes;
      button.onclick = () => { spin.sleep(minutes); this.cancel(); };
      $("spin-sleep").append(button);
    }
    $("spin-open").onclick = () => this.open();
    $("spin-close").onclick = () => this.place === "start" && spin.on ? this.go("player") : this.close();
    $("spin-name").onclick = () => this.go(this.place === "start" && spin.on ? "player" : "start");
    $("spin-save").onclick = () => spin.bookmark();
    // A button is pressed when the space bar comes up; here the space bar belongs to the player.
    addEventListener("keyup", (event) => { if (event.key === " " && this.place === "player" && !this.sheet && !this.hidden && !event.target.closest?.("input,summary,a")) event.preventDefault(); });
    document.addEventListener("keydown", (event) => {
      if (this.hidden || document.querySelector("dialog[open]")) return;
      // The first key only brings everything back, except the space bar, which also pauses.
      const drifted = this.alone;
      if (drifted) this.wake(); else this.touched();
      if (drifted && event.key !== " ") return;
      if (event.key === " " && this.place === "player" && !this.sheet && !event.target.closest?.("input,summary,a")) { event.preventDefault(); if (!event.repeat) page.toggle(); return; }
      if (event.key === "Tab") this.wake();
      if (event.key !== "Escape") return;
      if (this.sheet) this.cancel(); else if (this.bare) this.pure(false); else this.close();
    });
    $("spin-pure").onclick = () => this.pure(!this.bare);
    let still = "";
    $("spin").addEventListener("pointermove", (event) => {
      // Browsers also report a move when only the page under a resting pointer changed.
      const at = `${event.screenX},${event.screenY}`;
      if (at !== still) { still = at; this.wake(); }
    });
    for (const kind of ["pointerdown", "wheel", "input"]) $("spin").addEventListener(kind, () => this.wake(), {passive: true});
    // Escape leaves the whole screen before the page hears of it; seen again, the screen stays lit again.
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) this.pure(false); });
    document.addEventListener("visibilitychange", () => { if (this.bare && !document.hidden) this.stayLit(true); });
    $("spin-shade").onclick = () => this.cancel();
    $("spin-play").onclick = () => page.toggle();
    $("spin-next").onclick = () => spin.advance();
    $("spin-back").onclick = () => spin.back();
    $("spin-past-open").onclick = () => this.history();
    $("spin-sleep-open").onclick = () => this.raise("spin-sleep");
    $("spin-menu-open").onclick = () => this.raise("spin-menu");
    const rate = (value) => () => { const song = page.active(); if (song) page.rate(song.id, song.song?.rating === value ? 0 : value); };
    $("spin-like").onclick = rate(1);
    $("spin-dislike").onclick = rate(-1);
    $("spin-clip").onclick = () => this.saveClip();
    $("spin-video").onclick = () => this.film(spin.current);
    $("spin-liked").onchange = (event) => spin.setKeep(!event.target.checked);
    $("spin-stop").onclick = () => { spin.stop(); this.go("start"); };
    $("spin-bar").onclick = (event) => {
      if (!spin.on || !spin.position.frontier) return;
      const {left, width} = $("spin-bar").getBoundingClientRect(), part = within((event.clientX - left) / width);
      page.seek(document.dir === "rtl" ? 1 - part : part);
    };
    $("spin-volume").oninput = (event) => { page.volume.value = event.target.value; page.volume.dispatchEvent(new Event("input")); };
    calm.addEventListener?.("change", () => this.show());
    wide.addEventListener?.("change", () => this.lay());
  }

  /** Nothing to hear yet: the picture goes out of focus until there is. */
  waiting() { if (!this.hidden) $("spin").dataset.waiting = "true"; }
  /** Another song has begun. */
  changed() { if (this.noted && this.noted !== this.spin.current && !this.spin.clipping) { $("spin-note").textContent = ""; this.noted = null; } }

  time() {
    if (this.hidden) return;
    const {position, frontier} = this.spin.position, playing = this.spin.page.playing();
    $("spin-bar").style.setProperty("--played", `${frontier ? 100 * position / frontier : 0}%`);
    if ($("spin-play").getAttribute("aria-pressed") !== String(playing)) $("spin-play").setAttribute("aria-pressed", String(playing));
    const elapsed = clock(this.spin.heardFor), time = frontier ? `${clock(position)} / ${clock(frontier)}` : "";
    if ($("spin-time").textContent !== time) $("spin-time").textContent = time;
    if (this.place === "player" && this.spin.on && !this.spin.news.length && frontier && !this.spin.due && $("spin-sub").textContent !== elapsed) $("spin-sub").textContent = elapsed;
    const waiting = String(this.spin.on && (!frontier || this.spin.due && this.spin.position.state === "ended"));
    if ($("spin").dataset.waiting !== waiting) $("spin").dataset.waiting = waiting;
  }

  show() {
    const {spin} = this, {page, mix} = spin;
    $("spin-open").dataset.on = String(spin.on);
    // How far the next song is, on both Next buttons and in words once it was asked for.
    const ahead = !spin.on ? "" : spin.due ? "due" : spin.next?.audible ? "ready" : spin.next ? "writing" : "";
    for (const id of ["spin-next", "next"]) if ($(id).dataset.ahead !== ahead) $(id).dataset.ahead = ahead;
    const coming = spin.due ? spin.soon ? t("spin.next.in", {seconds: spin.soon}) : t("spin.next.due") : "";
    const line = coming || (spin.on ? [titleOf(mix), page.active()?.song?.title].filter(Boolean).join(" · ") : t("spin.line"));
    if ($("spin-line").textContent !== line) $("spin-line").textContent = line;
    if (this.hidden) return;
    // A Spin that has ended, or was left, goes back to the discs.
    if (this.place === "player" && !spin.on && !spin.busy && !this.sheet) { this.go("start"); return; }
    const player = this.place === "player", active = spin.on ? page.active() : null, song = spin.on ? spin.current : null;
    const {frontier} = spin.position;
    $("spin-name").textContent = player ? titleOf(mix) : t("spin.pick");
    const news = spin.news.length ? this.tell(spin.news[Math.floor(Date.now() / 2500) % spin.news.length]) : "";
    $("spin-sub").dataset.fault = String(Boolean(spin.fault) && !player);
    $("spin-sub").textContent = !player ? spin.fault || (!spin.on && !page.ready() ? t("spin.unready") : t(spin.paid ? "spin.intro.paid" : "spin.intro"))
      : coming ? coming : news ? (spin.next?.audible ? t("spin.next.ready") : news) : !frontier ? t("spin.remixing") : clock(spin.heardFor);
    $("spin-save").hidden = !player;
    $("spin-save").setAttribute("aria-pressed", String(spin.bookmarked() >= 0));
    this.time();
    if (!this.plain) {
      this.swirl.centre = this.bare ? .5 : wide.matches ? .46 : .42;
      if (player) this.swirl.show(lookOf(mix));
      this.swirl.run(player, calm.matches);
    }
    if (!player) {
      const usable = spin.on || page.ready();      // the model may be ready only after this was opened
      for (const button of $("spin-discs").querySelectorAll(".spin-disc-button")) button.disabled = !usable;
      return;
    }
    this.pills();
    $("spin-title").textContent = song ? active?.song?.title || song.version.song?.title || "" : "";
    $("spin-like").setAttribute("aria-pressed", String(active?.song?.rating > 0));
    $("spin-dislike").setAttribute("aria-pressed", String(active?.song?.rating < 0));
    $("spin-back").disabled = spin.at < 1;
    $("spin-caption").textContent = song?.recipe.caption || "";
    $("spin-lyrics").textContent = song ? song.recipe.lyrics.replace(/^\[.*\]\n?/gm, "").trim() : "";
    $("spin-about").hidden = !song;
    $("spin-clip").disabled = !spin.clippable();
    $("spin-video").disabled = song?.status !== "complete";
    $("spin-liked").checked = !spin.keep;
    $("spin-volume").value = page.volume.value;
    if (this.docked) {
      const listed = JSON.stringify([spin.songs.map((one) => [one.id, one.version.song?.title, one.status]), spin.at, active?.song?.title, mix, language]);
      if (this.listed !== listed) { this.listed = listed; this.past(); }
    }
    const left = spin.until ? Math.max(1, Math.ceil((spin.until - Date.now()) / 60000)) : 0;
    $("spin-left").textContent = left ? String(left) : "";
    $("spin-sleep-open").setAttribute("aria-pressed", String(left > 0));
    for (const button of $("spin-sleep").querySelectorAll("[data-minutes]")) button.textContent = Number(button.dataset.minutes) ? t("spin.sleep.minutes", {count: button.dataset.minutes}) : t("spin.sleep.off");
  }
}
