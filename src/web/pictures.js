// The cover window: upload a picture, take the drawn cover back, or have pictures drawn on
// this computer and choose one. The same window makes video clips with a video model, for the
// song's music video. The service does the drawing (daemon/pictures.rs).
import {language, serverText, t} from "/i18n.js";
import {ClipFrames} from "/clip-frames.js";
import {looksOnly, styleGuide} from "/style-guide.js";
import {VideoModels} from "/video-models.js";

const $ = (id) => document.getElementById(id);
const POLL = 700;
const COLUMNS = 6;          // samples in a row of pictures-styles.jpg

/** The styles in the service's order (pictures/scenes.rs), which is that of their samples. */
export const STYLES = ["photo", "film", "oil", "watercolor", "ink", "anime", "poster", "riso", "collage", "clay", "render", "neon"];
export const sampleOf = (i, count) => `${(i % COLUMNS) / (COLUMNS - 1) * 100}% ${Math.floor(i / COLUMNS) / (Math.ceil(count / COLUMNS) - 1) * 100}%`;

/** The shapes a clip can have, by a film's ratio, and how many are made at once. */
export const SHAPES = {"16:9": "wide", "9:16": "tall", "1:1": "square"};
export const COUNTS = [1, 2, 4, 6, 8];

/** A size as the page writes it: gigabytes from one up, whole megabytes below. */
export function size(bytes) {
  const text = (value, digits) => new Intl.NumberFormat(language, {minimumFractionDigits: digits, maximumFractionDigits: digits}).format(value);
  const amount = bytes >= 1e9 ? `${text(bytes / 1e9, 1)} GB` : `${text(bytes / 1e6, 0)} MB`;
  // Kept in one piece, the number first, within right-to-left text.
  return language === "ar" ? `\u2066${amount}\u2069` : amount;
}

/** What the drawing part of the window shows. For clips, `maker` is the choice of a video model,
 *  which stands above everything else and has its own download (video-models.js). */
export function stage(overview, song, maker = null) {
  if (maker) return song.status !== "idle" ? "drawing" : maker.ready || maker.needsKey ? "ready" : "models";
  if (!overview.supported) return "unsupported";
  if (overview.install?.status === "running" && !overview.install.version) return "installing";
  if (!overview.models.some((model) => model.installed && !model.video) || !overview.engine) return "install";
  return song.status === "idle" ? "ready" : "drawing";
}

/** The model whose weights are here while only the engine is missing. */
export const waiting = ({engine, model, models}) => engine ? undefined : models.find((item) => item.id === model && item.installed && !item.own);

/** The families to choose among: the recommended one first, then the most liked, found by any of their words. */
export function offered(models, query = "") {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean), families = new Map();
  for (const model of models) if (!model.own) families.set(model.family, [...(families.get(model.family) || []), model]);
  const likes = ([model]) => model.ranking?.likes || 0;
  return [...families.values()].filter((list) => {
    const [model] = list;
    const text = [model.title, model.description, (language === "de" || language === "vi") ? pictureDescription(model.description, language) : "", model.license, ...model.tags, ...list.map((item) => item.id)].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  }).sort((a, b) => Boolean(b[0].recommended) - Boolean(a[0].recommended) || likes(b) - likes(a));
}

