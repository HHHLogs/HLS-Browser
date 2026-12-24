const test = require("node:test");
const assert = require("node:assert/strict");
const { FolderDesk } = require("../dist/folder-desk");
const { Folders } = require("../dist/folders");

function setup({ answer, agree = true } = {}) {
  const steps = [],
    menus = [];
  const note =
    (name) =>
    (...rest) => {
      steps.push([name, ...rest.map((r) => r?.title ?? r)]);
      return "";
    };
  const tab = (id, title, group = "", pinned = false) => ({
    id,
    title,
    group,
    pinned,
  });
  const items = [
    tab(1, "a"),
    tab(2, "b", "Биржа"),
    tab(3, "c", "Биржа"),
    tab(4, "d", "Видео", true),
  ];
  const tabs = {
    items,
    active: items[1],
    get folder() {
      return this.active.group;
    },
    folders: new Folders(["Биржа", "Видео", "Пустая"]),
  };
  for (const name of [
    "select",
    "open",
    "addFolder",
    "renameFolder",
    "moveFolder",
    "dissolveFolder",
    "emptyFolder",
    "removeFolder",
  ])
    tabs[name] = note(name);
  const host = {
    tabs: () => tabs,
    tr: (text) => text,
    prompt: async (question) => {
      steps.push(["prompt", question.message, question.fields[0].value]);
      assert.equal(question.fields[0].text, true, "a name is not a password");
      return answer;
    },
    ask: async (message, confirm) => {
      steps.push(["ask", message, confirm]);
      return agree;
    },
    menu: (list) => menus.push(list),
    row: (item) => ({ label: item.title, click: () => {} }),
  };
  return { desk: new FolderDesk(host), steps, menus, tabs, items };
}
const labels = (menu) => menu.map((i) => i.label ?? "—");
const press = (menu, label) =>
  menu.find((i) => i.label?.startsWith(label)).click();
const settled = () => new Promise((done) => setImmediate(done));

