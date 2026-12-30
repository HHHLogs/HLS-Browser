const test = require("node:test");
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
  mkdir,
  stat,
  utimes,
} = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { Sealed } = require("../dist/sealed");
const { ProfileKey } = require("../dist/profile-key");
const { Profile } = require("../dist/settings");

test("sealed text opens only with its key and its label", () => {
  const key = randomBytes(32),
    seal = new Sealed(key);
  const text = "https://мой-банк.example/счёт";
  const closed = seal.seal(text, "history");
  assert.doesNotMatch(closed, /example|банк/);
  assert.notEqual(seal.seal(text, "history"), closed, "never the same twice");
  assert.equal(new Sealed(key).open(closed, "history"), text);
  const refused = (sealed, label = "history", by = seal) =>
    assert.throws(() => by.open(sealed, label), SyntaxError);
  refused(closed, "bookmarks");
  refused(closed, "history", new Sealed(randomBytes(32)));
  const spoiled = Buffer.from(closed.slice(3), "base64");
  spoiled[30] ^= 1;
  refused("s1." + spoiled.toString("base64"));
  refused("");
  refused("AAAA");
  assert.equal(seal.open(seal.seal("", "x"), "x"), "");
  assert.throws(() => new Sealed(randomBytes(16)));
});

test("a mark hides the name of the site and stays the same", () => {
  const key = randomBytes(32),
    seal = new Sealed(key);
  const mark = seal.mark("https://bank.example");
  assert.equal(new Sealed(key).mark("https://bank.example"), mark);
  assert.notEqual(seal.mark("https://bank.example:8443"), mark);
  assert.notEqual(
    new Sealed(randomBytes(32)).mark("https://bank.example"),
    mark,
  );
  assert.doesNotMatch(mark, /bank/);
});

// Stands for Windows: another user gets another box.
const box = (user = "a", available = true, stale = false) => ({
  isAsyncEncryptionAvailable: async () => available,
  encryptStringAsync: async (text) =>
    Buffer.from(user + ":" + [...text].reverse().join("")),
  decryptStringAsync: async (bytes) => {
    const text = bytes.toString();
    if (!text.startsWith(user + ":")) throw Error("Error while decrypting");
    return {
      result: [...text.slice(user.length + 1)].reverse().join(""),
      shouldReEncrypt: stale,
    };
  },
});
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "hls-key-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  return dir;
}

test("the key is made once and protected by Windows", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.key");
  const key = await new ProfileKey(file, box()).obtain();
  assert.equal(key.length, 32);
  const again = await new ProfileKey(file, box()).obtain();
  assert.deepEqual([...again], [...key]);
  const saved = await readFile(file);
  assert(!saved.includes(Buffer.from(key).toString("base64")));
  // Without the protection of Windows nothing is written.
  const none = join(dir, "none.key");
  assert.equal(await new ProfileKey(none, box("a", false)).obtain(), undefined);
  assert.deepEqual((await readdir(dir)).sort(), [
    "profile.key",
    "profile.key.bak",
  ]);
});

test("a damaged key is restored from its copy, a lost one is put aside", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.key");
  const key = await new ProfileKey(file, box()).obtain();
  const short = await box().encryptStringAsync("short");
  for (const damage of ["", "rubbish", short]) {
    await writeFile(file, damage);
    const next = await new ProfileKey(file, box()).obtain();
    assert.deepEqual([...next], [...key]);
  }
  await rm(file);
  assert.deepEqual([...(await new ProfileKey(file, box()).obtain())], [...key]);
  // Windows has a newer key of its own: both files are closed again.
  const times = async () =>
    Promise.all(
      [file, file + ".bak"].map(async (x) => (await stat(x)).mtimeMs),
    );
  // Two writes can share a filesystem timestamp on a fast test runner.
  const earlier = new Date(Date.now() - 60000);
  for (const fileName of [file, file + ".bak"])
    await utimes(fileName, earlier, earlier);
  const before = await times();
  const same = await new ProfileKey(file, box("a", true, true)).obtain();
  assert.deepEqual([...same], [...key]);
  (await times()).forEach((time, i) => assert(time > before[i]));
  // Another Windows user cannot open it and gets a new one. The old key stays
  // on the disk in case the first user returns.
  const other = await new ProfileKey(file, box("b")).obtain();
  assert.notDeepEqual([...other], [...key]);
  const names = await readdir(dir);
  assert(names.some((name) => /^profile\.key\.damaged-\d+$/.test(name)));
  assert.deepEqual(
    [...(await new ProfileKey(file, box("b")).obtain())],
    [...other],
  );
  // A file that cannot be read now is not a reason to forget the key.
  const busy = join(dir, "busy.key");
  await mkdir(busy);
  await assert.rejects(new ProfileKey(busy, box()).obtain());
});

