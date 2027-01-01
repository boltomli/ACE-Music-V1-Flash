// The passage of a song that gives a new one its singer or its style: a window over the waveform
// that is moved and heard. Nothing chosen leaves the choice to the service.
import {RegionPicker} from "/editor.js";
import {t} from "/i18n.js";
import {clock} from "/player.js";

export const LONGEST = 20;   // seconds, as in acemusic/reference.py
const PEAKS = 100;           // per second, as the picker draws them
const RATE = 8000;           // enough to draw a waveform
const PLAY = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.2v9.6L12.8 8z"/></svg>';
const PAUSE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 3.2h2.6v9.6H4.2zM9.2 3.2h2.6v9.6H9.2z"/></svg>';

/** The window that begins at `start`, as far as the song allows, in tenths of a second. */
export function passageAt(start, duration) {
  const length = Math.min(LONGEST, duration), last = Math.floor((duration - length) * 10 + 1e-6) / 10;
  const from = Math.max(0, Math.min(Math.round(start * 10) / 10, last));
  return {start: from, end: from + length};
}

/** The loudest sample of every hundredth of a second. */
export function peaksOf(samples, rate) {
  const step = rate / PEAKS, peaks = new Float32Array(Math.ceil(samples.length / step));
  for (let i = 0; i < samples.length; i++) {
    const at = Math.floor(i / step), loud = Math.abs(samples[i]);
    if (loud > peaks[at]) peaks[at] = loud;
  }
  return peaks;
}

/** A window that keeps its length: it is dragged, and a click beside it brings it there. */
export class PassagePicker extends RegionPicker {
  constructor(canvas, onMove) {
    super(canvas, {});
    this.onMove = onMove;
    this.view.mode = "passage";
  }
  put(start) { this.onMove(passageAt(start, this.view.duration).start); }
  press(event) {
    if (event.button || !this.view.duration) return;
    this.canvas.setPointerCapture(event.pointerId);
    const at = this.seconds(event), {start, end} = this.view;
    const inside = at >= start && at <= end;
    this.grab = {at, start: inside ? start : at - (end - start) / 2};
    if (!inside) this.put(this.grab.start);
  }
  move(event) { if (this.grab) this.put(this.grab.start + this.seconds(event) - this.grab.at); }
  release() { this.grab = null; }
  key(event) {
    const step = {ArrowLeft: -1, ArrowRight: 1}[event.key];
    if (!step || !this.view.duration) return;
    event.preventDefault();
    this.put(this.view.start + step * (event.altKey ? 0.1 : 1));
  }
}

/** The passage of one chosen song. `song.start` is what the person chose, null for no choice of
 * theirs, and undefined until the service has told what it has. */
export class Passage {
  constructor(node, kind, {changed, hearing, failed}) {
    Object.assign(this, {node, kind, changed, failed, hearing, song: null, audio: null});
    this.picker = new PassagePicker(node.querySelector("canvas"), (start) => this.choose(start));
    this.listen = node.querySelector(".glyph");
    this.auto = node.querySelector(".source-auto");
    this.listen.onclick = () => this.audio ? this.stop() : this.play();
    this.auto.onclick = () => this.choose(null);
    node.ontoggle = () => node.open ? this.read() : this.stop();
  }
  show(song) {
    if (song !== this.song) {
      this.stop();
      this.song = song;
      this.node.open = false;
      this.picker.show({peaks: [], duration: 0});
      this.ask(song);
    }
    // Everything there is of a short song is taken.
    this.node.hidden = !song.id || song.card?.length <= LONGEST;
    this.draw();
  }
  /** What the service prepared before. */
  async ask(song) {
    if (!song.id || song.made) return;
    const reply = await fetch(`/api/sessions/${song.id}/reference`).catch(() => null);
    song.made = (reply?.ok && (await reply.json())[this.kind]) || null;
    if (song.start === undefined && song.made?.chosen) song.start = song.made.start;
    if (song === this.song) this.draw();
  }
  async read() {
    const song = this.song;
    if (!song || this.picker.view.duration) return this.draw();
    try {
      const reply = await fetch(`/api/sessions/${song.id}/wav`);
      if (!reply.ok) throw new Error((await reply.json()).error);
      const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await reply.arrayBuffer());
      if (song !== this.song) return;
      this.picker.show({peaks: peaksOf(sound.getChannelData(0), RATE), duration: sound.duration});
      this.draw();
    } catch (error) {
      if (song === this.song) this.failed(error);
    }
  }
  /** The passage that will be used, or null while nobody knows it. */
  get span() {
    const {start, made} = this.song, {duration} = this.picker.view;
    const same = made && (start == null ? !made.chosen : Math.abs(made.start - start) < 0.05);
    if (same) return {start: made.start, end: made.end};
    if (start == null) return null;
    return duration ? passageAt(start, duration) : {start, end: start + LONGEST};
  }
  choose(start) {
    this.stop();
    if (start === this.song.start) return;
    this.song.start = start;
    this.changed();
    this.draw();
  }
  draw() {
    const {song} = this, span = this.span, own = song.start != null;
    const text = span && `${clock(span.start)}–${clock(span.end)}`;
    this.node.querySelector("output").textContent = own ? text : [t("clips.auto"), text].filter(Boolean).join(" · ");
    this.auto.hidden = !own;
    this.picker.show(this.window());
    this.picker.canvas.setAttribute("aria-valuetext", text || "");
  }
  /** What is lit on the waveform: without a choice or a clip there is nothing yet. */
  window() {
    const span = this.span, {duration} = this.picker.view;
    this.listen.hidden = !span || !duration;
    return span && duration ? {start: span.start, end: Math.min(span.end, duration)} : {start: 0, end: 0};
  }
  play() {
    const {start, end} = this.span, audio = new Audio(`/api/sessions/${this.song.id}/wav#t=${start}`);
    this.hearing();
    this.audio = audio;
    this.listen.innerHTML = PAUSE;
    audio.currentTime = start;
    audio.onended = () => this.stop();
    const follow = () => {
      if (this.audio !== audio) return;
      if (audio.currentTime >= end) return this.stop();
      this.picker.show({position: Math.max(start, audio.currentTime)});
      requestAnimationFrame(follow);
    };
    audio.play().then(follow, (error) => { if (this.audio === audio) { this.stop(); this.failed(error); } });
  }
  stop() {
    this.audio?.pause();
    this.audio = null;
    this.listen.innerHTML = PLAY;
    this.picker.show({position: 0});
  }
}
