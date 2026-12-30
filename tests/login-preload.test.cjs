const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { setTimeout: pause } = require("node:timers/promises");

const sent = [];
const load = Module._load;
Module._load = (name, ...rest) =>
  name === "electron"
    ? { ipcRenderer: { send: (...args) => sent.push(args) } }
    : load(name, ...rest);
const file = require.resolve("../dist/login-preload");

const field = (type, value, extra = {}) => ({
  type,
  value,
  autocomplete: "",
  seen: true,
  checkVisibility() {
    return this.seen;
  },
  ...extra,
});
function makePage(...fields) {
  const handlers = {};
  const listen = (name, fn) => (handlers[name] = fn);
  const page = {
    fields,
    document: { querySelectorAll: () => page.fields, addEventListener: listen },
    addEventListener: listen,
    act: (name, event = {}) => handlers[name]({ isTrusted: true, ...event }),
    handlers,
  };
  return page;
}
function open(protocol, hostname, frame = false) {
  delete require.cache[file];
  globalThis.window = makePage(
    field("text", "ann"),
    field("password", "secret1"),
  );
  globalThis.window.top = frame ? {} : globalThis.window;
  globalThis.location = {
    protocol,
    hostname,
    origin: protocol + "//" + hostname,
  };
  return require(file);
}
const { signIn, watchSignIn } = open("https:", "shop.example");
const read = (...fields) => signIn(makePage(...fields).document);

test("the login and the password are found in usual forms", () => {
  const ann = { login: "ann", secret: "secret1" };
  assert.deepEqual(
    read(field("text", "ann"), field("password", "secret1")),
    ann,
  );
  assert.deepEqual(
    read(
      field("search", "query"),
      field("email", "ann", { autocomplete: "section-a username" }),
      field("tel", "+7"),
      field("password", "secret1"),
      field("text", "after"),
    ),
    ann,
  );
  // An old password, a new one and its repetition.
  assert.deepEqual(
    read(
      field("password", "old"),
      field("password", "new"),
      field("password", "new"),
    ),
    { login: "", secret: "new" },
  );
  assert.equal(read(field("text", "ann"), field("password", "")), undefined);
  assert.equal(read(field("password", "hidden", { seen: false })), undefined);
  assert.equal(
    read(field("password", "123", { autocomplete: "cc-csc" })),
    undefined,
  );
  assert.equal(
    read(field("password", "123456", { autocomplete: "one-time-code" })),
    undefined,
  );
});

function watched(...fields) {
  const page = makePage(...fields),
    found = [];
  watchSignIn(page, (x) => found.push(x.login + ":" + x.secret), [10, 40]);
  return { page, found };
}
const form = () => [field("text", "ann"), field("password", "secret1")];

test("a sign-in is reported when the page accepts it", async () => {
  // A new page opens.
  const classic = watched(...form());
  classic.page.act("submit");
  assert.deepEqual(classic.found, []);
  classic.page.act("pagehide");
  assert.deepEqual(classic.found, ["ann:secret1"]);
  // The form disappears without a new page.
  const modern = watched(...form());
  modern.page.act("click", { target: { closest: () => ({}) } });
  modern.page.fields = [];
  await pause(25);
  assert.deepEqual(modern.found, ["ann:secret1"]);
  modern.page.act("pagehide");
  assert.equal(modern.found.length, 1, "once");
  const key = watched(...form());
  key.page.act("keydown", { key: "Enter", target: { type: "password" } });
  key.page.act("submit");
  key.page.act("pagehide");
  assert.deepEqual(key.found, ["ann:secret1"]);
});

test("nothing is reported without a sign-in", async () => {
  const refused = watched(...form());
  refused.page.act("submit");
  await pause(80);
  refused.page.act("pagehide");
  assert.deepEqual(refused.found, [], "the form is still there");
  const idle = watched(...form());
  idle.page.act("submit", { isTrusted: false });
  idle.page.act("click", { target: { closest: () => null } });
  idle.page.act("click", { target: null });
  idle.page.act("keydown", { key: "a", target: { type: "password" } });
  idle.page.act("keydown", { key: "Enter", target: { type: "text" } });
  idle.page.act("keydown", { key: "Enter", target: null });
  idle.page.act("pagehide");
  assert.deepEqual(idle.found, []);
  const empty = watched(field("text", "query"));
  empty.page.act("submit");
  empty.page.act("pagehide");
  assert.deepEqual(empty.found, []);
});

test("only the main page of a protected site is watched", () => {
  open("https:", "shop.example");
  window.act("submit");
  window.act("pagehide");
  assert.deepEqual(sent, [
    [
      "login",
      { origin: "https://shop.example", login: "ann", secret: "secret1" },
      true,
    ],
  ]);
  open("http:", "127.0.0.1");
  assert(window.handlers.submit);
  for (const place of [
    ["http:", "shop.example"],
    ["https:", "shop.example", true],
    ["file:", ""],
  ]) {
    open(...place);
    assert.equal(window.handlers.submit, undefined, place.join());
  }
});

test("Labels and autocomplete distinguish contact fields, registration and temporary codes", () => {
  const { classify } = open("https:", "forms.example");
  for (const [label, expected] of [
    ["Имя", "first"],
    ["Фамилия", "last"],
    ["Электронная почта", "email"],
    ["Телефон", "phone"],
    ["Страна", "country"],
    ["Город", "city"],
    ["Адрес", "address"],
    ["Почтовый индекс", "postal"],
  ]) {
    assert.equal(
      classify(field("text", "", { labels: [{ textContent: label }] })),
      expected,
    );
  }
  for (const name of ["otp", "captcha", "sms", "verificationCode", "cvv"])
    assert.equal(classify(field("password", "", { name })), "ignore");
  assert.equal(
    classify(field("password", "", { autocomplete: "new-password" })),
    "new",
  );
  assert.equal(
    classify(field("password", "", { ariaLabel: "Repeat password" })),
    "repeat",
  );
  assert.equal(
    read(
      field("password", "secret-1", { autocomplete: "new-password" }),
      field("password", "different", { autocomplete: "new-password" }),
    ),
    undefined,
  );
  assert.equal(
    read(field("tel", "+10000000000"), field("password", "test-password"))
      .login,
    "+10000000000",
  );
});
