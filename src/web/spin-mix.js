// What a Spin is made of: genres, instruments, words, music already in the library, a voice, a
// vibe and a speed. Each genre and instrument has a level. recipe() turns a mix into one song.
import {WORDS, SUBJECTS, dice, shuffled, writeLyrics} from "/spin-words.js";

// `bpm` is the range the speed moves in; a song takes one of `styles` when the genre leads it.
export const GENRES = {
  pop: {bpm: [84, 128], styles: ["Modern pop, bright piano, tight bass, clean drums, stacked harmonies", "Dance pop, plucked synths, punchy kick, big hook", "Acoustic pop, strummed guitar, handclaps, warm bass"]},
  citypop: {bpm: [92, 122], styles: ["City pop, slap bass, electric piano, clean chorus guitar, brass stabs", "Late 80s city pop, glossy FM keys, groovy bass, saxophone solo", "Modern city pop, disco guitar, analog synths, silky strings"]},
  rnb: {bpm: [64, 104], styles: ["Contemporary R&B, warm Rhodes, deep sub bass, crisp trap hats", "Neo soul, laid-back drums, jazzy guitar chords, round bass", "90s R&B, silky keys, swinging drum machine, layered harmonies"]},
  hiphop: {bpm: [76, 148], styles: ["Boom bap hip hop, dusty drums, jazz piano sample, upright bass", "Melodic hip hop, airy pads, 808 bass, sharp hats", "Funky hip hop, chopped guitar, live drums, horn hits"]},
  lofi: {bpm: [66, 90], styles: ["Lo-fi hip hop, tape hiss, mellow Rhodes, soft boom bap drums", "Lo-fi beats, nylon guitar loop, vinyl crackle, brushed snare", "Lo-fi jazz, muted trumpet, dusty piano, sleepy bass"]},
  house: {bpm: [116, 128], styles: ["Deep house, warm chords, rolling bass line, four-on-the-floor kick", "French house, filtered disco loop, pumping bass", "Melodic house, wide pads, plucked arpeggio, driving kick"]},
  synthwave: {bpm: [84, 124], styles: ["Synthwave, gated drums, analog bass arpeggio, neon leads", "Dreamy retrowave, wide pads, chorus guitar, slow gated snare", "Dark synthwave, distorted bass, pulsing sequencer, huge toms"]},
  rock: {bpm: [88, 172], styles: ["Indie rock, jangly guitars, driving bass, live drums", "Alternative rock, distorted guitars, pounding drums, soaring chorus", "Soft rock, clean electric guitar, organ, steady backbeat"]},
  folk: {bpm: [72, 126], styles: ["Indie folk, fingerpicked acoustic guitar, upright bass, soft harmonies", "Folk pop, banjo, stomps and claps, glockenspiel", "Country folk, acoustic guitar, fiddle, brushed drums"]},
  jazz: {bpm: [68, 184], styles: ["Swing jazz, walking upright bass, brushed drums, piano trio, muted trumpet", "Bossa nova, nylon guitar, soft shaker, flute", "Smooth jazz, tenor saxophone, electric piano, fretless bass"]},
  funk: {bpm: [92, 120], styles: ["Funk, slap bass, wah guitar, tight horns, syncopated drums", "Disco funk, octave bass, string stabs, four-on-the-floor", "Modern funk, talkbox, squelchy synth bass, crisp claps"]},
  ambient: {bpm: [58, 92], styles: ["Ambient, slow evolving pads, felt piano, distant bells", "Cinematic ambient, warm strings, soft piano, deep drones", "Ambient electronica, granular textures, gentle pulse, airy choir"]},
  electronic: {bpm: [96, 138], styles: ["Electronic, bright saw leads, side-chained pads, crisp electronic drums", "Electropop, glitchy synth plucks, deep synth bass, tight claps"]},
  trap: {bpm: [120, 156], styles: ["Trap, booming 808 bass, rolling hi-hats, dark bells", "Melodic trap, airy pads, sliding 808s, sharp snares"]},
  boombap: {bpm: [82, 98], styles: ["Boom bap, dusty sampled drums, jazz piano loop, upright bass", "Boom bap, crackling vinyl soul sample, hard snare, deep bass"]},
  garage: {bpm: [128, 136], styles: ["UK garage, shuffled two-step drums, warm sub bass, chopped vocal stabs", "Future garage, skippy drums, reese bass, misty pads"]},
  techno: {bpm: [124, 142], styles: ["Techno, relentless kick, hypnotic acid line, metallic percussion", "Melodic techno, brooding arpeggio, rumbling bass, wide pads"]},
  disco: {bpm: [108, 126], styles: ["Disco, four-on-the-floor drums, octave bass, sweeping strings, rhythm guitar", "Nu-disco, filtered guitar loop, analog bass, handclaps"]},
  soul: {bpm: [66, 116], styles: ["Classic soul, Hammond organ, horn section, warm bass, live drums", "Modern soul, wurlitzer, gospel backing vocals, tight rhythm section"]},
  blues: {bpm: [62, 126], styles: ["Electric blues, crying lead guitar, shuffle drums, Hammond organ", "Acoustic blues, slide guitar, foot stomps, harmonica"]},
  metal: {bpm: [96, 184], styles: ["Heavy metal, down-tuned guitars, double kick drums, soaring lead guitar", "Symphonic metal, distorted guitars, orchestra, choir, thunderous drums"]},
  country: {bpm: [78, 136], styles: ["Country, twangy telecaster, pedal steel, acoustic guitar, steady drums", "Modern country, banjo, big drums, wide electric guitars"]},
  latin: {bpm: [86, 126], styles: ["Latin pop, nylon guitar, congas, reggaeton beat, bright brass", "Salsa, piano montuno, timbales, trumpets, tumbao bass"]},
  cinematic: {bpm: [62, 132], styles: ["Epic orchestral, soaring strings, bold brass, thunderous percussion, choir", "Cinematic score, solo piano, swelling strings, deep drums"]},
  guofeng: {bpm: [64, 112], styles: ["Chinese traditional fusion, guzheng, bamboo flute, erhu, modern drums", "Chinese style ballad, pipa, erhu, soft piano, lush strings"]},
  kpop: {bpm: [96, 136], styles: ["K-pop, punchy synth bass, bright synth stabs, tight harmonies, dance drums", "K-pop, funky guitar, trap breakdown, explosive chorus"]},
};
/** Instruments by the name a description uses. */
export const INSTRUMENTS = {
  piano: "piano", epiano: "electric piano", organ: "Hammond organ", aguitar: "acoustic guitar", eguitar: "electric guitar", distorted: "distorted guitar", nylon: "nylon guitar",
  bass: "bass guitar", slapbass: "slap bass", subbass: "sub bass", synth: "synth lead", pad: "synth pads", drums: "live drums", drummachine: "drum machine", percussion: "hand percussion",
  handpan: "handpan", strings: "string section", violin: "violin", cello: "cello", brass: "brass section", sax: "saxophone", trumpet: "trumpet", flute: "flute",
  harp: "harp", bells: "bells", choir: "choir", erhu: "erhu", guzheng: "guzheng", pipa: "pipa", dizi: "bamboo flute",
};
/** Where each vibe lies: from dark (0) to bright (1), and from calm (0) to energetic (1). */
export const VIBES = {
  angry: [.1, .92, "angry and intense"], dramatic: [.32, .76, "dramatic and powerful"], hyped: [.64, .84, "hyped and high-energy"], euphoric: [.92, .92, "euphoric and soaring"],
  anxious: [.1, .55, "anxious and tense"], balanced: [.5, .5, "balanced, easy-going mood"], whimsical: [.74, .56, "whimsical and playful"], joyful: [.94, .6, "joyful and sunny"],
  mysterious: [.28, .38, "moody and mysterious"], chill: [.58, .28, "chill and relaxed"], dreamy: [.88, .26, "dreamy and floating"],
  sad: [.1, .14, "sad and tender"], romantic: [.36, .12, "romantic and intimate"], cozy: [.66, .07, "cozy and warm"],
};
export const VOICES = {any: "", none: "instrumental, no vocals", female: "expressive female vocals", male: "warm male vocals", duet: "male and female duet vocals"};
export const TONES = {any: "", soft: "soft, gentle tone", clear: "clear, bright tone", breathy: "breathy tone", raspy: "raspy tone", powerful: "powerful, belting tone"};
const PITCHES = ["very low register", "low register", "", "high register", "very high register"];
const SPEEDS = ["very slow tempo", "slow tempo", "medium tempo", "fast tempo", "very fast tempo"];
const SUNG = {zh: "sung in Mandarin", en: "sung in English"};
export const STEPS = 5;            // of speed and pitch, the middle one is 2
export const LIMITS = {genre: 6, instrument: 8, tag: 12, subject: 3, line: 1, music: 3};
/** The speeds the dial goes through, in beats per minute. */
export const BPM = {low: 50, high: 200};
/** Keys the way the model's plan writes them, in fifths, so that neighbours on the wheel are related. */
export const ROOTS = ["C", "G", "D", "A", "E", "B", "F#", "C#", "A♭", "E♭", "B♭", "F"];
export const SCALES = ["major", "minor"];
/** How the beat goes: the metre of the plan, what the description says, and its accents, drawn on the button. */
export const RHYTHMS = {
  any: {},
  four: {metre: "4", say: "steady straight 4/4 beat", beats: "3111211131112111"},
  floor: {metre: "4", say: "four-on-the-floor kick", beats: "3010301030103010"},
  swing: {metre: "4", say: "swung, shuffling groove", beats: "300103001030"},
  offbeat: {metre: "4", say: "syncopated, off-beat groove", beats: "3003003000300300"},
  half: {metre: "4", say: "half-time feel, heavy backbeat on three", beats: "3010101020101010"},
  waltz: {metre: "3", say: "3/4 waltz feel", beats: "300100100"},
  six: {metre: "6", say: "6/8 time, swaying triplets", beats: "311211"},
};
const KNOWN = {genre: GENRES, instrument: INSTRUMENTS};
const LONGEST = {genre: 60, instrument: 60, tag: 80, line: 60};

