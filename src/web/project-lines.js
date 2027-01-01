// Captions as a list: every line of a track under the other with its time, to be read, changed,
// parted and joined; and as files, which other programs write and read.
import {t} from "/i18n.js";
import {clock} from "/project-lanes.js";
import {RATE, clipOf, endOf, onTrack, split} from "/project-edit.js";

const el = (tag, set = {}, ...children) => { const node = Object.assign(document.createElement(tag), set); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
/** The endings of the files that can be read. */
export const LINES = ["srt", "vtt", "lrc", "ass"];

// ---- files ----

const seconds = (text) => { const found = /(?:(\d+):)?(\d+):(\d+)(?:[.,:](\d+))?/.exec(text) || [], [, hours = 0, minutes = 0, whole = 0, part = "0"] = found; return hours * 3600 + minutes * 60 + Number(whole) + Number(`0.${part}`); };
/** The text of a file in one of the encodings that these files come in. */
export function decoded(bytes) {
  const wide = {"255,254": "utf-16le", "254,255": "utf-16be"}[bytes.slice(0, 2).join()];
  if (wide) return new TextDecoder(wide).decode(bytes);
  try { return new TextDecoder("utf-8", {fatal: true}).decode(bytes); } catch { return new TextDecoder("gb18030").decode(bytes); }
}
/** The lines of an SRT, WebVTT, LRC or ASS file, in order: {start, end, text} with seconds. */
export function readLines(text) {
  const found = [], rows = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/), clean = (words) => words.replace(/\{\\[^}]*\}/g, "").replace(/<[^>\n]*>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").trim();
  if (rows.some((row) => row.includes("-->"))) {
    rows.forEach((row, i) => {
      if (!row.includes("-->")) return;
      const [start, end] = row.split("-->"), words = [];
      for (let k = i + 1; k < rows.length && rows[k].trim() && !rows[k].includes("-->"); k++) words.push(rows[k]);
      found.push({start: seconds(start), end: seconds(end), text: clean(words.join("\n"))});
    });
  } else if (rows.some((row) => /^Dialogue:/i.test(row))) {
    for (const row of rows) if (/^Dialogue:/i.test(row)) { const parts = row.split(","); found.push({start: seconds(parts[1]), end: seconds(parts[2]), text: clean(parts.slice(9).join(",").replace(/\\N/gi, "\n").replace(/\\h/g, " "))}); }
  } else {
    const shift = Number(/^\[offset:\s*([+-]?\d+)\]/im.exec(text)?.[1] || 0) / 1000;
    for (const row of rows) { const times = [...row.matchAll(/\[(\d+:\d+(?:[.:]\d+)?)\]/g)], words = clean(row.replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, "")); for (const [, time] of times) found.push({start: Math.max(0, seconds(time) - shift), end: Infinity, text: words}); }
  }
  found.sort((a, b) => a.start - b.start);
  // A line of an LRC lasts until the next one, also when that is empty.
  found.forEach((line, i) => { if (line.end === Infinity) line.end = Math.min(line.start + 8, found.slice(i + 1).find(({start}) => start > line.start)?.start ?? line.start + 4); });
  const out = [];
  // Two languages at one time are one line of two rows.
  for (const line of found) if (line.text && line.end > line.start) { const last = out.at(-1); if (last && line.start - last.start < 0.02) last.text += `\n${line.text}`; else out.push(line); }
  return out;
}
/** What of a project is captions or lyrics, in order. */
export const linesOf = (project) => {
  const rows = new Set(project.clips.filter(({source}) => source.kind === "text" && (source.caption || source.words)).map(({track}) => track)), seen = new Set(project.tracks.filter(({hidden}) => !hidden).map(({id}) => id));
  return project.clips.filter(({source, track, off}) => source.kind === "text" && !off && rows.has(track) && seen.has(track) && source.text.trim()).sort((a, b) => a.start - b.start);
};
const stamp = (samples, comma, hours = true) => { const ms = Math.round(samples / RATE * 1000), two = (value, size = 2) => String(value).padStart(size, "0"), minutes = Math.floor(ms / 60000); return `${hours ? `${two(Math.floor(minutes / 60))}:` : ""}${two(hours ? minutes % 60 : minutes)}:${two(Math.floor(ms / 1000) % 60)}${comma}${hours ? two(ms % 1000, 3) : two(Math.floor(ms % 1000 / 10))}`; };
/** The lines between two times as a file; its time begins with the film's. */
export function writeLines(project, kind = "srt", {from = 0, to = Infinity} = {}) {
  const list = linesOf(project).filter((clip) => clip.start < to && endOf(clip) > from).map((clip) => ({start: Math.max(0, clip.start - from), end: Math.min(to, endOf(clip)) - from, text: clip.source.text.trim()}));
  if (kind === "lrc") return `${list.map(({start, end, text}, i) => `[${stamp(start, ".", false)}]${text.replace(/\s*\n\s*/g, " ")}${list[i + 1]?.start - end < RATE ? "" : `\n[${stamp(end, ".", false)}]`}`).join("\n")}\n`;
  return list.map(({start, end, text}, i) => `${i + 1}\n${stamp(start, ",")} --> ${stamp(end, ",")}\n${text.replace(/\n{2,}/g, "\n")}\n`).join("\n");
}