export class Pictures {
  /** `api(path, body)` asks the service; `changed(id)` follows a new cover; `upload(id, file)` sends one;
   *  `film(song, choice)` opens the music video. */
  constructor({api, changed, upload, problem, film, settings}) {
    Object.assign(this, {changed, upload, problem, film, settings});
    $("pictures-shape").replaceChildren(...Object.entries(SHAPES).map(([ratio, shape]) => new Option(ratio, shape)));
    $("pictures-count").replaceChildren(...COUNTS.map((n) => new Option(`× ${n}`, n)));
    $("pictures-film-open").onclick = () => {
      const ratio = Object.keys(SHAPES).find((key) => SHAPES[key] === $("pictures-shape").value), {opened, length} = this;
      $("pictures").close();
      this.film(opened, {clips: true, ratio, length: length || "0"});
    };
    this.ask = async (path, body) => (await api(path, body)).json();
    $("pictures-close").onclick = () => $("pictures").close();
    $("pictures").onclose = () => clearTimeout(this.timer);
    // A click beside the window closes it, as in the page's other windows of choices.
    $("pictures").onclick = (event) => { if (event.target === $("pictures")) $("pictures").close(); };
    $("pictures-upload").onclick = () => $("pictures-file").click();
    $("pictures-file").onchange = () => {
      const [file] = $("pictures-file").files;
      $("pictures-file").value = "";
      if (file) this.act(async () => { await this.upload(this.id, file); await this.refresh(); });
    };
    $("pictures-original").onclick = () => this.act(() => this.cover("original"));
    $("pictures-another").onclick = () => this.act(async () => { this.turn += 1; await this.suggest(); });
    $("pictures-draw").onclick = () => this.act(() => this.draw());
    $("pictures-install").onclick = () => this.act(async () => { this.overview = await this.ask("/api/pictures", {install: this.wanted}); });
    $("pictures-model").onchange = () => {
      const id = $("pictures-model").value, model = this.overview.models.find((item) => item.id === id);
      if (model) this.act(async () => { this.overview = await this.ask("/api/pictures", {model: id}); });
      else { this.choosing = true; this.show(); $("pictures-search").focus(); }
    };
    this.frames = new ClipFrames($("pictures-frames"), {problem: (said) => { $("pictures-note").textContent = said; }});
    $("pictures-guide").onclick = () => styleGuide().open({field: $("pictures-scene"), button: $("pictures-guide"), inside: $("pictures-guide-place")});
    $("pictures-seconds").onchange = () => { this.maker.length = Number($("pictures-seconds").value); this.show(); };
    $("pictures-search").oninput = () => this.show();
    const desktop = new URLSearchParams(location.search).get("client") === "desktop", library = $("pictures-library").getAttribute("href");
    $("pictures-library").hidden = !desktop;
    this.maker = new VideoModels($("pictures-clip-model"), {ask: this.ask, size, settings: this.settings, library: desktop ? library.replace("picture", "clip") : "",
      changed: (overview) => { this.overview = overview; this.show(); }});
  }

  /** `choice` comes from the Visuals tab: its style and scene are drawn at once when a model is here. */
  async open(song, choice) {
    this.id = song.id;
    this.opened = song;
    this.video = Boolean(choice?.video);
    this.length = choice?.length;
    styleGuide().close();
    this.frames.set(choice?.frames?.from, choice?.frames?.last);
    if (choice?.seconds) this.maker.length = choice.seconds;
    $("pictures-scene").maxLength = this.video ? 2000 : 600;
    $("pictures").dataset.kind = this.video ? "video" : "image";
    $("pictures-shape").value = choice?.shape || "wide";
    $("pictures-count").value = choice?.count || 4;
    $("pictures-title").textContent = this.say("title");
    $("pictures-scene").placeholder = this.say("scene.placeholder");
    this.turn = 0;
    this.choosing = false;
    $("pictures-search").value = "";
    this.overview = this.song = null;
    $("pictures-current").src = song.song.cover;
    $("pictures-note").textContent = "";
    $("pictures-panel").dataset.stage = "loading";
    $("pictures-list").replaceChildren();
    $("pictures").showModal();
    $("pictures").focus();
    await this.act(async () => {
      await this.refresh();
      this.style = choice?.style || this.song.suggestion.style;
      this.wanted = this.overview.model;
      if (this.video) { this.maker.id = choice.model; this.maker.take(this.overview); }
      await this.suggest(this.song);
      if (choice?.scene) $("pictures-scene").value = choice.scene;
      if (choice && !choice.look && !(this.video && this.maker.needsKey) && stage(this.overview, this.song, this.video && this.maker) === "ready") await this.draw();
    });
    // On a phone the styles are one row that scrolls sideways.
    $("pictures-styles").querySelector("[aria-pressed=true]")?.scrollIntoView({block: "nearest", inline: "center"});
  }

