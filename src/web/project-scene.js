// What the clips of a project need that is made here, not read from a file: the themes, which move
// to the song under them, and the sound of that song as numbers for a program. The editor, the
// stage that draws for agents and the export all use it, so all of them show the same picture.
import {everyClip, flat, inside} from "/project-compound.js";
import {RATE, SHAPES, endOf, lengthOf, playedAt, sourceAt} from "/project-edit.js";
import {effectOf} from "/project-effects.js";
import {cutsOf, marks} from "/visuals-edit.js";
import {choose} from "/visuals-pictures.js";
import {THEMES} from "/visuals-themes.js";

/** Themes made of the song's own pictures. */
const PICTURED = new Set(THEMES.filter(({group}) => group === "own").map(({id}) => id));

const get = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText);
  return response.json();
};

export class Scene {
  /** `project()` gives the project as it is, `arrived` is called when something can be drawn that could not before. */
  constructor({project, host = () => null, arrived = () => {}, failed = () => {}}) { Object.assign(this, {project, host, arrived, failed, songs: new Map()}); }

  /** The song a clip moves to, and a time of that clip's timeline on the timeline of the song: in a compound without a song it is that around it. */
  under(clip, time) {
    for (;;) {
      const songs = flat(clip.among || (clip.within ? inside(clip.within) : this.project())).filter(({source}) => source.kind === "song" || source.kind === "stem");
      const song = songs.find((one) => one.start < endOf(clip) && endOf(one) > clip.start) || songs[0], outer = clip.within || (clip.among ? null : this.host());
      if (song || !outer) return {song: song || null, time};
      time = outer.start + playedAt(outer, time - (outer.from || 0)); clip = outer;
    }
  }

  /** The song a clip moves to: the first that plays while it is seen. */
  songOf(clip) { return this.under(clip, 0).song; }

  /** The entry of the song under a clip; its `film` is there once `ready` is. */
  entry(clip) {
    const key = this.songOf(clip)?.source.id || "";
    let entry = this.songs.get(key);
    if (entry) return entry;
    this.songs.set(key, entry = {film: null});
    entry.ready = (async () => {
      const [{Film}, {readSong, silentSong}] = await Promise.all([import("/visuals-gl.js"), import("/visuals-song.js")]);
      const film = new Film(document.createElement("canvas"));
      try {
        const song = key && await get(`/api/sessions/${key}`), read = key ? await readSong({id: key, options: song.options}, film.widest) : await silentSong(film.widest);
        entry.cover = song?.song?.cover; if (key) entry.marks = marks(read.measured);
        film.setSong(read.measured, read.model);
        await film.ready;
        if (this.closed) throw new DOMException("", "AbortError");
        entry.film = film;
        this.arrived();
      } catch (error) { film.close(); throw error; }
    })();
    entry.ready.catch((error) => { entry.error = error; if (!this.closed) this.failed(error); });
    return entry;
  }

  /** Where the songs of the timeline have their beats and sections, as far as they have been read. */
  marks(but = new Set()) {
    this.listen();
    const found = {beats: [], sections: []};
    for (const clip of flat(this.project()).filter(({id}) => !but.has(id.split("/")[0]))) {
      const known = ["song", "stem"].includes(clip.source.kind) && this.songs.get(clip.source.id)?.marks;
      if (!known) continue;
      for (const name of ["beats", "sections"]) for (const second of known[name]) { const at = Math.round(clip.start + playedAt(clip, second * RATE - clip.from)); if (at >= clip.start && at <= endOf(clip)) found[name].push(at); }
    }
    for (const name of ["beats", "sections"]) found[name] = [...new Set(found[name])].sort((a, b) => a - b);
    return found;
  }

  /** Read the songs that no theme has asked for yet, one after another, for their beats. */
  async listen() {
    if (this.listening) return;
    this.listening = true;
    for (const clip of everyClip(this.project())) if (["song", "stem"].includes(clip.source.kind) && !this.closed && this.songOf(clip)?.source.id === clip.source.id) await this.entry(clip).ready.catch(() => {});
    this.listening = false;
  }

  /** The song's own pictures in the shape of the project, for the themes made of them. Null while they are read. */
  pictures(clip) {
    const entry = this.entry(clip), key = this.songOf(clip)?.source.id, ratio = this.ratio();
    if (entry.shape !== ratio) {
      entry.shape = ratio; entry.pictured = false;
      entry.drawn = (async () => {
        const urls = key ? choose((await get(`/api/sessions/${key}/pictures`).catch(() => ({pictures: []}))).pictures, {"16:9": 1, "9:16": -1}[ratio] || 0, entry.cover) : [];
        const images = await Promise.all(urls.map(async (src) => { const image = Object.assign(new Image(), {src}); try { await image.decode(); return image; } catch { return null; } }));
        if (this.closed || entry.shape !== ratio) return;
        entry.film.setPictures(images.filter(Boolean));
        entry.pictured = true;
        this.arrived();
      })();
      entry.drawn.catch((error) => { if (!this.closed) this.failed(error); });
    }
    return entry;
  }

