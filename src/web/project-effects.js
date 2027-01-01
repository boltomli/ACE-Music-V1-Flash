// What changes a picture that is there already: the effects, which lie on tracks of their own and
// change everything under them, the masks of single clips, and the ways a layer mixes with those below.
import {FILTERS, GRADE, GRADE_NAMES, setGrade} from "/project-color.js";

/** The effects, in the order of the shelf. `plain` ones have no strength; `beat` ones move to the song at first. */
export const EFFECTS = [
  {id: "grade", plain: true}, {id: "blur"}, {id: "mosaic"}, {id: "glow"}, {id: "sharpen"}, {id: "vignette"}, {id: "mono"},
  {id: "negative", plain: true}, {id: "film"}, {id: "vhs"}, {id: "leak"}, {id: "halftone"}, {id: "split"}, {id: "glitch"},
  {id: "shake", beat: true}, {id: "pulse", beat: true}, {id: "flash", beat: true}, {id: "radial"}, {id: "wave"}, {id: "mirror", plain: true}, {id: "kaleido"},
];
export const effectOf = (id) => EFFECTS.find((effect) => effect.id === id);
export const MASKS = ["linear", "band", "circle", "box", "heart", "star", "pen"];
export const BLENDS = ["normal", "screen", "add", "lighten", "multiply", "darken", "overlay", "soft", "difference"];

/**
 * A mask as it is at first. x and y are its middle, in parts of the clip from the clip's middle;
 * w and h are parts of the clip's shorter side, so that a circle is round. The shape of the
 * pen has `points` in the same measure, [x, y] or [x, y, arm in, arm out], and w and h stretch it.
 */
export const newMask = (shape) => shape === "pen" ? {shape, x: 0, y: 0, w: 1, h: 1, angle: 0, feather: 0, round: 0, invert: false, points: [], closed: false} : ({shape, x: 0, y: 0, w: shape === "box" ? 1 : 0.7, h: shape === "band" ? 0.4 : shape === "box" ? 0.6 : 0.7, angle: 0, feather: 0, round: 0, invert: false});

const CORNERS = 80;                    // of the shape as the graphics card gets it
/** A place on the line from one point of the pen to the next. */
export function bent(a, b, t) {
  const [ax, ay, , , aox = 0, aoy = 0] = a, [bx, by, bix = 0, biy = 0] = b, s = 1 - t, w = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
  return [w[0] * ax + w[1] * (ax + aox) + w[2] * (bx + bix) + w[3] * bx, w[0] * ay + w[1] * (ay + aoy) + w[2] * (by + biy) + w[3] * by];
}
/** The shape of the pen as corners alone. */
export function cornersOf(points) {
  const round = points.map((one, i) => { const next = points[(i + 1) % points.length]; return Boolean(one[4] || one[5] || next[2] || next[3]); }), count = round.filter(Boolean).length;
  const steps = count ? Math.max(1, Math.min(24, Math.floor((CORNERS - points.length) / count) + 1)) : 1;
  return points.flatMap((one, i) => round[i] ? Array.from({length: steps}, (_, k) => bent(one, points[(i + 1) % points.length], k / steps)) : [[one[0], one[1]]]).slice(0, CORNERS);
}

