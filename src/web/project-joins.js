// Transitions: how one clip of a track becomes the next. Both are drawn whole, each into a picture
// of its own, and a small program mixes the two; so any transition works with any clip, whatever
// its size, its mask or its movement.
import {programOf} from "/project-effects.js";

/** The transitions, in the order of the shelf, by their groups. */
export const JOINS = {
  basic: ["dissolve", "black", "white", "blur"],
  camera: ["near", "far", "left", "right", "up", "down", "spin"],
  slides: ["cover", "coverup", "wipe", "wipeleft", "circle", "blinds"],
  glitch: ["tear", "cells"],
};
export const JOIN_IDS = Object.values(JOINS).flat();
export const JOIN_LENGTH = 0.5;                 // seconds a transition takes at first

const VERTEX = `#version 300 es
out vec2 vPlace;
void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1); vPlace = q; gl_Position = vec4(q.x * 2. - 1., 1. - q.y * 2., 0, 1); }`;
// Places are from 0 to 1 with 0 at the top left. Colors are multiplied by how much of them is seen.
const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uFrom, uTo; uniform int uKind; uniform float uX, uRatio;
in vec2 vPlace; out vec4 color;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec4 look(sampler2D s, vec2 p, float lod) { return textureLod(s, vec2(p.x, 1. - p.y), lod); }
vec4 a(vec2 p) { return look(uFrom, p, 0.); }
vec4 b(vec2 p) { return look(uTo, p, 0.); }
vec4 cut(sampler2D s, vec2 p) { return p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1. ? vec4(0) : look(s, p, 0.); }
vec2 fold(vec2 p) { return 1. - abs(1. - mod(p, 2.)); }
vec4 soft(sampler2D s, vec2 p, float r) {
  if (r < .0005) return look(s, p, 0.);
  float lod = max(0., log2(r * float(textureSize(s, 0).y) / 4.)), sum = 0.; vec4 all = vec4(0);
  for (int i = 0; i < 24; i++) { float d = sqrt((float(i) + .5) / 24.), t = float(i) * 2.39996, w = exp(-2. * d * d); all += look(s, fold(p + vec2(cos(t) / uRatio, sin(t)) * d * r), lod) * w; sum += w; }
  return all / sum;
}
vec4 streak(sampler2D s, vec2 p, vec2 by) { vec4 all = vec4(0); for (int i = 0; i < 10; i++) all += look(s, fold(p + by * (float(i) / 9. - .5)), 0.); return all / 10.; }
void main() {
  vec2 p = vPlace, mid = p - .5; float x = uX, e = x * x * (3. - 2. * x), peak = 1. - abs(2. * x - 1.);
  vec4 c;
  if (uKind == 1) { c = x < .5 ? a(p) : b(p); c.rgb *= 1. - smoothstep(0., 1., peak); }
  else if (uKind == 2) { c = x < .5 ? a(p) : b(p); c.rgb = mix(c.rgb, vec3(c.a), smoothstep(0., 1., peak)); }
  else if (uKind == 3) { float r = .09 * peak; c = mix(soft(uFrom, p, r), soft(uTo, p, r), smoothstep(.3, .7, x)); }
  else if (uKind == 4) { vec2 s = mid * .12 * peak; c = mix(streak(uFrom, mid / (1. + 1.2 * e) + .5, s), streak(uTo, fold(mid / (.45 + .55 * e) + .5), s), smoothstep(.35, .65, x)); }
  else if (uKind == 5) { vec2 s = mid * .12 * peak; c = mix(streak(uFrom, fold(mid / (1. - .55 * e) + .5), s), streak(uTo, mid / (2.2 - 1.2 * e) + .5, s), smoothstep(.35, .65, x)); }
  else if (uKind >= 6 && uKind <= 9) {
    vec2 way = uKind == 6 ? vec2(1, 0) : uKind == 7 ? vec2(-1, 0) : uKind == 8 ? vec2(0, 1) : vec2(0, -1), q = p + way * e; float on = step(1., dot(way, q - .5) + .5);
    c = mix(streak(uFrom, clamp(q, 0., 1.), way * .06 * peak), streak(uTo, clamp(q - way, 0., 1.), way * .06 * peak), on);
  }
  else if (uKind == 10) {
    float t = (x < .5 ? e : e - 1.) * 3.14159265, z = 1. + .8 * peak; vec2 q = mid * vec2(uRatio, 1.) / z; q = vec2(q.x * cos(t) + q.y * sin(t), q.y * cos(t) - q.x * sin(t)) / vec2(uRatio, 1.) + .5;
    c = x < .5 ? look(uFrom, fold(q), 0.) : look(uTo, fold(q), 0.);
  }
  else if (uKind == 11 || uKind == 12) { vec4 over = cut(uTo, uKind == 11 ? p - vec2(1. - e, 0) : p - vec2(0, 1. - e)); c = over + a(p) * (1. - over.a) ; }
  else if (uKind == 13) c = mix(a(p), b(p), 1. - smoothstep(-.01, .01, p.x - (e * 1.02 - .01)));
  else if (uKind == 14) c = mix(a(p), b(p), 1. - smoothstep(-.01, .01, 1. - p.x - (e * 1.02 - .01)));
  else if (uKind == 15) c = mix(a(p), b(p), 1. - smoothstep(-.006, .006, length(mid * vec2(uRatio, 1.)) - e * (length(vec2(uRatio, 1.)) * .5 + .01) + .006 * (1. - e)));
  else if (uKind == 16) c = mix(a(p), b(p), step(fract(p.x * 10.), e));
  else if (uKind == 17) {
    float t = floor(x * 14.), row = floor(p.y * (6. + 20. * hash(vec2(t, 3.)))), by = (hash(vec2(t, row)) - .5) * .35 * peak, d = .02 * peak; bool late = hash(vec2(row, t + 9.)) < x;
    vec2 q = fold(p + vec2(by, 0)); vec4 m = late ? b(q) : a(q);
    c = vec4((late ? b(fold(q + vec2(d, 0))) : a(fold(q + vec2(d, 0)))).r, m.g, (late ? b(fold(q - vec2(d, 0))) : a(fold(q - vec2(d, 0)))).b, m.a);
  }
  else if (uKind == 18) { vec2 n = vec2(uRatio, 1.) * mix(160., 9., smoothstep(0., 1., peak)), q = (floor(p * n) + .5) / n; if (peak < .04) q = p; c = mix(a(q), b(q), smoothstep(.4, .6, x)); }
  else c = mix(a(p), b(p), e);
  color = c;
}`;

/** Mixes the two clips of a transition over what is drawn already. */
export class Joins {
  constructor(gl) {
    this.gl = gl; Object.assign(this, programOf(gl, VERTEX, FRAGMENT, ["uFrom", "uTo", "uKind", "uX", "uRatio"]));
    this.pages = [0, 1].map(() => ({texture: this.sheet(), frame: gl.createFramebuffer()}));
  }
  sheet() {
    const {gl} = this, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    return texture;
  }
  /** What is drawn from now on goes into the picture of the first clip (0) or of the second (1). */
  begin(which, width, height) {
    const {gl} = this, page = this.pages[which];
    if (page.size !== `${width} ${height}`) {
      page.size = `${width} ${height}`;
      gl.bindTexture(gl.TEXTURE_2D, page.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, page.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, page.texture, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, page.frame);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
  }
  /** Back to the frame itself, with the two mixed: `x` goes from 0 to 1. `page` is where that frame is, when it is not the canvas. */
  end(id, x, width, height, page = null) {
    const {gl, at} = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, page);
    gl.useProgram(this.program);
    this.pages.forEach(({texture}, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, texture); gl.generateMipmap(gl.TEXTURE_2D); });
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(at.uFrom, 0); gl.uniform1i(at.uTo, 1);
    gl.uniform1i(at.uKind, Math.max(0, JOIN_IDS.indexOf(id))); gl.uniform1f(at.uX, x); gl.uniform1f(at.uRatio, width / height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // Nothing is drawn into a picture that is still bound to be read: the next frame would lack the second clip.
    for (const i of [1, 0]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
  }
}

/** Shows any transition between two pictures, small, for the shelf. */
export class JoinShow {
  constructor(from, to, width = 192, height = 108) {
    this.page = new OffscreenCanvas(width, height); Object.assign(this, {width, height});
    const gl = this.gl = this.page.getContext("webgl2", {alpha: false, preserveDrawingBuffer: true});
    if (!gl) return;
    this.joins = new Joins(gl);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    [from, to].forEach((picture, i) => { gl.bindTexture(gl.TEXTURE_2D, this.joins.pages[i].texture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture); });
    gl.viewport(0, 0, width, height);
  }
  draw(canvas, id, x) { if (!this.joins) return; this.joins.end(id, x, this.width, this.height); canvas.getContext("2d").drawImage(this.page, 0, 0); }
  close() { this.gl?.getExtension("WEBGL_lose_context")?.loseContext(); this.joins = null; }
}