const secretive = (p) => {
  p.history = [
    { url: "https://secret-history.example/", title: "Т-история", time: 5 },
  ];
  p.bookmarks = [{ url: "https://secret-mark.example/", title: "Закладка" }];
  p.windows = [{ urls: ["https://secret-tab.example/"], index: 0 }];
  p.grants = { "https://secret-grant.example": ["media"] };
  p.logins.never.push("https://secret-never.example");
  p.icons = { "https://secret-icon.example": "data:image/png;base64,QUJD" };
  p.settings.sleepExcept = "secret-setting.example";
  p.transfers = [
    {
      id: "1",
      name: "secret-file.pdf",
      path: "C:\\secret-file.pdf",
      received: 1,
      total: 1,
      status: "completed",
    },
  ];
};
const parts = [
  "logins",
  "history",
  "bookmarks",
  "windows",
  "grants",
  "icons",
  "transfers",
];
async function everything(dir) {
  let text = "";
  for (const name of await readdir(dir))
    text += (await readFile(join(dir, name))).toString("latin1");
  return text;
}

test("nothing about the user can be read from the profile on the disk", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.json"),
    key = randomBytes(32);
  const p = new Profile(file, key);
  secretive(p);
  await p.flush();
  assert.doesNotMatch(await everything(dir), /secret-/);
  const q = new Profile(file, key);
  await q.load();
  assert.equal(q.recovered, false);
  for (const part of parts) assert.deepEqual(q[part], p[part], part);
  assert.equal(q.settings.sleepExcept, "secret-setting.example");
  // Icons are added and removed one by one.
  delete q.icons["https://secret-icon.example"];
  q.icons["https://secret-two.example"] = "data:image/png;base64,QUJE";
  await q.flush();
  const again = new Profile(file, key);
  await again.load();
  assert.deepEqual(Object.keys(again.icons), ["https://secret-two.example"]);
});

test("a profile of an older version is encrypted without losses", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.json"),
    key = randomBytes(32);
  const old = new Profile(file);
  secretive(old);
  await old.flush();
  assert.match(await everything(dir), /secret-mark/);
  const p = new Profile(file, key);
  await p.load();
  assert.equal(p.recovered, false);
  for (const part of parts) assert.deepEqual(p[part], old[part], part);
  assert.doesNotMatch(await everything(dir), /secret-/);
});

test("a foreign key loses nothing: the closed files are kept", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.json"),
    key = randomBytes(32);
  const p = new Profile(file, key);
  secretive(p);
  await p.flush();
  const closed = await readFile(file, "utf8");
  for (const wrong of [randomBytes(32), undefined]) {
    await writeFile(file, closed);
    const q = new Profile(file, wrong);
    await q.load();
    assert.equal(q.recovered, true);
    assert.equal(q.bookmarks.length, 0);
    await q.flush();
  }
  const kept = (await readdir(dir)).filter((name) =>
    /^profile\.json\.damaged-/.test(name),
  );
  assert(kept.length > 0);
  assert.equal(await readFile(join(dir, kept[0]), "utf8"), closed);
});

test("a damaged file is replaced by the encrypted copy", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.json"),
    key = randomBytes(32);
  const p = new Profile(file, key);
  secretive(p);
  await p.flush();
  await writeFile(file, '{"storage":2,"sealed":"AAAA"}');
  const q = new Profile(file, key);
  await q.load();
  assert.equal(q.recovered, true);
  assert.deepEqual(q.bookmarks, p.bookmarks);
  // Records swapped by a stranger are noticed as damage.
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(file + ".sqlite");
  db.exec(
    "UPDATE records SET value=(SELECT value FROM records WHERE kind='transfers') WHERE kind='history'",
  );
  db.close();
  const swapped = new Profile(file, key);
  await swapped.load();
  assert.equal(swapped.recovered, true);
  assert.deepEqual(swapped.bookmarks, p.bookmarks);
});

test("an idle profile retires only after commit and reopens with its encrypted deltas intact", async (t) => {
  const dir = await folder(t),
    file = join(dir, "profile.json"),
    key = randomBytes(32);
  const p = new Profile(file, key);
  secretive(p);
  assert.equal(p.settings.persistence, true);
  p.settings.persistence = false;
  await p.flush();
  const original = p.storage.worker;
  assert(original);
  p.setResting(true);
  assert(p.storage.retire);
  p.setResting(false);
  assert.equal(p.storage.retire, undefined);
  p.setResting(true);
  p.history[0].title = "secret-new-title";
  p.schedule("history");
  await p.flush(false);
  assert.equal(original, p.storage.worker);
  assert(!p.storage.active);
  const deadline = Date.now() + 12000;
  while (p.storage.worker && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(p.storage.worker, undefined);
  assert.equal(p.storage.retire, undefined);
  p.transfers[0].received = 2;
  p.transfers[0].total = 2;
  p.schedule("downloads");
  await p.flush(false);
  assert(p.storage.worker && p.storage.worker !== original);
  p.setResting(false);
  assert(!p.storage.retire);
  const reopened = new Profile(file, key);
  await reopened.load();
  assert.equal(reopened.settings.persistence, false);
  for (const part of parts) assert.deepEqual(reopened[part], p[part], part);
  assert.doesNotMatch(await everything(dir), /secret-/);
});
