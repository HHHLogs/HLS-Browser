const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { X509Certificate } = require("node:crypto");
const authority = require("./local-authority.cjs");
const {
  describeChain,
  dateRu,
  lifetime,
  verdict,
} = require("../dist/cert-info");
const { TrustGuard } = require("../dist/trust-guard");
const { compareRoots, parseRoots } = require("../dist/windows-roots");

let pki, dir;
test.before(async () => {
  dir = await mkdtemp(join(tmpdir(), "hls-trust-"));
  pki = await authority(dir);
});
test.after(() => rm(dir, { recursive: true, force: true }));
const day = 86400000;

test("a chain is put in order, without duplicates, with readable details", () => {
  const { root, sub, site } = pki;
  const chain = describeChain([site.pem, root.pem, sub.pem, sub.pem]);
  assert.deepEqual(
    chain.map((c) => [c.role, c.name]),
    [
      ["site", "bank.test"],
      ["intermediate", "Test Sub CA"],
      ["root", "Test Root CA"],
    ],
  );
  const [leaf, , top] = chain;
  assert.equal(leaf.issuer, "Test Sub CA");
  assert.equal(leaf.sha256, new X509Certificate(site.pem).fingerprint256);
  assert.match(leaf.signature, /sha256/i);
  assert.match(leaf.key, /RSA 2048/);
  assert.equal(leaf.state, "valid");
  assert.equal(top.issuer, "Test Root CA");
  assert.deepEqual(describeChain([]), []);
  assert.deepEqual(describeChain(["garbage"]), []);
});
test("the right one of two intermediates with the same name is used", () => {
  const { root, sub, oldSub, site } = pki;
  assert.equal(
    new X509Certificate(sub.pem).subject,
    new X509Certificate(oldSub.pem).subject,
  );
  for (const order of [
    [site.pem, oldSub.pem, sub.pem, root.pem],
    [site.pem, sub.pem, oldSub.pem, root.pem],
  ]) {
    const chain = describeChain(order);
    assert.equal(chain[1].sha256, new X509Certificate(sub.pem).fingerprint256);
    assert.equal(chain.length, 3);
  }
});
test("lifetime states and Russian dates", () => {
  const from = Date.UTC(2026, 0, 1),
    to = Date.UTC(2027, 2, 6, 9, 5);
  assert.equal(lifetime(from, to, from - 1), "future");
  assert.equal(lifetime(from, to, from), "valid");
  assert.equal(lifetime(from, to, to - 91 * day), "valid");
  assert.equal(lifetime(from, to, to - 90 * day), "soon");
  assert.equal(lifetime(from, to, to), "expired");
  // A 90-day site certificate is not "about to expire" from its first day.
  const short = from + 90 * day;
  assert.equal(lifetime(from, short, from + day), "valid");
  assert.equal(lifetime(from, short, short - 5 * day), "soon");
  assert.match(dateRu(to), /^6 марта 2027/);
});
test("the verdict never calls an unverified or local chain simply safe", () => {
  assert.equal(verdict({ secure: false }), "plain");
  assert.equal(verdict({ secure: true, error: "ERR_CERT_REVOKED" }), "error");
  assert.equal(verdict({ secure: true }), "unknown");
  assert.equal(verdict({ secure: true, known: true }), "public");
  assert.equal(verdict({ secure: true, known: false }), "local");
  assert.equal(
    verdict({ secure: true, known: false, russian: true }),
    "russian",
  );
  assert.equal(verdict({ secure: true, known: true, russian: true }), "public");
});

