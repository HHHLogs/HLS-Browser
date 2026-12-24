const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtemp,
  rm,
  writeFile,
  readFile,
  readdir,
  mkdir,
} = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");
const { Profile } = require("../dist/settings");
const { connectionLabel } = require("../dist/security");
const { Recovery } = require("../dist/connect");
const { CrashBudget } = require("../dist/responsiveness");
const { extensionDigest } = require("../dist/extension-integrity");
const { Tabs } = require("../dist/tabs");
const { inactiveMs } = require("../dist/memory");
const { restorable } = require("../dist/privacy");

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), "hls-audit-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  return join(dir, "profile.json");
}

test("only a committed HTTPS document gets the HTTPS label", () => {
  const url = "https://example.org/";
  assert.equal(connectionLabel(url, "", false, true), "HTTPS");
  assert.equal(
    connectionLabel("http://example.org/", "", false, true),
    "Не защищено",
  );
  assert.equal(connectionLabel(url, "", false, false), "Соединение…");
  assert.equal(connectionLabel(url, "", true, true), "Соединение…");
  for (const reason of [
    "ERR_CERT_DATE_INVALID",
    "ERR_CERT_REVOKED",
    "ERR_CERT_COMMON_NAME_INVALID",
    "ERR_CERT_AUTHORITY_INVALID",
    "ERR_SSL_PROTOCOL_ERROR",
    "ERR_CONNECTION_REFUSED",
  ]) {
    assert.notEqual(connectionLabel(url, reason, false, true), "HTTPS");
  }
});
test("suspension expires recovery jobs and never schedules TLS retries", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const q = new Recovery(() => true, [5], 20);
  let runs = 0;
  q.connection(true);
  for (const [i, key] of [
    "ERR_CERT_AUTHORITY_INVALID",
    "ERR_SSL_PROTOCOL_ERROR",
    "ERR_TIMED_OUT",
  ].entries())
    q.schedule(i, key, 0, () => runs++);
  assert.equal(q.jobs.size, 1);
  t.mock.timers.tick(65);
  assert.equal(q.jobs.size, 0);
  assert.equal(runs, 0);
});
test("crash budget bounds the reload loop", () => {
  const b = new CrashBudget();
  assert.deepEqual(
    [0, 1000, 2000, 3000, 60001].map((t) => b.allow(t)),
    [true, true, true, false, true],
  );
});
test("session snapshot omits callback secrets and honors history switch", async (t) => {
  const file = await temporary(t),
    p = new Profile(file);
  const urls = [
    "https://example.org/path",
    "https://example.org/?q=hidden",
    "https://example.org/#private",
    "https://example.org/?code=sample",
  ];
  p.settings.saveHistory = false;
  p.windows = [{ urls, index: 0, folders: ["Биржа"] }];
  await p.flush();
  const data = JSON.parse(await readFile(file, "utf8"));
  assert.deepEqual(data.windows[0].urls, [urls[0], "", "", ""]);
  assert.deepEqual(data.windows[0].folders, ["Биржа"]);
  assert.equal(restorable(urls[3], true), false);
  assert.equal(
    restorable("https://example.org/#/auth?token=dummy", true),
    false,
  );
  assert.equal(restorable(urls[1], true), true);
  assert.equal(
    restorable("https://example.org/#access_token=dummy", true),
    false,
  );
  assert.equal(p.windows[0].urls[1], urls[1]);
});
test("load and migrate a partial profile, cap permissions, restore backup without grants", async (t) => {
  const file = await temporary(t);
  await writeFile(
    file,
    JSON.stringify({
      settings: { engine: "Bing" },
      history: [null, { url: "https://example.org/", title: "Example" }],
      windows: [null, { urls: [null], index: 7 }],
      grants: {
        "https://example.org": ["media", "unknown"],
        "http://example.org": ["media"],
      },
    }),
  );
  const p = new Profile(file);
  await p.load();
  assert.deepEqual(p.transfers, []);
  assert.deepEqual(p.grants, { "https://example.org": ["media"] });
  assert.equal(p.windows[0].index, 0);
  assert.equal(p.history.length, 1);
  assert.equal(JSON.parse(await readFile(file, "utf8")).storage, 1);
  await writeFile(file, "{");
  const recovered = new Profile(file);
  await recovered.load();
  assert(recovered.recovered);
  assert.equal(recovered.settings.engine, "Bing");
  assert.deepEqual(recovered.grants, {});
  assert.equal(recovered.history.length, 1);
});
test("lost grants, incomplete JSON and damaged SQLite are recoverable", async (t) => {
  const file = await temporary(t);
  await writeFile(file, JSON.stringify({ settings: {} }));
  const p = new Profile(file);
  await p.load();
  assert.deepEqual(p.grants, {});
  await writeFile(file + ".sqlite", "bad database data".repeat(100));
  const q = new Profile(file);
  await q.load();
  assert(q.recovered);
  assert.deepEqual(q.history, []);
  await writeFile(file, "broken");
  await writeFile(file + ".bak", "broken");
  const r = new Profile(file);
  await r.load();
  assert(r.recovered);
  assert.equal(r.welcomeStep, 0);
});
test("SQLite migration and concurrent saves retain newest data and delete cleared entries", async (t) => {
  const file = await temporary(t);
  const image = "data:image/png;base64,QUJD";
  await writeFile(
    file,
    JSON.stringify({
      settings: {},
      history: [{ url: "https://example.org/", title: "Test" }],
      icons: { "https://example.org": image },
      transfers: [{ status: "paused" }],
    }),
  );
  const p = new Profile(file);
  await p.load();
  assert.equal(p.transfers[0].status, "interrupted");
  const data = JSON.parse(await readFile(file, "utf8"));
  for (const key of ["history", "icons", "transfers"])
    assert.equal(data[key], undefined);
  const q = new Profile(file);
  await q.load();
  assert.deepEqual(q.icons, p.icons);
  assert.deepEqual(q.history, p.history);
  const a = q.flush();
  q.history = [];
  q.icons = {};
  q.transfers = [];
  await Promise.all([a, q.flush()]);
  const r = new Profile(file);
  await r.load();
  assert.deepEqual(r.icons, {});
  assert.equal(r.history.length + r.transfers.length, 0);
});
test("load: 2000 records, 128 icons, 1000 transfers and repeated settings updates", async (t) => {
  const file = await temporary(t),
    p = new Profile(file);
  p.history = Array.from({ length: 2000 }, (_, i) => ({
    url: "https://example.org/" + i + "?q=" + "x".repeat(256),
    title: "Test",
  }));
  p.icons = Object.fromEntries(
    Array.from({ length: 128 }, (_, i) => [
      "https://e" + i + ".org",
      "data:image/png;base64," + Buffer.alloc(32768).toString("base64"),
    ]),
  );
  p.transfers = Array.from({ length: 1000 }, (_, i) => ({
    id: String(i),
    name: "download",
    status: "completed",
    path: "Downloads/test",
    received: 12,
    total: 12,
  }));
  await p.flush();
  const start = performance.now();
  for (let i = 0; i < 10; i++) {
    p.settings.compact = !!(i % 2);
    await p.flush(false);
  }
  t.diagnostic(
    "load: 10 settings writes " +
      Math.round(performance.now() - start) +
      "ms including disk I/O",
  );
  assert((await readFile(file)).length < 20000);
  const check = new Profile(file);
  await check.load();
  assert.equal(check.history.length, 2000);
  assert.equal(Object.keys(check.icons).length, 128);
  assert.equal(check.transfers.length, 1000);
  assert(check.settings.compact);
});
test("extension integrity covers files, paths and added resources", async (t) => {
  const dir = await temporary(t);
  await mkdir(dir);
  await writeFile(join(dir, "manifest.json"), "{}");
  const first = await extensionDigest(dir);
  await writeFile(join(dir, "code.js"), "1");
  const second = await extensionDigest(dir);
  assert.notEqual(first, second);
  await writeFile(join(dir, "code.js"), "2");
  assert.notEqual(second, await extensionDigest(dir));
  await assert.rejects(extensionDigest(dir, AbortSignal.abort()));
});
test("release signing fails closed and verifies the signed output", async () => {
  const { signWindows } = await import("../scripts/authenticode.mjs");
  assert.throws(() =>
    signWindows("preview.exe", { HLS_UPDATE_KEY: "release" }),
  );
  const log = [],
    env = { HLS_SIGN_SHA1: "A".repeat(40) };
  signWindows("test.exe", env, (_, args) => {
    log.push(args[0]);
    return { status: 0 };
  });
  assert.deepEqual(log, ["sign", "verify"]);
  assert.throws(() => signWindows("test.exe", env, () => ({ status: 1 })));
});
test("idle tabs require opt-in, an eligible GET, no capture, no user activity and no activation race", async () => {
  const p = new Profile();
  const ctx = {
    profile: p,
    downloads: { summary: { count: 0 } },
    network: { recovery: { cancel() {} } },
  };
  const tabs = new Tabs(
    {},
    ctx,
    () => {},
    () => {},
  );
  tabs.restore({ urls: ["https://example.org/", ""], index: 1 });
  const t = tabs.items[0];
  t.inactiveSince = 0;
  t.safeGet = t.url;
  let closed = 0;
  const page = {
    isDestroyed: () => false,
    isCrashed: () => false,
    isLoading: () => false,
    isBeingCaptured: () => false,
    isDevToolsOpened: () => false,
    isCurrentlyAudible: () => false,
    getURL: () => t.url,
    navigationHistory: { length: () => 1 },
    executeJavaScriptInIsolatedWorld: async () => true,
    close() {
      closed++;
    },
  };
  t.view = { webContents: page };
  const run = () => {
    t.inactiveSince = 0;
    return tabs.releaseIdle(inactiveMs + 1);
  };
  await run();
  assert.equal(closed, 0);
  p.settings.sleepTabs = true;
  t.pinned = true;
  await run();
  t.pinned = false;
  page.isBeingCaptured = () => true;
  await run();
  page.isBeingCaptured = () => false;
  page.executeJavaScriptInIsolatedWorld = async () => false;
  await run();
  page.executeJavaScriptInIsolatedWorld = async () => {
    tabs.active = t;
    return true;
  };
  await run();
  assert.equal(closed, 0);
  tabs.active = tabs.items[1];
  page.executeJavaScriptInIsolatedWorld = async () => true;
  await run();
  assert.equal(closed, 1);
  assert.equal(t.sleeping, true);
  assert.equal(t.view, undefined);
});