const part = (kind, name, level = .5) => ({kind, name, level});
const g = (name, level) => part("genre", name, level), i = (name, level) => part("instrument", name, level);
/** Places to start from. */
export const PRESETS = {
  lofi: {parts: [g("lofi", .7), g("boombap", .4)], voice: "none", vibe: "chill", tempo: 1},
  citypop: {parts: [g("citypop", .75), i("slapbass", .6), i("epiano")], voice: "female", vibe: "whimsical", tempo: 2},
  joy: {parts: [g("pop", .7), g("disco", .35)], voice: "female", vibe: "joyful", tempo: 3},
  epic: {parts: [g("cinematic", .8), i("choir"), i("brass")], voice: "none", vibe: "dramatic", tempo: 2},
  evening: {parts: [g("folk", .6), g("lofi", .3), i("aguitar", .6)], voice: "male", vibe: "cozy", tempo: 1},
  garage: {parts: [g("garage", .75), i("subbass", .7)], voice: "female", vibe: "euphoric", tempo: 3},
  guofeng: {parts: [g("guofeng", .75), i("guzheng", .6), i("dizi")], voice: "female", vibe: "romantic", tempo: 1},
  handpan: {parts: [g("trap", .55), i("handpan", .75)], voice: "none", vibe: "hyped", tempo: 2},
  night: {parts: [g("synthwave", .75), i("synth", .6)], voice: "male", vibe: "mysterious", tempo: 2},
  soul: {parts: [g("rnb", .7), g("soul", .5), i("epiano", .6)], voice: "duet", vibe: "romantic", tempo: 1},
  rock: {parts: [g("rock", .75), i("eguitar", .7), i("drums", .6)], voice: "male", vibe: "hyped", tempo: 3},
  jazz: {parts: [g("jazz", .75), i("sax", .6), i("piano")], voice: "female", vibe: "cozy", tempo: 1},
  focus: {parts: [g("ambient", .75), i("piano"), i("pad", .6)], voice: "none", vibe: "dreamy", tempo: 0},
};

