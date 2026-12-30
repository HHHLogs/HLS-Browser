const { app, BrowserWindow, powerMonitor } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const pause = require("node:timers/promises").setTimeout;
const root = process.argv[2];
assert(root && fs.readdirSync(root).length === 0);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
fs.writeFileSync(
  path.join(root, "profile.json"),
  JSON.stringify({
    welcomeStep: null,
    settings: {
      checkUpdates: false,
      updateLists: false,
      closeToTray: true,
      ask: false,
      directory: root,
      turboMode: true,
    },
  }),
);
let tabs;
const { Tabs } = require("../dist/tabs");
const activate = Tabs.prototype.activate;
Tabs.prototype.activate = function () {
  tabs = this;
  return activate.call(this);
};
const server = require("node:http").createServer((req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(
    `<!doctype html><title>Local fixture</title><body style="background:#f5f7fc;font:18px system-ui;color:#243452;padding:60px"><h2>Локальная проверка</h2><a href="/file">Скачать архив</a><script>window.i=0;window.events=[];for(const k of ["freeze","resume"])document.addEventListener(k,()=>events.push([k,i]));setInterval(()=>{const t=performance.now()+4;while(performance.now()<t){};i++},60);</script>`,
  );
});
require("../dist/main");
async function until(label, fn) {
  for (let i = 0; i < 180; i++) {
    if (await fn()) return;
    await pause(50);
  }
  throw Error(label);
}
async function test() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  await until("ready", () => tabs && BrowserWindow.getAllWindows()[0]);
  const win = BrowserWindow.getAllWindows()[0],
    ui = (code) => win.webContents.executeJavaScript(code, true);
  const send = (...args) => ui("send(..." + JSON.stringify(args) + ")");
  await until("home", () => ui('!!document.querySelector(".start")'));
  for (let n = 0; n < 3; n++) {
    if (n) await send("new");
    const url = base + "/" + n;
    await send("go", url);
    await until(
      "site",
      () => tabs.current?.getURL() === url && !tabs.current.isLoading(),
    );
  }
  const page = tabs.current;
  await page.executeJavaScript("window.marker=431");
  const sample = async (label) => {
    await pause(1500);
    app.getAppMetrics();
    await pause(4500);
    const m = app.getAppMetrics();
    if (process.env.HLS_DETAIL)
      console.log(m.map((p) => [p.type, p.pid, p.cpu.percentCPUUsage]));
    console.log(
      label,
      JSON.stringify({
        cpu: +m.reduce((v, p) => v + p.cpu.percentCPUUsage, 0).toFixed(3),
        workingSetMiB: Math.round(
          m.reduce((v, p) => v + p.memory.workingSetSize, 0) / 1024,
        ),
        frozen: tabs.items.filter((t) => t.sleep?.frozen).length,
        processes: m.length,
      }),
    );
  };
  await sample("visible");
  win.close();
  await until("hidden", () => !win.isVisible());
  await sample("tray");
  if (process.env.HLS_DETAIL) await sample("tray-settled");
  assert(tabs.items.every((t) => t.sleep.frozen));
  win.show();
  win.focus();
  await until("awake", () => tabs.items.every((t) => !t.sleep.frozen));
  assert.equal(await page.executeJavaScript("marker"), 431);
  for (const t of tabs.items) {
    const events = await t.view.webContents.executeJavaScript("window.events");
    assert.deepEqual(
      events.map(([name]) => name),
      ["freeze", "resume"],
    );
    assert.equal(events[0][1], events[1][1], "timer stopped throughout freeze");
  }
  await send("deepSleep");
  await until("deep", () =>
    ui('document.querySelector("#deep")?.dataset.phase==="Sleeping"'),
  );
  await sample("deep");
  await send("wake");
  await until("resume", () => !tabs.active.sleep.frozen && !tabs.deep);
  assert.equal(await page.executeJavaScript("marker"), 431);
  console.log("PASS tray, Deep Sleep and same document after wake");
  // Headless Xvfb by itself has no window manager. Opt in under a WM.
  if (process.platform === "win32" || process.env.HLS_TEST_MINIMIZE) {
    win.minimize();
    await until("minimized", () => win.isMinimized());
    await until("minimized freeze", () =>
      tabs.items.every((t) => t.sleep.frozen),
    );
    win.restore();
    await until(
      "restored",
      () => !win.isMinimized() && tabs.items.every((t) => !t.sleep.frozen),
    );
    assert.equal(await page.executeJavaScript("marker"), 431);
    console.log("PASS minimize and restore without navigation");
  }
  // Simulate Electron lock notifications, without locking the test desktop.
  powerMonitor.emit("lock-screen");
  await until("locked visible window", () =>
    tabs.items.every((t) => t.sleep.frozen),
  );
  assert(
    await ui(
      'effects.background&&document.documentElement.hasAttribute("data-resting")',
    ),
  );
  assert(win.isVisible());
  powerMonitor.emit("unlock-screen");
  await until("unlocked", () => tabs.items.every((t) => !t.sleep.frozen));
  assert.equal(await page.executeJavaScript("marker"), 431);
  win.hide();
  await until("tray before lock", () =>
    tabs.items.every((t) => t.sleep.frozen),
  );
  powerMonitor.emit("lock-screen");
  powerMonitor.emit("unlock-screen");
  await pause(500);
  assert(!win.isVisible() && tabs.items.every((t) => t.sleep.frozen));
  win.show();
  await until("show after lock", () =>
    tabs.items.every((t) => !t.sleep.frozen),
  );
  console.log(
    "PASS lock-screen notifications keep hidden windows asleep and restore visible ones",
  );
  const first = tabs.items[0];
  assert(await tabs.sleepTab(first.id));
  win.close();
  await until("background freeze", () =>
    tabs.items.every((t) => t.sleep.frozen),
  );
  await send("deepSleep");
  await until("deep while hidden", () =>
    ui('document.querySelector("#deep")?.dataset.phase==="Sleeping"'),
  );
  win.show();
  await send("wake");
  await until(
    "wake owned only",
    () => !tabs.deep && tabs.items.slice(1).every((t) => !t.sleep.frozen),
  );
  assert(first.sleep.frozen);
  await first.sleep.wake();
  await page.executeJavaScript(
    'const draft=document.body.appendChild(document.createElement("input"));draft.value="draft"',
  );
  win.close();
  await until("second hide", () => first.sleep.frozen);
  await pause(300);
  assert(!tabs.active.sleep.frozen);
  win.show();
  await until("resume again", () => tabs.items.every((t) => !t.sleep.frozen));
  assert.equal(await page.executeJavaScript("draft.value"), "draft");
  await send("setting", "persistence", false);
  await until("setting", () => !tabs.ctx.profile.settings.persistence);
  win.close();
  await pause(850);
  assert(tabs.items.every((t) => !t.sleep.frozen));
  win.show();
  console.log(
    "PASS hidden deep sleep, manual sleep retained, draft protected and opt-out",
  );
  app.exit(0);
}
test().catch((e) => {
  console.error(e);
  app.exit(1);
});
