// Draws a music video with WebGL 2. Every frame is a function of the song and the time, so the
// preview, a jump to any second and the exported file show the same picture.
import {BLUR, BRIGHT, CITY, DISSOLVE, ENDING, GRADE, QUAD, SCENES, STREAK, THEMES} from "/visuals-themes.js";
import {driftAt} from "/visuals-analysis.js";
import {ballAt} from "/visuals-data.js";
import {MEDIA, PICTURES} from "/visuals-pictures.js";
import {LINES, MONO, REAL, STYLE, STYLES, glyphPage, paintTerminal} from "/visuals-real.js";

export const RATIOS = {"16:9": [16, 9], "9:16": [9, 16], "1:1": [1, 1]};
/** Colors that replace a theme's own, dark to light. */
export const PALETTES = {
  harbor: ["#0b1a24", "#1f5a6b", "#f0713a", "#ffd9a0"],
  crimson: ["#1a0a0c", "#6e1f2a", "#e8463c", "#f6e3c5"],
  pine: ["#0b1712", "#2c5e45", "#c9d65b", "#f3f0d2"],
  ice: ["#0d1420", "#3a5f8f", "#8fd0e8", "#ffffff"],
};
const DISSOLVE_SECONDS = 1.8;
const ORBIT = 1500;   // samples of the waveform on screen at once in the orbit theme
const FACE = '"Avenir Next","Segoe UI Variable Display","Segoe UI","PingFang SC","Noto Sans",sans-serif';
const INK = "#fffaf2", DARK_INK = "#1b1715";
/** A clip of the person's own picture or video: shown as it is, without the haze and glow of the themes. */
const OWN = {id: "media", group: "own", palette: ["#0c0d12", "#33507a", "#ff8f5a", "#ffe9cf"], glow: 0.06, clean: true};
const byId = Object.fromEntries([...THEMES, ENDING, OWN].map((theme) => [theme.id, theme]));

const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const length = Math.hypot(...a); return a.map((x) => x / length); };

/** Even picture sizes: `short` is the shorter side, as in 1080p. */
export function frameSize(ratio, short) {
  const [a, b] = RATIOS[ratio], even = (value) => Math.round(value / 2) * 2;
  return a >= b ? [even(short * a / b), short] : [short, even(short * b / a)];
}

export {planCuts} from "/visuals-edit.js";

export class Film {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext("webgl2", {antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance"});
    if (!gl) throw new Error("WebGL 2");
    gl.bindVertexArray(gl.createVertexArray());
    this.hdr = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    this.widest = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.programs = {};
    this.targets = {};
    this.songTextures = {};
    this.media = new Map();   // textures of the person's own pictures and videos
    this.cards = {};
    this.palette = null; this.style = null; this.facts = ""; this.range = null; this.title = ""; this.scale = 1; this.cuts = [];
    this.passes = Object.fromEntries(Object.entries({bright: BRIGHT, blur: BLUR, streak: STREAK, dissolve: DISSOLVE, style: STYLE, grade: GRADE})
      .map(([name, source]) => [name, this.build(QUAD, source)]));
    this.lines = this.build(LINES.vertex, LINES.fragment);
    this.glyphs = this.texture(1, 1, gl.R8, gl.RED, gl.UNSIGNED_BYTE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, glyphPage());
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.logo = new Image();
    this.logo.src = "/logo.jpg";
    this.ready = this.logo.decode().catch(() => {}).then(() => { if (this.width) this.drawCards(); });
  }

  /** Free the graphics memory at once instead of when the page collects garbage. */
  close() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }

  // ---- WebGL helpers ----

