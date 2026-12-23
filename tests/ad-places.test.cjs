const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { AdPlaces, cleanPlaces } = require("../dist/ad-places");

class Page extends EventEmitter {
  url = "https://news.example/";
  styles = [];
  scans = 0;
  gone = false;
  found = { classes: ["ad"], ids: [] };
  getURL() {
    return this.url;
  }
  isDestroyed() {
    return this.gone;
  }
  async insertCSS(css, options) {
    assert.deepEqual(options, { cssOrigin: "user" });
    this.styles.push(css);
  }
  async executeJavaScriptInIsolatedWorld(world, [{ code }]) {
    assert.ok(world > 999 && code.includes("class"));
    this.scans++;
    if (this.found instanceof Error) throw this.found;
    return this.found;
  }
}
const settle = () => new Promise((done) => setTimeout(done, 5));
const rules = {
  styles: (url) => "base of " + url,
  stylesFor: (_, { classes, ids }) =>
    [...classes.map((c) => "." + c), ...ids.map((i) => "#" + i)].join(),
};
function setup(enabled = () => true, source = () => rules) {
  const page = new Page();
  new AdPlaces(source, enabled, [20]).bind(page);
  return page;
}

test("places are hidden as soon as the page appears and again as it grows", async () => {
  const page = setup();
  page.emit("did-navigate");
  await settle();
  assert.deepEqual(page.styles, ["base of https://news.example/"]);
  page.emit("dom-ready");
  await settle();
  assert.deepEqual(page.styles.slice(1), [".ad"]);
  // Known names are not asked about twice.
  page.found = { classes: ["ad", "promo"], ids: ["top"] };
  await new Promise((done) => setTimeout(done, 40));
  assert.deepEqual(page.styles.slice(2), [".promo,#top"]);
  page.emit("did-finish-load");
  await settle();
  assert.equal(page.styles.length, 3);
  page.found = { classes: ["late"], ids: [] };
  page.emit("did-navigate-in-page", {}, "https://news.example/#a", false);
  await settle();
  assert.equal(page.styles.length, 3);
  page.emit("did-navigate-in-page", {}, "https://news.example/#a", true);
  await settle();
  assert.deepEqual(page.styles.slice(3), [".late"]);
  // A new page starts from nothing.
  page.found = { classes: ["ad"], ids: [] };
  page.emit("did-navigate");
  page.emit("dom-ready");
  await settle();
  assert.deepEqual(page.styles.slice(4), [
    "base of https://news.example/",
    ".ad",
  ]);
});

test("nothing is touched where the user allowed advertising", async () => {
  for (const page of [
    setup(() => false),
    setup(undefined, () => undefined),
    Object.assign(setup(), { url: "about:blank" }),
    Object.assign(setup(), { gone: true }),
  ]) {
    page.emit("did-navigate");
    page.emit("dom-ready");
    await new Promise((done) => setTimeout(done, 30));
    assert.deepEqual([page.styles, page.scans], [[], 0]);
  }
});

test("an answer that comes after leaving the page is dropped", async () => {
  const page = setup();
  page.emit("did-navigate");
  await settle();
  page.emit("dom-ready");
  page.emit("did-navigate");
  await settle();
  assert.deepEqual(page.styles, [
    "base of https://news.example/",
    "base of https://news.example/",
  ]);
  page.found = Error("the page is gone");
  page.emit("dom-ready");
  await settle();
  page.insertCSS = async () => {
    throw Error("the page is gone");
  };
  page.found = { classes: ["x"], ids: [] };
  page.emit("did-finish-load");
  await settle();
  // Closing the tab stops the later looks.
  page.emit("destroyed");
  const { scans } = page;
  await new Promise((done) => setTimeout(done, 40));
  assert.equal(page.scans, scans);
});

test("whatever a page answers, only short names go further", () => {
  assert.deepEqual(cleanPlaces(undefined), { classes: [], ids: [] });
  assert.deepEqual(cleanPlaces({ classes: "ad", ids: { length: 3 } }), {
    classes: [],
    ids: [],
  });
  const long = "a".repeat(201);
  assert.deepEqual(cleanPlaces({ classes: ["ad", 1, null, long], ids: [""] }), {
    classes: ["ad"],
    ids: [],
  });
  const many = Array.from({ length: 9000 }, (_, i) => "c" + i);
  assert.equal(cleanPlaces({ classes: many, ids: many }).classes.length, 5000);
});
