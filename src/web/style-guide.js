// The style guide for video clips: pictures of looks, light, camera and movement. Choosing one
// writes its sentence into the description, where it can be read, changed and taken out again.
// One answer to each question: another one takes its place. Nothing else is added to the prompt.
import {language, t} from "/i18n.js";

const $ = (id) => document.getElementById(id);
const COLUMNS = 6;          // examples in a row of style-guide.jpg

/** Tabs, their questions, and the answers: a name for the picture and what is written, in English
 *  and in Chinese. The order is that of the examples in style-guide.jpg. */
export const GUIDE = [
  ["styles", [
    ["made", [
      ["clay", "Stop-motion clay animation, everything is thumbprinted modelling clay.", "黏土定格动画，所有东西都由留着指纹的黏土捏成。"],
      ["paper", "Cut-paper stop motion, layered coloured paper with torn edges and soft shadows.", "剪纸定格动画，层层彩纸，边缘是手撕的，带柔和的投影。"],
      ["anime", "Hand-painted 2D animation with a luminous sky and clean line work.", "手绘二维动画，天空明亮，线条干净。"],
      ["oil", "A moving oil painting, thick visible brushstrokes and deep layered colour.", "会动的油画，笔触厚重，色彩层层叠加。"],
      ["watercolor", "Loose watercolour, wet washes bleeding into each other on paper.", "写意水彩，湿润的颜色在纸上互相晕开。"],
      ["ink", "Chinese ink wash on rice paper, a few confident strokes and much empty space.", "宣纸上的水墨画，寥寥几笔，大片留白。"],
      ["glass", "Glossy 3D render, everything is iridescent glass and chrome.", "光泽感强的三维渲染，万物都是虹彩玻璃和金属。"],
    ]],
    ["look", [
      ["photo", "Cinematic live-action footage, natural light and true-to-life colour.", "电影质感的实拍画面，自然光，色彩真实。"],
      ["film", "Shot on 16mm film, soft grain, faded warm tones and gentle halation.", "16 毫米胶片拍摄，细腻颗粒，褪色的暖调，高光微微晕开。"],
      ["noir", "1940s film noir, black and white, hard light and long shadows.", "四十年代黑色电影，黑白画面，硬光，长长的影子。"],
      ["neon", "Neo-noir night, pink and teal neon reflected on wet ground.", "新黑色电影的夜晚，粉色和青色霓虹映在湿漉漉的地面上。"],
      ["vapor", "Vaporwave, marble, palm trees and a pink and turquoise sunset.", "蒸汽波，大理石、棕榈树和粉青色的落日。"],
    ]],
    ["color", [
      ["teal", "Colour graded with teal shadows and orange highlights.", "青橙调色，阴影偏青，高光偏橙。"],
      ["mono", "Black and white with rich greys and strong contrast.", "黑白画面，灰阶丰富，对比强烈。"],
      ["sepia", "Sepia tones of an old photograph with faded edges.", "老照片的棕褐色调，边缘微微褪色。"],
      ["riso", "Two overlapping inks, coral and teal, with coarse halftone dots.", "珊瑚色和青色两种油墨叠印，粗网点。"],
      ["pastel", "A soft pastel palette of pink, mint and cream.", "柔和的马卡龙配色，粉、薄荷绿和奶油白。"],
    ]],
  ]],
  ["atmosphere", [
    ["light", [
      ["golden", "Golden hour, a low warm sun behind the subject and long shadows.", "黄昏的金色光线，低低的暖阳在主体身后，影子很长。"],
      ["blue", "Blue hour just after sunset, deep blue sky and one small warm light.", "日落后的蓝调时刻，深蓝的天空下亮着一点暖光。"],
      ["moon", "Cold silver moonlight and long blue shadows.", "清冷的银色月光，长长的蓝色影子。"],
      ["spot", "One single spotlight, everything around it in darkness.", "只有一束聚光灯，四周一片漆黑。"],
      ["beams", "Visible beams of light with dust floating in them.", "看得见的光束，灰尘在光里漂浮。"],
      ["dapple", "Dappled sunlight moves through leaves.", "阳光穿过树叶，光斑轻轻晃动。"],
      ["silhouette", "The subject is a black silhouette against a bright sky.", "主体是明亮天空前的黑色剪影。"],
    ]],
    ["air", [
      ["snow", "Thick snow falls in big soft flakes.", "大片柔软的雪花纷纷落下。"],
      ["rain", "Heavy rain, drops splash on the ground.", "大雨倾盆，雨点在地上溅开。"],
      ["fog", "Dense fog drifts, only shapes are visible.", "浓雾弥漫，只看得见轮廓。"],
      ["smoke", "Coloured smoke swirls slowly around the subject.", "彩色的烟雾缓缓绕着主体流动。"],
      ["petals", "Pink petals drift through the air.", "粉色花瓣在空中飘过。"],
      ["embers", "Glowing orange embers rise into the dark.", "橙色的火星升入黑暗。"],
    ]],
  ]],
  ["camera", [
    ["distance", [
      ["close", "Extreme close-up, one detail fills the frame.", "极近的特写，一个细节占满画面。"],
      ["long", "Extreme long shot, the subject is tiny in a vast landscape.", "大远景，主体在辽阔的景色里显得很小。"],
    ]],
    ["angle", [
      ["high", "High angle, the camera looks down on the scene.", "俯拍，镜头从高处看下来。"],
      ["low", "Low angle, the camera looks up from the ground.", "仰拍，镜头贴着地面往上看。"],
      ["top", "Bird's-eye view, straight down from above.", "正上方垂直俯视。"],
      ["tilt", "Dutch angle, the horizon is tilted.", "倾斜构图，地平线是歪的。"],
      ["pov", "First-person point of view.", "第一人称视角。"],
    ]],
    ["lens", [
      ["ultrawide", "Ultra-wide 14mm lens, stretched perspective, everything in focus.", "14 毫米超广角，透视拉伸，前后都清晰。"],
      ["shallow", "Telephoto lens, a sharp subject before a creamy blurred background.", "长焦镜头，主体清晰，背景虚化得很柔和。"],
      ["fisheye", "Fisheye lens, the edges of the picture bend.", "鱼眼镜头，画面边缘弯曲。"],
    ]],
  ]],
  ["motion", [
    ["move", [
      ["in", "The camera pushes in slowly.", "镜头缓缓推近。"],
      ["out", "The camera pulls back slowly and shows more of the place.", "镜头缓缓拉远，露出更多环境。"],
      ["orbit", "The camera circles the subject.", "镜头围绕主体旋转。"],
      ["rise", "The camera rises over the scene like a crane.", "镜头像摇臂一样升起，越过整个场景。"],
      ["side", "The camera tracks sideways past the scene.", "镜头横向平移，从场景旁经过。"],
      ["drone", "A fast FPV drone flight low through the scene.", "穿越机贴地高速飞过场景。"],
    ]],
    ["time", [
      ["slow", "Extreme slow motion.", "极慢的慢动作。"],
      ["lapse", "Time-lapse, hours pass in seconds.", "延时摄影，几个小时在几秒里过去。"],
    ]],
  ]],
];

