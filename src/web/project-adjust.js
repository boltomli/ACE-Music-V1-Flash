// The colors of what is selected: its filter and its adjustments, and the color that is taken out
// of a picture, which a person picks on the picture itself.
import {t} from "/i18n.js";
import {ADJUST, ADJUSTED, FILTERED, FILTERS, newChroma} from "/project-color.js";
import {clipOf} from "/project-edit.js";

const el = (tag, set = {}, ...children) => { const node = Object.assign(document.createElement(tag), set); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
const part = (value) => `${Math.round(value * 100)}%`;
/** Everything these pages set, for giving it to other clips or taking it back. */
export const COLORS = ["filter", ...Object.keys(ADJUSTED)];

/** The filter and the adjustments. `clip` is the first of what is selected; a change goes to all of it. */
export function colorFacts(panel, clip) {
  const {editor} = panel, now = () => clipOf(editor.project, clip.id), {filter} = clip;
  const row = (name) => { const [min, max, usual] = ADJUSTED[name], most = min < usual ? 50 : 100; return panel.moving(clip, name, t(`project.${name}`), {min, max, reset: usual, shown: (value) => String(Math.round((value - usual) / (max - usual) * most) || 0)}); };
  const set = filter || Object.entries(ADJUSTED).some(([name, [, , usual]]) => clip.keys?.[name] || (clip[name] ?? usual) !== usual), effect = clip.source.kind === "effect";
  return [
    panel.group(t("project.filter"), panel.pick(t("project.filter.kind"), filter?.id || "", [["", t("project.mask.none")], ...Object.keys(FILTERS).map((id) => [id, t(`project.filter.${id}`)])], (id) => editor.change({filter: id ? {id, amount: now().filter?.amount ?? FILTERED} : undefined})),
      filter ? panel.slider(t("project.effect.amount"), filter.amount ?? FILTERED, {reset: FILTERED, shown: part, on: (amount) => editor.change({filter: {...now().filter, amount}}, "filter")}) : null),
    ...Object.entries(ADJUST).map(([group, names]) => panel.group(t(`project.adjust.${group}`), ...names.map(row))),
    set ? el("div", {className: "project-row"}, panel.act(t("project.reset"), () => editor.plain(COLORS)), effect ? null : panel.act(t("project.all"), () => editor.spread(COLORS))) : null,
  ].filter(Boolean);
}

/** The color that is taken out of the picture: a green wall goes, and what lies below is seen. */
export function chromaFacts(panel, clip) {
  const {editor} = panel, {chroma} = clip, put = (change, merge) => editor.change({chroma: {...newChroma(), ...clipOf(editor.project, clip.id).chroma, ...change}}, merge && `chroma ${merge}`);
  const pick = panel.act(t("project.chroma.pick"), () => editor.pick(clip.id, (color) => put({color}))), color = el("input", {type: "color", value: chroma?.color || "#00ff00", ariaLabel: t("project.text.color")});
  color.onchange = () => put({color: color.value});
  const row = (name, reset) => panel.slider(t(`project.chroma.${name}`), chroma[name] ?? 0, {reset, shown: part, on: (value) => put({[name]: value}, name)});
  return panel.more("chroma", t("project.chroma"), Boolean(chroma), el("div", {className: "project-choice"}, el("div", {className: "project-row"}, pick), color),
    ...chroma ? [row("strength", 0.4), row("feather", 0.1), row("shadow", 0), el("div", {className: "project-row"}, panel.act(t("project.reset"), () => editor.change({chroma: undefined})))] : [el("p", {className: "hint", textContent: t("project.chroma.hint")})]);
}

/** Takes a color from the picture: `shown` is drawn meanwhile, and a drop beside the pointer has the color under it. */
export class Dropper {
  constructor(editor) { this.editor = editor; this.node = el("i", {className: "project-drop", hidden: true}); editor.stage.append(this.node); editor.canvas.addEventListener("pointermove", (event) => this.move(event)); editor.canvas.addEventListener("pointerleave", () => { this.node.hidden = true; }); }
  start(shown, on) { this.on = on; this.shown = shown; this.editor.canvas.style.cursor = "crosshair"; this.editor.redraw(); }
  stop() { this.on = this.shown = null; this.node.hidden = true; this.editor.canvas.style.cursor = ""; this.editor.redraw(); }
  move(event) {
    if (!this.on) return;
    const {offsetLeft, offsetTop} = this.editor.canvas;
    Object.assign(this.node.style, {left: `${offsetLeft + event.offsetX}px`, top: `${offsetTop + event.offsetY}px`, background: this.at(event)}); this.node.hidden = false;
  }
  /** The color of a few pixels around the pointer, so that one grain does not decide. */
  at({offsetX, offsetY}) {
    const {canvas, screen: {gl}} = this.editor, x = Math.round(offsetX / canvas.clientWidth * canvas.width), y = canvas.height - Math.round(offsetY / canvas.clientHeight * canvas.height), data = new Uint8Array(5 * 5 * 4), sum = [0, 0, 0];
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(Math.max(0, Math.min(canvas.width - 5, x - 2)), Math.max(0, Math.min(canvas.height - 5, y - 2)), 5, 5, gl.RGBA, gl.UNSIGNED_BYTE, data);
    data.forEach((value, i) => { if (i % 4 < 3) sum[i % 4] += value; });
    return `#${sum.map((value) => Math.round(value / 25).toString(16).padStart(2, "0")).join("")}`;
  }
  take(event) { const {on} = this, color = this.at(event); this.stop(); on(color); }
}
