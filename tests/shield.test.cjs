const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const {
  Shield,
  adRules,
  loadRules,
  loadShield,
  listed,
  protection,
  sameSite,
  withoutMarks,
  browserAgent,
  connection,
  dangerous,
} = require("../dist/shield");
const { compile, Rules } = require("../dist/filters");
const { localHost, LocalGuard } = require("../dist/local-network");

const page = "https://shop.example/catalog";
const prefs = { adblock: true, blockTrackers: true, blockCookies: true };
const ask = (url, extra = {}) => ({
  url,
  method: "GET",
  resourceType: "script",
  initiatorOrigin: "https://shop.example",
  top: page,
  ...extra,
});

test("addresses of this computer and of the home network are recognised", () => {
  for (const host of [
    "localhost",
    "LOCALHOST.",
    "app.localhost",
    "127.0.0.1",
    "127.255.0.9",
    "0.0.0.0",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "[::1]",
    "[::]",
    "[fe80::1]",
    "[fd00::5]",
    "[::ffff:127.0.0.1]",
    "[::ffff:192.168.0.1]",
    "[64:ff9b::7f00:1]",
    "router",
    "printer.local",
    "nas.lan",
    "box.home.arpa",
    "srv.internal",
  ])
    assert.equal(localHost(host), true, host);
  for (const host of [
    "example.org",
    "8.8.8.8",
    "172.32.0.1",
    "172.15.0.1",
    "192.169.0.1",
    "100.128.0.1",
    "11.0.0.1",
    "[2a02:6b8::1]",
    "[::ffff:8.8.8.8]",
    "localhost.example.org",
  ])
    assert.equal(localHost(host), false, host);
  assert.equal(localHost(""), false);
});
test("an internet page cannot reach local programs, in any way", async () => {
  const lookups = [];
  const guard = new LocalGuard(async (host) => {
    lookups.push(host);
    if (host === "broken.test") throw Error("offline");
    return host === "rebind.test"
      ? ["93.184.216.34", "127.0.0.1"]
      : ["93.184.216.34"];
  });
  const blocked = async (details) => guard.blocks(details);
  for (const resourceType of [
    "xhr",
    "webSocket",
    "image",
    "script",
    "subFrame",
    "ping",
    "other",
  ])
    assert.equal(
      await blocked(ask("http://127.0.0.1:8080/", { resourceType })),
      true,
      resourceType,
    );
  assert.equal(await blocked(ask("ws://localhost:5000/")), true);
  assert.equal(await blocked(ask("https://192.168.1.1/")), true);
  // Numbers in other notations are normalised by the URL parser.
  assert.equal(await blocked(ask("http://2130706433/")), true);
  assert.equal(await blocked(ask("http://0x7f.1/")), true);
  // Sandboxed frames and unknown senders are not trusted.
  assert.equal(
    await blocked(ask("http://127.0.0.1/", { initiatorOrigin: "null" })),
    true,
  );
  // A page opened by the user on this computer keeps working.
  assert.equal(
    await blocked(
      ask("http://127.0.0.1:81/", { initiatorOrigin: "http://localhost:3000" }),
    ),
    false,
  );
  // Requests of the browser itself and of installed extensions.
  assert.equal(
    await blocked(ask("http://127.0.0.1/", { initiatorOrigin: undefined })),
    false,
  );
  assert.equal(
    await blocked(
      ask("http://127.0.0.1/", {
        initiatorOrigin: "chrome-extension://" + "a".repeat(32),
      }),
    ),
    false,
  );
  // Following a link is the user's step; a hidden form post is not.
  assert.equal(
    await blocked(ask("http://192.168.1.1/", { resourceType: "mainFrame" })),
    false,
  );
  assert.equal(
    await blocked(
      ask("http://192.168.1.1/", { resourceType: "mainFrame", method: "POST" }),
    ),
    true,
  );
  assert.deepEqual(lookups, []);
  // A public name that suddenly points here.
  assert.equal(await blocked(ask("http://rebind.test/")), true);
  assert.equal(await blocked(ask("ws://rebind.test/")), true);
  assert.equal(await blocked(ask("http://public.test/")), false);
  assert.equal(await blocked(ask("http://broken.test/")), false);
  assert.equal(await blocked(ask("https://public.test/")), false);
  assert.equal(await blocked(ask("http://8.8.8.8/")), false);
  assert.deepEqual(lookups, [
    "rebind.test",
    "rebind.test",
    "public.test",
    "broken.test",
  ]);
  assert.equal(await blocked(ask("not a url")), false);
});

