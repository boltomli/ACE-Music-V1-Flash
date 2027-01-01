// The providers of language models that run online, in Settings: pi, the small program that speaks
// with them, and the user's providers with their keys and models. The service keeps what is entered
// here (daemon/language_providers.rs), and pi does the rest. The model that is used is chosen above
// them (local-ai.js).
import {language, serverText, t} from "/i18n.js";
import {size} from "/pictures.js";
import {confirmed} from "/ask.js";

const $ = (id) => document.getElementById(id);
const make = (tag, set = {}, ...inside) => { const one = Object.assign(document.createElement(tag), set); one.append(...inside); return one; };
const say = (key, values) => t(`language_providers.${key}`, values);
const PATH = "/api/language/providers", POLL = 1000, MOST = 1000;
/** pi is brought without its licence in the archive. */
const LICENSE = {name: "MIT", page: "https://github.com/earendil-works/pi/blob/main/LICENSE"};
/** So many models are drawn at once. More are found by their name. */
export const DRAWN = 60;
/** From here on a list has a field to search in. */
const LONG = 8;

/** The protocols of a provider the user enters, by the names their makers gave them. */
export const PROTOCOLS = {
  "openai-completions": "OpenAI Chat Completions", "openai-responses": "OpenAI Responses",
  "anthropic-messages": "Anthropic Messages", "google-generative-ai": "Google Gemini",
};

/** Those that have every word of the query in their name, their id or another name they go by. */
export function matching(list, query) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(({id, name, also}) => { const text = [name, id, ...also || []].join(" ").toLowerCase(); return words.every((word) => text.includes(word)); });
}

const plain = ({id, name, vision, context, answer}) => ({id, name, vision, context, answer});
const chosen = (models) => models.filter((one) => one.chosen).map(({id}) => id);

/** Whether an address is on another host than before, where other models may run. One without its
 *  beginning gets that from the service. */
const elsewhere = (before, now) => {
  const read = (text) => { try { return new URL(text); } catch { return null; } };
  const one = read(before), other = read(now.includes("://") ? now : `${one?.protocol}//${now}`);
  return Boolean(one && other) && one.origin !== other.origin;
};

/** What is kept once a provider has told its models: a model the user chose stays, also when the
 *  list does not name it, unless the provider has `moved` to another address. Without any chosen
 *  before, the service decides which are. */
export function merged(before, found, moved = false) {
  const listed = new Set(found.map(({id}) => id)), wanted = new Set(chosen(before).filter((id) => !moved || listed.has(id)));
  const kept = before.filter(({id}) => wanted.has(id) && !listed.has(id));
  // The chosen ones stand first, so that a list which is too long loses none of them.
  const models = [...kept, ...found.filter(({id}) => wanted.has(id)), ...found.filter(({id}) => !wanted.has(id))];
  return {models: models.slice(0, MOST).map(plain), chosen: before.length && (!moved || wanted.size) ? [...wanted] : null};
}

/** The same with a model entered by hand, which is there to be used. */
export function added(before, id) {
  return {models: [...before.map(plain), {id, name: id}], chosen: [...chosen(before), id]};
}

/** The presets to begin with, without those that are in use. */
export const offered = ({presets, providers}) => presets.filter(({id}) => !providers.some((one) => one.id === id || one.preset === id));

/** Put these nodes into a box. One that is there already is not moved, so it keeps the cursor. */
function put(box, nodes) {
  for (const old of [...box.children]) if (!nodes.includes(old)) old.remove();
  nodes.forEach((node, at) => { if (box.children[at] !== node) box.insertBefore(node, box.children[at] || null); });
}

export class LanguageProviders {
  /** `ask(path, body)` asks the service. `helper` is the assistant (local-ai.js), which knows the
   *  model in use. `shared(id)` is the video provider that has the same key, where there is one, and
   *  `changed()` is told when that key may be another. */
  constructor({ask, helper, shared, changed}) {
    // `ticked` has the models that were chosen and are not saved yet, by their provider.
    Object.assign(this, {service: ask, changes: 0, helper, shared, changed, ticked: new Map(), list: $("language-providers-list")});
    this.leave();
  }

  /** What the service says to this. An answer that something was changed under is asked for again. */
  async ask(body) {
    if (body) { this.changes += 1; try { return await this.service(PATH, body); } finally { this.changes += 1; } }
    for (;;) {
      const before = this.changes, answer = await this.service(PATH);
      if (before === this.changes) return answer;
    }
  }

