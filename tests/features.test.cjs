const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, writeFile, rm } = require("node:fs/promises");
const { setTimeout: pause } = require("node:timers/promises");
const path = require("node:path");
const {
  Vault,
  generatedPassword,
  loginOrigin,
  fillLogin,
  readVault,
} = require("../dist/vault");
const { loadShield, Shield, connection, threat } = require("../dist/shield");
const { DeepSleepController, due, excluded } = require("../dist/sleep");
const { defaults, change } = require("../dist/settings");
const { language, translator } = require("../dist/translate");

test("Vault ciphertext, edit, reuse, ownership, expiry, integrity", async (t) => {
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "vault-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "vault.bin"),
    events = [],
    master = generatedPassword();
  const v = new Vault(file, (id) => events.push(id));
  const item = {
    login: "private-reader",
    origin: "https://example.org",
    secret: generatedPassword(),
  };
  await assert.rejects(v.unlock(1, "tiny", true));
  await v.unlock(1, master, true);
  await v.update(1, item);
  const first = v.list(1)[0];
  assert(!("secret" in first));
  assert.throws(() => v.list(2));
  await v.update(1, { ...item, login: "other" });
  assert(v.list(1).every((e) => e.reused));
  await assert.rejects(
    v.update(1, { ...first, origin: "https://other.example" }),
  );
  await v.update(1, { ...first, login: "changed" });
  assert.equal(v.entry(1, first.id).secret, item.secret);
  await v.update(1, { id: first.id }, true);
  assert.deepEqual(
    v.list(1).map((e) => e.reused),
    [false],
  );
  v.lock(1);
  assert.throws(() => v.entry(1, first.id));
  const raw = await readFile(file);
  for (const name of [master, item.secret, item.origin, "other"])
    assert(!raw.includes(name));
  await assert.rejects(v.unlock(1, generatedPassword(), false));
  await assert.rejects(v.unlock(1, master, true));
  const expiring = new Vault(file, (id) => events.push(id), 30);
  await expiring.unlock(8, master, false);
  assert.equal(expiring.list(8).length, 1);
  await pause(80);
  assert.equal(events.at(-1), 8);
  assert(!expiring.open(8));
  raw[raw.length - 1] ^= 1;
  await writeFile(file, raw);
  await assert.rejects(v.unlock(1, master, false));
  assert(!v.open(1));
});
test("Vault takes many records at once and returns them from a copy", async (t) => {
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "vault-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "vault.bin"),
    copy = path.join(dir, "copy.hlsvault"),
    master = generatedPassword(),
    second = generatedPassword();
  const v = new Vault(file, () => {});
  t.after(() => v.lock());
  const record = (name, secret, login = "ann") => ({
    origin: "https://" + name + ".example",
    login,
    secret,
  });
  const secrets = () =>
    v
      .list(1)
      .map((e) => v.entry(1, e.id))
      .map((e) => e.origin.slice(8, 9) + ":" + e.login + ":" + e.secret)
      .sort()
      .join();
  await v.unlock(1, master, true);
  await assert.rejects(v.add(2, [record("a", "1")]), "another window");
  assert.deepEqual(
    await v.add(1, [record("a", "1"), record("b", "2"), record("a", "1")]),
    { added: 2, same: 1, different: 0 },
  );
  // An older password never replaces the one in use, unless it is asked for.
  assert.deepEqual(await v.add(1, [record("a", "old"), record("c", "3")]), {
    added: 1,
    same: 0,
    different: 1,
  });
  assert.equal(secrets(), "a:ann:1,b:ann:2,c:ann:3");
  assert.deepEqual(await v.add(1, [record("a", "new")], true), {
    added: 0,
    same: 0,
    different: 1,
  });
  await assert.rejects(v.add(1, [record("a", "x"), { origin: "http://a.b" }]));
  assert.equal(secrets(), "a:ann:new,b:ann:2,c:ann:3");
  await v.copyTo(copy);
  assert.deepEqual(await readFile(copy), await readFile(file));
  // The copy opens on another computer with its own master password.
  const other = new Vault(path.join(dir, "other.bin"), () => {});
  t.after(() => other.lock());
  await other.unlock(1, second, true);
  await assert.rejects(readVault(copy, second));
  await assert.rejects(readVault(path.join(dir, "missing"), master));
  const items = await readVault(copy, master);
  assert.deepEqual(await other.add(1, items), {
    added: 3,
    same: 0,
    different: 0,
  });
  assert.equal(other.list(1).length, 3);
});
test("Vault refuses HTTP, credentials in URLs and mismatched origins before page access", async () => {
  assert.equal(
    loginOrigin("https://EXAMPLE.org:443/login"),
    "https://example.org",
  );
  for (const url of [
    "https://untrusted@example.org",
    "http://example.org",
    "file:///login",
    "data:text/plain,password",
  ])
    assert.equal(loginOrigin(url), "");
  for (const url of [
    "https://example.org:8443",
    "https://sub.example.org",
    "https://example.org.invalid",
    "http://example.org",
  ])
    assert.equal(
      await fillLogin({ getURL: () => url }, { origin: "https://example.org" }),
      false,
    );
});
test("Shield handles boundaries of real offline lists, redirects, stats and AdBlock independently", async () => {
  await loadShield();
  const request = (url, resourceType, top = "https://example.invalid/") => ({
    url,
    resourceType,
    top,
    method: "GET",
  });
  const a = new Shield(),
    b = new Shield();
  for (const kind of ["phishing", "ransomware", "tracking"]) {
    const hosts = (
      await readFile(
        path.join(__dirname, "../dist/shield", kind + ".txt"),
        "utf8",
      )
    ).split("\n");
    for (const host of [
      hosts[0],
      hosts[Math.floor(hosts.length / 2)],
      hosts.at(-1),
    ]) {
      if (kind === "tracking") {
        assert(
          a.decide(request("https://" + host, "image"), {
            blockTrackers: true,
          }),
        );
      } else {
        assert(threat(host + "."));
        assert(
          a.download(["https://example.invalid", "https://" + host + "/abc"]),
        );
      }
    }
  }
  assert.equal(a.counts.downloads, 6);
  assert.equal(b.counts.downloads, 0);
  assert(!a.decide(request("https://example.org/", "mainFrame"), defaults));
  assert(
    !a.decide(request("https://notdoubleclick.net/", "image"), {
      adblock: true,
    }),
  );
  const banner = request("https://a.doubleclick.net/", "image");
  assert.equal(a.decide(banner, { adblock: true }), "ads");
  assert(!a.decide(banner, { adblock: false }));
  assert(connection("https://exаmple.invalid").suspicious);
  assert(!connection("https://пример.рф").suspicious);
  assert(!connection("http://example.org").https);
});
test("Smart Sleep scheduling, host boundaries and preferences", () => {
  const prefs = { ...defaults };
  for (const minutes of [5, 10, 15, 30, 60]) {
    change(prefs, "sleepMinutes", minutes);
    assert.equal(prefs.sleepMinutes, minutes);
    assert(!due(1, minutes, minutes * 60000));
    assert(due(1, minutes, minutes * 60000 + 1));
  }
  change(prefs, "sleepMinutes", -1);
  assert.equal(prefs.sleepMinutes, 60);
  change(prefs, "sleepExcept", "Example.org,example.org, site.test");
  assert(excluded("sub.example.org", prefs.sleepExcept));
  assert(!excluded("notexample.org", prefs.sleepExcept));
  change(prefs, "translateLanguages", "ru,de,en,ru");
  assert.equal(prefs.translateLanguages, "ru,en");
});
test("Deep Sleep waits for consent and all windows, coalesces wake requests and survives stale acknowledgements", async () => {
  const states = [],
    paused = [];
  let resumes = 0;
  const a = {
    blocked: () => false,
    protected: async () => true,
    prepare: async () => {},
    instant: () => false,
    sleepPhase: (s) => states.push(s),
    resume: async () => {
      resumes++;
    },
  };
  const b = { ...a, instant: () => true, sleepPhase: () => {} };
  const deep = new DeepSleepController(
    () => [a, b],
    (value) => paused.push(value),
  );
  await deep.enter(async () => false);
  assert(!deep.active);
  await Promise.all(
    Array.from({ length: 8 }, () => deep.enter(async () => true)),
  );
  assert.equal(deep.phase, "FallingAsleep");
  deep.ack(a, "WakingUp");
  deep.ack(a, "FallingAsleep");
  assert.equal(deep.phase, "Sleeping");
  deep.wake();
  deep.wake();
  deep.ack(a, "WakingUp");
  await pause(0);
  assert.deepEqual(states, ["FallingAsleep", "Sleeping", "WakingUp", "Awake"]);
  assert.deepEqual(paused, [true, false]);
  assert.equal(resumes, 2);
});
test("Local Russian to English model and language hints", async () => {
  assert.equal(language("Hello, world"), "en");
  assert.equal(language("Привет, мир"), "ru");
  assert(!language("12345"));
  const result = await translator.translate(["Доброе утро."], "ru", "en");
  assert.match(result[0], /morning/i);
});

