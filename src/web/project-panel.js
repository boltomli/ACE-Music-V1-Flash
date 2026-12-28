// The panels around the timeline: what can be added on the left, what is selected on the right,
// the head of each track, and the window that writes the file.
import {serverText, t} from "/i18n.js";
import {EASES, KINDS, LOOPS, MOVES, RATE, SHORTEST, SIZES, bringsSound, clipOf, closeGap, easeKeys, endOf, gapOf, hasBeats, joinRoom, keyAt, marksOf, onTrack, removeKeys, setJoin, setKeys, span, trackOf, valueAt} from "/project-edit.js";
import {everyClip, isCompound} from "/project-compound.js";
import {BLENDS, EFFECTS, MASKS, effectOf, examples, newMask} from "/project-effects.js";
import {JOINS, JoinShow} from "/project-joins.js";
import {COMMANDS, SETS, chooseSet, chosenSet, holderOf, keysOf, ownKeys, pressed, setOwnKeys} from "/project-keys.js";
import {paceFacts} from "/project-pace.js";
import {STYLES, styleOf} from "/project-text.js";
import {clock, fromSlider, hueOf, toSlider} from "/project-lanes.js";
import {decibels} from "/project-mixer.js";
import {STYLES as STYLED} from "/visuals-real.js";
import {PALETTES} from "/visuals-gl.js";
import {THEMES} from "/visuals-themes.js";

const PATHS = {
  back: '<path d="M10 3 5 8l5 5"/>', play: '<path class="solid" d="M5 3.2v9.6L12.8 8z"/>', pause: '<path class="solid" d="M4.5 3.5h2.4v9H4.5zM9.1 3.5h2.4v9H9.1z"/>',
  undo: '<path d="M6 3.5 3 6.5l3 3M3.4 6.5h5.8a3.3 3.3 0 0 1 0 6.6H6.5"/>', redo: '<path d="m10 3.5 3 3-3 3M12.6 6.5H6.8a3.3 3.3 0 0 0 0 6.6h2.7"/>',
  split: '<path d="M8 2v12M5.5 5 3 8l2.5 3M10.5 5 13 8l-2.5 3"/>', bin: '<path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.3 4.5l.6 8.5h6.2l.6-8.5"/>',
  magnet: '<path d="M3.5 3v5a4.5 4.5 0 0 0 9 0V3h-3v5a1.5 1.5 0 0 1-3 0V3zM3.5 5.5h3M9.5 5.5h3"/>', loop: '<path d="M4 6h7a2 2 0 0 1 2 2v0a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2M6 4 4 6l2 2"/>',
  minus: '<path d="M3.5 8h9"/>', plus: '<path d="M8 3.5v9M3.5 8h9"/>', fit: '<path d="M2.5 4v8M13.5 4v8M4.5 8h7M6 6.3 4.5 8 6 9.7M10 6.3 11.5 8 10 9.7"/>',
  eye: '<path d="M1.8 8S4 4 8 4s6.2 4 6.2 4S12 12 8 12 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.7"/>', closed: '<path d="M2 6.5C3.3 8.6 5.4 10 8 10s4.7-1.4 6-3.5M4 9l-1 1.7M8 10v2M12 9l1 1.7"/>',
  lock: '<rect x="4" y="7.2" width="8" height="5.8" rx="1.5"/><path d="M5.6 7V5.2a2.4 2.4 0 0 1 4.8 0V7"/>', close: '<path d="m4 4 8 8M12 4l-8 8"/>',
  down: '<path d="m3.5 6 4.5 4.5L12.5 6"/>', make: '<path d="M8 2.2l1.5 4.3L13.8 8l-4.3 1.5L8 13.8 6.5 9.5 2.2 8l4.3-1.5z"/>', songs: '<path d="M6 12V3.8l7-1.4v8.2"/><circle cx="4.3" cy="12" r="1.8"/><circle cx="11.3" cy="10.6" r="1.8"/>',
  files: '<path d="M2 4.2h4l1.4 1.6H14v7H2z"/>', text: '<path d="M3 5V3.2h10V5M8 3.2v9.6M6.2 12.8h3.6"/>', themes: '<rect x="2.2" y="3" width="11.6" height="10" rx="2"/><path d="m2.6 11.2 3.3-3.4 2.5 2.5 2-2 3 3"/>',
  effects: '<path d="m3 13 6.6-6.6M8.2 5l2.8 2.8"/><path d="M11.8 2v2.6M10.5 3.3h2.6M4.6 2.6v2M3.6 3.6h2M13 9.6v2M12 10.6h2"/>', up: '<path d="m3.5 10 4.5-4.5L12.5 10"/>', grip: '<path d="M6 4v0M10 4v0M6 8v0M10 8v0M6 12v0M10 12v0" stroke-width="2"/>',
  before: '<path d="M8.5 2v12M13.5 4.5v7h-5v-7zM2.5 8h3.8M4.5 6 2.5 8l2 2"/>', after: '<path d="M7.5 2v12M2.5 4.5v7h5v-7zM13.5 8H9.7M11.5 6l2 2-2 2"/>',
  twin: '<rect x="2.5" y="5.5" width="8" height="8" rx="1.8"/><path d="M5.5 5.5V4.3c0-1 .8-1.8 1.8-1.8h4.4c1 0 1.8.8 1.8 1.8v4.4c0 1-.8 1.8-1.8 1.8h-1.2"/>', flag: '<path d="M4 2.5h8v6.2L8 13.5 4 8.7z"/>',
  ripple: '<path d="M2 4.5v7M5 4.5h4v7H5zM14 4.5v7M14 8h-3M12.4 6.4 10.8 8l1.6 1.6"/>', mic: '<path d="M8 2a2 2 0 0 1 2 2v3.5a2 2 0 0 1-4 0V4a2 2 0 0 1 2-2zM3.8 7.5a4.2 4.2 0 0 0 8.4 0M8 11.7V14M5.8 14h4.4"/>', mixer: '<path d="M4 2.5v11M8 2.5v11M12 2.5v11"/><path class="solid" d="M2.6 9h2.8v2.2H2.6zM6.6 4.5h2.8v2.2H6.6zM10.6 7h2.8v2.2h-2.8z"/>',
  full: '<path d="M6 2.8H2.8V6M10 2.8h3.2V6M6 13.2H2.8V10M10 13.2h3.2V10"/>', off: '<circle cx="8" cy="8" r="5.5"/><path d="m4.2 11.8 7.6-7.6"/>', hold: '<path d="M8 2v12M3 5l10 6M13 5 3 11"/>', swap: '<path d="M3 5.5h9M10 3.2l2.3 2.3L10 7.8M13 10.5H4M6 8.2l-2.3 2.3L6 12.8"/>', brush: '<path d="M3 3h8v3.5H3zM11 4.7h2v3.6H8v2M7 10.3h2v3.2H7z"/>',
  beats: '<path d="M2.5 6.5v3M5.2 4v8M8 6v4M10.8 3v10M13.5 6.5v3"/>', key: '<path d="M8 3.2 12.8 8 8 12.8 3.2 8z"/>', flipX: '<path d="M8 2.5v11M6 5 2.5 11H6zM10 5l3.5 6H10z"/>', flipY: '<path d="M2.5 8h11M5 6l6-3.5V6zM5 10l6 3.5V10z"/>',
  facts: '<path d="M2 4.7h6.2M12.3 4.7H14M2 11.3h1.7M7.8 11.3H14"/><circle cx="10.2" cy="4.7" r="2"/><circle cx="5.7" cy="11.3" r="2"/>',
  joins: '<path class="solid" d="M2 3.5 8 8l-6 4.5zM14 3.5 8 8l6 4.5z"/>', pointer: '<path d="m4 2.5 8.5 5-3.8 1-1.9 3.6z"/>', blade: '<path d="M3 13 9.5 6.5M8 5l3-3 3 3-3 3z"/>', freeze: '<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/><path d="M6.6 6v4M9.4 6v4"/>',
  reverse: '<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5"/><path class="solid" d="M9.6 6v4L6.4 8z"/>', rotate: '<rect x="2.5" y="7" width="7" height="6.5" rx="1"/><path d="M7 3.5h2.5a4 4 0 0 1 4 4V9M8.5 1.8 6.8 3.5l1.7 1.7"/>', crop: '<path d="M4.5 1.8v9.7h9.7M1.8 4.5h9.7v9.7"/>',
  spark: '<path d="M7 2.500 8.300 6.200 12 7.500 8.300 8.800 7 12.500 5.700 8.800 2 7.500 5.700 6.200zM12.500 10.500l.6 1.400 1.400.6-1.400.6-.6 1.400-.6-1.400-1.400-.6 1.400-.6z"/>',
  main: '<path d="M2 11.5h12M3.5 5v3a2 2 0 0 0 4 0V5M9.5 5.5h4v3h-4z"/>', link: '<path d="M6.8 9.2 9.2 6.8M7 5l1.4-1.4a2.6 2.6 0 0 1 3.9 3.8L11 8.8M9 11l-1.4 1.4a2.6 2.6 0 0 1-3.9-3.8L5 7.2"/>', axis: '<path d="M8 6v7.5M2.5 13.5h11"/><rect x="4" y="2.2" width="8" height="4" rx="1"/>', keyboard: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.6"/><path d="M4.5 6.6v0M7 6.6v0M9.5 6.6v0M11.8 6.6v0M5.5 9.5h5"/>', more: '<path d="m6 4 4 4-4 4"/>',
  left: '<path d="M3 4h10M3 8h6M3 12h8"/>', center: '<path d="M3 4h10M5 8h6M4 12h8"/>', right: '<path d="M3 4h10M7 8h6M5 12h8"/>',
};
export const icon = (name) => `<svg viewBox="0 0 16 16" aria-hidden="true">${PATHS[name]}</svg>`;
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
/** The masks as small pictures. */
const SHAPE = {none: '<circle cx="8" cy="8" r="5.5"/><path d="m4.2 11.8 7.6-7.6"/>', linear: '<path class="solid" d="M2.5 3h11v5h-11z"/><path d="M2 8h12"/>', band: '<path class="solid" d="M2.5 5.5h11v5h-11z"/>', circle: '<circle class="solid" cx="8" cy="8" r="5.5"/>', box: '<rect class="solid" x="2.5" y="4" width="11" height="8" rx="1"/>',
  heart: '<path class="solid" d="M8 13.5C2.5 9.6 2 7.4 2 5.9A3.1 3.1 0 0 1 8 4.8a3.1 3.1 0 0 1 6 1.1c0 1.5-.5 3.7-6 7.6z"/>', star: '<path class="solid" d="m8 1.8 1.9 4 4.3.6-3.1 3 .8 4.4L8 11.7l-3.9 2.1.8-4.4-3.1-3 4.3-.6z"/>', pen: '<path d="M3 13l.9-3.4 7-7 2.5 2.5-7 7zM9.3 4.2l2.5 2.5"/>'};
