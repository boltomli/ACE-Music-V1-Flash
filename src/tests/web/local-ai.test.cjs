// The assistant beside a project has words for every step the service can take.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (name) => fs.readFileSync(path.resolve(__dirname, '../..', name), 'utf8');

test('every step the service can take has its words', () => {
  const list = /let wanted: [\s\S]*?\n    \};/.exec(read('crates/acemusic/src/daemon/local_ai.rs'))[0];
  // The tools that change the timeline are shown as one.
  const names = new Set(['edit_project', ...[...list.matchAll(/"([a-z_]+)"/g)].map(([, name]) => name)]);
  const shown = /TOOLS = \[([^\]]*)\]/.exec(read('web/local-ai.js'))[1];
  assert.deepEqual([...names].sort(), [...shown.matchAll(/"([a-z_]+)"/g)].map(([, name]) => name).sort());
  const words = read('web/i18n.js');
  for (const name of names) assert.ok(words.includes(`"helper.step.${name}"`), name);
});
