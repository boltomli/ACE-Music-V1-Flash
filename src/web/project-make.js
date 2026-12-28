// What is made right on the timeline: speech, sounds, music, pictures and videos. What is asked for
// lies there at once as a clip that can be moved, and the service puts the finished thing into it.
// A clip that was made keeps its words, so that it can be made again, and its earlier tries.
import {language, serverText, t} from "/i18n.js";
import {chooseModel, licenseLink} from "/project-models.js";
import {size} from "/pictures.js";
import {RATE, clipOf, endOf, swap, trackOf} from "/project-edit.js";

const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
const KINDS = ["speech", "sound", "music", "picture", "video"];
const LENGTHS = [1, 2, 3, 5, 8, 10, 15, 20, 30, 45, 60, 90, 120];
/** The parts of a storyboard somebody pastes: a blank line begins the next clip. */
export const partsOf = (text) => text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
const DESKTOP = new URLSearchParams(globalThis.location?.search).get("client") === "desktop", TASKS = {speech: "tts", sound: "sfx", picture: "picture", video: "clip"};

const KEPT = "acemusic-project-make", ADD = "+";
const kept = (store) => { try { return JSON.parse(store.getItem(KEPT)); } catch { return null; } };

/** The models of a kind that can be chosen, those that are ready first. For pictures and videos also those that
 *  wait for their download or a key; `overview` is what `/api/pictures` says. */
export function choices(kind, ready, overview) {
  if (kind === "speech" || kind === "sound") return (ready?.[kind] || []).map((model) => ({...model, usable: true}));
  const {supported, engine, slow_video: slow, models = []} = overview || {};
  const list = models.filter(({video, online}) => Boolean(video) === (kind === "video") && (online || supported))
    .map((model) => ({...model, ...model.video && {seconds: model.video.seconds, lengths: model.video.lengths}, usable: Boolean(model.installed && (model.online || engine))}));
  const rank = ({usable, online, recommended}) => (usable ? 0 : 4) + (slow && kind === "video" && !online ? 2 : 0) + (recommended ? 0 : 1);
  return list.map((model, i) => [rank(model), i, model]).sort(([a, i], [b, j]) => a - b || i - j).map(([, , model]) => model);
}

export class Maker {
  constructor(editor) {
    this.editor = editor; this.jobs = new Map(); this.ready = null; this.files = null; this.redo = new Map();
    // What was written and chosen outlives the restart that another music model needs, and the way to the model library.
    const {kind = "speech", parts = {}, chosen = {}} = kept(sessionStorage) || {};
    Object.assign(this, {kind, parts, chosen: {...kept(localStorage), ...chosen}});
  }
  keep() { try { sessionStorage.setItem(KEPT, JSON.stringify({kind: this.kind, parts: this.parts, chosen: this.chosen})); localStorage.setItem(KEPT, JSON.stringify(this.chosen)); } catch { /* kept for as long as the page is open */ } }