/** What a program looks like: rings that open on the beat. */
const SAMPLE = `function draw(canvas, at) {
  const page = canvas.getContext("2d"), {width, height, sound} = at;
  page.fillStyle = "#0b0d14";
  page.fillRect(0, 0, width, height);
  for (let i = 0; i < 9; i++) {
    const open = (i + at.time * 0.6) % 9;
    page.beginPath();
    page.arc(width / 2, height / 2, open * height * (0.07 + 0.03 * sound.bass), 0, 7);
    page.lineWidth = height * (0.004 + 0.02 * sound.beat);
    page.strokeStyle = \`hsl(\${210 + i * 14} 90% 65% / \${1 - open / 9})\`;
    page.stroke();
  }
}`;
const TABS = ["files", "songs", "text", "effects", "joins", "themes", "make"];
const KIND_ICONS = {text: "text", effect: "effects", picture: "themes", sound: "songs"};
/** What a value is when a clip has none of its own. */
const USUAL = {amount: 0.6, scale: 1, opacity: 1, bright: 1, contrast: 1, color: 1, volume: 1};
const usual = (name) => USUAL[name] ?? 0;

export class Panel {
  constructor(editor) { this.editor = editor; this.tab = "files"; this.page = {}; this.heads = new Map(); this.songs = null; }

  // ---- what can be added ----

  shelf() {
    const {shelf} = this.editor, tabs = el("div", {className: "project-tabs", role: "tablist"}), body = this.body = el("div", {className: "project-list"});
    for (const name of TABS) tabs.append(el("button", {type: "button", role: "tab", ariaSelected: name === this.tab, innerHTML: icon(name), onclick: () => this.show(name)}, el("span", {textContent: t(`project.tab.${name}`)})));
    shelf.replaceChildren(tabs, body);
    this[`${this.tab}Tab`](body);
  }

  show(name) { this.show_?.close(); this.show_ = null; this.editor.endTrial(); this.tab = name; this.shelf(); }

  /** A small picture of a source: the frame of a video moves while the pointer is on it. */
  small(source) {
    if (source.kind === "image") return el("img", {src: source.url, alt: "", loading: "lazy"});
    if (source.kind !== "video") return el("i", {className: "swatch", style: `--hue:${hueOf({source})}`});
    const video = el("video", {src: `${source.url}#t=0.1`, muted: true, loop: true, playsInline: true, preload: "metadata", tabIndex: -1});
    video.onpointerenter = () => { video.play().catch(() => {}); };
    video.onpointerleave = () => { video.pause(); video.currentTime = 0.1; };
    return video;
  }
  /** Hear a sound before it is on the timeline. One plays at a time. */
  hear(source) {
    const button = el("button", {type: "button", className: "project-hear", title: t("studio.play"), ariaLabel: `${t("studio.play")}: ${source.name || ""}`, innerHTML: icon("play")});
    button.onclick = (event) => {
      event.stopPropagation();
      const was = this.heard;
      was?.audio.pause();
      if (was?.button === button) return;
      const audio = new Audio(source.url), end = () => { button.innerHTML = icon("play"); if (this.heard?.audio === audio) this.heard = null; };
      this.editor.pause();
      audio.onpause = audio.onended = end;
      audio.onplay = () => { button.innerHTML = icon("pause"); };
      this.heard = {audio, button};
      audio.play().catch((error) => { end(); this.editor.fail(error); });
    };
    return button;
  }

  makeTab(body) { this.editor.maker.tab(body); }

  /** Something of the shelf: a click tries it in the player, its plus puts it at the playhead, and it can be dragged to the tracks. */
  item({title, detail, picture, source, className = ""}) {
    const key = JSON.stringify(source), node = el("button", {type: "button", className: `project-item ${className}`, title, ariaPressed: this.editor.trial?.key === key, onclick: () => this.editor.tryOut(source, key).catch((error) => this.editor.fail(error))}, picture || "", el("span", {}, el("b", {textContent: title}), detail ? el("small", {textContent: detail}) : ""));
    node.dataset.key = key;
    const add = el("button", {type: "button", className: "project-put", title: t("project.add"), ariaLabel: `${t("project.add")}: ${title}`, innerHTML: icon("plus"), onclick: () => this.put(source)}), tile = el("div", {className: "project-tile", draggable: true}, node, add);
    tile.ondragstart = (event) => { this.editor.endTrial(); event.dataTransfer.setData("application/x-ace-source", key); if (source.kind === "join") event.dataTransfer.setData("application/x-ace-join", source.id); event.dataTransfer.effectAllowed = "copy"; };
    return tile;
  }
  /** Say which thing of the shelf is being tried. */
  tried() { for (const node of this.body?.querySelectorAll(".project-item[data-key]") || []) node.ariaPressed = node.dataset.key === this.editor.trial?.key; }

  /** Add what a person clicked or dropped. */
  async put(source, options = {}) {
    const {editor} = this;
    try {
      if (source.kind === "join") editor.addJoin(source.id);
      else if (source.kind === "song") await editor.addSong(source.song, options);
      else if (source.kind === "file") await editor.addMedia(source.file, options);
      else if (source.kind === "text") editor.add({kind: "text", text: t("project.text.new"), style: source.style}, {...source.style === "title" ? {} : {y: 0.34}, ...options});
      else editor.add(source, options);
      editor.sheet(null);
    } catch (error) { editor.fail(error); }
  }

  async songsTab(body) {
    const search = el("input", {type: "search", placeholder: t("project.songs.search"), ariaLabel: t("project.songs.search"), value: this.wanted || ""}), list = el("div", {className: "project-items"});
    body.append(search, list);
    const load = async () => {
      this.wanted = search.value.trim();
      try {
        const reply = await fetch(`/api/sessions?offset=0&sort=newest${this.wanted ? `&query=${encodeURIComponent(this.wanted)}` : ""}`), {sessions = []} = await reply.json();
        if (this.tab !== "songs") return;
        const ready = sessions.filter(({status, seconds}) => ["complete", "stopped"].includes(status) && seconds > 0);
        list.replaceChildren(...ready.map((song) => this.item({title: song.title || t("project.untitled"), detail: clock(song.seconds * RATE, 0), className: "with-cover",
          picture: el("img", {src: song.cover, alt: "", loading: "lazy"}), source: {kind: "song", song: {id: song.id, title: song.title, seconds: song.seconds}}})));
        if (!ready.length) list.append(el("p", {className: "hint", textContent: t("project.songs.none")}));
      } catch (error) { list.replaceChildren(el("p", {className: "hint", textContent: serverText(error.message)})); }
    };
    let soon;
    search.oninput = () => { clearTimeout(soon); soon = setTimeout(load, 250); };
    await load();
  }