  /** Settings were closed: whatever was typed is forgotten, a key above all. What was ticked is
   *  still saved. */
  leave() {
    clearTimeout(this.timer);
    // `open` is the provider whose form is shown, `adding` what is being added: "list" or a preset.
    // `kept` is that form; it is drawn once, so that nothing typed is lost when the rest changes.
    Object.assign(this, {here: false, state: null, open: "", adding: null, kept: null, notes: {}, problem: "", tests: {}, finding: "", missing: "", trying: false});
    this.list.replaceChildren();
    $("language-providers-pi").hidden = true;
  }

  get usable() { return Boolean(this.state?.pi.installed || this.state?.pi.own); }
  /** Where another provider is added. */
  get next() { return ["add", ...offered(this.state).map(({id}) => `preset:${id}`), "preset:"]; }
  provider(id) { return this.state?.providers.find((one) => one.id === id); }

  async refresh() {
    this.here = true;
    let now = null;
    try { now = await this.ask(); this.problem = ""; } catch (failure) { this.problem = serverText(failure.message); }
    if (!this.here) return;
    if (now) this.take(now);
    this.show();
    if (this.state?.providers.length) this.models();
  }

  /** The key of a video provider was changed, which one of these may have too. */
  again() { if (this.here) this.refresh(); }

  /** What the service says now, and what was ticked and is still on its way there. */
  take(answer) {
    if (!this.here) return;
    this.state = answer;
    for (const [id, ids] of this.ticked) for (const model of this.provider(id)?.models || []) model.chosen = ids.includes(model.id);
    this.follow();
  }

  /** Whether pi should have models of this provider and tells none: it starts, or it cannot. */
  silent(one) { return Boolean(one?.builtin && one.on && one.key && !one.models.length && this.usable); }
  reading(one) { return Boolean(this.state.pi.starting) && this.silent(one); }

  /** Ask again while pi is downloaded or starts, after which it tells the models, or why it does not. */
  follow() {
    clearTimeout(this.timer);
    if (!this.state?.pi.job?.running && !(this.state?.pi.starting && this.state.providers.length)) return;
    this.timer = setTimeout(async () => {
      const before = this.state, rest = ({pi: {job, ...pi}, ...more}) => JSON.stringify([pi, Boolean(job?.running), more]);
      let now;
      try { now = await this.ask(); } catch { now = null; /* the service is restarting */ }
      if (!this.state) return;
      if (now) this.take(now); else this.follow();
      // Only the progress moves while a file is on its way.
      if (rest(before) === rest(this.state)) { if (this.state.pi.job?.running) this.showProgress(); return; }
      this.show();
      if (this.usable) this.models();
    }, POLL);
  }

  /** The models to choose from have changed, and with them maybe the one in use. */
  models() { this.helper.refresh().catch(() => { /* said where the assistant is set up */ }); }

  /** What went wrong. A provider that is not there any more was removed in another window. */
  async why(failure) {
    if (failure.message.startsWith("Unknown provider")) { const now = await this.ask().catch(() => null); if (now) this.take(now); }
    return serverText(failure.message);
  }

  /** Tell the service something, and take its answer. What went wrong is noted for `id`. */
  async send(id, body) {
    this.problem = "";
    for (const old of Object.keys(this.notes)) if (old === id || (old && old !== "pi" && !this.provider(old))) delete this.notes[old];
    try { const answer = await this.ask(body); this.take(answer); return answer; }
    catch (failure) { this.notes[id] = await this.why(failure); return null; }
  }

  // ── What is seen ──────────────────────────────────────────────────────

