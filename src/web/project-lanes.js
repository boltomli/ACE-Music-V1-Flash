// The timeline: a lane for each track, drawn only where it is on screen. Shapes of sounds and
// frames of videos are painted on one canvas for each lane; the clips over it are elements, so
// that they can be reached with the keyboard and read aloud.
import {isCompound} from "/project-compound.js";
import {RATE, SHORTEST, beatsIn, catchOn, clipOf, edges, endOf, insert, joinRoom, lengthOf, mainOf, marksOf, move, moveKeys, moveTrack, nearestCut, onTrack, pack, setClips, setJoin, setKeys, setMarks, soundOf, sourceAt, span, together, trackOf, trim, valueAt} from "/project-edit.js";

const REACH = 10;                               // pixels within which an edge catches
const LEAST = 0.4, MOST = 600;                  // pixels a second takes
const USUAL = {text: 34, effect: 34, picture: 58, sound: 54};
export const HEIGHTS = {...USUAL};
/** Make every track higher or lower. Gives how much, within what can be used. */
export function tall(scale) { scale = Math.max(0.7, Math.min(2.4, scale)); for (const [kind, height] of Object.entries(USUAL)) HEIGHTS[kind] = Math.round(height * scale); return scale; }
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
export const HUES = {song: "#7c9cff", stem: "#5fd0b5", audio: "#c79bff", video: "#ff9d6b", image: "#ffc46b", theme: "#ff7fa8", text: "#e8e8e8", effect: "#b6e36a", compound: "#59c3e2", compoundsound: "#59c3e2"};
const STEMS = {vocals: "#ff8fb1", drums: "#ffb35c", bass: "#6fd3ff", guitar: "#9be07a", piano: "#c79bff", other: "#5fd0b5"};
const MAKES = {speech: "audio", sound: "audio", music: "song", picture: "image", video: "video"};
export const hueOf = ({source}) => source.kind === "pending" ? HUES[MAKES[source.of]] : source.kind === "stem" ? STEMS[source.stem?.split("-")[0]] || HUES.stem : HUES[source.kind];
export const clock = (samples, parts = 1) => { const seconds = Number((Math.max(0, samples) / RATE).toFixed(parts)); return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(parts).padStart(parts ? parts + 3 : 2, "0")}`; };

/** The middle of a volume slider is full level, its end twice that; the line on a sound is as high as its slider is far. */
export const toSlider = (value) => value <= 1 ? Math.sqrt(value) * 0.75 : 0.75 + (value - 1) * 0.25, fromSlider = (at) => at <= 0.75 ? (at / 0.75) ** 2 : 1 + (at - 0.75) / 0.25;
const JOIN = '<svg viewBox="0 0 16 16" aria-hidden="true"><path class="solid" d="M2 3.5 8 8l-6 4.5zM14 3.5 8 8l6 4.5z"/></svg>';
const TOP = 5, NEAR = 6, high = () => HEIGHTS.sound - 6 - 2 * TOP;
const lineAt = (value) => TOP + (1 - Math.min(1, toSlider(value))) * high(), levelAt = (y) => Math.round(fromSlider(Math.max(0, Math.min(1, 1 - (y - TOP) / high()))) * 1000) / 1000;
/** The times of a clip's keys that are drawn along its lower edge; those of loudness lie on its line. */
const keyTimes = (clip, sound) => [...new Set(Object.entries(clip.keys || {}).flatMap(([name, list]) => sound && name === "volume" ? [] : list.map(([at]) => at)))];
/** Whether the line of a sound's loudness is there to be pulled. */
const lined = (clip, on) => on || Boolean(clip.keys?.volume?.length) || (clip.volume ?? 1) !== 1;

export class Lanes {
  /**
   * `state()` gives {project, selected, join, time, loop, snap, magnet, linked, axis, mode, playing, marks}: `join` is the clip whose transition is
   * selected, `mode` is "cut" while a click cuts; `marks(but)` the beats and sections of its songs. `act` has change(project, done), select(ids),
   * seek(time), peek(time or null), cut(id, time), join(id), copy(ids, by, track), loop(range), head(track, element), corner(element), menu(event, clip, track, key), flag(event, mark) and drop(event, time, track). `label(clip)` names a
   * clip, `shape(source)` gives its sound and `strip(clip)` its pictures.
   */
  constructor(root, {state, act, label, shape, strip}) {
    Object.assign(this, {root, state, act, label, shape, strip, zoom: 20, nodes: new Map(), joins: new Map(), rows: new Map()});
    root.innerHTML = '<div class="lanes-inner"><div class="lanes-ruler"><span></span><canvas></canvas></div><div class="lanes-rows"></div><i class="lanes-line" hidden></i><i class="lanes-peek" hidden></i><i class="lanes-head"></i><i class="lanes-box" hidden></i><i class="lanes-slot" hidden></i></div>';
    [this.inner, this.ruler, this.list, this.line, this.head, this.box, this.slot, this.glass] = ["-inner", "-ruler canvas", "-rows", "-line", "-head", "-box", "-slot", "-peek"].map((name) => root.querySelector(`.lanes${name}`));
    act.corner?.(root.querySelector(".lanes-ruler span"));
    this.list.oncontextmenu = (event) => {
      const clip = event.target.closest(".piece")?.dataset.clip, track = event.target.closest(".tl")?.dataset.track;
      if (!track || event.target.closest("input")) return;
      event.preventDefault();
      const join = event.target.closest(".tl-join")?.dataset.join;
      if (join) { act.join(join, event); return; }
      act.menu(event, clip, track, clip && this.under(event, clipOf(this.state().project, clip))?.at);
    };
    this.list.ondblclick = (event) => this.twice(event);
    this.list.addEventListener("pointermove", (event) => {
      const node = event.target.closest(".piece"), clip = node && !event.buttons && clipOf(this.state().project, node.dataset.clip);
      if (clip) node.style.cursor = {key: "ew-resize", dot: "move", line: "ns-resize"}[!event.target.dataset.side && !event.target.dataset.fade && this.under(event, clip)?.what] || "";
    });
    // With the preview axis on, the picture is that under the pointer.
    this.inner.addEventListener("pointermove", (event) => {
      const {axis, mode, playing} = this.state(), {left} = root.getBoundingClientRect();
      if (event.pointerType === "touch" || event.buttons || playing || !axis && mode !== "cut" || event.clientX < left + this.side) { this.look(null); return; }
      this.look(mode === "cut" ? this.caught([0], this.timeAt(event.clientX), new Set(), false) : this.timeAt(event.clientX), axis);
    });
    this.inner.addEventListener("pointerleave", () => this.look(null)); this.inner.addEventListener("pointerdown", () => this.look(null), true);
    this.ruler.oncontextmenu = (event) => { const mark = this.flagAt(event); if (mark) { event.preventDefault(); act.flag(event, mark); } };
    root.addEventListener("scroll", () => this.draw(), {passive: true});
    root.addEventListener("wheel", (event) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey) { event.preventDefault(); root.scrollLeft += event.deltaY || event.deltaX; return; }
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.zoomTo(this.zoom * Math.exp(-event.deltaY * 0.008), event.clientX);
    }, {passive: false});
    this.ruler.onpointerdown = (event) => this.scrub(event);
    this.list.onpointerdown = (event) => this.press(event);
    this.list.onkeydown = (event) => this.key(event);
    root.ondragover = (event) => {
      if (!event.dataTransfer.types.includes("Files") && !event.dataTransfer.types.includes("application/x-ace-source")) return;
      event.preventDefault(); event.dataTransfer.dropEffect = "copy";
      // A transition is held over the cut it would go to.
      if (event.dataTransfer.types.includes("application/x-ace-join")) { const cut = this.cutAt(event); this.aim(cut && cut.time); return; }
      // A filter goes on the picture under it, which says so.
      const piece = event.dataTransfer.types.includes("application/x-ace-filter") && event.target.closest?.(".tl[data-kind=picture] .piece");
      this.take(piece);
      this.aim(piece ? null : this.caught([0], this.timeAt(event.clientX), new Set()));
    };
    root.ondragleave = (event) => { if (!root.contains(event.relatedTarget)) { this.aim(null); this.take(null); } };
    root.ondrop = (event) => { event.preventDefault(); this.aim(null); this.take(null); if (event.dataTransfer.types.includes("application/x-ace-join")) { this.act.drop(event, null, null, this.cutAt(event)); return; } this.act.drop(event, this.caught([0], this.timeAt(event.clientX), new Set()), this.trackAt(event.clientY)); };
    this.watch = new ResizeObserver(() => this.draw());
    this.watch.observe(root);
  }

  get side() { return this.root.clientWidth < 620 ? 84 : 176; }
  get width() { return Math.max(1, this.root.clientWidth - this.side); }
  x(time) { return time / RATE * this.zoom; }
  timeAt(clientX) { return Math.max(0, Math.round((clientX - this.root.getBoundingClientRect().left - this.side + this.root.scrollLeft) / this.zoom * RATE)); }
  trackAt(clientY) { for (const [id, {row}] of this.rows) { const {top, bottom} = row.getBoundingClientRect(); if (clientY >= top && clientY < bottom) return id; } return null; }

  /** The cut nearest to the pointer, on the track under it when that has any. */
  cutAt(event) { const {project} = this.state(), time = this.timeAt(event.clientX); return nearestCut(project, time, {track: this.trackAt(event.clientY)}) || nearestCut(project, time); }
  /** A thin line under the pointer, and the picture there; null takes it away. */
  look(time, shown = true) {
    if (time === null && this.glass.hidden) return;
    this.glass.hidden = time === null;
    if (time !== null) this.glass.style.transform = `translateX(${this.side + this.x(time)}px)`;
    if (shown || time === null) this.act.peek?.(time);
  }

  /** Where a track would go that is let go at a height: its place among the others of `kind`, but `but`, and the line there. */
  placeAt(clientY, kind, but) {
    const {project} = this.state(), others = project.tracks.filter(({id}) => id !== but), [first, last] = span(others, kind);
    let at = others.filter(({id}) => { const {top, bottom} = this.rows.get(id).row.getBoundingClientRect(); return (top + bottom) / 2 < clientY; }).length;
    at = Math.max(first, Math.min(last, at));
    return {at, y: this.edgeOf(others, at)};
  }
  edgeOf(tracks, at) { const rect = (id) => this.rows.get(id).row.getBoundingClientRect(), {top} = this.inner.getBoundingClientRect(); return (at < tracks.length ? rect(tracks[at].id).top - 2 : rect(tracks.at(-1).id).bottom + 1) - top; }
  /** The place of a new track for a clip that is held between two tracks, or over the first or under the last one. */
  gapAt(clientY, clip) {
    const {project} = this.state(), {tracks} = project, own = tracks.findIndex(({id}) => id === clip.track), {kind} = tracks[own], [first, last] = span(tracks, kind), {top} = this.inner.getBoundingClientRect(), y = clientY - top;
    for (let at = first; at <= last; at++) {
      const edge = this.edgeOf(tracks, at);
      if (!(Math.abs(y - edge) <= 6 || (at === 0 && y < edge) || (at === tracks.length && y > edge))) continue;
      // Beside its own track, where it lies alone, a new one would change nothing.
      return (at === own || at === own + 1) && onTrack(project, clip.track).length === 1 ? null : {at, y: edge};
    }
    return null;
  }
  showSlot(place) { this.slot.hidden = !place; if (place) this.slot.style.top = `${place.y}px`; }

  zoomTo(zoom, clientX = this.root.getBoundingClientRect().left + this.side + this.width / 2) {
    const time = this.timeAt(clientX), at = clientX - this.root.getBoundingClientRect().left - this.side;
    this.zoom = Math.max(LEAST, Math.min(MOST, zoom));
    this.draw();
    this.root.scrollLeft = this.x(time) - at;
    this.draw();
  }
  /** How near the timeline is, from 0 for all of it to 1 for single frames, as its slider shows it. */
  get near() { return Math.log(this.zoom / LEAST) / Math.log(MOST / LEAST); }
  zoomAt(near) { this.zoomTo(LEAST * (MOST / LEAST) ** near, this.root.getBoundingClientRect().left + this.side + Math.max(0, Math.min(this.width, this.x(this.state().time) - this.root.scrollLeft))); }
  fit() { const length = lengthOf(this.state().project) || 30 * RATE; this.zoom = Math.max(LEAST, Math.min(MOST, this.width * 0.94 / (length / RATE))); this.root.scrollLeft = 0; this.draw(); }

  /** Keep the playhead in sight while it moves. */
  follow(time) { const x = this.x(time) - this.root.scrollLeft; if (x > this.width - 40 || x < 0) this.root.scrollLeft = this.x(time) - 60; }
  mark(time) { this.head.style.transform = `translateX(${this.side + this.x(time)}px)`; }
  take(piece) { if (this.taking === piece) return; this.taking?.removeAttribute?.("data-taking"); this.taking = piece; piece?.setAttribute?.("data-taking", ""); }
  aim(time) { this.line.hidden = time === null; if (time !== null) this.line.style.transform = `translateX(${this.side + this.x(time)}px)`; }

  draw() { if (this.closed) return; this.wanted ||= requestAnimationFrame(() => { this.wanted = 0; if (this.root.isConnected) this.paint(); }); }

  paint() {
    const {project, selected, time, loop, join, mode} = this.state(), {side, width} = this, from = this.root.scrollLeft, to = from + width;
    this.root.style.setProperty("--side", `${side}px`);
    this.inner.style.width = `${side + Math.max(width, this.x(lengthOf(project)) + width * 0.5)}px`;
    this.paintRuler(from, width, loop);
    const seen = new Set(), shown = new Set(), joins = new Set();
    this.root.toggleAttribute("data-cutting", mode === "cut");
    let place = null;
    for (const track of project.tracks) {
      seen.add(track.id);
      let entry = this.rows.get(track.id);
      if (!entry) {
        const row = Object.assign(document.createElement("div"), {className: "tl"}), head = Object.assign(document.createElement("div"), {className: "tl-head"}), body = Object.assign(document.createElement("div"), {className: "tl-body"}), canvas = document.createElement("canvas");
        row.dataset.track = track.id; row.dataset.kind = track.kind;
        body.append(canvas); row.append(head, body);
        this.rows.set(track.id, entry = {row, head, body, canvas});
      }
      if (place ? place.nextSibling !== entry.row : this.list.firstChild !== entry.row) this.list.insertBefore(entry.row, place ? place.nextSibling : this.list.firstChild);
      place = entry.row; entry.row.style.height = `${HEIGHTS[track.kind]}px`;
      entry.row.toggleAttribute("data-off", Boolean(track.hidden)); entry.row.toggleAttribute("data-locked", Boolean(track.locked));
      if (entry.track !== track || entry.of !== project.tracks) { entry.track = track; entry.of = project.tracks; this.act.head(track, entry.head); }
      const clips = onTrack(project, track.id).filter((clip) => this.x(endOf(clip)) >= from - 20 && this.x(clip.start) <= to + 20);
      this.paintLane(entry, track, clips, from, width, selected);
      for (const clip of clips) { shown.add(clip.id); this.place(entry.body, clip, selected.has(clip.id), from, to); if (clip.join) { joins.add(clip.id); this.placeJoin(entry.body, clip, join === clip.id); } }
    }
    for (const [id, {row}] of this.rows) if (!seen.has(id)) { row.remove(); this.rows.delete(id); }
    for (const [id, node] of this.nodes) if (!shown.has(id) && id !== this.dragging) { node.remove(); this.nodes.delete(id); }
    for (const [id, node] of this.joins) if (!joins.has(id)) { node.remove(); this.joins.delete(id); }
    this.mark(time);
  }

  /** The sign of a transition on its cut. It is as wide as the transition is long. */
  placeJoin(body, clip, on) {
    let node = this.joins.get(clip.id);
    if (!node) {
      node = Object.assign(document.createElement("div"), {className: "tl-join", tabIndex: 0, innerHTML: `<i data-side="start"></i>${JOIN}<i data-side="end"></i>`});
      node.dataset.join = clip.id; node.setAttribute("role", "button");
      this.joins.set(clip.id, node);
    }
    if (node.parentNode !== body) body.append(node);
    const name = this.label({source: {kind: "join", id: clip.join.id}}), width = Math.max(18, this.x(clip.join.length));
    node.style.left = `${this.x(clip.start) - width / 2}px`; node.style.width = `${width}px`;
    node.title = `${name} · ${(clip.join.length / RATE).toFixed(1)} s`; node.setAttribute("aria-label", node.title); node.setAttribute("aria-pressed", on);
  }

  place(body, clip, on, from, to) {
    let node = this.nodes.get(clip.id);
    if (!node) {
      node = Object.assign(document.createElement("div"), {className: "piece", tabIndex: 0, innerHTML: '<span></span><b data-fade="in"></b><b data-fade="out"></b><i data-side="start"></i><i data-side="end"></i>'});
      node.dataset.clip = clip.id; node.setAttribute("role", "button");
      this.nodes.set(clip.id, node);
    }
    if (node.parentNode !== body) body.append(node);
    const left = this.x(clip.start), width = Math.max(3, this.x(clip.length)), key = `${left} ${width} ${on} ${clip.fadeIn} ${clip.fadeOut}`;
    if (node.key !== key || node.clip !== clip) {
      node.key = key; node.clip = clip;
      const name = this.label(clip);
      node.style.cssText = `left:${left}px;width:${width}px;--hue:${hueOf(clip)}`;
      node.dataset.kind = clip.source.kind; node.toggleAttribute("data-off", Boolean(clip.off));
      node.setAttribute("aria-pressed", on);
      node.setAttribute("aria-label", `${name}, ${clock(clip.start)} – ${clock(endOf(clip))}`);
      node.classList.toggle("small", width < 26);
      node.firstChild.textContent = clip.curve || (clip.speed && Math.abs(clip.speed - 1) > 0.02) ? `${clip.speed.toFixed(clip.speed < 1 ? 2 : 1)}x  ${name}` : name;
      const [, rise, fall] = node.children, most = Math.max(0, width - 12);
      rise.style.left = `${Math.min(most, this.x(clip.fadeIn || 0))}px`;
      fall.style.right = `${Math.min(most, this.x(clip.fadeOut || 0))}px`;
    }
    this.act.mark?.(node, clip);
    // The name of a long clip stays in sight.
    node.firstChild.style.left = `${Math.max(0, Math.min(from - left, width - 60))}px`;
  }

  canvasOf(canvas, width, height) {
    const dense = devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dense) || canvas.height !== Math.round(height * dense)) { canvas.width = Math.round(width * dense); canvas.height = Math.round(height * dense); canvas.style.width = `${width}px`; canvas.style.height = `${height}px`; }
    const draw = canvas.getContext("2d");
    draw.setTransform(dense, 0, 0, dense, 0, 0);
    draw.clearRect(0, 0, width, height);
    return draw;
  }

  paintLane({canvas}, track, clips, from, width, selected) {
    const height = HEIGHTS[track.kind] - 6, draw = this.canvasOf(canvas, width, height);
    canvas.style.left = `${this.side}px`;
    for (const clip of clips) {
      const left = this.x(clip.start) - from, right = this.x(endOf(clip)) - from, a = Math.max(0, left), b = Math.min(width, right);
      draw.save();
      draw.beginPath(); draw.roundRect(left, 0, Math.max(3, right - left), height, Math.min(8, (right - left) / 3)); draw.clip();
      const hue = hueOf(clip), sound = track.kind === "sound";
      if (clip.off) draw.globalAlpha = 0.3;
      draw.fillStyle = `color-mix(in srgb, ${hue} 24%, #101114)`;
      draw.fillRect(a, 0, b - a, height);
      if (clip.source.kind === "pending") { /* nothing to show yet; the page moves a light over it */ }
      else if (sound) this.paintSound(draw, clip, left, a, b, height, hue);
      else if (track.kind === "picture") {
        this.strip(clip, draw, {left, right, from: a, to: b, height, zoom: this.zoom, again: () => this.draw()});
        // A video with its own sound has that along its lower edge.
        if (clip.own) { draw.save(); draw.fillStyle = "rgba(12,13,16,.72)"; draw.fillRect(a, height - 16, b - a, 16); draw.translate(0, height - 16); this.paintSound(draw, {...clip, source: soundOf(clip.source)}, left, a, b, 16, HUES.audio, 8); draw.restore(); }
      }
      if (clip.beats) {
        draw.fillStyle = "#ffc53d";
        let last = -9;
        for (const time of beatsIn(clip)) { const x = this.x(time) - from; if (x < a - 4 || x > b + 4 || x - last < 3) continue; last = x; draw.beginPath(); draw.arc(x, height - 5, 2.6, 0, 7); draw.fill(); }
      }
      if (sound && lined(clip, selected.has(clip.id))) this.paintLevel(draw, clip, left, a, b);
      if (clip.keys) {
        draw.fillStyle = "#fff";
        for (const time of keyTimes(clip, sound)) {
          const x = left + this.x(time), y = height - 7;
          if (time < 0 || time > clip.length || x < a - 5 || x > b + 5) continue;
          draw.beginPath(); draw.moveTo(x, y - 4); draw.lineTo(x + 4, y); draw.lineTo(x, y + 4); draw.lineTo(x - 4, y); draw.fill();
        }
      }
      if (!sound && (clip.fadeIn || clip.fadeOut)) {
        // The movements in and out, as bars along the lower edge.
        draw.fillStyle = "rgba(255,255,255,.85)";
        if (clip.fadeIn) draw.fillRect(left, height - 3, this.x(clip.fadeIn), 3);
        if (clip.fadeOut) draw.fillRect(right - this.x(clip.fadeOut), height - 3, this.x(clip.fadeOut), 3);
      }
      if (sound && (clip.fadeIn || clip.fadeOut)) {
        draw.fillStyle = "rgba(0,0,0,.5)";
        const rise = this.x(clip.fadeIn || 0), fall = this.x(clip.fadeOut || 0);
        draw.beginPath(); draw.moveTo(left, 0); draw.lineTo(left + rise, 0); draw.quadraticCurveTo(left + rise * 0.35, height * 0.2, left, height); draw.fill();
        draw.beginPath(); draw.moveTo(right, 0); draw.lineTo(right - fall, 0); draw.quadraticCurveTo(right - fall * 0.35, height * 0.2, right, height); draw.fill();
      }
      draw.restore();
    }
  }

  /** How loud a sound is, as a line over it, with a point for each key. */
  paintLevel(draw, clip, left, a, b) {
    const keys = clip.keys?.volume || [], y = (x) => lineAt(valueAt(clip, "volume", (x - left) / this.zoom * RATE, 1));
    draw.strokeStyle = "#fff"; draw.lineWidth = 1.25; draw.beginPath(); draw.moveTo(a, y(a));
    if (keys.length) for (let x = a; x < b; x += 2) draw.lineTo(x, y(x));
    draw.lineTo(b, y(b)); draw.stroke();
    draw.fillStyle = "#fff";
    for (const [time, value] of keys) { const x = left + this.x(time); if (x > a - 5 && x < b + 5) { draw.beginPath(); draw.arc(x, lineAt(value), 3.5, 0, 7); draw.fill(); } }
  }

  paintSound(draw, clip, left, a, b, height, hue, middle = height / 2 + 5) {
    const {data} = this.shape(clip.source, () => this.draw()), size = height - middle - 2, level = Math.min(2, (clip.volume ?? 1) * (clip.even || 1));
    draw.fillStyle = hue;
    draw.beginPath();
    for (let x = Math.floor(a); x < b; x++) {
      const first = Math.floor((clip.from + sourceAt(clip, (x - left) / this.zoom * RATE)) / 480), last = Math.max(first + 1, Math.ceil((clip.from + sourceAt(clip, (x + 1 - left) / this.zoom * RATE)) / 480));
      // Zoomed far out, a few places of each pixel are enough to see the shape.
      const hop = Math.max(1, Math.floor((last - first) / 12));
      let low = 0, high = 0;
      for (let i = Math.max(0, first); i < last; i += hop) { const l = data[2 * i] || 0, h = data[2 * i + 1] || 0; if (l < low) low = l; if (h > high) high = h; }
      const top = Math.min(1, high / 127 * level) * size, under = Math.min(1, -low / 127 * level) * size;
      draw.rect(x, middle - top, 1, top + under + 0.6);
    }
    draw.fill();
  }

  paintRuler(from, width, loop) {
    const draw = this.canvasOf(this.ruler, width, 26), step = STEPS.find((one) => one * this.zoom >= 64) || 1200, fine = step / (step % 3 === 0 && step >= 15 ? 3 : 5);
    this.ruler.style.left = `${this.side}px`;
    if (loop) { draw.fillStyle = "rgba(255,143,63,.28)"; draw.fillRect(this.x(loop.from) - from, 16, this.x(loop.to - loop.from), 10); }
    draw.fillStyle = "#8e8e8e"; draw.font = '10.5px "Avenir Next","Segoe UI",sans-serif'; draw.textBaseline = "middle";
    for (let n = Math.max(0, Math.floor(from / this.zoom / fine)); n * fine * this.zoom <= from + width; n++) {
      const x = Math.round(n * fine * this.zoom - from) + 0.5, whole = Math.abs(n * fine / step - Math.round(n * fine / step)) < 1e-6;
      draw.globalAlpha = whole ? 0.9 : 0.35;
      draw.fillRect(x, whole ? 17 : 21, 1, whole ? 9 : 5);
      if (whole) draw.fillText(clock(n * fine * RATE, step < 1 ? 1 : 0), x + 4, 10);
    }
    // The beats of the songs, where there is room between them.
    const {project, marks} = this.state(), {beats = [], sections = []} = marks?.(new Set()) || {}, apart = beats.length > 1 ? this.x((beats.at(-1) - beats[0]) / (beats.length - 1)) : 0;
    draw.fillStyle = "#7c9cff"; draw.globalAlpha = 0.7;
    if (apart > 7) for (const time of beats) { const x = this.x(time) - from; if (x >= 0 && x <= width) draw.fillRect(x, 23, 1, 3); }
    draw.globalAlpha = 1;
    for (const time of sections) { const x = this.x(time) - from; if (x >= 0 && x <= width) draw.fillRect(x - 0.5, 19, 2, 7); }
    for (const {time, name} of marksOf(project)) {
      const x = this.x(time) - from;
      if (x < -200 || x > width) continue;
      draw.fillStyle = "#ff8f3f"; draw.beginPath(); draw.moveTo(x - 5, 1); draw.lineTo(x + 5, 1); draw.lineTo(x + 5, 8); draw.lineTo(x, 14); draw.lineTo(x - 5, 8); draw.fill(); draw.fillRect(x - 0.5, 12, 1, 14);
      if (!name) continue;
      draw.font = '600 10.5px "Avenir Next","Segoe UI",sans-serif';
      const text = name.length > 28 ? `${name.slice(0, 27)}…` : name, wide = draw.measureText(text).width;
      draw.fillStyle = "#101010"; draw.fillRect(x + 7, 1, wide + 6, 14); draw.fillStyle = "#ffb27d"; draw.fillText(text, x + 10, 8.5);
    }
  }

  /** The mark of the ruler under the pointer. */
  flagAt(event) {
    const {top} = this.ruler.getBoundingClientRect(), at = this.timeAt(event.clientX), near = 7 / this.zoom * RATE;
    return event.clientY - top > 16 ? null : marksOf(this.state().project).filter(({time}) => Math.abs(time - at) <= near).sort((a, b) => Math.abs(a.time - at) - Math.abs(b.time - at))[0] || null;
  }

  /** What of a clip is under the pointer: a key along its edge, a point of its loudness, or the line of it. */
  under(event, clip) {
    if (!clip) return null;
    const {project, selected} = this.state(), {kind} = trackOf(project, clip.track), sound = kind === "sound", {top} = this.rows.get(clip.track).body.getBoundingClientRect(), y = event.clientY - top - 3, at = this.timeAt(event.clientX) - clip.start, near = NEAR / this.zoom * RATE;
    const closest = (times) => times.filter((time) => Math.abs(time - at) <= near).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0];
    if (sound && lined(clip, selected.has(clip.id))) {
      const dot = closest((clip.keys?.volume || []).filter(([, value]) => Math.abs(lineAt(value) - y) <= NEAR + 2).map(([time]) => time));
      if (dot !== undefined) return {what: "dot", at: dot};
      if (Math.abs(lineAt(valueAt(clip, "volume", at, 1)) - y) <= 4 && clip.source.kind !== "pending") return {what: "line", y};
    }
    const key = Math.abs(y - (HEIGHTS[kind] - 13)) <= NEAR ? closest(keyTimes(clip, sound)) : undefined;
    return key === undefined ? null : {what: "key", at: key};
  }

  /** Two clicks put a point on the line of a sound's loudness, or take one away. */
  twice(event) {
    const node = event.target.closest(".piece"), {project} = this.state(), clip = node && clipOf(project, node.dataset.clip);
    if (clip && isCompound(clip.source)) { this.act.enter(clip.id); return; }
    if (clip?.source.kind === "text") { this.act.write(clip.id); return; }
    if (!clip || trackOf(project, clip.track).kind !== "sound" || trackOf(project, clip.track).locked) return;
    const found = this.under(event, clip), at = this.timeAt(event.clientX) - clip.start;
    if (found?.what === "dot") this.act.change(setKeys(project, clip.id, (list) => list.filter(([time]) => time !== found.at), ["volume"]), true);
    if (found?.what === "line") this.act.change(setKeys(project, clip.id, (list) => [...list, [at, valueAt(clip, "volume", at, 1)]], ["volume"]), true);
  }

  // ---- hands ----

  /** The nearest edge, else a section or beat of the song where there is room between them, else the time itself. */
  caught(points, by, but, aim = true) {
    const {project, snap, time, marks} = this.state();
    if (!snap || this.free) return by;
    const reach = REACH / this.zoom * RATE;
    let found = catchOn(points, by, edges(project, but, [time]), reach);
    if (found.at === null && marks) {
      const {beats, sections} = marks(but), apart = beats.length > 1 ? (beats.at(-1) - beats[0]) / (beats.length - 1) : 0;
      found = catchOn(points, by, sections, reach);
      // Between two beats there is always a place that holds neither.
      if (found.at === null && apart > 1.5 * reach) found = catchOn(points, by, beats, Math.min(reach, apart / 4));
    }
    if (aim) this.aim(found.at);
    return found.by;
  }

  /** `along` is whether the timeline moves with a hand that is held at its side. */
  drag(event, moved, done = () => {}, along = true) {
    const {pointerId} = event, startX = event.clientX, startY = event.clientY, scrolled = this.root.scrollLeft;
    let far = false, last = event, timer;
    const run = () => { this.free = last.ctrlKey || last.metaKey; if (far) moved((last.clientX - startX + this.root.scrollLeft - scrolled) / this.zoom * RATE, last); };
    const on = (next) => { if (next.pointerId !== pointerId) return; last = next; far ||= Math.hypot(next.clientX - startX, next.clientY - startY) > 3; run(); };
    const off = (next) => {
      if (next.pointerId !== pointerId) return;
      clearInterval(timer);
      for (const [name, call] of [["pointermove", on], ["pointerup", off], ["pointercancel", off]]) removeEventListener(name, call);
      this.aim(null); this.free = false;
      done(far && next.type === "pointerup", next);
    };
    // Held at the side, the timeline moves along.
    timer = setInterval(() => {
      if (!far) return;
      const {left, right, top, bottom} = this.root.getBoundingClientRect(), out = !along ? 0 : last.clientX > right - 24 ? last.clientX - right + 24 : last.clientX < left + this.side + 16 ? last.clientX - left - this.side - 16 : 0;
      const up = last.clientY > bottom - 14 ? 8 : last.clientY < top + 34 && this.root.scrollTop ? -8 : 0;
      if (up && this.sorting) { this.root.scrollTop += up; run(); }
      if (out) { this.root.scrollLeft += Math.max(-30, Math.min(30, out)); run(); }
    }, 30);
    for (const [name, call] of [["pointermove", on], ["pointerup", off], ["pointercancel", off]]) addEventListener(name, call);
  }

  scrub(event) {
    if (event.button) return;
    const start = this.timeAt(event.clientX), flag = this.flagAt(event);
    if (flag) {
      const {project} = this.state();
      let next = null;
      this.drag(event, (by) => { const time = Math.max(0, flag.time + this.caught([flag.time], by, new Set())); next = setMarks(project, marksOf(project).map((mark) => mark.id === flag.id ? {...mark, time: Math.round(time)} : mark)); this.act.change(next, false); }, (kept) => { this.act.change(kept && next ? next : project, Boolean(kept && next)); if (!kept) this.act.seek(flag.time); });
      return;
    }
    if (event.shiftKey) { this.drag(event, (by) => { const end = Math.max(0, start + by); this.act.loop({from: Math.round(Math.min(start, end)), to: Math.round(Math.max(start, end))}, false); }, (moved) => this.act.loop(moved ? this.state().loop : null, true)); return; }
    this.act.seek(start);
    this.drag(event, (_, last) => this.act.seek(this.timeAt(last.clientX)));
  }

  press(event) {
    if (event.button) return;
    const node = event.target.closest(".piece"), {project, selected, magnet = false, linked = true, mode} = this.state();
    const sign = event.target.closest(".tl-join");
    if (sign) { this.pressJoin(event, sign.dataset.join, event.target.dataset.side); return; }
    if (event.target.closest(".tl-head")) { if (event.target.closest(".tl-name,.tl-grip")) this.lift(event); return; }
    if (!node) { this.sweep(event); return; }
    const id = node.dataset.clip, clip = clipOf(project, id);
    if (!clip) return;
    if (mode === "cut") { event.preventDefault(); this.act.cut(id, Math.round(this.caught([0], this.timeAt(event.clientX), new Set(), false))); return; }
    node.focus({preventScroll: true});
    if (event.shiftKey || event.metaKey || event.ctrlKey) { const next = new Set(selected); if (!next.delete(id)) next.add(id); this.act.select(next); return; }
    if (!selected.has(id)) this.act.select(new Set([id]));
    if (trackOf(project, clip.track).locked) return;
    event.preventDefault();
    this.dragging = id;
    const {side} = event.target.dataset, {fade} = event.target.dataset;
    let next = null, gap = null, twin = null;
    const main = mainOf(project)?.id, close = (made, order) => magnet ? pack(project, made, {linked, order}) : made;
    const show = (made) => { next = made; this.act.change(made, false); };
    const end = (kept) => {
      this.dragging = null; this.sorting = false; this.showSlot(null);
      if (kept && gap) next = gap();
      if (kept && twin) { this.act.change(project, false); twin(); return; }
      this.act.change(kept && next ? next : project, Boolean(kept && next));
    };
    const held = !side && !fade && this.under(event, clip), only = new Set([id]);
    if (held?.what === "key") {
      this.drag(event, (by) => { const to = this.caught([clip.start + held.at], by, new Set()); show(moveKeys(project, id, held.at, held.at + to, Object.keys(clip.keys).filter((name) => name !== "volume" || trackOf(project, clip.track).kind !== "sound"))); }, (kept) => { end(kept); if (!kept) this.act.seek(clip.start + held.at); });
    } else if (held?.what === "dot") {
      const {top} = this.rows.get(clip.track).body.getBoundingClientRect();
      this.drag(event, (by, last) => show(setKeys(moveKeys(project, id, held.at, held.at + by, ["volume"]), id, (list) => list.map((key) => key[0] === Math.max(0, Math.min(clip.length, Math.round(held.at + by))) ? [key[0], levelAt(last.clientY - top - 3), ...key.slice(2)] : key), ["volume"])), end, false);
    } else if (held?.what === "line") {
      const {top} = this.rows.get(clip.track).body.getBoundingClientRect(), keys = clip.keys?.volume;
      this.drag(event, (_, last) => {
        const y = last.clientY - top - 3;
        if (!keys) { const value = levelAt(y); show(setClips(project, only, {volume: Math.abs(value - 1) < 0.04 ? 1 : value})); }
        else show(setKeys(project, id, (list) => list.map(([time, value, ...more]) => [time, levelAt(lineAt(value) + y - held.y), ...more]), ["volume"]));
      }, end, false);
    } else if (side) {
      const pair = together(project, new Set([id])), edge = side === "start" ? clip.start : endOf(clip);
      this.drag(event, (by) => { const to = edge + this.caught([edge], by, pair); const loose = magnet && clip.track === main; show(close([...pair].reduce((made, one) => trim(made, one, side, to, {loose}), project))); }, end);
    } else if (fade) {
      const name = fade === "in" ? "fadeIn" : "fadeOut", was = clip[name] || 0;
      this.drag(event, (by) => { const length = Math.max(0, Math.min(clip.length, Math.round(was + (fade === "in" ? by : -by)))); show(setClips(project, new Set([id]), {[name]: length < RATE / 50 ? 0 : length})); }, end);
    } else {
      const moving = together(project, selected.has(id) ? selected : new Set([id])), points = project.clips.filter((one) => moving.has(one.id)).flatMap((one) => [one.start, endOf(one)]);
      // A drag up or down changes the track; the clip then lies where the hand is.
      // Between two tracks a line shows where it gets a new one, which is made when it is let go.
      this.sorting = true;
      this.drag(event, (by, last) => {
        const step = this.caught(points, by, moving), between = this.gapAt(last.clientY, clip), to = between ? null : this.trackAt(last.clientY);
        // With Alt it is a copy that is put there.
        twin = last.altKey ? () => this.act.copy(moving, step, to) : null;
        this.showSlot(between);
        gap = between && (() => close(move(project, moving, step, {lead: id, at: between.at})));
        const pictures = new Set(project.clips.filter((one) => moving.has(one.id) && trackOf(project, one.track).kind === "picture").map((one) => one.id)), onMain = magnet && !between && trackOf(project, clip.track).kind === "picture" && (to || clip.track) === main;
        // On the main track the others make room for it, and it lies at a cut.
        if (onMain && [...pictures].every((one) => one === id || clipOf(project, one).track === main)) { show(insert(project, pictures, this.timeAt(last.clientX), {linked})); return; }
        show(close(move(project, moving, step, {lead: id, ...to && to !== clip.track && {to}})));
      }, end);
    }
  }

  /** A transition is chosen with a click, and longer or shorter with a drag at its sides. */
  pressJoin(event, id, side) {
    const {project} = this.state(), clip = clipOf(project, id);
    event.preventDefault();
    this.act.join(id);
    if (!side || trackOf(project, clip.track).locked) return;
    const before = onTrack(project, clip.track).findLast((one) => endOf(one) === clip.start), room = joinRoom(before, clip);
    let next = null;
    this.drag(event, (by) => { next = setJoin(project, new Set([id]), {length: Math.max(SHORTEST * 2, Math.min(room, Math.round(clip.join.length + 2 * (side === "start" ? -by : by))))}); this.act.change(next, false); }, (kept) => this.act.change(kept && next ? next : project, Boolean(kept && next)), false);
  }

  /** Carry a track by its name to another place among the others. */
  lift(event) {
    const row = event.target.closest(".tl"), {project} = this.state(), id = row.dataset.track, {kind} = trackOf(project, id);
    let place = null;
    this.sorting = true;
    this.drag(event, (_, last) => { row.toggleAttribute("data-lifted", true); place = this.placeAt(last.clientY, kind, id); this.showSlot(place); }, (moved) => {
      row.removeAttribute("data-lifted"); this.sorting = false; this.showSlot(null);
      if (moved && place) this.act.change(moveTrack(project, id, place.at), true);
    }, false);
  }

  /** On empty ground: a click moves the playhead, a drag selects what it covers. */
  sweep(event) {
    const start = this.timeAt(event.clientX), {top} = this.inner.getBoundingClientRect(), y = event.clientY - top, before = event.shiftKey ? this.state().selected : new Set();
    this.drag(event, (_, last) => {
      const now = this.timeAt(last.clientX), low = last.clientY - this.inner.getBoundingClientRect().top;
      Object.assign(this.box.style, {left: `${this.side + this.x(Math.min(start, now))}px`, width: `${this.x(Math.abs(now - start))}px`, top: `${Math.min(y, low)}px`, height: `${Math.abs(low - y)}px`});
      this.box.hidden = false;
      const found = new Set(before), {project} = this.state(), edge = this.inner.getBoundingClientRect().top;
      for (const [id, {row}] of this.rows) { const {top: a, bottom: b} = row.getBoundingClientRect(); if (a - edge < Math.max(y, low) && b - edge > Math.min(y, low)) for (const clip of onTrack(project, id)) if (clip.start < Math.max(start, now) && endOf(clip) > Math.min(start, now)) found.add(clip.id); }
      this.act.select(found);
    }, (moved) => { this.box.hidden = true; if (!moved) { this.act.select(before); this.act.seek(start); } });
  }

  /** Arrow keys on a clip: move it by a frame, with Shift by a second; with Alt change its end. */
  key(event) {
    const sign = event.target.closest?.(".tl-join");
    if (sign && ["Enter", " "].includes(event.key)) { event.preventDefault(); event.stopPropagation(); this.act.join(sign.dataset.join); return; }
    const id = event.target.closest?.(".piece")?.dataset.clip, {project} = this.state(), head = event.target.closest?.(".tl-name");
    if (head && event.altKey && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      const track = head.closest(".tl").dataset.track;
      event.preventDefault(); event.stopPropagation();
      this.act.change(moveTrack(project, track, project.tracks.findIndex((one) => one.id === track) + (event.key === "ArrowUp" ? -1 : 1)), true);
      requestAnimationFrame(() => this.rows.get(track)?.head.querySelector(".tl-name")?.focus());
      return;
    }
    if (!id || !["ArrowLeft", "ArrowRight", "Enter", " "].includes(event.key)) return;
    if (event.key === "Enter") { event.preventDefault(); this.act.select(new Set([id])); return; }
    if (event.key === " " || !event.altKey) return;
    event.preventDefault(); event.stopPropagation();
    const by = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? RATE : Math.round(RATE / project.fps)), ids = together(project, new Set([id]));
    this.act.change(move(project, ids, by, {lead: id}), true);
  }

  /** What arrives later, a picture or a scroll, draws nothing any more. */
  close() { this.closed = true; this.watch.disconnect(); cancelAnimationFrame(this.wanted); }
}