function request(host, item, extra = {}) {
  return {
    hostname: host,
    errorCode: 0,
    isIssuedByKnownRoot: true,
    validatedCertificate: electron([item, pki.sub, pki.root]),
    ...extra,
  };
}
// Electron describes a chain through nested issuerCert objects.
function electron([first, ...rest]) {
  return {
    data: first.pem,
    fingerprint: "sha256/" + first.name,
    ...(rest.length ? { issuerCert: electron(rest) } : {}),
  };
}
test("Chromium's own answer is always kept for ordinary sites", () => {
  const events = [];
  const guard = new TrustGuard({}, (e) => events.push(e));
  assert.equal(guard.check(request("a.test", pki.site)), -3);
  for (const errorCode of [-200, -201, -202, -206, -213])
    assert.equal(
      guard.check(request("bad.test", pki.site, { errorCode })),
      -3,
      "an error stays an error",
    );
  assert.equal(guard.seen("a.test").known, true);
  assert.equal(guard.seen("a.test").root, "Test Root CA");
  assert.equal(guard.seen("bad.test"), undefined);
  assert.equal(guard.seen("a.test").chain.length, 3);
  assert.equal(guard.rejected("bad.test").length, 3);
  assert.equal(guard.rejected("a.test"), undefined);
  assert.deepEqual(events, []);
  // Broken input must not break the connection or change the answer.
  assert.equal(guard.check({ hostname: "x.test", errorCode: 0 }), -3);
  assert.equal(guard.check(undefined), -3);
});
test("a locally installed root is reported once, not for every site", () => {
  const events = [];
  const guard = new TrustGuard({}, (e) => events.push(e));
  const local = { isIssuedByKnownRoot: false };
  assert.equal(guard.check(request("a.test", pki.site, local)), -3);
  assert.equal(guard.check(request("b.test", pki.site, local)), -3);
  assert.deepEqual(events, [
    { kind: "local", host: "a.test", root: "Test Root CA" },
  ]);
  assert.equal(guard.seen("b.test").known, false);
});
test("a protected site refuses another local root but survives a normal change of issuer", () => {
  const events = [],
    guarded = {};
  const guard = new TrustGuard(guarded, (e) => events.push(e));
  guard.check(request("bank.test", pki.site));
  assert.equal(guard.protect("bank.test", true, 1000), true);
  assert.equal(guarded["bank.test"].local, undefined);
  // An antivirus, a corporate proxy or an attacker replaces the chain.
  const local = request("bank.test", pki.site, { isIssuedByKnownRoot: false });
  assert.equal(guard.check(local), -2);
  assert.deepEqual(events.at(-1), {
    kind: "blocked",
    host: "bank.test",
    root: "Test Root CA",
  });
  // Another public authority is normal: mention it, never block.
  const other = {
    hostname: "bank.test",
    errorCode: 0,
    isIssuedByKnownRoot: true,
    validatedCertificate: electron([pki.site, pki.otherRoot]),
  };
  assert.equal(guard.check(other), -3);
  assert.deepEqual(events.at(-1), {
    kind: "changed",
    host: "bank.test",
    root: "Other Root CA",
    before: "Test Root CA",
  });
  const count = events.length;
  assert.equal(guard.check(other), -3);
  assert.equal(events.length, count, "one message per change");
  // An error is never softened, even for a protected site.
  assert.equal(guard.check({ ...other, errorCode: -206 }), -3);
  assert.equal(guard.protect("bank.test", false), true);
  assert.deepEqual(guarded, {});
  assert.equal(guard.check(local), -3);
});
test("a site already using a local root is pinned to exactly that root", () => {
  const guarded = {};
  const guard = new TrustGuard(guarded, () => {});
  const own = request("bank.test", pki.site, { isIssuedByKnownRoot: false });
  guard.check(own);
  assert.equal(guard.protect("bank.test", true), true);
  assert.equal(
    guarded["bank.test"].local,
    new X509Certificate(pki.root.pem).fingerprint256,
  );
  assert.equal(guard.check(own), -3);
  const twin = {
    ...own,
    validatedCertificate: electron([pki.site, pki.sub, pki.twinRoot]),
  };
  assert.equal(
    new X509Certificate(pki.twinRoot.pem).subject,
    new X509Certificate(pki.root.pem).subject,
  );
  assert.equal(guard.check(twin), -2, "same name, different key");
});
test("protection needs a checked connection and covers subdomains", () => {
  const guarded = {};
  const guard = new TrustGuard(guarded, () => {});
  assert.equal(guard.protect("unknown.test", true), false);
  assert.deepEqual(guarded, {});
  guard.check(request("bank.test", pki.site));
  guard.protect("bank.test", true);
  assert.equal(guard.protects("bank.test"), true);
  assert.equal(guard.protects("online.bank.test"), true);
  assert.equal(guard.protects("notbank.test"), false);
  assert.equal(guard.protects("bank.test.evil"), false);
  assert.equal(
    guard.httpsOnly("http://online.bank.test/a?b=1"),
    "https://online.bank.test/a?b=1",
  );
  assert.equal(guard.httpsOnly("https://bank.test/"), "");
  assert.equal(guard.httpsOnly("http://other.test/"), "");
  assert.equal(
    guard.check(
      request("online.bank.test", pki.site, { isIssuedByKnownRoot: false }),
    ),
    -2,
  );
});
test("memory of visited sites is bounded and can be cleared", () => {
  const guard = new TrustGuard({}, () => {});
  for (let i = 0; i < 700; i++) guard.check(request(i + ".test", pki.site));
  assert.equal(guard.seen("0.test"), undefined);
  assert.ok(guard.seen("699.test"));
  guard.forget();
  assert.equal(guard.seen("699.test"), undefined);
});

