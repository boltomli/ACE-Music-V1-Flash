// The assistant at the side of every page: its conversations, what it is doing, what it made and
// what it asks. The service keeps the conversations and does the work (daemon/local_ai.rs), and a
// conversation goes on while nobody looks. Which language model is used is chosen in local-ai.js.
import {language, serverText, t} from "/i18n.js";
import {size} from "/pictures.js";
import {asJpeg} from "/clip-frames.js";
import {clock} from "/player.js";
import {el, shown} from "/assistant-text.js";
import {changes, step} from "/assistant-cards.js";

const icon = (path) => `<svg viewBox="0 0 16 16" aria-hidden="true">${path}</svg>`;
const ICONS = {
  send: icon('<path d="M8 13V3.500M3.800 7.500 8 3.300l4.200 4.200"/>'),
  stop: icon('<rect x="4.500" y="4.500" width="7" height="7" rx="1.400" fill="currentColor"/>'),
  plus: icon('<path d="M8 3.500v9M3.500 8h9"/>'),
  skill: icon('<path d="M8 2.500 9.500 6.500 13.500 8 9.500 9.500 8 13.500 6.500 9.500 2.500 8 6.500 6.500z"/>'),
  close: icon('<path d="m4 4 8 8M12 4l-8 8"/>'),
  talks: icon('<path d="M2.500 4h11M2.500 8h11M2.500 12h6"/>'),
  settings: icon('<path d="M2 4.700h6.200M12.300 4.700H14M2 11.300h1.700M7.800 11.300H14"/><circle cx="10.200" cy="4.700" r="2"/><circle cx="5.800" cy="11.300" r="2"/>'),
  rename: icon('<path d="M3 13l.6-2.800 7-7 2.200 2.200-7 7zM9.300 4.500l2.200 2.200"/>'),
  remove: icon('<path d="M3 4.500h10M6.300 4.500V3h3.400v1.500M4.500 4.500l.6 8.500h5.800l.6-8.500"/>'),
};
/** How long until the conversation is read again: while it is seen, while it is not, and while nobody answers. */
const SEEN = 300, UNSEEN = 2000, SILENT = 2000;
/** How many pictures go with a message, and how long their longer side is: models see no more. */
const PICTURES = 4, SIDE = 1568, SENT = "data:image/jpeg;base64,";
const SONG = "application/x-ace-song", TALK = "acemusic-assistant", OPEN = "acemusic-assistant-open", TYPED = "acemusic-assistant-typed", BESIDE = "(min-width:1100px)";
/** What a folder with skills may hold, as the service takes it. */
const SKILL_FILES = 400, SKILL_BYTES = 16 * 1024 * 1024;
/** Bytes as base64, in pieces that have room among the arguments of a call. */
const coded = (bytes) => { let text = ""; for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768)); return btoa(text); };
/** What the service notes in a conversation. Anything else is not shown. */
const NOTES = ["model_ready", "model_failed", "interrupted", "shortened", "cut", "later"];
/** The service began anew with a music model before it said one of these. */
const RESTARTED = ["model_ready", "model_failed"];
const NOBODY = {id: "", title: "", revision: -1, state: "", messages: []};
const rest = (time) => new Promise((done) => setTimeout(done, time));
const recall = (store, key) => { try { return store.getItem(key) || ""; } catch { return ""; } };
const keep = (store, key, value) => { try { if (value) store.setItem(key, value); else store.removeItem(key); } catch { /* it is forgotten with the page, then */ } };

/** The day of a conversation, or its hour when that is today. */
export function when(seconds, tongue, now = new Date()) {
  const day = new Date(seconds * 1000), today = day.toDateString() === now.toDateString(), year = day.getFullYear() === now.getFullYear() ? {} : {year: "numeric"};
  return new Intl.DateTimeFormat(tongue, today ? {timeStyle: "short"} : {month: "short", day: "numeric", ...year}).format(day);
}

/** The size and the terms of a download. Terms that stand only on a page are a link to it. */
function about(bytes, more, license = "") {
  const page = /https?:\/\/\S+/.exec(license)?.[0], word = t("project.license");
  const facts = [bytes ? size(bytes) : "", more, page ? el("a", {href: page, target: "_blank", rel: "noopener noreferrer", textContent: word}) : license && `${word} ${license}`].filter(Boolean);
  return facts.flatMap((fact, at) => at ? [" · ", fact] : [fact]);
}

/** What an order is of, in words that the page has already. */
const ORDERS = {song: "project.kind.song", video: "project.kind.video"};
/** One line of what is paid for: what and how many, by which model, how long in all, and what it is about. */
function order({kind, count, model, seconds, about: text}) {
  const facts = [ORDERS[kind] && `${t(ORDERS[kind])} × ${count}`, el("bdi", {textContent: model}), seconds ? clock(seconds) : "", text && el("bdi", {textContent: text})].filter(Boolean);
  return el("span", {className: "helper-order"}, ...facts.flatMap((fact, at) => at ? [" · ", fact] : [fact]));
}

/** What was typed and not sent, by conversation, as it was before the page was loaded again. */
function unsent() {
  try { return new Map(JSON.parse(recall(sessionStorage, TYPED) || "[]")); } catch { return new Map(); }
}

