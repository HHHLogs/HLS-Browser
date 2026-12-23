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
