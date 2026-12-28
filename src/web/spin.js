// Spin: new songs one after another, made from ingredients that can be changed while listening.
// This is the stream; spin-view.js is what one sees of it, spin-mix.js what a mix is.
//
// The next song is begun as soon as the one that is on is made, so that it is there when it is
// wanted; one at most is made ahead. A change to the mix never touches the song that is on: what
// was made ahead is thrown away, and the next song is begun again from the new mix at once.
// Songs that cost money are not made for nothing: the next one is begun only when the song that
// is on nears its end, one that is begun is played whatever changes, and the stream ends by
// itself after an hour unless that is changed.
// Going on never stops the music: the song that is on plays until the next one can be heard.
import {t, language, serverText} from "/i18n.js";
import {changes, emptyMix, readMix, recipe, same, useOf} from "/spin-mix.js";

const SETTLED = ["complete", "stopped", "failed"];
const PAID_MINUTES = 60;             // how long a stream of paid songs goes on by itself
const KEPT = 12;                     // mixes that can be saved
const TAGS = 300;                    // and ingredients in the listener's own words

const stored = (key) => { try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; } };
const store = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage may be unavailable */ } };

export class Spin {
  /**
   * What it needs of the page: api(path, data), ready(), paid() (each song costs money),
   * scores() (the model follows a score), prepare(), play(version), active(),
   * playing(), toggle(), pause(), workspace(), listed(id), playlist(id), score(id),
   * rate(id, rating), remove(id), film() (the module that saves clips) and view(spin).
   */
  constructor(page) {
    this.page = page;
    this.on = false;
    this.songs = [];             // everything this spin has played, the current one included
    this.at = -1;
    this.next = null;            // the song made ahead
    this.waste = [];             // songs made ahead that nobody will hear
    this.past = [];
    this.heardFor = 0;           // seconds of music in this spin
    this.wait = null;            // seconds from ordering a song until it could be heard
    this.due = false;            // the next song is wanted as soon as it can be heard
    this.news = [];              // how the mix differs from it
    this.edit = 0;               // counts the changes, to tell songs of an older mix
    this.sources = new Map();    // songs of the library that are ingredients
    this.position = {state: "paused", position: 0, frontier: 0};
    this.mix = readMix(stored("spin-mix"), language);
    this.used = this.mix;        // the mix of the newest song heard
    this.saved = (Array.isArray(stored("spin-saved")) ? stored("spin-saved") : []).slice(0, KEPT).map((one) => readMix(one, language));
    this.tags = [];
    for (const one of Array.isArray(stored("spin-tags")) ? stored("spin-tags") : []) if (["genre", "instrument", "tag"].includes(one?.kind) && typeof one.name === "string" && one.name.trim()) this.tag(one, true);
    this.keep = stored("spin-keep") !== false;
    this.view = page.view(this);
  }
  get current() { return this.songs[this.at] ?? null; }
  /** There is music to go on with: the page has some of this song, or is fetching it. */
  get sounding() { return this.position.frontier > 0 || Boolean(this.loading); }
  get paid() { return Boolean(this.page.paid?.()); }
  /** Songs that cost money are ordered only while Spin is on the screen, or when Next is pressed. */
  get unseen() { return this.paid && Boolean(this.view.hidden); }
  /** Seconds until the next song can be heard, going by the last one; null when unknown. */
  get soon() {
    if (!this.next || this.next.audible || !this.wait) return null;
    const left = Math.ceil(this.wait - (performance.now() - this.next.begun) / 1000);
    return left > 0 ? left : null;
  }

  // ---- The mix ----
  /** The listener is done changing ingredients. */
  apply(mix) {
    if (!changes(this.mix, mix).length) return;
    this.mix = {...mix, preset: ""};
    store("spin-mix", this.mix);
    if (this.on) {
      this.news = changes(this.used, mix);     // against the last song that was heard, however many steps it took
      this.edit++;
      if (!this.paid) {
        this.eager = true;
        this.touched = performance.now();
        this.discard(this.next);
        this.next = null;
      }
      this.tick();
    }
    this.view.show();
  }

