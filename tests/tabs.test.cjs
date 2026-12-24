const test = require("node:test");
const assert = require("node:assert/strict");
require.cache[require.resolve("electron")] ??= { exports: {} };
const { Profile } = require("../dist/settings");
const { Tabs } = require("../dist/tabs");

// Sign-in pages close the window a site has opened for them. Chromium then
// destroys the page, and the view has no contents any more.
function setup() {
  const removed = [];
  let gone = false;
  const win = {
    isDestroyed: () => gone,
    contentView: { removeChildView: (view) => removed.push(view) },
  };
  let changes = 0;
  const tabs = new Tabs(
    win,
    { profile: new Profile() },
    () => assert.fail("Unexpected renderer"),
    () => changes++,
  );
  tabs.restore({
    urls: ["https://shop.example/", "https://login.example/"],
    index: 0,
  });
  const page = tabs.items[1],
    dead = { webContents: undefined };
  page.view = dead;
  return {
    tabs,
    page,
    dead,
    removed,
    changes: () => changes,
    end: () => (gone = true),
  };
}
test("a page that closed itself leaves no tab behind", () => {
  const { tabs, page, dead, changes } = setup();
  const before = changes();
  tabs.vanished(page, dead);
  assert.deepEqual(
    tabs.items.map((t) => t.url),
    ["https://shop.example/"],
  );
  assert.equal(page.view, undefined);
  assert(changes() > before, "the window shows it");
  assert.deepEqual(
    tabs.recentlyClosed().map((t) => t.title),
    ["login.example"],
    "it can be opened again",
  );
});
test("a page replaced by the browser keeps its tab", () => {
  const { tabs, page } = setup();
  tabs.vanished(page, { webContents: undefined });
  assert.equal(tabs.items.length, 2);
});
test("tabs of a closed window stay in the saved session", () => {
  const { tabs, page, dead, end } = setup();
  end();
  tabs.vanished(page, dead);
  assert.equal(tabs.items.length, 2);
  assert.equal(tabs.save().urls.length, 2);
});
test("tabs of another browser are added once and wait asleep", () => {
  const { tabs } = setup();
  const tab = (url, title = "", rest = {}) => ({
    url,
    title,
    pinned: false,
    group: "",
    ...rest,
  });
  const list = [
    tab("https://shop.example/", "Already open"),
    tab("https://a.example/", "A", { group: " Работа ".padEnd(40, "x") }),
    tab("https://b.example/", "", { pinned: true }),
    tab("https://a.example/", "Again"),
    tab("file:///C:/secret.txt"),
  ];
  assert.equal(tabs.adopt(list), 2);
  assert.deepEqual(
    tabs.items.map((t) => [t.url, t.title, t.pinned, t.group.length]),
    [
      ["https://b.example/", "b.example", true, 0],
      ["https://shop.example/", "shop.example", false, 0],
      ["https://login.example/", "login.example", false, 0],
      ["https://a.example/", "A", false, 24],
    ],
  );
  assert(
    tabs.items.filter((t) => t.url.includes("a.example")).every((t) => !t.view),
  );
  assert.equal(tabs.active.url, "https://shop.example/");
  assert.equal(tabs.adopt(list), 0);
});
test("a dead tab can be closed and does not break the rest", () => {
  const { tabs, page } = setup();
  tabs.close(page);
  assert.equal(tabs.items.length, 1);
});