test("the user names a new folder", async () => {
  const { desk, steps } = setup({ answer: ["Работа"] });
  assert.equal(await desk.run("groupNew"), true);
  assert.equal(await desk.run("groupNew", 3), true);
  assert.deepEqual(steps, [
    ["prompt", "Новая папка для вкладок", undefined],
    ["addFolder", "Работа", undefined],
    ["prompt", "Новая папка для вкладок", undefined],
    ["addFolder", "Работа", "c"],
  ]);
});
test("a folder without a name gets the usual one, a refusal makes none", async () => {
  const nameless = setup({ answer: ["  "] });
  await nameless.desk.run("groupNew");
  assert.deepEqual(nameless.steps[1], ["addFolder", "Новая папка", undefined]);
  const refused = setup();
  await refused.desk.run("groupNew");
  await refused.desk.run("groupRename", "Биржа");
  assert.deepEqual(
    refused.steps.map(([name]) => name),
    ["prompt", "prompt"],
  );
});
test("renaming begins with the present name", async () => {
  const { desk, steps } = setup({ answer: ["Акции"] });
  await desk.run("groupRename", "Биржа");
  assert.deepEqual(steps, [
    ["prompt", "Как назвать папку?", "Биржа"],
    ["renameFolder", "Биржа", "Акции"],
  ]);
});
test("folders are opened, moved and unpacked", async () => {
  const { desk, steps } = setup();
  await desk.run("groupOpen", "Видео");
  await desk.run("groupOpen", "");
  await desk.run("groupMove", "Видео", "Биржа");
  await desk.run("groupDissolve", "Видео");
  assert.deepEqual(steps, [
    ["open", "Видео"],
    ["open", ""],
    ["moveFolder", "Видео", "Биржа"],
    ["dissolveFolder", "Видео"],
  ]);
});
test("nothing happens to a folder that does not exist", async () => {
  const { desk, steps, menus } = setup({ answer: ["x"] });
  for (const action of [
    "groupOpen",
    "groupRename",
    "groupDissolve",
    "groupEmpty",
    "groupDelete",
    "groupMove",
    "groupActions",
  ])
    for (const name of ["нет", undefined, 5, {}])
      assert.equal(await desk.run(action, name, name), true);
  // The tabs outside of folders are not a folder to rename or delete.
  for (const action of ["groupRename", "groupDissolve", "groupDelete"])
    await desk.run(action, "");
  await desk.run("groupMove", "Биржа", "нет");
  await desk.run("groupChoose", 99);
  assert.deepEqual(steps, []);
  assert.deepEqual(menus, []);
  assert.equal(await desk.run("close", 1), false, "not a folder command");
});
test("closing several tabs at once is asked about", async () => {
  const yes = setup();
  await yes.desk.run("groupEmpty", "Биржа");
  await yes.desk.run("groupDelete", "Биржа");
  await yes.desk.run("groupEmpty", "Видео");
  await yes.desk.run("groupDelete", "Видео");
  await yes.desk.run("groupDelete", "Пустая");
  assert.deepEqual(yes.steps, [
    ["ask", "Закрыть вкладки папки «Биржа»: 2?", "Закрыть"],
    ["emptyFolder", "Биржа"],
    ["ask", "Удалить папку «Биржа» и закрыть её вкладки: 2?", "Удалить"],
    ["removeFolder", "Биржа"],
    // A pinned tab is not closed with the others, but goes with the folder.
    ["emptyFolder", "Видео"],
    ["ask", "Удалить папку «Видео» и закрыть её вкладки: 1?", "Удалить"],
    ["removeFolder", "Видео"],
    ["removeFolder", "Пустая"],
  ]);
  const no = setup({ agree: false });
  await no.desk.run("groupEmpty", "Биржа");
  await no.desk.run("groupDelete", "Биржа");
  assert.deepEqual(
    no.steps.map(([name]) => name),
    ["ask", "ask"],
  );
});
test("the menu of a folder leads to its commands", async () => {
  const { desk, steps, menus, tabs, items } = setup({ answer: ["Акции"] });
  await desk.run("groupActions", "Биржа");
  assert.deepEqual(labels(menus[0]), [
    "Переименовать папку…",
    "Закрыть вкладки папки",
    "Убрать папку, вкладки оставить",
    "Удалить папку с вкладками",
    "—",
    "Новая папка…",
  ]);
  press(menus[0], "Переименовать");
  press(menus[0], "Убрать папку");
  await settled();
  assert.deepEqual(steps, [
    ["prompt", "Как назвать папку?", "Биржа"],
    ["dissolveFolder", "Биржа"],
    ["renameFolder", "Биржа", "Акции"],
  ]);
  await desk.run("groupActions", "Пустая");
  const enabled = (label) =>
    menus[1].find((i) => i.label.startsWith(label)).enabled;
  assert.equal(enabled("Закрыть вкладки"), false);
  press(menus[1], "Удалить папку");
  await settled();
  press(menus[1], "Новая папка");
  await settled();
  assert.deepEqual(steps.slice(3), [
    ["removeFolder", "Пустая"],
    ["prompt", "Новая папка для вкладок", undefined],
    ["addFolder", "Акции", undefined],
  ]);
  // The space outside of folders can only get a new folder.
  await desk.run("groupActions", "");
  assert.deepEqual(labels(menus[2]), ["Новая папка…"]);
  press(menus[0], "Закрыть вкладки");
  await settled();
  assert.deepEqual(steps.at(-1), ["emptyFolder", "Биржа"]);
  assert.equal(tabs.active, items[1]);
});
test("a tab can go to any other folder or out of its own", async () => {
  const { desk, menus, steps, items, tabs } = setup({ answer: ["Работа"] });
  tabs.organize = (tab, action, name) =>
    steps.push(["organize", tab.title, action, name]);
  await desk.run("groupChoose", 2);
  assert.deepEqual(labels(menus[0]), [
    "Видео",
    "Пустая",
    "—",
    "Новая папка…",
    "Убрать из папки",
  ]);
  assert.deepEqual(labels(desk.choices(items[0])), [
    "Биржа",
    "Видео",
    "Пустая",
    "—",
    "Новая папка…",
  ]);
  tabs.folders = new Folders();
  assert.deepEqual(labels(desk.choices(items[0])), ["Новая папка…"]);
  press(menus[0], "Видео");
  press(menus[0], "Убрать");
  press(menus[0], "Новая папка");
  await settled();
  assert.deepEqual(steps, [
    ["organize", "b", "group", "Видео"],
    ["organize", "b", "group", ""],
    ["prompt", "Новая папка для вкладок", undefined],
    ["addFolder", "Работа", "b"],
  ]);
});
test("a tab that is gone by the time of the answer is not needed", async () => {
  const { desk, steps, items } = setup({ answer: ["Работа"] });
  const done = desk.run("groupNew", 3);
  items.splice(2, 1);
  await done;
  assert.deepEqual(steps.at(-1), ["addFolder", "Работа", undefined]);
});
test("the list of all tabs is divided by folders", async () => {
  const { desk, menus, steps, tabs } = setup();
  await desk.run("overview");
  assert.deepEqual(labels(menus[0]), [
    "Без папки",
    "a",
    "—",
    "Биржа",
    "b",
    "c",
    "—",
    "Видео",
    "d",
    "—",
    "Пустая",
  ]);
  assert.equal(menus[0][0].enabled, false, "a heading is not a command");
  assert.deepEqual(
    menus[0].filter((i) => i.checked).map((i) => i.label),
    ["b"],
  );
  menus[0][5].click();
  assert.deepEqual(steps, [["select", "c"]]);
  // Without folders it is the plain list of tabs.
  tabs.folders = new Folders();
  for (const item of tabs.items) item.group = "";
  await desk.run("overview");
  assert.deepEqual(labels(menus[1]), ["a", "b", "c", "d"]);
  // No tabs outside of folders: no heading for them.
  tabs.folders = new Folders(["Всё"]);
  for (const item of tabs.items) item.group = "Всё";
  await desk.run("overview");
  assert.deepEqual(labels(menus[2]), ["Всё", "a", "b", "c", "d"]);
});
test("the list of folders shows where the user is", async () => {
  const { desk, menus, steps } = setup();
  await desk.run("groupList");
  assert.deepEqual(labels(menus[0]), [
    "Без папки · 1",
    "Биржа · 2",
    "Видео · 1",
    "Пустая · 0",
    "—",
    "Новая папка…",
  ]);
  assert.deepEqual(
    menus[0].filter((i) => i.checked).map((i) => i.label),
    ["Биржа · 2"],
  );
  press(menus[0], "Без папки");
  press(menus[0], "Видео");
  assert.deepEqual(steps, [
    ["open", ""],
    ["open", "Видео"],
  ]);
});
