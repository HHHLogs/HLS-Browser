const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm, readFile, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { ToolDesk } = require("../dist/tool-desk");
const { Vault } = require("../dist/vault");
const { Shield } = require("../dist/shield");

const master = "fixture-phrase-only-51";
const item = {
  origin: "https://shop.example",
  login: "reader",
  secret: "fixture-Pw-only-22",
};
async function setup(t, { incognito = false, url, engine } = {}) {
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "tools-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "vault.bin");
  const sent = [],
    copied = [],
    steps = [];
  const page = {
    url: url ?? "https://shop.example/login",
    filled: [],
    accepts: true,
    getURL: () => page.url,
    isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: async (world, [{ code }]) => {
      if (world === 1018) return page.detected ?? ["en", ""];
      page.filled.push(code);
      return page.accepts;
    },
  };
  const translation = {
    translated: false,
    begin: async (...pair) => {
      if (translation.broken) throw Error("model");
      steps.push(["begin", ...pair]);
    },
    restore: async () => steps.push(["restore"]),
  };
  const host = {
    win: {
      id: 7,
      gone: false,
      isDestroyed: () => host.win.gone,
      webContents: { focus: () => steps.push(["focus"]) },
    },
    tabs: {
      active: { id: 1, error: "", translation },
      current: page,
      covered: false,
      layout: () => {},
    },
    ctx: { incognito, shield: new Shield() },
    occupied: false,
    makeRoom: () => steps.push(["room"]),
    capture: async () => {
      await host.pause?.();
      return undefined;
    },
    rememberLanguage: (to) => steps.push(["language", to]),
    rememberLogin: (origin, login) => steps.push(["login", origin, login]),
    pickFile: async () => host.file,
    placeCopy: async () => host.file,
    send: (topic, data) => sent.push([topic, data]),
  };
  const vault = new Vault(file, () => {});
  const desk = new ToolDesk(
    host,
    vault,
    file,
    { copy: async (text) => copied.push(text) },
    engine ?? { translate: async ([text]) => [text.toUpperCase()] },
  );
  const last = (topic) => sent.findLast(([name]) => name === topic)?.[1];
  const topics = () => sent.map(([name]) => name);
  t.after(() => vault.lock());
  return {
    desk,
    host,
    page,
    vault,
    file,
    sent,
    copied,
    steps,
    last,
    topics,
    translation,
  };
}

