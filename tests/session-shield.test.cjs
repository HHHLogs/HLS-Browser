const test = require("node:test");
const assert = require("node:assert/strict");
const { installShield } = require("../dist/session-shield");
const { Shield } = require("../dist/shield");
const { HttpsFirst } = require("../dist/https-first");

function setup({ grants = {}, settings = {}, proxy = "DIRECT", address } = {}) {
  const handlers = {},
    reports = [],
    passed = [],
    calls = [];
  const webRequest = {};
  for (const name of [
    "onBeforeRequest",
    "onBeforeSendHeaders",
    "onHeadersReceived",
  ])
    webRequest[name] = (filter, fn) => (handlers[name] = filter && fn);
  const session = {
    webRequest,
    resolveProxy: async () => proxy,
    resolveHost: async (host) => {
      calls.push(host);
      return { endpoints: [{ address: address ?? "93.184.216.34" }] };
    },
  };
  const profile = {
    grants,
    settings: {
      adblock: true,
      blockTrackers: true,
      blockCookies: true,
      ...settings,
    },
  };
  const shield = new Shield();
  const trust = {
    httpsOnly: (url) =>
      url.startsWith("http://bank.example/") ? "https" + url.slice(4) : "",
  };
  const encrypted = new HttpsFirst(() => settings.httpsFirst ?? false);
  const dispose = installShield(
    session,
    profile,
    shield,
    trust,
    encrypted,
    (raw, reason) =>
      reason
        ? reports.push([raw.webContents, reason, raw.url])
        : passed.push([raw.id, raw.url]),
  );
  const page = {
    isDestroyed: () => false,
    getURL: () => "https://shop.example/cart",
  };
  const ask = (name, url, extra = {}) =>
    new Promise((resolve) =>
      handlers[name](
        {
          url,
          method: "GET",
          resourceType: "xhr",
          initiatorOrigin: "https://shop.example",
          webContents: page,
          ...extra,
        },
        resolve,
      ),
    );
  return { ask, reports, passed, calls, page, handlers, dispose, shield };
}

