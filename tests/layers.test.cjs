const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

// Windows gives a hidden page the lowest priority. On a busy computer such a
// page did not open at all, so a layer must be visible while it is loading.
const views = [];
class View {
  visible = true;
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  sent = [];
  focused = 0;
  constructor({ webPreferences }) {
    assert.equal(webPreferences.sandbox, true);
    assert.equal(webPreferences.contextIsolation, true);
    assert.equal(webPreferences.nodeIntegration, false);
    const contents = (this.webContents = new EventEmitter());
    Object.assign(contents, {
      ipc: new EventEmitter(),
      mainFrame: {},
      setWindowOpenHandler: (fn) => assert.deepEqual(fn(), { action: "deny" }),
      loadFile: () =>
        new Promise((resolve, reject) => {
          this.loaded = resolve;
          this.failed = reject;
        }),
      send: (...args) => this.sent.push(args),
      focus: () => this.focused++,
      isDestroyed: () => !!this.closed,
      isCrashed: () => false,
      close: () => (this.closed = true),
    });
    views.push(this);
  }
  getVisible = () => this.visible;
  setVisible = (value) => (this.visible = value);
  setBounds = (value) => (this.bounds = value);
  setBackgroundColor() {}
}
require.cache[require.resolve("electron")] = {
  exports: { WebContentsView: View },
};
const { MenuHost } = require("../dist/menu");
const { SuggestionView } = require("../dist/suggestion-view");

function setup() {
  const children = [];
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    getContentSize: () => [1000, 700],
    webContents: Object.assign(new EventEmitter(), { send() {} }),
    contentView: {
      addChildView: (v) => {
        win.contentView.removeChildView(v);
        children.push(v);
      },
      removeChildView: (v) => {
        if (children.includes(v)) children.splice(children.indexOf(v), 1);
      },
    },
  });
  return { win, children };
}
const settled = () => new Promise(setImmediate);
// What Chromium needs to treat a page as visible.
function awake(view, children) {
  assert(children.includes(view), "attached");
  assert.equal(view.visible, true);
  assert(view.bounds.width > 0 && view.bounds.height > 0);
}
const pixel = { x: 0, y: 0, width: 1, height: 1 };

test("a menu above a page is awake while it loads, then takes its place", async (t) => {
  const { win, children } = setup();
  const page = {
    getURL: () => "https://a.example/",
    isDestroyed: () => false,
    focus: () => {},
  };
  const host = new MenuHost(
    win,
    () => ({ owner: 1, source: page, appearance: {} }),
    () => false,
  );
  t.after(() => host.dispose());
  const done = [];
  const open = () =>
    host.open([{ label: "Перевести", click: () => done.push(1) }], {
      x: 40,
      y: 50,
    });
  open();
  const view = views.at(-1);
  awake(view, children);
  assert.deepEqual(view.bounds, pixel);
  assert.equal(view.focused, 0, "typing in the page is not interrupted");
  view.loaded();
  await settled();
  const [topic, { token, rows }] = view.sent.at(-1);
  assert.equal(topic, "menu-show");
  assert.equal(rows[0].label, "Перевести");
  const { ipc, mainFrame } = view.webContents;
  const size = (w, h, senderFrame = mainFrame) =>
    ipc.emit("menu-size", { senderFrame }, token, w, h);
  size(200, 80, {});
  assert.deepEqual(view.bounds, pixel, "only its own page may place it");
  const above = {};
  children.push(above);
  size(200, 80);
  assert.deepEqual(view.bounds, { x: 40, y: 50, width: 200, height: 80 });
  assert.equal(children.at(-1), view, "above everything opened meanwhile");
  size(220, 90);
  assert.equal(view.focused, 1);
  ipc.emit("menu-pick", { senderFrame: {} }, token, 0);
  assert.deepEqual(done, []);
  ipc.emit("menu-pick", { senderFrame: mainFrame }, token, 0);
  assert.deepEqual(done, [1]);
  assert.equal(children.includes(view), false);
  // The same page is used again and must wake up before it draws.
  open();
  assert.equal(views.at(-1), view);
  awake(view, children);
  assert.deepEqual(view.bounds, pixel);
  view.webContents.emit("render-process-gone");
  assert.equal(children.includes(view), false);
  assert.equal(view.closed, true);
});
test("a menu that cannot load leaves nothing above the page", async () => {
  const { win, children } = setup();
  const page = { getURL: () => "", isDestroyed: () => false, focus() {} };
  const host = new MenuHost(
    win,
    () => ({ owner: 1, source: page, appearance: {} }),
    () => false,
  );
  host.open([{ label: "Копировать" }]);
  const view = views.at(-1);
  view.failed(Error("no file"));
  await settled();
  assert.equal(host.active, false);
  assert.deepEqual(children, []);
  assert.equal(view.closed, true);
});
test("address suggestions are awake while they load", async () => {
  const { win, children } = setup();
  const list = new SuggestionView(win);
  const data = { rows: [{}, {}], token: 3 };
  list.show(data, 100, 500);
  const view = views.at(-1);
  awake(view, children);
  assert.deepEqual(view.bounds, pixel);
  assert.deepEqual(view.sent, []);
  view.loaded();
  await settled();
  assert.deepEqual(view.sent, [["results", data]]);
  const place = { x: 100, y: 89, width: 500, height: 106 };
  assert.deepEqual(view.bounds, place);
  list.hide();
  assert.deepEqual(children, []);
  list.show(data, 100, 500);
  awake(view, children);
  assert.deepEqual(view.bounds, place);
  assert.equal(views.at(-1), view);
  list.show({ ...data, rows: [] }, 100, 500);
  assert.deepEqual(children, []);
  list.show(data, 100, 500);
  list.dispose();
  assert.deepEqual(children, []);
  assert.equal(view.closed, true);
});
