// The mixer: a strip for each sound track of a project beside each other, and one for all of them.
import {t} from "/i18n.js";
import {fromSlider, toSlider} from "/project-lanes.js";

const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
export const decibels = (value) => value <= 0.001 ? "−∞" : `${value >= 1 ? "+" : "−"}${Math.abs(20 * Math.log10(value)).toFixed(1)}`.replace("+0.0", "0.0").replace("−0.0", "0.0");

export class Mixer {
  constructor(editor) { this.editor = editor; this.node = el("div", {className: "project-mixer", hidden: true, role: "group", ariaLabel: t("project.mixer")}); this.strips = new Map(); }

  draw() {
    const {project} = this.editor;
    if (!project || this.held || this.shown === project.tracks && this.level === project.volume) return;
    this.shown = project.tracks; this.level = project.volume;
    const tracks = project.tracks.filter(({kind}) => kind === "sound"), solo = tracks.some((track) => track.solo), focus = this.node.contains(document.activeElement) && document.activeElement.dataset.key;
    this.strips.clear();
    this.node.replaceChildren(...tracks.map((track) => this.strip(track, solo)), this.strip(null));
    if (focus) this.node.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({preventScroll: true});
  }

  /** The strip of a track, or of the whole project. */
  strip(track, solo) {
    const {editor} = this, id = track?.id || "", name = track ? editor.panel.trackName(track) : t("project.volume.all"), value = (track ? track.volume : editor.project.volume) ?? 1;
    const put = (change, keep) => {
      const {project} = editor, next = track ? {...project, tracks: project.tracks.map((one) => one.id === id ? {...one, ...change} : one)} : {...project, ...change};
      if (keep) editor.commit(next, t("project.note.track")); else editor.hear(next);
    };
    const key = (node, what) => { node.dataset.key = `${id} ${what}`; return node; }, press = (text, on, title, act, className) => key(el("button", {type: "button", className, textContent: text, title, ariaLabel: `${name}: ${title}`, ariaPressed: Boolean(on), onclick: act}), text);
    const shown = el("output", {textContent: decibels(value)}), fader = key(el("input", {type: "range", className: "project-fader", min: 0, max: 1, step: 0.005, value: toSlider(value), ariaLabel: `${name}: ${t("project.volume")}`}), "fader");
    fader.oninput = () => { this.held = true; const volume = fromSlider(Number(fader.value)); shown.textContent = decibels(volume); put({volume}); };
    fader.onchange = () => { this.held = false; put({volume: fromSlider(Number(fader.value))}, true); };
    fader.ondblclick = () => { this.held = false; put({volume: 1}, true); };
    const meter = el("i"), parts = [el("div", {className: "project-fader-row"}, fader, el("span", {className: "project-level"}, meter)), shown];
    this.strips.set(id, meter);
    if (track) {
      const pan = key(el("input", {type: "range", min: -1, max: 1, step: 0.01, value: track.pan || 0, title: t("project.pan"), ariaLabel: `${name}: ${t("project.pan")}`}), "pan");
      pan.oninput = () => { this.held = true; put({pan: Number(pan.value)}); };
      pan.onchange = () => { this.held = false; put({pan: Number(pan.value)}, true); };
      pan.ondblclick = () => { this.held = false; put({pan: 0}, true); };
      parts.unshift(pan);
      parts.push(el("div", {className: "project-keys-row"}, press("M", track.mute, t("project.mute"), () => put({mute: !track.mute}, true), `tl-key${solo && !track.solo ? " silenced" : ""}`), press("S", track.solo, t("project.solo"), () => put({solo: !track.solo}, true), "tl-key solo")));
    }
    parts.push(el("button", {type: "button", className: "project-strip-name", textContent: name, title: name, disabled: !track, onclick: () => editor.select(new Set(), id)}));
    return el("div", {className: `project-strip${track ? "" : " all"}`}, ...parts);
  }

  meters() {
    if (this.node.hidden) return;
    const {playback} = this.editor;
    for (const [id, node] of this.strips) {
      const level = playback.playing ? playback.desk?.level(id || undefined) || 0 : 0, now = level <= 0.001 ? 0 : Math.max(0, 1 + 20 * Math.log10(level) / 54), next = Math.max(now, (node.level || 0) - 0.03);
      node.level = playback.playing ? next : 0;
      node.style.transform = `scaleY(${Math.min(1, node.level)})`; node.toggleAttribute("data-hot", level > 1);
    }
  }
}