  /** A text of this window: about clips, or about pictures. */
  say(key, values) { return t(`${this.video ? "clips" : "pictures"}.${key}`, values); }

  /** Run one action, keep the window's state after it and say what went wrong. */
  async act(work) {
    try {
      $("pictures-note").textContent = "";
      await work();
    } catch (error) {
      $("pictures-note").textContent = serverText(error.message);
      this.problem?.(serverText(error.message));
      // What was asked for may be running already, begun in another window.
      await this.refresh().catch(() => {});
    }
    this.show();
    this.follow();
  }

  async refresh() {
    const id = this.id;
    const [overview, song] = await Promise.all([this.ask("/api/pictures"), this.ask(`/api/sessions/${id}/pictures`)]);
    if (id === this.id) [this.overview, this.song] = [overview, song];
  }

  /** Ask again while something is running. Closing the window stops asking, not the work. */
  follow() {
    clearTimeout(this.timer);
    if (!$("pictures").open || !this.overview) return;
    if (!["installing", "drawing"].includes(stage(this.overview, this.song, this.video && this.maker))) return;
    this.timer = setTimeout(async () => {
      try { await this.refresh(); } catch { /* the service is restarting: ask again */ }
      this.show();
      this.follow();
    }, POLL);
  }

  async suggest(state) {
    const {suggestion} = state || await this.ask(`/api/sessions/${this.id}/pictures?turn=${this.turn}`);
    this.suggested = language === "zh" ? suggestion.scene.zh : suggestion.scene.en;
    $("pictures-scene").value = this.suggested;
  }

  async draw() {
    if (this.song.status !== "idle") { this.song = await this.ask(`/api/sessions/${this.id}/pictures/cancel`, {}); return; }
    if (this.video && this.maker.needsKey) { await this.maker.provide(); return; }
    const scene = $("pictures-scene").value.trim();
    // An untouched or empty description lets every picture show another scene.
    const body = this.video ? {kind: "video", model: this.maker.id, count: Number($("pictures-count").value), shape: $("pictures-shape").value, ...this.maker.lengths.length > 1 && {seconds: this.maker.length}, ...this.frames.body}
      : {style: this.style, count: 4};
    // With looks alone and no scene, the scenes still come from the song.
    if (this.video && scene && looksOnly(scene)) body.look = scene;
    else if (scene && (this.turn || scene !== this.suggested)) body.scene = scene;
    styleGuide().close();
    this.song = await this.ask(`/api/sessions/${this.id}/pictures`, body);
    if (this.video) this.reveal = true;
  }

  async cover(action) {
    this.song = await this.ask(`/api/sessions/${this.id}/pictures/${action}`, {});
    await this.moved();
  }

  async moved() {
    const song = await this.changed(this.id);
    if (song) $("pictures-current").src = song.cover;
  }

  // ---- what the window shows ----

