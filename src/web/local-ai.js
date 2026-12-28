// The language models of this computer: which there are, which one is used and the way to another,
// and the assistant beside an open project, which changes it with tools. The service finds and runs
// the models and does the work (daemon/local_ai.rs); this only shows the conversation, which
// belongs to the project. What a model writes for the song form is in song-words.js.
import {language, serverText, t} from "/i18n.js";
import {size} from "/pictures.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((one) => one !== null && one !== undefined)); return node; };
const icon = (path) => `<svg viewBox="0 0 16 16" aria-hidden="true">${path}</svg>`;
const ICONS = {
  send: icon('<path d="M8 13V3.500M3.800 7.500 8 3.300l4.200 4.200"/>'),
  stop: icon('<rect x="4.500" y="4.500" width="7" height="7" rx="1.400" fill="currentColor"/>'),
  fresh: icon('<path d="M8 3.500v9M3.500 8h9"/>'),
  close: icon('<path d="m4 4 8 8M12 4l-8 8"/>'),
};
const BUSY = 300, TOOLS = ["make_song", "list_songs", "show_song", "draw_artwork", "make_music_video", "new_project", "read_project", "edit_project", "make_for_project", "look_at_project", "undo_project_change", "caption_project", "export_project"];
const rest = (time) => new Promise((done) => setTimeout(done, time));

export class LocalAi {
  /**
   * `api(path, data)` asks the service, `settings()` opens the settings of assistants, `place()`
   * tells which project is open and what is selected, `song(id)` and `project(id)` open one.
   */
  constructor(app) {
    this.app = app;
    this.ask = async (path, data) => (await app.api(path, data)).json();
    this.seen = {revision: -1, state: "", messages: []};
    this.build();
  }

  // ── The panel ─────────────────────────────────────────────────────────

