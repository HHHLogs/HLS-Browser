const test = require("node:test");
const assert = require("node:assert/strict");
const {
  mkdtemp,
  readdir,
  readFile,
  writeFile,
  rm,
} = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { createHash, generateKeyPairSync, sign } = require("node:crypto");
const { Updates, readManifest, newer } = require("../dist/updates");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const file = Buffer.from("example build");
const sha256 = createHash("sha256").update(file).digest("hex");
const info = {
  version: "0.1.2-alpha",
  target: "win32-x64",
  size: file.length,
  sha256,
};
function envelope(change = {}) {
  const payload = JSON.stringify({ ...info, ...change });
  return Buffer.from(
    JSON.stringify({
      payload,
      signature: sign(null, Buffer.from(payload), privateKey).toString(
        "base64",
      ),
    }),
  );
}
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "updates-"));
  const events = [];
  const manager = new Updates(
    "0.1.1-alpha",
    dir,
    (s) => events.push(s),
    publicKey,
  );
  const response = { feed: envelope(), data: file, requests: [] };
  t.mock.method(global, "fetch", async (url, opts) => {
    response.requests.push(url);
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    const body = url.endsWith("update.json") ? response.feed : response.data;
    return new Response(body);
  });
  t.after(async () => {
    manager.stop();
    await rm(dir, { force: true, recursive: true });
  });
  return { manager, events, response, dir };
}
test("release order handles numeric components and prereleases", () => {
  for (const [next, old] of [
    ["0.10.0-alpha", "0.9.9"],
    ["0.1.1", "0.1.1-rc.4"],
    ["0.1.1-beta", "0.1.1-alpha.1"],
    ["0.1.1-alpha.10", "0.1.1-alpha.9"],
  ]) {
    assert(newer(next, old));
    assert(!newer(old, next));
    assert(!newer(next, next));
  }
  assert.throws(() => newer("0.1.1-wrong", "0.1.1"));
});
test("release metadata must be authenticated and limited to Windows x64", () => {
  assert.deepEqual(readManifest(envelope(), publicKey), info);
  assert.throws(() => readManifest(envelope()));
  assert.throws(() =>
    readManifest(
      Buffer.from(envelope().toString().replace("0.1.2", "0.2.0")),
      publicKey,
    ),
  );
  for (const change of [
    { target: "linux" },
    { size: 0 },
    { size: 1024 ** 3 },
    { size: 0.2 },
    { sha256: "abc" },
    { version: "invalid" },
  ])
    assert.throws(() => readManifest(envelope(change), publicKey));
});
test("up to date, downgrade, oversized feed and retry", async (t) => {
  const { manager, response } = await fixture(t);
  for (const version of ["0.1.1-alpha", "0.1.0"]) {
    response.feed = envelope({ version });
    await manager.check();
    assert.equal(manager.state.phase, "current");
  }
  response.feed = Buffer.alloc(8200);
  await manager.check();
  assert.equal(manager.state.phase, "checkFailed");
  response.feed = envelope();
  await Promise.all([manager.check(), manager.check()]);
  assert.equal(response.requests.length, 4);
  assert.equal(manager.state.phase, "available");
});
test("downloads share one job, report progress and recheck disk contents before launch", async (t) => {
  const { manager, dir, response, events } = await fixture(t);
  await manager.check();
  await Promise.all([manager.download(), manager.download()]);
  assert.equal(manager.state.phase, "ready");
  assert(events.some((e) => e.percent === 100));
  assert.deepEqual(response.requests, [
    "https://hhhlogs.github.io/HLS-Browser/update.json",
    "https://hhhlogs.github.io/HLS-Browser/build-" +
      sha256.slice(0, 12) +
      ".part00",
  ]);
  const path = join(dir, "hls-" + sha256 + ".exe");
  assert.deepEqual(await readFile(path), file);
  await writeFile(path, "modified");
  let launched = false;
  await manager.install(async () => {
    launched = true;
    return true;
  });
  assert.equal(launched, false);
  assert.equal(manager.state.phase, "downloadFailed");
  assert.deepEqual(await readdir(dir), ["pending.json"]);
  await manager.download();
  await manager.install(async (verified) => {
    assert.equal(verified, path);
    return false;
  });
  assert.equal(manager.state.phase, "ready");
});
test("wrong digest, truncated and oversized downloads never leave an installer", async (t) => {
  const { manager, response, dir } = await fixture(t);
  await manager.check();
  for (const body of [
    Buffer.alloc(file.length),
    Buffer.alloc(file.length - 1),
    Buffer.alloc(file.length + 1),
  ]) {
    response.data = body;
    await manager.download();
    assert.equal(manager.state.phase, "downloadFailed");
    assert.deepEqual(await readdir(dir), []);
  }
  response.feed = envelope({ version: "0.1.3-alpha", sha256: "0".repeat(64) });
  await manager.download();
  assert.equal(manager.state.version, "0.1.3-alpha");
  assert.equal(manager.state.phase, "available");
});
test("cancellation cleans partial files and allows retry", async (t) => {
  const { manager, dir } = await fixture(t);
  await manager.check();
  const job = manager.download();
  manager.cancel();
  await job;
  assert.equal(manager.state.phase, "available");
  assert.deepEqual(await readdir(dir), []);
  await manager.download();
  assert.equal(manager.state.phase, "ready");
});
test("six-hour checks are optional and stop on shutdown", async (t) => {
  const { manager, response } = await fixture(t);
  response.feed = envelope({ version: "0.1.1-alpha" });
  t.mock.timers.enable({ apis: ["setInterval"] });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const tick = async () => {
    t.mock.timers.tick(21600000);
    await settle();
  };
  manager.schedule(false);
  await tick();
  assert.equal(response.requests.length, 0);
  manager.schedule(true);
  await settle();
  assert.equal(response.requests.length, 1);
  await tick();
  assert.equal(response.requests.length, 2);
  manager.schedule(false);
  await tick();
  assert.equal(response.requests.length, 2);
  manager.schedule(true);
  await settle();
  manager.stop();
  await tick();
  assert.equal(response.requests.length, 3);
});
const settled = async (manager, phase) => {
  for (let i = 0; i < 200 && manager.state.phase !== phase; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(manager.state.phase, phase);
};
// The next start of the browser in the same profile.
function restart(t, dir, installed = "0.1.1-alpha") {
  const manager = new Updates(installed, dir, () => {}, publicKey);
  t.after(() => manager.stop());
  return manager;
}
const installer = "hls-" + sha256 + ".exe";
test("an update downloads itself and survives a restart", async (t) => {
  const { manager, dir, response } = await fixture(t);
  manager.schedule(true);
  await settled(manager, "ready");
  assert.equal(response.requests.length, 2);
  manager.stop();
  await writeFile(join(dir, "hls-" + "0".repeat(64) + ".exe"), "older");
  await writeFile(join(dir, "hls-" + "0".repeat(64) + ".part"), "broken");
  const next = restart(t, dir);
  await next.restore();
  assert.equal(next.state.phase, "ready");
  assert.equal(next.state.version, "0.1.2-alpha");
  assert.equal(response.requests.length, 2, "nothing is downloaded again");
  assert.deepEqual((await readdir(dir)).sort(), [installer, "pending.json"]);
});
test("the next start installs the update once", async (t) => {
  const { manager, dir } = await fixture(t);
  manager.schedule(true);
  await settled(manager, "ready");
  const next = restart(t, dir);
  await next.restore();
  const launched = [];
  const launch = async (path) => launched.push(path) > 0;
  assert.equal(await next.installAtStart(launch), true);
  assert.deepEqual(launched, [join(dir, installer)]);
  // The installation failed and the old version is started: no endless circle.
  const again = restart(t, dir);
  await again.restore();
  assert.equal(await again.installAtStart(launch), false);
  assert.equal(launched.length, 1);
  assert.equal(again.state.phase, "ready", "the button still offers it");
  // It worked: nothing is left.
  const updated = restart(t, dir, "0.1.2-alpha");
  await updated.restore();
  assert.equal(updated.state.phase, "idle");
  assert.equal(await updated.installAtStart(launch), false);
  assert.deepEqual(await readdir(dir), []);
});
test("an update taken by hand is installed only by hand", async (t) => {
  const { manager, dir } = await fixture(t);
  await manager.check();
  await manager.download();
  const launch = async () => assert.fail("not allowed");
  let next = restart(t, dir);
  await next.restore();
  assert.equal(next.state.phase, "ready");
  assert.equal(await next.installAtStart(launch), false);
  // Switching the setting changes the decision for a downloaded file too.
  for (const [enabled, expected] of [
    [true, true],
    [false, false],
  ]) {
    next.schedule(enabled);
    await next.saved;
    next = restart(t, dir);
    await next.restore();
    const count = [];
    const tried = await next.installAtStart(async () => count.push(1) < 0);
    assert.equal(tried, false);
    assert.equal(count.length === 1, expected);
  }
});
test("a damaged or foreign file is never started", async (t) => {
  const { manager, dir } = await fixture(t);
  const launch = async () => assert.fail("must not start");
  const ready = async () => {
    const next = restart(t, dir);
    await next.restore();
    return next;
  };
  const refill = async () => {
    manager.state = { phase: "available" };
    await rm(join(dir, installer), { force: true });
    await manager.download();
  };
  manager.schedule(true);
  await settled(manager, "ready");
  // Same size, other contents: found right before the start.
  await writeFile(join(dir, installer), "EXAMPLE BUILD");
  const changed = await ready();
  assert.equal(await changed.installAtStart(launch), false);
  assert.equal(changed.state.phase, "downloadFailed");
  // Another size, a changed description, a lost file: forgotten at once.
  for (const spoil of [
    () => writeFile(join(dir, installer), "short"),
    async () => {
      const file = join(dir, "pending.json");
      const text = await readFile(file, "utf8");
      await writeFile(file, text.replace("0.1.2", "0.9.9"));
    },
    () => writeFile(join(dir, "pending.json"), "{"),
    () => rm(join(dir, installer)),
  ]) {
    await refill();
    await spoil();
    const next = await ready();
    assert.equal(next.state.phase, "idle");
    assert.equal(await next.installAtStart(launch), false);
    assert.deepEqual(await readdir(dir), []);
  }
});
test("a refused request and a failed start leave a way to repeat", async (t) => {
  const { manager, response } = await fixture(t);
  const { fetch } = global;
  global.fetch = async () => new Response("", { status: 503 });
  await manager.check();
  assert.equal(manager.state.phase, "checkFailed");
  global.fetch = fetch;
  await manager.check();
  await manager.download();
  await manager.install(async () => {
    throw Error("Windows refused");
  });
  assert.equal(manager.state.phase, "installFailed");
  await manager.install(async () => false);
  assert.equal(manager.state.phase, "ready");
  assert.equal(response.requests.length, 2);
});
test("a waiting update gives way to a newer one only", async (t) => {
  const { manager, dir, response } = await fixture(t);
  manager.schedule(true);
  await settled(manager, "ready");
  for (const feed of [Buffer.from("broken"), envelope()]) {
    response.feed = feed;
    await manager.check();
    assert.equal(manager.state.phase, "ready");
    assert.equal(manager.state.version, "0.1.2-alpha");
  }
  const newest = Buffer.from("newer build");
  const hash = createHash("sha256").update(newest).digest("hex");
  response.data = newest;
  response.feed = envelope({
    version: "0.1.3-alpha",
    size: newest.length,
    sha256: hash,
  });
  await manager.check();
  assert.equal(manager.state.phase, "available");
  assert.equal(manager.state.version, "0.1.3-alpha");
  assert.deepEqual(await readdir(dir), []);
  await manager.download();
  assert.deepEqual((await readdir(dir)).sort(), [
    "hls-" + hash + ".exe",
    "pending.json",
  ]);
});