  build(vertex, fragment) {
    const gl = this.gl, program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source.trim());   // #version has to be the first line
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program));
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const {name} = gl.getActiveUniform(program, i);
      at[name] = gl.getUniformLocation(program, name);
    }
    return {program, at};
  }

  scene(id) {
    return this.programs[id] ??= id === "city" ? this.build(CITY.vertex, CITY.fragment)
      : this.build(QUAD, id === "sky" ? CITY.sky : id === "media" ? MEDIA : REAL[id] || PICTURES[id] || SCENES[id]);
  }

  texture(width, height, internal, format, type, data = null) {
    const gl = this.gl, texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, format, type, data);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.LINEAR);
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
    return texture;
  }

  target(width, height, depth = false) {
    const gl = this.gl;
    const texture = this.hdr ? this.texture(width, height, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)
      : this.texture(width, height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    let buffer = null;
    if (depth) {
      buffer = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer);
    }
    return {texture, frame, buffer, width, height};
  }

  // ---- what to draw ----

  /** `scale` draws the scenes smaller than the picture, for a preview on a slow computer. */
  resize(ratio, short, scale = this.scale) {
    this.ratio = ratio; this.short = short;
    [this.width, this.height] = frameSize(ratio, short);
    this.canvas.width = this.width; this.canvas.height = this.height;
    this.rescale(scale);
    this.drawCards();
  }

  /** Draw the scenes larger or smaller, without touching the size of the picture. */
  rescale(scale) {
    const gl = this.gl;
    this.scale = scale;
    for (const {texture, frame, buffer} of Object.values(this.targets)) {
      gl.deleteTexture(texture); gl.deleteFramebuffer(frame); gl.deleteRenderbuffer(buffer);
    }
    const width = Math.round(this.width * scale), height = Math.round(this.height * scale);
    const part = (n) => this.target(Math.max(1, Math.floor(width / n)), Math.max(1, Math.floor(height / n)));
    this.targets = {
      main: this.target(width, height, true), previous: this.target(width, height, true), mixed: part(1), styled: part(1),
      halfA: part(2), halfB: part(2), wideA: part(8), wideB: part(8), streakA: part(8), streakB: part(8),
    };
  }

  /** `song` comes from visuals-analysis.js; `model` holds the tokens and latent the model wrote, if any. */
  setSong(song, model = {}) {
    const gl = this.gl;
    this.song = song;
    this.loudest = null;
    Object.values(this.songTextures).forEach((texture) => gl.deleteTexture(texture));
    const gray = (width, height, data) => this.texture(width, height, gl.R8, gl.RED, gl.UNSIGNED_BYTE, data);
    this.model = model;
    const tokens = model.tokens?.length ? this.tokenTexture(model.tokens) : null;
    // A recording no model wrote is shown as its own samples, 25 a second.
    const samples = () => Array.from({length: Math.max(1, Math.floor(song.duration * 25))}, (_, i) => Math.round((model.pcm?.(i / 25) || 0) * 32767) & 0xffff);
    this.songTextures = {
      uSpec: gray(song.frames, song.bands, song.smooth),
      uRaw: model.latent ? gray(...this.fitWidth(model.latent)) : gray(song.frames, song.bands, song.raw),
      uTune: gray(song.melody.length, 1, song.melody),
      uWave: gray(song.wave.length, 1, Uint8Array.from(song.wave, (value) => value * 255)),
      uTokens: tokens || this.tokenTexture(samples()),
      uPeaks: this.table(song.peaks.length / 2 / Math.min(4096, this.widest), song.peaks), uNotes: this.points(song.staff, song.staff.length / 4096), uFirst: this.points(song.staffFirst, song.staffFirst.length / 4096),
      uGame: this.points(song.game), uHits: this.points(song.hits, 2), uPath: this.points(song.path), uLike: gray(Math.sqrt(song.like.length), Math.sqrt(song.like.length), song.like),
      uOrbit: this.points(new Float32Array(ORBIT * 4)),
    };
    this.real = Boolean(tokens);
    // Tokens in the texture for each second: 25, or fewer where a card cannot hold them all.
    this.pace = tokens ? 25 * Math.min(1, this.widest / model.tokens.length) : 25;
  }

  /** The song's pictures for the themes made of them: layers of one texture, each cropped to the first one's shape. */
  setPictures(images) {
    const gl = this.gl;
    gl.deleteTexture(this.pictures);
    this.pictures = null; this.pictureCount = images.length;
    if (!images.length) return;
    const page = document.createElement("canvas"), most = Math.min(1280, this.widest) / Math.max(images[0].naturalWidth, images[0].naturalHeight);
    const width = page.width = Math.round(images[0].naturalWidth * Math.min(1, most)), height = page.height = Math.round(images[0].naturalHeight * Math.min(1, most));
    const draw = page.getContext("2d", {willReadFrequently: false});
    this.pictures = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.pictures);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1 + Math.floor(Math.log2(Math.max(width, height))), gl.RGBA8, width, height, images.length);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    images.forEach((image, i) => {
      const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight), w = image.naturalWidth * scale, h = image.naturalHeight * scale;
      draw.fillRect(0, 0, width, height);
      draw.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, width, height, 1, gl.RGBA, gl.UNSIGNED_BYTE, page);
    });
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  }

  /** A texture of numbers as they are, four to a point. */
  points(data, rows = 1) {
    const gl = this.gl, texture = this.texture(data.length / 4 / rows, rows, gl.RGBA32F, gl.RGBA, gl.FLOAT, data);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    return texture;
  }

  /** Pairs of bytes in `rows` rows, read one by one. */
  table(rows, data) {
    const gl = this.gl, texture = this.texture(data.length / 2 / rows, rows, gl.RG8, gl.RG, gl.UNSIGNED_BYTE, data);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    return texture;
  }

  tokenTexture(tokens) {
    const width = Math.min(tokens.length, this.widest), data = new Uint8Array(width * 2);
    for (let i = 0; i < width; i++) {
      const token = tokens[Math.floor(i / width * tokens.length)];
      data[2 * i] = token & 255; data[2 * i + 1] = token >> 8 & 255;
    }
    return this.texture(width, 1, this.gl.RG8, this.gl.RG, this.gl.UNSIGNED_BYTE, data);
  }

  /** A long song's latent has more frames than some cards take in one texture. */
  fitWidth({frames, rows, data}) {
    if (frames <= this.widest) return [frames, rows, data];
    const width = this.widest, out = new Uint8Array(width * rows);
    for (let row = 0; row < rows; row++) for (let i = 0; i < width; i++) {
      out[row * width + i] = data[row * frames + Math.floor(i / width * frames)];
    }
    return [width, rows, out];
  }

  /** The mark in the corner (light and dark), the title at the start and the card at the end. */
  drawCards() {
    const gl = this.gl, {width, height} = this, small = Math.min(width, height), tall = height > width;
    const paint = (name, draw) => {
      const page = document.createElement("canvas");
      page.width = width; page.height = height;
      draw(page.getContext("2d"));
      gl.deleteTexture(this.cards[name]);
      this.cards[name] = this.texture(1, 1, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
    };
    // The logo and "ACE Music V1 Flash" on one line, `size` high.
    const mark = (page, x, y, size, ink, centered = false) => {
      const bold = `700 ${size * 0.6}px ${FACE}`, plain = `400 ${size * 0.6}px ${FACE}`;
      page.textBaseline = "middle"; page.textAlign = "left";
      page.font = bold;
      const name = page.measureText("ACE Music").width;
      page.font = plain;
      const total = size * 1.56 + name + page.measureText("V1 Flash").width;
      if (centered) x -= total / 2;
      if (this.logo.complete && this.logo.naturalWidth) {
        page.save();
        page.beginPath(); page.roundRect(x, y - size / 2, size, size, size * 0.24); page.clip();
        page.drawImage(this.logo, x, y - size / 2, size, size);
        page.restore();
      }
      page.fillStyle = ink;
      page.font = bold; page.fillText("ACE Music", x + size * 1.36, y + size * 0.03);
      page.globalAlpha = 0.82;
      page.font = plain; page.fillText("V1 Flash", x + size * 1.56 + name, y + size * 0.03);
      page.globalAlpha = 1;
    };
    const size = small * 0.044, margin = small * 0.05;
    // What made this song, in one line at the foot of the picture.
    const facts = (page, ink) => {
      if (!this.facts) return;
      let pixels = small * 0.021;
      page.fillStyle = ink; page.textBaseline = "alphabetic"; page.textAlign = "left"; page.globalAlpha = 0.9;
      do page.font = `500 ${pixels--}px ${MONO}`; while (page.measureText(this.facts).width > width - margin * 2 && pixels > 8);
      page.fillText(this.facts, margin, height - margin);
      page.globalAlpha = 1;
    };
    paint("mark", (page) => {
      page.shadowColor = "rgba(0,0,0,.45)"; page.shadowBlur = size * 0.5;
      mark(page, margin, margin + size / 2, size, INK);
      facts(page, INK);
    });
    paint("markDark", (page) => { mark(page, margin, margin + size / 2, size, DARK_INK); facts(page, DARK_INK); });
    paint("title", (page) => {
      const x = width * (tall ? 0.08 : 0.07), y = height * (tall ? 0.52 : 0.56);
      let pixels = small * 0.118;
      const setFont = () => { page.font = `600 ${pixels}px ${FACE}`; };
      page.fillStyle = INK;
      setFont();
      while (page.measureText(this.title).width > width * 0.84 && pixels > 12) { pixels--; setFont(); }
      page.fillText(this.title, x, y);
      mark(page, x, y + small * 0.085, small * 0.05, INK);
    });
    paint("end", (page) => {
      const large = small * (tall ? 0.088 : 0.1);
      mark(page, width / 2, height * 0.485, large, INK, true);
      page.textAlign = "center"; page.globalAlpha = 0.72; page.font = `400 ${small * 0.034}px ${FACE}`;
      page.fillText("acemusic.ai", width / 2, height * 0.485 + large * 1.15);
    });
  }

  // ---- one frame ----

  colors(id) { return (this.palette ? PALETTES[this.palette] : byId[id].palette).map(linear); }

  /** Set a program's uniforms for the moment; those a shader does not use are skipped. */
  use({program, at}, width, height, moment, cut, colors) {
    const gl = this.gl;
    gl.useProgram(program);
    const values = {...moment, uCut: moment.uT - cut.time, uShot: cut.shot, uReal: this.real ? 1 : 0, uPace: this.pace, uNoteCount: this.song.staffCount};
    for (const [name, value] of Object.entries(values)) if (at[name]) gl.uniform1f(at[name], value);
    if (at.uGrid) gl.uniform2f(at.uGrid, this.song.beat, this.song.phase + driftAt(this.song, moment.uT));
    if (at.uRes) gl.uniform2f(at.uRes, width, height);
    colors.forEach((color, i) => { if (at[`uP${i}`]) gl.uniform3fv(at[`uP${i}`], color); });
    let unit = 8;   // the passes below use units 1 to 7
    for (const [name, texture] of Object.entries({...this.songTextures, uGlyph: this.glyphs})) if (at[name]) this.bind(at, name, unit++, texture);
    return at;
  }

  bind(at, name, unit, texture) {
    if (!at[name]) return;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(at[name], unit);
  }

  into(target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.frame : null);
    gl.viewport(0, 0, target ? target.width : this.width, target ? target.height : this.height);
  }

  drawScene(cut, target, moment) {
    const gl = this.gl, {width, height} = target, colors = this.colors(cut.theme);
    this.into(target);
    gl.disable(gl.DEPTH_TEST);
    if (cut.theme === "city") { this.drawCity(cut, target, moment, colors); return; }
    if (cut.theme === "path" || cut.theme === "orbit") { this.drawLines(cut, target, moment, colors); return; }
    if (cut.theme === "media") { this.drawMedia(cut, target, moment, colors); return; }
    if (cut.theme === "term") this.paintPage(cut, moment, width, height);
    const at = this.use(this.scene(cut.theme), width, height, moment, cut, colors);
    this.bind(at, "uPage", 1, this.paper);
    if (at.uPics) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.pictures);
      gl.uniform1i(at.uPics, 1);
      gl.uniform1f(at.uPicCount, this.pictureCount || 0);
    }
    if (at.uFocus) { const {plank, x, y} = ballAt(this.song.hits, moment.uT); gl.uniform2f(at.uFocus, x, y); gl.uniform1f(at.uHit, plank); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** `source(cut)` is set by the page: what a clip shows at this moment, or null while it loads. */
  drawMedia(cut, {width, height}, moment, colors) {
    const gl = this.gl, source = this.source?.(cut);
    if (!source) { gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    let entry = this.media.get(source.key);
    if (!entry) this.media.set(source.key, entry = {texture: this.texture(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)), element: null});
    if (source.moving || entry.element !== source.element) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source.element);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      entry.element = source.element;
    }
    const at = this.use(this.scene("media"), width, height, moment, cut, colors);
    this.bind(at, "uMedia", 1, entry.texture);
    gl.uniform1f(at.uWhole, cut.fit === "whole" ? 1 : 0);
    gl.uniform1f(at.uStill, source.moving ? 0 : 1);
    gl.uniform1f(at.uSpan, Math.max(1, (cut.end ?? moment.uT) - cut.time));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Free the textures of files no clip shows any more. */
  keepMedia(cuts) {
    const used = new Set(cuts.flatMap((cut) => cut.media ? [cut.id, cut.media.url] : []));
    for (const [key, {texture}] of this.media) if (!used.has(key)) { this.gl.deleteTexture(texture); this.media.delete(key); }
  }

  camera(eye, look, above, view, aspect) {
    const forward = unit(sub(look, eye)), right = unit(cross(forward, above)), up = cross(right, forward), near = 0.1, far = 400;
    const a = (far + near) / (near - far), b = 2 * far * near / (near - far), x = 1 / (view * aspect), y = 1 / view;
    return {forward, right, up, camera: [
      right[0] * x, up[0] * y, -forward[0] * a, forward[0], right[1] * x, up[1] * y, -forward[1] * a, forward[1],
      right[2] * x, up[2] * y, -forward[2] * a, forward[2],
      -dot(right, eye) * x, -dot(up, eye) * y, dot(forward, eye) * a + b, -dot(forward, eye)]};
  }

  /** The song's path through the latent, or its waveform against itself: light on a dark room. */
  drawLines(cut, {width, height}, moment, colors) {
    const gl = this.gl, {song} = this, time = moment.uT, orbit = cut.theme === "orbit", aspect = width / height, shot = cut.shot % 3;
    this.use(this.scene("room"), width, height, moment, cut, colors);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    let look = [0, 0, 0], away = [2.25, 1.45, 2.7][shot], turn = time * 0.11 + shot * 2.1, texture = this.songTextures.uPath, count = song.path.length / 4;
    if (orbit) {
      away = [1.95, 1.5, 2.3][shot]; turn = time * 0.17 + shot * 1.3;
      count = this.fillOrbit(time); texture = this.songTextures.uOrbit;
    } else if (shot === 1) {
      // Beside the comet: where the song is now, evened over a second.
      const at = time / song.duration * count;
      look = [0, 1, 2].map((axis) => { let sum = 0; for (let i = -9; i <= 9; i++) sum += song.path[Math.max(0, Math.min(count - 1, Math.round(at + i * 3))) * 4 + axis]; return sum / 19 * 0.8; });
    }
    if (aspect < 1) away *= 1.25;
    const eye = [look[0] + Math.sin(turn) * away, look[1] + away * (0.28 + 0.14 * Math.sin(time * 0.13)), look[2] + Math.cos(turn) * away];
    const {camera} = this.camera(eye, look, [0, 1, 0], aspect < 1 ? 0.55 / aspect * 0.72 : 0.55, aspect);
    const at = this.use(this.lines, width, height, moment, cut, colors);
    this.bind(at, "uPts", 1, texture);
    gl.uniformMatrix4fv(at.uVP, false, camera);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (const [mode, size] of orbit ? [[2, 0.0040]] : [[0, 0.0042], [1, 0.0046]]) {
      gl.uniform1f(at.uMode, mode); gl.uniform1f(at.uSize, size);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count - (mode === 1 ? 0 : 1));
    }
    gl.disable(gl.BLEND);
  }

  /** The last moments of the sound as x(t), x(t + d), x(t + 2d), at the same size loud or quiet. */
  fillOrbit(time) {
    const gl = this.gl, {pcm} = this.model, data = new Float32Array(ORBIT * 4), rate = 24000, delay = 0.0019;
    let top = 0.02;
    const heard = Float32Array.from({length: ORBIT + 100}, (_, i) => {
      // A soft mean takes the hiss off, so that the line is round.
      const at = time - (ORBIT + 100 - i) / rate;
      let sum = 0;
      for (let k = -16; k <= 16; k++) sum += pcm ? pcm(at + k / 48000) * (1 + Math.cos(k / 17 * Math.PI)) : 0;
      return sum / 34;
    });
    for (const value of heard) top = Math.max(top, Math.abs(value));
    // The scale follows the loudness slowly, not each picture's own peak.
    const {song} = this, frame = Math.max(0, Math.min(song.frames - 1, Math.round(time * song.perSecond)));
    this.loudest ??= (() => { let most = 0.05; for (let t = 0; t < song.duration; t += 0.00531) most = Math.max(most, Math.abs(pcm ? pcm(t) : 0)); return most; })();
    const scale = 1.15 / Math.max(top * 0.8, this.loudest * (0.12 + 0.75 * song.level[frame])), step = Math.round(delay * rate);
    for (let i = 0; i < ORBIT; i++) data.set([heard[i] * scale, heard[i + step] * scale, heard[i + 2 * step] * scale, i / ORBIT], i * 4);
    gl.bindTexture(gl.TEXTURE_2D, this.songTextures.uOrbit);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, ORBIT, 1, gl.RGBA, gl.FLOAT, data);
    return ORBIT;
  }

  /** The terminal is text: painted on a page, then shown on the tube by its shader. */
  paintPage(cut, moment, width, height) {
    const gl = this.gl, page = this.page ||= document.createElement("canvas");
    if (page.width !== width || page.height !== height) { page.width = width; page.height = height; }
    paintTerminal(page.getContext("2d", {willReadFrequently: false}), {width, height, time: moment.uT, age: moment.uT - cut.time, song: this.song, model: this.model,
      facts: this.model.facts || {}, colors: this.palette ? PALETTES[this.palette] : byId.term.palette});
    this.paper ||= this.texture(1, 1, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE);
    gl.bindTexture(gl.TEXTURE_2D, this.paper);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, page);
  }

  /** The city is built from boxes, drawn twice: once mirrored for the wet street. */
  drawCity(cut, {width, height}, moment, colors) {
    const gl = this.gl, time = moment.uT, age = time - cut.time, sway = Math.sin(time * 0.23), z = -time / CITY.step * CITY.gap;
    const [eye, look] = [
      [[sway * 0.9, 1.5 + age * 0.06, z + 7], [sway * 0.3, 3.4, z - 24]],
      [[-7 + age * 0.5, 15 - age * 0.25, z + 15], [1.5, 1.5, z - 14]],
      [[1.2, 0.62, z + 4.5], [-1.6 + age * 0.12, 4.6, z - 13]],
    ][cut.shot % 3];
    const aspect = width / height, view = aspect < 1 ? 0.62 / aspect * 0.75 : 0.62;
    const {camera, right, up, forward} = this.camera(eye, look, [sway * 0.03, 1, 0], view, aspect);
    let at = this.use(this.scene("sky"), width, height, moment, cut, colors);
    for (const [name, value] of [["uEye", eye], ["uR", right], ["uU", up], ["uF", forward]]) if (at[name]) gl.uniform3fv(at[name], value);
    gl.uniform1f(at.uFov, view);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    at = this.use(this.scene("city"), width, height, moment, cut, colors);
    gl.uniformMatrix4fv(at.uVP, false, camera);
    gl.uniform3fv(at.uEye, eye);
    gl.uniform1f(at.uRow0, Math.floor(time / CITY.step) - 13);
    gl.enable(gl.DEPTH_TEST);
    for (const mirror of [-1, 1]) {
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(at.uMirror, mirror);
      if (mirror < 0) { gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); gl.blendColor(0, 0, 0, 0.6); }
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, CITY.bands * CITY.rows * 2);
      gl.disable(gl.BLEND);
    }
    gl.disable(gl.DEPTH_TEST);
  }

  /** The song at `time` as the numbers every shader reads. */
  moment(time) {
    const {song} = this, {beat, perSecond, frames} = song, phase = song.phase + driftAt(song, time);
    const at = Math.max(0, Math.min(frames - 1, time * perSecond)), low = Math.floor(at), high = Math.min(frames - 1, low + 1);
    const read = (line) => line[low] + (line[high] - line[low]) * (at - low);
    const since = ((time - phase) % beat + beat) % beat, start = Math.round((time - since) * perSecond);
    let hit = 0;
    for (let i = -3; i < 4; i++) hit = Math.max(hit, song.strength[start + i] || 0);
    return {
      uT: time, uDur: song.duration, uBass: read(song.bass), uMid: read(song.mid), uHigh: read(song.high), uLevel: read(song.level),
      uBeat: Math.min(1, since / 0.045) * Math.exp(-since * 3.6) * hit * 0.62,
    };
  }

  draw(time, {plain = false} = {}) {
    const gl = this.gl, {targets, cuts, song} = this, moment = this.moment(time);
    if (gl.isContextLost()) return;
    const index = Math.max(0, cuts.findLastIndex((cut) => cut.time <= time + 0.001));
    const cut = cuts[index], last = cuts[index - 1];
    // A short clip dissolves faster, so that it is seen on its own too.
    const amount = last && !cut.hard ? Math.min(1, (time - cut.time) / Math.min(DISSOLVE_SECONDS, cut.end ? (cut.end - cut.time) * 0.6 : DISSOLVE_SECONDS)) : 1;
    // A property of the theme on screen, mixed while one dissolves into the next.
    const blend = (read) => amount < 1 ? read(byId[cut.theme]) * amount + read(byId[last.theme]) * (1 - amount) : read(byId[cut.theme]);
    let colors = this.colors(cut.theme), picture = targets.main;
    this.drawScene(cut, targets.main, moment);
    if (amount < 1) {
      const before = this.colors(last.theme);
      this.drawScene(last, targets.previous, moment);
      this.into(targets.mixed);
      const at = this.use(this.passes.dissolve, picture.width, picture.height, moment, cut, colors);
      this.bind(at, "uA", 1, targets.previous.texture);
      this.bind(at, "uB", 2, targets.main.texture);
      gl.uniform1f(at.uK, amount);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      picture = targets.mixed;
      colors = colors.map((color, i) => color.map((value, j) => before[i][j] + (value - before[i][j]) * amount));
    }
    const pass = (name, from, to, x = 0, y = 0) => {
      this.into(to);
      const at = this.use(this.passes[name], to.width, to.height, moment, cut, colors);
      this.bind(at, "uA", 1, from.texture);
      if (at.uDir) gl.uniform2f(at.uDir, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    if (this.style) {
      this.into(targets.styled);
      const at = this.use(this.passes.style, picture.width, picture.height, moment, cut, colors);
      this.bind(at, "uA", 1, picture.texture);
      gl.uniform1f(at.uStyle, STYLES.indexOf(this.style) + 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      picture = targets.styled;
    }
    const {halfA, halfB, wideA, wideB, streakA, streakB} = targets;
    pass("bright", picture, halfA);
    pass("blur", halfA, halfB, 1, 0); pass("blur", halfB, halfA, 0, 1);
    pass("blur", halfA, wideB, 1, 0); pass("blur", wideB, wideA, 0, 1);
    pass("blur", wideA, wideB, 2.2, 0); pass("blur", wideB, wideA, 0, 2.2);
    pass("streak", wideA, streakB, 0.01, 0.22); pass("streak", streakB, streakA, 0.022, 0);

    const ramp = (from, to) => { const x = Math.max(0, Math.min(1, (time - from) / (to - from))); return x * x * (3 - 2 * x); };
    const {from, to: end} = this.range || {from: 0, to: song.duration}, closing = Math.min(4.6, (end - from) * 0.12), short = end - from <= 60;
    const opened = this.title ? short ? ramp(from + 0.1, from + 0.5) * (1 - ramp(from + 1.9, from + 2.6)) : ramp(from + 0.5, from + 1.7) * (1 - ramp(from + 4.2, from + 5.6)) : 0, closed = ramp(end - closing, end - closing + 1.4);
    const card = plain ? 0 : Math.max(opened, closed);
    this.into(null);
    const at = this.use(this.passes.grade, this.width, this.height, moment, cut, colors);
    const sources = {uA: picture.texture, uB: halfA.texture, uC: wideA.texture, uD: streakA.texture,
      uMark: this.cards.mark, uMarkDark: this.cards.markDark, uCard: closed > 0 ? this.cards.end : this.cards.title};
    Object.entries(sources).forEach(([name, texture], i) => this.bind(at, name, i + 1, texture));
    gl.uniform2f(at.uOut, this.width, this.height);
    // The first seconds of a clip decide whether it is watched: its title leaves the picture bright.
    const numbers = {
      uLight: this.style ? 0 : blend((theme) => theme.light ? 1 : 0), uGlow: blend((theme) => theme.glow) * (this.style === "dots" ? 0.35 : 1), uBlack: blend((theme) => theme.group === "flash" || theme.clean ? 1 : 0), uClean: blend((theme) => theme.clean ? 1 : 0),
      uDim: (cut.theme === ENDING.id && closed) || (short && !closed) ? 0.35 : 1, uCardOn: card, uMarkOn: plain ? 0 : (1 - card) * 0.88,
      uFade: plain ? 1 : ramp(from - (short ? 0.3 : 0), from + (short ? 0.2 : 1.2)) * (1 - ramp(end - 0.8, end - 0.05)),
    };
    for (const [name, value] of Object.entries(numbers)) gl.uniform1f(at[name], value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