test("new Windows roots are reported once and the first look is silent", () => {
  const line = (store, item) =>
    store + " " + new X509Certificate(item.pem).raw.toString("base64");
  const first = parseRoots(
    [line("Root", pki.root), line("Root", pki.root), "Root broken", ""].join(
      "\r\n",
    ),
  );
  assert.equal(first.length, 1);
  assert.equal(first[0].name, "Test Root CA");
  const start = compareRoots(undefined, first);
  assert.deepEqual(start.added, []);
  assert.deepEqual(start.known, [first[0].sha256]);
  const both = parseRoots(
    [line("Root", pki.root), line("Root", pki.otherRoot)].join("\n"),
  );
  const next = compareRoots(start.known, both);
  assert.deepEqual(
    next.added.map((r) => r.name),
    ["Other Root CA"],
  );
  assert.deepEqual(compareRoots(next.known, both).added, []);
  // A removed root that returns is new again.
  const removed = compareRoots(next.known, first);
  assert.deepEqual(removed.added, []);
  assert.equal(compareRoots(removed.known, both).added.length, 1);
});

test("only the ministry's own certificates pass as Russian Trusted", async (t) => {
  const line = (store, item) =>
    store + " " + new X509Certificate(item.pem).raw.toString("base64");
  const [real, twin] = await Promise.all([
    pki.issue("ministry", "Russian Trusted Root CA", "root"),
    pki.issue("ministryTwin", "Russian Trusted Root CA", "root"),
  ]);
  const [sub, twinSub] = await Promise.all([
    pki.issue("ministrySub", "Russian Trusted Sub CA", "sub", "ministry"),
    pki.issue("twinSub", "Russian Trusted Sub CA", "sub", "ministryTwin"),
  ]);
  const genuine = (...lines) =>
    parseRoots(lines.join("\n")).map((c) => c.genuine);
  // The names are right, the fingerprint of the root is not.
  assert.deepEqual(
    genuine(line("Root", real), line("CA", sub), line("Root", pki.root)),
    [false, false, undefined],
  );
  // From here on the first one plays the ministry.
  const info = require("../dist/cert-info"),
    { russianRoot } = info;
  t.after(() => (info.russianRoot = russianRoot));
  info.russianRoot = new X509Certificate(real.pem).fingerprint256;
  assert.deepEqual(
    genuine(
      line("Root", twin),
      line("CA", twinSub),
      line("Root", real),
      line("CA", sub),
    ),
    [false, false, true, true],
  );
  // Without the root nothing confirms its intermediate.
  assert.deepEqual(genuine(line("CA", sub)), [false]);
});