export class Assistant {
  /**
   * `api(path, data)` asks the service and `models` chooses the language model. `sight()` is what is
   * open on the page and `current()` the open song. `play`, `song`, `pictures`, `film`, `stems` and
   * `project` open what was made, `playing(id)` tells whether a song is heard
   * and `length(id)` how many seconds a finished one has. `made(songs, pictured)`
   * hears which songs are new or different and which have new pictures, `upload(file)` brings an audio file into the library, `free()` tells whether the
   * page may turn to something else by itself, `restarted()` hears that another music model may be
   * in use, and `settings()` opens the settings of the language model.
   */
  constructor(app) {
    Object.assign(this, {app, seen: NOBODY, problem: "", lost: false, songs: [], typed: unsent(), rows: [], keys: {}, places: {}});
    this.ask = async (path, data) => (await app.api(path, data)).json();
    // What is opened in a narrow window lies under the panel, which makes way for it.
    const first = (open) => (...about) => { if (!matchMedia(BESIDE).matches) this.close(); return open(...about); };
    this.act = {play: app.play, playing: app.playing, length: app.length, ...Object.fromEntries(["song", "pictures", "film", "stems", "project"].map((name) => [name, first(app[name])]))};
    this.build();
    const {text = "", songs = []} = this.typed.get("") || {};
    this.field.value = text; this.songs = songs;
    app.models.hear(() => this.model());
  }

  // ── The panel ─────────────────────────────────────────────────────────

