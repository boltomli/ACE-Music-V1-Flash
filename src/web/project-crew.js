// The others at work on a project: agents, each with a colour, a name and what it does. When one
// changes a clip its pointer goes there, so a person sees who did what, and where. The pointers
// show changes that were made; nothing here changes anything.
import {t} from "/i18n.js";
import {clipOf} from "/project-edit.js";

const COLORS = ["#ff8f3f", "#4fc3ff", "#b48bff", "#5fd68a", "#ff7eb6", "#f2c94c", "#5ee0d3", "#ff6b6b"];
const STEP = 260, SHOWN = 8, REST = 6000;
const el = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const POINTER = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 1.5 13.5 8 8.2 9.3 5.6 14.2z"/></svg>';

/** The program's own assistant has a name in the language of the page; the others call themselves what they like. */
export const named = (name) => name === "Assistant" ? t("helper.title") : name;

/** The same name always has the same colour, and two at work never share one while there are enough. */
export function colorsOf(names, known = new Map()) {
  for (const name of names) {
    if (known.has(name)) continue;
    let at = [...name].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) >>> 0, 7) % COLORS.length;
    const taken = new Set(known.values());
    for (let tries = 0; tries < COLORS.length && taken.has(COLORS[at]); tries++) at = (at + 1) % COLORS.length;
    known.set(name, COLORS[at]);
  }
  return known;
}

export class Crew {
  constructor(editor) { this.editor = editor; this.colors = new Map(); this.hands = new Map(); this.layer = el("div", {className: "project-hands", ariaHidden: "true"}); editor.root.append(this.layer); this.show([]); }

  /** Who is here, in the bar at the top. */
  show(agents) {
    colorsOf(agents.map(({name}) => name), this.colors);
    const key = JSON.stringify(agents.map(({name, doing, idle}) => [name, doing, idle > 60]));
    if (key === this.shown) return;
    this.shown = key;
    this.editor.team.replaceChildren(...agents.map(({name, doing, idle}) => {
      const node = el("span", {className: "project-agent", title: doing ? `${named(name)} · ${doing}` : named(name)}, el("i"), el("b", {textContent: named(name)}), doing ? el("small", {textContent: doing}) : "");
      node.style.setProperty("--who", this.colors.get(name)); node.toggleAttribute("data-idle", idle > 60);
      return node;
    }));
    this.editor.team.ariaLabel = t("project.team");
  }

  hand(name) {
    let hand = this.hands.get(name);
    if (!hand) {
      colorsOf([name], this.colors);
      const node = el("div", {className: "project-hand", innerHTML: POINTER}, el("span", {textContent: named(name)}));
      node.style.setProperty("--who", this.colors.get(name));
      this.layer.append(node);
      const box = this.editor.team.getBoundingClientRect();
      this.hands.set(name, hand = {node, x: box.left + box.width / 2, y: box.top + 10, queue: Promise.resolve()});
    }
    return hand;
  }

  /** Go over what each has changed, one clip after the other; several work at the same time. */
  act(changes, before) {
    if (document.hidden) return;
    for (const {by, patch} of changes) {
      const ids = Object.keys(patch.clips || {}), hand = this.hand(by);
      const spots = ids.map((id) => ({id, gone: patch.clips[id] === null, clip: patch.clips[id] || clipOf(before, id)})).filter(({clip}) => clip).sort((a, b) => a.clip.start - b.clip.start).slice(0, SHOWN);
      for (const [index, spot] of spots.entries()) if (!spot.gone && !clipOf(before, spot.id)) this.editor.lanes.nodes.get(spot.id)?.animate?.([{opacity: 0, transform: "scaleX(.2)"}, {opacity: 1, transform: "none"}], {duration: 240, delay: (index + 1) * STEP, fill: "backwards", easing: "ease-out"});
      hand.queue = hand.queue.then(async () => { for (const spot of spots) await this.go(hand, spot, this.colors.get(by)); });
      clearTimeout(hand.rest);
      hand.rest = setTimeout(() => { hand.node.remove(); this.hands.delete(by); }, REST + spots.length * STEP);
    }
  }

  async go(hand, {id, clip}, color) {
    const {lanes, time: deck} = this.editor;
    if (!lanes || this.closed) return;
    const node = lanes.nodes.get(id), area = deck.getBoundingClientRect(), box = node?.getBoundingClientRect() || deck.querySelector(`[data-track="${CSS.escape(clip.track)}"]`)?.getBoundingClientRect() || area;
    // A clip out of sight is pointed at from the edge.
    const x = Math.max(area.left + 90, Math.min(area.right - 90, box.left + Math.min(box.width / 2, 60))), y = Math.max(area.top + 20, Math.min(area.bottom - 20, box.top + box.height / 2));
    await hand.node.animate([{transform: `translate(${hand.x}px,${hand.y}px)`}, {transform: `translate(${x}px,${y}px)`}], {duration: STEP, easing: "cubic-bezier(.3,.7,.3,1)", fill: "forwards"}).finished.catch(() => {});
    [hand.x, hand.y] = [x, y];
    node?.animate?.([{outline: `2px solid ${color}`, outlineOffset: "0px"}, {outline: "2px solid transparent", outlineOffset: "0px"}], 1600);
  }

  close() { this.closed = true; for (const {rest} of this.hands.values()) clearTimeout(rest); this.layer.remove(); this.editor.team.replaceChildren(); }
}