  show() {
    if (!this.overview || !this.song) return;
    const {overview, song} = this;
    if (this.video) { this.maker.overview = overview; this.maker.locked = song.status !== "idle"; this.maker.show(); }
    let now = stage(overview, song, this.video && this.maker);
    if (this.choosing && now === "ready") now = "install";
    $("pictures-panel").dataset.stage = now;
    $("pictures-original").hidden = !song.custom;
    $("pictures-unsupported").textContent = overview.reason ? `${t("pictures.unsupported")} ${serverText(overview.reason)}` : "";
    this.showStyles();
    $("pictures-clip-model").hidden = !this.video;
    if (this.video) {
      const shape = $("pictures-shape"), square = this.maker.model?.square !== false;
      shape.querySelector("[value=square]").disabled = !square;
      if (!square && shape.value === "square") shape.value = "wide";
      const {lengths, length} = this.maker, list = $("pictures-seconds");
      list.hidden = lengths.length < 2;
      if (list.dataset.of !== String(lengths)) { list.dataset.of = lengths; list.replaceChildren(...lengths.map((n) => new Option(t("clips.seconds.value", {seconds: Math.round(n)}), n))); }
      list.value = length;
    } else this.showModels(now);
    const running = now === "drawing";
    $("pictures-draw").textContent = running ? t("pictures.stop") : this.say("draw");
    $("pictures-draw").classList.toggle("primary", !running);
    $("pictures-scene").disabled = $("pictures-another").disabled = $("pictures-model").disabled = $("pictures-shape").disabled = $("pictures-count").disabled = $("pictures-seconds").disabled = $("pictures-guide").disabled = running;
    $("pictures-progress").hidden = !running;
    if (running) {
      $("pictures-bar").value = song.progress;
      $("pictures-status").textContent = song.status === "waiting" ? t("pictures.waiting")
        : t(song.kind === "video" ? "clips.drawing" : "pictures.drawing", {n: Math.min(song.done + 1, song.total), total: song.total});
    }
    if (song.error && !$("pictures-note").textContent) {
      const said = $("pictures-note").textContent = this.say("failed", {error: serverText(song.error.replace(/^The (picture|video) could not be drawn: /, ""))});
      // One that failed while this window watched is news; an older one is only written here.
      if (this.drew) this.problem?.(said, () => this.act(() => this.draw()));
    }
    this.drew = running;
    if (this.video) {
      Object.assign(this.frames, {locked: running, ends: Boolean(this.maker.model?.last)});
      this.frames.take(song.pictures);
    }
    this.showList(running);
    if (this.reveal) { this.reveal = false; $("pictures-list").scrollIntoView({block: "end", behavior: "smooth"}); }
  }

  showStyles() {
    const box = $("pictures-styles");
    if (!box.children.length) {
      box.append(...this.overview.styles.map((style, i) => {
        const button = document.createElement("button"), sample = document.createElement("i"), name = document.createElement("span");
        button.type = "button";
        button.dataset.style = style;
        sample.style.backgroundPosition = sampleOf(i, this.overview.styles.length);
        name.dataset.i18n = `pictures.style.${style}`;
        name.textContent = t(name.dataset.i18n);
        button.append(sample, name);
        button.onclick = () => { this.style = style; this.showStyles(); };
        return button;
      }));
    }
    for (const button of box.children) button.setAttribute("aria-pressed", button.dataset.style === this.style);
  }

  showModels(now) {
    const {install, model: current} = this.overview, models = this.overview.models.filter((model) => !model.video);
    // Drawing chooses among the downloaded models; the last entry leads to all the others.
    $("pictures-model").replaceChildren(...models.filter((model) => model.installed).map((model) => new Option(model.name, model.id)),
      new Option(t("pictures.more"), ""));
    $("pictures-model").value = current;
    // Recipes of the user's own that cannot be used, with the reason.
    $("pictures-problems").textContent = (this.overview.problems || []).join("\n");
    $("pictures-problems").hidden = !this.overview.problems?.length;
    if (now === "install") {
      const ready = waiting(this.overview);
      const families = offered(models.filter((model) => !model.installed || model === ready), $("pictures-search").value);
      if (!families.flat().some((model) => model.id === this.wanted)) this.wanted = families[0]?.[0].id;
      $("pictures-models").replaceChildren(...families.map((list) => this.row(list)));
      const wanted = models.find((model) => model.id === this.wanted);
      $("pictures-install").disabled = !wanted;
      $("pictures-install").textContent = t("pictures.install", {size: size(wanted?.download || 0)});
      if (install?.status === "failed" && install.model && !$("pictures-note").textContent) $("pictures-note").textContent = serverText(install.error);
    }
    if (now === "installing") {
      this.choosing = false;
      $("pictures-fetched").value = install.bytes ? install.bytes_done / install.bytes : 0;
      const name = models.find((model) => model.id === install.model)?.name || `sd.cpp ${install.version}`;
      $("pictures-fetching").textContent = install.checking ? t("pictures.checking", {name})
        : t("pictures.fetching", {name, done: size(install.bytes_done), size: size(install.bytes)});
      $("pictures-cancel").onclick = () => this.act(async () => { this.overview = await this.ask("/api/pictures", {cancel: true}); });
    }
  }