const words = (locale) => locale === "zh" ? "zh" : "en";
export const emptyMix = (locale) => ({preset: "", parts: [], voice: {type: "any", words: words(locale), pitch: 2, tone: "any"}, vibe: {x: .5, y: .5}, tempo: 2, bpm: null, key: {root: "", scale: ""}, rhythm: "any"});
export function presetMix(name, locale) {
  const {parts, voice, vibe, tempo} = PRESETS[name], [x, y] = VIBES[vibe];
  return {...emptyMix(locale), preset: name, parts: parts.map((one) => ({...one})), voice: {...emptyMix(locale).voice, type: voice}, vibe: {x, y}, tempo};
}

/** A saved mix may come from another version: keep only what this one knows. */
export function readMix(saved, locale) {
  const mix = emptyMix(locale);
  if (!saved || typeof saved !== "object") return mix;
  const level = (value, otherwise) => typeof value === "number" && value >= 0 && value <= 1 ? value : otherwise;
  const step = (value) => Number.isInteger(value) && value >= 0 && value < STEPS ? value : 2;
  const counts = {};
  for (const one of Array.isArray(saved.parts) ? saved.parts : []) {
    if (!one || !Object.hasOwn(LIMITS, one.kind) || typeof one.name !== "string" || !one.name.trim()) continue;
    if (one.kind === "subject" && !SUBJECTS.includes(one.name)) continue;
    if (one.kind === "music" && typeof one.title !== "string") continue;
    if ((counts[one.kind] = (counts[one.kind] || 0) + 1) > LIMITS[one.kind] || mix.parts.some((other) => same(one, other))) continue;
    const kept = part(one.kind, one.name.slice(0, LONGEST[one.kind]), level(one.level, .5));
    if (one.kind === "music") Object.assign(kept, {title: one.title, list: one.list === true});
    mix.parts.push(kept);
  }
  const voice = saved.voice || {}, vibe = saved.vibe || {};
  mix.voice = {type: Object.hasOwn(VOICES, voice.type) ? voice.type : "any", words: Object.hasOwn(WORDS, voice.words) ? voice.words : mix.voice.words, pitch: step(voice.pitch), tone: Object.hasOwn(TONES, voice.tone) ? voice.tone : "any"};
  mix.vibe = {x: level(vibe.x, .5), y: level(vibe.y, .5)};
  mix.tempo = step(saved.tempo);
  mix.bpm = Number.isInteger(saved.bpm) && saved.bpm >= BPM.low && saved.bpm <= BPM.high ? saved.bpm : null;
  mix.key = {root: ROOTS.includes(saved.key?.root) ? saved.key.root : "", scale: SCALES.includes(saved.key?.scale) ? saved.key.scale : ""};
  mix.rhythm = Object.hasOwn(RHYTHMS, saved.rhythm) ? saved.rhythm : "any";
  mix.preset = Object.hasOwn(PRESETS, saved.preset) ? saved.preset : "";
  return mix;
}

