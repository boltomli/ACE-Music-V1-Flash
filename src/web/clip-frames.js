// The pictures clips begin with and the one they end with: drawn ones of the song, or files of
// one's own, which go with the request and are kept nowhere. Two buttons, and the pictures to
// choose from below the one that was pressed.
import {t} from "/i18n.js";

const MOST = 8, SIDE = 720;

/** A picture file as the service takes it: a JPEG, `scaled` by what its sides ask for. */
export async function asJpeg(file, scaled) {
  const picture = await createImageBitmap(file), scale = scaled(picture);
  const canvas = Object.assign(document.createElement("canvas"), {width: Math.round(picture.width * scale), height: Math.round(picture.height * scale)});
  const brush = canvas.getContext("2d");
  brush.fillStyle = "#fff";          // what is transparent in it
  brush.fillRect(0, 0, canvas.width, canvas.height);
  brush.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return canvas.toDataURL("image/jpeg", .9);
}
/** As large as a clip. */
const clipSized = (file) => asJpeg(file, ({width, height}) => SIDE / Math.min(width, height));

export class ClipFrames {
  constructor(box, {problem}) {
    Object.assign(this, {box, problem, pictures: [], own: [], first: [], last: "", ends: false, locked: false, opened: ""});
    box.classList.add("clip-frames");
    const make = (tag, set = {}) => Object.assign(document.createElement(tag), set);
    this.slots = {};
    for (const slot of ["first", "last"]) {
      const holder = make("span"), button = make("button", {type: "button", onclick: () => { this.opened = this.opened === slot ? "" : slot; this.show(); }});
      const clear = make("button", {type: "button", className: "quiet", textContent: "×", onclick: () => { this[slot] = slot === "first" ? [] : ""; this.show(); }});
      holder.append(button, clear);
      box.append(holder);
      this.slots[slot] = {holder, button, clear};
    }
    this.strip = make("div");
    this.file = make("input", {type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, onchange: () => this.add()});
    box.append(this.strip, this.file);
    this.show();
  }

  /** The song's pictures; chosen ones that are gone are chosen no more. */
  take(pictures) {
    this.pictures = pictures.filter(({kind}) => kind !== "video").map(({name, url, scene}) => ({id: name, url, scene}));
    const here = (id) => this.all.some((one) => one.id === id);
    this.first = this.first.filter(here);
    if (!here(this.last)) this.last = "";
    this.show();
  }

  set(first = [], last = "") {
    this.own = [...new Set([...first, last])].filter((id) => id.startsWith("data:")).map((id) => ({id, url: id, scene: ""}));
    Object.assign(this, {first: [...first], last, opened: ""});
  }

  get all() { return [...this.own, ...this.pictures]; }

  /** What the request says of them. */
  get body() { return this.first.length ? {from: this.first, ...this.last && this.ends && {last: this.last}} : {}; }

  choose(id) {
    if (this.opened === "last") this.last = this.last === id ? "" : id;
    else this.first = this.first.includes(id) ? this.first.filter((one) => one !== id) : [...this.first, id].slice(-MOST);
    this.show();
  }

  async add() {
    const [file] = this.file.files;
    this.file.value = "";
    if (!file) return;
    try {
      const id = await clipSized(file);
      if (!this.own.some((one) => one.id === id)) this.own.unshift({id, url: id, scene: file.name});
      if (this.opened === "last" ? this.last !== id : !this.first.includes(id)) this.choose(id);
    } catch { this.problem(t("clips.frame.unreadable")); }
  }

  show() {
    if (!this.first.length && this.opened === "last" || this.locked) this.opened = "";
    for (const [slot, {holder, button, clear}] of Object.entries(this.slots)) {
      const chosen = slot === "first" ? this.first : this.last ? [this.last] : [], label = t(`clips.frame.${slot}`);
      const pictures = chosen.slice(0, 3).map((id) => Object.assign(document.createElement("img"), {src: this.all.find((one) => one.id === id)?.url || "", alt: ""}));
      holder.hidden = slot === "last" && !this.ends;
      button.replaceChildren(...pictures, chosen.length ? label : `＋ ${label}`, ...chosen.length > 1 ? [` × ${chosen.length}`] : []);
      button.setAttribute("aria-expanded", String(this.opened === slot));
      button.title = t(`clips.frame.${slot}.title`);
      button.disabled = this.locked || slot === "last" && !this.first.length;
      clear.hidden = !chosen.length || this.locked;
      clear.setAttribute("aria-label", t("clips.frame.clear", {name: label}));
    }
    this.strip.hidden = !this.opened;
    if (!this.opened) return;
    const upload = Object.assign(document.createElement("button"), {type: "button", className: "clip-file", textContent: t("pictures.upload"), onclick: () => this.file.click()});
    this.strip.replaceChildren(upload, ...this.all.map(({id, url, scene}) => {
      const button = Object.assign(document.createElement("button"), {type: "button", title: scene, onclick: () => this.choose(id)});
      button.setAttribute("aria-pressed", String(this.opened === "last" ? this.last === id : this.first.includes(id)));
      button.append(Object.assign(document.createElement("img"), {src: url, alt: scene}));
      return button;
    }));
  }
}
