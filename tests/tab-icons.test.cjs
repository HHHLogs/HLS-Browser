const test = require("node:test");
const assert = require("node:assert/strict");
const { ProfileIcons, TabIcons } = require("../dist/tab-icons");

function setup({ wanted = true } = {}) {
  const shown = [],
    kept = [],
    waiting = [];
  let rest;
  const icons = new TabIcons(
    {
      find: (page, list) =>
        new Promise((done, fail) => waiting.push({ page, list, done, fail })),
    },
    {
      wanted: () => wanted,
      known: (origin) => kept.some(([name]) => name === origin),
      keep: (origin, image) => kept.push([origin, image]),
    },
    (key, image) => shown.push([key, image]),
    () => new Promise((done) => (rest = done)),
  );
  return { icons, shown, kept, waiting, rested: () => rest?.() };
}
const settled = () => new Promise((done) => setImmediate(done));

test("each tab shows the icon of its own page", async () => {
  const { icons, shown, kept, waiting } = setup();
  icons.named(1, "https://docs.example/sheet", ["s"]);
  icons.named(2, "https://docs.example/text", ["t"]);
  waiting[1].done("TEXT");
  waiting[0].done("SHEET");
  await settled();
  assert.deepEqual(shown, [
    ["tab2", "TEXT"],
    ["tab1", "SHEET"],
  ]);
  assert.deepEqual(icons.all(), { tab1: "SHEET", tab2: "TEXT" });
  // The site keeps one icon, and it does not change back and forth.
  assert.deepEqual(kept, [["https://docs.example", "TEXT"]]);
});
test("an icon cleared together with the history is found once more", async () => {
  const { icons, kept, waiting } = setup();
  icons.named(1, "https://a.example/", ["a"]);
  waiting[0].done("A");
  await settled();
  kept.length = 0;
  icons.named(2, "https://a.example/", ["a"]);
  waiting[1].done("A");
  await settled();
  assert.deepEqual(kept, [["https://a.example", "A"]]);
});
test("a site that the browser does not remember leaves no icon behind", async () => {
  const { icons, shown, kept, waiting } = setup({ wanted: false });
  icons.named(1, "https://secret.example/", ["s"]);
  waiting[0].done("S");
  await settled();
  assert.deepEqual(shown, [["tab1", "S"]]);
  assert.deepEqual(kept, []);
  icons.closed(1);
  assert.deepEqual(icons.all(), {});
});
test("an icon does not stay with a tab that went to another site", async () => {
  const { icons, shown, waiting } = setup();
  icons.named(1, "https://a.example/", ["a"]);
  waiting[0].done("A");
  await settled();
  icons.moved(1, "https://a.example/next");
  assert.equal(shown.length, 1, "the same site");
  icons.moved(1, "https://b.example/");
  assert.deepEqual(shown[1], ["tab1", undefined]);
  icons.moved(1, "");
  icons.moved(7, "https://b.example/");
  assert.equal(shown.length, 2, "nothing to take away");
});
test("an answer that comes too late is not shown", async () => {
  const { icons, shown, kept, waiting } = setup();
  icons.named(1, "https://a.example/", ["a"]);
  icons.moved(1, "https://b.example/");
  waiting[0].done("A");
  icons.named(2, "https://a.example/", ["a"]);
  icons.closed(2);
  waiting[1].done("A");
  await settled();
  assert.deepEqual(shown, []);
  assert.deepEqual(kept, []);
});
test("a page that draws its icon again and again is not hurried after", async () => {
  const { icons, shown, waiting, rested } = setup();
  const page = "https://mail.example/";
  icons.named(1, page, ["1"]);
  icons.named(1, page, ["2"]);
  icons.named(1, page, ["3"]);
  assert.equal(waiting.length, 1);
  waiting[0].done("ONE");
  await settled();
  assert.equal(waiting.length, 1, "a pause between two searches");
  rested();
  await settled();
  assert.deepEqual(waiting[1].list, ["3"], "only the last one counts");
  waiting[1].done("THREE");
  await settled();
  rested();
  await settled();
  assert.deepEqual(shown, [
    ["tab1", "ONE"],
    ["tab1", "THREE"],
  ]);
  icons.named(1, page, ["3"]);
  assert.equal(waiting.length, 2, "it is already there");
});
test("a page without a usable icon and a failure change nothing", async () => {
  const { icons, shown, waiting, rested } = setup();
  icons.named(1, "https://a.example/", ["a"]);
  waiting[0].done(undefined);
  await settled();
  rested();
  await settled();
  icons.named(1, "https://a.example/", ["b"]);
  waiting[1].fail(new Error("no network"));
  await settled();
  assert.deepEqual(shown, []);
  assert.deepEqual(icons.all(), {});
  icons.named(1, "about:blank", ["b"]);
  assert.equal(waiting.length, 2);
});

function store(incognito = false) {
  const updates = [];
  const link = (url) => ({ url, title: "" });
  const profile = {
    icons: {},
    history: [link("https://read.example/a"), link("nonsense")],
    bookmarks: [link("https://marked.example/")],
    shortcuts: [link("https://quick.example/")],
    pixelShortcuts: [link("https://pixel.example/")],
  };
  const icons = new ProfileIcons({
    incognito,
    profile,
    update: (...change) => updates.push(change),
  });
  return { icons, profile, updates };
}
test("only sites the user keeps get their icon stored", () => {
  const { icons } = store();
  for (const name of ["read", "marked", "quick", "pixel"])
    assert.equal(icons.wanted("https://" + name + ".example"), true, name);
  assert.equal(icons.wanted("https://other.example"), false);
  assert.equal(store(true).icons.wanted("https://read.example"), false);
});
test("a new icon replaces the old one, the oldest of many goes", () => {
  const { icons, profile, updates } = store();
  icons.keep("https://a.example", "A");
  icons.keep("https://a.example", "A");
  assert.deepEqual(updates, [["icon", "https://a.example"]]);
  for (let i = 0; i < 127; i++) icons.keep("https://" + i + ".example", "I");
  icons.keep("https://a.example", "A2");
  assert.equal(Object.keys(profile.icons).length, 128);
  updates.length = 0;
  icons.keep("https://new.example", "N");
  assert.deepEqual(updates, [
    ["icon", "https://0.example"],
    ["icon", "https://new.example"],
  ]);
  assert.equal(Object.keys(profile.icons).length, 128);
  assert.equal(icons.known("https://0.example"), false);
  assert.equal(icons.known("https://a.example"), true);
  assert.equal(profile.icons["https://a.example"], "A2");
});
