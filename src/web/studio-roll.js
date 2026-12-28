// The Studio's piano roll: one track's notes, drawn and edited on a canvas.
// Time runs left to right in seconds; a row is a MIDI pitch (or a drum, for a kit).
import {DRUM_NAMES} from "/studio-synth.js";

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BLACK = new Set([1, 3, 6, 8, 10]);
export const noteName = (pitch) => `${NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`;

/** Snap a time to a grid of `step` seconds; a step of 0 leaves it alone. */
export const snap = (time, step) => step > 0 ? Math.round(time / step) * step : time;

/** Notes that overlap the rectangle [t0, t1] × [p0, p1] (inclusive pitches). */
export function notesIn(notes, t0, t1, p0, p1) {
  const [a, b] = t0 < t1 ? [t0, t1] : [t1, t0], [lo, hi] = p0 < p1 ? [p0, p1] : [p1, p0];
  return notes.filter((n) => n.time < b && n.time + n.length > a && n.pitch >= lo && n.pitch <= hi);
}

/** Move notes by `dt` seconds and `dp` semitones, keeping them in time and in range. */
export function moveNotes(notes, dt, dp, low = 0, high = 127) {
  const earliest = Math.min(...notes.map((n) => n.time));
  const shift = Math.max(dt, -earliest);
  const top = Math.max(...notes.map((n) => n.pitch)), bottom = Math.min(...notes.map((n) => n.pitch));
  const step = Math.min(Math.max(dp, low - bottom), high - top);
  for (const note of notes) { note.time += shift; note.pitch += step; }
}

export class PianoRoll {
  constructor(root, {onChange, onSeek, onAudition, position, duration}) {
    this.root = root;
    this.onChange = onChange; this.onSeek = onSeek; this.onAudition = onAudition;
    this.position = position; this.duration = duration;
    this.notes = []; this.selected = new Set(); this.history = []; this.future = [];
    this.pxPerSec = 90; this.rowHeight = 14; this.scrollX = 0; this.scrollTop = 0;
    this.step = 0.125; this.tool = "select"; this.follow = true; this.drums = false;
    this.color = "#f472b6"; this.lastLength = 0.25; this.sections = []; this.peaks = null;
    this.keys = root.querySelector(".roll-keys");
    this.grid = root.querySelector(".roll-grid");
    this.ruler = root.querySelector(".roll-ruler");
    this.overview = root.querySelector(".roll-overview");
    this.bind();
    new ResizeObserver(() => this.draw()).observe(this.grid);
  }

  // ---- Data ----

  /** Show a track: its notes (edited in place), its color and whether it is a drum kit. */
  load({notes, color, drums, peaks, sections}) {
    this.notes = notes; this.color = color; this.drums = Boolean(drums);
    this.peaks = peaks || null; this.sections = sections || [];
    this.selected.clear(); this.history = []; this.future = [];
    this.rows = this.drums ? this.drumRows() : null;
    this.fitPitches();
    this.scrollX = Math.max(0, this.position() - 2);
    this.draw();
  }

  drumRows() {
    const used = new Set(this.notes.map((n) => n.pitch));
    for (const pitch of [36, 38, 42, 46, 49, 51, 45, 48, 39]) used.add(pitch);
    return [...used].sort((a, b) => b - a);
  }

  snapshot() {
    this.history.push(JSON.stringify(this.notes));
    if (this.history.length > 200) this.history.shift();
    this.future = [];
  }

