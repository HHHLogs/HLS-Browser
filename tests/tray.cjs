const { app, Tray, BrowserWindow } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = process.argv[2];
assert(root && fs.readdirSync(root).length === 0);
app.setPath("userData", root);
app.setPath("sessionData", root);
let icon, menu;
const original = Tray.prototype.setContextMenu;
Tray.prototype.setContextMenu = function (m) {
  icon = this;
  menu = m;
  return original.call(this, m);
};
const profile = new (require("../dist/settings").Profile)();
Object.assign(profile.settings, {
  checkUpdates: false,
  updateLists: false,
  turboMode: true,
  closeToTray: true,
});
fs.writeFileSync(
  path.join(root, "profile.json"),
  JSON.stringify({ welcomeStep: null, settings: profile.settings }),
);
require("../dist/main");
const pause = require("node:timers/promises").setTimeout;
async function until(label, fn) {
  for (let i = 0; i < 500; i++) {
    if (await fn()) return;
    await pause(50);
  }
  throw Error(label);
}
const pick = (id) => {
  const item = menu.getMenuItemById(id);
  assert(item.enabled, id);
  item.click();
};
async function test() {
  await until(
    "tray",
    () => icon && menu && BrowserWindow.getAllWindows().length,
  );
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const ready = (code) => until(code, () => ui(code).catch(() => false));
  await ready("state?.welcomeStep===null&&!!document.querySelector('.start')");
  win.close();
  await until("hidden", () => !win.isVisible());
  icon.emit("click");
  await until("visible", () => win.isVisible());
  pick("new");
  await ready("state.tabs.length===2");
  win.close();
  await until("multiple tabs hidden", () => !win.isVisible());
  pick("pixel");
  await ready("state.pixel");
  pick("pixel");
  await pause(150);
  assert(await ui("state.pixel"));
  win.close();
  await until("pixel close", () => !win.isVisible());
  icon.emit("click");
  await ready("!state.pixel&&state.tabs.length===2");
  console.log("PASS tray hide/restore, new tab, Pixel closed");
  win.close();
  pick("sleep");
  await until("asleep", () => !menu.getMenuItemById("new").enabled);
  assert(!win.isVisible());
  pick("sleep");
  await until(
    "awake",
    () => win.isVisible() && menu.getMenuItemById("new").enabled,
  );
  await ready("!document.querySelector('#deep')");
  pick("downloads");
  await ready("current.page==='downloads'");
  pick("private");
  await until("private", () => BrowserWindow.getAllWindows().length === 2);
  const incognito = BrowserWindow.getAllWindows().find((w) => w !== win);
  await until("private ready", () =>
    incognito.webContents
      .executeJavaScript("state.incognito")
      .catch(() => false),
  );
  incognito.close();
  await until("private destroyed", () => incognito.isDestroyed());
  await ui('send("setting","closeToTray",false)');
  await until("disabled", () => icon.isDestroyed());
  await ui('send("setting","closeToTray",true)');
  await until("enabled", () => !icon.isDestroyed());
  win.close();
  await until("hidden again", () => !win.isVisible());
  require("../dist/windows").openExternalLink();
  await until("relaunch", () => win.isVisible());
  console.log(
    "PASS tray sleep and wake, private window, downloads, toggle, second launch",
  );
  win.close();
  app.once("will-quit", () => {
    assert(icon.isDestroyed());
    console.log("PASS tray quit");
  });
  pick("exit");
}
app
  .whenReady()
  .then(test)
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
