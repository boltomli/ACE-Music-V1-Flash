// Something went wrong: say so, show the logs, and prepare an issue on GitHub. Nothing is sent
// from here. The person reads the text, changes it, and submits it on GitHub.
import {serverText, t} from "/i18n.js";

const $ = (id) => document.getElementById(id);
const ISSUES = "https://github.com/ACE-Music/ACE-Music-V1-Flash/issues/new";
// GitHub answers an address of about 7000 characters with an error. Somebody who is not signed
// in is sent on with the address encoded once more, and there a long one is dropped with the
// whole report, so that form is what counts.
export const ADDRESS_LIMIT = 6500;

/** The address of a new issue, with as much of the log's end as an address can carry. */
export function issueAddress(title, body, limit = ADDRESS_LIMIT) {
  const make = (text) => `${ISSUES}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(text)}`;
  const fits = (url) => encodeURIComponent(url).length <= limit;
  if (fits(make(body))) return {url: make(body), cut: false};
  const lines = body.split("\n"), fence = lines.indexOf("```");
  // Older log lines go first; what the person wrote and the closing fence stay.
  if (fence >= 0) while (lines.length > fence + 3) {
    lines.splice(fence + 1, 1);
    const url = make(lines.join("\n"));
    if (fits(url)) return {url, cut: true};
  }
  let text = [...lines.join("\n")];
  while (text.length && !fits(make(text.join("")))) text = text.slice(0, Math.floor(text.length * .9));
  return {url: make(text.join("")), cut: true};
}

/** The service cleans its log; a message shown on the page may still name a personal folder. */
export const withoutHome = (text) => text.replace(/(?:\/(?:Users|home)\/|[A-Za-z]:[\\/]Users[\\/])[^\\/\s:"'<>|]+/g, "~");

/** The part of a report that the program knows. */
export function details(system, lines, message = "") {
  const facts = system.map(([name, value]) => `- ${name}: ${value}`).join("\n");
  const log = lines.map((line) => line.text.replaceAll("```", "'''")).join("\n");
  return [message && `**Error**\n${message}`, facts && `**System**\n${facts}`, log && `**Log**\n\`\`\`\n${log}\n\`\`\``].filter(Boolean).join("\n\n");
}

/** The lines worth sending: the end of the log, and the last faults if they came before it. */
export function relevant(lines, most = 40) {
  const end = lines.slice(-most);
  const earlier = lines.slice(0, -most).filter((line) => line.error).slice(-10);
  return [...earlier, ...end];
}

async function read(errors = false) {
  const response = await fetch("/api/logs" + (errors ? "?errors=1" : ""));
  // A page that shows another computer's service has no log of its own.
  if (response.status === 404) $("logs").hidden = true;
  if (!response.ok) throw new Error(t("error.request", {status: response.status}));
  return response.json();
}

async function copy(text, button) {
  await navigator.clipboard.writeText(text);
  const label = button.querySelector("span") || button;
  label.textContent = t("trace.copied");
  setTimeout(() => { label.textContent = t(label.dataset.i18n); }, 1500);
}

let last = {message: "", retry: null};

/** A failure anyone should see, over every page and window, with a way to report it. */
export function showProblem(message, retry = null) {
  const box = $("problem");
  last = {message, retry};
  $("problem-text").textContent = message;
  $("problem-retry").hidden = !retry;
  // A window that is open makes everything outside it unreachable: the notice goes inside it.
  ([...document.querySelectorAll("dialog[open]")].at(-1) || document.body).append(box);
  try {
    // Opened anew it stands above a window that was opened after it.
    if (box.matches(":popover-open")) box.hidePopover();
    box.showPopover();
  } catch { box.dataset.open = "true"; }
}
export function hideProblem() {
  const box = $("problem");
  try { if (box.matches(":popover-open")) box.hidePopover(); } catch { /* shown without a popover */ }
  delete box.dataset.open;
}

/** The window with everything a report would say. */
export async function openReport(said = "") {
  const message = withoutHome(said);
  hideProblem();
  $("report-subject").value = message.split("\n")[0].slice(0, 140);
  $("report-doing").value = "";
  $("report-details").value = "";
  $("report-note").textContent = t("report.reading");
  const dialog = $("report");
  if (!dialog.open) dialog.showModal();
  // With an error the title is known; without one it is the first thing to write.
  (message ? $("report-doing") : $("report-subject")).focus();
  let found = {system: [], lines: [], available: false};
  try { found = await read(); $("report-note").textContent = found.available ? "" : t("logs.none"); }
  catch { $("report-note").textContent = t("report.no_logs"); }
  // Typed in the meantime: it stays.
  if (!$("report-details").value) $("report-details").value = details(found.system, relevant(found.lines), message);
  address();
}
function text() {
  const doing = $("report-doing").value.trim();
  return [doing && `**What I was doing**\n${doing}`, $("report-details").value.trim()].filter(Boolean).join("\n\n");
}
function address() {
  const {url, cut} = issueAddress($("report-subject").value.trim(), text());
  $("report-send").href = url;
  if (cut) $("report-note").textContent = t("report.cut");
  else if ($("report-note").textContent === t("report.cut")) $("report-note").textContent = "";
}

let logs = [];
export async function showLogs() {
  const view = $("logs-view"), errors = $("logs-errors").getAttribute("aria-pressed") === "true";
  try {
    const found = await read(errors);
    logs = found.lines;
    view.replaceChildren(...logs.map((line) => {
      const row = document.createElement("span");
      row.textContent = line.text + "\n";
      if (line.error) row.dataset.error = "true";
      return row;
    }));
    if (!logs.length) view.textContent = t(!found.available ? "logs.none" : errors ? "logs.no_errors" : "logs.empty");
    $("about-version").textContent = found.system[0]?.[1] || "";
    view.scrollTop = view.scrollHeight;
  } catch (error) { logs = []; view.textContent = serverText(error.message); }
  $("logs-copy").disabled = !logs.length;
}

export function setupReport() {
  $("problem-close").onclick = hideProblem;
  $("problem-report").onclick = () => openReport(last.message);
  $("problem-retry").onclick = () => { const {retry} = last; hideProblem(); retry?.(); };
  $("report-open").onclick = () => openReport();
  $("report-cancel").onclick = () => $("report").close();
  $("report-send").onclick = () => $("report").close();
  $("report-copy").onclick = () => copy([$("report-subject").value.trim(), text()].filter(Boolean).join("\n\n"), $("report-copy"));
  for (const id of ["report-subject", "report-doing", "report-details"]) $(id).oninput = address;
  $("logs-refresh").onclick = showLogs;
  $("logs-errors").onclick = () => {
    $("logs-errors").setAttribute("aria-pressed", String($("logs-errors").getAttribute("aria-pressed") !== "true"));
    showLogs();
  };
  $("logs-copy").onclick = () => copy(logs.map((line) => line.text).join("\n"), $("logs-copy"));
}
