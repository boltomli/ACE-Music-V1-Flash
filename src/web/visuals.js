// Music videos of a library song: choose themes, watch them with the song, save an MP4.
// Everything is drawn from the song by the graphics card (visuals-gl.js); no video model runs.
import {serverText, t} from "/i18n.js";
import {SHORTEST, STILL_SECONDS, Steps, cutsOf, indexAt, insert, moveStart, planClips, planMedia, readEdit, remove, reorder, replace, shown, split} from "/visuals-edit.js";
import {Film, PALETTES, RATIOS, frameSize} from "/visuals-gl.js";
import {ACCEPTED, Media, addFile} from "/visuals-media.js";
import {SHAPES} from "/pictures.js";
import {choose, clipsOf} from "/visuals-pictures.js";
import {clock, factsLine, highlight, megabytes, readSong, writeVideo} from "/visuals-song.js";
import {ENDING, THEMES} from "/visuals-themes.js";
import {Timeline} from "/visuals-timeline.js";

const $ = (id) => document.getElementById(id);
const LARGEST = 1440;       // the shorter side of the preview, in pixels, on the sharpest screens
const SMOOTH = 11;          // milliseconds a frame may take to draw while the film plays
const DETAIL = {720: 1.5, 1080: 1.25};   // the file's scenes are drawn larger and brought down, for clean edges
const HELP = ["play", "replace", "length", "cut", "order", "media", "range", "zoom", "undo"];
const SHUFFLED = 5;         // themes in a random mix
const SPRITE = 8;           // pictures in a row of visuals-themes.jpg

/** Different themes in random order. */
export function shuffled(ids, count, random = Math.random) {
  const left = [...ids], out = [];
  while (left.length && out.length < count) out.push(...left.splice(Math.floor(random() * left.length), 1));
  return out;
}

/** Where a theme's picture is in visuals-themes.jpg. */
export function thumbOf(id) {
  const i = THEMES.findIndex((theme) => theme.id === id);
  return `${(i % SPRITE) / (SPRITE - 1) * 100}% ${Math.floor(i / SPRITE) / (Math.ceil(THEMES.length / SPRITE) - 1) * 100}%`;
}

export class Visuals {
  /** `setup(song)` opens the cover window, where the picture model is downloaded. */
  constructor({onOpen, setup, onClose, problem} = {}) {
    Object.assign(this, {onOpen, setup, onClose, problem});
    this.picks = [THEMES[0].id];
    this.position = 0;
    this.scale = 1;
    this.files = [];
    this.buildPanel();
    this.buildEditor();
    $("visuals-close").onclick = () => this.close();
    $("visuals-play").onclick = () => this.toggle();
    $("visuals-view").onclick = () => this.toggle();
    $("visuals-export").onclick = () => this.job ? this.job.abort() : this.export();
    $("visuals-shuffle").onclick = () => { this.picks = shuffled(THEMES.map(({id}) => id), SHUFFLED); this.picked(); };
    $("visuals-style").onchange = () => { this.style = $("visuals-style").value || null; if (this.film) { this.film.style = this.style; this.show(); this.save(); } };
    $("visuals-facts").onchange = () => { if (!this.film) return; this.film.facts = this.facts(); this.film.drawCards(); this.show(); };
    $("visuals-length").onchange = () => { if (!this.song) return; this.cutTo(); this.commit(); this.seek(this.range.from); };
    $("visuals-name").oninput = () => {
      if (!this.film) return;
      this.film.title = $("visuals-name").value.trim();
      this.film.drawCards();
      if (!this.playing && this.song) { this.position = this.range.from + (this.range.to - this.range.from <= 60 ? 1.2 : 2.8); this.show(); }   // where the title stands
    };
    $("visuals-generate").onclick = () => this.setup?.(this.opened, {video: true, look: true, shape: SHAPES[this.ratio]});
    $("visuals-fill").onclick = () => this.fill();
    $("visuals-wave").onkeydown = (event) => {
      const step = {ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5}[event.key];
      if (step && this.song) { event.preventDefault(); event.stopPropagation(); this.seek(this.now() + step); }
    };
    // Pictures drawn or chosen in the cover window belong to this film too.
    $("pictures").addEventListener("close", () => this.refreshPictures());
    addEventListener("keydown", (event) => this.key(event));
    // A button is pressed when the space bar comes up.
    addEventListener("keyup", (event) => { if (event.key === " " && this.takesKeys(event)) event.preventDefault(); });
    // A list or a box chosen with the mouse gives the space bar back to the player.
    $("visuals").addEventListener("pointerdown", () => { this.pointed = true; }, true);
    $("visuals").addEventListener("keydown", () => { this.pointed = false; }, true);
    $("visuals").addEventListener("change", ({target}) => { if (this.pointed && target.matches("select,[type=checkbox]")) target.blur(); });
    new ResizeObserver(() => { clearTimeout(this.fitting); this.fitting = setTimeout(() => this.fit(), 150); }).observe($("visuals-view"));
    addEventListener("pagehide", () => this.saveNow(true));
  }

  takesKeys(event) { return !$("visuals").hidden && !document.querySelector("dialog[open]") && !event.target.matches?.("input,select,textarea"); }

  /** The space bar always plays or pauses here, whichever button was used last. */
  key(event) {
    if (!this.takesKeys(event) || event.isComposing) return;
    const command = event.metaKey || event.ctrlKey, key = event.key.toLowerCase();
    let act = null;
    if (command) act = key === "z" ? () => this.step(event.shiftKey ? 1 : -1) : key === "y" ? () => this.step(1) : null;
    else if (event.altKey) return;
    else act = {
      " ": () => { if (!event.repeat) this.toggle(); },
      escape: () => { if (this.selected) this.select(null); else this.close(); },
      s: () => this.split(), delete: () => this.removeClip(), backspace: () => this.removeClip(),
      arrowleft: () => this.song && this.seek(this.now() - (event.shiftKey ? 5 : 1)), arrowright: () => this.song && this.seek(this.now() + (event.shiftKey ? 5 : 1)),
      home: () => this.song && this.seek(this.range.from), end: () => this.song && this.seek(this.range.to),
    }[key];
    if (act) { event.preventDefault(); act(); }
  }

