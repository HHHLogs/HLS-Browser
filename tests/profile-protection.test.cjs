const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtemp,
  rm,
  readFile,
  writeFile,
  readdir,
  mkdir,
} = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { restorable } = require("../dist/privacy");
const { Profile } = require("../dist/settings");
const { clearSitesData } = require("../dist/site-data");

test("addresses with access keys are never written to the profile", () => {
  for (const query of [
    "?accessToken=x",
    "?oauth_token=x",
    "?jwt=x",
    "?X-Amz-Signature=x",
    "?X-Amz-Credential=x",
    "?X-Goog-Signature=x",
    "?client_secret=x",
    "?reset_password_token=x",
    "?confirmation-token=x",
    "?otp=1",
    "?sid=x",
    "?JSESSIONID=x",
    "?SAMLResponse=x",
    "?oobCode=x",
    "?apikey=x",
    "?user[password]=x",
    "?code=x",
    "#access_token=x",
    "#/callback?id_token=x",
    "?next=https%3A%2F%2Fexample.org%2F%3Ftoken%3Dx",
  ])
    assert.equal(
      restorable("https://example.org/" + query, true),
      false,
      query,
    );
  assert.equal(
    restorable("https://example.org/account;jsessionid=ABC", true),
    false,
  );
  for (const query of [
    "?q=token+price",
    "?page=2&sort=code_asc",
    "?pageToken=abc",
    "?next_page_token=abc",
    "?continuationToken=abc",
    "?passenger=2",
    "?signal=on",
    "?author=me",
    "?tokens=5",
    "?next=https%3A%2F%2Fexample.org%2Fcatalog",
    "?next=%25",
    "#section-code",
  ])
    assert.equal(restorable("https://example.org/" + query, true), true, query);
});

async function profile(t) {
  const dir = await mkdtemp(join(tmpdir(), "hls-hard-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4 }));
  const file = join(dir, "profile.json"),
    p = new Profile(file);
  p.history = Array.from({ length: 300 }, (_, i) => ({
    url: "https://site" + i + ".test/",
    title: "Title " + i,
    time: i,
  }));
  for (let i = 0; i < 40; i++)
    p.icons["https://site" + i + ".test"] =
      "data:image/png;base64," + "A".repeat(4000);
  p.bookmarks = [{ url: "https://keep.test/", title: "Keep" }];
  await p.flush();
  return { dir, file, p };
}
test("an empty database is reported instead of silently losing history", async (t) => {
  const { file } = await profile(t);
  await writeFile(file + ".sqlite", "");
  const q = new Profile(file);
  await q.load();
  assert.equal(q.recovered, true);
  assert.equal(q.bookmarks[0].title, "Keep");
  q.history = [{ url: "https://after.test/", title: "After" }];
  await q.flush();
  const again = new Profile(file);
  await again.load();
  assert.equal(again.recovered, false);
  assert.equal(again.history[0].title, "After");
});
test("damage found while saving neither blocks nor loses later settings", async (t) => {
  const { dir, file, p } = await profile(t);
  // The program already holds valid data; the disk copy breaks under it.
  const db = await readFile(file + ".sqlite");
  for (let at = 100; at < db.length; at += 512) db.fill(0xa5, at, at + 200);
  await writeFile(file + ".sqlite", db);
  p.settings.compact = true;
  p.history.unshift({ url: "https://new.test/", title: "New", time: 1 });
  await p.flush();
  assert.ok(
    (await readdir(dir)).some((name) => name.includes(".sqlite.damaged-")),
  );
  const q = new Profile(file);
  await q.load();
  assert.equal(q.recovered, false);
  assert.equal(q.settings.compact, true);
  assert.equal(q.history[0].title, "New");
  assert.equal(q.history.length, 301);
  assert.equal(Object.keys(q.icons).length, 40);
});
test("a leftover journal of a damaged database is moved away with it", async (t) => {
  const { dir, file } = await profile(t);
  await writeFile(file + ".sqlite", "not a database".repeat(500));
  await writeFile(file + ".sqlite-journal", "stale");
  const q = new Profile(file);
  await q.load();
  assert.equal(q.recovered, true);
  const names = await readdir(dir);
  assert.ok(!names.includes("profile.json.sqlite-journal"));
  await q.flush();
});
test("random damage never prevents the browser from starting or saving", async (t) => {
  const source = await profile(t);
  const db = await readFile(source.file + ".sqlite"),
    json = await readFile(source.file);
  const random = (seed) => (n) =>
    (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const damage = {
    filled: (b, rnd) => b.fill(rnd(256), rnd(b.length)),
    truncated: (b, rnd) => b.subarray(0, rnd(b.length)),
    header: (b, rnd) => {
      for (let i = 0; i < 8; i++) b[16 + rnd(84)] = rnd(256);
      return b;
    },
    schema: (b, rnd) => {
      for (let i = 0; i < 30; i++) b[100 + rnd(3900)] = rnd(256);
      return b;
    },
    scattered: (b, rnd) => {
      for (let i = 0; i < 40; i++) b[rnd(b.length)] = rnd(256);
      return b;
    },
  };
  // Each kind owns a folder, so the kinds run side by side.
  await Promise.all(
    Object.entries(damage).map(async ([kind, spoil], index) => {
      const rnd = random(11 + index);
      for (let i = 0; i < 4; i++) {
        const round = kind + " " + i,
          file = join(source.dir, round, "profile.json");
        await mkdir(join(source.dir, round));
        await writeFile(file, json);
        await writeFile(file + ".sqlite", spoil(Buffer.from(db), rnd));
        const q = new Profile(file);
        await q.load();
        assert.ok(q.recovered || q.history.length === 300, round + ": loss");
        q.history.unshift({ url: "https://later.test/", title: "Later" });
        q.icons["https://later.test"] = "data:image/png;base64,AAAA";
        await q.flush();
        const again = new Profile(file);
        await again.load();
        assert.equal(again.history[0].title, "Later", round);
        assert.equal(again.bookmarks[0].title, "Keep", round);
      }
    }),
  );
});

test("clearing sites removes every place a login can live, but not the cache", async () => {
  const calls = [];
  await clearSitesData({
    clearData: async (o) => calls.push(["data", o]),
    clearStorageData: async (o) => calls.push(["storage", o]),
    clearAuthCache: async () => calls.push(["auth"]),
  });
  const { dataTypes, origins } = calls.find(([k]) => k === "data")[1];
  assert.equal(origins, undefined);
  for (const type of [
    "cookies",
    "localStorage",
    "indexedDB",
    "serviceWorkers",
    "fileSystems",
    "webSQL",
    "backgroundFetch",
  ])
    assert.ok(dataTypes.includes(type), type);
  assert.ok(!dataTypes.includes("cache"));
  assert.deepEqual(calls.find(([k]) => k === "storage")[1], {
    storages: ["cachestorage"],
  });
  assert.ok(calls.some(([k]) => k === "auth"));
});
