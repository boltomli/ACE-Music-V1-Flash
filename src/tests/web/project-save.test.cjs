// A project edited here while others change it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const edit = url(fs.readFileSync(path.join(web, 'project-edit.js'), 'utf8'));
const model = import(edit), save = import(url(fs.readFileSync(path.join(web, 'project-save.js'), 'utf8').replace('"/project-edit.js"', JSON.stringify(edit))));
const S = 48000, video = {kind: 'video', url: '/api/projects/a/media?file=b.mp4', length: 10 * S};

/** The service in a few lines: revisions, a log, and a refusal when the same clip was changed since. */
function service(m, project) {
  let revision = 1;
  const log = [], touched = {};
  globalThis.document = {hidden: false};
  globalThis.fetch = async (path, options) => {
    const answer = (data, status = 200) => ({ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(data))});
    if (path.includes('/changes')) return answer({revision, changes: log.slice(Number(path.split('since=')[1]) - 1)});
    if (!options?.method) return answer({revision, project});
    const {base, by, note, ...patch} = JSON.parse(options.body), names = Object.keys({...patch.clips, ...patch.tracks});
    if (names.some((name) => touched[name] > base)) return answer({conflicts: names, revision}, 409);
    const next = m.apply(project, patch);
    if (!next) return answer({conflicts: names, revision}, 409);
    project = next; revision++;
    names.forEach((name) => { touched[name] = revision; });
    log.push({revision, by, patch});
    return answer({revision, merged: base < revision - 1});
  };
  return {project: () => project, send: (patch, base = revision) => fetch('/', {method: 'POST', body: JSON.stringify({base, by: 'agent', ...patch})})};
}

test('changes of the page and of an agent are both kept', async () => {
  const m = await model, {Keeper} = await save;
  let {project, clip} = m.place(m.newProject(), video);
  const there = service(m, project), seen = [], keeper = new Keeper('a', {changed: (now, others) => seen.push([now, others])});
  const mine = await keeper.open();
  const theirs = m.place(project, {kind: 'song', id: 's', length: 9 * S}).project;
  await there.send(m.diff(project, theirs));
  keeper.save(m.setClips(mine, new Set([clip.id]), {volume: 0.5}));
  assert.equal(await keeper.flush(), true);
  assert.equal(m.diff(there.project(), keeper.now), null);
  assert.equal(keeper.now.clips.length, 2);
  assert.equal(m.clipOf(keeper.now, clip.id).volume, 0.5);
  assert.equal(seen.length, 1);
  assert.equal(seen[0][1][0].by, 'agent');
  await keeper.close();
});

test('on the same clip the page wins', async () => {
  const m = await model, {Keeper} = await save;
  let {project, clip} = m.place(m.newProject(), video);
  const there = service(m, project), keeper = new Keeper('a');
  const mine = await keeper.open(), ids = new Set([clip.id]);
  await there.send(m.diff(project, m.setClips(project, ids, {volume: 0.1})));
  keeper.save(m.setClips(mine, ids, {volume: 0.7}));
  await keeper.flush();
  assert.equal(m.clipOf(there.project(), clip.id).volume, 0.7);
  await keeper.close();
});

test('a change that has no place any more is given up, not forced', async () => {
  const m = await model, {rebase} = await save, base = m.newProject(), track = base.tracks[0].id;
  const mine = m.place(base, video, {track}).project, theirs = m.place(base, video, {track, start: S}).project;
  const {now, lost} = rebase(base, mine, [m.diff(base, theirs)]);
  assert.equal(lost, true);
  assert.equal(m.diff(now, theirs), null);
});

test('a page that cannot follow a change begins again from what is kept', async () => {
  const m = await model, {Keeper} = await save;
  const {project, clip} = m.place(m.newProject(), video);
  const there = service(m, project), jobs = [], keeper = new Keeper('a', {making: (list) => jobs.push(list)});
  await keeper.open();
  const {fetch} = globalThis, next = m.place(project, {kind: 'song', id: 's', length: 9 * S}).project;
  // A log this page makes no sense of: a clip on a track it has never heard of.
  globalThis.fetch = async (path, options) => path.includes('/changes')
    ? {ok: true, status: 200, json: async () => ({revision: 2, making: [{clip: clip.id}], changes: [{revision: 2, by: 'agent', patch: {clips: {z: {...clip, id: 'z', track: 'nowhere'}}}}]})}
    : options?.method ? fetch(path, options) : {ok: true, status: 200, json: async () => ({revision: 2, project: next})};
  await keeper.look();
  assert.equal(m.diff(keeper.now, next), null);
  assert.deepEqual(jobs, [[{clip: clip.id}]]);
  assert.equal(there.project().clips.length, 1);
  await keeper.close();
});

test('a project says whether it is saved, and tries again when others keep changing it', async () => {
  const m = await model, {Keeper} = await save;
  const {project, clip} = m.place(m.newProject(), video);
  const there = service(m, project), states = [], keeper = new Keeper('a', {state: (state) => states.push(state)});
  const mine = await keeper.open(), {fetch} = globalThis;
  assert.equal(await keeper.flush(), true);
  keeper.save(m.setClips(mine, new Set([clip.id]), {volume: 0.5}));
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal(await keeper.flush(), false);
  assert.equal(states.at(-1), 'failed');
  // Four refusals one after another: the change is still there and is sent later.
  let refused = 0;
  globalThis.fetch = async (path, options) => options?.method ? (refused += 1, {ok: false, status: 409, json: async () => ({})}) : fetch(path, options);
  assert.equal(await keeper.flush(), false);
  assert.equal(refused, 4);
  assert.ok(keeper.soon && !keeper.soon._destroyed, 'another try is on its way');
  globalThis.fetch = fetch;
  assert.equal(await keeper.flush(), true);
  assert.equal(m.clipOf(there.project(), clip.id).volume, 0.5);
  await keeper.close();
});

test('what is not sent yet goes along when the page is left', async () => {
  const m = await model, {Keeper} = await save;
  const {project, clip} = m.place(m.newProject(), video);
  const there = service(m, project), sent = [], keeper = new Keeper('a');
  const mine = await keeper.open(), {fetch} = globalThis;
  globalThis.fetch = (path, options) => { if (options?.method) sent.push(options); return fetch(path, options); };
  keeper.leave();
  assert.equal(sent.length, 0, 'nothing to send');
  keeper.save(m.setClips(mine, new Set([clip.id]), {volume: 0.3}), 'Volume');
  keeper.leave();
  await new Promise(setImmediate);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].keepalive, true);
  assert.equal(JSON.parse(sent[0].body).note, 'Volume');
  assert.equal(m.clipOf(there.project(), clip.id).volume, 0.3);
  // The page came back from the browser's cache: nothing is lost or sent wrongly.
  assert.equal(await keeper.flush(), true);
  assert.equal(m.diff(there.project(), keeper.now), null);
  await keeper.close();
});