  /** Draw again, except the form that is open. What had the focus has it afterwards too. */
  show() {
    const note = $("language-providers-note");
    if (!this.state) { note.textContent = this.problem; return; }
    if (this.open && (!this.provider(this.open) || this.provider(this.open).error)) this.close();
    const at = document.activeElement?.dataset?.at, {pi, providers} = this.state, rows = [];
    if (!pi.starting) this.trying = false;
    if (!this.usable || pi.job?.running || pi.job?.error || (providers.length && (this.trying || (pi.error && !pi.starting)))) rows.push(this.piRow());
    // Said beside pi or a provider, unless there is no row for it.
    const lost = Object.keys(this.notes).find((id) => id === "pi" ? !rows.length || pi.job?.running : id && !this.provider(id));
    note.textContent = this.problem || (lost ? this.notes[lost] : "");
    for (const one of providers) {
      rows.push(this.row(one));
      if (this.open === one.id) rows.push(this.part(one.id, () => this.editor(one)));
    }
    // While pi is on its way there is time to enter a key.
    if (this.usable || pi.job?.running) rows.push(...this.adder());
    put(this.list, rows);
    this.kept?.check?.();
    this.showModels();
    const foot = $("language-providers-pi");
    foot.hidden = pi.own || !pi.installed;
    if (!foot.hidden) {
      const button = (textContent, onclick, name) => { const one = make("button", {type: "button", textContent, onclick}); one.dataset.at = name; return one; };
      foot.replaceChildren(make("span", {textContent: providers.length ? say("pi.version", {version: pi.installed}) : `pi ${pi.installed}`}),
        ...(pi.installed !== pi.pin && !pi.job?.running ? [button(t("engine.sd_install", {version: pi.pin, size: size(pi.size)}), () => this.install(), "install")] : []),
        ...(pi.job?.running ? [] : [button(say("pi.remove"), () => this.uninstall(), "uninstall")]));
    }
    // Once pi is there its row is gone, and a provider comes next.
    if (at) this.back([at, `edit:${this.open}`, ...(at === "pi" ? this.next : [])]);
  }

  /** The cursor goes to this place, unless it is somewhere already. */
  focus(...places) { this.back(places, {}); }

  /** What was drawn anew has the cursor again. It may be out of sight, and nothing moves for that. */
  back(places, how = {preventScroll: true}) {
    if (document.activeElement && document.activeElement !== document.body) return;
    const all = [...$("language-providers").querySelectorAll("[data-at]")];
    for (const at of places) { const one = all.find((node) => node.dataset.at === at && !node.disabled); if (one) { one.focus(how); return; } }
  }

  /** What was opened may reach below the window. */
  reveal() { this.kept?.node.scrollIntoView({block: "nearest"}); }

  /** Begin in what was opened. */
  enter() { [...this.kept.node.querySelectorAll("input,button")].find((node) => !node.hidden)?.focus({preventScroll: true}); this.reveal(); }

  /** The form that is open. It is built again when its provider was saved or the language is another,
   *  with what was typed there since. */
  part(name, build) {
    const old = this.kept?.name === name ? this.kept : null;
    if (old && !old.saved && old.language === language) return old.node;
    this.kept = {name, language, fields: {}};
    this.kept.node = build();
    if (old) {
      const {first, known, pick, all} = old;
      Object.assign(this.kept, {first, known, pick, all});
      for (const [part, {value}] of Object.entries(old.fields)) if (this.kept.fields[part] && value !== old.saved?.[part]) this.kept.fields[part].value = value;
    }
    return this.kept.node;
  }

  line(title, note, className = "", ...tools) {
    const about = make("span", {}, typeof title === "string" ? make("span", {textContent: title}) : title);
    if (note) { const small = make("small", {className, textContent: note}); small.setAttribute("role", "status"); about.append(small); }
    return make("div", {className: "set-row"}, about, ...tools);
  }

  button(at, text, onclick, {name, ...set} = {}) {
    const button = make("button", {type: "button", textContent: text, onclick, ...set});
    button.dataset.at = at;
    if (name) button.setAttribute("aria-label", `${text} ${name}`);
    return button;
  }

  // ── pi ────────────────────────────────────────────────────────────────

  piRow() {
    const {pi} = this.state, title = `pi · ${size(pi.size)}`, {job} = pi, note = this.notes.pi;
    if (pi.needs_system) return this.line("pi", say("pi.system", {system: pi.needs_system}));
    if (!pi.supported) return this.line("pi", say("pi.unsupported"));
    if (job?.running) {
      const row = this.line(title, "", "", this.halt = this.button("pi", t("compose.stop"), () => this.stop(), {name: "pi"}));
      row.firstChild.append(this.progress = make("small"));
      this.showProgress();
      return row;
    }
    if (this.usable && !job?.error) {
      const row = this.line("pi", this.trying ? say("reading") : note || serverText(pi.error), this.trying ? "" : "error", this.button("pi", t("report.retry"), () => this.retry(), {name: "pi"}));
      row.lastChild.setAttribute("aria-disabled", String(this.trying));
      return row;
    }
    const row = this.line(title, note || (job?.error ? serverText(job.error) : say("pi.about")), note || job?.error ? "error" : "",
      this.button("pi", job?.error ? t("report.retry") : say("pi.install"), () => this.install(), {name: "pi", className: "primary"}));
    row.firstChild.lastChild.append(make("a", {href: LICENSE.page, target: "_blank", rel: "noreferrer", title: LICENSE.name, textContent: `${t("project.license")} ↗`}));
    return row;
  }

