// The files of a project before they are on its timeline: what is chosen or dropped waits here with
// its picture and length, can be tried, and goes to the tracks one by one or several together.
import {t} from "/i18n.js";
import {everyClip} from "/project-compound.js";
import {RATE} from "/project-edit.js";
import {ENDINGS, KIND} from "/project-files.js";
import {keysOf} from "/project-keys.js";
import {clock} from "/project-lanes.js";
import {LINES} from "/project-lines.js";

const el = (tag, set = {}, ...children) => { const node = Object.assign(document.createElement(tag), set); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };

export class Bin {
  constructor(editor) { Object.assign(this, {editor, kept: [], coming: [], picked: new Set(), last: null}); }

  // ---- what there is ----

  /** Every file of the project by its address, the oldest first. Of a video that plays backwards, the file it was made from. */
  all() {
    const seen = new Map(this.kept.filter(({url}) => url).map((file) => [file.url, file]));
    for (const {source} of everyClip(this.editor.whole)) { const file = source.forward?.source || source; if (file.url?.includes("/media?file=") && !seen.has(file.url) && !this.gone?.has(file.url)) seen.set(file.url, file); }
    return seen;
  }
  /** The addresses that are on the timeline. */
  used() { return new Set(everyClip(this.editor.whole).flatMap(({source}) => [source.url, source.forward?.source.url]).filter(Boolean)); }
  /** Ask what is kept; also what agents have brought, and earlier tries, that lie on no track. */
  async load() {
    const {id} = this.editor, {files} = await this.editor.maker.ask("files").catch(() => ({files: []}));
    if (this.editor.id !== id || !this.editor.project) return;
    this.kept = files; this.draw(); this.editor.begin();
  }
  get empty() { return !this.coming.length && !this.all().size; }

  // ---- bringing files ----

  /** Take files in; with `where` they also go on the timeline, one after the other. */
  async bring(files, where = null) {
    const {editor} = this, {id} = editor, list = [], here = () => editor.id === id && editor.project;
    for (const file of files) {
      const last = file.name.toLowerCase().split(".").pop(), ending = ENDINGS[last] || last;
      if (LINES.includes(ending)) { await editor.captions.read(file).catch((error) => editor.fail(error)); continue; }
      if (KIND[ending]) list.push({file, ending, kind: KIND[ending], name: file.name, percent: 0}); else editor.say(t("project.file.unknown", {name: file.name}));
    }
    if (!list.length) return;
    this.coming.push(...list); editor.begin();
    if (editor.panel.tab !== "files") editor.panel.show("files"); else this.draw();
    const done = [];
    for (const one of list) {
      try {
        const url = await editor.upload(one.file, one.ending, (percent) => { one.percent = percent; if (one.bar) one.bar.value = percent; });
        const source = await this.facts({kind: one.kind, url, name: one.name});
        if (!here()) return;
        await editor.maker.ask("files", {...source, file: new URLSearchParams(url.split("?")[1]).get("file")});
        if (!here()) return;
        this.kept.push(source); done.push(source);
      } catch (error) { if (here()) editor.fail(error); }
      this.coming = this.coming.filter((other) => other !== one);
      if (here()) this.draw();
    }
    if (where && done.length) await this.place(done, where);
    if (here()) editor.begin();
  }
  /** How long and how large a file is, when that is not known yet. */
  async facts(source) {
    if (source.kind === "image" || source.length && (source.kind === "audio" || source.width && source.sound !== undefined)) return source;
    const found = await this.editor.files.video(source.url).catch(() => ({})), length = source.length || Math.round((found.seconds || 0) * RATE);
    if (!length) throw new Error(t("visuals.media.unreadable"));
    return found.width && source.kind === "video" ? {...source, length, width: found.width, height: found.height, sound: Boolean(found.sound)} : {...source, kind: "audio", length};
  }
  async place(files, where = {}) {
    const {editor} = this;
    try { await editor.addMedia(files, where); editor.sheet(null); } catch (error) { editor.fail(error); }
  }
  /** Take files away that are on no track. */
  async remove(urls) {
    const used = this.used(), going = urls.filter((url) => !used.has(url));
    if (!going.length) return;
    this.gone = new Set([...this.gone || [], ...going]); this.kept = this.kept.filter(({url}) => !going.includes(url));
    for (const url of going) this.picked.delete(url);
    this.editor.endTrial(); this.draw(); this.editor.begin();
    for (const url of going) await this.editor.maker.ask("files", {remove: url}).catch((error) => this.editor.fail(error));
  }

