// The page waits for the service once, and shows what it learns. Whatever that touches has to be
// declared by then, or an error stands in the place of the library.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const lines = fs.readFileSync(path.join(__dirname, "../../web/app.js"), "utf8").split("\n");

test("the page waits for the service after everything it has is declared", () => {
  const wait = lines.findIndex((line) => /\bawait service;/.test(line)), last = lines.findLastIndex((line) => /^(let|const|class) /.test(line));
  assert.ok(wait > 0 && last > 0);
  assert.ok(wait > last, `line ${last + 1} is declared after the page waits in line ${wait + 1}`);
  assert.deepEqual(lines.slice(0, wait - 1).filter((line) => /^(await|(let|const) [^(]*= *await)\b/.test(line)), []);
});
