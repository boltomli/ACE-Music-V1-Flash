// What the assistant did: one quiet line for each use of a tool, and below it what came of it, which
// can be played, looked at and opened.
import {hasWords, serverText, t} from "/i18n.js";
import {clock} from "/player.js";
import {el} from "/assistant-text.js";

const icon = (path) => `<svg viewBox="0 0 16 16" aria-hidden="true">${path}</svg>`;
const PLAY = icon('<path d="M4.700 2.700 13 8l-8.300 5.300z"/>'), PAUSE = icon('<path d="M4 3h2.700v10H4zM9.300 3H12v10H9.300z"/>');
const PROJECT = icon('<rect x="2" y="3" width="8" height="3" rx="1.2"/><rect x="5" y="7.200" width="9" height="3" rx="1.2"/><path d="M2 13h7"/>');
const STEMS = icon('<path d="M2.500 6.500v3M5.300 4v8M8 5.500v5M10.700 2.500v11M13.500 6.500v3"/>');
const NOTE = icon('<path d="M6 12V3.500l7-1.300v8.500"/><circle cx="4.300" cy="12" r="1.800"/><circle cx="11.300" cy="10.700" r="1.800"/>');
const FILM = icon('<rect x="2" y="3.500" width="12" height="9" rx="1.600"/><path d="M5 3.500v9M11 3.500v9"/>');
const PICTURE = icon('<rect x="2" y="3" width="12" height="10" rx="1.600"/><path d="m2.500 11.500 3.500-3.500 2.500 2.500 2-2 3 3"/>');
const FILE = icon('<path d="M4 2h5l3.500 3.500V14H4zM9 2v3.500h3.500"/>');
/** Every tool of the assistant has its words in `helper.step.NAME`. */
export const STEPS = ["make_song", "continue_song", "remix_song", "retake_song", "replace_part", "rename_song", "export_song", "separate_song", "change_voice", "sing_words", "transcribe_song",
  "list_songs", "show_song", "draw_artwork", "make_music_video", "list_projects", "new_project", "open_project", "read_project", "edit_project", "make_for_project", "look_at_project",
  "undo_project_change", "caption_project", "export_project", "list_models", "install_model", "use_model", "use_model_folder", "use_picture", "read_skill", "status"];
/** These only look: nothing on the page is different after them. */
const LOOKS = ["list_songs", "show_song", "list_projects", "read_project", "look_at_project", "list_models", "read_skill", "status"];
export const changes = ({role, name, state, declined}) => role === "step" && state === "done" && !declined && !LOOKS.includes(name);
/** What a model is for, in words that the page has already. */
const KINDS = {music: "create.music", picture: "create.visuals.kind.image", video: "create.visuals.kind.video", speech: "create.tts", sound: "create.sfx", stems: "helper.step.separate_song", notes: "studio.transcribe",
  voice: "helper.step.change_voice", singing: "helper.step.sing_words", words: "studio.lyrics_transcribe", cover: "helper.step.remix_song", encoder: "helper.step.replace_part", writing: "helper.model"};
const FEW = 4, SHORT = 18;

const button = (props, ...inside) => el("button", {type: "button", ...props}, ...inside);
/** A thing by its name, which opens it. */
function item({face, title, note, open}) {
  return el("div", {className: "helper-item"}, face, button({className: "quiet helper-title", onclick: open}, el("bdi", {textContent: title}), note ? el("small", {textContent: note}) : null));
}
const sign = (path) => el("i", {className: "helper-sign", innerHTML: path});

/** A picture of a song, and what stands for it when there is none. */
const artwork = (id, instead = NOTE) => seen(el("img", {className: "cover", src: `/api/sessions/${id}/cover`, alt: "", loading: "lazy"}), () => sign(instead));
/** A picture or clip, which gives its place to another when it cannot be shown. */
function seen(node, instead) {
  node.onerror = () => { node.onerror = null; node.replaceWith(instead()); };
  return node;
}

/** The first of many, and a button for the others. */
function few(className, nodes) {
  const box = el("div", {className}, ...nodes.slice(0, FEW)), others = nodes.slice(FEW);
  if (others.length) {
    box.append(button({className: "quiet helper-more", textContent: t("helper.more", {n: others.length}), onclick: (event) => {
      event.currentTarget.remove();
      box.append(...others);
      others[0].querySelector("button")?.focus();
    }}));
  }
  return box;
}

