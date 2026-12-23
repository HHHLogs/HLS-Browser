const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { UserGesture, guardPopups } = require("../dist/user-gesture");
const {
  unsafeSwitches,
  withoutUnsafe,
  mergeFeatures,
  applyNetworkPolicy,
  applyPagePriority,
  webRtcPolicy,
} = require("../dist/startup-policy");
const { sanitizedClipboard } = require("../dist/permissions");

test("one gesture opens one page and expires after five seconds", () => {
  const g = new UserGesture();
  assert.equal(g.recent(0), false);
  assert.equal(g.take(0), false);
  g.input("mouseDown", 1000);
  assert.equal(g.recent(1500), true);
  assert.equal(g.take(1500), true);
  assert.equal(g.take(1501), false, "second window from the same click");
  assert.equal(g.recent(1501), true, "copying does not spend the click");
  g.input("mouseUp", 1600);
  assert.equal(g.take(1601), false, "releasing the button is not a new click");
  for (const type of ["mouseDown", "rawKeyDown", "keyDown", "gestureTap"]) {
    g.input(type, 10_000);
    assert.equal(g.take(15_000), true, type);
    g.input(type, 20_000);
    assert.equal(g.take(25_001), false, type + " expired");
    assert.equal(g.recent(25_001), false);
  }
  g.input("mouseDown", 30_000);
  g.input("mouseUp", 39_000);
  assert.equal(g.take(39_100), true, "a long press counts from its release");
});
test("moving, scrolling and hovering are not gestures", () => {
  const g = new UserGesture();
  for (const type of [
    "mouseMove",
    "mouseWheel",
    "mouseEnter",
    "mouseLeave",
    "gestureScrollBegin",
    "keyUp",
    "char",
    "mouseUp",
  ])
    g.input(type, 100);
  assert.equal(g.take(101), false);
});

function fakePage() {
  const page = new EventEmitter();
  page.setWindowOpenHandler = (fn) => (page.open = fn);
  return page;
}
test("a page cannot flood the window with tabs", () => {
  const page = fakePage(),
    opened = [],
    blocked = [];
  const gesture = guardPopups(
    page,
    (url, background) => opened.push([url, background]),
    (url) => blocked.push(url),
  );
  const open = (url, disposition = "foreground-tab") =>
    assert.deepEqual(page.open({ url, disposition }), { action: "deny" });
  for (let i = 0; i < 40; i++) open("https://ads.test/" + i);
  assert.deepEqual(opened, []);
  assert.equal(blocked.length, 1, "one report per document");
  page.emit("before-mouse-event", {}, { type: "mouseDown" });
  open("https://site.test/one");
  open("https://site.test/two");
  page.emit("input-event", {}, { type: "rawKeyDown" });
  open("https://site.test/three", "background-tab");
  page.emit("before-input-event", {}, { type: "keyDown" });
  open("https://site.test/four");
  assert.deepEqual(opened, [
    ["https://site.test/one", false],
    ["https://site.test/three", true],
    ["https://site.test/four", false],
  ]);
  assert.equal(blocked.length, 1);
  page.emit("did-start-navigation", {
    isMainFrame: true,
    isSameDocument: true,
  });
  open("https://ads.test/again");
  assert.equal(blocked.length, 1);
  page.emit("did-start-navigation", { isMainFrame: true });
  open("https://ads.test/next-page");
  assert.deepEqual(blocked, [
    "https://ads.test/0",
    "https://ads.test/next-page",
  ]);
  // A script address is neither opened nor offered later.
  page.emit("did-start-navigation", { isMainFrame: true });
  open("javascript:alert(1)");
  page.emit("before-mouse-event", {}, { type: "mouseDown" });
  open("file:///C:/Windows/win.ini");
  assert.equal(opened.length, 3);
  assert.equal(blocked.length, 2);
  assert.ok(gesture instanceof UserGesture);
});

test("only text writing by the visible page after a click is allowed", () => {
  const site = "https://bank.test/page";
  const page = {
    getURL: () => site,
    isFocused: () => true,
    isDestroyed: () => false,
  };
  const recent = { recent: () => true };
  const check = (permission, request, main, p = page, g = recent) =>
    sanitizedClipboard(permission, request, main, p, g);
  assert.equal(check("clipboard-sanitized-write", site, true), true);
  assert.equal(check("clipboard-read", site, true), false);
  assert.equal(check("clipboard-sanitized-write", site, false), false);
  assert.equal(
    check("clipboard-sanitized-write", "https://frame.test/", true),
    false,
  );
  assert.equal(
    check("clipboard-sanitized-write", site, true, {
      ...page,
      isFocused: () => false,
    }),
    false,
  );
  assert.equal(
    check("clipboard-sanitized-write", site, true, {
      ...page,
      isDestroyed: () => true,
    }),
    false,
  );
  assert.equal(check("clipboard-sanitized-write", site, true, null), false);
  assert.equal(
    check("clipboard-sanitized-write", site, true, page, {
      recent: () => false,
    }),
    false,
  );
  assert.equal(
    check("clipboard-sanitized-write", site, true, page, null),
    false,
  );
});

test("switches that remove protection are found in any spelling", () => {
  const args = [
    "https://example.org/?--no-sandbox",
    "--ignore-certificate-errors",
    "--Ignore-Certificate-Errors-SPKI-List=abc",
    "/disable-web-security",
    "-no-sandbox",
    "--remote-debugging-port=9222",
    "--force-color-profile=srgb",
    "--",
    "",
  ];
  assert.deepEqual(unsafeSwitches(args), [
    "ignore-certificate-errors",
    "ignore-certificate-errors-spki-list",
    "disable-web-security",
    "no-sandbox",
    "remote-debugging-port",
  ]);
  assert.deepEqual(withoutUnsafe(args), [
    "https://example.org/?--no-sandbox",
    "--force-color-profile=srgb",
    "--",
    "",
  ]);
  assert.deepEqual(unsafeSwitches(withoutUnsafe(args)), []);
  assert.deepEqual(unsafeSwitches(["https://example.org/"]), []);
});
test("WebRTC never opens the discovery port and never shows local addresses", () => {
  assert.equal(webRtcPolicy, "default_public_interface_only");
  assert.equal(mergeFeatures("", "A"), "A");
  assert.equal(mergeFeatures("B,C", "A"), "B,C,A");
  assert.equal(mergeFeatures("B, A", "A"), "B,A");
  const values = { "disable-features": "Existing" },
    calls = [];
  applyNetworkPolicy({
    getSwitchValue: (name) => values[name] ?? "",
    appendSwitch: (name, value) => calls.push([name, value]),
  });
  assert.deepEqual(calls, [
    ["disable-features", "Existing,WebRtcHideLocalIpsWithMdns"],
  ]);
});

test("pages without a window keep the normal priority", () => {
  const calls = [];
  applyPagePriority({
    getSwitchValue: () => "",
    appendSwitch: (...args) => calls.push(args),
  });
  assert.deepEqual(calls, [["disable-renderer-backgrounding"]]);
  assert.deepEqual(unsafeSwitches(["--disable-renderer-backgrounding"]), []);
});
