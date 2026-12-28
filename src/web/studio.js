// What the editor knows about stems without a page or a sound device: which model suits what, notes
// out of scores and into MIDI files, sections, lyrics, progress, and sound files.
import {inspectABC} from "/score.js";
import {t} from "/i18n.js";

const BUCKETS = 2400;   // waveform resolution shared by every row
const COLORS = {vocals:"#f472b6", drums:"#fbbf24", bass:"#34d399", other:"#60a5fa", guitar:"#fb923c",
  piano:"#a78bfa", instrumental:"#38bdf8", dialog:"#f472b6", music:"#60a5fa", effects:"#fbbf24"};
const color = (name, index) => COLORS[name] || ["#22d3ee","#e879f9","#facc15","#4ade80"][index % 4];
// A track made from another keeps its family's look in a neighbouring hue.
const DERIVED = {svc: ["#e879f9", "#c084fc"], svs: ["#fb7185", "#f0abfc"]};

/** A track's name as people read it: "vocals-soulx-singer" becomes "Vocals soulx singer". */
export const trackLabel = (name) => String(name || "").replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());

// Line icons for each kind of track, drawn in the track's color.
const ICONS = {
  voice: '<path d="M8 2.5a2.2 2.2 0 0 1 2.2 2.2v3a2.2 2.2 0 0 1-4.4 0v-3A2.2 2.2 0 0 1 8 2.5z"/><path d="M4.2 7.4a3.8 3.8 0 0 0 7.6 0M8 11.2v2.3"/>',
  drums: '<ellipse cx="8" cy="6" rx="5" ry="2"/><path d="M3 6v4.2c0 1.1 2.2 2 5 2s5-.9 5-2V6M5 2.5l2 3M11 2.5l-2 3"/>',
  bass: '<path d="M12.8 2.6 9.3 6.1M10.8 1.8l2.9 2.9"/><path d="M9.3 6.1 6 9.4a2.6 2.6 0 1 1-1.9-.5L7.6 5.4"/><circle cx="4.6" cy="11.3" r=".6"/>',
  guitar: '<path d="M13 2.5 9 6.5"/><path d="M9 6.5c-1.6-.6-3.3.3-3.7 1.8-.9-.1-1.9.4-2.3 1.4-.7 1.8 1.6 4.1 3.4 3.4 1-.4 1.5-1.4 1.4-2.3 1.5-.4 2.4-2.1 1.8-3.7z"/><path d="M6.2 9.8l.8.8"/>',
  piano: '<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/><path d="M5.7 3.5v5M8 3.5v9M10.3 3.5v5"/>',
  keys: '<rect x="2.5" y="3.5" width="11" height="9" rx="1.5"/><path d="M5.7 3.5v5M8 3.5v9M10.3 3.5v5"/>',
  pad: '<path d="M2 8c1.2-3 2.4-3 3.6 0s2.4 3 3.6 0 2.4-3 3.6 0"/>',
  original: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.4"/>',
};

// ---- Pure helpers (tested in src/tests/web/studio.test.cjs) ----

/** A 16-bit PCM WAV file of planar float channels. */
export function encodeWav(channels, rate) {
  const count = channels.length, length = channels[0].length;
  const view = new DataView(new ArrayBuffer(44 + length * count * 2));
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + length * count * 2, true); text(8, "WAVE");
  text(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, count, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * count * 2, true); view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, length * count * 2, true);
  let at = 44;
  for (let i = 0; i < length; i++) for (let c = 0; c < count; c++) {
    const v = Math.max(-1, Math.min(1, channels[c][i]));
    view.setInt16(at, v < 0 ? v * 32768 : v * 32767, true);
    at += 2;
  }
  return new Uint8Array(view.buffer);
}

/** The written notes of a score: chord symbols would otherwise sound as accompaniment. */
export const withoutChords = (abc) => String(abc || "").replace(/"[^"\n]*"/g, "");

/** Notes of an ABC score in seconds, for the piano roll: {time, length, pitch}. */
export function rollNotes(abc) {
  const model = abc ? inspectABC(withoutChords(abc), true) : null;
  if (!model) return [];
  return model.notes.filter((note) => Number.isFinite(note.pitch))
    .map((note) => ({time: note.time, length: note.length, pitch: note.pitch}));
}

/** A stem's notes: SheetSage2's timed notes when it wrote them, else the score's. */
export function stemNotes(result) {
  if (Array.isArray(result?.notes) && result.notes.length) {
    return result.notes.map(([start, end, pitch]) => ({time: start, length: end - start, pitch}));
  }
  return rollNotes(result?.abc);
}

