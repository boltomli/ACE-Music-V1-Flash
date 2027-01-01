// The generation settings: which options a model has, within what limits, and what it starts with.
//
// A row of the window in index.html names its option in `data-has`. A new model is an entry in
// MODELS; a new option is a row there and its name in the entries of the models that have it.
// Models of audio.cpp say themselves what they take, and get their rows from `audioRows`.

const seconds = (min, max, step = 1) => ({min, max, step});
// Whole songs take -1 for a length of the model's choice, as their own programs do.
const whole = (min, max) => ({duration: {...seconds(-1, max), auto: true}, seed: {}, max_duration: seconds(min, max)});

const MODELS = {
  flash: {
    output: {}, duration: seconds(0.08, 600, 0.01), streaming: {on: true},
    plan: {}, bpm: {}, keyscale: {}, timesignature: {}, language: {},
    sampler: {}, steps: {}, cfg_scale: {}, redo: {},
    seed: {}, concurrency: {}, max_duration: seconds(0.08, 600, 0.01), score_batch: {}, sampling: {},
  },
  "ace-step-1.5": {...whole(10, 600), streaming: {on: false}, bpm: {}, keyscale: {}, timesignature: {}, think: {}},
  "ace-step-1.0": whole(10, 240),
  yue2: {...whole(1, 360), yue2_cot: {}},
  // The service draws its own seed. A song waits its turn there, so what there is of it plays at once.
  "acemusic-api": {duration: whole(10, 360).duration, streaming: {on: true}},
};

/** The options of the model that is loaded, by name, each with its limits. */
export function modelOptions(info) {
  const model = info?.model || "flash";
  if (model === "audiocpp") {
    const {duration, seed} = whole(1, info.duration_max || 600);
    return {
      seed,
      ...info.supports_duration && {duration: {...duration, first: info.duration_default}},
      ...info.streaming === true && {streaming: {on: false}},
    };
  }
  const options = {...MODELS[model]};
  // What the program it runs in cannot do is not offered.
  if (model !== "flash" && info.streaming !== true) delete options.streaming;
  if (info?.audio_backend === "pytorch") delete options.cfg_scale;
  if (options.steps && info?.hissyfilter) options.hissyfilter = {};
  return options;
}

// Where an option of an audio.cpp model stands and what it is called. Those that say what is
// spoken or heard are part of the form; one that is not known here goes with the advanced ones.
const AUDIO = {
  voice_id: ["form", "task.voice"], instruct: ["form", "create.tone"], speed: ["form", "task.speed"],
  language: ["form", "meta.language"], negative_prompt: ["form", "task.negative"],
  generate_score: ["result", "task.score"], enable_thinking: ["plan", "task.thinking"],
  num_inference_steps: ["sound", "task.steps"], num_steps: ["sound", "task.steps"],
  guidance_scale: ["sound", "compose.cfg"], sampler_mode: ["sound", "compose.sampler"],
  temperature: ["more", "sampling.temperature"], top_k: ["more", "sampling.top_k"], loop_depth: ["more", "settings.loop_depth"],
  stream_chunk_policy: ["more", "task.window"], stream_frames_per_event: ["more", "task.frames"],
};

// Where the tone is made of words that only the model knows, they are chosen: a list for each group
// of them, by its name, and what a word is called here.
const WORDS = {
  voice: "task.voice", female: "spin.voice.female", male: "spin.voice.male",
  age: "task.age", child: "task.age.child", teenager: "task.age.teenager", "young adult": "task.age.young",
  "middle-aged": "task.age.middle", elderly: "task.age.elderly",
  pitch: "spin.pitch", "very low pitch": "spin.pitch.0", "low pitch": "spin.pitch.1", "moderate pitch": "spin.pitch.2",
  "high pitch": "spin.pitch.3", "very high pitch": "spin.pitch.4",
  delivery: "create.tone", whisper: "task.whisper", accent: "task.accent",
};
const ACCENTS = {
  "american accent": "en-US", "british accent": "en-GB", "australian accent": "en-AU", "canadian accent": "en-CA", "indian accent": "en-IN",
  "chinese accent": "zh", "japanese accent": "ja", "korean accent": "ko", "portuguese accent": "pt", "russian accent": "ru",
};
/** What a word of a model is called; the dialects of Chinese keep their own names. */
export function wordName(word, t, language) {
  if (WORDS[word]) return t(WORDS[word]);
  return ACCENTS[word] ? new Intl.DisplayNames(language, {type: "language"}).of(ACCENTS[word]) : word;
}

/** The rows for the fields a model of audio.cpp offers. */
export function audioRows(fields) {
  return Object.entries(fields || {}).flatMap(([key, spec]) => {
    const [group, label] = AUDIO[key] || ["more", ""];
    if (spec.words) return Object.entries(spec.words).map(([name, values]) => ({key, spec: {type: "word", values}, group, label: WORDS[name], name}));
    return {key, spec, group, label, name: key.replaceAll("_", " ")};
  });
}

/** Whether a field holds something else than the model starts with. */
export function changed(field, first) {
  if (field.type === "radio") return field.checked && !field.defaultChecked;
  if (field.type === "checkbox") return field.checked !== Boolean(first);
  return field.value.trim() !== String(first ?? "");
}
