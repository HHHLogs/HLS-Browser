const test = require("node:test");
const assert = require("node:assert/strict");
const { ListUpdates, hostTable } = require("../dist/list-updates");
const { lists, vital, vitalRequests } = require("../dist/list-sources");
const { compile, Rules } = require("../dist/filters");

const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
const hour = 3600_000;
const sources = {
  one: { kind: "rules", target: "ads", url: "https://a.test/one", least: 3 },
  two: { kind: "rules", target: "ads", url: "https://a.test/two", least: 1 },
  bad: {
    kind: "hosts",
    target: "phishing",
    url: "https://b.test/bad",
    least: 2,
  },
};
const answers = () => ({
  "https://a.test/one":
    "[Adblock Plus 2.0]\n||ads.example^\n||more.example^\n/banner/ad.",
  "https://a.test/two": "[Adblock Plus 2.0]\n||third.example^",
  "https://b.test/bad": "# title\n0.0.0.0 evil.example\n0.0.0.0 scam.example",
});
function setup(extra = {}) {
  const files = new Map();
  const used = [];
  const asked = [];
  const replies = answers();
  let time = 1_000_000_000_000;
  let shown = 0;
  const updates = new ListUpdates(
    {
      read: async (name) => files.get(name),
      write: async (name, data) => void files.set(name, data),
    },
    {
      fetch: async (url, signal) => {
        asked.push(url);
        assert.ok(signal instanceof AbortSignal);
        if (replies[url] instanceof Error) throw replies[url];
        return replies[url];
      },
      compile: async (texts) => compile(texts),
      open: (bytes) => new Rules(bytes),
      ...extra.tools,
    },
    {
      useRules: (target, rules) => used.push([target, rules]),
      useHosts: (target, hosts) => used.push([target, hosts]),
    },
    () => shown++,
    sources,
    () => time,
  );
  return {
    updates,
    files,
    used,
    asked,
    replies,
    pass: (ms) => (time += ms),
    time: () => time,
    shown: () => shown,
  };
}
const ad = { url: "https://ads.example/a.js", resourceType: "script" };

test("the real sources are complete and use encrypted addresses", () => {
  assert.deepEqual(
    [...new Set(Object.values(lists).map((s) => s.target))].sort(),
    ["ads", "malware", "phishing", "privacy"],
  );
  for (const { url, least } of Object.values(lists)) {
    assert.match(url, /^https:/);
    assert.ok(least > 100);
  }
  assert.ok(vital.length > 50);
  for (const [url, top] of vitalRequests)
    assert.ok(URL.canParse(url) && URL.canParse(top));
});

test("a list of sites is sorted and cannot close important sites", () => {
  const table = hostTable(
    [
      "# comment",
      "0.0.0.0 zeta.example",
      "127.0.0.1 alpha.example # note",
      "plain.example",
      "0.0.0.0 PLAIN.example",
      "0.0.0.0 localhost",
      "0.0.0.0 1.2.3.4",
      "0.0.0.0 bad_name.example/path",
      // The bank itself, everything above it, and a whole hosting.
      "0.0.0.0 online.sberbank.ru",
      "0.0.0.0 sberbank.ru",
      "0.0.0.0 gov.ru",
      "0.0.0.0 github.io",
      // Yet a listed site on that hosting, or a similar name, is stopped.
      "0.0.0.0 fake-bank.github.io",
      "0.0.0.0 online-sberbank.ru.example",
    ].join("\r\n"),
    2,
  );
  assert.deepEqual(table.split("\n"), [
    "alpha.example",
    "fake-bank.github.io",
    "online-sberbank.ru.example",
    "plain.example",
    "zeta.example",
  ]);
  assert.throws(() => hostTable("0.0.0.0 one.example", 2), /short/);
  assert.throws(() => hostTable("<html>Sign in to Wi-Fi</html>", 1), /short/);
});

test("fresh lists are checked, stored and used", async () => {
  const s = setup();
  await s.updates.check();
  assert.deepEqual(s.asked.sort(), Object.keys(answers()).sort());
  assert.deepEqual(s.used.map(([name]) => name).sort(), ["ads", "phishing"]);
  const [, rules] = s.used.find(([name]) => name === "ads");
  assert.equal(rules.blocks({ ...ad, top: "https://x.test/" }), true);
  assert.equal(
    rules.blocks({ ...ad, url: "https://third.example/", top: "" }),
    true,
  );
  assert.deepEqual(s.updates.state, { phase: "idle", time: s.time() });
  assert.ok(s.shown() >= 2);
  // The next start takes them from the disk and asks nobody.
  const next = setup();
  for (const [name, data] of s.files) next.files.set(name, data);
  assert.deepEqual([...(await next.updates.restore())].sort(), [
    "ads",
    "phishing",
  ]);
  assert.equal(next.used.length, 2);
  assert.equal(next.updates.state.time, s.time());
  assert.deepEqual(next.asked, []);
});

