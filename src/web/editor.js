// Choose a part of a song on its waveform: drag to select, drag an edge to adjust it, click to
// place a point. Times are in seconds on the 80 ms steps the model edits in.
export const STEP = 0.08;
export const SHORTEST = 0.8;
const PEAKS = 100;   // per second, as the player keeps them
const REACH = 10;    // pixels around an edge that take hold of it

export function snap(seconds, limit = Infinity) {
  const steps = Math.floor(Math.max(0, Math.min(seconds, limit)) / STEP + 1e-6);
  return Math.round(steps * STEP * 100) / 100;
}

const sung = (line) => line && !/^(\[[^\]]*\]\s*)+$/.test(line);

/** The sung lines of the lyrics as [number from 1, words]. */
export function sungLines(lyrics) {
  return lyrics.trim().split("\n").map((line, index) => [index + 1, line.trim()]).filter(([, line]) => sung(line));
}

/** The number of the first line after the changed ones; one past the last line when nothing
 * follows them. 0 when no line changed or the first changed one begins a verse, as in
 * line_after_edit of lm/contract.py. */
export function lineAfterEdit(old, now) {
  const [before, after] = [old, now].map((text) => text.trim().split("\n").map((line) => line.trim()));
  if (before.join("\n") === after.join("\n")) return 0;
  let kept = 0;
  while (kept < Math.min(before.length, after.length) && before.at(-1 - kept) === after.at(-1 - kept)) kept++;
  const changed = after.length - kept;
  let first = 0;
  while (first < Math.min(changed, before.length) && before[first] === after[first]) first++;
  while (first < changed && !sung(after[first])) first++;
  if (first < changed && !sung(after[first - 1])) return 0;
  const next = sungLines(after.join("\n")).find(([number]) => number > after.length - kept);
  return next ? next[0] : after.length + 1;
}

/** The selection while the pointer is at ``at``: ``grab`` says what is held and where it began. */
export function dragged(grab, at, limit) {
  const within = (value) => Math.max(0, Math.min(value, limit));
  let {start, end} = grab;
  if (grab.kind === "new") [start, end] = [Math.min(grab.at, at), Math.max(grab.at, at)];
  else if (grab.kind === "start") start = Math.min(at, end - SHORTEST);
  else if (grab.kind === "end") end = Math.max(at, start + SHORTEST);
  else {
    const shift = Math.max(-start, Math.min(at - grab.at, limit - end));
    return {start: snap(start + shift), end: snap(end + shift)};
  }
  start = within(start); end = within(end);
  if (end - start < SHORTEST) end = within(start + SHORTEST);
  return {start: snap(Math.min(start, end - SHORTEST)), end: snap(end)};
}

