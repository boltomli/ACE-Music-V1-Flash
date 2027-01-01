// The songs of a project taken apart: stems made by a separation model and put on tracks, the
// notes and the words of a stem in the area under the tracks, and new voices for it. The models
// run in the service, one task at a time for a song; what they make belongs to the song, and every
// project with that song can use it.
import {confirmed} from "/ask.js";
import {serverText, t} from "/i18n.js";
import {steady} from "/steady.js";
import {RATE, clipOf, endOf, onTrack, place, playedAt, setClips, sourceAt, swap} from "/project-edit.js";
import {PianoRoll} from "/studio-roll.js";
import {INSTRUMENTS, NotePlayer, audition, instrumentFor, voice} from "/studio-synth.js";
import {currentLine, clock, defaultSeparator, defaultTranscriber, editedParts, encodeWav, endedSeparation, fileName, isVocal, lyricsText, modelLabel, partNotes, progressView, readiness, readinessKey, sectionSpans, snapChoices, stemNotes, trackLabel, writeMidi} from "/studio.js";
import {hueOf} from "/project-lanes.js";
import {heardAs, madeFrom} from "/project-convert.js";

const $ = (id) => document.getElementById(id);
const BUCKETS = 2400;                          // places of the small waveform over the notes
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
const request = async (path, body, options) => {
  const response = await fetch(path, options || (body === undefined ? {} : {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)})).catch(() => { throw new Error(t("error.service_gone")); });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(serverText(reply.error || response.statusText)), {status: response.status});
  return reply;
};
const usable = (models) => Object.entries(models || {}).filter(([, model]) => model.available);
/** Fills a list with the models of one kind; those that cannot run are there and say why. */
const offer = (select, models, chosen, seconds = 0) => {
  select.replaceChildren(...Object.entries(models || {}).map(([id, model]) => Object.assign(new Option(modelLabel(id, model, seconds), id), {disabled: !model.available})));
  const list = usable(models);
  select.value = list.some(([id]) => id === chosen) ? chosen : list[0]?.[0] || "";
};
/** How far a task is, in words. */
export const told = (progress) => {
  const view = progressView(progress);
  if (!view) return "";
  return [view.count > 1 && view.step ? t("studio.progress_step", {index: view.index, count: view.count, name: t(`studio.step_${view.step}`)}) : "", view.percent === null ? "" : `${view.percent}%`,
    view.left === null ? t("studio.progress_elapsed", {time: clock(view.elapsed)}) : t("studio.progress_left", {time: clock(view.left)})].filter(Boolean).join(" · ");
};
export class Studio {
  constructor(editor) {
    this.editor = editor; this.songs = new Map(); this.detail = null; this.compare = false; this.listen = false;
    this.node = $("studio");
    this.roll = new PianoRoll($("studio-roll"), {onChange: () => this.notesChanged(), onSeek: (at) => this.seek(at), onAudition: (pitch) => this.audition(pitch), position: () => this.position(), duration: () => this.duration});
    this.bind();
  }

  bind() {
    for (const button of $("studio-tool").children) button.onclick = () => { this.roll.tool = button.dataset.tool; for (const other of $("studio-tool").children) other.ariaPressed = other === button; };
    $("studio-snap").onchange = () => { this.roll.step = Number($("studio-snap").value) || 0; };
    $("studio-zoom-in").onclick = () => this.roll.zoom(1.5); $("studio-zoom-out").onclick = () => this.roll.zoom(1 / 1.5); $("studio-zoom-fit").onclick = () => this.roll.fit();
    $("studio-follow").onclick = () => this.setFollow(!this.roll.follow);
    $("studio-roll").addEventListener("follow", (event) => this.setFollow(event.detail));
    $("studio-dock-close").onclick = () => this.closeNotes();
    $("studio-export-midi").onclick = () => this.save("midi"); $("studio-export-abc").onclick = () => this.save("abc");
    $("studio-transcribe").onclick = () => this.transcribe(); $("studio-save-notes").onclick = () => this.saveNotes(); $("studio-revert").onclick = () => this.revert();
    $("studio-lyrics-run").onclick = () => this.job("lyrics", {model: $("studio-lyrics-model").value});
    $("studio-lyrics-use").onclick = () => this.openVoice(this.clip, "svs", lyricsText(this.detail.lyrics?.lines));
    $("studio-lyrics-clips").onclick = () => this.editor.lyrics(this.clip, this.detail.lyrics).catch((error) => this.editor.fail(error));
    $("studio-notes-track").onclick = () => this.putNotes();
    for (const button of $("studio-listen").children) button.onclick = () => this.setListen(button.dataset.listen === "midi");
    $("studio-instrument").replaceChildren(...INSTRUMENTS.map((name) => new Option(t(`project.instrument.${name}`), name)));
    $("studio-voice-cancel").onclick = () => $("studio-voice").close();
    $("studio-voice-form").onsubmit = (event) => { event.preventDefault(); this.runVoice(); };
    $("studio-voice-song").onchange = () => this.showReference();
  }

