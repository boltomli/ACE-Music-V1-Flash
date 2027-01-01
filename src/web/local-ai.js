// The language models: which there are, which one is used and the way to another. The service finds
// and runs them (daemon/local_ai.rs). The assistant's conversations are in assistant.js, and what a
// model writes for the song form is in song-words.js.
import {language, serverText, t} from "/i18n.js";
import {size} from "/pictures.js";
import {steady} from "/steady.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((one) => one !== null && one !== undefined)); return node; };
/** In the place of an address: the online models, which pi asks. */
const ONLINE = "pi";
/** What an online model is called, and the provider that runs it: "Name · Provider". */
export function online({id, name}) {
  const cut = name.lastIndexOf(" · ");
  return cut > 0 ? [name.slice(0, cut), name.slice(cut + 3)] : [name, id.split("/")[0]];
}
/** Whether what is sent to this address stays on this computer. */
function near(address) {
  if (!address.includes("://")) return true;
  return /^(localhost|127\..*|0\.0\.0\.0|\[::1\])$/.test(new URL(address).hostname);
}

export class LocalAi {
  /** `api(path, data)` asks the service. */
  constructor({api}) {
    this.asked = this.answered = 0;
    this.listeners = [];
    this.ask = async (path, data) => (await api(path, data)).json();
  }

  /** Be told when the models or the choice among them may have changed. */
  hear(listener) { this.listeners.push(listener); }

  /** Every word again, after the language was changed. */
  words() { if (this.models) { this.know(this.models); this.showModels(); } }

  async refresh() {
    const turn = this.asked += 1, models = await this.ask("/api/language");
    // Looking for every program takes seconds. Whatever was changed or heard since then is newer.
    if (turn < this.answered) return;
    this.answered = turn;
    this.know(models);
    this.showModels();
  }

  know(models) {
    this.models = models;
    const {servers, chosen} = models;
    for (const server of servers) if (server.address === ONLINE) server.name = t("clips.model.online");
    if (chosen?.server === ONLINE) this.last = {id: chosen.model, name: chosen.name};
  }

  /** The online model that was chosen and is not there any more, by its name as far as it is known. */
  get gone() { const id = this.models?.missing; return !id ? "" : this.last?.id === id ? online(this.last)[0] : id.slice(id.indexOf("/") + 1); }

  /** The online model in use by its name, when it is this one, one of this provider, or any. */
  used(provider, model) {
    const {chosen} = this.models || {}, id = chosen?.server === ONLINE ? chosen.model : "";
    return id && (model ? id === `${provider}/${model}` : !provider || id.startsWith(`${provider}/`)) ? online({id, name: chosen.name})[0] : "";
  }

  /** Change the model, the address or a download, and show what became of it. */
  async change(data) {
    const turn = this.answered = this.asked += 1, picked = data.model ? {server: data.server, model: data.model} : null;
    this.modelNote = this.localNote = "";
    // The choice stays as it was made while it is saved.
    if (picked) this.picked = picked;
    // What went wrong is said where it was asked for.
    try { const models = await this.ask("/api/language", data); if (turn >= this.answered) this.know(models); } catch (failure) { this[picked ? "modelNote" : "localNote"] = serverText(failure.message); }
    if (this.picked === picked) this.picked = null;
    this.showModels();
  }

  /** The row where the model is chosen. */
  use() {
    const {models, modelNote, gone} = this, far = models?.servers.some((one) => one.address === ONLINE && one.models.length);
    // Nobody but the user takes an online model, so there may be none in use.
    const open = Boolean(far && !gone && !models.chosen && !this.picked);
    const note = modelNote || (gone && !this.picked ? t("helper.gone", {name: gone}) : t(open ? "helper.choose" : "helper.model.about"));
    return el("div", {className: open ? "set-row to-choose" : "set-row"}, el("span", {}, el("span", {textContent: t("helper.model")}),
      el("small", {className: modelNote || (gone && !this.picked) ? "error" : "", role: "status", textContent: note})), this.select());
  }

  /** The choice among the models there are, those online by their providers. */
  select() {
    const {servers = [], chosen} = this.models || {}, now = this.picked || chosen, groups = new Map();
    for (const server of servers) for (const one of server.models) {
      const far = server.address === ONLINE, [name, label] = far ? online(one) : [one.name || one.id, server.name || server.address];
      const group = far ? `${ONLINE} ${one.id.split("/")[0]}` : server.address;
      if (!groups.has(group)) groups.set(group, el("optgroup", {label}));
      groups.get(group).append(el("option", {value: JSON.stringify([server.address, one.id]), textContent: one.tools ? name : t("helper.words_only", {name}), selected: now?.model === one.id && now.server === server.address}));
    }
    const select = el("select", {ariaLabel: t("helper.model"), disabled: !groups.size}, ...groups.values());
    if (!now) select.prepend(el("option", {value: "", textContent: t("writer.choose"), selected: true, disabled: true}));
    select.onchange = () => { const [server, model] = JSON.parse(select.value); return this.change({server, model}); };
    return select;
  }