  async filesTab(body) {
    const {editor} = this, seen = new Map(), list = el("div", {className: "project-items"});
    const show = () => {
      list.replaceChildren(...[...seen.values()].reverse().map((source) => this.item({title: source.name || t(`project.kind.${source.kind}`), detail: source.length ? clock(source.length, 0) : t(`project.kind.${source.kind}`), source: {kind: "file", file: source}, className: "with-cover",
        picture: this.small(source)})));
    };
    // Of a video that plays backwards, the file it was made from.
    for (const source of everyClip(editor.whole).map(({source}) => source.forward?.source || source)) if (source.url?.includes("/media?file=") && !(seen.get(source.url)?.kind === "video")) seen.set(source.url, source);
    body.append(el("button", {type: "button", className: "project-add", textContent: t("project.files.add"), onclick: () => editor.input.click()}), el("p", {className: "hint", textContent: t("project.files.hint")}), list);
    show();
    // Also what agents have brought, and earlier tries, that lie on no track.
    const {files} = await editor.maker.ask("files").catch(() => ({files: []}));
    for (const file of files) if (file.url) seen.set(file.url, file);
    show();
  }

  textTab(body) {
    const grid = el("div", {className: "project-grid two"});
    for (const style of Object.keys(STYLES)) grid.append(this.item({title: t(`project.style.${style}`), source: {kind: "text", style}, className: `style ${style}`, picture: el("em", {textContent: "Aa"})}));
    body.append(this.group(t("project.captions"), this.editor.captions.section()), this.group(t("project.text"), grid, el("p", {className: "hint", textContent: t("project.text.hint")})));
  }

  /** Each effect on the picture that is there now, or on a theme while there is none. */
  async effectsTab(body) {
    const {editor} = this, grid = el("div", {className: "project-grid"}), pictures = new Map();
    for (const {id} of EFFECTS) {
      const picture = el("i");
      pictures.set(id, picture);
      grid.append(this.item({title: t(`project.effect.${id}`), source: {kind: "effect", id}, className: "theme effect", picture}));
    }
    body.append(el("p", {className: "hint", textContent: t("project.effects.hint")}), grid);
    const page = Object.assign(document.createElement("canvas"), {width: 192, height: 108}), draw = page.getContext("2d");
    const lit = () => { const {data} = draw.getImageData(0, 0, 192, 108); let sum = 0; for (let i = 0; i < data.length; i += 64) sum += data[i] + data[i + 1] + data[i + 2]; return sum / (data.length / 64) > 40; };
    const {width, height} = editor.canvas, scale = Math.max(192 / width, 108 / height);
    if (editor.project.clips.length) draw.drawImage(editor.canvas, (192 - width * scale) / 2, (108 - height * scale) / 2, width * scale, height * scale);
    if (!lit()) {
      const sheet = Object.assign(new Image(), {src: "/visuals-themes.jpg"});
      await sheet.decode().catch(() => {});
      if (sheet.naturalWidth) draw.drawImage(sheet, 0, 0, sheet.naturalWidth / 8, sheet.naturalHeight / 6, 0, 0, 192, 108);
    }
    if (body.isConnected) for (const [id, canvas] of examples(page)) pictures.get(id).append(canvas);
  }

  /** Each transition between the two pictures of the cut it would go to; it plays while the pointer is on it. */
  async joinsTab(body) {
    const {editor} = this, tiles = new Map(), still = (id) => ["black", "white"].includes(id) ? 0.28 : 0.5;
    for (const [group, ids] of Object.entries(JOINS)) {
      const grid = el("div", {className: "project-grid"});
      for (const id of ids) {
        const page = el("canvas", {width: 192, height: 108}), tile = this.item({title: t(`project.join.${id}`), source: {kind: "join", id}, className: "theme effect", picture: el("i", {}, page)});
        let on = false;
        tile.onpointerenter = () => { on = true; const from = performance.now(); const step = () => { if (!on || !tile.isConnected) return; const at = (performance.now() - from) / 1000 % 1.5; this.show_?.draw(page, id, Math.min(1, Math.max(0, (at - 0.2) / 0.9))); requestAnimationFrame(step); }; step(); };
        tile.onpointerleave = () => { on = false; this.show_?.draw(page, id, still(id)); };
        tiles.set(id, page); grid.append(tile);
      }
      body.append(this.group(t(`project.join.of.${group}`), grid));
    }
    const pictures = await editor.beside();
    if (!body.isConnected || this.tab !== "joins") return;
    this.show_?.close(); this.show_ = new JoinShow(...pictures);
    for (const [id, page] of tiles) this.show_.draw(page, id, still(id));
  }

  themesTab(body) {
    const grid = el("div", {className: "project-grid"});
    for (const {id} of THEMES) grid.append(this.item({title: t(`visuals.theme.${id}`), source: {kind: "theme", id}, className: "theme", picture: el("i", {style: `background-position:${this.themeIndex(id) % 8 / 7 * 100}% ${Math.floor(this.themeIndex(id) / 8) / 5 * 100}%`})}));
    body.append(el("button", {type: "button", className: "project-add", textContent: t("project.code.add"), onclick: () => this.put({kind: "code", code: SAMPLE, name: ""})}), grid);
  }
  themeIndex(id) { return THEMES.findIndex((theme) => theme.id === id); }

  // ---- what is selected ----

  /** A slider of a clip's value that can change over time: beside it a key is set or taken away at the playhead. */
  moving(clip, name, title, {to = (v) => v, of = (v) => v, ...options}) {
    const {editor} = this, now = () => { const one = clipOf(editor.project, clip.id); return one && valueAt(one, name, editor.playback.time - one.start, usual(name)); };
    const node = this.slider(title, to(now()), {...options, on: (value) => { editor.change({[name]: of(value)}, name); mark(); }}), [, output, input] = node.children;
    const key = el("button", {type: "button", className: "project-key", innerHTML: icon("key"), onclick: (event) => { event.preventDefault(); editor.mark(clip.id, name, usual(name)); }});
    const mark = () => {
      const one = clipOf(editor.project, clip.id), {time} = editor.playback;
      if (!one) return;
      const here = Boolean(keyAt(one, name, time));
      key.disabled = time < one.start || time > endOf(one);
      key.toggleAttribute("data-moves", Boolean(one.keys?.[name]?.length));
      key.ariaPressed = here; key.title = key.ariaLabel = `${title}: ${t(here ? "project.key.remove" : "project.key.add")}`;
    };
    output.before(key);
    this.keyed.push(() => { mark(); const value = now(); if (value === undefined || document.activeElement === input && this.sliding) return; input.value = to(value); output.textContent = (options.shown || ((v) => v.toFixed(2)))(to(value)); });
    mark();
    return node;
  }
  /** The playhead has moved: what changes over time is shown as it is there. */
  moved() { for (const tell of this.keyed || []) tell(); }

  slider(name, value, {min = 0, max = 1, step = 0.01, shown = (v) => v.toFixed(2), reset, on}) {
    const output = el("output", {textContent: shown(value)}), input = el("input", {type: "range", min, max, step, value});
    input.oninput = () => { output.textContent = shown(Number(input.value)); this.sliding = true; on(Number(input.value)); this.sliding = false; };
    if (reset !== undefined) input.ondblclick = () => { input.value = reset; input.oninput(); };
    return el("label", {className: "project-slider"}, el("span", {textContent: name}), output, input);
  }
  volume(name, value, on) { return this.slider(name, toSlider(value), {step: 0.005, reset: 0.75, shown: (at) => `${decibels(fromSlider(at))} dB`, on: (at) => on(fromSlider(at))}); }
  choice(name, value, options, on) { const node = el("div", {className: "segment small", role: "group", ariaLabel: name}); for (const [id, text] of options) node.append(el("button", {type: "button", ariaPressed: id === value, title: text, ...PATHS[text] ? {innerHTML: icon(text)} : {textContent: text}, onclick: () => on(id)})); return el("div", {className: "project-choice"}, el("span", {textContent: name}), node); }
  /** A part that is closed until somebody wants it, or something in it is set. */
  more(name, title, set, ...children) {
    const node = el("details", {className: "project-more", open: set || this.opened.has(name)}, el("summary", {textContent: title}), ...children);
    node.dataset.part = name;
    node.ontoggle = () => { if (node.open) this.opened.add(name); else this.opened.delete(name); };
    return node;
  }
  group(title, ...children) { return el("section", {}, el("h3", {textContent: title}), ...children); }
  act(text, on) { return el("button", {type: "button", className: "quiet", textContent: text, onclick: on}); }

  facts() {
    const {editor} = this, {facts, project, selected} = editor;
    editor.docked();
    if (this.sliding || !project) return;                       // the slider in hand is not replaced
    if (facts.contains(document.activeElement) && document.activeElement.matches("textarea")) return;
    const clips = [...selected].map((id) => clipOf(project, id)).filter(Boolean), join = editor.join && clipOf(project, editor.join), track = editor.track && trackOf(project, editor.track);
    this.keyed = [];
    // Parts that a person has opened stay open.
    this.opened ||= new Set();
    const about = [...selected, editor.join, editor.track].join(" ");
    if (about !== this.about) { this.about = about; facts.scrollTop = 0; }
    facts.replaceChildren(...clips.length ? this.clipFacts(clips) : join ? this.joinFacts(join) : track ? this.trackFacts(track) : this.projectFacts());
  }

