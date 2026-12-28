// The page of a clip's speed: one speed for all of it, or a curve that a person bends by its points.
import {t} from "/i18n.js";
import {CURVED, PACES, RATE, SPEEDS, clipOf, playedAt, pointsOf, sourceAt, speedAt} from "/project-edit.js";
import {PITCHED} from "/project-sound.js";

const el = (tag, set = {}, ...children) => { const node = Object.assign(document.createElement(tag), set); node.append(...children.filter((child) => child !== null && child !== undefined)); return node; };
const W = 264, H = 132, IN = 12, LEFT = 32;
const yOf = (speed) => H / 2 - Math.log10(speed) * (H / 2 - IN), speedOf = (y) => Math.max(CURVED[0], Math.min(CURVED[1], 10 ** ((H / 2 - y) / (H / 2 - IN))));
const xOf = (x) => LEFT + x * (W - LEFT - IN), partOf = (x) => Math.max(0, Math.min(1, (x - LEFT) / (W - LEFT - IN)));
const lineOf = (points, steps, width, height, y) => Array.from({length: steps + 1}, (_, i) => `${i ? "L" : "M"}${(width(i / steps)).toFixed(1)} ${y(speedAt(points, i / steps)).toFixed(1)}`).join("");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** What the page shows for a clip that has a speed. */
export function paceFacts(panel, clip) {
  const {editor} = panel, now = () => clipOf(editor.project, clip.id), at = panel.pace ?? (clip.curve ? "curve" : "even");
  const turn = (page) => { panel.pace = page; panel.facts(); };
  const pages = el("div", {className: "segment small project-paces", role: "tablist"}, ...["even", "curve"].map((page) => el("button", {type: "button", role: "tab", ariaSelected: page === at, ariaPressed: page === at, textContent: t(`project.speed.${page}`), onclick: () => turn(page)})));
  const pitch = () => {
    const fixed = !clip.curve && (clip.speed || 1) > PITCHED, row = panel.check(t("project.speed.pitch"), fixed || Boolean(clip.pitch), (on) => editor.pitch(on));
    row.querySelector("input").disabled = fixed;
    return row;
  };
  return [pages, ...at === "even" ? even(panel, clip, now) : curved(panel, clip, now), pitch()];
}

function even(panel, clip, now) {
  const {editor} = panel, shown = clip.length * (clip.speed || 1), times = (value) => `${value < 10 ? value.toFixed(value < 1 ? 2 : 1) : Math.round(value)}x`;
  const length = el("input", {type: "number", min: 0.1, step: 0.1, value: (clip.length / RATE).toFixed(1), ariaLabel: t("project.length")});
  length.onchange = () => { const seconds = Number(length.value); if (seconds > 0) { const one = now(); editor.speed(one.length * (one.speed || 1) / (seconds * RATE)); } else panel.facts(); };
  const slide = panel.slider(t("project.speed.times"), Math.log10(clip.curve ? 1 : clip.speed || 1), {min: Math.log10(SPEEDS[0]), max: Math.log10(SPEEDS[1]), step: 0.01, reset: 0, shown: (at) => times(10 ** at),
    on: (at) => { editor.speed(Math.abs(at) < 0.015 ? 1 : Number((10 ** at).toPrecision(2))); length.value = (now().length / RATE).toFixed(1); }});
  return [slide, el("div", {className: "project-choice"}, el("span", {textContent: t("project.length")}), el("span", {className: "project-seconds"}, el("small", {textContent: `${(shown / RATE).toFixed(1)} s →`}), length, el("small", {textContent: "s"})))];
}

function curved(panel, clip, now) {
  const {editor} = panel, tiles = el("div", {className: "project-paces-list", role: "group", ariaLabel: t("project.speed.curve")});
  for (const [id, points] of [["none", null], ...Object.entries(PACES)]) {
    const tile = el("button", {type: "button", ariaPressed: id === (clip.curve?.id || "none"), onclick: () => editor.curve(points && {id, points})}, el("span", {textContent: t(id === "none" ? "project.move.none" : `project.pace.${id}`)}));
    tile.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 56 32" aria-hidden="true">${points ? `<path d="${lineOf(points, 40, (x) => 5 + x * 46, 0, (speed) => 16 - Math.log10(speed) * 14)}"/>` : '<circle cx="28" cy="16" r="8"/><path d="m22.5 21.5 11-11"/>'}</svg>`);
    tiles.append(tile);
  }
  return clip.curve ? [tiles, bend(panel, clip, now)] : [tiles];
}

