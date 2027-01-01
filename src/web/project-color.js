// The colors of a clip: its adjustments, the filters, and the color that is taken out of a picture.
// A clip and an effect over the whole picture are drawn with the same lines of a shader.

/** The adjustments as the panel shows them. */
export const ADJUST = {
  tones: ["warmth", "tint", "color"],
  lights: ["bright", "contrast", "highlights", "shadows"],
  finish: ["sharpen", "grain", "faded", "vignette"],
};
/** The least, the most and the usual value of each. The first three were there before the others and are factors. */
export const ADJUSTED = {
  bright: [0, 2, 1], contrast: [0, 2, 1], color: [0, 2, 1], warmth: [-1, 1, 0], tint: [-1, 1, 0], highlights: [-1, 1, 0], shadows: [-1, 1, 0],
  sharpen: [0, 1, 0], grain: [0, 1, 0], faded: [0, 1, 0], vignette: [-1, 1, 0],
};

/**
 * The filters, in the order of the shelf. `s` is how much color stays; then each of red, green and
 * blue is bent by `b`, multiplied by `g`, and lifted by `l` where it is dark; `c` is the contrast.
 */
export const FILTERS = {
  clear: {s: 1.12, c: 1.14, g: [1.02, 1.02, 1.03]},
  airy: {s: 0.95, c: 0.94, b: [0.86, 0.86, 0.84], g: [1.03, 1.04, 1.06], l: [0.05, 0.055, 0.07]},
  vivid: {s: 1.38, c: 1.1},
  sunny: {s: 1.08, c: 1.04, b: [0.94, 1, 1.06], g: [1.08, 1, 0.86], l: [0.03, 0.01, 0]},
  cream: {s: 0.84, c: 0.94, b: [0.9, 0.92, 0.95], g: [1.05, 1, 0.9], l: [0.05, 0.045, 0.03]},
  rose: {s: 0.95, c: 0.98, b: [0.92, 1, 0.97], g: [1.06, 0.97, 1], l: [0.05, 0.02, 0.04]},
  cold: {s: 0.95, c: 1.05, b: [1.04, 1, 0.94], g: [0.92, 1, 1.1], l: [0, 0.01, 0.04]},
  forest: {s: 0.92, c: 1.06, g: [0.95, 1.04, 0.86], l: [0, 0.03, 0.02]},
  teal: {s: 1.1, c: 1.1, g: [1.1, 1, 0.86], l: [-0.03, 0.03, 0.07]},
  dusk: {s: 1.08, c: 1.06, g: [1.12, 0.9, 0.84], l: [0.05, 0, 0.09]},
  night: {s: 0.72, c: 1.12, b: [1.2, 1.12, 1], g: [0.72, 0.86, 1.08], l: [0, 0.01, 0.06]},
  neon: {s: 1.3, c: 1.14, g: [1.04, 0.9, 1.14], l: [0.05, -0.01, 0.12]},
  cinema: {s: 0.88, c: 1.06, b: [0.97, 1, 1.02], g: [1.03, 1, 0.93], l: [0.03, 0.04, 0.05]},
  retro: {s: 0.8, c: 1.02, b: [0.92, 1, 1.1], g: [1.08, 0.98, 0.78], l: [0.07, 0.03, 0.06]},
  washed: {s: 0.72, c: 0.86, g: [0.98, 0.97, 0.94], l: [0.07, 0.07, 0.09]},
  sepia: {s: 0, c: 1.02, g: [1.06, 0.92, 0.7], l: [0.06, 0.03, 0.01]},
  grey: {s: 0, c: 1.08},
  noir: {s: 0, c: 1.5, b: [1.12, 1.12, 1.12]},
};
/** How strong a filter is at first. */
export const FILTERED = 0.8;
/** A color that is taken out, as it is at first. */
export const newChroma = (color = "#00ff00") => ({color, strength: 0.4, feather: 0.1, shadow: 0});

/** What of a clip its colors are made of; `value` gives one of its adjustments at the time that is drawn. */
export function gradeOf(clip, value) {
  const [bright, contrast, color, warmth, tint, highlights, shadows, sharpen, grain, faded, vignette] = Object.keys(ADJUSTED).map((name) => value(name, ADJUSTED[name][2]));
  return {light: [bright, contrast, color], tone: [warmth, tint, highlights, shadows], finish: [sharpen, grain, faded, vignette], filter: clip.filter};
}

