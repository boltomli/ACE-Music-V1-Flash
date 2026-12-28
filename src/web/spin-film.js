// Clips of Spin's songs: the best seconds, drawn in music video themes that suit the song.
import {dice, shuffled} from "/spin-words.js";
import {Film, planCuts} from "/visuals-gl.js";
import {factsLine, highlight, readSong, writeVideo} from "/visuals-song.js";

const CLIP = 15;            // seconds of a clip to share
const THEMES_A_SONG = 3;

/** Themes that suit a style and a mood. */
export const LOOKS = {
  pop: ["liquid", "kaleido", "pads", "rhythm", "clouds", "ball"], citypop: ["city", "cassette", "record", "train", "synth", "ocean"],
  rnb: ["liquid", "rain", "record", "jelly", "piano", "glass"], hiphop: ["pads", "radio", "pixel", "city", "term", "cassette"],
  lofi: ["rain", "cassette", "radio", "train", "record", "ripple"], house: ["tunnel", "rhythm", "kaleido", "glass", "digits", "fflow"],
  synthwave: ["synth", "tunnel", "scope", "city", "orbit", "pixel"], rock: ["fire", "scope", "orbit", "blackhole", "mirror", "tunnel"],
  folk: ["dunes", "flower", "paper", "lantern", "clouds", "ripple"], jazz: ["record", "piano", "lantern", "rain", "radio", "path"],
  electronic: ["digits", "tunnel", "kaleido", "glass", "rhythm", "pads"], trap: ["city", "pixel", "digits", "term", "glass", "tunnel"], boombap: ["cassette", "record", "radio", "pads", "city", "pixel"],
  garage: ["tunnel", "glass", "digits", "rhythm", "city", "rain"], techno: ["digits", "tunnel", "scope", "term", "mirror", "blackhole"], disco: ["ball", "kaleido", "rhythm", "record", "pads", "synth"],
  soul: ["record", "piano", "lantern", "liquid", "rain", "ball"], blues: ["radio", "rain", "record", "train", "lantern", "path"], metal: ["fire", "blackhole", "scope", "mirror", "tunnel", "orbit"],
  country: ["dunes", "train", "radio", "clouds", "path", "flower"], latin: ["flower", "dunes", "ball", "rhythm", "fire", "kaleido"], cinematic: ["galaxy", "blackhole", "ocean", "mirror", "crystal", "path"],
  guofeng: ["paper", "lantern", "ripple", "flower", "path", "clouds"], kpop: ["kaleido", "glass", "rhythm", "ball", "liquid", "pixel"],
  funk: ["pads", "ball", "synth", "kaleido", "rhythm", "cassette"], ambient: ["aurora", "galaxy", "ocean", "jelly", "ripple", "crystal"],
};
export const MOOD_LOOKS = {
  angry: ["fire", "scope"], dramatic: ["blackhole", "fire"], hyped: ["rhythm", "fflow"], euphoric: ["kaleido", "galaxy"], anxious: ["tunnel", "scope"], balanced: [], whimsical: ["paper", "flower"],
  joyful: ["kaleido", "ball"], mysterious: ["blackhole", "path"], chill: ["ocean", "clouds"], dreamy: ["aurora", "jelly"], sad: ["rain", "ripple"], romantic: ["lantern", "flower"], cozy: ["lantern", "radio"],
};

/** The themes of a song. The recipe's seed decides them, so a song looks the same when it comes back. */
export function looksOf({genre, moods = [], seed}) {
  const pool = [...new Set([...(LOOKS[genre] || LOOKS.pop), ...moods.flatMap((name) => MOOD_LOOKS[name] || [])])];
  return shuffled(pool, dice(seed)).slice(0, THEMES_A_SONG);
}

/** Save the song's best seconds as a tall video. */
export async function saveClip(song, {progress}) {
  const film = new Film(document.createElement("canvas"));
  try {
    const {recording, measured, model, made} = await readSong(song.version, film.widest);
    film.title = model.facts.title.trim();
    film.facts = factsLine(made, measured.duration);
    film.resize("9:16", 720, 1);
    film.setSong(measured, model);
    const range = film.range = highlight(measured, CLIP);
    film.cuts = planCuts(measured, looksOf(song.recipe), range);
    await film.ready;
    return await writeVideo({id: song.id, film, recording, ratio: "9:16", short: 1080, fps: 30, range, signal: null, progress});
  } finally { film.close(); }
}