  projectFacts() {
    const {editor} = this, {project} = editor, ratio = Object.keys(SIZES).find((name) => SIZES[name].join() === [project.width, project.height].join()), marks = marksOf(project);
    const ground = el("input", {type: "color", value: project.background || "#000000", ariaLabel: t("project.background")});
    ground.onchange = () => editor.commit({...editor.project, background: ground.value === "#000000" ? null : ground.value}, t("project.note.shape"));
    return [this.group(t("project.shape"), this.pick(t("visuals.ratio"), ratio, Object.keys(SIZES).map((name) => [name, name]), (name) => editor.shape(name)),
      el("div", {className: "project-choice"}, el("span", {textContent: t("project.background")}), ground),
      this.choice(t("project.fps"), project.fps, [24, 30, 60].map((fps) => [fps, String(fps)]), (fps) => editor.commit({...project, fps}, t("project.note.shape")))),
    this.group(t("project.mix"), this.volume(t("project.volume.all"), project.volume, (volume) => editor.commit({...editor.project, volume}, t("project.note.track"), "master"))),
    marks.length ? this.group(t("project.marks"), el("div", {className: "project-marks"}, ...marks.flatMap(({id, time, name}) => {
      const text = el("input", {type: "text", value: name, maxLength: 80, placeholder: t("project.mark.name"), ariaLabel: t("project.mark.name")});
      text.onchange = () => editor.nameMark(id, text.value.trim());
      return [el("button", {type: "button", className: "quiet figures", textContent: clock(time), onclick: () => editor.seek(time)}), text, el("button", {type: "button", className: "tool", title: t("project.remove"), ariaLabel: t("project.remove"), innerHTML: icon("close"), onclick: () => editor.dropMark(id)})];
    }))) : null,
    ].filter(Boolean);
  }

  /** The transition that is chosen: how long it takes, and the same for every cut. */
  joinFacts(clip) {
    const {editor} = this, before = onTrack(editor.project, clip.track).findLast((one) => endOf(one) === clip.start), most = Math.max(2 * SHORTEST, joinRoom(before, clip)) / RATE;
    return [el("h3", {className: "project-what", textContent: t(`project.join.${clip.join.id}`)}),
      this.group(t("project.tab.joins"), this.slider(t("project.length"), clip.join.length / RATE, {min: 0.1, max: most, step: 0.1, reset: Math.min(0.5, most), shown: (v) => `${v.toFixed(1)} s`, on: (value) => editor.commit(setJoin(editor.project, new Set([clip.id]), {length: Math.round(value * RATE)}), t("project.tab.joins"), `join ${clip.id}`)})),
      el("div", {className: "project-row"}, this.act(t("project.join.all"), () => editor.joinAll()), this.act(t("project.remove"), () => editor.remove()))];
  }
  joinMenu(event, id) { this.menu({x: event.clientX, y: event.clientY}, [[t("project.join.all"), null, () => this.editor.joinAll()], [t("project.remove"), "bin", () => { this.editor.join = id; this.editor.remove(); }, false, keysOf("remove")]]); }

  /** The pages of what is selected, as tabs; the one that was open stays open. */
  pages(title, pages) {
    const names = Object.keys(pages).filter((name) => pages[name].some(Boolean)), group = names.join(), at = names.includes(this.page[group]) ? this.page[group] : names[0];
    this.names = {group, names};
    const tabs = el("div", {className: "project-pages", role: "tablist"}, ...names.map((name) => el("button", {type: "button", role: "tab", ariaSelected: name === at, textContent: t(`project.page.${name}`), onclick: () => { this.page[group] = name; this.facts(); }})));
    return [title, names.length > 1 ? tabs : null, ...pages[at]].filter(Boolean);
  }
  /** Open a page of what is selected, and a closed part of it. */
  open(part, page) {
    if (part) this.opened.add(part);
    if (this.names?.names.includes(page)) this.page[this.names.group] = page;
    this.editor.sheet("facts"); this.facts();
    if (part) this.editor.facts.querySelector(`[data-part=${part}]`)?.scrollIntoView({block: "nearest"});
  }

  /** How a clip comes, goes and moves while it is there. */
  motions(clip) {
    const {editor} = this, longest = clip.length / RATE, half = Math.round(Math.min(RATE / 2, clip.length / 2)), now = () => clipOf(editor.project, clip.id);
    const grid = (list, value, on, name) => { const node = el("div", {className: "project-moves", role: "group", ariaLabel: name}); for (const id of [null, ...list]) node.append(el("button", {type: "button", ariaPressed: id === (value || null), textContent: t(`project.move.${id || "none"}`), onclick: () => on(id)})); return node; };
    const time = (name, on, value, max) => value ? this.slider(t("project.length"), value / RATE, {min: 0.1, max, step: 0.1, shown: (v) => `${v.toFixed(1)} s`, on: (v) => on(Math.round(v * RATE))}) : null;
    const come = clip.fadeIn ? clip.enter || "fade" : null, go = clip.fadeOut ? clip.leave || "fade" : null;
    return [
      this.group(t("project.move.in"), grid(MOVES, come, (id) => { editor.change({enter: id || undefined, fadeIn: id ? now().fadeIn || half : 0}); if (id) editor.glimpse(clip.start, clip.start + (clip.fadeIn || half) + RATE / 4); }, t("project.move.in")), time("fadeIn", (fadeIn) => editor.change({fadeIn, enter: come}, "fadeIn"), clip.fadeIn, longest)),
      this.group(t("project.move.out"), grid(MOVES, go, (id) => { editor.change({leave: id || undefined, fadeOut: id ? now().fadeOut || half : 0}); if (id) editor.glimpse(endOf(clip) - (clip.fadeOut || half) - RATE / 4, endOf(clip)); }, t("project.move.out")), time("fadeOut", (fadeOut) => editor.change({fadeOut, leave: go}, "fadeOut"), clip.fadeOut, longest)),
      this.group(t("project.move.loop"), grid(LOOPS, clip.loop?.id, (id) => { editor.change({loop: id ? {id, length: now().loop?.length || RATE} : undefined}); if (id) editor.glimpse(clip.start, Math.min(endOf(clip), clip.start + 2 * RATE)); }, t("project.move.loop")), clip.loop ? this.slider(t("project.move.round"), clip.loop.length / RATE, {min: 0.2, max: 5, step: 0.1, shown: (v) => `${v.toFixed(1)} s`, on: (v) => editor.change({loop: {...now().loop, length: Math.round(v * RATE)}}, "loop")}) : null),
    ];
  }

  trackFacts(track) {
    const {editor} = this, sound = track.kind === "sound", set = (name) => (value) => editor.setTrack(track.id, {[name]: value}, name);
    const name = el("input", {type: "text", value: track.name, placeholder: this.trackName(track), maxLength: 40, ariaLabel: t("project.track.name")});
    name.onchange = () => editor.setTrack(track.id, {name: name.value.trim()});
    const out = [this.group(t(`project.track.${track.kind}`), name)];
    const db = (value) => `${value > 0 ? "+" : ""}${value.toFixed(1)} dB`, eq = track.eq || [0, 0, 0], percent = (value) => `${Math.round(value * 100)}%`;
    if (sound) out.push(this.group(t("project.mix"), this.volume(t("project.volume"), track.volume ?? 1, set("volume")),
      this.slider(t("project.pan"), track.pan || 0, {min: -1, max: 1, reset: 0, shown: (v) => Math.abs(v) < 0.01 ? "C" : `${v < 0 ? "L" : "R"} ${Math.round(Math.abs(v) * 100)}`, on: set("pan")})),
    this.group(t("project.tone"), ...["low", "mid", "high"].map((band, i) => this.slider(t(`project.eq.${band}`), eq[i], {min: -12, max: 12, step: 0.5, reset: 0, shown: db, on: (value) => editor.setTrack(track.id, {eq: (trackOf(editor.project, track.id).eq || [0, 0, 0]).with(i, value)}, `eq${i}`)})),
      this.slider(t("project.squeeze"), track.squeeze || 0, {reset: 0, shown: percent, on: set("squeeze")}), this.slider(t("project.space"), track.space || 0, {reset: 0, shown: percent, on: set("space")})));
    const {tracks} = editor.project, at = tracks.indexOf(track), [first, last] = span(tracks.toSpliced(at, 1), track.kind), step = (by) => Object.assign(this.act(t(by < 0 ? "project.track.up" : "project.track.down"), () => editor.moveTrack(track.id, at + by)), {disabled: at + by < first || at + by > last});
    out.push(el("div", {className: "project-row"}, step(-1), step(1), this.act(t("project.track.remove"), () => editor.removeTrack(track.id))));
    return out;
  }