/** Notes an audio.cpp transcription wrote, every part on one roll: {time, length, pitch, velocity, part}. */
export function partNotes(result) {
  return (result?.parts || []).flatMap((part, index) => (part.notes || [])
    .map(([start, end, pitch, velocity]) => ({time: start, length: end - start, pitch, velocity: velocity ?? 100, part: index})));
}

/** The parts to save after editing: each part's notes as [start, end, pitch, velocity]. */
export function editedParts(notes, count) {
  const parts = Array.from({length: Math.max(1, count)}, () => ({notes: []}));
  for (const note of notes) {
    const part = parts[Math.min(parts.length - 1, note.part || 0)];
    part.notes.push([+note.time.toFixed(4), +(note.time + note.length).toFixed(4), note.pitch, note.velocity ?? 100]);
  }
  for (const part of parts) part.notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  return parts;
}

// The transcription model each kind of track starts with; the first installed one wins.
// "sheetsage2" is the SheetSage2 score set up in Settings, the others are audio.cpp families.
export const DEFAULT_TRANSCRIBERS = {
  vocals: ["rosvot", "muscriptor", "dettato"],
  drums: ["dettato", "muscriptor"],
  mix: ["sheetsage2", "dettato", "muscriptor"],
  other: ["muscriptor", "dettato", "sheetsage2"],
};

/** Whether a track is a voice: a vocal stem, or a voice made from one. */
export function isVocal(track) {
  return /^(vocal|singing|lead)/.test(track.derived?.from || track.name);
}

/** Lyrics lines as the words to sing: one line each, in time order. */
export function lyricsText(lines) {
  return (lines || []).map((line) => line.text.trim()).filter(Boolean).join("\n");
}

/** The index of the line sung at `at` seconds, or the last one begun, or -1. */
export function currentLine(lines, at) {
  let found = -1;
  for (let i = 0; i < (lines || []).length && lines[i].start <= at; i++) found = i;
  return found;
}

/**
 * What a running task's progress shows: percent (null while the step cannot count its
 * chunks), the step and its chunks, seconds elapsed, and seconds left once enough work
 * is timed to estimate it.
 */
export function progressView(progress) {
  if (!progress) return null;
  const fraction = typeof progress.fraction === "number" ? Math.min(1, Math.max(0, progress.fraction)) : null;
  const elapsed = Math.max(0, (progress.updated || 0) - (progress.started || 0));
  // An estimate needs some measured work: two chunks, a later piece, or a later step.
  const measured = (progress.done || 0) >= 2 || (progress.piece || 1) >= 2 || (progress.step_index || 0) > 0;
  // It is made from chunks of the audio counted in this step, never from a model's phases
  // nor before the step has counted anything, and only while the count moves: it is taken
  // at the last count and runs down from there, so it never grows while the page waits. A
  // count that has not moved for twice its usual time, or 10 s, shows the time elapsed
  // instead. A service without `advanced` counts as just moved.
  const advanced = typeof progress.advanced === "number" ? progress.advanced : progress.updated || 0;
  const since = Math.max(0, (progress.updated || 0) - advanced);
  const atCount = Math.max(0, advanced - (progress.started || 0));
  const perChunk = progress.done ? Math.max(0, advanced - (progress.step_started || progress.started || 0)) / progress.done : 0;
  const moving = since <= Math.max(10, 2 * perChunk);
  // `unit` is null while the current step has counted nothing yet; an older service sends none.
  const chunks = progress.unit === "chunk" || progress.unit === undefined;
  const left = fraction !== null && fraction >= 0.03 && fraction < 1 && measured && chunks && moving
    ? Math.max(0, atCount * (1 - fraction) / fraction - since)
    : null;
  return {
    percent: fraction === null ? null : Math.round(fraction * 100),
    step: progress.step || null,
    index: (progress.step_index || 0) + 1,
    count: (progress.steps || []).length,
    chunks: progress.total ? `${progress.done || 0}/${progress.total}` : "",
    pieces: progress.pieces ? `${progress.piece}/${progress.pieces}` : "",
    elapsed,
    left,
  };
}

