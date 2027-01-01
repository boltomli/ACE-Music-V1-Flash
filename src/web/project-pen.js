// The pen: a mask of any shape, drawn on the picture point by point. A click sets a point, a click
// with a pull a round one, and a click on the first point closes the shape.
import {clipOf, maskAt, setAt, setKeys, trackOf} from "/project-edit.js";
import {bent} from "/project-effects.js";
import {t} from "/i18n.js";

const NS = "http://www.w3.org/2000/svg", MOST = 40;
const make = (name, set = {}) => { const node = document.createElementNS(NS, name); for (const [key, value] of Object.entries(set)) node.setAttribute(key, value); return node; };
const round = (value) => Math.round(value * 1e4) / 1e4;
/** A point without its arms, or with them when they are longer than nothing. */
const point = (x, y, ix = 0, iy = 0, ox = 0, oy = 0) => (ix || iy || ox || oy ? [x, y, ix, iy, ox, oy] : [x, y]).map(round);

/** Put a point on the line from the point `i` to the next at the part `at` of it; the line stays as it is. */
export function insertPoint(points, i, at) {
  const a = points[i], b = points[(i + 1) % points.length], mix = (p, q) => [p[0] + (q[0] - p[0]) * at, p[1] + (q[1] - p[1]) * at], [ax, ay, aix = 0, aiy = 0, aox = 0, aoy = 0] = a, [bx, by, bix = 0, biy = 0, box = 0, boy = 0] = b;
  if (!aox && !aoy && !bix && !biy) return points.toSpliced(i + 1, 0, point(...mix(a, b)));
  const p1 = [ax + aox, ay + aoy], p2 = [bx + bix, by + biy], q0 = mix(a, p1), q1 = mix(p1, p2), q2 = mix(p2, b), r0 = mix(q0, q1), r1 = mix(q1, q2), [x, y] = mix(r0, r1);
  const next = [...points];
  next[i] = point(ax, ay, aix, aiy, q0[0] - ax, q0[1] - ay);
  next[(i + 1) % points.length] = point(bx, by, q2[0] - bx, q2[1] - by, box, boy);
  return next.toSpliced(i + 1, 0, point(x, y, r0[0] - x, r0[1] - y, r1[0] - x, r1[1] - y));
}

export class Pen {
  constructor(editor) {
    this.editor = editor; this.active = null;
    this.root = make("svg", {class: "project-pen"}); this.root.hidden = true;
    this.root.append(this.wide = make("path", {class: "wide"}), this.line = make("path", {class: "line"}), this.rest = make("path", {class: "rest"}), this.arms = make("path", {class: "arms"}), this.dots = make("g"));
    this.root.addEventListener("pointerdown", (event) => this.press(event));
    this.root.addEventListener("pointermove", (event) => { this.here = event; if (!this.held) this.hint(); });
    this.root.addEventListener("pointerleave", () => { this.here = null; this.hint(); });
    this.root.addEventListener("dblclick", (event) => this.bend(event));
  }

  /** The clip and its mask, as it is at the playhead, while there is one drawn with the pen. */
  get clip() { const {editor} = this, [id] = editor.selected, clip = editor.project && editor.selected.size === 1 && clipOf(editor.project, id); return clip?.mask?.shape === "pen" ? {...clip, mask: maskAt(clip, editor.playback.time - clip.start)} : null; }
  hide() { this.root.style.display = "none"; }