test.before(async () => {
  const dir = await mkdtemp(join(tmpdir(), "hls-shield-"));
  const write = (name, hosts) =>
    writeFile(join(dir, name + ".txt"), hosts.sort().join("\n"));
  await write("tracking", [
    "aaa.test",
    "counter.example",
    "google-analytics.com",
    "intranet",
    "mc.yandex.ru",
    "my.social.test",
    "zzz.test",
  ]);
  await write("phishing", ["bank-login.test", "evil.example"]);
  await write("ransomware", ["locker.test"]);
  await loadShield(dir);
  await rm(dir, { recursive: true });
});
test("lists cover subdomains but not similar names or parents", () => {
  for (const host of [
    "aaa.test",
    "zzz.test",
    "google-analytics.com",
    "www.google-analytics.com",
    "region1.google-analytics.com",
    "MC.yandex.ru.",
    "intranet",
  ])
    assert.equal(listed("tracking", host), true, host);
  for (const host of [
    "yandex.ru",
    "notgoogle-analytics.com",
    "google-analytics.com.example",
    "example",
    "",
    "com",
    // A one-word entry is this very name, not everything under it.
    "app.intranet",
  ])
    assert.equal(listed("tracking", host), false, host);
});
test("counters, advertising and dangerous sites are stopped, the site itself is not", () => {
  const s = new Shield();
  const reason = (url, extra, p = prefs) => s.decide(ask(url, extra), p);
  assert.equal(reason("https://mc.yandex.ru/metrika/tag.js"), "tracking");
  assert.equal(reason("wss://mc.yandex.ru/solid.ws"), "tracking");
  assert.equal(reason("https://www.google-analytics.com/a.js"), "tracking");
  assert.equal(reason("https://connect.facebook.net/fb.js"), "tracking");
  assert.equal(reason("https://ads.doubleclick.net/x"), "ads");
  assert.equal(reason("https://cdn.example/app.js"), undefined);
  assert.equal(
    reason("https://my.social.test/x.js", { top: "https://my.social.test/" }),
    undefined,
    "an opened site may load its own files",
  );
  assert.equal(
    reason("https://mc.yandex.ru/", { resourceType: "mainFrame" }),
    undefined,
    "the user opened the address",
  );
  // Reports about clicks and page leaving go to strangers only for tracking.
  assert.equal(
    reason("https://other.example/beacon", { resourceType: "ping" }),
    "tracking",
  );
  assert.equal(
    reason("https://api.shop.example/beacon", { resourceType: "ping" }),
    undefined,
  );
  // Dangerous sites are stopped everywhere, including the address bar.
  assert.equal(
    reason("https://www.evil.example/", { resourceType: "mainFrame" }),
    "phishing",
  );
  assert.equal(reason("https://locker.test/x"), "ransomware");
  const off = { adblock: false, blockTrackers: false, blockCookies: false };
  assert.equal(reason("https://mc.yandex.ru/tag.js", {}, off), undefined);
  assert.equal(reason("https://ads.doubleclick.net/x", {}, off), undefined);
  assert.equal(reason("https://evil.example/", {}, off), "phishing");
  assert.equal(reason("not a url"), undefined);
  assert.deepEqual(s.counts, {
    ads: 1,
    tracking: 5,
    phishing: 2,
    ransomware: 1,
    downloads: 0,
  });
  // The user may open a falsely listed site until the browser is closed.
  s.allow("https://evil.example/path");
  assert.equal(
    reason("https://evil.example/", { resourceType: "mainFrame" }),
    undefined,
  );
  assert.equal(reason("https://bank-login.test/"), "phishing");
});