/** Part of a fragment shader: how much of a clip a mask shows at a pixel of the frame. */
export const MASK = `
uniform int uMask; uniform vec4 uMaskBox; uniform vec2 uMaskTurn; uniform vec4 uMaskAt; uniform vec3 uMaskLook; uniform int uMaskCount; uniform vec2 uMaskPath[80];
vec2 back(vec2 p, float a) { float s = sin(a), c = cos(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }
float heart(vec2 p) {
  p.x = abs(p.x);
  if (p.y + p.x > 1.) return length(p - vec2(.25, .75)) - .35355;
  vec2 a = p - vec2(0., 1.), b = p - .5 * max(p.x + p.y, 0.);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}
float star(vec2 p) {
  const vec2 k1 = vec2(.809016994375, -.587785252292), k2 = vec2(-.809016994375, -.587785252292);
  p.x = abs(p.x); p -= 2. * max(dot(k1, p), 0.) * k1; p -= 2. * max(dot(k2, p), 0.) * k2;
  p.x = abs(p.x); p.y -= 1.;
  vec2 ba = .45 * vec2(-k1.y, k1.x) - vec2(0., 1.);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0., 1.);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
float drawn(vec2 p, vec2 r) {
  float d = 1e9; bool inside = false; vec2 b = uMaskPath[uMaskCount - 1] * r;
  for (int i = 0; i < uMaskCount; i++) {
    vec2 a = uMaskPath[i] * r, e = b - a, w = p - a, q = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-9), 0., 1.);
    d = min(d, dot(q, q));
    if ((a.y > p.y) != (b.y > p.y) && p.x < e.x * w.y / e.y + a.x) inside = !inside;
    b = a;
  }
  return inside ? -sqrt(d) : sqrt(d);
}
float masked(vec2 pixel) {
  if (uMask == 0) return 1.;
  float side = max(1., min(uMaskBox.z, uMaskBox.w)), d;
  vec2 p = back((back(pixel - uMaskBox.xy, uMaskTurn.x) - uMaskAt.xy * uMaskBox.zw) / side, uMaskTurn.y), r = max(uMaskAt.zw * .5, vec2(.002));
  if (uMask == 1) d = p.y;
  else if (uMask == 2) d = abs(p.y) - r.y;
  else if (uMask == 3) { float a = length(p / r), b = length(p / (r * r)); d = b > 0. ? a * (a - 1.) / b : -min(r.x, r.y); }
  else if (uMask == 4) { float o = uMaskLook.y * min(r.x, r.y); vec2 q = abs(p) - r + o; d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - o; }
  else if (uMask == 5) d = heart(vec2(p.x / r.x * .604, .55 - p.y / r.y * .55)) * min(r.x, r.y) / .6;
  else if (uMask == 7) d = drawn(p, uMaskAt.zw);
  else d = star(p / r * vec2(1., -1.)) * min(r.x, r.y);
  float soft = max(uMaskLook.x * .5, .75 / side), seen = 1. - smoothstep(-soft, soft, d);
  return uMaskLook.z > .5 ? 1. - seen : seen;
}`;
export const MASK_NAMES = ["uMask", "uMaskBox", "uMaskTurn", "uMaskAt", "uMaskLook", "uMaskCount", "uMaskPath"];

/** Give a program the mask of a clip that lies in `box`. */
export function setMask(gl, at, mask, box) {
  // A shape that is not closed yet hides nothing.
  if (mask?.shape === "pen" && (!mask.closed || mask.points.length < 3)) mask = null;
  gl.uniform1i(at.uMask, mask ? MASKS.indexOf(mask.shape) + 1 : 0);
  if (!mask) return;
  gl.uniform4f(at.uMaskBox, box.x, box.y, box.width, box.height);
  gl.uniform2f(at.uMaskTurn, box.angle || 0, (mask.angle || 0) * Math.PI / 180);
  gl.uniform4f(at.uMaskAt, mask.x || 0, mask.y || 0, mask.w ?? 0.7, mask.h ?? 0.7);
  if (mask.shape === "pen") { const corners = cornersOf(mask.points); gl.uniform1i(at.uMaskCount, corners.length); gl.uniform2fv(at.uMaskPath, new Float32Array(corners.flat())); }
  gl.uniform3f(at.uMaskLook, mask.feather || 0, mask.round || 0, mask.invert ? 1 : 0);
}

