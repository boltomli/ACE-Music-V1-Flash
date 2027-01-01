// The words of a language model as nodes of the page. Models write Markdown; this knows what they
// use of it. Everything stays text: nothing a model writes becomes markup or runs.
export const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((one) => one !== null && one !== undefined)); return node; };

const FENCE = /^\s{0,3}(`{3,}|~{3,})/, HEADING = /^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/, RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/, QUOTE = /^\s{0,3}>\s?/;
const ENTRY = /^(\s*)([-*+•]|\d{1,9}[.)])\s+(.*)$/, UNDER_HEADS = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
// In turn: an escaped sign, code, a link, a bare address, bold, struck out, and the two ways of italics.
const INLINE = /\\([\\`*_{}[\]()#+\-.!|~>])|(`+)(.+?)\2(?!`)|\[([^\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)(?:\s+"[^"\n]*")?\)|(https?:\/\/[^\s<>"'`，。；、（）】」』]+)|\*\*(?=\S)(\*?.*?\S\*?)\*\*|~~(?=\S)(.*?\S)~~|\*(?=\S)([^*\n]*[^*\s])\*|(?<![\p{L}\p{N}_])_(?=\S)([^_\n]*[^_\s])_(?![\p{L}\p{N}_])/gsu;

/** An address that may be followed: one on the web, and no other. */
function web(address) {
  try { return ["http:", "https:"].includes(new URL(address).protocol) ? address : null; } catch { return null; }
}
const link = (address, ...inside) => el("a", {href: address, target: "_blank", rel: "noopener noreferrer"}, ...inside);

/** One run of text with what is bold, slanted, code or a link in it. */
export function inline(text) {
  const nodes = [];
  let at = 0;
  for (const found of text.matchAll(INLINE)) {
    const [whole, sign, , code, label, target, bare, bold, struck, star, line] = found;
    let node = null, length = whole.length;
    if (sign) node = sign;
    else if (code !== undefined) node = el("code", {textContent: code.trim() || code});
    else if (label) node = web(target) ? link(target, ...inline(label)) : null;
    else if (bare) {
      const address = bare.replace(/[.,;:!?)*_]+$/, "");
      length = address.length;
      node = web(address) ? link(address, address) : null;
    } else node = el(bold ? "strong" : struck ? "s" : "em", {}, ...inline(bold || struck || star || line));
    if (node === null) continue;
    if (found.index > at) nodes.push(text.slice(at, found.index));
    nodes.push(node);
    at = found.index + length;
  }
  if (at < text.length) nodes.push(text.slice(at));
  return nodes;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim());
const begins = (line, next) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || ENTRY.test(line) || isTable(line, next);
const isTable = (line, next) => line.includes("|") && next !== undefined && next.includes("-") && next.includes("|") && UNDER_HEADS.test(next);

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
/** The direction of a text, which its first letter tells. Lists and quotations have their signs on that side. */
const facing = (text) => { const [letter] = /\p{L}/u.exec(text) || []; return letter ? {dir: RIGHT_TO_LEFT.test(letter) ? "rtl" : "ltr"} : {}; };

/** The lines of a list from `at` on: its node, and where it ends. */
function list(lines, at) {
  const open = [];
  let top = null;
  for (; at < lines.length; at += 1) {
    const line = lines[at], entry = ENTRY.exec(line), inside = open.at(-1);
    if (!line.trim()) {
      // An empty line parts two entries, or ends the list.
      const next = lines.slice(at).find((one) => one.trim());
      if (!next || !(ENTRY.test(next) || /^\s{2,}/.test(next))) break;
      continue;
    }
    if (!entry) {
      if (!/^\s{2,}/.test(line)) break;
      inside.entry.append("\n", ...inline(line.trim()));
      continue;
    }
    const [, room, sign, text] = entry, depth = room.length, numbered = /\d/.test(sign);
    const deeper = () => depth > open.at(-1).depth + 1;
    while (open.length > 1 && (depth < open.at(-1).depth || (!deeper() && numbered !== open.at(-1).numbered))) open.pop();
    // Numbers after dots, or the other way round, are another list.
    if (open.length === 1 && !deeper() && numbered !== open[0].numbered) break;
    if (!open.length || deeper()) {
      const node = el(numbered ? "ol" : "ul", {...facing(text), ...numbered ? {start: parseInt(sign, 10)} : {}});
      if (open.length) open.at(-1).entry.append(node); else top = node;
      open.push({depth, node, numbered});
    }
    const into = open.at(-1);
    into.entry = el("li", {dir: "auto"}, ...inline(text));
    into.node.append(into.entry);
  }
  return [top, at];
}

/** The lines of a table from `at` on: its node, and where it ends. */
function table(lines, at) {
  const row = (line, tag) => el("tr", {}, ...cells(line).map((cell) => el(tag, {dir: "auto"}, ...inline(cell))));
  const rows = [row(lines[at], "th")];
  for (at += 2; at < lines.length && lines[at].includes("|"); at += 1) rows.push(row(lines[at], "td"));
  return [el("div", {className: "helper-table"}, el("table", {}, ...rows)), at];
}

/** What a model wrote, as paragraphs, headings, lists, code, quotes and tables. */
export function shown(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"), nodes = [];
  for (let at = 0; at < lines.length;) {
    const line = lines[at], fence = FENCE.exec(line)?.[1], heading = HEADING.exec(line);
    let node, from = at;
    if (!line.trim()) { at += 1; continue; }
    if (fence) {
      while (++at < lines.length && !lines[at].trim().startsWith(fence)) { /* code goes on until its fence */ }
      node = el("pre", {dir: "auto"}, el("code", {textContent: lines.slice(from + 1, at).join("\n")}));
      at += 1;
    } else if (heading) { node = el("p", {className: "helper-heading", dir: "auto"}, ...inline(heading[1])); at += 1; }
    else if (RULE.test(line)) { node = el("hr"); at += 1; }
    else if (QUOTE.test(line)) {
      while (at < lines.length && QUOTE.test(lines[at])) at += 1;
      const quoted = lines.slice(from, at).map((one) => one.replace(QUOTE, "")).join("\n");
      node = el("blockquote", facing(quoted), ...shown(quoted));
    } else if (ENTRY.test(line)) [node, at] = list(lines, at);
    else if (isTable(line, lines[at + 1])) [node, at] = table(lines, at);
    else {
      while (++at < lines.length && lines[at].trim() && !begins(lines[at], lines[at + 1])) { /* the paragraph goes on */ }
      node = el("p", {dir: "auto"}, ...inline(lines.slice(from, at).join("\n")));
    }
    nodes.push(node);
  }
  return nodes;
}
