// Spin's picture: a flight into a vortex, behind the ingredients. It streams on evenly at the
// song's own speed and never comes back to where it was. The beat is in the light alone: every drum
// hit sends a wave of it out of the depth. Nothing jumps: a change of the mix is a change of course. One shader, so it is there from the first moment.
import {dice} from "/spin-words.js";

const KINDS = ["paint", "arcs", "trails", "water", "prism", "silk"];
// Four colours each: the ground, two bodies, and the light.
const COLOURS = {
  candy: ["#0d0524", "#3a2be0", "#ff2f92", "#ffb640"], sky: ["#06142f", "#3f7fd6", "#ff9a52", "#ffe0a8"], ember: ["#05060f", "#3a4fc0", "#ff9b57", "#ffe9d2"],
  lagoon: ["#02161c", "#12707f", "#7fe0dc", "#f2fffb"], neon: ["#04031c", "#2b2bff", "#e03bd8", "#ff7a50"], wine: ["#1a020c", "#8c1140", "#e0567e", "#ffd7dc"],
  acid: ["#050308", "#1a7d57", "#c13be0", "#e9f060"], lilac: ["#0c0826", "#4b3fb8", "#b377e6", "#ffd9c2"], moss: ["#050f0a", "#2f6b3c", "#c9b765", "#fbf4cf"], ink: ["#050507", "#3a3a5c", "#a9a4d8", "#ffffff"],
};
const LOOKS = {
  pop: ["paint", "candy"], citypop: ["arcs", "neon"], rnb: ["silk", "wine"], hiphop: ["paint", "acid"], lofi: ["arcs", "sky"], house: ["prism", "neon"], synthwave: ["trails", "neon"],
  rock: ["trails", "ember"], folk: ["silk", "moss"], jazz: ["silk", "ember"], funk: ["paint", "acid"], ambient: ["water", "lilac"], electronic: ["paint", "candy"], trap: ["paint", "neon"],
  boombap: ["arcs", "wine"], garage: ["prism", "neon"], techno: ["prism", "ink"], disco: ["arcs", "candy"], soul: ["silk", "wine"], blues: ["water", "sky"], metal: ["trails", "wine"],
  country: ["silk", "sky"], latin: ["paint", "wine"], cinematic: ["trails", "ink"], guofeng: ["water", "lagoon"], kpop: ["prism", "lilac"],
};

/** What a mix looks like: its strongest genre decides, its vibe lights or darkens it. */
export function lookOf(mix) {
  const [lead, second] = mix.parts.filter((one) => one.kind === "genre").sort((a, b) => b.level - a.level);
  const seed = [...mix.parts.map((one) => one.name).join()].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) >>> 0, 7);
  const roll = dice(seed), names = Object.keys(COLOURS);
  const [kind, colours] = LOOKS[lead?.name] || [KINDS[Math.floor(roll() * KINDS.length)], names[Math.floor(roll() * names.length)]];
  // A second genre colours the picture of the first.
  const other = second && second.level >= lead.level * .6 ? LOOKS[second.name]?.[1] : null;
  const [a, b, c, d] = COLOURS[colours];
  return {kind, colours: [a, b, other ? COLOURS[other][2] : c, d], seed: seed % 97, bright: .8 + .4 * mix.vibe.x, bpm: mix.bpm ?? 76 + 16 * mix.tempo, drive: .75 + .5 * mix.vibe.y};
}

