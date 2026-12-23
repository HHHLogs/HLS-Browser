const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");
const { Diagnostics, Recovery } = require("../dist/connect");
const { Profile, change } = require("../dist/settings");
const { SmartAutoController } = require("../dist/smart-auto");
const { profilesFrom } = require("../dist/network-profile");
const { routeFor } = require("../dist/services");
const { ServiceMetrics } = require("../dist/service-metrics");
const { EventEmitter } = require("node:events");

const success = { dns: { ms: 12 }, https: { ms: 25, status: 200 } };
function pair(issue) {
  const one = issue
    ? { dns: { ms: 12, error: issue }, https: { ms: 33, error: issue } }
    : success;
  return { youtube: one, telegram: one };
}
function setup(sequence, ephemeral = false) {
  const profile = new Profile();
  Object.assign(profile.settings, {
    smartAuto: true,
    secureDns: true,
    dnsBackup: "Quad9",
  });
  const probes = [],
    applied = [],
    states = [];
  const session = {
    resolveProxy: async () => "DIRECT",
    fetch: async (url, opts) => {
      probes.push(url);
      assert.equal(opts.credentials, "omit");
      return new Response(
        Buffer.from(
          "000081800001000100000000076578616d706c6503636f6d0000010001c00c000100010000003c00045db8d822",
          "hex",
        ),
        { headers: { "content-type": "application/dns-message" } },
      );
    },
  };
  const mock = {
    reset() {
      this.results = {};
    },
    async check() {
      assert(sequence.length);
      this.results = sequence.shift();
    },
  };
  const c = new SmartAutoController(
    session,
    profile,
    mock,
    () => states.push(c.phase),
    ephemeral,
  );
  c.apply = (name) => applied.push(name);
  return { c, profile, applied, probes, states };
}
test("two failed pairs, approved DoH only, two successful verifications, single flight", async () => {
  const { c, profile, applied, probes, states } = setup([
    pair("dns"),
    pair("dns"),
    pair(),
    pair(),
  ]);
  await Promise.all([c.run(), c.run()]);
  assert.deepEqual(applied, ["Quad9"]);
  assert.equal(probes.length, 2);
  assert(probes.every((url) => new URL(url).host === "dns.quad9.net"));
  assert.equal(profile.settings.dnsProvider, "Quad9");
  assert.equal(profile.settings.dnsBackup, "Cloudflare");
  assert.equal(profile.networkProfiles[0].provider, "Quad9");
  assert.equal(c.phase, "Connected");
  assert(states.includes("Evaluating") && states.includes("Recovering"));
  assert.equal(c.pending, 0);
});
test("rollback on partial verification, no switch loop or leaked trial state", async () => {
  const { c, applied, profile } = setup([
    pair("dns"),
    pair("dns"),
    pair(),
    pair("tls"),
    pair("dns"),
  ]);
  await c.run();
  assert.equal(c.reason, "reverted");
  assert.deepEqual(c.diagnostics.results, {});
  await c.run();
  assert.deepEqual(applied, ["Quad9", "Cloudflare"]);
  assert.equal(c.trial, undefined);
  assert.equal(profile.settings.dnsProvider, "Cloudflare");
  assert.deepEqual(profile.networkProfiles, []);
});
test("network change cancels an in-flight provisional resolver and pending tasks", async () => {
  const { c, applied } = setup([pair("dns"), pair("dns")]);
  const check = c.diagnostics.check.bind(c.diagnostics);
  c.diagnostics.check = async () => {
    if (c.trial) c.signal(false);
    else await check();
  };
  await c.run();
  assert.deepEqual(applied, ["Quad9", "Cloudflare"]);
  assert.equal(c.reason, "offline");
  c.signal(true);
  assert.equal(c.pending, 1);
  c.dispose();
  assert.equal(c.pending, 0);
});
test("no DNS changes for TLS, proxy, mixed, HTTP, private or non-consented observations", async () => {
  for (const row of [
    pair("tls"),
    pair("proxy"),
    pair("blocked"),
    { ...pair(), youtube: pair("dns").youtube },
    pair("dns"),
    pair(),
  ]) {
    const priv =
      row.youtube.dns.error === "dns" && row.telegram.dns.error === "dns";
    const { c, probes, profile } = setup([row], priv);
    await c.run();
    assert.equal(probes.length, 0);
    if (priv) assert(!profile.networkProfiles.length);
  }
  const restricted = setup([pair("dns")]);
  restricted.profile.settings.dnsBackup = "";
  await restricted.c.run();
  assert(!restricted.probes.length);
  const demo = setup([pair()], true);
  await demo.c.run();
  assert(!demo.profile.networkProfiles.length);
  const pac = await routeFor(
    {
      resolveProxy: async (url) =>
        url.includes("youtube")
          ? "PROXY example.invalid:8080; DIRECT"
          : "DIRECT",
    },
    new AbortController().signal,
  );
  assert.equal(pac, "mixed");
});
test("validated profile survives restart without extra fields, size bounded and reset persistent", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hls-smart-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "profile.json");
  const p = new Profile(file);
  const good = {
    version: 1,
    provider: null,
    checkedAt: Date.now(),
    route: "direct",
    successes: 3,
    failures: 0,
    latencyMs: 10,
    url: "private-secret",
  };
  p.networkProfiles = [
    { ...good, version: 99 },
    { ...good, provider: "__proto__" },
    good,
  ];
  assert.equal(profilesFrom(Array(10).fill(good)).length, 5);
  change(p.settings, "dnsBackup", "__proto__");
  change(p.settings, "smartAuto", "true");
  assert.equal(p.settings.dnsBackup, "");
  assert.equal(p.settings.smartAuto, false);
  change(p.settings, "smartAuto", true);
  change(p.settings, "dnsBackup", "Google");
  await p.flush();
  assert(!(await readFile(file, "utf8")).includes("private-secret"));
  const restored = new Profile(file);
  await restored.load();
  assert.equal(restored.networkProfiles.length, 1);
  assert.equal(restored.settings.smartAuto, true);
  assert.equal(restored.settings.dnsBackup, "Google");
  restored.networkProfiles = [];
  await restored.flush();
  await p.load();
  assert(!p.networkProfiles.length);
});
test("Turbo uses the longer cooldown; disable and dispose clear all pending recovery", async () => {
  const { c, profile } = setup([pair()]);
  await c.run();
  c.lastAttempt = Date.now() - 120000;
  profile.settings.turboMode = true;
  c.failure("timeout");
  assert.equal(c.pending, 0);
  profile.settings.turboMode = false;
  c.lastFailure = 0;
  c.failure("transport");
  assert.equal(c.pending, 1);
  c.dispose();
  assert.equal(c.pending, 0);
  let count = 0;
  const retry = new Recovery(() => true, [5, 10], 20000);
  const run = (i) =>
    retry.schedule(1, "ERR_TIMED_OUT", i, () => {
      count++;
      run(i + 1);
    });
  run(0);
  // A busy computer may be late with the second attempt, never with a third.
  for (let i = 0; i < 500 && count < 2; i++) await pause(10);
  await pause(100);
  assert.equal(count, 2);
  assert.equal(retry.pending, 0);
});
test("media consent, AdBlock signal, throttled observer, errors and cleanup", async () => {
  let fail;
  const metrics = new ServiceMetrics({
    webRequest: { onCompleted() {}, onErrorOccurred: (_, cb) => (fail = cb) },
  });
  const scripts = [];
  const page = Object.assign(new EventEmitter(), {
    id: 2,
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    isCrashed: () => false,
    getURL: () => "https://www.youtube.com/",
    executeJavaScriptInIsolatedWorld: async (_, args) => {
      scripts.push(args[0].code);
      return { loadMs: 50 };
    },
  });
  metrics.bind(page);
  page.emit("did-start-navigation", { isMainFrame: true, url: page.getURL() });
  page.emit("dom-ready");
  assert(!scripts.length);
  const error = {
    error: "net::ERR_CONNECTION_CLOSED",
    resourceType: "media",
    webContentsId: 2,
    url: "https://video.googlevideo.com/?secret",
  };
  fail(error);
  assert.equal((await metrics.read(page)).mediaFailed, 0);
  metrics.configure(true, true, true);
  assert(scripts.at(-1).endsWith("(true)"));
  metrics.blocked(2);
  fail(error);
  const result = await metrics.read(page);
  assert.equal(result.mediaFailed, 1);
  assert.equal(result.mediaBlocked, 1);
  assert(!JSON.stringify(result).includes("secret"));
  metrics.configure(false, false, false);
  assert(scripts.at(-1).includes("hlsStop"));
  assert.equal(await metrics.read(page), undefined);
  page.emit("destroyed");
  metrics.dispose();
  assert.equal(fail, undefined);
});
test("local HTTP fixture: healthy, delayed, interrupted media and invalid TLS endpoint", async (t) => {
  let mode = "good";
  const server = require("node:http").createServer(async (req, res) => {
    if (mode === "slow") await pause(1300);
    if (mode === "media") {
      res.writeHead(200, { "Content-Length": 8192 });
      res.write(Buffer.alloc(1024));
      await pause(35);
      res.destroy();
      return;
    }
    if (mode === "low") {
      for (let i = 0; i < 4; i++) {
        res.write(Buffer.alloc(1024));
        await pause(40);
      }
    }
    res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const url = "http://127.0.0.1:" + server.address().port + "/";
  const d = new Diagnostics(
    {
      resolveHost: async () => ({ endpoints: [{}] }),
      fetch: (_, opts) =>
        fetch(
          mode === "tls" ? url.replace("http:", "https:") : url,
          opts,
        ).catch((e) => {
          if (e.cause?.code === "ERR_SSL_WRONG_VERSION_NUMBER")
            throw Error("net::ERR_SSL_PROTOCOL_ERROR");
          throw e;
        }),
    },
    // Long enough for a busy computer to answer the healthy request.
    1000,
  );
  await d.check();
  assert.equal(d.results.youtube.https.status, 200);
  mode = "slow";
  await d.check();
  assert.equal(d.results.youtube.https.error, "timeout");
  mode = "tls";
  await d.check();
  assert.equal(d.results.telegram.https.error, "tls");
  mode = "low";
  const start = performance.now();
  const body = await (await fetch(url)).arrayBuffer();
  assert.equal(body.byteLength, 4096);
  assert(performance.now() - start >= 120);
  mode = "media";
  await assert.rejects(async () => (await fetch(url)).arrayBuffer());
  mode = "good";
  await d.check();
  assert.equal(d.results.youtube.https.status, 200);
});