test("only known tools open, and never over a question or a closed window", async (t) => {
  const { desk, host, sent, last } = await setup(t);
  for (const [name, selection] of [["settings"], [5], [null], ["vault", {}]])
    await desk.open(name, selection);
  host.occupied = true;
  await desk.open("shield");
  assert.deepEqual(sent, []);
  host.occupied = false;
  await desk.open("shield");
  assert.equal(desk.name, "shield");
  assert.equal(host.tabs.covered, true);
  assert.deepEqual(last("toolOpen").site, {
    origin: "https://shop.example",
    https: true,
    suspicious: false,
  });
  desk.close();
  assert.equal(host.tabs.covered, false);
  assert.equal(last("toolDismiss"), undefined);
  assert.equal(desk.name, undefined);
  // A question may appear while the picture of the page is being taken.
  host.pause = () => (host.occupied = true);
  await desk.open("shield");
  assert.equal(desk.name, undefined);
  assert.equal(host.tabs.covered, false);
  host.occupied = false;
  host.pause = () => (host.win.gone = true);
  sent.length = 0;
  await desk.open("shield");
  assert.deepEqual(sent, []);
});
test("a tool closes when the page under it changes", async (t) => {
  const { desk, host, page } = await setup(t);
  await desk.open("shield");
  desk.sync();
  assert.equal(desk.name, "shield");
  page.url = "https://other.example/";
  desk.sync();
  assert.equal(desk.name, undefined);
  await desk.open("shield");
  host.tabs.active = { id: 2, error: "" };
  desk.sync();
  assert.equal(desk.name, undefined);
  desk.close();
});
test("passwords never reach the window: only the list, the page or the clipboard", async (t) => {
  const { desk, sent, last, page, copied, vault, file } = await setup(t);
  // Commands are ignored until the vault is on screen.
  await desk.vaultCommand("create", master);
  assert.deepEqual(sent, []);
  await desk.open("vault");
  assert.equal(last("toolOpen").created, false);
  await desk.vaultCommand("create", "short");
  assert.match(last("vaultMessage"), /Проверьте данные/);
  await desk.vaultCommand("create", master);
  assert.deepEqual(last("vaultList"), []);
  await desk.vaultCommand("save", item);
  const [entry] = last("vaultList");
  assert.equal(entry.login, "reader");
  await desk.vaultCommand("save", "text");
  await desk.vaultCommand("unknown", entry.id);
  await desk.vaultCommand("generate");
  assert(last("generated").length > 20);
  await desk.vaultCommand("copy", entry.id);
  assert.deepEqual(copied, [item.secret]);
  assert(!JSON.stringify(sent).includes(item.secret));
  assert(!(await readFile(file)).includes(item.secret));
  await desk.vaultCommand("fill", entry.id);
  assert(page.filled[0].includes(item.secret));
  // After filling the vault is closed and locked.
  assert.equal(desk.name, undefined);
  assert.equal(vault.open(7), false);
});
test("filling stops when the page or its form is not the expected one", async (t) => {
  const { desk, last, page } = await setup(t);
  await desk.open("vault");
  await desk.vaultCommand("create", master);
  await desk.vaultCommand("save", item);
  const [{ id }] = last("vaultList");
  page.url = "https://shop.example/changed";
  await desk.vaultCommand("fill", id);
  assert.deepEqual(page.filled, []);
  assert.match(last("vaultMessage"), /Нет подходящей формы/);
  page.url = "https://shop.example/login";
  page.accepts = false;
  await desk.vaultCommand("fill", id);
  assert.equal(desk.name, "vault");
  await desk.vaultCommand("fill", "missing");
  await desk.vaultCommand("lock");
  await desk.vaultCommand("copy", id);
  assert.match(last("vaultMessage"), /Проверьте данные/);
  await desk.vaultCommand("unlock", master + "x");
  assert.match(last("vaultMessage"), /Неверный мастер-пароль/);
  await desk.vaultCommand("delete", { id });
  await desk.vaultCommand("unlock", master);
  assert.equal(last("vaultList").length, 1);
  await desk.vaultCommand("delete", { id });
  assert.deepEqual(last("vaultList"), []);
});
test("closing the vault while the key is being computed leaves it locked", async (t) => {
  const { desk, topics, vault } = await setup(t);
  await desk.open("vault");
  const creating = desk.vaultCommand("create", master);
  desk.close();
  await creating;
  assert.equal(vault.open(7), false);
  assert(!topics().includes("vaultList"));
  assert(!topics().includes("vaultMessage"));
});
test("a private window sees only the current site and changes nothing", async (t) => {
  const usual = await setup(t);
  await usual.desk.open("vault");
  await usual.desk.vaultCommand("create", master);
  await usual.desk.vaultCommand("save", item);
  await usual.desk.vaultCommand("save", {
    ...item,
    origin: "https://bank.example",
  });
  usual.desk.close();
  const own = await setup(t, { incognito: true });
  const copied = [];
  const desk = new ToolDesk(own.host, usual.vault, usual.file, {
    copy: async (text) => copied.push(text),
  });
  await desk.open("vault");
  await desk.vaultCommand("create", master);
  assert.equal(own.last("vaultList"), undefined);
  await desk.vaultCommand("unlock", master);
  const list = own.last("vaultList");
  assert.deepEqual(
    list.map((e) => e.origin),
    ["https://shop.example"],
  );
  await desk.vaultCommand("generate");
  assert.equal(own.last("generated"), undefined);
  for (const [action, value] of [
    ["save", item],
    ["delete", { id: list[0].id }],
    ["copy", list[0].id],
    ["import"],
    ["backup"],
    ["pickCopy"],
    ["restore", master],
  ]) {
    own.sent.length = 0;
    await desk.vaultCommand(action, value);
    assert.match(
      own.last("vaultMessage"),
      action === "restore" ? /копии/ : /Проверьте данные/,
      action,
    );
  }
  assert.deepEqual(copied, []);
});
test("the password of a sign-in is kept as soon as the vault opens", async (t) => {
  const { desk, vault, sent, last, steps } = await setup(t);
  await desk.save(item);
  assert.deepEqual(last("toolOpen").saving, {
    origin: item.origin,
    login: item.login,
  });
  await desk.vaultCommand("create", master);
  assert.equal(last("vaultMessage"), "Пароль сохранён");
  const [{ id }] = last("vaultList");
  assert.equal(vault.entry(7, id).secret, item.secret);
  assert.deepEqual(steps.at(-1), ["login", item.origin, item.login]);
  // The site has got a new password: it replaces the old one.
  await desk.save({ ...item, secret: "another-Pw-23" });
  await desk.vaultCommand("unlock", "wrong-phrase-000");
  assert.match(last("vaultMessage"), /Неверный мастер-пароль/);
  await desk.vaultCommand("unlock", master);
  assert.equal(vault.entry(7, last("vaultList")[0].id).secret, "another-Pw-23");
  assert.equal(last("vaultList").length, 1);
  assert(!JSON.stringify(sent).includes("another-Pw-23"));
  // Once only.
  await vault.update(7, { ...last("vaultList")[0], secret: "third-Pw-0000" });
  await desk.vaultCommand("unlock", master);
  assert.equal(vault.entry(7, last("vaultList")[0].id).secret, "third-Pw-0000");
});
test("passwords come from a file of another browser, and the file can be deleted", async (t) => {
  const { desk, host, sent, last, file, steps } = await setup(t);
  const list = path.join(path.dirname(file), "passwords.csv");
  const message = () => last("vaultMessage");
  await desk.open("vault");
  await desk.vaultCommand("import");
  assert.match(message(), /Проверьте данные/, "locked");
  await desk.vaultCommand("create", master);
  sent.length = 0;
  await desk.vaultCommand("import");
  await desk.vaultCommand("forget");
  assert.deepEqual(sent, [], "nothing was chosen");
  host.file = list;
  for (const [content, answer] of [
    ["PK-archive", /архив/],
    [Buffer.from([1, 0, 2]), /не файл/],
    ["a,b\n1,2", /нет столбцов/],
    [Buffer.alloc(21 * 1024 * 1024, 65), /не файл/],
  ]) {
    await writeFile(list, content);
    await desk.vaultCommand("import");
    assert.match(message(), answer);
  }
  await writeFile(
    list,
    "url,username,password\nhttps://a.example,ann,secret-A\nandroid://x,b,c\n",
  );
  await desk.vaultCommand("import");
  assert.deepEqual(last("vaultImported"), {
    added: 1,
    same: 0,
    different: 0,
    skipped: 1,
    file: "passwords.csv",
  });
  assert.equal(last("vaultList")[0].login, "ann");
  assert.deepEqual(steps.at(-1), ["login", "https://a.example", "ann"]);
  assert(!JSON.stringify(sent).includes("secret-A"));
  await desk.vaultCommand("forget");
  assert.equal(message(), "Файл с паролями удалён");
  await assert.rejects(readFile(list), { code: "ENOENT" });
});
test("a copy of the vault opens with the password it was made with", async (t) => {
  const old = await setup(t),
    fresh = await setup(t),
    copy = path.join(path.dirname(old.file), "copy.hlsvault");
  await old.desk.open("vault");
  await old.desk.vaultCommand("backup");
  assert.match(old.last("vaultMessage"), /Проверьте данные/);
  await old.desk.vaultCommand("create", master);
  await old.desk.vaultCommand("save", item);
  old.sent.length = 0;
  await old.desk.vaultCommand("backup");
  assert.deepEqual(old.sent, [], "no place was chosen");
  old.host.file = copy;
  await old.desk.vaultCommand("backup");
  assert.match(old.last("vaultMessage"), /Копия сохранена/);

  const { desk, host, last } = fresh;
  await desk.open("vault");
  await desk.vaultCommand("pickCopy");
  assert.match(last("vaultMessage"), /Проверьте данные/);
  await desk.vaultCommand("create", master + "-new");
  await desk.vaultCommand("pickCopy");
  assert.equal(last("vaultCopy"), undefined);
  await desk.vaultCommand("restore", master);
  assert.match(last("vaultMessage"), /мастер-пароль копии/);
  host.file = copy;
  await desk.vaultCommand("pickCopy");
  assert.equal(last("vaultCopy"), "copy.hlsvault");
  await desk.vaultCommand("restore", master + "-new");
  assert.match(last("vaultMessage"), /мастер-пароль копии/);
  await desk.vaultCommand("restore", master);
  assert.deepEqual(last("vaultImported"), {
    added: 1,
    same: 0,
    different: 0,
    skipped: 0,
  });
  assert.equal(last("vaultList")[0].login, item.login);
});
test("translation starts only from a page and only between two languages", async (t) => {
  const { desk, host, page, steps, last, translation } = await setup(t);
  await desk.translateCommand("run", { from: "en", to: "ru" });
  assert.deepEqual(steps, []);
  host.tabs.active.error = "ERR";
  await desk.open("translate");
  assert.equal(desk.name, undefined);
  host.tabs.active.error = "";
  await desk.open("translate");
  assert.equal(last("detected"), "en");
  steps.length = 0;
  for (const options of [null, { from: "en" }, { from: "de", to: "ru" }])
    await desk.translateCommand("run", options);
  await desk.translateCommand("other", { from: "en", to: "ru" });
  assert.deepEqual(steps, []);
  await desk.translateCommand("run", { from: "ru", to: "ru" });
  assert.equal(last("translationStatus"), "error");
  translation.broken = true;
  await desk.translateCommand("run", { from: "en", to: "ru" });
  assert.equal(desk.name, "translate");
  translation.broken = false;
  steps.length = 0;
  await desk.translateCommand("run", { from: "en", to: "ru" });
  assert.deepEqual(steps, [
    ["language", "ru"],
    ["begin", "en", "ru"],
  ]);
  assert.equal(desk.name, undefined);
  await desk.open("translate");
  await desk.translateCommand("restore");
  assert.deepEqual(steps.at(-1), ["restore"]);
  assert.equal(desk.name, undefined);
  page.executeJavaScriptInIsolatedWorld = async () => {
    throw Error("gone");
  };
  await desk.open("translate");
  assert.equal(last("detected"), "");
});
test("selected text is translated in the tool, not in the page", async (t) => {
  const { desk, steps, last } = await setup(t);
  await desk.open("translate", "good morning ".repeat(2000));
  assert.equal(last("toolOpen").selected, true);
  assert.equal(last("detected"), "en");
  await desk.translateCommand("run", { from: "en", to: "ru" });
  assert.equal(last("translationText").length, 12000);
  assert(!steps.some(([name]) => name === "begin"));
});
