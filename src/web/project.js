// The editor: a project of many tracks with sound, pictures, themes and texts. project-edit.js holds
// what a change means, project-sound.js and project-picture.js play and draw it, project-lanes.js is
// its timeline, project-save.js keeps it. This file joins them and has the panels around them.
import {confirmed} from "/ask.js";
import {serverText, t} from "/i18n.js";
import {compound, compoundAt, depthOf, dissolve, everyClip, holds, inside, isCompound, placeIn, putInside, viewOf} from "/project-compound.js";
import {DEEPEST, History, LOOKS, RATE, SHORTEST, SIZES, SOURCES, addTrack, bringsSound, clipOf, closeGap, cutsOf, edges, endOf, freeze, grouped, hasBeats, insert, isPacked, joinAll, lengthOf, mainOf, marksOf, maskAt, nearestCut, newId, moveTrack, newProject, onTrack, pack, paste, place, playedAt, putSound, remove, removeTrack, setAt, setBeats, setClips, setCurve, setGroup, setJoin, setMarks, setSpeed, setTrack, sourceAt, split, swap, takeSound, tidy, together, toggleBeat, toggleKey, toggleMark, trackOf, valueAt} from "/project-edit.js";
import {Playback, Sounds, render} from "/project-sound.js";
import {Files, Screen} from "/project-picture.js";
import {Export} from "/project-export.js";
import {evened} from "/project-loud.js";
import {Scene} from "/project-scene.js";
import {Crew, named} from "/project-crew.js";
import {lyricClips} from "/project-text.js";
import {ADJUSTED, FILTERED} from "/project-color.js";
import {Dropper} from "/project-adjust.js";
import {HEIGHTS, Lanes, clock, tall} from "/project-lanes.js";
import {JOIN_LENGTH} from "/project-joins.js";
import {commandOf, keysOf} from "/project-keys.js";
import {Keeper, createProject, deleteProject, listProjects} from "/project-save.js";
import {trackLabel as stemName} from "/studio.js";
import {heardAs, filmProject, splitStems, videosOf} from "/project-convert.js";
import {planClips, planMedia, readEdit, suggested} from "/visuals-edit.js";
import {ENDING} from "/visuals-themes.js";
import {Maker} from "/project-make.js";
import {Captions} from "/project-captions.js";
import {captionsWith} from "/project-hear.js";
import {Record} from "/project-record.js";
import {Bin} from "/project-bin.js";
import {ACCEPTED, ENDINGS, KIND} from "/project-files.js";
import {Pen} from "/project-pen.js";
import {Typing} from "/project-type.js";
import {Panel, icon} from "/project-panel.js";
import {Mixer} from "/project-mixer.js";
import {Studio} from "/project-studio.js";