  // ---- the choices beside the picture ----

  buildPanel() {
    const button = (text, act) => Object.assign(document.createElement("button"), {type: "button", textContent: text, onclick: act});
    // Texts carry their key, so a change of the page's language reaches them too.
    const label = (kind, key, settings) => {
      const node = Object.assign(document.createElement(kind), settings, {textContent: t(key)});
      node.dataset.i18n = key;
      return node;
    };
    $("visuals-ratio").replaceChildren(...Object.keys(RATIOS).map((ratio) => {
      const choice = button(ratio, () => { this.ratio = ratio; this.mark(); this.fit(); this.showPictures(); this.save(); });
      choice.dataset.ratio = ratio; choice.dir = "ltr";
      return choice;
    }));
    this.ratio = "16:9";
    this.palette = null;
    $("visuals-palettes").replaceChildren(...[null, ...Object.keys(PALETTES)].map((name) => {
      const choice = button("", () => {
        this.palette = name; this.mark();
        if (this.film) { this.film.palette = name; this.show(); this.save(); }
      });
      choice.dataset.palette = name || "";
      if (!name) choice.append(label("span", "visuals.colors.own"));
      else {
        choice.title = t(`visuals.palette.${name}`);
        choice.setAttribute("aria-label", choice.title);
        choice.dataset.i18nAttr = `title:visuals.palette.${name};aria-label:visuals.palette.${name}`;
        choice.append(...PALETTES[name].map((color) => { const chip = document.createElement("i"); chip.style.background = color; return chip; }));
      }
      return choice;
    }));
    const groups = new Map();
    THEMES.forEach((theme) => {
      if (!groups.has(theme.group)) {
        const title = label("h3", `visuals.group.${theme.group}`);
        const grid = Object.assign(document.createElement("div"), {className: "visuals-grid"});
        $("visuals-themes").append(title, grid);
        if (theme.group === "own") {
          const draw = Object.assign(label("button", "visuals.pictures.draw"), {id: "visuals-draw", type: "button", onclick: () => this.drawPictures()});
          $("visuals-themes").append(draw, Object.assign(label("p", "visuals.pictures.hint"), {id: "visuals-draw-note", className: "hint"}));
        }
        groups.set(theme.group, grid);
      }
      const tile = button("", () => this.pick(theme.id)), picture = document.createElement("i"), order = document.createElement("b");
      picture.style.backgroundPosition = thumbOf(theme.id);
      tile.dataset.theme = theme.id;
      tile.append(picture, label("span", `visuals.theme.${theme.id}`), order);
      groups.get(theme.group).append(tile);
    });
    this.mark();
  }

  /** Show what is chosen. */
  mark() {
    // Once a person cuts the film themselves, the panel is about one clip and not about an order.
    const one = this.song && (this.selected || this.edited) ? this.clips[this.aimed()].theme : null;
    for (const tile of $("visuals-themes").querySelectorAll("button[data-theme]")) {
      const place = one ? (tile.dataset.theme === one ? 0 : -1) : this.picks.indexOf(tile.dataset.theme);
      tile.setAttribute("aria-pressed", place >= 0);
      tile.lastChild.textContent = !one && place >= 0 && this.picks.length > 1 ? place + 1 : "";
    }
    for (const choice of $("visuals-ratio").children) choice.setAttribute("aria-pressed", choice.dataset.ratio === this.ratio);
    for (const choice of $("visuals-palettes").children) choice.setAttribute("aria-pressed", choice.dataset.palette === (this.palette || ""));
  }

  pick(id) {
    if (this.song && (this.selected || this.edited)) { this.put({theme: id}); return; }
    const place = this.picks.indexOf(id);
    if (place < 0) this.picks.push(id);
    else if (this.picks.length > 1) this.picks.splice(place, 1);
    this.picked(place < 0 ? id : null);
  }

  /** The themes changed: plan the film again, and show the new one where it comes in. */
  picked(added = this.picks[0]) {
    if (!this.song) { this.mark(); return; }
    this.edited = false;
    this.selected = this.fresh = null;
    this.clips = planClips(this.song, this.picks, this.range);
    this.commit();
    const cut = this.film.cuts.find(({theme}) => theme === added), {from, to} = this.range, short = to - from <= 60;
    if (cut && !this.playing) this.position = Math.min(to - (short ? 2.5 : 6), Math.max(from + (short ? 2.8 : 6.5), cut.time + 3));
    this.show();
  }

  /** The whole song, or its best part of the chosen length. Cuts made by hand stay where they are. */
  cutTo() {
    const length = Number($("visuals-length").value) || 0;
    this.range = length ? highlight(this.song, length) : {from: 0, to: this.song.duration};
    if (!this.edited) this.clips = planClips(this.song, this.picks, this.range);
  }

  /** What made the song, for the line at the foot of the picture; empty when switched off or unknown. */
  facts() {
    return $("visuals-facts").checked ? factsLine(this.made, this.song?.duration) : "";
  }

  // ---- the song ----

  shows(id) { return !$("visuals").hidden && this.id === id; }

