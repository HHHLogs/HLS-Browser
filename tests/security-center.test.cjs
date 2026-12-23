const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { mkdtemp, readFile, rm, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const {
  readTransport,
  siteReport,
  storeReport,
} = require("../dist/security-center");
const { RootWatch } = require("../dist/root-watch");
const { russianRoot } = require("../dist/cert-info");
const { connectionLabel, explain } = require("../dist/security");
const en = require("../ui/en.json");
const { guarded } = require("../dist/profile-data");

function page({ attached = false, answer, fail } = {}) {
  const log = [];
  const debug = Object.assign(new EventEmitter(), {
    isAttached: () => attached,
    attach() {
      if (fail === "attach") throw Error("busy");
      attached = true;
      log.push("attach");
    },
    detach() {
      attached = false;
      log.push("detach");
    },
    async sendCommand(method, params) {
      if (fail === "command") throw Error("gone");
      log.push(method);
      if (method === "Page.getFrameTree")
        return { frameTree: { frame: { id: "F" } } };
      if (method === "Page.createIsolatedWorld")
        return { executionContextId: 7 };
      if (method === "Runtime.evaluate") {
        assert.equal(params.contextId, 7);
        assert.match(params.expression, /"https:\/\/bank\.example\/".*HEAD/);
        for (const data of answer ?? []) debug.emit("message", {}, "x", data);
      }
    },
  });
  return {
    debugger: debug,
    getURL: () => "https://bank.example/login?next=1",
    isDestroyed: () => fail === "destroyed",
    log,
  };
}
const site = "https://bank.example/";

test("transport details are read once and the page is released", async () => {
  const p = page({
    answer: [
      { timestamp: 1 },
      { response: { url: "https://cdn.example/", securityDetails: {} } },
      { response: { url: site } },
      {
        response: {
          url: site,
          securityDetails: {
            protocol: "TLS 1.3",
            cipher: "AES_128_GCM",
            keyExchange: "",
            keyExchangeGroup: "X25519",
          },
        },
      },
    ],
  });
  assert.deepEqual(await readTransport(p), {
    protocol: "TLS 1.3",
    cipher: "AES_128_GCM",
    keyExchange: "X25519",
  });
  assert.equal(p.log[0], "attach");
  assert.equal(p.log.at(-1), "detach");
  assert.equal(p.debugger.listenerCount("message"), 0);
});
test("QUIC and a redirecting front page are understood", async () => {
  const securityDetails = { protocol: "QUIC", keyExchange: "ECDHE" };
  const p = page({
    answer: [{ redirectResponse: { url: site, securityDetails } }],
  });
  assert.deepEqual(await readTransport(p), {
    protocol: "TLS 1.3 (QUIC)",
    cipher: "",
    keyExchange: "ECDHE",
  });
  const empty = page({
    answer: [{ response: { url: site, securityDetails: {} } }],
  });
  assert.deepEqual(await readTransport(empty), {
    protocol: "",
    cipher: "",
    keyExchange: "",
  });
});
test("a page without an answer, in use or gone never blocks the panel", async () => {
  const silent = page();
  assert.equal(await readTransport(silent, 5), undefined);
  assert.equal(silent.log.at(-1), "detach");
  const developer = page({ attached: true });
  assert.equal(await readTransport(developer), undefined);
  assert.deepEqual(developer.log, []);
  for (const fail of ["attach", "command", "destroyed"])
    assert.equal(await readTransport(page({ fail }), 5), undefined);
});

const trust = (seen, on = false) => ({
  seen: () => seen,
  protects: () => on,
  rejected: () => undefined,
});
test("the report never claims more than was checked", () => {
  const good = { root: "ISRG Root X1", sha256: "x", known: true };
  const url = "https://bank.example/";
  assert.equal(
    siteReport({ url: "", error: "" }, undefined, trust(), true),
    undefined,
  );
  const plain = siteReport(
    { url: "http://bank.example/", error: "" },
    undefined,
    trust(good),
    true,
  );
  assert.equal(plain.verdict, "plain");
  assert.equal(plain.protectable, false);
  const open = siteReport({ url, error: "" }, undefined, trust(good), true);
  assert.equal(open.verdict, "public");
  assert.equal(open.root, "ISRG Root X1");
  assert.equal(open.protectable, true);
  assert.equal(open.transport, undefined);
  assert.equal(
    siteReport({ url, error: "" }, undefined, trust(good), false).protectable,
    false,
  );
  const unchecked = siteReport({ url, error: "" }, undefined, trust(), true);
  assert.equal(unchecked.verdict, "unknown");
  assert.equal(unchecked.protectable, false);
  const failed = siteReport(
    { url, error: "ERR_CERT_DATE_INVALID" },
    { protocol: "TLS 1.3", cipher: "", keyExchange: "" },
    trust(good, true),
    true,
  );
  assert.equal(failed.verdict, "error");
  assert.deepEqual(failed.chain, []);
  assert.equal(failed.transport, undefined);
  // Protection of a site that no longer opens can still be switched off.
  assert.equal(failed.protectable, true);
  const russian = { root: "Russian Trusted Root CA", known: false };
  assert.equal(
    siteReport(
      { url, error: "" },
      undefined,
      trust({ ...russian, sha256: russianRoot }),
      true,
    ).verdict,
    "russian",
  );
  assert.equal(
    siteReport(
      { url, error: "" },
      undefined,
      trust({ ...russian, sha256: "AA" }),
      true,
    ).verdict,
    "local",
  );
});
test("Windows certificates are ordered by urgency", () => {
  const item = (sha256, state, to, extra) => ({
    sha256,
    state,
    to,
    store: "Root",
    ...extra,
  });
  const report = storeReport(
    [
      item("a", "valid", 9, { genuine: true }),
      item("b", "valid", 5, { genuine: true, store: "CA" }),
      item("c", "expired", 1, { genuine: false }),
      item("d", "valid", 3),
    ],
    ["d"],
  );
  assert.deepEqual(
    report.russian.map((c) => c.sha256),
    ["c", "b", "a"],
  );
  assert.deepEqual(
    report.added.map((c) => c.sha256),
    ["d"],
  );
  assert.equal(report.total, 3);
});
test("every common failure is explained in words", () => {
  for (const code of [
    "ERR_CERT_DATE_INVALID",
    "ERR_CERT_COMMON_NAME_INVALID",
    "ERR_CERT_AUTHORITY_INVALID",
    "ERR_CERT_REVOKED",
    "ERR_CERT_WEAK_KEY",
    "ERR_SSL_PROTOCOL_ERROR",
    "ERR_NAME_NOT_RESOLVED",
    "ERR_CONNECTION_TIMED_OUT",
    "ERR_CONNECTION_REFUSED",
    "ERR_INTERNET_DISCONNECTED",
    "ERR_PROXY_CONNECTION_FAILED",
  ]) {
    assert.match(explain(code), /[а-я]/, code);
    assert.ok(en[explain(code)], "translated: " + code);
  }
  assert.match(explain("-201"), /Срок/);
  assert.equal(explain("ERR_FAILED"), "");
});
test("the address label names who vouches for the site", () => {
  const label = (seen) =>
    connectionLabel("https://a.example/", "", false, true, seen);
  assert.equal(label(), "HTTPS");
  assert.equal(label({ known: true, sha256: "x" }), "HTTPS");
  assert.equal(label({ known: false, sha256: "x" }), "HTTPS · свой ЦС");
  assert.equal(
    label({ known: false, sha256: russianRoot }),
    "HTTPS · Минцифры",
  );
});
test("protected sites survive a damaged profile", () => {
  const print = Array(32).fill("AB").join(":");
  assert.deepEqual(
    guarded({
      "bank.example": { root: "Root", since: 5, local: print },
      "mail.example": { root: "Root", since: "x", local: "short" },
      "not a host": { root: "Root" },
      "empty.example": { root: 1 },
      "null.example": null,
    }),
    {
      "bank.example": { root: "Root", since: 5, local: print },
      "mail.example": { root: "Root", since: 0 },
    },
  );
  assert.deepEqual(guarded(undefined), {});
});

const root = (sha256, name = sha256) => ({ sha256, name, store: "Root" });
test("a new Windows root is announced once, across restarts too", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hls-roots-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "roots.json"),
    told = [];
  let list = [root("a")],
    reads = 0;
  const store = {
    read: async () => {
      reads++;
      return list;
    },
  };
  const watch = new RootWatch(file, store, (fresh) =>
    told.push(fresh.map((c) => c.sha256)),
  );
  await Promise.all([watch.check(), watch.check()]);
  assert.equal(reads, 1);
  assert.deepEqual(told, []);
  list = [root("a"), root("b")];
  await watch.check();
  await watch.check();
  assert.deepEqual(told, [["b"]]);
  assert.deepEqual(watch.added, ["b"]);
  const restarted = new RootWatch(file, store, (fresh) => told.push(fresh));
  await restarted.check();
  assert.equal(told.length, 1);
  // An empty answer means a failed read, not removed certificates.
  list = [];
  await restarted.check();
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), ["a", "b"]);
  // A damaged file starts over silently.
  for (const text of ["{", "{}"]) {
    await writeFile(file, text);
    list = [root("a"), root("c")];
    await restarted.check();
    assert.equal(told.length, 1);
  }
});
test("the schedule survives a failed check and stops on request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(console, "warn", () => {});
  const settle = () => new Promise((r) => setImmediate(r));
  let reads = 0;
  const watch = new RootWatch(
    join(tmpdir(), "hls-unused.json"),
    {
      read: async () => {
        reads++;
        throw Error("PowerShell is blocked");
      },
    },
    () => assert.fail(),
  );
  // After a failure the short pause counts, not the ordinary one.
  watch.start(10, 5000, 100);
  t.mock.timers.tick(10);
  await settle();
  assert.equal(reads, 1);
  t.mock.timers.tick(100);
  await settle();
  assert.equal(reads, 2);
  watch.stop();
  t.mock.timers.tick(10000);
  await settle();
  assert.equal(reads, 2);
});
