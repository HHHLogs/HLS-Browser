const test = require("node:test");
const assert = require("node:assert/strict");
const { HttpsFirst } = require("../dist/https-first");

const plain = "http://news.example/a?b=1#c";
const safe = "https://news.example/a?b=1#c";

test("a plain address is tried with encryption first", () => {
  const first = new HttpsFirst(() => true);
  first.begin(1);
  assert.deepEqual(first.step(1, plain), { redirect: safe });
  assert.deepEqual(first.step(1, safe), {});
  // An unusual port keeps its number.
  first.begin(1);
  assert.deepEqual(first.step(1, "http://news.example:8080/"), {
    redirect: "https://news.example:8080/",
  });
  // Another site on the way is a new attempt, not a loop.
  assert.deepEqual(first.step(1, "http://other.example/"), {
    redirect: "https://other.example/",
  });
});

test("local devices, other addresses and unknown pages are left alone", () => {
  const first = new HttpsFirst(() => true);
  first.begin(1);
  for (const url of [
    "http://192.168.1.1/",
    "http://127.0.0.1:8787/",
    "http://localhost/",
    "http://router/",
    "http://nas.local/",
    "https://news.example/",
    "ftp://news.example/",
    "nonsense",
  ])
    assert.deepEqual(first.step(1, url), {}, url);
  assert.deepEqual(first.step(undefined, plain), {});
  assert.deepEqual(new HttpsFirst(() => false).step(1, plain), {});
});

test("a site that sends back to the plain address is not chased in a circle", () => {
  const first = new HttpsFirst(() => true);
  first.begin(1);
  first.step(1, plain);
  assert.deepEqual(first.step(1, plain), { stop: true });
  assert.equal(first.refused(1, "ERR_BLOCKED_BY_CLIENT"), plain);
});

test("the question appears only when encryption is the reason", () => {
  const first = new HttpsFirst(() => true);
  const after = (error) => {
    first.begin(1);
    first.step(1, plain);
    return first.refused(1, error);
  };
  for (const error of [
    "ERR_CONNECTION_REFUSED",
    "ERR_CONNECTION_RESET",
    "ERR_CONNECTION_CLOSED",
    "ERR_CONNECTION_TIMED_OUT",
    "ERR_TIMED_OUT",
    "ERR_ADDRESS_UNREACHABLE",
    "ERR_EMPTY_RESPONSE",
    "ERR_SSL_PROTOCOL_ERROR",
    "ERR_CERT_COMMON_NAME_INVALID",
    "ERR_TOO_MANY_REDIRECTS",
  ])
    assert.equal(after(error), plain, error);
  for (const error of [
    "ERR_INTERNET_DISCONNECTED",
    "ERR_NAME_NOT_RESOLVED",
    "ERR_PROXY_CONNECTION_FAILED",
    "ERR_NETWORK_CHANGED",
    "ERR_ABORTED",
    "",
  ])
    assert.equal(after(error), "", error);
  // Nothing was changed in this navigation, or it was another page.
  first.begin(1);
  first.step(1, safe);
  assert.equal(first.refused(1, "ERR_CONNECTION_REFUSED"), "");
  assert.equal(first.refused(2, "ERR_CONNECTION_REFUSED"), "");
});

test("a site reached on the way is not blamed for the first one", () => {
  const first = new HttpsFirst(() => true);
  first.begin(1);
  first.step(1, plain);
  first.step(1, safe);
  // News answers with encryption and sends to a shop that does not answer.
  first.step(1, "https://shop.example/");
  assert.equal(first.refused(1, "ERR_CONNECTION_REFUSED"), "");
  // It may still not lead back in a circle.
  assert.deepEqual(first.step(1, plain), { stop: true });
});

test("a name typed without a scheme can be opened without encryption", () => {
  const first = new HttpsFirst(() => true);
  first.typed("https://old.example/a");
  first.typed("nonsense");
  first.begin(1);
  assert.deepEqual(first.step(1, "https://old.example/a"), {});
  assert.equal(
    first.refused(1, "ERR_CONNECTION_REFUSED"),
    "http://old.example/a",
  );
  // A link with encryption never offers to remove it.
  first.begin(1);
  first.step(1, "https://old.example/a");
  assert.equal(first.refused(1, "ERR_CONNECTION_REFUSED"), "");
});

test("the user's decision holds for the site, not for its neighbours", () => {
  const first = new HttpsFirst(() => true);
  first.allow(plain);
  first.allow("nonsense");
  first.begin(1);
  assert.deepEqual(first.step(1, "http://news.example/other"), {});
  assert.deepEqual(first.step(1, "http://pay.news.example/"), {
    redirect: "https://pay.news.example/",
  });
});
