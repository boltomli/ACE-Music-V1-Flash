// The film along the song: a track of what is seen over a track of what is heard. It shows the
// clips and turns a drag into a change; visuals.js decides what a change means.
import {t} from "/i18n.js";
import {marks, shown, snap} from "/visuals-edit.js";
import {clock} from "/visuals-song.js";

const $ = (id) => document.getElementById(id);
const CLOSEST = 220;     // pixels a second takes at most
const REACH = 9;         // pixels within which an edge jumps to a beat
const exact = (time) => { const seconds = Number(time.toFixed(1)); return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`; };

export class Timeline {
  /**
   * `state()` gives {song, clips, range, selected, time, still}; `look(clip)` the style and name of
   * a clip. `act` has seek(time, done), select(id), edge(id, time, done), trim(range, done),
   * order(id, place) and drop(event, time).
   */
  constructor({state, look, act}) {
    Object.assign(this, {state, look, act, zoom: 1, nodes: new Map()});
    this.scroll = $("visuals-scroll"); this.track = $("visuals-track"); this.clips = $("visuals-clips");
    $("visuals-closer").onclick = () => this.zoomTo(this.zoom * 1.6);
    $("visuals-farther").onclick = () => this.zoomTo(this.zoom / 1.6);
    this.scroll.addEventListener("scroll", () => this.paint());
    this.scroll.addEventListener("wheel", (event) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.zoomTo(this.zoom * Math.exp(-event.deltaY * 0.006), event.clientX);
    }, {passive: false});
    for (const id of ["visuals-ruler", "visuals-wave"]) $(id).onpointerdown = (event) => this.drag(event, (time, done) => this.act.seek(time, done), {snaps: false, now: true});
    for (const [id, side] of [["visuals-from", "from"], ["visuals-to", "to"]]) {
      const trim = (time, done) => {
        const {range, song} = this.state(), least = Math.min(2, song.duration);
        this.act.trim(side === "from" ? {from: Math.max(0, Math.min(range.to - least, time)), to: range.to} : {from: range.from, to: Math.min(song.duration, Math.max(range.from + least, time))}, done);
      };
      $(id).onpointerdown = (event) => this.drag(event, trim);
      $(id).onkeydown = (event) => { const step = this.stepOf(event); if (step && !this.state().still) trim(this.state().range[side] + step, true); };
    }
    this.clips.onpointerdown = (event) => this.press(event);
    this.clips.onkeydown = (event) => {
      const id = event.target.closest(".clip")?.dataset.id;
      if (!id || this.state().still) return;
      if (event.target.matches(".edge")) {
        const step = this.stepOf(event), entry = this.list().find(({clip}) => clip.id === id);
        if (step) this.act.edge(id, entry.start + step, true);
      } else if (event.key === "Enter") { event.preventDefault(); this.act.select(id, true); }
    };
    this.track.ondragover = (event) => {
      if (this.state().still || !this.state().song || !(event.dataTransfer.types.includes("application/x-ace-media") || event.dataTransfer.types.includes("Files"))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      this.aim(this.at(this.timeOf(event.clientX)));
    };
    this.track.ondragleave = (event) => { if (!this.track.contains(event.relatedTarget)) this.aim(null); };
    this.track.ondrop = (event) => { event.preventDefault(); this.aim(null); if (this.state().song && !this.state().still) this.act.drop(event, this.timeOf(event.clientX)); };
    new ResizeObserver(() => this.render()).observe(this.scroll);
  }

  /** An arrow key as a small step in seconds; with Shift a larger one. */
  stepOf(event) {
    const way = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1}[event.key];
    if (way) { event.preventDefault(); event.stopPropagation(); }
    return way ? way * (event.shiftKey ? 1 : 0.1) : 0;
  }

  list() { const {clips, range} = this.state(); return clips ? shown(clips, range) : []; }
  at(time) { return this.list().find(({start, end}) => time >= start && time < end)?.clip.id; }
  aim(id) { for (const [key, node] of this.nodes) node.toggleAttribute("data-aim", key === id); }

  width() { return this.scroll.clientWidth * this.zoom; }
  timeOf(x) {
    const {song} = this.state(), box = this.track.getBoundingClientRect();
    return Math.max(0, Math.min(song.duration, (x - box.left) / this.width() * song.duration));
  }

  /** Come closer or go farther around a point of the window, or around the playing position. */
  zoomTo(zoom, x) {
    const {song, time} = this.state();
    if (!song) return;
    const box = this.scroll.getBoundingClientRect(), most = Math.max(1, song.duration * CLOSEST / this.scroll.clientWidth);
    const when = x === undefined ? time : this.timeOf(x), place = x === undefined ? Math.max(0.1, Math.min(0.9, (time / song.duration * this.width() - this.scroll.scrollLeft) / box.width)) * box.width : x - box.left;
    this.zoom = Math.max(1, Math.min(most, zoom));
    this.render();
    this.scroll.scrollLeft = when / song.duration * this.width() - place;
    this.paint();
  }

  /** Follow the pointer and give times: at a beat when one is near, unless Alt is held. */
  drag(event, move, {snaps = true, now = false} = {}) {
    const {song, still, range, time} = this.state();
    if (!song || still || event.button) return;
    event.preventDefault(); event.stopPropagation();
    document.activeElement?.blur();     // a number being typed is done, and the keys belong to the film
    const second = this.width() / song.duration, {beats, sections} = this.marked(song);
    const times = (beats.length > 1 && (beats[1] - beats[0]) * second > REACH * 1.6 ? [...beats, ...sections] : [...sections]).concat(time, range.from, range.to).sort((a, b) => a - b);
    let last = null, frame = 0, held = event;
    const step = (done) => {
      frame = 0;
      const raw = this.timeOf(held.clientX);
      last = snaps && !held.altKey ? snap(raw, times, REACH / second) : raw;
      move(last, done);
    };
    const moved = (next) => { held = next; frame ||= requestAnimationFrame(() => step(false)); };
    const end = () => {
      removeEventListener("pointermove", moved); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      cancelAnimationFrame(frame);
      if (last !== null || held !== event) step(true);
    };
    addEventListener("pointermove", moved); addEventListener("pointerup", end); addEventListener("pointercancel", end);
    if (now) step(false);
  }

  marked(song) {
    if (this.markedSong !== song) { this.markedSong = song; this.marks = marks(song); }
    return this.marks;
  }

  /** A press on a clip chooses it; a drag takes it to another place in the order; its edge changes its length. */
  press(event) {
    const node = event.target.closest(".clip"), {still, song} = this.state();
    if (!song || still || event.button) return;
    if (!node) { this.act.select(null); return; }
    const {id} = node.dataset;
    if (event.target.matches(".edge")) { this.drag(event, (time, done) => this.act.edge(id, time, done)); return; }
    document.activeElement?.blur();
    const start = event.clientX, pressed = this.timeOf(start);
    this.act.select(id);
    let place = null;
    const list = this.list(), index = list.findIndex(({clip}) => clip.id === id), mark = $("visuals-drop");
    const moved = (next) => {
      // A finger scrolls the track; the order is changed with a mouse or a pen.
      if (event.pointerType === "touch" || (place === null && Math.abs(next.clientX - start) < 7) || list.length < 2) return;
      const time = this.timeOf(next.clientX);
      node.style.transform = `translateX(${next.clientX - start}px)`;
      node.dataset.moving = "true";
      const others = list.filter((_, i) => i !== index), before = others.filter(({start: from, end}) => (from + end) / 2 < time).length;
      place = before;
      mark.hidden = false;
      mark.style.left = `${(before < others.length ? others[before].start : others.at(-1).end) / song.duration * 100}%`;
    };
    const end = (last) => {
      removeEventListener("pointermove", moved); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      node.style.transform = ""; delete node.dataset.moving; mark.hidden = true;
      if (place !== null && last.type === "pointerup") this.act.order(id, place);
      else if (place === null && last.type === "pointerup") this.act.seek(pressed, true);
    };
    addEventListener("pointermove", moved); addEventListener("pointerup", end); addEventListener("pointercancel", end);
  }

  /** The clips as they are now. Nodes are kept, so one can be moved while it is held. */
  render() {
    const {song, selected, range} = this.state();
    this.track.style.width = `${this.zoom * 100}%`;
    $("visuals-farther").disabled = !song || this.zoom <= 1;
    $("visuals-closer").disabled = !song || this.zoom >= song.duration * CLOSEST / this.scroll.clientWidth;
    for (const id of ["visuals-from", "visuals-to"]) $(id).hidden = !song;
    const list = song ? this.list() : [], ids = new Set(list.map(({clip}) => clip.id));
    for (const [id, node] of this.nodes) if (!ids.has(id)) { node.remove(); this.nodes.delete(id); }
    const moving = this.clips.querySelector("[data-moving]");
    list.forEach(({clip, start, end}, i) => {
      let node = this.nodes.get(clip.id);
      if (!node) {
        node = Object.assign(document.createElement("div"), {className: "clip", tabIndex: 0});
        node.dataset.id = clip.id;
        node.setAttribute("role", "button");
        node.append(document.createElement("i"), document.createElement("span"), document.createElement("small"), Object.assign(document.createElement("b"), {className: "edge", tabIndex: 0}));
        node.lastChild.setAttribute("role", "slider");
        this.nodes.set(clip.id, node);
        this.clips.append(node);
      }
      // The order of the film is the order for the keyboard and for a reader.
      if (!moving && this.clips.children[i] !== node) this.clips.insertBefore(node, this.clips.children[i]);
      const {name, image, position} = this.look(clip), [picture, label, length, edge] = node.children;
      node.style.left = `${start / song.duration * 100}%`;
      node.style.width = `${(end - start) / song.duration * 100}%`;
      node.style.zIndex = clip.id === selected ? 2 : 1;
      picture.style.backgroundImage = image ? `url("${image}")` : "";
      picture.style.backgroundPosition = position || "";
      picture.dataset.sheet = String(Boolean(position));
      label.textContent = name;
      length.textContent = `${(end - start).toFixed(1)}s`;
      node.dataset.kind = clip.media?.kind || "theme";
      node.dataset.hard = String(Boolean(clip.hard));
      node.setAttribute("aria-pressed", String(clip.id === selected));
      node.setAttribute("aria-label", t("visuals.clip.label", {n: i + 1, name, from: exact(start), to: exact(end)}));
      node.title = `${name} · ${exact(start)} – ${exact(end)}`;
      edge.hidden = i === 0;
      edge.setAttribute("aria-label", t("visuals.clip.edge"));
      edge.setAttribute("aria-valuemin", "0"); edge.setAttribute("aria-valuemax", song.duration.toFixed(1)); edge.setAttribute("aria-valuenow", start.toFixed(1)); edge.setAttribute("aria-valuetext", exact(start));
    });
    if (song) for (const [id, side] of [["visuals-from", "from"], ["visuals-to", "to"]]) {
      const node = $(id);
      node.style.left = `${range[side] / song.duration * 100}%`;
      node.setAttribute("aria-valuemin", "0"); node.setAttribute("aria-valuemax", song.duration.toFixed(1)); node.setAttribute("aria-valuenow", range[side].toFixed(1)); node.setAttribute("aria-valuetext", exact(range[side]));
    }
    this.paint();
  }

  /** The ruler, the sound and the playing position, of the part in view. */
  paint() {
    const {song, range, time, playing} = this.state(), ratio = devicePixelRatio || 1, head = $("visuals-head");
    $("visuals-clock").textContent = song ? `${exact(time)} / ${clock(song.duration)}` : "0:00 / 0:00";
    head.hidden = !song;
    const pages = ["visuals-ruler", "visuals-wave"].map((id) => {
      const canvas = $(id), width = Math.max(1, Math.round(this.scroll.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
      canvas.style.width = `${this.scroll.clientWidth}px`;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const page = canvas.getContext("2d");
      page.clearRect(0, 0, width, height);
      return {page, width, height};
    });
    if (!song) return;
    const total = this.width(), x = time / song.duration * total, view = this.scroll.clientWidth;
    // While it plays the view turns the page when the position leaves it.
    if (playing && this.zoom > 1 && (x < this.scroll.scrollLeft || x > this.scroll.scrollLeft + view - 12)) this.scroll.scrollLeft = x - view * 0.08;
    head.style.transform = `translateX(${x}px)`;
    const second = total / song.duration, left = this.scroll.scrollLeft, from = left / second, to = (left + view) / second, px = (when) => (when * second - left) * ratio;
    const [ruler, wave] = pages, {beats, sections} = this.marked(song);
    ruler.page.font = `${10.5 * ratio}px system-ui, sans-serif`;
    ruler.page.textBaseline = "top";
    const step = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find((value) => value * second > 64) || 600;
    for (let when = Math.floor(from / step) * step; when <= to; when += step) {
      ruler.page.fillStyle = "#5b606c"; ruler.page.fillRect(px(when), ruler.height - 7 * ratio, ratio, 7 * ratio);
      ruler.page.fillStyle = "#8d93a1"; ruler.page.fillText(step < 1 ? exact(when) : clock(when), px(when) + 4 * ratio, 2 * ratio);
    }
    if (beats.length > 1 && (beats[1] - beats[0]) * second > 7) { ruler.page.fillStyle = "#3b3f49"; for (const when of beats) if (when >= from && when <= to) ruler.page.fillRect(px(when), ruler.height - 4 * ratio, ratio, 4 * ratio); }
    ruler.page.fillStyle = "#ff8f3f";
    for (const when of sections) if (when >= from && when <= to) ruler.page.fillRect(px(when) - ratio, ruler.height - 7 * ratio, 2 * ratio, 7 * ratio);
    const wide = Math.max(2, Math.round(3 * ratio)), bar = Math.max(1, wide - Math.round(ratio)), {length} = song.wave;
    const first = Math.floor(left * ratio / wide);   // bars keep their place while the view moves
    for (let i = first; (i * wide - left * ratio) < wave.width; i++) {
      const when = i * wide / ratio / second, until = (i + 1) * wide / ratio / second;
      if (when >= song.duration) break;
      let level = 0;
      for (let k = Math.floor(when / song.duration * length); k <= Math.min(length - 1, until / song.duration * length); k++) level = Math.max(level, song.wave[k]);
      const high = Math.max(ratio, level * wave.height * 0.9);
      wave.page.fillStyle = when < range.from || when > range.to ? "#2a2c33" : when <= time ? "#ff8f3f" : "#6a6f7d";
      wave.page.fillRect(i * wide - left * ratio, (wave.height - high) / 2, bar, high);
    }
    const slider = $("visuals-wave");
    slider.setAttribute("aria-valuenow", Math.round(time));
    slider.setAttribute("aria-valuetext", clock(time));
  }
}
