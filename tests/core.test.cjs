const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { address, web } = require("../dist/navigation");
const { Profile, change } = require("../dist/settings");
const { remember, toggle } = require("../dist/library");
const { Workspace } = require("../dist/workspace");

test("HTTP, HTTPS, IDN, localhost and search", () => {
  assert.equal(address("example.org", "Bing"), "https://example.org/");
  assert.equal(
    address("localhost:8080/test", "Google"),
    "http://localhost:8080/test",
  );
  assert.equal(
    address("пример.рф", "Google"),
    "https://xn--e1afmkfd.xn--p1ai/",
  );
  assert.equal(
    address("  hls & тест  ", "DuckDuckGo"),
    "https://duckduckgo.com/?q=" + encodeURIComponent("hls & тест"),
  );
  assert.equal(
    address("http://example.org/path", "Google"),
    "http://example.org/path",
  );
});
test("reject privileged schemes and credentials", () => {
  for (const input of [
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hi",
    "https://bad@example.org",
    "chrome://settings",
    "about:blank",
  ]) {
    assert.equal(web(input), "");
    assert.equal(address(input, "Google"), "");
  }
});
test("history deduplication, retention and bookmarks", () => {
  const list = [];
  for (const url of ["a", "b", "c", "b"]) remember(list, { url }, 2);
  assert.deepEqual(
    list.map((x) => x.url),
    ["b", "c"],
  );
  toggle(list, { url: "c" });
  assert.equal(list.length, 1);
  toggle(list, { url: "c" });
  assert.equal(list.length, 2);
});
test("workspace preserves selection across reorder", () => {
  const w = new Workspace();
  w.items = [
    { id: 1, url: "a" },
    { id: 2, url: "b" },
    { id: 3, url: "c" },
  ];
  w.active = w.items[0];
  w.move(1, 3);
  w.move(12, 1);
  assert.deepEqual(w.snapshot(), { urls: ["b", "c", "a"], index: 2 });
});
test("profile round trip, validated settings and interrupted transfer", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "hls-unit-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "profile.json");
  const p = new Profile(file);
  change(p.settings, "zoom", 999);
  change(p.settings, "engine", "__proto__");
  assert.equal(p.settings.zoom, 100);
  assert.equal(p.settings.engine, "Google");
  change(p.settings, "engine", "Bing");
  p.transfers.push({ status: "progressing" });
  p.windows = [{ urls: ["https://example.org/", ""], index: 1 }];
  p.bookmarks.push({ url: "https://example.org/", title: "Example" });
  p.grants = { "https://example.org": ["notifications"] };
  const first = p.flush();
  change(p.settings, "compact", true);
  await Promise.all([first, p.flush()]);
  const q = new Profile(file);
  await q.load();
  for (const k of ["settings", "windows", "grants", "bookmarks"])
    assert.deepEqual(q[k], p[k]);
  assert.equal(q.transfers[0].status, "interrupted");
});
test("permission policy requires explicit grant, matching origin and HTTPS", () => {
  const { allowed } = require("../dist/permissions");
  const origin = "https://example.org";
  const grants = { [origin]: ["media", "unknown"] };
  assert.equal(allowed(grants, origin + "/video", "media", origin), true);
  assert.equal(allowed(grants, origin, "media", "https://other.org"), false);
  assert.equal(allowed(grants, origin, "media", origin + ":8080"), false);
  assert.equal(allowed(grants, origin, "unknown", origin), false);
  assert.equal(allowed({}, origin, "notifications", origin), false);
  assert.equal(
    allowed(
      { "http://example.org": ["media"] },
      "http://example.org",
      "media",
      "http://example.org",
    ),
    false,
  );
});