// ---- changes ----

const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/;
const written = (project, texts) => ({...project, clips: project.clips.map((clip) => texts.has(clip.id) ? {...clip, source: {...clip.source, ...texts.get(clip.id)}} : clip)});
/** Part a line at a place of its text; the time is shared by how much is said on either side. Gives the project and the new line. */
export function partLine(project, id, at) {
  const clip = clipOf(project, id), {text, words} = clip.source, a = text.slice(0, at).trim(), b = text.slice(at).trim();
  if (!a || !b) return {project, id: null};
  const told = a.split(/\s+/).join("").length, time = clip.start + Math.round(clip.length * told / (told + b.split(/\s+/).join("").length));
  // Where the words are known, the cut lies on the first word of the second half.
  let place = 0;
  const first = words?.find(([, word]) => { const found = text.toLowerCase().indexOf(String(word).trim().toLowerCase(), place); if (found < 0) return false; place = found + String(word).trim().length; return found >= at; }), cut = first && clip.start + first[0] - (clip.from || 0);
  const {project: next, right} = split(project, cut > clip.start && cut < endOf(clip) ? cut : time, new Set([id]));
  const [other] = right;
  if (!other) return {project, id: null};
  const mine = (test) => words && {words: words.filter(([when]) => test(when - (clip.from || 0) < clipOf(next, id).length))};
  return {project: written(next, new Map([[id, {text: a, ...mine((before) => before)}], [other, {text: b, ...mine((before) => !before)}]])), id: other};
}
/** Join a line to the one before it. */
export function joinLine(project, id) {
  const clip = clipOf(project, id), row = onTrack(project, clip.track).filter(({source}) => source.kind === "text"), last = row[row.indexOf(clip) - 1];
  if (!last) return {project, id: null};
  const a = last.source.text.trimEnd(), b = clip.source.text.trimStart(), text = `${a}${!a || !b || WIDE.test(a.at(-1)) && WIDE.test(b[0]) ? "" : " "}${b}`;
  const words = (last.source.words || clip.source.words) && [...last.source.words || [], ...(clip.source.words || []).map(([when, word]) => [when - (clip.from || 0) + clip.start - last.start + (last.from || 0), word])];
  const next = written({...project, clips: project.clips.filter((one) => one !== clip)}, new Map([[last.id, {text, ...words && {words}}]]));
  return {project: {...next, clips: next.clips.map((one) => one.id === last.id ? {...one, length: endOf(clip) - last.start} : one)}, id: last.id, at: text.length - b.length};
}
const plain = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const findIn = (text, wanted) => wanted ? [...text.matchAll(new RegExp(plain(wanted), "gi"))].length : 0;
/** Put other words in the place of some, in the lines `ids`. */
export function replaceIn(project, ids, wanted, other) {
  return written(project, new Map(project.clips.filter(({id, source}) => ids.has(id) && findIn(source.text, wanted)).map(({id, source}) => { const {words} = source; return [id, {text: source.text.replace(new RegExp(plain(wanted), "gi"), () => other), ...words && {words: words.map(([when, word]) => [when, word.replace(new RegExp(plain(wanted), "gi"), () => other)])}}]; })));
}

// ---- the list ----

