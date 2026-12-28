// Compare two finished takes around the cut of a time-based retake.
// A score retake has no `seconds`, so it is not a comparison.

export const COMPARE_SPAN = 8;

export function takeLink(event, takeId) {
  if (!event || event.event !== "fork" || event.source === takeId) return null;
  if (typeof event.source !== "string" || !/^[0-9a-f]{32}$/.test(event.source)) return null;
  if (typeof event.seconds !== "number" || !Number.isFinite(event.seconds) || event.seconds < 0) return null;
  return {source: event.source, seconds: event.seconds};
}

export function loopWindow(seconds, duration) {
  if (!(duration > 0) || !(seconds >= 0) || !Number.isFinite(seconds) || !Number.isFinite(duration)) return null;
  const span = Math.min(COMPARE_SPAN, duration);
  const end = Math.min(duration, Math.max(span, Math.min(seconds, duration) + span / 2));
  const start = Math.max(0, end - span);
  if (end - start < 0.05) return null;
  return {start, end};
}

export function compareView(link, hearing, duration) {
  const window = link ? loopWindow(link.seconds, duration) : null;
  if (!window) return {hidden: true, window: null, hearing};
  return {hidden: false, window, hearing};
}

export function nextHearing(hearing) {
  return hearing === "source" ? "take" : "source";
}

// The main player is hearing this take. Once it reaches the end of the window, send it back.
export function loopSeek(position, window, playing) {
  if (!playing || !window || position + 0.02 < window.end) return null;
  return window.start;
}

export function pcmRange(window) {
  return {start: Math.round(window.start * 48000), end: Math.round(window.end * 48000)};
}

export class TakeAudition {
  constructor({fetchPcm, output}) {
    this.fetchPcm = fetchPcm;
    this.output = output;
    this.takeId = null;
    this.link = null;
    this.hearing = "take";
    this.loop = false;
    this.cache = new Map();
  }

  open(takeId) {
    this.takeId = takeId;
    this.link = null;
    this.hearing = "take";
    this.loop = false;
    this.cache.clear();
    this.output.stop();
  }

  note(event) {
    const link = takeLink(event, this.takeId);
    if (link) this.link = link;
  }

  view(duration) {
    return compareView(this.link, this.hearing, duration);
  }

  seek(position, duration, playing) {
    if (!this.loop || this.hearing !== "take") return null;
    return loopSeek(position, this.view(duration).window, playing);
  }

  release() {
    this.hearing = "take";
    this.output.stop();
  }

  async hear(hearing, duration) {
    const previous = this.hearing;
    this.hearing = hearing;
    const view = this.view(duration);
    if (view.hidden) { this.hearing = previous; return view; }
    if (hearing === "take") { this.output.stop(); return view; }
    const range = pcmRange(view.window);
    const key = `${this.link.source}:${range.start}:${range.end}`;
    try {
      if (!this.cache.has(key)) this.cache.set(key, await this.fetchPcm(this.link.source, range));
      this.output.play(this.cache.get(key), view.window);
      return view;
    } catch (error) {
      this.cache.delete(key);
      this.hearing = previous;
      throw error;
    }
  }
}
