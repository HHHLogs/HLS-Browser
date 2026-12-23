const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
const { EventEmitter } = require("node:events");
const {
  category,
  Diagnostics,
  providers,
  serviceFor,
  resolverOptions,
  Recovery,
} = require("../dist/connect");
const { Profile, change } = require("../dist/settings");
const { ServiceMetrics } = require("../dist/service-metrics");

test("resolver is off or strict only, provider allowlist, no automatic fallback", () => {
  const p = new Profile();
  // Encryption waits for the first answer of a service.
  assert.equal(resolverOptions(p.settings).secureDnsMode, "off");
  assert.equal(p.settings.dnsChosen, false);
  change(p.settings, "secureDns", true);
  for (const name of Object.keys(providers)) {
    change(p.settings, "dnsProvider", name);
    const options = resolverOptions(p.settings);
    assert.equal(options.secureDnsMode, "secure");
    assert.deepEqual(options.secureDnsServers, [providers[name]]);
    for (const invalid of [
      "https://invalid.example",
      "toString",
      "__proto__",
      1,
    ])
      change(p.settings, "dnsProvider", invalid);
    assert.equal(p.settings.dnsProvider, name);
  }
  change(p.settings, "secureDns", "false");
  assert.equal(p.settings.secureDns, true);
  change(p.settings, "autoRecover", false);
  assert.equal(p.settings.autoRecover, false);
});

test("fixed probes omit cookies, redirects, URLs and tokens in results, skip cache and deduplicate clicks", async () => {
  const calls = [],
    dns = [];
  const d = new Diagnostics({
    resolveHost: async (host, options) => {
      dns.push({ host, options });
      if (host === "web.telegram.org")
        throw Error("ERR_NAME_NOT_RESOLVED secret");
      return { endpoints: [{}] };
    },
    fetch: async (url, opts) => {
      calls.push({ url, opts });
      if (url.includes("youtube"))
        throw Error("net::ERR_CERT_DATE_INVALID secret");
      return { status: 503 };
    },
  });
  await Promise.all([d.check(), d.check()]);
  assert.deepEqual(
    calls.map((x) => x.url),
    ["https://www.youtube.com/", "https://web.telegram.org/"],
  );
  for (const c of calls) {
    assert.equal(c.opts.credentials, "omit");
    assert.equal(c.opts.redirect, "manual");
    assert.equal(c.opts.method, "HEAD");
    assert.equal(c.opts.cache, "no-store");
  }
  assert.equal(dns.length, 2);
  for (const c of dns)
    assert.deepEqual(c.options, {
      cacheUsage: "disallowed",
      secureDnsPolicy: "allow",
    });
  assert.equal(d.results.telegram.dns.error, "dns");
  assert.equal(d.results.telegram.https.status, 503);
  assert.equal(d.results.youtube.https.error, "tls");
  assert.equal(d.results.youtube.dns.error, undefined);
  assert(!JSON.stringify(d.results).includes("secret"));
  assert(d.checkedAt && !d.busy);
});

test("deadline, abort and resolver switch do not leak stale results", async () => {
  const hang = () => new Promise(() => {});
  const d = new Diagnostics({ resolveHost: hang, fetch: hang }, 15);
  const pending = d.check();
  d.reset();
  await pending;
  assert.deepEqual(d.results, {});
  await d.check();
  assert.equal(d.results.telegram.dns.error, "timeout");
  assert.equal(d.results.youtube.https.error, "timeout");
});
test("recovery offline queue is bounded and does not retry certificate, blocked or permanent errors", (t) => {
  // A controlled clock: a busy computer must not expire the queue early.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const pause = (ms) => t.mock.timers.tick(ms);
  let online = false,
    retried = 0;
  const q = new Recovery(() => online, [5, 15], 180);
  const retry = () => retried++;
  for (const [i, code] of [
    "ERR_CERT_AUTHORITY_INVALID",
    "ERR_BLOCKED_BY_CLIENT",
    "ERR_ABORTED",
    "ERR_SSL_PROTOCOL_ERROR",
    "ERR_CONNECTION_REFUSED",
    "ERR_TUNNEL_CONNECTION_FAILED",
  ].entries())
    q.schedule(i + 10, code, 0, retry);
  assert.equal(category("net::ERR_TUNNEL_CONNECTION_FAILED"), "proxy");
  q.schedule(1, "ERR_INTERNET_DISCONNECTED", 0, retry);
  q.schedule(2, "ERR_CONNECTION_RESET", 1, retry);
  q.schedule(3, "ERR_TIMED_OUT", 2, retry);
  q.cancel(2);
  pause(20);
  assert.equal(retried, 0);
  online = true;
  q.connection();
  pause(35);
  assert.equal(retried, 1);
  q.connection(true);
  q.schedule(4, "ERR_NETWORK_CHANGED", 0, retry);
  pause(15);
  assert.equal(retried, 1);
  q.connection();
  pause(15);
  assert.equal(retried, 2);
  q.schedule(5, "ERR_NAME_NOT_RESOLVED", 0, retry);
  q.cancel();
  pause(15);
  assert.equal(retried, 2);
});
test("isolated, aggregate service counters, no access to chat or authorization data", async () => {
  assert.equal(serviceFor("https://www.youtube.com/watch?v=test"), "youtube");
  assert.equal(serviceFor("https://web.telegram.org.evil.invalid/"), undefined);
  assert.equal(serviceFor("http://web.telegram.org"), undefined);
  let fail, end;
  const metrics = new ServiceMetrics({
    webRequest: {
      onCompleted: (f, cb) => (end = cb),
      onErrorOccurred: (f, cb) => (fail = cb),
    },
  });
  const p = Object.assign(new EventEmitter(), {
    id: 1,
    getURL: () => "https://web.telegram.org/",
    isCrashed: () => false,
    isLoadingMainFrame: () => false,
    executeJavaScriptInIsolatedWorld: async () => ({ loadMs: 130 }),
  });
  metrics.bind(p);
  p.emit("did-start-navigation", { isMainFrame: true, url: p.getURL() });
  const event = {
    webContentsId: 1,
    resourceType: "webSocket",
    url: "wss://web.telegram.org/?secret",
    requestHeaders: { Authorization: "secret" },
  };
  fail({ ...event, error: "net::ERR_CONNECTION_RESET" });
  fail({ ...event, error: "net::ERR_ABORTED" });
  fail({ ...event, error: "net::ERR_BLOCKED_BY_CLIENT" });
  fail({ ...event, webContentsId: 3, error: "net::ERR_CONNECTION_RESET" });
  end({ ...event, statusCode: 101 });
  end({ ...event, resourceType: "xhr", statusCode: 502 });
  const result = await metrics.read(p);
  assert.equal(result.errors, 1);
  assert.equal(result.wsOpened, 1);
  assert.equal(result.wsErrors, 1);
  assert(result.wsRecoveryMs >= 0);
  assert.equal(result.httpErrors, 1);
  assert(!JSON.stringify(result).includes("secret"));
  p.emit("destroyed");
  assert.equal(await metrics.read(p), undefined);
  metrics.dispose();
});

