// The editor's projects: what a change does to the tracks and clips.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const file = path.resolve(__dirname, '../../web/project-edit.js');
const model = import('data:text/javascript;base64,' + fs.readFileSync(file).toString('base64'));
const S = 48000;
const song = (seconds = 100) => ({kind: 'song', id: 'a', length: seconds * S});
const video = (seconds = 10) => ({kind: 'video', url: '/api/projects/a/media?file=b.mp4', length: seconds * S});
const spans = (m, project, track) => m.onTrack(project, track).map((clip) => [clip.start / S, m.endOf(clip) / S, clip.from / S]);
/** No two clips of a track may ever share a moment. */
function sound(m, project) {
  for (const {id} of project.tracks) {
    const row = m.onTrack(project, id);
    row.forEach((clip, i) => { assert.ok(clip.length >= m.SHORTEST && clip.start >= 0 && Number.isInteger(clip.start)); if (i) assert.ok(clip.start >= m.endOf(row[i - 1]), 'clips overlap'); });
  }
}

test('a clip goes where there is room and never covers another', async () => {
  const m = await model;
  let project = m.newProject();
  const [picture, first] = project.tracks.map(({id}) => id);
  ({project} = m.place(project, song(20), {start: 0}));
  ({project} = m.place(project, song(20), {start: 10 * S}));
  assert.deepEqual(project.tracks.map(({kind}) => kind), ['picture', 'sound', 'sound']);
  assert.deepEqual(spans(m, project, first), [[0, 20, 0]]);
  // Beyond the first clip the first track is free again.
  ({project} = m.place(project, song(5), {start: 20 * S}));
  assert.equal(m.onTrack(project, first).length, 2);
  // A picture track over the first one, below the texts.
  ({project} = m.place(project, video(), {start: 0}));
  ({project} = m.place(project, video(), {start: 0}));
  ({project} = m.place(project, {kind: 'text', text: 'Hi'}, {start: 0}));
  assert.deepEqual(project.tracks.map(({kind}) => kind), ['text', 'picture', 'picture', 'sound', 'sound']);
  assert.equal(project.tracks[2].id, picture);
  sound(m, project);
});

test('a cut, a trim and a speed keep the picture where it was in its source', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(10), {start: 2 * S, link: 'x', fadeIn: S, fadeOut: S});
  let right;
  ({project, right} = m.split(project, 6 * S, new Set()));
  assert.deepEqual(spans(m, project, clip.track), [[2, 6, 0], [6, 12, 4]]);
  const [a, b] = m.onTrack(project, clip.track);
  assert.deepEqual([a.fadeIn, a.fadeOut, b.fadeIn, b.fadeOut], [S, undefined, undefined, S]);
  assert.ok(right.has(b.id) && a.link !== b.link);
  assert.equal(m.split(project, 6 * S).project, project);   // on an edge there is nothing to cut
  // The start goes no further back than the clip before it, the end no further than the source.
  project = m.trim(project, b.id, 'start', 3 * S);
  assert.deepEqual(spans(m, project, clip.track)[1], [6, 12, 4]);
  project = m.trim(project, b.id, 'start', 8 * S);
  project = m.trim(project, b.id, 'end', 99 * S);
  assert.deepEqual(spans(m, project, clip.track)[1], [8, 12, 6]);
  project = m.trim(project, b.id, 'start', 0);
  assert.deepEqual(spans(m, project, clip.track)[1], [6, 12, 4]);
  project = m.setSpeed(project, b.id, 2);
  assert.deepEqual(spans(m, project, clip.track)[1], [6, 9, 4]);
  project = m.trim(project, b.id, 'end', 99 * S);
  assert.deepEqual(spans(m, project, clip.track)[1], [6, 9, 4]);
  assert.deepEqual(m.onTrack(m.split(project, 7 * S).project, clip.track).at(-1).from, 6 * S);
  sound(m, project);
});