/** What the ear picks out of the sound, frame by frame: how full it is, its bass, middle and treble, and its beat. */
export class Pulse {
  constructor() {
    this.energy = this.bass = this.mid = this.high = 0;
    this.beat = 0;                 // counts beats; whole numbers are on the beat
    this.rate = 1.6;               // beats in a second, always gliding
    this.waves = [];               // {age, force}: the last hits
    this.top = [60, 60, 60];       // the loudest of late in each band, so a quiet song moves too
    this.floor = 0;                // the usual rise of the bass
    this.before = 0;
    this.since = 9;
    this.owed = 0;                 // how far the count is beside the beat one hears, made up little by little
  }
  /** `bins` is a spectrum of 0 to 255, `width` the hertz of one bin; null is silence. */
  feed(bins, width, gone, bpm) {
    const glide = (from, to, seconds) => from + (to - from) * (1 - Math.exp(-gone / seconds));
    const band = (low, high) => {
      let sum = 0, count = 0;
      for (let at = Math.max(1, Math.round(low / width)); at <= Math.min(bins.length - 1, Math.round(high / width)); at++) { sum += bins[at]; count++; }
      return count ? sum / count : 0;
    };
    const raw = bins ? [band(35, 140), band(250, 2200), band(4500, 12000)] : [0, 0, 0];
    const [bass, mid, high] = raw.map((value, index) => {
      this.top[index] = Math.max(60, value, glide(this.top[index], value, 12));
      return (value / this.top[index]) ** 2;
    });
    const quick = (from, to, fall) => glide(from, to, to > from ? .06 : fall);
    this.bass = quick(this.bass, bass, .22);
    this.mid = quick(this.mid, mid, .35);
    this.high = quick(this.high, high, .12);
    this.energy = glide(this.energy, raw[0] + raw[1] > 12 ? .35 + .65 * (bass + mid + high) / 3 : 0, 1.4);
    this.rate = glide(this.rate, bpm / 60, 1.6);
    const paid = this.owed * (1 - Math.exp(-gone / .3));
    this.owed -= paid;
    this.beat += gone * this.rate - paid;
    // A hit is a rise of the bass well above its usual rises.
    const rise = Math.max(0, bass - this.before);
    this.before = glide(this.before, bass, .05);
    this.since += gone;
    for (const wave of this.waves) wave.age += gone * this.rate;
    if (rise > .16 && rise > this.floor * 2.2 && this.since > .6 * 60 / Math.max(bpm, 100)) {
      const force = Math.min(1, .45 + rise);
      this.since = 0;
      this.waves = [{age: 0, force}, ...this.waves].slice(0, 4);
      // The count is drawn towards what is heard: the speed is known, where the beat falls is not.
      const off = this.beat - Math.round(this.beat);
      if (Math.abs(off) < .3 || !this.found) this.owed = off * (this.found ? .22 : 1);
      this.found = true;
    }
    this.floor = glide(this.floor, rise, 1.5);
  }
  /** Rises on the beat and falls until the next one. */
  get sway() { const part = this.beat - Math.floor(this.beat); return Math.min(1, part * 8) * Math.exp(-3.2 * part) * this.energy; }
}

