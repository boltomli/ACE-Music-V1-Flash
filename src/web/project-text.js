// Texts of a project: titles, captions and lyrics that light up word by word.
import {RATE, WRITES} from "/project-edit.js";

const FACES = {
  sans: '"Avenir Next","Segoe UI Variable Display","Segoe UI","PingFang SC","Hiragino Sans","Noto Sans",sans-serif',
  serif: '"Iowan Old Style","Palatino Linotype",Georgia,"Songti SC","Hiragino Mincho ProN","Noto Serif",serif',
  mono: 'ui-monospace,"SF Mono",Consolas,"PingFang SC",monospace',
};
/** Ways to write a text. `size` is a part of the shorter side of the frame. */
export const STYLES = {
  title: {size: 0.12, weight: 700, face: "sans", color: "#ffffff", shadow: 0.35},
  caption: {size: 0.05, weight: 600, face: "sans", color: "#ffffff", plate: "rgba(0,0,0,.62)"},
  outline: {size: 0.062, weight: 800, face: "sans", color: "#ffffff", outline: "#000000"},
  sing: {size: 0.07, weight: 700, face: "sans", color: "rgba(255,255,255,.45)", lit: "#ffffff", shadow: 0.45},
  neon: {size: 0.075, weight: 700, face: "sans", color: "#ff8f3f", lit: "#ffffff", shadow: 0.9, glow: "#ff8f3f"},
  serif: {size: 0.085, weight: 500, face: "serif", color: "#fffaf2", shadow: 0.35},
  type: {size: 0.048, weight: 500, face: "mono", color: "#e9f5ea", plate: "rgba(8,12,10,.7)"},
};
/** Words without spaces between them are cut by character. */
const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;

export const fontOf = (style, size) => `${style.italic ? "italic " : ""}${style.bold === undefined ? style.weight : style.bold ? 800 : 400} ${size}px ${FACES[style.face] || FACES.sans}`;
export const styleOf = (clip) => ({...STYLES[clip.source.style] || STYLES.title, ...clip.source.look});
/** How many of a line's words are sung `at` samples after the clip's start, or null for a text without times. */
export function sung(clip, at) {
  const {words} = clip.source;
  if (!words?.length) return null;
  const time = (clip.from || 0) + at;
  let count = 0;
  while (count < words.length && words[count][0] <= time) count++;
  return count;
}
const LETTERS = new Intl.Segmenter(undefined, {granularity: "grapheme"});
/** Letters of these scripts change with the ones beside them, so their words stay whole. */
const JOINED = /[\u0600-\u08ff\u0900-\u0dff\u0e00-\u0fff\u1000-\u109f\u1780-\u17ff]/;
/** The parts of a text that come one after the other: [part, index of its first character]. */
export const lettersOf = (part) => JOINED.test(part) ? [[part, 0]] : [...LETTERS.segment(part)].map(({segment, index}) => [segment, index]);
/** How far a text is written that comes or goes letter by letter: {kind, x} with x from 0 to 1, or null when it is all there. */
export function written(clip, at) {
  if (clip.fadeIn && at < clip.fadeIn && WRITES.includes(clip.enter)) return {kind: clip.enter, x: Math.max(0, at) / clip.fadeIn};
  if (clip.fadeOut && clip.length - at < clip.fadeOut && WRITES.includes(clip.leave)) return {kind: clip.leave, x: Math.max(0, clip.length - at) / clip.fadeOut};
  return null;
}
/** What tells one drawing of a text from another. */
export const textKey = (clip, at, height) => { const now = written(clip, at); return `${height} ${JSON.stringify(clip.source)} ${sung(clip, at)}${now ? ` ${now.kind} ${Math.round(now.x * 240)}` : ""}`; };

/** Break a text into lines no wider than `width`. Each line is a list of [piece, index of its first character]. */
export function wrap(text, width, measure) {
  const lines = [];
  let start = 0;
  for (const line of text.split("\n")) {
    const parts = [...line.matchAll(new RegExp(`${WIDE.source}|[^\\s\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef]+\\s*|\\s+`, "g"))].map((found) => [found[0], start + found.index]);
    let row = [], full = "";
    for (const part of parts) {
      if (row.length && measure((full + part[0]).trimEnd()) > width) { lines.push(row); row = []; full = ""; }
      row.push(part); full += part[0];
    }
    lines.push(row);
    start += line.length + 1;
  }
  return lines;
}