  /** Lay the shape over the picture: `box` is the place of the clip in the frame. */
  show(box, still) {
    const {canvas, screen} = this.editor, {clip} = this;
    if (!clip) { this.hide(); return; }
    if (clip.id !== this.of) { this.of = clip.id; this.active = null; }
    this.box = box; this.still = still; this.scale = canvas.clientWidth / screen.width;
    Object.assign(this.root.style, {display: "", left: `${canvas.offsetLeft}px`, top: `${canvas.offsetTop}px`, width: `${canvas.clientWidth}px`, height: `${canvas.clientHeight}px`});
    const {mask} = clip, {points, closed} = mask;
    this.root.toggleAttribute("data-open", !closed && !still); this.root.toggleAttribute("data-still", still);
    const spots = points.map((one) => this.out(mask, one)), line = this.path(mask);
    this.line.setAttribute("d", line); this.wide.setAttribute("d", closed ? line : "");
    const nodes = [];
    let arms = "";
    points.forEach((one, i) => {
      const [x, y] = spots[i];
      if (this.active === i) for (const [n, part] of [["in", 2], ["out", 4]]) {
        if (!one[part] && !one[part + 1]) continue;
        const [ax, ay] = this.out(mask, [one[0] + one[part], one[1] + one[part + 1]]);
        arms += `M${x} ${y}L${ax} ${ay}`;
        nodes.push(this.dot("circle", {cx: ax, cy: ay, r: 4}, {arm: n, at: i}));
      }
      const dot = this.dot("rect", {x: x - 4.5, y: y - 4.5, width: 9, height: 9, rx: 2}, {at: i});
      dot.toggleAttribute("data-on", this.active === i); dot.toggleAttribute("data-first", !closed && !i && points.length > 2);
      nodes.push(dot);
    });
    this.arms.setAttribute("d", arms);
    this.dots.replaceChildren(...nodes);
    this.hint();
  }
  dot(name, set, data) { const node = make(name, set); Object.assign(node.dataset, data); return node; }

  /** From the shape's own measure to the page, and back. */
  out({x, y, w, h, angle}, [px, py]) {
    const {box, scale} = this, side = Math.min(box.width, box.height), a = angle * Math.PI / 180, turn = (u, v, by) => [u * Math.cos(by) - v * Math.sin(by), u * Math.sin(by) + v * Math.cos(by)];
    const [u, v] = turn(px * w * side, py * h * side, a), [mx, my] = turn(u + x * box.width, v + y * box.height, box.angle);
    return [(box.x + mx) * scale, (box.y + my) * scale];
  }
  back({x, y, w, h, angle}, {clientX, clientY}) {
    const {box, scale} = this, {left, top} = this.root.getBoundingClientRect(), side = Math.min(box.width, box.height), a = angle * Math.PI / 180, turn = (u, v, by) => [u * Math.cos(by) + v * Math.sin(by), v * Math.cos(by) - u * Math.sin(by)];
    const [mx, my] = turn((clientX - left) / scale - box.x, (clientY - top) / scale - box.y, box.angle), [u, v] = turn(mx - x * box.width, my - y * box.height, a);
    return [u / side / w, v / side / h].map(round);
  }
  path(mask) {
    const {points, closed} = mask;
    let text = "";
    points.forEach((one, i) => {
      if (!i) { text = `M${this.out(mask, one).join(" ")}`; return; }
      text += this.piece(mask, points[i - 1], one);
    });
    return closed ? `${text}${this.piece(mask, points.at(-1), points[0])}Z` : text;
  }
  piece(mask, a, b) { return `C${[[a[0] + (a[4] || 0), a[1] + (a[5] || 0)], [b[0] + (b[2] || 0), b[1] + (b[3] || 0)], b].map((one) => this.out(mask, one).join(" ")).join(" ")}`; }

  /** The line that the next click would make. */
  hint() {
    const mask = this.clip?.mask, last = mask?.points.at(-1);
    const shown = this.here && last && !mask.closed && !this.still && !this.held;
    this.rest.setAttribute("d", shown ? `M${this.out(mask, last).join(" ")}${this.piece(mask, last, this.back(mask, this.here))}` : "");
  }

  /** The project with the mask; `every` does to the points of its other keys what was done to these, so that the shape still goes from one to the next. */
  put(mask, every) {
    const {editor, clip: {id}} = this, {project} = editor, ids = new Set([id]);
    return setAt(every ? setKeys(project, id, (list) => list.map(([at, value, ...ease]) => [at, {...value, points: every(value.points)}, ...ease]), clipOf(project, id).keys?.mask ? ["mask"] : []) : project, ids, {mask}, editor.playback.time);
  }

