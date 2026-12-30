const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { Vault, readBackup, generatedPassword } = require("../dist/vault");
const { generatorDefaults } = require("../dist/autofill-data");
const { bindAutofill } = require("../dist/autofill");
const { EventEmitter } = require("node:events");

test("Generator uses exactly the requested alphabet and length", () => {
  for (const length of [12, 32, 128]) {
    const secret = generatedPassword({ ...generatorDefaults, length });
    assert.equal(secret.length, length);
    for (const regex of [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/])
      assert.match(secret, regex);
  }
  const digits = { length: 16, digits: true };
  assert.match(generatedPassword(digits), /^\d{16}$/);
  for (const length of [11, 129, Infinity, 15.5])
    assert.throws(() => generatedPassword({ ...digits, length }));
  assert.throws(() => generatedPassword({ length: 32 }));
});
test("Encrypted profiles, confirmation, duplicate handling, reopened vault and backup", async (t) => {
  const dir = await fs.mkdtemp(
    path.join(require("node:os").tmpdir(), "autofill-"),
  );
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "vault.bin"),
    master = "only-a-test-master",
    entry = {
      origin: "https://account.example",
      login: "first",
      secret: "fixture-only",
    };
  const v = new Vault(file, () => {});
  t.after(() => v.lock());
  await v.unlock(5, master, true);
  assert.equal(v.canFill(5), false);
  await v.configure(5, "preferences", {
    generator: { ...generatorDefaults, length: 41 },
    autofill: true,
    contacts: true,
  });
  await v.configure(5, "profile", {
    first: "Fixture",
    email: "person@example.test",
    phone: "+10000000000",
    secret: "excluded",
  });
  await v.configure(5, "profile", { first: "Second", postal: "00123" });
  await v.update(5, entry);
  await assert.rejects(v.update(5, entry));
  await assert.rejects(v.configure(6, "profile", { first: "private" }));
  assert(!v.canFill(6));
  assert.equal(await v.verify(5, "different-master"), false);
  assert.equal(await v.verify(5, master), true);
  const raw = await fs.readFile(file);
  for (const text of [
    "person@example.test",
    "Fixture",
    "+10000000000",
    "fixture-only",
    master,
  ])
    assert(!raw.includes(text));
  v.lock();
  const next = new Vault(file, () => {});
  t.after(() => next.lock());
  await next.unlock(8, master, false);
  assert(next.canFill(8));
  const { profiles, generator } = next.options(8);
  assert.equal(profiles.length, 2);
  assert.equal(generator.length, 41);
  assert.equal(profiles[0].secret, undefined);
  assert.equal(profiles[1].postal, "00123");
  assert.equal(next.accounts(8, entry.origin + ":444").length, 0);
  assert.equal(next.accounts(8, entry.origin).length, 1);
  const backup = await readBackup(file, master);
  await next.configure(8, "profile", { ...profiles[0], city: "Tokyo" });
  assert.equal(next.options(8).profiles[1].city, "Tokyo");
  await next.configure(8, "removeProfile", { id: profiles[0].id });
  await next.add(8, backup.data, false, backup.profiles);
  assert.equal(next.options(8).profiles.length, 2);
  next.lock();
  assert.throws(() => next.options(8));
});
test("Guest IPC rejects frames, foreign origins and stale menu selections", () => {
  const page = new EventEmitter(),
    ipc = new EventEmitter(),
    origin = "https://example.test",
    sent = [];
  const frame = { url: origin, send: (...args) => sent.push(args) };
  Object.assign(page, {
    ipc,
    mainFrame: frame,
    getURL: () => frame.url,
    isFocused: () => true,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
  });
  const vault = {
    open: () => true,
    canFill: () => true,
    options: () => ({ contacts: false }),
    accounts: () => [
      { id: "a", login: "one" },
      { id: "b", login: "two" },
    ],
    entry: () => ({ secret: "fixture-only" }),
  };
  let menu;
  const host = { id: 5, menu: (rows) => (menu = rows), ready: () => true };
  bindAutofill(page, { incognito: true }, vault, host);
  assert.equal(ipc.eventNames().length, 0);
  bindAutofill(page, {}, vault, host);
  const pick = (senderFrame, o) =>
    ipc.emit(
      "vault-pick",
      { senderFrame },
      { origin: o, x: 1, y: 2, token: 22, account: true },
    );
  pick({ ...frame }, origin);
  pick(frame, origin + ":123");
  pick(frame, "http://example.test");
  assert.equal(menu, undefined);
  pick(frame, origin);
  assert.equal(menu.length, 2);
  frame.url = "https://elsewhere.test";
  menu[0].click();
  assert.equal(sent.length, 0);
  page.emit("destroyed");
});