export const same = (a, b) => a.kind === b.kind && a.name.toLowerCase() === b.name.toLowerCase();
export const known = (one) => Object.hasOwn(KNOWN[one.kind] || {}, one.name);
export const vibeAt = ({x, y}) => Object.keys(VIBES).reduce((best, name) => {
  const far = (key) => Math.hypot(VIBES[key][0] - x, VIBES[key][1] - y);
  return far(name) < far(best) ? name : best;
});
/** How much of a song is taken: its style, its words as well, or its melody too. */
export const useOf = (level) => level < .4 ? "inspired" : level < .75 ? "loose" : "cover";

/** The speed and the key as settings with a name: "3" is a step, "128 BPM" a number; "A minor", "minor" or "any". */
export const tempoOf = ({tempo, bpm}) => ({kind: "tempo", name: bpm ? `${bpm} BPM` : String(tempo)});
export const keyOf = ({key: {root, scale}}) => ({kind: "key", name: [root, scale].filter(Boolean).join(" ") || "any"});
/** The usual speeds of the genre that leads, and where a step lies among them. */
export function usualBpm(mix) {
  const [lead] = mix.parts.filter((one) => one.kind === "genre").sort((a, b) => b.level - a.level);
  const [low, high] = (Object.hasOwn(GENRES, lead?.name ?? "") ? GENRES[lead.name].bpm : null) || [68, 150];
  return {low, high, lead: lead?.name ?? "", at: Math.round(low + (high - low) * mix.tempo / (STEPS - 1))};
}