/** Paint a text as it is `at` samples after its clip's start, on a page just large enough. */
export function paintText(clip, at, width, height) {
  const style = styleOf(clip), size = style.size * Math.min(width, height), text = clip.source.text || " ";
  const page = Object.assign(document.createElement("canvas"), {width: 1, height: 1}), draw = page.getContext("2d");
  const font = fontOf(style, size);
  // Letters stand apart by a part of their size.
  const apart = `${(style.spacing || 0) * size}px`;
  draw.font = font; draw.letterSpacing = apart;
  const lines = wrap(text, width * 0.86, (part) => draw.measureText(part).width), widths = lines.map((line) => draw.measureText(line.map(([part]) => part).join("").trimEnd()).width);
  const high = size * (style.leading || 1.28), pad = size * (style.plate ? 0.42 : 0.6), align = clip.source.align || "center";
  page.width = Math.ceil(Math.max(...widths, 2) + pad * 2); page.height = Math.ceil(high * lines.length + pad * 2 - (high - size) / 2);
  const ready = (sheet) => { sheet.font = font; sheet.letterSpacing = apart; sheet.textBaseline = "middle"; sheet.lineJoin = "round"; sheet.textAlign = "left"; };
  ready(draw);
  if (style.plate) { draw.fillStyle = style.plate; draw.beginPath(); draw.roundRect(0, 0, page.width, page.height, size * 0.3); draw.fill(); }
  // The characters sung so far: words are found in the text one after the other.
  const count = sung(clip, at), words = clip.source.words || [];
  let lit = count === null ? 0 : -1;
  if (count) { let place = 0; for (let i = 0; i < count; i++) { const found = text.toLowerCase().indexOf(String(words[i][1]).trim().toLowerCase(), place); if (found >= 0) place = found + String(words[i][1]).trim().length; } lit = place; }
  // How much of the letter with this number is there: whole ones appear, or each one rises into its place.
  const now = written(clip, at), all = now && lines.flat().reduce((sum, [part]) => sum + lettersOf(part).length, 0), there = (n) => !now ? 1 : now.kind === "type" ? Number(n < Math.round(now.x * all)) : Math.min(1, Math.max(0, (now.x * (all + 3) - n) / 4));
  const put = (sheet, part, x, y, wide, bright) => {
    sheet.shadowColor = "transparent";
    if (style.outline) { sheet.strokeStyle = style.outline; sheet.lineWidth = size * (style.stroke ?? 0.16); sheet.strokeText(part, x, y); }
    if (style.shadow) { sheet.shadowColor = style.glow || `rgba(0,0,0,${style.shadow})`; sheet.shadowBlur = size * (style.glow ? 0.5 : 0.28); sheet.shadowOffsetY = style.glow ? 0 : size * 0.04; }
    sheet.fillStyle = bright ? style.lit : style.color;
    sheet.fillText(part, x, y);
    sheet.shadowColor = "transparent";
    if (style.under) sheet.fillRect(x, y + size * 0.48, wide, Math.max(1, size * 0.06));
  };
  // A letter that is only partly there is drawn beside and laid over: WebKit draws a text with a shadow in full.
  let number = 0, aside = null;
  const fade = (share, right, ...what) => {
    aside ||= Object.assign(document.createElement("canvas"), {width: page.width, height: page.height}).getContext("2d");
    aside.clearRect(0, 0, page.width, page.height); ready(aside); aside.direction = right ? "rtl" : "ltr"; put(aside, ...what);
    draw.globalAlpha = share; draw.drawImage(aside.canvas, 0, 0); draw.globalAlpha = 1;
  };
  lines.forEach((line, i) => {
    let x = align === "left" ? pad : align === "right" ? page.width - pad - widths[i] : (page.width - widths[i]) / 2;
    const base = pad + high * (i + 0.5) - (high - size) / 4;
    // Only what is lit or written part by part is drawn in parts. Arabic and Hebrew run from the right.
    const full = line.map(([part]) => part).join("").trimEnd(), right = /^\P{L}*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(full);
    draw.direction = right ? "rtl" : "ltr";
    if (right) x += widths[i];
    const letters = !now && count === null ? [[full, 0]] : now ? line.flatMap(([part, index]) => { const cut = lettersOf(part); return cut.map(([letter, k]) => [letter, index + k, draw.measureText(part.slice(0, k + letter.length)).width - draw.measureText(part.slice(0, k)).width]); }) : line;
    for (const [part, index, wide = draw.measureText(part).width] of letters) {
      if (right) x -= wide;
      const share = there(number++), y = base + (1 - share) ** 3 * size * 0.5;
      if (!share) { if (!right) x += wide; continue; }
      const what = [part, x, y, wide, lit >= 0 && count !== null && index < lit && style.lit];
      if (share < 1) fade(share, right, ...what); else put(draw, ...what);
      if (!right) x += wide;
    }
  });
  return page;
}

/**
 * Clips of lyrics out of a transcription with times in seconds, for a song that starts at `start`
 * and is played from `from` for `length` samples. A line stays until the next one, two seconds at most.
 */
export function lyricClips({lines = [], words = []}, {start = 0, from = 0, length = Infinity, style = "sing"} = {}) {
  const out = [];
  let w = 0;
  lines.forEach((line, i) => {
    const begin = Math.round(line.start * RATE), next = lines[i + 1] ? Math.round(lines[i + 1].start * RATE) : Infinity, end = Math.max(begin + RATE / 4, Math.min(next, Math.round(line.end * RATE) + 2 * RATE));
    const own = [];
    while (w < words.length && words[w].start < line.end - 0.001) { if (words[w].start >= line.start - 0.05) own.push([Math.max(0, Math.round(words[w].start * RATE) - begin), words[w].word]); w++; }
    if (end > next) return;                                   // two lines at one time: the later one is kept
    const a = Math.max(begin, from), b = Math.min(end, from + length);
    if (b - a < RATE / 20 || !line.text?.trim()) return;
    out.push({start: start + a - from, length: b - a, from: a - begin, source: {kind: "text", text: line.text.trim(), style, ...own.length && {words: own}}});
  });
  return out;
}