test('clips move together and never cover what lies in the way', async () => {
  const m = await model;
  let project = m.newProject(), a, b, c;
  ({project, clip: a} = m.place(project, video(4), {start: 0, link: 'x'}));
  ({project, clip: b} = m.place(project, song(4), {start: 0, link: 'x'}));
  ({project, clip: c} = m.place(project, video(4), {start: 6 * S}));
  const pair = m.together(project, new Set([a.id]));
  assert.equal(pair.size, 2);
  let next = m.move(project, pair, S, {lead: a.id});
  assert.deepEqual([m.clipOf(next, a.id).start, m.clipOf(next, b.id).start], [S, S]);
  assert.equal(m.clipOf(m.move(project, pair, -9 * S), a.id).start, 0);
  // c lies in the way: on its own track a clip stops beside it, on the nearer side.
  assert.deepEqual([3, 5, 9].map((by) => m.clipOf(m.move(project, pair, by * S, {lead: a.id}), a.id).start / S), [2, 2, 10]);
  assert.equal(m.clipOf(m.move(project, pair, 5 * S, {lead: a.id}), b.id).start, 2 * S);
  // Taken to another track that is full there, it gets one of its own.
  const {project: more, track: upper} = m.addTrack(project, 'picture'), full = m.place(more, video(9), {start: 0, track: upper.id}).project;
  next = m.move(full, pair, S, {lead: a.id, to: upper.id});
  assert.equal(next.tracks.length, full.tracks.length + 1);
  assert.ok(![a.track, upper.id].includes(m.clipOf(next, a.id).track) && m.clipOf(next, a.id).start === S);
  assert.equal(m.clipOf(m.move(more, pair, S, {lead: a.id, to: upper.id}), a.id).track, upper.id);
  assert.equal(m.move(project, new Set([c.id]), 0, {lead: c.id, to: b.track}).clips.find(({id}) => id === c.id).track, c.track);   // a video is no sound
  // Changing places inside a group is no collision.
  assert.equal(m.clipOf(m.move(project, new Set([a.id, c.id]), 5 * S, {lead: a.id}), c.id).start, 11 * S);
  sound(m, next);
});

test('a locked track does not change', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(4));
  project = m.setTrack(project, clip.track, {locked: true});
  const ids = new Set([clip.id]);
  for (const next of [m.move(project, ids, S), m.trim(project, clip.id, 'end', S), m.split(project, 2 * S).project, m.remove(project, ids), m.setSpeed(project, clip.id, 2)]) assert.equal(next, project);
  const {project: more, clip: other} = m.place(project, video(4), {start: 9 * S, track: clip.track});
  assert.notEqual(other.track, clip.track);
  sound(m, more);
});

test('taking out with and without closing the gap, and copies', async () => {
  const m = await model;
  let project = m.newProject(), list = [];
  for (let i = 0; i < 3; i++) { let clip; ({project, clip} = m.place(project, video(2), {start: i * 2 * S})); list.push(clip); }
  const ids = new Set([list[1].id]);
  assert.deepEqual(spans(m, m.remove(project, ids), list[0].track), [[0, 2, 0], [4, 6, 0]]);
  assert.deepEqual(spans(m, m.remove(project, ids, {ripple: true}), list[0].track), [[0, 2, 0], [2, 4, 0]]);
  const {project: more, ids: put} = m.paste(project, list.slice(1), 6 * S);
  assert.equal(put.size, 2);
  assert.deepEqual(spans(m, more, list[0].track).slice(3), [[6, 8, 0], [8, 10, 0]]);
  sound(m, more);
});