test("fresh rules and lists work next to the shipped ones", async () => {
  const s = new Shield();
  const reason = (url, extra, p = prefs) => s.decide(ask(url, extra), p);
  const dir = await mkdtemp(join(tmpdir(), "hls-rules-"));
  const own = "https://shop.example/promo/1.js";
  assert.equal(reason(own), undefined);
  await writeFile(join(dir, "ads.bin"), compile(["||shop.example/promo/"]));
  await writeFile(join(dir, "privacy.bin"), compile(["||spy.example^"]));
  await loadRules(undefined, dir);
  assert.equal(reason(own), "ads");
  assert.equal(reason("https://a.spy.example/x"), "tracking");
  assert.equal(adRules().blocks(ask(own)), true);
  // Each switch controls its own list. A page itself always opens.
  assert.equal(reason(own, {}, { ...prefs, adblock: false }), undefined);
  assert.equal(
    reason("https://spy.example/x", {}, { ...prefs, blockTrackers: false }),
    undefined,
  );
  assert.equal(reason(own, { resourceType: "mainFrame" }), undefined);
  // What came from the disk of the user is not replaced by the shipped rules.
  protection.useRules("ads", new Rules(compile(["||new.example^"])));
  await loadRules(new Set(["ads", "privacy"]), join(dir, "missing"));
  assert.equal(reason(own), undefined);
  assert.equal(reason("https://new.example/x"), "ads");
  await assert.rejects(loadRules(undefined, join(dir, "missing")));
  // Fresh lists of dangerous sites add to the shipped ones.
  protection.useHosts("phishing", "fresh-scam.example\nother.example");
  protection.useHosts("malware", "virus.example");
  assert.equal(reason("https://www.fresh-scam.example/"), "phishing");
  assert.equal(reason("https://evil.example/"), "phishing");
  assert.equal(reason("https://virus.example/a"), "ransomware");
  assert.equal(s.download(["https://dl.virus.example/a.exe"]), true);
  protection.useRules("ads", new Rules(compile([])));
  protection.useRules("privacy", new Rules(compile([])));
  await rm(dir, { recursive: true });
});

test("the warning page names dangerous sites and only them", () => {
  assert.equal(dangerous("https://www.evil.example/pay"), true);
  assert.equal(dangerous("https://locker.test/"), true);
  // Advertising is unpleasant, not dangerous.
  assert.equal(dangerous("https://mc.yandex.ru/"), false);
  assert.equal(dangerous("https://shop.example/"), false);
  assert.equal(dangerous("not a url"), false);
});

test("a file is stopped when any address on its way is dangerous", () => {
  const s = new Shield();
  const from = (...urls) => s.download(urls);
  assert.equal(from("https://shop.example/a", "https://cdn.example/a"), false);
  // The list names evil.example, the file comes from its subdomain.
  assert.equal(
    from("https://shop.example/a", "https://dl.evil.example/a"),
    true,
  );
  assert.equal(from("https://locker.test/a", "https://cdn.example/a"), true);
  assert.equal(from("not a url"), false);
  assert.equal(s.counts.downloads, 2);
  // The owner has opened this site at their own risk.
  s.allow("https://dl.evil.example/");
  assert.equal(from("https://dl.evil.example/a"), false);
  assert.equal(s.counts.downloads, 2);
});
test("an address that imitates another alphabet is noticed", () => {
  const strange = (url) => connection(url)?.suspicious;
  assert.equal(strange("https://sbеrbank.ru/"), true, "Cyrillic е");
  assert.equal(strange("https://www.gοogle.com/"), true, "Greek ο");
  assert.equal(strange("https://sberbank.ru/"), false);
  assert.equal(strange("https://пример.рф/"), false);
  assert.equal(strange("https://почта.example.com/"), false);
  assert.equal(strange("file:///C:/a"), undefined);
  assert.equal(strange("nonsense"), undefined);
  assert.deepEqual(connection("http://a.example:8080/x?y"), {
    origin: "http://a.example:8080",
    https: false,
    suspicious: false,
  });
});