  /** `choice` is what the Visuals tab has chosen already: themes, shape and length. */
  async open(song, choice) {
    if (choice) { if (choice.picks) this.picks = [...choice.picks]; this.ratio = choice.ratio; $("visuals-length").value = choice.length; this.mark(); }
    this.close(false);
    const id = this.id = song.id;
    this.opened = song;
    $("visuals-title").textContent = $("visuals-name").value = song.song?.title || "";
    this.from = document.activeElement;
    $("visuals").hidden = false;
    document.body.classList.add("studio-open");
    $("visuals-close").focus({preventScroll: true});
    this.onOpen?.();
    if (location.hash !== `#video=${id}`) history.replaceState(null, "", `#video=${id}`);
    const canvas = document.createElement("canvas");
    $("visuals-view").replaceChildren(canvas);
    try { this.film = new Film(canvas); } catch (error) {
      this.status(error.message === "WebGL 2" ? t("visuals.no_webgl") : error.message);
      return;
    }
    this.film.title = song.song?.title?.trim() || "";
    this.film.palette = this.palette;
    this.film.style = this.style || null;
    this.film.source = (cut) => this.media?.source(cut) || null;
    this.film.prepare = (time) => this.media?.prepare(this.film.cuts, time);
    this.media = new Media(() => { if (!this.playing) this.show(); });
    this.scale = 1;
    this.fit();
    canvas.addEventListener("webglcontextlost", () => {
      if (this.id !== id || !this.film) return;
      this.pause();
      $("visuals-play").disabled = $("visuals-export").disabled = true;
      this.status(t("visuals.lost"));
    });
    this.status(t("visuals.reading"));
    try {
      const saved = fetch(`/api/sessions/${id}/video?info=1`).then((response) => response.json()).catch(() => ({}));
      const cuts = fetch(`/api/sessions/${id}/video/edit`).then((response) => response.ok ? response.json() : {}).catch(() => ({}));
      const read = await readSong(song, this.film.widest);
      if (this.id !== id) return;
      this.recording = read.recording;
      this.film.setSong(read.measured, read.model);
      this.made = read.made;
      await this.film.ready;
      this.cover = song.song?.cover;
      this.pictures = await this.readPictures().catch(() => null);
      if (this.id !== id) return;
      await this.showPictures();
      if (this.id !== id) return;
      const edit = readEdit((await cuts).edit, read.measured.duration);
      if (this.id !== id) return;
      // Themes Spin suggests do not replace a film somebody has worked on.
      if (choice?.suggested && edit) choice = null;
      this.song = read.measured;
      this.restore(edit, choice);
      this.film.facts = this.facts();
      this.film.drawCards();
      this.position = Math.min(this.range.from + 8, (this.range.from + this.range.to) / 2);
      $("visuals-play").disabled = $("visuals-export").disabled = this.lost();
      $("visuals-wave").setAttribute("aria-valuemax", Math.round(read.measured.duration));
      this.status(this.lost() ? t("visuals.lost") : "");
      this.show();
      if (!this.lost()) this.scale = Math.max(0.45, Math.min(1, Math.sqrt(SMOOTH / this.cost())));
      this.position = this.range.from;
      this.timeline.render();
      if (choice && edit?.edited) this.tell(t("visuals.again"));
      this.showSaved((await saved).video);
    } catch (error) { if (this.id === id) this.status(error.message); }
  }

  // ---- the song's own pictures, for the themes made of them ----

  async readPictures(body, path = "") {
    const response = await fetch(`/api/sessions/${this.id}/pictures${path}`, body && {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});
    const reply = await response.json();
    if (!response.ok) throw new Error(serverText(reply.error));
    return reply;
  }

  async refreshPictures() {
    const {id} = this;
    if (!this.song || this.job) return;
    try {
      const [pictures, song] = await Promise.all([this.readPictures(), fetch(`/api/sessions/${id}`).then((response) => response.json())]);
      if (this.id !== id) return;
      this.pictures = pictures;
      this.cover = song.song?.cover || this.cover;
      if (!this.job) await this.showPictures();
    } catch { /* the pictures already shown stay */ }
  }

  /** Lay the video model's clips out along the song, as a step that can be taken back. */
  fill() {
    const clips = clipsOf(this.pictures?.pictures || [], this.ratio);
    if (!this.song || this.job || !clips.length) return;
    this.clips = planMedia(this.song, clips, this.range);
    this.edited = true;
    this.selected = this.fresh = null;
    this.commit();
    this.seek(this.now());
  }

  /** Load the pictures that suit the film's shape. Those already shown stay when one does not load. */
  async showPictures() {
    const {film, id} = this;
    if (!film) return;
    const urls = choose(this.pictures?.pictures || [], {"16:9": 1, "9:16": -1}[this.ratio] || 0, this.cover);
    const key = urls.join();
    if (key !== this.pictured) {
      const images = (await Promise.all(urls.map(async (url) => { const image = new Image(); image.src = url; try { await image.decode(); return image; } catch { return null; } }))).filter(Boolean);
      if (this.id !== id || this.film !== film) return;
      this.pictured = key;
      film.setPictures(images);
      this.show();
    }
    this.showShelf();
    this.followPictures();
  }

  /** The button under the picture themes, and the next look at a drawing that is running. */
  followPictures() {
    clearTimeout(this.drawing);
    const state = this.pictures, running = Boolean(state && state.status !== "idle"), note = $("visuals-draw-note");
    $("visuals-draw").dataset.i18n = running ? "pictures.stop" : "visuals.pictures.draw";
    $("visuals-draw").textContent = t($("visuals-draw").dataset.i18n);
    delete note.dataset.i18n;
    if (running) note.textContent = state.status === "waiting" ? t("pictures.waiting") : t(state.kind === "video" ? "clips.drawing" : "pictures.drawing", {n: Math.min(state.done + 1, state.total), total: state.total});
    else if (state?.error) note.textContent = t("pictures.failed", {error: serverText(state.error.replace(/^The (picture|video) could not be drawn: /, ""))});
    else { note.dataset.i18n = "visuals.pictures.hint"; note.textContent = t("visuals.pictures.hint"); }
    if (!running || $("visuals").hidden) return;
    const {id} = this;
    this.drawing = setTimeout(async () => {
      try {
        const next = await this.readPictures();
        if (this.id !== id) return;
        this.pictures = next;
        await this.showPictures();
      } catch { this.followPictures(); }
    }, 900);
  }