test('solo wins over mute, and an edge catches the nearest time', async () => {
  const m = await model;
  let project = m.addTrack(m.newProject(), 'sound').project;
  const [a, b] = project.tracks.filter(({kind}) => kind === 'sound');
  assert.equal(m.heard(project).length, 2);
  project = m.setTrack(project, a.id, {mute: true});
  assert.deepEqual(m.heard(project).map(({id}) => id), [b.id]);
  assert.deepEqual(m.heard(m.setTrack(project, a.id, {solo: true})).map(({id}) => id), [a.id]);
  // The end of what is moved can catch as well as its start.
  assert.deepEqual(m.catchOn([0, 100], 55, [0, 50, 160], 10), {by: 50, at: 50});
  assert.deepEqual(m.catchOn([0, 100], 57, [0, 50, 160], 5), {by: 60, at: 160});
  assert.deepEqual(m.catchOn([0], 30, [0, 50], 5), {by: 30, at: null});
});

test('taking a step back leaves alone what somebody else did since', async () => {
  const m = await model;
  const history = new m.History(), first = m.newProject();
  const {project: second, clip} = m.place(first, video(4));
  assert.equal(history.add(first, first), false);
  history.add(first, second);
  const {project: agents, clip: other} = m.place(second, song(9));       // not a step of this person
  const back = history.move(agents, -1);
  assert.deepEqual(back.clips.map(({id}) => id), [other.id]);
  assert.deepEqual(history.move(back, 1).clips.map(({id}) => id).sort(), [other.id, clip.id].sort());
  // Somebody put a clip where this one was: the step does not fit any more and is dropped.
  history.move(agents, -1);
  assert.equal(history.move(m.place(back, video(4), {track: clip.track}).project, 1), null);
  assert.ok(!history.canUndo && !history.canRedo);
});

test('dragging a slider is one step', async () => {
  const m = await model;
  const history = new m.History(), first = m.place(m.newProject(), video(4)).project, id = first.clips[0].id;
  let now = first;
  for (const volume of [0.9, 0.7, 0.5]) { const next = m.setClips(now, new Set([id]), {volume}); history.add(now, next, 'volume'); now = next; }
  assert.equal(history.steps.length, 1);
  assert.deepEqual(history.move(now, -1), first);
  assert.deepEqual(history.move(first, 1), now);
});

test('a patch makes one project out of another', async () => {
  const m = await model;
  let a = m.place(m.newProject(), video(4)).project;
  a = m.place(a, song(9)).project;
  let b = m.addTrack(m.remove(a, new Set([a.clips[0].id])), 'text').project;
  b = {...m.place(b, video(2), {start: S}).project, name: 'New'};
  assert.equal(m.diff(a, a), null);
  assert.equal(m.diff(a, JSON.parse(JSON.stringify(a))), null);
  const patch = m.diff(a, b);
  assert.deepEqual(m.diff(m.apply(a, patch), b), null);
  assert.deepEqual(m.diff(m.apply(b, m.diff(b, a)), a), null);
  assert.equal(patch.clips[a.clips[1].id], undefined);   // what did not change is not sent
});

test('a value moves between its keys, and keys stay with the picture when a clip is cut', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(10), {keys: {scale: [[0, 1], [4 * S, 2]], volume: [[0, 0], [4 * S, 1]]}});
  assert.equal(m.valueAt(clip, 'scale', 2 * S), 1.5);
  assert.ok(m.valueAt(clip, 'scale', S) < 1.25);
  assert.equal(m.valueAt(clip, 'volume', S), 0.25);
  assert.deepEqual([m.valueAt(clip, 'scale', 9 * S), m.valueAt(clip, 'x', 0, 0)], [2, 0]);
  ({project} = m.split(project, 3 * S));
  const [, right] = m.onTrack(project, clip.track);
  assert.equal(m.valueAt(right, 'scale', S / 2), m.valueAt(clip, 'scale', 3.5 * S));
  project = m.trim(project, right.id, 'start', 4 * S);
  assert.equal(m.valueAt(m.clipOf(project, right.id), 'scale', 0), m.valueAt(clip, 'scale', 4 * S));
});