  /** Whether the file is here and pi is only unpacked and tried. */
  get finishing() { const job = this.state.pi.job; return Boolean(job?.running && job.total && job.done >= job.total); }

  showProgress() {
    const {done, total} = this.state.pi.job;
    this.progress.textContent = this.finishing ? say("pi.finishing") : new Intl.NumberFormat(language, {style: "percent"}).format(total ? done / total : 0);
    // It keeps the cursor for what comes next, so it is not taken away.
    this.halt.setAttribute("aria-disabled", String(this.finishing));
  }

  async install() { await this.send("pi", {install: true}); this.show(); this.focus("pi"); }
  async stop() { if (this.finishing) return; await this.send("pi", {stop: true}); this.show(); this.focus("pi"); }

  /** Start pi again. It is not tried for a while after it failed. */
  async retry() {
    if (this.trying) return;
    this.trying = true;
    if (!await this.send("pi", {retry: true})) this.trying = false;
    this.show();
    this.focus("pi", "again");
    this.models();
  }

  async uninstall() {
    if (!await confirmed(say("pi.sure") + this.ends())) return;
    this.close();
    await this.send("pi", {uninstall: true});
    this.show(); this.focus("pi", "uninstall");
    this.models();
  }

  /** What to add to a question when the model in use goes too, with this provider or with pi. */
  ends(id) { const name = this.helper.used?.(id); return name ? `\n${say("in_use", {name})}` : ""; }

  // ── The user's providers ──────────────────────────────────────────────

  row(one) {
    const open = this.open === one.id, name = make("bdi", {textContent: one.name}), note = this.notes[one.id];
    // Its settings cannot be read, so there is nothing to change.
    if (one.error) return this.line(name, note || serverText(one.error), "error", this.button(`remove:${one.id}`, t("visuals.media.away"), () => this.remove(one), {name: one.name}));
    const row = this.line(name, note || this.about(one), note ? "error" : "",
      make("span", {className: "provider-tools"}, this.power(one),
        this.button(`edit:${one.id}`, t("project.tab.edit"), () => this.edit(open ? "" : one.id), {name: one.name})));
    row.lastChild.lastChild.setAttribute("aria-expanded", String(open));
    row.dataset.provider = one.id;
    return row;
  }

  /** The state of the key, and how many models can be chosen. */
  about(one) {
    const count = chosen(one.models).length;
    const key = one.saved ? t("providers.on") : one.key ? t("providers.env", {env: one.env}) : one.keyless ? "" : say("no_key");
    const models = this.reading(one) ? "" : count ? say("models", {n: count}) : one.models.length || !one.builtin ? say("none") : "";
    return [key, models].filter(Boolean).join(" · ");
  }

  power(one) {
    const field = make("input", {type: "checkbox", checked: one.on, onchange: async () => {
      const ends = field.checked ? "" : this.ends(one.id);
      if (ends && !await confirmed(say("off.sure", {name: one.name}) + ends)) { field.checked = true; return; }
      if (!await this.send(one.id, {save: {id: one.id, on: field.checked}})) field.checked = !field.checked;
      this.show();
      this.models();
    }});
    field.setAttribute("role", "switch");
    field.setAttribute("aria-label", one.name);
    field.dataset.at = `on:${one.id}`;
    return make("span", {className: "switch"}, field);
  }

  close() { Object.assign(this, {open: "", adding: null, kept: null, missing: ""}); }

  edit(id) {
    this.close();
    this.open = id;
    this.show();
  }

  async remove(one) {
    const key = !one.saved ? "" : `\n${say(this.shared(one.id) ? "remove.shared" : "remove.key")}`;
    if (!await confirmed(say("remove.sure", {name: one.name}) + key + this.ends(one.id))) return;
    this.ticked.delete(one.id);
    const gone = await this.send(one.id, {remove: one.id});
    if (gone && this.open === one.id) this.close();
    this.show();
    if (gone && this.shared(one.id)) this.changed?.();
    this.focus(...this.next);
    this.models();
  }