  build() {
    const button = (name, key, onclick) => { const node = el("button", {type: "button", className: "quiet glyph", innerHTML: ICONS[name], onclick}); node.dataset.say = key; return node; };
    const place = (name) => this.places[name] = el("div", {className: `helper-${name}`});
    this.panel = el("aside", {id: "helper", hidden: true},
      el("header", {}, this.history = button("talks", "helper.talks", () => this.list()), this.title = el("h2", {dir: "auto"}),
        button("plus", "helper.new", () => this.begin()), button("close", "cover.setup.close", () => this.close())),
      this.talks = el("div", {className: "helper-talks", hidden: true}),
      this.talk = el("div", {className: "helper-talk"}, this.said = el("div", {className: "helper-said"}),
        el("div", {className: "helper-now"}, ...["draft", "wait", "asking", "queued", "begin", "wrong"].map(place))),
      this.form = el("form", {onsubmit: (event) => { event.preventDefault(); if (this.stops()) this.stop(); else this.say(); }}, place("limits"),
        el("div", {className: "helper-field"}, place("songs"),
          this.field = el("textarea", {rows: 1, dir: "auto", maxLength: 8000, oninput: () => this.fit()}),
          el("div", {className: "helper-tools"}, ...this.adding(), place("model"), button("settings", "helper.setup", () => this.app.settings()),
            this.send = el("button", {type: "submit", className: "primary glyph"})))));
    this.said.setAttribute("role", "log");
    this.places.asking.ariaLive = "polite";
    this.field.onkeydown = (event) => {
      // An input method uses Enter itself.
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); this.say(); }
    };
    this.panel.onkeydown = (event) => {
      // The keys of the editor and of the page stay out of the panel.
      event.stopPropagation();
      if (event.key !== "Escape" || event.isComposing) return;
      if (this.talks.hidden) this.close(); else { this.list(false); this.field.focus(); }
    };
    this.dropping();
    document.body.append(this.panel);
    this.words();
  }

  /** The menu for what goes with a message: pictures and audio files, the open song, or a skill. */
  adding() {
    const chooser = (key, taken, more, note) => {
      const files = el("input", {type: "file", multiple: true, hidden: true, onchange: () => { const all = [...files.files]; files.value = ""; if (all.length) taken(all); }, ...more});
      const text = el("span"), about = note && el("small");
      text.dataset.text = key;
      if (note) about.dataset.text = note;
      return [el("button", {type: "button", className: "helper-title", onclick: () => files.click()}, text, about), files];
    };
    const [choose, files] = chooser("helper.attach.file", (all) => this.attach(all), {accept: "image/png,image/jpeg,image/webp,audio/*,.mp3,.wav,.flac,.m4a,.ogg,.opus,.aac"});
    const [bring, folder] = chooser("helper.skill.add", (all) => this.bring(all), {webkitdirectory: true}, "helper.skill.about");
    const summary = el("summary", {className: "glyph", innerHTML: ICONS.plus});
    const current = el("button", {type: "button", dir: "auto", onclick: () => this.add(this.app.current())});
    summary.dataset.say = "helper.attach";
    summary.onclick = () => {
      this.readSkills();
      const song = this.app.current();
      current.hidden = !song;
      if (song) current.textContent = t("helper.attach.current", {title: song.title});
    };
    this.places.skills = el("div", {className: "helper-skills"});
    return [this.menu = el("details", {className: "menu"}, summary, el("div", {className: "menu-items"}, choose, current, el("hr"), this.places.skills, bring)), files, folder];
  }

  /** Pictures, audio files and songs of the library can be dropped on the panel, and pictures pasted. */
  dropping() {
    this.field.onpaste = (event) => {
      const {files, types} = event.clipboardData;
      // Words that were copied can have a picture of themselves beside them.
      if (!files.length || types.includes("text/plain")) return;
      event.preventDefault();
      this.attach([...files]);
    };
    const takes = ({types}) => types.includes(SONG) || types.includes("Files"), over = (on) => { if (on) this.panel.dataset.over = "true"; else delete this.panel.dataset.over; };
    this.panel.ondragover = (event) => { if (!takes(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = "copy"; over(true); };
    this.panel.ondragleave = (event) => { if (!this.panel.contains(event.relatedTarget)) over(false); };
    this.panel.ondrop = (event) => {
      if (!takes(event.dataTransfer)) return;
      event.preventDefault(); over(false);
      const song = event.dataTransfer.getData(SONG);
      if (song) this.add(JSON.parse(song)); else this.attach([...event.dataTransfer.files]);
    };
  }

  /** Every word again, also after the language was changed. */
  words() {
    this.panel.ariaLabel = t("helper.title");
    this.field.placeholder = this.field.ariaLabel = t("helper.say");
    for (const node of this.panel.querySelectorAll("[data-say]")) node.title = node.ariaLabel = t(node.dataset.say);
    for (const node of this.panel.querySelectorAll("[data-text]")) node.textContent = t(node.dataset.text);
    this.draw(true); this.model();
    if (!this.talks.hidden) this.showTalks();
  }

  toggle() { if (this.panel.hidden) this.open(); else this.close(); }

  async open({focus = true} = {}) {
    if (focus) this.from = document.activeElement;
    this.panel.hidden = false;
    this.beside();
    this.draw(true); this.model();
    if (focus) this.field.focus();
    // That the service is not there is said where the conversation is read.
    try { await this.app.models.refresh(); } catch (failure) { if (failure.status) this.fail(failure); }
  }

  close() {
    this.list(false);
    this.panel.hidden = true;
    this.beside();
    // After a reload nobody opened it.
    const {from} = this;
    (from?.isConnected && from !== document.body ? from : document.getElementById("helper-open")).focus();
    this.from = null;
  }

  /** The page makes room for the panel, and opens it again after a reload. */
  beside() {
    document.documentElement.classList.toggle("helper-open", !this.panel.hidden);
    keep(sessionStorage, OPEN, this.panel.hidden ? "" : "1");
    this.mark();
  }

  /** The button in the header says whether the panel is open, and whether something goes on in it. */
  mark() {
    const button = document.getElementById("helper-open"), {state} = this.seen;
    button.setAttribute("aria-expanded", String(!this.panel.hidden));
    button.dataset.state = !this.panel.hidden || !state ? "" : state === "asking" ? "asking" : "working";
  }

  /** The page is there: go on with the conversation of the last visit. */
  start() {
    const id = recall(localStorage, TALK);
    if (id) this.show(id);
    if (recall(sessionStorage, OPEN) && matchMedia(BESIDE).matches) this.open({focus: false});
  }

  /** The service answers again after it was away. */
  back() {
    this.problem = "";
    if (this.seen.id) { this.lost = true; this.follow(); } else this.draw();
    this.readTalks();
  }

  /** Another song or project is open. */
  moved() { this.draw(); }

  // ── The conversation ──────────────────────────────────────────────────

  busy() { return Boolean(this.seen.state); }
  /** Whether the button stops the work: nothing is written that could be sent. */
  stops() { return this.busy() && !this.field.value.trim(); }

  /** Turn to a conversation, or to a new one, which begins with its first message. */
  enter(id) {
    this.typed.set(this.seen.id, {text: this.field.value, songs: this.songs});
    const {text = "", songs = []} = this.typed.get(id) || {};
    Object.assign(this, {seen: {...NOBODY, id}, reading: null, problem: "", lost: false, songs});
    this.field.value = text;
    keep(localStorage, TALK, id);
    this.list(false);
    this.draw(true);
  }
  begin() { if (this.seen.id) this.enter(""); else this.list(false); this.field.focus(); }
  show(id) { this.enter(id); return this.follow(); }

  /** Read the conversation until it is the user's turn and nothing goes on behind it. */
  async follow() {
    const reading = this.reading = {}, {id} = this.seen;
    while (this.reading === reading) {
      try {
        const next = await this.ask(`/api/assistant?talk=${encodeURIComponent(id)}&since=${this.lost ? -1 : this.seen.revision}`);
        if (this.reading !== reading) return;
        this.lost = false;
        this.take(next);
      } catch (failure) {
        if (this.reading !== reading) return;
        if (failure.status === 404) { this.enter(""); return; }
        if (failure.status) { this.fail(failure); return; }
        // The service stopped, or begins anew with another music model.
        this.lost = true;
        this.draw();
      }
      if (!this.busy() && !this.lost && !this.seen.later) return;
      await rest(this.lost ? SILENT : this.panel.hidden || !this.busy() ? UNSEEN : SEEN);
    }
  }

  take(next) {
    const before = this.seen;
    // `later` is only in a whole view, and only while something goes on.
    this.seen = {...before, ..."title" in next ? {later: false} : {}, ...next};
    if (!before.id) { this.typed.delete(""); keep(localStorage, TALK, next.id); }
    if (next.messages && (!before.id || before.revision >= 0)) this.arrived(before.messages, next.messages);
    this.draw();
  }

  /** What was made since the last look is shown by the page too. */
  arrived(before, now) {
    // The same can be noted twice.
    const known = before.map((one) => JSON.stringify(one)), news = now.filter((one) => {
      const at = known.indexOf(JSON.stringify(one));
      return at < 0 || !known.splice(at, 1);
    });
    const notes = news.filter(({role}) => role === "note").map(({kind}) => kind);
    if (notes.some((kind) => RESTARTED.includes(kind))) this.app.restarted();
    if (notes.includes("later")) this.ended(before);
    const fresh = news.filter(changes);
    if (!fresh.length) return;
    const all = fresh.map(({card}) => card || {}), project = all.findLast((card) => card.project)?.project;
    this.app.made(all.flatMap(({songs = []}) => songs.map(({id}) => id)), all.flatMap(({pictures, clips, film, cover}) => [pictures, clips, film, cover].filter(Boolean).map(({song}) => song)));
    if (fresh.some(({name}) => name === "install_model")) this.app.models.refresh().catch(() => {});
    if (project && project.id !== this.app.sight().project && this.app.free()) this.openProject(project.id);
  }

  /** Work behind the conversation has ended: the library, the open song, the models and what the cards show can be different now. */
  ended(messages) {
    this.app.made([], [this.app.sight().song].filter(Boolean));
    this.app.models.refresh().catch(() => {});
    messages.forEach(({card}, at) => { if (card && this.rows[at]) this.rows[at].key = ""; });
  }

  /** Open a project beside the panel, and leave the cursor where it is. */
  async openProject(id) {
    const at = document.activeElement, inside = this.panel.contains(at);
    await this.app.project(id);
    if (inside && at.isConnected) at.focus();
  }

  async say() {
    const text = this.field.value.trim(), {songs, seen: {id}} = this;
    if (!text || this.sending || this.lost || songs.some(({loading}) => loading)) return;
    this.field.value = ""; this.songs = []; this.fit();
    this.sending = true;
    const pictures = songs.filter(({data}) => data), skills = songs.filter(({skill}) => skill).map(({title}) => title), ids = songs.filter(({data, skill}) => !data && !skill).map((one) => one.id);
    const sent = await this.tell({text, sight: this.app.sight(), ...ids.length ? {songs: ids} : {}, ...pictures.length ? {pictures: pictures.map(({title, data}) => ({title, data}))} : {}, ...skills.length ? {skills} : {}});
    this.sending = false;
    // What was not sent is still there to send again.
    if (!sent && this.seen.id === id && !this.field.value) { this.field.value = text; this.songs = songs; this.fit(); }
  }

  /** Tell the service something about this conversation and go on reading; whether it was heard. */
  async tell(data) {
    const {id} = this.seen;
    this.problem = "";
    try {
      const next = await this.ask("/api/assistant", id ? {talk: id, ...data} : data);
      if (this.seen.id !== id) return true;                    // another conversation is open by now
      const {unsaid, ...seen} = next;
      this.unsaid(unsaid);
      this.take(seen);
      this.low();
      this.follow();
      return true;
    } catch (failure) {
      if (this.seen.id === id) this.fail(failure);
      return false;
    }
  }
  stop() { return this.tell({stop: true}); }

  /** What was waiting when the work was stopped is there to be changed and sent again. */
  unsaid(texts = []) {
    if (!texts.length) return;
    this.field.value = [...texts, this.field.value].filter((text) => text.trim()).join("\n\n");
    this.fit(); this.field.focus();
  }
  fail(failure) { this.problem = serverText(failure.message); this.draw(); }

  /** Keep what is typed over a reload of the page. Pictures are too large for that. */
  remember() {
    this.typed.set(this.seen.id, {text: this.field.value, songs: this.songs});
    const kept = [...this.typed].map(([id, {text, songs}]) => [id, {text, songs: songs.filter(({loading, data}) => !loading && !data)}]).filter(([, {text, songs}]) => text || songs.length);
    keep(sessionStorage, TYPED, kept.length ? JSON.stringify(kept) : "");
  }

  // ── Songs and pictures that go with a message ─────────────────────────

  add(song) {
    if (!song || this.songs.some(({id}) => id === song.id)) return;
    this.songs = [...this.songs, {id: song.id, title: song.title, ...song.skill ? {skill: true} : {}}];
    this.fit(); this.field.focus();
  }

  async attach(files) {
    this.problem = "";
    await Promise.all(files.map(async (file) => {
      const picture = file.type?.startsWith("image/"), one = {title: file.name, loading: true, picture};
      if (picture && this.songs.filter((other) => other.picture).length >= PICTURES) { this.fail(Error(t("helper.attach.many", {count: PICTURES}))); return; }
      this.songs = [...this.songs, one];
      this.fit();
      try { Object.assign(one, await (picture ? this.pictured(file) : this.app.upload(file)), {loading: false}); } catch (failure) {
        for (const at of [this, ...this.typed.values()]) at.songs = at.songs.filter((other) => other !== one);
        this.fail(failure);
      }
      this.fit();
    }));
    this.field.focus();
  }

  // ── Skills ────────────────────────────────────────────────────────────

  async readSkills() {
    try { this.showSkills((await this.ask("/api/assistant/skills")).skills); } catch { /* the menu is there without them */ }
  }

  /** The skills to choose from. The model knows them all and takes one by itself when it fits. */
  showSkills(skills) {
    this.put("skills", skills, () => skills.map(({name, about}) => {
      const remove = el("button", {type: "button", className: "quiet glyph", innerHTML: ICONS.remove, title: t("project.remove"), ariaLabel: `${t("project.remove")}: ${name}`, onclick: (event) => {
        // The page closes a menu after a click on what is not in it any more.
        event?.stopPropagation();
        const sure = el("button", {type: "button", className: "quiet", textContent: t("project.list.sure"), onblur: () => sure.replaceWith(remove), onclick: async (event) => {
          event?.stopPropagation(); sure.onblur = null;
          this.songs = this.songs.filter(({id}) => id !== `skill ${name}`); this.fit();
          try { this.showSkills((await this.ask("/api/assistant/skills", {remove: name})).skills); } catch (failure) { this.fail(failure); }
        }});
        remove.replaceWith(sure); sure.focus();
      }});
      return el("div", {}, el("button", {type: "button", className: "helper-title", title: about, onclick: () => this.add({id: `skill ${name}`, title: name, skill: true})}, el("bdi", {textContent: name}), el("small", {textContent: about, dir: "auto"})), remove);
    }));
  }

  /** A folder with one skill or several is copied into the service. */
  async bring(files) {
    this.problem = "";
    const own = files.map((file) => ({file, path: file.webkitRelativePath || file.name})).filter(({path}) => !path.split("/").some((part) => part.startsWith(".") || ["node_modules", "__MACOSX", "__pycache__"].includes(part)));
    try {
      if (own.length > SKILL_FILES) throw Error("This folder has too many files");
      if (own.reduce((sum, {file}) => sum + file.size, 0) > SKILL_BYTES) throw Error("This folder is too large for a skill");
      const sent = await Promise.all(own.map(async ({file, path}) => ({path, data: coded(new Uint8Array(await file.arrayBuffer()))})));
      const {skills, added} = await this.ask("/api/assistant/skills", {files: sent});
      this.showSkills(skills);
      // The one that was added is most likely wanted now.
      if (added.length === 1) this.add({id: `skill ${added[0]}`, title: added[0], skill: true}); else this.menu.open = true;
      this.draw();
    } catch (failure) { this.fail(failure); }
  }

  /** A picture as it is sent, with a name of its own on the page. */
  async pictured(file) {
    let url;
    try { url = await (this.app.jpeg || asJpeg)(file, ({width, height}) => Math.min(1, SIDE / Math.max(width, height))); } catch { throw Error(t("clips.frame.unreadable")); }
    return {id: `picture ${this.count = (this.count || 0) + 1}`, data: url.slice(SENT.length)};
  }

  // ── Drawing ───────────────────────────────────────────────────────────

  low() { this.talk.scrollTop = this.talk.scrollHeight; }

  /** What is written, the songs that go with it, and what the button does. */
  fit() {
    this.field.style.height = "auto"; this.field.style.height = `${Math.min(this.field.scrollHeight + 2, 180)}px`;
    const stops = this.stops(), does = stops ? "stop" : "send";
    if (this.send.dataset.does !== does) { this.send.dataset.does = does; this.send.innerHTML = ICONS[does]; }
    this.send.title = this.send.ariaLabel = t(stops ? "compose.stop" : "helper.send");
    this.send.disabled = this.lost || (!stops && (!this.field.value.trim() || this.songs.some(({loading}) => loading)));
    this.put("songs", this.songs.map(({data, ...one}) => one), () => this.songs.map((song) => this.chip(song)));
    this.limits();
    this.remember();
  }

  chip({id, title, loading, data, skill}) {
    const chip = el("span", {className: "helper-chip", innerHTML: skill ? ICONS.skill : ""}, data ? el("img", {src: SENT + data, alt: ""}) : null, el("bdi", {textContent: loading ? t("library.uploading", {name: title}) : title}));
    if (!loading) chip.append(el("button", {type: "button", className: "quiet glyph", innerHTML: ICONS.close, title: t("helper.detach"), ariaLabel: `${t("helper.detach")}: ${title}`,
      onclick: () => { this.songs = this.songs.filter((one) => one.id !== id); this.fit(); this.field.focus(); }}));
    return chip;
  }

  /** What belongs at one place of the panel, which stays untouched while it is the same. */
  put(name, about, make) {
    const key = JSON.stringify(about ?? null);
    if (this.keys[name] === key) return;
    this.keys[name] = key;
    this.places[name].replaceChildren(...about && about.length !== 0 ? make(about) : []);
  }

  draw(whole = false) {
    this.mark();
    if (this.panel.hidden) return;
    const {id, messages, draft, state, asking, queued = [], error, title} = this.seen;
    const low = whole || this.talk.scrollHeight - this.talk.scrollTop - this.talk.clientHeight < 60;
    if (whole) { this.keys = {}; this.rows = []; this.said.replaceChildren(); }
    // Finished words are read aloud, but not when a whole conversation appears.
    this.said.ariaLive = whole ? "off" : "polite";
    this.title.textContent = !this.talks.hidden ? t("helper.talks") : title || t("helper.title");
    this.write(messages);
    this.put("draft", draft, (text) => shown(text));
    this.waiting();
    this.put("asking", state === "asking" && !this.lost ? asking : null, (question) => [this.question(question)]);
    this.put("queued", queued, () => queued.map((text) => el("div", {className: "helper-user"}, el("p", {textContent: text, dir: "auto"}), el("small", {textContent: t("helper.queued")}))));
    const wrong = this.problem || (error && !state ? serverText(error) : "");
    this.put("wrong", wrong ? {wrong, again: !this.problem} : null, ({again}) => [this.wrong(wrong, again)]);
    const unset = this.busy() || this.lost ? null : this.unset();
    this.put("begin", unset || (id || messages.length ? null : {ideas: this.ideas()}), ({ideas, ...missing}) => [ideas ? this.beginning(ideas) : this.setup(missing)]);
    this.loading();
    this.fit();
    if (low) this.low();
  }

  /** The messages: only those that are new or different are drawn. */
  write(messages) {
    messages.forEach((one, at) => {
      const key = JSON.stringify(one), old = this.rows[at];
      if (old?.key === key) return;
      const node = this.message(one);
      if (old) {
        if (old.node.querySelector("details[open]")) node.querySelector("details")?.setAttribute("open", "");
        old.node.replaceWith(node);
      } else this.said.append(node);
      this.rows[at] = {key, node};
    });
    for (const {node} of this.rows.splice(messages.length)) node.remove();
  }

  message(one) {
    const time = one.at ? new Date(one.at * 1000).toLocaleString(language) : "";
    if (one.role === "assistant") return el("div", {className: "helper-assistant", title: time}, ...shown(one.text));
    if (one.role === "note") return this.note(one);
    if (!["step", "user"].includes(one.role)) return el("p", {hidden: true});
    const node = one.role === "step" ? step(one, this.act) : el("div", {className: "helper-user", title: time}, el("p", {textContent: one.text, dir: "auto"}),
      one.songs?.length ? el("div", {className: "helper-songs"}, ...one.songs.map(({id, title}) => el("button", {type: "button", className: "helper-chip", onclick: () => this.act.song(id)}, el("bdi", {textContent: title})))) : null,
      one.skills?.length ? el("div", {className: "helper-songs"}, ...one.skills.map((name) => el("span", {className: "helper-chip", innerHTML: ICONS.skill}, el("bdi", {textContent: name})))) : null,
      one.pictures?.length ? el("div", {className: "helper-pictures"}, ...one.pictures.map(({file, title}) => el("img", {src: `/api/assistant/picture?${new URLSearchParams({talk: this.seen.id, name: file})}`, alt: title, title}))) : null);
    node.ariaLive = "off";
    return node;
  }

  note({kind, name = "", error}) {
    const box = el("div", {className: "helper-note", hidden: !NOTES.includes(kind)});
    if (box.hidden) return box;
    // The text of `later` is meant for the language model.
    box.append(el("p", {dir: "auto", textContent: [t(`helper.note.${kind}`, {name}), kind === "later" && name, error && serverText(error)].filter(Boolean).join("\n")}));
    if (kind === "cut") box.append(el("button", {type: "button", className: "quiet", textContent: t("helper.go_on"), onclick: () => this.tell({text: t("helper.go_on"), sight: this.app.sight()})}));
    return box;
  }

  /** What is going on, as far as no line above says so. */
  waiting() {
    const {state, progress, draft, later} = this.seen, works = state === "working" && !this.lost, counts = works && progress?.total > 0;
    const text = state === "leaving" ? t("helper.leaving") : this.lost ? t("helper.lost") : works ? serverText(progress?.text || "") : ["thinking", "waiting", "shortening"].includes(state) && !draft ? t(`helper.${state}`) : later && !state ? t("helper.later") : "";
    this.put("wait", text || counts ? {counts} : null, () => [el("p", {}, el("span"), counts ? el("span", {className: "figures"}) : null), ...counts ? [el("progress", {max: 1, ariaLabel: t("helper.state.working")})] : []]);
    const [line, bar] = this.places.wait.children;
    if (!line) return;
    const [said] = line.children;
    if (said.textContent !== text) said.textContent = text;
    if (counts) this.fill(bar, progress.done, progress.total);
  }

  /** What only the user can decide: money, downloads and where the models are. */
  question({ask, kind, name = "", items, bytes, packages, license, from_now_on: always}) {
    const install = kind === "install", text = t(install ? "helper.install" : kind === "folder" ? "helper.folder" : always ? "helper.pay.from_now_on" : "helper.pay", install ? {name} : {});
    const facts = install ? about(bytes, packages && t("helper.install.packages"), license) : items?.length ? items.map(order) : [name];
    const buttons = [["helper.pay.yes", true], ["song.cancel", false]].map(([key, agree]) => el("button", {type: "button", className: agree ? "primary" : "", textContent: t(agree && install ? "helper.install.yes" : key), onclick: async () => {
      // One answer is enough, unless it was not heard.
      for (const button of buttons) button.disabled = true;
      const heard = await this.tell({agree, ask});
      if (!heard) for (const button of buttons) button.disabled = false;
      // The cursor stays in the panel, unless it was put elsewhere meanwhile.
      const at = document.activeElement, pressed = buttons[agree ? 0 : 1];
      if (!at || at === document.body || at === pressed) (heard ? this.field : pressed).focus();
    }}));
    const box = el("div", {className: "helper-ask", ariaLabel: text}, el("p", {dir: "auto", textContent: text}), el("small", {dir: "auto"}, ...facts), el("div", {}, ...buttons));
    box.setAttribute("role", "group");
    return box;
  }

  wrong(text, again) {
    const line = el("p", {className: "helper-error", textContent: text, dir: "auto"});
    line.setAttribute("role", "alert");
    return el("div", {}, line, again ? el("button", {type: "button", textContent: t("report.retry"), onclick: () => this.tell({again: true})}) : null);
  }

  // ── An empty conversation ─────────────────────────────────────────────

  /** What can be asked for here: of the open project, or of the songs. */
  ideas() {
    if (this.app.sight().project) return [1, 2, 3].map((n) => t(`helper.film.${n}`));
    const title = this.app.current()?.title, of = (name) => title ? t(`helper.idea.${name}`, {title}) : t(`helper.idea.${name}.any`);
    return [t("helper.idea.write"), of("cover"), of("film"), t("helper.idea.models")];
  }

  beginning(ideas) {
    return el("div", {className: "helper-empty"}, el("p", {textContent: t("helper.film")}), ...ideas.map((text) => el("button", {type: "button", textContent: text, dir: "auto", onclick: () => { this.field.value = text; this.fit(); this.field.focus(); }})));
  }

  /** Why nothing can be asked: there is no model, none is chosen, or the chosen one is gone. */
  unset() {
    const {models, gone, localNote} = this.app.models;
    if (!models || models.chosen) return null;
    const lost = gone && t("helper.gone", {name: gone});
    if (models.starting || models.servers.some((one) => one.models.length)) return {said: lost || t("helper.choose"), does: t("writer.choose")};
    const [id, model] = this.offer() || [], {pull} = models, mine = pull?.model === id;
    return {said: lost || t(id ? "helper.missing" : "helper.missing.online"), does: t("helper.connect"),
      model: id && {id, name: model.name, bytes: model.size, license: model.license, runs: Boolean(mine && pull.running), failed: localNote || (mine && !pull.running && pull.error ? serverText(pull.error) : "")}};
  }

  /** The model to begin with on this computer, or nothing where none runs: its id and its card. One that is being downloaded already is it. */
  offer() {
    const {library, pull} = this.app.models.models, {supported, needs_system: old, models = {}} = library || {}, fitting = Object.entries(models).filter(([, one]) => !one.memory);
    return supported && !old ? fitting.find(([id]) => pull?.running && pull.model === id) || fitting.find(([, one]) => one.recommended) || fitting[0] : null;
  }

  setup({said, does, model}) {
    const online = el("button", {type: "button", className: model ? "quiet" : "primary", textContent: does, onclick: () => this.app.settings()});
    return el("div", {className: "helper-empty"}, el("p", {textContent: said}), model ? this.download(model) : null, online);
  }

  /** A model that can be downloaded right here, and how far that is. */
  download({id, name, bytes, license, runs, failed}) {
    const button = el("button", {type: "button", className: runs ? "" : "primary", textContent: t(runs ? "compose.stop" : "helper.download"), onclick: async () => { button.disabled = true; await this.app.models.change(runs ? {stop: true} : {pull: id}); button.disabled = false; }});
    button.ariaLabel = `${button.textContent} ${name}`;
    const bar = runs ? el("div", {className: "helper-wait"}, el("p", {}, el("span", {textContent: t("helper.state.working")}), el("span", {className: "figures"})), el("progress", {max: 1, ariaLabel: name})) : null;
    const wrong = failed ? el("p", {className: "helper-error", textContent: failed, dir: "auto"}) : null;
    wrong?.setAttribute("role", "alert");
    return el("div", {className: "helper-ask"}, el("p", {}, el("bdi", {textContent: name})), el("small", {}, ...about(bytes, "", license)), bar, wrong, el("div", {}, button));
  }

  /** The download moves on without the rest being drawn anew. */
  loading() {
    const {pull} = this.app.models.models || {}, bar = pull?.running && this.places.begin.querySelector("progress");
    if (bar) this.fill(bar, pull.done, pull.total);
  }

  fill(bar, done, total) {
    bar.value = total ? Math.min(1, done / total) : 0;
    bar.parentNode.querySelector(".figures").textContent = new Intl.NumberFormat(language, {style: "percent"}).format(bar.value);
  }

  /** What the chosen language model cannot do, as far as it matters now. */
  limits() {
    const {models, modelNote} = this.app.models, {servers = [], chosen} = models || {};
    const one = servers.find(({address}) => address === chosen?.server)?.models.find(({id}) => id === chosen.model), name = one?.name || one?.id;
    const limits = modelNote || (!one ? "" : !one.tools ? t("helper.words_only.about", {name}) : !one.vision && this.songs.some(({data}) => data) ? t("helper.blind", {name}) : "");
    this.put("limits", limits, (text) => [el("p", {className: modelNote ? "helper-error" : "", textContent: text})]);
  }

  /** The language model below the field. */
  model() {
    if (this.panel.hidden) return;
    const {models, picked} = this.app.models, {servers = [], chosen} = models || {}, now = picked || chosen, box = this.places.model;
    this.limits();
    box.hidden = !servers.some((server) => server.models.length);
    // A choice that has the cursor is not drawn anew.
    if (box.contains(document.activeElement)) { if (now) box.children[0].value = JSON.stringify([now.server, now.model]); }
    else this.put("model", {servers, now: now && [now.server, now.model]}, () => [this.app.models.select()]);
    this.draw();
  }

  // ── All conversations ─────────────────────────────────────────────────

  async list(open = this.talks.hidden) {
    this.talks.hidden = !open;
    this.talk.hidden = this.form.hidden = open;
    this.history.setAttribute("aria-expanded", String(open));
    this.known = null;
    this.draw();
    if (!open) return;
    await this.readTalks();
    if (!this.talks.contains(document.activeElement)) (this.talks.querySelector("[aria-current=true]") || this.history).focus();
  }

  /** Read the list, again and again while something goes on in one of them. */
  async readTalks() {
    if (this.talks.hidden) return;
    try { this.showTalks((await this.ask("/api/assistant/talks")).talks); } catch (failure) { this.showTalks(this.known || [], failure); }
    clearTimeout(this.later);
    if (this.known.some(({state}) => state)) this.later = setTimeout(() => this.readTalks(), UNSEEN);
  }

  showTalks(talks = this.known || [], failure = null) {
    // A name that is being typed, and a question whether to delete, are not taken away.
    if (this.known && this.talks.querySelector("input,[data-sure]")) return;
    const told = JSON.stringify([talks, language, failure?.message]);
    if (this.known && this.told === told) return;
    Object.assign(this, {known: talks, told});
    const text = failure ? serverText(failure.message) : talks.length ? "" : t("helper.talks.none");
    this.talks.replaceChildren(...text ? [el("p", {className: failure ? "helper-error" : "", textContent: text})] : [], ...talks.map((talk) => this.entry(talk)));
  }

  entry(talk) {
    const title = talk.title || t("helper.new"), state = !talk.state ? "" : t(talk.state === "asking" ? "helper.talks.asks" : "helper.state.working");
    const tool = (name, key, onclick) => el("button", {type: "button", className: "quiet glyph", innerHTML: ICONS[name], title: t(key), ariaLabel: `${t(key)}: ${title}`, onclick});
    const open = el("button", {type: "button", className: "quiet helper-title", onclick: () => { this.show(talk.id); this.field.focus(); }}, el("bdi", {textContent: title}), el("small", {textContent: [when(talk.changed, language), state].filter(Boolean).join(" · ")}));
    open.setAttribute("aria-current", String(talk.id === this.seen.id));
    // What was said cannot be brought back, so deleting it is asked once more.
    const remove = tool("remove", "project.remove", () => {
      const sure = el("button", {type: "button", className: "quiet", textContent: t("project.list.sure"), onblur: () => sure.replaceWith(remove), onclick: () => { sure.onblur = null; this.forget(talk.id, sure); }});
      sure.dataset.sure = "true";
      remove.replaceWith(sure); sure.focus();
    });
    const rename = tool("rename", "project.list.rename", () => this.rename(talk, open)), node = el("div", {className: "helper-entry"}, open, rename, remove);
    node.dataset.state = talk.state;
    return node;
  }

  rename(talk, open) {
    const field = el("input", {type: "text", maxLength: 80, value: talk.title, dir: "auto", ariaLabel: t("project.list.rename")});
    const done = async (save, focus) => {
      field.onblur = null;
      const title = field.value.trim();
      let failed = null;
      if (save && title && title !== talk.title) {
        try { await this.ask("/api/assistant", {talk: talk.id, title}); talk.title = title; if (this.seen.id === talk.id) this.seen.title = title; } catch (failure) { failed = failure; }
      }
      // The names of its buttons have the title in them.
      const entry = this.entry(talk);
      field.parentNode.replaceWith(entry);
      if (failed) this.showTalks(this.known, failed); else if (focus) entry.querySelector(".glyph").focus();
    };
    field.onblur = () => done(true, false);
    field.onkeydown = (event) => {
      event.stopPropagation();
      if (!event.isComposing && ["Enter", "Escape"].includes(event.key)) done(event.key === "Enter", true);
    };
    open.replaceWith(field); field.focus(); field.select();
  }

  async forget(id, sure) {
    try {
      const {talks} = await this.ask("/api/assistant", {talk: id, delete: true});
      this.typed.delete(id);
      if (this.seen.id === id) {
        Object.assign(this, {seen: NOBODY, reading: null, problem: "", lost: false, songs: []});
        this.field.value = "";
        keep(localStorage, TALK, "");
        this.draw(true);
      }
      this.remember();
      this.known = null;
      this.showTalks(talks);
    } catch (failure) { sure.remove(); this.showTalks(this.known || [], failure); }
    this.history.focus();
  }
}