  // ---- the shelf ----

  tab(body) {
    const {editor} = this;
    this.list = el("div", {className: "project-grid two", tabIndex: -1});
    this.list.onkeydown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") this.picked = new Set(this.all().keys());
      else if (["Delete", "Backspace"].includes(event.key) && this.picked.size) this.remove([...this.picked]);
      else return;
      event.preventDefault(); event.stopPropagation(); this.draw();
    };
    body.append(el("button", {type: "button", className: "project-add", textContent: t("project.files.add"), onclick: () => editor.input.click()}), this.hint = el("p", {className: "hint", textContent: t("project.files.hint")}), this.list);
    this.draw(); this.load();
  }
  /** What a hand or a plus on one file takes: all that are picked, when it is one of them. */
  taken(url) { const all = this.all(), urls = this.picked.has(url) ? [...this.picked] : [url]; return urls.map((one) => all.get(one)).filter(Boolean); }

  pick(event, url) {
    const urls = [...this.all().keys()].reverse(), from = urls.indexOf(this.last);
    if (event.shiftKey && from >= 0) { const to = urls.indexOf(url), part = urls.slice(Math.min(from, to), Math.max(from, to) + 1); this.picked = new Set([...this.picked, ...part.reverse()]); return true; }
    this.last = url;
    if (event.metaKey || event.ctrlKey) { if (!this.picked.delete(url)) this.picked.add(url); return true; }
    this.picked = new Set([url]);
    return false;
  }

  draw() {
    const {panel} = this.editor;
    if (panel.tab !== "files" || !this.list) return;
    const all = this.all(), used = this.used(), known = this.nodes || new Map(), nodes = this.nodes = new Map();
    this.picked = new Set([...this.picked].filter((url) => all.has(url)));
    const waiting = this.coming.map((one) => { one.bar ||= el("progress", {max: 100, value: one.percent, ariaLabel: t("project.file.adding", {name: one.name, percent: ""})}); return el("div", {className: "project-tile"}, el("div", {className: "project-item media", title: one.name}, el("i", {}, one.bar), el("b", {textContent: one.name}))); });
    for (const [url, source] of all) nodes.set(url, known.get(url)?.source === source ? known.get(url) : {source, tile: this.tile(url, source)});
    for (const [url, {tile}] of nodes) { tile.toggleAttribute("data-used", used.has(url)); tile.toggleAttribute("data-picked", this.picked.has(url)); }
    this.hint.hidden = all.size > 0;
    // The newest come first. What is there already stays where it is, so that no picture is loaded anew.
    const wanted = [...waiting.reverse(), ...[...nodes.values()].reverse().map(({tile}) => tile)];
    for (const node of [...this.list.children]) if (!wanted.includes(node)) node.remove();
    wanted.forEach((node, i) => { if (this.list.children[i] !== node) this.list.insertBefore(node, this.list.children[i] || null); });
  }

  tile(url, source) {
    const {panel} = this.editor, tile = panel.item({title: source.name || t(`project.kind.${source.kind}`), className: "media", source: {kind: "file", file: source},
      picture: el("i", {}, panel.small(source), source.length ? el("span", {className: "figures", textContent: clock(source.length, 0)}) : null, el("small", {textContent: t("project.files.used")}))}), [button, plus] = tile.children, trying = button.onclick;
    button.onclick = (event) => { const more = this.pick(event, url); this.draw(); if (!more) trying(event); };
    plus.onclick = () => this.place(this.taken(url));
    const drag = tile.ondragstart;
    tile.ondragstart = (event) => { drag(event); const files = this.taken(url); if (files.length > 1) event.dataTransfer.setData("application/x-ace-source", JSON.stringify({kind: "files", files})); };
    tile.oncontextmenu = (event) => {
      event.preventDefault();
      if (!this.picked.has(url)) { this.pick({}, url); this.draw(); }
      const urls = [...this.picked], used = this.used();
      panel.menu({x: event.clientX, y: event.clientY}, [[t("project.add"), "plus", () => this.place(this.taken(url))], null, [t("project.remove"), "bin", () => this.remove(urls), urls.every((one) => used.has(one)), keysOf("remove")]]);
    };
    return tile;
  }
}