  /** What to ask before the key of a video provider is removed, when these models use it too. */
  async both(id) {
    const {providers} = this.state || await this.ask().catch(() => ({providers: []}));
    return providers.some((one) => one.id === id) ? say("remove.both") + this.ends(id) : "";
  }

  /** An open provider: what was entered of it, and its models. */
  editor(one) {
    const box = make("div", {className: "language-provider"}, this.form(one.id, one));
    const {kept} = this;
    kept.many = make("p", {className: "hint"});
    kept.many.setAttribute("role", "status");
    kept.models = make("div", {className: "language-models"});
    kept.rows = new Map();
    kept.query = kept.fields.query = make("input", {type: "text", dir: "auto", spellcheck: false, autocomplete: "off", maxLength: 200, oninput: () => { kept.all = false; this.showModels(); kept.models.scrollTop = 0; }});
    kept.query.placeholder = one.builtin ? say("search") : say("search_or_id");
    kept.query.setAttribute("aria-label", kept.query.placeholder);
    kept.query.dataset.at = "query";
    kept.search = make("form", {className: "language-search", onsubmit: (event) => { event.preventDefault(); if (kept.add && !kept.models.childElementCount) this.add(one.id, kept.query); }}, kept.query);
    if (!one.builtin) {
      kept.add = this.button("add-model", t("spin.add"), () => this.add(one.id, kept.query));
      kept.find = this.button("find", say("find"), () => this.fetch(one.id));
      kept.search.append(kept.add, kept.find);
    }
    box.append(kept.search, kept.many, kept.models);
    return box;
  }

  /** What to say of the key a preset has before it is entered here: the one its video models use, or
   *  one from the environment. Empty when there is none. */
  had(preset) { return this.shared(preset.id)?.key ? t("providers.on") : preset.env ? t("providers.env", {env: preset.env}) : ""; }

  /** The fields of a provider, or of a preset that becomes one: `id` is empty until then. A provider
   *  pi knows needs its key alone. */
  form(id, one) {
    const {kept} = this, save = make("button", {type: "submit", className: "primary", disabled: true, textContent: t("providers.save")});
    const known = (name, node) => { node.dataset.at = `${name}:${id}`; return kept.fields[name] = node; };
    const field = (name, set) => known(name, make("input", {type: "text", autocomplete: "off", spellcheck: false, dir: "auto", oninput: () => kept.check(), ...set}));
    const label = one.name ? t("providers.key", {name: one.name}) : say("key");
    const key = field("key", {type: "password", dir: "ltr", maxLength: 4096, placeholder: label});
    key.setAttribute("aria-label", label);
    const links = make("p", {className: "hint"});
    if (one.keys) links.append(make("a", {href: one.keys, target: "_blank", rel: "noreferrer", textContent: t("providers.get")}));
    // A key from the environment is not this page's to remove.
    if (id && one.saved && !one.builtin) links.append(make("button", {type: "button", textContent: t("providers.remove"), onclick: () => this.save(id, {id, key: ""})}));
    if (id) links.append(make("button", {type: "button", textContent: say("remove"), onclick: () => this.remove(one)}));

    let given = () => ({}), fields = [key, save, links];
    // A new provider can have its key already.
    let ready = () => Boolean(key.value.trim()) || (!id && Boolean(this.had(one))), settle = () => {};
    if (!one.builtin) {
      const name = field("name", {value: one.name || "", maxLength: 80, placeholder: say("optional")});
      const url = field("url", {value: one.url || "", dir: "ltr", maxLength: 500, inputMode: "url", placeholder: "https://api.example.com/v1"});
      const protocol = known("protocol", make("select", {onchange: () => kept.check()}, ...this.state.protocols.map((kind) => make("option", {value: kind, textContent: PROTOCOLS[kind] || kind, selected: kind === one.protocol}))));
      protocol.value = one.protocol || this.state.protocols[0];
      const moved = make("p", {className: "hint", textContent: say("moved")});
      moved.setAttribute("role", "status");
      given = () => ({name: name.value.trim(), protocol: protocol.value, url: url.value.trim()});
      ready = () => { const now = given(); return Boolean(now.url) && (!id || Boolean(key.value.trim()) || Object.keys(now).some((part) => now[part] !== one[part])); };
      // The saved key goes to the new address too, which is said before.
      settle = () => { moved.hidden = !(id && one.saved && !key.value.trim() && elsewhere(one.url, url.value.trim())); };
      const row = (text, node) => make("label", {}, make("span", {textContent: text}), node);
      fields = [row(t("library.name"), name), row(say("protocol"), protocol), row(say("address"), url), row(say("key"), key), save, moved, links];
      // A program of one's own mostly wants none.
      key.placeholder = one.saved || (id ? one.preset : one.id) ? "" : say("key.optional");
    }
    Object.assign(kept, {changed: ready, title: one.name || t("helper.address")});
    kept.check = () => { save.disabled = Boolean(kept.saving) || !ready(); settle(); };
    /** Save what is here; the answer, or nothing when there was nothing to save or it was refused. */
    kept.submit = async (find) => {
      if (save.disabled) return null;
      const typed = key.value.trim(), from = id ? {id} : one.id ? {preset: one.id} : {};
      kept.saving = Object.fromEntries(Object.entries(kept.fields).map(([part, {value}]) => [part, part === "query" ? null : value]));
      kept.check();
      const answer = await this.save(id, {...from, ...given(), ...(typed ? {key: typed} : {})}, find);
      if (answer) key.value = "";
      kept.saving = null;
      kept.check();
      return answer;
    };
    kept.check();
    return make("form", {className: one.builtin ? "provider-key" : "provider-key language-own", onsubmit: (event) => { event.preventDefault(); return kept.submit(); }}, ...fields);
  }