  /** What is known of a song: its stems, the models there are and the task that runs. */
  entry(id) { let entry = this.songs.get(id); if (!entry) this.songs.set(id, entry = {id, state: null, busy: null, tracks: new Map()}); return entry; }

  /** Ask the service about a song, and again each second while something is made of it. */
  async refresh(id) {
    const entry = this.entry(id);
    clearTimeout(entry.timer);
    entry.asked = Date.now();
    const ask = () => request(`/api/sessions/${id}/stems`), state = await (entry.busy ? steady(ask) : ask());
    if (this.closed) return null;
    entry.state = state;
    const job = state.job?.status === "running" ? state.job : null, running = state.status === "running";
    if (running || job) {
      entry.busy ||= {kind: job ? job.kind : "sep"};
      this.editor.say([running ? t("studio.separating", {model: state.model}) : t(`studio.job_${job.kind}`, {model: job.model, track: job.track}), told(running ? state.progress : job.progress)].filter(Boolean).join(" · "), true);
      entry.timer = setTimeout(() => this.refresh(id).catch((error) => this.editor.fail(error)), 1000);
    } else if (entry.busy) { const {busy} = entry; entry.busy = null; await this.finished(entry, busy); }
    this.fill(); this.tools();
    return state;
  }

  /** A task has ended: what it made goes where it belongs. */
  async finished(entry, busy) {
    const {editor} = this, {state, id} = entry, {job} = state;
    if (busy.kind === "sep") {
      const ended = endedSeparation(state), attempt = state.last_attempt || state;
      if (ended === "failed") { editor.fail(new Error(t("studio.failed", {error: serverText(attempt.error || "")}))); return; }
      if (ended === "cancelled") { editor.say(t("studio.cancelled")); return; }
      entry.tracks.clear();
      const clip = busy.clip && clipOf(editor.project, busy.clip);
      editor.say(t("studio.done", {model: state.model, seconds: state.seconds}));
      if (clip) await editor.stems(clip);
      return;
    }
    if (job?.status === "failed") { editor.fail(new Error(t("studio.failed", {error: serverText(job.error || "")}))); return; }
    if (job?.status !== "complete") { editor.say(t("studio.cancelled")); return; }
    const track = entry.tracks.get(job.track);
    if (job.kind === "midi" && track) Object.assign(track, {notes: null, abc: null, dirty: false});
    if (job.kind === "asr" && track) track.lyrics = null;
    editor.say(job.kind === "asr" ? t("studio.job_asr_done", {lines: job.lines, seconds: job.seconds}) : t(`studio.job_${job.kind}_done`, {track: job.output || job.track, seconds: job.seconds}));
    if (["svc", "svs"].includes(job.kind)) this.putVoice(entry, job);
    if (this.detail?.song === id) await this.show();
  }

  /** A new voice lies beside the one it was made from, which is turned off. */
  putVoice({state, id}, job) {
    const {editor} = this, stem = state.stems.find(({name}) => name === (job.output || job.track)), from = madeFrom(editor.project, id, job.track);
    if (!stem || !from.length) return;
    let next = editor.project, track;
    for (const clip of from) {
      const {id: gone, link, track: home, source, off, ...more} = clip;
      const put = place(next, {...source, stem: stem.name, url: `${stem.url}?v=${state.finished || 0}-${job.started || 0}`}, {...more, track});
      next = put.project; track = put.clip.track;
    }
    next = setClips(next, new Set([...from, ...this.played({song: id, name: job.track})].map((clip) => clip.id)), {off: true});
    next = {...next, tracks: next.tracks.map((one) => one.id === track && !one.name ? {...one, name: trackLabel(stem.name)} : one)};
    editor.selected = new Set(next.clips.filter((clip) => clip.track === track).slice(0, 1).map(({id: one}) => one));
    editor.commit(next, t("project.note.add"));
    editor.reveal([...editor.selected][0]);
  }

  // ---- beside the timeline ----

