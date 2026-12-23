const test = require("node:test");
const assert = require("node:assert/strict");
const { DnsGuard } = require("../dist/dns-guard");

function setup(answers, settings = {}, online = true) {
  const steps = [];
  const own = {
    secureDns: false,
    dnsProvider: "Cloudflare",
    dnsChosen: false,
    ...settings,
  };
  const guard = new DnsGuard(own, {
    online: () => online,
    check: async (name) => {
      steps.push("check " + name);
      const answer = answers[name];
      return typeof answer === "function" ? answer(own) : !!answer;
    },
    apply: (name) => steps.push("apply " + (name ?? "system")),
    lost: () => steps.push("lost"),
  });
  return { guard, steps, own };
}

test("the first service that answers is used, and others learn nothing", async () => {
  const usual = setup({ Cloudflare: true, Quad9: true });
  await usual.guard.review();
  assert.deepEqual(usual.steps, ["check Cloudflare", "apply Cloudflare"]);
  assert.equal(usual.own.secureDns, true);
  assert.equal(usual.guard.active, true);
  const blocked = setup({ Quad9: true });
  await blocked.guard.review();
  assert.deepEqual(blocked.steps, [
    "check Cloudflare",
    "check Quad9",
    "apply Quad9",
  ]);
  assert.equal(blocked.own.dnsProvider, "Quad9");
});
test("without an answer the system goes on resolving names", async () => {
  const { guard, steps, own } = setup({});
  await guard.review();
  assert(steps.length > 2 && steps.every((s) => s.startsWith("check ")));
  assert.equal(own.secureDns, false);
  assert.equal(own.dnsProvider, "Cloudflare");
  assert.equal(guard.active, false);
});
test("a working service stays, one lost answer is not a failure", async () => {
  const fine = setup(
    { Quad9: true },
    { secureDns: true, dnsProvider: "Quad9" },
  );
  await fine.guard.review();
  assert.deepEqual(fine.steps, ["check Quad9"]);
  let count = 0;
  const shaky = setup({ Cloudflare: () => ++count > 1 }, { secureDns: true });
  await shaky.guard.review();
  assert.deepEqual(shaky.steps, ["check Cloudflare", "check Cloudflare"]);
  assert.equal(shaky.own.secureDns, true);
});
test("a service that stopped answering is replaced, or the user is told", async () => {
  const other = setup({ Quad9: true }, { secureDns: true });
  await other.guard.review();
  // The names of the other services are resolved by the system.
  assert.deepEqual(other.steps, [
    "check Cloudflare",
    "check Cloudflare",
    "apply system",
    "check Quad9",
    "apply Quad9",
  ]);
  const none = setup({}, { secureDns: true });
  await none.guard.review();
  assert.equal(none.steps.at(-1), "lost");
  assert.equal(none.own.secureDns, false);
});
test("the choice of the user is never changed", async () => {
  for (const secureDns of [true, false]) {
    const { guard, steps, own } = setup({}, { secureDns, dnsChosen: true });
    await guard.review();
    assert.deepEqual(steps, []);
    assert.equal(own.secureDns, secureDns);
    assert.equal(guard.active, secureDns);
  }
  // Also when it is made during the check.
  const late = setup({
    Cloudflare: (own) => (own.dnsChosen = true),
  });
  await late.guard.review();
  assert.deepEqual(late.steps, ["check Cloudflare"]);
  const lateOff = setup(
    { Cloudflare: (own) => ((own.dnsChosen = true), false) },
    { secureDns: true },
  );
  await lateOff.guard.review();
  assert.equal(lateOff.own.secureDns, true);
  assert(!lateOff.steps.includes("apply system"));
});
test("nothing is checked offline, and two reviews are one", async () => {
  const offline = setup({}, { secureDns: true }, false);
  await offline.guard.review();
  assert.deepEqual(offline.steps, []);
  assert.equal(offline.own.secureDns, true);
  const twice = setup({ Cloudflare: true });
  await Promise.all([twice.guard.review(), twice.guard.review()]);
  assert.deepEqual(twice.steps, ["check Cloudflare", "apply Cloudflare"]);
  await twice.guard.review();
  assert.equal(twice.steps.length, 3);
});
test("a pause lasts until the restart or the user's choice", async () => {
  const { guard, steps, own } = setup(
    { Cloudflare: true },
    { secureDns: true },
  );
  guard.pause();
  assert.deepEqual(steps, ["apply system"]);
  assert.equal(guard.active, false);
  assert.equal(own.secureDns, true, "the next start encrypts again");
  await guard.review();
  assert.equal(steps.length, 1);
  guard.chosen();
  assert.equal(guard.active, true);
  assert.equal(own.dnsChosen, true);
});
