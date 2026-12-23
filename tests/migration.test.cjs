const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm, writeFile, mkdir } = require("node:fs/promises");
const path = require("node:path");
const { Migration } = require("../dist/migration");
const { localDisk } = require("../dist/other-browsers");
const { adoptBookmarks } = require("../dist/bookmarks");

const yandex = {
  id: "yandex/Default",
  browser: "Яндекс Браузер",
  profile: "Я",
};
function setup(answers = {}) {
  const reports = [],
    opened = [],
    saved = [];
  const answer = (name) => async (id) => {
    const value = answers[name];
    if (value instanceof Error) throw value;
    return typeof value === "function" ? value(id) : value;
  };
  const migration = new Migration(
    {
      find: answer("find"),
      tabs: answer("tabs"),
      bookmarks: answer("bookmarks"),
    },
    {
      openTabs: (tabs) => opened.push(...tabs) && answers.fresh,
      addBookmarks: (links) => saved.push(...links) && answers.fresh,
      report: (state) => reports.push(state),
    },
  );
  return { migration, reports, opened, saved };
}

test("browsers are looked for on request", async () => {
  const some = setup({ find: [yandex] });
  assert.deepEqual(some.reports, []);
  await some.migration.find();
  assert.deepEqual(some.reports, [{ found: [yandex] }]);
  const none = setup({ find: [] });
  await none.migration.find();
  assert.deepEqual(none.reports, [
    { found: [], message: "Яндекс Браузер, Chrome и Edge не найдены" },
  ]);
});

test("tabs and bookmarks go to the window, and the user sees how many", async () => {
  const tabs = [{ url: "https://a.example/" }, { url: "https://b.example/" }];
  const { migration, reports, opened, saved } = setup({
    tabs: (id) => (assert.equal(id, yandex.id), tabs),
    bookmarks: [{ url: "https://c.example/", title: "C" }],
    fresh: 1,
  });
  await migration.take("tabs", yandex.id);
  assert.deepEqual(opened, tabs);
  assert.deepEqual(reports, [{ message: "Перенесено вкладок:", count: 1 }]);
  await migration.take("bookmarks", yandex.id);
  assert.equal(saved.length, 1);
  assert.deepEqual(reports[1], { message: "Перенесено закладок:", count: 1 });
});

test("nothing new, a running browser and a failure are explained", async () => {
  for (const [answers, message] of [
    [{ tabs: [{}], fresh: 0 }, "Всё это у вас уже есть"],
    [
      { tabs: Error("busy") },
      "Закройте тот браузер полностью и нажмите ещё раз",
    ],
    [{ tabs: Error("missing") }, "Переносить нечего"],
    [{ tabs: Error("format") }, "Не удалось прочитать данные того браузера"],
    [{ tabs: Error("EIO") }, "Не удалось прочитать данные того браузера"],
  ]) {
    const { migration, reports } = setup(answers);
    await migration.take("tabs", yandex.id);
    assert.deepEqual(reports, [{ message }]);
  }
  const odd = setup({ tabs: [{}], fresh: 1 });
  for (const what of ["passwords", "find", "constructor", null])
    await odd.migration.take(what, yandex.id);
  await odd.migration.take("tabs", 5);
  assert.deepEqual(odd.reports, []);
});

test("moved bookmarks keep folders and never repeat", () => {
  const profile = {
    bookmarks: [{ url: "https://own.example/", title: "Своя" }],
  };
  const links = [
    { url: "https://own.example/", title: "Чужая", folder: "Папка" },
    { url: "https://a.example/", title: "A\u202e", folder: "П".repeat(80) },
    { url: "https://a.example/", title: "Again" },
    { url: "https://b.example/", title: "" },
    { url: "javascript:alert(1)", title: "x" },
  ];
  assert.equal(adoptBookmarks(profile, links), 2);
  assert.deepEqual(profile.bookmarks, [
    { url: "https://own.example/", title: "Своя" },
    { url: "https://a.example/", title: "A", folder: "П".repeat(60) },
    { url: "https://b.example/", title: "b.example" },
  ]);
  assert.equal(adoptBookmarks(profile, links), 0);
});

test("files of another browser are read from the disk, but not huge ones", async (t) => {
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "move-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, "Default"));
  await writeFile(path.join(dir, "small"), "text");
  await writeFile(path.join(dir, "huge"), Buffer.alloc(65 * 1024 * 1024));
  assert.deepEqual((await localDisk.names(dir)).sort(), [
    "Default",
    "huge",
    "small",
  ]);
  assert.equal(
    (await localDisk.read(path.join(dir, "small"))).toString(),
    "text",
  );
  await assert.rejects(localDisk.read(path.join(dir, "huge")), /format/);
  await assert.rejects(localDisk.read(path.join(dir, "none")), {
    code: "ENOENT",
  });
});
