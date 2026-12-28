// The desktop pets: each one is a kind of music, a style of art and a creature or a thing.
// A new pet is an entry in PETS. All are drawn on the same sheet of 176 by 196: the middle is
// x 88, the ground y 164, and the face is made by `face`, so that every pet looks at the pointer,
// sings, sleeps and is pleased in the same way (pets.css moves it).
const INK = "#1b1820";
const list = (count, make) => Array.from({length: count}, (_, i) => make(i)).join("");
const round = (value) => Number(value.toFixed(1));

let eyes;                      // of the face drawn last: glasses go there
/** Eyes and mouth. `kind`: big eyes with a white, or dots. `arcs`, `lips` and `throat` are other
    colours for closed eyes, a smile and an open mouth. `beak` takes the place of the mouth. */
function face({x = [70, 106], y = 99, r = 12, kind = "big", ink = INK, white = "#fff", spark = "#fff", mouth = [88, 118], size = 1,
  cheek = "#ff9db8", cheeks = [x[0] - 13, x[1] + 13, y + 16], line = 4, arcs = ink, lips = ink, throat = ink, beak = ""}) {
  eyes = [x, y, r];
  const each = (draw) => x.map(draw).join("");
  const arc = (bend) => each((at) => `<path d="M${at - r} ${round(y + (bend < 0 ? r * .3 : 0))}q${r} ${round(bend * r)} ${2 * r} 0"/>`);
  const pupil = kind === "big" ? r * .64 : r * .56;
  return `${cheek ? `<g class="cheeks" fill="${cheek}"><ellipse cx="${cheeks[0]}" cy="${cheeks[2]}" rx="${round(r * .66)}" ry="${round(r * .42)}"/><ellipse cx="${cheeks[1]}" cy="${cheeks[2]}" rx="${round(r * .66)}" ry="${round(r * .42)}"/></g>` : ""}
<g class="eyes open">${kind === "big" ? each((at) => `<ellipse cx="${at}" cy="${y}" rx="${r}" ry="${round(r * 1.16)}" fill="${white}"/>`) : ""}
<g class="pupils" fill="${ink}">${each((at) => `<ellipse cx="${at}" cy="${y + 1}" rx="${round(pupil)}" ry="${round(pupil * (kind === "big" ? 1 : 1.25))}"/><circle cx="${round(at + pupil * .38)}" cy="${round(y - pupil * .42)}" r="${round(pupil * .35)}" fill="${spark}"/>`)}</g></g>
<g class="eyes happy line" stroke="${arcs}" stroke-width="${line}">${arc(-1.15)}</g><g class="eyes shut line" stroke="${arcs}" stroke-width="${line}">${arc(.75)}</g>
${beak || `<g transform="translate(${mouth[0]} ${mouth[1]}) scale(${size})"><path class="smile line" stroke="${lips}" stroke-width="${round(line / size)}" d="M-8 0q8 8 16 0"/><path class="sing" fill="${throat}" d="M-10-2q10-2 20 0q-1 13-10 13t-10-13z"/><path class="sing" fill="#ff6f7d" d="M-5.500 7q5.500-4 11 0q-2 4-5.500 4t-5.500-4z"/></g>`}`;
}
/** A beak that opens to sing: its middle, half its width and its two colours. */
const beak = (x, y, w, light, dark) => `<path class="smile" fill="${light}" d="M${x - w} ${y}q${w}-${w * .7} ${2 * w} 0l-${w} ${w * 1.1}z"/><path class="sing" fill="${dark}" d="M${x - w * .8} ${y}h${1.6 * w}l-${.8 * w} ${w * 1.7}z"/><path class="sing" fill="${light}" d="M${x - w} ${y}q${w}-${w * .9} ${2 * w} 0l-${w} ${w * .55}z"/>`;
const feet = (fill, {x = [68, 108], y = 157, rx = 14, ry = 8, edge = "rgb(255 255 255 / .3)"} = {}) => ["left", "right"].map((side, i) => `<g class="foot ${side}"><ellipse cx="${x[i]}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${edge}" stroke-width="1.500"/></g>`).join("");
const boots = (fill, sole, {x = [66, 110], y = 147} = {}) => ["left", "right"].map((side, i) => { const out = i ? 1 : -1; return `<g class="foot ${side}"><path fill="${fill}" stroke="${INK}" stroke-width="2.500" stroke-linejoin="round" d="M${x[i] - 7} ${y}h14v8q${i ? 11 : 0} 1 ${i ? 11 : 0} 9h-${i ? 25 : 14}q${i ? 0 : -11} 0 ${i ? 0 : -11}-0q0-8 11-9z"/><path stroke="${sole}" stroke-width="3.500" stroke-linecap="round" d="M${x[i] - (i ? 6 : 16)} ${y + 17}h22"/></g>`; }).join("");
/** Pixels from rows of letters, each letter a colour. */
function pixels(rows, colours, cell, left, top) {
  const paths = {};
  rows.forEach((row, y) => { for (let x = 0; x < row.length;) { const c = row[x]; let n = 1; while (row[x + n] === c) n++; if (colours[c]) paths[c] = (paths[c] || "") + `M${left + x * cell} ${top + y * cell}h${n * cell}v${cell}h-${n * cell}z`; x += n; } });
  return Object.entries(paths).map(([c, d]) => `<path fill="${colours[c]}" d="${d}"/>`).join("");
}
const star = (x, y, r, fill, more = "") => `<path fill="${fill}" ${more} d="M${list(10, (i) => { const a = Math.PI * i / 5 - Math.PI / 2, s = i % 2 ? r * .45 : r; return `${i ? "L" : ""}${round(x + s * Math.cos(a))} ${round(y + s * Math.sin(a))}`; })}z"/>`;
const phones = (fill, pad, {x = [31, 145], y = 101, top = 42, edge = "rgb(255 255 255 / .3)"} = {}) => `<path class="line" stroke="${fill}" stroke-width="8" d="M${x[0] + 1} ${y - 1}C${x[0] + 3} ${top - 14} ${x[1] - 3} ${top - 14} ${x[1] - 1} ${y - 1}"/>${x.map((at, i) => `<rect x="${at - 10}" y="${y - 17}" width="20" height="35" rx="10" fill="${fill}" stroke="${edge}" stroke-width="1.500"/><rect x="${at + (i ? -13 : 5)}" y="${y - 13}" width="8" height="27" rx="4" fill="${pad}"/>`).join("")}`;

/** The disc of Spin: a wheel of colours, in slices because SVG has no conic gradient. */
function wheel(cx, cy, r) {
  const stops = [[0, 255, 143, 63], [.2, 240, 71, 124], [.45, 107, 91, 255], [.62, 47, 183, 216], [.82, 240, 71, 124], [1, 255, 143, 63]], slices = 60;
  return list(slices, (i) => {
    const part = i / slices, next = stops.findIndex(([at]) => at > part), [a, b] = [stops[next - 1], stops[next]], mix = (part - a[0]) / (b[0] - a[0]);
    const point = (turn) => `${round(cx + r * Math.sin(2 * Math.PI * turn))} ${round(cy - r * Math.cos(2 * Math.PI * turn))}`;
    return `<path fill="rgb(${[1, 2, 3].map((n) => Math.round(a[n] + mix * (b[n] - a[n]))).join(" ")})" d="M${cx} ${cy}L${point(part)}A${r} ${r} 0 0 1 ${point(part + 1.25 / slices)}z"/>`;
  });
}
/** The tiles of a mirror ball: rows from pole to pole, narrower towards the edge. */
function mirrors(cx, cy, r) {
  const tones = ["#f7f1ff", "#d9c8ff", "#ffd1ec", "#a9c9ff", "#fff3c9", "#b8a2f2", "#ffb3dc", "#8fb4f5"];
  return list(9, (row) => list(10, (column) => {
    const lat = (n) => Math.PI * (n / 9 - .5), lon = (n) => Math.PI * (n / 10 - .5);
    const at = (a, b) => `${round(cx + r * Math.cos(lat(a)) * Math.sin(lon(b)))} ${round(cy + r * Math.sin(lat(a)))}`;
    return `<path fill="${tones[(row * 5 + column * 3 + (row * column) % 4) % 8]}" d="M${at(row, column)}L${at(row, column + 1)}L${at(row + 1, column + 1)}L${at(row + 1, column)}z"/>`;
  }));
}