test('a saved project comes back the same, and a damaged one safely', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject({name: 'Film', ratio: '9:16'}), video(4), {start: S});
  assert.deepEqual(m.readProject(JSON.parse(JSON.stringify(project))), project);
  assert.equal(m.readProject({version: 2}), null);
  const bad = {...project, tracks: project.tracks.slice(0, 1), clips: [...project.clips, {...clip}, {...clip, id: 'over'}, {...clip, id: 'far', start: 9 * S, source: {kind: 'video', url: 'https://example.com/x.mp4'}}, {id: 'none'}, null]};
  const read = m.readProject(bad);
  assert.equal(read.clips.length, 1);
  assert.deepEqual(read.tracks.map(({kind}) => kind), ['picture', 'sound']);
  sound(m, read);
});

test('a thousand random changes never make two clips overlap', async () => {
  const m = await model;
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  let project = m.newProject();
  for (let i = 0; i < 1000; i++) {
    const clip = project.clips[random(Math.max(1, project.clips.length))], ids = new Set(clip ? [clip.id] : []), time = random(60 * S);
    const what = random(8);
    if (!clip || what === 0) project = m.place(project, random(2) ? video(1 + random(9)) : song(1 + random(30)), {start: time}).project;
    else if (what === 1) project = m.move(project, ids, time - 30 * S, {lead: clip.id, to: project.tracks[random(project.tracks.length)].id});
    else if (what === 2) project = m.trim(project, clip.id, random(2) ? 'start' : 'end', time);
    else if (what === 3) project = m.split(project, time).project;
    else if (what === 4) project = m.remove(project, ids, {ripple: Boolean(random(2))});
    else if (what === 5) project = m.setSpeed(project, clip.id, 0.5 + random(4) / 2);
    else if (what === 6) project = m.paste(project, [clip], time).project;
    else project = m.move(project, new Set(project.clips.slice(0, 3).map(({id}) => id)), time - 30 * S, {lead: clip.id});
    sound(m, project);
    if (project.clips.length > 40) project = m.remove(project, new Set(project.clips.slice(0, 20).map(({id}) => id)));
  }
  for (const clip of project.clips) assert.ok(clip.from + clip.length * (clip.speed || 1) <= clip.source.length + 4, 'past the end of its source');
});

test('what is being made has a place like any other clip and is filled there', async () => {
  const m = await model, pending = (of) => ({kind: 'pending', of, name: 'x', group: 'g'});
  let project = m.newProject(), clip;
  const [picture, first] = project.tracks.map(({id}) => id);
  ({project, clip} = m.place(project, pending('speech'), {start: S, length: 3 * S}));
  assert.equal(clip.track, first);
  ({project} = m.place(project, pending('video'), {start: 0, length: 5 * S}));
  assert.equal(m.onTrack(project, picture).length, 1);
  assert.equal(m.readProject(JSON.parse(JSON.stringify(project))).clips.length, 2);
  // What the service puts there arrives as a change of others.
  const next = {...project, clips: project.clips.map((one) => one.id === clip.id ? {...one, length: 2 * S, source: {kind: 'audio', url: '/a', length: 2 * S}} : one)};
  assert.deepEqual(m.apply(project, m.diff(project, next)), next);
  assert.deepEqual(m.apply(next, m.diff(next, project)), project);
  const trimmed = m.trim(project, clip.id, 'end', 6 * S);
  assert.equal(m.clipOf(trimmed, clip.id).length, 5 * S, 'its length is not known yet');
});