  async drawPictures() {
    if (!this.song || this.job) return;
    const {id} = this;
    try {
      if (this.pictures && this.pictures.status !== "idle") this.pictures = await this.readPictures({}, "/cancel");
      else {
        const response = await fetch("/api/pictures");
        if (!response.ok) throw new Error(t("error.request", {status: response.status}));
        const overview = await response.json();
        if (this.id !== id) return;
        if (!overview.supported || !overview.engine || !overview.models.some((model) => model.installed && !model.video)) { this.setup?.(this.opened); return; }
        const shape = {"16:9": "wide", "9:16": "tall"}[this.ratio] || "square", style = this.pictures?.pictures[0]?.style;
        this.pictures = await this.readPictures({count: 6, shape, ...style && {style}});
        if (!this.picks.some((pick) => THEMES.find((theme) => theme.id === pick).group === "own")) { this.picks = ["still"]; this.picked("still"); }
      }
      if (this.id === id) await this.showPictures();
    } catch (error) {
      // A TypeError is a fetch that reached nobody.
      if (this.id === id) $("visuals-draw-note").textContent = error instanceof TypeError ? t("error.service_gone") : error.message;
    }
  }

  close(leave = true) {
    this.job?.abort();
    this.saveNow();
    clearTimeout(this.drawing);
    this.pictures = this.pictured = this.cover = null;
    this.pause();
    this.id = this.song = this.recording = this.range = this.made = null;
    this.clips = this.steps = this.selected = this.fresh = this.held = null;
    this.edited = this.resumes = false;
    this.files = [];
    this.media?.close();
    this.media = null;
    this.closeLibrary();
    this.timeline.zoom = 1;
    this.showEditor();
    this.position = 0;
    this.film?.close();
    this.film = null;
    $("visuals-view").replaceChildren();
    $("visuals-play").disabled = $("visuals-export").disabled = true;
    $("visuals-saved").hidden = true;
    $("visuals").hidden = true;
    this.status("");
    document.body.classList.remove("studio-open");
    if (leave) this.onClose?.();
    if (leave) this.from?.focus?.({preventScroll: true});
    if (leave && location.hash.startsWith("#video=")) history.replaceState(null, "", location.pathname + location.search);
  }

  status(text) { clearTimeout(this.telling); $("visuals-status").textContent = text; }

  /** Say something for a few seconds. */
  tell(text) { this.status(text); this.telling = setTimeout(() => this.status(""), 4500); }

  // ---- playing ----

  now() {
    if (!this.playing) return this.position;
    const heard = this.context.currentTime - this.began - (this.context.outputLatency || this.context.baseLatency || 0);
    return Math.max(this.range.from, Math.min(this.range.to, this.position + heard));
  }

  /** The graphics card stopped drawing; only opening the page again helps. */
  lost() { return Boolean(this.film?.gl.isContextLost()); }

  toggle() { if (this.song && !this.job && (this.playing || !this.lost())) this.playing ? this.pause() : this.play(); }

  async play() {
    this.onOpen?.();   // only one player sounds at a time
    this.context ||= new AudioContext({latencyHint: "playback"});
    await this.context.resume();
    if (!this.song || this.playing || this.job) return;
    if (this.position >= this.range.to - 0.05 || this.position < this.range.from) this.position = this.range.from;
    const source = this.source = new AudioBufferSourceNode(this.context, {buffer: this.recording});
    source.connect(this.context.destination);
    source.onended = () => { this.pause(); this.position = this.range?.to || 0; };
    this.began = this.context.currentTime;
    source.start(0, this.position, this.range.to - this.position);
    this.playing = true;
    if (this.film.scale !== this.scale) this.film.rescale(this.scale);
    this.times = [];
    this.last = 0;
    $("visuals-play").dataset.icon = "pause";
    this.drawn = requestAnimationFrame((time) => this.frame(time));
  }

  pause() {
    if (!this.playing) return;
    this.position = this.now();
    this.playing = false;
    cancelAnimationFrame(this.drawn);       // or a seek would leave this loop running beside its own
    this.source.onended = null;
    this.source.stop();
    $("visuals-play").dataset.icon = "play";
    if (this.film && !this.lost()) { if (this.film.scale !== 1) this.film.rescale(1); this.show(); }   // a picture that stands still is drawn in full
  }

  seek(time) {
    if (this.job) return;
    const playing = this.playing;
    this.pause();
    this.position = Math.max(this.range.from, Math.min(this.range.to - 0.1, time));
    if (playing) this.play(); else this.show();
  }

  frame(time) {
    if (!this.playing) return;
    this.drawn = requestAnimationFrame((next) => this.frame(next));
    this.show();
    // Draw fewer pixels when the graphics card cannot keep up. The file is not affected.
    if (this.last && !document.hidden) this.times.push(time - this.last);
    this.last = time;
    if (this.times.length < 90) return;
    const middle = this.times.sort((a, b) => a - b)[45], {film} = this;
    this.times = [];
    if (middle > 24 && film.scale > 0.45 && this.cost() > SMOOTH) film.rescale(this.scale = Math.max(0.45, film.scale - 0.15));
  }

