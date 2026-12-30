const test = require("node:test");
const assert = require("node:assert/strict");
const { Folders, folderName } = require("../dist/folders");

test("a name is one short line, and an emoji is never cut in half", () => {
  assert.equal(folderName("  Биржа \n и   дом "), "Биржа и дом");
  assert.equal(folderName("x".repeat(40)).length, 24);
  assert.equal(folderName("📈".repeat(30)), "📈".repeat(24));
  assert.equal(folderName("x".repeat(23) + " y"), "x".repeat(23));
  for (const value of ["", "   ", undefined, null, 5, {}, ["a"]])
    assert.equal(folderName(value), "");
});
test("saved folders are cleaned, repeated ones are dropped", () => {
  const list = new Folders(["Работа", " Работа ", "", 7, "Дом"]);
  assert.deepEqual(list.names, ["Работа", "Дом"]);
  for (const damaged of [undefined, null, "Работа", { 0: "a" }])
    assert.deepEqual(new Folders(damaged).names, []);
  const many = Array.from({ length: 500 }, (_, i) => "f" + i);
  assert.equal(new Folders(many).names.length, 200);
});
test("adding an existing folder changes nothing", () => {
  const list = new Folders(["Работа"]);
  assert.equal(list.add(" Работа"), "Работа");
  assert.equal(list.add("Дом"), "Дом");
  assert.equal(list.add(""), "");
  assert.equal(list.add(undefined), "");
  assert.deepEqual(list.names, ["Работа", "Дом"]);
  assert.equal(list.has("Дом"), true);
  assert.equal(list.has(""), false);
});
test("a new folder never joins an existing one", () => {
  const list = new Folders();
  assert.equal(list.create("Новая папка"), "Новая папка");
  assert.equal(list.create("Новая папка"), "Новая папка 2");
  assert.equal(list.create("Новая папка"), "Новая папка 3");
  const long = "x".repeat(24);
  list.create(long);
  assert.equal(list.create(long), "x".repeat(22) + " 2");
  assert.equal(list.create("  "), "", "a folder without a name is not made");
  assert.equal(list.names.length, 5);
});
test("a folder keeps its place and its tab when renamed", () => {
  const list = new Folders(["A", "B", "C"]);
  list.keep("B", 7);
  assert.equal(list.rename("B", " Биржа "), "Биржа");
  assert.deepEqual(list.names, ["A", "Биржа", "C"]);
  assert.equal(list.last("Биржа"), 7);
  assert.equal(list.last("B"), undefined);
  assert.equal(list.rename("A", "C"), "C 2", "two folders are not mixed");
  assert.equal(list.rename("C", "C"), "C");
  assert.equal(list.rename("C", "  "), "C", "an empty name changes nothing");
  assert.equal(list.rename("нет", "X"), "нет");
  assert.deepEqual(list.names, ["C 2", "Биржа", "C"]);
});
test("folders are moved and removed", () => {
  const list = new Folders(["A", "B", "C"]);
  list.move("A", "C");
  assert.deepEqual(list.names, ["B", "C", "A"]);
  list.move("A", "B");
  assert.deepEqual(list.names, ["A", "B", "C"]);
  list.move("нет", "A");
  list.move("A", "нет");
  list.keep("B", 3);
  list.remove("B");
  list.remove("B");
  assert.deepEqual(list.names, ["A", "C"]);
  assert.equal(list.add("B") && list.last("B"), undefined);
});
test("folders come back from the saved session cleaned", () => {
  const { windows } = require("../dist/profile-data");
  const [first, second] = windows([
    {
      urls: ["https://a.example/", ""],
      index: 0,
      options: [{ group: "  Моя   папка " }, { group: 5 }],
      folders: ["Моя папка", "Моя папка", 7, "Пустая"],
    },
    { urls: [""], index: 0, folders: "x" },
  ]);
  assert.deepEqual(first.folders, ["Моя папка", "Пустая"]);
  assert.deepEqual(
    first.options.map((o) => o.group),
    ["Моя папка", ""],
  );
  assert.equal("folders" in second, false);
});
