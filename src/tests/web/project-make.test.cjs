// Which models the editor offers for what is made on its timeline.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const web = path.resolve(__dirname, '../../web');
const url = (text) => 'data:text/javascript;base64,' + Buffer.from(text).toString('base64');
const read = (name) => fs.readFileSync(path.join(web, name), 'utf8'), words = url("export const language = 'en', t = (key) => key, serverText = (text) => text;");
const stub = {'/project-models.js': read('project-models.js').replace('"/i18n.js"', JSON.stringify(words)), '/i18n.js': 'export const language = "en", t = (key) => key, serverText = (text) => text;', '/pictures.js': 'export const size = String;', '/project-edit.js': fs.readFileSync(path.join(web, 'project-edit.js'), 'utf8')};
const make = import(url(Object.entries(stub).reduce((text, [name, body]) => text.replace(`"${name}"`, JSON.stringify(url(body))), fs.readFileSync(path.join(web, 'project-make.js'), 'utf8'))));
const picture = (id, more = {}) => ({id, name: id, ...more}), video = (id, more = {}) => ({id, name: id, video: {seconds: 5, lengths: [5, 8]}, ...more});
const ids = (list) => list.map(({id, usable}) => usable ? id : `${id}?`);

test('models that are not installed or wait for a key are offered after those that are ready', async () => {
  const {choices} = await make;
  const models = [picture('big'), picture('mine', {installed: true}), picture('good', {recommended: true}), video('film'), video('sent', {online: true}), video('keyed', {online: true, installed: true})];
  const overview = {supported: true, engine: true, models};
  assert.deepEqual(ids(choices('picture', {}, overview)), ['mine', 'good?', 'big?']);
  assert.deepEqual(ids(choices('video', {}, overview)), ['keyed', 'film?', 'sent?']);
  assert.deepEqual(choices('video', {}, overview)[0].lengths, [5, 8]);
  // Where a clip takes too long, what runs online comes first.
  assert.deepEqual(ids(choices('video', {}, {...overview, slow_video: true})), ['keyed', 'sent?', 'film?']);
  // Installed, but nothing to run it with yet; and a computer that cannot run any.
  assert.deepEqual(ids(choices('picture', {}, {...overview, engine: false})), ['good?', 'big?', 'mine?']);
  assert.deepEqual(ids(choices('picture', {}, {...overview, supported: false})), []);
  assert.deepEqual(ids(choices('speech', {speech: [{id: 'voice'}]}, null)), ['voice']);
  assert.deepEqual(choices('picture', null, null), []);
});

test('a blank line begins the next clip', async () => {
  const {partsOf} = await make;
  assert.deepEqual(partsOf('One\nline\n\n  \nTwo\n'), ['One\nline', 'Two']);
});

test('the window of models has one entry for each family, and finds one by what it is good at', async () => {
  const {families, matching} = await import(url(stub['/project-models.js']));
  const list = [{id: 'a-4', family: 'a', title: 'Alpha', variant: '4-bit', name: 'Alpha · 4-bit', description: 'Paints letters', group: 'here'}, {id: 'a-8', family: 'a', title: 'Alpha', variant: '8-bit', name: 'Alpha · 8-bit', group: 'here'}, {id: 'b', family: 'b', title: 'Beta', variant: '8-bit', name: 'Beta · 8-bit', license: 'MIT', group: 'more'}];
  const all = families(list);
  assert.deepEqual(all.map(({title, items}) => [title, items.length]), [['Alpha', 2], ['Beta · 8-bit', 1]]);
  assert.deepEqual(matching(all, 'LETTERS alpha').map(({title}) => title), ['Alpha']);
  assert.deepEqual(matching(all, 'mit').length, 1);
  assert.deepEqual(matching(all, 'nothing'), []);
});
