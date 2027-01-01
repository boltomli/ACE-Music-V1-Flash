// Keeps a project with the service while it is edited, and follows what others change in it: another
// page, or an agent. Only the clips and tracks that differ are sent. When two have changed the
// same clip, the one in front of the page wins, and nothing else is lost.
import {apply, diff, readProject} from "/project-edit.js";

const WAIT = 500, LOOK = 1500, AGAIN = 4000;
const json = async (path, body, signal) => {
  const response = await fetch(path, body === undefined ? {signal} : {method: "POST", body: JSON.stringify(body), headers: {"Content-Type": "application/json"}, signal});
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 409) throw new Error(data.error || response.statusText);
  return {...data, conflict: response.status === 409};
};

export const listProjects = async () => (await json("/api/projects")).projects;
/** `film` is the song whose music video the project is, `stems` the song it takes apart. */
export const createProject = async (project, film, stems) => (await json("/api/projects", {project, film, stems})).id;
/** A project of its own that begins as this one is now. */
export const copyProject = (id, name) => json(`/api/projects/${id}/copy`, {name});
export const nameProject = (id, name, base) => json(`/api/projects/${id}`, {base, by: "page", set: {name}});
export const deleteProject = (id) => json(`/api/projects/${id}/delete`, {});

/** `mine` on top of `base` with the changes of others: {base, now, lost, missed} — lost when they do not fit together, missed when one of the others' cannot be followed. */
export function rebase(base, now, patches) {
  const own = diff(base, now);
  let next = base, missed = false;
  for (const patch of patches) { const then = apply(next, patch); missed ||= !then; next = then || next; }
  if (!own) return {base: next, now: next, lost: false, missed};
  const joined = apply(next, own);
  return {base: next, now: joined || next, lost: !joined, missed};
}

export class Keeper {
  /** `changed(project, changes)` is called when others have changed the project; `state` is saving, saved or failed. */
  constructor(id, {changed = () => {}, state = () => {}, crew = () => {}, making = () => {}, by = "page"} = {}) { Object.assign(this, {id, changed, tell: state, crew, making, by}); }

  async open() {
    const saved = await json(`/api/projects/${this.id}`), project = readProject(saved.project);
    if (!project) throw new Error("The project cannot be read");
    // What the service holds may have parts this page cannot show; they are not touched.
    this.revision = saved.revision; this.base = this.now = project;
    this.timer = setInterval(() => { if (!document.hidden) this.look(); }, LOOK);
    return project;
  }

  save(project, note) {
    this.now = project; this.note = note || this.note;
    this.tell("saving");
    clearTimeout(this.soon);
    this.soon = setTimeout(() => this.flush(), WAIT);
  }

  /** Try again in a while to send what is not sent yet. */
  later() { clearTimeout(this.soon); if (!this.closed) this.soon = setTimeout(() => this.flush(), AGAIN); return false; }

  /** Send what is not sent yet, and say whether everything is kept. One request at a time, so that revisions follow each other. */
  flush() {
    clearTimeout(this.soon);
    return this.busy = (this.busy || Promise.resolve()).then(async () => {
      for (let tries = 0; tries < 4; tries++) {
        const sent = this.now, patch = diff(this.base, sent);
        if (!patch) { this.tell("saved"); return true; }
        const reply = await json(`/api/projects/${this.id}`, {base: this.revision, by: this.by, ...this.note && {note: this.note}, ...patch});
        if (reply.conflict) { await this.pull(); continue; }
        this.note = null;
        if (reply.merged) { await this.pull(); continue; }
        this.base = sent; this.revision = reply.revision;
        if (this.now === sent) this.tell("saved");
      }
      return this.later();
    }).catch((error) => { this.tell("failed", error); return this.later(); });
  }

  /** The page goes away: what is not sent yet goes along, as far as a browser still takes it. */
  leave() {
    const patch = !this.closed && diff(this.base, this.now), body = patch && JSON.stringify({base: this.revision, by: this.by, ...this.note && {note: this.note}, ...patch});
    if (body) fetch(`/api/projects/${this.id}`, {method: "POST", body, headers: {"Content-Type": "application/json"}, keepalive: body.length < 60000}).catch(() => {});
  }

  look() { if (!this.busyLooking && !this.closed) { this.busyLooking = true; return this.busy = (this.busy || Promise.resolve()).then(() => this.pull()).catch(() => {}).finally(() => { this.busyLooking = false; }); } return this.busy; }

  /** Take in the changes made since the revision this page knows. */
  async pull() {
    const {revision, changes, agents, making} = await json(`/api/projects/${this.id}/changes?since=${this.revision}`);
    if (this.closed) return;
    if (agents) this.crew(agents);
    if (revision === this.revision) { if (making) this.making(making); return; }
    const others = changes.filter(({by}) => by !== this.by);
    let {base, now, lost, missed} = rebase(this.base, this.now, changes.map(({patch}) => patch)), reached = revision;
    if (missed) {
      // Something here does not fit what the service holds: begin again from that.
      const saved = await json(`/api/projects/${this.id}`), whole = readProject(saved.project), own = diff(this.base, this.now);
      if (this.closed || !whole) return;
      reached = saved.revision; base = whole; now = own && apply(whole, own) || whole; lost = Boolean(own) && now === whole;
    }
    this.revision = reached; this.base = base;
    const differs = diff(this.now, now);
    this.now = now;
    if (differs) this.changed(now, others, lost);
    if (making) this.making(making);
  }

  async close() { clearInterval(this.timer); await this.flush(); this.closed = true; clearTimeout(this.soon); }
}
