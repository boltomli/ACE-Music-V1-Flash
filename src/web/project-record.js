// Recording: a voice over what plays, laid where the line stands. While it runs, nothing else can
// be changed.
import {RATE, addTrack, isFree, lengthOf, place, trackOf} from "/project-edit.js";
import {t} from "/i18n.js";

const LONGEST = 3 * 3600 * RATE, COUNT = 3;
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

/** What was heard from the sample `from` of the sound card on, as one piece. What lies before is left out. */
export function takeOf(pieces, from) {
  const list = pieces.filter(({frame, data}) => frame + data.length > from).map(({frame, data}) => ({frame: Math.max(frame, from), data: data.subarray(Math.max(0, from - frame))}));
  if (!list.length) return new Int16Array(0);
  // By its moment, so that a piece the browser lost leaves a silence and moves nothing.
  const last = list.at(-1), take = new Int16Array(last.frame + last.data.length - from);
  for (const {frame, data} of list) take.set(data, frame - from);
  return take;
}
/** One channel as a WAV file. */
export function wavOf(take, rate = RATE) {
  const head = new DataView(new ArrayBuffer(44)), text = (at, value) => [...value].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); head.setUint32(4, 36 + take.byteLength, true); text(8, "WAVEfmt "); head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
  head.setUint32(24, rate, true); head.setUint32(28, rate * 2, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true); text(36, "data"); head.setUint32(40, take.byteLength, true);
  return new Blob([head, take], {type: "audio/wav"});
}

export class Record {
  constructor(editor) { Object.assign(this, {editor, device: "", volume: 1, echo: true, silent: false, state: "off"}); }

  get busy() { return this.state === "count" || this.state === "on" || this.state === "saving"; }

  /** Open the small window over its button, or close it. */
  async toggle(from) {
    if (this.busy) { this.stop(); return; }
    if (this.box) { this.close(); return; }
    const {root} = this.editor;
    this.button = el("button", {type: "button", className: "project-record-go", onclick: () => this.busy ? this.stop() : this.start()}, el("i"));
    this.says = el("p", {role: "status"}); this.meter = el("i"); this.pick = el("select", {ariaLabel: t("project.record.device"), onchange: () => { this.device = this.pick.value; this.listen(); }});
    const volume = el("input", {type: "range", min: 0, max: 2, step: 0.01, value: this.volume, ariaLabel: t("project.record.volume"), oninput: () => { this.volume = Number(volume.value); if (this.gain) this.gain.gain.value = this.volume; }});
    const check = (name, text, act) => { const box = el("input", {type: "checkbox", checked: this[name], onchange: () => { this[name] = box.checked; act?.(); }}); return el("label", {className: "check"}, box, el("span", {textContent: text})); };
    this.set = el("fieldset", {}, el("div", {className: "project-choice"}, el("span", {textContent: t("project.record.device")}), this.pick), el("div", {className: "project-choice"}, el("span", {textContent: t("project.record.volume")}), volume), el("div", {className: "project-record-meter"}, this.meter), check("echo", t("project.record.echo"), () => this.listen()), check("silent", t("project.record.silent")));
    this.box = el("div", {className: "project-record", role: "dialog", ariaLabel: t("project.record")}, el("header", {}, el("h3", {textContent: t("project.record")}), el("button", {type: "button", className: "tool", title: t("project.close"), ariaLabel: t("project.close"), innerHTML: '<svg viewBox="0 0 16 16"><path d="m4 4 8 8M12 4l-8 8"/></svg>', onclick: () => this.busy ? this.stop() : this.close()})), this.button, this.says, this.set);
    root.append(this.box);
    const place_ = from.getBoundingClientRect(), {offsetWidth: width, offsetHeight: height} = this.box;
    Object.assign(this.box.style, {left: `${Math.max(8, Math.min(innerWidth - width - 8, place_.left + place_.width / 2 - width / 2))}px`, top: `${Math.max(8, place_.top - height - 8)}px`});
    this.show("off");
    await this.listen();
  }

  close() { this.hush(); this.box?.remove(); this.box = null; this.state = "off"; }
  hush() { this.stream?.getTracks().forEach((track) => track.stop()); this.node?.disconnect(); this.gain?.disconnect(); this.stream = this.node = this.gain = null; }

  show(state, text) {
    this.state = state;
    if (!this.box) return;
    this.box.dataset.state = state; this.set.disabled = this.busy; this.button.disabled = state === "saving" || state === "none";
    this.button.title = this.button.ariaLabel = t(this.busy ? "project.record.stop" : "project.record.start");
    this.says.textContent = text ?? t(this.busy ? "project.record.stop" : "project.record.start");
  }