  async ask(path, body) {
    const response = await fetch(`/api/projects/${this.editor.id}/${path}`, body === undefined ? {} : {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json"}}).catch(() => { throw new Error(t("error.service_gone")); });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(serverText(data.error || response.statusText));
    return data;
  }

  /** What is being made, as the service says with every look at the changes. */
  take(jobs = []) {
    const before = this.jobs, key = JSON.stringify(jobs.map(({clip, state, done, error}) => [clip, state, Math.round((done || 0) * 100), error]));
    this.jobs = new Map(jobs.map((job) => [job.clip, job]));
    if (key === this.key) return;
    this.key = key;
    const {editor} = this;
    if (!editor.lanes) return;
    for (const [id, node] of editor.lanes.nodes) this.mark(node, clipOf(editor.project, id));
    const changed = (id) => before.get(id)?.state !== this.jobs.get(id)?.state || before.get(id)?.done !== this.jobs.get(id)?.done;
    if ([...before.keys()].some((id) => !this.jobs.has(id))) this.files = null;
    if ([...editor.selected].some(changed)) editor.panel.facts();
    this.list?.();
  }

  /** waiting, making, failed, or lost when the service was started anew and nobody makes it. */
  stateOf(clip) { return this.jobs.get(clip.id)?.state || (clip.source.kind === "pending" && !clip.source.live ? "lost" : null); }
  mark(node, clip) {
    const state = clip && this.stateOf(clip), {done} = this.jobs.get(clip?.id) || {};
    if (state) node.dataset.making = state; else delete node.dataset.making;
    node.style.setProperty("--done", done || 0);
  }
  stateText(clip) {
    const job = this.jobs.get(clip.id), state = this.stateOf(clip);
    if (state === "failed") return serverText(job.error.replace(/^The (picture|video) could not be drawn: /, ""));
    return t(`project.make.${state}`) + (state === "making" && job.done ? ` ${Math.round(job.done * 100)}%` : "");
  }

  /** Ask for clips; what others see and what is asked for lie on the same timeline. */
  async order(body) {
    const {editor} = this;
    if (editor.path.length) throw new Error(t("project.compound.not_here"));
    await editor.keeper.flush();
    const {clips, making} = await this.ask("make", {by: "page", paid: true, note: t("project.note.make"), ...body});
    this.take(making);
    await editor.keeper.look();
    return clips;
  }
  async cancel(clip) { const {making} = await this.ask("make", {cancel: clip.id, by: "page"}); this.take(making); await this.editor.keeper.look(); }

  // ---- the tab ----

  /** What can be made here, and with which models. */
  async load() {
    const drawn = (path) => fetch(path).then((answer) => answer.ok ? answer.json() : null, () => null);
    [this.ready, this.overview, this.songs] = await Promise.all([this.ask("make"), drawn("/api/pictures"), this.editor.songModels?.().catch(() => null)]);
  }

  async tab(body) {
    const {panel} = this.editor;
    try { await this.load(); }
    catch (error) { body.replaceChildren(el("p", {className: "hint", textContent: error.message})); return; }
    if (panel.tab !== "make" || !body.isConnected) return;
    this.take(this.ready.jobs);
    this.draw(body);
    this.follow(body);
  }

  /** Look again while a model is downloaded, or the music model is being loaded. */
  follow(body) {
    clearTimeout(this.timer);
    const loading = () => this.overview?.install?.status === "running", warming = this.kind === "music" && !this.ready.music.ready;
    if (!loading() && !warming) return;
    this.timer = setTimeout(async () => {
      if (!body.isConnected || this.editor.panel.tab !== "make") return;
      const before = loading();
      try { if (warming) this.ready = await this.ask("make"); else this.overview = await (await fetch("/api/pictures")).json(); } catch { /* the service is being started anew */ }
      if (before && !loading()) { this.tab(body); return; }
      // Written anew only where something moves: words that are being typed stay as they are.
      if (warming && this.ready.music.ready) this.draw(body); else if (before) this.loading?.();
      this.follow(body);
    }, warming ? 2000 : 700);
  }

  models(kind = this.kind) { return choices(kind, this.ready, this.overview); }
  model(kind = this.kind) {
    const list = this.models(kind), used = kind === "video" ? this.overview?.video_model : this.overview?.model;
    return list.find(({id}) => id === this.chosen[kind]) || list.find(({id, usable}) => usable && id === used) || list[0];
  }

  /** The models as the window shows them: what is ready, what is recommended or online, and the rest. */
  listed(kind) {
    return this.models(kind).map((model) => {
      const {usable, online, recommended, download} = model;
      return {...model, group: kind === "speech" || kind === "sound" ? "" : online ? t("clips.model.online") : usable ? t("clips.model.here") : recommended && (kind === "picture" || !this.overview.slow_video) ? t("pictures.recommended") : t("project.make.fetch"),
        state: usable ? "" : online ? t("project.make.key") : size(download)};
    });
  }
  /** The desktop app's model library. */
  library(kind) { this.keep(); location.assign(`/__desktop/setup?task=${TASKS[kind] || "music"}`); }

  /** The choice of a model, always the first row; it opens the window with all of them. */
  modelRow(body, model) {
    const {kind, editor} = this, music = kind === "music", songs = this.songs || [], now = songs.findIndex(({current}) => current);
    const list = music ? songs.map(({name}, i) => ({id: String(i), name, usable: true, group: ""})) : this.listed(kind), name = music ? songs[now]?.name : model?.name;
    const button = el("button", {type: "button", className: "project-model-now", disabled: !list.length && !DESKTOP, onclick: async () => {
      const id = await chooseModel({root: editor.root, title: t(`project.models.${kind}`), list, current: music ? String(now) : model?.id, language, more: DESKTOP ? () => this.library(kind) : null});
      if (id === null) return;
      if (!music) { this.chosen[kind] = id; this.keep(); this.draw(body); this.follow(body); return; }
      if (songs[id].current) return;
      // Another music model starts the service anew, and what is being made would be lost.
      if ([...this.jobs.values()].some(({state}) => state !== "failed")) { editor.fail(new Error(t("project.make.busy"))); return; }
      this.keep();
      try { await songs[id].use(); } catch (error) { editor.fail(error); }
    }}, el("small", {textContent: t("project.make.model")}), el("b", {textContent: name || t(list.length ? "project.make.choose" : "project.make.absent"), dir: "auto"}));
    return button;
  }

  /** What stands between a model and its use: a download, a key, or a model of its kind at all. */
  missing(body, model) {
    const {kind, editor} = this, box = el("div", {className: "project-missing"}), hint = el("p", {className: "hint"}), wide = (text, onclick, primary) => el("button", {type: "button", className: primary ? "primary" : "project-add", textContent: text, onclick});
    this.loading = null;
    if (kind === "music") { hint.textContent = serverText(this.ready.music.reason); box.append(hint); return box; }
    if (!model) {
      const drawn = kind === "picture" || kind === "video";
      hint.textContent = drawn && this.overview?.reason ? serverText(this.overview.reason) : [t(`project.make.none.${kind}`), !DESKTOP && !drawn && t("settings.setup.elsewhere")].filter(Boolean).join(" ");
      box.append(hint, ...DESKTOP ? [wide(t("project.make.library"), () => this.library(kind))] : []);
      return box;
    }
    if (model.online) {
      box.append(el("p", {className: "hint", textContent: t("clips.model.nokey")}), ...editor.settings ? [wide(t("clips.model.enter"), async () => { this.chosen[kind] = model.id; await editor.settings(model.title); this.tab(body); }, true)] : []);
      return box;
    }
    const act = async (body_) => {
      try {
        const answer = await fetch("/api/pictures", {method: "POST", body: JSON.stringify(body_), headers: {"Content-Type": "application/json"}}), data = await answer.json();
        if (!answer.ok) throw new Error(serverText(data.error));
        this.overview = data;
      } catch (error) { editor.fail(error); }
      this.loading?.();
      this.follow(body);
    };
    const get = wide(t("pictures.install", {size: size(model.download)}), () => { this.chosen[kind] = model.id; this.keep(); act({install: model.id}); }, true), bar = el("progress", {max: 1}), stop = wide(t("pictures.stop"), () => act({cancel: true}));
    this.loading = () => {
      const {install, slow_video: slow} = this.overview, busy = install?.status === "running", mine = busy && install.model === model.id;
      get.hidden = mine; get.disabled = busy; bar.hidden = stop.hidden = !mine;
      bar.value = mine && install.bytes ? install.bytes_done / install.bytes : 0;
      hint.classList.toggle("project-fault", install?.status === "failed" && install.model === model.id);
      hint.replaceChildren(mine ? install.checking ? t("pictures.checking", {name: model.name}) : t("pictures.fetching", {name: model.name, done: size(install.bytes_done), size: size(install.bytes)})
        : install?.status === "failed" && install.model === model.id ? serverText(install.error) : kind === "video" && slow ? t("clips.model.slow") : licenseLink(model));
    };
    this.loading();
    box.append(hint, get, bar, stop);
    return box;
  }

  /** The pictures of this project a video can begin with. */
  pictures() {
    const {project} = this.editor, found = new Map();
    for (const file of this.files || []) if (file.kind === "image") found.set(file.url, {value: file.url, name: file.name, url: file.url});
    for (const {id, source} of project.clips) if (source.kind === "image" && !found.has(source.url)) found.set(source.url, {value: `clip:${id}`, name: source.name, url: source.url});
    return [...found.values()];
  }

  /** One part of the storyboard: its words, and what belongs to this clip alone. */
  part(part, i, {model, again, count, seen}) {
    const {kind} = this, parts = this.parts[kind], node = el("div", {className: "project-part"}), tools = el("div", {className: "project-part-tools"});
    const words = el("textarea", {rows: kind === "speech" ? 2 : 3, value: part.text || "", placeholder: t(`project.make.words.${kind}`), ariaLabel: `${t(`project.make.${kind}`)} ${i + 1}`, dir: "auto"});
    words.oninput = () => { part.text = words.value; this.keep(); count(); };
    words.onkeydown = (event) => { if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); this.go?.click(); } };
    // A storyboard that is pasted becomes as many parts as it has paragraphs.
    words.onpaste = (event) => {
      const found = kind === "music" ? [] : partsOf(event.clipboardData.getData("text").replace(/\r/g, ""));
      if (found.length < 2 || words.value.trim()) return;
      event.preventDefault();
      parts.splice(i, 1, ...found.map((text, n) => ({...part, text, ...n && kind === "video" && part.from ? {from: "prev"} : {}})));
      this.keep(); again();
    };
    const pick = (name, list, value, on) => tools.append(el("select", {title: name, ariaLabel: name, onchange: (event) => { on(event.target.value); this.keep(); }}, ...list.map(([id, text]) => new Option(text, id, false, String(id) === String(value)))));
    const voices = kind === "speech" && model.fields?.voice_id?.values || [];
    if (voices.length > 1) pick(t("project.make.voice"), [["", t("project.make.voice.fits")], ...voices.map((voice) => [voice, voice])], voices.includes(part.voice) ? part.voice : "", (voice) => { part.voice = voice; });
    const lengths = this.lengths(model);
    if (lengths.length > 1) { part.seconds = this.near(lengths, part.seconds || model.seconds || 5); pick(t("project.make.length"), lengths.map((one) => [one, t("project.make.seconds", {seconds: one})]), part.seconds, (value) => { part.seconds = Number(value); }); }
    if (kind === "video") {
      const pictures = this.pictures(), from = [["", t("project.make.from.words")], ...i ? [["prev", t("project.make.from.prev")]] : [], ...seen ? [["here", t("project.make.from.here")]] : [], ...pictures.map(({value, name}) => [value, t("project.make.from.picture", {name})])];
      if (!from.some(([value]) => value === (part.from || ""))) part.from = "";
      if (from.length > 1) pick(t("project.make.from"), from, part.from || "", (value) => { part.from = value; again(); });
      const shown = pictures.find(({value}) => value === part.from);
      if (shown) tools.prepend(el("img", {src: shown.url, alt: ""}));
    }
    if (parts.length > 1) { node.append(el("small", {className: "project-part-number", textContent: String(i + 1)})); tools.append(el("button", {type: "button", className: "project-part-less", title: t("project.make.part.less"), ariaLabel: t("project.make.part.less"), textContent: "×", onclick: () => { parts.splice(i, 1); this.keep(); again(); }})); }
    node.append(words);
    if (tools.children.length) node.append(tools);
    return node;
  }