  showModels() {
    const {servers, chosen, missing, address, pull} = this.models, boxes = [$("local-ai-use"), $("local-ai-models")];
    $("local-ai-about").textContent = !chosen ? t("helper.about") : chosen.server === ONLINE ? t("helper.online.about", {name: online({id: chosen.model, name: chosen.name})[1]})
      : near(chosen.server) ? t("helper.local.about") : t("helper.online.about", {name: new URL(chosen.server).host});
    // It says the same of whichever provider is used.
    $("language-providers-intro").hidden = chosen?.server === ONLINE;
    $("local-ai-note").textContent = this.localNote || "";
    // While pi starts or a file is on its way it is asked each second. An open choice, the cursor
    // and what is typed stay, unless there is something else to see.
    const shown = JSON.stringify([language, servers, chosen, missing, Boolean(this.models.starting), address, this.models.library, pull && {...pull, done: 0, total: 0}, this.modelNote, this.localNote, this.picked]);
    if (shown !== this.shown && !this.typing()) {
      const at = boxes.some((box) => box.contains(document.activeElement)) && document.activeElement.dataset.at;
      this.shown = shown;
      const there = this.gone || this.models.starting || servers.some(({models}) => models.length), use = there ? [this.use()] : [];
      if (there) use[0].lastChild.dataset.at = "use";
      boxes[0].hidden = !there;
      boxes[0].replaceChildren(...use);
      boxes[1].replaceChildren(...this.rows());
      if (at) boxes.flatMap((box) => [...box.querySelectorAll("[data-at]")]).find((one) => one.dataset.at === at)?.focus({preventScroll: true});
    }
    if (pull?.running && this.progress) this.progress.textContent = new Intl.NumberFormat(language, {style: "percent"}).format(pull.total ? pull.done / pull.total : 0);
    clearTimeout(this.again);
    if (pull?.running || this.models.starting) this.again = setTimeout(() => steady(() => this.refresh()).catch(() => {}), 1000);
    for (const listener of this.listeners) listener();
  }

  /** What runs here: the models to download, and the address of another program. */
  rows() {
    const {address, library, pull} = this.models, row = (...inside) => el("div", {className: "set-row"}, ...inside);
    const words = (title, note, ltr) => { const small = el("small", {textContent: note}); if (ltr) small.dir = "ltr"; return el("span", {}, el("span", {textContent: title, dir: "auto"}), small); };
    const named = (at, node) => { node.dataset.at = at; return node; };
    const rows = [];
    const cannot = library.needs_system ? t("helper.system", {system: library.needs_system}) : library.supported ? "" : t("helper.unsupported");
    if (cannot) rows.push(row(words("ACE Music", cannot)));
    else for (const [id, one] of Object.entries(library.models)) {
      const mine = pull?.model === id, running = mine && pull.running;
      if (one.here && !running) continue;
      const note = mine && pull.error ? serverText(pull.error) : running ? ""
        : one.memory ? t("helper.memory", {needed: Math.ceil(one.size / 2 ** 30), memory: Math.round(one.memory / 2 ** 30)}) : one.recommended ? t("pictures.recommended") : "";
      const button = named(id, el("button", {type: "button", textContent: t(running ? "compose.stop" : "helper.download"), disabled: Boolean(one.memory || (pull?.running && !mine)), onclick: () => this.change(running ? {stop: true} : {pull: id})}));
      button.ariaLabel = `${button.textContent} ${one.name}`;
      const text = words(`${one.name} · ${size(one.size)}`, note);
      if (mine && pull.error) text.lastChild.className = "error";
      if (running) this.progress = text.lastChild;
      rows.push(row(text, button));
    }
    // The programs of others are entered as providers now. An address from before can still be changed or removed.
    if (!address) return rows;
    const field = named("address", el("input", {type: "text", dir: "ltr", spellcheck: false, value: address || "", placeholder: "http://127.0.0.1:8080", ariaLabel: t("helper.address")}));
    const form = el("form", {className: "helper-address", onsubmit: (event) => { event.preventDefault(); this.change({address: field.value}); }}, field, el("button", {type: "submit", textContent: t("providers.save")}));
    rows.push(row(words(t("helper.address"), t("helper.address.about")), form));
    return rows;
  }

  /** Nothing is drawn anew under somebody who types an address. */
  typing() { const at = document.activeElement; return at?.matches("#local-ai-models input") && at.value !== at.defaultValue && !this.localNote; }
}
