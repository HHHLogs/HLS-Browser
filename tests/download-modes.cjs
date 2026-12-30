const { app, BrowserWindow, webContents } = require("electron");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { setTimeout: pause } = require("node:timers/promises");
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
      ask: false,
      directory: root,
      turboMode: true,
    },
  }),
);
let tabs;
const { Tabs } = require("../dist/tabs");
const activate = Tabs.prototype.activate;
Tabs.prototype.activate = function (...args) {
  tabs = this;
  return activate.apply(this, args);
};
const pending = new Map();
const data = Buffer.alloc(65536, 123);
const server = require("node:http").createServer((req, res) => {
  if (req.url.startsWith("/get/")) {
    const name = req.url.slice(5);
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="' + name + '.zip"',
    );
    res.setHeader("Content-Length", data.length * 2);
    res.write(data);
    pending.set(name, res);
    res.on("close", () => pending.delete(name));
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end("<!doctype html><title>Local</title><body>Files</body>");
});
require("../dist/main");
async function until(label, fn, timeout = 12000) {
  const end = performance.now() + timeout;
  do {
    if (await fn()) return;
    await pause(45);
  } while (performance.now() < end);
  throw Error("Timeout: " + label);
}
async function run() {
  await app.whenReady();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  await until(
    "window",
    () => tabs?.active && BrowserWindow.getAllWindows().length,
  );
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const send = (...args) => ui("send(..." + JSON.stringify(args) + ")");
  await until("home", () => ui('!!$(".start")'));
  win.setSize(740, 490);
  await send("go", base + "/");
  await until(
    "website",
    () => tabs.current?.getURL() === base + "/" && !tabs.current.isLoading(),
  );
  const source = tabs.current;
  const original = tabs;
  const view = () =>
    win.contentView.children.find((v) =>
      v.webContents?.getURL().endsWith("/download-bubble.html"),
    );
  const panel = () => view()?.webContents;
  const read = (code) => panel()?.executeJavaScript(code, true);
  const toggle = () => ui('$("#download-toggle").click()');
  const visible = () =>
    panel() &&
    !panel().isLoading() &&
    read("!!document.querySelector('article')");
  const waitTheme = (theme) =>
    until(
      theme + " style",
      () =>
        panel() &&
        !panel().isLoading() &&
        read(
          'document.documentElement.dataset.theme==="' +
            theme +
            '"&&!!document.querySelector("article")',
        ),
    );
  const shot = async (theme) => {
    if (!process.env.HLS_SHOTS) return;
    await read("document.fonts.ready.then(()=>true)");
    await pause(120);
    fs.writeFileSync(
      path.join(process.env.HLS_SHOTS, "downloads-" + theme + ".png"),
      (await panel().capturePage()).toPNG(),
    );
  };
  for (let i = 1; i <= 5; i++) {
    source.downloadURL(base + "/get/file-" + i);
    await until("file " + i, () => tabs.ctx.downloads.summary.count === i);
  }
  await until(
    "4 of 5",
    () =>
      panel() &&
      !panel().isLoading() &&
      read('document.querySelectorAll("article").length===4'),
  );
  assert.deepEqual(
    await read('Array.from(document.querySelectorAll("bdi"),n=>n.textContent)'),
    ["file-5.zip", "file-4.zip", "file-3.zip", "file-2.zip"],
  );
  const box = view().getBounds();
  const [w, h] = win.getContentSize();
  assert(
    box.x >= 0 &&
      box.x + box.width <= w &&
      box.y >= 0 &&
      box.height + box.y <= h,
  );
  assert(
    await read(
      'document.querySelector("main").scrollHeight>document.querySelector("main").clientHeight&&document.querySelector("#all").getBoundingClientRect().bottom<=innerHeight',
    ),
  );
  assert(
    await ui(
      '$("#download-toggle").getBoundingClientRect().right<innerWidth&&$("#url").clientWidth>60',
    ),
  );
  assert(
    await read(
      'document.documentElement.hasAttribute("data-turbo")&&!document.getAnimations().length',
    ),
  );
  await waitTheme("dark");
  await shot("dark");
  await send("setting", "theme", "light");
  await waitTheme("light");
  await shot("light");
  await send("toggleNight");
  await waitTheme("night");
  await shot("night");
  await send("toggleNight");
  await waitTheme("light");
  await send("setting", "language", "en");
  await until("English text", () =>
    read('document.querySelector("#title").textContent==="Downloads"'),
  );
  await send("setting", "language", "ru");
  await until("Russian text", () =>
    read('document.querySelector("#title").textContent==="Загрузки"'),
  );
  console.log(
    "PASS 5 downloads, minimum window, accessible scroll and toolbar, Turbo, dark/light/Night and languages",
  );
  const close = async () => {
    const old = panel();
    old.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    await until("closing view", () => !panel() && old.isDestroyed());
  };
  await toggle();
  await until("auto panel closed", () => !panel());
  for (let i = 0; i < 8; i++) {
    await toggle();
    await until("show", visible);
    await close();
  }
  assert.equal(
    webContents
      .getAllWebContents()
      .filter((w) => w.getURL().endsWith("/download-bubble.html")).length,
    0,
  );
  await toggle();
  await until("last open", visible);
  panel().sendInputEvent({
    type: "keyDown",
    keyCode: "J",
    modifiers: ["control"],
  });
  await until("full manager", () =>
    ui(
      'document.querySelectorAll(".downloads-page [data-transfer]").length===5',
    ),
  );
  await ui(
    'const search=$("#main .downloads-page .filter")||$(".downloads-page .filter"); search.value="file-3";search.dispatchEvent(new Event("input"));true',
  );
  assert.equal(
    await ui(
      'document.querySelectorAll(".downloads-page [data-transfer]").length',
    ),
    1,
  );
  for (const res of pending.values()) res.end(data);
  await until(
    "all saved",
    () =>
      tabs.ctx.profile.transfers.filter((r) => r.status === "completed")
        .length === 5,
  );
  await until("filter retained", () =>
    ui(
      '$(".downloads-page .filter").value==="file-3"&&!!$(".downloads-page [data-download=show]")',
    ),
  );
  for (let i = 1; i <= 5; i++)
    assert.equal(
      fs.statSync(path.join(root, "file-" + i + ".zip")).size,
      data.length * 2,
    );
  console.log(
    "PASS transient view disposal, Ctrl+J, search and five completed files",
  );
  await send("switchSpace", false);
  await until(
    "private home",
    () =>
      tabs !== original &&
      ui('state.pixel&&!!$(".start")&&$("#download-toggle").hidden'),
  );
  await send("setting", "ask", false);
  await until("private preference", () => !tabs.ctx.profile.settings.ask);
  await send("go", base + "/private");
  await until(
    "private site",
    () =>
      tabs.current?.getURL() === base + "/private" && !tabs.current.isLoading(),
  );
  tabs.current.downloadURL(base + "/get/Pixel");
  await waitTheme("pixel");
  assert(
    await read(
      'document.body.innerText.includes("Pixel.zip")&&!document.body.innerText.includes("file-")',
    ),
  );
  await shot("pixel");
  pending.get("Pixel").end(data);
  await until("private completed", () =>
    read('!!document.querySelector("[data-download=show]")'),
  );
  await send("switchSpace", false);
  await until(
    "regular restored",
    () =>
      tabs === original &&
      !panel() &&
      ui('!state.pixel&&!$("#download-toggle").hidden'),
  );
  await toggle();
  await until("regular panel", visible);
  assert(
    await read(
      '!document.body.innerText.includes("Pixel.zip")&&document.body.innerText.includes("file-")',
    ),
  );
  assert.equal(tabs.ctx.profile.transfers.length, 5);
  assert(!source.isDestroyed());
  console.log(
    "PASS Pixel theme, transfer isolation on both workspace switches, original document intact",
  );
  // Exercise the full 1,000-row history cap without writing a synthetic
  // download to the user's profile or creating 1,000 files.
  const stress = await ui(`(()=>{
  const completed=Array.from({length:999},(_,i)=>({id:"x"+i,name:"Archive-"+i,host:"example.test",status:"completed",total:80,received:80,started:1730000000000+i}));
  const first={id:"live",name:"Current.zip",status:"progressing",total:1000,received:1,speed:10};
  const start=performance.now();
  const manager=downloads([first,...completed]);
  const built=performance.now();
  const node=manager.querySelector('[data-transfer="x998"]');
  const mutations=new MutationObserver(()=>{});
  mutations.observe(node,{childList:true,subtree:true,attributes:true});
  for(let i=2;i<=101;i++)manager.progress([{...first,received:i}]);
  const patched=performance.now();
  const filter=manager.querySelector(".filter");
  const count=manager.querySelectorAll("[data-transfer]").length;
  manager.refreshTransfers([{...first,status:"paused"},...completed]);
  const changes=mutations.takeRecords().length;
  mutations.disconnect();
  const retained=manager.querySelector('[data-transfer="x998"]')===node;
  filter.value="Archive-83";
  filter.dispatchEvent(new Event("input"));
  manager.progress([{...first,received:875}]);
  filter.value="";
  filter.dispatchEvent(new Event("input"));
  return {count,changes,retained,value:manager.querySelector("progress").value,buildMs:Math.round(built-start),patch100Ms:Math.round(patched-built)};
 })()`);
  assert.equal(stress.count, 1000);
  assert.equal(stress.changes, 0);
  assert(stress.retained);
  assert.equal(stress.value, 0.875);
  console.log(
    "PASS history at capacity, immutable rows and filtered progress",
    JSON.stringify(stress),
  );
  app.exit(0);
}
run().catch((e) => {
  console.error(e);
  app.exit(1);
});