  /** Start with this mix, or go over to it at once. */
  async begin(mix) {
    if (!this.on && !this.page.ready()) return;
    this.page.prepare();         // inside the click, or the browser keeps the sound off
    this.mix = structuredClone(mix);
    store("spin-mix", this.mix);
    this.past = [];
    this.news = [];
    this.edit++;
    this.used = this.mix;
    this.eager = false;
    this.fault = "";
    if (this.on) {
      this.discard(this.next);
      this.next = null;
      this.due = false;
      this.at = this.songs.length - 1;       // forward from here is a new song
      this.view.show();
      await this.advance();
      return;
    }
    this.on = true;
    if (this.paid && !this.until) this.until = Date.now() + PAID_MINUTES * 60000;
    this.due = this.loading = false;
    this.position = {state: "paused", position: 0, frontier: 0};     // what was heard last is not of this spin
    this.sources.clear();        // read again: a song may have been changed, or have its score by now
    this.heardFor = 0;
    this.timer = setInterval(() => this.tick(), 1000);
    this.view.show();
    await this.advance();
  }

  bookmarked() { return this.saved.findIndex((one) => !changes(one, this.mix).length); }
  bookmark() {
    const index = this.bookmarked();
    if (index >= 0) this.saved.splice(index, 1); else this.saved = [structuredClone(this.mix), ...this.saved].slice(0, KEPT);
    store("spin-saved", this.saved);
    this.view.show();
  }
  // ---- Ingredients in the listener's own words ----
  /** Remember one. It stays until it is deleted, whether a mix has it or not. */
  tag({kind, name}, quiet = false) {
    const one = {kind, name: name.trim().slice(0, 80)};
    if (!one.name || this.tags.some((other) => same(other, one)) || this.tags.length >= TAGS) return;
    this.tags = [...this.tags, one];
    if (!quiet) store("spin-tags", this.tags);
  }
  /** Another name, or none: then it is gone. A name there is already only leaves one of the two. */
  retag(old, name = "") {
    const one = {kind: old.kind, name: name.trim().slice(0, 80)};
    this.tags = this.tags.flatMap((other) => !same(other, old) ? [other] : one.name && !this.tags.some((third) => third !== other && same(third, one)) ? [one] : []);
    store("spin-tags", this.tags);
  }
  forget(index) { this.saved.splice(index, 1); store("spin-saved", this.saved); this.view.show(); }
  setKeep(keep) { this.keep = keep; store("spin-keep", keep); this.view.show(); }

  // ---- The stream ----
  /** The library song the next one is made from: one of the mix's, in turn, or null. */
  async source() {
    const music = this.mix.parts.filter((one) => one.kind === "music");
    if (!music.length) return null;
    const turn = this.turn = (this.turn ?? -1) + 1, chosen = music[turn % music.length];
    let id = chosen.name;
    if (chosen.list) {
      const songs = this.page.playlist(id);
      if (!songs?.length) return null;
      id = songs[Math.floor(turn / music.length) % songs.length];
    }
    let source = this.sources.get(id);
    if (!source) {
      const found = await this.page.api(`/api/sessions/${id}`).catch((error) => { if (error.status !== 404) throw error; });
      if (!found) return null;               // deleted since it was added: the rest of the mix goes on
      const {options = {}, song = {}} = found;
      const text = (one) => typeof one === "string" ? one.trim() : "";
      this.sources.set(id, source = {title: song.title || "", caption: text(options.caption), lyrics: text(options.lyrics)});
    }
    // Only a cover needs the melody. Without it the words stay and the tune is new.
    if (useOf(chosen.level) === "cover" && !source.asked && this.page.scores?.() !== false) {
      source.asked = true;                   // once: it takes long, or asks to install something
      const score = await this.page.score(id).catch(() => null);
      if (score) { source.abc = score.abc; source.seconds = Math.round(score.seconds * 100) / 100; }
    }
    return {...source, level: chosen.level};
  }

