// What a project shows at a time, and where.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (name, uses = {}) => 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(web, name), 'utf8').replace(/from "\/([\w-]+\.js)"/g, (_, other) => `from ${JSON.stringify(uses[other])}`)).toString('base64');
const edit = url('project-edit.js'), words = url('project-text.js', {'project-edit.js': edit}), compound = url('project-compound.js', {'project-edit.js': edit});
const model = import(edit), text = import(words), colors = url('project-color.js'), effects = url('project-effects.js', {'project-color.js': colors}), joins = url('project-joins.js', {'project-effects.js': effects}), picture = import(url('project-picture.js', {'project-compound.js': compound, 'project-edit.js': edit, 'project-text.js': words, 'project-color.js': colors, 'project-effects.js': effects, 'project-joins.js': joins}));
const S = 48000, video = {kind: 'video', url: '/api/projects/a/media?file=b.mp4', length: 10 * S};

test('higher tracks and texts lie over lower ones', async () => {
  const m = await model, {layersAt} = await picture;
  let {project, clip: low} = m.place(m.newProject(), video), high, title;
  ({project, clip: high} = m.place(project, video));
  ({project, clip: title} = m.place(project, {kind: 'text', text: 'Hi'}, {start: S}));
  ({project} = m.place(project, {kind: 'song', id: 'a', length: 9 * S}));
  assert.deepEqual(layersAt(project, 2 * S).map(({clip}) => clip.id), [low.id, high.id, title.id]);
  assert.deepEqual(layersAt(project, 0).map(({clip}) => clip.id), [low.id, high.id]);
  assert.deepEqual(layersAt(m.setTrack(project, high.track, {hidden: true}), 0).map(({clip}) => clip.id), [low.id]);
  assert.deepEqual(layersAt(project, 10 * S), []);
});

test('a transition lies half before its cut and half after it, and no clip gets shorter', async () => {
  const m = await model, {layersAt, placeOf} = await picture;
  let {project, clip: a} = m.place(m.newProject(), video, {length: 4 * S}), b;
  ({project, clip: b} = m.place(project, video, {start: 4 * S, length: 4 * S}));
  const [cut] = m.cutsOf(project);
  assert.deepEqual([cut.id, cut.time, cut.room], [b.id, 4 * S, 4 * S]);
  const joined = m.tidy(m.setJoin(project, new Set([b.id]), {id: 'wipe', length: S}));
  assert.deepEqual(joined.clips.map(({start, length}) => [start, length]), project.clips.map(({start, length}) => [start, length]));
  const at = (seconds) => layersAt(joined, seconds * S).map(({clip, part, join, x}) => [clip.id, part, join, x]);
  assert.deepEqual(at(3.4), [[a.id, undefined, undefined, undefined]]);
  assert.deepEqual(at(3.75), [[a.id, 'from', undefined, undefined], [b.id, 'to', 'wipe', 0.25]]);
  assert.deepEqual(at(4.25), [[a.id, 'from', undefined, undefined], [b.id, 'to', 'wipe', 0.75]]);
  assert.deepEqual(at(4.6), [[b.id, undefined, undefined, undefined]]);
  const [from] = layersAt(joined, 4.25 * S);
  assert.equal(placeOf(from.clip, from.at), 4.25);                 // the first one goes on
  assert.equal(placeOf(a, 20 * S), 10 - 1 / S);                     // or stays on its last frame
  // Moved apart, the two have no cut and no transition.
  assert.equal(m.tidy(m.move(joined, new Set([b.id]), S)).clips.some(({join}) => join), false);
});

test('a clip comes, moves and goes', async () => {
  const m = await model, {layersAt} = await picture;
  const {project} = m.place(m.newProject(), video, {length: 4 * S, enter: 'fade', fadeIn: S, leave: 'fade', fadeOut: S});
  assert.equal(layersAt(m.tidy(project), 0)[0].shown, 0);
  assert.equal(layersAt(m.tidy(project), 2 * S)[0].shown, 1);
  assert.ok(layersAt(m.tidy(project), 3.9 * S)[0].shown < 0.3);
});