  /** What can be done with the selected song or stem. */
  facts(clip) {
    this.part = el("section", {className: "project-studio"}); this.about = clip.id;
    this.fill();
    // Asked again only when some time has passed: a slider does not ask at each step.
    if (Date.now() - (this.entry(clip.source.id).asked || 0) > 1500) this.refresh(clip.source.id).catch((error) => { const part = this.part; part.replaceChildren(el("p", {className: "hint", textContent: error.message})); });
    return this.part;
  }

  fill() {
    const {editor, part} = this, clip = editor.project && clipOf(editor.project, this.about);
    if (!part?.isConnected && part?.childNodes.length || !clip || !part) return;
    const entry = this.entry(clip.source.id), {state} = entry, act = (text, on, props) => el("button", {type: "button", className: "quiet", textContent: text, onclick: on, ...props}), fails = (what) => () => Promise.resolve(what()).catch((error) => editor.fail(error));
    const stem = clip.source.kind === "stem", out = [el("h3", {textContent: stem ? t("project.studio.stem") : t("project.stems")})];
    if (!state) { part.replaceChildren(...out, el("p", {className: "hint", textContent: "…"})); return; }
    const busy = state.status === "running" || state.job?.status === "running", split = editor.project.clips.some(({source, off}) => source.kind === "song" && off && source.id === clip.source.id) && editor.project.clips.some(({source}) => source.kind === "stem" && source.id === clip.source.id);
    if (split) out.push(editor.panel.choice(t("studio.source"), this.compare ? "original" : "stems", [["original", t("studio.source_original")], ["stems", t("studio.source_stems")]], (one) => this.setCompare(one === "original")));
    if (stem) {
      const vocal = isVocal({name: clip.source.stem}), row = el("div", {className: "project-row"}, act(t("project.studio.notes"), () => this.openNotes(clip)));
      if (vocal) row.append(act(t("project.studio.words"), () => this.openNotes(clip)));
      const known = state.stems?.find(({name}) => name === clip.source.stem);
      if (vocal && !known?.derived) for (const kind of ["svc", "svs"]) row.append(act(t(kind === "svs" ? "studio.menu_sing" : "studio.menu_convert"), fails(() => this.openVoice(clip, kind)), {disabled: busy}));
      out.push(row);
      if (known) out.push(el("div", {className: "project-row"}, act(t("project.studio.download"), () => editor.give(`${known.export}.${$("download-format")?.value || "flac"}`, "")), known.derived ? act(t("studio.menu_remove"), fails(() => this.forget(clip))) : null));
    } else {
      const reason = readiness(state.models, state.engine), select = this.model = el("select", {ariaLabel: t("studio.model")});
      if (reason) out.push(el("p", {className: "hint", textContent: t(readinessKey(reason, "sep"))}), el("div", {className: "project-row"}, act(t(reason === "download" ? "studio.get_models" : "studio.install_engine"), () => this.setup())));
      else {
        offer(select, state.models, entry.model || state.model || defaultSeparator(state.models), clip.source.length / RATE);
        if (!usable(state.models).some(([id]) => id === entry.model)) select.value = state.model && usable(state.models).some(([id]) => id === state.model) ? state.model : defaultSeparator(state.models);
        select.onchange = () => { entry.model = select.value; };
        select.disabled = busy;
        out.push(el("div", {className: "project-choice"}, el("span", {textContent: t("studio.model")}), select));
        // Doing it again takes the place of stems that may have been cut, so it is not the button to press first.
        const ready = state.stems?.length > 0, placed = editor.project.clips.some(({source}) => source.kind === "stem" && source.id === clip.source.id);
        out.push(el("div", {className: "project-row"}, ready ? act(t("project.studio.put"), fails(() => editor.stems(clip)), {disabled: busy, className: placed ? "quiet" : "primary"}) : null,
          act(t(ready ? "studio.separate_again" : "studio.separate"), fails(() => this.separate(clip, select.value)), {disabled: busy, className: ready ? "quiet" : "primary"})));
      }
    }
    if (busy) {
      const progress = state.status === "running" ? state.progress : state.job.progress, view = progressView(progress), bar = el("progress", {max: 100, ...view?.percent != null && {value: view.percent}});
      out.push(bar, el("div", {className: "project-row spread"}, el("small", {textContent: told(progress)}), act(t("studio.cancel"), (event) => { event.target.disabled = true; request(`/api/sessions/${clip.source.id}/stems/cancel`, {}).catch((error) => editor.fail(error)); })));
    }
    part.replaceChildren(...out.filter(Boolean));
  }

