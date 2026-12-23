const test = require("node:test");
const assert = require("node:assert/strict");
const { pageShot, windowShot } = require("../dist/shots");

const picture = (width, empty = false) => ({
  isEmpty: () => empty,
  getSize: () => ({ width }),
  resize: (size) => ({ toJPEG: () => Buffer.from("w" + size.width) }),
});
const decoded = (url) => Buffer.from(url.split(",")[1], "base64").toString();
function setup(capture) {
  const view = {
    getVisible: () => true,
    getBounds: () => ({ x: 100, y: 50, width: 800, height: 400 }),
    webContents: { capturePage: capture },
  };
  const tabs = { active: { view, error: "" } };
  const win = { isDestroyed: () => false, getContentSize: () => [1000, 500] };
  return { view, tabs, win };
}
test("the picture keeps its place in the window and a modest size", async () => {
  const { win, tabs } = setup(async () => picture(4000));
  const shot = await pageShot(win, tabs);
  assert.equal(decoded(shot.image), "w1200");
  delete shot.image;
  assert.deepEqual(shot, { x: 0.1, y: 0.1, width: 0.8, height: 0.8 });
  win.capturePage = async () => picture(900);
  assert.equal(decoded(await windowShot(win)), "w900");
});
test("no picture is better than a wrong or a late one", async () => {
  const none = async (capture, change = () => {}) => {
    const s = setup(capture);
    change(s);
    assert.equal(await pageShot(s.win, s.tabs), undefined);
  };
  const good = async () => picture(10);
  await none(good, ({ tabs }) => (tabs.active.view = undefined));
  await none(good, ({ tabs }) => (tabs.active.error = "ERR"));
  await none(good, ({ view }) => (view.getVisible = () => false));
  await none(good, ({ win }) => (win.isDestroyed = () => true));
  await none(async () => picture(10, true));
  await none(async () => {
    throw Error("crashed");
  });
  await none(() => new Promise(() => {}));
  // Another tab was opened while the picture was being taken.
  const s = setup(async () => {
    s.tabs.active = { view: {}, error: "" };
    return picture(10);
  });
  assert.equal(await pageShot(s.win, s.tabs), undefined);
  assert.equal(
    await windowShot({ capturePage: async () => picture(1, true) }),
    undefined,
  );
});