test('a picture fills the frame or is seen whole', async () => {
  const {boxOf} = await picture, frame = {width: 1920, height: 1080}, clip = {source: {kind: 'image'}};
  const size = ({width, height}) => [Math.round(width), Math.round(height)];
  assert.deepEqual(size(boxOf(clip, 0, 1000, 1000, frame)), [1920, 1920]);
  assert.deepEqual(size(boxOf({...clip, fit: 'whole'}, 0, 1000, 1000, frame)), [1080, 1080]);
  assert.deepEqual(size(boxOf({...clip, crop: [0.25, 0, 0.25, 0]}, 0, 2000, 1000, frame)), [1920, 1920]);
  const moved = boxOf({...clip, x: 0.25, scale: 0.5, angle: 90}, 0, 1920, 1080, frame);
  assert.deepEqual([moved.x, moved.y, moved.width, moved.angle], [1440, 540, 960, Math.PI / 2]);
});

test('lyrics become clips that do not overlap and know their words', async () => {
  const m = await model, {lyricClips, sung} = await text;
  const heard = {lines: [{start: 1, end: 3, text: 'one two'}, {start: 3.5, end: 5, text: 'three'}, {start: 20, end: 21, text: 'far'}],
    words: [{word: 'one', start: 1, end: 1.5}, {word: 'two', start: 2, end: 3}, {word: 'three', start: 3.5, end: 5}, {word: 'far', start: 20, end: 21}]};
  // The song lies at 10 s and is played from its second 1.5 for 8 s.
  const clips = lyricClips(heard, {start: 10 * S, from: 1.5 * S, length: 8 * S});
  assert.deepEqual(clips.map(({start, length, source}) => [start / S, length / S, source.text]), [[10, 2, 'one two'], [12, 3.5, 'three']]);
  assert.deepEqual(clips[0].source.words, [[0, 'one'], [S, 'two']]);
  assert.deepEqual([0, 0.4, 0.6].map((at) => sung(clips[0], at * S)), [1, 1, 2]);
  let project = m.newProject();
  for (const {source, ...more} of clips) ({project} = m.place(project, source, more));
  assert.equal(project.tracks.filter(({kind}) => kind === 'text').length, 1);
});

test('lines are broken between words, and Chinese between characters', async () => {
  const {wrap} = await text, lines = (value, width) => wrap(value, width, (part) => part.length).map((line) => line.map(([part]) => part).join('').trimEnd());
  assert.deepEqual(lines('one two three', 7), ['one two', 'three']);
  assert.deepEqual(lines('你好世界再见', 4), ['你好世界', '再见']);
  assert.deepEqual(lines('a\nb', 9), ['a', 'b']);
  assert.deepEqual(wrap('ab cd\nef', 99, (part) => part.length).flat().map(([, at]) => at), [0, 3, 6]);
});

test('tracks that are seen lie over each other in the order of the timeline', async () => {
  const m = await model, {layersAt} = await picture;
  let {project, clip: title} = m.place(m.newProject(), {kind: 'text', text: 'Hi'}), low, effect;
  ({project, clip: low} = m.place(project, video));
  ({project, clip: effect} = m.place(project, {kind: 'effect', id: 'blur'}, {fadeIn: S}));
  const seen = () => layersAt(project, S / 2).map(({clip}) => clip.id);
  assert.deepEqual(seen(), [low.id, effect.id, title.id]);            // an effect leaves the titles alone at first
  assert.equal(layersAt(project, S / 2)[1].shown, 0.5);
  project = m.moveTrack(project, title.track, 2);
  assert.deepEqual(seen(), [title.id, low.id, effect.id]);
  assert.deepEqual(project.tracks.map(({kind}) => kind), ['effect', 'picture', 'text', 'sound']);
  assert.deepEqual(m.readProject(JSON.parse(JSON.stringify(project))).tracks.map(({kind}) => kind), ['effect', 'picture', 'text', 'sound']);
});

test('after a transition is mixed neither of its pictures is bound, or the next frame could not be drawn into them', async () => {
  const text = fs.readFileSync(path.join(web, 'project-joins.js'), 'utf8').replace(/^import .*programOf.*$/m, 'const programOf = () => ({program: {}, at: {}});');
  const {Joins} = await import('data:text/javascript;base64,' + Buffer.from(text).toString('base64'));
  const bound = [null, null]; let unit = 0, target = null, clashes = 0, drawn = 0;
  const names = {TEXTURE0: 0, TEXTURE_2D: 1, FRAMEBUFFER: 2};
  const calls = {
    activeTexture: (at) => { unit = at; }, bindTexture: (_, texture) => { bound[unit] = texture; },
    createTexture: () => ({}), createFramebuffer: () => ({}),
    bindFramebuffer: (_, frame) => { target = frame; }, framebufferTexture2D: (_a, _b, _c, texture) => { target.texture = texture; },
    drawArrays: () => { drawn++; if (target && bound.includes(target.texture)) clashes++; },
  };
  const gl = new Proxy({}, {get: (_, name) => calls[name] ?? names[name] ?? (/^[A-Z]/.test(name) ? 9 : () => {})}), joins = new Joins(gl);
  for (let frame = 0; frame < 3; frame++) {
    for (const which of [0, 1]) { joins.begin(which, 16, 9); unit = 0; bound[0] = {}; gl.drawArrays(); }
    joins.end('dissolve', 0.5, 16, 9);
  }
  assert.deepEqual([drawn, clashes, bound], [9, 0, [null, null]]);
});