  setup() { if (new URLSearchParams(location.search).get("client") === "desktop") location.assign("/__desktop/setup?task=studio"); else this.editor.say(t("studio.engine_hint")); }

  async separate(clip, model) {
    const {id} = clip.source;
    await request(`/api/sessions/${id}/stems`, {model});
    this.entry(id).busy = {kind: "sep", clip: clip.id};
    await this.refresh(id);
  }

  /** Take a voice that was made here off the song and the timeline. */
  async forget(clip) {
    const {source} = clip, {editor} = this;
    if (!await confirmed(t("studio.remove_confirm", {name: trackLabel(source.stem)}))) return;
    await request(`/api/sessions/${source.id}/stems/${source.stem}/delete`, {});
    if (this.detail?.name === source.stem) this.closeNotes(true);
    editor.selected = new Set(editor.project.clips.filter((one) => one.source.id === source.id && one.source.stem === source.stem).map(({id}) => id));
    editor.remove();
  }

  setCompare(on) { this.compare = on; this.editor.hear(); this.fill(); }

  // ---- the notes and words of a stem ----

  get clip() { return this.detail && clipOf(this.editor.project, this.detail.clip); }
  get duration() { return (this.clip?.source.length || 0) / RATE; }
  /** The second of the song at the playhead, and the playhead for a second of the song. */
  position() { const {clip} = this; return clip ? Math.max(0, (clip.from || 0) + sourceAt(clip, this.editor.playback.time - clip.start)) / RATE : 0; }
  seek(second) { const {clip} = this; if (clip) this.editor.seek(Math.max(0, clip.start + playedAt(clip, second * RATE - (clip.from || 0)))); }

  async openNotes(clip) {
    const {editor} = this, {id, stem} = clip.source, entry = this.entry(id);
    if (this.detail && this.detail.name === stem && this.detail.song === id) { this.detail.clip = clip.id; return; }
    if (!await this.closeNotes()) return;
    try {
      if (!entry.state) await this.refresh(id);
      let track = entry.tracks.get(stem);
      if (!track) entry.tracks.set(stem, track = {name: stem, song: id, parts: [], notes: null, dirty: false});
      Object.assign(track, {clip: clip.id, color: hueOf(clip), derived: entry.state.stems?.find(({name}) => name === stem)?.derived || null});
      this.detail = track; this.part_ = undefined;
      const bpm = Number(entry.bpm ??= await request(`/api/sessions/${id}`).then((song) => song.options?.bpm || song.input?.bpm || 0, () => 0)) || 0, snaps = $("studio-snap");
      snaps.replaceChildren(...snapChoices(bpm).map(([value, label]) => new Option(label === "off" ? t("studio.snap_off") : label, String(value))));
      snaps.selectedIndex = bpm ? 1 : 2; this.roll.step = Number(snaps.value);
      $("studio-instrument").value = instrumentFor(track.derived?.from || stem);
      $("studio-detail-name").textContent = trackLabel(stem);
      this.node.hidden = false; this.node.style.setProperty("--stem", track.color);
      editor.under("notes");
      await this.show(true);
      this.peaks(clip);
      editor.reveal(clip.id);
    } catch (error) { editor.fail(error); }
  }

  /** Whether they are closed: changes that are not saved may be kept. */
  async closeNotes(sure = false) {
    if (!this.detail) return true;
    if (this.detail.dirty && !sure && !await confirmed(t("studio.discard_edits"))) return false;
    if (this.detail.dirty) Object.assign(this.detail, {notes: null, dirty: false});
    this.setListen(false);
    this.detail = null; this.node.hidden = true;
    if (this.editor.project) this.editor.under(null);
    return true;
  }

  /** The waveform over the notes, out of the one the timeline draws. */
  peaks(clip) {
    const {sounds} = this.editor, {detail} = this, make = () => {
      const {data} = sounds.shape(clip.source), out = new Float32Array(BUCKETS * 2), total = data.length / 2;
      for (let i = 0; i < BUCKETS; i++) for (let k = Math.floor(i / BUCKETS * total), end = Math.max(k + 1, Math.floor((i + 1) / BUCKETS * total)); k < end && k < total; k++) { out[2 * i] = Math.min(out[2 * i], data[2 * k] / 127); out[2 * i + 1] = Math.max(out[2 * i + 1], data[2 * k + 1] / 127); }
      if (this.detail === detail) { detail.peaks = this.roll.peaks = out; this.roll.draw(); }
    };
    make();
    sounds.shape(clip.source).finished?.then(make);
  }