export class RegionPicker {
  constructor(canvas, {onSelect, onPoint, onSeek}) {
    Object.assign(this, {canvas, onSelect, onPoint, onSeek});
    this.view = {peaks: [], duration: 0, position: 0, start: 0, end: 0, mode: "rewrite"};
    new ResizeObserver(() => this.draw()).observe(canvas);
    canvas.onpointerdown = (event) => this.press(event);
    canvas.onpointermove = (event) => this.move(event);
    canvas.onpointerup = (event) => this.release(event);
    canvas.onpointercancel = () => { this.grab = null; };
    canvas.onkeydown = (event) => this.key(event);
  }
  get region() { return ["rewrite", "cut"].includes(this.view.mode); }
  show(view) { Object.assign(this.view, view); this.draw(); }
  seconds(event) {
    const box = this.canvas.getBoundingClientRect();
    return Math.max(0, Math.min((event.clientX - box.left) / box.width, 1)) * this.view.duration;
  }
  /** What the pointer would take hold of here. */
  under(event) {
    const {start, end, duration} = this.view, at = this.seconds(event);
    const reach = REACH * duration / this.canvas.getBoundingClientRect().width;
    if (end > start) {
      const near = Math.abs(at - start) < Math.abs(at - end) ? "start" : "end";
      if (Math.abs(at - (near === "start" ? start : end)) <= reach) return near;
      if (at > start && at < end) return "move";
    }
    return "new";
  }
  press(event) {
    if (event.button || !this.view.duration) return;
    this.canvas.setPointerCapture(event.pointerId);
    const at = this.seconds(event);
    if (!this.region) { this.grab = {kind: "point"}; this.onPoint(snap(at, this.view.duration)); return; }
    this.grab = {kind: this.under(event), start: this.view.start, end: this.view.end, at, x: event.clientX, moved: false};
  }
  move(event) {
    if (!this.grab) {
      const kind = this.region ? this.under(event) : "point";
      this.canvas.style.cursor = {start: "ew-resize", end: "ew-resize", move: "grab", new: "crosshair", point: "pointer"}[kind];
      return;
    }
    if (this.grab.kind === "point") { this.onPoint(snap(this.seconds(event), this.view.duration)); return; }
    // A click that trembles is still a click.
    if (!this.grab.moved && Math.abs(event.clientX - this.grab.x) < 4) return;
    this.grab.moved = true;
    this.onSelect(dragged(this.grab, this.seconds(event), this.view.duration));
  }
  release(event) {
    const grab = this.grab;
    this.grab = null;
    if (grab && grab.kind !== "point" && !grab.moved) this.onSeek(this.seconds(event));
  }
  key(event) {
    const step = {ArrowLeft: -STEP, ArrowRight: STEP}[event.key];
    if (!step || !this.view.duration) return;
    event.preventDefault();
    const {start, end, duration} = this.view, by = step * (event.altKey ? 1 : 5);
    if (!this.region) { this.onPoint(snap(start + by + 1e-6, duration)); return; }
    if (!(end > start)) return this.onSelect(dragged({kind: "new", at: this.view.position}, this.view.position + 8, duration));
    const kind = event.shiftKey ? "end" : "move", at = kind === "end" ? end + by : by;
    this.onSelect(dragged({kind, start, end, at: 0}, at + 1e-6, duration));
  }
  draw() {
    const {canvas} = this, {peaks, duration, position, start, end, mode} = this.view;
    const ratio = devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * ratio), height = Math.round(canvas.clientHeight * ratio);
    if (!width || !height) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    if (!duration) return;
    const x = (seconds) => seconds / duration * width;
    // The part that will be new, or gone.
    const picked = this.region || mode === "passage" ? [start, end] : mode === "continue" ? [start, duration] : [start, start];
    const color = mode === "cut" ? "#ff6b5e" : "#6f8dff";
    if (picked[1] > picked[0]) {
      ctx.fillStyle = mode === "cut" ? "rgb(255 107 94 / .16)" : "rgb(47 91 255 / .24)";
      ctx.fillRect(x(picked[0]), 0, x(picked[1]) - x(picked[0]), height);
    }
    const bars = Math.max(1, Math.floor(width / (3 * ratio)));
    for (let i = 0; i < bars; i++) {
      const from = i * duration / bars, to = (i + 1) * duration / bars;
      let peak = 0;
      for (let j = Math.floor(from * PEAKS); j < Math.min(Math.ceil(to * PEAKS), peaks.length); j++) peak = Math.max(peak, peaks[j]);
      const tall = Math.max(2 * ratio, Math.min(height * .86, peak * height * .95));
      ctx.fillStyle = from >= picked[0] && from < picked[1] ? color : "#6a6a6a";
      ctx.fillRect(i * width / bars, (height - tall) / 2, Math.max(1, 1.6 * ratio), tall);
    }
    const edge = (seconds) => {
      const at = Math.max(1.5 * ratio, Math.min(x(seconds), width - 1.5 * ratio));
      ctx.fillStyle = color;
      ctx.fillRect(at - ratio, 0, 2 * ratio, height);
      ctx.beginPath();
      ctx.roundRect(at - 3.5 * ratio, height / 2 - 11 * ratio, 7 * ratio, 22 * ratio, 3.5 * ratio);
      ctx.fill();
    };
    if (this.region) { if (end > start) { edge(start); edge(end); } }
    else if (!["vary", "passage"].includes(mode)) edge(start);
    // A passage shows where it plays only while it does.
    if (mode === "passage" && !position) return;
    ctx.fillStyle = "#f6f6f6";
    ctx.fillRect(Math.min(x(position), width - ratio), 0, Math.max(1, ratio), height);
  }
}
