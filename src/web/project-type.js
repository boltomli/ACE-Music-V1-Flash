// Writing on the picture: a text is changed where it stands. The picture shows what is written; over
// it lies a field with the same letters, unseen, that has the cursor.
import {t} from "/i18n.js";
import {clipOf, endOf, trackOf} from "/project-edit.js";
import {fontOf, styleOf} from "/project-text.js";

export class Typing {
  constructor(editor) {
    this.editor = editor;
    this.field = Object.assign(document.createElement("textarea"), {className: "project-type", hidden: true, spellcheck: false, dir: "auto", ariaLabel: t("project.text")});
    editor.stage.append(this.field);
    this.field.oninput = () => {
      const {project} = editor, {id, field} = this;
      editor.commit({...project, clips: project.clips.map((clip) => clip.id === id ? {...clip, source: {...clip.source, text: field.value}} : clip)}, t("project.note.text"), `text ${id}`);
    };
    this.field.onkeydown = (event) => { if (event.key === "Escape" && !event.isComposing) { event.preventDefault(); this.close(); editor.root.focus({preventScroll: true}); } event.stopPropagation(); };
    this.field.onblur = () => this.close();
  }

  /** Begin with a text that is there at the playhead, or show it first. */
  open(id) {
    const {editor} = this, clip = clipOf(editor.project, id), {time} = editor.playback;
    if (clip?.source.kind !== "text" || trackOf(editor.project, clip.track).locked) return false;
    editor.endTrial();
    if (editor.playback.playing || editor.shuttle) editor.halt();
    if (!editor.selected.has(id) || editor.selected.size > 1) editor.select(new Set([id]));
    // While it comes in or goes out it is not where it will stand.
    const from = clip.start + (clip.fadeIn || 0), to = endOf(clip) - (clip.fadeOut || 0) - 1;
    if (time < from || time > to) editor.seek(Math.max(clip.start, Math.min(from, to)));
    this.id = id; this.field.value = clip.source.text; this.field.hidden = false;
    editor.paint(); this.field.focus({preventScroll: true}); this.field.select();
    return true;
  }
  close() { if (!this.id) return; this.id = null; this.field.hidden = true; this.editor.redraw(); this.editor.panel.facts(); }

  /** Lay the field over its text, which has just been drawn. */
  place() {
    if (!this.id) return;
    const {editor, field} = this, {canvas, screen} = editor, clip = clipOf(editor.project, this.id), box = screen.boxes?.find((one) => one.id === this.id);
    if (!clip || !box) { this.close(); return; }
    const style = styleOf(clip), scale = canvas.clientWidth / screen.width, size = style.size * Math.min(screen.width, screen.height), grown = box.width / Math.max(1, box.own), align = clip.source.align || "center", wide = screen.width * 0.86 + 2, pad = size * (style.plate ? 0.42 : 0.6), high = size * (style.leading || 1.28);
    // The lines are as wide as they may become; the page of the text is as wide as they are.
    const middle = align === "center" ? 0 : (align === "left" ? -1 : 1) * (box.own / 2 - pad - wide / 2);
    const s = Math.sin(box.angle), c = Math.cos(box.angle), by = grown * scale;
    Object.assign(field.style, {left: `${canvas.offsetLeft + (box.x + middle * grown * c) * scale}px`, top: `${canvas.offsetTop + (box.y + middle * grown * s) * scale}px`, width: `${wide}px`, height: `${box.height / grown}px`, padding: `${pad - (high - size) / 4}px 0 0`,
      transform: `translate(-50%,-50%) rotate(${box.angle}rad) scale(${by})`, font: fontOf(style, size), lineHeight: `${high}px`, letterSpacing: `${(style.spacing || 0) * size}px`, textAlign: align});
  }
}