  clipFacts(clips) {
    const {editor} = this, [clip] = clips, one = clips.length === 1, kind = clip.source.kind, seconds = (v) => `${v.toFixed(1)} s`;
    const aloud = () => this.act(t("project.make.aloud"), () => editor.maker.aloud(clips));
    if (!one) return [this.group(t("project.selected", {count: clips.length}), el("div", {className: "project-row"}, clips.every(({source}) => source.kind === "text") ? aloud() : null, clips[0].group && clips.every(({group}) => group === clips[0].group) ? this.act(t("project.do.ungroup"), () => editor.group(false)) : this.act(t("project.do.group"), () => editor.group(true)), this.act(t("project.remove"), () => editor.remove()))), ...clips.every(({source}) => source.kind === "theme") ? this.looks(clips) : []];
    const track = trackOf(editor.project, clip.track), sound = track.kind === "sound", longest = Math.min(10, clip.length / RATE);
    const fades = (names) => names.map((name, i) => this.slider(t(i ? "project.fade.out" : "project.fade.in"), (clip[name] || 0) / RATE, {max: longest, step: 0.1, reset: 0, shown: seconds, on: (value) => editor.change({[name]: Math.round(value * RATE)}, name)}));
    const pace = () => [this.group(t("project.page.speed"), ...paceFacts(this, clip))];
    const loud = () => this.moving(clip, "volume", t("project.volume"), {to: toSlider, of: fromSlider, step: 0.005, reset: 0.75, shown: (at) => `${decibels(fromSlider(at))} dB`}), eased = clip.keys ? this.group(t("project.keys.group"), this.easing(clip)) : null;
    const part = (v) => `${Math.round(v * 100)}%`, turn = (v) => `${Math.round(v)}°`, light = () => this.group(t("project.light"), ...["bright", "contrast", "color"].map((name) => this.moving(clip, name, t(`project.${name}`), {max: 2, reset: 1, shown: part})));
    const title = el("h3", {className: "project-what", textContent: editor.label(clip)}), out = [], first = [];
    if (clip.source.made) first.push(editor.maker.facts(clip));
    if (kind === "pending") return [title, ...first, el("div", {className: "project-row"}, this.act(t("project.remove"), () => editor.remove()))];
    if (kind === "text") {
      const text = el("textarea", {value: clip.source.text, rows: 3, ariaLabel: t("project.text"), dir: "auto"});
      text.oninput = () => editor.commit({...editor.project, clips: editor.project.clips.map((other) => other.id === clip.id ? {...other, source: {...other.source, text: text.value}} : other)}, t("project.note.text"), `text ${clip.id}`);
      const put = (change) => { const {source} = clipOf(editor.project, clip.id); editor.change({source: {...source, ...change}}); };
      const styles = el("div", {className: "project-grid two"});
      for (const style of Object.keys(STYLES)) styles.append(el("button", {type: "button", className: `project-item style ${style}`, ariaPressed: (clip.source.style || "title") === style, onclick: () => put({style})}, el("em", {textContent: "Aa"}), el("span", {}, el("b", {textContent: t(`project.style.${style}`)}))));
      const look = clip.source.look || {}, faces = ["sans", "serif", "mono"], base = STYLES[clip.source.style] || STYLES.title, dress = (change) => put({look: {...clipOf(editor.project, clip.id).source.look, ...change}});
      const now = styleOf(clip), latest = () => clipOf(editor.project, clip.id).source, shape = (name, merge) => (value) => { const source = latest(); editor.change({source: {...source, look: {...source.look, [name]: value}}}, merge && `text ${name}`); };
      const mark = (name, letter, on) => el("button", {type: "button", className: `tool letter ${name}`, title: t(`project.text.${name}`), ariaLabel: t(`project.text.${name}`), ariaPressed: on, textContent: letter, onclick: () => dress({[name]: !on})});
      const tint = (title, value, on) => { const pick = el("input", {type: "color", value: value || "#000000", ariaLabel: title}), use = el("input", {type: "checkbox", checked: Boolean(value), ariaLabel: title}); pick.onchange = () => on(pick.value); use.onchange = () => on(use.checked ? pick.value : null); return el("div", {className: "project-choice"}, el("label", {className: "check"}, use, el("span", {textContent: title})), pick); };
      const plain = (color) => { const found = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color || ""); return found ? `#${found.slice(1).map((part) => Number(part).toString(16).padStart(2, "0")).join("")}` : color; };
      const hex = (color) => /^#[0-9a-f]{6}$/i.test(color) ? color : "#ffffff", color = el("input", {type: "color", value: hex(look.color || base.color), ariaLabel: t("project.text.color")});
      color.onchange = () => dress({color: color.value, ...base.lit && {lit: color.value}});
      const face = el("select", {ariaLabel: t("project.text.face"), onchange: (event) => dress({face: event.target.value})}, ...faces.map((name) => new Option(t(`project.text.face.${name}`), name, false, name === (look.face || base.face))));
      const alike = clip.source.caption ? el("input", {type: "checkbox", checked: editor.alike, onchange: () => { editor.alike = alike.checked; }}) : null;
      out.push(text, alike && el("label", {className: "check"}, alike, el("span", {textContent: t("project.captions.alike")})), el("div", {className: "project-choice"}, el("span", {textContent: t("project.text.color")}), color), el("div", {className: "project-choice"}, el("span", {textContent: t("project.text.face")}), face), this.choice(t("project.align"), clip.source.align || "center", [["left", "left"], ["center", "center"], ["right", "right"]], (align) => put({align})),
        el("div", {className: "project-choice"}, el("span", {textContent: t("project.text.shape")}), el("div", {className: "project-row"}, mark("bold", "B", now.bold ?? now.weight >= 700), mark("italic", "I", Boolean(now.italic)), mark("under", "U", Boolean(now.under)))),
        this.more("text", t("project.text.more"), false, this.slider(t("project.text.size"), now.size, {min: 0.02, max: 0.4, step: 0.002, reset: base.size, shown: (v) => String(Math.round(v * 1080)), on: shape("size", true)}),
          this.slider(t("project.text.spacing"), now.spacing || 0, {min: -0.1, max: 0.6, reset: 0, on: shape("spacing", true)}), this.slider(t("project.text.leading"), now.leading || 1.28, {min: 0.8, max: 2.4, reset: 1.28, on: shape("leading", true)}),
          tint(t("project.text.outline"), plain(now.outline), (value) => dress({outline: value})), now.outline ? this.slider(t("project.text.stroke"), now.stroke ?? 0.16, {min: 0.02, max: 0.4, reset: 0.16, on: shape("stroke", true)}) : null,
          tint(t("project.text.plate"), plain(now.plate), (value) => dress({plate: value})), this.slider(t("project.text.shadow"), now.shadow || 0, {reset: base.shadow || 0, on: shape("shadow", true)})),
        styles);
    }
    if (kind === "effect") {
      const {id, beat} = clip.source, effect = effectOf(id), moves = ["shake", "pulse", "flash"].includes(id);
      out.push(this.group(t("project.effect"), effect?.plain ? null : this.moving(clip, "amount", t("project.effect.amount"), {shown: part, reset: 0.6}), this.moving(clip, "opacity", t("project.opacity"), {reset: 1, shown: part}),
        moves ? this.choice(t("project.effect.moves"), beat ?? effect.beat, [[true, t("project.effect.beat")], [false, t("project.effect.steady")]], (on) => editor.change({source: {...clip.source, beat: on}})) : null));
      out.push(light(), this.maskFacts(clip), eased);
      return [title, ...out].filter(Boolean);
    }
    if (kind === "theme") out.push(...this.looks(clips));
    if (kind === "code") {
      const code = el("textarea", {value: clip.source.code, rows: 10, ariaLabel: t("project.code"), spellcheck: false, dir: "ltr", className: "code"});
      code.onchange = () => { const {source} = clipOf(editor.project, clip.id); editor.commit({...editor.project, clips: editor.project.clips.map((other) => other.id === clip.id ? {...other, source: {...source, code: code.value}} : other)}, t("project.code")); };
      out.push(code, el("p", {className: "hint", textContent: t("project.code.hint")}));
    }
    if (sound) {
      if (["song", "stem"].includes(kind)) first.push(editor.studio.facts(clip));
      out.push(this.group(t("project.sound"), loud(), ...fades(["fadeIn", "fadeOut"])), eased);
      if (kind === "song") out.push(el("div", {className: "project-row"}, this.act(t("project.lyrics.add"), () => editor.lyrics(clip).catch((error) => editor.fail(error)))));
      return this.pages(title, {basic: [...first, ...out], speed: pace()});
    }
    const flip = (name) => el("button", {type: "button", className: "tool", title: t(`project.${name}`), ariaLabel: t(`project.${name}`), ariaPressed: Boolean(clip[name]), innerHTML: icon(name), onclick: () => editor.change({[name]: !clip[name]})});
    const crop = clip.crop || [0, 0, 0, 0], sides = ["left", "top", "right", "bottom"], still = kind === "text" || kind === "theme";
    out.push(this.group(t("project.place"),
      still ? null : this.choice(t("visuals.clip.fit"), clip.fit || "fill", [["fill", t("visuals.fit.fill")], ["whole", t("visuals.fit.whole")]], (fit) => editor.change({fit})),
      !still && clip.fit === "whole" ? this.check(t("project.behind"), Boolean(clip.behind), (behind) => editor.change({behind})) : null,
      this.moving(clip, "scale", t("project.scale"), {min: 0.1, max: 3, reset: 1, shown: part}),
      ...["x", "y"].map((name) => this.moving(clip, name, t(`project.${name}`), {min: -1, max: 1, step: 0.005, reset: 0, shown: part})),
      this.moving(clip, "angle", t("project.angle"), {min: -180, max: 180, step: 1, reset: 0, shown: turn}),
      kind === "text" ? null : el("div", {className: "project-choice"}, el("span", {textContent: t("project.flip")}), el("div", {className: "project-row"}, flip("flipX"), flip("flipY")))),
    this.group(t("project.mix.picture"), this.pick(t("project.blend"), clip.blend || "normal", BLENDS.map((name) => [name, t(`project.blend.${name}`)]), (blend) => editor.change({blend})), this.moving(clip, "opacity", t("project.opacity"), {reset: 1, shown: part})),
    this.maskFacts(clip),
    kind === "text" ? null : this.more("crop", t("project.crop"), crop.some(Boolean), ...sides.map((side, i) => this.slider(t(`project.crop.${side}`), crop[i], {max: 0.45, step: 0.005, reset: 0, shown: part, on: (value) => editor.change({crop: (clipOf(editor.project, clip.id).crop || [0, 0, 0, 0]).with(i, value)}, `crop${i}`)}))), eased);
    if (kind === "text") return this.pages(title, {text: [...first, ...out], motion: this.motions(clip), aloud: [this.group(t("project.page.aloud"), el("div", {className: "project-row"}, aloud()))]});
    const audible = bringsSound(clip.source) && clip.source.sound !== false;
    return this.pages(title, {picture: [...first, ...out], sound: audible ? clip.own ? [this.group(t("project.sound"), loud(), ...fades(["soundIn", "soundOut"])), el("div", {className: "project-row"}, this.act(t("project.sound.split"), () => editor.sound()))] : [el("div", {className: "project-row"}, this.act(t("project.sound.back"), () => editor.sound()))] : [], speed: kind === "video" ? pace() : [], motion: this.motions(clip), adjust: [light()]});
  }

  check(name, on, act) { const box = el("input", {type: "checkbox", checked: on, onchange: () => act(box.checked)}); return el("label", {className: "check"}, box, el("span", {textContent: name})); }
  pick(name, value, options, on) { return el("div", {className: "project-choice"}, el("span", {textContent: name}), el("select", {ariaLabel: name, onchange: (event) => on(event.target.value)}, ...options.map(([id, text]) => new Option(text, id, false, id === value)))); }

  /** How the values of a clip go from key to key. */
  easing(clip) {
    const {editor} = this, sound = trackOf(editor.project, clip.track).kind === "sound", found = new Set(Object.values(clip.keys).flat().map(([, , ease]) => ease || (sound ? "line" : "smooth")));
    return this.pick(t("project.ease"), found.size === 1 ? [...found][0] : "", [...found.size === 1 ? [] : [["", "…"]], ...EASES.map((name) => [name, t(`project.ease.${name}`)])], (ease) => ease && editor.commit(setKeys(editor.project, clip.id, (list) => list.map(([time, value]) => [time, value, ease])), t("project.note.look")));
  }

  /** Which part of a clip is seen, or of the picture under an effect is changed. */
  maskFacts(clip) {
    const {editor} = this, {mask} = clip, part = (v) => `${Math.round(v * 100)}%`, shapes = el("div", {className: "project-masks", role: "group", ariaLabel: t("project.mask")});
    const put = (change, merge) => editor.change({mask: change && {...clipOf(editor.project, clip.id).mask, ...change}}, merge && `mask ${merge}`);
    for (const shape of [null, ...MASKS]) {
      const title = t(`project.mask.${shape || "none"}`);
      shapes.append(el("button", {type: "button", title, ariaLabel: title, ariaPressed: shape === (mask?.shape || null), onclick: () => editor.change({mask: shape ? {...newMask(shape), ...mask && {x: mask.x, y: mask.y, angle: mask.angle, feather: mask.feather, invert: mask.invert}} : undefined}), innerHTML: `<svg viewBox="0 0 16 16" aria-hidden="true">${SHAPE[shape || "none"]}</svg>`}));
    }
    if (!mask) return this.group(t("project.mask"), shapes);
    if (mask.shape === "pen" && !mask.closed) return this.group(t("project.mask"), shapes, el("p", {className: "hint", textContent: t("project.mask.pen.hint")}));
    const side = (name) => this.slider(t(`project.mask.${name}`), mask[name], {min: 0.02, max: 3, reset: mask.shape === "pen" ? 1 : 0.7, shown: part, on: (value) => put({[name]: value}, name)}), turned = el("input", {type: "checkbox", checked: mask.invert, onchange: () => put({invert: turned.checked})});
    return this.group(t("project.mask"), shapes, ...["linear", "band"].includes(mask.shape) ? [] : [side("w")], ...mask.shape === "linear" ? [] : [side("h")],
      this.slider(t("project.angle"), mask.angle, {min: -180, max: 180, step: 1, reset: 0, shown: (v) => `${Math.round(v)}°`, on: (angle) => put({angle}, "angle")}),
      this.slider(t("project.mask.feather"), mask.feather, {reset: 0, shown: part, on: (feather) => put({feather}, "feather")}),
      mask.shape === "box" ? this.slider(t("project.mask.round"), mask.round, {reset: 0, shown: part, on: (round) => put({round}, "round")}) : null,
      el("label", {className: "check"}, turned, el("span", {textContent: t("project.mask.invert")})), mask.shape === "pen" ? el("div", {className: "project-row"}, this.act(t("project.mask.pen.again"), () => put({points: [], closed: false, x: 0, y: 0, w: 1, h: 1, angle: 0}))) : null, el("p", {className: "hint", textContent: t(mask.shape === "pen" ? "project.mask.pen.change" : "project.mask.hint")}));
  }

  // ---- menus ----

  /**
   * A list of things to do at a place of the page: [text, icon, act, disabled, keys], or null for a line.
   * With a list in the place of `act` it is a menu of its own, beside this one.
   */
  menu({x, y, from}, items) {
    this.closeMenu?.();
    const back = from || document.activeElement, {root} = this.editor, open = [];
    const close = this.closeMenu = () => { for (const node of open.splice(0)) node.remove(); this.closeMenu = null; removeEventListener("pointerdown", away, true); removeEventListener("blur", close); };
    const away = (event) => { if (!open.some((node) => node.contains(event.target))) { close(); if (from?.contains(event.target)) event.stopPropagation(); } };
    const shut = (depth) => { for (const node of open.splice(depth)) { node.from?.setAttribute("aria-expanded", "false"); node.remove(); } };
    const show = (list, place, depth, owner) => {
      shut(depth);
      const node = el("div", {className: "project-menu", role: "menu"}); node.from = owner;
      for (const item of list) {
        if (!item) { if (node.lastChild && node.lastChild.tagName !== "HR") node.append(el("hr")); continue; }
        const [text, sign, act, disabled, keys] = item, more = Array.isArray(act);
        const button = el("button", {type: "button", role: "menuitem", disabled: Boolean(disabled), innerHTML: sign ? icon(sign) : "<i></i>"}, el("span", {textContent: text}), keys ? el("kbd", {textContent: keys}) : null);
        const branch = () => { if (open[depth + 1]?.from === button) return open[depth + 1]; const {left, right, top} = button.getBoundingClientRect(); button.setAttribute("aria-expanded", "true"); return show(act, {x: right + 3, y: top - 6, other: left - 3}, depth + 1, button); };
        if (more) { button.insertAdjacentHTML("beforeend", icon("more")); button.setAttribute("aria-haspopup", "menu"); button.branch = () => branch().querySelector("button:enabled")?.focus(); }
        button.onclick = () => { if (more) button.branch(); else { close(); act(); } };
        button.onpointerenter = (event) => { if (event.pointerType === "touch") return; if (more && !disabled) branch(); else shut(depth + 1); };
        node.append(button);
      }
      if (node.lastChild?.tagName === "HR") node.lastChild.remove();
      node.onkeydown = (event) => {
        const all = [...node.querySelectorAll("button:enabled")], at = all.indexOf(document.activeElement), step = {ArrowDown: 1, ArrowUp: -1}[event.key];
        event.stopPropagation();
        if (event.key === "Escape" && depth || event.key === "ArrowLeft" && depth) { event.preventDefault(); shut(depth); owner.focus(); } else if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); close(); back?.focus?.(); }
        if (event.key === "ArrowRight" && all[at]?.branch) { event.preventDefault(); all[at].branch(); }
        if (step) { event.preventDefault(); all.at((at + step + all.length) % all.length).focus(); }
      };
      root.append(node); open.push(node);
      const {offsetWidth: wide, offsetHeight: high} = node, {x: left, y: top, other} = place;
      node.style.left = `${Math.max(8, left + wide > innerWidth - 8 ? other === undefined ? innerWidth - wide - 8 : other - wide : left)}px`; node.style.top = `${Math.max(8, Math.min(innerHeight - high - 8, other === undefined && top + high > innerHeight - 8 ? top - high : top))}px`;
      return node;
    };
    show(items, {x, y}, 0);
    addEventListener("pointerdown", away, true); addEventListener("blur", close);
    open[0].querySelector("button:enabled")?.focus({preventScroll: true});
  }
  /** Adds a track of each kind; `at` is its place from the top. */
  trackItems(at, kinds = KINDS) { return kinds.map((kind) => [t(`project.track.add.${kind}`), KIND_ICONS[kind], () => this.editor.addTrack(kind, at)]); }
  corner(node) {
    const button = el("button", {type: "button", className: "lanes-add", title: t("project.track.new"), innerHTML: icon("plus")}, el("span", {textContent: t("project.track.new")}));
    button.setAttribute("aria-haspopup", "menu");
    button.onclick = () => { const {left, bottom} = button.getBoundingClientRect(); this.menu({x: left, y: bottom + 4, from: button}, this.trackItems()); };
    node.replaceChildren(button);
  }
  /** What can be done with a mark of the ruler. */
  flagMenu(event, {id, name}) {
    const {editor} = this;
    this.menu({x: event.clientX, y: event.clientY}, [[t("project.mark.name"), "text", () => { const text = prompt(t("project.mark.name"), name); if (text !== null) editor.nameMark(id, text.trim()); }], [t("project.remove"), "bin", () => editor.dropMark(id)]]);
  }
  /** What can be done with a clip, or with a track. */
  context(event, id, trackId, key, when) {
    const {editor} = this, {project} = editor, at = {x: event.clientX, y: event.clientY}, track = trackOf(project, trackId), place = project.tracks.indexOf(track);
    const command = (name, sign, disabled, text) => [text || t(`project.do.${name}`), sign, () => editor.do(name), disabled, keysOf(name)];
    const gap = trackId && when !== undefined && gapOf(project, trackId, when), gaps = trackId && closeGap(project, trackId).clips.some((clip, i) => clip !== project.clips[i]), close = [[t("project.do.closeGap"), null, () => editor.commit(closeGap(editor.project, trackId, when), t("project.do.closeGap")), !gap], [t("project.gaps.close"), null, () => editor.commit(closeGap(editor.project, trackId), t("project.gaps.close")), !gaps]];
    if (id) {
      if (!editor.selected.has(id)) editor.select(new Set([id]));
      const clip = clipOf(project, id), {time} = editor.playback, {kind} = clip.source, here = time > clip.start && time < endOf(clip), one = editor.selected.size === 1, picture = track.kind === "picture", film = kind === "video";
      // On a key: how it goes on from there.
      if (key !== undefined) { this.menu(at, [...EASES.map((ease) => [t(`project.ease.${ease}`), null, () => editor.commit(easeKeys(editor.project, id, key, ease), t("project.note.look"))]), null, [t("project.key.remove"), "bin", () => editor.commit(removeKeys(editor.project, id, key), t("project.note.look"))]]); return; }
      this.menu(at, [command("copy"), command("clip"), command("paste", null, !editor.copies.length), command("remove", "bin"), null,
        command("copyLook", null, !one), command("pasteLook", null, !editor.look), null,
        command("off", null, false, t(clip.off ? "project.on" : "project.off")), command("group", null, editor.selected.size < 2), command("ungroup", null, !clip.group), command("compound"), isCompound(clip.source) && command("dissolve", null, !one), null,
        [t("project.basic"), null, [command("cut", "split", !here), command("cutLeft", "before", !here), command("cutRight", "after", !here), null, film && [t("project.freeze"), "freeze", () => editor.freeze(id), !one || !here], film && [t("project.reverse"), "reverse", () => editor.reverse(id), !one || Boolean(editor.making)], picture && [t("project.flipX"), "flipX", () => editor.mirror()], picture && [t("project.rotate"), "rotate", () => editor.rotate()], picture && [t("project.crop"), "crop", () => this.open("crop", "picture"), !one]].filter((item) => item !== false)],
        bringsSound(clip.source) && clip.source.sound !== false ? command("sound", null, !one, t(clip.own ? "project.sound.split" : "project.sound.back")) : false,
        ["video", "image", "audio"].includes(kind) && [t("project.replace"), "swap", () => editor.replace(id), !one],
        hasBeats(clip) && [t("project.beats"), "beats", editor.beatMenu(), !one],
        ["video", "audio"].includes(kind) && [t("project.captions.speech"), "text", () => editor.captions.make("speech", [id]), !one || Boolean(editor.captions.busy) || film && !clip.own],
        ["song", "stem"].includes(kind) && [t("project.captions.lyrics"), "text", () => editor.captions.make("lyrics", [id]), !one || Boolean(editor.captions.busy)],
        kind === "stem" && [t("project.studio.notes"), "songs", () => editor.studio.openNotes(clip)], null,
        [t("project.range"), null, [command("range"), command("noRange", null, !editor.loop)]], ...track.locked ? [] : [null, close[1]]].filter((item) => item !== false));
      return;
    }
    const [first, last] = span(project.tracks.toSpliced(place, 1), track.kind), seen = track.kind !== "sound";
    this.menu(at, [command("paste", null, !editor.copies.length), ...close, null, [t("project.track.up"), "up", () => editor.moveTrack(trackId, place - 1), place <= first], [t("project.track.down"), "down", () => editor.moveTrack(trackId, place + 1), place >= last],
      null, ...this.trackItems(seen ? place : place + 1, seen ? KINDS.slice(0, 3) : ["sound"]), null, [t("project.track.remove"), "bin", () => editor.removeTrack(trackId), track.locked]]);
  }

  // ---- windows ----

  window(title, ...children) {
    const dialog = el("dialog", {className: "project-window"}, el("header", {}, el("h2", {textContent: title}), el("button", {type: "button", className: "tool", title: t("project.close"), ariaLabel: t("project.close"), innerHTML: icon("close"), onclick: () => dialog.close()})), ...children);
    dialog.onclose = () => dialog.remove();
    dialog.onclick = (event) => { if (event.target === dialog) dialog.close(); };
    dialog.onkeydown = (event) => event.stopPropagation();
    this.editor.root.append(dialog); dialog.showModal();
    return dialog;
  }
  /** Every key, in the set a person is used to. A click on one and another key changes it. */
  keys() {
    const {editor} = this, list = el("div", {className: "project-keylist"});
    let set = chosenSet(), given = {...ownKeys(set)}, waiting = null, changed = false;
    const reset = this.act(t("project.keys.reset"), () => { given = {}; changed = true; draw(); }), save = el("button", {type: "button", className: "primary", textContent: t("project.keys.save"), onclick: () => { keep(); dialog.close(); }});
    const keep = () => { chooseSet(set); setOwnKeys(given, set); editor.named(); changed = false; };
    const draw = () => {
      list.replaceChildren(...Object.entries(COMMANDS).map(([group, all]) => this.group(t(`project.keys.${group}`), el("dl", {}, ...all.flatMap(([name]) => {
        const text = keysOf(name, set, given), key = el("button", {type: "button", title: t("project.keys.change"), ariaLabel: `${t(`project.do.${name}`)}: ${text || "–"}`, ariaPressed: waiting === name, textContent: waiting === name ? t("project.keys.press") : text || "–", onclick: () => { waiting = waiting === name ? null : name; draw(); }});
        key.toggleAttribute("data-own", given[name] !== undefined); key.dataset.key = name;
        return [el("dt", {textContent: t(`project.do.${name}`)}), el("dd", {}, key)];
      })))));
      reset.disabled = !Object.keys(given).length; save.disabled = !changed;
      if (waiting) list.querySelector(`[data-key=${waiting}]`)?.focus({preventScroll: true});
    };
    const dialog = this.window(t("project.keys.title"), this.pick(t("project.keys.set"), String(set), SETS.map((name, i) => [String(i), name]), (next) => { set = Number(next); given = {...ownKeys(set)}; waiting = null; changed = true; draw(); }), list, el("div", {className: "project-row end"}, reset, save));
    dialog.onkeydown = (event) => {
      event.stopPropagation();
      if (!waiting || ["Shift", "Alt", "Control", "Meta", "CapsLock", "Dead", "Process"].includes(event.key)) return;
      event.preventDefault();
      const name = waiting;
      waiting = null;
      if (event.key !== "Escape") {
        const clear = ["Backspace", "Delete"].includes(event.key) && name !== "remove", key = clear ? "" : pressed(event), holder = key && holderOf(key, name, given, set);
        if (holder && !confirm(t("project.keys.taken", {key: keysOf(name, set, {[name]: key}), name: t(`project.do.${holder}`)}))) { draw(); return; }
        if (holder) given[holder] = "";
        given[name] = key; changed = true;
      }
      draw();
      list.querySelector(`[data-key=${name}]`)?.focus({preventScroll: true});
    };
    dialog.oncancel = (event) => { if (changed && !confirm(t("project.keys.lose"))) event.preventDefault(); };
    dialog.querySelector("header button").onclick = () => { if (!changed || confirm(t("project.keys.lose"))) dialog.close(); };
    dialog.onclick = (event) => { if (event.target === dialog) dialog.querySelector("header button").click(); };
    draw();
  }
  /** Which parts of a copied look the selected clips are to get. */
  askLook() {
    const {editor} = this, parts = editor.lookParts(), chosen = new Set(Object.keys(parts)), go = el("button", {type: "button", className: "primary", textContent: t("project.paste"), onclick: () => { dialog.close(); editor.pasteLook(Object.fromEntries(Object.entries(parts).filter(([name]) => chosen.has(name)))); }});
    const dialog = this.window(t("project.do.pasteLook"), el("div", {className: "project-parts-of"}, ...Object.keys(parts).map((name) => this.check(t(`project.part.${name}`), true, (on) => { if (on) chosen.add(name); else chosen.delete(name); go.disabled = !chosen.size; }))), el("div", {className: "project-row end"}, go));
  }

  /** The colors and the filter of themes. */
  looks(clips) {
    const {editor} = this, [{source: {palette, filter = ""}}] = clips, ids = new Set(clips.map(({id}) => id));
    const put = (change) => editor.commit({...editor.project, clips: editor.project.clips.map((clip) => ids.has(clip.id) ? {...clip, source: {...clip.source, ...change}} : clip)}, t("project.note.look"));
    const colors = el("div", {className: "project-palettes", role: "group", ariaLabel: t("visuals.colors")});
    for (const name of [undefined, ...Object.keys(PALETTES)]) {
      const title = t(name ? `visuals.palette.${name}` : "visuals.colors.own");
      colors.append(el("button", {type: "button", title, ariaLabel: title, ariaPressed: name === palette, onclick: () => put({palette: name})}, ...name ? PALETTES[name].map((color) => el("i", {style: `background:${color}`})) : [el("span", {textContent: title})]));
    }
    const filters = el("select", {ariaLabel: t("visuals.style"), onchange: (event) => put({filter: event.target.value || undefined})}, ...["", ...STYLED].map((name) => new Option(t(`visuals.style.${name || "none"}`), name, false, name === filter)));
    return [this.group(t("visuals.colors"), colors), this.group(t("visuals.style"), filters)];
  }

  // ---- the heads of the tracks ----

  trackName(track) {
    if (track.name) return track.name;
    const same = this.editor.project.tracks.filter(({kind}) => kind === track.kind), i = same.findIndex(({id}) => id === track.id);
    // The lowest picture track is the first one, as the topmost sound track is.
    return `${t(`project.track.${track.kind}`)} ${track.kind === "sound" ? i + 1 : same.length - i}`;
  }

  head(track, node) {
    const {editor} = this, press = (title, on, act, inside) => el("button", {type: "button", title, ariaLabel: title, ariaPressed: on, onclick: act, ...inside});
    const name = el("button", {type: "button", className: "tl-name", textContent: this.trackName(track), title: this.trackName(track), onclick: () => editor.select(new Set(), track.id)});
    node.replaceChildren(el("i", {className: "tl-grip", title: t("project.track.drag"), innerHTML: icon("grip")}), name);
    if (track.kind === "sound") {
      const solos = editor.project.tracks.some(({solo}) => solo);
      node.append(press(t("project.mute"), track.mute, () => editor.setTrack(track.id, {mute: !track.mute}), {textContent: "M", className: `tl-key${solos && !track.solo ? " silenced" : ""}`}),
        // With Alt only this track is heard.
        press(t("project.solo"), track.solo, (event) => editor.commit({...editor.project, tracks: editor.project.tracks.map((other) => other.id === track.id ? {...other, solo: !track.solo} : event.altKey && other.solo ? {...other, solo: false} : other)}, t("project.note.track")), {textContent: "S", className: "tl-key solo"}));
      const level = el("input", {type: "range", min: 0, max: 1, step: 0.005, value: toSlider(track.volume ?? 1), title: t("project.volume"), ariaLabel: t("project.volume")}), meter = el("i", {className: "tl-meter"});
      const was = track.volume ?? 1;
      level.oninput = () => { const next = fromSlider(Number(level.value)); editor.hear({...editor.project, tracks: editor.project.tracks.map((other) => other.id === track.id ? {...other, volume: next} : other)}); };
      level.onchange = () => editor.setTrack(track.id, {volume: fromSlider(Number(level.value))});
      level.ondblclick = () => { if (was !== 1) editor.setTrack(track.id, {volume: 1}); };
      node.append(el("div", {className: "tl-level"}, level, meter));
      this.heads.set(track.id, meter);
    } else node.append(press(t("project.hide"), track.hidden, () => editor.setTrack(track.id, {hidden: !track.hidden}), {innerHTML: icon(track.hidden ? "closed" : "eye"), className: "tl-key"}));
    node.append(press(t("project.lock"), track.locked, () => editor.setTrack(track.id, {locked: !track.locked}), {innerHTML: icon("lock"), className: "tl-key lock"}));
  }

  meters() {
    const {playback} = this.editor;
    for (const [id, node] of this.heads) {
      if (!node.isConnected) { this.heads.delete(id); continue; }
      const level = playback.playing ? playback.desk?.level(id) || 0 : 0, shown = level <= 0.001 ? 0 : Math.max(0, 1 + 20 * Math.log10(level) / 54);
      const next = Math.max(shown, (node.level || 0) - 0.03);
      if (Math.abs(next - (node.level || 0)) > 0.004 || !next) { node.level = playback.playing ? next : 0; node.style.transform = `scaleX(${Math.min(1, node.level)})`; node.toggleAttribute("data-hot", level > 1); }
    }
  }

  // ---- the file ----

  exports() {
    const {editor} = this, dialog = this.dialog = el("dialog", {className: "project-export"}), pictures = editor.whole.clips.some(({track}) => trackOf(editor.whole, track).kind !== "sound");
    let kind = pictures ? "mp4" : "wav", short = 1080;
    const choices = el("div", {className: "project-choices"}), go = el("button", {type: "button", className: "primary", textContent: t("project.export")}), leave = el("button", {type: "button", textContent: t("song.cancel")});
    const part = editor.loop && !editor.path.length && el("label", {className: "check"}, el("input", {type: "checkbox"}), el("span", {textContent: t("project.export.loop", {from: clock(editor.loop.from), to: clock(editor.loop.to)})}));
    const unmade = editor.whole.clips.filter(({source}) => source.kind === "pending").length;
    const draw = () => choices.replaceChildren(this.choice(t("project.export.kind"), kind, [["mp4", "MP4"], ["wav", "WAV"], ["song", t("project.export.library")]], (next) => { kind = next; draw(); }), ...kind === "mp4" ? [this.choice(t("visuals.quality"), short, [720, 1080, 2160].map((size) => [size, size === 2160 ? "4K" : `${size}p`]), (next) => { short = next; draw(); })] : []);
    draw();
    this.bar = el("progress", {max: 1, value: 0, hidden: true}); this.said = el("p", {className: "hint", role: "status"});
    leave.onclick = () => { if (editor.making) editor.making.abort(); else dialog.close(); };
    go.onclick = async () => {
      go.disabled = true; this.bar.hidden = false; choices.inert = true;
      const done = await editor.export({kind, short, range: part?.querySelector("input").checked ? editor.loop : null});
      go.disabled = false; this.bar.hidden = true; choices.inert = false;
      this.said.textContent = done ? t(kind === "song" ? "project.export.saved" : "project.export.done") : "";
      if (done) leave.textContent = t("project.close");
      else dialog.close();
    };
    dialog.oncancel = (event) => { if (editor.making) { event.preventDefault(); editor.making.abort(); } };
    dialog.onclose = () => dialog.remove();
    dialog.append(el("h2", {textContent: t("project.export")}), choices, part || "", unmade ? el("p", {className: "hint", textContent: t("project.export.unmade", {count: unmade})}) : "", this.bar, this.said, el("div", {className: "project-row end"}, leave, go));
    editor.root.append(dialog);
    dialog.showModal();
  }
  progress(text, share) { if (this.bar) { this.bar.value = share; this.said.textContent = `${text} ${Math.round(share * 100)}%`; } }
}