  /** Keep what was entered. A new provider is opened then, since its models come next; a form that
   *  was opened meanwhile stays. `find` asks for the list of models in any case. */
  async save(id, body, find = false) {
    const {name, saving, title} = this.kept, first = !this.state.providers.length, before = this.provider(id);
    const answer = await this.send(id, {save: body}), mine = this.kept?.name === name;
    // Settings were closed at once. The list is still fetched, so that it is there the next time.
    if (!this.state) {
      const one = answer?.providers.find(({id}) => id === answer.saved);
      if (one && !one.builtin && !one.models.length) this.find(one.id); else this.models();
      return answer;
    }
    if (!answer) {
      // There is no row any more to say it in.
      if (!id && !mine) { this.problem = `${title}: ${this.notes[""]}`; delete this.notes[""]; }
      this.show();
      return null;
    }
    const {saved} = answer;
    for (const key of Object.keys(this.tests)) if (key.startsWith(`${saved}/`)) delete this.tests[key];
    if (mine && id) this.kept.saved = saving || {};
    else if (mine) { this.close(); this.open = saved; }
    this.show();
    if (mine) {
      this.focus(`edit:${saved}`);
      // With the first one the model is chosen next, which is done above it.
      if (first) $("local-ai-about")?.scrollIntoView({block: "start"}); else this.reveal();
    }
    if (this.shared(saved)) this.changed?.();
    const one = this.provider(saved), moved = Boolean(before && one && elsewhere(before.url, one.url));
    if (one && !one.builtin && (find || (before && before.url !== one.url) || !one.models.length)) this.find(saved, moved); else this.models();
    return answer;
  }

  // ── One more ──────────────────────────────────────────────────────────

  adder() {
    const {providers} = this.state;
    // The first one is what somebody came for.
    if (!providers.length) this.adding ||= "list";
    const {adding} = this, note = this.notes[""], go = (to) => { delete this.notes[""]; this.close(); this.adding = to; this.show(); };
    if (!adding) return [this.line(say("add"), "", "", this.button("add", t("spin.add"), () => { go("list"); this.enter(); }, {name: "Provider"}))];
    if (adding === "list") {
      const cancel = providers.length ? [this.button("add", t("song.cancel"), () => { go(null); this.focus("add"); })] : [];
      return [this.line(say("add"), "", "", ...cancel), this.part("list", () => this.presets((one) => { go(one); this.enter(); }))];
    }
    const title = adding.id ? make("bdi", {textContent: adding.name}) : t("helper.address");
    return [this.line(title, note || this.had(adding), note ? "error" : "", this.button("add", t("song.cancel"), () => { go("list"); this.focus(`preset:${adding.id}`); })),
      this.part(`new:${adding.id}`, () => make("div", {className: "language-provider"}, this.form("", adding)))];
  }

