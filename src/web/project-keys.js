// The keys of the editor. They are those of CapCut, which has two sets: one named after Final Cut
// Pro X, which it begins with, and one after Premiere Pro. "Mod" is Command on a Mac and Ctrl elsewhere.
const MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "");

/** Every command by its group: [name, keys of the first set, keys of the second]. */
export const COMMANDS = {
  timeline: [
    ["cut", "Mod+B", "Mod+K"], ["cutAll", "Mod+Shift+B", "Mod+Shift+K"], ["cutLeft", "Q", "Q"], ["cutRight", "W", "W"], ["remove", "Backspace|Delete", "Backspace|Delete"],
    ["pointer", "A", "V"], ["blade", "B", "C"], ["selectLeft", "[", "A"], ["selectRight", "]", "Shift+A"], ["selectAll", "Mod+A", "Mod+A"],
    ["copy", "Mod+C", "Mod+C"], ["clip", "Mod+X", "Mod+X"], ["paste", "Mod+V", "Mod+V"], ["copyLook", "Mod+Shift+C", "Mod+Alt+C"], ["pasteLook", "Mod+Shift+V", "Mod+Alt+V"],
    ["off", "V", "Shift+E"], ["group", "Mod+G", "Mod+G"], ["ungroup", "Mod+Shift+G", "Mod+Shift+G"], ["compound", "Alt+G", "Alt+G"], ["dissolve", "Shift+Alt+G", "Shift+Alt+G"], ["closeGap", "Mod+ArrowRight", "Mod+ArrowRight"], ["sound", "Mod+Shift+S", "Mod+Shift+L"], ["key", "Shift+Alt+K", "Shift+Alt+K"], ["speed", "Mod+R", "Mod+R"],
    ["main", "P", "Shift+Backspace"], ["snap", "N", "S"], ["linked", "`", "Mod+L"], ["axis", "S", "Shift+P"],
    ["mark", "M", "M"], ["nextMark", "Shift+M", "Shift+M"], ["prevMark", "Alt+Shift+M", "Alt+Shift+M"], ["from", "I", "I"], ["to", "O", "O"], ["range", "Shift+X", "Shift+X"], ["noRange", "Alt+X", "Alt+X"],
    ["undo", "Mod+Z", "Mod+Z"], ["redo", "Mod+Shift+Z", "Mod+Shift+Z"], ["louder", "Mod+.", "Mod+."], ["quieter", "Mod+,", "Mod+,"],
    ["closer", "Mod+=|Mod++", "=|+"], ["farther", "Mod+-", "-"], ["fit", "Shift+Z", "Shift+Z"], ["taller", "Mod+Alt+=", "Mod+Alt+="], ["lower", "Mod+Alt+-", "Mod+Alt+-"],
  ],
  player: [
    ["play", "Space", "Space"], ["back", "J", "J"], ["stop", "K", "K"], ["forth", "L", "L"], ["prevFrame", "ArrowLeft", "ArrowLeft"], ["nextFrame", "ArrowRight", "ArrowRight"], ["prevFar", "Shift+ArrowLeft", "Shift+ArrowLeft"], ["nextFar", "Shift+ArrowRight", "Shift+ArrowRight"],
    ["prevCut", "ArrowUp", "ArrowUp"], ["nextCut", "ArrowDown", "ArrowDown"], ["first", "Home", "Home"], ["last", "End", "End"], ["full", "Mod+Shift+F", "`"],
  ],
  basic: [["files", "Mod+I", "Mod+I"], ["export", "Mod+E", "Mod+M"], ["escape", "Escape", "Escape"]],
};
export const SETS = ["Final Cut Pro X", "Premiere Pro"];
const KEPT = "acemusic-project-keys";
const OWN = `${KEPT}-own`;
let own = null;
/** The keys that a person has given to commands of a set: {command: key}, an empty key for none. */
export function ownKeys(set = chosenSet()) {
  if (!own) { try { own = JSON.parse(localStorage.getItem(OWN)) || {}; } catch { own = {}; } }
  return own[set] || {};
}
export function setOwnKeys(keys, set = chosenSet()) { ownKeys(set); own[set] = keys; try { localStorage.setItem(OWN, JSON.stringify(own)); } catch { /* for as long as the page is open */ } maps.length = 0; }
/** The keys of a command: those a person gave it, or those of the set. */
const keysIn = ([name, ...keys], set, given = ownKeys(set)) => given[name] ?? keys[set];
export const chosenSet = () => { try { return Number(localStorage.getItem(KEPT)) === 1 ? 1 : 0; } catch { return 0; } };
export const chooseSet = (set) => { try { localStorage.setItem(KEPT, set); } catch { /* for as long as the page is open */ } maps.length = 0; };

const CODES = {Space: "Space", Backquote: "`", BracketLeft: "[", BracketRight: "]", Comma: ",", Period: ".", Minus: "-", Equal: "="};
/** The name of what is pressed. With Alt or Shift a letter may be another sign, so the place of the key counts. */
export function pressed({key, code = "", metaKey, ctrlKey, altKey, shiftKey}, mac = MAC) {
  const letter = /^[a-z]$/i.test(key) ? key.toUpperCase() : /^Key[A-Z]$/.test(code) && (altKey || !/^[ -~]$/.test(key)) ? code.slice(3) : null, name = letter || (key === "+" ? "+" : CODES[code]) || (key === " " ? "Space" : key);
  return `${(mac ? metaKey : ctrlKey) ? "Mod+" : ""}${mac && ctrlKey ? "Ctrl+" : ""}${altKey ? "Alt+" : ""}${shiftKey && name !== "+" ? "Shift+" : ""}${name}`;
}
const maps = [];
const mapOf = (set) => maps[set] ||= new Map(Object.values(COMMANDS).flat().flatMap((command) => keysIn(command, set).split("|").filter(Boolean).map((key) => [key, command[0]])));
/** The command of a key press, if it has one. */
export const commandOf = (event, set = chosenSet(), mac = MAC) => mapOf(set).get(pressed(event, mac)) || mapOf(set).get(pressed(event, mac).replace("Alt+Shift+", "Shift+Alt+"));
/** What has `key` already among the commands but `name`, with the keys `given` instead of those kept. */
export function holderOf(key, name, given, set = chosenSet()) {
  const same = (one) => one.replace("Shift+Alt+", "Alt+Shift+") === key.replace("Shift+Alt+", "Alt+Shift+");
  return Object.values(COMMANDS).flat().find((command) => command[0] !== name && keysIn(command, set, given).split("|").some(same))?.[0] || null;
}

const SIGNS = MAC ? {Mod: "⌘", Alt: "⌥", Shift: "⇧", Backspace: "⌫", Delete: "⌦"} : {Mod: "Ctrl", Backspace: "Backspace"}, ARROWS = {ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc"};
/** The keys of a command as a person reads them. */
export function keysOf(name, set = chosenSet(), given = ownKeys(set)) {
  const found = Object.values(COMMANDS).flat().find(([one]) => one === name);
  if (!found) return "";
  const [first] = keysIn(found, set, given).split("|"), parts = first.split(/\+(?=.)/);
  return !first ? "" : parts.map((part) => SIGNS[part] || ARROWS[part] || part).join(MAC ? "" : "+");
}