// `label` names its music in i18n.js, `kinds` are the words of a description that call it, `dance`
// is how it moves (pets.css), `hat` where a hat sits: x, y and size, `neck` where a scarf does: x, y
// and half its width, `coat` the shape a pattern is laid on in the colour `ink`. `draw(k)` gets a prefix for
// the ids of its gradients.
const PETS = {
  disc: {name: "Spin", coat: `<circle cx="88" cy="102" r="51"/>`, neck: [88, 140, 35], dance: "bob", hat: [88, 50, 1], draw: () => ({
    behind: feet("#2b2733"),
    body: `<g class="turn" style="transform-origin:88px 102px">${wheel(88, 102, 52)}${list(7, (i) => `<circle cx="88" cy="102" r="${14 + 5.800 * i}" fill="none" stroke="#000" stroke-opacity=".12" stroke-width="1.500"/>`)}</g>
<circle cx="88" cy="102" r="51" fill="none" stroke="#fff" stroke-opacity=".3" stroke-width="2"/><ellipse cx="72" cy="77" rx="23" ry="14" fill="#fff" fill-opacity=".28" transform="rotate(-28 72 77)"/>`,
    face: face({}) + phones("#2b2733", "#ff8f3f"),
  })},
  boombox: {name: "Boom", coat: `<path fill-rule="evenodd" d="M37 70h102q11 0 11 11v47H26V81q0-11 11-11zM52 82a24 24 0 1 0 .1 0zM124 82a24 24 0 1 0 .1 0z"/>`, ink: "#8a4a00", neck: [88, 133, 60], label: "spin.genre.hiphop", dance: "bounce", hat: [88, 54, .8], kinds: "hip.?hop|\\brap\\b|\\btrap\\b|boom.?bap|\\bdrill\\b|嘻哈|说唱|陷阱", draw: () => ({
    behind: `<path class="line" stroke="${INK}" stroke-width="11" d="M52 74V56q0-7 7-7h58q7 0 7 7v18"/><path class="line" stroke="#ff4d8d" stroke-width="5" d="M52 74V56q0-7 7-7h58q7 0 7 7v18"/><path class="line" stroke="${INK}" stroke-width="3" d="M136 72L152 38"/><circle cx="152" cy="37" r="4.500" fill="#29d3c2" stroke="${INK}" stroke-width="2"/>${boots("#fff", "#ff4d8d")}`,
    body: `<rect x="24" y="68" width="128" height="80" rx="13" fill="#ffc531" stroke="${INK}" stroke-width="4"/><path fill="#29d3c2" d="M26 128h124v8q0 10-11 10h-10v7q0 4-4 4t-4-4v-7H54v11q0 4-4 4t-4-4v-11h-9q-11 0-11-10z"/><path class="line" stroke="${INK}" stroke-width="4" d="M150 128v7q0 13-11 13h-10v5q0 4-4 4t-4-4v-5H54v9q0 4-4 4t-4-4v-9h-9q-13 0-13-13"/>
<rect x="70" y="76" width="36" height="16" rx="4" fill="${INK}"/><g class="reel" style="transform-origin:79px 84px"><circle cx="79" cy="84" r="5" fill="#fff"/><path stroke="${INK}" stroke-width="1.800" d="M79 79v10M74 84h10"/></g><g class="reel" style="transform-origin:97px 84px"><circle cx="97" cy="84" r="5" fill="#fff"/><path stroke="${INK}" stroke-width="1.800" d="M97 79v10M92 84h10"/></g>
${[52, 124].map((x) => `<circle cx="${x}" cy="106" r="24" fill="#ff4d8d" stroke="${INK}" stroke-width="3.500"/><circle class="cone" cx="${x}" cy="106" r="18" fill="#35203d" style="transform-origin:${x}px 106px"/>`).join("")}<path fill="#fff" fill-opacity=".85" d="M31 75l9-1-8 9zM136 142l7-1-6 6z"/>`,
    face: face({x: [52, 124], y: 106, r: 11.500, mouth: [88, 109], arcs: "#fff", cheek: ""}),
  })},
  cat: {name: "Mochi", coat: `<path d="M44 82L46 47q1-5 6-2l19 14q17-5 34 0l19-14q5-3 6 2l2 35q12 17 9 45q-3 35-53 35t-53-35q-3-28 9-45z"/>`, ink: "#b0603a", neck: [88, 128, 49], label: "spin.genre.lofi", dance: "sway", hat: [88, 56, .9], kinds: "lo.?fi|chill|bedroom|study|低保真|慵懒|轻松", draw: (k) => ({
    defs: `<radialGradient id="${k}a" cx=".4" cy=".3" r=".9"><stop stop-color="#fff3e0"/><stop offset=".62" stop-color="#f6d5ae"/><stop offset="1" stop-color="#d99f74"/></radialGradient>`,
    behind: `<g class="wag" style="transform-origin:128px 150px"><path class="line" stroke="#d99f74" stroke-width="13" d="M126 150q28 2 25-22q-2-13-12-13"/><path class="line" stroke="#f6d5ae" stroke-width="9" d="M126 150q28 2 25-22q-2-13-12-13"/></g>`,
    body: `<path fill="url(#${k}a)" stroke="#c98a5f" stroke-opacity=".75" stroke-width="2" d="M44 82L46 47q1-5 6-2l19 14q17-5 34 0l19-14q5-3 6 2l2 35q12 17 9 45q-3 35-53 35t-53-35q-3-28 9-45z"/>
<path fill="#e79a78" fill-opacity=".55" d="M51 55l14 11-15 11zM125 55l-14 11 15 11z"/><g fill="#d08457" fill-opacity=".38"><path d="M79 57q9-4 18 0l-4 20q-5 5-10 0z"/><path d="M68 62l5-2 2 14q-4 4-6 0zM108 62l-5-2-2 14q4 4 6 0z"/><ellipse cx="120" cy="140" rx="17" ry="13"/><ellipse cx="47" cy="132" rx="8" ry="14"/></g><ellipse cx="88" cy="142" rx="27" ry="17" fill="#fffaf1" fill-opacity=".75"/>
<path class="line" stroke="#b9784f" stroke-width="1.600" stroke-opacity=".8" d="M48 111l-14-3M48 117l-14 2M128 111l14-3M128 117l14 2"/><ellipse cx="70" cy="156" rx="13" ry="7" fill="#fff3e0" stroke="#c98a5f" stroke-opacity=".7" stroke-width="1.500"/><ellipse cx="106" cy="156" rx="13" ry="7" fill="#fff3e0" stroke="#c98a5f" stroke-opacity=".7" stroke-width="1.500"/>`,
    face: face({kind: "dot", x: [68, 108], y: 100, r: 12, ink: "#4b2c22", mouth: [88, 114], size: .8, line: 3.500, cheek: "#f08a7c"}) + `<path fill="#d4686a" d="M84 107h8l-4 5z"/>` + phones("#7f9c91", "#f4e6cf", {x: [36, 140], y: 95, top: 38}),
  })},
  frog: {name: "Bit", eyes: [[56.5, 119.5], 79.5, 9], coat: `<path d="M46 69h21v7h7v7h28v-7h7v-7h21v7h7v14h7v35h-7v14h-7v7H46v-7h-7v-14h-7V90h7V76h7z"/>`, ink: "#12502a", neck: [88, 131, 45], label: "pet.kind.chiptune", dance: "step", hat: [88, 60, 1], kinds: "chip.?tune|8.?bit|16.?bit|pixel|video.?game|bitpop|芯片|像素|游戏", draw: () => ({
    behind: `<g class="foot left">${pixels(["ggg", "GGGG"], {g: "#58c94c", G: "#2f8f3a"}, 7, 39, 146)}</g><g class="foot right">${pixels([" ggg", "GGGG"], {g: "#58c94c", G: "#2f8f3a"}, 7, 109, 146)}</g>`,
    body: pixels([
      "   kkk    kkk   ", "  kgggk  kgggk  ", " kgggggkkgggggk ", " kgggggggggggGk ", "kggggggggggggGGk", "kggggggggggggGGk", "kggggggggggggGGk", "kgggllllllllgGGk",
      "kggllllllllllGGk", " kglllllllllLGk ", "  kGLLLLLLLLGk  ", "   kkkkkkkkkk   "],
    {k: "#12321f", g: "#6fe35c", G: "#3fae45", l: "#eaffb5", L: "#c2e07a"}, 7, 32, 62),
    face: `<g class="cheeks" fill="#ff8aa8"><path d="M46 111h14v7H46zM116 111h14v7h-14z"/></g><g class="eyes open"><path fill="#fff" d="M46 69h21v21H46zM109 69h21v21h-21z"/><g class="pupils near" fill="#12321f"><path d="M49.500 73h14v14h-14zM112.500 73h14v14h-14z"/><path fill="#fff" d="M56.500 73h7v7h-7zM119.500 73h7v7h-7z"/></g></g>
<g class="eyes happy" fill="#12321f"><path d="M46 83h7v7h-7zM53 76h7v7h-7zM60 83h7v7h-7zM109 83h7v7h-7zM116 76h7v7h-7zM123 83h7v7h-7z"/></g><g class="eyes shut" fill="#12321f"><path d="M46 83h21v7H46zM109 83h21v7h-21z"/></g><path class="smile" fill="#12321f" d="M67 104h7v7h-7zM74 111h28v7H74zM102 104h7v7h-7z"/><path class="sing" fill="#12321f" d="M74 104h28v21H74z"/><path class="sing" fill="#ff6f7d" d="M81 118h14v7H81z"/>`,
  })},
  fox: {name: "Vixa", coat: `<path d="M46 60l22 15q20-6 40 0l22-15q6 30-4 48q-14 24-38 28q-24-4-38-28q-10-18-4-48zM64 122q-12 18-8 38h64q4-20-8-38z"/>`, ink: "#ff4fd8", neck: [88, 136, 24], label: "spin.genre.synthwave", dance: "glide", hat: [88, 68, .9], glow: true, kinds: "synth.?wave|retro.?wave|dark.?synth|outrun|cyber|合成器浪潮|赛博", draw: (k) => ({
    defs: `<linearGradient id="${k}a" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#ffd84a"/><stop offset=".55" stop-color="#ff4fa0"/><stop offset="1" stop-color="#8a3dff"/></linearGradient>`,
    behind: `<g><circle cx="88" cy="86" r="50" fill="url(#${k}a)"/><path fill="#150a2f" d="M36 92h104v3H36zM37 101h102v4H37zM40 111h96v5H40zM46 122h84v6H46z"/></g><g class="wag" style="transform-origin:120px 152px"><path fill="#150a2f" stroke="#29f0ff" stroke-width="3" stroke-linejoin="round" d="M112 156q34 6 38-24q1-13-5-20q-3 14-15 18t-18 26z"/><path class="line" stroke="#ff4fd8" stroke-width="2.500" d="M137 128q8-4 10-11"/></g>`,
    body: `<path fill="#150a2f" stroke="#29f0ff" stroke-width="3" stroke-linejoin="round" d="M64 122q-12 18-8 38h64q4-20-8-38z"/><path class="line" stroke="#ff4fd8" stroke-width="2.500" d="M76 160q-4-16 12-26q16 10 12 26"/><path fill="#150a2f" stroke="#29f0ff" stroke-width="3" stroke-linejoin="round" d="M46 60l22 15q20-6 40 0l22-15q6 30-4 48q-14 24-38 28q-24-4-38-28q-10-18-4-48z"/><path class="line" stroke="#ff4fd8" stroke-width="2.500" stroke-linejoin="round" d="M53 72l9 7-9 10zM123 72l-9 7 9 10zM54 104q20-2 34 22q14-24 34-22"/>`,
    face: face({kind: "dot", x: [71, 105], y: 98, r: 10, ink: "#fff36b", spark: "#150a2f", mouth: [88, 120], size: .62, line: 3, cheek: ""}) + `<path fill="#ff4fd8" d="M83 111h10l-5 6z"/>`,
  })},
  amp: {name: "Volt", coat: `<path fill-rule="evenodd" d="M43 64h90q7 0 7 7v76q0 7-7 7H43q-7 0-7-7V71q0-7 7-7zM43 86h90v62H43z"/>`, neck: [88, 150, 50], label: "spin.genre.rock", dance: "headbang", hat: [88, 62, .9], kinds: "\\brock\\b|grunge|\\bindie\\b|guitar solo|摇滚|电吉他", draw: (k) => ({
    defs: `<pattern id="${k}a" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><circle cx="3.500" cy="3.500" r="2.100" fill="#ffb1a6"/></pattern>`,
    behind: `<path fill="#ffdf2e" stroke="${INK}" stroke-width="3" stroke-linejoin="round" d="M88 24l13 20 20-15 2 25 27-7-11 23 27 6-22 16 20 18-27 3 9 24-25-7H55l-25 7 9-24-27-3 20-18L10 76l27-6-11-23 27 7 2-25 20 15z"/><path class="line" stroke="${INK}" stroke-width="4" d="M140 146q20 2 14 14q-6 8-18 4"/>${feet("#222", {y: 158, rx: 13, ry: 7})}`,
    body: `<rect x="34" y="62" width="108" height="94" rx="9" fill="#e5262f" stroke="${INK}" stroke-width="4"/><rect x="43" y="86" width="90" height="62" rx="5" fill="#fff4e2" stroke="${INK}" stroke-width="3"/><rect x="43" y="86" width="90" height="62" rx="5" fill="url(#${k}a)"/>${list(5, (i) => `<g class="reel" style="transform-origin:${54 + 17 * i}px 74.500px"><circle cx="${54 + 17 * i}" cy="74.500" r="5" fill="#fff" stroke="${INK}" stroke-width="2.200"/><path stroke="${INK}" stroke-width="2.200" d="M${54 + 17 * i} 74.500v-4"/></g>`)}`,
    face: `<path fill="${INK}" d="M52 96l-3-9 17 6zM124 96l3-9-17 6z"/>` + face({x: [68, 108], y: 109, r: 13, mouth: [88, 129], size: 1.050}) ,
  })},
  bat: {name: "Riff", coat: `<path d="M62 78L58 50l18 15q12-4 24 0l18-15-4 28q12 16 10 40q-3 36-36 38q-33-2-36-38q-2-24 10-40z"/>`, ink: "#e9e2d0", neck: [88, 127, 35], label: "spin.genre.metal", dance: "headbang", hat: [88, 68, .9], kinds: "metal|hard.?core|djent|doom|金属|重金属", draw: (k) => ({
    defs: `<pattern id="${k}a" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(28)"><path stroke="#e9e2d0" stroke-width="1" d="M0 1h5"/></pattern>`,
    behind: `${["left", "right"].map((side, i) => `<g class="wing ${side}" style="transform-origin:88px 112px"><g ${i ? `transform="translate(176) scale(-1 1)"` : ""}><path fill="#17151b" stroke="#e9e2d0" stroke-width="2.200" stroke-linejoin="round" d="M66 100Q44 62 12 72q8 10 5 22q12-3 16 9q11-5 15 8q10-4 18 14z"/><path fill="url(#${k}a)" d="M66 100Q44 62 12 72q8 10 5 22q12-3 16 9q11-5 15 8q10-4 18 14z"/><path class="line" stroke="#e9e2d0" stroke-width="1.600" d="M62 102Q42 78 14 73M60 106Q42 92 18 94M60 111Q48 102 34 103"/></g></g>`).join("")}`,
    body: `<path fill="#17151b" stroke="#e9e2d0" stroke-width="2.500" stroke-linejoin="round" d="M62 78L58 50l18 15q12-4 24 0l18-15-4 28q12 16 10 40q-3 36-36 38q-33-2-36-38q-2-24 10-40z"/><path fill="url(#${k}a)" d="M102 68q14 12 16 34q4 46-26 53q18-26 10-87z"/><path fill="#8d1420" d="M64 60l8 8-6 6zM112 60l-8 8 6 6z"/><g fill="#d8d2c2" stroke="#17151b" stroke-width="1.200">${list(5, (i) => `<path d="M${66 + 10 * i} ${135 + 3 * Math.sin(Math.PI * i / 4)}l4-9 4 9z"/>`)}</g><path class="line" stroke="#e9e2d0" stroke-width="2" d="M64 136q24 7 48 0"/><path fill="#17151b" stroke="#e9e2d0" stroke-width="2" d="M72 152l-3 10h12l-2-9zM104 152l3 10H95l2-9z"/>`,
    face: face({x: [74, 102], y: 97, r: 10.500, white: "#fff0c4", mouth: [88, 113], size: .85, ink: "#17151b", arcs: "#fff0c4", lips: "#fff0c4", throat: "#8d1420", cheek: "", line: 3}) + `<path fill="#fff" d="M80 113l3 7 3-6zM96 113l-3 7-3-6z"/>`,
  })},
  hedgehog: {name: "Spike", coat: `<path d="M44 112l5-22 9-13 14-8 17-3 16 4 14 8 8 14 5 20-3 21-10 15-15 8-17 2-17-3-14-8-9-14z"/>`, ink: "#b5703a", neck: [88, 143, 34], label: "pet.kind.punk", dance: "hop", hat: [88, 50, .7], kinds: "punk|garage|\\bemo\\b|\\bska\\b|朋克", draw: () => {
    const quills = list(17, (i) => { const a = Math.PI * (i / 16 * 1.300 - 1.150), out = i % 2 ? 66 : 73; const at = (r, b) => `${round(88 + r * Math.cos(b))} ${round(110 + r * Math.sin(b))}`; return `${i ? "L" : "M"}${at(47, a - .120)}L${at(out, a)}L${at(47, a + .120)}`; });
    return {
      behind: `<path fill="#fdfbf4" stroke="#fdfbf4" stroke-width="9" stroke-linejoin="round" d="${quills}z"/><path fill="#26232b" d="${quills}z"/><g stroke="#fdfbf4" stroke-width="1.300" stroke-opacity=".55"><path d="M40 82l12 9M46 70l11 12M34 100l14 4M136 82l-12 9M130 70l-11 12M142 100l-14 4"/></g>${feet("#e8bd92", {y: 158, rx: 12, ry: 6, edge: "#fdfbf4"})}`,
      body: `<path fill="#ff2f86" stroke="#fdfbf4" stroke-width="3" stroke-linejoin="round" d="M68 72l3-34 9 16 8-26 8 26 9-16 3 34z"/><path fill="#f4d3ab" stroke="#fdfbf4" stroke-width="4" stroke-linejoin="round" d="M44 112l5-22 9-13 14-8 17-3 16 4 14 8 8 14 5 20-3 21-10 15-15 8-17 2-17-3-14-8-9-14z"/><path fill="#c9e04b" fill-opacity=".9" d="M99 146l22-9 4 10-22 9z"/><path stroke="#6f7f16" stroke-width="1" d="M103 149l17-7M105 153l17-7"/><path class="line" stroke="#8b8f98" stroke-width="2.600" d="M50 124l13 10M50 124q-5 3-2 7l12 9q5 1 4-5"/>`,
      face: face({x: [70, 106], y: 102, r: 12, mouth: [88, 126], size: .95, cheek: "#ff7d63"}) + `<path class="line" stroke="${INK}" stroke-width="4" d="M57 86l19 4M119 86l-19 4"/><ellipse cx="88" cy="115" rx="6.500" ry="5" fill="${INK}"/>`,
    };
  }},
  owl: {name: "Deco", coat: `<path d="M46 58l16 9q26-9 52 0l16-9q3 20-1 32q5 40-13 58q-12 9-28 9t-28-9q-18-18-13-58q-4-12-1-32z"/>`, ink: "#f1d488", neck: [88, 121, 42], label: "spin.genre.jazz", dance: "sway", hat: [88, 43, .6], kinds: "jazz|swing|be.?bop|big band|bossa|爵士", draw: (k) => ({
    defs: `<linearGradient id="${k}a" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#f7e2a0"/><stop offset=".5" stop-color="#c99a3c"/><stop offset="1" stop-color="#f1d488"/></linearGradient>`,
    behind: `<g class="foot left"><path class="line" stroke="url(#${k}a)" stroke-width="4" d="M72 152v8M64 163l8-4 8 4"/></g><g class="foot right"><path class="line" stroke="url(#${k}a)" stroke-width="4" d="M104 152v8M96 163l8-4 8 4"/></g>`,
    body: `<path fill="#10263f" stroke="url(#${k}a)" stroke-width="3" stroke-linejoin="round" d="M46 58l16 9q26-9 52 0l16-9q3 20-1 32q5 40-13 58q-12 9-28 9t-28-9q-18-18-13-58q-4-12-1-32z"/>${[[70, 128], [88, 128], [106, 128], [79, 142], [97, 142]].map(([x, y]) => `<g fill="none" stroke="url(#${k}a)" stroke-width="1.700"><path d="M${x - 9} ${y}a9 9 0 0 0 18 0M${x - 5.500} ${y}a5.500 5.500 0 0 0 11 0M${x} ${y}v9"/></g>`).join("")}<g fill="none" stroke="url(#${k}a)" stroke-width="2"><path d="M49 104q-3 24 8 42M55 104q-2 18 6 32M127 104q3 24-8 42M121 104q2 18-6 32"/></g>
<path fill="#10263f" stroke="url(#${k}a)" stroke-width="2.500" d="M44 62q44-15 88 0q-3 7-10 6q-34-10-68 0q-7 1-10-6z"/><path fill="#10263f" stroke="url(#${k}a)" stroke-width="2.500" stroke-linejoin="round" d="M62 57l3-18q12-7 23-1q11-6 23 1l3 18q-26-6-52 0z"/><path fill="url(#${k}a)" d="M62 57l1-6q25-7 50 0l1 6q-26-6-52 0z"/>`,
    face: `<g fill="none" stroke="url(#${k}a)"><circle cx="69" cy="91" r="18" stroke-width="3" fill="#1c3a5c"/><circle cx="107" cy="91" r="18" stroke-width="3" fill="#1c3a5c"/></g>` + face({x: [69, 107], y: 91, r: 12, white: "#fff6da", cheek: "", ink: "#10263f", arcs: "#f7e2a0", beak: beak(88, 100, 7, "#f1d488", "#a87a24")}) + `<path fill="#c8293b" d="M88 119l-13-7v14zM88 119l13-7v14z"/><circle cx="88" cy="119" r="3.500" fill="#f1d488"/>`,
  })},
  hound: {name: "Indigo", coat: `<path d="M58 118q-10 24-4 40h68q6-16-4-40zM50 92q-2-32 38-34q40 2 38 34q2 38-38 42q-40-4-38-42z"/>`, neck: [88, 133, 29], label: "spin.genre.blues", dance: "sway", hat: [88, 40, .5], kinds: "blues|delta|harmonica|布鲁斯|蓝调|口琴", draw: () => ({
    behind: `<g class="wag" style="transform-origin:122px 148px"><path class="line" stroke="#17305e" stroke-width="10" d="M122 148q20-4 24-26"/></g>${feet("#17305e", {y: 157, rx: 15, edge: "#7fb0e6"})}`,
    body: `<path fill="#2a5298" d="M58 118q-10 24-4 40h68q6-16-4-40z"/><path fill="#cfe4fb" d="M76 128q12 8 24 0l5 30H71z"/><path fill="#2a5298" d="M50 92q-2-32 38-34q40 2 38 34q2 38-38 42q-40-4-38-42z"/><path fill="#cfe4fb" d="M62 116q8-16 26-15q18-1 26 15q-3 17-26 18q-23-1-26-18z"/>
<g class="ear left" style="transform-origin:54px 78px"><path fill="#17305e" d="M56 74q-20 4-24 32q-1 22 12 24q14-2 13-30z"/><path class="line" stroke="#7fb0e6" stroke-width="1.700" d="M40 100q0 14 5 22M46 92q-1 14 3 24"/></g><g class="ear right" style="transform-origin:122px 78px"><path fill="#17305e" d="M120 74q20 4 24 32q1 22-12 24q-14-2-13-30z"/><path class="line" stroke="#7fb0e6" stroke-width="1.700" d="M136 100q0 14-5 22M130 92q1 14-3 24"/></g><g class="line" stroke="#7fb0e6" stroke-width="1.700"><path d="M60 146q0 6 2 11M66 142q0 8 2 15M116 146q0 6-2 11M110 142q0 8-2 15M80 74h16M78 79h20"/></g>
<path fill="#0f2144" d="M42 68q46-14 92 0q-1 6-8 6q-38-10-76 0q-7 0-8-6z"/><path fill="#0f2144" d="M62 63l2-24q24-5 48 0l2 24q-26-6-52 0z"/><path fill="#e08a3a" d="M62.500 58l.5-7q25-6 50 0l.5 7q-25-5-51 0z"/>`,
    face: face({x: [72, 104], y: 92, r: 10.500, mouth: [88, 121], size: .9, ink: "#0f2144", cheek: ""}) + `<path fill="#2a5298" d="M60 80h24v8q-12-4-24 2zM116 80H92v8q12-4 24 2z"/><ellipse cx="88" cy="108" rx="8.500" ry="6" fill="#0f2144"/><ellipse cx="85.500" cy="106" rx="2.500" ry="1.500" fill="#7fb0e6"/>`,
  })},
  penguin: {name: "Maestro", coat: `<path fill-rule="evenodd" d="M88 48q42 1 44 56q1 52-44 53q-45-1-44-53q2-55 44-56zM88 82q9-16 23-9q14 9 11 36q-2 43-34 44q-32-1-34-44q-3-27 11-36q14-7 23 9z"/>`, neck: [88, 114, 43], label: "pet.kind.classical", dance: "conduct", hat: [88, 48, .9], kinds: "classical|orchestr|symphon|baroque|string quartet|concerto|古典|交响|管弦|巴洛克", draw: (k) => ({
    defs: `<radialGradient id="${k}a" cx=".38" cy=".3" r=".9"><stop stop-color="#fff"/><stop offset=".7" stop-color="#f1f5fb"/><stop offset="1" stop-color="#c3d1e6"/></radialGradient>`,
    behind: `${feet("#f0a93b", {y: 158, rx: 14, ry: 6, edge: "#b97713"})}<g class="wing left" style="transform-origin:48px 98px"><path fill="#1f4fae" d="M50 92q-22 14-24 40q12 0 26-16z"/></g><g class="baton" style="transform-origin:128px 100px"><path fill="#1f4fae" d="M126 92q22 2 28-20q-14-4-30 6z"/><path class="line" stroke="#e9d9b4" stroke-width="3" d="M150 76l12-32"/><circle cx="150" cy="77" r="4" fill="#7b4a22"/></g>`,
    body: `<path fill="#1f4fae" d="M88 48q42 1 44 56q1 52-44 53q-45-1-44-53q2-55 44-56z"/><path fill="url(#${k}a)" d="M88 82q9-16 23-9q14 9 11 36q-2 43-34 44q-32-1-34-44q-3-27 11-36q14-7 23 9z"/>
<g class="line" stroke="#2f62c4" stroke-width="1.700"><path d="M88 150q-16-3-20-18q8-2 11 6q-1-9 9-13q10 4 9 13q3-8 11-6q-4 15-20 18z"/><path d="M88 146v-12M74 137q5 1 7 7M102 137q-5 1-7 7"/><path d="M52 90q-4 12-2 26M124 90q4 12 2 26" stroke="#8fb0ea"/></g><g fill="#8fb0ea"><circle cx="88" cy="56" r="2"/><circle cx="80" cy="58" r="1.500"/><circle cx="96" cy="58" r="1.500"/><circle cx="73" cy="62" r="1.200"/><circle cx="103" cy="62" r="1.200"/></g>`,
    face: face({kind: "dot", x: [72, 104], y: 91, r: 11, ink: "#122b62", cheek: "#f6a6a0", cheeks: [64, 112, 104], beak: beak(88, 100, 8, "#f7b648", "#c77a12"), line: 3.500}) + `<path fill="#122b62" d="M88 118l-12-6v13zM88 118l12-6v13z"/><circle cx="88" cy="118" r="3" fill="#f7b648"/>`,
  })},
  cube: {name: "Tekk", eyes: [[65, 99], 102, 10], coat: `<path fill-rule="evenodd" d="M40 74h84v78H40zM48 82h68v46H48zM124 74l20-20v78l-20 20zM40 74l20-20h84l-20 20z"/>`, neck: [82, 131, 42], label: "spin.genre.techno", dance: "pump", hat: [80, 64, .9], kinds: "techno|house|\\bedm\\b|trance|electro|drum.?(and|n|&).?bass|\\bdnb\\b|dub.?step|industrial|电子|电音|舞曲", draw: () => ({
    behind: `${[[24, 118, 9, "#7b61ff"], [148, 76, 7, "#ffb020"], [30, 66, 6, "#ff4f79"]].map(([x, y, s, c]) => `<g class="orbit"><path fill="${c}" d="M${x} ${y}h${s}v${s}h-${s}z"/><path fill="#fff" fill-opacity=".45" d="M${x} ${y}l${s / 2}-${s / 2}h${s}l-${s / 2} ${s / 2}z"/><path fill="#000" fill-opacity=".3" d="M${x + s} ${y}l${s / 2}-${s / 2}v${s}l-${s / 2} ${s / 2}z"/></g>`).join("")}${["left", "right"].map((side, i) => `<g class="foot ${side}"><path fill="#1f7a72" d="M${52 + 38 * i} 150h22v12H${52 + 38 * i}z"/><path fill="#0f4843" d="M${74 + 38 * i} 150l7-6v12l-7 6z"/></g>`).join("")}`,
    body: `<path fill="#8ff5e4" d="M40 74l20-20h84l-20 20z"/><path fill="#1c8a80" d="M124 74l20-20v78l-20 20z"/><path fill="#36c9b8" d="M40 74h84v78H40z"/><rect x="48" y="82" width="68" height="46" rx="4" fill="#0c1f24"/><g fill="#0c1f24" fill-opacity=".45">${list(3, (i) => `<path d="M129 ${92 + 12 * i}l10-10v5l-10 10z"/>`)}</g><g>${list(8, (i) => `<rect class="bar" x="${50 + 8.300 * i}" y="133" width="5.500" height="13" fill="${["#ff4f79", "#ffb020", "#f7f06b", "#fff"][i % 4]}" style="transform-origin:0 146px;animation-delay:-${(i * .370) % 1}s"/>`)}</g><path class="line" stroke="#1c8a80" stroke-width="4" d="M92 64V44"/><circle class="lamp" cx="92" cy="41" r="6" fill="#ff4f79"/>`,
    face: `<g class="eyes open"><g class="pupils" fill="#7dffe9"><path d="M58 94h14v16H58zM92 94h14v16H92z"/></g></g><g class="eyes happy line" stroke="#7dffe9" stroke-width="5"><path d="M57 107l8-9 8 9M91 107l8-9 8 9"/></g><g class="eyes shut line" stroke="#7dffe9" stroke-width="5"><path d="M58 104h14M92 104h14"/></g><path class="smile line" stroke="#7dffe9" stroke-width="4" d="M74 116h16"/><path class="sing" fill="#7dffe9" d="M74 111h16v11H74z"/>`,
  })},
  mirrorball: {name: "Glitz", coat: `<circle cx="88" cy="100" r="50"/>`, ink: "#7a4fd0", neck: [88, 136, 36], label: "spin.genre.disco", dance: "bounce", hat: [88, 53, .9], kinds: "disco|funk|groov|dance.?pop|迪斯科|放克|律动", draw: () => ({
    behind: `<path fill="#fff" fill-opacity=".9" d="M87 12h2v34h-2z"/><rect x="79" y="42" width="18" height="10" rx="3" fill="#c9b6f5"/><g class="beams" style="transform-origin:88px 100px"><path fill="#ff9de2" fill-opacity=".28" d="M88 100L6 40v26zM88 100l82-60v26z"/><path fill="#9dc3ff" fill-opacity=".28" d="M88 100L4 130v24zM88 100l84 30v24z"/></g>${["left", "right"].map((side, i) => `<g class="foot ${side}"><path fill="#ff5fb8" d="M${58 + 38 * i} 146h15v8q9 0 9 6H${58 + 38 * i}z"/><circle cx="${63 + 38 * i}" cy="162" r="3.500" fill="#ffd84a"/><circle cx="${76 + 38 * i}" cy="162" r="3.500" fill="#ffd84a"/></g>`).join("")}`,
    body: `<circle cx="88" cy="100" r="50" fill="#7f6cc4"/><g stroke="#7f6cc4" stroke-width="1.200">${mirrors(88, 100, 50)}</g><circle cx="88" cy="100" r="50" fill="none" stroke="#5a489b" stroke-width="2.500"/>${star(56, 66, 9, "#fff", `class="twinkle"`)}${star(127, 126, 7, "#fff", `class="twinkle late"`)}`,
    face: `<ellipse cx="88" cy="106" rx="37" ry="27" fill="#fff" fill-opacity=".5"/>` + face({x: [71, 105], y: 100, r: 12.500, mouth: [88, 119], cheek: "#ff5fb8"}),
  })},
  turtle: {name: "Dub", coat: `<path d="M56 104q0-34 32-34t32 34q2 42-32 46q-34-4-32-46z"/>`, ink: "#2c6b38", neck: [88, 133, 29], label: "pet.kind.reggae", dance: "sway", hat: [88, 50, .8], kinds: "reggae|\\bdub\\b|dance.?hall|island|雷鬼", draw: (k) => {
    const colours = ["#d8342c", "#f3c12f", "#2f9e4f", "#f3c12f", "#d8342c", "#2f9e4f"];
    const knit = (cx, cy, rx, ry, rows, high) => colours.slice(0, rows).map((colour, i) => { const y = cy - ry + i * high, half = (at) => rx * Math.sqrt(Math.max(0, 1 - ((at - cy) / ry) ** 2)), w = Math.max(half(y), half(y + high)); return `<path fill="${colour}" d="M${round(cx - w)} ${y}h${round(2 * w)}v${high + .5}h-${round(2 * w)}z"/><path fill="none" stroke="#000" stroke-opacity=".2" stroke-width="1.300" d="${list(Math.ceil(2 * w / 7), (n) => `M${round(cx - w + n * 7)} ${y + 2}l3.500 4 3.500-4`)}"/>`; }).join("");
    return {
      defs: `<clipPath id="${k}a"><path d="M30 146q-4-76 58-78q62 2 58 78q-58 16-116 0z"/></clipPath><clipPath id="${k}b"><path d="M60 86q-4-32 28-33q32 1 28 33q-28-8-56 0z"/></clipPath>`,
      behind: `<g class="foot left"><ellipse cx="42" cy="152" rx="16" ry="9" fill="#5fae5a" stroke="#2c6b38" stroke-width="2"/></g><g class="foot right"><ellipse cx="134" cy="152" rx="16" ry="9" fill="#5fae5a" stroke="#2c6b38" stroke-width="2"/></g><g clip-path="url(#${k}a)">${knit(88, 146, 62, 78, 6, 14)}</g><path fill="none" stroke="#5d3b1e" stroke-width="4" d="M30 146q-4-76 58-78q62 2 58 78q-58 16-116 0z"/>`,
      body: `<path fill="#7cc46c" stroke="#2c6b38" stroke-width="2.500" d="M56 104q0-34 32-34t32 34q2 42-32 46q-34-4-32-46z"/><path fill="#d9efa9" d="M68 130q20 10 40 0q-3 16-20 18q-17-2-20-18z"/><g class="line" stroke="#6b4524" stroke-width="6"><path d="M59 84q-9 14-6 30M66 82q-4 8-3 16M117 84q9 14 6 30M110 82q4 8 3 16"/></g><g clip-path="url(#${k}b)">${knit(88, 86, 29, 33, 4, 9)}</g><path fill="none" stroke="#5d3b1e" stroke-width="2.500" d="M60 86q-4-32 28-33q32 1 28 33q-28-8-56 0z"/>`,
      face: face({x: [75, 101], y: 105, r: 10, mouth: [88, 122], size: .85, cheek: "#f08a6b", ink: "#1f3a22"}),
    };
  }},
  uke: {name: "Fern", coat: `<path d="M88 74q28-3 30 16q1 10-3 14q22 8 19 30q-4 25-46 25t-46-25q-3-22 19-30q-4-4-3-14q2-19 30-16z"/>`, ink: "#8a4f1d", neck: [88, 105, 26], label: "spin.genre.folk", dance: "sway", hat: [88, 32, .4], kinds: "folk|acoustic|ukulele|singer.?songwriter|banjo|民谣|木吉他|尤克里里", draw: () => ({
    behind: feet("#8a5a35", {y: 159, rx: 13, ry: 6, edge: "#fff3dc"}) + `<path fill="#7b4c2d" stroke="#fff3dc" stroke-width="1.700" stroke-dasharray="4 3" d="M79 30q9-7 18 0l-2 52H81z"/><g fill="#f4e3c1"><circle cx="75" cy="33" r="4"/><circle cx="75" cy="43" r="4"/><circle cx="101" cy="33" r="4"/><circle cx="101" cy="43" r="4"/></g><path stroke="#d8b98c" stroke-width="1.500" d="M81 52h14M81 60h14M81 68h14"/>`,
    body: `<path fill="#e2a45c" d="M88 74q28-3 30 16q1 10-3 14q22 8 19 30q-4 25-46 25t-46-25q-3-22 19-30q-4-4-3-14q2-19 30-16z"/><path fill="none" stroke="#fff3dc" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round" d="M88 80q22-3 24 11q1 9-6 14q25 6 22 28q-4 20-40 20t-40-20q-3-22 22-28q-7-5-6-14q2-14 24-11z"/><circle cx="88" cy="93" r="11" fill="#5c3720"/><path stroke="#fff3dc" stroke-width="1.200" stroke-opacity=".85" d="M83 30v74M86.500 30v74M90 30v74M93.500 30v74"/>
${[[58, 146, "#e8584f"], [120, 144, "#3f8f7a"]].map(([x, y, c]) => `<g>${list(5, (i) => `<circle cx="${round(x + 5 * Math.cos(1.257 * i))}" cy="${round(y + 5 * Math.sin(1.257 * i))}" r="3.600" fill="${c}"/>`)}<circle cx="${x}" cy="${y}" r="3" fill="#ffd66b"/></g>`).join("")}<path class="line" stroke="#3f8f7a" stroke-width="2.400" d="M65 150q6 4 12 1M113 149q-5 4-11 2"/>`,
    face: face({kind: "dot", x: [69, 107], y: 122, r: 11, mouth: [88, 131], size: .9, ink: "#3b2114", cheek: "#ef7b5d"}),
  })},
  cactus: {name: "Dusty", coat: `<path d="M60 84q0-28 28-28t28 28v50q0 18-28 18t-28-18z"/>`, ink: "#f7e6c1", neck: [88, 123, 29], label: "spin.genre.country", dance: "bounce", hat: [88, 36, .5], kinds: "country|western|americana|bluegrass|乡村|西部|牛仔", draw: () => ({
    behind: `<circle cx="88" cy="96" r="58" fill="#f6b24b"/><path fill="#ee7f3f" d="M33 114q55-12 110 0q-10 32-37 40H70q-27-8-37-40z"/><path fill="#c9512f" d="M43 132q45-10 90 0q-10 16-27 22H70q-17-6-27-22z"/>${boots("#7a3b22", "#3c1c12", {y: 144})}`,
    body: `<g class="wave left" style="transform-origin:62px 116px"><path class="line" stroke="#1f6b4a" stroke-width="17" d="M64 118H48q-8 0-8-9V92"/><path class="line" stroke="#2f8f62" stroke-width="5" d="M44 110V94"/></g><g class="wave right" style="transform-origin:114px 108px"><path class="line" stroke="#1f6b4a" stroke-width="17" d="M112 110h14q9 0 9-9V82"/><path class="line" stroke="#2f8f62" stroke-width="5" d="M131 100V84"/></g><path fill="#1f6b4a" d="M60 84q0-28 28-28t28 28v50q0 18-28 18t-28-18z"/><path class="line" stroke="#2f8f62" stroke-width="5" d="M72 72q-3 8-3 60M104 72q3 8 3 60"/><g class="line" stroke="#f7e6c1" stroke-width="1.600"><path d="M66 128l-3 3M66 128l3 3M110 128l-3 3M110 128l3 3M88 72l-3-3M88 72l3-3M66 82l-3 3M110 82l3 3"/></g>
<path fill="#d63c36" d="M60 122q28 10 56 0l-3 12q-10 4-17 3l-8 13-8-13q-7 1-17-3z"/><g fill="#f7e6c1"><circle cx="74" cy="131" r="1.700"/><circle cx="88" cy="135" r="1.700"/><circle cx="102" cy="131" r="1.700"/></g><path fill="#7a3b22" d="M36 62q10 8 24 4q28-8 56 0q14 4 24-4q-3 15-20 16q-32-9-64 0q-17-1-20-16z"/><path fill="#934a2b" d="M60 66l5-28q8-9 23-2q15-7 23 2l5 28q-28-8-56 0z"/><path fill="#f6b24b" d="M61 62l1.500-7q25-7 51 0l1.500 7q-27-7-54 0z"/>`,
    face: face({kind: "dot", x: [75, 101], y: 97, r: 11, mouth: [88, 111], size: .85, ink: "#0e2f21", cheek: "#f0785a"}),
  })},
  bunny: {name: "Popo", coat: `<path d="M60 78Q44 28 62 20q17-3 21 54zM116 78q16-50-2-58q-17-3-21 54zM40 104q2-38 48-38t48 38q1 25-20 32q9 12 6 24H54q-3-12 6-24q-21-7-20-32z"/>`, ink: "#ff5fae", neck: [88, 138, 30], label: "spin.genre.kpop", dance: "hop", hat: [88, 70, .8], kinds: "k.?pop|\\bpop\\b|idol|bubble.?gum|teen|流行|偶像", draw: (k) => {
    const ears = `<path d="M60 78Q44 28 62 20q17-3 21 54zM116 78q16-50-2-58q-17-3-21 54z"/>`, head = `<path d="M40 104q2-38 48-38t48 38q1 25-20 32q9 12 6 24H54q-3-12 6-24q-21-7-20-32z"/>`;
    return {
      defs: `<linearGradient id="${k}a" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#ffc3e4"/><stop offset=".5" stop-color="#ffd9ef"/><stop offset="1" stop-color="#c9c4ff"/></linearGradient>`,
      behind: `<g class="baton" style="transform-origin:132px 140px"><path class="line" stroke="#fff" stroke-width="14" d="M130 140l14-24"/><circle cx="149" cy="104" r="19" fill="#fff"/><path class="line" stroke="#8f7bff" stroke-width="7" d="M130 140l14-24"/><circle class="lamp" cx="149" cy="104" r="14" fill="#ffe45c"/>${star(149, 104, 8, "#fff")}</g><g fill="#fff" stroke="#fff" stroke-width="11" stroke-linejoin="round">${ears}${head}</g>`,
      body: `<g fill="url(#${k}a)" stroke="#ff8cc6" stroke-width="2.500" stroke-linejoin="round">${ears}${head}</g><g fill="#ff8cc6" fill-opacity=".6"><path d="M65 68q-9-34-1-40q8 0 11 38zM111 68q9-34 1-40q-8 0-11 38z"/></g><path fill="#fff" d="M66 146q22 8 44 0l3 14H63z"/><path fill="#8f7bff" d="M88 143l-14-6v13zM88 143l14-6v13z"/><circle cx="88" cy="143" r="4" fill="#ffe45c"/>${star(52, 84, 8, "#ffe45c", `stroke="#fff" stroke-width="2"`)}`,
      face: face({x: [68, 108], y: 104, r: 12.500, white: "#fff", ink: "#5b2a86", mouth: [88, 119], size: .8, cheek: "#ff6fb0", line: 3.500}) + `<path fill="#ff6fb0" d="M84.500 112h7l-3.500 4.500z"/>`,
    };
  }},
  cassette: {name: "Sunny", coat: `<path fill-rule="evenodd" d="M35 61h106q10 0 10 10v70q0 10-10 10H35q-10 0-10-10V71q0-10 10-10zM34 70h108v56H34z"/>`, ink: "#4d86a5", neck: [88, 133, 62], label: "spin.genre.citypop", dance: "bounce", hat: [88, 60, 1], kinds: "city.?pop|j.?pop|80s|eighties|retro|anime|城市流行|复古|日系|动漫", draw: (k) => ({
    defs: `<linearGradient id="${k}a" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#2b2f86"/><stop offset=".45" stop-color="#d94f9c"/><stop offset=".8" stop-color="#ff9a5a"/><stop offset="1" stop-color="#ffd37a"/></linearGradient><linearGradient id="${k}b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fdfdfd"/><stop offset="1" stop-color="#bcd9e8"/></linearGradient><clipPath id="${k}c"><rect x="34" y="70" width="108" height="56" rx="6"/></clipPath>`,
    behind: feet("#ff6f91", {y: 157, rx: 14}),
    body: `<rect x="24" y="60" width="128" height="92" rx="11" fill="url(#${k}b)" stroke="#7fa9c0" stroke-width="2"/><g clip-path="url(#${k}c)"><rect x="34" y="70" width="108" height="56" fill="url(#${k}a)"/><circle cx="88" cy="112" r="17" fill="#fff0b8"/><path fill="#2b2f86" d="M34 126v-9l6-6h9v-9h10v12h8v-6h9v18zM142 126v-12h-8v-14h-10v10h-9v9h-9v7z"/><g fill="#fff0b8"><path d="M52 106h2v3h-2zM126 105h2v3h-2zM52 113h2v3h-2zM126 112h2v3h-2zM72 116h2v3h-2z"/></g><path class="line" stroke="#1b1d57" stroke-width="2.500" d="M44 126q-3-26-6-32M38 94q-10-3-12 5M38 94q-4-9-13-5M38 94q8-8 15 0M38 94q9 0 10 9"/></g><path fill="#8fb7cc" d="M50 152l6-18h64l6 18z"/><g fill="#5f8aa3"><circle cx="68" cy="144" r="3"/><circle cx="108" cy="144" r="3"/><circle cx="32" cy="67" r="2"/><circle cx="144" cy="67" r="2"/></g>`,
    face: `${[62, 114].map((x) => `<g class="reel" style="transform-origin:${x}px 98px"><circle cx="${x}" cy="98" r="18" fill="#fdfdfd" stroke="#2b2f86" stroke-width="3"/>${list(6, (i) => `<path stroke="#2b2f86" stroke-width="3" d="M${round(x + 17 * Math.cos(1.047 * i))} ${round(98 + 17 * Math.sin(1.047 * i))}L${round(x + 13 * Math.cos(1.047 * i))} ${round(98 + 13 * Math.sin(1.047 * i))}"/>`)}</g>`).join("")}` + face({kind: "dot", x: [62, 114], y: 97, r: 13, ink: "#1b1d57", mouth: [88, 108], size: .85, cheek: "", line: 3.500}),
  })},
  panda: {name: "Momo", coat: `<path d="M88 118q34 0 38 26q-4 18-38 18t-38-18q4-26 38-26zM38 100q0-42 50-42t50 42q0 38-50 38t-50-38z"/>`, ink: "#5d7f63", neck: [88, 137, 35], label: "spin.genre.guofeng", dance: "sway", hat: [88, 58, .9], kinds: "chinese|guzheng|erhu|pipa|guqin|国风|中国风|古风|古筝|二胡|琵琶|笛子|戏曲", draw: (k) => ({
    defs: `<radialGradient id="${k}a"><stop stop-color="#1d1f22"/><stop offset=".72" stop-color="#2d3034"/><stop offset="1" stop-color="#2d3034" stop-opacity=".35"/></radialGradient><radialGradient id="${k}b" cx=".42" cy=".35" r=".85"><stop stop-color="#fffef9"/><stop offset=".75" stop-color="#f5f1e6"/><stop offset="1" stop-color="#cfcabb"/></radialGradient>`,
    behind: `<g opacity=".85"><path class="line" stroke="#5d7f63" stroke-width="6" d="M148 164q3-60-6-122"/><path stroke="#fffef9" stroke-width="1.500" d="M141 78l10-1M145 112l9-1"/><g class="wave right" style="transform-origin:146px 74px"><path fill="#5d7f63" d="M146 74q14-14 26-12q-8 14-26 12zM143 58q-16-10-26-4q10 10 26 4zM147 94q12-4 20 6q-12 6-20-6z"/></g></g><g class="foot left"><ellipse cx="62" cy="154" rx="19" ry="11" fill="url(#${k}a)"/></g><g class="foot right"><ellipse cx="114" cy="154" rx="19" ry="11" fill="url(#${k}a)"/></g>`,
    body: `<ellipse cx="50" cy="66" rx="16" ry="15" fill="url(#${k}a)"/><ellipse cx="126" cy="66" rx="16" ry="15" fill="url(#${k}a)"/><path fill="url(#${k}b)" d="M88 118q34 0 38 26q-4 18-38 18t-38-18q4-26 38-26z"/><path fill="url(#${k}b)" stroke="#8c887c" stroke-opacity=".5" stroke-width="1.500" d="M38 100q0-42 50-42t50 42q0 38-50 38t-50-38z"/><path fill="none" stroke="#1d1f22" stroke-opacity=".75" stroke-width="3" stroke-linecap="round" d="M44 84q8-20 30-24M134 116q-10 19-34 21"/><ellipse cx="67" cy="100" rx="16" ry="18" fill="url(#${k}a)" transform="rotate(24 67 100)"/><ellipse cx="109" cy="100" rx="16" ry="18" fill="url(#${k}a)" transform="rotate(-24 109 100)"/><rect x="119" y="139" width="14" height="14" rx="2" fill="#c0342b"/><path stroke="#fffef9" stroke-width="1.500" fill="none" d="M122 143h8v6h-8zM126 141v10"/><path class="line" stroke="#1d1f22" stroke-width="13" stroke-opacity=".85" d="M52 136q4 11 18 12M124 134q-3 10-14 13"/><path class="line" stroke="#6b8f5e" stroke-width="5" d="M58 150l60-5"/>`,
    face: face({kind: "big", x: [68, 108], y: 99, r: 8.500, white: "#fffef9", mouth: [88, 121], size: .75, ink: "#1d1f22", cheek: "#d98b7c", cheeks: [54, 122, 118], arcs: "#fffef9", line: 3.200}) + `<ellipse cx="88" cy="112" rx="6.500" ry="4.500" fill="#1d1f22"/>`,
  })},
  taiko: {name: "Don", coat: `<path fill-rule="evenodd" d="M88 52a49 49 0 1 0 .1 0zM88 60a41 41 0 1 0 .1 0z"/>`, ink: "#f3e6c8", neck: [88, 143, 31], label: "pet.kind.taiko", dance: "drum", hat: [88, 46, .75], kinds: "japanese|taiko|shamisen|koto|enka|matsuri|world music|太鼓|三味线|和风|日本|民族|世界音乐", draw: (k) => ({
    behind: `<g class="foot left"><path fill="#e9d6b0" stroke="#22304a" stroke-width="1.800" d="M56 146h16v14H50q0-6 6-6z"/></g><g class="foot right"><path fill="#e9d6b0" stroke="#22304a" stroke-width="1.800" d="M120 146h-16v14h22q0-6-6-6z"/></g><path fill="#c8402f" stroke="#22304a" stroke-width="2" d="M30 74q-14 28 0 56l24 20h68l24-20q14-28 0-56L122 52H54z"/><path fill="#22304a" fill-opacity=".85" d="M27 88q-2 14 0 28l9 5V83zM149 88q2 14 0 28l-9 5V83z"/><g class="wave left" style="transform-origin:32px 104px"><path class="line" stroke="#22304a" stroke-width="9" d="M34 106L14 84"/><path class="line" stroke="#e9d6b0" stroke-width="6" d="M34 106L14 84"/></g><g class="wave right" style="transform-origin:144px 104px"><path class="line" stroke="#22304a" stroke-width="9" d="M142 106l20-22"/><path class="line" stroke="#e9d6b0" stroke-width="6" d="M142 106l20-22"/></g>`,
    body: `<circle cx="88" cy="101" r="51" fill="#22304a"/><circle cx="88" cy="101" r="48.500" fill="#c8402f"/><g fill="#22304a">${list(18, (i) => `<circle cx="${round(88 + 45.500 * Math.cos(Math.PI * i / 9))}" cy="${round(101 + 45.500 * Math.sin(Math.PI * i / 9))}" r="2.100"/>`)}</g><circle cx="88" cy="101" r="41" fill="#f3e6c8" stroke="#22304a" stroke-width="1.800"/><clipPath id="${k}a"><circle cx="88" cy="101" r="40"/></clipPath><g clip-path="url(#${k}a)"><path fill="#2f5f93" d="M44 128q8-12 19-7q-6 1-6 6q9-13 22-7q-7 1-7 7q10-13 23-7q-7 1-7 7q10-13 23-7q-7 1-7 7q11-12 24-4v28H44z"/><path fill="none" stroke="#f3e6c8" stroke-width="1.500" d="M44 134q8-6 16 0t16 0 16 0 16 0 16 0 16 0M44 140q8-6 16 0t16 0 16 0 16 0 16 0 16 0"/></g>
<path fill="#f3e6c8" stroke="#22304a" stroke-width="1.800" d="M45 74q43-22 86 0l-3 10q-40-19-80 0z"/><circle cx="88" cy="69" r="5" fill="#c8402f"/><path fill="#f3e6c8" stroke="#22304a" stroke-width="1.800" stroke-linejoin="round" d="M130 76l15-9 1 9 9 5-22 4z"/>`,
    face: face({kind: "dot", x: [72, 104], y: 97, r: 11, ink: "#22304a", mouth: [88, 108], size: .85, cheek: "#e2735f", cheeks: [60, 116, 108], line: 3.500}),
  })},
  jelly: {name: "Aura", coat: `<path d="M36 98q0-54 52-54t52 54q0 14-9 16q-8 1-11-6q-4 11-16 10q-9 0-16-8q-7 8-16 8q-12 1-16-10q-3 7-11 6q-9-2-9-16z"/>`, neck: [88, 107, 49], label: "spin.genre.ambient", dance: "float", floats: true, hat: [88, 44, .7], kinds: "ambient|drone|new.?age|medit|down.?tempo|ethereal|dream|氛围|冥想|空灵|梦幻", draw: (k) => ({
    defs: `<radialGradient id="${k}a" cx=".4" cy=".25" r=".95"><stop stop-color="#fff" stop-opacity=".95"/><stop offset=".35" stop-color="#a5e8ff" stop-opacity=".85"/><stop offset=".75" stop-color="#8b7bff" stop-opacity=".75"/><stop offset="1" stop-color="#ff8fe0" stop-opacity=".85"/></radialGradient><linearGradient id="${k}b" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#a59bff"/><stop offset="1" stop-color="#8ff3e6" stop-opacity=".15"/></linearGradient>`,
    behind: `<g class="line" stroke="url(#${k}b)">${[[58, 6, 48], [73, 8, 56], [88, 6, 62], [103, 8, 56], [118, 6, 48]].map(([x, w, h], i) => `<path class="arm" stroke-width="${w}" style="transform-origin:${x}px 108px;animation-delay:-${i * .5}s" d="M${x} 108q-9 ${h / 4} 0 ${h / 2}t0 ${h / 2 - 6}"/>`).join("")}</g>`,
    body: `<path fill="url(#${k}a)" stroke="#fff" stroke-opacity=".55" stroke-width="1.800" d="M36 98q0-54 52-54t52 54q0 14-9 16q-8 1-11-6q-4 11-16 10q-9 0-16-8q-7 8-16 8q-12 1-16-10q-3 7-11 6q-9-2-9-16z"/><path fill="#fff" fill-opacity=".5" d="M52 74q8-18 26-21q-15 9-20 25q-3 5-6-4z"/><g class="twinkle" fill="#fff"><circle cx="116" cy="66" r="2.600"/><circle cx="125" cy="80" r="1.800"/><circle cx="104" cy="57" r="1.600"/></g><g class="twinkle late" fill="#cffaff"><circle cx="28" cy="70" r="2.200"/><circle cx="152" cy="62" r="2.600"/><circle cx="20" cy="112" r="1.800"/><circle cx="158" cy="118" r="2"/></g>`,
    face: face({kind: "dot", x: [71, 105], y: 88, r: 11, ink: "#2b2468", mouth: [88, 100], size: .75, cheek: "#ff7fd0", cheeks: [59, 117, 99], line: 3.400}),
  })},
  toucan: {name: "Coco", coat: `<path fill-rule="evenodd" d="M84 48q36 0 38 44q2 60-36 62q-40-2-40-54q0-50 38-52zM82 62q28-6 32 28q0 26-26 30q-22-2-24-28q0-24 18-30z"/>`, ink: "#7fd8cf", neck: [86, 119, 29], label: "spin.genre.latin", dance: "shake", hat: [80, 49, .7], kinds: "latin|salsa|samba|reggaeton|cumbia|mariachi|flamenco|afro|tropical|拉丁|桑巴|热带|非洲", draw: () => ({
    behind: `<g class="wag" style="transform-origin:64px 146px"><path fill="#14213d" d="M66 134l-34 30 16 2 24-16z"/><path stroke="#ff4d6d" stroke-width="3" d="M58 146l-14 14"/><path stroke="#ffd23f" stroke-width="3" d="M64 148l-12 13"/></g><g class="foot left"><path class="line" stroke="#2ec4b6" stroke-width="4" d="M74 150v9M66 163l8-4 8 4"/></g><g class="foot right"><path class="line" stroke="#2ec4b6" stroke-width="4" d="M98 150v9M90 163l8-4 8 4"/></g>`,
    body: `<path fill="#14213d" d="M84 48q36 0 38 44q2 60-36 62q-40-2-40-54q0-50 38-52z"/><path fill="#fff7e6" d="M82 62q28-6 32 28q0 26-26 30q-22-2-24-28q0-24 18-30z"/><path fill="#ff4d6d" d="M64 118q22 12 46-4q0 10-8 13q-16 8-32 1q-5-3-6-10z"/><g><circle cx="86" cy="140" r="4" fill="#ffd23f"/>${list(6, (i) => `<ellipse cx="86" cy="131.500" rx="2.600" ry="4.500" fill="${i % 2 ? "#ff4d6d" : "#ff9f1c"}" transform="rotate(${60 * i} 86 140)"/>`)}<path class="line" stroke="#2ec4b6" stroke-width="2" d="M70 138q4 8 10 10M102 138q-4 8-10 10"/></g><g class="wing left" style="transform-origin:52px 100px"><path fill="#1d3461" d="M52 96q-16 20-6 44q16-8 18-34z"/><path class="line" stroke="#ffd23f" stroke-width="2.500" d="M50 112q-4 10-1 18"/><path class="line" stroke="#2ec4b6" stroke-width="2.500" d="M56 112q-2 8-1 13"/></g><g class="baton" style="transform-origin:112px 126px"><path class="line" stroke="#8a4b20" stroke-width="5" d="M112 128l16 12"/><ellipse cx="138" cy="146" rx="13" ry="11" fill="#ff9f1c" transform="rotate(35 138 146)"/><path class="line" stroke="#fff7e6" stroke-width="2.500" d="M131 139q10 1 14 11"/><circle cx="142" cy="142" r="1.800" fill="#ff4d6d"/></g>
<g class="smile"><path fill="#ff9f1c" d="M104 82q42-20 60 12q3 14-6 20q-4-16-20-14q-18 4-34 2z"/><path fill="#ffd23f" d="M106 84q34-15 50 4q-26-6-51 6z"/><path fill="#ff4d6d" d="M150 104q6 4 8 10q9-6 6-20q-5 10-14 10z"/><path stroke="#14213d" stroke-width="1.800" fill="none" d="M104 101q18 2 34-1q8 0 12 4"/></g><g class="sing"><path fill="#e0701a" d="M104 98q24 4 42 14q8 4 10 12q-34 4-52-16z"/><path fill="#ff9f1c" d="M104 78q42-24 60 6q3 14-6 20q-4-14-20-10q-18 5-34 6z"/><path fill="#ffd23f" d="M106 80q34-18 50 0q-26-4-51 10z"/><path fill="#ff4d6d" d="M150 95q6 3 8 9q9-6 6-20q-5 10-14 11z"/></g>`,
    face: `<circle cx="90" cy="82" r="14" fill="#2ec4b6"/>` + face({x: [90], y: 82, r: 10, ink: "#14213d", cheek: "", beak: " ", line: 3.500}),
  })},
  whale: {name: "Nova", coat: `<path d="M22 104q2-46 58-46q54 0 58 44q0 14-8 22q-54 14-104-8q-4-5-4-12z"/>`, ink: "#aebcff", neck: [74, 121, 46], label: "spin.genre.cinematic", dance: "float", floats: true, hat: [80, 58, .9], kinds: "cinematic|soundtrack|\\bscore\\b|epic|\\bfilm\\b|post.?rock|space|电影|配乐|史诗|太空|后摇", draw: (k) => ({
    defs: `<linearGradient id="${k}a" x1="0" y1="0" x2=".6" y2="1"><stop stop-color="#3a4fc4"/><stop offset=".5" stop-color="#1c2468"/><stop offset="1" stop-color="#5b2a86"/></linearGradient>`,
    behind: `<g class="wag" style="transform-origin:128px 112px"><path fill="url(#${k}a)" stroke="#aebcff" stroke-width="1.800" stroke-linejoin="round" d="M120 122q22-8 22-36q-14-4-18-20q14 0 22 12q6-14 21-16q-1 18-15 25q2 40-28 50z"/></g><g class="spout" stroke="#cfe0ff" stroke-width="2.500" fill="none" stroke-linecap="round"><path d="M78 56q-2-14-14-16M80 56q3-15 15-17"/>${star(60, 36, 6, "#ffe9a8", `stroke="none"`)}${star(100, 34, 7, "#ffe9a8", `stroke="none"`)}${star(80, 30, 5, "#fff", `stroke="none"`)}</g>`,
    body: `<path fill="url(#${k}a)" stroke="#aebcff" stroke-width="2" stroke-linejoin="round" d="M22 104q2-46 58-46q54 0 58 44q0 46-56 48q-58-2-60-46z"/><path fill="#dfe6ff" d="M26 116q54 22 104 8q-10 24-48 26q-44-2-56-34z"/><path class="line" stroke="#93a1dd" stroke-width="1.700" d="M44 126q2 10 8 16M60 130q0 9 4 17M78 132v18M96 131q-1 9-4 17M112 128q-2 9-8 16"/><g stroke="#cfe0ff" stroke-width="1" stroke-opacity=".8" fill="none"><path d="M92 68l14 6 12 12 9-3M106 74l-3 13"/></g><g fill="#fff"><circle cx="92" cy="68" r="2"/><circle cx="106" cy="74" r="2.500"/><circle cx="118" cy="86" r="2"/><circle cx="127" cy="83" r="1.600"/><circle cx="103" cy="87" r="1.600"/><g class="twinkle"><circle cx="66" cy="66" r="1.300"/><circle cx="50" cy="76" r="1.500"/><circle cx="124" cy="104" r="1.500"/></g><g class="twinkle late"><circle cx="80" cy="74" r="1.300"/><circle cx="112" cy="106" r="1.300"/></g></g><g class="wing left" style="transform-origin:98px 126px"><path fill="#2b3aa0" stroke="#aebcff" stroke-width="1.800" d="M88 126q6 26 28 30q4-18-12-32z"/></g>`,
    face: face({x: [48, 84], y: 99, r: 9.500, mouth: [66, 111], size: .8, ink: "#0e1240", cheek: "#ff8fd0", cheeks: [38, 95, 111], arcs: "#fff", lips: "#fff", line: 3.200}),
  })},
  mic: {name: "Velvet", coat: `<path d="M46 76q0-34 42-34t42 34z"/>`, ink: "#5a2d1c", neck: [88, 114, 42], label: "spin.genre.soul", dance: "groove", hat: [88, 44, .7], kinds: "r.?&.?b|\\brnb\\b|soul|gospel|motown|灵魂|福音|节奏蓝调", draw: (k) => ({
    defs: `<clipPath id="${k}a"><path d="M52 108h72q2 42-36 44q-38-2-36-44z"/></clipPath>`,
    behind: `<path class="line" stroke="#5a2d1c" stroke-width="9" d="M72 148v8M104 148v8"/>${["left", "right"].map((side, i) => `<g class="foot ${side}"><path fill="#e5672d" d="M${58 + 34 * i} 152h16q8 1 8 7H${56 + 34 * i}z"/><path fill="#5a2d1c" d="M${56 + 34 * i} 159h27v6H${56 + 34 * i}z"/></g>`).join("")}<g class="wave left" style="transform-origin:54px 122px"><path class="line" stroke="#5a2d1c" stroke-width="7" d="M56 122q-18 4-24-12"/></g><g class="wave right" style="transform-origin:122px 122px"><path class="line" stroke="#5a2d1c" stroke-width="7" d="M120 122q18 4 24-12"/></g>`,
    body: `<g clip-path="url(#${k}a)"><path fill="#f7e2b8" d="M48 104h80v52H48z"/><g fill="none" stroke-width="7"><path stroke="#e5672d" d="M40 124q16-12 32 0t32 0 32 0"/><path stroke="#b8362b" d="M40 133q16-12 32 0t32 0 32 0"/><path stroke="#f0a02f" d="M40 142q16-12 32 0t32 0 32 0"/><path stroke="#5a2d1c" d="M40 151q16-12 32 0t32 0 32 0"/></g></g><path fill="none" stroke="#5a2d1c" stroke-width="3" d="M52 108h72q2 42-36 44q-38-2-36-44z"/><path fill="#f0a02f" stroke="#5a2d1c" stroke-width="3" d="M46 76q0-34 42-34t42 34v26q0 10-10 10H56q-10 0-10-10z"/><g class="line" stroke="#5a2d1c" stroke-width="3.500" stroke-opacity=".85"><path d="M60 50v24M70 45v23M80 43v22M96 43v22M106 45v23M116 50v24"/></g><path fill="#f7e2b8" stroke="#5a2d1c" stroke-width="2.500" d="M46 76h84v28q0 8-10 8H56q-10 0-10-8z"/><path stroke="#5a2d1c" stroke-width="5" d="M43 113h90"/>`,
    face: face({x: [70, 106], y: 88, r: 11, mouth: [88, 100], size: .8, ink: "#3b1a10", cheek: "#e5672d", cheeks: [56, 120, 101]}),
  })},
};

export const PET_IDS = Object.keys(PETS);
export const petName = (id) => (PETS[id] || PETS.disc).name;
/** The key in i18n.js of the music a pet stands for; the first one stands for all. */
export const petLabel = (id) => PETS[id]?.label || "";

/** The pet for a description: the kind of music that is named first in it. */
export function petFor(text) {
  let found = "disc", first = Infinity;
  for (const [id, {kinds}] of Object.entries(PETS)) {
    if (!kinds) continue;
    const at = String(text || "").search(new RegExp(kinds, "i"));
    if (at >= 0 && at < first) { first = at; found = id; }
  }
  return found;
}

/** The pet of somebody's music: the one that most of their songs call, those they like twice. One
    of all by chance while there is no such song. */
export function petOfTaste(songs, chance = Math.random) {
  const calls = new Map();
  for (const {caption, rating} of songs) {
    const id = petFor(caption);
    if (id !== PET_IDS[0] && !(rating < 0)) calls.set(id, (calls.get(id) || 0) + (rating > 0 ? 2 : 1));
  }
  const [first] = [...calls].sort((a, b) => b[1] - a[1]);
  return first ? first[0] : anyPet([], chance);
}
/** One by chance that is none of these. */
export function anyPet(but, chance = Math.random) {
  const left = PET_IDS.filter((id) => !but.includes(id));
  return left[Math.floor(chance() * left.length)];
}

// Every pet has a moment of its own, with a movement (`own-` in pets.css) and a line (`pet.say.ID`
// in i18n.js). First the minutes until it can come again, then what has to be the case: `is` holds
// what mini.js knows, and what has just happened to the pet or to the song.
export const MOMENTS = {
  disc: [0, (is) => is.again],                                       // the same song once more
  boombox: [0, (is) => is.pokes >= 4],                               // clicked again and again
  cat: [0, (is) => is.paused],                                       // stopped in the middle of a song
  frog: [5, (is) => is.bpm >= 140],
  fox: [30, (is) => is.hour >= 17 && is.hour < 20],
  amp: [2, (is) => is.excited],
  bat: [0, (is) => is.held],                                         // carried
  hedgehog: [0, (is) => is.dizzy],                                   // shaken
  owl: [30, (is) => is.hour >= 23 || is.hour < 5],
  hound: [60, (is) => is.day === 1],                                 // Monday
  penguin: [0, (is) => is.ended],
  cube: [5, (is) => Math.abs(is.bpm - 128) <= 3],
  mirrorball: [30, (is) => (is.day === 5 || is.day === 6) && is.hour >= 18],
  turtle: [5, (is) => is.bpm > 0 && is.bpm < 80],
  uke: [60, (is) => is.hour >= 5 && is.hour < 10],
  cactus: [10, (is) => is.silent >= 2],                              // minutes without music
  bunny: [0, (is) => is.made],                                       // a song is ready
  cassette: [0, (is) => is.rewound],
  panda: [0, (is) => is.loved],                                      // stroked
  taiko: [0, (is) => is.started],
  jelly: [45, (is) => is.listened >= 45],                            // minutes of music in a row
  toucan: [0, (is) => is.switched >= 3],                             // songs in half a minute
  whale: [10, (is) => is.bpm >= 0 && is.position >= 240],            // four minutes into a song
  mic: [0, (is) => is.liked],
};

// Pets grow with the music heard and the songs made while they are on the desktop, and wear
// something more at each level. Nothing is ever taken away again.
const TIMES = "pets";                                    // {id: seconds}, in the browser's storage
export const LEVELS = [0, 30, 120, 360].map((minutes) => minutes * 60);
export const SONG_MADE = 5 * 60;                         // a song made is worth so many seconds
export const levelOf = (seconds) => LEVELS.filter((least) => (seconds || 0) >= least).length;
export function readTimes(storage = globalThis.localStorage) {
  try { return JSON.parse(storage.getItem(TIMES)) || {}; } catch { return {}; }
}
export function saveTimes(times, storage = globalThis.localStorage) {
  try { storage.setItem(TIMES, JSON.stringify(times)); } catch { /* it grows until the window closes */ }
}
const HATS = [
  "",
  `<path fill="#ff5f7e" stroke="#fff" stroke-width="1.500" stroke-linejoin="round" d="M0-6L-15-14v16zM0-6l15-8v16z"/><circle cy="-6" r="4.500" fill="#ffd84a" stroke="#fff" stroke-width="1.500"/>`,
  `<path fill="#5b8cff" stroke="#fff" stroke-width="1.500" stroke-linejoin="round" d="M-15 2L0-32 15 2q-15 6-30 0z"/><path stroke="#ffe45c" stroke-width="4" d="M-10-9l17-6M-5-20l8-3"/><circle cy="-33" r="5" fill="#ff5f7e" stroke="#fff" stroke-width="1.500"/>`,
  `<path fill="#ffcf3a" stroke="#fff" stroke-width="1.500" stroke-linejoin="round" d="M-20 2l-4-24 13 10L0-28l11 16 13-10-4 24q-20 6-40 0z"/><circle cx="-10" cy="-4" r="2.500" fill="#ff5f7e"/><circle cy="-6" r="3" fill="#4cc9f0"/><circle cx="10" cy="-4" r="2.500" fill="#ff5f7e"/>`,
];

/** One egg in so many holds a shiny pet, with colours of its own and a glitter. */
export const SHINY_ONE_IN = 64;
export const isShiny = (chance = Math.random) => chance() * SHINY_ONE_IN < 1;
// The colours of the shiny ones: how far each colour is turned, how much stronger it is and how much
// lighter, what a grey takes on (hue, strength), and how far every other colour goes there too.
const SHINY = {disc: [0, 1, 0, 45, .85, 1], boombox: [195, 1, 0], cat: [185, 1.1, -.04], frog: [-80, 1.1, .05], fox: [130, 1, 0], amp: [-95, 1, 0], bat: [0, 1, .02, 265, .75], hedgehog: [165, 1, 0, 205, .5],
  owl: [140, 1, .02], hound: [150, 1, .06], penguin: [175, 1, .04], cube: [105, 1.1, 0], mirrorball: [150, 1.7, -.05], turtle: [170, 1, 0], uke: [-62, 1.1, -.03], cactus: [200, 1.15, .06],
  bunny: [-110, 1, 0], cassette: [-60, 1.1, 0], panda: [0, 1, 0, 42, .75], taiko: [205, 1, 0], jelly: [165, 1.2, 0], toucan: [165, 1, .06], whale: [130, 1.1, .06], mic: [220, 1, 0]};
/** The same picture in the colours of the shiny one. */
function recolour(drawing, [turn, strength, lighter, hue, grey = 0, pull = 0]) {
  const change = (red, green, blue) => {
    const [r, g, b] = [red / 255, green / 255, blue / 255], most = Math.max(r, g, b), least = Math.min(r, g, b), span = most - least;
    let l = (most + least) / 2, h = 0, s = span ? span / (1 - Math.abs(2 * l - 1)) : 0;
    if (span) h = 60 * (most === r ? (g - b) / span : most === g ? (b - r) / span + 2 : (r - g) / span + 4);
    if (pull === 1 || s < .22 && grey) [h, s, l] = [hue, grey, Math.min(l, .9)];
    else [h, s] = [h + turn + (pull && pull * (((hue - h) % 360 + 540) % 360 - 180)), Math.min(1, s * strength)];
    if (l > .06 && l < .97) l = Math.min(.96, l + lighter);
    const part = (n) => { const k = (((n + h / 30) % 12) + 12) % 12; return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
    return `rgb(${part(0)} ${part(8)} ${part(4)}`;
  };
  return drawing.replace(/#([0-9a-f]{6}|[0-9a-f]{3})\b|rgb\((\d+) (\d+) (\d+)( \/ [\d.]+)?\)/gi, (_, hex, r, g, b, alpha = "") =>
    change(...(hex ? (hex.length === 3 ? [...hex].map((c) => c + c) : hex.match(/../g)).map((c) => parseInt(c, 16)) : [+r, +g, +b])) + alpha + ")");
}
// No two are alike: the size, the colours, a pattern and something to wear are drawn with the pet and
// stay. The number says how common each is among its kind.
export const LOOKS = {
  size: {m: 45, s: 25, l: 22, xs: 8},
  colour: {plain: 40, pastel: 20, vivid: 16, dusk: 10, mint: 10, night: 4},
  pattern: {none: 44, dots: 16, stripes: 14, checks: 10, waves: 8, hearts: 5, stars: 3},
  wear: {none: 36, glasses: 14, bow: 12, flower: 12, scarf: 12, shades: 6, chain: 4, heartglasses: 2.5, starglasses: 1.5},
};
export function drawLook(chance = Math.random) {
  return Object.fromEntries(Object.entries(LOOKS).map(([kind, all]) => {
    let at = chance() * Object.values(all).reduce((sum, part) => sum + part, 0);
    return [kind, Object.keys(all).find((name) => (at -= all[name]) < 0) || Object.keys(all)[0]];
  }));
}
/** One in how many of its kind looks like this one. A shiny one has no other colours. */
export function rarity({shiny, look}) {
  let part = shiny ? 1 / SHINY_ONE_IN : 1;
  for (const [kind, all] of Object.entries(LOOKS)) if (!(shiny && kind === "colour")) part *= (all[look?.[kind]] || Object.values(all)[0]) / Object.values(all).reduce((sum, one) => sum + one, 0);
  const one = 1 / part, step = 10 ** Math.max(0, Math.floor(Math.log10(one)) - 1);
  return Math.round(one / step) * step;
}
const SIZES = {xs: .6, s: .74, m: .88}, COLOURS = {pastel: [0, .72, .11, 28, .3], vivid: [0, 1.4, -.02, 12, .3], dusk: [0, 1, 0, 338, .4, .72], mint: [0, .9, .03, 162, .4, .8], night: [0, .85, -.14, 236, .45, .7]};
const heart = (x, y, r) => `M${x} ${round(y + r)}q-${round(r * 1.5)}-${round(r * .95)}-${round(r * 1.05)}-${round(r * 1.6)}q${round(r * .65)}-${round(r * .8)} ${round(r * 1.05)} ${round(r * .15)}q${round(r * .4)}-${round(r * .95)} ${round(r * 1.05)}-${round(r * .15)}q${round(r * .45)} ${round(r * .65)}-${round(r * 1.05)} ${round(r * 1.6)}z`;
const PATTERNS = {
  dots: [14, (ink) => `<circle cx="4" cy="4" r="2.600" fill="${ink}"/><circle cx="11" cy="11" r="2.600" fill="${ink}"/>`],
  stripes: [11, (ink) => `<path fill="${ink}" d="M0 0h4.500v11H0z"/>`, 32],
  checks: [16, (ink) => `<path fill="${ink}" d="M0 0h8v8H0zM8 8h8v8H8z"/>`],
  waves: [16, (ink) => `<path fill="none" stroke="${ink}" stroke-width="2.600" d="M-4 6q4-5 8 0t8 0 8 0M-4 14q4-5 8 0t8 0 8 0"/>`],
  hearts: [18, (ink) => `<path fill="${ink}" d="${heart(5, 5, 4)}${heart(14, 14, 4)}"/>`],
  stars: [19, (ink) => star(5.500, 5.500, 4.800, ink) + star(15, 15, 4.800, ink)],
};
/** Something to wear, where this pet has its eyes, its neck or the side of its head. */
function clothes(wear, {hat: [hx, hy, size], neck: [nx, ny, w]}, [xs, y, r]) {
  const R = round(r * 1.42), side = Math.max(.62, size), top = `translate(${round(hx + 24 * side)} ${round(hy + 7 * side)}) rotate(16) scale(${side})`;
  const lenses = (lens) => `<g class="glasses">${xs.length > 1 ? `<path class="line" stroke="#2b2733" stroke-width="3" d="M${xs[0] + R} ${y - 1}q${round((xs[1] - xs[0]) / 2 - R)}-5 ${xs[1] - xs[0] - 2 * R} 0"/>` : ""}${xs.map(lens).join("")}</g>`;
  return {
    glasses: () => lenses((x) => `<circle cx="${x}" cy="${y}" r="${R}" fill="#fff" fill-opacity=".16" stroke="#2b2733" stroke-width="3"/>`),
    shades: () => lenses((x) => `<path fill="#17131f" fill-opacity=".62" stroke="#17131f" stroke-width="3" stroke-linejoin="round" d="M${x - R} ${round(y - R * .7)}h${2 * R}q1 ${round(R * 1.7)}-${R} ${round(R * 1.7)}t-${R}-${round(R * 1.7)}z"/><path stroke="#fff" stroke-opacity=".6" stroke-width="2" d="M${round(x - R * .5)} ${round(y - R * .3)}l${round(R * .4)} ${round(R * .5)}"/>`),
    heartglasses: () => lenses((x) => `<path fill="#ff5f9a" fill-opacity=".28" stroke="#ff3d84" stroke-width="3" stroke-linejoin="round" d="${heart(x, y + 2, R * 1.05)}"/>`),
    starglasses: () => lenses((x) => star(x, y, R * 1.45, "#ffd84a", `fill-opacity=".3" stroke="#ffb300" stroke-width="3" stroke-linejoin="round"`)),
    bow: () => `<g transform="${top}"><path fill="#ff5f7e" stroke="#fff" stroke-width="1.500" stroke-linejoin="round" d="M0 0L-15-9v18zM0 0l15-9v18z"/><circle r="4.500" fill="#ff8fa6" stroke="#fff" stroke-width="1.500"/></g>`,
    flower: () => `<g transform="${top}">${list(5, (i) => `<circle cx="${round(7 * Math.cos(1.257 * i))}" cy="${round(7 * Math.sin(1.257 * i))}" r="5.500" fill="#fff" stroke="#f3b6d0"/>`)}<circle r="4.500" fill="#ffc93c"/></g>`,
    scarf: () => `<g class="scarf"><path fill="#c9372c" d="M${round(nx + w * .4)} ${ny + 6}l13-1 5 24-14 3z"/><path fill="#e8503a" stroke="#a82a20" stroke-width="1.200" d="M${nx - w} ${ny - 6}q${w} 15 ${2 * w} 0l1 11q-${w + 1} 15-${2 * w + 2} 0z"/><path class="line" stroke="#ffe3c2" stroke-width="2.500" d="M${round(nx - w * .6)} ${ny}l-1 9M${round(nx - w * .2)} ${ny + 2}l-.5 9M${round(nx + w * .2)} ${ny + 2}l.5 9M${round(nx + w * .6)} ${ny}l1 9"/></g>`,
    chain: () => `<g><path class="line" stroke="#a97400" stroke-width="5" d="M${round(nx - w * .8)} ${ny - 4}q${round(w * .8)} 22 ${round(w * 1.6)} 0"/><path class="line" stroke="#ffd34d" stroke-width="3.500" stroke-dasharray=".1 5" d="M${round(nx - w * .8)} ${ny - 4}q${round(w * .8)} 22 ${round(w * 1.6)} 0"/><circle cx="${nx}" cy="${ny + 13}" r="8.500" fill="#ffd34d" stroke="#a97400" stroke-width="1.500"/>${star(nx, ny + 13, 5.500, "#a97400")}</g>`,
  }[wear]?.() || "";
}
const GLITTER = [[24, 58, 9, 0], [150, 44, 11, .7], [158, 128, 8, 1.4], [18, 132, 10, 2.1], [112, 26, 7, 2.6]].map(([x, y, r, late]) =>
  `<path class="glint" style="transform-origin:${x}px ${y}px;animation-delay:-${late}s" fill="#fff3a8" stroke="#e2a900" stroke-width=".9" d="M${x} ${y - r}q${r * .15} ${r * .85} ${r} ${r}q-${r * .85} ${r * .15}-${r} ${r}q-${r * .15}-${r * .85}-${r}-${r}q${r * .85}-${r * .15} ${r}-${r}z"/>`).join("");

const EGGS = {disc: "#ff8f3f #6b5bff", boombox: "#ffc531 #ff4d8d", cat: "#fbe3c4 #e79a78", frog: "#6fe35c #2f8f3a", fox: "#2a1458 #29f0ff", amp: "#e5262f #ffdf2e", bat: "#2a2630 #e9e2d0",
  hedgehog: "#f4d3ab #ff2f86", owl: "#10263f #d9b45c", hound: "#2a5298 #cfe4fb", penguin: "#f1f5fb #1f4fae", cube: "#36c9b8 #0c1f24", mirrorball: "#b8a2f2 #ffd1ec", turtle: "#7cc46c #f3c12f",
  uke: "#e2a45c #7b4c2d", cactus: "#1f6b4a #f6b24b", bunny: "#ffc3e4 #8f7bff", cassette: "#d94f9c #ffd37a", panda: "#fffef9 #2d3034", taiko: "#c8402f #f3e6c8", jelly: "#a5e8ff #8b7bff",
  toucan: "#14213d #ff9f1c", whale: "#2b3aa0 #ffe9a8", mic: "#f0a02f #5a2d1c"};
/** The egg a pet comes out of, in its colours: two halves of a shell that part along a crack. */
export function drawEgg(id, k = "egg") {
  const [shell, spots] = (EGGS[id] || EGGS.disc).split(" "), crack = "L131 111L118 118L106 106L94 118L82 106L70 118L58 106L45 113";
  const whole = `<path fill="${shell}" stroke="#fff" stroke-opacity=".55" stroke-width="2.500" d="M88 50C117 50 132 94 132 122C132 149 113 165 88 165C63 165 44 149 44 122C44 94 59 50 88 50z"/><g fill="${spots}"><circle cx="66" cy="92" r="8"/><circle cx="113" cy="134" r="10"/><circle cx="62" cy="136" r="6"/><circle cx="104" cy="76" r="5"/><path d="M84 132V104l16-4v24a6 5 0 1 1-4-4.500v-10l-8 2v20a6 5 0 1 1-4-4.500z"/></g><path fill="#fff" fill-opacity=".3" d="M62 84q7-20 20-26q-6 12-12 28q-6 8-8-2z"/>`;
  return `<defs><clipPath id="${k}t"><path d="M0 0H176V111${crack}L0 113z"/></clipPath><clipPath id="${k}l"><path transform="translate(0 -1.500)" d="M0 200H176V111${crack}L0 113z"/></clipPath></defs>
<g class="egg"><g class="shell low"><g clip-path="url(#${k}l)">${whole}</g></g><g class="shell top"><g clip-path="url(#${k}t)">${whole}</g></g><path class="crack line" stroke="#1b1820" stroke-width="2.500" pathLength="100" d="M131 111${crack.slice(8)}"/></g>`;
}
const NIGHTCAP = `<g fill="#6b7fd7" stroke="#fff" stroke-width="1.500" stroke-linejoin="round"><path d="M-17-1Q-14-30 9-29Q27-27 30-8Q22-17 14-14Q17-8 17-1z"/><circle cx="30" cy="-5" r="5.500" fill="#ffe9a8"/><rect x="-20" y="-5" width="40" height="9" rx="4.500" fill="#fff"/></g>`;

/** The picture of a pet as SVG. `prefix` keeps the gradients of two pictures of one pet apart. */
export function drawPet(id, {level = 1, prefix = "pet", egg = false, shiny = false, look = {}} = {}) {
  if (!PETS[id]) id = PET_IDS[0];
  const pet = PETS[id], k = `${prefix}-${id}-`, part = pet.draw(k), [x, y, size] = pet.hat, hat = HATS[Math.min(level, HATS.length) - 1];
  const colours = shiny ? SHINY[id] : COLOURS[look.colour], other = (drawing) => colours && drawing ? recolour(drawing, colours) : drawing || "";
  const [tile, print, turn = 0] = PATTERNS[look.pattern] || [], big = SIZES[look.size] || 1;
  const coat = tile ? `<g fill="url(#${k}coat)" fill-opacity=".34">${pet.coat}</g>` : "";
  const defs = other(part.defs) + (tile ? `<pattern id="${k}coat" width="${tile}" height="${tile}" patternUnits="userSpaceOnUse"${turn ? ` patternTransform="rotate(${turn})"` : ""}>${print(pet.ink || "#fff")}</pattern>` : "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 176 196" aria-hidden="true"${pet.floats ? ` data-floats=""` : ""}${pet.glow ? ` data-glow=""` : ""}>${defs ? `<defs>${defs}</defs>` : ""}
<g${big === 1 ? "" : ` transform="translate(88 164) scale(${big}) translate(-88 -164)"`}><ellipse class="ground" cx="88" cy="166" rx="${pet.floats ? 30 : 44}" ry="5"/><g class="making"><ellipse class="work whole" cx="88" cy="166" rx="56" ry="9"/><ellipse class="work ring" cx="88" cy="166" rx="56" ry="9" pathLength="100"/></g>
<g class="figure" data-pet="${id}" data-dance="${pet.dance}"><g class="body"><g class="behind">${other(part.behind)}</g><g class="front">${other(part.body)}${coat}${part.face}${clothes(look.wear, pet, pet.eyes || eyes)}${hat ? `<g class="hat" transform="translate(${x} ${y}) scale(${size})">${hat}</g>` : ""}<g class="nightcap" transform="translate(${x} ${y}) scale(${size})">${NIGHTCAP}</g></g></g></g>${shiny ? `<g class="glitter">${GLITTER}</g>` : ""}${egg ? drawEgg(id, `${k}egg`) : ""}</g></svg>`;
}

/** What is known about a pet, as a card to look at: its number, its birthday and what was drawn for
    it, each with how often that comes. `t` gives the words. */
export function petCard(pet, {t, level = 1, prefix = "card", egg = false, locale} = {}) {
  const {id, shiny, number, born} = pet, look = pet.look || {}, [shell, spots] = (EGGS[id] || EGGS.disc).split(" "), label = petLabel(id);
  const row = (name, value, part) => `<div><dt>${t("pet.card." + name)}</dt><dd>${value}${part ? `<small>${part}%</small>` : ""}</dd></div>`;
  const date = new Date(born), day = isNaN(date) ? "–" : date.toLocaleDateString(locale, {year: "numeric", month: "short", day: "numeric"});
  return `<article class="pet-card${shiny ? " shiny" : ""}" style="--shell:${shell};--spots:${spots}"><header><strong>${petName(id)}</strong>${shiny ? `<b>✦ ${t("pet.card.shiny")}</b>` : ""}<span dir="ltr">${/^[0-9A-Z-]{4,16}$/.test(number) ? "#" + number : ""}</span></header>
<div class="portrait">${drawPet(id, {level, prefix, shiny, look, egg})}</div>
<dl>${row("music", label ? t(label) : "ACE Music")}${row("born", day)}${Object.entries(LOOKS).map(([kind, all]) => {
    if (shiny && kind === "colour") return row(kind, t("pet.card.shiny"), Math.round(1000 / SHINY_ONE_IN) / 10);
    const name = all[look[kind]] ? look[kind] : Object.keys(all)[0];
    return row(kind, t(`pet.${kind}.${name}`), all[name]);
  }).join("")}</dl><footer>${t("pet.rarity", {count: rarity(pet).toLocaleString(locale)})}</footer></article>`;
}

/** An egg as an image of its own, for a pet that is not there yet. */
export const eggImage = (id) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="176" height="196" viewBox="0 0 176 196">${drawEgg(id).replace(/<path class="crack.*?\/>/, "")}</svg>`);

/** The picture as an image of its own, with its styles inside: for a page that has others. */
export function petImage(id, styles, {mood = "idle", feels = "", still = false, ...drawn} = {}) {
  const picture = drawPet(id, {...drawn, prefix: "i"}).replace(" viewBox", ` width="176" height="196" viewBox`);
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(picture.replace(">", `><style>${styles}${still ? "*{animation:none!important}" : ""}</style><g data-mood="${mood}" class="${feels}">`).replace(/<\/svg>$/, "</g></svg>"));
}