const VERTEX = `#version 300 es
out vec2 vPlace;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vPlace = q; gl_Position = vec4(q.x * 2. - 1., 1. - q.y * 2., 0, 1); }`;
// A place is from 0 to 1 with 0 at the top left; what lies below is stored with its first line at the bottom.
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uBelow; uniform int uKind; uniform vec2 uFrame; uniform float uAmount, uShown, uTime, uBeat;
in vec2 vPlace; out vec4 color;
${MASK}
${GRADE}
// Inside a compound clip the picture below can be clear: "seen" is how much of it is there where it was read last.
float seen;
vec3 at(vec2 p) { p = 1. - abs(1. - abs(p)); vec4 c = textureLod(uBelow, vec2(p.x, 1. - p.y), 0.); seen = max(seen, c.a); return c.a > 0. ? c.rgb / c.a : c.rgb; }
vec3 soft(vec2 p, float radius) {
  float lod = max(0., log2(radius / 3.)), sum = 0.; vec4 all = vec4(0);
  for (int i = 0; i < 32; i++) {
    float r = sqrt((float(i) + .5) / 32.), a = float(i) * 2.39996, w = exp(-2. * r * r);
    vec2 q = p + vec2(cos(a), sin(a)) * r * radius / uFrame; q = 1. - abs(1. - abs(q));
    all += textureLod(uBelow, vec2(q.x, 1. - q.y), lod) * w; sum += w;
  }
  all /= sum; seen = all.a;
  return all.a > 0. ? all.rgb / all.a : all.rgb;
}
void main() {
  vec2 p = vPlace, mid = p - .5; float a = uAmount, unit = uFrame.y / 1080., ratio = uFrame.x / uFrame.y, tick = floor(uTime * 12.), shown = uShown;
  // The ones that move or soften the picture come on by their strength; the others are laid over it.
  if (uKind == 1 || uKind == 3 || uKind == 4 || uKind == 5 || (uKind >= 12 && uKind <= 18)) { a *= shown; shown = 1.; }
  seen = 0.; vec3 was = at(p), c = was; float solid = seen; seen = -1.;
  if (uKind == 1) c = a > .001 ? soft(p, max(.5, a * a * 160. * unit)) : was;
  else if (uKind == 2) { vec2 cell = max(2., (6. + a * 110.) * unit) / uFrame; c = at((floor(mid / cell) + .5) * cell + .5); }
  else if (uKind == 3) { vec3 g = soft(p, (24. + 60. * a) * unit); g *= smoothstep(.25, .9, grey(g)) * seen; seen = max(solid, min(1., grey(g) * a * 1.7)); c = 1. - (1. - was) * (1. - clamp(g * a * 1.7, 0., 1.)); }
  else if (uKind == 4) { vec2 e = max(1., 1.4 * unit) / uFrame; c = was + (was * 4. - at(p + vec2(e.x, 0)) - at(p - vec2(e.x, 0)) - at(p + vec2(0, e.y)) - at(p - vec2(0, e.y))) * a * 1.5; seen = solid; }
  else if (uKind == 5) c = was * (1. - a * smoothstep(.35, 1.05, length(mid * vec2(min(ratio, 1.3), 1.) * 1.35)));
  else if (uKind == 6) c = mix(was, vec3(grey(was)), min(1., a * 1.25));
  else if (uKind == 7) c = 1. - was;
  else if (uKind == 8) {
    float g = hash(floor(p * uFrame / max(1., 1.6 * unit)) + tick * 7.1) - .5, line = step(.985, hash(vec2(floor(p.x * 240.), floor(uTime * 6.)))) * hash(vec2(tick, 2.));
    c = mix(was, vec3(grey(was)) * vec3(1.08, .96, .78), .75 * a);
    c = c * (1. + (hash(vec2(tick, 1.)) - .5) * .22 * a) + g * .3 * a + line * .3 * a;
    c *= 1. - a * .8 * smoothstep(.4, 1.1, length(mid * 1.5));
  }
  else if (uKind == 9) {
    float row = floor(p.y * 270.), sway = (hash(vec2(row, tick)) - .5) * .004 + sin(p.y * 9. + uTime * 2.) * .0015, band = smoothstep(.06, 0., abs(fract(p.y - uTime * .13) - .5));
    vec2 q = p + vec2((sway + band * (hash(vec2(row, tick)) - .5) * .05) * a, 0); float d = .006 * a;
    c = vec3(at(q + vec2(d, 0)).r, at(q).g, at(q - vec2(d, 0)).b);
    c = mix(c, vec3(grey(c)), .25 * a) * (1. - .22 * a * step(.5, fract(p.y * 270.))) + (hash(p * uFrame + tick) - .5) * .16 * a + band * .05 * a;
  }
  else if (uKind == 10) {
    float one = exp(-3.2 * length(mid * vec2(ratio, 1.) - vec2(ratio * .5 * sin(uTime * .5), -.45 + .15 * cos(uTime * .7)))), two = exp(-4. * length(mid * vec2(ratio, 1.) - vec2(-ratio * .45, .3 * sin(uTime * .37))));
    c = 1. - (1. - was) * (1. - clamp((one * vec3(1., .45, .12) + two * vec3(1., .2, .35)) * a * 1.5, 0., 1.));
  }
  else if (uKind == 11) {
    float cell = (5. + 16. * a) * unit; vec2 q = back(p * uFrame, .5236) / cell, o = (floor(q) + .5) * cell; vec3 dot_ = at(back(o, -.5236) / uFrame);
    float r = sqrt(1. - grey(dot_)) * .72; c = mix(dot_ * .75, vec3(.97, .96, .92), smoothstep(r - .08, r + .08, length(fract(q) - .5)));
  }
  else if (uKind == 12) { vec2 d = mid * .06 * a + vec2(.004 * a, 0); c = vec3(at(p + d).r, was.g, at(p - d).b); }
  else if (uKind == 13) {
    float row = floor(p.y * (8. + 18. * hash(vec2(tick, 3.)))), on = step(1. - .45 * a, hash(vec2(row, tick))), by = (hash(vec2(tick, row)) - .5) * .3 * a * on, d = .012 * a * (on + .3);
    c = vec3(at(p + vec2(by + d, 0)).r, at(p + vec2(by, 0)).g, at(p + vec2(by - d, 0)).b);
  }
  else if (uKind == 14) { float f = floor(uTime * 24.), k = a * (.2 + uBeat); vec2 by = (vec2(hash(vec2(f, 1.)), hash(vec2(f, 5.))) - .5) * .07 * k; c = at(mid / (1. + .07 * k) + .5 + by); }
  else if (uKind == 15) c = at(mid / (1. + .3 * a * uBeat) + .5);
  else if (uKind == 16) c = was + a * uBeat * (1.05 - was);
  else if (uKind == 17) { vec3 all = vec3(0); float jitter = hash(p * uFrame) - .5, there = 0.; for (int i = 0; i < 20; i++) { seen = 0.; vec3 one = at(.5 + mid * (1. - (float(i) + jitter) / 20. * .35 * a)); all += one * seen; there += seen; } c = all / max(there, 1e-4); seen = there / 20.; }
  else if (uKind == 18) c = at(p + vec2(sin(p.y * 14. + uTime * 3.), cos(p.x * 14. * ratio + uTime * 2.4)) * .025 * a);
  else if (uKind == 19) c = at(vec2(.5 - abs(mid.x), p.y));
  else if (uKind == 20) { vec2 q = mid * vec2(ratio, 1.); float parts = 3. + floor(a * 9.), wide = 3.14159265 / parts, turn = atan(q.y, q.x) + uTime * .12; turn = abs(mod(turn, 2. * wide) - wide); c = at(vec2(cos(turn), sin(turn)) * length(q) / vec2(ratio, 1.) + .5); }
  if (uFinish.x > 0.) { vec2 e = max(1., 1.4 * unit) / uFrame; float kept = seen; c += (was * 4. - at(p + vec2(e.x, 0)) - at(p - vec2(e.x, 0)) - at(p + vec2(0, e.y)) - at(p - vec2(0, e.y))) * uFinish.x * 1.2; seen = kept; }
  c = graded(clamp(c, 0., 1.), p, ratio, p * uFrame, unit);
  if (seen < 0.) seen = solid;
  color = mix(vec4(was * solid, solid), vec4(c * seen, seen), shown * masked(p * uFrame));
}`;
const NAMES = ["uBelow", "uKind", "uFrame", "uAmount", "uShown", "uTime", "uBeat", ...GRADE_NAMES, ...MASK_NAMES];

/** Compile a program and find its uniforms. */
export function programOf(gl, vertex, fragment, names) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return {program, at: Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(program, name)]))};
}

/** What is drawn so far, as a texture that the next layer can read. */
export class Below {
  constructor(gl) {
    this.gl = gl; this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
  }
  /** Bind it; `soft` when smaller copies of it are wanted too, `clear` when it is a page that can be seen through. */
  take(width, height, soft, clear = false) {
    const {gl} = this;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    const size = `${width} ${height} ${clear}`;
    if (this.size === size) gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height);
    else { gl.copyTexImage2D(gl.TEXTURE_2D, 0, clear ? gl.RGBA : gl.RGB, 0, 0, width, height, 0); this.size = size; }
    this.ready(soft);
  }
  /** A picture instead, for the small examples on the shelf. */
  show(picture) { const {gl} = this; gl.bindTexture(gl.TEXTURE_2D, this.texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); this.ready(true); }
  ready(soft) { const {gl} = this; if (soft) gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, soft ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); }
}

/** Draws effects over what lies in the frame. */
export class Effects {
  constructor(gl) { this.gl = gl; Object.assign(this, programOf(gl, VERTEX, FRAGMENT, NAMES)); }

  /** `below` is bound already. `seconds` counts from the start of the clip, `beat` is null for a steady move. */
  draw({id, amount = 0.6, shown = 1, seconds = 0, beat = null, grade = {}, mask = null}, width, height) {
    const {gl, at} = this;
    gl.useProgram(this.program);
    gl.uniform1i(at.uBelow, 0);
    gl.uniform1i(at.uKind, EFFECTS.findIndex((effect) => effect.id === id));
    gl.uniform2f(at.uFrame, width, height);
    gl.uniform1f(at.uAmount, amount); gl.uniform1f(at.uShown, shown); gl.uniform1f(at.uTime, seconds);
    gl.uniform1f(at.uBeat, beat ?? Math.exp(-4.5 * (seconds * 2 % 1)));
    setGrade(gl, at, grade, seconds);
    setMask(gl, at, mask, {x: width / 2, y: height / 2, width, height, angle: 0});
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

/** Every effect, or every filter, on one picture, small: a map from its id to a canvas. */
export function examples(picture, {filters = false, width = 192, height = 108} = {}) {
  const page = new OffscreenCanvas(width, height), gl = page.getContext("webgl2", {alpha: false, preserveDrawingBuffer: true}), out = new Map();
  if (!gl) return out;
  gl.viewport(0, 0, width, height);
  new Below(gl).show(picture);
  const effects = new Effects(gl);
  for (const id of filters ? ["grade", ...Object.keys(FILTERS)] : EFFECTS.map((effect) => effect.id)) {
    effects.draw({id: filters ? "grade" : id, amount: 0.75, seconds: 1.04, beat: 0.8, grade: id === "grade" ? {light: [1.08, 1.25, 1.5]} : filters ? {filter: {id, amount: 1}} : {}}, width, height);
    const small = Object.assign(document.createElement("canvas"), {width, height});
    small.getContext("2d").drawImage(page, 0, 0);
    out.set(id, small);
  }
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return out;
}
