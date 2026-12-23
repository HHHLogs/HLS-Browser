const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
} = require("node:fs/promises");
const path = require("node:path");
require.cache[require.resolve("electron")] ??= { exports: {} };
const { FileBox } = require("../dist/password-box");
const { ProfileCopy, asideName } = require("../dist/profile-copy");
const { Profile } = require("../dist/settings");

const password = "fixture-phrase-only-99";
async function folder(t) {
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "copy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return (name) => path.join(dir, name);
}

test("a box opens only with its password and only when it is whole", async () => {
  const box = new FileBox("HLST1", 200);
  const plain = Buffer.from("Привет");
  const closed = await box.seal(plain, password);
  assert(!closed.includes(plain));
  assert.equal((await box.open(closed, password)).toString(), "Привет");
  // The same text looks different every time.
  assert(!closed.equals(await box.seal(plain, password)));
  await assert.rejects(box.open(closed, password + "x"));
  const torn = Buffer.from(closed);
  torn[torn.length - 1] ^= 1;
  await assert.rejects(box.open(torn, password));
  await assert.rejects(box.open(closed.subarray(0, 40), password), /invalid/);
  await assert.rejects(
    new FileBox("HLSX1", 200).open(closed, password),
    /invalid/,
  );
  await assert.rejects(
    new FileBox("HLST1", 5).open(closed, password),
    /invalid/,
  );
  await assert.rejects(box.seal(Buffer.alloc(300), password), /invalid/);
  for (const bad of ["short", "x".repeat(513), 5])
    await assert.rejects(box.seal(plain, bad), /master/);
});

function filled() {
  const p = new Profile();
  Object.assign(p.settings, {
    language: "en",
    historyDays: 30,
    directory: "C:\\Downloads",
  });
  p.bookmarks = [
    { url: "https://secret-mark.example/", title: "Mark", folder: "Work" },
  ];
  p.history = [
    { url: "https://old.example/", title: "Old", time: 10 },
    { url: "https://both.example/", title: "Both", time: 5 },
  ];
  p.shortcuts = [{ url: "https://quick.example/", title: "Quick" }];
  p.studio.notes = "My notes";
  p.grants = { "https://call.example": ["media"] };
  p.logins.never.push("https://never.example");
  p.siteZoom = { "https://big.example": 150 };
  p.windows = [
    {
      urls: ["https://one.example/", "", "https://two.example/"],
      index: 0,
      options: [
        { page: "home", title: "One", pinned: true, muted: false, group: "" },
        { page: "settings", pinned: false, muted: false, group: "" },
        { page: "home", title: "Two", pinned: false, muted: false, group: "G" },
      ],
    },
    { urls: ["https://three.example/"], index: 0 },
  ];
  return p;
}
function target() {
  const opened = [];
  const profile = new Profile();
  profile.settings.directory = "D:\\Mine";
  profile.bookmarks = [{ url: "https://own.example/", title: "Own" }];
  profile.history = [
    { url: "https://both.example/", title: "Both", time: 20 },
    { url: "https://new.example/", title: "New", time: 7 },
  ];
  profile.grants = { "https://own.example": ["notifications"] };
  profile.logins.never.push("https://own-never.example");
  return {
    opened,
    profile,
    openTabs: (tabs) => opened.push(...tabs),
  };
}