const { ResolverChecks, providerGroups } = require("../dist/resolvers");
const answer = Buffer.from(
  "000081800001000100000000076578616d706c6503636f6d0000010001c00c000100010000003c00045db8d822",
  "hex",
);
const dnsReply = (body) =>
  new Response(body, {
    headers: { "Content-Type": "application/dns-message" },
  });
test("the catalog contains distinct HTTPS templates, probes use matching DNS questions and bounded concurrency", async () => {
  const names = providerGroups.flatMap((g) => g.names);
  assert.deepEqual(names, Object.keys(providers));
  assert.equal(new Set(Object.values(providers)).size, 27);
  const calls = [];
  let active = 0,
    peak = 0;
  const checks = new ResolverChecks(
    {
      fetch: async (url, options) => {
        active++;
        peak = Math.max(peak, active);
        calls.push({ url, options });
        await pause(2);
        active--;
        return dnsReply(answer);
      },
    },
    () => {},
  );
  await Promise.all([checks.run(), checks.run()]);
  assert.equal(peak, 4);
  assert.equal(calls.length, names.length);
  for (const { url, options } of calls) {
    const endpoint = new URL(url);
    assert.equal(endpoint.protocol, "https:");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.cache, "no-store");
    assert.equal(options.headers.Accept, "application/dns-message");
    const bytes =
      options.method === "GET"
        ? Buffer.from(endpoint.searchParams.get("dns"), "base64url")
        : Buffer.from(options.body);
    assert.equal(
      bytes.toString("hex"),
      "000001000001000000000000076578616d706c6503636f6d0000010001",
    );
  }
  const { timings, running } = checks.state();
  assert(!running);
  for (const name of names) assert(Number.isFinite(timings[name]));
});
test("only verified DoH answers count, not HTTP 200, login screens or invalid replies", async () => {
  const invalid = [
    new Response("login"),
    dnsReply(answer.subarray(0, 20)),
    dnsReply(Buffer.alloc(4097)),
  ];
  for (const [index, byte] of [
    [3, 0x83],
    [13, 0x41],
    [41, 0],
    [0, 1],
    [32, 28],
  ]) {
    const altered = Buffer.from(answer);
    altered[index] = byte;
    invalid.push(dnsReply(altered));
  }
  const n = invalid.length;
  const checks = new ResolverChecks(
    { fetch: async () => invalid.shift() ?? dnsReply(answer) },
    () => {},
  );
  await checks.run();
  assert.equal(
    Object.values(checks.state().timings).filter((t) => t === null).length,
    n,
  );
});
test("cancellation aborts in-flight requests and stops queued probes", async () => {
  const signals = [];
  const checks = new ResolverChecks(
    {
      fetch: (_url, { signal }) =>
        new Promise((_, reject) => {
          signals.push(signal);
          signal.addEventListener("abort", () => reject(Error("cancelled")), {
            once: true,
          });
        }),
    },
    () => {},
  );
  const complete = checks.run();
  checks.stop(true);
  await complete;
  assert.equal(signals.length, 4);
  assert(signals.every((s) => s.aborted));
  assert.deepEqual(checks.state(), { running: false, timings: {} });
});
