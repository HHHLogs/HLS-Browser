// Only localhost fixtures. The ongoing POST keeps its owner alive while the
// other documents freeze. The server decides when work can finish.
const { app, BrowserWindow } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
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
      closeToTray: true,
      checkUpdates: false,
      updateLists: false,
      persistence: true,
      smartSleep: true,
      smartAuto: false,
      turboMode: true,
      saveHistory: true,
    },
  }),
);
let blocked,
  loads = 0,
  writes = 0,
  tabs;
const { Tabs } = require("../dist/tabs");
const { Storage } = require("../dist/storage");
const activate = Tabs.prototype.activate;
Tabs.prototype.activate = function (...args) {
  tabs ??= this;
  return activate.apply(this, args);
};
const write = Storage.prototype.write;
Storage.prototype.write = function (...args) {
  writes++;
  return write.apply(this, args);
};
const server = require("node:http").createServer((req, res) => {
  if (req.url === "/work" && req.method === "POST") {
    req.resume();
    blocked = res;
    return;
  }
  if (!req.url.startsWith("/page")) {
    res.writeHead(404);
    res.end();
    return;
  }
  loads++;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end("<!doctype html><title>Test</title><body>Local session</body>");
});
require("../dist/main");
async function until(label, test, timeout = 10000) {
  const end = performance.now() + timeout;
  do {
    if (await test()) return;
    await pause(40);
  } while (performance.now() < end);
  throw Error("Timeout: " + label);
}
const run = async () => {
  await app.whenReady();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  await until(
    "browser",
    () => tabs?.active && BrowserWindow.getAllWindows().length,
  );
  const win = BrowserWindow.getAllWindows()[0];
  const shell = (w, code) => w.webContents.executeJavaScript(code, true);
  const send = (w, ...args) =>
    shell(w, "send(..." + JSON.stringify(args) + ")");
  await until("home", () => shell(win, '!!document.querySelector(".start")'));
  for (let n = 1; n <= 3; n++) {
    if (n > 1) await send(win, "new");
    const url = base + "/page" + n;
    await send(win, "go", url);
    await until(
      "page",
      () => tabs.current?.getURL() === url && !tabs.current.isLoading(),
    );
  }
  const [manual, quiet, busy] = tabs.items;
  const ctx = tabs.ctx;
  const store = ctx.profile.storage;
  const frame = (code) => quiet.view.webContents.executeJavaScript(code);
  await frame(`new Promise(resolve=>{
   const local=document.createElement("iframe");
   local.id="local";
   local.srcdoc="<input>";
   local.onload=()=>{local.contentDocument.querySelector("input").value="unfinished";resolve(true)};
   document.body.append(local);
 })`);
  assert.equal(
    await tabs.sleepTab(quiet.id),
    false,
    "draft inside an embedded document",
  );
  await frame(`new Promise(resolve=>{
   document.querySelector("#local").contentDocument.querySelector("input").value="";
   const opaque=document.createElement("iframe");
   opaque.id="opaque";
   opaque.sandbox="";
   opaque.srcdoc="<p>separate origin</p>";
   opaque.onload=()=>resolve(true);
   document.body.append(opaque);
 })`);
  assert.equal(
    await tabs.sleepTab(quiet.id),
    false,
    "opaque frame must be protected",
  );
  await frame('document.querySelector("#opaque").remove()');
  assert(await tabs.sleepTab(manual.id));
  const page = busy.view.webContents;
  await page.executeJavaScript(`
   window.n=0;
   const timer=setInterval(()=>document.title="Working "+(++n),55);
   fetch("/work",{method:"POST",body:"test"}).then(r=>r.text()).then(result=>{
     clearInterval(timer);
     document.title=result;
     window.ack=true;
   });
   true
 `);
  await until(
    "POST tracked",
    () => blocked && [...ctx.busyRequests.values()].includes(page.id),
  );
  win.hide();
  await until("other tab frozen", () => quiet.sleep.frozen);
  assert(manual.sleep.frozen && !manual.sleep.background);
  console.log(
    "PASS editing or inaccessible frames protected, quiet same-origin frame frozen",
  );
  assert(!busy.sleep.frozen && busy.sleep.waitingForIO);
  await pause(1150);
  const before = writes;
  await until("profile worker retired", () => !store.worker);
  assert.equal(writes, before, "no history writes for changing hidden titles");
  assert(!busy.sleep.frozen);
  assert.equal(tabs.quietTimer, undefined);
  blocked.end("Operation complete");
  await until("freeze after POST", () => busy.sleep.frozen);
  assert.equal(ctx.busyRequests.size, 0);
  assert.equal(tabs.pendingQuiet.size, 0);
  assert.equal(tabs.quietTimer, undefined);
  win.show();
  win.focus();
  await until("resume", () => !quiet.sleep.frozen && !busy.sleep.frozen);
  assert(await page.executeJavaScript("window.ack"));
  assert(manual.sleep.frozen);
  await until("last title", () =>
    ctx.profile.history.some((t) => t.title === "Operation complete"),
  );
  await ctx.profile.flush(false);
  assert(store.worker);
  assert.equal(loads, 3);
  console.log(
    "PASS protected POST, no hidden title writes, idle worker retired and reopened, event-driven freeze",
  );
  await send(win, "window");
  await until("two windows", () => BrowserWindow.getAllWindows().length === 2);
  const other = BrowserWindow.getAllWindows().find((w) => w !== win);
  await until("second shell", () =>
    shell(other, '!!document.querySelector(".start")'),
  );
  win.hide();
  await until(
    "hidden first window",
    () => busy.sleep.frozen && quiet.sleep.frozen,
  );
  assert(!store.resting, "a visible window still needs profile storage");
  await send(other, "setting", "sleepExcept", "127.0.0.1");
  await until("new exception", () => !busy.sleep.frozen && !quiet.sleep.frozen);
  assert(manual.sleep.frozen);
  await send(other, "setting", "sleepExcept", "");
  await until(
    "exception removed",
    () => busy.sleep.frozen && quiet.sleep.frozen,
  );
  await send(other, "setting", "smartSleep", false);
  await until("smart sleep off", () => !ctx.profile.settings.smartSleep);
  assert(tabs.items.every((t) => t.sleep.frozen));
  await send(other, "setting", "persistence", false);
  await until("opt out", () => !busy.sleep.frozen && !quiet.sleep.frozen);
  assert(manual.sleep.frozen);
  await send(other, "setting", "smartSleep", true);
  quiet.sleep.since = Date.now() - 3600000;
  await send(other, "setting", "persistence", true);
  await until("opt in", () => busy.sleep.frozen && quiet.sleep.frozen);
  win.show();
  await until("smart retained", () => !busy.sleep.frozen && quiet.sleep.smart);
  await send(other, "setting", "smartSleep", false);
  await until("smart released", () => !quiet.sleep.frozen);
  assert(manual.sleep.frozen);
  assert.equal(loads, 3);
  const owner = page.id;
  await send(win, "close", busy.id);
  await until("remove owner listener", () => !ctx.afterActivity.has(owner));
  assert.equal(ctx.afterActivity.size, 2);
  console.log(
    "PASS two-window exceptions, manual sleep, Smart Sleep deadlines, opt-out, listener cleanup",
  );
  app.exit(0);
};
run().catch((e) => {
  console.error(e);
  app.exit(1);
});