// FAT32, exFAT, some network shares and restricted sandboxes refuse hard links.
function denyLinks(t, code = "EPERM") {
  t.mock.method(require("node:fs/promises"), "link", async () => {
    throw Object.assign(Error("test denial"), { code });
  });
}
for (const code of ["EPERM", "ENOTSUP", "EISDIR", "ENOSYS"])
  test(
    "downloads get their real name without hard links: " + code,
    async (t) => {
      const file = await temporary(t);
      await writeFile(file, "new");
      await writeFile(file + ".original", "old");
      denyLinks(t, code);
      const { publishDownload } = require("../dist/transfer");
      const saved = await publishDownload(file, "profile.json.original");
      assert.equal(saved, join(file, "..", "profile.json (1).original"));
      assert.equal(await readFile(saved, "utf8"), "new");
      assert.equal(await readFile(file + ".original", "utf8"), "old");
      await assert.rejects(readFile(file), { code: "ENOENT" });
    },
  );

test("many simultaneous downloads without hard links never overwrite each other", async (t) => {
  const file = await temporary(t),
    dir = join(file, "..");
  await writeFile(join(dir, "a.txt"), "original");
  denyLinks(t);
  const { publishDownload } = require("../dist/transfer");
  const saved = await Promise.all(
    Array.from({ length: 25 }, async (_, i) => {
      const src = join(dir, "stage-" + i);
      await writeFile(src, "body " + i);
      return publishDownload(src, "a.txt");
    }),
  );
  assert.equal(new Set(saved).size, 25);
  assert.deepEqual(
    await Promise.all(saved.map((f) => readFile(f, "utf8"))),
    saved.map((_, i) => "body " + i),
  );
  assert.equal(await readFile(join(dir, "a.txt"), "utf8"), "original");
  assert.equal((await readdir(dir)).length, 26);
});

