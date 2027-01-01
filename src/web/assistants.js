// The assistants on this computer (ChatGPT, Claude, …): offered once beside the song form, and
// connected and disconnected in Settings. The service finds them and gives them the skill.
import {t} from "/i18n.js";

const $ = (id) => document.getElementById(id), OFFERED = "assistants-offered";
const remember = () => { try { localStorage.setItem(OFFERED, "1"); } catch { /* asked again next time */ } };
const offered = () => { try { return !!localStorage.getItem(OFFERED); } catch { return false; } };

export class Assistants {
  constructor({api, open}) {
    this.api = async (path, data) => (await api(path, data)).json();
    this.changed = {};           // what was done to each since the page was opened
    $("assistants-offer-open").onclick = () => { this.close(); open(); };
    $("assistants-offer-close").onclick = () => this.close();
    for (const button of document.querySelectorAll("[data-copy-from]")) button.onclick = async () => {
      const from = $(button.dataset.copyFrom);
      try { await navigator.clipboard.writeText(from.textContent); button.textContent = t("song.copied"); setTimeout(() => { button.textContent = t("song.copy"); }, 1600); } catch { getSelection().selectAllChildren(from); }
    };
  }

  close() { remember(); $("assistants-offer").hidden = true; }

  /** Say once that an assistant here could make songs, unless one already does. */
  async offer() {
    if (offered()) return;
    const {assistants} = await this.api("/api/assistants");
    if (!assistants.length) return;
    if (assistants.some((one) => one.connected)) { remember(); return; }
    this.names = assistants.map((one) => one.name);
    this.say();
    $("assistants-offer").hidden = false;
  }

  say() {
    // Chinese sets a space between its own words and Latin names.
    const names = new Intl.ListFormat(document.documentElement.lang || "en").format(this.names.slice(0, 2)).replace(/(\w)(?=\p{Script=Han})|(\p{Script=Han})(?=\w)/gu, "$& ");
    $("assistants-offer-text").textContent = t("assistants.offer", {names});
  }

  async refresh() { this.state = await this.api("/api/assistants"); this.show(); }

  /** Draw again, also after the language was changed. */
  show() {
    if (this.names) this.say();
    if (!this.state) return;
    const {assistants, command} = this.state;
    $("assistants-none").hidden = assistants.length > 0;
    $("assistants-command").textContent = command;
    $("assistants-list").replaceChildren(...assistants.map((one) => {
      const row = document.createElement("div"), text = document.createElement("span"), name = document.createElement("span"), note = document.createElement("small"), button = document.createElement("button");
      row.className = "set-row";
      row.dataset.assistant = one.id;
      name.textContent = one.name;
      const done = this.changed[one.id];
      note.textContent = done?.error || (done ? t(one.connected ? "assistants.done" : "assistants.done.off") : t(one.connected ? "assistants.on" : "assistants.off"));
      if (done?.error) note.className = "error";
      note.setAttribute("role", "status");
      text.append(name, note);
      button.type = "button";
      button.className = one.connected ? "" : "primary";
      button.textContent = t(one.connected ? "assistants.disconnect" : "assistants.connect");
      button.setAttribute("aria-label", `${button.textContent} ${one.name}`);
      button.onclick = () => this.change(one, button);
      row.append(text, button);
      return row;
    }));
  }

  async change(one, button) {
    button.disabled = true;
    try {
      this.state = await this.api("/api/assistants", {id: one.id, connect: !one.connected});
      this.changed[one.id] = {};
      remember();
      $("assistants-offer").hidden = true;
    } catch (failure) { this.changed[one.id] = {error: failure.message}; }
    this.show();
    $("assistants-list").querySelector(`[data-assistant="${one.id}"] button`)?.focus();
  }
}
