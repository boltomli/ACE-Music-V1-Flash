// The lyrics of the open song in time with its sound: the line that is sung is lit, a click on a
// line goes there, and the lines can be saved as an LRC file. A model of this computer
// listens to the song once when somebody asks for it.
import {serverText, t} from "/i18n.js";
import {steady} from "/steady.js";
import {currentLine, readiness, readinessKey} from "/studio.js";

const $ = (id) => document.getElementById(id);
const FINISHED = ["complete", "stopped"];
const PAUSE = 4;               // seconds without singing that clear the line, as in the LRC file

/** A line of the lyrics as it is sung, without tags. */
const sungPart = (row) => row.replace(/[[【［][^\]】］]*[\]】］]?/g, "").trim();

/** The text in pieces: a string, or a line of it with its time. Together they are the text. */
export function pieces(text, lines) {
  const timed = new Map(lines.map((line) => [line.row, line])), parts = [""];
  text.split("\n").forEach((row, at) => {
    const line = timed.get(at);
    if (at) parts[parts.length - 1] += "\n";
    // The text can be newer than the times.
    if (line && sungPart(row) === line.text) parts.push({text: row, line}, "");
    else parts[parts.length - 1] += row;
  });
  return parts.filter(Boolean);
}

export class TimedLyrics {
  /** `api` asks the service, `seek` goes to a time, `save` keeps a text as a file, `fail` shows an error. */
  constructor({api, seek, save, fail, setup}) {
    Object.assign(this, {api, seek, save, fail, song: null, text: "", state: null, rows: [], now: -1, missing: "", round: 0});
    $("lyrics-sync").onclick = () => this.sync().catch(fail);
    $("lyrics-stop").onclick = () => this.ask("stems/cancel", {}).catch(fail);
    $("lyrics-save").onclick = () => this.keep().catch(fail);
    $("lyrics-setup").onclick = setup;
    this.setup = Boolean(setup);
    $("song-lyrics").onclick = (event) => {
      const at = this.rows.findIndex(({element}) => element.contains(event.target));
      // Marking words to copy them is not a wish to hear them, and words that can be edited take the cursor.
      if (at >= 0 && getSelection().isCollapsed && !$("song-lyrics").isContentEditable) this.seek(this.rows[at].line.start);
    };
  }

  /** The lyrics of a song, `null` for none; `finished` when it can be listened to. */
  show(song, text, placeholder = "") {
    const other = song?.id !== this.song?.id || text !== this.text;
    Object.assign(this, {song, text, placeholder});
    if (other) Object.assign(this, {state: null, missing: "", round: this.round + 1});
    this.draw();
    if (song && text && FINISHED.includes(song.status) && this.loading !== this.round && !this.state) this.load().catch(() => {});
  }

  async ask(what, body) {
    return (await this.api(`/api/sessions/${this.song.id}/${what}`, body)).json();
  }

  /** The times there are; while a model listens, until it is done. */
  async load() {
    const {round} = this;
    this.loading = round;
    for (;;) {
      const state = await steady(() => this.ask("timed-lyrics"));
      if (round !== this.round) return null;
      this.state = state;
      this.draw();
      if (state.job?.status !== "running") return state;
      await new Promise((done) => setTimeout(done, 700));
      if (round !== this.round) return null;
    }
  }

  async sync() {
    const {round} = this;
    this.missing = "";
    const {tools, engine} = await this.ask("stems"), reason = readiness(tools?.asr, engine);
    if (round !== this.round) return;
    if (reason) { this.missing = t(readinessKey(reason, "asr")); this.draw(); return; }
    await this.ask("timed-lyrics", {});
    if (round !== this.round) return;
    const state = await this.load();
    if (state?.job?.status === "failed") throw new Error(serverText(state.job.error));
    if (state?.job?.status === "complete" && !state.lines.length) { this.missing = t("lyrics.unheard"); this.draw(); }
  }

  async keep() {
    const {song} = this;
    this.save(await (await this.api(`/api/sessions/${song.id}/timed-lyrics.lrc`)).text(), song);
  }

  draw() {
    const box = $("song-lyrics"), {state} = this, lines = state?.lines || [], busy = state?.job?.status === "running";
    // Words that are being written are left alone.
    if (document.activeElement !== box) {
      this.rows = [];
      this.now = -1;
      box.replaceChildren(...(this.text ? pieces(this.text, lines) : [this.placeholder]).filter(Boolean).map((part) => {
        if (typeof part === "string") return document.createTextNode(part);
        const element = Object.assign(document.createElement("span"), {className: "sung", textContent: part.text});
        this.rows.push({element, line: part.line});
        return element;
      }));
    }
    const progress = state?.job?.progress?.fraction;
    $("lyrics-sync").textContent = busy ? `${t("lyrics.syncing")}${progress > 0 ? ` ${Math.round(progress * 100)}%` : ""}` : t("lyrics.sync");
    $("lyrics-sync").disabled = busy;
    // A song that was heard as a whole can be heard better once its voice is alone.
    $("lyrics-sync").hidden = !busy && !(state?.sung && state.source && (!lines.length || state.track !== state.source));
    $("lyrics-stop").hidden = !busy;
    $("lyrics-save").hidden = busy || !lines.length;
    $("timed-lyrics-note").hidden = !this.missing;
    $("timed-lyrics-said").textContent = this.missing;
    $("lyrics-setup").hidden = !this.setup || this.missing === t("lyrics.unheard");
  }

  /** The words that are sung at a time, for the small window; none in a pause. */
  words(at) {
    const lines = this.state?.lines || [], now = currentLine(lines, at), line = lines[now], next = lines[now + 1];
    return line && (at < line.end || next?.start - line.end < PAUSE) ? line.text : "";
  }

  /** Light the line that is sung at a time. */
  follow(position, playing) {
    const now = position > 0 || playing ? currentLine(this.rows.map(({line}) => line), position) : -1;
    if (now === this.now) return;
    const before = this.rows[this.now]?.element, after = this.rows[now]?.element;
    this.now = now;
    before?.removeAttribute("aria-current");
    after?.setAttribute("aria-current", "true");
    // The page goes along with somebody who reads, and stays where it is for anybody else.
    if (playing && after && before && inSight(before)) after.scrollIntoView({block: "nearest"});
  }
}

function inSight(element) {
  const {top, bottom} = element.getBoundingClientRect();
  return bottom > 0 && top < innerHeight;
}