  /** One family to download, with its sizes once it is chosen. */
  row(list) {
    const model = list.find((item) => item.id === this.wanted) || list[0], chosen = model.id === this.wanted;
    const row = document.createElement("label"), choice = document.createElement("input"), text = document.createElement("span");
    const name = document.createElement("b"), facts = document.createElement("small"), page = document.createElement("a");
    Object.assign(choice, {type: "radio", name: "picture-model", value: model.id, checked: chosen});
    choice.onchange = () => { this.wanted = model.id; this.show(); $("pictures-models").querySelector(":checked")?.focus(); };
    name.textContent = model.title;
    if (model.recommended) name.append(Object.assign(document.createElement("em"), {textContent: t("pictures.recommended")}));
    Object.assign(page, {href: model.page, target: "_blank", rel: "noreferrer", dir: "ltr", textContent: model.license});
    facts.append(Object.assign(document.createElement("bdi"), {textContent: model.own ? model.description : pictureDescription(model.description, language)}), " · ", size(model.size), " · ", page);
    text.append(name, facts);
    row.append(choice, text);
    if (chosen && list.length > 1) {
      const sizes = document.createElement("select");
      sizes.append(...list.map((item) => new Option(`${item.variant} · ${size(item.size)}`, item.id)));
      sizes.value = model.id;
      sizes.setAttribute("aria-label", model.title);
      sizes.onchange = () => { this.wanted = sizes.value; this.show(); };
      row.append(sizes);
    }
    return row;
  }

  showList(running) {
    const list = $("pictures-list"), {total = 0, done = 0, kind = "image"} = this.song;
    const pictures = this.song.pictures.filter((picture) => (picture.kind === "video") === this.video);
    running &&= (kind === "video") === this.video;
    $("pictures-film").hidden = !this.video || !pictures.length;
    const known = new Map([...list.children].map((tile) => [tile.dataset.name, tile]));
    const tiles = [];
    if (running) for (let i = done; i < total; i++) tiles.push(Object.assign(document.createElement("li"), {className: i === done ? "pending now" : "pending"}));
    for (const picture of pictures) tiles.push(known.get(picture.name) || this.tile(picture));
    for (const tile of tiles) if (tile.dataset.name && !this.video) {
      const used = tile.dataset.name === this.song.used;
      tile.classList.toggle("used", used);
      tile.querySelector(".use").setAttribute("aria-pressed", String(used));
      tile.querySelector("span").textContent = t(used ? "pictures.used" : "pictures.use");
    }
    list.replaceChildren(...tiles);
  }

  tile(picture) {
    const tile = document.createElement("li"), use = document.createElement("button"), image = document.createElement("img"), remove = document.createElement("button");
    tile.dataset.name = picture.name;
    Object.assign(image, {src: picture.url, alt: picture.scene, loading: "lazy"});
    Object.assign(use, {type: "button", className: "use", title: t("pictures.use")});
    use.setAttribute("aria-label", `${t("pictures.use")}: ${picture.scene}`);
    if (this.video) return this.clip(picture, {tile, use, remove});
    use.append(image, Object.assign(document.createElement("span"), {textContent: t("pictures.use")}));
    use.onclick = () => this.act(() => this.cover(`${picture.name}/use`));
    this.away(remove, picture);
    tile.append(use, remove);
    return tile;
  }

  away(remove, picture) {
    Object.assign(remove, {type: "button", className: "remove", textContent: "×", title: this.say("delete")});
    remove.setAttribute("aria-label", this.say("delete"));
    remove.onclick = () => this.act(async () => { this.song = await this.ask(`/api/sessions/${this.id}/pictures/${picture.name}/delete`, {}); });
  }