  /** Read and show what there is for the stem. */
  async show(choose = false) {
    const track = this.detail, {state} = this.entry(track.song), stem = state.stems?.find(({name}) => name === track.name), path = `/api/sessions/${track.song}/stems/${track.name}`;
    if (!track.notes && stem?.notes) {
      const result = await request(`${path}/notes`).catch(() => null);
      if (result) Object.assign(track, {notes: partNotes(result), parts: result.parts || [], edited: Boolean(result.edited), midi: result.edited ? null : `${path}/notes.mid`, model: result.model, voiced: result.vocal || null, from: "model", dirty: false});
    }
    if (!track.notes && stem?.score) {
      const result = await request(`${path}/score`).catch(() => null);
      if (result) Object.assign(track, {abc: result.abc || null, notes: stemNotes(result).map((note) => ({...note, velocity: 100, part: 0})), from: "score"});
    }
    if (isVocal(track) && stem?.lyrics && !track.lyrics) track.lyrics = await request(`${path}/lyrics`).catch(() => null);
    if (this.detail !== track) return;
    const offered = this.transcribers(), select = $("studio-midi-model"), chosen = choose ? "" : select.value;
    select.replaceChildren(...offered.map((model) => Object.assign(new Option(model.score ? t("studio.sheetsage_score") : modelLabel(model.id, model), model.id), {disabled: !model.available})));
    select.value = offered.some(({id}) => id === chosen) ? chosen : defaultTranscriber(track.name, offered);
    select.parentNode.hidden = $("studio-transcribe").hidden = !offered.length;
    $("studio-lyrics").hidden = !isVocal(track);
    if (isVocal(track)) { const words = $("studio-lyrics-model"); offer(words, state.tools?.asr, choose ? track.lyrics?.model : words.value); words.hidden = !words.options.length; this.words(); }
    this.draw(); this.tools();
  }

  transcribers() {
    const {state} = this.entry(this.detail.song), list = Object.entries(state.tools?.midi || {}).map(([id, model]) => ({id, ...model}));
    if (state.transcription) list.push({id: "sheetsage2", family: "sheetsage2", available: true, score: true});
    return list;
  }

  /** Put the notes of the chosen part on the roll. */
  draw() {
    const track = this.detail;
    track.notes ||= [];
    const counts = track.parts.map((_, i) => track.notes.filter((note) => (note.part || 0) === i).length), parts = $("studio-parts");
    if (!(this.part_ < Math.max(1, track.parts.length))) this.part_ = counts.length ? counts.indexOf(Math.max(...counts)) : 0;
    parts.hidden = track.parts.length < 2;
    parts.replaceChildren(...track.parts.map((part, i) => el("button", {type: "button", ariaPressed: i === this.part_, onclick: () => { this.part_ = i; this.draw(); }, textContent: `${part.drums ? t("studio.part_drums") : part.name || t("studio.part", {n: i + 1})} · ${counts[i]}`})));
    const drums = Boolean(track.parts[this.part_]?.drums), {state} = this.entry(track.song);
    $("studio-roll").classList.toggle("drums", drums);
    this.roll.emptyText = t("studio.no_notes_yet");
    this.roll.load({notes: track.parts.length > 1 ? track.notes.filter((note) => (note.part || 0) === this.part_) : track.notes, color: track.color, drums, peaks: track.peaks, sections: sectionSpans(state.sections, this.duration)});
    this.tools();
  }

  /** Which buttons can be used now, and what the line beside the name says. */
  tools() {
    const track = this.detail;
    if (!track) return;
    const {state} = this.entry(track.song), busy = state.status === "running" || state.job?.status === "running", saved = track.from === "model", some = Boolean(track.notes?.length);
    $("studio-transcribe").disabled = busy || !$("studio-midi-model").value;
    $("studio-lyrics-run").disabled = busy || !$("studio-lyrics-model").value;
    $("studio-save-notes").disabled = !track.dirty || !saved; $("studio-save-notes").title = saved ? "" : t("studio.score_not_saved");
    $("studio-revert").hidden = !(track.edited || track.dirty) || !saved;
    $("studio-export-midi").disabled = $("studio-notes-track").disabled = !some; $("studio-export-abc").hidden = !track.abc;
    for (const button of $("studio-listen").children) { button.ariaPressed = (button.dataset.listen === "midi") === this.listen; button.disabled = !some; }
    const reason = readiness(Object.fromEntries(this.transcribers().map((model) => [model.id, model])), state.engine), note = [];
    if (some) note.push(track.model ? t("studio.notes_from", {model: track.model, count: track.notes.length}) : t("studio.sub_notes", {count: track.notes.length}));
    else if (reason) note.push(t(readinessKey(reason, "midi")));
    if (track.dirty) note.push(t("studio.unsaved")); else if (track.edited) note.push(t("studio.edited")); else if (track.voiced && saved) note.push(t("studio.vocal_filtered", {kept: track.voiced.kept, total: track.voiced.notes}));
    $("studio-detail-note").textContent = note.join(" · ");
  }

