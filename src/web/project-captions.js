// The captions of a project: what is said in its clips, written down by a model on this computer.
import {addTrack, place, remove} from "/project-edit.js";
import {captionClips, spoken} from "/project-hear.js";
import {language as shown, serverText, t} from "/i18n.js";
import {LINES, decoded, readLines} from "/project-lines.js";
import {readiness, readinessKey} from "/studio.js";

const DESKTOP = new URLSearchParams(globalThis.location?.search).get("client") === "desktop";
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };

/** The languages whose words the aligner can place in time, as the model names them. */
const LANGUAGES = {Chinese: "zh", Cantonese: "yue", English: "en", Japanese: "ja", Korean: "ko", French: "fr", German: "de", Italian: "it", Portuguese: "pt", Russian: "ru", Spanish: "es"};

export class Captions {
  constructor(editor) { Object.assign(this, {editor, clear: true, language: "", busy: null}); }

  /** The part of the texts that makes captions. */
  section() {
    const {busy} = this, names = new Intl.DisplayNames([shown], {type: "language"}), box = el("div", {className: "project-captions"});
    if (busy) box.append(el("p", {className: "hint", textContent: t("project.captions.listening")}), el("progress"), el("button", {type: "button", className: "project-add", textContent: t("project.captions.stop"), onclick: () => busy.abort()}));
    else {
      const pick = el("select", {ariaLabel: t("project.captions.language"), onchange: () => { this.language = pick.value; }}, new Option(t("project.captions.auto"), ""), ...Object.entries(LANGUAGES).map(([name, code]) => new Option(names.of(code), name)));
      pick.value = this.language;
      const clear = el("input", {type: "checkbox", checked: this.clear, onchange: () => { this.clear = clear.checked; }});
      box.append(el("div", {className: "project-choice"}, el("span", {textContent: t("project.captions.language")}), pick), el("label", {className: "check"}, clear, el("span", {textContent: t("project.captions.clear")})),
        el("div", {className: "project-row"}, ...["speech", "lyrics"].map((what) => el("button", {type: "button", className: "quiet", textContent: t(`project.captions.${what}`), onclick: () => this.make(what)})), el("button", {type: "button", className: "quiet", textContent: t("project.captions.import"), onclick: () => this.choose()})));
    }
    if (this.missing) box.append(el("p", {className: "hint", textContent: this.missing}), ...DESKTOP ? [el("button", {type: "button", className: "project-add", textContent: t("project.captions.model"), onclick: () => location.assign("/__desktop/setup?task=studio")})] : []);
    return box;
  }
  redraw() { const {panel} = this.editor; if (panel.tab === "text") panel.shelf(); }

  /** Write down what is said, or with "lyrics" what is sung, in all clips or in some. */
  async make(what, clips = null) {
    const {editor} = this;
    if (this.busy) return;
    const abort = this.busy = new AbortController(), {signal} = abort, address = `/api/projects/${editor.id}/captions`, job = crypto.randomUUID().replaceAll("-", "");
    const ask = async (body) => { const answer = await fetch(address, body && {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json"}}), data = await answer.json(); if (!answer.ok) throw new Error(serverText(data.error)); return data; };
    this.missing = null; this.redraw(); editor.say(t("project.captions.listening"), true);
    try {
      const {models, engine} = await ask(), reason = readiness(models, engine);
      if (reason) { this.missing = t(readinessKey(reason, "asr")); editor.say(this.missing); return; }
      const sound = await spoken(editor.project, editor.sounds, {sung: what === "lyrics", clips, signal});
      if (!sound) { editor.say(t("project.captions.none")); return; }
      const file = new URLSearchParams((await editor.upload(sound, "wav")).split("?")[1]).get("file");
      signal.throwIfAborted();
      signal.addEventListener("abort", () => ask({cancel: job}).catch(() => {}));
      editor.say(t("project.captions.listening"), true);
      const {lines} = await ask({file, job, what, ...this.language && {language: this.language}});
      signal.throwIfAborted();
      if (!lines.length) { editor.say(t("project.captions.none")); return; }
      this.put(lines);
    } catch (error) { if (signal.aborted) editor.say(""); else editor.fail(error); } finally { this.busy = null; this.redraw(); }
  }

  /** Take the lines out of a file of captions. */
  choose() { const picker = el("input", {type: "file", accept: LINES.map((ending) => `.${ending}`).join(), onchange: () => { const [file] = picker.files; if (file) this.read(file, this.clear).catch((error) => this.editor.fail(error)); }}); picker.click(); }
  async read(file, clear = false) {
    const lines = file.size > 8e6 ? [] : readLines(decoded(new Uint8Array(await file.arrayBuffer())));
    if (!lines.length) { this.editor.say(t("project.captions.unreadable", {name: file.name})); return; }
    this.put(lines, clear);
  }

  put(lines, clear = this.clear) {
    const {editor} = this, old = new Set(clear ? editor.project.clips.filter(({source}) => source.caption).map(({id}) => id) : []), rows = new Set(editor.project.clips.filter(({id}) => old.has(id)).map(({track}) => track));
    let next = old.size ? remove(editor.project, old) : editor.project;
    // A track that held nothing but the older captions goes with them.
    next = {...next, tracks: next.tracks.filter(({id}) => !rows.has(id) || next.clips.some(({track}) => track === id))};
    const made = addTrack(next, "text", {name: t("project.captions.track")});
    next = made.project;
    for (const {source, ...where} of captionClips(lines)) next = place(next, source, {...where, track: made.track.id}).project;
    editor.commit(next, t("project.captions"));
    editor.say(t("project.captions.done", {count: lines.length}));
  }
}
