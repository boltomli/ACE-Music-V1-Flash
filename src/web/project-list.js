// The projects of the editor: go on with one, begin another, or put a song into one of them.
import {language, serverText, t} from "/i18n.js";
import {THEMES} from "/visuals-themes.js";
import {clock} from "/project-lanes.js";
import {deleteProject, listProjects} from "/project-save.js";

const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
const UNITS = [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]];

/** How long ago something was, in words. */
export function ago(seconds, tongue) {
  const [unit, size] = UNITS.find(([, length]) => seconds >= length) || ["minute", 60];
  return new Intl.RelativeTimeFormat(tongue, {numeric: "auto"}).format(-Math.floor(seconds / size), unit);
}

/** The picture a project is known by. */
function face({face: source}) {
  if (source?.kind === "image") return el("img", {src: source.url, alt: "", loading: "lazy"});
  if (source?.kind === "video") return el("video", {src: `${source.url}#t=0.1`, muted: true, preload: "metadata", tabIndex: -1});
  if (source?.kind === "song" || source?.kind === "stem") return el("img", {src: `/api/sessions/${source.id}/cover`, alt: "", loading: "lazy", onerror: (event) => event.target.replaceWith(el("i"))});
  const at = source?.kind === "theme" ? THEMES.findIndex(({id}) => id === source.id) : -1;
  return el("i", at < 0 ? {} : {style: `background:url("/visuals-themes.jpg") ${at % 8 / 7 * 100}% ${Math.floor(at / 8) / 5 * 100}% / 800% 600%`});
}

/** `open(id)` opens a project; without an id it begins one, with `song` on it if there is one. */
export async function showProjects({open, song = null}) {
  const title = song?.title || song?.song?.title || t("project.untitled"), dialog = el("dialog", {className: "project-window project-projects", ariaLabel: t("project.list")}), list = el("div", {className: "project-cards"}), said = el("p", {className: "hint", role: "status"});
  const go = (id) => { dialog.close(); open(id, song); };
  const fail = (error) => { said.textContent = serverText(error.message); };
  const card = (project) => {
    const name = project.name || t("project.untitled"), node = el("div", {className: "project-card"});
    const bin = el("button", {type: "button", className: "quiet", textContent: t("prompts.delete")});
    // A second click deletes: what lies in a project cannot be brought back.
    bin.onclick = async () => {
      if (!bin.dataset.sure) { bin.dataset.sure = "true"; bin.textContent = t("project.list.sure"); bin.onblur = () => { delete bin.dataset.sure; bin.textContent = t("prompts.delete"); }; return; }
      try { await deleteProject(project.id); node.remove(); if (!list.children.length) said.textContent = t("project.list.none"); } catch (error) { fail(error); }
    };
    node.append(el("button", {type: "button", className: "project-card-open", title: name, onclick: () => go(project.id)}, face(project), el("b", {textContent: name, dir: "auto"}), el("small", {textContent: `${clock(project.length, 0)} · ${ago(Date.now() / 1000 - project.updated, language)}`})), bin);
    return node;
  };
  dialog.append(el("header", {}, el("h2", {textContent: t("project.list")}), el("button", {type: "button", className: "quiet", textContent: t("project.close"), onclick: () => dialog.close()})),
    el("button", {type: "button", className: "primary", textContent: song ? t("project.list.new.song", {name: title}) : t("project.list.new"), onclick: () => go(null)}), said, list);
  dialog.onclick = (event) => { if (event.target === dialog) dialog.close(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  try {
    const projects = await listProjects();
    list.append(...projects.map(card));
    said.textContent = !projects.length ? t("project.list.none") : song ? t("project.list.into") : "";
  } catch (error) { fail(error); }
}
