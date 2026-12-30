const test = require("node:test");
const assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
const { LoginOffers, loginMemory } = require("../dist/login-offers");

const origin = "https://shop.example";
const entry = { origin, login: "ann", secret: "correct horse" };
function setup({ on = true, patience } = {}) {
  const memory = loginMemory(undefined),
    changed = [];
  const offers = new LoginOffers(
    memory,
    () => on,
    (tab) => changed.push(tab),
    patience,
  );
  const notice = (extra, tab = 1, origins = [origin]) =>
    offers.notice(tab, { ...entry, ...extra }, origins);
  return { offers, memory, changed, notice };
}

test("a sign-in waits for an answer and is handed over once", () => {
  const { offers, notice } = setup();
  assert.equal(notice(), true);
  // The window learns the site and the login, never the password.
  assert.deepEqual(offers.waiting(1), { origin, login: "ann" });
  assert.equal(offers.waiting(2), undefined);
  assert.deepEqual(offers.take(1), entry);
  assert.equal(offers.take(1), undefined);
  assert.equal(notice({ login: "  " }), true);
  assert.equal(offers.waiting(1).login, "(без логина)");
  offers.drop(1);
  assert.equal(offers.waiting(1), undefined);
});

test("only a real sign-in of the opened site is accepted", () => {
  const { offers, notice } = setup();
  for (const extra of [
    { origin: "https://bank.example" },
    { origin: "http://shop.example" },
    { origin: 5 },
    { login: 5 },
    { login: "x".repeat(400) },
    { secret: "123" },
    { secret: 123456 },
    { secret: "x".repeat(5000) },
  ])
    assert.equal(notice(extra), false, JSON.stringify(extra).slice(0, 60));
  assert.equal(
    notice({ origin: "http://shop.example" }, 1, ["http://shop.example"]),
    false,
  );
  for (const raw of [undefined, null, "text"])
    assert.equal(offers.notice(1, raw, [origin]), false);
  assert.equal(setup({ on: false }).notice(), false);
});

test("known passwords and refused sites are not asked about again", () => {
  const { offers, memory, notice } = setup();
  offers.remember(origin, "ann");
  offers.remember(origin, "ann");
  assert.equal(memory.known.length, 1);
  assert.doesNotMatch(JSON.stringify(memory), /ann|shop/);
  assert.equal(notice(), false);
  assert.equal(notice({ login: "bob" }), true);
  offers.never(1);
  offers.never(1);
  assert.deepEqual(memory.never, [origin]);
  assert.equal(notice({ login: "bob" }), false);
  for (let i = 0; i < 1100; i++) offers.remember(origin, "user" + i);
  assert.equal(memory.known.length, 1000);
});

test("an unanswered password leaves the memory", async () => {
  const { offers, changed, notice } = setup({ patience: 20 });
  notice();
  notice({ secret: "another one" });
  await pause(60);
  assert.equal(offers.waiting(1), undefined);
  assert.deepEqual(changed, [1]);
});

test("the stored memory is checked", () => {
  const mark = "A".repeat(22);
  assert.deepEqual(
    loginMemory({
      known: [mark, "short", 5],
      never: [origin, "http://a.example", "x"],
    }),
    { known: [mark], never: [origin] },
  );
  assert.deepEqual(loginMemory({ known: "x" }), { known: [], never: [] });
});

test("navigation offers are inaccessible until the destination confirms", () => {
  const { offers, notice } = setup();
  notice();
  offers.defer(1);
  assert.equal(offers.waiting(1), undefined);
  assert.equal(offers.preview(1), undefined);
  assert.equal(offers.take(1), undefined);
  offers.resolve(1, false);
  assert.equal(offers.pendingOrigin(1), undefined);
  notice();
  offers.defer(1);
  offers.resolve(1, true);
  assert.deepEqual(offers.take(1), entry);
});