  /** Open the microphone, so that its level is seen before anything is kept. */
  async listen() {
    const turn = this.turn = {}, {playback} = this.editor;
    this.hush();
    try {
      if (!navigator.mediaDevices?.getUserMedia || !globalThis.AudioWorkletNode) throw Object.assign(new Error(), {name: "NotFoundError"});
      const stream = await navigator.mediaDevices.getUserMedia({audio: {...this.device && {deviceId: {exact: this.device}}, echoCancellation: this.echo, noiseSuppression: false, autoGainControl: false, channelCount: 1}});
      if (turn !== this.turn || !this.box) { stream.getTracks().forEach((track) => track.stop()); return; }
      this.stream = stream;
      playback.start();
      const {context} = playback;
      await context.resume();
      await (context.recorder ||= context.audioWorklet.addModule("/project-recorder.js"));
      const node = new AudioWorkletNode(context, "recorder", {numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: "explicit"}), gain = new GainNode(context, {gain: this.volume});
      if (turn !== this.turn || !this.box) { stream.getTracks().forEach((track) => track.stop()); return; }
      // It gives no sound, but only a node that leads somewhere is run.
      new MediaStreamAudioSourceNode(context, {mediaStream: stream}).connect(gain).connect(node).connect(context.destination);
      Object.assign(this, {node, gain}); this.pieces = [];
      node.port.onmessage = ({data}) => this.heard(data);
      stream.getAudioTracks()[0].onended = () => { if (this.busy) this.stop(); else this.show("none", t("project.record.none")); };
      const list = (await navigator.mediaDevices.enumerateDevices()).filter(({kind}) => kind === "audioinput"), now = stream.getAudioTracks()[0].getSettings().deviceId;
      this.pick.replaceChildren(...list.map(({deviceId, label}, i) => new Option(label || `${t("project.record.device")} ${i + 1}`, deviceId))); this.pick.value = now || list[0]?.deviceId || "";
      this.show("off");
    } catch (error) {
      if (turn !== this.turn) return;
      this.hush();
      this.show("none", t(error?.name === "NotAllowedError" ? "project.record.denied" : "project.record.none"));
    }
  }

  heard(piece) {
    let most = 0;
    for (const value of piece.data) most = Math.max(most, Math.abs(value));
    this.meter.style.transform = `scaleX(${most ? Math.max(0, 1 + 20 * Math.log10(most / 32768) / 54) : 0})`;
    if (this.state === "on") this.pieces.push(piece);
  }

  async start() {
    const {editor} = this, {playback} = editor, turn = this.run = {};
    if (!this.node || this.state !== "off") return;
    playback.pause(); editor.endTrial();
    this.shield = el("div", {className: "project-record-shield", onpointerdown: (event) => { event.preventDefault(); editor.say(t("project.record.busy")); }}, this.count = el("b"));
    editor.root.append(this.shield, this.box);
    this.show("count");
    for (let left = COUNT; left; left--) { this.count.textContent = left; await new Promise((resolve) => setTimeout(resolve, 1000)); if (turn !== this.run) return; }
    this.count.textContent = "";
    this.at = playback.time; this.loop = playback.loop; playback.loop = null; this.pieces = [];
    this.show("on");
    if (this.silent) editor.hear({...editor.project, volume: 0});
    playback.length = LONGEST;
    await playback.play(this.at);
    if (turn !== this.run) return;
    const {context} = playback;
    // What is sung to the music is heard after it: by the way out of the speaker and in through the microphone.
    this.first = Math.round((playback.runs[0]?.when ?? context.currentTime) * RATE + ((context.outputLatency || context.baseLatency || 0) + (this.stream.getAudioTracks()[0].getSettings().latency || 0)) * RATE);
    this.timer = setInterval(() => this.tick(), 60);
  }

  /** While it runs, a clip grows on the timeline; it is not kept. */
  tick() {
    const {editor} = this, {playback} = editor, length = Math.max(RATE / 10, playback.time - this.at), home = this.home?.project === editor.kept ? this.home : this.home = this.room();
    playback.length = LONGEST;
    editor.project = place(home.next, {kind: "pending", of: "sound", live: true, name: t("project.record")}, {start: this.at, length, track: home.track}).project;
    editor.lanes.draw(); editor.redraw();
    this.says.textContent = `${t("project.record.stop")} · ${Math.floor(length / RATE / 60)}:${String(Math.floor(length / RATE % 60)).padStart(2, "0")}`;
    if (length >= LONGEST - this.at - RATE) this.stop();
  }
  /** The track it lies on: the first that is empty from here on, or a new one. */
  room() {
    const project = this.editor.kept, free = project.tracks.find(({id, kind, locked}) => kind === "sound" && !locked && isFree(project, id, this.at, LONGEST));
    if (free) return {project, next: project, track: free.id};
    const {project: next, track} = addTrack(project, "sound");
    return {project, next, track: track.id};
  }

  async stop() {
    const {editor} = this, {playback} = editor, was = this.state;
    if (was !== "count" && was !== "on") return;
    this.run = null; clearInterval(this.timer); this.timer = null;
    const {time} = playback;
    playback.pause(); playback.loop = this.loop ?? playback.loop;
    if (was === "on") await new Promise((resolve) => setTimeout(resolve, 120));        // the last words are still on their way
    this.show("saving", "");
    const take = was === "on" && this.first ? takeOf(this.pieces, this.first).subarray(0, Math.max(0, time - this.at)) : [];
    const {next, track} = this.home || {};
    this.pieces = []; this.first = this.home = null; this.shield.remove();
    editor.project = editor.kept; editor.show();
    try {
      if (take.length > RATE / 10) {
        const count = editor.project.clips.filter(({source}) => source.recorded).length + 1, name = `${t("project.record")} ${count}`;
        const url = await editor.upload(new File([wavOf(take)], `${name}.wav`), "wav"), base = editor.kept;
        const home = track && trackOf(base, track) ? base : next && !trackOf(base, track) ? {...base, tracks: [...base.tracks, trackOf(next, track)]} : base;
        const {project, clip} = place(home, {kind: "audio", url, name, length: take.length, recorded: true}, {start: this.at, track});
        editor.selected = new Set([clip.id]); editor.commit(project, t("project.record")); editor.panel.shelf(); editor.say("");
        playback.at = Math.min(lengthOf(project), clip.start + clip.length); editor.lanes.draw(); editor.redraw();
      }
    } catch (error) { editor.fail(error); }
    if (this.box) this.show("off");
  }
}