test('the colors of a clip change over time, and a filter goes with them', async () => {
  const m = await model, {gradeOf, FILTERS, ADJUST, ADJUSTED, setGrade} = await import(colors);
  assert.deepEqual(Object.values(ADJUST).flat().sort(), Object.keys(ADJUSTED).sort());
  for (const name of Object.keys(ADJUSTED)) assert.ok(m.LOOKS.includes(name), name);
  let {project, clip} = m.place(m.newProject(), video, {filter: {id: 'teal', amount: 0.5}});
  project = m.toggleKey(project, clip.id, 'warmth', 0, 0);
  project = m.setAt(project, new Set([clip.id]), {warmth: 1, bright: 1.5}, 2 * S);
  const grade = (at) => gradeOf(m.clipOf(project, clip.id), (name, usual) => m.valueAt(m.clipOf(project, clip.id), name, at, usual));
  assert.deepEqual([grade(0).tone[0], grade(S).tone[0], grade(2 * S).tone[0], grade(0).light], [0, 0.5, 1, [1.5, 1, 1]]);
  // Every filter gives the shader whole numbers of values, and none leaves the picture as it is.
  for (const id of ['', ...Object.keys(FILTERS)]) {
    const told = {}, gl = new Proxy({}, {get: (_, name) => (at, ...values) => { told[at] = values; assert.equal(values.length, Number(name.match(/\d/)[0]), name); assert.ok(values.every(Number.isFinite), id); }});
    setGrade(gl, Object.fromEntries(['uLight', 'uTone', 'uFinish', 'uGain', 'uLift', 'uBend', 'uTick'].map((name) => [name, name])), {filter: id ? {id} : null});
    assert.equal(told.uGain[3], id ? 0.8 : 0);
  }
});

test('a mask moves from key to key with its points, and another shape begins anew', async () => {
  const m = await model;
  let {project, clip: {id}} = m.place(m.newProject(), video, {mask: {shape: 'circle', x: 0, y: 0, w: 0.5, h: 0.5, angle: 0, feather: 0, round: 0, invert: true}});
  const now = () => m.clipOf(project, id), mask = (at) => m.maskAt(now(), at), set = (change, time) => { project = m.setAt(project, new Set([id]), {mask: {...mask(time), ...change}}, time); };
  assert.equal(m.toggleKey(m.setClips(project, new Set([id]), {mask: undefined}), id, 'mask', 0).clips[0].keys, undefined);
  project = m.toggleKey(project, id, 'mask', 0);
  set({x: 0.4, w: 1}, 2 * S);
  assert.deepEqual([mask(S).x, mask(S).w, mask(S).shape, mask(S).invert, now().keys.mask.length], [0.2, 0.75, 'circle', true, 2]);
  project = m.toggleKey(m.toggleKey(project, id, 'mask', 0), id, 'mask', 2 * S);
  assert.deepEqual([now().keys, now().mask.x, now().mask.shape], [undefined, 0.4, 'circle']);
  project = m.toggleKey(project, id, 'mask', 0);
  set({shape: 'box'}, S);
  assert.deepEqual([now().keys, now().mask.shape], [undefined, 'box']);
  const pen = {...mask(0), shape: 'pen', closed: true, points: [[0, 0], [1, 0], [0, 1]]};
  project = m.toggleKey(m.setClips(project, new Set([id]), {mask: pen}), id, 'mask', 0);
  set({points: [[0, 0], [3, 0, 1, 1, 2, 2], [0, 1]]}, 2 * S);
  assert.deepEqual(mask(S).points[1], [2, 0, 0.5, 0.5, 1, 1]);
  set({points: [], closed: false}, S);
  assert.equal(now().keys, undefined);                               // it is drawn anew
});