  /** How long a clip of a model can be. */
  lengths(model, kind = this.kind) {
    if (kind === "video") return model?.lengths || (model?.seconds ? [model.seconds] : []);
    return kind === "sound" ? LENGTHS.filter((one) => one <= Math.min(120, model?.fields?.duration_sec?.max || 30)) : [];
  }
  near(lengths, wanted) { return lengths.reduce((best, one) => Math.abs(one - wanted) < Math.abs(best - wanted) ? one : best, lengths[0]); }

  draw(body) {
    const {editor, kind} = this, {panel} = editor, again = () => { this.draw(body); this.follow(body); }, model = this.model(), music = kind === "music", possible = music ? this.ready.music.ready : Boolean(model?.usable);
    const kinds = el("div", {className: "segment small project-makes", role: "group", ariaLabel: t("project.tab.make")});
    for (const name of KINDS) kinds.append(el("button", {type: "button", ariaPressed: name === kind, textContent: t(`project.make.${name}`), onclick: () => { this.kind = name; this.keep(); again(); }}));
    const chooser = this.modelRow(body, model);
    if (!possible) { this.list = this.go = null; body.replaceChildren(kinds, chooser, this.missing(body, model)); return; }
    this.loading = null;
    if (kind === "video" && !this.files) this.ask("files").then(({files}) => { this.files = files; if (body.isConnected && this.kind === kind && !body.contains(document.activeElement)) again(); }, () => {});
    const parts = this.parts[kind] = this.parts[kind]?.length ? this.parts[kind] : [{}], go = this.go = el("button", {type: "button", className: "primary"});
    const written = () => parts.filter(({text}) => text?.trim());
    const count = () => { const {length} = written(); go.textContent = length > 1 ? t("project.make.go.many", {count: length}) : t("project.make.go"); go.disabled = !length; };
    const {time} = editor.playback, seen = kind === "video" && editor.project.clips.some((clip) => trackOf(editor.project, clip.track).kind === "picture" && clip.source.kind !== "pending" && clip.start <= time + RATE / 4 && endOf(clip) >= time - RATE / 4);
    const board = el("div", {className: "project-parts"}, ...parts.map((part, i) => this.part(part, i, {model, again, count, seen})));
    // The next part goes on as the last one was set.
    const add = music ? null : el("button", {type: "button", className: "project-part-more", textContent: t("project.make.part.more"), onclick: () => { const {text, ...same} = parts.at(-1); parts.push({...same, ...same.from && {from: "prev"}}); this.keep(); again(); body.querySelector(".project-part:last-child textarea").focus(); }});
    let seconds = this.chosen["music seconds"] || 60;
    const length = music ? panel.slider(t("project.make.length"), seconds, {min: 10, max: 300, step: 1, shown: (v) => t("project.make.seconds", {seconds: v}), on: (value) => { this.chosen["music seconds"] = seconds = value; }}) : null;
    count();
    const underway = el("div", {className: "project-items"});
    this.list = () => {
      if (!underway.isConnected) return;
      underway.replaceChildren(...[...this.jobs.values()].map((job) => {
        const clip = clipOf(editor.project, job.clip), node = el("button", {type: "button", className: "project-item", title: job.name, onclick: () => { const at = clipOf(editor.project, job.clip); if (at) { editor.select(new Set([at.id])); editor.seek(at.start); } }}, el("i", {className: "project-dot"}), el("span", {}, el("b", {textContent: job.name}), el("small", {textContent: clip ? this.stateText(clip) : t(`project.make.${job.state}`)})));
        node.dataset.making = job.state;
        return node;
      }));
    };
    go.onclick = async () => {
      const wanted = written(), at = editor.playback.time / RATE;
      go.disabled = true;
      try {
        const clips = await this.order({items: wanted.map(({text, voice, seconds: long, from}, i) => {
          const begins = from === "here" ? at : from === "prev" ? i ? `$part${i - 1}` : undefined : from || undefined;
          return {kind, text: text.trim(), ...!music && {model: model.id}, ...kind === "speech" && voice && {voice}, ...music ? {seconds} : long && kind !== "speech" && kind !== "picture" && {seconds: long},
            ...kind === "video" && {as: `part${i}`, ...begins !== undefined && {from: begins}}, ...!i && {start: at}};
        })});
        this.parts[kind] = [{...parts[0], text: "", ...parts[0].from && {from: ""}}];
        this.keep();
        editor.select(new Set(clips.slice(0, 1)));
        editor.sheet(null);
        if (body.isConnected && this.kind === kind) again();
      } catch (error) { editor.fail(error); }
      count();
    };
    const online = music ? this.ready.music.online : model.online;
    const hint = [online && t("project.make.online"), !DESKTOP && (kind === "speech" || kind === "sound") && this.models().length < 2 && t("settings.setup.elsewhere")].filter(Boolean).join(" ");
    body.replaceChildren(...[kinds, chooser, board, add, length, go, hint && el("p", {className: "hint", textContent: hint}), underway].filter(Boolean));
    this.list();
  }