/** "1:05" for seconds. */
export function clock(seconds) {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/**
 * Why a Studio tool cannot run, or null when one of its models can: "download" when no
 * model of that kind is installed, "engine" when no audio.cpp engine is installed, and
 * "build" when the installed engines do not include any of its models.
 */
export function readiness(models, engine) {
  const list = Object.values(models || {});
  if (!list.length) return "download";
  if (list.some((model) => model.available)) return null;
  if (engine === false || list.every((model) => model.reason === "engine")) return "engine";
  return "build";
}

/** The words for a reason from readiness(), for a tool kind ("sep", "midi", "svc", "svs", "asr"). */
export function readinessKey(reason, kind) {
  if (reason === "engine") return "studio.need_engine";
  if (reason === "build") return "studio.need_build";
  return kind === "sep" ? "studio.no_models" : `studio.no_${kind}`;
}

/**
 * "failed" or "cancelled" while the song's last separation ended that way and nothing has
 * happened since; null once a track task has ended after it, so that task's own message
 * is not covered by an old one.
 */
export function endedSeparation(state) {
  const attempt = state.last_attempt || state;
  if (attempt.status !== "failed" && attempt.status !== "cancelled") return null;
  const later = state.job?.finished && attempt.finished && state.job.finished > attempt.finished;
  return later ? null : attempt.status;
}

/** A model in a picker: its ID, and why it cannot run when it cannot. */
export function modelLabel(id, model, seconds = 0) {
  if (!model.available) return `${id} · ${t(model.reason === "build" ? "studio.wrong_build" : "studio.no_engine")}`;
  if (!model.slow) return id;
  // The service gives the measured pace where it knows it; a few seconds load the model.
  if (model.pace && seconds) {
    return `${id} · ${t("studio.slow_about", {minutes: Math.max(1, Math.round((5 + seconds * model.pace) / 60))})}`;
  }
  return `${id} · ${t("studio.slow")}`;
}

/** Separation models to preselect, in order: four stems quickly, then the best vocal split. */
export const DEFAULT_SEPARATORS = ["htdemucs", "bs-roformer"];

/** The separation model a song opens with when none was used on it yet. */
export function defaultSeparator(models) {
  const usable = Object.entries(models || {}).filter(([, model]) => model.available);
  for (const id of DEFAULT_SEPARATORS) if (usable.some(([key]) => key === id)) return id;
  for (const family of ["htdemucs", "bs_roformer", "mel_roformer"]) {
    const found = usable.find(([, model]) => model.family === family);
    if (found) return found[0];
  }
  return (usable.find(([, model]) => !model.slow) || usable[0] || [""])[0];
}

/** The transcriber to preselect for a track: by its kind, among the models offered. */
export function defaultTranscriber(track, offered) {
  const kind = /^vocal|^singing|^lead/.test(track) ? "vocals" : track === "drums" ? "drums" : track === "mix" ? "mix" : "other";
  for (const family of DEFAULT_TRANSCRIBERS[kind]) {
    const found = offered.find((model) => model.family === family && model.available);
    if (found) return found.id;
  }
  return offered.find((model) => model.available)?.id || "";
}

/**
 * A single-track Standard MIDI File of notes in seconds (120 BPM, 960 ticks a second).
 * A drum part plays on channel 10, as General MIDI expects.
 */
export function writeMidi(notes, {drums = false, drumParts = null} = {}) {
  const events = [];
  for (const note of notes) {
    const channel = drums || drumParts?.has(note.part || 0) ? 9 : 0;
    const on = Math.round(note.time * 960), off = Math.max(on + 1, Math.round((note.time + note.length) * 960));
    events.push([on, 1, note.pitch, note.velocity ?? 96, channel], [off, 0, note.pitch, 0, channel]);
  }
  events.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const track = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20];   // 500000 µs per quarter note
  const length = (value) => {
    const bytes = [value & 0x7f];
    while ((value >>= 7)) bytes.unshift((value & 0x7f) | 0x80);
    return bytes;
  };
  let last = 0;
  for (const [tick, on, pitch, velocity, channel] of events) {
    track.push(...length(tick - last), (on ? 0x90 : 0x80) | channel, pitch, velocity);
    last = tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);
  const word = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  return Uint8Array.from([0x4d, 0x54, 0x68, 0x64, ...word(6), 0, 0, 0, 1, 0x01, 0xe0,
    0x4d, 0x54, 0x72, 0x6b, ...word(track.length), ...track]);
}

/** Section spans from start markers: [{label, start, end}]. */
export function sectionSpans(sections, duration) {
  const list = (sections || []).filter((s) => s.start < duration).sort((a, b) => a.start - b.start);
  return list.map((s, i) => ({label: s.label, start: s.start, end: i + 1 < list.length ? list[i + 1].start : duration}));
}

/** The file name a download gets: the song title and the part, without characters file systems refuse. */
export function fileName(title, part, extension) {
  const clean = (value) => String(value || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${clean(title) || "acemusic"} - ${clean(part)}.${extension}`;
}

/** Snap choices for the roll: beat fractions when the song's tempo is known, else seconds. */
export function snapChoices(bpm) {
  if (bpm > 0) {
    const beat = 60 / bpm;
    return [[0, "off"], [beat / 4, "1/16"], [beat / 2, "1/8"], [beat, "1/4"], [beat * 4, "1/1"]];
  }
  return [[0, "off"], [0.05, "0.05 s"], [0.1, "0.1 s"], [0.25, "0.25 s"], [0.5, "0.5 s"]];
}