  setFollow(on) { this.roll.follow = on; $("studio-follow").ariaPressed = on; this.roll.draw(); }

  notesChanged() {
    const track = this.detail;
    if (!track) return;
    // The roll holds one part; it goes back among the others.
    for (const note of this.roll.notes) { note.part = this.part_ || 0; note.velocity ??= 100; }
    track.notes = track.parts.length > 1 ? [...track.notes.filter((note) => (note.part || 0) !== this.part_), ...this.roll.notes].sort((a, b) => a.time - b.time) : this.roll.notes;
    track.dirty = true;
    this.tools();
  }

  async saveNotes() {
    const track = this.detail;
    try {
      const result = await request(`/api/sessions/${track.song}/stems/${track.name}/notes`, {parts: editedParts(track.notes, track.parts.length)});
      Object.assign(track, {parts: result.parts || track.parts, dirty: false, edited: true, midi: null});
      this.editor.say(t("studio.notes_saved"));
      this.tools();
      if (this.played(track).length) await this.putNotes();
    } catch (error) { this.editor.fail(error); }
  }

  async revert() {
    const track = this.detail;
    if (!await confirmed(t("studio.revert_confirm"))) return;
    try {
      if (track.edited) await request(`/api/sessions/${track.song}/stems/${track.name}/notes`, {revert: true});
      Object.assign(track, {notes: null, dirty: false});
      await this.show();
      this.editor.say(t("studio.notes_reverted"));
    } catch (error) { this.editor.fail(error); }
  }

  async transcribe() {
    const track = this.detail, model = $("studio-midi-model").value;
    if (track.dirty && !await confirmed(t("studio.discard_edits"))) return;
    if (model !== "sheetsage2") { track.dirty = false; await this.job("notes", {model}); return; }
    this.editor.say(t("studio.transcribing"), true); $("studio-transcribe").disabled = true;
    try {
      const result = await request(`/api/sessions/${track.song}/stems/${track.name}/score`, {});
      Object.assign(track, {abc: result.abc || null, notes: stemNotes(result).map((note) => ({...note, velocity: 100, part: 0})), parts: [], from: "score", dirty: false});
      this.editor.say(track.notes.length ? "" : t("studio.no_notes"));
      if (this.detail === track) this.draw();
    } catch (error) { this.editor.fail(error); this.tools(); }
  }

  /** Have a model listen to the stem: for its `notes` or its `lyrics`. */
  async job(what, body) {
    const {song, name} = this.detail;
    try {
      await request(`/api/sessions/${song}/stems/${name}/${what}`, body);
      this.entry(song).busy = {kind: what === "notes" ? "midi" : "asr"};
      await this.refresh(song);
    } catch (error) { this.editor.fail(error); }
  }

  save(kind) {
    const track = this.detail, {name: title} = this.clip.source, give = (data, type, ending) => this.editor.give(URL.createObjectURL(new Blob([data], {type})), fileName(title, track.name, ending));
    if (kind === "abc") { give(track.abc, "text/vnd.abc", "abc"); return; }
    // The model's own file has every part it found.
    if (track.midi && !track.dirty && !track.edited) { this.editor.give(track.midi, fileName(title, track.name, "mid")); return; }
    give(writeMidi(track.notes, {drumParts: new Set(track.parts.flatMap((part, i) => part.drums ? [i] : []))}), "audio/midi", "mid");
  }

  // ---- notes that sound ----

  /** Each part of the notes with the instrument it is played on. */
  instruments(track) {
    const chosen = $("studio-instrument").value, count = Math.max(1, track.parts.length);
    return Array.from({length: count}, (_, part) => ({notes: count === 1 ? track.notes || [] : (track.notes || []).filter((note) => (note.part || 0) === part), instrument: track.parts[part]?.drums ? "drums" : count > 1 ? instrumentFor(track.derived?.from || track.name, track.parts[part]) : chosen}));
  }
  audition(pitch) {
    const {playback} = this.editor;
    playback.start(); playback.context.resume();
    if (this.bus?.context !== playback.context) { this.bus = new GainNode(playback.context, {gain: 0.8}); this.bus.connect(playback.context.destination); }
    audition(playback.context, this.bus, this.detail.parts[this.part_]?.drums ? "drums" : $("studio-instrument").value, pitch);
  }