test("everything comes back on another computer", async (t) => {
  const at = await folder(t);
  await writeFile(at("vault.bin"), "closed passwords");
  await new ProfileCopy(at("vault.bin")).save(
    at("my.hlsprofile"),
    password,
    filled(),
  );
  const raw = await readFile(at("my.hlsprofile"));
  for (const word of ["secret-mark", "My notes", "closed passwords"])
    assert(!raw.includes(word), word);

  const { opened, profile, openTabs } = target();
  const { guarded, logins, settings } = profile;
  const copy = new ProfileCopy(at("new-vault.bin"));
  assert.deepEqual(
    await copy.restore(at("my.hlsprofile"), password, { profile, openTabs }),
    { tabs: 3, bookmarks: 1, vault: "added" },
  );
  assert.equal(
    (await readFile(at("new-vault.bin"))).toString(),
    "closed passwords",
  );
  assert.equal(profile.settings.language, "en");
  assert.equal(profile.settings.historyDays, 30);
  assert.equal(
    profile.settings.directory,
    "D:\\Mine",
    "a folder of this computer",
  );
  assert.deepEqual(
    profile.bookmarks.map((b) => [b.url, b.folder]),
    [
      ["https://own.example/", undefined],
      ["https://secret-mark.example/", "Work"],
    ],
  );
  // The newest visit first, every address once.
  assert.deepEqual(
    profile.history.map((h) => [h.url, h.time]),
    [
      ["https://both.example/", 20],
      ["https://old.example/", 10],
      ["https://new.example/", 7],
    ],
  );
  assert.equal(profile.shortcuts[0].title, "Quick");
  assert.equal(profile.studio.notes, "My notes");
  assert.deepEqual(Object.keys(profile.grants).sort(), [
    "https://call.example",
    "https://own.example",
  ]);
  assert.deepEqual(profile.logins.never.sort(), [
    "https://never.example",
    "https://own-never.example",
  ]);
  assert.equal(profile.siteZoom["https://big.example"], 150);
  assert.deepEqual(opened, [
    { url: "https://one.example/", title: "One", pinned: true, group: "" },
    { url: "https://two.example/", title: "Two", pinned: false, group: "G" },
    { url: "https://three.example/", title: "", pinned: false, group: "" },
  ]);
  // Other parts of the browser hold these objects.
  assert.equal(profile.guarded, guarded);
  assert.equal(profile.logins, logins);
  assert.equal(profile.settings, settings);
});

test("passwords of this browser are never replaced", async (t) => {
  const at = await folder(t);
  await writeFile(at("vault.bin"), "first");
  await new ProfileCopy(at("vault.bin")).save(
    at("my.hlsprofile"),
    password,
    filled(),
  );
  const restore = () =>
    new ProfileCopy(at("vault.bin")).restore(
      at("my.hlsprofile"),
      password,
      target(),
    );
  assert.equal((await restore()).vault, "same");
  await writeFile(at("vault.bin"), "second");
  assert.equal((await restore()).vault, "aside");
  assert.equal((await readFile(at("vault.bin"))).toString(), "second");
  assert.equal(asideName(at("my.hlsprofile")), at("my.hlsvault"));
  assert.equal((await readFile(at("my.hlsvault"))).toString(), "first");
  // Without a vault there is nothing to put into the copy.
  await new ProfileCopy(at("none.bin")).save(
    at("bare.hlsprofile"),
    password,
    filled(),
  );
  const bare = await new ProfileCopy(at("vault.bin")).restore(
    at("bare.hlsprofile"),
    password,
    target(),
  );
  assert.equal(bare.vault, "none");
  // A vault that cannot be read now is a reason to stop, not to lose it.
  await assert.rejects(
    new ProfileCopy(path.dirname(at("x"))).save(
      at("bad.hlsprofile"),
      password,
      filled(),
    ),
  );
  assert(!(await readdir(path.dirname(at("x")))).includes("bad.hlsprofile"));
});

test("a wrong password or file changes nothing", async (t) => {
  const at = await folder(t);
  const copy = new ProfileCopy(at("vault.bin"));
  await copy.save(at("my.hlsprofile"), password, filled());
  const own = target();
  const before = JSON.stringify(own.profile);
  await assert.rejects(copy.restore(at("my.hlsprofile"), password + "x", own));
  await writeFile(at("odd"), "text");
  await assert.rejects(copy.restore(at("odd"), password, own), /invalid/);
  const box = new FileBox("HLSP1", 1000);
  for (const text of ["[]", "null", "{}", '{"profile":{}}', "{"]) {
    await writeFile(at("odd"), await box.seal(Buffer.from(text), password));
    await assert.rejects(
      copy.restore(at("odd"), password, own),
      undefined,
      text,
    );
  }
  assert.equal(JSON.stringify(own.profile), before);
  assert.deepEqual(own.opened, []);
});

test("the choice not to keep history is respected", async (t) => {
  const at = await folder(t);
  const copy = new ProfileCopy(at("vault.bin"));
  const p = filled();
  p.settings.saveHistory = false;
  await copy.save(at("my.hlsprofile"), password, p);
  const own = target();
  await copy.restore(at("my.hlsprofile"), password, own);
  assert.equal(own.profile.settings.saveHistory, false);
  assert.deepEqual(own.profile.history, []);
});
