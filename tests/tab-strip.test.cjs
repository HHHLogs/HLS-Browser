const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const context = vm.createContext({});
vm.runInContext(
  readFileSync(join(__dirname, "../ui/tab-strip.js"), "utf8"),
  context,
);
const { shownTabs, folderChips, stripEdges, stripStep } = context;
// Objects of another realm are never deeply equal to ours.
const plain = (value) => JSON.parse(JSON.stringify(value));
const tab = (id, group = "", audible = false, muted = false) => ({
  id,
  group,
  audible,
  muted,
});
const tabs = [tab(1), tab(2, "Биржа"), tab(3), tab(4, "Биржа", true)];

test("the strip holds the tabs of the open folder", () => {
  const ids = (folder) => plain(shownTabs(tabs, folder).map((t) => t.id));
  assert.deepEqual(ids(""), [1, 3]);
  assert.deepEqual(ids("Биржа"), [2, 4]);
  assert.deepEqual(ids("Пустая"), []);
});
test("folders show how many tabs they hold and which of them is open", () => {
  assert.deepEqual(plain(folderChips(tabs, ["Биржа", "Пустая"], "Биржа")), [
    { name: "", count: 2, active: false, sound: false },
    { name: "Биржа", count: 2, active: true, sound: true },
    { name: "Пустая", count: 0, active: false, sound: false },
  ]);
  const silent = [tab(1, "A", true, true)];
  assert.equal(folderChips(silent, ["A"], "")[1].sound, false);
});
test("nobody sees folders until there is one", () => {
  assert.deepEqual(plain(folderChips(tabs, [], "")), []);
});
test("an arrow appears only on the side where tabs are hidden", () => {
  const edges = (left, width, total) => plain(stripEdges(left, width, total));
  assert.deepEqual(edges(0, 500, 500), { back: false, on: false });
  // The size of a strip is rounded, its place is not.
  assert.deepEqual(edges(0, 500, 501), { back: false, on: false });
  assert.deepEqual(edges(0, 500, 900), { back: false, on: true });
  assert.deepEqual(edges(200, 500, 900), { back: true, on: true });
  assert.deepEqual(edges(399.4, 500, 900), { back: true, on: false });
});
test("an arrow turns nearly a whole strip, so that one tab stays in sight", () => {
  assert.equal(stripStep(1000), 800);
  assert.equal(stripStep(100), 120);
});
