// The projects of the editor: go on with one, begin another, or put a song into one of them.
import {language, serverText, t} from "/i18n.js";
import {THEMES} from "/visuals-themes.js";
import {clock} from "/project-lanes.js";
import {menuAt} from "/project-menu.js";
import {copyProject, deleteProject, listProjects, nameProject} from "/project-save.js";

const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter(Boolean)); return node; };
const MORE = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>';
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
  let closeMenu = null;
  const go = (id) => { dialog.close(); open(id, song); };
  const fail = (error) => { said.textContent = serverText(error.message); };
  const card = (project) => {
    const name = project.name || t("project.untitled"), node = el("div", {className: "project-card"});
    const more = el("button", {type: "button", className: "quiet", title: t("menu.more"), ariaLabel: `${t("menu.more")}: ${name}`, innerHTML: MORE}), title = el("b", {textContent: name, dir: "auto"});
    more.setAttribute("aria-haspopup", "menu");
    // What lies in a project cannot be brought back, so deleting it is asked once more.
    const sure = () => {
      const bin = el("button", {type: "button", className: "quiet", textContent: t("project.list.sure"), onblur: () => bin.replaceWith(more), onclick: async () => {
        bin.onblur = null;
        try { await deleteProject(project.id); node.remove(); if (!list.children.length) said.textContent = t("project.list.none"); } catch (error) { fail(error); }
      }});
      bin.dataset.sure = "true"; more.replaceWith(bin); bin.focus();
    };
    const rename = () => {
      const field = el("input", {type: "text", maxLength: 80, value: project.name || "", placeholder: t("project.untitled"), ariaLabel: t("project.name"), dir: "auto"});
      const done = async (keep) => {
        field.onblur = null;
        const next = field.value.trim();
        if (!keep || next === (project.name || "")) { field.remove(); opener.focus(); return; }
        try { const {revision} = await nameProject(project.id, next, project.revision); node.replaceWith(card({...project, name: next, revision})); } catch (error) { field.remove(); fail(error); }
      };
      field.onblur = () => done(true);
      field.onkeydown = (event) => { event.stopPropagation(); if (event.key === "Enter" && !event.isComposing) done(true); if (event.key === "Escape") { event.preventDefault(); done(false); } };
      node.append(field); field.select();
    };
    const copy = async () => {
      try { await copyProject(project.id, t("project.list.copied", {name})); await fill(); } catch (error) { fail(error); }
    };
    more.onclick = () => { const {left, bottom} = more.getBoundingClientRect(); closeMenu?.(); closeMenu = menuAt(dialog, {x: left, y: bottom + 4, from: more}, [[t("project.list.rename"), null, rename], [t("project.list.copy"), null, copy], null, [t("prompts.delete"), null, sure]]); };
    const opener = el("button", {type: "button", className: "project-card-open", title: name, onclick: () => go(project.id)}, face(project), title, el("small", {textContent: `${clock(project.length, 0)} · ${ago(Date.now() / 1000 - project.updated, language)}`}));
    node.append(opener, more);
    return node;
  };
  dialog.append(el("header", {}, el("h2", {textContent: t("project.list")}), el("button", {type: "button", className: "quiet", textContent: t("project.close"), onclick: () => dialog.close()})),
    el("button", {type: "button", className: "primary", textContent: song ? t("project.list.new.song", {name: title}) : t("project.list.new"), onclick: () => go(null)}), said, list);
  dialog.onclick = (event) => { if (event.target === dialog) dialog.close(); };
  dialog.onclose = () => { closeMenu?.(); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  const fill = async () => {
    const projects = await listProjects();
    list.replaceChildren(...projects.map(card));
    said.textContent = !projects.length ? t("project.list.none") : song ? t("project.list.into") : "";
  };
  try { await fill(); } catch (error) { fail(error); }
}
