const test = require("node:test");
const assert = require("node:assert/strict");
const { SiteLogins } = require("../dist/http-login");

const site = (url, extra = {}) => ({
  url,
  isProxy: false,
  host: new URL(url).hostname,
  port: Number(new URL(url).port) || 443,
  ...extra,
});
function setup() {
  const logins = new SiteLogins();
  const answers = [];
  const ask = (page, request, shown) =>
    logins.ask(page, request, shown, (...given) => answers.push(given));
  const answer = (page, login) => {
    const id = logins.waiting(page)?.id ?? 0;
    logins.answer(id, login);
    return id;
  };
  return { logins, answers, ask, answer };
}
const page = "https://router.example/admin";

test("a site asks for a login and gets it once", () => {
  const { logins, answers, ask, answer } = setup();
  assert.equal(logins.waiting(1), undefined);
  assert.equal(ask(1, site(page), [page]), true);
  assert.deepEqual(logins.waiting(1), {
    id: 1,
    host: "router.example",
    proxy: false,
    safe: true,
    again: false,
  });
  assert.equal(logins.waiting(2), undefined);
  // Pictures of the page wait for the same answer.
  assert.equal(ask(1, site("https://router.example/a.png"), [page]), true);
  assert.deepEqual(answers, []);
  answer(1, ["ann", "secret"]);
  assert.deepEqual(answers, [
    ["ann", "secret"],
    ["ann", "secret"],
  ]);
  assert.equal(logins.waiting(1), undefined);
  answer(1, ["ann", "secret"]);
  assert.equal(answers.length, 2);
});
test("a wrong password is asked for again, a refusal is final", () => {
  const { logins, answers, ask, answer } = setup();
  ask(1, site(page), [page]);
  answer(1, ["ann", "wrong"]);
  ask(1, site(page), [page]);
  assert.equal(logins.waiting(1).again, true);
  answer(1);
  assert.deepEqual(answers.at(-1), []);
  // The user goes to the page once more: a new conversation.
  logins.begin(1);
  ask(1, site(page), [page]);
  assert.equal(logins.waiting(1).again, false);
  // The tab is closed or another page opens: the site is refused.
  logins.begin(1);
  assert.equal(logins.waiting(1), undefined);
  assert.deepEqual(answers.at(-1), []);
  logins.begin(5);
});
test("a password typed for one site never goes to another", () => {
  const { logins, answers, ask } = setup();
  ask(1, site(page), [page]);
  const { id } = logins.waiting(1);
  // While the user is typing, the page moves on and the next one asks too.
  logins.begin(1);
  const evil = "https://evil.example/";
  ask(1, site(evil), [evil]);
  logins.answer(id, ["ann", "secret"]);
  assert.deepEqual(answers, [[]]);
  assert.equal(logins.waiting(1).host, "evil.example");
});
test("only the page itself may ask, not something built into it", () => {
  const { logins, answers, ask, answer } = setup();
  const evil = site("https://evil.example/pixel.png");
  assert.equal(ask(1, evil, [page]), false);
  assert.equal(ask(1, evil, []), false);
  assert.equal(ask(1, evil, ["", "not an address"]), false);
  assert.equal(logins.waiting(1), undefined);
  assert.deepEqual(answers, []);
  // Another site cannot join a question that is already on the screen.
  ask(1, site(page), [page]);
  assert.equal(ask(1, evil, [page, evil.url]), false);
  assert.equal(logins.waiting(1).host, "router.example");
  // The same name with another port is another site.
  assert.equal(ask(2, site("https://router.example:8443/"), [page]), false);
});
test("the user learns that the password would go unprotected", () => {
  const { logins, ask } = setup();
  const plain = "http://camera.example:8080/";
  ask(1, site(plain), [plain]);
  assert.deepEqual(logins.waiting(1), {
    id: 1,
    host: "camera.example:8080",
    proxy: false,
    safe: false,
    again: false,
  });
  const local = "http://127.0.0.1:3000/";
  ask(2, site(local), [local]);
  assert.equal(logins.waiting(2).safe, true);
});
test("a proxy server asks whatever the page is", () => {
  const { logins, ask } = setup();
  const proxy = { isProxy: true, host: "proxy.example", port: 3128 };
  assert.equal(ask(1, site("https://any.example/", proxy), []), true);
  assert.deepEqual(logins.waiting(1), {
    id: 1,
    host: "proxy.example:3128",
    proxy: true,
    safe: false,
    again: false,
  });
});