/** The page with the lines of a clip's track. Enter parts a line at the cursor, Backspace at its start joins it to the one before. */
export function lineFacts(panel, clip) {
  const {editor} = panel, list = el("div", {className: "project-lines"}), look = panel.search ||= {wanted: "", other: ""};
  const rows = () => onTrack(editor.project, clip.track).filter(({source}) => source.kind === "text"), fields = new Map();
  const commit = (project, merge) => editor.commit(project, t("project.note.text"), merge);
  const grow = CSS.supports("field-sizing", "content") ? () => {} : (field) => { field.style.height = "auto"; field.style.height = `${field.scrollHeight}px`; };
  const go = (id, at) => { draw(); const field = fields.get(id); field?.focus(); if (at !== undefined) field?.setSelectionRange(at, at); };
  const row = (one) => {
    const field = el("textarea", {value: one.source.text, rows: 1, dir: "auto", ariaLabel: `${clock(one.start)} ${t("project.text")}`}), {id} = one;
    field.onfocus = () => { for (const [other, {parentElement: node}] of fields) node.toggleAttribute("data-on", other === id); if (!editor.selected.has(id) || editor.selected.size > 1) editor.select(new Set([id])); const now = clipOf(editor.project, id), {time} = editor.playback; if (now && (time < now.start || time >= endOf(now))) editor.seek(now.start); };
    field.oninput = () => { commit(written(editor.project, new Map([[id, {text: field.value}]])), `text ${id}`); grow(field); tell(); };
    field.onkeydown = (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      // What was parted or joined comes back too, which the field alone could not do.
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") { event.preventDefault(); editor.do(event.shiftKey ? "redo" : "undo"); go(id, field.selectionStart); return; }
      const {selectionStart: at, selectionEnd: to} = field, near = {ArrowUp: -1, ArrowDown: 1}[event.key];
      if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); const made = partLine(editor.project, id, at); if (made.id) { commit(made.project); go(made.id, 0); } }
      if (event.key === "Backspace" && !at && !to) { const made = joinLine(editor.project, id); if (made.id) { event.preventDefault(); commit(made.project); go(made.id, made.at); } }
      if (near && (near < 0 ? !at : at === field.value.length)) { const all = [...fields.values()], next = all[all.indexOf(field) + near]; if (next) { event.preventDefault(); next.focus(); } }
      if (event.key === "Escape") { event.preventDefault(); field.blur(); editor.root.focus({preventScroll: true}); }
    };
    fields.set(id, field);
    const node = el("div", {}, el("button", {type: "button", className: "figures", textContent: clock(one.start, 1), title: `${clock(one.start)} – ${clock(endOf(one))}`, onclick: () => { editor.select(new Set([id])); editor.seek(one.start); }}), field);
    node.toggleAttribute("data-on", editor.selected.has(id)); node.toggleAttribute("data-found", findIn(one.source.text, look.wanted) > 0);
    return node;
  };
  const count = el("span", {className: "hint"}), all = el("button", {type: "button", className: "quiet", textContent: t("project.lines.replace.all")});
  const tell = () => { const found = rows().reduce((sum, {source}) => sum + findIn(source.text, look.wanted), 0); count.textContent = look.wanted ? t("project.lines.found", {count: found}) : ""; all.disabled = !found; for (const [id, field] of fields) field.parentElement.toggleAttribute("data-found", findIn(clipOf(editor.project, id)?.source.text || "", look.wanted) > 0); };
  const draw = () => { fields.clear(); list.replaceChildren(...rows().map(row)); tell(); if (list.isConnected) fields.forEach(grow); };
  const wanted = el("input", {type: "text", value: look.wanted, placeholder: t("project.lines.find"), ariaLabel: t("project.lines.find")}), other = el("input", {type: "text", value: look.other, placeholder: t("project.lines.replace"), ariaLabel: t("project.lines.replace")});
  wanted.oninput = () => { look.wanted = wanted.value; tell(); list.querySelector("[data-found]")?.scrollIntoView({block: "nearest"}); };
  other.oninput = () => { look.other = other.value; };
  all.onclick = () => { commit(replaceIn(editor.project, new Set(rows().map(({id}) => id)), look.wanted, look.other)); draw(); };
  draw();
  requestAnimationFrame(() => { fields.forEach(grow); if (list.isConnected && !list.contains(document.activeElement)) list.querySelector("[data-on]")?.scrollIntoView({block: "nearest"}); });
  return [panel.more("find", t("project.lines.search"), Boolean(look.wanted), wanted, other, el("div", {className: "project-row"}, all, count)), list, el("p", {className: "hint", textContent: t("project.lines.hint")})];
}
