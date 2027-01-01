// The providers that run the online models, in Settings: one key each, entered, changed and
// removed here alone. The ACE Music API, which makes songs, stands apart from those that make
// video. Somebody who asked for a song or a clip without a key is led here, and back.
import {confirmed} from "/ask.js";
import {language, serverText, t} from "/i18n.js";

const $ = (id) => document.getElementById(id);
const make = (tag, set = {}, ...inside) => { const one = Object.assign(document.createElement(tag), set); one.append(...inside); return one; };

export class Providers {
  /** `ask(path, body)` asks the service, `close()` closes Settings. `changed()` is told when a key
   *  may be another, and `both(id)` tells what to ask before one is removed that is used elsewhere. */
  constructor({ask, close, changed, both}) { Object.assign(this, {ask, close, changed, both, editing: "", note: {}}); }

  /** Shown before Settings opens: `model` is what somebody wants to use, `done()` follows its key. */
  want(model, done) { Object.assign(this, {wanted: model, done, editing: ""}); }

  /** Forget what was wanted: Settings were closed, or opened for something else. */
  leave() { this.wanted = this.done = null; this.editing = ""; this.note = {}; this.open = null; $("providers-list").replaceChildren(); $("providers-songs").replaceChildren(); }

  async refresh() {
    try { ({providers: this.list} = await this.ask("/api/pictures")); }
    catch (failure) {
      // An empty page would not say why there is nothing to enter.
      this.list = null;
      for (const id of ["providers-music", "providers-video", "providers-list"]) $(id).hidden = true;
      $("providers-wanted").hidden = false;
      $("providers-wanted").textContent = serverText(failure.message);
      return;
    }
    // Without any key the recommended one is open already.
    const shown = this.shown();
    if (!this.editing && !shown.some(({key}) => key)) this.editing = (shown.find(({recommended}) => recommended) || (shown.length === 1 && shown[0]))?.id || "";
    this.show();
  }

  /** Learn which keys there are, for the language models that use the same ones. */
  async know() { try { ({providers: this.list} = await this.ask("/api/pictures")); } catch { /* said where they are shown */ } }

  /** The key of a language model was changed, which one of these may have too. */
  async again() { await this.know(); if ($("providers-list").childElementCount) this.show(); }

  /** Those that have the wanted model, or all. */
  shown() { return this.list.filter(({models, name}) => !this.wanted || name === this.wanted || models.includes(this.wanted)); }

  /** Draw again, also after the language was changed. */
  show() {
    if (!this.list) return;
    $("providers-wanted").hidden = !this.wanted;
    $("providers-wanted").textContent = this.wanted ? t(this.shown().length > 1 ? "providers.wanted" : "providers.wanted.one", {name: this.wanted}) : "";
    const several = this.list.filter(({key, songs}) => key && !songs).length > 1;
    const draw = (id, list, several) => { $(id).replaceChildren(...list.flatMap((one) => this.row(one, several))); return !list.length; };
    $("providers-music").hidden = draw("providers-songs", this.shown().filter(({songs}) => songs), false);
    $("providers-video").hidden = $("providers-list").hidden = draw("providers-list", this.shown().filter(({songs}) => !songs), several);
  }

  row(one, several) {
    const open = this.editing === one.id, name = make("bdi", {textContent: one.name});
    const title = make("span", {}, name);
    if (one.recommended) title.append(make("em", {textContent: t("pictures.recommended")}));
    const about = make("span", {}, title, make("small", {textContent: one.models.join({zh: "、", ja: "、", ar: "، "}[language] || ", ")}));
    const state = this.note[one.id] || (one.key ? one.saved ? t("providers.on") : t("providers.env", {env: one.env}) : "");
    if (state) about.append(make("small", {className: this.note[one.id] ? "error" : "on", role: "status", textContent: state}));
    const tools = make("span", {className: "provider-tools"});
    if (several && one.preferred) tools.append(make("small", {textContent: t("providers.first")}));
    else if (several && one.key) tools.append(this.button("providers.prefer", one, () => this.change(one, {prefer: true})));
    tools.append(this.button(one.key ? "providers.change" : "providers.enter", one, () => { this.editing = open ? "" : one.id; this.note = {}; this.open = null; this.show(); this.focus(one.id); }));
    tools.lastChild.setAttribute("aria-expanded", String(open));
    const row = make("div", {className: "set-row"}, about, tools);
    row.dataset.provider = one.id;
    if (!open) return [row];
    // A form that is there stays, with what was typed.
    const says = JSON.stringify([language, one.id, one.saved]);
    if (this.open?.says !== says) this.open = {says, form: this.form(one)};
    return [row, this.open.form];
  }

  button(key, one, onclick) {
    const button = make("button", {type: "button", textContent: t(key), onclick});
    button.setAttribute("aria-label", `${button.textContent} ${one.name}`);
    return button;
  }

  form(one) {
    const link = (href, key) => make("a", {href, target: "_blank", rel: "noreferrer", textContent: t(key)});
    const save = make("button", {type: "submit", className: "primary", disabled: true, textContent: t("providers.save")});
    const field = make("input", {type: "password", autocomplete: "off", spellcheck: false, maxLength: 500, dir: "ltr", placeholder: t("providers.key", {name: one.name}), oninput: () => { save.disabled = !field.value.trim(); }});
    field.setAttribute("aria-label", field.placeholder);
    const links = make("p", {className: "hint"}, link(one.keys, "providers.get"), link(one.prices, "providers.prices"));
    // A key from the environment is not this page's to remove.
    if (one.saved) links.append(make("button", {type: "button", className: "quiet", textContent: t("providers.remove"), onclick: () => this.remove(one)}));
    const form = make("form", {className: "provider-key", onsubmit: (event) => {
      event.preventDefault();
      const key = field.value.trim();
      field.value = "";
      if (key) this.change(one, {key});
    }}, field, save, links);
    return form;
  }

  /** The cursor goes to the open form, or to the row. */
  focus(id) {
    const find = (what) => [$("providers-songs"), $("providers-list")].map((list) => list.querySelector(what)).find(Boolean);
    (find(".provider-key input") || find(`[data-provider="${id}"] button:last-child`))?.focus();
  }

  async remove(one) {
    const question = await this.both?.(one.id);
    if (!question || await confirmed(question)) await this.change(one, {key: ""});
  }

  /** Keep, remove or prefer. The page forgets a key at once. */
  async change(one, body) {
    this.note = {}; this.open = null;
    try { ({providers: this.list} = await this.ask("/api/pictures", {provider: one.id, ...body})); this.editing = ""; }
    catch (failure) { this.note[one.id] = serverText(failure.message); this.editing = one.id; }
    // Somebody who came for a model goes back to it; others may have more to do here.
    if (body.key && !this.note[one.id] && this.wanted) { this.close(); return; }
    this.show();
    this.focus(one.id);
    if ("key" in body && !this.note[one.id]) this.changed?.();
  }
}
