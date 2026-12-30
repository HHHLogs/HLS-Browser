const { app, BrowserWindow } = require("electron");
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
    },
  }),
);
const chunk = Buffer.alloc(128 * 1024);
const server = require("node:http").createServer((req, res) => {
  if (req.url === "/instant") {
    res.setHeader("Content-Disposition", 'attachment; filename="Small.txt"');
    res.end("Quick sample");
    return;
  }
  if (["/file", "/unknown"].includes(req.url)) {
    const known = req.url === "/file";
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="' + (known ? "Aurora.zip" : "Images.zip") + '"',
    );
    if (known) res.setHeader("Content-Length", chunk.length * 90);
    let count = 0;
    const interval = setInterval(() => {
      res.write(chunk);
      if (++count === 90) res.end();
    }, 100);
    res.on("close", () => clearInterval(interval));
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(
    `<!doctype html><title>Архивы</title><body style="background:#f5f7fc;font:16px system-ui;color:#243452;padding:60px"><h2>Файлы проекта</h2><a href="/file">Скачать Aurora.zip</a></body>`,
  );
});
let tabs;
const { Tabs } = require("../dist/tabs");
const activate = Tabs.prototype.activate;
Tabs.prototype.activate = function (...args) {
  tabs = this;
  return activate.apply(this, args);
};
require("../dist/main");
async function until(label, fn) {
  for (let i = 0; i < 220; i++) {
    if (await fn()) return;
    await pause(50);
  }
  throw Error(label);
}
async function test() {
  await app.whenReady();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  await until("ready", () => BrowserWindow.getAllWindows()[0]);
  const win = BrowserWindow.getAllWindows()[0],
    ui = (code) => win.webContents.executeJavaScript(code, true);
  const send = (...args) => ui("send(..." + JSON.stringify(args) + ")");
  await until("home", () => ui('!!document.querySelector(".start")'));
  win.setSize(1240, 704);
  await send("go", base + "/other");
  await until(
    "other",
    () =>
      tabs.current?.getURL() === base + "/other" && !tabs.current.isLoading(),
  );
  const other = tabs.active;
  await send("new");
  await send("go", base + "/");
  const views = () =>
    win.contentView.children.map((v) => v.webContents).filter(Boolean);
  const guest = () => views().find((w) => w.getURL() === base + "/");
  const panel = () =>
    views().find((w) => w.getURL().endsWith("/download-bubble.html"));
  const read = (code) => panel()?.executeJavaScript(code, true);
  const content = () => read("document.body.innerText");
  const press = async (selector) => {
    const wc = panel();
    const point = await read(
      "(()=>{const r=document.querySelector(" +
        JSON.stringify(selector) +
        ").getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()",
    );
    for (const type of ["mouseDown", "mouseUp"])
      wc.sendInputEvent({ type, button: "left", clickCount: 1, ...point });
  };
  await until("page", () => guest() && !guest().isLoading());
  const page = guest();
  await page.executeJavaScript('document.querySelector("a").click()', true);
  await until("popup", () => panel() && !panel().isLoading());
  await until("real ETA", async () => (await content())?.includes("Осталось"));
  console.log(await content());
  assert(
    await read("typeof window.hls==='undefined'&&typeof require==='undefined'"),
  );
  assert(
    await page.executeJavaScript("typeof window.transferPanel==='undefined'"),
  );
  assert(await ui('$("#download-toggle").ariaLabel.includes("Осталось")'));
  assert.equal(
    await read('document.querySelector("section").scrollWidth>innerWidth'),
    false,
  );
  assert(
    await read(
      'document.querySelector("progress").value>0&&document.querySelector("progress").value<1',
    ),
  );
  if (process.env.HLS_SHOTS) {
    if (process.platform === "linux") {
      const { x, y, width, height } = win.getBounds();
      require("node:child_process").execFileSync("import", [
        "-window",
        "root",
        "-crop",
        width + "x" + height + "+" + x + "+" + y,
        path.join(process.env.HLS_SHOTS, "download.png"),
      ]);
    }
    fs.writeFileSync(
      path.join(process.env.HLS_SHOTS, "panel.png"),
      (await panel().capturePage()).toPNG(),
    );
  }
  const click = (action) =>
    read('document.querySelector("[data-download=' + action + ']").click()');
  await click("pause");
  await until("paused", () =>
    read('!!document.querySelector("[data-download=resume]")'),
  );
  await press("#close");
  await until("closed", () => !panel());
  await ui('$("#download-toggle").click()');
  await until(
    "reopen",
    () =>
      panel() &&
      !panel().isLoading() &&
      read('!!document.querySelector("[data-download=resume]")'),
  );
  await read(
    'document.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown"}))',
  );
  assert(await read('document.activeElement.tagName==="BUTTON"'));
  panel().sendInputEvent({ type: "keyDown", keyCode: "Escape" });
  await until("escape", () => !panel());
  await ui('$("#download-toggle").click()');
  await until(
    "reopen after escape",
    () =>
      panel() &&
      !panel().isLoading() &&
      read('!!document.querySelector("[data-download=resume]")'),
  );
  await click("resume");
  await until("resume", () =>
    read('!!document.querySelector("[data-download=pause]")'),
  );
  page.downloadURL(base + "/unknown");
  await until("unknown size", async () =>
    (await content())?.includes("Размер неизвестен"),
  );
  assert.equal(await read('document.querySelectorAll("article").length'), 2);
  await click("cancel");
  await until("cancelled", async () => (await content())?.includes("Отменено"));
  win.close();
  await until("background", () => !win.isVisible() && !panel());
  await until("other tab allowed to freeze", () => other.sleep.frozen);
  assert(!tabs.active.sleep.frozen);
  assert.equal(tabs.ctx.downloads.observers.size, 0);
  assert.equal(tabs.ctx.downloads.pending, undefined);
  await until(
    "file",
    () =>
      fs.existsSync(path.join(root, "Aurora.zip")) &&
      fs.statSync(path.join(root, "Aurora.zip")).size === chunk.length * 90,
  );
  await until(
    "source frozen on download completion",
    () => tabs.active.sleep.frozen,
  );
  assert(other.sleep.frozen);
  win.show();
  win.focus();
  await until("synced", () => ui('$("#download-progress").hidden'));
  assert.equal(page, guest());
  assert(await ui('!$("#download-toggle").hidden'));
  await ui('$("#download-toggle").click()');
  await until(
    "completed file",
    () =>
      panel() &&
      !panel().isLoading() &&
      read('!!document.querySelector("[data-download=show]")'),
  );
  await press("#all");
  await until("closed after manager", () => !panel());
  await until("manager", () =>
    ui('!!document.querySelector("[data-download=show]")'),
  );
  console.log(
    "PASS progress, ETA, pause/resume, unknown size, parallel cancel, targeted sleep, tray completion, recent files, manager",
  );
  // Supply only the destination a user would select. Use the real
  // Electron item, including the case with no intermediate speed event.
  await send("setting", "ask", true);
  await until("ask enabled", () => tabs.ctx.profile.settings.ask);
  await send("new");
  await send("go", base + "/quick");
  await until(
    "quick site",
    () =>
      tabs.current?.getURL() === base + "/quick" && !tabs.current.isLoading(),
  );
  const chosen = path.join(root, "Chosen.txt");
  tabs.ctx.session.once("will-download", (_, item) => item.setSavePath(chosen));
  tabs.current.downloadURL(base + "/instant");
  await until(
    "short download announced",
    () =>
      panel() &&
      !panel().isLoading() &&
      read(
        'document.querySelector("article bdi")?.textContent==="Chosen.txt"&&!!document.querySelector("article [data-download=show]")',
      ),
  );
  assert.equal(fs.readFileSync(chosen, "utf8"), "Quick sample");
  const quick = panel();
  await read(
    'document.documentElement.dispatchEvent(new MouseEvent("mouseenter"))',
  );
  await pause(8900);
  assert.equal(panel(), quick, "the panel stays while hovered");
  await read(
    'document.documentElement.dispatchEvent(new MouseEvent("mouseleave"))',
  );
  await until("auto-dismiss", () => !panel() && quick.isDestroyed());
  assert(
    await ui(
      '!$("#download-toggle").hidden && !$("#download-progress progress")',
    ),
  );
  console.log(
    "PASS supplied save destination, immediate completion, hover and automatic disposal",
  );
  app.exit(0);
}
test().catch((e) => {
  console.error(e);
  app.exit(1);
});
