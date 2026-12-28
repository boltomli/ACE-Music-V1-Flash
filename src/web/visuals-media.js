// Pictures and videos of the person's own in a music video: loading them, keeping a video at the
// film's time while it is watched, and at the exact frame while the file is written.
import {serverText, t} from "/i18n.js";

const PIECE = 8 << 20;          // bytes sent to the service at a time
const DISSOLVE = 1.8;
const ENDINGS = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov"};
export const ACCEPTED = Object.keys(ENDINGS).join();

/** The file's ending and whether it is a picture or a video, or null. Some systems send no type. */
export function kindOf({name = "", type = ""}) {
  const last = name.toLowerCase().split(".").pop(), ending = ENDINGS[type] || {jpeg: "jpg", m4v: "mp4"}[last] || (Object.values(ENDINGS).includes(last) ? last : null);
  return ending && {ending, kind: ["mp4", "webm", "mov"].includes(ending) ? "video" : "image"};
}

/** Where a video of `length` seconds is when its clip has run from `cut.time` to `time`. A short one starts again. */
export function placeIn(cut, time, length) {
  const at = Math.max(0, (cut.offset || 0) + time - cut.time);
  return length > 0 ? at % length : 0;
}

/** Keep a file with the song. Returns what a clip shows: {url, kind, name}. */
export async function addFile(id, file, progress = () => {}) {
  const found = kindOf(file);
  if (!found) throw new Error(t("visuals.media.unknown", {name: file.name}));
  const name = `${crypto.randomUUID?.().replaceAll("-", "") ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("")}.${found.ending}`;
  const post = async (query, body) => {
    const response = await fetch(`/api/sessions/${id}/video/media?file=${name}&${query}`, {method: "POST", body, headers: {"Content-Type": "application/octet-stream"}});
    if (!response.ok) throw new Error(serverText((await response.json().catch(() => ({}))).error || response.statusText));
  };
  try {
    for (let at = 0; at < file.size; at += PIECE) { await post(`at=${at}`, file.slice(at, at + PIECE)); progress(Math.min(1, (at + PIECE) / file.size)); }
    await post(`finish=${file.size}`);
  } catch (error) { post("cancel=1").catch(() => {}); throw error; }
  return {url: `/api/sessions/${id}/video/media?file=${name}`, kind: found.kind, name: file.name};
}

export class Media {
  /** `changed()` is called when a picture arrives or a video has reached the moment asked for. */
  constructor(changed) { this.changed = changed; this.files = new Map(); this.videos = new Map(); this.known = new Map(); }

