// The style guide writes sentences into the description, one for each question.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '../../..');
const source = fs.readFileSync(path.join(root, 'src/web/style-guide.js'), 'utf8')
  .replace(/from "\/i18n\.js"/, 'from "data:text/javascript,export const t=(k)=>k,language=`en`;"');
const module_ = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('one card answers a question, another replaces it, and a second click takes it back', async () => {
  const { GUIDE, choose, holds: has, looksOnly } = await module_;
  const answers = GUIDE.flatMap(([, questions]) => questions).flatMap(([, cards]) => cards);
  const holds = (text, id) => { const [, en, zh] = answers.find(([name]) => name === id); return has(text, { en, zh }); };
  const words = 'A red umbrella turns in the wind.';
  const clay = choose(words, 'clay', false);
  assert.ok(clay.startsWith(words) && clay.length > words.length);
  assert.ok(holds(clay, 'clay'));
  const oil = choose(clay, 'oil', false);
  assert.deepEqual([holds(oil, 'clay'), holds(oil, 'oil')], [false, true]);
  const night = choose(oil, 'moon', false);
  assert.ok(holds(night, 'oil') && holds(night, 'moon'), 'another question keeps the first answer');
  assert.equal(choose(choose(night, 'moon', false), 'oil', false).trim(), words);
  // A sentence stays the same card after the page's language changes.
  const chinese = choose('', 'clay', true);
  assert.ok(holds(chinese, 'clay'));
  assert.equal(choose(chinese, 'clay', false).trim(), '');
  assert.deepEqual([looksOnly(chinese), looksOnly(clay)], [true, false]);
});

test('every card is one of its own and has a place on the sheet', async () => {
  const { GUIDE } = await module_;
  const cards = GUIDE.flatMap(([, questions]) => questions).flatMap(([, list]) => list);
  assert.equal(cards.length, 48);
  for (const part of [0, 1, 2]) assert.equal(new Set(cards.map((card) => card[part])).size, 48);
  // No sentence is part of another: taking one out would damage it.
  for (const [, en] of cards) assert.equal(cards.filter((card) => card[1].includes(en)).length, 1, en);
});
