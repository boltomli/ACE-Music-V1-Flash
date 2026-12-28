// A music video without the page around it, for `acemusic video` and the assistants that use it:
// the address says what to make, and how far it is goes to the service.
import {t} from "/i18n.js";
import {cutsOf, planClips, planMedia, readEdit, suggested} from "/visuals-edit.js";
import {Film, PALETTES} from "/visuals-gl.js";
import {Media} from "/visuals-media.js";
import {choose, clipsOf} from "/visuals-pictures.js";
import {factsLine, highlight, readSong, writeVideo} from "/visuals-song.js";
import {THEMES} from "/visuals-themes.js";

const asked = new URLSearchParams(location.search), id = asked.get("song"), run = asked.get("run"), line = document.querySelector("p");
const tell = (state) => fetch(`/api/sessions/${id}/video?${new URLSearchParams({run, ...state})}`, {method: "POST"});
const get = async (path) => {
  const response = await fetch(`/api/sessions/${id}${path}`);
  if (!response.ok) throw new Error(response.statusText);
  return response.json();
};

async function make() {
  await tell({done: 0});
  const song = await get(""), film = new Film(document.querySelector("canvas")), media = new Media(() => {});
  const {recording, measured, model, made} = await readSong(song, film.widest);
  const wanted = (asked.get("themes") || "").split(",").filter((name) => THEMES.some((theme) => theme.id === name)), length = Number(asked.get("length")) || 0;
  // Without themes, the cuts somebody made on the page are the film.
  const edit = wanted.length || asked.get("clips") ? null : readEdit((await get("/video/edit").catch(() => ({}))).edit, measured.duration);
  const range = length ? highlight(measured, length) : edit?.range || {from: 0, to: measured.duration};
  const clips = asked.get("clips") ? clipsOf((await get("/pictures")).pictures, asked.get("ratio") || "16:9") : [];
  const ratio = asked.get("ratio") || "16:9", quality = Number(asked.get("quality")) || 1080;
  if (asked.get("title") !== "0") film.title = song.song?.title?.trim() || "";
  film.facts = factsLine(made, measured.duration);
  film.style = asked.get("style") || edit?.style || null;
  film.palette = PALETTES[edit?.palette] ? edit.palette : null;
  film.resize(ratio, 360, 1);
  film.setSong(measured, model);
  film.range = range;
  film.cuts = cutsOf(measured, edit?.clips || (clips.length ? planMedia(measured, clips, range) : null) || planClips(measured, wanted.length ? wanted : await suggested(song.options?.seed), range), range);
  if (film.cuts.some(({theme}) => THEMES.find((one) => one.id === theme)?.group === "own")) {
    const urls = choose((await get("/pictures").catch(() => ({}))).pictures || [], {"16:9": 1, "9:16": -1}[ratio] || 0, song.song?.cover);
    film.setPictures((await Promise.all(urls.map(async (url) => { const image = new Image(); image.src = url; try { await image.decode(); return image; } catch { return null; } }))).filter(Boolean));
  }
  const missing = await media.load(film.cuts);
  if (missing) throw missing;
  film.source = (cut) => media.source(cut);
  film.prepare = (time) => media.prepare(film.cuts, time);
  await film.ready;
  let told = 0;
  const bytes = await writeVideo({id, film, recording, ratio, short: quality, fps: Number(asked.get("fps")) || 30, range, signal: null, detail: {720: 1.5, 1080: 1.25}[quality] || 1,
    progress: (done) => {
      if (performance.now() - told < 500) return;
      told = performance.now();
      line.textContent = t("visuals.exporting", {percent: Math.floor(done * 100)});
      tell({done: done.toFixed(3)}).catch(() => {});
    }});
  await tell({finished: bytes});
  line.textContent = t("visuals.done", {size: Math.max(1, Math.round(bytes / 1e6)), time: `${Math.round(performance.now() / 1000)} s`});
}

make().catch((error) => { line.textContent = error.message; tell({error: error.message || String(error)}).catch(() => {}); });