test("a page is kept away from this computer unless its owner allows it", async () => {
  const { ask, reports, page } = setup();
  assert.deepEqual(await ask("onBeforeRequest", "http://127.0.0.1:9000/a"), {
    cancel: true,
  });
  assert.deepEqual(reports, [[page, "local", "http://127.0.0.1:9000/a"]]);
  const allowed = setup({
    grants: { "https://shop.example": ["localPrograms"] },
  });
  assert.deepEqual(
    await allowed.ask("onBeforeRequest", "http://127.0.0.1:9000/a"),
    {},
  );
  assert.deepEqual(allowed.reports, []);
});
test("a public name is looked up only without a proxy", async () => {
  const rebind = setup({ address: "127.0.0.1" });
  assert.deepEqual(await rebind.ask("onBeforeRequest", "http://a.example/"), {
    cancel: true,
  });
  assert.deepEqual(rebind.calls, ["a.example"]);
  const plain = setup();
  assert.deepEqual(await plain.ask("onBeforeRequest", "http://a.example/"), {});
  const proxied = setup({ proxy: "PROXY 1.2.3.4:80", address: "127.0.0.1" });
  assert.deepEqual(
    await proxied.ask("onBeforeRequest", "http://a.example/"),
    {},
  );
  assert.deepEqual(proxied.calls, []);
});
test("advertising stops, and one site can be exempted", async () => {
  const ad = "https://ads.doubleclick.net/x";
  const usual = setup();
  assert.deepEqual(await usual.ask("onBeforeRequest", ad), { cancel: true });
  assert.equal(usual.reports[0][1], "ads");
  const exempt = setup({ grants: { "https://shop.example": ["unshielded"] } });
  assert.deepEqual(await exempt.ask("onBeforeRequest", ad), {});
  // An exemption for one site never opens the computer to it.
  assert.deepEqual(await exempt.ask("onBeforeRequest", "http://localhost/"), {
    cancel: true,
  });
  // Extensions chosen by the user work with any address.
  assert.deepEqual(
    await usual.ask("onBeforeRequest", ad, {
      initiatorOrigin: "chrome-extension://" + "b".repeat(32),
    }),
    {},
  );
});
test("tracking marks are removed only from opened pages", async () => {
  const link = "https://news.example/a?utm_source=x&id=1";
  const { ask } = setup();
  const main = { resourceType: "mainFrame" };
  assert.deepEqual(await ask("onBeforeRequest", link, main), {
    redirectURL: "https://news.example/a?id=1",
  });
  assert.deepEqual(await ask("onBeforeRequest", link), {});
  assert.deepEqual(
    await ask("onBeforeRequest", link, { ...main, method: "POST" }),
    {},
  );
  const off = setup({ settings: { blockTrackers: false } });
  assert.deepEqual(await off.ask("onBeforeRequest", link, main), {});
});
test("a protected site is opened only over HTTPS", async () => {
  const { ask } = setup();
  const main = { resourceType: "mainFrame" };
  assert.deepEqual(
    await ask("onBeforeRequest", "http://bank.example/in?utm_source=x", main),
    { redirectURL: "https://bank.example/in?utm_source=x" },
  );
  assert.deepEqual(
    await ask("onBeforeRequest", "https://bank.example/", main),
    {},
  );
});
test("other sites are opened with encryption first", async () => {
  const { ask } = setup({ settings: { httpsFirst: true } });
  const main = { resourceType: "mainFrame", webContentsId: 3 };
  const url = "http://news.example/a";
  const open = (extra) => ask("onBeforeRequest", url, { ...main, ...extra });
  // A form keeps its address: it must not be sent twice.
  assert.deepEqual(await open({ method: "POST" }), {});
  assert.deepEqual(await open({ resourceType: "image" }), {});
  assert.deepEqual(await open(), { redirectURL: "https://news.example/a" });
  assert.deepEqual(await open(), { cancel: true });
});
test("cookie rules reach both directions; a closed tab does not break them", async () => {
  const { ask, page } = setup();
  const requestHeaders = { Cookie: "a=1", Accept: "*/*" },
    responseHeaders = { "Set-Cookie": ["a=1"], Server: ["x"] };
  const stranger = "https://social.example/like";
  assert.deepEqual(
    await ask("onBeforeSendHeaders", stranger, { requestHeaders }),
    { requestHeaders: { Accept: "*/*", "Sec-GPC": "1" } },
  );
  assert.deepEqual(
    await ask("onHeadersReceived", stranger, { responseHeaders }),
    { responseHeaders: { Server: ["x"] } },
  );
  const own = "https://api.shop.example/";
  // Its own cookies stay, only the wish of privacy is added.
  assert.deepEqual(await ask("onBeforeSendHeaders", own, { requestHeaders }), {
    requestHeaders: { ...requestHeaders, "Sec-GPC": "1" },
  });
  const off = setup({ settings: { blockTrackers: false } });
  assert.deepEqual(
    await off.ask("onBeforeSendHeaders", own, { requestHeaders }),
    {},
  );
  assert.deepEqual(
    await ask("onHeadersReceived", own, { responseHeaders }),
    {},
  );
  page.isDestroyed = () => true;
  assert.deepEqual(
    await ask("onBeforeSendHeaders", stranger, { requestHeaders }),
    { requestHeaders: { Accept: "*/*", "Sec-GPC": "1" } },
  );
});
test("sleep learns about each allowed request once, and never about a stopped one", async () => {
  const { ask, passed, reports } = setup();
  await ask("onBeforeRequest", "https://api.shop.example/save", { id: 5 });
  assert.deepEqual(passed, [[5, "https://api.shop.example/save"]]);
  await ask("onBeforeRequest", "https://ads.doubleclick.net/x", { id: 6 });
  await ask("onBeforeRequest", "http://127.0.0.1/", { id: 7 });
  assert.equal(passed.length, 1);
  assert.equal(reports.length, 2);
});
test("disposal removes every rule", () => {
  const { handlers, dispose } = setup();
  dispose();
  assert.deepEqual(Object.values(handlers), [null, null, null]);
});