/** The curve itself, and what is done with its points. */
function bend(panel, clip, now) {
  const {editor} = panel, NS = "http://www.w3.org/2000/svg", make = (name, set) => { const node = document.createElementNS(NS, name); for (const [key, value] of Object.entries(set)) node.setAttribute(key, value); return node; };
  const svg = make("svg", {viewBox: `0 0 ${W} ${H}`, class: "project-curve"}), line = make("path", {class: "line"}), head = make("path", {class: "head"}), said = el("output", {}), lasts = el("span", {className: "figures"});
  for (const speed of CURVED.concat(1)) { svg.append(make("path", {class: "rule", d: `M${LEFT - 6} ${yOf(speed)}H${W}`})); const text = make("text", {x: 5, y: yOf(speed) + 3}); text.textContent = `${speed}x`; svg.append(text); }
  svg.append(line, head);
  let dots = [];
  const draw = () => {
    const one = now(), points = pointsOf(one.curve.points);
    line.setAttribute("d", lineOf(points, 160, xOf, 0, yOf));
    dots.forEach((dot) => dot.remove());
    dots = points.map(([x, speed], i) => {
      const dot = make("circle", {cx: xOf(x), cy: yOf(speed), r: 5, tabindex: 0, role: "slider", "aria-label": `${t("project.speed")} ${i + 1}`, "aria-valuenow": speed.toFixed(2), "aria-valuemin": CURVED[0], "aria-valuemax": CURVED[1]});
      dot.onpointerdown = (event) => hold(event, i);
      dot.onkeydown = (event) => { const by = {ArrowUp: 1, ArrowDown: -1}[event.key]; if (!by) return; event.preventDefault(); event.stopPropagation(); put(points.with(i, [x, speedOf(yOf(speed) - by * 3)])); svg.querySelectorAll("circle")[i]?.focus(); };
      return dot;
    });
    svg.append(...dots);
    lasts.textContent = `${(one.length * one.speed / RATE).toFixed(1)} s → ${(one.length / RATE).toFixed(1)} s`;
    moved();
  };
  const place = () => { const one = now(); return one?.curve ? sourceAt(one, editor.playback.time - one.start) / (one.length * one.speed) : -1; };
  const near = () => pointsOf(now().curve.points).findIndex(([x]) => Math.abs(x - place()) < 0.02);
  const mark = el("button", {type: "button", className: "quiet"});
  function moved() {
    const x = place(), inside = x >= 0 && x <= 1, there = inside ? near() : -1, last = (now()?.curve ? pointsOf(now().curve.points).length : 0) - 1;
    head.setAttribute("d", inside ? `M${xOf(x)} 0V${H}` : "");
    mark.textContent = t(there >= 0 ? "project.speed.drop" : "project.speed.add");
    mark.disabled = !inside || there === 0 || (there >= 0 && there === last);
  }
  // The points are changed while the hand is on them; the page around them waits.
  const put = (points) => { panel.sliding = true; editor.curve({...now().curve, points}, true); panel.sliding = false; draw(); };
  const hold = (event, i) => {
    event.preventDefault(); svg.setPointerCapture(event.pointerId);
    const {left, width, top, height} = svg.getBoundingClientRect(), points = pointsOf(now().curve.points);
    editor.pause?.();
    svg.onpointermove = (move) => {
      const inner = i > 0 && i < points.length - 1, x = partOf((move.clientX - left) / width * W), speed = speedOf((move.clientY - top) / height * H), snapped = Math.abs(yOf(speed) - yOf(1)) < 3 ? 1 : Number(speed.toFixed(2));
      put(points.with(i, [inner ? Math.max(points[i - 1][0] + 0.02, Math.min(points[i + 1][0] - 0.02, x)) : points[i][0], snapped]));
      said.textContent = `${snapped.toFixed(1)}x`;
      const one = now(); editor.seek(one.start + playedAt(one, one.curve.points[i][0] * one.length * one.speed));
    };
    svg.onpointerup = svg.onpointercancel = () => { svg.onpointermove = svg.onpointerup = svg.onpointercancel = null; said.textContent = ""; panel.facts(); };
  };
  mark.onclick = () => {
    const x = place(), there = near(), points = pointsOf(now().curve.points);
    put(there >= 0 ? points.toSpliced(there, 1) : [...points, [x, speedAt(points, x)]].sort((a, b) => a[0] - b[0]));
  };
  const usual = PACES[clip.curve.id] || PACES.custom, again = Object.assign(panel.act(t("project.reset"), () => editor.curve({id: clip.curve.id, points: usual})), {disabled: same(usual, clip.curve.points)});
  panel.keyed.push(moved);
  draw();
  return el("div", {className: "project-bend"}, el("div", {className: "project-choice"}, el("span", {textContent: t("project.length")}), said, lasts), svg, el("div", {className: "project-row"}, mark, again));
}