test('another try takes the place of a clip and keeps its looks', async () => {
  const m = await model, take = (name, seconds, more = {}) => ({kind: 'audio', url: `/${name}`, name, group: 'g', length: seconds * S, ...more});
  let project = m.newProject(), clip;
  ({project, clip} = m.place(project, take('a', 4), {start: 0, volume: 0.5}));
  ({project} = m.place(project, take('other', 4), {start: 6 * S, track: clip.track}));
  const long = m.clipOf(m.swap(project, clip.id, take('b', 5)), clip.id);
  assert.deepEqual([long.length, long.volume, long.source.name], [5 * S, 0.5, 'b']);
  const longer = m.swap(project, clip.id, take('c', 9));
  sound(m, longer);
  assert.equal(m.clipOf(longer, clip.id).length, 6 * S, 'up to the next clip');
  assert.equal(m.swap(project, clip.id, {kind: 'image', url: '/i'}), project, 'a picture is no sound');
  // The sound of a video goes with it.
  const film = (name, seconds, heard) => ({kind: 'video', url: `/${name}`, length: seconds * S, sound: heard});
  let {project: cut, clip: shot} = m.place(m.newProject(), film('v', 5), {start: 0, link: 'l'});
  ({project: cut} = m.place(cut, {...film('v', 5), kind: 'audio'}, {start: 0, link: 'l'}));
  const loud = m.swap(cut, shot.id, film('w', 3, true));
  assert.deepEqual(loud.clips.map(({source, length}) => [source.kind, source.url, length]), [['video', '/w', 3 * S], ['audio', '/w', 3 * S]]);
  assert.equal(m.swap(cut, shot.id, film('w', 3, false)).clips.length, 1);
  // A few frames shorter, it plays a hair slower and leaves no gap before what follows.
  const near = m.swap(cut, shot.id, film('n', 4.98, true));
  for (const one of near.clips) { assert.equal(one.length, 5 * S); assert.ok(one.speed < 1 && one.length * one.speed <= 4.98 * S); }
});

test('the editor finds the whole song even when the plan fills a page of events', async () => {
  const source = fs.readFileSync(path.resolve(__dirname, '../../web/project.js'), 'utf8');
  const body = source.match(/async function songSource.*?^}/ms)[0];
  const plan = Array.from({length: 256}, (_, i) => ({event: 'plan', seq: i + 1}));
  const complete = {event: 'status', status: 'complete', seq: 257, samples: 2 * S};
  const songSource = new Function('RATE', 'get', 't', 'song', `${body} return songSource(song);`);
  const calls = [];
  function read(song, ...pages) {
    const get = async (url) => { calls.push(url); return {events: pages.shift()}; };
    return songSource(S, get, (key) => key, song);
  }
  assert.equal((await read({id: 'a'}, plan, [complete])).length, 2 * S);
  assert.deepEqual(calls, ['/api/sessions/a/events?since=0', '/api/sessions/a/events?since=256']);

  plan[255] = {event: 'status', status: 'paused', seq: 256, samples: S};
  assert.equal((await read({id: 'a'}, plan, [complete])).length, 2 * S);
  assert.equal((await read({id: 'a'}, [complete])).length, 2 * S);
  assert.equal((await read({id: 'a'}, plan, [])).length, S);
  assert.equal((await read({id: 'a', seconds: 3})).length, 3 * S);
  await assert.rejects(read({id: 'a'}, []), {message: 'project.song.empty'});
});

// ---- what the older pages made ----

const convert = (() => {
  const web = path.resolve(__dirname, '../../web'), cache = new Map();
  const address = (name) => {
    if (!cache.has(name)) cache.set(name, 'data:text/javascript;base64,' + Buffer.from(fs.readFileSync(path.join(web, name), 'utf8').replace(/(from\s+)"(\/[\w-]+\.js)"/g, (_, word, other) => `${word}${JSON.stringify(address(other.slice(1)))}`)).toString('base64'));
    return cache.get(name);
  };
  return Promise.all([import(address('project-convert.js')), import(address('visuals-edit.js')), import(address('project-edit.js'))]);
})();