  presets(take) {
    const all = [...offered(this.state), {id: "", name: t("helper.address"), builtin: false, protocol: this.state.protocols[0]}];
    const box = make("div", {className: "language-presets"}), none = make("p", {className: "hint", textContent: say("nothing"), hidden: true});
    const choose = (one) => take({...one, name: one.id ? one.name : ""}), buttons = all.map((one) => this.button(`preset:${one.id}`, one.name, () => choose(one)));
    let found = all;
    const field = this.kept.fields.search = make("input", {type: "text", spellcheck: false, autocomplete: "off", dir: "auto", placeholder: say("search_provider"), oninput: () => this.kept.check(),
      onkeydown: (event) => { if (event.key === "Enter" && !event.isComposing && field.value.trim() && found.length === 1) { event.preventDefault(); choose(found[0]); } }});
    this.kept.check = () => {
      found = matching(all, field.value);
      // An address of one's own is a way out of every search.
      all.forEach((one, at) => { buttons[at].hidden = one.id !== "" && !found.includes(one); });
      none.hidden = found.length > 0;
    };
    field.setAttribute("aria-label", field.placeholder);
    field.dataset.at = "search";
    field.hidden = all.length <= 12;
    box.append(...buttons);
    return make("div", {className: "language-provider"}, field, none, box);
  }

  // ── Models ────────────────────────────────────────────────────────────

  /** The models of the open provider. Those that were chosen when it was opened stand first. */
  showModels() {
    const {kept} = this, one = this.provider(this.open);
    if (!kept?.models || !one) return;
    const known = one.models.map(({id}) => id).join("\n");
    // What is above the list stays while somebody ticks, so that nothing moves under the pointer.
    if (kept.known !== known) Object.assign(kept, {known, first: new Set(one.models.length > LONG ? chosen(one.models) : []), pick: one.models.length > 0 && !chosen(one.models).length});
    const order = [...one.models.filter(({id}) => kept.first.has(id)), ...one.models.filter(({id}) => !kept.first.has(id))];
    const query = kept.query.value, found = matching(order, query), finding = this.finding === one.id;
    kept.search.hidden = one.builtin && one.models.length <= LONG;
    if (kept.add) {
      const id = query.trim();
      kept.add.disabled = !id || one.models.some((model) => model.id === id);
      kept.find.disabled = finding;
      kept.find.textContent = say(finding ? "finding" : "find");
    }
    const mute = this.silent(one) && !this.reading(one);
    const text = this.missing ? this.missing : mute ? say("unread") : this.reading(one) ? say("reading") : query.trim() && !found.length ? say("nothing")
      : kept.pick ? say("many", {n: one.models.length}) : "";
    if (kept.many.textContent !== text) kept.many.textContent = text;
    kept.many.className = this.missing || mute ? "hint error" : "hint";
    kept.many.hidden = !text;
    const at = document.activeElement?.dataset?.at, high = kept.models.scrollTop;
    const drawn = (kept.all ? found : found.slice(0, DRAWN)).map((model) => this.modelRow(one, model));
    if (drawn.length < found.length) drawn.push(this.button("all", say("all", {n: found.length}), () => {
      kept.all = true;
      this.showModels();
      this.focus(`model:${found[DRAWN].id}`);
    }, {className: "quiet"}));
    if (mute) drawn.push(this.button("again", t("report.retry"), () => this.retry(), {className: "quiet"}));
    put(kept.models, drawn);
    kept.models.scrollTop = high;
    kept.models.hidden = !drawn.length;
    if (at) this.back([at]);
  }