  /** Read a file once. A video is held whole, so that any moment of it can be shown at once. */
  file({url, kind}) {
    if (!this.files.has(url)) this.files.set(url, (async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(t("visuals.media.gone"));
      const local = URL.createObjectURL(await response.blob());
      if (kind === "video") {
        const video = await this.player(local);
        const facts = {local, length: video.duration, width: video.videoWidth, height: video.videoHeight, poster: await this.poster(video)};
        video.removeAttribute("src"); video.load();
        return facts;
      }
      const image = new Image();
      image.src = local;
      try { await image.decode(); } catch { throw new Error(t("visuals.media.unreadable")); }
      // A photo can be larger than a graphics card takes.
      const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
      const page = Object.assign(document.createElement("canvas"), {width: Math.max(1, Math.round(image.naturalWidth * scale)), height: Math.max(1, Math.round(image.naturalHeight * scale))});
      page.getContext("2d").drawImage(image, 0, 0, page.width, page.height);
      return {local, picture: page, width: page.width, height: page.height, poster: local};
    })());
    return this.files.get(url);
  }

  async player(local) {
    const video = Object.assign(document.createElement("video"), {muted: true, playsInline: true, preload: "auto", src: local});
    await new Promise((resolve, reject) => {
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error(t("visuals.media.unreadable")));
    });
    return video;
  }

  async poster(video) {
    await this.seek(video, Math.min(1, video.duration / 3 || 0));
    const page = Object.assign(document.createElement("canvas"), {width: 160, height: Math.max(1, Math.round(160 * video.videoHeight / (video.videoWidth || 1)))});
    page.getContext("2d").drawImage(video, 0, 0, page.width, page.height);
    return page.toDataURL("image/jpeg", 0.7);
  }

  /** Show the frame at `time`. A browser that never answers is not waited for for ever. */
  seek(video, time) {
    if (Math.abs(video.currentTime - time) < 0.002 && video.readyState >= 2 && !video.seeking) return Promise.resolve(true);
    return new Promise((resolve) => {
      const done = (reached) => { clearTimeout(timer); video.removeEventListener("seeked", arrived); resolve(reached); }, arrived = () => done(true);
      const timer = setTimeout(() => done(false), 5000);
      video.addEventListener("seeked", arrived);
      video.currentTime = time;
    });
  }

  /** Prepare what the clips show and forget what they no longer do. Resolves to the first error, or null. */
  async load(cuts) {
    const used = cuts.filter((cut) => cut.media), old = new Map([...this.videos.values()].map((entry) => [entry.key, entry]));
    this.videos.clear();
    // A browser plays only so many videos at once: clips of one file share a player, and only
    // neighbours, which are on screen together while one dissolves into the other, have two.
    let before = "";
    const results = await Promise.all(used.map(async ({id, media}) => {
      const key = `${media.url} ${before === `${media.url} 0` ? 1 : 0}`;
      before = key;
      try {
        if (media.kind !== "video") { await this.file(media); return null; }
        let entry = old.get(key);
        if (!entry) {
          entry = {key};
          old.set(key, entry);
          entry.ready = this.file(media).then(async (facts) => { entry.facts = facts; entry.video = await this.player(facts.local); });
        }
        this.videos.set(id, entry);
        await entry.ready;
        return null;
      } catch (error) { return error; }
    }));
    const kept = new Set(this.videos.values());
    for (const entry of old.values()) if (!kept.has(entry)) this.drop(entry);
    // What every file turned out to be, for the timeline and for a first look without waiting.
    await Promise.all(used.map(async ({media}) => { try { this.known.set(media.url, await this.file(media)); } catch { this.known.set(media.url, null); } }));
    return results.find(Boolean) || null;
  }

  drop({video}) { if (video) { video.pause(); video.removeAttribute("src"); video.load(); } }

  /** The clips on screen at `time`: one, or two while one dissolves into the next. */
  active(cuts, time) {
    const index = Math.max(0, cuts.findLastIndex((cut) => cut.time <= time + 0.001)), cut = cuts[index], out = [cut];
    if (index && !cut.hard && time - cut.time < DISSOLVE) out.push(cuts[index - 1]);
    return out.filter((one) => one?.media);
  }

  /** What to draw for a clip now: {element, width, height, moving}, or null while it loads. */
  source(cut) {
    const facts = this.known.get(cut.media.url);
    if (!facts) return null;
    if (cut.media.kind === "image") return {element: facts.picture, width: facts.width, height: facts.height, key: cut.media.url};
    const entry = this.videos.get(cut.id), video = entry?.video;
    return video && video.readyState >= 2 ? {element: video, width: facts.width, height: facts.height, key: entry.key, moving: true} : null;
  }

  /** Keep the videos with the film while it is watched. */
  follow(cuts, time, playing) {
    const now = new Set(this.active(cuts, time).map(({id}) => id));
    const taken = new Set();
    // What is on screen has its player first, then what comes next.
    for (const cut of [...cuts.filter(({id}) => now.has(id)), ...cuts.filter(({id, time: start}) => !now.has(id) && start > time), ...cuts.filter(({id, time: start}) => !now.has(id) && start <= time)]) {
      const entry = cut.media?.kind === "video" && this.videos.get(cut.id), video = entry?.video;
      if (!video || taken.has(entry)) continue;
      taken.add(entry);
      const soon = cut.time > time && cut.time - time < 1, place = placeIn(cut, soon ? cut.time : time, entry.facts.length);
      if (!now.has(cut.id) || !playing) {
        if (!video.paused) video.pause();
        if ((now.has(cut.id) || soon) && !video.seeking && Math.abs(video.currentTime - place) > 0.02 && entry.asked !== place) {
          entry.asked = place;
          this.seek(video, place).then(() => { if (!playing) this.changed(); });
        }
        continue;
      }
      entry.asked = null;
      const off = Math.abs(video.currentTime - place);
      if (off > 0.18 && off < entry.facts.length - 0.18 && !video.seeking) video.currentTime = place;
      if (video.paused) { video.loop = true; video.play().catch(() => {}); }
    }
  }

  /** Bring every video on screen to the exact moment, for the file. */
  async prepare(cuts, time) {
    for (const cut of this.active(cuts, time)) {
      const entry = cut.media.kind === "video" && this.videos.get(cut.id);
      if (!entry?.video) { if (entry !== false) throw new Error(t("visuals.media.unreadable")); continue; }
      if (!entry.video.paused) entry.video.pause();
      if (!await this.seek(entry.video, Math.min(entry.facts.length - 0.01, placeIn(cut, time, entry.facts.length)))) throw new Error(t("visuals.media.unreadable"));
    }
  }

  close() {
    for (const entry of this.videos.values()) this.drop(entry);
    for (const file of this.files.values()) file.then(({local}) => URL.revokeObjectURL(local), () => {});
    this.videos.clear(); this.files.clear();
    this.known.clear();
  }
}