  ratio() { const {width, height} = this.project(); return Object.keys(SHAPES).find((name) => SHAPES[name][0] === width && SHAPES[name][1] === height) || (width >= height ? "16:9" : "9:16"); }

  /** The second of its song at a time of the project. */
  second(clip, time) { const {song, time: at} = this.under(clip, time); time = at; return Math.max(0, song ? sourceAt(song, time - song.start) + song.from : time) / RATE; }

  /** The canvas of a theme, or null while its song is read. `size` is that of the drawing. */
  theme(clip, at, size) {
    const {film} = this.entry(clip);
    if (!film) return null;
    const {source} = clip, ratio = this.ratio(), short = Math.min(size.width, size.height), from = this.second(clip, clip.start), to = this.second(clip, endOf(clip));
    if (PICTURED.has(source.id) && !this.pictures(clip).pictured) return null;
    if (film.ratio !== ratio || Math.abs(film.short - short) > 1) film.resize(ratio, Math.round(short / 2) * 2);
    film.palette = source.palette || null; film.style = source.filter || null;
    // A theme that is seen for long gets a new camera every few bars.
    film.cuts = cutsOf(film.song, [{time: from, theme: source.id, shot: source.shot, hard: true}], {from, to}, lengthOf(this.project()) <= 60 * RATE);
    film.draw(Math.min(this.second(clip, clip.start + at), film.song.duration - 0.01), {plain: true});
    // One film draws every theme, so what it shows is told from what it showed for another clip.
    film.canvas.stamp = JSON.stringify([clip.id, source, clip.length, at, film.width, film.height]);
    return film.canvas;
  }

  /** How the song under a clip sounds at a time, each from 0 to about 1. */
  sound(clip, at) {
    if (!this.songOf(clip)) return {level: 0, bass: 0, mid: 0, high: 0, beat: 0, time: 0};
    const {film} = this.entry(clip);
    if (!film) return null;
    const time = Math.min(this.second(clip, clip.start + at), film.song.duration - 0.01), {uLevel, uBass, uMid, uHigh, uBeat} = film.moment(time);
    return {level: uLevel, bass: uBass, mid: uMid, high: uHigh, beat: uBeat, time};
  }

  /** What a program is told about the frame it draws. */
  moment(clip, at, size, fps) {
    const sound = this.sound(clip, at), frame = Math.round(at / RATE * fps), time = at / RATE, seconds = clip.length / RATE;
    return sound && {time, seconds, progress: Math.min(1, time / seconds), frame, fps, width: size.width, height: size.height, sound};
  }

  /** Read every song the pictures of the project move to. */
  async read() {
    const clips = everyClip(this.project());
    for (const clip of clips) if (clip.source.kind === "effect" && this.songOf(clip) && (clip.source.beat ?? effectOf(clip.source.id)?.beat)) await this.entry(clip).ready;
    for (const clip of clips) if (["theme", "code"].includes(clip.source.kind)) await ((clip.source.kind === "theme" || this.songOf(clip)) && this.entry(clip).ready);
    for (const clip of clips) if (PICTURED.has(clip.source.id) && clip.source.kind === "theme") await this.pictures(clip).drawn;
  }
  close() { this.closed = true; for (const {film} of this.songs.values()) film?.close(); this.songs.clear(); }
}

/** Write a project as an MP4 file at the service. Returns its size. */
export async function writeFilm({id, project, sounds, short = 1080, fps = project.fps, rate, codec, from = 0, to, signal, progress = () => {}}) {
  const [{Files, Screen}, {render}, {encoders, exportFilm}, {t}] = await Promise.all([import("/project-picture.js"), import("/project-sound.js"), import("/visuals-export.js"), import("/i18n.js")]);
  const scale = short / Math.min(project.width, project.height), even = (value) => Math.round(value * scale / 2) * 2;
  if (!await encoders({width: even(project.width), height: even(project.height), fps, rate, codec})) throw new Error(t("visuals.no_encoder"));
  const channels = await render(project, sounds, {from, to, signal, progress: (share) => progress("sound", share * 0.08)});
  const files = new Files(() => {}), scene = new Scene({project: () => project}), canvas = document.createElement("canvas"), screen = new Screen(canvas, {files, scene});
  const post = async (query, body) => { const response = await fetch(`/api/projects/${id}/film?${query}`, {method: "POST", body}); if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || response.statusText); };
  try {
    screen.resize(project, even(project.width));
    await scene.read();
    const film = {canvas, width: screen.width, height: screen.height, gl: screen.gl, prepare: (seconds) => screen.drawExact(project, from + Math.round(seconds * RATE)), draw() {}, close() {}};
    const made = await exportFilm({film, channels, fps, rate, codec, signal, send: (at, bytes) => post(`at=${at}`, bytes), progress: (share) => progress("picture", 0.08 + share * 0.92)});
    await post(`finish=${made.bytes}`);
    return made.bytes;
  } catch (error) { post("cancel=1").catch(() => {}); throw error; } finally { screen.close(); files.close(); scene.close(); }
}