test('a music video becomes a project with every cut where it was', async () => {
  const [{filmProject, videosOf}, {readEdit}, m] = await convert, url = '/api/sessions/a/video/media?file=x.mp4', picture = '/api/sessions/a/video/media?file=y.png';
  const edit = readEdit({version: 1, ratio: '9:16', palette: 'pine', style: 'tube', range: {from: 10, to: 90}, clips: [
    {id: '1', time: 0, theme: 'ocean', shot: 2}, {id: '2', time: 30.5, theme: 'city', shot: 1}, {id: '3', time: 50, hard: true, media: {url, kind: 'video', name: 'sea'}, offset: 4},
    {id: '4', time: 70, media: {url: picture, kind: 'image', name: 'you'}, fit: 'whole'}, {id: '5', time: 95, theme: 'city'}]}, 120);
  assert.deepEqual(videosOf(edit), [url]);
  const project = filmProject({...song(120), name: 'Sea'}, edit, {files: new Map([[url, {length: 12 * S, width: 640, height: 360}]])});
  sound(m, project);
  assert.deepEqual([project.width, project.height, project.name], [1080, 1920, 'Sea']);
  const row = (kind) => m.onTrack(project, project.tracks.find((track) => track.kind === kind).id);
  assert.deepEqual(row('sound').map(({start, length, from}) => [start / S, length / S, from / S]), [[0, 80, 10]]);
  // The video is shorter than its clip, so it starts again; the last cut lies behind the end.
  assert.deepEqual(row('picture').map(({source, start, length, from}) => [source.kind, start / S, length / S, from / S]),
    [['theme', 0, 20.5, 0], ['theme', 20.5, 19.5, 0], ['video', 40, 8, 4], ['video', 48, 12, 0], ['image', 60, 20, 0]]);
  assert.deepEqual(row('picture').map(({fadeIn, fadeOut, join}) => [fadeIn / S, fadeOut / S, join ? join.length / S : 0]), [[1.2, 0, 0], [0, 0, 1.8], [0, 0, 0], [0, 0, 0], [0, 0.8, 1.8]]);
  assert.deepEqual(row('picture')[0].source, {kind: 'theme', id: 'ocean', shot: 2, palette: 'pine', filter: 'tube'});
  assert.equal(row('picture')[4].fit, 'whole');
  assert.deepEqual(row('text').map(({source}) => source.text), ['Sea']);
  // What the service would refuse is not made, and a video that is gone leaves its place empty.
  assert.deepEqual(m.readProject(JSON.parse(JSON.stringify(project))).clips.length, project.clips.length);
  assert.equal(filmProject(song(120), edit).clips.filter(({source}) => source.kind === 'video').length, 0);
});

test('stems come into the editor as they were mixed, in the place of the song', async () => {
  const [{splitStems}, , m] = await convert, state = {scale: 0.5, stems: [{name: 'vocals', url: '/a'}, {name: 'drums', url: '/b'}, {name: 'vocals-new', url: '/c', derived: {from: 'vocals'}}]};
  let {project, clip} = m.place(m.newProject(), song(100), {start: 3 * S, from: S, length: 20 * S, volume: 0.5});
  ({project} = m.place(project, {kind: 'audio', url: '/api/projects/a/media?file=b.mp3', length: 5 * S}, {start: 0}));
  const plain = splitStems(project, clip, state), names = (one) => one.tracks.filter(({kind}) => kind === 'sound').map(({name}) => name);
  assert.deepEqual(names(plain), ['vocals', 'drums', '']);
  sound(m, plain);
  for (const {start, length, from, volume, source} of plain.clips.filter(({source: {kind}}) => kind === 'stem')) assert.deepEqual([start, length, from, volume, source.gain], [3 * S, 20 * S, S, 0.5, 2]);
  const mixed = splitStems(project, clip, state, {mix: [{name: 'vocals-new', volume: 0.8, mute: false, solo: true}, {name: 'drums', volume: 0.3, mute: true, solo: false}, {name: 'gone', volume: 1}]});
  assert.deepEqual(mixed.tracks.filter(({kind}) => kind === 'sound').map(({name, volume, mute, solo}) => [name, volume, mute, solo]), [['vocals-new', 0.8, false, true], ['drums', 0.3, true, false], ['', 1, false, false]]);
  assert.equal(splitStems(project, clip, {stems: []}), project);
});

