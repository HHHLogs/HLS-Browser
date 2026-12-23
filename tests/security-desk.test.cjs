const test = require("node:test");
const assert = require("node:assert/strict");
const { SecurityDesk } = require("../dist/security-desk");
const { TrustGuard } = require("../dist/trust-guard");

const settle = () => new Promise(setImmediate);
const print = Array(32).fill("AB").join(":");
function desk(change = {}) {
  const page = {
    isDestroyed: () => false,
    isLoadingMainFrame: () => false,
    getURL: () => host.tabs.active.url,
    ...change.page,
  };
  const saved = [],
    choices = [];
  const trust = new TrustGuard({}, () => {});
  // Says "no" for a site whose certificate has not been seen yet.
  trust.protect = (site, on) => {
    choices.push([site, on]);
    return change.seen !== false;
  };
  const host = {
    sent: [],
    win: { isDestroyed: () => false },
    tabs: {
      active: { url: "https://bank.example/login", error: "", ...change.tab },
      current: page,
    },
    ctx: {
      incognito: false,
      trust,
      refused: new Set(["bank.example"]),
      profile: { schedule: () => saved.push("profile") },
      ...change.ctx,
    },
    securityOpen: false,
    tr: (text) => (text ? "<" + text + ">" : ""),
    openSecurity() {
      host.securityOpen = true;
    },
    send: (...message) => host.sent.push(message),
  };
  const windows = [host],
    copied = [],
    asked = [];
  const roots = {
    list: [],
    added: [],
    check: async () => {
      roots.list = [
        {
          name: "Home CA",
          store: "Root",
          machine: false,
          sha256: print,
          to: "2099-01-01T00:00:00.000Z",
        },
      ];
    },
    ...change.roots,
  };
  const it = new SecurityDesk(
    windows,
    roots,
    async (text) => void copied.push(text),
    async (w) => {
      asked.push(w);
      await change.meanwhile?.(host);
      return undefined;
    },
  );
  const run = (action, a, b) => it.command(action, host, a, b);
  const topics = () => host.sent.map(([topic]) => topic);
  return { it, host, windows, copied, asked, saved, choices, run, topics };
}

test("news of trust reach the windows of that profile only", () => {
  const { it, host, windows } = desk();
  const other = { ...host, ctx: { ...host.ctx }, sent: [] };
  other.send = (...message) => other.sent.push(message);
  windows.push(other);
  for (const kind of ["local", "changed", "blocked"])
    it.announce(host.ctx, { kind, host: "bank.example", root: "Home CA" });
  assert.equal(other.sent.length, 0);
  const texts = host.sent.map(([topic, text]) => topic + " " + text);
  assert.match(texts[0], /^notice <Сертификат сайта выдан центром/);
  assert.match(texts[1], /^notice <У защищённого сайта сменился центр/);
  assert.match(texts[2], /^notice <Соединение остановлено/);
  for (const text of texts) assert.match(text, />: bank\.example · Home CA$/);
});
test("new Windows roots are named in every window, briefly", () => {
  const { it, host } = desk();
  it.announceRoots([{ name: "One" }, { name: "Two" }]);
  assert.match(host.sent[0][1], /новый корневой сертификат>: One, Two$/);
  it.announceRoots([{ name: "x".repeat(900) }]);
  assert(host.sent[1][1].length < 300);
});
test("the panel is filled only while it is open", async () => {
  const { run, topics, asked, host } = desk({ tab: { stopped: 4 } });
  await run("securityRefresh");
  assert.deepEqual([topics(), asked.length], [[], 0]);
  await run("certificate");
  assert.deepEqual([topics(), asked.length], [["security"], 1]);
  const data = host.sent[0][1];
  assert.equal(data.stopped, 4);
  assert.equal(data.checked, false);
  assert.equal(data.site.host, "bank.example");
});
test("a page that is not a settled HTTPS page is not asked", async () => {
  for (const change of [
    { tab: { url: "http://bank.example/" } },
    { tab: { error: "net::ERR_CERT_DATE_INVALID" } },
    { page: { isLoadingMainFrame: () => true } },
    { page: { isDestroyed: () => true } },
    { page: { getURL: () => "https://elsewhere.example/" } },
  ]) {
    const { run, topics, asked } = desk(change);
    await run("certificate");
    assert.deepEqual([topics(), asked.length], [["security"], 0]);
  }
  const empty = desk();
  empty.host.tabs.current = undefined;
  await empty.run("certificate");
  assert.deepEqual([empty.topics(), empty.asked.length], [["security"], 0]);
});
test("a late answer never describes another page", async () => {
  for (const meanwhile of [
    (host) => (host.tabs.active = { url: "https://other.example/" }),
    (host) => (host.tabs.active.url = "https://other.example/"),
    (host) => (host.win.isDestroyed = () => true),
  ]) {
    const { run, topics } = desk({ meanwhile });
    await run("certificate");
    assert.deepEqual(topics(), []);
  }
});
test("Windows roots are read again and a failure is said", async () => {
  const good = desk();
  await good.run("authorities");
  await settle();
  assert.equal(good.host.sent.at(-1)[1].checked, true);
  const bad = desk({ roots: { check: () => Promise.reject(Error("no")) } });
  await bad.run("authorities");
  await settle();
  assert.deepEqual(
    bad.host.sent.find(([topic]) => topic === "notice"),
    ["notice", "Не удалось прочитать хранилище Windows"],
  );
});
test("only the site on screen can be protected, never from a private window", async () => {
  const { run, host, saved, choices } = desk();
  await run("protectSite", "other.example", true);
  assert.deepEqual([saved, host.ctx.refused.size], [[], 1]);
  await run("protectSite", "bank.example", true);
  assert.deepEqual([saved, host.ctx.refused.size], [["profile"], 0]);
  // Anything but a plain "yes" takes the protection away.
  await run("protectSite", "bank.example", "yes");
  assert.deepEqual(choices, [
    ["bank.example", true],
    ["bank.example", false],
  ]);

  const unseen = desk({ seen: false });
  await unseen.run("protectSite", "bank.example", true);
  assert.deepEqual([unseen.saved, unseen.host.ctx.refused.size], [[], 1]);

  const hidden = desk({ ctx: { incognito: true } });
  await hidden.run("protectSite", "bank.example", true);
  const blank = desk({ tab: { url: "" } });
  await blank.run("protectSite", undefined, true);
  assert.deepEqual([hidden.choices, blank.choices], [[], []]);
});
test("nothing but a full fingerprint gets into the clipboard", async () => {
  const { run, copied, topics } = desk();
  for (const text of [undefined, "", print + ":AB", print.toLowerCase(), "rm"])
    await run("copyFingerprint", text);
  assert.deepEqual([copied, topics()], [[], []]);
  await run("copyFingerprint", print);
  assert.deepEqual([copied, topics()], [[print], ["notice"]]);
  await run("somethingElse", print);
  assert.equal(copied.length, 1);
});
