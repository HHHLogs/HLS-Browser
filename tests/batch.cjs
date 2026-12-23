// What every double-click menu of the project must keep, or cmd.exe misreads it.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

module.exports = function checkBatch(file, helper) {
  const text = readFileSync(file, "utf8");
  assert.ok(!text.startsWith("\uFEFF"));
  assert.equal(text.match(/\n/g).length, text.match(/\r\n/g).length);
  const lines = text.split("\r\n");
  const labels = lines.filter((l) => /^:\w/.test(l)).map((l) => l.slice(1));
  assert.equal(new Set(labels).size, labels.length);
  for (const [, target] of text.matchAll(/(?:goto|call) :?(\w+)/g))
    assert.ok(labels.includes(target), target);
  assert.doesNotMatch(text, /::/);
  // No blocks at all: a bracket in a text cannot close one too early.
  for (const line of lines.filter((l) => !/^\s*(rem|powershell)\b/.test(l)))
    assert.doesNotMatch(line, /(^|[^^])[()]/, line);
  const keys = text.match(/\/c (\d+) \/n \/m " {2}Нажмите/)[1];
  for (const [i, key] of [...keys].entries()) {
    assert.match(text, new RegExp("^echo {5}" + key + " {3}[А-Я]", "m"));
    assert.ok(text.includes("if errorlevel " + (i + 1) + " goto do_"));
  }
  const script = readFileSync(helper, "utf8");
  for (const [, action] of text.matchAll(/-Action (\w+)/g))
    assert.ok(script.includes("'" + action + "'"), action);
};