test('tracks are added and moved where a person wants them, sounds below all that is seen', async () => {
  const m = await model, kinds = (project) => project.tracks.map(({kind}) => kind[0]).join('');
  let project = m.newProject();
  for (const kind of ['effect', 'text', 'picture', 'sound']) ({project} = m.addTrack(project, kind));
  assert.equal(kinds(project), 'teppss');
  const [text, , over] = project.tracks, sound = project.tracks.at(-1);
  assert.equal(kinds(m.moveTrack(project, text.id, 99)), 'epptss');
  assert.equal(kinds(m.moveTrack(project, sound.id, 0)), 'teppss');
  assert.equal(m.moveTrack(project, sound.id, 0).tracks[4].id, sound.id);
  assert.equal(m.moveTrack(project, over.id, 2), project);
  assert.equal(m.addTrack(project, 'picture', {}, 0).project.tracks[0].kind, 'picture');
  const history = new m.History(), next = m.moveTrack(project, text.id, 2);
  history.add(project, next);
  assert.equal(kinds(history.move(next, -1)), 'teppss');
});

test('a clip let go between two tracks gets one of its own there', async () => {
  const m = await model;
  let {project, clip: a} = m.place(m.newProject(), video()), b;
  ({project, clip: b} = m.place(project, video(), {start: 20 * S}));
  const next = m.move(project, new Set([b.id]), -20 * S, {lead: b.id, at: 0});
  assert.deepEqual(next.tracks.map(({kind}) => kind), ['picture', 'picture', 'sound']);
  assert.equal(m.clipOf(next, b.id).track, next.tracks[0].id);
  assert.equal(m.clipOf(next, b.id).start, 0);
  assert.equal(m.clipOf(next, a.id).track, a.track);
  sound(m, next);
  // Alone on its track, it takes the track along and leaves no empty one.
  const back = m.move(next, new Set([b.id]), S, {lead: b.id, at: 2});
  assert.deepEqual(back.tracks.map(({id}) => id), [a.track, m.clipOf(next, b.id).track, next.tracks[2].id]);
  assert.equal(m.clipOf(back, b.id).start, S);
});

test('a value gets keys at the playhead and is changed there', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(), {start: S});
  const ids = new Set([clip.id]), now = () => m.clipOf(project, clip.id);
  project = m.setAt(project, ids, {scale: 1.5}, 2 * S);
  assert.deepEqual([now().scale, now().keys], [1.5, undefined]);
  project = m.toggleKey(project, clip.id, 'scale', S, 1);
  project = m.setAt(project, ids, {scale: 2, x: 0.1}, 3 * S);
  assert.deepEqual([now().keys, now().x], [{scale: [[0, 1.5], [2 * S, 2]]}, 0.1]);
  assert.equal(m.valueAt(now(), 'scale', S), 1.75);
  assert.ok(m.keyAt(now(), 'scale', 3 * S));
  project = m.toggleKey(project, clip.id, 'scale', S, 1);
  project = m.toggleKey(project, clip.id, 'scale', 3 * S, 1);
  assert.deepEqual([now().keys, now().scale], [undefined, 2]);
});

test('a picture is held at the playhead and everything after it on the track, with its sound, moves on', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(10), {start: 0, scale: 1.4});
  const {project: held, clip: made} = m.freeze(project, clip.id, 4 * S, {kind: 'image', url: '/x.png'}, 2 * S);
  assert.deepEqual(spans(m, held, clip.track), [[0, 4, 0], [4, 6, 0], [6, 12, 4]]);
  assert.equal(made.scale, 1.4);
  sound(m, held);
  assert.equal(m.freeze(project, clip.id, 20 * S, {kind: 'image', url: '/x.png'}, S).clip, null);
});

