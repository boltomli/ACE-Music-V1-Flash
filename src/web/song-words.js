// The words of a new song. The simple form makes a whole song of one idea, which a language model
// of this computer writes out. In the advanced form the same model expands the description and
// writes or changes the lyrics, and Spin's ingredients are offered as tags.
import {language, serverText, t} from "/i18n.js";
import {GENRES, INSTRUMENTS, VIBES} from "/spin-mix.js";
import {steady} from "/steady.js";
import {SUBJECTS, shuffled} from "/spin-words.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const rest = (time) => new Promise((done) => setTimeout(done, time));
const BUSY = 300, INSTRUMENTAL = "[Instrumental]";

const plain = (text) => text.replace(/\*\*/g, "").replace(/^```\w*$/gm, "").replace(/^#+ */gm, "").replace(/[ \t]+$/gm, "").trim();
/** A description as the form shows it. */
export const described = (text) => plain(text).replace(/^description: */i, "").replace(/\s*\n\s*/g, " ");
/** Lyrics as the form shows them. */
export const sung = (text) => plain(text).replace(/^lyrics: *\n/i, "").replace(/\n{3,}/g, "\n\n");
/** A whole song as the model writes it, also while it is still writing: the description, a line of dashes, the lyrics. */
export function written(text) {
  const line = /^[ \t]*-{3,}[ \t]*$/m.exec(text), head = line ? text.slice(0, line.index) : text, tail = line ? text.slice(line.index + line[0].length) : "";
  // The dashes may be on their way.
  return {caption: described(line ? head : head.replace(/\n-{0,2}\s*$/, "")), lyrics: sung(tail), complete: Boolean(line)};
}

const KINDS = {genre: Object.keys(GENRES), instrument: Object.keys(INSTRUMENTS), vibe: Object.keys(VIBES), voice: ["female", "male", "duet"]};
// Whether one of a genre's styles plays an instrument: "strings" has a string section.
const plays = (genre, instrument) => new RegExp(`\\b${INSTRUMENTS[instrument].split(" ")[0]}`, "i").test(GENRES[genre].styles.join(" "));

/** Tags a description does not have yet. With a genre in it they are those that go with the genre. */
export function suggest(text, name, roll = Math.random, count = 7) {
  const said = text.toLowerCase(), has = (kind, key) => [name(kind, key), key].some((word) => word.length > 1 && said.includes(word.toLowerCase()));
  const free = (kind, fits = () => true) => shuffled(KINDS[kind].filter((key) => !has(kind, key) && fits(key)), roll).map((key) => name(kind, key));
  const genre = KINDS.genre.filter((key) => has("genre", key)).sort((a, b) => name("genre", b).length - name("genre", a).length)[0];
  const voice = KINDS.voice.some((key) => has("voice", key)) ? [] : free("voice").slice(0, 1);
  const [first, second, third] = free("vibe");
  let tags;
  if (genre) {
    const [low, high] = GENRES[genre].bpm, fitting = free("instrument", (key) => plays(genre, key));
    const tempo = /\d\s*bpm/i.test(text) ? [] : [`${Math.round(low + roll() * (high - low))} BPM`];
    tags = [...tempo, ...fitting.slice(0, 2), ...voice, first, ...fitting.slice(2, 3), second, third, ...free("instrument", (key) => !plays(genre, key))];
  } else {
    const [a, b, c, ...others] = free("genre"), [one, two] = free("instrument");
    tags = [a, b, ...voice, c, one, first, others[0], two, second];
  }
  return [...new Set(tags.filter(Boolean))].slice(0, count);
}

/** The description with one more tag, separated the way its language does. */
export function tagged(text, tag, code) {
  const bare = text.trimEnd();
  if (!bare) return tag;
  if (/[,，、،.。;；:：]$/.test(bare)) return bare + (/[,.;:،]$/.test(bare) ? " " : "") + tag;
  return bare + ({zh: "，", ja: "、", ar: "، "}[code] || ", ") + tag;
}

// What can be asked of lyrics with one click. The model is told in English, more exactly than a button can say.
const CHANGES = {
  plain: "Say every line the way people talk to each other every day, with the same meaning. Keep the sections and the number of lines.",
  more: "Add one new section after the last one that continues the song.",
  rhyme: "Rewrite the lines so that they end in other words than now and the lines of each section rhyme with each other. Keep the meaning, the sections and the number of lines.",
  chorus: "Make the chorus shorter: keep only its strongest lines.",
};

export class SongWords {
  /** `ask` speaks to the service, `helper` knows the models, `changed` is told when Generate may have changed, `add` opens the place where a model is downloaded, `tempo` is that of a song that is covered. */
  constructor({ask, helper, changed, add, tempo = () => 0}) {
    Object.assign(this, {ask, helper, changed, add, tempo, writing: "", sings: true, before: {}, missing: ""});
    const {caption, lyrics} = this.fields, idea = $("idea");
    this.mode = this.stored("mode") === "simple" ? "simple" : "advanced";
    for (const choice of document.querySelectorAll("#mode input")) choice.onchange = () => this.choose(choice.value);
    idea.value = this.stored("idea") || "";
    idea.oninput = () => this.keep("idea", idea.value);
    idea.onkeydown = (event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); $("form").requestSubmit(); } };
    $("idea-instrumental").onchange = () => this.show();
    $("caption-expand").onclick = () => this.expand();
    $("caption-more").onclick = () => this.tags(true);
    $("lyrics-help-open").onclick = () => { if (this.writing === "lyrics") this.stop(); else this.help($("lyrics-help").hidden); };
    $("lyrics-help-close").onclick = () => this.help(false);
    $("lyrics-go").onclick = () => this.lyric($("lyrics-idea").value.trim());
    $("lyrics-idea").onkeydown = (event) => {
      if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); $("lyrics-go").click(); }
      if (event.key === "Escape") { event.stopPropagation(); this.help(false); }
    };
    for (const [name, field] of Object.entries({caption, lyrics})) {
      $(`${name}-undo`).onclick = () => { field.value = this.before[name]; $(`${name}-undo`).hidden = true; this.show(); };
      // What was typed since is not to be undone with it.
      field.addEventListener("input", () => { $(`${name}-undo`).hidden = true; this.show(); });
    }
    caption.addEventListener("input", () => { clearTimeout(this.typing); this.typing = setTimeout(() => this.tags(), 500); });
    // Asked again each time: a program with models may have been started since.
    $("writer-model").onclick = () => { this.open = $("writer-switcher").hidden; this.helper.refresh().catch(() => {}); this.show(); };
    $("writer-add").onclick = () => this.add();
    helper.hear(() => this.show());
    this.choose(this.mode);
    this.tags(true);
  }

  get fields() { const {caption, lyrics} = $("form").elements; return {caption, lyrics}; }
  get simple() { return $("form").dataset.mode === "simple"; }
  get chosen() { return this.helper.models?.chosen; }

  stored(name) { try { return (name === "idea" ? sessionStorage : localStorage).getItem(`compose-${name}`); } catch { return null; } }
  keep(name, value) { try { (name === "idea" ? sessionStorage : localStorage).setItem(`compose-${name}`, value); } catch { /* storage can be unavailable */ } }

  /** The simple or the advanced form. Speech and effects have only one. */
  choose(mode) {
    this.mode = mode;
    this.keep("mode", mode);
    this.missing = "";
    this.show();
    if (this.simple && !this.chosen) this.helper.refresh().catch(() => {});
  }

  /** Something filled the fields of the advanced form, which is where they are seen. */
  filled() { if (this.mode === "simple") this.choose("advanced"); this.tags(); this.show(); }

  /** Another song model, or one that is loaded now: whether it is asked for songs, and whether they have words. It may write them itself. */
  model({music, sings, name, loaded}) {
    const known = this.loaded !== undefined, other = this.music !== music || this.name !== name || this.loaded !== loaded;
    Object.assign(this, {sings, music, name, loaded});
    if (known && other && (this.simple || this.helper.models)) this.helper.refresh().catch(() => {});
    this.show();
  }

  /** Whether the simple form waits for something before Generate can be pressed. */
  get blocked() {
    return Boolean(this.writing) || (this.simple && this.writes() && Boolean(this.helper.models) && !this.chosen);
  }

  // The simple form needs a writer unless nothing is sung.
  writes() { return this.sings && !this.quiet; }
  get quiet() { return $("idea-instrumental").checked; }

  show() {
    const music = this.music !== false, form = $("form"), {lyrics} = this.fields;
    form.dataset.mode = music && this.mode === "simple" ? "simple" : "advanced";
    $("mode").hidden = !music;
    for (const choice of document.querySelectorAll("#mode input")) choice.checked = choice.value === this.mode;
    $("idea-voice").hidden = !this.sings;
    for (const id of ["caption-expand", "caption-tags"]) $(id).hidden = !music;
    const change = this.changes();
    this.say("caption-expand", this.writing === "caption" ? "compose.stop" : "words.expand");
    this.say("lyrics-help-open", this.writing === "lyrics" ? "compose.stop" : change ? "words.change" : "words.write");
    $("lyrics-help-open").ariaExpanded = String(!$("lyrics-help").hidden);
    $("lyrics-idea").placeholder = $("lyrics-idea").ariaLabel = t(change ? "words.how" : "words.about");
    $("lyrics-changes").hidden = !change;
    if (!$("lyrics-changes").childElementCount) $("lyrics-changes").append(...Object.entries(CHANGES).map(([name, ask]) => el("button", {type: "button", onclick: () => this.lyric(ask)}, el("span"))));
    [...$("lyrics-changes").children].forEach((button, n) => { button.firstChild.textContent = t(`words.${Object.keys(CHANGES)[n]}`); });
    for (const button of document.querySelectorAll("#caption-expand,#lyrics-help-open,#lyrics-go,#lyrics-changes button")) button.disabled = Boolean(this.writing) && !button.id.startsWith(`${this.writing}-`);
    $("lyrics-go").disabled ||= Boolean(this.writing);
    this.fields.caption.readOnly = this.writing === "caption";
    lyrics.readOnly = this.writing === "lyrics";
    Object.assign($("idea"), {readOnly: this.writing === "idea", required: this.simple});
    this.showWriter();
    this.changed();
  }

  say(id, key) { const label = $(id).querySelector("span"); label.dataset.i18n = key; label.textContent = t(key); }
  // Lyrics that are there are changed, by a model that can.
  changes() { return Boolean(this.fields.lyrics.value.trim()) && this.chosen?.edits !== false; }

  /** Every word again after the language was changed. */
  words() { this.tags(true); this.show(); }

  help(open) {
    $("lyrics-help").hidden = !open;
    this.missing = "";
    this.show();
    if (!open) return;
    $("lyrics-idea").focus();
    if (!this.helper.models) this.helper.refresh().catch(() => {});
  }

  // ── Tags ──────────────────────────────────────────────────────────────

  tags(again = false) {
    const {caption} = this.fields, name = (kind, key) => t(`spin.${kind}.${key}`);
    const genres = KINDS.genre.filter((key) => caption.value.toLowerCase().includes(name("genre", key).toLowerCase())).join();
    // The row stays while somebody types, until the genre changes or one of its tags was written.
    const used = [...$("caption-list").children].some((node) => caption.value.includes(node.textContent));
    if (!again && !used && genres === this.genres) return;
    this.genres = genres;
    $("caption-list").replaceChildren(...suggest(caption.value, name).map((tag) => el("button", {type: "button", textContent: tag, onclick: () => {
      caption.value = tagged(caption.value, tag, language);
      $("caption-undo").hidden = true;
      this.tags(true); this.show();
    }})));
  }

  /** An idea for the simple form that somebody chose. `quiet` says whether it has no voice, when that is known. */
  take(idea, quiet) {
    $("idea").value = idea;
    this.keep("idea", idea);
    if (quiet !== undefined) $("idea-instrumental").checked = quiet;
    this.show();
  }

  /** An idea made up for the simple form. */
  random() {
    const pick = (list) => list[Math.floor(Math.random() * list.length)];
    const tags = [t(`spin.subject.${pick(SUBJECTS)}`), t(`spin.genre.${pick(KINDS.genre)}`), t(`spin.vibe.${pick(KINDS.vibe)}`)];
    this.take(tags.reduce((text, tag) => tagged(text, tag, language), ""));
  }

  // ── Writing ───────────────────────────────────────────────────────────

  /** Ask the model, and show what it writes while it writes. Nothing when it was stopped or failed: `place` then says why. */
  async write(place, data, show = () => {}) {
    const note = $(`${place}-note`);
    this.writing = place; this.stopped = false; this.missing = "";
    note.textContent = t("words.writing"); note.classList.remove("error");
    this.show();
    let text = "";
    try {
      let seen = await this.ask("/api/assistant", {place: "write", locale: language, ...data});
      while (true) {
        const now = seen.draft || seen.messages?.findLast(({role}) => role === "assistant")?.text;
        if (now) { text = now; show(text); }
        if (!seen.state) break;
        note.textContent = t(seen.state === "waiting" ? "helper.waiting" : "words.writing");
        await rest(BUSY);
        seen = {...seen, ...await steady(() => this.ask(`/api/assistant?place=write&since=${seen.revision}`))};
      }
      if (seen.error) throw new Error(seen.error);
      note.textContent = "";
      if (this.stopped) text = "";
    } catch (failure) {
      text = "";
      note.textContent = serverText(failure.message); note.classList.add("error");
    }
    this.writing = "";
    this.show();
    return text;
  }

  stop() { this.stopped = true; return this.ask("/api/assistant", {place: "write", stop: true}).catch(() => {}); }

  /** Whether there is a model; without one the way to it opens below `place`. */
  async ready(place) {
    if (!this.chosen) await this.helper.refresh().catch(() => {});
    this.missing = this.chosen ? "" : place;
    this.show();
    return Boolean(this.chosen);
  }

  /** Write into a field of the advanced form. What stood there comes back with one click, and by itself when nothing was written. */
  async fill(name, data, tidy) {
    const field = this.fields[name], before = field.value;
    const text = await this.write(name, data, (now) => { field.value = tidy(now); field.scrollTop = field.scrollHeight; });
    if (!text) { field.value = before; this.show(); return; }
    field.scrollTop = 0;
    this.before[name] = before;
    $(`${name}-undo`).hidden = false;
    // Words of a plan replace the description later; new words need a new plan.
    if ($("form").elements.plan_caption?.value) $("plan-clear").click();
    this.tags(); this.show();
  }

  async expand() {
    if (this.writing) { this.stop(); return; }
    const {caption, lyrics} = this.fields, idea = caption.value.trim();
    if (!idea) { caption.focus(); return; }
    if (await this.ready("caption")) await this.fill("caption", {text: idea, want: "caption", lyrics: lyrics.value, tempo: this.tempo()}, described);
  }

  async lyric(asked) {
    if (this.writing) return;
    if (!await this.ready("lyrics")) return;
    const {caption, lyrics} = this.fields, change = this.changes(), text = asked || (change ? "" : caption.value.trim());
    if (!text) { $("lyrics-idea").focus(); return; }
    await this.fill("lyrics", {text, want: "lyrics", caption: caption.value, ...(change ? {lyrics: lyrics.value} : {})}, sung);
    if (!$("lyrics-undo").hidden) $("lyrics-idea").value = "";
  }

  /** The idea of the simple form. Its box says so when there is none. */
  idea() {
    const box = $("idea"), idea = box.value.trim();
    if (!idea) { box.value = ""; box.reportValidity(); }
    return idea;
  }

  /** What Generate sends in the simple form, or nothing while it cannot. `lyrics` are those of a song that is covered. */
  async song(lyrics = "") {
    const idea = this.idea(), quiet = !this.writes();
    if (!idea) return null;
    if (!this.chosen) await this.helper.refresh().catch(() => {});
    const words = quiet ? this.sings ? INSTRUMENTAL : "" : lyrics;
    // An idea is description enough when nothing has to be sung.
    if (!this.chosen) { this.show(); return quiet ? {caption: idea, lyrics: words} : null; }
    const text = await this.write("idea", {text: idea, ...(quiet ? {instrumental: true} : words ? {want: "description", lyrics: words} : {}), tempo: this.tempo()});
    if (!text) return null;
    const song = quiet || words ? {caption: described(text), lyrics: words} : written(text);
    if (!song.caption || (!quiet && !song.lyrics)) { $("idea-note").textContent = t("words.none"); $("idea-note").classList.add("error"); return null; }
    // The advanced form shows what was sung, unless it holds words of somebody's own.
    const {fields} = this, own = Object.entries(fields).some(([name, field]) => field.value.trim() && field.value !== this.made?.[name]);
    const {caption, lyrics: sings} = song;
    if (!own) { this.made = {caption, lyrics: sings}; fields.caption.value = caption; fields.lyrics.value = sings; }
    return {caption, lyrics: sings};
  }

  /** The lyrics of a song that is covered, unless there are some. */
  covered(lyrics) {
    const field = this.fields.lyrics;
    if (field.value.trim() || !lyrics) return;
    field.value = lyrics;
    this.made = {...this.made, lyrics};
    this.show();
  }

  // ── The model that writes ─────────────────────────────────────────────

  showWriter() {
    const box = $("writer"), models = this.helper.models, {chosen} = this, simple = this.simple && this.writes();
    const place = this.missing && this.fields[this.missing].closest(".field");
    box.hidden = !simple && !place;
    if (box.hidden) { this.open = false; return; }
    const before = place || $("simple");
    if (before.nextElementSibling !== box) before.after(box);
    $("writer-model").textContent = chosen?.name || t("writer.choose");
    const open = this.open || Boolean(models && !chosen);
    $("writer-switcher").hidden = !open;
    $("writer-model").ariaExpanded = String(open);
    if (!open || !models) return;
    const list = $("writer-models"), rows = [];
    for (const server of models.servers.filter((one) => one.models?.length)) {
      rows.push(el("h4", {textContent: server.name || server.address}));
      for (const one of server.models) {
        const now = chosen?.model === one.id && chosen.server === server.address, row = el("button", {type: "button", dir: "ltr", textContent: one.name || one.id, disabled: now});
        if (now) row.ariaCurrent = "true";
        row.onclick = () => { this.open = false; this.helper.change({server: server.address, model: one.id}); };
        rows.push(row);
      }
    }
    if (!rows.length) rows.push(el("h4", {textContent: t("create.local")}), el("p", {className: "hint", textContent: t("create.missing")}));
    if (this.helper.gone) rows.unshift(el("p", {className: "hint", textContent: t("helper.gone", {name: this.helper.gone})}));
    const {pull} = models;
    if (pull?.running) rows.push(el("p", {className: "hint", textContent: `${models.library?.models[pull.model]?.name || pull.model} · ${new Intl.NumberFormat(language, {style: "percent"}).format(pull.total ? pull.done / pull.total : 0)}`}));
    list.replaceChildren(...rows);
  }
}