  press(event) {
    const {editor, clip} = this;
    if (!clip || event.button || this.still || trackOf(editor.project, clip.track).locked) return;
    event.preventDefault(); event.stopPropagation(); editor.root.focus({preventScroll: true});
    const {mask} = clip, {points, closed} = mask, {at, arm} = event.target.dataset, i = Number(at), start = this.back(mask, event);
    if (at === undefined && !closed) {
      if (points.length >= MOST) { editor.say(t("project.mask.pen.most")); return; }
      this.active = points.length;
      this.drag(event, (now, moved) => ({...mask, points: [...points, moved ? point(...start, start[0] - now[0], start[1] - now[1], now[0] - start[0], now[1] - start[1]) : point(...start)]}), true);
      return;
    }
    if (at === undefined) {
      if (event.target !== this.wide || points.length >= MOST) return;
      const {segment, part} = this.nearest(mask, start), more = insertPoint(points, segment, part);
      this.active = segment + 1;
      this.drag(event, (now, moved) => ({...mask, points: moved ? more.with(segment + 1, [...now, ...more[segment + 1].slice(2)]) : more}), true, (all) => insertPoint(all, segment, part));
      return;
    }
    if (!closed && !i && !arm && points.length > 2) { this.active = null; editor.commit(this.put({...mask, closed: true}), t("project.mask")); return; }
    this.active = i;
    if (!arm) { editor.redraw(); this.drag(event, (now) => ({...mask, points: points.with(i, [...now, ...points[i].slice(2)])})); return; }
    // The arm on the other side turns along, unless Alt is held.
    this.drag(event, (now, moved, last) => {
      const [x, y, ix = 0, iy = 0, ox = 0, oy = 0] = points[i], u = now[0] - x, v = now[1] - y, other = arm === "in" ? [ox, oy] : [ix, iy], far = last.altKey ? null : Math.hypot(...other) / (Math.hypot(u, v) || 1), twin = far === null ? other : [-u * far, -v * far];
      return {...mask, points: points.with(i, arm === "in" ? point(x, y, u, v, ...twin) : point(x, y, ...twin, u, v))};
    });
  }

  /** Follow the pointer; `made` gives the mask for where it is. `always` keeps it without a movement too, `every` is for `put`. */
  drag(event, made, always = false, every = undefined) {
    const {editor} = this, before = editor.project, {pointerId, clientX, clientY} = event, {mask} = this.clip;
    let moved = false, next = always ? this.put(made(this.back(mask, event), false, event), every) : null;
    const show = () => { editor.project = next || before; editor.paint(); };
    this.held = true;
    if (next) show();
    const on = (last) => {
      if (last.pointerId !== pointerId) return;
      moved ||= Math.hypot(last.clientX - clientX, last.clientY - clientY) > 3;
      if (!moved) return;
      editor.project = before; next = this.put(made(this.back(mask, last), true, last), every); show();
    };
    const off = (last) => {
      if (last.pointerId !== pointerId) return;
      for (const [name, act] of [["pointermove", on], ["pointerup", off], ["pointercancel", off]]) removeEventListener(name, act);
      this.held = false; editor.project = before;
      if (next && last.type === "pointerup") editor.commit(next, t("project.mask")); else editor.redraw();
    };
    for (const [name, act] of [["pointermove", on], ["pointerup", off], ["pointercancel", off]]) addEventListener(name, act);
  }

  /** The place on the shape nearest to one: the point before it, and the part of the way to the next. */
  nearest({points}, [x, y]) {
    let best = {far: Infinity};
    points.forEach((one, segment) => { for (let k = 1; k < 60; k++) { const [px, py] = bent(one, points[(segment + 1) % points.length], k / 60), far = Math.hypot(px - x, py - y); if (far < best.far) best = {far, segment, part: k / 60}; } });
    return best;
  }

  /** A second click makes a corner round, or a round point a corner. */
  bend(event) {
    const {clip, editor} = this, {at, arm} = event.target.dataset;
    if (!clip || at === undefined || arm || this.still || !clip.mask.closed) return;
    event.stopPropagation();
    const {mask} = clip, {points} = mask, i = Number(at), [x, y, ...arms] = points[i], before = points.at(i - 1), after = points[(i + 1) % points.length], u = (after[0] - before[0]) / 5, v = (after[1] - before[1]) / 5;
    editor.commit(this.put({...mask, points: points.with(i, arms.some(Boolean) ? point(x, y) : point(x, y, -u, -v, u, v))}), t("project.mask"));
  }

  /** Take away the point that is chosen. Whether there was one. */
  remove() {
    const {clip, editor, active} = this;
    if (!clip || active === null || !clip.mask.points[active] || this.still) return false;
    const points = clip.mask.points.toSpliced(active, 1);
    this.active = null;
    editor.commit(this.put({...clip.mask, points, closed: clip.mask.closed && points.length > 2}, (all) => all.toSpliced(active, 1)), t("project.mask"));
    return true;
  }
}
