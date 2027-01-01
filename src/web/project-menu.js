// A menu at a place of the page, for the editor and the list of its projects.
const el = (tag, set = {}, ...children) => { const node = Object.assign(document.createElement(tag), set); node.append(...children.filter(Boolean)); return node; };

/**
 * A list of things to do at a place of the page: [text, icon, act, disabled, keys], or null for a line.
 * With a list in the place of `act` it is a menu of its own, beside this one. Returns what closes it.
 */
export function menuAt(root, {x, y, from}, items, icon) {
  const back = from || document.activeElement, open = [];
  const close = () => { for (const node of open.splice(0)) node.remove(); removeEventListener("pointerdown", away, true); removeEventListener("blur", close); };
  const away = (event) => { if (!open.some((node) => node.contains(event.target))) { close(); if (from?.contains(event.target)) event.stopPropagation(); } };
  const shut = (depth) => { for (const node of open.splice(depth)) { node.from?.setAttribute("aria-expanded", "false"); node.remove(); } };
  const show = (list, place, depth, owner) => {
    shut(depth);
    const node = el("div", {className: "project-menu", role: "menu"}), signed = list.some((item) => item?.[1]); node.from = owner;
    for (const item of list) {
      if (!item) { if (node.lastChild && node.lastChild.tagName !== "HR") node.append(el("hr")); continue; }
      const [text, sign, act, disabled, keys] = item, more = Array.isArray(act);
      const button = el("button", {type: "button", role: "menuitem", disabled: Boolean(disabled), innerHTML: sign ? icon(sign) : signed ? "<i></i>" : ""}, el("span", {textContent: text}), keys ? el("kbd", {textContent: keys}) : null);
      const branch = () => { if (open[depth + 1]?.from === button) return open[depth + 1]; const {left, right, top} = button.getBoundingClientRect(); button.setAttribute("aria-expanded", "true"); return show(act, {x: right + 3, y: top - 6, other: left - 3}, depth + 1, button); };
      if (more) { button.insertAdjacentHTML("beforeend", icon("more")); button.setAttribute("aria-haspopup", "menu"); button.branch = () => branch().querySelector("button:enabled")?.focus(); }
      button.onclick = () => { if (more) button.branch(); else { close(); act(); } };
      button.onpointerenter = (event) => { if (event.pointerType === "touch") return; if (more && !disabled) branch(); else shut(depth + 1); };
      node.append(button);
    }
    if (node.lastChild?.tagName === "HR") node.lastChild.remove();
    node.onkeydown = (event) => {
      const all = [...node.querySelectorAll("button:enabled")], at = all.indexOf(document.activeElement), step = {ArrowDown: 1, ArrowUp: -1}[event.key];
      event.stopPropagation();
      if (event.key === "Escape" && depth || event.key === "ArrowLeft" && depth) { event.preventDefault(); shut(depth); owner.focus(); } else if (event.key === "Escape" || event.key === "Tab") { event.preventDefault(); close(); back?.focus?.(); }
      if (event.key === "ArrowRight" && all[at]?.branch) { event.preventDefault(); all[at].branch(); }
      if (step) { event.preventDefault(); all.at((at + step + all.length) % all.length).focus(); }
    };
    root.append(node); open.push(node);
    const {offsetWidth: wide, offsetHeight: high} = node, {x: left, y: top, other} = place;
    node.style.left = `${Math.max(8, left + wide > innerWidth - 8 ? other === undefined ? innerWidth - wide - 8 : other - wide : left)}px`; node.style.top = `${Math.max(8, Math.min(innerHeight - high - 8, other === undefined && top + high > innerHeight - 8 ? top - high : top))}px`;
    return node;
  };
  show(items, {x, y}, 0);
  addEventListener("pointerdown", away, true); addEventListener("blur", close);
  open[0].querySelector("button:enabled")?.focus({preventScroll: true});
  return close;
}