test('a ripple trim takes what follows along', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(10), {start: 0});
  ({project} = m.place(project, video(10), {start: 10 * S, track: clip.track}));
  assert.deepEqual(spans(m, m.trim(project, clip.id, 'end', 6 * S, {ripple: true}), clip.track), [[0, 6, 0], [6, 16, 0]]);
  assert.deepEqual(spans(m, m.trim(project, clip.id, 'start', 2 * S, {ripple: true}), clip.track), [[0, 8, 2], [8, 18, 0]]);
  assert.deepEqual(spans(m, m.trim(project, clip.id, 'end', 6 * S), clip.track), [[0, 6, 0], [10, 20, 0]]);
});

test('keys are moved, taken away and go on in the way they are told to', async () => {
  const m = await model;
  let {project, clip} = m.place(m.newProject(), video(10), {start: 0, keys: {scale: [[0, 1], [4 * S, 2]]}});
  const now = () => m.clipOf(project, clip.id), at = (time) => m.valueAt(now(), 'scale', time);
  assert.equal(at(2 * S), 1.5);
  project = m.easeKeys(project, clip.id, 0, 'hold');
  assert.deepEqual([at(3.9 * S), at(4 * S)], [1, 2]);
  project = m.easeKeys(project, clip.id, 0, 'in');
  assert.ok(at(2 * S) < 1.5);
  project = m.moveKeys(project, clip.id, 4 * S, 20 * S);
  assert.equal(now().keys.scale[1][0], 10 * S, 'a key stays on its clip');
  project = m.removeKeys(m.removeKeys(project, clip.id, 0), clip.id, 10 * S);
  assert.equal(now().keys, undefined);
  assert.equal(now().scale, 2);
});

test('marks are kept in order, found by cuts and taken away where they are', async () => {
  const m = await model;
  let project = m.toggleMark(m.toggleMark(m.newProject(), 5 * S), 2 * S);
  assert.deepEqual(m.marksOf(project).map(({time}) => time / S), [2, 5]);
  assert.ok(m.edges(project).includes(5 * S));
  assert.deepEqual(m.readProject(JSON.parse(JSON.stringify(project))).marks, project.marks);
  assert.deepEqual(m.marksOf(m.toggleMark(project, 5 * S)).map(({time}) => time / S), [2]);
});

test('the song stays beside its stems, turned off, and can be heard instead of them', async () => {
  const [{splitStems, heardAs, madeFrom}, , m] = await convert, state = {stems: [{name: 'vocals', url: '/a'}, {name: 'drums', url: '/b'}]};
  const {project: before, clip} = m.place(m.newProject(), song(30), {start: 0});
  let project = splitStems(before, clip, state, {keep: true});
  const heard = (one) => one.clips.filter(({off}) => !off).map(({source}) => source.stem || source.kind).sort();
  assert.deepEqual(heard(project), ['drums', 'vocals']);
  assert.equal(heardAs(project), project);
  // The notes of a stem that play on a track of their own belong to the stems.
  ({project} = m.place(project, {kind: 'audio', url: '/n.wav', length: 30 * S, notes: {song: 'a', stem: 'vocals'}}, {start: 0}));
  assert.deepEqual(heard(heardAs(project, {compare: true})), ['song']);
  const drums = project.clips.find(({source}) => source.stem === 'drums'), vocals = project.clips.find(({source}) => source.stem === 'vocals');
  assert.deepEqual(heard(heardAs(project, {silent: drums.id})), ['audio', 'vocals']);
  // A new voice takes the place of a stem that is off as well.
  project = m.setClips(project, new Set([vocals.id]), {off: true});
  assert.deepEqual(madeFrom(project, 'a', 'vocals').map(({id}) => id), [vocals.id]);
  sound(m, project);
});