const PIECE = 8 << 20;
const VIEWS = [0.25, 0.5, 1, 2];
const TOOLS = ["files", "songs", "text", "effects", "joins", "filters", "themes", "make"];
/** What a person switches on or off beside the tracks; it stays as it was left. */
const SWITCHES = {magnet: true, snap: true, linked: true, axis: true}, KEPT = "acemusic-project-switches";
// The sizes of the areas that a person can drag: their least, their most, and as they are at first.
const AREAS = {shelf: [260, 560, 340], facts: [230, 460, 284], deck: [180, 900, 0]}, PLACES = "acemusic-project-areas";
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const get = async (path, body) => {
  const response = await fetch(path, body === undefined ? {} : {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json"}}).catch(() => { throw new Error(t("error.service_gone")); });
  if (!response.ok) throw new Error(serverText((await response.json().catch(() => ({}))).error || response.statusText));
  return response.json();
};

export class Editor {
  areas = null;
  /** `settings()` opens the providers of online models and answers once it is closed.
   *  `songModels()` lists the music models; `use()` of one asks and then changes to it. */
  constructor({problem = () => {}, onOpen = () => {}, onClose = () => {}, moved = () => {}, helper = () => {}, settings = null, songModels = null} = {}) {
    Object.assign(this, {problem, onOpen, onClose, moved, helper, settings, songModels, project: null, selected: new Set(), join: null, track: null, mode: "select", tall: 1, loop: null, strips: new Map(), copies: []}, SWITCHES);
    try { for (const [name, on] of Object.entries(JSON.parse(localStorage.getItem(KEPT)) || {})) if (name in SWITCHES) this[name] = Boolean(on); } catch { /* as they are at first */ }
    this.build();
  }

  // ---- the page ----

  build() {
    const button = (name, title, act, props = {}) => el("button", {type: "button", className: `tool tool-${name}`, title, innerHTML: icon(name), onclick: act, ...props, ariaLabel: title});
    // What has a key says so.
    const tool = (name, command, props) => { const node = button(name, "", () => this.do(command), props); node.dataset.command = command; return node; }, turn = (name, command) => { const node = tool(name, command); node.dataset.does = command; return node; };
    this.root = el("section", {id: "project", hidden: true, ariaLabel: t("project.title")});
    this.name = el("input", {type: "text", className: "project-name", maxLength: 80, placeholder: t("project.untitled"), ariaLabel: t("project.name")});
    this.name.onchange = () => this.commit({...this.project, name: this.name.value.trim()}, t("project.note.name"));
    this.name.onkeydown = (event) => { if (event.key === "Enter") this.name.blur(); };
    this.state = el("span", {className: "project-state", role: "status"});
    this.undo = tool("undo", "undo"); this.redo = tool("redo", "redo");
    this.save = el("button", {type: "button", className: "primary", textContent: t("project.export"), onclick: () => this.askExport()});
    const top = el("header", {className: "project-top"}, button("back", t("project.back"), () => this.close()), this.name, this.state, el("i", {className: "gap"}), this.team = el("div", {className: "project-team"}), button("assistant", t("helper.title"), () => this.helper()), button("keyboard", t("project.keys.title"), () => this.panel.keys()), this.save);
    this.stage = el("div", {className: "project-stage"});
    this.stage.addEventListener("wheel", (event) => { if (!event.ctrlKey && !event.metaKey || !this.project) return; event.preventDefault(); this.view(Math.min(4, Math.max(0.1, this.canvas.clientWidth / this.project.width * Math.exp(-event.deltaY * 0.01)))); }, {passive: false});
    this.canvas = el("canvas", {ariaLabel: t("project.picture")}); this.stage.append(this.canvas);
    // Handles on the picture: the selected clip is scaled at its corners and turned above it; its mask has its own.
    const hand = (name) => { const node = el("b"); node.dataset.hand = name; return node; };
    this.frame = el("div", {className: "project-frame", hidden: true}, ...["nw", "ne", "sw", "se", "turn"].map(hand));
    this.veil = el("div", {className: "project-veil", hidden: true}, ...["at", "w", "h", "turn"].map(hand));
    this.pen = new Pen(this); this.captions = new Captions(this); this.record = new Record(this); this.alike = true; this.stage.append(this.frame, this.veil, this.pen.root); this.pen.hide();
    this.frame.onpointerdown = (event) => this.handle(event, "clip"); this.veil.onpointerdown = (event) => this.handle(event, "mask");
    // Lines that show what a picture has caught on while it is dragged.
    this.lines = ["x", "y"].map((way) => { const node = el("i", {className: "project-line", hidden: true}); node.dataset.way = way; return node; }); this.stage.append(...this.lines);
    this.toast = el("p", {className: "project-toast", role: "status"}); this.stage.append(this.toast);
    this.playing = button("play", t("studio.play"), () => this.toggle(), {className: "round"});
    this.clock = el("span", {className: "figures"});
    this.ratio = el("button", {type: "button", className: "project-ratio", title: t("visuals.ratio"), onclick: () => { const {left, top} = this.ratio.getBoundingClientRect(); this.panel.menu({x: left, y: top - 6, from: this.ratio}, Object.keys(SIZES).map((name) => [name, null, () => this.shape(name)])); }});
    this.size = el("button", {type: "button", className: "project-ratio", title: t("project.zoom.view"), onclick: () => { const {left, top} = this.size.getBoundingClientRect(); this.panel.menu({x: left, y: top - 6, from: this.size}, [null, ...VIEWS].map((zoom) => [zoom ? `${zoom * 100}%` : t("project.zoom.fit"), null, () => this.view(zoom)])); }});
    // What plays is under the picture; what cuts is over the tracks.
    const player = el("div", {className: "project-player"}, this.stage, el("div", {className: "project-play"}, this.clock, this.playing, el("span", {}, this.size, this.ratio, tool("full", "full"))));
    this.pointer = el("button", {type: "button", className: "tool tool-mode", onclick: () => { const {left, bottom} = this.pointer.getBoundingClientRect(); this.panel.menu({x: left, y: bottom + 4, from: this.pointer}, [[t("project.do.pointer"), "pointer", () => this.do("pointer"), false, keysOf("pointer")], [t("project.do.blade"), "blade", () => this.do("blade"), false, keysOf("blade")]]); }}); this.pointer.setAttribute("aria-haspopup", "menu");
    this.cut = tool("split", "cut"); this.before = tool("before", "cutLeft"); this.after = tool("after", "cutRight"); this.bin = tool("bin", "remove"); this.flag = tool("flag", "mark");
    const only = (name, act) => button(name, t(`project.${name}`), () => { const [id] = this.selected; act(id); });
    this.still = only("freeze", (id) => this.freeze(id)); this.back = only("reverse", (id) => this.reverse(id)); this.flip = only("flipX", () => this.mirror()); this.turned = only("rotate", () => this.rotate()); this.crop = only("crop", () => { this.panel.open("crop", "picture"); });
    this.taps = button("beats", t("project.beats"), () => { const {left, bottom} = this.taps.getBoundingClientRect(); this.panel.menu({x: left, y: bottom + 4, from: this.taps}, this.beatMenu()); }); this.taps.setAttribute("aria-haspopup", "menu");
    this.switches = [turn("main", "main"), turn("magnet", "snap"), turn("link", "linked"), turn("axis", "axis")];
    this.mic = button("mic", t("project.record"), () => this.record.toggle(this.mic)); this.mic.setAttribute("aria-haspopup", "dialog");
    this.mixing = button("mixer", t("project.mixer"), () => this.under(this.lower === "mixer" ? null : "mixer")); this.mixing.ariaPressed = false;
    this.far = el("input", {type: "range", min: 0, max: 1, step: 0.005, className: "project-zoom", title: t("project.do.closer"), ariaLabel: t("project.do.closer"), oninput: () => this.lanes.zoomAt(Number(this.far.value))});
    const bar = el("div", {className: "project-bar"}, this.pointer, this.undo, this.redo, el("i", {className: "rule"}), this.cut, this.before, this.after, this.bin, el("i", {className: "rule"}), this.flag, this.taps, this.still, this.back, this.flip, this.turned, this.crop, el("i", {className: "gap"}), this.mic, this.mixing, el("i", {className: "rule"}), ...this.switches, el("i", {className: "rule"}),
      tool("minus", "farther"), this.far, tool("plus", "closer"), tool("fit", "fit"), button("down", t("project.sheet.close"), () => this.sheet(null)));
    this.bars = [top, player, bar]; this.named();
    this.time = el("div", {className: "lanes"});
    this.trailed = el("nav", {className: "project-trail", hidden: true, ariaLabel: t("project.timeline")});
    this.shelf = el("aside", {className: "project-shelf"}); this.facts = el("aside", {className: "project-facts"});
    // On a phone the panels are sheets over the timeline, opened from here.
    this.dock = el("nav", {className: "project-dock", ariaLabel: t("project.title")}, ...[...TOOLS, "facts"].map((name) => { const node = el("button", {type: "button", innerHTML: icon(name), onclick: () => this.sheet(this.root.dataset.sheet === name ? null : name)}, el("span", {textContent: t(name === "facts" ? "project.tab.facts" : `project.tab.${name}`)})); node.dataset.sheet = name; return node; }));
    this.mixer = new Mixer(this);
    // Under the tracks there is room for the mixer, or for the notes of a stem.
    this.root.append(top, this.shelf, player, this.facts, el("div", {className: "project-deck"}, bar, this.trailed, this.time, this.lowerGrip(), this.mixer.node, document.getElementById("studio")), this.dock, ...Object.keys(AREAS).map((name) => this.grip(name)));
    this.stage.append(this.guide = this.beginnings());
    // Files can be dropped anywhere; on the timeline they lie where they fall.
    this.root.ondragover = (event) => { if (this.project && !event.defaultPrevented && event.dataTransfer.types.includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } };
    this.root.ondrop = (event) => { if (this.project && !event.defaultPrevented && event.dataTransfer.files.length) { event.preventDefault(); this.addFiles([...event.dataTransfer.files]); } };
    this.input = el("input", {type: "file", multiple: true, accept: ACCEPTED, hidden: true, onchange: () => { this.addFiles([...this.input.files]); this.input.value = ""; }});
    this.root.append(this.input);
    document.body.append(this.root);
    this.panel = new Panel(this);
    this.canvas.onpointerdown = (event) => this.hold(event); this.dropper = new Dropper(this); this.typing = new Typing(this);
    // A text is changed where it stands.
    this.stage.ondblclick = (event) => { const id = event.target === this.canvas && this.project && !this.dropper.on && this.pointed(event); if (id) this.typing.open(id); };
    // A try of something on the shelf ends with whatever is done next.
    this.root.addEventListener("pointerdown", (event) => { if (!event.target.closest(".project-shelf")) this.endTrial(); }, true);
    this.root.onkeydown = (event) => this.key(event);
    // When the button in hand is switched off nothing has the keyboard any more; the editor keeps its keys.
    document.addEventListener("keydown", (event) => { if (event.target === document.body && this.project && !this.root.hidden) this.key(event); });
    this.root.tabIndex = -1;
    new ResizeObserver(() => this.redraw(true)).observe(this.stage);
    // Escape leaves the whole screen without a key press reaching the page.
    addEventListener("pagehide", () => { if (this.project) this.keeper.leave(); });
    document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) this.root.classList.remove("full"); });
  }

  /** What an empty project offers: the ways to begin, in the middle of the picture. */
  beginnings() {
    const way = (name, act) => el("button", {type: "button", onclick: act, innerHTML: icon(name)}, el("b", {textContent: t(`project.begin.${name}`)}), el("small", {textContent: t(`project.begin.${name}.about`)}));
    const open = (name) => () => { this.panel.show(name); this.sheet(name); };
    return el("div", {className: "project-begin", hidden: true}, el("h2", {textContent: t("project.begin")}), el("div", {}, way("songs", open("songs")), way("files", () => this.input.click()), way("make", open("make"))));
  }

  /** A line between two areas that can be dragged, or moved with the arrow keys; two clicks set it back. */
  grip(name) {
    const [least, most, usual] = AREAS[name], upright = name !== "deck", node = el("div", {className: "project-grip", tabIndex: 0, title: t("project.area")});
    node.dataset.of = name; node.setAttribute("role", "separator"); node.setAttribute("aria-orientation", upright ? "vertical" : "horizontal"); node.setAttribute("aria-label", t("project.area"));
    const size = () => upright ? this[name].offsetWidth : this.time.parentNode.offsetHeight - (this.lower ? parseFloat(this.root.style.getPropertyValue("--lower")) || 0 : 0);
    const set = (value) => { this.areas = {...this.areas, [name]: Math.round(Math.max(least, Math.min(most, upright ? innerWidth * 0.4 : innerHeight * 0.75, value)))}; this.arrange(); };
    const keep = () => { try { localStorage.setItem(PLACES, JSON.stringify(this.areas)); } catch { /* for as long as the page is open */ } };
    const way = () => upright ? (name === "shelf" ? 1 : -1) * (getComputedStyle(this.root).direction === "rtl" ? -1 : 1) : -1;
    node.onpointerdown = (event) => {
      if (event.button) return;
      const was = size(), from = upright ? event.clientX : event.clientY, sign = way();
      node.setPointerCapture(event.pointerId); event.preventDefault();
      node.onpointermove = (next) => set(was + ((upright ? next.clientX : next.clientY) - from) * sign);
      node.onpointerup = node.onpointercancel = () => { node.onpointermove = node.onpointerup = node.onpointercancel = null; keep(); };
    };
    node.ondblclick = () => { const {[name]: gone, ...rest} = this.areas; this.areas = rest; this.arrange(); keep(); };
    node.onkeydown = (event) => {
      const step = {ArrowLeft: upright ? -1 : 0, ArrowRight: upright ? 1 : 0, ArrowUp: upright ? 0 : -1, ArrowDown: upright ? 0 : 1}[event.key];
      if (!step) return;
      event.preventDefault(); event.stopPropagation();
      set(size() + step * 24 * way()); keep();
    };
    return node;
  }

  /** The upper edge of what is under the tracks can be dragged. */
  lowerGrip() {
    const node = this.edge = el("div", {className: "project-edge", hidden: true, title: t("project.area")});
    node.onpointerdown = (event) => {
      const from = event.clientY, was = this.areas.lower || 320;
      node.setPointerCapture(event.pointerId); event.preventDefault();
      node.onpointermove = (next) => { this.areas = {...this.areas, lower: Math.round(Math.max(200, Math.min(innerHeight * 0.7, was + from - next.clientY)))}; this.arrange(); };
      node.onpointerup = node.onpointercancel = () => { node.onpointermove = node.onpointerup = node.onpointercancel = null; try { localStorage.setItem(PLACES, JSON.stringify(this.areas)); } catch { /* for as long as the page is open */ } };
    };
    return node;
  }

  /** Open the "mixer" or the "notes" under the tracks, or close what is there. */
  async under(name) {
    if (name !== "notes" && this.studio?.detail && !await this.studio.closeNotes()) return;
    this.lower = name; this.edge.hidden = !name;
    this.mixer.node.hidden = name !== "mixer"; this.mixing.ariaPressed = name === "mixer";
    if (name) this.root.dataset.under = name; else delete this.root.dataset.under;
    if (name === "mixer") this.mixer.draw();
    if (this.project) { this.arrange(); this.lanes.draw(); }
  }

  /** The picture alone on the whole screen. */
  full(on = !this.root.classList.contains("full")) {
    this.root.classList.toggle("full", on);
    this.root.focus({preventScroll: true});
    // Where a page may not have the whole screen, the picture still fills the window.
    if (on) this.root.requestFullscreen?.().catch(() => {}); else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }

  /** Give the areas their sizes. Until somebody drags it, the timeline is as high as its tracks need. */
  arrange() {
    if (!this.areas) try { this.areas = JSON.parse(localStorage.getItem(PLACES)) || {}; } catch { this.areas = {}; }
    const rows = (this.project?.tracks || []).reduce((sum, {kind}) => sum + HEIGHTS[kind] + 3, 0), lower = this.lower ? Math.min(innerHeight * 0.55, this.areas.lower || (this.lower === "mixer" ? 250 : 340)) : 0, own = this.areas.deck || Math.max(232, Math.min(innerHeight * 0.46, rows + 134)), deck = (lower ? Math.min(own, Math.max(200, innerHeight * 0.68 - lower)) : own) + lower; // the picture keeps a third
    this.root.style.setProperty("--lower", `${Math.round(lower)}px`);
    for (const [name, size] of [["shelf", this.areas.shelf || AREAS.shelf[2]], ["facts", this.areas.facts || AREAS.facts[2]], ["deck", Math.min(deck, innerHeight * (lower ? 0.82 : 0.75))]]) this.root.style.setProperty(`--${name}`, `${Math.round(size)}px`);
  }

  /** Say on each button what it does and its key. */
  named() {
    for (const node of this.bars.flatMap((bar) => [...bar.querySelectorAll("[data-command]")])) { const {command} = node.dataset; node.title = node.ariaLabel = `${t(`project.do.${command}`)}${keysOf(command) && ` (${keysOf(command)})`}`; }
    delete this.pointer.dataset.mode; if (this.project) this.bar();
  }

  /** On a phone: open one of the panels over the timeline, or close it. */
  sheet(name) {
    if (name && name !== "facts" && this.panel.tab !== name) this.panel.show(name);
    if (name) this.root.dataset.sheet = name; else delete this.root.dataset.sheet;
    this.docked();
  }
  /** The last tool of the dock is for what is selected, else for the whole project. */
  docked() {
    for (const node of this.dock.children) node.ariaPressed = node.dataset.sheet === this.root.dataset.sheet;
    const last = this.dock.lastChild;
    last.lastChild.textContent = t(this.selected.size || this.track ? "project.tab.edit" : "project.tab.facts");
    last.toggleAttribute("data-on", Boolean(this.selected.size || this.track));
  }

  say(text, lasting = false) { clearTimeout(this.quiet); this.toast.textContent = text || ""; if (text && !lasting) this.quiet = setTimeout(() => { this.toast.textContent = ""; }, 5000); }
  fail(error) { if (error?.name !== "AbortError") this.say(serverText(error?.message || String(error))); }

  /** `id` may be on its way: a project that is still being made. Whether it is open then; a person may stay with the one there is. */
  async open(id) {
    this.onOpen();
    if (this.project && !await this.close(true)) { history.replaceState(null, "", `#project=${this.id}`); return false; }
    const turn = this.turn = {};
    this.root.hidden = false; document.documentElement.classList.add("project-open");
    this.say(t("project.opening"), true);
    try {
      id = await id;
      if (this.turn !== turn) return false;                    // left meanwhile
      this.id = id;
      this.keeper = new Keeper(id, {changed: (project, changes, lost) => this.taken(project, changes, lost), crew: (agents) => this.crew?.show(agents), making: (jobs) => this.maker?.take(jobs), state: (state, error) => { this.state.textContent = t(`project.state.${state}`); this.state.dataset.state = state; if (error) this.fail(error); }});
      const project = await this.keeper.open();
      this.sounds = new Sounds();
      this.files = new Files((error) => { if (error) this.fail(error); this.redraw(); });
      this.magnet = this.magnet && isPacked(project);
      this.playback = new Playback(this.sounds, {ended: () => { this.studio.playNotes(); this.show(); }, failed: (error) => this.fail(error), waiting: (on) => this.root.toggleAttribute("data-waiting", on)});
      this.scene = new Scene({project: () => this.project, host: () => this.host(), arrived: () => this.redraw(), failed: (error) => this.fail(error)});
      this.screen = new Screen(this.canvas, {files: this.files, scene: this.scene});
      this.crew = new Crew(this);
      this.maker = new Maker(this); this.pool = new Bin(this);
      this.studio = new Studio(this);
      this.lanes = new Lanes(this.time, {
        state: () => ({project: this.project, selected: this.selected, time: this.playback.time, loop: this.loop, snap: this.snap, magnet: this.magnet, linked: this.linked, axis: this.axis, mode: this.mode, join: this.join, playing: this.playback.playing || Boolean(this.shuttle), marks: (but) => this.scene.marks(but)}),
        act: {change: (next, done) => done ? this.commit(next, t("project.note.move")) : this.preview(next), select: (ids) => this.select(ids), enter: (id) => this.enter(id), write: (id) => this.typing.open(id), seek: (time) => this.seek(time), peek: (time) => this.peek(time), cut: (id, time) => this.split(time, id), join: (id, event) => this.selectJoin(id, event), copy: (ids, by, track) => this.copyTo(ids, by, track), corner: (node) => this.panel.corner(node), menu: (event, clip, track, key) => this.panel.context(event, clip, track, key, this.lanes.timeAt(event.clientX)), flag: (event, mark) => this.panel.flagMenu(event, mark), loop: (range) => this.setLoop(range), head: (track, node) => this.panel.head(track, node), drop: (event, time, track, cut) => this.drop(event, time, track, cut), mark: (node, clip) => this.maker.mark(node, clip)},
        label: (clip) => this.label(clip), shape: (source, again) => this.sounds.shape(source, again), strip: (clip, draw, room) => this.strip(clip, draw, room),
      });
      this.history = new History(); this.selected = new Set(); this.join = null; this.track = null; this.loop = null; this.mode = "select";
      this.whole = this.project = this.kept = project; this.path = [];
      this.show(true);
      if (this.panel.tab !== "files") this.pool.load();
      this.lanes.fit();
      this.say("");
      history.replaceState(null, "", `#project=${id}`);
      this.root.focus({preventScroll: true});
      this.moved();
      this.tick();
      const {scene} = this, listen = () => scene.listen();
      if (globalThis.requestIdleCallback) requestIdleCallback(listen, {timeout: 3000}); else setTimeout(listen, 1500);
      return true;
    } catch (error) {
      if (this.turn !== turn) return false;
      if (this.keeper) { this.fail(error); return false; }
      await this.close();                                      // there is nothing to show
      throw error;
    }
  }

  /** Leave the project, `again` when another takes its place; whether it was left. Nothing that was made here is given up without a question. */
  async close(again = false) {
    if (this.leaving) return false;
    this.leaving = true;
    try {
      if (this.studio && !await this.studio.closeNotes()) return false;
      await this.record.stop();                                // what is being recorded becomes a clip
      if (this.project && !await this.keeper.flush() && !await confirmed(t("project.unsaved"))) return false;
      await this.shut(again);
      return true;
    } finally { this.leaving = false; }
  }
  async shut(again) {
    this.turn = null;
    cancelAnimationFrame(this.ticking);
    this.making?.abort(); this.record.close();
    this.panel.heard?.audio.pause(); this.panel.show_?.close(); this.panel.show_ = null; this.endTrial(); this.shuttle = 0;
    this.sheet(null);
    this.playback?.close();
    await this.keeper?.close();
    this.screen?.close(); this.files?.close(); this.lanes?.close();
    this.scene?.close(); this.crew?.close(); this.studio?.close(); this.studio = null; this.under(null);
    // A lost context stays lost on its canvas.
    const fresh = el("canvas", {ariaLabel: t("project.picture")});
    fresh.onpointerdown = (event) => this.hold(event);
    this.canvas.replaceWith(fresh); this.canvas = fresh;
    this.time.replaceChildren(); this.strips.clear();
    this.project = this.keeper = this.playback = this.screen = this.files = this.lanes = null;
    this.moved();
    if (again) return;
    this.root.hidden = true; document.documentElement.classList.remove("project-open");
    history.replaceState(null, "", location.pathname + location.search);
    this.onClose();
  }

  /** What the assistant at the side is told of this project with every message. */
  told() { return {project: this.id, at: (this.playback?.time || 0) / RATE, selected: [...this.selected]}; }

  pause() { if (this.playback?.playing) { this.playback.pause(); this.show(); } }

  // ---- changes ----

  /** Show a project that is not kept yet: a clip while it is dragged. */
  preview(next) { this.project = next; this.hear(); this.lanes.draw(); this.redraw(); }

  /** Play the project as it is now, or as it is while a volume is held. */
  hear(project = this.project) { if (this.playback) this.playback.set(heardAs(project, {compare: this.studio?.compare, silent: this.studio?.listen ? this.studio.detail?.clip : null})); }

  /** Keep a change. `merge` joins the steps of one slider. */
  commit(next, note, merge = null) {
    if (!next) return;
    this.endTrial();
    const before = this.kept;
    if (next !== before) next = tidy(this.settled(next));
    let whole = next;
    if (this.path.length) {
      // The shape, the color and the volume are those of the whole project.
      const other = ["width", "height", "fps", "volume", "background"].some((name) => next[name] !== before[name]);
      if (other) this.say(t("project.compound.not_here"));
      whole = other && next.clips === before.clips && next.tracks === before.tracks ? this.whole : putInside(this.whole, this.path, next, {loose: this.magnet});
      if (next.name !== before.name) whole = {...whole, name: next.name};
      if (whole !== this.whole) whole = tidy(this.settled(whole, this.whole));
    }
    if (this.history.add(this.whole, whole, merge)) this.keeper.save(whole, note);
    this.take(whole);
    this.show();
  }
  /** Go on with another state of the project, inside of the same compound as long as it is there. */
  take(whole) {
    while (this.path.length && !compoundAt(whole, this.path)) this.path = this.path.slice(0, -1);
    this.whole = whole; this.outer = null;
    this.kept = this.project = viewOf(whole, this.path);
  }

  // ---- compound clips ----

  compound() {
    if (this.path.length + 1 > DEEPEST) { this.say(t("project.compound.deep")); return; }
    const count = everyClip(this.whole).filter(({source}) => isCompound(source)).length + 1, {project, clip, why} = compound(this.project, this.selected, `${t("project.kind.compound")} ${count}`);
    if (!project) { if (why !== "none") this.say(t(`project.compound.${why}`)); return; }
    this.selected = new Set([clip.id]); this.join = null;
    this.commit(project, t("project.do.compound"));
  }
  dissolve() {
    const [id] = this.selected, {project, ids} = dissolve(this.project, id);
    if (!ids.size) return;
    this.selected = ids;
    this.commit(project, t("project.do.dissolve"));
  }
  /** Show what is in a compound on the timeline; `at` is where the playhead then stands. */
  enter(id) {
    const clip = clipOf(this.project, id);
    if (!isCompound(clip?.source)) return;
    const {time} = this.playback, at = time >= clip.start && time < endOf(clip) ? placeIn(clip, time - clip.start) : clip.from || 0;
    this.go([...this.path, id], at);
  }
  /** Back out, to the timeline `depth` compounds deep. */
  leave(depth) {
    let {time} = this.playback;
    for (const path = [...this.path]; path.length > depth; path.pop()) { const clip = compoundAt(this.whole, path); time = Math.max(clip.start, Math.min(endOf(clip), Math.round(clip.start + playedAt(clip, time - (clip.from || 0))))); }
    const id = this.path[depth];
    this.go(this.path.slice(0, depth), time, new Set([id]));
  }
  async go(path, time, selected = new Set()) {
    if (this.record.busy || this.studio.detail && !await this.studio.closeNotes()) return;
    this.endTrial(); this.playback.pause(); this.shuttle = 0;
    this.path = path; this.selected = selected; this.join = null; this.track = null; this.loop = null; this.playback.setLoop(null);
    this.take(this.whole);
    this.show(true);
    this.seek(Math.min(time, lengthOf(this.project)));
    this.lanes.fit();
  }
  /** The compound that is open, as a clip of what lies around it. */
  host() {
    if (!this.path.length) return null;
    if (this.outer) return this.outer;
    const [first, ...rest] = this.path;
    let clip = {...clipOf(this.whole, first), among: this.whole};
    for (const id of rest) clip = inside(clip).clips.find((one) => one.id === `${clip.id}/${id}`);
    return this.outer = clip;
  }
  /** Where the timeline is: the project, and the compounds that were opened one after another. */
  trail() {
    const {trailed} = this, names = this.path.map((_, i) => compoundAt(this.whole, this.path.slice(0, i + 1)).source.name);
    trailed.hidden = !names.length;
    if (names.length) trailed.replaceChildren(...[t("project.timeline"), ...names].flatMap((name, i, all) => [i ? el("i", {ariaHidden: "true", textContent: "›"}) : "", i === all.length - 1 ? el("b", {ariaCurrent: "true", textContent: name}) : el("button", {type: "button", textContent: name, onclick: () => this.leave(i)})]));
  }

  /** With the magnet of the main track on, a change leaves no gap there. */
  settled(next, before = this.kept) { return this.magnet ? pack(before, next, {linked: this.linked}) : next; }
  /** Turn a switch beside the tracks on or off. */
  flick(name) {
    this[name] = !this[name];
    try { localStorage.setItem(KEPT, JSON.stringify(Object.fromEntries(Object.keys(SWITCHES).map((one) => [one, this[one]])))); } catch { /* for as long as the page is open */ }
    if (name === "axis") this.peek(null);
    this.say(t(this[name] ? "project.turned.on" : "project.turned.off", {name: t(`project.do.${{magnet: "main"}[name] || name}`)})); this.bar();
  }

  step(by) {
    const next = this.history.move(this.whole, by);
    if (!next) { this.show(); return; }
    this.take(next);
    this.keeper.save(next, t(by < 0 ? "visuals.undo" : "visuals.redo"));
    this.show();
  }

  /** Others have changed the project. */
  taken(project, changes, lost) {
    const before = this.project;
    this.take(tidy(project));
    this.show();
    if (!this.path.length) this.crew.act(changes, before);
    const last = changes.at(-1);
    if (lost) this.say(t("project.lost"));
    else if (last) {
      this.say(t("project.changed", {name: named(last.by), note: last.note || t("project.note.other")}));
    }
  }

  selectJoin(id, event = null) { this.selected = new Set(); this.track = null; this.join = id; this.panel.facts(); this.lanes.draw(); this.bar(); this.outline(); if (event) this.panel.joinMenu(event, id); }
  select(ids, track = null) { this.selected = grouped(this.project, ids); this.join = null; this.track = track; this.panel.facts(); this.lanes.draw(); this.bar(); this.outline(); }

  show(first = false) {
    const {project} = this;
    for (const id of this.selected) if (!clipOf(project, id)) this.selected.delete(id);
    if (this.join && !clipOf(project, this.join)?.join) this.join = null;
    if (document.activeElement !== this.name) this.name.value = project.name;
    this.hear(); this.trail();
    if (this.lower === "mixer") this.mixer.draw();
    this.panel.facts(); if (first) this.panel.shelf();
    this.arrange();
    this.bar(); this.lanes.draw(); this.redraw(first); this.begin(); this.pool.draw();
    if (this.fresh) { const id = this.fresh; this.fresh = null; setTimeout(() => this.lanes?.rows.get(id)?.row.scrollIntoView({block: "nearest"}), 60); }
  }

  /** While there is nothing on the timeline, say how to begin. */
  begin() {
    const empty = !this.project.clips.length, body = this.lanes.rows.get(mainOf(this.project).id)?.body;
    this.guide.hidden = !empty || !this.pool.empty;
    if (body) { if (empty) body.dataset.hint = t("project.timeline.empty"); else delete body.dataset.hint; }
  }

  bar() {
    const {playing, length} = this.playback;
    this.undo.disabled = !this.history.canUndo; this.redo.disabled = !this.history.canRedo;
    if (this.playing.dataset.icon !== String(playing)) { this.playing.dataset.icon = String(playing); this.playing.innerHTML = icon(playing ? "pause" : "play"); this.playing.title = this.playing.ariaLabel = t("studio.play"); }
    const clips = [...this.selected].map((id) => clipOf(this.project, id)), one = clips.length === 1 && clips[0], picture = clips.length && clips.every((clip) => trackOf(this.project, clip.track).kind === "picture"), {time} = this.playback;
    this.bin.disabled = !this.selected.size && !this.join; this.before.disabled = this.after.disabled = this.cut.disabled = this.save.disabled = this.playing.disabled = !length;
    this.taps.disabled = !hasBeats(one);
    this.still.disabled = one?.source?.kind !== "video" || time < one.start || time > endOf(one); this.back.disabled = one?.source?.kind !== "video" || Boolean(this.making); this.flip.disabled = this.turned.disabled = !picture; this.crop.disabled = !one || !picture;
    for (const node of this.switches) node.ariaPressed = this[{main: "magnet"}[node.dataset.does] || node.dataset.does];
    if (this.pointer.dataset.mode !== this.mode) { this.pointer.dataset.mode = this.mode; const name = this.mode === "cut" ? "blade" : "pointer"; this.pointer.innerHTML = icon(name); this.pointer.title = this.pointer.ariaLabel = `${t(`project.do.${name}`)} (${keysOf(name)})`; }
    const ratio = Object.keys(SIZES).find((name) => SIZES[name].join() === [this.project.width, this.project.height].join()) || `${this.project.width}×${this.project.height}`;
    if (this.ratio.textContent !== ratio) this.ratio.textContent = ratio;
    if (document.activeElement !== this.far) this.far.value = this.lanes?.near ?? 0.5;
    this.clock.textContent = `${clock(this.playback.time)} / ${clock(lengthOf(this.project), 0)}`;
  }

  // ---- time ----

  tick() {
    this.ticking = requestAnimationFrame(() => {
      if (!this.project) return;
      if (this.shuttle) this.run();
      if (this.trial) {
        if (this.trial.seen) this.screen.draw(this.trial.project, this.trial.playback.time, {playing: true});
      } else if (this.playback.playing) {
        const {time} = this.playback;
        this.lanes.mark(time); this.lanes.follow(time); this.bar(); this.panel.meters(); this.mixer.meters(); this.studio.moved();
        this.screen.draw(this.project, time, {playing: true});
      } else if (this.stale) { this.stale = false; this.paint(); }
      this.tick();
    });
  }

  redraw(size = false) { if (!this.project) return; if (size) this.fitCanvas(); this.stale = true; }
  paint() { this.screen.draw(this.dropper.shown || this.project, this.glance ?? this.playback.time); this.outline(); this.typing.place(); }
  /** Show another time than that of the playhead, which stays where it is; null shows its own again. */
  peek(time) { if (this.trial || (this.glance ?? null) === time) return; this.glance = time; this.redraw(); }

  /** Play backwards, or faster: without sound, twice as fast with each press. */
  shuttleBy(way) {
    if (way > 0 && !this.shuttle && !this.playback.playing) { this.toggle(); return; }
    const {time} = this.playback;
    if (this.playback.playing) this.playback.pause();
    this.shuttle = this.shuttle && Math.sign(this.shuttle) === way ? Math.max(-16, Math.min(16, this.shuttle * 2)) : way > 0 ? 2 : -1;
    this.ran = performance.now(); this.playback.seek(time); this.say(`${this.shuttle}×`, true); this.bar();
  }
  run() {
    const now = performance.now(), {length} = this.playback, time = Math.max(0, Math.min(length, this.playback.time + (now - this.ran) / 1000 * RATE * this.shuttle));
    this.ran = now;
    this.playback.seek(time); this.lanes.mark(time); this.lanes.follow(time); this.bar(); this.panel.moved(); this.redraw();
    if (time <= 0 || time >= length) this.halt();
  }
  halt() { if (this.shuttle) { this.shuttle = 0; this.say(""); } else if (this.playback.playing) this.toggle(); }

  // ---- trying what is on the shelf ----

  /** See or hear something of the shelf before it is on the timeline; the same once more ends it. */
  async tryOut(source, key = source) {
    const same = this.trial?.key === key;
    this.endTrial();
    if (same) return;
    if (this.playback.playing || this.shuttle) this.halt();
    const {time} = this.playback, blank = {...newProject({fps: this.project.fps}), width: this.project.width, height: this.project.height}, quiet = {...this.project, tracks: this.project.tracks.map((track) => track.kind === "sound" ? {...track, mute: true} : {...track, mute: true}), clips: this.project.clips};
    let project, from = 0, to;
    if (source.kind === "join") {
      const cut = nearestCut(this.project, time, {selected: this.selected}), length = Math.min(RATE, cut?.room || 0);
      if (!(length >= SHORTEST)) return;
      project = setJoin(quiet, new Set([cut.id]), {id: source.id, length}); from = Math.max(0, cut.time - length); to = cut.time + length;
    } else if (["effect", "filter", "text"].includes(source.kind)) {
      const put = place(quiet, source.kind === "text" ? {kind: "text", text: t("project.text.new"), style: source.style} : source.kind === "filter" ? {kind: "effect", id: "grade"} : source, {start: time, ...source.kind === "filter" && {filter: {id: source.id, amount: FILTERED}}});
      project = put.project; from = time; to = endOf(put.clip);
    } else {
      const own = source.kind === "file" ? {...source.file} : source.kind === "song" ? await songSource(source.song) : source;
      if (["video", "audio"].includes(own.kind) && !own.length) { const facts = await this.files.video(own.url).catch(() => ({})); own.length = Math.round((facts.seconds || 0) * RATE); Object.assign(own, {width: facts.width, height: facts.height, sound: facts.sound}); }
      const put = place(blank, own, {fit: "whole", ...own.kind === "video" && own.sound !== false && {own: true}});
      project = put.project; to = endOf(put.clip);
    }
    if (!this.project) return;
    const playback = new Playback(this.sounds, {failed: () => {}}), seen = !project.clips.length || project.clips.some((clip) => trackOf(project, clip.track).kind !== "sound");
    playback.set(project); playback.setLoop({from, to});
    this.trial = {key, project, playback, seen}; this.glance = null; this.frame.hidden = this.veil.hidden = true; this.pen.hide(); this.guide.hidden = this.guide.hidden || seen;
    this.panel.tried();
    await playback.play(from).catch((error) => this.fail(error));
  }
  /** Play a part once, to see what was just chosen for it. */
  async glimpse(from, to) {
    this.endTrial();
    if (this.playback.playing || this.shuttle) this.halt();
    const {project} = this, playback = new Playback(this.sounds, {failed: () => {}}), trial = this.trial = {key: "", project, playback, seen: true};
    playback.set(project); this.glance = null; this.frame.hidden = this.veil.hidden = true; this.pen.hide();
    from = Math.max(0, from);
    await playback.play(from).catch((error) => this.fail(error));
    setTimeout(() => { if (this.trial === trial) this.endTrial(); }, (to - from) / RATE * 1000);
  }
  /** The two pictures of the cut a transition would go to, small; without one, two pictures that differ. */
  async beside() {
    const cut = nearestCut(this.project, this.playback.time, {selected: this.selected}), sheet = () => { const page = new OffscreenCanvas(192, 108); return [page, page.getContext("2d")]; };
    if (cut) {
      const files = new Files(() => {}), page = document.createElement("canvas"), screen = new Screen(page, {files, scene: this.scene}), made = [], by = Math.round(RATE / 10), {project} = this;
      try {
        screen.resize(project, 192 * Math.max(1, 108 / 192 * project.width / project.height));
        for (const time of [cut.time - by, cut.time + by]) {
          await screen.drawExact({...project, clips: project.clips.map(({join, ...clip}) => clip)}, time);
          const [small, draw] = sheet(), scale = Math.max(192 / page.width, 108 / page.height);
          draw.drawImage(page, (192 - page.width * scale) / 2, (108 - page.height * scale) / 2, page.width * scale, page.height * scale); made.push(small);
        }
        return made;
      } catch { /* the two of below */ } finally { screen.close(); files.close(); }
    }
    const image = Object.assign(new Image(), {src: "/visuals-themes.jpg"});
    await image.decode().catch(() => {});
    return [3, 12].map((at) => { const [page, draw] = sheet(), wide = image.naturalWidth / 8, high = image.naturalHeight / 6; if (wide) draw.drawImage(image, at % 8 * wide, Math.floor(at / 8) * high, wide, high, 0, 0, 192, 108); return page; });
  }
  endTrial() { if (!this.trial) return; this.trial.playback.close(); this.trial = null; this.panel.tried(); this.begin(); this.redraw(); }

  /** How large the picture is seen: a part of its own size, or null for as large as there is room. The point in the middle stays there. */
  view(zoom) {
    const {stage, canvas} = this, part = (at, room, begin, size) => size ? (at + room / 2 - begin) / size : 0.5;
    const x = part(stage.scrollLeft, stage.clientWidth, canvas.offsetLeft, canvas.offsetWidth), y = part(stage.scrollTop, stage.clientHeight, canvas.offsetTop, canvas.offsetHeight);
    this.zoomed = zoom; this.redraw(true); this.bar();
    stage.scrollTo(canvas.offsetLeft + x * canvas.offsetWidth - stage.clientWidth / 2, canvas.offsetTop + y * canvas.offsetHeight - stage.clientHeight / 2);
  }
  fitCanvas() {
    const {clientWidth, clientHeight} = this.stage, {width, height} = this.project, full = this.root.classList.contains("full"), edge = full ? 0 : 1, zoom = !full && this.zoomed;
    this.stage.toggleAttribute("data-zoomed", Boolean(zoom)); this.size.textContent = zoom ? `${Math.round(zoom * 100)}%` : t("project.zoom.fit");
    const scale = zoom || Math.min((clientWidth - 40 * edge) / width, (clientHeight - 24 * edge) / height);
    if (!(scale > 0)) return;
    const wide = Math.round(width * scale);
    this.canvas.style.width = `${wide}px`; this.canvas.style.height = `${Math.round(height * scale)}px`;
    this.screen.resize(this.project, Math.min(width, wide * Math.min(2, devicePixelRatio || 1)));
  }

  async toggle() { this.endTrial(); if (this.shuttle) { this.halt(); return; } this.glance = null; if (this.playback.playing) this.playback.pause(); else if (this.playback.length) await this.playback.play(this.playback.at >= this.playback.length ? 0 : undefined); this.studio.playNotes(); this.panel.meters(); this.mixer.meters(); this.panel.moved(); this.bar(); this.redraw(); }
  seek(time) { this.endTrial(); this.glance = null; this.playback.seek(time); this.lanes.mark(this.playback.time); this.panel.moved(); this.studio.moved(); if (this.studio.listen) { this.studio.playNotes(); } this.bar(); this.redraw(); }
  setLoop(range) { this.loop = range && range.to > range.from ? range : null; this.playback.setLoop(this.loop); this.bar(); this.lanes.draw(); }
  /** What a loop is set around: the selected clips, or four seconds from here. */
  around() {
    const clips = this.project.clips.filter(({id}) => this.selected.has(id)), {time} = this.playback;
    return clips.length ? {from: Math.min(...clips.map(({start}) => start)), to: Math.max(...clips.map(endOf))} : {from: time, to: Math.min(this.playback.length, time + 4 * RATE)};
  }

  // ---- edits ----

  /** What a cut at a time is for: one clip, the selected ones, else the one of the main track, or whatever is there. */
  under_(time) {
    if (this.selected.size) return together(this.project, this.selected);
    const here = this.project.clips.filter((clip) => clip.start < time && endOf(clip) > time && !trackOf(this.project, clip.track).locked), main = mainOf(this.project).id, clip = here.find(({track}) => track === main) || here[0];
    return together(this.project, new Set(clip ? [clip.id] : []));
  }
  /** Cut at the playhead, or a clip at a time; `all` cuts through every track. */
  split(time = this.playback.time, id = null, all = false) {
    const ids = all ? null : id ? together(this.project, new Set([id])) : this.under_(time);
    // A transition stays whole.
    if (this.project.clips.some((clip) => clip.join && Math.abs(time - clip.start) * 2 < clip.join.length && (!ids || ids.has(clip.id) || onTrack(this.project, clip.track).some((other) => ids.has(other.id) && endOf(other) === clip.start)))) { this.say(t("project.join.nosplit")); return; }
    const {project, right} = ids && !ids.size ? {project: null, right: ids} : split(this.project, time, ids);
    if (!right.size) { this.say(t("project.split.none")); return; }
    if (this.selected.size || id) { this.selected = new Set(right); this.join = null; }
    this.commit(project, t("project.note.split"));
  }
  /** Drop what lies before (-1) or after (1) the playhead of a clip under it. */
  chop(side) {
    const {time} = this.playback, ids = this.under_(time), {project, right} = split(this.project, time, ids);
    if (!ids.size || !right.size) return;
    const left = new Set(project.clips.filter((clip) => endOf(clip) === time && [...right].some((id) => clipOf(project, id).track === clip.track)).map(({id}) => id)), first = [...right].map((id) => clipOf(project, id)).find(({track}) => track === mainOf(project).id);
    const start = side < 0 && this.magnet && first && project.clips.find((clip) => left.has(clip.id) && clip.track === first.track)?.start;
    if (this.selected.size) this.selected = side < 0 ? new Set(right) : left;
    this.commit(remove(project, side < 0 ? left : right), t("project.note.split"));
    if (Number.isFinite(start) && start !== false) this.seek(start);
  }
  remove() { if (this.pen.remove()) return;
    if (this.join) { this.commit(setJoin(this.project, new Set([this.join]), null), t("project.note.remove")); return; }
    if (this.selected.size) this.commit(remove(this.project, together(this.project, this.selected)), t("project.note.remove"));
  }
  /** A copy of clips, `by` further on, as Alt with a drag makes it. */
  copyTo(ids, by, track) {
    const copies = this.project.clips.filter(({id}) => ids.has(id)).map((clip) => track && ids.size === 1 && trackOf(this.project, track).kind === trackOf(this.project, clip.track).kind ? {...clip, track} : clip);
    this.paste(Math.max(0, Math.min(...copies.map(({start}) => start)) + Math.round(by)), copies);
  }
  /** Turn the selected clips off, or on again: they stay where they are and are neither seen nor heard. */
  turnOff() { const clips = this.project.clips.filter(({id}) => this.selected.has(id)); if (clips.length) this.commit(setClips(this.project, together(this.project, this.selected), {off: !clips.every(({off}) => off) || undefined}), t("project.note.look")); }
  /** A mark goes on the sound or video that is selected and moves with it; without one, on the time line. */
  flagHere() {
    const {time} = this.playback, [id] = this.selected, clip = this.selected.size === 1 && clipOf(this.project, id), on = hasBeats(clip) && time >= clip.start && time <= endOf(clip);
    this.commit(on ? toggleBeat(this.project, id, time) : toggleMark(this.project, time), t("project.mark"));
  }
  /** Mark the beats of the selected clip: `strong` those that begin a bar, `all` every one, null none. */
  async beats(which) {
    const [id] = this.selected, clip = clipOf(this.project, id);
    if (!hasBeats(clip)) return;
    if (!which) { this.commit(setBeats(this.project, id, null), t("project.beats.clear")); return; }
    try {
      this.say(t("project.beats.wait"), true);
      const {beatsOf} = await import("/project-beats.js"), found = (await beatsOf(clip.source, this.sounds))[which], now = this.project && clipOf(this.project, id);
      this.say(found.length ? "" : t("project.beats.none"));
      if (found.length && now?.source.url === clip.source.url && now.source.id === clip.source.id) this.commit(setBeats(this.project, id, found), t("project.beats"));
    } catch (error) { this.fail(error); }
  }
  beatMenu() { const [id] = this.selected, clip = clipOf(this.project, id); return [[t("project.beats.one"), null, () => this.beats("strong")], [t("project.beats.two"), null, () => this.beats("all")], null, [t("project.beats.clear"), null, () => this.beats(null), !clip?.beats]]; }
  nameMark(id, name) { this.commit(setMarks(this.project, this.project.marks.map((mark) => mark.id === id ? {...mark, name} : mark)), t("project.mark")); }
  dropMark(id) { this.commit(setMarks(this.project, this.project.marks.filter((mark) => mark.id !== id)), t("project.mark")); }
  /** Bring a clip into view when its track is above or below what is seen. */
  reveal(id) { requestAnimationFrame(() => requestAnimationFrame(() => this.time.querySelector(`.piece[data-clip="${CSS.escape(id)}"]`)?.scrollIntoView({block: "center"}))); }
  /** To the next cut or mark, or the one before. */
  hop(by) { const {time} = this.playback, list = edges(this.project), next = by > 0 ? list.find((at) => at > time + 48) : list.findLast((at) => at < time - 48); if (next !== undefined) this.seek(next); }
  /** Keep how a clip looks, to give it to others. */
  copyLook() { const [id] = this.selected, clip = clipOf(this.project, id); if (!clip) return; this.lookOf = trackOf(this.project, clip.track).kind; this.look = {...Object.fromEntries(LOOKS.map((name) => [name, clip[name]])), speed: clip.speed, curve: clip.curve, pitch: clip.pitch, keys: clip.keys, ...clip.source.kind === "text" && {text: {style: clip.source.style, look: clip.source.look, align: clip.source.align}}}; }
  /** The parts of the look that is kept, by what they are, for the window that asks which to give. */
  lookParts() {
    const {text, keys, speed, curve, pitch, ...look} = this.look || {}, sound = this.lookOf === "sound", some = (names) => names.some((name) => look[name] !== undefined);
    const parts = sound ? {volume: ["volume"], fades: ["fadeIn", "fadeOut"]} : {place: ["x", "y", "scale", "angle", "flipX", "flipY", "fit", "behind"], crop: ["crop"], mix: ["opacity", "blend"], mask: ["mask"], chroma: ["chroma"], filter: ["filter"], light: Object.keys(ADJUSTED), motion: ["enter", "leave", "loop", "fadeIn", "fadeOut"], effect: ["amount"], volume: ["volume"]};
    return {...Object.fromEntries(Object.entries(parts).filter(([, names]) => some(names))), ...keys && {keys: []}, ...text && {text: []}, ...speed !== undefined && {speed: []}};
  }
  pasteLook(parts = this.lookParts()) {
    if (!this.look) return;
    const names = new Set(Object.values(parts).flat()), {speed, curve, pitch} = this.look, text = parts.text && this.look.text, keys = parts.keys && this.look.keys, look = Object.fromEntries(Object.entries(this.look).filter(([name]) => names.has(name))), sound = ["volume", "fadeIn", "fadeOut"];
    const clips = this.project.clips.map((clip) => {
      if (!this.selected.has(clip.id)) return clip;
      const own = trackOf(this.project, clip.track).kind === "sound", next = {...clip};
      for (const [name, value] of Object.entries(look)) if (!own || sound.includes(name)) { if (value === undefined) delete next[name]; else next[name] = value; }
      if (!keys) { for (const name of names) if (next.keys?.[name]) { const {[name]: gone, ...rest} = next.keys; if (Object.keys(rest).length) next.keys = rest; else delete next.keys; } }
      const moved = keys && Object.fromEntries(Object.entries(keys).filter(([name]) => own === (name === "volume")).map(([name, list]) => [name, list.filter(([at]) => at <= clip.length)]).filter(([, list]) => list.length));
      if (keys) { if (Object.keys(moved).length) next.keys = moved; else delete next.keys; }
      for (const name of ["fadeIn", "fadeOut"]) if (next[name] > clip.length / 2) next[name] = Math.floor(clip.length / 2);
      if (text && clip.source.kind === "text") next.source = {...clip.source, ...text};
      return next;
    });
    let next = {...this.project, clips};
    if (parts.speed) for (const id of together(next, this.selected)) if (SOURCES[clipOf(next, id).source.kind].ends) next = setClips(this.sped(next, id, speed, curve), new Set([id]), {pitch});
    this.commit(next, t("project.note.look"));
  }
  /** Hold the picture at the playhead for three seconds. */
  async freeze(id) {
    const clip = clipOf(this.project, id), {time} = this.playback, {source} = clip;
    try {
      const {sink} = await this.files.video(source.url), sample = await sink?.().getSample(((clip.from || 0) + sourceAt(clip, time - clip.start)) / RATE);
      if (!sample) throw new Error(t("visuals.media.unreadable"));
      const page = new OffscreenCanvas(sample.displayWidth, sample.displayHeight);
      sample.draw(page.getContext("2d"), 0, 0, page.width, page.height); sample.close();
      const name = `${source.name || t("project.kind.video")} ${clock(time)}`, url = await this.upload(new File([await page.convertToBlob({type: "image/png"})], `${name}.png`), "png");
      const {project, clip: made} = freeze(this.project, id, time, {kind: "image", url, name}, 3 * RATE);
      if (!made) return;
      this.selected = new Set([made.id]);
      this.commit(project, t("project.freeze"));
      this.say("");
    } catch (error) { this.fail(error); }
  }
  /** Play a video backwards, or forward again. The part that is seen is written as a file of its own. */
  async reverse(id) {
    const clip = clipOf(this.project, id), was = clip?.source.forward;
    if (clip?.source.kind !== "video" || this.making) return;
    const put = (source, from) => this.commit({...this.project, clips: this.project.clips.map((other) => other.id === id ? {...other, source, from} : other)}, t("project.reverse"));
    if (was) {
      // What is cut off at one end now was at the other end then.
      const {source, from, length} = was; put(source, Math.max(0, Math.round(from + length - clip.from - clip.length * (clip.speed || 1)))); return;
    }
    const abort = this.making = new AbortController(), name = this.mediaName("mp4"), address = `/api/projects/${this.id}/media?file=${name}`, post = this.poster(address);
    this.bar();
    try {
      const {writeReversed} = await import("/project-reverse.js"), length = Math.min(Math.round(clip.length * (clip.speed || 1)), clip.source.length - clip.from);
      const bytes = await writeReversed({clip, files: this.files, sounds: this.sounds, fps: this.project.fps, signal: abort.signal, send: (at, part) => post(`at=${at}`, part), progress: (share) => this.say(`${t("project.reverse")} ${Math.round(share * 100)}%`, true)});
      await post(`finish=${bytes}`);
      this.say("");
      const now = clipOf(this.project, id);
      if (now?.source.url !== clip.source.url || now.from !== clip.from || now.length !== clip.length) throw new Error(t("project.reverse.changed"));
      this.making = null;
      put({...clip.source, url: address, length, forward: {source: clip.source, from: clip.from, length}}, 0);
    } catch (error) { post("cancel=1").catch(() => {}); this.fail(error); } finally { this.making = null; this.bar(); }
  }
  /** Take a video apart where one shot ends and the next one begins. */
  async scenes(id) {
    const clip = clipOf(this.project, id);
    if (clip?.source.kind !== "video" || this.making) return;
    const abort = this.making = new AbortController();
    this.bar();
    try {
      const {findCuts} = await import("/project-cuts.js"), cuts = await findCuts({clip, files: this.files, signal: abort.signal, progress: (share) => this.say(`${t("project.scenes")} ${Math.round(share * 100)}%`, true)});
      const now = clipOf(this.project, id);
      if (now?.source.url !== clip.source.url || now.from !== clip.from || now.length !== clip.length) throw new Error(t("project.reverse.changed"));
      let {project} = this, ids = together(project, new Set([id]));
      for (const at of cuts) { const next = split(project, now.start + at, ids); if (next.right.size) { project = next.project; ids = next.right; } }
      const count = project.clips.filter(({track}) => track === now.track).length - this.project.clips.filter(({track}) => track === now.track).length;
      this.say(count ? t("project.scenes.done", {count: count + 1}) : t("project.scenes.none"));
      if (count) this.commit(project, t("project.note.split"));
    } catch (error) { this.fail(error); } finally { this.making = null; this.bar(); }
  }
  mirror() { const [id] = this.selected; this.change({flipX: !clipOf(this.project, id).flipX}); }
  /** A quarter of a turn to the right. */
  rotate() { const clip = clipOf(this.project, [...this.selected][0]), angle = valueAt(clip, "angle", this.playback.time - clip.start, 0) + 90; this.change({angle: angle > 180 ? angle - 360 : angle}); }
  /** Another file in the place of a clip. */
  replace(id) {
    const {kind} = trackOf(this.project, clipOf(this.project, id).track), picker = el("input", {type: "file", accept: Object.keys(KIND).filter((ending) => (KIND[ending] === "audio") === (kind === "sound")).map((ending) => `.${ending}`).join()});
    picker.onchange = async () => {
      const [file] = picker.files;
      if (!file) return;
      const last = file.name.toLowerCase().split(".").pop(), ending = ENDINGS[last] || last;
      try {
        const url = await this.upload(file, ending), source = {kind: KIND[ending], url, name: file.name};
        if (source.kind !== "image") { const facts = await this.files.video(url); source.length = Math.round((facts.seconds || 0) * RATE); if (source.kind === "video") Object.assign(source, {width: facts.width, height: facts.height, sound: facts.sound}); if (!source.length) throw new Error(t("visuals.media.unreadable")); }
        this.commit(swap(this.project, id, source), t("project.replace"));
        this.say("");
      } catch (error) { this.fail(error); }
    };
    picker.click();
  }
  copy() { this.copies = this.project.clips.filter(({id}) => together(this.project, this.selected).has(id)); }
  /** Copies go where they were; on the main track with its magnet they lie at the nearest cut. */
  paste(time = this.playback.time, copies = this.copies) {
    if (!copies.length) return;
    if (this.path.length && copies.some(({source}) => this.path.some((_, i) => holds(source, compoundAt(this.whole, this.path.slice(0, i + 1)).source.id)))) { this.say(t("project.compound.self")); return; }
    if (copies.some(({source}) => this.path.length + depthOf(source) > DEEPEST)) { this.say(t("project.compound.deep")); return; }
    if (this.path.length && copies.some(({source}) => source.kind === "pending")) { this.say(t("project.compound.wait")); return; }
    const main = mainOf(this.project), pinned = this.magnet && !main.locked && copies.some(({track}) => track === main.id), {project, ids} = paste(this.project, copies.map((clip) => pinned && clip.track === main.id ? {...clip, start: clip.start + lengthOf(this.project)} : clip).map((clip, i, all) => pinned && clip.link && all.some((other) => other.link === clip.link && other.track === main.id) && clip.track !== main.id ? {...clip, start: clip.start + lengthOf(this.project)} : clip), pinned ? lengthOf(this.project) + time : time);
    const those = new Set([...ids].filter((id) => clipOf(project, id).track === main.id));
    this.selected = ids;
    this.commit(those.size && pinned ? insert(project, those, time, {linked: this.linked, before: this.project}) : project, t("project.note.add"));
  }
  /** Where a value moves over time, it is changed at the playhead. */
  change(change, merge) { this.commit(this.changed(change), t("project.note.look"), merge && `${merge} ${[...this.selected].join()}`); }
  /** The project with a look for what is selected. The captions of a track look alike, unless the person wants only this one. */
  changed(change, project = this.project, time = this.playback.time) {
    const [id] = this.selected, clip = clipOf(project, id), {selected} = this;
    if (selected.size !== 1 || !this.alike || !clip?.source.caption) return setAt(project, selected, change, time);
    return setAt(project, new Set(captionsWith(project, clip).map((one) => one.id)), change, time);
  }
  /** Change how the selected texts are written: `look` has only what is different, and each text keeps the rest. */
  restyle({look, ...change}, merge) {
    const {project, selected} = this, [id] = selected, clip = clipOf(project, id), ids = selected.size === 1 && this.alike && clip?.source.caption ? new Set(captionsWith(project, clip).map((one) => one.id)) : selected;
    this.commit({...project, clips: project.clips.map((one) => ids.has(one.id) && one.source.kind === "text" && !trackOf(project, one.track).locked ? {...one, source: {...one.source, ...change, ...look && {look: {...one.source.look, ...look}}}} : one)}, t("project.note.look"), merge && `${merge} ${[...selected].join()}`);
  }
  /** Bring the selected clips to one loudness, each by what it sounds like without a volume of its own; or let them be as they were. */
  async even(on) {
    const ids = [...this.selected], found = new Map();
    try {
      if (on) for (const id of ids) {
        const clip = clipOf(this.project, id), {volume, even, keys, fadeIn, fadeOut, soundIn, soundOut, join, ...rest} = clip, own = trackOf(this.project, clip.track).kind === "picture";
        if (own && !clip.own) continue;
        const alone = {...rest, id: "one", track: own ? "p" : "s", start: 0};
        found.set(id, evened(await render({...this.project, volume: 1, tracks: [{id: "p", kind: "picture"}, {id: "s", kind: "sound", volume: 1, pan: 0}], clips: [alone]}, this.sounds, {to: clip.length})));
      }
      this.commit({...this.project, clips: this.project.clips.map((clip) => { if (!ids.includes(clip.id) || on && !found.has(clip.id) || trackOf(this.project, clip.track).locked) return clip; const {even, ...rest} = clip; return on ? {...rest, even: found.get(clip.id)} : rest; })}, t("project.note.look"));
    } catch (error) { this.fail(error); this.panel.facts(); }
  }
  /** Take values of the selected clips back to how they are at first. */
  plain(names) { this.commit(this.without(this.project, this.selected, names, {}), t("project.note.look")); }
  /** Give values of the selected clip, as they are at the playhead, to every clip of its track. */
  spread(names) {
    const {project} = this, [id] = this.selected, clip = clipOf(project, id), {time} = this.playback, values = Object.fromEntries(names.map((name) => [name, valueAt(clip, name, time - clip.start)]));
    this.commit(this.without(project, new Set(project.clips.filter((one) => one.track === clip.track && one.source.kind !== "pending").map((one) => one.id)), names, values), t("project.note.look")); this.say(t("project.all.done"));
  }
  /** `ids` with `values` in the place of what they have by those names, keys as well. */
  without(project, ids, names, values) {
    const bare = {...project, clips: project.clips.map((clip) => { if (!ids.has(clip.id) || !clip.keys || trackOf(project, clip.track).locked) return clip; const {keys, ...rest} = clip, left = Object.entries(keys).filter(([name]) => !names.includes(name)); return {...rest, ...left.length && {keys: Object.fromEntries(left)}}; })};
    return setClips(bare, ids, Object.fromEntries(names.map((name) => [name, values[name]])));
  }
  /** Let a person take a color from the picture of a clip, which is shown alone and as it was filmed. */
  pick(id, on) {
    if (this.dropper.on) { this.dropper.stop(); return; }
    this.endTrial(); if (this.playback.playing || this.shuttle) this.halt();
    const clip = clipOf(this.project, id), {time} = this.playback;
    if (time < clip.start || time >= endOf(clip)) this.seek(clip.start);
    const {chroma, filter, mask, blend, keys, opacity, enter, leave, loop, ...bare} = clip;
    for (const name of Object.keys(ADJUSTED)) delete bare[name];
    const {mask: shape, opacity: seen, ...moves} = keys || {};
    this.dropper.start({...this.project, clips: [{...bare, keys: Object.fromEntries(Object.entries(moves).filter(([name]) => !(name in ADJUSTED)))}]}, on);
    this.sheet(null);
  }
  sped(project, id, value, curve = null) { const loose = {loose: this.magnet && clipOf(project, id).track === mainOf(project).id}; return curve ? setCurve(project, id, curve, loose) : setSpeed(project, id, value || 1, loose); }
  /** A speed that changes, or null for none. The sound that belongs to a video follows it. */
  curve(curve, merge) { let next = this.project; for (const id of together(this.project, this.selected)) next = this.sped(next, id, 1, curve); this.commit(next, t("project.note.speed"), merge && `curve ${[...this.selected].join()}`); }
  /** Whether what is faster also sounds higher. */
  pitch(on) { this.commit(setClips(this.project, together(this.project, this.selected), {pitch: on || undefined}), t("project.speed.pitch")); }
  speed(value) { let next = this.project; for (const id of together(this.project, this.selected)) next = this.sped(next, id, value); this.commit(next, t("project.note.speed"), `speed ${[...this.selected].join()}`); }
  /** Take the sound of the selected videos out as clips of their own, or put it back. */
  sound() {
    let next = this.project;
    for (const id of this.selected) { const clip = clipOf(next, id); if (bringsSound(clip.source) && clip.source.sound !== false) next = clip.own ? takeSound(next, id) : putSound(next, id); }
    if (next !== this.project) this.commit(next, t("project.sound.split"));
  }
  group(on) { this.commit(setGroup(this.project, this.selected, on && this.selected.size > 1 ? newId() : null), t(on ? "project.do.group" : "project.do.ungroup")); }

  // ---- transitions ----

  /** Put a transition on the cut nearest to the playhead, or on the one it was dropped on. */
  addJoin(id, cut = nearestCut(this.project, this.playback.time, {selected: this.selected})) {
    if (!cut) { this.say(t("project.join.none")); return; }
    if (cut.room < 2 * SHORTEST) { this.say(t("project.join.short")); return; }
    const was = clipOf(this.project, cut.id).join;
    this.selected = new Set(); this.join = cut.id;
    this.commit(setJoin(this.project, new Set([cut.id]), {id, length: was?.length ?? Math.min(cut.room, Math.round(JOIN_LENGTH * RATE))}), t("project.tab.joins"));
  }
  /** The transition that is chosen, on every cut of its track. */
  joinAll() { const clip = clipOf(this.project, this.join); if (!clip?.join) return; this.commit(joinAll(this.project, clip.track, clip.join), t("project.join.all")); this.say(t("project.join.done", {count: cutsOf(this.project, clip.track).length})); }

  setTrack(id, change, merge) { this.commit(setTrack(this.project, id, change), t("project.note.track"), merge && `${merge} ${id}`); }
  mark(id, name, usual) { this.commit(toggleKey(this.project, id, name, this.playback.time, usual), t("project.note.look")); }
  /** A new track is chosen at once: what is added next goes there. */
  addTrack(kind, at) {
    const {project, track} = addTrack(this.project, kind, {}, at);
    this.selected = new Set(); this.track = this.fresh = track.id;
    this.commit(project, t("project.note.track"));
    if (kind === "effect" || kind === "text") this.panel.show(kind === "text" ? "text" : "effects");
  }
  moveTrack(id, to) { this.commit(moveTrack(this.project, id, to), t("project.note.track")); }
  removeTrack(id) { const next = removeTrack(this.project, id); if (next === this.project) this.say(t("project.track.last")); else { this.track = null; this.commit(next, t("project.note.track")); } }
  shape(name) { const [width, height] = SIZES[name]; this.commit({...this.project, width, height}, t("project.note.shape")); this.redraw(true); }

  add(source, options = {}) {
    const {project, clip} = this.put(source, {start: this.playback.time, ...options, track: options.track ?? this.track});
    this.selected = new Set([clip.id]); this.join = null;
    this.commit(project, t("project.note.add"));
    return clip;
  }
  /** Where something new goes: on the main track the others make room for a picture, at the nearest cut. */
  put(source, {start, track, ...more}) {
    const main = mainOf(this.project), chosen = track && trackOf(this.project, track);
    if (!this.magnet || SOURCES[source.kind]?.track !== "picture" || main.locked || chosen?.kind === "picture" && chosen !== main) return place(this.project, source, {start, track, ...more});
    const {project, clip} = place(this.project, source, {...more, track: main.id, start: lengthOf(this.project)}), next = insert(project, new Set([clip.id]), start, {linked: this.linked, before: this.project});
    return {project: next, clip: clipOf(next, clip.id)};
  }

  // ---- what there is to add ----

  label({source, filter}) {
    if (source.kind === "text") return source.text.replace(/\s+/g, " ") || t("project.text");
    if (source.kind === "effect") return t(filter && source.id === "grade" ? `project.filter.${filter.id}` : `project.effect.${source.id}`);
    if (source.kind === "join") return t(`project.join.${source.id}`);
    if (source.kind === "theme") return t(source.id === ENDING.id ? "visuals.clip.ending" : `visuals.theme.${source.id}`);
    if (source.kind === "stem") return `${stemName(source.stem)} · ${source.name || ""}`;
    return source.name || t(`project.kind.${source.kind}`);
  }

  /** A filter over a time of the film, or on the picture it is dropped on. */
  addFilter(id, {over, ...options} = {}) {
    const filter = {id, amount: FILTERED}, clip = over && clipOf(this.project, over);
    if (!clip || trackOf(this.project, clip.track).kind !== "picture") { this.add({kind: "effect", id: "grade"}, {filter, ...options}); return; }
    this.selected = new Set([clip.id]); this.join = null;
    this.commit(setClips(this.project, this.selected, {filter}), t("project.filter"));
  }

  async addSong(song, options) {
    const source = await songSource(song);
    if (!this.project.name && !this.project.clips.length) this.project = {...this.project, name: source.name};
    return this.add(source, options);
  }

  /** Put a song's stems, each on a track of its own, in the place of its clip; `mix` as in `splitStems`. */
  async stems(clip, mix) {
    const state = await get(`/api/sessions/${clip.source.id}/stems`);
    if (!state.stems?.length) { this.say(t("project.stems.none")); return; }
    this.selected = new Set();
    let next = splitStems(withoutStems(this.project, clip), clip, stamped(state), {name: stemName, mix, keep: true});
    // A stem whose notes play on a track of their own stays off, or both would sound.
    const played = new Set(next.clips.filter(({source, off}) => source.notes?.song === clip.source.id && !off).map(({source}) => source.notes.stem));
    next = setClips(next, new Set(next.clips.filter(({source}) => source.kind === "stem" && source.id === clip.source.id && played.has(source.stem)).map(({id}) => id)), {off: true});
    this.commit(next, t("project.note.stems"));
  }

  /** Choose the song, or its first stem, so that what can be done with it is beside it. */
  showStems(id) {
    if (!this.project) return;
    const clip = this.project.clips.find(({source}) => source.kind === "song" && source.id === id) || this.project.clips.find(({source}) => source.id === id);
    if (clip) { this.select(new Set([clip.id])); if (matchMedia("(max-width:820px)").matches) this.sheet("facts"); }
  }

  /** Put the words of a song on a text track, each line at its time. */
  async lyrics(clip, found = null) {
    const state = found ? {} : await get(`/api/sessions/${clip.source.id}/stems`), names = (state.stems || []).map(({name}) => name).filter((name) => name.startsWith("vocals"));
    for (const name of names) { found = await get(`/api/sessions/${clip.source.id}/stems/${name}/lyrics`).catch(() => null); if (found?.lines?.length) break; }
    if (!found?.lines?.length) { this.say(t("project.lyrics.none")); return; }
    const made = addTrack(this.project, "text", {name: t("project.lyrics")});
    let next = made.project;
    for (const {source, ...more} of lyricClips(found, clip)) next = place(next, source, {...more, y: 0.34, track: made.track.id}).project;
    this.commit(next, t("project.lyrics"));
  }

  /** Files that were chosen or dropped wait on the shelf; on a phone there is no shelf to drag from, so they go to the playhead. */
  addFiles(files, where = null) { return this.pool.bring(files, where || (matchMedia("(max-width:820px)").matches ? {} : null)); }

  mediaName(ending) { return `${Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")}.${ending}`; }
  poster(address) { return async (query, body) => { const response = await fetch(`${address}&${query}`, {method: "POST", body}); if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText); }; }
  /** Send a file to the project. Gives its address. */
  async upload(file, ending, tell = (percent) => this.say(t("project.file.adding", {name: file.name, percent}), true)) {
    const address = `/api/projects/${this.id}/media?file=${this.mediaName(ending)}`, post = this.poster(address);
    try {
      for (let at = 0; at < file.size; at += PIECE) { tell(Math.round(at / file.size * 100)); await post(`at=${at}`, file.slice(at, at + PIECE)); }
      await post(`finish=${file.size}`);
      return address;
    } catch (error) { post("cancel=1").catch(() => {}); throw error; }
  }

  /** Put files on the timeline, pictures after pictures and sounds after sounds; a video plays its own sound. */
  async addMedia(files, {start = this.playback.time, track = this.track} = {}) {
    const known = [], {id} = this, made = new Set(), at = {};
    for (const file of files) known.push(await this.pool.facts(file));
    if (this.id !== id || !this.project) return;
    const now = this.project;
    let next = now;
    try {
      for (const {kind, url, name, length, width, height, sound, group, made: how} of known) {
        const row = SOURCES[kind].track, video = kind === "video", source = {kind, url, name, ...kind !== "image" && {length}, ...video && {width, height, ...sound === false && {sound}}, ...group && {group}, ...how && {made: how}};
        const {project, clip} = this.put(source, {start: at[row] ?? start, track, ...video && sound !== false && {own: true}});
        next = this.project = project; at[row] = endOf(clip); made.add(clip.id);
      }
    } finally { this.project = now; }
    this.selected = made; this.join = null;
    this.commit(next, t("project.note.add"));
  }

  drop(event, start, track, cut) {
    const kept = event.dataTransfer.getData("application/x-ace-source");
    if (cut !== undefined) { this.addJoin(JSON.parse(kept).id, cut); return; }
    const source = kept && JSON.parse(kept);
    if (source?.kind === "filter") this.addFilter(source.id, {start, track, over: event.target.closest?.(".piece")?.dataset.clip});
    else if (source) this.panel.put(source, {start, track});
    else if (event.dataTransfer.files.length) this.addFiles([...event.dataTransfer.files], {start, track});
  }

  // ---- small pictures on the timeline ----

  strip(clip, draw, {left, right, from, to, height, zoom, again}) {
    const {source} = clip, wide = height * (source.width && source.height ? Math.min(2.4, source.width / source.height) : 1.6);
    if (source.kind === "theme") {
      const sheet = this.themes ||= (() => { const image = new Image(); image.src = "/visuals-themes.jpg"; image.onload = again; return image; })(), index = this.panel.themeIndex(source.id);
      if (!sheet.complete || !sheet.naturalWidth || index < 0) return;
      const w = sheet.naturalWidth / 8, h = sheet.naturalHeight / 6;
      for (let x = left + Math.floor((from - left) / wide) * wide; x < to; x += wide) draw.drawImage(sheet, index % 8 * w, Math.floor(index / 8) * h, w, h, x, 0, wide, height);
      return;
    }
    if (source.kind === "code") { this.sketch(clip, draw, {left, from, to, height, zoom, again}); return; }
    if (isCompound(source)) { this.shots(clip, draw, {left, from, to, height, zoom, again}); return; }
    if (source.kind === "image") {
      const entry = this.files.image(source.url), {element} = entry;
      if (!element) { if (!entry.told) { entry.told = true; entry.ready.then(again, () => {}); } return; }
      const w = height * element.width / element.height;
      for (let x = left + Math.floor((from - left) / w) * w; x < to; x += w) draw.drawImage(element, x, 0, w, height);
      return;
    }
    // A frame is read once for each step of the video and kept small.
    let strip = this.strips.get(source.url);
    if (!strip) this.strips.set(source.url, strip = {shots: new Map(), asked: new Set()});
    const speed = clip.speed || 1, step = Math.max(1, 2 ** Math.round(Math.log2(wide / zoom * speed)));
    for (let x = left + Math.floor((from - left) / wide) * wide; x < to; x += wide) {
      const second = Math.floor((clip.from / RATE + sourceAt(clip, Math.max(0, x - left) / zoom * RATE) / RATE) / step) * step, shot = strip.shots.get(second) || [...strip.shots.entries()].filter(([at]) => Math.abs(at - second) <= step * 4).sort((a, b) => Math.abs(a[0] - second) - Math.abs(b[0] - second))[0]?.[1];
      if (shot) draw.drawImage(shot, x, 0, wide, height);
      if (!strip.asked.has(second)) { strip.asked.add(second); this.shoot(source, strip, second, again); }
    }
  }

  /** A compound on the timeline: a few of its pictures, drawn anew when it changes. */
  shots(clip, draw, {left, from, to, height, zoom, again}) {
    const {source} = clip, key = `${source.id}/${source.stamp}`, wide = Math.round(height * source.width / source.height), COUNT = 8;
    let strip = this.strips.get(key);
    if (!strip) {
      for (const old of this.strips.keys()) if (old.startsWith?.(`${source.id}/`)) { strip = this.strips.get(old); this.strips.delete(old); }
      // Until the new ones are there the old ones are shown.
      this.strips.set(key, strip = {shots: strip?.shots || []});
      this.drawing = (this.drawing || Promise.resolve()).then(async () => {
        if (!this.scene || this.strips.get(key) !== strip) return;
        const files = new Files(() => {}), canvas = document.createElement("canvas"), screen = new Screen(canvas, {files, scene: this.scene}), project = inside(clip, this.project.fps), shots = [];
        try {
          screen.resize(project, wide * 2);
          for (let i = 0; i < COUNT; i++) { await screen.drawExact(project, Math.floor(source.length * (i + 0.5) / COUNT)).catch(() => {}); shots.push(await createImageBitmap(canvas)); }
          strip.shots = shots;
        } finally { screen.close(); files.close(); if (this.lanes) again(); }
      }).catch(() => {});
    }
    if (!strip.shots.length) return;
    for (let x = left + Math.floor((from - left) / wide) * wide; x < to; x += wide) draw.drawImage(strip.shots[Math.max(0, Math.min(COUNT - 1, Math.floor(placeIn(clip, Math.max(0, x + wide / 2 - left) / zoom * RATE) / source.length * COUNT)))], x, 0, wide, height);
  }

  /** A program on the timeline: a few of its frames, drawn once for each version of it. */
  sketch(clip, draw, {left, from, to, height, zoom, again}) {
    const key = `${clip.id} ${clip.length} ${clip.source.code}`, wide = Math.round(height * this.project.width / this.project.height);
    let strip = this.strips.get(key);
    if (!strip) {
      this.strips.set(key, strip = {shots: []});
      (async () => {
        const {Program} = await import("/project-code.js"), program = new Program(clip.source.code, () => {}), size = {width: Math.max(2, wide * 2), height: height * 2};
        if (this.scene.songOf(clip)) await this.scene.entry(clip).ready;
        try {
          for (const share of [0.08, 0.3, 0.52, 0.74, 0.95]) {
            const {element} = await program.draw(this.scene.moment(clip, Math.round(clip.length * share), size, this.project.fps)), page = new OffscreenCanvas(size.width, size.height);
            page.getContext("2d").drawImage(element, 0, 0);
            strip.shots.push(page.transferToImageBitmap());
          }
        } finally { program.close(); again(); }
      })().catch(() => {});
    }
    if (!strip.shots.length) return;
    const count = Math.max(1, Math.round(clip.length / RATE * zoom / wide));
    for (let x = left + Math.floor((from - left) / wide) * wide; x < to; x += wide) draw.drawImage(strip.shots[Math.min(strip.shots.length - 1, Math.max(0, Math.floor((x - left) / wide / count * strip.shots.length)))], x, 0, wide, height);
  }

  shoot(source, strip, second, again) {
    strip.queue = (strip.queue || Promise.resolve()).then(async () => {
      if (!this.files) return;
      const facts = await this.files.video(source.url);
      strip.sink ??= facts.sink?.() || null;
      if (!strip.sink) return;
      const sample = await strip.sink.getSample(second);
      if (!sample) return;
      const page = new OffscreenCanvas(Math.round(104 * sample.displayWidth / sample.displayHeight), 104);
      sample.draw(page.getContext("2d"), 0, 0, page.width, page.height);
      sample.close();
      strip.shots.set(second, page.transferToImageBitmap());
      if (strip.shots.size > 240) strip.shots.delete(strip.shots.keys().next().value);
      again();
    }).catch(() => {});
  }

  // ---- hands on the picture ----

  /** The outline of the one selected picture or text. */
  outline() {
    const [id] = this.selected, box = !this.trial && !this.dropper.on && (this.glance ?? null) === null && this.selected.size === 1 && !this.playback?.playing && this.screen?.boxes?.find((one) => one.id === id);
    this.box = box || null;
    this.frame.hidden = !box || Boolean(box.effect); this.veil.hidden = true; this.pen.hide();
    if (!box) return;
    const scale = this.canvas.clientWidth / this.screen.width, clip = clipOf(this.project, id), mask = maskAt(clip, this.playback.time - clip.start), still = Boolean(trackOf(this.project, clip.track).locked);
    const lay = (node, x, y, width, height, angle) => { Object.assign(node.style, {left: `${this.canvas.offsetLeft + x * scale}px`, top: `${this.canvas.offsetTop + y * scale}px`, width: `${width * scale}px`, height: `${height * scale}px`, transform: `translate(-50%,-50%) rotate(${angle}rad)`}); node.toggleAttribute("data-still", still); };
    lay(this.frame, box.x, box.y, box.width, box.height, box.angle);
    this.frame.toggleAttribute("data-in", Math.max(Math.abs(Math.cos(box.angle)) * box.height, Math.abs(Math.sin(box.angle)) * box.width) / 2 + box.y > this.screen.height * 0.93);
    if (!mask) return;
    const side = Math.min(box.width, box.height), s = Math.sin(box.angle), c = Math.cos(box.angle), x = mask.x * box.width, y = mask.y * box.height, long = ["linear", "band"].includes(mask.shape);
    this.veil.hidden = false; this.veil.dataset.shape = mask.shape;
    if (mask.shape === "pen") {
      this.pen.show(box, still); this.veil.hidden = !mask.closed;
      const reach = (n, by) => mask.points.reduce((most, one) => Math.max(most, Math.abs(one[n])), 0.1) * 2 * by * side;
      lay(this.veil, box.x + x * c - y * s, box.y + x * s + y * c, reach(0, mask.w), reach(1, mask.h), box.angle + mask.angle * Math.PI / 180);
      return;
    }
    lay(this.veil, box.x + x * c - y * s, box.y + x * s + y * c, long ? side : mask.w * side, mask.shape === "linear" ? 0 : mask.h * side, box.angle + mask.angle * Math.PI / 180);
  }

  /** Pull at a handle of the selected clip or of its mask. */
  handle(event, of) {
    const {hand} = event.target.dataset, {box} = this, [id] = this.selected, before = this.project, clip = clipOf(before, id);
    if (!hand || event.button || !box || !clip || trackOf(before, clip.track).locked) return;
    event.preventDefault(); event.stopPropagation();
    const {time} = this.playback, at = time - clip.start, view = this.canvas.getBoundingClientRect(), scale = view.width / this.screen.width, mask = maskAt(clip, at), side = Math.min(box.width, box.height);
    // A place in the frame's pixels, and seen from a middle that is turned.
    const spot = ({clientX, clientY}) => [(clientX - view.left) / scale, (clientY - view.top) / scale], seen = ([x, y], [mx, my], angle) => { const s = Math.sin(angle), c = Math.cos(angle), dx = x - mx, dy = y - my; return [dx * c + dy * s, dy * c - dx * s]; };
    const middle = [box.x, box.y], inside = mask && [mask.x * box.width, mask.y * box.height], s = Math.sin(box.angle), c = Math.cos(box.angle);
    const center = of === "clip" ? middle : [box.x + inside[0] * c - inside[1] * s, box.y + inside[0] * s + inside[1] * c], start = spot(event), far = ([x, y]) => Math.hypot(x - center[0], y - center[1]), way = ([x, y]) => Math.atan2(y - center[1], x - center[0]) * 180 / Math.PI;
    const upright = (angle, free) => { angle = ((angle + 180) % 360 + 360) % 360 - 180; const near = Math.round(angle / 45) * 45; return Math.round((!free && Math.abs(angle - near) < 4 ? near : angle) * 10) / 10; };
    const least = (value) => Math.round(Math.max(0.02, Math.min(8, value)) * 1000) / 1000;
    const pull = (last) => {
      const now = spot(last);
      if (of === "clip") return hand === "turn" ? {angle: upright(valueAt(clip, "angle", at, 0) + way(now) - way(start), last.altKey)} : {scale: least(valueAt(clip, "scale", at, 1) * far(now) / Math.max(1, far(start)))};
      if (hand === "turn") return {mask: {...mask, angle: upright(mask.angle + way(now) - way(start), last.altKey)}};
      if (hand === "at") { const [x, y] = seen(now, middle, box.angle), put = (value) => this.snap && !last.metaKey && !last.ctrlKey && Math.abs(value) < 0.012 ? 0 : value; return {mask: {...mask, x: put(x / box.width), y: put(y / box.height)}}; }
      const [x, y] = seen(now, center, box.angle + mask.angle * Math.PI / 180);
      return {mask: {...mask, ...hand === "w" ? {w: least(Math.abs(x) * 2 / side)} : {h: least(Math.abs(y) * 2 / side)}, ...last.shiftKey && {w: least(Math.abs(hand === "w" ? x : y) * 2 / side), h: least(Math.abs(hand === "w" ? x : y) * 2 / side)}}};
    };
    this.pull(event, (last) => of === "clip" ? this.changed(pull(last), before, time) : setAt(before, new Set([id]), pull(last), time));
  }

  /** Follow the pointer: `made` gives the project for where it is, and the last one is kept. */
  pull(event, made) {
    const before = this.project, {pointerId} = event;
    let next = null;
    const on = (last) => { if (last.pointerId !== pointerId) return; const one = made(last); if (one) { this.project = next = one; this.paint(); this.panel.moved(); } };
    const off = (last) => {
      if (last.pointerId !== pointerId) return;
      removeEventListener("pointermove", on); removeEventListener("pointerup", off); removeEventListener("pointercancel", off);
      this.project = before;
      for (const line of this.lines) line.hidden = true;
      if (next && last.type === "pointerup") this.commit(next, t("project.note.look")); else this.redraw();
    };
    addEventListener("pointermove", on); addEventListener("pointerup", off); addEventListener("pointercancel", off);
  }

  /** What of the picture is under the pointer. */
  pointed(event) { const box = this.canvas.getBoundingClientRect(); return this.screen.hit((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height); }
  hold(event) {
    if (!this.project || event.button) return;
    if (this.dropper.on) { this.dropper.take(event); return; }
    const box = this.canvas.getBoundingClientRect(), id = this.pointed(event);
    this.root.focus({preventScroll: true});
    if (!id) { this.select(new Set()); return; }
    if (!this.selected.has(id)) this.select(new Set([id]));
    const clip = clipOf(this.project, id), before = this.project, {time} = this.playback, at = time - clip.start, from = [valueAt(clip, "x", at, 0), valueAt(clip, "y", at, 0)];
    if (trackOf(before, clip.track).locked) return;
    let far = false;
    const shape = this.screen.boxes.find((one) => one.id === id), {offsetLeft: left, offsetTop: top, clientWidth: across, clientHeight: down} = this.canvas;
    for (const line of this.lines) Object.assign(line.style, {left: `${left}px`, top: `${top}px`, width: `${across}px`, height: `${down}px`});
    this.pull(event, (last) => {
      let x = from[0] + (last.clientX - event.clientX) / box.width, y = from[1] + (last.clientY - event.clientY) / box.height;
      if (!far && Math.hypot(last.clientX - event.clientX, last.clientY - event.clientY) < 4) return null;
      far = true;
      // The middle and the sides of the frame hold a picture that comes near them.
      const wide = !shape || shape.angle ? null : shape.width / this.screen.width / 2, high = wide === null ? null : shape.height / this.screen.height / 2;
      const hold = (value, half, line) => {
        const found = this.snap && !last.metaKey && !last.ctrlKey && [[0, 0.5], ...half ? [[half - 0.5, 0], [0.5 - half, 1]] : []].find(([at]) => Math.abs(value - at) < 0.012);
        line.hidden = !found;
        if (found) line.style.setProperty("--at", found[1]);
        return found ? found[0] : value;
      };
      x = hold(x, wide, this.lines[0]); y = hold(y, high, this.lines[1]);
      return setAt(before, new Set([id]), {x, y}, time);
    });
  }

  key(event) {
    if (event.target.matches("input:not([type=range]),textarea,select") || document.querySelector("dialog[open]")) return;
    if (this.record.busy) { event.preventDefault(); if ([" ", "Escape", "Enter"].includes(event.key)) this.record.stop(); return; }
    // The notes under the tracks have their own keys.
    if (event.defaultPrevented || event.target.closest?.("#studio-roll") && ![" ", "Escape"].includes(event.key)) return;
    const name = commandOf(event);
    // A button that was only clicked does not keep the space bar to itself.
    if (!name || event.key === " " && event.target.matches("button:focus-visible")) return;
    event.preventDefault();
    if (event.key === " " && event.target.matches("button")) this.root.focus({preventScroll: true});
    this.do(name);
  }

  /** Do what a key, a button or a menu asks for. */
  do(name) {
    const {project, playback} = this, {time} = playback, frame = Math.round(RATE / project.fps), here = (test) => new Set(project.clips.filter((clip) => !trackOf(project, clip.track).locked && test(clip)).map(({id}) => id)), marks = marksOf(project).map((mark) => mark.time);
    const louder = (by) => { const clips = project.clips.filter(({id, track, own}) => this.selected.has(id) && (own || trackOf(project, track).kind === "sound")); if (clips.length) this.commit({...project, clips: project.clips.map((clip) => clips.includes(clip) ? {...clip, volume: Math.round(Math.max(0.001, Math.min(4, (clip.volume ?? 1) * 10 ** (by / 20))) * 1e4) / 1e4} : clip)}, t("project.note.look"), "louder"); };
    const height = (by) => { this.tall = tall(this.tall * by); this.arrange(); this.lanes.draw(); };
    ({cut: () => this.split(), cutAll: () => this.split(time, null, true), cutLeft: () => this.chop(-1), cutRight: () => this.chop(1), remove: () => this.remove(),
      pointer: () => { this.mode = "select"; this.bar(); this.lanes.draw(); }, blade: () => { this.mode = "cut"; this.bar(); this.lanes.draw(); }, selectLeft: () => this.select(here((clip) => clip.start <= time)), selectRight: () => this.select(here((clip) => endOf(clip) > time)), selectAll: () => this.select(here(() => true)),
      copy: () => this.copy(), clip: () => { this.copy(); this.remove(); }, paste: () => this.paste(), copyLook: () => this.copyLook(), pasteLook: () => { if (this.look && this.selected.size) this.panel.askLook(); }, off: () => this.turnOff(), compound: () => this.compound(), dissolve: () => this.dissolve(), group: () => this.group(true), ungroup: () => this.group(false), sound: () => this.sound(),
      closeGap: () => { const [id] = this.selected, track = clipOf(project, id)?.track || this.track || mainOf(project).id; this.commit(closeGap(project, track), t("project.do.closeGap")); },
      key: () => { const [id] = this.selected, clip = this.selected.size === 1 && clipOf(project, id); if (clip) { const names = trackOf(project, clip.track).kind === "sound" ? ["volume"] : ["x", "y", "scale", "angle", "opacity"]; this.commit(names.reduce((next, one) => toggleKey(next, id, one, time, {scale: 1, opacity: 1, volume: 1}[one] ?? 0), project), t("project.note.look")); } }, speed: () => this.panel.open(null, "speed"),
      main: () => this.flick("magnet"), snap: () => this.flick("snap"), linked: () => this.flick("linked"), axis: () => this.flick("axis"),
      mark: () => this.flagHere(), nextMark: () => { const next = marks.find((at) => at > time + 48); if (next !== undefined) this.seek(next); }, prevMark: () => { const next = marks.findLast((at) => at < time - 48); if (next !== undefined) this.seek(next); },
      from: () => this.setLoop({from: time, to: this.loop?.to > time ? this.loop.to : playback.length}), to: () => this.setLoop({from: this.loop?.from < time ? this.loop.from : 0, to: time}), range: () => { if (this.selected.size) this.setLoop(this.around()); }, noRange: () => this.setLoop(null),
      undo: () => this.step(-1), redo: () => this.step(1), louder: () => louder(1), quieter: () => louder(-1), closer: () => this.lanes.zoomTo(this.lanes.zoom * 1.4), farther: () => this.lanes.zoomTo(this.lanes.zoom / 1.4), fit: () => this.lanes.fit(), taller: () => height(1.25), lower: () => height(0.8),
      play: () => this.toggle(), back: () => this.shuttleBy(-1), stop: () => this.halt(), forth: () => this.shuttleBy(1), prevFrame: () => this.seek(time - frame), nextFrame: () => this.seek(time + frame), prevFar: () => this.seek(time - 10 * frame), nextFar: () => this.seek(time + 10 * frame), prevCut: () => this.hop(-1), nextCut: () => this.hop(1), first: () => this.seek(0), last: () => this.seek(playback.length), full: () => this.full(),
      files: () => this.input.click(), export: () => { if (playback.length) this.askExport(); },
      escape: () => { if (this.dropper.on) this.dropper.stop(); else if (this.trial) this.endTrial(); else if (this.root.classList.contains("full")) this.full(false); else if (this.mode === "cut") this.do("pointer"); else this.select(new Set()); }})[name]?.();
  }

  // ---- files out ----

  askExport() { (this.exporter ||= new Export(this)).open(); }

  give(url, name) { const link = el("a", {href: url, download: name}); document.body.append(link); link.click(); link.remove(); if (url.startsWith("blob:")) setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}

/** The stems of a song, with an address that changes when they are separated again. */
const stamped = (state) => ({...state, stems: state.stems.map((stem) => ({...stem, url: `${stem.url}?v=${state.finished || 0}`}))});
/** The project without the stems that were put in the place of a clip before. */
const withoutStems = (project, clip) => {
  const old = new Set(project.clips.filter(({source, start, length}) => source.kind === "stem" && source.id === clip.source.id && start < endOf(clip) && start + length > clip.start).map(({id}) => id));
  if (!old.size) return project;
  const used = new Set(project.clips.filter(({id}) => old.has(id)).map(({track}) => track)), next = remove(project, old);
  return {...next, tracks: next.tracks.filter(({id}) => id === clip.track || !used.has(id) || onTrack(next, id).length)};
};

/** A song as a source of a clip. The library's list says how long it is; for a single song its events do. */
async function songSource({id, title, seconds, song}) {
  let length = Math.round((seconds || 0) * RATE);
  if (!length) {
    for (let cursor = 0;;) {
      const {events} = await get(`/api/sessions/${id}/events?since=${cursor}`);
      for (const {samples} of events) length = Math.max(length, samples || 0);
      if (events.length < 256) break;
      cursor = events.at(-1).seq;
    }
  }
  if (!length) throw new Error(t("project.song.empty"));
  return {kind: "song", id, name: title || song?.title || "", length};
}

/** The project for working on the stems of a song: the one made for it before, or a new one. Returns its id. */
export async function startStems(song) { return (await listProjects()).find(({stems}) => stems === song.id)?.id || startProject(song, true); }

/** A new project with a song on it, as its stems when `apart` is wanted and they are there, or an empty one. Returns its id. */
export async function startProject(song, apart = false) {
  let project = newProject();
  if (song) {
    const source = await songSource(song), put = place(project, source);
    project = {...put.project, name: source.name};
    const state = apart && await get(`/api/sessions/${song.id}/stems`);
    if (state?.stems?.length) project = splitStems(project, put.clip, stamped(state), {name: stemName, keep: true});
  }
  return createProject(project, undefined, apart && song ? song.id : undefined);
}

/**
 * The project of a song's music video: the one there is, else one made of the cuts saved with the
 * song, else of themes that change with its sections. `choice` asks for a new film: `picks` are its
 * themes, `clips` takes the song's video clips, `length` is in seconds with 0 for the whole song.
 * What is only `suggested` does not replace a film that is there. Returns the project's id.
 */
export async function startFilm(song, choice) {
  const fresh = choice && !choice.suggested, kept = !fresh && (await listProjects()).find(({film}) => film === song.id);
  if (kept) return kept.id;
  const source = await songSource(song), saved = !fresh && (await get(`/api/sessions/${song.id}/video/edit`)).edit;
  let edit = saved ? readEdit(saved, source.length / RATE) : null;
  if (!edit) {
    const [{highlight, readSong}, {clipsOf}] = await Promise.all([import("/visuals-song.js"), import("/visuals-pictures.js")]);
    const {measured} = await readSong(song, 4096), ratio = choice?.ratio || "16:9", length = Number(choice?.length) || 0;
    const range = length ? highlight(measured, length) : {from: 0, to: source.length / RATE};
    const videos = choice?.clips ? clipsOf((await get(`/api/sessions/${song.id}/pictures`)).pictures, ratio) : [];
    edit = {range, ratio, clips: videos.length ? planMedia(measured, videos, range) : planClips(measured, choice?.picks?.length ? choice.picks : await suggested(song.options?.seed), range)};
  }
  const files = new Files(() => {}), known = new Map();
  try { await Promise.all(videosOf(edit).map(async (url) => { const {seconds, width, height} = await files.video(url).catch(() => ({})); known.set(url, {length: Math.round((seconds || 0) * RATE), width, height}); })); } finally { files.close(); }
  return createProject(filmProject(source, edit, {files: known}), song.id);
}
export {deleteProject, listProjects};