/** What differs between two mixes, as [verb, part or setting], what was added first. */
export function changes(before, after) {
  const out = [];
  for (const one of after.parts) if (!before.parts.some((old) => same(old, one))) out.push(["add", one]);
  for (const one of before.parts) if (!after.parts.some((now) => same(now, one))) out.push(["remove", one]);
  for (const one of after.parts) {
    const old = before.parts.find((item) => same(item, one));
    if (old && Math.abs(old.level - one.level) > .004) out.push([one.level > old.level ? "raise" : "lower", one]);
  }
  if (["type", "words", "pitch", "tone"].some((key) => before.voice[key] !== after.voice[key])) out.push(["change", {kind: "voice", name: after.voice.type}]);
  if (before.vibe.x !== after.vibe.x || before.vibe.y !== after.vibe.y) out.push(["change", {kind: "vibe", name: vibeAt(after.vibe)}]);
  if (before.tempo !== after.tempo || before.bpm !== after.bpm) out.push(["change", tempoOf(after)]);
  if (before.key.root !== after.key.root || before.key.scale !== after.key.scale) out.push(["change", keyOf(after)]);
  if (before.rhythm !== after.rhythm) out.push(["change", {kind: "rhythm", name: after.rhythm}]);
  return out;
}

const weigh = (name, level) => level < .25 ? `a subtle hint of ${name}` : level < .6 ? name : level < .85 ? `prominent ${name}` : `${name} front and center throughout`;
const upTo = (text, longest) => text.length <= longest ? text : text.slice(0, longest).replace(/[,.;\s]+\S*$/, "");

/**
 * One song. `past` are the recipes before it, the latest last. `source` is the library song this
 * one is made from, if the mix has music: {title, caption, lyrics, abc, seconds, level}.
 */