test("a locked download keeps its staged file and leaves no empty placeholder", async (t) => {
  const file = await temporary(t),
    dir = join(file, "..");
  await writeFile(file, "body");
  denyLinks(t);
  t.mock.method(require("node:fs/promises"), "rename", async () => {
    throw Object.assign(Error("locked"), { code: "EBUSY" });
  });
  const { publishDownload } = require("../dist/transfer");
  assert.equal(await publishDownload(file, "report.pdf"), file);
  assert.equal(await readFile(file, "utf8"), "body");
  assert.deepEqual(await readdir(dir), ["profile.json"]);
});

test("a folder that refuses new names keeps the staged download", async (t) => {
  const file = await temporary(t);
  await writeFile(file, "body");
  denyLinks(t);
  t.mock.method(require("node:fs/promises"), "open", async () => {
    throw Object.assign(Error("read-only"), { code: "EACCES" });
  });
  const { publishDownload } = require("../dist/transfer");
  assert.equal(await publishDownload(file, "report.pdf"), file);
  assert.equal(await readFile(file, "utf8"), "body");
});

test("concurrent download names under exclusive creation semantics", async (t) => {
  const file = await temporary(t),
    fs = require("node:fs/promises");
  const { publishDownload } = require("../dist/transfer");
  const dir = require("node:path").dirname(file);
  await writeFile(file, "original");
  const claimed = new Set([file]);
  t.mock.method(fs, "link", async (src, dest) => {
    if (claimed.has(dest))
      throw Object.assign(Error("collision"), { code: "EEXIST" });
    claimed.add(dest);
    await fs.copyFile(src, dest, fs.constants.COPYFILE_EXCL);
  });
  const saved = await Promise.all(
    ["a", "b"].map(async (name) => {
      const src = join(dir, name);
      await writeFile(src, name);
      return publishDownload(src, "profile.json");
    }),
  );
  assert.deepEqual([...saved].sort(), [
    join(dir, "profile (1).json"),
    join(dir, "profile (2).json"),
  ]);
  assert.deepEqual(
    await Promise.all([file, ...saved].map((f) => readFile(f, "utf8"))),
    ["original", "a", "b"],
  );
});