  restore(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(this.notes));
    const notes = JSON.parse(from.pop());
    this.notes.splice(0, this.notes.length, ...notes);
    this.selected.clear();
    this.changed();
  }

  undo() { this.restore(this.history, this.future); }
  redo() { this.restore(this.future, this.history); }

  changed() {
    this.notes.sort((a, b) => a.time - b.time || a.pitch - b.pitch);
    if (this.drums) this.rows = this.drumRows();
    this.onChange?.(this.notes);
    this.draw();
  }

  // ---- Geometry ----

  get rowCount() { return this.drums ? this.rows.length : 128; }
  pitchAtRow(row) { return this.drums ? this.rows[row] : 127 - row; }
  rowOfPitch(pitch) { return this.drums ? this.rows.indexOf(pitch) : 127 - pitch; }
  x(time) { return (time - this.scrollX) * this.pxPerSec; }
  y(pitch) { return this.rowOfPitch(pitch) * this.rowHeight - this.scrollTop; }
  timeAt(x) { return this.scrollX + x / this.pxPerSec; }
  pitchAt(y) {
    const row = Math.floor((y + this.scrollTop) / this.rowHeight);
    return this.pitchAtRow(Math.max(0, Math.min(this.rowCount - 1, row)));
  }

  fitPitches() {
    const height = this.grid.clientHeight || 260;
    if (this.drums) {
      this.rowHeight = Math.max(16, Math.min(26, height / this.rows.length));
      this.scrollTop = 0;
      return;
    }
    this.rowHeight = 14;
    const pitches = this.notes.map((n) => n.pitch);
    const middle = pitches.length ? (Math.min(...pitches) + Math.max(...pitches)) / 2 : 64;
    this.scrollTop = this.clampTop(this.rowOfPitch(Math.round(middle)) * this.rowHeight - height / 2);
  }

  clampTop(value) {
    const max = Math.max(0, this.rowCount * this.rowHeight - this.grid.clientHeight);
    return Math.max(0, Math.min(max, value));
  }

  clampX(value) {
    const visible = this.grid.clientWidth / this.pxPerSec;
    return Math.max(0, Math.min(Math.max(0, this.duration() - visible * 0.5), value));
  }

  zoom(factor, anchorX = this.grid.clientWidth / 2) {
    const at = this.timeAt(anchorX);
    this.pxPerSec = Math.max(12, Math.min(900, this.pxPerSec * factor));
    this.scrollX = this.clampX(at - anchorX / this.pxPerSec);
    this.draw();
  }

  fit() {
    const width = this.grid.clientWidth || 600;
    if (this.notes.length) {
      const first = this.notes[0].time, last = Math.max(...this.notes.map((n) => n.time + n.length));
      this.pxPerSec = Math.max(12, Math.min(900, width / Math.max(1, last - first + 1)));
      this.scrollX = Math.max(0, first - 0.5);
    } else {
      this.pxPerSec = Math.max(12, width / Math.max(1, this.duration()));
      this.scrollX = 0;
    }
    this.fitPitches();
    this.draw();
  }

  /** Keep the playhead in view while the song plays. */
  followPlayhead() {
    if (!this.follow || this.dragging) return;
    const width = this.grid.clientWidth / this.pxPerSec, now = this.position();
    if (now < this.scrollX || now > this.scrollX + width * 0.9) this.scrollX = this.clampX(now - width * 0.1);
  }

  // ---- Input ----

  hit(x, y) {
    for (let i = this.notes.length - 1; i >= 0; i--) {
      const note = this.notes[i];
      const left = this.x(note.time), right = this.x(note.time + note.length), top = this.y(note.pitch);
      if (x >= left && x <= Math.max(right, left + 4) && y >= top && y < top + this.rowHeight) {
        return {note, edge: !this.drums && right - x < Math.min(8, (right - left) / 3)};
      }
    }
    return null;
  }

  point(event, element = this.grid) {
    const box = element.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  }

  bind() {
    const grid = this.grid;
    grid.tabIndex = 0;
    grid.addEventListener("wheel", (event) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) return this.zoom(Math.exp(-event.deltaY * 0.0025), this.point(event)[0]);
      const dx = event.shiftKey ? event.deltaY : event.deltaX, dy = event.shiftKey ? 0 : event.deltaY;
      this.scrollX = this.clampX(this.scrollX + dx / this.pxPerSec);
      this.scrollTop = this.clampTop(this.scrollTop + dy);
      this.follow = this.follow && !dx;
      this.root.dispatchEvent(new CustomEvent("follow", {detail: this.follow}));
      this.draw();
    }, {passive: false});
    grid.addEventListener("pointermove", (event) => {
      if (this.dragging) return;
      const [x, y] = this.point(event), found = this.hit(x, y);
      grid.style.cursor = found ? (found.edge ? "ew-resize" : "grab") : this.tool === "draw" ? "crosshair" : "default";
      this.hover = found?.note || null;
    });
    grid.addEventListener("pointerdown", (event) => this.press(event));
    grid.addEventListener("dblclick", (event) => {
      if (this.tool === "draw") return;
      const [x, y] = this.point(event);
      const found = this.hit(x, y);
      if (found) { this.remove([found.note]); return; }
      this.add(x, y);
    });
    grid.addEventListener("keydown", (event) => this.key(event));
    this.keys.addEventListener("pointerdown", (event) => {
      const [, y] = this.point(event, this.keys);
      this.onAudition?.(this.pitchAt(y));
    });
    this.keys.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.scrollTop = this.clampTop(this.scrollTop + event.deltaY);
      this.draw();
    }, {passive: false});
    this.ruler.addEventListener("pointerdown", (event) => {
      const seek = (e) => this.onSeek?.(Math.max(0, Math.min(this.duration(), this.timeAt(this.point(e, this.ruler)[0]))));
      seek(event);
      const move = (e) => seek(e);
      const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
      addEventListener("pointermove", move); addEventListener("pointerup", up);
    });
    this.overview.addEventListener("pointerdown", (event) => {
      const go = (e) => {
        const [x] = this.point(e, this.overview);
        const visible = this.grid.clientWidth / this.pxPerSec;
        this.scrollX = this.clampX(x / this.overview.clientWidth * this.duration() - visible / 2);
        this.follow = false;
        this.root.dispatchEvent(new CustomEvent("follow", {detail: false}));
        this.draw();
      };
      go(event);
      const up = () => { removeEventListener("pointermove", go); removeEventListener("pointerup", up); };
      addEventListener("pointermove", go); addEventListener("pointerup", up);
    });
  }

  add(x, y) {
    this.snapshot();
    const time = Math.max(0, this.step > 0 ? Math.floor(this.timeAt(x) / this.step) * this.step : this.timeAt(x));
    const note = {time, length: this.drums ? 0.1 : this.lastLength, pitch: this.pitchAt(y), velocity: 100};
    this.notes.push(note);
    this.selected = new Set([note]);
    this.onAudition?.(note.pitch);
    this.changed();
    return note;
  }

  remove(notes) {
    if (!notes.length) return;
    this.snapshot();
    const gone = new Set(notes);
    this.notes.splice(0, this.notes.length, ...this.notes.filter((n) => !gone.has(n)));
    for (const note of notes) this.selected.delete(note);
    this.changed();
  }

  press(event) {
    if (event.button !== 0) return;
    this.grid.focus({preventScroll: true});
    const [x, y] = this.point(event);
    let found = this.hit(x, y);
    if (!found && this.tool === "draw") {
      const note = this.add(x, y);
      found = {note, edge: !this.drums};
      this.history.pop();   // the drag that follows belongs to the same change
    }
    if (!found) {
      // An empty spot: a selection rectangle, or a click that clears the selection.
      if (!event.shiftKey) this.selected.clear();
      const start = [x, y];
      this.marquee = [x, y, x, y];
      this.dragging = true;
      const before = new Set(this.selected);
      const move = (e) => {
        const [mx, my] = this.point(e);
        this.marquee = [start[0], start[1], mx, my];
        const inside = notesIn(this.notes, this.timeAt(start[0]), this.timeAt(mx), this.pitchAt(start[1]), this.pitchAt(my));
        this.selected = new Set([...before, ...inside]);
        this.draw();
      };
      const up = (e) => {
        removeEventListener("pointermove", move); removeEventListener("pointerup", up);
        this.dragging = false; this.marquee = null;
        const [ux] = this.point(e);
        if (Math.abs(ux - start[0]) < 3 && !event.shiftKey) this.onSeek?.(Math.max(0, this.timeAt(ux)));
        this.draw();
      };
      addEventListener("pointermove", move); addEventListener("pointerup", up);
      this.draw();
      return;
    }
    const note = found.note;
    if (event.shiftKey) {
      this.selected.has(note) ? this.selected.delete(note) : this.selected.add(note);
      this.draw();
      return;
    }
    if (!this.selected.has(note)) this.selected = new Set([note]);
    this.onAudition?.(note.pitch);
    const group = [...this.selected];
    const origin = group.map((n) => ({n, time: n.time, length: n.length, pitch: n.pitch}));
    const t0 = this.timeAt(x), p0 = this.pitchAt(y), row0 = this.rowOfPitch(p0);
    let moved = false, lastPitch = note.pitch;
    this.dragging = true;
    this.grid.style.cursor = found.edge ? "ew-resize" : "grabbing";
    const move = (e) => {
      const [mx, my] = this.point(e);
      const dt = this.timeAt(mx) - t0;
      if (!moved && Math.abs(mx - x) < 3 && Math.abs(my - y) < 3) return;
      if (!moved) { this.snapshot(); moved = true; }
      if (found.edge) {
        for (const o of origin) o.n.length = Math.max(0.03, snap(o.time + o.length + dt, this.step) - o.time);
        this.lastLength = note.length;
      } else {
        const lead = origin.find((o) => o.n === note);
        const shift = snap(lead.time + dt, this.step) - lead.time;
        const rows = this.rowOfPitch(this.pitchAt(my)) - row0;
        for (const o of origin) { o.n.time = o.time; o.n.pitch = o.pitch; }
        if (this.drums) {
          moveNotes(group, shift, 0);
          for (const o of origin) {
            const row = Math.max(0, Math.min(this.rows.length - 1, this.rowOfPitch(o.pitch) + rows));
            o.n.pitch = this.rows[row];
          }
        } else moveNotes(group, shift, -rows, 0, 127);
        if (note.pitch !== lastPitch) { lastPitch = note.pitch; this.onAudition?.(note.pitch); }
      }
      this.draw();
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up);
      this.dragging = false;
      if (moved) this.changed(); else this.draw();
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
    this.draw();
  }

  key(event) {
    const mod = event.metaKey || event.ctrlKey;
    const chosen = [...this.selected];
    if (mod && event.key.toLowerCase() === "z") { event.preventDefault(); event.shiftKey ? this.redo() : this.undo(); return; }
    if (mod && event.key.toLowerCase() === "y") { event.preventDefault(); this.redo(); return; }
    if (mod && event.key.toLowerCase() === "a") { event.preventDefault(); this.selected = new Set(this.notes); this.draw(); return; }
    if ((event.key === "Delete" || event.key === "Backspace") && chosen.length) { event.preventDefault(); this.remove(chosen); return; }
    if (event.key === "Escape" && chosen.length) { event.stopPropagation(); this.selected.clear(); this.draw(); return; }
    if (!chosen.length || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    event.stopPropagation();
    this.snapshot();
    const step = this.step || 0.05;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      const sign = event.key === "ArrowUp" ? 1 : -1;
      if (this.drums) {
        for (const note of chosen) {
          const row = Math.max(0, Math.min(this.rows.length - 1, this.rowOfPitch(note.pitch) - sign));
          note.pitch = this.rows[row];
        }
      } else moveNotes(chosen, 0, sign * (event.shiftKey ? 12 : 1));
      this.onAudition?.(chosen[0].pitch);
    } else if (event.altKey) {
      for (const note of chosen) note.length = Math.max(0.03, note.length + (event.key === "ArrowRight" ? step : -step));
    } else moveNotes(chosen, event.key === "ArrowRight" ? step : -step, 0);
    this.changed();
  }

  // ---- Drawing ----

  fitCanvas(canvas) {
    const ratio = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio)), height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    return ctx;
  }

  gridStep() {
    // About one line every 60 px, at 0.125, 0.25, 0.5, 1, 2, 5, 10 or 30 seconds.
    for (const step of [0.125, 0.25, 0.5, 1, 2, 5, 10, 30]) if (step * this.pxPerSec >= 48) return step;
    return 60;
  }

  draw() {
    if (this.root.hidden || !this.grid.clientWidth) return;
    this.followPlayhead();
    this.drawGrid(); this.drawKeys(); this.drawRuler(); this.drawOverview();
  }

  drawGrid() {
    const ctx = this.fitCanvas(this.grid), width = this.grid.clientWidth, height = this.grid.clientHeight;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0b0b0f";
    ctx.fillRect(0, 0, width, height);
    const first = Math.max(0, Math.floor(this.scrollTop / this.rowHeight));
    const last = Math.min(this.rowCount - 1, Math.ceil((this.scrollTop + height) / this.rowHeight));
    for (let row = first; row <= last; row++) {
      const pitch = this.pitchAtRow(row), y = row * this.rowHeight - this.scrollTop;
      if (this.drums) ctx.fillStyle = row % 2 ? "#101016" : "#0d0d12";
      else ctx.fillStyle = BLACK.has(pitch % 12) ? "#08080b" : "#111117";
      ctx.fillRect(0, y, width, this.rowHeight);
      ctx.fillStyle = !this.drums && pitch % 12 === 0 ? "rgb(255 255 255 / .10)" : "rgb(255 255 255 / .035)";
      ctx.fillRect(0, y + this.rowHeight - 1, width, 1);
    }
    // Sections as faint bands, seconds as lines.
    for (const [i, span] of this.sections.entries()) {
      const x0 = this.x(span.start), x1 = this.x(span.end);
      if (x1 < 0 || x0 > width) continue;
      if (i % 2) { ctx.fillStyle = "rgb(255 255 255 / .018)"; ctx.fillRect(x0, 0, x1 - x0, height); }
      ctx.fillStyle = "rgb(255 255 255 / .12)"; ctx.fillRect(Math.round(x0), 0, 1, height);
    }
    const step = this.gridStep();
    const start = Math.floor(this.scrollX / step) * step;
    for (let t = start; t < this.timeAt(width); t += step) {
      const x = Math.round(this.x(t));
      const major = Math.abs(t - Math.round(t)) < 1e-6 && Math.round(t) % (step >= 1 ? Math.max(1, step) * 4 : 1) === 0;
      ctx.fillStyle = major ? "rgb(255 255 255 / .07)" : "rgb(255 255 255 / .035)";
      ctx.fillRect(x, 0, 1, height);
    }
    // Notes.
    const color = this.color;
    const t0 = this.scrollX, t1 = this.timeAt(width);
    ctx.font = "600 10px system-ui, sans-serif";
    ctx.textBaseline = "middle";
    for (const note of this.notes) {
      if (note.time + note.length < t0 || note.time > t1) continue;
      const row = this.rowOfPitch(note.pitch);
      if (row < first - 1 || row > last + 1 || row < 0) continue;
      const x = this.x(note.time), y = row * this.rowHeight - this.scrollTop + 1;
      const w = Math.max(this.drums ? 6 : 3, note.length * this.pxPerSec - 1), h = this.rowHeight - 2;
      const chosen = this.selected.has(note);
      ctx.globalAlpha = 0.55 + 0.45 * ((note.velocity ?? 100) / 127);
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(4, h / 2)); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = "rgb(255 255 255 / .28)";
      ctx.fillRect(x + 2, y, Math.max(0, w - 4), 1);
      if (chosen) {
        ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.roundRect(x + 0.75, y + 0.75, w - 1.5, h - 1.5, Math.min(4, h / 2)); ctx.stroke();
      }
      if (!this.drums && w > 30 && h >= 11) {
        ctx.fillStyle = "rgb(0 0 0 / .62)";
        ctx.fillText(noteName(note.pitch), x + 5, y + h / 2 + 0.5);
      }
    }
    if (this.marquee) {
      const [ax, ay, bx, by] = this.marquee;
      ctx.fillStyle = "rgb(255 255 255 / .06)"; ctx.strokeStyle = "rgb(255 255 255 / .5)"; ctx.lineWidth = 1;
      ctx.fillRect(Math.min(ax, bx), Math.min(ay, by), Math.abs(bx - ax), Math.abs(by - ay));
      ctx.strokeRect(Math.min(ax, bx) + 0.5, Math.min(ay, by) + 0.5, Math.abs(bx - ax), Math.abs(by - ay));
    }
    const px = this.x(this.position());
    if (px >= 0 && px <= width) {
      ctx.fillStyle = "rgb(255 255 255 / .16)"; ctx.fillRect(px - 3, 0, 7, height);
      ctx.fillStyle = "#ffffff"; ctx.fillRect(px - 0.5, 0, 1.5, height);
    }
    if (!this.notes.length) {
      ctx.fillStyle = "rgb(255 255 255 / .35)"; ctx.textAlign = "center"; ctx.font = "13px system-ui, sans-serif";
      ctx.fillText(this.emptyText || "", width / 2, height / 2);
      ctx.textAlign = "start";
    }
  }

  drawKeys() {
    const ctx = this.fitCanvas(this.keys), width = this.keys.clientWidth, height = this.keys.clientHeight;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0b0b0f"; ctx.fillRect(0, 0, width, height);
    const first = Math.max(0, Math.floor(this.scrollTop / this.rowHeight));
    const last = Math.min(this.rowCount - 1, Math.ceil((this.scrollTop + height) / this.rowHeight));
    ctx.textBaseline = "middle";
    const playing = new Set(this.notes.filter((n) => n.time <= this.position() && n.time + n.length > this.position()).map((n) => n.pitch));
    for (let row = first; row <= last; row++) {
      const pitch = this.pitchAtRow(row), y = row * this.rowHeight - this.scrollTop;
      const lit = playing.has(pitch);
      if (this.drums) {
        ctx.fillStyle = lit ? this.color : row % 2 ? "#17171d" : "#131318";
        ctx.fillRect(0, y, width, this.rowHeight - 1);
        ctx.fillStyle = lit ? "#000" : "#c9c9d1"; ctx.font = "11px system-ui, sans-serif";
        ctx.fillText(DRUM_NAMES[pitch] || noteName(pitch), 8, y + this.rowHeight / 2);
        continue;
      }
      const black = BLACK.has(pitch % 12);
      ctx.fillStyle = lit ? this.color : black ? "#1a1a20" : "#e9e9ee";
      ctx.fillRect(0, y, black ? width * 0.62 : width, this.rowHeight - 1);
      if (black && !lit) { ctx.fillStyle = "#d8d8de"; ctx.fillRect(width * 0.62, y, width * 0.38, this.rowHeight - 1); }
      if (pitch % 12 === 0) {
        ctx.fillStyle = lit ? "#000" : "#55555f"; ctx.font = "600 9px system-ui, sans-serif";
        ctx.fillText(noteName(pitch), width - 24, y + this.rowHeight / 2);
      }
    }
  }

  drawRuler() {
    const ctx = this.fitCanvas(this.ruler), width = this.ruler.clientWidth, height = this.ruler.clientHeight;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0e0e13"; ctx.fillRect(0, 0, width, height);
    ctx.textBaseline = "middle";
    for (const span of this.sections) {
      const x0 = this.x(span.start), x1 = this.x(span.end);
      if (x1 < 0 || x0 > width) continue;
      ctx.fillStyle = "rgb(255 255 255 / .08)";
      const left = Math.max(0, x0) + 2, w = Math.max(14, Math.min(x1, width) - left - 4);
      ctx.beginPath(); ctx.roundRect(left, 3, Math.min(w, 26), 14, 4); ctx.fill();
      ctx.fillStyle = "#d4d4dc"; ctx.font = "600 10px system-ui, sans-serif";
      ctx.fillText(span.label, left + 5, 10.5);
    }
    const step = this.gridStep();
    ctx.font = "10px ui-monospace, SFMono-Regular, Menlo, monospace";
    for (let t = Math.floor(this.scrollX / step) * step; t < this.timeAt(width); t += step) {
      const x = Math.round(this.x(t));
      ctx.fillStyle = "rgb(255 255 255 / .25)"; ctx.fillRect(x, height - 6, 1, 6);
      if (Math.abs(t - Math.round(t)) < 1e-6) {
        ctx.fillStyle = "#7c7c88";
        ctx.fillText(`${Math.floor(t / 60)}:${String(Math.round(t) % 60).padStart(2, "0")}`, x + 3, height - 9);
      }
    }
    const px = this.x(this.position());
    if (px >= -6 && px <= width + 6) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath(); ctx.moveTo(px - 5, height - 9); ctx.lineTo(px + 5, height - 9); ctx.lineTo(px, height); ctx.fill();
    }
  }

  drawOverview() {
    const ctx = this.fitCanvas(this.overview), width = this.overview.clientWidth, height = this.overview.clientHeight;
    ctx.clearRect(0, 0, width, height);
    const duration = this.duration() || 1;
    if (this.peaks) {
      const buckets = this.peaks.length / 2, mid = height / 2;
      ctx.fillStyle = this.color; ctx.globalAlpha = 0.45;
      for (let x = 0; x < width; x++) {
        const b = Math.min(buckets - 1, Math.floor(x / width * buckets));
        const low = this.peaks[2 * b], high = this.peaks[2 * b + 1];
        ctx.fillRect(x, mid - high * mid, 1, Math.max(1, (high - low) * mid));
      }
      ctx.globalAlpha = 1;
    }
    // Every note as a tick, so the whole part reads at a glance.
    ctx.fillStyle = "rgb(255 255 255 / .55)";
    for (const note of this.notes) ctx.fillRect(note.time / duration * width, height - 3, Math.max(1, note.length / duration * width), 2);
    const left = this.scrollX / duration * width, w = this.grid.clientWidth / this.pxPerSec / duration * width;
    ctx.fillStyle = "rgb(255 255 255 / .08)"; ctx.fillRect(left, 0, w, height);
    ctx.strokeStyle = "rgb(255 255 255 / .55)"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect(left + 0.5, 0.5, Math.max(4, w - 1), height - 1, 3); ctx.stroke();
    ctx.fillStyle = "#ffffff"; ctx.fillRect(this.position() / duration * width, 0, 1, height);
  }
}