function song({id, title, seconds}, act) {
  const play = button({className: "cover-play", ariaLabel: `${t("now.play")}: ${title}`, onclick: () => act.play(id)},
    artwork(id), el("span", {className: "play-mark", innerHTML: PLAY + PAUSE}));
  // The page keeps the mark of every such button right.
  play.dataset.session = id;
  play.dataset.playing = String(act.playing(id));
  const node = item({face: play, title, note: seconds ? clock(seconds) : "", open: () => act.song(id)});
  // The card can be older than the song.
  if (!seconds) act.length(id).then((found) => { if (found) node.querySelector(".helper-title").append(el("small", {textContent: clock(found)})); }, () => {});
  return node;
}

/** Pictures or clips of a song; each opens the window they are kept in. */
function thumbs({song: id, title, names}, act, clip) {
  return few("helper-thumbs", names.map((name, at) => {
    const src = `/api/sessions/${id}/pictures/${encodeURIComponent(name)}`;
    // A clip shows its first frame. One that was deleted since leaves the picture of its song.
    const picture = clip ? seen(el("video", {src: `${src}#t=0.1`, muted: true, playsInline: true, preload: "metadata", tabIndex: -1}), () => artwork(id, FILM)) : seen(el("img", {src, alt: "", loading: "lazy"}), () => sign(PICTURE));
    return button({className: "media-thumb", ariaLabel: `${title} ${at + 1}/${names.length}`, title, onclick: () => act.pictures(id)}, picture, clip ? el("span", {className: "play-mark", innerHTML: PLAY}) : null);
  }));
}

function file(path) {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const copy = button({className: "quiet", textContent: t("song.copy"), onclick: async () => { await navigator.clipboard.writeText(path); copy.textContent = t("song.copied"); }});
  return el("div", {className: "helper-item"}, sign(FILE), el("span", {title: path}, el("bdi", {textContent: path.slice(at)}), el("small", {dir: "ltr", textContent: path.slice(0, at)})), copy);
}

function model({name, kind, installed, used}) {
  const note = [KINDS[kind] && t(KINDS[kind]), used ? t("project.models.used") : installed ? t("helper.installed") : ""].filter(Boolean).join(" · ");
  const node = el("div", {className: "helper-item"}, el("span", {}, el("bdi", {textContent: name}), el("small", {textContent: note})));
  node.dataset.used = String(Boolean(used));
  return node;
}

const CARDS = {
  songs: (songs, act) => few("helper-items", songs.map((one) => song(one, act))),
  pictures: (card, act) => thumbs(card, act, false),
  clips: (card, act) => thumbs(card, act, true),
  film: ({song: id, title}, act) => item({face: button({className: "media-thumb", ariaLabel: `${t("now.play")}: ${title}`, onclick: () => act.film(id, title)}, artwork(id, FILM), el("span", {className: "play-mark", innerHTML: PLAY})),
    title, note: t("visuals.title"), open: () => act.film(id, title)}),
  stems: ({song: id, title, names}, act) => item({face: sign(STEMS), title: t("helper.stems", {title}), note: names.join(" · "), open: () => act.stems(id)}),
  project: ({id, title}, act) => item({face: sign(PROJECT), title: title || t("project.untitled"), note: t("project.open"), open: () => act.project(id)}),
  file: (path) => file(path),
  models: (models) => few("helper-items", models.map(model)),
};

/** What came of a tool. The page knows these; anything else is left out. */
export function cards(card, act) {
  return Object.entries(card || {}).filter(([name, what]) => CARDS[name] && what).map(([name, what]) => CARDS[name](what, act));
}

/** One use of a tool: what it is, what was asked of it, how it went. It opens when there is more to read. */
export function step({name, state: went, declined, about, error, card}, act) {
  const state = declined ? "declined" : went;
  const lamp = el("i", {ariaLabel: ["working", "done", "failed", "declined"].includes(state) ? t(`helper.state.${state}`) : ""});
  lamp.setAttribute("role", "img");
  const words = [lamp, el("span", {textContent: STEPS.includes(name) ? t(`helper.step.${name}`) : name}), about ? el("small", {textContent: about, dir: "auto"}) : null, declined ? el("b", {ariaHidden: "true", textContent: t("helper.state.declined")}) : null];
  const more = error || [...about || ""].length > SHORT;
  const line = !more ? el("div", {}, ...words) : el("details", {}, el("summary", {}, ...words),
    about ? el("p", {textContent: about, dir: "auto"}) : null, error ? el("p", {className: "helper-error", textContent: hasWords(error) ? serverText(error) : t("helper.step_failed"), dir: "auto"}) : null);
  const node = el("div", {className: "helper-step"}, line, ...cards(card, act));
  node.dataset.state = state;
  return node;
}