  // ---- a clip that was made, or is being made ----

  /** The words of a made clip, what becomes of it, and its tries. */
  facts(clip) {
    const {editor} = this, {made} = clip.source, state = this.stateOf(clip), active = state === "waiting" || state === "making", {panel} = editor;
    const words = el("textarea", {rows: 3, value: made.text, ariaLabel: t(`project.make.${made.kind}`), dir: "auto", disabled: active}), out = [words];
    if (state) out.push(el("p", {className: `hint${state === "failed" ? " project-fault" : ""}`, role: "status", textContent: this.stateText(clip)}));
    const run = (act) => async () => { document.activeElement?.blur(); try { await act(); } catch (error) { editor.fail(error); } };
    // Another model can be asked for the same words.
    const {kind} = made, able = kind === "music" || !this.ready ? [] : this.listed(kind).filter(({usable}) => usable), asked = this.redo.get(clip.id) || made.model, model = able.find(({id}) => id === asked);
    if (!this.ready && kind !== "music") this.load().then(() => { if (editor.selected.has(clip.id)) panel.facts(); }, () => {});
    if (!active && able.length > 1) out.push(el("button", {type: "button", className: "project-model-now", onclick: async () => {
      const id = await chooseModel({root: editor.root, title: t(`project.models.${kind}`), list: able, current: asked, language});
      if (id) { this.redo.set(clip.id, id); panel.facts(); }
    }}, el("small", {textContent: t("project.make.model")}), el("b", {textContent: model?.name || t("project.make.choose"), dir: "auto"})));
    const other = model && model.id !== made.model, lengths = this.lengths(model, kind);
    const again = {clip: clip.id, ...other && {model: model.id, ...made.seconds && kind !== "picture" && {seconds: lengths.length ? this.near(lengths, made.seconds) : null}}};
    if (model?.online) out.push(el("p", {className: "hint", textContent: t("project.make.online")}));
    out.push(el("div", {className: "project-row"}, active ? panel.act(t("project.make.stop"), run(() => this.cancel(clip)))
      : panel.act(t(state ? "project.make.retry" : "project.make.again"), run(() => this.order({...again, text: words.value.trim() || made.text})))));
    if (!this.files) this.ask("files").then(({files}) => { this.files = files; if (editor.selected.has(clip.id)) panel.facts(); }, () => {});
    const tries = this.files?.filter(({group}) => group === clip.source.group) || [];
    if (tries.length > 1) out.push(el("div", {className: "project-tries", role: "group", ariaLabel: t("project.make.tries")}, ...tries.map((source, i) => {
      const {name, ...rest} = source, now = clip.source.url ? source.url === clip.source.url : source.id && source.id === clip.source.id;
      const use = el("button", {type: "button", ariaPressed: Boolean(now), title: `${t("project.make.tries")} ${i + 1}`, onclick: () => { if (!now) editor.commit(swap(editor.project, clip.id, {...rest, name}), t("project.note.try")); }}, panel.small(source), el("small", {textContent: String(i + 1)}));
      return el("div", {}, use, source.url && source.kind === "audio" ? panel.hear(source) : null);
    })));
    return panel.group(t(`project.make.${made.kind}`), ...out);
  }

  /** Read texts aloud, each where it is shown. */
  async aloud(clips) {
    try { await this.order({items: clips.map(({source, start}) => ({kind: "speech", text: source.text, start: start / RATE}))}); } catch (error) { this.editor.fail(error); }
  }
}
