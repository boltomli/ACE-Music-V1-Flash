// The stage: a page without a window that draws projects for the agents that work on them. It asks
// the service for work and brings back a picture. What it has opened stays open, so the next look
// at the same project takes a moment, whoever asks.
import {RATE, readProject} from "/project-edit.js";
import {Files, Screen} from "/project-picture.js";
import {Scene, writeFilm} from "/project-scene.js";
import {spoken} from "/project-hear.js";
import {Sounds} from "/project-sound.js";

const OPEN = 3;              // projects kept open
const open = new Map();
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));

async function projectOf(id, revision) {
  let entry = open.get(id);
  if (entry) open.delete(id);
  else {
    entry = {project: null, revision: 0, files: new Files(() => {})};
    entry.scene = new Scene({project: () => entry.project});
    entry.canvas = document.createElement("canvas");
    entry.screen = new Screen(entry.canvas, {files: entry.files, scene: entry.scene});
  }
  open.set(id, entry);
  while (open.size > OPEN) { const [old, {screen, files, scene}] = open.entries().next().value; open.delete(old); screen.close(); files.close(); scene.close(); }
  if (entry.revision !== revision) {
    const saved = await (await fetch(`/api/projects/${id}`)).json(), project = readProject(saved.project);
    if (!project) throw new Error("The project cannot be read");
    entry.project = project; entry.revision = saved.revision;
  }
  return entry;
}

const clock = (time) => { const seconds = Number(time.toFixed(2)); return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`; };

/** The film at some times, side by side, each with its time written in the corner. */
async function look({project: id, revision, times, width}) {
  const entry = await projectOf(id, revision), {project, screen, canvas, scene} = entry;
  screen.resize(project, width);
  await scene.read();
  const across = times.length === 1 ? 1 : Math.min(times.length, Math.max(1, Math.round(Math.sqrt(times.length * canvas.height / canvas.width * 1.6)))), gap = 4;
  const sheet = new OffscreenCanvas(across * (canvas.width + gap) - gap, Math.ceil(times.length / across) * (canvas.height + gap) - gap), page = sheet.getContext("2d");
  page.fillStyle = "#222"; page.fillRect(0, 0, sheet.width, sheet.height);
  const size = Math.max(11, Math.round(canvas.width / 26));
  page.font = `600 ${size}px system-ui,sans-serif`; page.textBaseline = "top";
  // In the order of the film, so that a video is read forward once.
  for (const [index, time] of [...times.entries()].sort((a, b) => a[1] - b[1])) {
    await screen.drawExact(project, Math.round(time * RATE));
    const x = index % across * (canvas.width + gap), y = Math.floor(index / across) * (canvas.height + gap), text = clock(time);
    page.drawImage(canvas, x, y);
    page.fillStyle = "rgba(0,0,0,.72)"; page.fillRect(x, y, page.measureText(text).width + size, size * 1.6);
    page.fillStyle = "#fff"; page.fillText(text, x + size / 2, y + size * 0.3);
  }
  return sheet.convertToBlob({type: "image/jpeg", quality: 0.82});
}

/** One picture for a model to begin a clip with: a picture by its address, or the film at a time. */
async function still({project: id, revision, from}) {
  const LONG = 1280, jpeg = (sheet) => sheet.convertToBlob({type: "image/jpeg", quality: 0.93});
  if (typeof from === "string") {
    const files = new Files(() => {});
    try {
      const entry = files.image(from);
      await entry.ready;
      const {width, height} = entry.element, scale = Math.min(1, LONG / Math.max(width, height)), sheet = new OffscreenCanvas(Math.round(width * scale), Math.round(height * scale)), page = sheet.getContext("2d");
      page.fillStyle = "#fff"; page.fillRect(0, 0, sheet.width, sheet.height);
      page.drawImage(entry.element, 0, 0, sheet.width, sheet.height);
      return await jpeg(sheet);
    } finally { files.close(); }
  }
  const entry = await projectOf(id, revision), {screen, canvas, scene} = entry;
  // Letters in it would be painted over and over by the model.
  const project = {...entry.project, tracks: entry.project.tracks.map((track) => track.kind === "text" ? {...track, hidden: true} : track)};
  const shown = new Set(project.tracks.filter(({kind, hidden}) => kind === "picture" && !hidden).map(({id: track}) => track)), clips = project.clips.filter(({track, source}) => shown.has(track) && source.kind !== "pending");
  let time = Math.round(from * RATE);
  if (!clips.some(({start, length}) => start <= time && start + length > time)) {
    // Where a clip has just ended its last frame is meant: the next one goes on from there.
    const last = clips.find(({start, length}) => Math.abs(start + length - time) < RATE / 4);
    if (!last) throw new Error(`There is no picture at ${from} s to begin with`);
    time = last.start + last.length - Math.round(RATE / project.fps);
  }
  screen.resize(project, Math.round(LONG * Math.min(1, project.width / project.height)));
  await scene.read();
  await screen.drawExact(project, time);
  const sheet = new OffscreenCanvas(canvas.width, canvas.height);
  sheet.getContext("2d").drawImage(canvas, 0, 0);
  return jpeg(sheet);
}

async function probe({url}) {
  const files = new Files(() => {});
  try { const {width = 0, height = 0, seconds, sound} = await files.video(url); return new Blob([JSON.stringify({width, height, seconds, sound})]); } finally { files.close(); }
}

async function hear({project: id, revision, sung, clips}) {
  const {project} = await projectOf(id, revision), sounds = new Sounds();
  try { return await spoken(project, sounds, {sung, clips}) || new Blob([]); } finally { sounds.close?.(); }
}

const bring = (query, body) => fetch(`/api/stage/done?${new URLSearchParams(query)}`, {method: "POST", body});

async function write({job, project: id, revision, short, fps, from, to}) {
  const {project} = await projectOf(id, revision), sounds = new Sounds(), samples = (seconds) => seconds === null || seconds === undefined ? undefined : Math.round(seconds * RATE);
  let told = 0;
  const bytes = await writeFilm({id, project, sounds, short, ...fps && {fps}, from: samples(from) || 0, to: samples(to), progress: (_, share) => {
    if (performance.now() - told < 400) return;
    told = performance.now();
    bring({job, export: id, done: share.toFixed(3)}).catch(() => {});
  }});
  await bring({job, export: id, finished: bytes});
}

// Looks take turns, as they share a screen; a film is written beside them.
let turn = Promise.resolve();
function take(work) {
  const fail = (more) => (error) => bring({job: work.job, ...more, error: error?.message || String(error)}).catch(() => {});
  if (work.do === "export") write(work).catch(fail({export: work.project}));
  else turn = turn.then(async () => bring({job: work.job, media: {probe: "application/json", hear: "audio/wav"}[work.do] || "image/jpeg"}, await {look, still, probe, hear}[work.do](work))).catch(fail({}));
}

for (let missed = 0; missed < 20;) {
  try {
    const work = await (await fetch("/api/stage/next")).json();
    missed = 0;
    if (work.end) break;
    if (work.job) take(work);
  } catch { missed++; await wait(500); }
}
// The service has gone, or has no more use for this page.
window.close();
