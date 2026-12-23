const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");
const context = vm.createContext({});
vm.runInContext(
  readFileSync(join(__dirname, "../ui/tab-search.js"), "utf8"),
  context,
);
const list = [
  { title: "Почта — входящие", url: "https://mail.example/inbox" },
  { title: "Биржа", url: "https://moex.example/shares" },
  { title: "Новости биржи", url: "https://news.example/moex" },
  { title: "Новая вкладка", url: "" },
];
const titles = (query) =>
  Array.from(context.findTabs(list, query), (tab) => tab.title);

test("tabs are found by words of the title and the address", () => {
  assert.equal(titles("").length, 4);
  assert.equal(titles("   ").length, 4);
  assert.deepEqual(titles("ПОЧТА"), ["Почта — входящие"]);
  assert.deepEqual(titles("новости moex"), ["Новости биржи"]);
  assert.deepEqual(titles("inbox"), ["Почта — входящие"]);
  assert.deepEqual(titles("почта биржа"), []);
});
test("a title that starts with the words goes first", () => {
  assert.deepEqual(titles("бирж"), ["Биржа", "Новости биржи"]);
  // A match in the title is better than one in the address.
  assert.deepEqual(titles("moex"), ["Биржа", "Новости биржи"]);
  assert.deepEqual(titles("нов"), ["Новости биржи", "Новая вкладка"]);
});
test("the scheme and www are not a reason to be found", () => {
  assert.deepEqual(titles("https"), []);
});
