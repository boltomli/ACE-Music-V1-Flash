// The window in which a model is chosen for what is made on the timeline: those that are ready,
// those that are recommended, and all the others, with what each is good at and how big it is.
import {t} from "/i18n.js";

const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children.filter((child) => child || child === 0)); return node; };

/** One entry for each model, with its sizes: `[{title, items}]`, in the order they came. It stands where its first size does. */
export function families(list) {
  const found = new Map();
  for (const model of list) {
    const key = model.family && !model.online ? `${model.family} ${model.title}` : model.id;
    if (!found.has(key)) found.set(key, {title: model.title || model.name, group: model.group, items: []});
    found.get(key).items.push(model);
  }
  // A single size is named in full: what is left out would be missed.
  return [...found.values()].map((family) => family.items.length > 1 ? family : {...family, title: family.items[0].name});
}

/** Where the license of a model is read: the program does not retell it. */
export const licenseLink = ({license, page}) => license && page ? el("a", {className: "project-license", href: page, target: "_blank", rel: "noreferrer", title: license, textContent: `${t("project.license")} ↗`}) : "";

/** The families in which every word that is looked for occurs. */
export function matching(list, wanted) {
  const words = wanted.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter(({title, items}) => { const text = [title, ...items.flatMap(({id, name, description, license, tags}) => [id, name, description, license, ...tags || []])].join(" ").toLowerCase(); return words.every((word) => text.includes(word)); });
}

/**
 * Ask for one of `list`: `{id, name, title?, variant?, family?, group, description?, license?, page?, usable, state?}`.
 * `state` is what stands beside it, `more` leads to further models. Answers with an id, or with nothing.
 */
export function chooseModel({root, title, list, current, more, language}) {
  const all = families(list), dialog = el("dialog", {className: "project-window project-models", ariaLabel: title}), rows = el("div", {className: "project-model-list"});
  const search = el("input", {type: "search", placeholder: t("project.models.search"), ariaLabel: t("project.models.search"), hidden: all.length < 9});
  return new Promise((resolve) => {
    const done = (id) => { resolve(id); dialog.close(); };
    const row = ({title: name, items}) => {
      const chosen = items.find(({id}) => id === current), first = chosen || items[0], node = el("div", {className: "project-model"});
      const about = first.description && (globalThis.pictureDescription?.(first.description, language) || first.description);
      node.toggleAttribute("data-on", Boolean(chosen));
      node.append(el("button", {type: "button", className: "project-model-main", onclick: () => done(first.id)},
        el("span", {}, el("b", {textContent: name, dir: "auto"}), about && el("small", {textContent: about, title: about, dir: "auto"})),
        items.length === 1 && el("em", {textContent: chosen ? t("project.models.used") : first.state || ""})), licenseLink(first));
      if (items.length > 1) node.append(el("div", {className: "project-model-sizes"}, ...items.map(({id, variant, state}) => el("button", {type: "button", ariaPressed: id === current, onclick: () => done(id)}, el("b", {textContent: variant}), ` ${state || "✓"}`))));
      return node;
    };
    const draw = () => {
      const found = matching(all, search.value), groups = [...new Set(found.map(({group}) => group))];
      rows.replaceChildren(...groups.flatMap((group) => [group && el("h3", {textContent: group}), ...found.filter((family) => family.group === group).map(row)]).filter(Boolean));
      if (!found.length) rows.append(el("p", {className: "hint", textContent: t("project.models.none")}));
    };
    search.oninput = draw;
    draw();
    dialog.append(el("header", {}, el("h2", {textContent: title}), el("button", {type: "button", className: "quiet", textContent: t("project.close"), onclick: () => dialog.close()})), search, rows,
      ...more ? [el("button", {type: "button", className: "project-add", textContent: t("project.make.more"), onclick: () => { dialog.close(); more(); }})] : []);
    // A click beside the window closes it.
    dialog.onclick = (event) => { if (event.target === dialog) dialog.close(); };
    dialog.onclose = () => { dialog.remove(); resolve(null); };
    root.append(dialog);
    dialog.showModal();
    rows.querySelector("[data-on]")?.scrollIntoView({block: "center"});
  });
}