  /** A model with its tick. A row that says the same stays, so that a click on it is never lost. */
  modelRow(one, model) {
    const test = this.tests[`${one.id}/${model.id}`], {rows} = this.kept, name = model.name || model.id;
    // One that was entered by hand is in no list, so it is taken away by hand too.
    const typed = !one.builtin && !model.chosen && !model.context && name === model.id && one.models.length <= LONG;
    const says = JSON.stringify([model, test, typed, this.usable]), old = rows.get(model.id);
    if (old?.says === says) return old.row;
    const field = make("input", {type: "checkbox", checked: model.chosen, onchange: () => this.tick(one.id, model, field)});
    field.dataset.at = `model:${model.id}`;
    const result = make("small", {className: test?.error ? "error" : test?.seconds ? "on" : "", textContent: !test ? "" : test.error || (test.seconds
      ? say("works", {seconds: new Intl.NumberFormat(language, {maximumFractionDigits: 1}).format(test.seconds)}) : say("testing"))});
    result.setAttribute("role", "status");
    const row = make("div", {}, make("label", {title: model.id}, field, make("bdi", {textContent: name})), result);
    // One that is not offered needs no test, and without pi there is none.
    if (model.chosen && this.usable) row.append(this.button(`test:${model.id}`, say("test"), () => this.test(one.id, model.id), {name, disabled: Boolean(test && !test.error && !test.seconds)}));
    else if (typed) row.append(this.button(`drop:${model.id}`, t("visuals.media.away"), () => this.drop(one.id, model.id), {name}));
    rows.set(model.id, {says, row});
    return row;
  }

  async tick(id, {id: model, name}, field) {
    if (!field.checked && this.helper.used?.(id, model) && !await confirmed(say("untick.sure", {name: name || model}))) { field.checked = true; return; }
    const {models} = this.provider(id);
    models.find((one) => one.id === model).chosen = field.checked;
    this.ticked.set(id, chosen(models));
    this.showModels();
    this.keep();
  }

  /** Save the choice at once, but never twice at a time: what is ticked meanwhile goes with the next.
   *  It goes on when Settings are closed. */
  async keep() {
    if (this.keeping) return;
    this.keeping = true;
    let answer = null;
    while (this.ticked.size) {
      const [[id, ids]] = this.ticked;
      delete this.notes[id];
      try { answer = await this.ask({save: {id, chosen: ids}}); }
      catch (failure) { this.notes[id] = serverText(failure.message); answer = await this.ask().catch(() => answer); }
      if (this.ticked.get(id) === ids) this.ticked.delete(id);
    }
    this.keeping = false;
    if (answer) this.take(answer);
    this.show();
    this.models();
  }

  /** Take away a model that was entered by hand. */
  async drop(id, model) {
    const models = this.provider(id).models.filter((one) => one.id !== model);
    await this.send(id, {save: {id, models: models.map(plain), chosen: chosen(models)}});
    this.show();
    this.focus("query");
    this.models();
  }

  /** Fetch the list of the provider as it is in the form now. */
  async fetch(id) {
    const {kept} = this, {url} = kept.fields;
    if (!url.value.trim()) { url.focus(); return; }
    if (!kept.changed()) { await this.find(id); return; }
    this.finding = id;
    this.showModels();
    if (await kept.submit(true)) return;
    this.finding = "";
    this.show();
    this.focus("find");
  }

  /** Ask the provider which models it has. */
  async find(id, moved = false) {
    Object.assign(this, {finding: id, missing: ""});
    this.showModels();
    const before = this.provider(id)?.models || [];
    let missing = "";
    try {
      const {found} = await this.ask({find: id}), one = this.state ? this.provider(id) : {models: before};
      if (one) this.take(await this.ask({save: {id, ...merged(one.models, found, moved)}}));
    } catch (failure) {
      missing = await this.why(failure);
      // Whether the models of the old address run at this one is not known.
      if (moved && chosen(before).length) await this.send(id, {save: {id, chosen: []}});
    }
    if (this.finding === id) this.finding = "";
    if (!this.state) return;
    if (this.open === id) this.missing = missing;
    if (missing && !this.provider(id)) this.notes[id] = missing;
    this.show();
    this.focus("find");
    if (this.open === id) this.reveal();
    if (!missing || moved) this.models();
  }

  async add(id, field) {
    const model = field.value.trim(), one = this.provider(id);
    if (!model || !one || one.models.some((other) => other.id === model)) return;
    this.missing = "";
    if (await this.send(id, {save: {id, ...added(one.models, model)}})) field.value = "";
    this.show();
    this.focus("query");
    this.models();
  }

  async test(id, model) {
    const name = `${id}/${model}`;
    this.tests[name] = {};
    this.showModels();
    try { const answer = await this.ask({test: {id, model}}); this.take(answer); this.tests[name] = {seconds: answer.tested.seconds || .1}; }
    catch (failure) { this.tests[name] = {error: await this.why(failure)}; }
    if (!this.state || this.open !== id) return;
    this.showModels();
    this.focus(`test:${model}`);
  }
}
