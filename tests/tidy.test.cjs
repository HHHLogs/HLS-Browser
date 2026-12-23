const test = require("node:test");
const assert = require("node:assert/strict");
const { Tidy } = require("../dist/tidy");

const day = 86400000,
  now = 1000 * day;
const site = (name) => "https://" + name + ".example";
function profile(settings = {}) {
  const link = (name, age) => ({
    url: site(name) + "/page",
    title: name,
    ...(age === undefined ? {} : { time: now - age * day }),
  });
  return {
    settings: {
      historyDays: 0,
      exitHistory: false,
      exitSites: false,
      ...settings,
    },
    history: [
      link("new", 0.5),
      link("week", 6),
      link("old", 40),
      link("unknown"),
    ],
    bookmarks: [link("marked")],
    shortcuts: [link("home")],
    icons: Object.fromEntries(
      ["new", "week", "old", "marked", "home"].map((n) => [
        site(n),
        "data:" + n,
      ]),
    ),
    transfers: [
      { id: "1", status: "completed", started: now - 40 * day },
      { id: "2", status: "progressing", started: now - 40 * day },
      { id: "3", status: "completed", started: now - day / 2 },
      { id: "4", status: "completed" },
    ],
  };
}
const names = (list) => list.map((x) => x.title ?? x.id).join();

test("records older than the chosen time disappear with their icons", () => {
  const p = profile({ historyDays: 7 });
  const tidy = new Tidy(p, async () => {});
  assert.deepEqual(tidy.expire(now), ["history", "downloads", "icon"]);
  assert.equal(names(p.history), "new,week");
  // A running download is never lost from the list.
  assert.equal(names(p.transfers), "2,3");
  assert.deepEqual(
    Object.keys(p.icons),
    ["new", "week", "marked", "home"].map(site),
  );
  assert.deepEqual(tidy.expire(now), [], "nothing more to do");
  assert.deepEqual(tidy.expire(now + 6 * day), ["history", "icon"].concat([]));
  assert.equal(names(p.history), "new");
});

test("without a limit everything stays", () => {
  const p = profile(),
    before = structuredClone(p);
  assert.deepEqual(new Tidy(p, async () => {}).expire(), []);
  assert.deepEqual(p, before);
});

test("leaving forgets only what the owner chose", async () => {
  let cleared = 0;
  const sites = async () => cleared++;
  const kept = profile();
  await new Tidy(kept, sites).leave();
  assert.equal(names(kept.history), "new,week,old,unknown");
  assert.equal(cleared, 0);

  const p = profile({ exitHistory: true });
  await new Tidy(p, sites).leave();
  assert.deepEqual(p.history, []);
  assert.equal(names(p.transfers), "2");
  assert.deepEqual(Object.keys(p.icons), ["marked", "home"].map(site));
  assert.equal(cleared, 0);

  await new Tidy(profile({ exitSites: true }), sites).leave();
  assert.equal(cleared, 1);
});

test("a stuck or failed clearing does not keep the browser open", async () => {
  const p = profile({ exitSites: true });
  await new Tidy(p, () => new Promise(() => {}), 20).leave();
  await new Tidy(p, async () => {
    throw Error("busy");
  }).leave();
});