  /** Hear the notes as they are now instead of the recording. */
  setListen(on) { this.listen = Boolean(on && this.detail?.notes?.length); this.editor.hear?.(); this.tools(); this.playNotes(); }
  playNotes() {
    const {playback} = this.editor, on = this.listen && playback?.playing;
    if (!on) { this.player?.stop(); this.player = null; this.out?.disconnect(); this.out = null; return; }
    if (this.player) return;
    const {context} = playback;
    this.out = new GainNode(context, {gain: 0.8}); this.out.connect(playback.desk.master);
    this.player = new NotePlayer(context, this.out);
    const late = () => context.outputLatency || context.baseLatency || 0;
    this.player.start(() => this.position(), (second) => context.currentTime - late() + (this.clip ? (playedAt(this.clip, second * RATE - (this.clip.from || 0)) - playedAt(this.clip, this.position() * RATE - (this.clip.from || 0))) / RATE : second - this.position()), () => {
      const {clip} = this, {time} = playback;
      return clip && time >= clip.start - RATE / 4 && time < endOf(clip) ? this.instruments(this.detail) : [];
    });
  }

  /** The clips of a project that play the notes of a stem. */
  played({song, name}) { return this.editor.project.clips.filter(({source}) => source.notes?.song === song && source.notes.stem === name); }

  /** Play the notes on an instrument into a file, and put that on a track of its own, or in place of the last one. */
  async putNotes() {
    const {editor} = this, track = this.detail, {clip} = this, button = $("studio-notes-track");
    button.disabled = true;
    editor.say(t("studio.rendering"), true);
    try {
      const context = new OfflineAudioContext(2, clip.source.length, RATE);
      for (const {notes, instrument} of this.instruments(track)) for (const note of notes) voice(context, instrument, note, note.time, (note.velocity ?? 100) / 127).connect(context.destination);
      const sound = await context.startRendering(), channels = [sound.getChannelData(0), sound.getChannelData(1)], peak = channels.reduce((most, data) => data.reduce((a, v) => Math.max(a, Math.abs(v)), most), 0);
      if (peak > 0.95) for (const data of channels) for (let i = 0; i < data.length; i++) data[i] *= 0.95 / peak;
      const name = `${trackLabel(track.name)} · MIDI`, url = await editor.upload(new File([encodeWav(channels, RATE)], `${name}.wav`), "wav"), source = {kind: "audio", url, name, length: clip.source.length, notes: {song: track.song, stem: track.name}};
      const before = this.played(track);
      let next = editor.project;
      if (before.length) for (const {id} of before) next = swap(next, id, source);
      else {
        const {id, link, track: home, source: was, off, volume, keys, ...more} = clipOf(next, clip.id), put = place(next, source, {...more});
        next = setClips(put.project, new Set([id]), {off: true});
        if (onTrack(next, put.clip.track).length === 1) next = {...next, tracks: next.tracks.map((one) => one.id === put.clip.track ? {...one, name} : one)};
      }
      editor.commit(next, t("project.note.add"));
      if (this.listen) this.setListen(false);
      editor.say("");
    } catch (error) { editor.fail(error); }
    this.tools();
  }

  /** The playhead has moved. */
  moved() {
    if (!this.detail) return;
    this.roll.draw();
    const lines = this.detail.lyrics?.lines, index = lines?.length ? currentLine(lines, this.position()) : -1;
    if (index === this.line) return;
    this.line = index;
    [...$("studio-lyrics-lines").children].forEach((row, i) => row.classList.toggle("now", i === index));
    $("studio-lyrics-lines").children[index]?.scrollIntoView({block: "nearest"});
  }

  words() {
    const {lyrics, song} = this.detail, lines = lyrics?.lines || [], {state} = this.entry(song), reason = readiness(state.tools?.asr, state.engine);
    this.line = -1;
    $("studio-lyrics-lines").replaceChildren(...lines.length ? lines.map((line) => el("li", {onclick: () => this.seek(line.start + 0.01)}, el("time", {textContent: clock(Math.floor(line.start))}), el("span", {textContent: line.text}))) : [el("li", {}, el("span", {className: "studio-fine", textContent: t(reason ? readinessKey(reason, "asr") : "studio.lyrics_empty")}))]);
    $("studio-lyrics-clips").disabled = !lines.length; $("studio-lyrics-use").disabled = !lines.length || !usable(state.tools?.svs).length;
    this.moved();
  }