test("Welcome defaults, supported locales and profile migration", async () => {
  const { systemLanguage } = require("../dist/settings");
  assert.equal(systemLanguage("ru-RU"), "ru");
  assert.equal(systemLanguage("en-GB"), "en");
  assert.equal(systemLanguage("es-ES"), "en");
  const folder = await mkdtemp(path.join(tmpdir(), "hls-migration-"));
  try {
    const file = path.join(folder, "profile.json");
    const profile = new Profile(file);
    await profile.load();
    assert.equal(profile.welcomeStep, 0);
    for (const value of ["night", "pixel", "auto"])
      change(profile.settings, "theme", value);
    assert.equal(profile.settings.theme, "dark");
    change(profile.settings, "language", "fr");
    assert.equal(profile.settings.language, "ru");
    change(profile.settings, "engine", "Bing");
    await profile.flush();
    const { readFile, writeFile } = require("node:fs/promises");
    const old = JSON.parse(await readFile(file));
    delete old.welcomeStep;
    delete old.settings.theme;
    await writeFile(file, JSON.stringify(old));
    const migrated = new Profile(file);
    await migrated.load();
    assert.equal(migrated.welcomeStep, null);
    assert.equal(migrated.settings.engine, "Bing");
    assert.equal(migrated.settings.theme, "dark");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

const { NightModeController, scheduledNight } = require("../dist/night");
const at = (h, m = 0) => new Date(2026, 1, 22, h, m);
test("night schedule uses local time, inclusive start, exclusive end", () => {
  for (const [hour, minute, on] of [
    [20, 59, false],
    [21, 0, true],
    [23, 47, true],
    [0, 0, true],
    [6, 59, true],
    [7, 0, false],
  ]) {
    assert.equal(scheduledNight("21:00", "07:00", at(hour, minute)), on);
  }
  assert(!scheduledNight("09:30", "11:30", at(9, 29)));
  assert(scheduledNight("09:30", "11:30", at(9, 30)));
  assert(!scheduledNight("09:30", "11:30", at(11, 30)));
  assert(!scheduledNight("09:30", "09:30", at(12)));
});
test("automatic switching, manual override until boundary and restart", () => {
  const s = new Profile().settings;
  let updates = 0;
  let night = new NightModeController(s, () => updates++);
  try {
    assert.equal(s.nightModeActivation, "manual");
    night.check(at(23));
    assert.equal(s.nightModeEnabled, false);
    night.set("nightModeActivation", "scheduled", at(0));
    assert.equal(s.nightModeEnabled, true);
    night.set("nightModeEnabled", false, at(1));
    assert.equal(s.nightOverrideUntil, at(7).getTime());
    night.stop();
    night = new NightModeController(s, () => updates++);
    night.check(at(2));
    assert.equal(s.nightModeEnabled, false);
    night.check(at(7));
    assert.equal(s.nightOverrideUntil, 0);
    night.check(at(21));
    assert.equal(s.nightModeEnabled, true);
    night.check(at(22));
    assert.equal(updates, 3);
    night.set("nightStart", "07:00", at(22));
    night.set("nightStart", "25:61", at(22));
    assert.equal(s.nightStart, "21:00");
    night.set("nightModeActivation", "manual", at(22));
    night.check(at(12));
    assert.equal(s.nightModeEnabled, true);
    assert.equal(s.theme, "dark");
  } finally {
    night.stop();
  }
});
test("history title falls back to a clean host", () => {
  const { pageTitle } = require("../dist/library");
  const url = "https://www.example.org/folder?test=%20";
  for (const title of ["", url, encodeURIComponent(url)])
    assert.equal(pageTitle(url, title), "example.org");
  assert.equal(pageTitle(url, "Article name"), "Article name");
});
test("Home Studio validates persisted layout, links, sizes and tasks", () => {
  const { changeHome, defaultHome } = require("../dist/home");
  const layout = defaultHome();
  changeHome(layout, "layout", ["notes", "clock", "clock", "unsupported"]);
  changeHome(layout, "pins", ["file:///invalid", "https://example.com/"]);
  changeHome(layout, "opacity", 101);
  changeHome(layout, "tasks", [
    null,
    { label: "" },
    { label: "task", done: "yes" },
  ]);
  changeHome(layout, "wallpaper", "file:///invalid");
  assert.deepEqual(layout.layout, ["notes", "clock"]);
  assert.deepEqual(layout.pins, ["https://example.com/"]);
  assert.equal(layout.wallpaper, "auto");
  assert.equal(layout.opacity, 100);
  assert.deepEqual(layout.tasks, [{ label: "task", done: false }]);
  assert.deepEqual(defaultHome().layout, ["logo", "search", "links"]);
});

const { directAddress } = require("../dist/navigation");
const { suggestions } = require("../dist/suggestions");
const { trail } = require("../dist/trail");
const { changeZoom, zoomFor } = require("../dist/zoom");
const {
  saveBookmark,
  removeBookmark,
  folders,
  bookmarkStrip,
} = require("../dist/bookmarks");
const { safeFilename } = require("../dist/filenames");
const { publishDownload, summary } = require("../dist/transfer");
const { readFile, writeFile } = require("node:fs/promises");
const { clearSiteData } = require("../dist/site-data");

test("address field and completions use the same local URL classification", () => {
  const profile = new Profile();
  for (const [input, url] of [
    ["example.org:8080/a", "https://example.org:8080/a"],
    ["пример.рф:8080", "https://xn--e1afmkfd.xn--p1ai:8080/"],
    ["[::1]:4000", "http://[::1]:4000/"],
    ["localhost:3000/page", "http://localhost:3000/page"],
    ["https://example.org/test path", "https://example.org/test%20path"],
  ]) {
    assert.equal(directAddress(input), url);
    assert.deepEqual(suggestions(profile, false, input)[0], {
      source: "visit",
      title: input,
      url,
    });
  }
  for (const invalid of [
    "javascript:123",
    "file:///tmp/hello",
    "example.org:90000",
    "http://me:test@example.org",
    "me@example.org",
    "web+internal:settings",
    "https://",
    "x\ny",
  ]) {
    assert.equal(address(invalid, "Google"), "");
    assert.deepEqual(suggestions(profile, false, invalid), []);
  }
  assert.equal(directAddress("новости 2.0"), null);
  assert.equal(suggestions(profile, false, "новости 2.0")[0].source, "search");
});
test("local results deduplicate, respect saved history preferences and space-specific shortcuts", () => {
  const p = new Profile();
  const link = { url: "https://hls.example/", title: "Orion Atlas" };
  p.bookmarks = [link];
  p.shortcuts = [{ url: "https://std.example/", title: "Orion Standard" }];
  p.pixelShortcuts = [{ url: "https://pixel.example/", title: "Orion Pixel" }];
  p.history = [
    link,
    { url: "https://star.example/", title: "Atlas Orion" },
    { url: "file:///home/test", title: "Orion file" },
    { url: "https://user@unsafe.org/", title: "Orion credentials" },
  ];
  assert.deepEqual(
    suggestions(p, false, "Orion").map((s) => s.source),
    ["search", "bookmarks", "shortcuts", "history"],
  );
  assert.deepEqual(
    suggestions(p, true, "Orion").map((s) => s.title),
    ["Orion", "Orion Atlas", "Orion Pixel", "Atlas Orion"],
  );
  assert.equal(suggestions(p, false, "hls.example").length, 1);
  assert.equal(suggestions(p, false, "Orion atlas").length, 3);
  change(p.settings, "saveHistory", false);
  assert(!suggestions(p, true, "Orion").some((s) => s.source === "history"));
  change(p.settings, "suggest", false);
  assert.deepEqual(suggestions(p, true, "Orion"), []);
});
test("Unicode host search and bounded output", () => {
  const p = new Profile();
  p.bookmarks = [{ url: "https://xn--e1afmkfd.xn--p1ai/", title: "Demo" }];
  p.history = Array.from({ length: 45 }, (_, i) => ({
    url: "https://test.example/" + i,
    title: "Мой пример " + i,
  }));
  const rows = suggestions(p, false, "ПРИМЕР");
  assert.equal(rows[1].title, "Demo");
  assert.equal(rows.length, 6);
  assert.equal(suggestions(p, false, "a".repeat(513)).length, 0);
});
test("closed-tab trail keeps only nearby safe GET addresses, titles and selection", () => {
  const nav = {
    length: () => 97,
    getActiveIndex: () => 36,
    getEntryAtIndex: (i) => ({
      url: i === 34 ? "file:///tmp/a" : "https://example.org/" + i,
      title: "A".repeat(400),
      pageState: "not retained",
    }),
  };
  const snapshot = trail(nav);
  assert.equal(snapshot.index, 24);
  assert.equal(snapshot.entries.length, 50);
  assert.deepEqual(snapshot.entries[snapshot.index], {
    url: "https://example.org/36",
    title: "A".repeat(300),
  });
  assert.equal(trail({ ...nav, getActiveIndex: () => 34 }), undefined);
  assert.equal(trail({ ...nav, getActiveIndex: () => -1 }), undefined);
});
test("site zoom is per origin, bounded, and resets to the user's default", () => {
  const p = new Profile();
  change(p.settings, "zoom", 125);
  for (let i = 0; i < 50; i++)
    changeZoom(p, "https://www.example.org/start", "in");
  assert.equal(zoomFor(p, "https://www.example.org/other"), 300);
  assert.equal(zoomFor(p, "http://www.example.org"), 125);
  assert.equal(zoomFor(p, "https://www.example.org:8888"), 125);
  for (let i = 0; i < 50; i++) changeZoom(p, "https://www.example.org", "out");
  assert.equal(zoomFor(p, "https://www.example.org"), 50);
  changeZoom(p, "https://www.example.org", "reset");
  assert.equal(zoomFor(p, "https://www.example.org"), 125);
  assert.deepEqual(p.siteZoom, {});
  for (let i = 0; i < 306; i++)
    changeZoom(p, "https://t" + i + ".example.org/", "in");
  assert.equal(Object.keys(p.siteZoom).length, 300);
  assert.equal(zoomFor(p, "https://t0.example.org"), 125);
});
test("bookmark editing preserves pins, folders and prevents stale changes", () => {
  const p = new Profile();
  const original = "https://example.org/";
  for (const url of [
    "https://x@x.org/",
    "javascript:123",
    "file:///x",
    "search me",
    "about:blank",
  ])
    assert(saveBookmark(p, undefined, { url }));
  assert.equal(p.bookmarks.length, 0);
  assert.equal(
    saveBookmark(p, undefined, {
      url: "example.org",
      folder: " docs ",
      title: " A ",
    }),
    "",
  );
  assert.deepEqual(p.bookmarks, [
    { url: original, title: "A", folder: "docs" },
  ]);
  assert(saveBookmark(p, undefined, { url: original }));
  p.studio.pins.push(original);
  p.pixelStudio.pins.push(original);
  const old = p.bookmarks[0],
    newUrl = "https://example.org/a";
  assert.equal(saveBookmark(p, old, { url: newUrl, folder: "books" }), "");
  assert(saveBookmark(p, old, { url: original, folder: "overwritten" }));
  assert.deepEqual(p.studio.pins, [newUrl]);
  assert.deepEqual(p.pixelStudio.pins, [newUrl]);
  assert.equal(
    saveBookmark(p, undefined, { url: original, folder: "books" }),
    "",
  );
  assert.deepEqual(folders(p.bookmarks), ["books"]);
  assert.deepEqual(bookmarkStrip(p), [{ folder: "books" }]);
  removeBookmark(p, newUrl);
  assert.deepEqual(p.studio.pins, []);
  assert.deepEqual(p.pixelStudio.pins, []);
});
test("file names are single safe Windows components, including very long Unicode names", () => {
  const long = safeFilename("папка".repeat(130) + ".html");
  assert(long.endsWith(".html") && Buffer.byteLength(long) < 211);
  assert.equal(safeFilename(" ..  "), "download");
  assert.equal(safeFilename("CON.txt"), "_CON.txt");
  assert.equal(safeFilename("LPT2"), "_LPT2");
  assert(
    !/[<>:"/\\|?*\x00-\x1f\u202e]/.test(safeFilename("../..\\demo\u202e.txt")),
  );
});
test("concurrent downloads preserve the original and each other", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "hls-transfer-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dest = path.join(dir, "test.txt");
  await writeFile(dest, "original");
  const staged = ["a", "b"].map((s) => path.join(dir, s));
  await Promise.all(staged.map((file, i) => writeFile(file, "file" + i)));
  const files = await Promise.all(
    staged.map((file) => publishDownload(file, "test.txt")),
  );
  assert.deepEqual(files.map((f) => path.basename(f)).sort(), [
    "test (1).txt",
    "test (2).txt",
  ]);
  assert.equal(await readFile(dest, "utf8"), "original");
  assert.deepEqual(await Promise.all(files.map((f) => readFile(f, "utf8"))), [
    "file0",
    "file1",
  ]);
});
test("download summary excludes stopped files and handles unknown lengths", () => {
  const a = { status: "paused", received: 5, total: 20 },
    b = { status: "progressing", received: 10, total: 10 };
  assert.deepEqual(
    summary([a, b, { status: "cancelled" }, { status: "completed" }]),
    { count: 2, paused: false, progress: 0.5 },
  );
  assert.equal(summary([a]).paused, true);
  assert.equal(summary([a, { ...b, total: 0 }]).progress, null);
  assert.equal(summary([]).count, 0);
});
test("site clearing requires an exact web origin and always filters Chromium storage", async () => {
  const seen = [];
  const session = { clearData: async (opts) => seen.push(opts) };
  for (const value of [
    "",
    "file://",
    "null",
    "https://example.org/x",
    "https://example.org#other",
    "https://user@example.org",
  ])
    await assert.rejects(clearSiteData(session, value));
  assert.equal(seen.length, 0);
  await clearSiteData(session, "https://example.org");
  assert.deepEqual(seen[0].origins, ["https://example.org"]);
  assert.equal(seen[0].originMatchingMode, "origin-in-all-contexts");
  assert(!seen[0].dataTypes.includes("downloads"));
});
test("fullscreen requests are limited to trustworthy top-level origins", () => {
  const { fullscreenOrigin } = require("../dist/permissions");
  const url = "https://video.example.org/watch";
  assert.equal(fullscreenOrigin(url, url, true), "https://video.example.org");
  assert.equal(fullscreenOrigin(url, url, false), "");
  assert.equal(fullscreenOrigin(url, "https://other.example.org", true), "");
  for (const name of [
    "http://video.example.org",
    "file:///tmp/test",
    "http://localhost.example.org",
    "chrome-extension://fixture/",
    "https://user@example.org/",
  ])
    assert.equal(fullscreenOrigin(name, name, true), "");
  assert.equal(
    fullscreenOrigin(
      "http://127.0.0.1:3100",
      "http://127.0.0.1:3100/play",
      true,
    ),
    "http://127.0.0.1:3100",
  );
});
test("bookmark-all skips existing links, internal pages, failures and duplicates", () => {
  const { unbookmarkedTabs, saveFolder } = require("../dist/bookmarks");
  const p = new Profile();
  const kept = {
    url: "https://first.example/",
    title: "original",
    folder: "Existing",
  };
  p.bookmarks = [kept];
  const second = { url: "https://second.example/", title: "Second" };
  const tabs = [
    kept,
    second,
    second,
    { url: "", title: "New tab" },
    { url: "https://error.example/", error: "failed" },
  ];
  assert.deepEqual(unbookmarkedTabs(p.bookmarks, tabs), [second]);
  assert(saveFolder(p, tabs, "  "));
  assert.equal(saveFolder(p, tabs, "Test"), "");
  assert.equal(saveFolder(p, tabs, "Test"), "");
  assert.deepEqual(p.bookmarks, [kept, { ...second, folder: "Test" }]);
});
test("cached suggestions reflect edits, navigations and subsequent removals", () => {
  const p = new Profile();
  const item = { url: "https://example.org/", title: "New title" };
  p.history = [item];
  assert.equal(suggestions(p, false, "title").length, 2);
  item.title = "Science";
  assert.equal(suggestions(p, false, "title").length, 1);
  item.url = "https://other.example.org/";
  assert.equal(suggestions(p, false, "other")[1].title, "Science");
  p.history = [];
  assert.equal(suggestions(p, false, "other").length, 1);
});
test("shortcuts support Cyrillic layouts without intercepting AltGr or composing text", () => {
  const { shortcut } = require("../dist/shortcuts");
  const input = { control: true, code: "KeyD", key: "в" };
  assert.equal(shortcut(input, false), "bookmark");
  assert.equal(shortcut({ ...input, shift: true }, false), "bookmarkAll");
  assert.equal(shortcut({ ...input, isComposing: true }, false), "");
  assert.equal(shortcut({ ...input, alt: true }, false), "");
  assert.equal(shortcut({ control: true, key: "9", code: "Digit9" }, false), 9);
  assert.equal(shortcut({ key: "F3" }, false), "find");
  assert.equal(shortcut({ key: "F3", shift: true }, true), "findPrevious");
  assert.equal(shortcut({ control: true, key: "constructor" }, false), "");
});

test("legacy Pixel workspace is discarded without changing regular session data", async (t) => {
  const { readFile, writeFile } = require("node:fs/promises");
  const folder = await mkdtemp(path.join(tmpdir(), "migration-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = path.join(folder, "profile.json");
  const profile = new Profile(file);
  await profile.flush();
  const data = JSON.parse(await readFile(file, "utf8"));
  const standard = { urls: ["https://example.org/"], index: 0 };
  data.windows = [
    {
      ...standard,
      inPixel: true,
      pixel: { urls: ["https://private.invalid/"], index: 0 },
    },
  ];
  data.pixelStudio = { notes: "secret-private" };
  data.pixelShortcuts = [{ url: "https://private.invalid/" }];
  await writeFile(file, JSON.stringify(data));
  const loaded = new Profile(file);
  await loaded.load();
  assert.deepEqual(loaded.windows, [standard]);
  assert.equal(loaded.pixelStudio.notes, "");
  await loaded.flush();
  assert.doesNotMatch(
    await readFile(file, "utf8"),
    /private\.invalid|secret-private|pixelStudio|pixelShortcuts|inPixel/,
  );
});

test("theme values and widget coordinates must be valid before persistence", () => {
  const { defaultHome, changeHome } = require("../dist/home");
  const cfg = defaultHome();
  changeHome(cfg, "positions", {
    search: [0, 0.45],
    notes: [1, 1],
    tasks: [-1, 2],
    unknown: [0, 0],
    logo: [NaN, 0],
  });
  assert.deepEqual(cfg.positions, { search: [0, 0.45], notes: [1, 1] });
  changeHome(cfg, "heading", "time");
  changeHome(cfg, "heading", "unknown");
  assert.equal(cfg.heading, "time");
  const s = new Profile().settings;
  for (const [key, value] of Object.entries({
    accent: "#ff5588",
    font: "serif",
    tabStyle: "pill",
    searchStyle: "soft",
  })) {
    change(s, key, value);
    change(s, key, "url(https://invalid.example)");
    assert.equal(s[key], value);
  }
});

test("restore tab labels from saved titles or exact legacy links without loading background documents", () => {
  const { Tabs } = require("../dist/tabs");
  const profile = new Profile(),
    url = "https://www.example.org/one?q=book";
  profile.bookmarks = [{ url, title: "Избранное" }];
  profile.history = [
    { url, title: "Старое название" },
    { url: url + "s", title: "История" },
  ];
  profile.shortcuts = [{ url: "https://short.example/", title: "Ярлык" }];
  const tabs = new Tabs(
    {},
    { profile },
    () => assert.fail("Unexpected renderer"),
    () => {},
  );
  tabs.restore({
    urls: [url, url + "s", url + "ing", "https://short.example/"],
    index: 0,
  });
  assert.deepEqual(
    tabs.items.map((t) => t.title),
    ["Избранное", "История", "example.org", "Ярлык"],
  );
  const snapshot = tabs.save();
  assert(tabs.matches(snapshot));
  tabs.items[0].title = "Новый заголовок";
  assert(!tabs.matches(snapshot));
  const fresh = new Tabs(
    {},
    { profile },
    () => assert.fail("Unexpected renderer"),
    () => {},
  );
  fresh.restore(tabs.save());
  assert.equal(fresh.active.title, "Новый заголовок");
  assert(!fresh.items.some((t) => t.view));
});