const ANSWERS = GUIDE.flatMap(([tab, groups]) => groups.flatMap(([group, items]) => items.map(([id, en, zh]) => ({id, tab, group, en, zh}))));

/** Whether a description holds this answer, in either language. */
export const holds = (text, {en, zh}) => text.includes(en) || text.includes(zh);

/** The description with this answer, instead of another to the same question, or without it. */
export function choose(text, id, chinese) {
  const answer = ANSWERS.find((one) => one.id === id), had = holds(text, answer);
  for (const {group, en, zh} of ANSWERS) if (group === answer.group) for (const words of [en, zh]) text = text.replaceAll(words, " ");
  text = text.replace(/ {2,}/g, " ").trim();
  if (had) return text;
  // What stands before it ends as a sentence.
  if (text && !/[.!?。！？…]$/.test(text)) text += /[\u3400-\u9fff]$/.test(text) ? "。" : ".";
  return [text, chinese ? answer.zh : answer.en].filter(Boolean).join(" ");
}

/** Whether a description says how things look and not what there is to see. */
export function looksOnly(text) {
  for (const {en, zh} of ANSWERS) text = text.replaceAll(en, " ").replaceAll(zh, " ");
  return !text.trim();
}

export class StyleGuide {
  constructor() {
    const make = (tag, set = {}, ...inside) => { const node = Object.assign(document.createElement(tag), set); node.append(...inside); return node; };
    const named = (tag, key) => { const node = make(tag, {textContent: t(key)}); node.dataset.i18n = key; return node; };
    this.tabs = make("div", {className: "guide-tabs"});
    this.tabs.setAttribute("role", "group");
    this.pages = make("div", {className: "guide-pages"});
    const close = make("button", {type: "button", className: "quiet glyph", textContent: "×", onclick: () => this.close()});
    close.dataset.i18nAttr = "aria-label:cover.setup.close";
    close.setAttribute("aria-label", t("cover.setup.close"));
    this.panel = make("aside", {id: "style-guide", hidden: true}, make("header", {}, named("h2", "guide"), close), this.tabs, this.pages);
    this.panel.setAttribute("aria-labelledby", "style-guide-title");
    this.panel.querySelector("h2").id = "style-guide-title";
    let place = 0;
    const rows = Math.ceil(ANSWERS.length / COLUMNS);
    for (const [tab, groups] of GUIDE) {
      const button = named("button", `guide.${tab}`), page = make("div", {});
      Object.assign(button, {type: "button", onclick: () => this.turn(tab)});
      button.dataset.tab = page.dataset.tab = tab;
      for (const [group, items] of groups) {
        const cards = make("div", {className: "guide-cards"});
        cards.setAttribute("role", "group");
        cards.setAttribute("aria-label", t(`guide.${group}`));
        cards.dataset.i18nAttr = `aria-label:guide.${group}`;
        for (const [id] of items) {
          const picture = make("i"), card = make("button", {type: "button", onclick: () => this.pick(id)}, make("span", {className: "guide-frame"}, picture), named("span", `guide.${id}`));
          picture.style.backgroundPosition = `${(place % COLUMNS) / (COLUMNS - 1) * 100}% ${Math.floor(place / COLUMNS) / (rows - 1) * 100}%`;
          picture.dataset.motion = tab === "motion" ? id : "";
          card.dataset.id = id;
          cards.append(card);
          place += 1;
        }
        page.append(named("h3", `guide.${group}`), cards);
      }
      this.tabs.append(button);
      this.pages.append(page);
    }
    this.panel.onkeydown = (event) => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); this.close(); } };
    addEventListener("resize", () => this.place());
    addEventListener("scroll", () => this.place(), {passive: true});
    // It goes with the description it was opened for.
    addEventListener("click", () => setTimeout(() => { if (!this.panel.hidden && !this.field.checkVisibility()) this.close(); }));
    this.turn("styles");
  }

  /** Show it for a description: beside `beside`, or within `inside`. `button` opened it. */
  open({field, button, beside, inside}) {
    if (!this.panel.hidden && this.field === field) { this.close(); return; }
    this.close();
    Object.assign(this, {field, button, beside});
    this.panel.classList.toggle("inside", Boolean(inside));
    this.panel.classList.remove("whole");
    (inside || document.body).append(this.panel);
    this.panel.hidden = false;
    button.setAttribute("aria-expanded", "true");
    this.listen = () => this.mark();
    field.addEventListener("input", this.listen);
    this.place();
    this.mark();
    if (inside) this.panel.scrollIntoView({block: "nearest"});
    this.tabs.querySelector("[aria-pressed=true]").focus({preventScroll: true});
  }

  close() {
    if (this.panel.hidden) return;
    const focused = this.panel.contains(document.activeElement);
    this.panel.hidden = true;
    this.field.removeEventListener("input", this.listen);
    this.button.setAttribute("aria-expanded", "false");
    if (focused) this.button.focus({preventScroll: true});
  }

  /** Beside the column it was opened from; over the whole page where there is no room. */
  place() {
    if (this.panel.hidden) return;
    if (!this.beside) { this.panel.removeAttribute("style"); return; }
    const box = this.beside.getBoundingClientRect(), rtl = document.documentElement.dir === "rtl";
    const room = (rtl ? box.left : innerWidth - box.right) - 16, wide = room >= 340;
    this.panel.classList.toggle("whole", !wide);
    const top = Math.max(8, box.top), floor = Math.min(box.bottom, document.querySelector(".playbar").getBoundingClientRect().top - 8);
    Object.assign(this.panel.style, wide ? {top: `${top}px`, height: `${floor - top}px`} : {top: "", height: ""}, wide ? {width: `${Math.min(460, room)}px`, left: `${rtl ? box.left - 8 - Math.min(460, room) : box.right + 8}px`} : {width: "", left: ""});
  }

  turn(tab) {
    for (const one of [...this.tabs.children]) one.setAttribute("aria-pressed", String(one.dataset.tab === tab));
    for (const page of this.pages.children) page.hidden = page.dataset.tab !== tab;
    this.pages.scrollTop = 0;
  }

  pick(id) {
    const text = choose(this.field.value, id, language === "zh");
    if (text.length > this.field.maxLength && this.field.maxLength > 0) return;
    this.field.value = text;
    this.field.dispatchEvent(new Event("input", {bubbles: true}));
  }

  mark() {
    for (const card of this.panel.querySelectorAll("[data-id]")) card.setAttribute("aria-pressed", String(holds(this.field.value, ANSWERS.find(({id}) => id === card.dataset.id))));
  }
}

let guide;
/** The one guide of the page. */
export const styleGuide = () => guide ||= new StyleGuide();