  // ---- a new voice, or new words ----

  async openVoice(clip, kind, words = null) {
    const {id, stem} = clip.source, {state} = this.entry(id), models = state.tools?.[kind], note = $("studio-voice-note"), reason = readiness(models, state.engine), songs = $("studio-voice-song");
    this.voice = {id, stem, kind};
    $("studio-voice-title").textContent = t(kind === "svs" ? "studio.menu_sing" : "studio.menu_convert");
    $("studio-voice-intro").textContent = t(kind === "svs" ? "studio.voice_intro_svs" : "studio.voice_intro_svc");
    // SoulX-Singer comes first: it keeps the timing of the vocal over a whole song in one pass.
    offer($("studio-voice-model"), models, usable(models).find(([, model]) => /soulx/.test(model.family || ""))?.[0]);
    $("studio-voice-run").disabled = Boolean(reason); note.textContent = reason ? t(readinessKey(reason, kind)) : "";
    songs.replaceChildren(new Option(t("studio.voice_upload_option"), "upload"));
    $("studio-voice-lyrics-row").hidden = $("studio-voice-reference-lyrics-row").hidden = kind !== "svs"; $("studio-voice-pitch").value = "0";
    $("studio-voice").showModal();
    try {
      for (const song of (await request("/api/sessions?offset=0&source=1")).sessions || []) if (song.id !== id && song.status === "complete") songs.add(new Option(song.title || song.id.slice(0, 8), song.id));
      // The first recent song with a vocal stem is the likely voice to copy.
      for (const option of [...songs.options].slice(1, 12)) if (await this.sings(option.value)) { songs.value = option.value; break; }
      if (kind === "svs") {
        const song = await request(`/api/sessions/${id}`), own = song.options?.lyrics || song.song?.lyrics;
        if (!words && !own) words = lyricsText((await request(`/api/sessions/${id}/stems/${stem}/lyrics`).catch(() => null))?.lines);
        $("studio-voice-lyrics").value = words || own || "";
      }
    } catch (error) { note.textContent = error.message; }
    await this.showReference();
  }
  async sings(id) { const state = await request(`/api/sessions/${id}/stems`).catch(() => ({})); return state.status === "complete" && state.stems.some(({name}) => name === "vocals"); }
  async showReference() {
    const song = $("studio-voice-song").value, upload = song === "upload", note = $("studio-voice-note");
    $("studio-voice-upload-row").hidden = !upload; $("studio-voice-reference-lyrics").placeholder = upload ? "" : t("studio.voice_reference_lyrics_hint");
    if (note.dataset.stems) { note.textContent = ""; delete note.dataset.stems; }
    if (!upload && !await this.sings(song) && $("studio-voice-song").value === song) { note.textContent = t("studio.voice_needs_stems"); note.dataset.stems = "1"; }
  }
  async runVoice() {
    const note = $("studio-voice-note"), {id, stem, kind} = this.voice, song = $("studio-voice-song").value, words = $("studio-voice-reference-lyrics").value.trim(), body = {model: $("studio-voice-model").value, pitch_shift: Number($("studio-voice-pitch").value) || 0};
    try {
      if (song === "upload") {
        const [file] = $("studio-voice-file").files;
        if (!file) { note.textContent = t("studio.voice_choose_file"); return; }
        note.textContent = t("studio.voice_uploading");
        body.reference = {upload: (await request(`/api/sessions/${id}/stems/references`, null, {method: "POST", body: file})).upload, ...kind === "svs" && {lyrics: words}};
      } else body.reference = {song, track: "vocals", ...kind === "svs" && words && {lyrics: words}};
      if (kind === "svs") body.lyrics = $("studio-voice-lyrics").value;
      await request(`/api/sessions/${id}/stems/${stem}/${kind === "svs" ? "sing" : "convert"}`, body);
      $("studio-voice").close();
      this.entry(id).busy = {kind};
      await this.refresh(id);
    } catch (error) { note.textContent = error.message; }
  }

  close() {
    this.closed = true;
    for (const {timer} of this.songs.values()) clearTimeout(timer);
    this.listen = false; this.player?.stop(); this.detail = null; this.node.hidden = true;
    if ($("studio-voice").open) $("studio-voice").close();
  }
}