test("sites of one owner share a login, strangers do not", () => {
  const same = (a, b) => sameSite(a, b);
  assert.equal(same("www.shop.example", "api.shop.example"), true);
  assert.equal(same("a.co.uk", "b.co.uk"), false);
  assert.equal(same("a.shop.co.uk", "b.shop.co.uk"), true);
  assert.equal(same("one.com.ru", "two.com.ru"), false);
  assert.equal(same("a.github.io", "b.github.io"), false);
  assert.equal(same("127.0.0.1", "127.0.0.2"), false);
  assert.equal(same("127.0.0.1", "127.0.0.1"), true);
  assert.equal(same("www.youtube.com", "accounts.google.com"), true);
  assert.equal(same("www.tbank.ru", "api.tinkoff.ru"), true);
  assert.equal(same("mail.yandex.ru", "passport.ya.ru"), true);
  assert.equal(same("www.youtube.com", "www.tbank.ru"), false);
  assert.equal(same("shop.example", "facebook.com"), false);
});
test("cookies of strangers are neither sent nor stored", () => {
  const s = new Shield();
  const headers = { Accept: "*/*", cookie: "id=1", COOKIE: "x" };
  const sent = (details, p = prefs) => s.requestHeaders(details, headers, p);
  assert.deepEqual(sent(ask("https://facebook.com/like")), { Accept: "*/*" });
  assert.equal(sent(ask("https://api.shop.example/")), undefined);
  assert.equal(
    sent(ask("https://facebook.com/", { resourceType: "mainFrame" })),
    undefined,
  );
  assert.equal(
    sent(ask("https://facebook.com/"), { ...prefs, blockCookies: false }),
    undefined,
  );
  // The browser's own requests have no page.
  assert.equal(
    sent(ask("https://x.test/", { top: "", initiatorOrigin: undefined })),
    undefined,
  );
  // A service worker has no page either, but its site is known.
  assert.deepEqual(sent(ask("https://facebook.com/", { top: "" })), {
    Accept: "*/*",
  });
  assert.equal(
    s.requestHeaders(ask("https://facebook.com/"), { Accept: "*/*" }, prefs),
    undefined,
  );
  const answer = {
    "Content-Type": ["text/html"],
    "Set-Cookie": ["a=1; Secure", "b=2; Secure; Partitioned"],
  };
  assert.deepEqual(
    s.responseHeaders(ask("https://facebook.com/like"), answer, prefs),
    {
      "Content-Type": ["text/html"],
      "Set-Cookie": ["b=2; Secure; Partitioned"],
    },
  );
  assert.deepEqual(
    s.responseHeaders(
      ask("https://facebook.com/like"),
      { "set-cookie": ["a=1"] },
      prefs,
    ),
    {},
  );
  assert.equal(
    s.responseHeaders(ask("https://shop.example/"), answer, prefs),
    undefined,
  );
  assert.equal(
    s.responseHeaders(ask("https://facebook.com/"), { Server: ["x"] }, prefs),
    undefined,
  );
  assert.equal(
    s.responseHeaders(ask("https://x.test/"), undefined, prefs),
    undefined,
  );
});

test("only tracking marks are cut from links", () => {
  const cut = withoutMarks;
  assert.equal(
    cut(
      "https://shop.example/a?utm_source=x&id=5&yclid=1&ysclid=2&fbclid=3#top",
    ),
    "https://shop.example/a?id=5#top",
  );
  assert.equal(cut("https://shop.example/?gclid=1"), "https://shop.example/");
  for (const same of [
    "https://shop.example/a?id=5",
    "https://shop.example/a",
    "https://shop.example/a?q=a+b%20c&utm=1",
    "nonsense",
  ])
    assert.equal(cut(same), "", same);
  // The rest of the address keeps its exact spelling.
  assert.equal(
    cut("https://shop.example/a?q=a+b%20c&utm_medium=x&z"),
    "https://shop.example/a?q=a+b%20c&z",
  );
});
test("the browser introduces itself like any other Chrome", () => {
  assert.equal(
    browserAgent("156.0.8078.157"),
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36",
  );
});