test("Full sleep is opt-in and persists independently from Smart Sleep", async (t) => {
  const { Profile } = require("../dist/settings");
  const dir = await mkdtemp(path.join(require("node:os").tmpdir(), "sleep-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "profile.json");
  const a = new Profile(file);
  assert.equal(a.settings.deepSleepAll, false);
  change(a.settings, "deepSleepAll", "true");
  assert.equal(a.settings.deepSleepAll, false);
  change(a.settings, "deepSleepAll", true);
  change(a.settings, "smartSleep", false);
  await a.flush();
  const b = new Profile(file);
  await b.load();
  assert.equal(b.settings.deepSleepAll, true);
  assert.equal(b.settings.smartSleep, false);
});
test("Full sleep rolls back all windows on partial freeze", async () => {
  let resumed = 0;
  const phases = [],
    flags = [];
  const windows = [true, false].map((ok) => ({
    blocked: () => false,
    protected: async () => true,
    prepare: async (full) => flags.push(full),
    fullyFrozen: () => ok,
    instant: () => true,
    sleepPhase: (p) => phases.push(p),
    resume: async () => {
      resumed++;
    },
  }));
  const controller = new DeepSleepController(
    () => windows,
    () => {},
  );
  await controller.enter(async () => false, true);
  assert.deepEqual(flags, []);
  assert.equal(await controller.enter(async () => true, true), false);
  assert.deepEqual(flags, [true, true]);
  assert.equal(resumed, 2);
  assert.deepEqual(phases, ["Awake", "Awake"]);
  assert(!controller.active);
});