  /** Milliseconds to draw one frame, including the graphics card's part. */
  cost() {
    const {gl} = this.film, pixel = new Uint8Array(4), from = performance.now();
    for (let i = 0; i < 3; i++) { this.film.draw(this.now()); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); }
    return (performance.now() - from) / 3;
  }

  /** Draw as many pixels as the screen shows. */
  fit() {
    const view = $("visuals-view"), {film} = this;
    if (!film || this.job || !view.clientWidth) return;
    const [width, height] = frameSize(this.ratio, 720), room = Math.min(view.clientWidth / width, view.clientHeight / height) * (devicePixelRatio || 1);
    const short = Math.round(Math.max(360, Math.min(LARGEST, 720 * room)));
    if (film.short === short && film.ratio === this.ratio) return;
    film.resize(this.ratio, short, this.playing ? this.scale : 1);
    if (this.song) this.show();
  }

  show() {
    if (!this.song || this.job) return;
    try {
      this.media.follow(this.film.cuts, this.now(), this.playing);
      this.film.draw(this.now());
    } catch (error) { this.playing = this.playing && (this.pause(), false); this.status(error.message); }
    this.timeline.paint();
    this.follow();
  }

  // ---- cutting ----

  buildEditor() {
    this.timeline = new Timeline({
      state: () => ({song: this.song, clips: this.clips, range: this.range, selected: this.selected, time: this.now(), playing: this.playing, still: Boolean(this.job)}),
      look: (clip) => this.look(clip),
      act: {
        seek: (time, done) => this.scrub(time, done),
        select: (id, go) => { this.select(id); if (go) this.seek(this.entry()?.start ?? 0); },
        edge: (id, time, done) => this.shape((clips) => moveStart(clips, clips.findIndex((clip) => clip.id === id), time, this.range), done, (clips) => clips.find((clip) => clip.id === id)?.time),
        trim: (range, done) => this.trim(range, done),
        order: (id, place) => this.change(reorder(this.clips, this.clips.findIndex((clip) => clip.id === id), place, this.range), id),
        drop: (event, time) => this.drop(event, time),
      },
    });
    const click = (id, act) => { $(id).onclick = act; };
    click("visuals-split", () => this.split());
    click("visuals-remove", () => this.removeClip());
    click("visuals-undo", () => this.step(-1));
    click("visuals-redo", () => this.step(1));
    click("visuals-target-done", () => { if (this.selected) this.select(null); else this.picked(null); });
    click("visuals-help-open", () => this.help());
    click("visuals-add", () => $("visuals-files").click());
    click("visuals-library", () => this.library ? this.closeLibrary() : this.openLibrary());
    click("visuals-library-more", () => this.readLibrary());
    $("visuals-files").accept = ACCEPTED;
    $("visuals-files").onchange = async ({target}) => { const files = [...target.files]; target.value = ""; for (const media of await this.keep(files)) await this.put({media}); };
    $("visuals-clip-start").onchange = ({target}) => { const entry = this.entry(); if (entry && target.value) this.change(moveStart(this.clips, entry.index, Number(target.value), this.range), entry.clip.id); this.showEditor(); };
    $("visuals-clip-length").onchange = ({target}) => {
      const entry = this.entry(), end = entry?.start + Math.max(SHORTEST, Number(target.value));
      if (entry && target.value) {
        if (entry.end < this.range.to - 1e-6) this.change(moveStart(this.clips, entry.index + 1, end, this.range), entry.clip.id);
        else this.trim({from: this.range.from, to: Math.min(this.song.duration, Math.max(this.range.from + 2, end))}, true);   // the last clip ends with the film
      }
      this.showEditor();
    };
    const set = (value) => { const {index, clip} = this.entry(); this.change(this.clips.with(index, {...clip, ...value}), clip.id); };
    $("visuals-clip-join").onchange = ({target}) => set({hard: target.value === "hard" || undefined});
    $("visuals-clip-fit").onchange = ({target}) => set({fit: target.value || undefined});
    $("visuals-help").addEventListener("click", (event) => { if (event.target === $("visuals-help")) event.target.close(); });
  }

  help() {
    $("visuals-help").querySelector("dl").replaceChildren(...HELP.flatMap((name) => ["dt", "dd"].map((kind) => Object.assign(document.createElement(kind), {textContent: t(`visuals.help.${name}${kind === "dt" ? "" : ".how"}`)}))));
    $("visuals-help").showModal();
  }

  look(clip) {
    if (clip.media) return {name: clip.media.name || t("visuals.media"), image: clip.media.kind === "image" ? clip.media.url : this.media?.known.get(clip.media.url)?.poster};
    if (clip.theme === ENDING.id) return {name: t("visuals.clip.ending"), image: "/logo.jpg"};
    return {name: t(`visuals.theme.${clip.theme}`), position: thumbOf(clip.theme)};
  }

  /** The chosen clip with its start and end inside the film, or null. */
  entry() { return this.song && this.selected ? shown(this.clips, this.range).find(({clip}) => clip.id === this.selected) || null : null; }
  /** The clip a theme from the panel would go to: the chosen one, or the one on screen. */
  aimed() { const at = this.clips.findIndex((clip) => clip.id === this.selected); return at >= 0 ? at : indexAt(this.clips, this.now()); }

  select(id) {
    this.fresh = null;
    if (!this.song || this.job && id) return;
    this.selected = id;
    this.showEditor();
  }

  /** Cuts made by hand: keep them as a step, with `id` chosen. */
  change(clips, id = this.selected) {
    if (!clips || this.job) return false;
    this.clips = clips;
    this.edited = true;
    this.selected = id;
    this.commit();
    this.show();
    return true;
  }

  /** A change that follows the pointer; it becomes a step when `done`. */
  shape(make, done, at) {
    this.held ||= this.clips;
    this.clips = make(this.held);
    this.edited = true;
    const time = at(this.clips);
    if (!this.playing && time !== undefined) this.position = Math.min(this.range.to - 0.05, time);
    if (done) { this.held = null; this.commit(); } else this.apply();
    this.show();
  }

  trim(range, done) {
    if (this.job) return;
    const moved = range.from !== this.range.from ? range.from : range.to - 0.1;
    const playing = this.playing;
    if (playing) this.pause();
    this.resumes ||= playing;
    this.range = range;
    $("visuals-length").value = "custom";
    this.position = Math.max(range.from, Math.min(range.to - 0.1, moved));
    if (done) this.commit(); else this.apply();
    this.show();
    if (done && this.resumes) { this.resumes = false; this.play(); }
  }

  split() {
    if (!this.song || this.job) return;
    const time = this.now(), clips = split(this.clips, time, this.range);
    if (!clips) { this.tell(t("visuals.split.short")); return; }
    this.fresh = null;
    this.change(clips, clips[indexAt(clips, time)].id);
  }

  removeClip() {
    const entry = this.entry();
    if (!entry || shown(this.clips, this.range).length < 2) return;
    this.fresh = null;
    this.change(remove(this.clips, entry.index), null);
  }

  /** Show a theme, a picture or a video: in the chosen clip, or laid down where the film stands. */
  async put(what, at = null) {
    if (!this.song || this.job) return;
    if (at === null && (!this.selected || this.fresh)) {
      if (what.theme && !this.fresh) { this.change(replace(this.clips, this.aimed(), what), null); return; }
      // One after another: the next goes behind the one just laid down.
      const from = this.fresh ? this.entry()?.end ?? this.now() : this.now();
      if (this.range.to - from < 0.8) { this.tell(t("visuals.media.full")); return; }
      await this.lay(what, from);
      return;
    }
    const index = at === null ? this.aimed() : at, {id} = this.clips[index];
    this.fresh = null;
    this.change(replace(this.clips, index, what), id);
    if (!this.playing) this.seek(this.entry()?.start ?? this.now());
  }

  async lay(what, from) {
    const {id, media} = this;
    let length = STILL_SECONDS;
    if (what.media?.kind === "video") {
      try { length = (await media.file(what.media)).length || length; } catch (error) { this.tell(error.message); return; }
      if (this.id !== id || this.job) return;
    }
    const laid = insert(this.clips, what, from, length, this.range), added = laid.clips[laid.index].id;
    this.fresh = added;
    this.change(laid.clips, added);
    if (!this.playing) this.seek(from);
  }

  /** What the clips are now, without keeping it as a step. */
  apply() {
    const {film, media} = this;
    film.range = this.range;
    film.cuts = cutsOf(this.song, this.clips, this.range);
    this.showEditor();
    if (!film.cuts.some((cut) => cut.media)) { media.load([]); film.keepMedia([]); return; }
    media.load(film.cuts).then((error) => {
      if (this.film !== film || !this.song) return;
      film.keepMedia(film.cuts);
      this.timeline.render();
      if (!this.playing) this.show();
      if (error) this.tell(error.message);
    });
  }

  snapshot() { return {clips: this.clips, range: this.range, picks: this.picks, edited: Boolean(this.edited), length: $("visuals-length").value}; }

  commit() {
    if (this.steps) { if (this.steps.add(this.snapshot())) this.save(); } else this.steps = new Steps(this.snapshot());
    this.apply();
  }

  step(by) {
    const state = this.job ? null : this.steps?.move(by);
    if (!state) return;
    this.take(state);
    this.selected = this.clips.some(({id}) => id === this.selected) ? this.selected : null;
    this.fresh = null;
    this.apply();
    this.save();
    this.seek(this.now());
  }

  take({clips, range, picks, edited, length}) {
    Object.assign(this, {clips, range, picks, edited: Boolean(edited)});
    $("visuals-length").value = length;
    if ($("visuals-length").selectedIndex < 0) $("visuals-length").value = "custom";
  }

  /** Begin with the cuts saved with the song. New choices from the Visuals tab come on top, as a step to take back. */
  restore(edit, choice) {
    this.files = (edit?.files || []).filter((file) => typeof file?.url === "string" && file.url.startsWith(`/api/sessions/${this.id}/video/media?file=`) && ["image", "video"].includes(file.kind));
    const wanted = $("visuals-length").value;
    if (edit) {
      if (!edit.picks.length) edit.picks = this.picks;
      if (choice) edit.picks = [...edit.picks];
      const {picks} = this;
      this.take(edit);
      if (!choice) {
        if (RATIOS[edit.ratio]) this.ratio = edit.ratio;
        this.palette = this.film.palette = PALETTES[edit.palette] ? edit.palette : null;
        $("visuals-style").value = edit.style || "";
        this.style = this.film.style = $("visuals-style").value || null;
        this.fit();
        this.showPictures();
      }
      this.steps = new Steps(this.snapshot());
      if (!choice) { this.apply(); return; }
      this.picks = picks;
      this.edited = false;
      $("visuals-length").value = wanted;
    } else if (wanted === "custom") $("visuals-length").value = "0";
    this.cutTo();
    const clips = choice?.clips ? clipsOf(this.pictures?.pictures || [], this.ratio) : [];
    if (clips.length) { this.clips = planMedia(this.song, clips, this.range); this.edited = true; }
    this.steps ? this.steps.add(this.snapshot()) : this.steps = new Steps(this.snapshot());
    this.apply();
    if (clips.length) this.save();
  }

  /** Keep the cuts with the song, a moment after the last change. */
  save() {
    if (!this.song || !this.steps) return;
    clearTimeout(this.saving);
    this.unsaved = true;
    this.saving = setTimeout(() => this.saveNow(), 500);
  }

  saveNow(leaving = false) {
    if (!this.unsaved || !this.song) return;
    this.unsaved = false;
    clearTimeout(this.saving);
    const {id} = this, body = JSON.stringify({version: 1, ...this.snapshot(), ratio: this.ratio, palette: this.palette, style: this.style || null, files: this.files});
    fetch(`/api/sessions/${id}/video/edit`, {method: "POST", headers: {"Content-Type": "application/json"}, body, keepalive: leaving && body.length < 60000})
      .then((response) => { if (!response.ok) throw new Error(); }).catch(() => { if (this.id === id) { this.unsaved = true; this.tell(t("visuals.unsaved")); } });
  }

  /** While the pointer is down the sound waits. */
  scrub(time, done) {
    if (!this.song || this.job) return;
    if (this.playing) { this.resumes = true; this.pause(); }
    this.seek(time);
    if (done && this.resumes) { this.resumes = false; this.play(); }
  }

  // ---- the state of the tools ----

  showEditor() {
    const {song} = this, still = !song || Boolean(this.job), entry = this.entry(), list = song ? shown(this.clips, this.range) : [];
    $("visuals-split").disabled = still;
    $("visuals-remove").disabled = still || !entry || list.length < 2;
    $("visuals-undo").disabled = still || !this.steps?.canUndo;
    $("visuals-redo").disabled = still || !this.steps?.canRedo;
    $("visuals-clip").hidden = still || !entry;
    $("visuals-hint").hidden = Boolean(entry);
    if (entry) {
      const {clip, start, end} = entry, first = list[0] === entry || list[0].clip.id === clip.id;
      $("visuals-clip-start").value = start.toFixed(1); $("visuals-clip-start").disabled = $("visuals-clip-join").disabled = first;
      $("visuals-clip-length").value = (end - start).toFixed(1);
      $("visuals-clip-join").value = clip.hard ? "hard" : "";
      $("visuals-clip-fit").hidden = !clip.media;
      $("visuals-clip-fit").value = clip.fit || "";
    }
    $("visuals-target").hidden = !song || !(entry || this.edited);
    $("visuals-pick").hidden = Boolean(song && (entry || this.edited));
    if (song) this.showTarget(entry, list);
    this.timeline.render();
    this.mark();
    this.showUsed();
  }

  showTarget(entry, list) {
    const [text, done] = $("visuals-target").children, n = list.findIndex(({clip}) => clip.id === (entry?.clip.id ?? this.clips[this.aimed()].id)) + 1;
    text.textContent = this.fresh ? t("visuals.target.added") : t(entry ? "visuals.target.replace" : "visuals.target.free", {n});
    done.textContent = t(entry ? "visuals.target.done" : "visuals.target.auto");
    this.told = n;
  }

  /** The panel follows the clip on screen while none is chosen. */
  follow() {
    if (!this.edited || this.selected) return;
    const list = shown(this.clips, this.range), n = list.findIndex(({clip}) => clip.id === this.clips[this.aimed()].id) + 1;
    if (n !== this.told) { this.showTarget(null, list); this.mark(); }
  }

  // ---- pictures and videos ----

  /** Keep files from the computer with the song. Returns those that worked. */
  async keep(files) {
    const {id} = this, out = [];
    if (!this.song || this.job) return out;
    for (const file of files) {
      try {
        const media = await addFile(id, file, (done) => { if (this.id === id) this.status(t("visuals.media.adding", {name: file.name, percent: Math.floor(done * 100)})); });
        if (this.id !== id) return [];
        await this.media.file(media).catch((error) => { fetch(`${media.url}&remove=1`, {method: "POST"}).catch(() => {}); throw error; });
        if (this.id !== id) return [];
        this.files.push(media);
        this.save();
        out.push(media);
        this.status("");
      } catch (error) { if (this.id === id) this.tell(error instanceof TypeError ? t("error.service_gone") : error.message); }
    }
    this.showShelf();
    return out;
  }

  async drop(event, time) {
    const data = event.dataTransfer, text = data.getData("application/x-ace-media"), files = [...data.files];
    const what = text ? [JSON.parse(text)] : (await this.keep(files)).map((media) => ({media}));
    if (!this.song || !what.length) return;
    this.put(what[0], indexAt(this.clips, time));
    this.fresh = this.selected;        // the others follow the first
    for (const next of what.slice(1)) {
      const from = this.entry()?.end ?? this.range.to;
      if (this.range.to - from < 0.8) { this.tell(t("visuals.media.full")); break; }
      await this.lay(next, from);
    }
    this.showEditor();
  }

  item(media, {thumb, away} = {}) {
    const node = Object.assign(document.createElement("div"), {className: "visuals-item"}), tile = Object.assign(document.createElement("button"), {type: "button", title: media.name, draggable: true});
    const picture = document.createElement("i"), image = thumb || (media.kind === "image" ? media.url : "");
    if (image) picture.style.backgroundImage = `url("${image}")`;
    else this.media.file(media).then(({poster}) => { picture.style.backgroundImage = `url("${poster}")`; }, () => {});
    tile.append(picture, Object.assign(document.createElement("span"), {textContent: media.name, dir: "auto"}));
    tile.onclick = () => this.put({media});
    tile.ondragstart = (event) => { event.dataTransfer.setData("application/x-ace-media", JSON.stringify({media})); event.dataTransfer.effectAllowed = "copy"; };
    node.append(tile);
    if (media.kind === "video") node.append(Object.assign(document.createElement("em"), {textContent: t("visuals.media.video")}));
    if (away) {
      const button = Object.assign(document.createElement("button"), {type: "button", className: "away", textContent: "×", title: t("visuals.media.away"), onclick: away});
      button.setAttribute("aria-label", `${t("visuals.media.away")}: ${media.name}`);
      node.append(button);
    }
    node.dataset.url = media.url;
    return node;
  }

  showShelf() {
    if (!this.media || !this.id) return;
    const drawn = (this.pictures?.pictures || []).map(({url, scene, kind}) => ({url, kind: kind === "video" ? "video" : "image", name: scene || t("visuals.media.drawn")}));
    $("visuals-fill").hidden = !drawn.some(({kind}) => kind === "video");
    const cover = this.cover && !drawn.some(({url}) => url === this.cover) && this.cover.startsWith("/api/sessions/") ? [{url: this.cover, kind: "image", name: t("visuals.media.cover")}] : [];
    $("visuals-media").replaceChildren(...this.files.map((media) => this.item(media, {away: () => this.forget(media)})), ...[...drawn, ...cover].map((media) => this.item(media)));
    this.showUsed();
  }

  /** A file a clip shows cannot be taken away. */
  showUsed() {
    const used = new Set((this.clips || []).map((clip) => clip.media?.url));
    for (const node of $("visuals-media").children) { const away = node.querySelector(".away"); if (away) away.hidden = used.has(node.dataset.url); }
  }

  forget(media) {
    this.files = this.files.filter(({url}) => url !== media.url);
    fetch(`${media.url}&remove=1`, {method: "POST"}).catch(() => {});
    this.save();
    this.showShelf();
  }

  openLibrary() {
    this.library = {image: 0, video: 0};
    $("visuals-library").setAttribute("aria-expanded", "true");
    $("visuals-library-media").hidden = false;
    this.readLibrary();
  }

  closeLibrary() {
    this.library = null;
    $("visuals-library").setAttribute("aria-expanded", "false");
    $("visuals-library-media").hidden = $("visuals-library-more").hidden = true;
    $("visuals-library-media").replaceChildren();
  }

  /** The next pictures and films of every song. */
  async readLibrary() {
    const {library, id} = this, box = $("visuals-library-media"), more = $("visuals-library-more");
    more.disabled = true;
    try {
      const pages = await Promise.all(["video", "image"].filter((kind) => library[kind] !== null).map(async (kind) => {
        const response = await fetch(`/api/sessions?media=1&kind=${kind}&offset=${library[kind]}`);
        if (!response.ok) throw new Error(t("error.request", {status: response.status}));
        const page = await response.json();
        library[kind] = page.more ? library[kind] + page.sessions.length : null;
        return page.sessions.flatMap((row) => kind === "video" && row.pictures ? row.pictures.map(({url}) => ({media: {kind, url, name: row.caption || row.title || ""}, song: row.song.id})) : ({media: {kind, url: kind === "video" ? `/api/sessions/${row.song.id}/video` : row.pictures[0].url, name: (kind === "image" && row.caption) || row.title || ""}, thumb: kind === "video" ? row.song.cover : row.pictures[0].url, song: row.song.id}));
      }));
      if (this.library !== library) return;
      box.querySelector("p")?.remove();
      // This song's own pictures stand above, and its film cannot be part of itself.
      box.append(...pages.flat().filter(({song}) => song !== id).map(({media, thumb}) => this.item(media, {thumb})));
      if (!box.children.length) box.append(Object.assign(document.createElement("p"), {className: "hint", textContent: t("visuals.media.none")}));
      more.hidden = library.image === null && library.video === null;
    } catch (error) { if (this.library === library) this.tell(error instanceof TypeError ? t("error.service_gone") : error.message); }
    more.disabled = false;
  }

  // ---- the file ----

  showSaved(bytes) {
    const link = $("visuals-saved");
    link.hidden = !bytes;
    if (!bytes) return;
    link.href = `/api/sessions/${this.id}/video`;
    link.textContent = t("visuals.saved", {size: megabytes(bytes)});
  }

  async export() {
    this.pause();
    this.select(null);
    const {film, recording, id} = this, [short, fps] = $("visuals-quality").value.split("x").map(Number);
    const job = this.job = new AbortController(), {signal} = job;
    const panel = $("visuals").querySelector(".visuals-panel");
    panel.inert = true;
    $("visuals-export").textContent = t("visuals.cancel");
    $("visuals-play").disabled = $("visuals-quality").disabled = $("visuals-length").disabled = true;
    this.showEditor();
    const from = performance.now();
    let message = "";
    try {
      const missing = await this.media.load(film.cuts);
      if (missing) throw missing;
      signal.throwIfAborted();
      const bytes = await writeVideo({
        id, film, detail: DETAIL[short] || 1, recording, ratio: this.ratio, short, fps, signal, range: this.range,
        progress: (done) => {
          const left = done > 0.03 ? (performance.now() - from) / 1000 * (1 - done) / done : 0;
          this.status(left ? t("visuals.exporting_left", {percent: Math.floor(done * 100), time: clock(left)}) : t("visuals.exporting", {percent: Math.floor(done * 100)}));
          this.position = this.range.from + done * (this.range.to - this.range.from);
          this.timeline.paint();
        },
      });
      message = t("visuals.done", {size: megabytes(bytes), time: clock((performance.now() - from) / 1000)});
      this.showSaved(bytes);
      $("visuals-saved").click();
    } catch (error) {
      if (!signal.aborted) this.problem?.(message = t("visuals.failed", {error: error.message}));
    }
    this.job = null;
    panel.inert = false;
    $("visuals-export").textContent = t("visuals.export");
    $("visuals-quality").disabled = $("visuals-length").disabled = false;
    if (this.id !== id) return;
    const lost = film.gl.isContextLost();
    $("visuals-play").disabled = $("visuals-export").disabled = lost;
    this.position = this.range.from;
    film.short = 0;
    this.fit();
    this.showEditor();
    this.status(message);
  }
}