  async order() {
    const begun = performance.now(), mix = structuredClone(this.mix), {news, edit} = this;
    const made = recipe(mix, Math.floor(Math.random() * 2 ** 31), this.past, await this.source());
    const {caption, lyrics, seed, score} = made, {paid} = this;
    // The API reads speed, key and metre in the description, where they are too, and takes whole seconds.
    const plan = paid ? {} : made.plan, duration = paid ? Math.min(360, Math.max(30, Math.ceil(made.duration))) : made.duration;
    const version = await this.page.api("/api/sessions", {caption, lyrics, seed, abc: Boolean(score), music: true, streaming: true, batch: 1,
      ...plan, ...(score ? {score, duration} : {}), workspace: await this.page.workspace()});
    // Without words a song would be called by the start of its description, as would the one after it.
    const title = !/^\s*[^[\s]/m.test(lyrics) && this.view.call?.(mix, this.songs.length + 1);
    if (title) { version.song = {...version.song, title}; this.page.rename(version.id, title); }
    return {recipe: made, mix, news, edit, begun, id: version.id, status: version.status, version};
  }

  halt(song) {
    if (song && !SETTLED.includes(song.status)) this.page.api(`/api/sessions/${song.id}/stop`, {}).catch(() => {});
  }
  /** A song made ahead that nobody has heard and nobody will: it does not fill the library. */
  discard(song) {
    if (!song) return;
    this.halt(song);
    this.waste.push(song);
  }
  /** Songs that are still stopping cannot be removed yet: look again until they can. */
  sweepLater(times = 40) {
    setTimeout(async () => {
      await this.sweep();
      if (this.waste.length && !this.on && times > 1) this.sweepLater(times - 1);
    }, 1500);
  }
  async sweep() {
    for (const song of [...this.waste]) {
      try {
        if (!SETTLED.includes((await this.page.api(`/api/sessions/${song.id}`)).status)) continue;
        await this.page.remove(song.id);
      } catch { /* it stays in the library */ }
      this.waste = this.waste.filter((one) => one !== song);
    }
  }

  stop() {
    if (!this.on) return;
    this.on = false;
    this.until = null;
    this.due = false;
    clearInterval(this.timer);
    this.page.pause();
    this.halt(this.current);
    this.discard(this.next);
    this.next = null;
    this.news = [];
    this.sweepLater();
    this.view.show();
  }

  /** Another song was opened by hand: the listener has left the stream. */
  shown(id) {
    if (!this.on || this.opening) return;
    const index = this.songs.findIndex((song) => song.id === id);
    if (index >= 0) { this.at = index; this.due = false; this.view.show(); return; }     // one of its own songs
    this.on = false;
    this.until = null;
    clearInterval(this.timer);
    this.discard(this.next);
    this.next = null;
    this.news = [];
    this.sweepLater();
    this.view.show();
  }

  /** One of its songs was deleted somewhere else. */
  lost(id) {
    if (this.next?.id === id) { this.next = null; return; }
    const index = this.songs.findIndex((song) => song.id === id), heard = index === this.at;
    if (index < 0) return;
    this.songs.splice(index, 1);
    if (index <= this.at) this.at--;
    if (this.on && heard) { this.position = {state: "waiting", position: 0, frontier: 0}; this.loading = false; this.advance(); } else this.view.show();
  }

  play(song) {
    this.opening = true;
    try { this.page.play(song.version); } finally { this.opening = false; }
    this.position = {state: "waiting", position: 0, frontier: 0};
    this.loading = song.audible;
    this.view.changed();
    this.view.show();
  }
  /** From the history. */
  replay(index) {
    if (!this.songs[index]) return;
    if (!this.on) { this.on = true; this.timer = setInterval(() => this.tick(), 1000); this.page.prepare(); }
    this.at = index;
    this.due = false;
    this.play(this.current);
  }

  /** On to the next song: one already played, the one made ahead, or a new one. */
  async advance() {
    if (!this.on) return;
    // Asked for while the next song is being ordered: it plays as soon as it can be heard.
    if (this.ordering) { this.due = true; this.view.show(); return; }
    if (this.busy) return;
    this.busy = true;
    let failure;
    try {
      // After a change, forward is a song with that change, not one from before it.
      if (this.at < this.songs.length - 1 && !this.news.length) { this.due = false; this.at++; this.play(this.current); return; }
      if (this.sounding && !this.next?.audible) {
        // The music goes on meanwhile; tick() comes back here until the next song can be heard.
        this.due = true;
        this.view.show();
        await this.prepare();
        return;
      }
      this.due = false;
      const leaving = this.current, unheard = !this.sounding;
      await this.release(leaving);
      // Nothing of it was made, so there is nothing to go back to.
      if (leaving?.status === "stopped" && unheard && this.songs.includes(leaving)) { this.songs.splice(this.songs.indexOf(leaving), 1); this.waste.push(leaving); }
      while (this.on && !this.next) { this.view.waiting(); await this.prepare(); }
      const song = this.next;
      this.next = null;
      if (!this.on) { this.discard(song); this.sweepLater(); return; }
      this.due = false;            // the song before may have ended while this one was ordered
      this.taken(song);
      this.songs.push(song);
      this.at = this.songs.length - 1;
      this.play(song);
      this.tidy();
    } catch (error) { failure = error; } finally { this.busy = false; }
    if (failure) this.fail(failure);      // no longer busy: the view goes back to the discs, where it says why
    else { this.view.show(); this.hurry(); }
  }
  /** A song that is left need not be finished: the machine is free for the next one. What there is of it can still be heard. */
  async release(song) {
    if (!song || SETTLED.includes(song.status) || await this.liked(song) || SETTLED.includes(song.status)) return;
    await this.page.api(`/api/sessions/${song.id}/stop`, {}).catch(() => {});
    song.status = "stopped";
  }
  /** Begin the next song, if none is begun. */
  async prepare() {
    if (this.next || this.ordering) return;
    this.ordering = true;
    try {
      await this.release(this.current);
      const made = await this.order();
      // Changed or stopped while it was being ordered: it is out of date already.
      if (!this.on || (made.edit !== this.edit && !this.paid)) { this.discard(made); if (!this.on) this.sweepLater(); }
      else { this.next = made; this.eager = false; }
    } finally { this.ordering = false; }
  }
  /** Someone is waiting for the next song: look more often than once a second. */
  hurry() {
    clearTimeout(this.hurrying);
    if (this.on && this.due) this.hurrying = setTimeout(() => this.tick(), 250);
  }
  /** The change has reached a song. A later change, made meanwhile, is still open. */
  taken(song) {
    this.past = [...this.past, song.recipe].slice(-12);
    this.used = song.mix;
    this.news = changes(song.mix, this.mix);
    if (song.edit === this.edit) this.eager = false;
  }
  back() {
    if (!this.on || this.at < 1) return;
    this.at--;
    this.play(this.current);
  }

  fail(error) {
    this.fault = serverText(error.message);
    this.page.problem?.(this.fault);
    this.stop();
    this.view.show();
  }

  async liked(song) {
    const saved = await this.page.api(`/api/sessions/${song.id}`);
    song.status = saved.status;
    song.version = {...song.version, ...saved};
    return saved.song?.rating > 0 || this.page.listed(song.id);
  }

  /** With "keep only liked songs", a song goes once two others have played after it. */
  async tidy() {
    if (this.keep) return;
    for (const song of this.songs.slice(0, Math.max(0, this.songs.length - 3))) {
      try {
        if (song === this.current || song === this.clipping || song.filmed || await this.liked(song) || !SETTLED.includes(song.status) || this.keep) continue;
        if (await this.page.remove(song.id)) {
          const index = this.songs.indexOf(song);
          this.songs.splice(index, 1);
          if (index < this.at) this.at--;
        }
      } catch { /* it stays in the library */ }
    }
    this.view.show();
  }

  async refresh(song) {
    if (!song || SETTLED.includes(song.status) && song.audible) return;
    let saved;
    try {
      saved = await this.page.api(`/api/sessions/${song.id}`);
      if (saved.status !== "complete" && !song.audible) await this.listen(song);
    } catch (error) { if (error.status !== 404) throw error; this.lost(song.id); return; }
    song.status = saved.status;
    song.version = {...song.version, ...saved};
    if (song.audible || !song.first && saved.status !== "complete") return;
    song.audible = true;
    this.wait = (performance.now() - song.begun) / 1000;
  }
  /** Whether its first stretch of sound is whole. The page starts a song at the same point. */
  async listen(song) {
    for (let more = true; more;) {
      const {events} = await this.page.api(`/api/sessions/${song.id}/events?since=${song.cursor ?? 0}`);
      for (const event of events) {
        song.cursor = event.seq;
        if (event.event === "metadata" && event.metadata?.bpm) song.bpm = Number(event.metadata.bpm);
        if (event.event === "decoder") song.decoded = true;
        if (event.event === "audio" && (song.decoded || song.version.options?.model === "acemusic-api")) song.first = true;
      }
      more = events.length >= 256 && !song.first;
    }
  }

  async tick() {
    if (this.on && this.until && Date.now() >= this.until) { this.stop(); return; }
    if (!this.on || this.busy || this.ticking) return;
    this.ticking = true;
    let going = false;
    try {
      const song = this.current;
      await Promise.all([this.refresh(song), this.refresh(this.next), this.waste.length && this.sweep()]);
      if (!this.on || this.busy || song !== this.current) return;
      if ([song, this.next].some((one) => one?.status === "failed")) throw new Error(t("spin.failed"));
      const newest = this.at === this.songs.length - 1;
      const choosing = this.eager && performance.now() - this.touched < (this.page.quiet ?? 0);
      // Early enough for the next one to be there in time, going by how long the last one took.
      const near = !this.paid || this.position.frontier - this.position.position < Math.max(60, 1.5 * (this.wait ?? 60));
      if (!this.due && !choosing && near && !this.unseen && (newest || this.eager) && !this.next && this.page.playing() && this.position.frontier > 0 && SETTLED.includes(song?.status)) {
        this.busy = true;
        try { await this.prepare(); } finally { this.busy = false; }
      }
      this.view.show();
      going = this.due && (this.next || !choosing);
    } catch (error) { this.fail(error); } finally { this.ticking = false; }
    if (going) this.advance(); else this.hurry();
  }

  /** From the player, many times a second. */
  heard(state, position, frontier) {
    if (!this.on) return;
    const ended = state === "ended" && this.position.state !== "ended" && frontier > 0;
    const gone = position - this.position.position;
    if (gone > 0 && gone < 2) this.heardFor += gone;
    // Paused while waiting for the next song: it does not begin by itself then.
    if (this.due && state === "paused" && this.position.state === "playing") this.due = false;
    this.position = {state, position, frontier};
    if (frontier) this.loading = false;
    this.view.time();
    if (ended && this.unseen && !this.next && !this.ordering && this.at === this.songs.length - 1) { this.stop(); return; }
    if (ended) { this.due = true; this.advance(); }
  }

  /** Stop by itself after so many minutes; 0 is never. */
  sleep(minutes) { this.until = minutes && this.on ? Date.now() + minutes * 60000 : null; this.view.show(); }

  /**
   * Take a song of this spin to the music video page, in themes that suit its style. The stream
   * waits meanwhile, and goes on where it was when that page is left. A song with a film stays.
   */
  async film(song) {
    if (song?.status !== "complete") return;
    const {looksOf} = await this.page.film(), version = await this.page.api(`/api/sessions/${song.id}`), playing = this.page.playing();
    song.filmed = true;
    this.view.step(false);
    await this.page.video(version, {picks: looksOf(song.recipe), ratio: "16:9", length: "0", suggested: true}, () => {
      this.view.step(true);
      if (playing && this.on && !this.page.playing()) this.page.toggle();
    });
  }

  /** The best seconds of the song that is on, as a tall video. Listening goes on meanwhile. */
  clippable() { return !this.clipping && this.current?.status === "complete"; }
  async clip(progress) {
    const song = this.current;
    if (!this.clippable()) return null;
    this.clipping = song;
    try {
      const {saveClip} = await this.page.film();
      return {song, bytes: await saveClip(song, {progress})};
    } finally { this.clipping = null; }
  }
}
export {emptyMix};
