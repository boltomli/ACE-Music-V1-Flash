// Pictures made by a program: a clip whose source is code. The program draws the frame of any time
// it is asked for, so it can be watched, cut, moved and exported like a video, and changed by
// whoever writes it next. It runs apart from the page: in a worker inside a frame of no origin,
// without the network, the page, or anything of this computer.
//
// The program has `function draw(canvas, at)`, and may have `function setup(canvas, at)`, called
// once. `at` has time (seconds since the clip began), seconds (its length), progress (0 to 1),
// frame, fps, width, height, and sound: {level, bass, mid, high, beat, time} of the song under it.
const PATIENCE = 10_000;     // a frame that takes longer will never come

/** What every program finds besides the browser's own drawing: the same picture for the same time, always. */
const PRELUDE = `
"use strict";
let __seed = 1, __now = 0;
Math.random = () => { __seed = (__seed + 0x6D2B79F5) | 0; let t = Math.imul(__seed ^ (__seed >>> 15), 1 | __seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
Date.now = () => __now; performance.now = () => __now;
const clamp = (v, low = 0, high = 1) => Math.max(low, Math.min(high, v));
const lerp = (a, b, x) => a + (b - a) * x;
const ease = (x) => { x = clamp(x); return x * x * (3 - 2 * x); };
const random = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
`;
const WORKER = `
let __canvas = null, __ready = false;
const __run = (at) => {
  if (!__canvas) __canvas = new OffscreenCanvas(at.width, at.height);
  if (__canvas.width !== at.width || __canvas.height !== at.height) { __canvas.width = at.width; __canvas.height = at.height; __ready = false; }
  __now = at.time * 1000;
  if (!__ready) { __seed = 1; if (typeof setup === "function") setup(__canvas, at); __ready = true; }
  __seed = 1 + at.frame * 7919;
  if (typeof draw !== "function") throw new Error("The program has no function draw(canvas, at)");
  return draw(__canvas, at);
};
onmessage = async ({data}) => {
  try { await __run(data.at); const picture = __canvas.transferToImageBitmap(); postMessage({id: data.id, picture}, [picture]); }
  catch (error) { postMessage({id: data.id, error: String(error && error.message || error)}); }
};
`;
/** The page of the frame: it starts the worker and passes messages on. */
const PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:"><script>
let worker = null;
const tell = (message, moved) => parent.postMessage(message, "*", moved);
addEventListener("message", ({data, source}) => {
  if (source !== parent) return;
  if (data.program !== undefined) {
    worker?.terminate();
    worker = new Worker(URL.createObjectURL(new Blob([data.program], {type: "text/javascript"})));
    worker.onmessage = ({data}) => tell(data, data.picture ? [data.picture] : []);
    worker.onerror = (event) => { event.preventDefault(); tell({broken: event.message + (event.lineno ? " (line " + (event.lineno - data.lines) + ")" : "")}); };
  } else worker?.postMessage(data);
});
tell({ready: true});
<\/script>`;

/** The whole program of a worker, and how many lines stand before the clip's own. */
export function programOf(code) { return {program: `${PRELUDE}\n${code}\n${WORKER}`, lines: PRELUDE.split("\n").length}; }

/**
 * Draws the frames of one program. It has the shape of a reader of video frames: `want` gives the
 * frame that is there and has the right one drawn, `exact` waits for it.
 */
export class Program {
  constructor(code, arrived) {
    Object.assign(this, {arrived, now: null, asked: 0, answers: new Map(), error: null});
    this.frame = Object.assign(document.createElement("iframe"), {hidden: true, srcdoc: PAGE});
    this.frame.setAttribute("sandbox", "allow-scripts");
    this.ready = new Promise((resolve) => { this.up = resolve; });
    this.listen = ({source, data}) => { if (source === this.frame.contentWindow) this.hear(data, code); };
    addEventListener("message", this.listen);
    document.body.append(this.frame);
  }

  hear(data, code) {
    if (data.ready) { this.frame.contentWindow.postMessage(programOf(code), "*"); this.up(); return; }
    if (data.broken) { this.fail(new Error(data.broken)); return; }
    const answer = this.answers.get(data.id);
    this.answers.delete(data.id);
    if (!answer) data.picture?.close();
    else if (data.error) answer.reject(new Error(data.error));
    else answer.resolve(data.picture);
  }
  fail(error) { this.error = error; for (const {reject} of this.answers.values()) reject(error); this.answers.clear(); }

  async draw(at) {
    await this.ready;
    if (this.error) throw this.error;
    const id = ++this.asked;
    let timer;
    const picture = await new Promise((resolve, reject) => {
      this.answers.set(id, {resolve, reject});
      timer = setTimeout(() => { const error = new Error("The program took too long for one frame"); this.fail(error); this.close(); }, PATIENCE);
      this.frame.contentWindow.postMessage({id, at}, "*");
    }).finally(() => clearTimeout(timer));
    if (this.closed) { picture.close(); return null; }
    this.now?.element.close();
    this.now = {element: picture, displayWidth: picture.width, displayHeight: picture.height, rotation: 0, timestamp: id, key: keyOf(at)};
    return this.now;
  }

  want(at) {
    if (this.now?.key !== keyOf(at) && !this.error) {
      this.wanted = at;
      this.busy ||= (async () => {
        try { while (this.wanted && !this.closed) { const next = this.wanted; this.wanted = null; await this.draw(next); this.arrived(); } }
        catch (error) { this.error ||= error; this.arrived(error); } finally { this.busy = null; }
      })();
    }
    return this.now;
  }
  async exact(at) {
    await this.busy;
    return this.now?.key === keyOf(at) ? this.now : this.draw(at);
  }
  close() { this.closed = true; removeEventListener("message", this.listen); this.frame.remove(); this.now?.element.close(); this.now = null; }
}
const keyOf = (at) => `${at.frame} ${at.width}x${at.height} ${at.seconds} ${at.sound?.time ?? ""}`;