const VERTEX = `#version 300 es
void main(){ gl_Position=vec4(vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.),0.,1.); }`;
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size,seeds; uniform float centre,time,flow,spin,bass,mid,high,energy,sway,bright,blend; uniform ivec2 kinds; uniform vec3 a,b,c,d; uniform vec4 fronts,forces;
out vec4 colour;
float hash(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float noise(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
const mat3 M=mat3(0.,.8,.6,-.8,.36,-.48,-.6,-.48,.64);
float fbm(vec3 p){ float s=.5*noise(p); p=M*p*2.03; s+=.27*noise(p); p=M*p*2.01; return s+.16*noise(p)+.035; }
vec3 ramp(float x){ x=clamp(x,0.,1.)*3.; return x<1.?mix(a,b,x):x<2.?mix(b,c,x-1.):mix(c,d,x-2.); }

// The wall of the tunnel at an angle and a depth (log of the radius): how high it stands, 0 to 1.
float wall(int kind,float angle,float l,float near,float seed){
  float wide=1.25+.55*near;
  vec3 q=vec3(cos(angle)*wide,sin(angle)*wide,l*wide)+seed*3.7+near*11.;
  if(kind==0){ vec3 w=vec3(noise(q*1.1+time*.05),noise(q*1.1+5.2),noise(q*1.1-time*.04+9.1)); return smoothstep(.24,.72,fbm(q*.9+w*(1.6+.35*sin(time*.037+seed)))); }
  if(kind==1){ float at=l*2.2+near*.5,ring=floor(at),in_=fract(at),h=hash(vec3(ring,seed,near));
    float cuts=2.+floor(h*4.),turn=fract(angle/6.2832*cuts+h*7.);
    return smoothstep(.05,.2,in_)*smoothstep(.95,.62,in_)*smoothstep(0.,.05,turn)*smoothstep(.8,.6,turn)*(.55+.45*turn); }
  if(kind==2){ vec3 s=vec3(cos(angle)*7.,sin(angle)*7.,l*.75)+seed; float n=noise(s)*.65+.35*noise(s*vec3(2.1,2.1,1.6)); return pow(smoothstep(.42,.86,n),1.6); }
  if(kind==3){ float n=fbm(q*.62+vec3(0.,0.,time*.05)); float v=1.-abs(2.*n-1.); return smoothstep(.2,1.,v)*.62*smoothstep(.2,.7,n)+.22*n; }
  if(kind==4){ float n=fbm(q*.8); float x=.5+.5*sin(l*6.2832*1.15+n*5.+near*2.); return pow(x,5.); }
  float n=fbm(q*.75+vec3(0.,0.,time*.03)); return .5+.5*sin(angle*2.+l*3.2+n*(8.6+1.2*sin(time*.031+seed)));
}
vec3 scene(int kind,float seed,vec2 p,float r,float l,float angle,float lit){
  vec3 o=a*(.35+.4*energy);
  // The turn of the vortex keeps changing, in waves that never fall together again.
  float twist=(kind==2?.55:kind==1?.25:1.15)*(1.+.42*sin(time*.041+seed)+.26*sin(time*.0673+seed*2.3)),unit=min(size.x,size.y)*.5;
  vec2 out_=p/max(r,.001);
  for(int i=0;i<2;i++){                     // the far wall, then what drifts in front of it
    float near=float(i);
    float x=angle+twist*l*(1.+.25*near)-spin*(1.+.45*near),y=l-flow*(1.+.7*near);
    float h=wall(kind,x,y,near,seed);
    // Light comes from the depth, so the side of a fold that faces it shines.
    float slope=clamp(-dot(vec2(dFdx(h),dFdy(h)),out_)*unit*r*.55,-1.,1.);
    float shine=max(slope,0.),shade=max(-slope,0.);
    float tone=h*(.62+.16*near)+.1*sin(y*1.3+seed+time*.07);
    vec3 m=ramp(tone)*(.22+.78*h);
    m*=1.-.72*shade;
    m+=mix(c,d,h)*pow(shine,1.7)*(.55+.9*lit+.35*mid);
    if(kind==0||kind==4) m+=(.5+.5*cos(6.2832*(h*1.6+l*.35+vec3(0.,.33,.67))))*b*shine*.8;
    m+=mix(c,d,.4)*h*lit*(.5+.4*near);
    float cover=i==0?1.:smoothstep(.34,.8,h)*(kind==1||kind==2||kind==4?.85:.72);
    if(i==1) o*=1.-.45*smoothstep(.15,.6,h)*(1.-cover);      // it throws a shadow on the wall behind
    o=mix(o,m*(i==0?.62:1.12),cover);
  }
  return o;
}
void main(){
  vec2 p=(gl_FragCoord.xy-vec2(.5,1.-centre)*size)*2./min(size.x,size.y);
  p+=.10*vec2(sin(time*.11)+.6*sin(time*.047),cos(time*.137)+.6*cos(time*.059));
  float r=length(p),angle=atan(p.y,p.x),l=log(r+.015)*(1.-.045*energy);
  float lit=0.,push=0.;
  for(int i=0;i<4;i++){ float x=l-fronts[i],ring=exp(-x*x*(x>0.?26.:5.))*forces[i]; lit+=ring; push+=ring; }
  l-=.022*push;
  vec3 o=scene(kinds.x,seeds.x,p,r,l,angle,lit);
  if(blend>0.) o=mix(o,scene(kinds.y,seeds.y,p,r,l,angle,lit),smoothstep(0.,1.,blend));
  // The depth: dark on the way in, with a light at its end that breathes with the bass.
  float deep=smoothstep(.02,.95,r);
  o=mix(a*.25,o,.12+.88*deep);
  o+=mix(c,d,.35)*(.02+.075*energy*(.35+bass)+.03*sway)/(r*r*3.2+.09)*exp(-r*1.5);
  // Dust, flying out, that glitters with the treble.
  for(int i=0;i<2;i++){ float k=9.+7.*float(i),x=(angle+.5*l-spin*1.6)/6.2832*k*4.,y=l*k*.62-flow*k*(.9+.5*float(i));
    vec2 cell=vec2(mod(floor(x),k*4.),floor(y)),f=vec2(fract(x),fract(y))-.5; float h=hash(vec3(cell,float(i)+3.));
    f-=.6*(vec2(hash(vec3(cell,7.)),hash(vec3(cell,8.)))-.5);
    o+=d*step(.86,h)*exp(-dot(f,f)*90.)*(.12+1.5*high*energy)*smoothstep(.12,.8,r); }
  o*=bright*(.72+.38*energy+.1*sway);
  o*=1.-.42*smoothstep(.9,2.5,r);
  o=o/(1.+.32*max(o.r,max(o.g,o.b)));       // no patch burns out to white under the words
  o=mix(vec3(dot(o,vec3(.3,.6,.1))),o,1.14);
  colour=vec4(max(o,0.)+(hash(vec3(gl_FragCoord.xy,fract(time)*61.))-.5)*.018,1.);
}`;
const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
const NAMES = ["size", "seeds", "centre", "time", "flow", "spin", "bass", "mid", "high", "energy", "sway", "bright", "blend", "kinds", "a", "b", "c", "d", "fronts", "forces"];
const CROSSING = 1.8;              // seconds from one picture to another
const STILL = {bass: .35, mid: .5, high: .3, energy: .8, sway: .3, waves: [{age: 1.1, force: .5}]};

export class Swirl {
  /** `sense()` is the sound now: {bins, width}, or null in silence. `tempo()` is the song's beats per minute, if known. */
  constructor(box, sense = () => null, tempo = () => null) {
    this.box = box;
    this.sense = sense;
    this.tempo = tempo;
    this.canvas = document.createElement("canvas");
    const gl = this.gl = this.canvas.getContext("webgl2", {antialias: false, alpha: false, preserveDrawingBuffer: false});
    if (!gl) throw new Error("WebGL 2 is not available");
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "shader");
    gl.useProgram(program);
    this.at = Object.fromEntries(NAMES.map((name) => [name, gl.getUniformLocation(program, name)]));
    this.canvas.addEventListener("webglcontextlost", () => { this.lost = true; });
    box.replaceChildren(this.canvas);
    this.centre = .5;
    this.pulse = new Pulse();
    this.time = this.flow = this.spin = 0;
    this.speed = 0;                // beats a second, as the picture moves
    this.pace = 1 / 60;            // seconds from one picture to the next, evened out
    this.scale = 1;
    this.calm = 0;
    this.times = [];
  }

  /** One picture. `from` and `to` are the forms it is between, `colours` four times red, green and blue. */
  frame({from, to = from, blend = 0, colours, bright}, width, height, {time, flow, spin}, sound, centre) {
    const {gl, at, canvas} = this;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(at.size, width, height);
    gl.uniform2f(at.seeds, from.seed, to.seed);
    gl.uniform2i(at.kinds, KINDS.indexOf(from.kind), KINDS.indexOf(to.kind));
    const {bass, mid, high, energy, sway, waves} = sound;
    for (const [name, value] of Object.entries({centre, time, flow, spin, bass, mid, high, energy, sway, bright, blend})) gl.uniform1f(at[name], value);
    // A wave leaves the depth fast and is gone after three beats.
    const wave = (read, none) => [0, 1, 2, 3].map((index) => waves[index] ? read(waves[index]) : none);
    gl.uniform4fv(at.fronts, wave(({age}) => -2.6 + 2.5 * age ** .8, 9));
    gl.uniform4fv(at.forces, wave(({age, force}) => force * Math.min(1, age * 9) * Math.exp(-.85 * age), 0));
    ["a", "b", "c", "d"].forEach((name, index) => gl.uniform3fv(at[name], colours[index]));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A still for the disc of a mix. */
  disc(look, target) {
    if (this.lost) return;
    const side = target.width;
    this.frame({from: look, colours: look.colours.map(rgb), bright: look.bright * 1.15}, side, side, {time: 20 + look.seed, flow: look.seed * .37, spin: look.seed}, STILL, .5);
    target.getContext("2d").drawImage(this.canvas, 0, 0);
    this.draw();
  }

  /** The mix that is on. The picture finds its own way there. */
  show(look) {
    if (JSON.stringify(look) === JSON.stringify(this.look)) return;
    this.look = look;
    if (!this.now) this.now = {from: look, to: look, blend: 0, colours: look.colours.map(rgb), bright: look.bright, drive: look.drive};
    this.draw();
  }

  /** Everything that is not yet as the mix wants it comes nearer by the time gone. */
  steer(gone) {
    const {now, look} = this, near = 1 - Math.exp(-gone / .9);
    const same = (one) => one.kind === look.kind && one.seed === look.seed;
    now.bright += (look.bright - now.bright) * near;
    now.drive += (look.drive - now.drive) * near;
    now.colours = now.colours.map((colour, index) => { const wanted = rgb(look.colours[index]); return colour.map((value, part) => value + (wanted[part] - value) * near); });
    if (!now.blend && !same(now.from)) now.to = look;           // a crossing under way is finished first
    if (now.to !== now.from) now.blend += gone / CROSSING;
    if (now.blend >= 1) { now.from = now.to; now.blend = 0; }
  }

  /** The time that has gone by moves everything on, at the speed of the song. */
  advance(gone) {
    const {pulse} = this, heard = this.sense();
    pulse.feed(heard?.bins ?? null, heard?.width ?? 1, gone, this.tempo() || this.look.bpm);
    this.steer(gone);
    // One even stream: faster in a full song, a drift in silence, and seconds to go from one to the other.
    const wanted = pulse.rate * this.now.drive * (.24 + .8 * pulse.energy);
    this.speed += (wanted - this.speed) * (1 - Math.exp(-gone / 2.2));
    // While the graphics card writes the next song a picture may come late. The stream goes on from
    // where it was seen last, for a leap to catch up is what the eye takes for a stutter.
    this.pace += (Math.min(gone, .05) - this.pace) * .1;
    const beats = this.pace * this.speed;
    this.time += this.pace;
    this.flow += beats * .17;
    this.spin += beats * .13;
  }

  draw() {
    if (!this.now || this.lost) return;
    const {clientWidth, clientHeight} = this.box;
    if (!clientWidth || !clientHeight) return;
    // It is soft by nature: 800 pixels on the shorter side are plenty.
    const fit = Math.min(1.75, 800 / Math.min(clientWidth, clientHeight)) * this.scale;
    this.frame(this.now, Math.round(clientWidth * fit), Math.round(clientHeight * fit), this, this.pulse, this.centre);
  }

  /** Turning, or resting where nobody sees it. `still` keeps one picture for those who want no motion. */
  run(going, still = false) {
    const turning = going && !still && !this.lost;
    if (still && going) { if (this.look) this.steer(9); this.draw(); }
    if (this.turning === turning) return;
    this.turning = turning;
    if (!turning) return;
    let last = 0;
    const step = (now) => {
      if (!this.turning || this.lost) return;
      requestAnimationFrame(step);
      if (now - last < 1000 / 60 - 4) return;          // 60 a second, also on faster screens
      const gone = last ? Math.min(.1, (now - last) / 1000) : 0;
      if (last && !document.hidden) this.times.push(now - last);
      last = now;
      if (!this.now) return;
      this.advance(gone);
      this.draw();
      if (this.times.length >= 45) {        // fewer pixels when the graphics card is busy making songs, more when it is free again
        const middle = this.times.sort((a, b) => a - b)[22];
        this.times = [];
        if (middle > 21 && this.scale > .45) { this.scale -= .15; this.calm = 0; }
        else if (middle < 17.5 && this.scale < 1 && ++this.calm > 16) { this.scale = Math.min(1, this.scale + .15); this.calm = 0; }
      }
    };
    requestAnimationFrame(step);
  }
}