test("a wrong answer keeps the old lists", async () => {
  for (const [name, text] of [
    ["https://a.test/one", "<html>Sign in to Wi-Fi</html>"],
    ["https://a.test/one", "[Adblock Plus 2.0]\n||only.example^"],
    ["https://a.test/two", Error("offline")],
    // Closes the entrance to a bank.
    ["https://a.test/two", "[Adblock Plus 2.0]\n||sberbank.ru^"],
    ["https://a.test/two", "[Adblock Plus 2.0]\n/recaptcha/api.js"],
  ]) {
    const s = setup();
    s.replies[name] = text;
    await s.updates.check();
    // The other list does not suffer.
    assert.deepEqual(
      s.used.map(([target]) => target),
      ["phishing"],
      String(text),
    );
    assert.equal(s.files.has("ads"), false);
    assert.deepEqual(s.updates.state, { phase: "failed", time: 0 });
  }
});

test("damaged or missing files on the disk are ignored", async () => {
  const s = setup();
  assert.deepEqual([...(await s.updates.restore())], []);
  s.files.set("ads", new Uint8Array(50));
  s.files.set("phishing", Buffer.from("evil.example\nscam.example"));
  s.files.set("time", Buffer.from("not a number"));
  assert.deepEqual([...(await s.updates.restore())], ["phishing"]);
  assert.equal(s.updates.state.time, 0);
  s.files.set("phishing", Buffer.from("one.example"));
  assert.deepEqual([...(await s.updates.restore())], []);
  // A date from the future, after a wrong clock, would stop all updates.
  s.files.set("time", Buffer.from(String(s.time() + 48 * hour)));
  await s.updates.restore();
  assert.equal(s.updates.state.time, 0);
});

test("lists are refreshed once a day, sooner after a failure", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const s = setup();
  const settle = async () => {
    for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  };
  const wait = async (ms) => {
    s.pass(ms);
    t.mock.timers.tick(ms);
    await settle();
  };
  s.updates.schedule(false);
  await wait(5 * hour);
  assert.equal(s.asked.length, 0);
  s.updates.schedule(true);
  // Not at once: the first pages matter more.
  await settle();
  assert.equal(s.asked.length, 0);
  await wait(60_000);
  assert.equal(s.asked.length, 3);
  for (let i = 0; i < 23; i++) await wait(hour);
  assert.equal(s.asked.length, 3);
  s.replies["https://a.test/two"] = Error("offline");
  await wait(hour);
  await wait(hour);
  assert.equal(s.asked.length, 9);
  s.replies["https://a.test/two"] = answers()["https://a.test/two"];
  await wait(hour);
  await wait(hour);
  assert.equal(s.asked.length, 12);
  s.updates.schedule(false);
  await wait(48 * hour);
  assert.equal(s.asked.length, 12);
});

test("a full disk does not lose the lists of this session", async () => {
  const files = new Map();
  const used = [];
  let broken = "time";
  const updates = new ListUpdates(
    {
      read: async () => {
        throw Error("no access");
      },
      write: async (name, data) => {
        if (name === broken) throw Error("no space");
        files.set(name, data);
      },
    },
    {
      fetch: async (url) => answers()[url],
      compile: async (texts) => compile(texts),
      open: (bytes) => new Rules(bytes),
    },
    { useRules: (t) => used.push(t), useHosts: (t) => used.push(t) },
    () => {},
    sources,
  );
  assert.deepEqual([...(await updates.restore())], []);
  await updates.check();
  assert.deepEqual(used.sort(), ["ads", "phishing"]);
  assert.equal(updates.state.phase, "idle");
  assert.ok(Math.abs(updates.state.time - Date.now()) < 60_000);
  broken = "ads";
  await updates.check();
  assert.equal(updates.state.phase, "failed");
});

test("two checks never run together and closing stops them", async () => {
  let release;
  const s = setup({
    tools: {
      fetch: (url, signal) =>
        new Promise((resolve, reject) => {
          release ??= () => resolve("");
          signal.addEventListener("abort", () => reject(Error("aborted")));
        }),
    },
  });
  const first = s.updates.check();
  assert.equal(s.updates.state.phase, "checking");
  await s.updates.check();
  s.updates.stop();
  await first;
  assert.deepEqual(s.used, []);
  assert.equal(s.files.size, 0);
  s.updates.schedule(true);
  await s.updates.check();
  assert.deepEqual(s.used, []);
});