  build() {
    const button = (name, key, onclick) => { const node = el("button", {type: "button", className: "quiet glyph", innerHTML: ICONS[name], onclick}); node.dataset.say = key; return node; };
    this.panel = el("aside", {id: "helper", hidden: true},
      el("header", {}, this.title = el("h2"), this.model = el("button", {type: "button", className: "quiet", dir: "ltr", onclick: () => this.app.settings()}),
        this.fresh = button("fresh", "helper.new", () => this.clear()), button("close", "cover.setup.close", () => this.close())),
      this.list = el("div", {className: "helper-talk", ariaLive: "polite"}),
      el("form", {onsubmit: (event) => { event.preventDefault(); if (this.busy()) this.stop(); else this.say(this.field.value); }},
        this.field = el("textarea", {rows: 1, dir: "auto", maxLength: 8000, oninput: () => this.fit()}),
        this.send = el("button", {type: "submit", className: "primary glyph"})));
    this.field.onkeydown = (event) => {
      // The editor's keys stay out of what is typed; an input method uses Enter itself.
      event.stopPropagation();
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); if (!this.busy()) this.say(this.field.value); }
      if (event.key === "Escape") this.close();
    };
    document.body.append(this.panel);
    this.words();
  }

  /** Every word again, also after the language was changed. */
  words() {
    this.title.textContent = this.panel.ariaLabel = t("helper.title");
    this.field.placeholder = this.field.ariaLabel = t("helper.say");
    for (const node of this.panel.querySelectorAll("[data-say]")) node.title = node.ariaLabel = t(node.dataset.say);
    if (this.models) this.showModels();
    this.draw(true);
  }

  toggle() { if (this.panel.hidden) this.open(); else this.close(); }

  async open() {
    this.panel.hidden = false;
    document.documentElement.classList.add("helper-open");
    this.field.focus();
    this.draw(true);
    try { await this.refresh(); } catch (failure) { this.fail(failure); }
    this.moved();
  }

  close() {
    this.panel.hidden = true;
    document.documentElement.classList.remove("helper-open");
    this.turn = null;
  }

  /** The project was opened, which has its own conversation, or left. */
  moved() {
    const {id = ""} = this.app.place();
    if (id !== this.id) { this.id = id; this.seen = {revision: -1, state: "", messages: []}; this.problem = ""; }
    if (this.panel.hidden) return;
    if (!id) { this.close(); return; }
    this.draw(true);
    this.follow();
  }

  busy() { return Boolean(this.seen.state); }

  /** Read the conversation until it is the user's turn. */
  async follow() {
    const turn = this.turn = {}, id = this.id;
    try {
      do {
        const next = await this.ask(`/api/assistant?place=${encodeURIComponent(id)}&since=${this.seen.revision}`);
        if (this.turn !== turn) return;
        this.take(next);
        if (this.busy()) await rest(BUSY);
      } while (this.turn === turn && this.busy());
    } catch (failure) { if (this.turn === turn) this.fail(failure); }
  }

  take(next) {
    const known = new Set(this.seen.messages?.filter(({state}) => state === "done").map((one) => one.id));
    const fresh = this.seen.revision >= 0;
    this.seen = {...this.seen, ...next};
    if (!next.messages) return;
    if (fresh && next.messages.some(({role, state, id}) => role === "step" && state === "done" && id && !known.has(id))) this.app.made();
    this.draw();
  }

  async say(text) {
    text = text.trim();
    if (!text || this.busy()) return;
    this.problem = "";
    try {
      const {id, ...about} = this.app.place();
      this.take(await this.ask("/api/assistant", {place: this.id, text, ...about}));
      this.field.value = ""; this.fit();
      this.follow();
    } catch (failure) { this.fail(failure); }
  }

  async tell(data) { try { this.take(await this.ask("/api/assistant", {place: this.id, ...data})); } catch (failure) { this.fail(failure); } }
  stop() { return this.tell({stop: true}); }
  async clear() { this.problem = ""; await this.tell({clear: true}); this.draw(true); this.field.focus(); }
  fail(failure) { this.problem = serverText(failure.message); this.draw(true); }
  fit() { this.field.style.height = "auto"; this.field.style.height = `${Math.min(this.field.scrollHeight + 2, 160)}px`; }

  draw(whole = false) {
    if (this.panel.hidden && !whole) return;
    const {messages = [], draft, state, progress} = this.seen, busy = this.busy();
    this.send.innerHTML = busy ? ICONS.stop : ICONS.send;
    this.send.title = this.send.ariaLabel = t(busy ? "compose.stop" : "helper.send");
    this.fresh.disabled = !messages.length;
    const chosen = this.models?.chosen;
    this.model.textContent = chosen?.name || "";
    this.model.title = t("helper.model"); this.model.hidden = !chosen;
    const low = this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < 60;
    const rows = messages.map((one) => one.role === "step" ? this.step(one) : el("p", {className: `helper-${one.role}`, dir: "auto", textContent: one.role === "assistant" ? one.text.replace(/\*\*/g, "") : one.text}));
    if (draft) rows.push(el("p", {className: "helper-assistant", dir: "auto", textContent: draft}));
    else if (state === "thinking") rows.push(el("p", {className: "helper-wait", textContent: t("helper.thinking")}));
    if (state === "working" && progress) rows.push(el("p", {className: "helper-wait", dir: "ltr", textContent: progress}));
    if (state === "asking") rows.push(el("div", {className: "helper-ask"}, el("p", {textContent: t("helper.pay")}), el("div", {},
      el("button", {type: "button", className: "primary", textContent: t("helper.pay.yes"), onclick: () => this.tell({agree: true})}), el("button", {type: "button", textContent: t("song.cancel"), onclick: () => this.tell({agree: false})}))));
    const wrong = this.problem || (this.seen.error && serverText(this.seen.error));
    if (wrong) rows.push(el("p", {className: "helper-error", role: "alert", textContent: wrong}));
    if (!messages.length && !busy) rows.unshift(this.beginning());
    this.list.replaceChildren(...rows);
    if (low || whole) this.list.scrollTop = this.list.scrollHeight;
  }

  /** One use of a tool: a line, and what it made can be opened. */
  step({name, state, title, id, file, error}) {
    const known = TOOLS.includes(name), node = el("div", {className: "helper-step", title: error || file || ""}, el("i"), el("span", {textContent: known ? t(`helper.step.${name}`) : name}));
    node.dataset.state = state;
    const open = {make_song: () => this.app.song(id), new_project: () => this.app.project(id)}[name];
    if (state === "done" && id && title && open) node.append(el("button", {type: "button", className: "quiet", dir: "auto", textContent: title, onclick: open}));
    return node;
  }

  /** An empty conversation: what can be asked, or how to get a model. */
  beginning() {
    if (this.models && !this.models.chosen) return el("div", {className: "helper-empty"}, el("p", {textContent: t("helper.none")}), el("button", {type: "button", className: "primary", textContent: t("helper.setup"), onclick: () => this.app.settings()}));
    return el("div", {className: "helper-empty"}, el("p", {textContent: t("helper.film")}), ...[1, 2, 3].map((n) => el("button", {type: "button", textContent: t(`helper.film.${n}`), onclick: (event) => { this.field.value = event.target.textContent; this.fit(); this.field.focus(); }})));
  }

  // ── The models, in Settings ───────────────────────────────────────────

  async refresh() {
    this.models = await this.ask("/api/language");
    this.showModels(); this.draw(true);
  }

  /** Change the model, the address or a download, and show what became of it. */
  async change(data) {
    this.modelNote = "";
    try { this.models = await this.ask("/api/language", data); } catch (failure) { this.modelNote = serverText(failure.message); }
    this.showModels(); this.draw(true);
  }

  showModels() {
    const {servers, chosen, address, library, pull} = this.models, found = servers.filter(({models}) => models.length), row = (...inside) => el("div", {className: "set-row"}, ...inside);
    const words = (title, note, ltr) => { const small = el("small", {textContent: note}); if (ltr) small.dir = "ltr"; return el("span", {}, el("span", {textContent: title, dir: "auto"}), small); };
    const rows = [];
    if (found.length) {
      const select = el("select", {ariaLabel: t("helper.model")});
      for (const server of found) select.append(el("optgroup", {label: server.name || server.address}, ...server.models.map((one) => el("option", {value: JSON.stringify([server.address, one.id]), textContent: one.tools ? one.name || one.id : t("helper.words_only", {name: one.name || one.id}), selected: chosen?.model === one.id && chosen.server === server.address}))));
      select.onchange = () => { const [server, model] = JSON.parse(select.value); this.change({server, model}); };
      rows.push(row(words(t("helper.model"), t("helper.model.about")), select));
    }
    const cannot = library.needs_system ? t("helper.system", {system: library.needs_system}) : library.supported ? "" : t("helper.unsupported");
    if (cannot) rows.push(row(words("ACE Music", cannot)));
    else for (const [id, one] of Object.entries(library.models)) {
      const mine = pull?.model === id, running = mine && pull.running;
      if (one.here && !running) continue;
      const note = mine && pull.error ? serverText(pull.error) : running ? new Intl.NumberFormat(language, {style: "percent"}).format(pull.total ? pull.done / pull.total : 0)
        : one.memory ? t("helper.memory", {needed: Math.ceil(one.size / 2 ** 30), memory: Math.round(one.memory / 2 ** 30)}) : one.recommended ? t("pictures.recommended") : "";
      const button = el("button", {type: "button", textContent: t(running ? "compose.stop" : "helper.download"), disabled: Boolean(one.memory || (pull?.running && !mine)), onclick: () => this.change(running ? {stop: true} : {pull: id})});
      button.ariaLabel = `${button.textContent} ${one.name}`;
      const text = words(`${one.name} · ${size(one.size)}`, note);
      if (mine && pull.error) text.lastChild.className = "error";
      rows.push(row(text, button));
    }
    const field = el("input", {type: "text", dir: "ltr", spellcheck: false, value: address || "", placeholder: "http://127.0.0.1:8080", ariaLabel: t("helper.address")});
    const form = el("form", {className: "helper-address", onsubmit: (event) => { event.preventDefault(); this.change({address: field.value}); }}, field, el("button", {type: "submit", textContent: t("providers.save")}));
    rows.push(row(words(t("helper.address"), t("helper.address.about")), form));
    if (!this.typing()) $("local-ai-models").replaceChildren(...rows);
    $("local-ai-note").textContent = this.modelNote || "";
    clearTimeout(this.again);
    if (pull?.running) this.again = setTimeout(() => this.refresh().catch(() => {}), 1000);
    this.onmodels?.();
  }

  /** Nothing is drawn anew under somebody who types an address. */
  typing() { const at = document.activeElement; return at?.matches("#local-ai-models input") && at.value !== at.defaultValue && !this.modelNote; }
}