export function recipe(mix, seed, past = [], source = null) {
  const roll = dice(seed), pick = (list) => list[Math.floor(roll() * list.length)];
  const fresh = (list, used) => { const left = list.filter((item) => !used.includes(item)); return left.length ? left : list; };
  const by = (kind) => mix.parts.filter((one) => one.kind === kind).sort((a, b) => b.level - a.level);
  const use = source ? useOf(source.level) : null, sung = mix.voice.type !== "none";
  // The strongest genre leads. Equals take turns, so a mix of two does not always sound the same.
  const genres = by("genre"), last = past.at(-1);
  const strongest = genres.filter((one) => one.level === genres[0].level).map((one) => one.name);
  const lead = genres.length ? pick(fresh(strongest, last ? [last.genre] : [])) : source?.caption ? null : pick(fresh(Object.keys(GENRES), past.map((song) => song.genre)));
  const listed = Object.hasOwn(GENRES, lead ?? "") ? GENRES[lead] : null;
  const usedStyles = past.filter((song) => song.genre === lead).slice(-1).map((song) => song.style);
  const style = listed ? pick(fresh(listed.styles.map((_, index) => index), usedStyles)) : null;
  const level = genres.find((one) => one.name === lead)?.level ?? .5;
  const base = lead == null ? null : listed ? listed.styles[style] : lead;
  const [low, high] = listed?.bpm || [68, 150];
  // A cover keeps the time and the key of its score.
  const scored = use === "cover" && Boolean(source.abc);
  const bpm = scored ? null : mix.bpm ?? Math.round(low + (high - low) * Math.min(1, Math.max(0, mix.tempo / (STEPS - 1) + (roll() - .5) * .1)));
  const rhythm = scored ? {} : RHYTHMS[mix.rhythm];
  // A key half chosen leaves the other half open: any root in minor, or A in either.
  const wantsKey = !scored && (mix.key.root || mix.key.scale);
  const keyscale = wantsKey ? `${mix.key.root || pick(ROOTS)} ${mix.key.scale || pick(SCALES)}` : null;
  const speed = mix.bpm ? SPEEDS[[70, 92, 122, 150].filter((limit) => mix.bpm >= limit).length] : SPEEDS[mix.tempo];
  const title = (name) => (Object.hasOwn(GENRES, name) ? GENRES[name].styles[0].split(",")[0] : name);
  const caption = [
    base && (level >= .85 ? `Pure ${base}` : base),
    ...genres.filter((one) => one.name !== lead).map((one) => one.level < .25 ? `a subtle hint of ${title(one.name)}` : one.level < .6 ? `a touch of ${title(one.name)}` : `strong ${title(one.name)} influence`),
    ...by("instrument").map((one) => weigh(Object.hasOwn(INSTRUMENTS, one.name) ? INSTRUMENTS[one.name] : one.name, one.level)),
    ...by("tag").map((one) => weigh(one.name, one.level)),
    source?.caption && !(use === "cover" && base) && (base ? `in the spirit of: ${upTo(source.caption, 220)}` : upTo(source.caption, 500)),
    VIBES[vibeAt(mix.vibe)][2], mix.vibe.y < .3 ? "gentle, sparse arrangement" : mix.vibe.y < .7 ? "steady groove" : "energetic, full arrangement",
    VOICES[mix.voice.type], sung && PITCHES[mix.voice.pitch], sung && TONES[mix.voice.tone],
    sung && !(source?.lyrics && use !== "inspired") && SUNG[mix.voice.words], rhythm.say, keyscale && `in ${keyscale}`, bpm && `${speed}, ${bpm} BPM`,
  ].filter(Boolean).join(", ");
  const subjects = by("subject").map((one) => one.name), chosen = subjects.length ? subjects : SUBJECTS;
  const subject = sung ? pick(fresh(chosen, past.slice(-Math.min(3, chosen.length - 1) || past.length).map((song) => song.subject))) : null;
  const written = () => writeLyrics(mix.voice.words, subject, roll, by("line")[0]?.name, past.map((song) => song.lyrics));
  const lyrics = !sung ? "" : source?.lyrics && use !== "inspired" ? source.lyrics : written();
  return {
    seed, genre: lead, style, subject, bpm, caption, lyrics, use,
    // What was chosen exactly goes into the song's plan, not only into its description.
    plan: scored ? {} : {...(mix.bpm ? {bpm} : {}), ...(keyscale ? {keyscale} : {}), ...(rhythm.metre ? {timesignature: rhythm.metre} : {})},
    ...(use === "cover" && source.abc ? {score: source.abc, duration: source.seconds} : {}),
    moods: [vibeAt(mix.vibe)],
  };
}
