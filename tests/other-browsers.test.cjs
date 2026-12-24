const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { OtherBrowsers, readBookmarks } = require("../dist/other-browsers");
const j = require("./session-journal.cjs");

const root = path.join("C:", "Local");
const yandex = path.join(root, "Yandex", "YandexBrowser", "User Data");
const edge = path.join(root, "Microsoft", "Edge", "User Data");
function disk(files) {
  const asked = [];
  return {
    asked,
    names: async (folder) => {
      const names = Object.keys(files)
        .filter((file) => file.startsWith(folder + path.sep))
        .map((file) => file.slice(folder.length + 1).split(path.sep)[0]);
      if (!names.length) throw Object.assign(Error("no"), { code: "ENOENT" });
      return [...new Set(names)];
    },
    read: async (file) => {
      asked.push(file);
      const found = files[file];
      if (found instanceof Error) throw found;
      if (found === undefined)
        throw Object.assign(Error("no"), { code: "ENOENT" });
      return Buffer.from(found);
    },
  };
}
const locked = (code) => Object.assign(Error(code), { code });
const session = (url) =>
  Buffer.concat([j.head(), j.window(1, 10), j.page(10, 0, url, "x")]);
const bookmarks = JSON.stringify({
  roots: {
    bookmark_bar: {
      type: "folder",
      name: "Bar",
      children: [
        { type: "url", name: "Биржа", url: "https://moex.example/" },
        {
          type: "folder",
          name: "Работа",
          children: [
            { type: "url", name: "Почта", url: "https://mail.example/" },
            {
              type: "folder",
              name: "Отчёты",
              children: [{ type: "url", name: "", url: "https://r.example/" }],
            },
          ],
        },
      ],
    },
    other: {
      type: "folder",
      name: "Other",
      children: [
        { type: "url", name: "Код", url: "javascript:alert(1)" },
        { type: "url", name: "Диск", url: "file:///C:/" },
        { type: "url", name: "Старый", url: "http://old.example/" },
        { type: "url", url: 5 },
        null,
      ],
    },
    synced: null,
    trash: "none",
  },
});

test("bookmarks keep their folders, and only sites are taken", () => {
  assert.deepEqual(readBookmarks(bookmarks), [
    { url: "https://moex.example/", title: "Биржа" },
    { url: "https://mail.example/", title: "Почта", folder: "Работа" },
    { url: "https://r.example/", title: "", folder: "Работа / Отчёты" },
    { url: "http://old.example/", title: "Старый" },
  ]);
  for (const text of ["", "[]", "{}", "null", '{"roots":5}'])
    assert.throws(() => readBookmarks(text), /format/);
  // Folders inside folders without end.
  // Build the same 5,000 nested folders without depending on V8's
  // recursion limit in JSON.stringify when preparing the fixture.
  const leaf = JSON.stringify({
    type: "url",
    name: "x",
    url: "https://deep.example/",
  });
  const deep =
    '{"type":"folder","name":"f","children":['.repeat(5000) +
    leaf +
    "]}".repeat(5000);
  assert.deepEqual(readBookmarks('{"roots":{"other":' + deep + "}}"), []);
});

test("installed browsers and their profiles are found", async () => {
  const reader = new OtherBrowsers(
    root,
    disk({
      [path.join(yandex, "Local State")]: JSON.stringify({
        profile: { info_cache: { Default: { name: "Сергей" } } },
      }),
      [path.join(yandex, "Default", "Bookmarks")]: bookmarks,
      [path.join(yandex, "Profile 2", "History")]: "",
      [path.join(yandex, "ShaderCache", "x")]: "",
      [path.join(edge, "Default", "History")]: "",
      [path.join(edge, "Local State")]: "{broken",
    }),
  );
  assert.deepEqual(await reader.find(), [
    { id: "yandex/Default", browser: "Яндекс Браузер", profile: "Сергей" },
    { id: "yandex/Profile 2", browser: "Яндекс Браузер", profile: "Profile 2" },
    { id: "edge/Default", browser: "Microsoft Edge", profile: "Default" },
  ]);
  assert.deepEqual(await new OtherBrowsers(root, disk({})).find(), []);
});

test("the tabs are those of the last session that had any", async () => {
  const at = (name) => path.join(yandex, "Default", "Sessions", name);
  const files = {
    [at("Session_13441469636117280")]: session("https://old.example/"),
    [at("Session_13442415476939404")]: session("https://last.example/"),
    [at("Session_13442999999999999")]: j.head(),
    [at("Tabs_13443000000000000")]: session("https://closed.example/"),
  };
  const reader = new OtherBrowsers(root, disk(files));
  const [tab] = await reader.tabs("yandex/Default");
  assert.equal(tab.url, "https://last.example/");
  // A damaged journal is passed over.
  files[at("Session_13442999999999999")] = "rubbish";
  assert.equal(
    (await reader.tabs("yandex/Default"))[0].url,
    "https://last.example/",
  );
  // A running browser holds its journal. An older one would be a deception.
  for (const code of ["EBUSY", "EPERM", "EACCES"]) {
    files[at("Session_13442999999999999")] = locked(code);
    await assert.rejects(reader.tabs("yandex/Default"), /busy/);
  }
  files[at("Session_13442999999999999")] = locked("EIO");
  await assert.rejects(reader.tabs("yandex/Default"), /EIO/);
  await assert.rejects(reader.tabs("edge/Default"), /missing/);
  const empty = new OtherBrowsers(
    root,
    disk({ [at("Session_1")]: j.head(), [at("Tabs_1")]: j.head() }),
  );
  await assert.rejects(empty.tabs("yandex/Default"), /missing/);
});

test("bookmarks are read from the profile that was chosen", async () => {
  const file = path.join(yandex, "Default", "Bookmarks");
  const files = { [file]: bookmarks };
  const reader = new OtherBrowsers(root, disk(files));
  assert.equal((await reader.bookmarks("yandex/Default")).length, 4);
  await assert.rejects(reader.bookmarks("edge/Default"), /missing/);
  files[file] = locked("EBUSY");
  await assert.rejects(reader.bookmarks("yandex/Default"), /busy/);
});

test("a request cannot lead outside the known profiles", async () => {
  const files = disk({
    [path.join(yandex, "Default", "Bookmarks")]: bookmarks,
  });
  const reader = new OtherBrowsers(root, files);
  for (const id of [
    "yandex/../../Secret",
    "yandex/Default/../..",
    "opera/Default",
    "__proto__/Default",
    "yandex",
    "",
    5,
    null,
  ]) {
    await assert.rejects(reader.bookmarks(id), /missing/, String(id));
    await assert.rejects(reader.tabs(id), /missing/, String(id));
  }
  assert.deepEqual(files.asked, []);
});