// Folders. An invisible space never loads pages, so no page is needed here.
function space(...tabs) {
  const x = new Tabs(
    { isDestroyed: () => false, contentView: {}, webContents: {} },
    { profile: new Profile(), trust: { seen: () => false } },
    () => assert.fail("Unexpected renderer"),
    () => {},
  );
  x.visible = false;
  x.finding = false;
  x.layout = () => {};
  x.restore({
    urls: tabs.map(([name]) => "https://" + name + ".example/"),
    index: 0,
    options: tabs.map(([, group = "", pinned = false]) => ({
      group,
      pinned,
      muted: false,
      page: "home",
    })),
  });
  const named = (name) =>
    x.items.find((t) => t.url === "https://" + name + ".example/");
  const shown = () =>
    x.shown.map((t) => (t.url ? new URL(t.url).host.split(".")[0] : "new"));
  return { x, named, shown };
}
test("the strip shows the tabs of one folder, new ones open in it", () => {
  const { x, named, shown } = space(
    ["a"],
    ["b", "Биржа"],
    ["c"],
    ["d", "Биржа"],
  );
  assert.deepEqual(x.folders.names, ["Биржа"]);
  assert.equal(x.folder, "");
  assert.deepEqual(shown(), ["a", "c"]);
  x.open("Биржа");
  assert.equal(x.active, named("b"));
  assert.deepEqual(shown(), ["b", "d"]);
  x.add();
  assert.deepEqual(shown(), ["b", "d", "new"]);
  x.add("https://e.example/", "home", false, "");
  x.open("");
  assert.deepEqual(shown(), ["a", "c", "e"]);
});
test("a folder opens where it was left, an empty one with a new tab", () => {
  const { x, named, shown } = space(["a"], ["b", "F"], ["c", "F"]);
  x.select(named("c"));
  x.open("");
  x.open("F");
  assert.equal(x.active, named("c"));
  x.open("нет такой");
  assert.equal(x.active, named("c"));
  x.folders.create("Пустая");
  x.open("Пустая");
  assert.deepEqual(shown(), ["new"]);
  assert.equal(x.active.group, "Пустая");
});
test("closing tabs never jumps into another folder while its own has some", () => {
  const { x, named, shown } = space(["a"], ["b", "F"], ["c"], ["d", "F"]);
  x.select(named("b"));
  x.close(named("b"));
  assert.equal(x.active, named("d"));
  x.close(named("d"));
  assert.equal(x.folder, "", "an empty folder gives way to the other tabs");
  assert.deepEqual(x.folders.names, ["F"], "and stays");
  x.reopen();
  assert.equal(x.active.url, "https://d.example/");
  assert.equal(x.folder, "F");
  const alone = space(["a"], ["b", "F"]);
  alone.x.close(alone.named("a"));
  assert.deepEqual(alone.shown(), ["new"]);
  assert.equal(alone.x.folder, "");
});
test("a tab opened by another one returns to it only inside the folder", () => {
  const { x, named } = space(["a"], ["b"], ["c"]);
  const child = x.add("https://child.example/");
  x.select(named("c"));
  x.select(child);
  x.close(child);
  assert.equal(x.active, named("a"));
  const other = x.add("https://other.example/", "home", true, "F");
  x.folders.add("F");
  x.add("https://mate.example/", "home", false, "F");
  x.close(other);
  assert.equal(x.active, named("mate"));
});
test("a tab leaves for a folder, and the user stays with the others", () => {
  const { x, named, shown } = space(["a"], ["b"], ["c"], ["p", "", true]);
  x.organize(named("a"), "group", "F");
  assert.equal(x.active, named("b"));
  assert.deepEqual(shown(), ["b", "c", "p"]);
  x.organize(named("c"), "group", "F");
  assert.equal(x.active, named("b"), "another tab does not move the user");
  x.organize(named("p"), "group", "F");
  x.organize(named("b"), "group", "F");
  assert.equal(x.active, named("b"), "the last tab takes the user along");
  assert.deepEqual(shown(), ["p", "a", "c", "b"], "pinned ones stay first");
  x.organize(named("b"), "group", "F");
  assert.deepEqual(shown(), ["p", "a", "c", "b"]);
  x.organize(named("b"), "group", "");
  assert.equal(x.active, named("c"));
  assert.equal(named("b").group, "");
});
test("a new folder begins with the given tab or with a new one", () => {
  const { x, named, shown } = space(["a"], ["b"]);
  assert.equal(x.addFolder("Новая папка", named("a")), "Новая папка");
  assert.deepEqual(shown(), ["a"]);
  assert.equal(x.active, named("a"));
  assert.equal(x.addFolder("Новая папка"), "Новая папка 2");
  assert.deepEqual(shown(), ["new"]);
  assert.equal(x.folder, "Новая папка 2");
});
test("a renamed folder keeps its tabs, also the closed ones", () => {
  const { x, named } = space(["a"], ["b", "F"], ["c", "F"]);
  x.close(named("c"));
  x.renameFolder("F", "Работа");
  assert.equal(named("b").group, "Работа");
  assert.deepEqual(x.folders.names, ["Работа"]);
  x.reopen();
  assert.deepEqual(x.folders.names, ["Работа"]);
  assert.equal(named("c").group, "Работа");
});
test("a folder is unpacked, emptied or removed", () => {
  const start = () => space(["a"], ["p", "F", true], ["b", "F"], ["c", "F"]);
  let { x, named, shown } = start();
  x.select(named("b"));
  x.dissolveFolder("F");
  assert.deepEqual(x.folders.names, []);
  assert.deepEqual(shown(), ["a", "p", "b", "c"]);
  assert.equal(x.active, named("b"));

  ({ x, named, shown } = start());
  x.select(named("b"));
  x.emptyFolder("F");
  assert.deepEqual(shown(), ["p"], "a pinned tab is not closed by the way");
  assert.deepEqual(x.folders.names, ["F"]);

  ({ x, named, shown } = start());
  x.select(named("b"));
  x.removeFolder("F");
  assert.deepEqual(x.folders.names, []);
  assert.deepEqual(shown(), ["a"]);
  assert.equal(x.items.length, 1);
  x.reopen();
  assert.deepEqual(x.folders.names, ["F"], "a reopened tab brings it back");
  // The tabs outside of folders are not a folder.
  x.open("");
  x.emptyFolder("");
  x.removeFolder("");
  x.dissolveFolder("");
  assert.deepEqual(shown(), ["a"]);
});
test("commands for many tabs do not reach into other folders", () => {
  const { x, named } = space(["a"], ["b", "F"], ["c"], ["d"]);
  const hosts = (list) => list.map((t) => new URL(t.url).host[0]).join("");
  assert.equal(hosts(x.candidates(named("a"), "right")), "cd");
  assert.equal(hosts(x.candidates(named("c"), "others")), "ad");
  assert.equal(hosts(x.candidates(named("b"), "others")), "");
});
test("folders are saved with the window, empty ones too", () => {
  const { x } = space(["a"], ["b", "F"]);
  const before = x.save();
  assert.equal(x.matches(before), true);
  x.folders.create("Пустая");
  assert.equal(x.matches(before), false);
  const saved = x.save();
  assert.deepEqual(saved.folders, ["F", "Пустая"]);
  const again = space(["z"]).x;
  again.items = [];
  again.restore(saved);
  assert.deepEqual(again.folders.names, ["F", "Пустая"]);
  assert.equal(again.matches(saved), true);
  const plain = space(["a"]).x.save();
  assert.equal("folders" in plain, false);
  assert.deepEqual(x.state().folders, ["F", "Пустая"]);
});
test("tabs of another browser come in their folders", () => {
  const { x, named, shown } = space(["a", "Своя"]);
  x.adopt([
    { url: "https://b.example/", title: "B", pinned: false, group: " Работа " },
    { url: "https://c.example/", title: "C", pinned: true, group: "" },
  ]);
  assert.equal(named("b").group, "Работа");
  assert.equal(named("c").group, "", "not the folder that is open now");
  assert.deepEqual(x.folders.names, ["Своя", "Работа"]);
  assert.deepEqual(shown(), ["a"]);
});
test("the keyboard walks through the tabs of the open folder only", () => {
  const { x, named } = space(["a"], ["b", "F"], ["c"], ["d", "F"], ["e"]);
  assert.equal(x.beside(1), named("c"));
  assert.equal(x.beside(-1), undefined);
  assert.equal(x.beside(-1, true), named("e"));
  x.selectNumber(9);
  assert.equal(x.active, named("e"));
  assert.equal(x.beside(1, true), named("a"));
  x.selectNumber(2);
  assert.equal(x.active, named("c"));
  x.selectNumber(7);
  assert.equal(x.active, named("c"));
  x.move(named("c").id, named("b").id);
  x.move(named("c").id, named("a").id);
  assert.deepEqual(
    x.shown.map((t) => t.id),
    [named("c"), named("a"), named("e")].map((t) => t.id),
  );
});
test("folders of the window change their order", () => {
  const { x } = space(["a", "A"], ["b", "B"]);
  x.moveFolder("B", "A");
  assert.deepEqual(x.save().folders, ["B", "A"]);
});
