const test = require("node:test");
const assert = require("node:assert/strict");
const { Rules, compile, harmless } = require("../dist/filters");

const ask = (url, extra = {}) => ({
  url,
  method: "GET",
  resourceType: "script",
  initiatorOrigin: "https://news.example",
  top: "https://news.example/today",
  ...extra,
});

test("only rules that stop a request or hide a place are accepted", () => {
  for (const line of [
    "||ads.example^",
    "||ads.example^$third-party,domain=a.example|~b.a.example",
    "/banner/*/ad.$image",
    "@@||cdn.example/player.js$script",
    "@@||shop.example^$generichide",
    "##.ad-place",
    'news.example,~m.news.example##div[id^="ad"]',
    "news.example#@#.ad-place",
    "news.example##.md\\:ad-\\[250px\\]",
  ])
    assert.equal(harmless(line), true, line);
  for (const line of [
    "",
    "   ",
    "! a comment",
    "[Adblock Plus 2.0]",
    // Runs or injects something.
    "news.example##+js(set-constant, a, true)",
    "news.example#%#window.a=1",
    "news.example#$#abort-on-property-read a",
    "news.example#?#div:-abp-has(.ad)",
    "news.example##body:style(background:url(https://spy.example/x))",
    "news.example##.a{color:red}",
    "news.example##.a:remove()",
    "news.example##^script:has-text(ad)",
    "news.example##div:has-text(ad)",
    "news.example##:xpath(//div)",
    "##a/*",
    // Changes a page or an answer instead of stopping a request.
    "||a.example^$csp=script-src 'none'",
    "||a.example^$redirect=noop.js",
    "||a.example^$script,redirect-rule=noop.js",
    "||a.example^$rewrite=abp-resource:blank-js,domain=b.example",
    "||a.example^$removeparam=utm",
    "||a.example^$replace=/a/b/",
    "||a.example^$permissions=camera=()",
    "||a.example^$header=x",
  ])
    assert.equal(harmless(line), false, line);
});

const rules = new Rules(
  compile([
    [
      "! list one",
      "||ads.example^$third-party",
      "||widget.example/banner/",
      "/local-banner/*",
      "||video.example^$media",
      "@@||ads.example/player.js$script,domain=tv.example",
      "||page.example^",
      "news.example##+js(set-constant, a, true)",
    ].join("\n"),
    [
      "##.ad-place",
      "###top-banner",
      '##div[data-ad="1"]',
      "news.example##.promo > div",
      "clean.example#@#.ad-place",
      "@@||quiet.example^$elemhide",
      "news.example##body:style(background:url(https://spy.example/x))",
    ].join("\r\n"),
  ]),
);

test("advertising is recognised by its address and by the page that asks", () => {
  assert.equal(rules.blocks(ask("https://cdn.ads.example/a.js")), true);
  assert.equal(rules.blocks(ask("https://widget.example/banner/1")), true);
  assert.equal(rules.blocks(ask("https://widget.example/chat.js")), false);
  // From the site's own address too.
  assert.equal(rules.blocks(ask("https://news.example/local-banner/1")), true);
  // Third-party means another owner.
  assert.equal(
    rules.blocks(
      ask("https://ads.example/a.js", {
        initiatorOrigin: "https://www.ads.example",
        top: "https://www.ads.example/",
      }),
    ),
    false,
  );
  assert.equal(
    rules.blocks(ask("https://video.example/a.mp4", { resourceType: "media" })),
    true,
  );
  assert.equal(rules.blocks(ask("https://video.example/a.js")), false);
  // An exception of the list itself.
  assert.equal(
    rules.blocks(
      ask("https://ads.example/player.js", {
        initiatorOrigin: "https://tv.example",
        top: "https://tv.example/",
      }),
    ),
    false,
  );
});

test("a page is never stopped, and a strange sender does not break the check", () => {
  assert.equal(
    rules.blocks(ask("https://page.example/", { resourceType: "mainFrame" })),
    false,
  );
  // A sandboxed frame has no address of its own: the page above it counts.
  assert.equal(
    rules.blocks(ask("https://ads.example/a.js", { initiatorOrigin: "null" })),
    true,
  );
  // Without a sender nobody can say whether the address belongs to the site.
  const nobody = { initiatorOrigin: undefined, top: "" };
  assert.equal(rules.blocks(ask("https://ads.example/a.js", nobody)), false);
  assert.equal(
    rules.blocks(ask("https://widget.example/banner/1", nobody)),
    true,
  );
  for (const url of ["", "not an address", "data:text/plain,1", "blob:x"])
    assert.equal(rules.blocks(ask(url)), false, url);
});

test("places of advertising are hidden by selectors only", () => {
  const styles = rules.styles("https://news.example/today");
  assert.match(styles, /div\[data-ad="1"\]/);
  assert.match(styles, /\.promo > div/);
  assert.match(styles, /display:\s*none\s*!important/);
  assert.doesNotMatch(styles, /url\(|spy\.example|background/);
  assert.doesNotMatch(rules.styles("https://other.example/"), /promo/);
  const found = rules.stylesFor("https://news.example/today", {
    classes: ["ad-place", "menu"],
    ids: ["top-banner"],
  });
  assert.match(found, /\.ad-place/);
  assert.match(found, /#top-banner/);
  assert.doesNotMatch(found, /menu/);
  assert.equal(
    rules.stylesFor("https://news.example/", { classes: ["menu"], ids: [] }),
    "",
  );
});

test("exceptions of a site are respected and strange addresses hide nothing", () => {
  assert.doesNotMatch(
    rules.stylesFor("https://clean.example/", {
      classes: ["ad-place"],
      ids: [],
    }),
    /ad-place/,
  );
  assert.equal(rules.styles("https://quiet.example/"), "");
  for (const url of ["", "about:blank", "file:///C:/a.html"]) {
    assert.equal(rules.styles(url), "");
    assert.equal(rules.stylesFor(url, { classes: ["ad-place"], ids: [] }), "");
  }
});

test("damaged rules are refused", () => {
  assert.throws(() => new Rules(new Uint8Array(40)));
  assert.throws(() => new Rules(new Uint8Array(0)));
});