/** Part of a fragment shader. `p` is a place of the picture from 0 to 1, `ratio` its shape and `pixel` one of the frame. */
export const GRADE = `
uniform vec3 uLight; uniform vec4 uTone, uFinish, uGain, uLift, uBend; uniform float uTick;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float grey(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec3 graded(vec3 c, vec2 p, float ratio, vec2 pixel, float unit) {
  if (uGain.w > 0.) {
    vec3 o = pow(max(mix(vec3(grey(c)), c, uBend.w), 0.), uBend.xyz) * uGain.xyz;
    o += uLift.xyz * (1. - o);
    c = mix(c, clamp((o - .5) * uLift.w + .5, 0., 1.), uGain.w);
  }
  if (uTone != vec4(0)) {
    vec3 white = vec3(1. + .28 * uTone.x + .1 * uTone.y, 1. + .03 * uTone.x - .2 * uTone.y, 1. - .32 * uTone.x + .1 * uTone.y);
    c *= white / grey(white);
    // The dark parts and the bright ones move by a curve that stays the right way up.
    float l = clamp(grey(c), 0., 1.), d = 1. - l;
    float to = l + uTone.w * (uTone.w > 0. ? 2.2 : .9) * l * d * d + uTone.z * (uTone.z > 0. ? .95 * l * l * d : .28 * l * l * l);
    c *= to / max(l, 1e-3);
  }
  c = (c * uLight.x - .5) * uLight.y + .5;
  c = mix(vec3(grey(c)), c, uLight.z);
  if (uFinish.yzw != vec3(0)) {
    c = mix(c, mix(vec3(grey(c)), c, .82) * .8 + .13, uFinish.z);
    float far = smoothstep(.35, 1.05, length((p - .5) * vec2(min(ratio, 1.3), 1.) * 1.35));
    c = uFinish.w > 0. ? c * (1. - uFinish.w * far) : mix(c, vec3(1), -uFinish.w * far);
    if (uFinish.y > 0.) c += (hash(floor(pixel / max(1., 1.6 * unit)) + uTick * 7.1) - .5) * .32 * uFinish.y * (1. - .6 * grey(clamp(c, 0., 1.)));
  }
  return clamp(c, 0., 1.);
}`;
export const GRADE_NAMES = ["uLight", "uTone", "uFinish", "uGain", "uLift", "uBend", "uTick"];

const ONE = [1, 1, 1], NONE = [0, 0, 0];
/** Give a program the colors of a clip; `dim` darkens them, `seconds` moves the grain. */
export function setGrade(gl, at, {light = ONE, tone = [0, 0, 0, 0], finish = [0, 0, 0, 0], filter = null}, seconds = 0, dim = 1) {
  const look = FILTERS[filter?.id], {s = 1, c = 1, b = ONE, g = ONE, l = NONE} = look || {};
  gl.uniform3f(at.uLight, light[0] * dim, light[1], light[2]);
  gl.uniform4f(at.uTone, ...tone); gl.uniform4f(at.uFinish, ...finish);
  gl.uniform4f(at.uGain, ...g, look ? filter.amount ?? FILTERED : 0); gl.uniform4f(at.uLift, ...l, c); gl.uniform4f(at.uBend, ...b, s);
  gl.uniform1f(at.uTick, Math.floor(seconds * 24));
}

/**
 * Part of a fragment shader: how much of a pixel stays when a color is taken out. Colors are
 * compared by their hue and how full they are, so that a wall with uneven light goes as a whole.
 */
export const CHROMA = `
uniform vec4 uKey; uniform vec3 uKeyLook;
vec2 hueOf(vec3 c) { return vec2(-.1146 * c.r - .3854 * c.g + .5 * c.b, .5 * c.r - .4542 * c.g - .0458 * c.b) / max(max(c.r, max(c.g, c.b)), .12); }
float keyed(inout vec3 c) {
  float far = distance(hueOf(c), hueOf(uKey.rgb)), least = uKeyLook.x * .62, soft = .02 + uKeyLook.y * .3;
  float stays = smoothstep(least, least + soft, far), shade = uKeyLook.z * (1. - stays) * clamp(1. - grey(c) / max(grey(uKey.rgb), 1e-3), 0., 1.);
  // What is left near its color has caught some of its light.
  c = mix(vec3(grey(c)), c, smoothstep(least, least + soft + .14, far));
  float seen = max(stays, shade);
  c *= stays / max(seen, 1e-4);
  return seen;
}`;
export const CHROMA_NAMES = ["uKey", "uKeyLook"];
export function setChroma(gl, at, chroma) {
  const color = parseInt((chroma?.color || "#000000").slice(1), 16);
  gl.uniform4f(at.uKey, (color >> 16) / 255, (color >> 8 & 255) / 255, (color & 255) / 255, chroma ? 1 : 0);
  gl.uniform3f(at.uKeyLook, chroma?.strength ?? 0, chroma?.feather ?? 0, chroma?.shadow ?? 0);
}