  /** A clip plays while the pointer is on it, and on a click where there is none. */
  clip(picture, {tile, use, remove}) {
    const video = Object.assign(document.createElement("video"), {src: `${picture.url}#t=0.1`, muted: true, loop: true, playsInline: true, preload: "metadata"});
    Object.assign(use, {type: "button", className: "use", title: picture.scene});
    use.setAttribute("aria-label", `${t("studio.play")}: ${picture.scene}`);
    use.append(video);
    use.onpointerenter = ({pointerType}) => { if (pointerType === "mouse") video.play().catch(() => {}); };
    use.onpointerleave = ({pointerType}) => { if (pointerType === "mouse") video.pause(); };
    use.onclick = ({detail}) => { if (!detail || matchMedia("(hover:none)").matches) video.paused ? video.play().catch(() => {}) : video.pause(); };
    this.away(remove, picture);
    tile.append(use, remove);
    return tile;
  }
}

/** The engine's versions in Settings: installed side by side, looked for and switched only by hand. */
export class Versions {
  constructor({api}) {
    this.ask = async (path, body) => (await api(path, body)).json();
    this.fault = "";             // what went wrong last, until the next action
    $("picture-build").onchange = () => this.act({version: $("picture-build").value});
    $("picture-check").onclick = async () => {
      $("picture-check").disabled = true;
      this.fault = $("picture-build-note").textContent = "";
      try { this.found = (await this.ask("/api/pictures/versions")).versions; }
      catch (error) { this.fault = serverText(error.message); }
      $("picture-check").disabled = false;
      this.show();
    };
  }

  async refresh() {
    clearTimeout(this.timer);
    this.overview = await this.ask("/api/pictures");
    this.show();
  }

  /** Look again while a version is installed. The service may miss a question or two. */
  follow() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => $("settings-dialog").open && this.refresh().catch(() => this.follow()), POLL);
  }

  async act(body) {
    clearTimeout(this.timer);
    try {
      this.fault = $("picture-build-note").textContent = "";
      this.overview = await this.ask("/api/pictures", body);
    } catch (error) { this.fault = serverText(error.message); }
    this.show();
  }

  show() {
    const {versions, version, recommended_version: recommended, install, reason} = this.overview;
    $("picture-builds").hidden = Boolean(reason) && !versions.length;
    const select = $("picture-build");
    select.replaceChildren(...versions.map((id) => new Option(id === recommended ? `${id} · ${t("pictures.recommended")}` : id, id)));
    select.value = version;
    select.hidden = !versions.length;
    const running = install?.status === "running" && install.version;
    // The newest published version, and the recommended one when it was never installed.
    const fresh = newer(this.found, versions, recommended);
    $("picture-updates").replaceChildren(...(running ? [] : fresh).map((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = t("engine.sd_install", {version: item.version, size: size(item.size)});
      button.onclick = () => this.act({install_version: item.version});
      return button;
    }));
    $("picture-check").hidden = Boolean(running);
    const note = $("picture-build-note");
    if (running) {
      note.textContent = t("pictures.fetching", {name: `sd.cpp ${install.version}`, done: size(install.bytes_done), size: size(install.bytes)});
      this.follow();
    } else if (this.fault) note.textContent = this.fault;
    else if (install?.status === "failed" && install.version) note.textContent = serverText(install.error);
    else if (!versions.length) note.textContent = t("engine.sd_none");
    else if (this.found && !fresh.length) note.textContent = t("engine.sd_newest");
    else if (note.textContent.includes("sd.cpp ")) note.textContent = "";
  }
}

/** What an update check offers to install: the newest version, and the recommended one when it is missing. */
export function newer(found, installed, recommended) {
  if (!found || installed.includes("external")) return [];
  return found.filter((item, i) => (i === 0 || item.version === recommended) && !installed.includes(item.version));
}
