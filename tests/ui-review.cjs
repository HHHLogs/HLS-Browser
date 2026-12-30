// Desktop end-to-end run. All pages, favicons and profiles are local.
const { app, BrowserWindow, webContents, nativeImage } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const [root, dpi] = process.argv.slice(2);
const scale = Number(dpi),
  out = process.env.HLS_UI_CAPTURES;
app.commandLine.appendSwitch("force-device-scale-factor", dpi);
// Remote desktop asks Windows programs not to animate, this run checks effects.
app.commandLine.appendSwitch("force-prefers-no-reduced-motion");
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
const profile = new (require("../dist/settings").Profile)();
profile.welcomeStep = null;
Object.assign(profile.settings, {
  checkUpdates: false,
  nightAnimations: false,
  turboMode: true,
});
// Only the saved fields. The running object also holds its storage worker.
fs.writeFileSync(
  path.join(root, "profile.json"),
  JSON.stringify({ welcomeStep: null, settings: profile.settings }),
);
const server = require("node:http").createServer((req, res) => {
  if (req.url === "/icon.png") {
    res.setHeader("Content-Type", "image/png");
    return res.end(
      nativeImage
        .createFromPath(path.resolve("ui/generated/app.png"))
        .resize({ width: 16 })
        .toPNG(),
    );
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(
    '<title>Локальная страница</title><link rel="icon" href="/icon.png"><style>body{background:#f1f5fa;font:18px sans-serif;padding:20%}</style><h1>Страница для проверки</h1><input value="Test">',
  );
});
const errors = [];
app.on("web-contents-created", (_, wc) =>
  wc.on("console-message", (d) => {
    if (d.level === "error") errors.push(d.message);
  }),
);
require("../dist/main");
async function until(label, test) {
  for (let i = 0; i < 170; i++) {
    if (await test()) return;
    await pause(45);
  }
  throw Error(label + " " + errors.join(" "));
}
function key(w, keyCode, modifiers = []) {
  for (const type of ["keyDown", "keyUp"])
    w.sendInputEvent({ type, keyCode, modifiers });
}
function mouse(w, x, y, button = "left") {
  for (const type of ["mouseDown", "mouseUp"])
    w.sendInputEvent({ type, x, y, button, clickCount: 1 });
}
async function run() {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  await until("window", () => BrowserWindow.getAllWindows().length);
  const win = BrowserWindow.getAllWindows()[0],
    w = win.webContents;
  const ui = (code) => w.executeJavaScript(code, true);
  const wait = (name, code) => until(name, () => ui(code));
  const click = (selector) =>
    ui("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const send = (...args) =>
    ui("window.hls.send(..." + JSON.stringify(args) + ")");
  const capture = async (name, rect) => {
    const reference = path.join(__dirname, "fixtures", "ui", name + ".png");
    const compare = process.platform === "linux" && name.endsWith("-menu");
    if (!compare && !out) return;
    await ui(
      "document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))",
    );
    await pause(260);
    const bitmap = await win.capturePage(rect);
    assert(!bitmap.isEmpty());
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, name + ".png"), bitmap.toPNG());
    }
    if (compare) {
      const baseline = nativeImage.createFromPath(reference);
      assert.deepEqual(bitmap.getSize(), baseline.getSize(), name);
      const a = bitmap.toBitmap(),
        b = baseline.toBitmap();
      let changed = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (
          Math.max(
            Math.abs(a[i] - b[i]),
            Math.abs(a[i + 1] - b[i + 1]),
            Math.abs(a[i + 2] - b[i + 2]),
          ) > 25
        )
          changed++;
      }
      const fraction = (changed * 4) / a.length;
      console.log("VISUAL", name, fraction);
      assert(fraction < 0.03, name + " visual regression");
    }
  };
  await wait(
    "shell",
    'typeof state!=="undefined"&&state?.settings.turboMode&&!!$(".start")',
  );
  assert(Math.abs((await ui("devicePixelRatio")) - scale) < 0.01);
  const resize = async (width, height) => {
    win.setContentSize(width, height);
    await wait(
      "resize " + width + "x" + height,
      "Math.abs(innerWidth-" +
        width +
        ")<=2&&Math.abs(innerHeight-" +
        height +
        ")<=2",
    );
    await ui(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))",
    );
    await pause(220);
  };
  const menu = () =>
    win.contentView.children.find((v) =>
      v.webContents.getURL().endsWith("/menu.html"),
    );
  const fit = async (selector) => {
    const details = await ui(
      "(()=>{const p=document.querySelector(" +
        JSON.stringify(selector) +
        ');if(!p)return null;const r=p.getBoundingClientRect();return [r.x,r.y,r.right,r.bottom,innerWidth,innerHeight,p.id==="tabs"?0:p.scrollWidth-p.clientWidth]})()',
    );
    assert(
      details &&
        details[0] >= -1 &&
        details[1] >= -1 &&
        details[2] <= details[4] + 1 &&
        details[3] <= details[5] + 1 &&
        details[6] <= 2,
      selector + " " + details,
    );
  };
  for (const [width, height] of [
    [1280, 720],
    [1366, 768],
    [1920, 1080],
    [2560, 1440],
    [3840, 2160],
    [740, 490],
  ]) {
    const min = width === 740;
    const a = min ? width : Math.max(740, Math.round(width / scale)),
      b = min ? height : Math.max(490, Math.round(height / scale));
    await resize(a, b);
    await fit("nav");
    for (const control of [
      "#address",
      "#smart-connect",
      "nav [data-action=menu]",
      "#tabs",
    ])
      await fit(control);
    await click("nav [data-action=menu]");
    await wait("menu open", '!!$("#popup:popover-open")');
    await fit("#popup");
    key(w, "Escape");
    await wait("menu escape", '!$("#popup:popover-open")');
    await click("#smart-connect");
    await wait("Connect", 'drawer.key==="smart"&&!!$(".smart-actions")');
    await fit("#drawer");
    await fit(".smart-actions");
    await click("#smart-connect");
    await wait("drawer detached", '$("#drawer").hidden');
    console.log(
      "PASS layout",
      scale,
      width,
      height,
      await win.getContentSize(),
    );
  }
  if (scale !== 1) return;
  await resize(1280, 720);
  if (process.env.HLS_UI_WM) {
    win.maximize();
    await until("maximize", () => win.isMaximized());
    await fit("nav");
    win.unmaximize();
    await until("restore", () => !win.isMaximized());
    win.setFullScreen(true);
    await until("fullscreen", () => win.isFullScreen());
    await pause(300);
    win.setFullScreen(false);
    await until("exit fullscreen", () => !win.isFullScreen());
    win.minimize();
    await until("minimize", () => win.isMinimized());
    win.restore();
    win.focus();
    await until(
      "restore minimized",
      () => !win.isMinimized() && win.isFocused(),
    );
    await resize(1280, 720);
    console.log("PASS WM");
  }
  const togglePixel = async (enter) => {
    await click(".logo");
    await wait(
      "workspace",
      "state.pixel===" + enter + "&&!pixelSwitch.pending",
    );
  };
  for (const mode of ["dark", "light", "night", "pixel"]) {
    if (mode === "light") await send("setting", "theme", "light");
    if (mode === "night") await send("toggleNight");
    if (mode === "pixel") await togglePixel(true);
    await wait(mode, 'document.documentElement.dataset.theme==="' + mode + '"');
    await click("nav [data-action=menu]");
    await wait("menu", '!!$("#popup:popover-open")');
    await fit("#popup");
    const rect = await ui(
      '(()=>{const {x,y,width,height}=$("#popup").getBoundingClientRect();return {x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)}})()',
    );
    assert.equal(
      await ui(
        'Array.from($("#popup").querySelectorAll("button")).filter(b=>b.textContent.includes("Новая папка для вкладок")).length',
      ),
      1,
    );
    await capture(mode + "-menu", rect);
    key(w, "End");
    await wait("End", 'document.activeElement===$("#popup button:last-child")');
    key(w, "Home");
    await wait(
      "Home",
      'document.activeElement===$("#popup button:first-child")',
    );
    mouse(w, 90, 180);
    await wait("outside click", '!$("#popup:popover-open")');
    await click("#smart-connect");
    await wait("smart card", '!!$("#drawer .smart-panel")');
    await capture(mode + "-connect");
    key(w, "Escape");
    await wait("drawer escape", '$("#drawer").hidden');
    if (mode === "pixel") assert(await ui('$("#island").inert'));
    console.log("PASS controls", mode);
  }
  await togglePixel(false);
  await send("toggleNight");
  await send("setting", "theme", "dark");
  await wait("standard", 'document.documentElement.dataset.theme==="dark"');
  for (const name of [
    "overview",
    "history",
    "bookmarks",
    "downloads",
    "extensions",
    "themes",
    "settings",
    "connect",
  ]) {
    await ui('drawer.select("' + name + '")');
    await wait(
      "island " + name,
      'drawer.key==="' + name + '"&&!!$("#drawer section")',
    );
    assert.equal(await ui("state.tabs.length"), 1);
    await fit("#drawer .drawer-content");
    await click(".drawer-close");
    await wait("island closes", '$("#drawer").hidden');
  }
  await send("setting", "turboMode", false);
  await wait("restore effects", "!effects.instant&&!!ambient.canvas");
  await ui('for(let i=0;i<9;i++)drawer.select("history")');
  await wait("rapid toggle", 'drawer.key==="history"');
  await send("setting", "turboMode", true);
  await wait(
    "turbo stops effects",
    "effects.instant&&!ambient.canvas&&!ambient.frame&&!pixels.frame&&!document.getAnimations().length",
  );
  await click(".drawer-close");
  await wait("hidden", '$("#drawer").hidden');
  await send("group", await ui("current.id"), "Тест");
  await wait("group", 'current.group==="Тест"');
  await send("new");
  await wait("second", "state.tabs.length===2");
  const active = await ui("current.id");
  await send("groupRename", "Тест");
  await wait("naming a folder", '$("#confirm input")?.value==="Тест"');
  key(w, "Escape");
  await wait("naming cancelled", '!$("dialog[open]")');
  await ui('bookmarkEditor({folders:["Тест"]})');
  await click(".name-options button");
  await wait("dialog dropdown", '!!$("dialog #popup:popover-open")');
  key(w, "Escape");
  await wait("dropdown only", '!$("#popup:popover-open")&&!!$("dialog[open]")');
  await click(".name-options button");
  await click("#popup button");
  assert.equal(await ui('$(".name-options input").value'), "Тест");
  await ui(
    '(()=>{const box=$("#bookmark-editor");box.close();box.remove()})()',
  );
  await wait("exit modal", '!$("dialog[open]")&&!!$("body>#popup")');
  await ui(`(()=>{
  const [a,b]=document.querySelectorAll(".tab"),dataTransfer=new DataTransfer();
  const fire=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer,clientX:b.getBoundingClientRect().right-2}));
  fire(a,"dragstart");fire(b,"dragover");fire(b,"drop");fire(a,"dragend");
 })()`);
  await wait(
    "drag reorder",
    "state.tabs[0].id===" + active + "&&current.id===" + active,
  );
  await ui('$(".tab.active").focus()');
  key(w, "Right");
  await wait("arrow tab", "current.id!==" + active);
  await send("close", active);
  await wait("one tab", "state.tabs.length===1");
  await ui('for(let i=0;i<35;i++)send("new")');
  await wait(
    "many tabs",
    'state.tabs.length===36&&$("#tabs").children.length===36',
  );
  assert.equal(await ui("new Set(state.tabs.map(t=>t.id)).size"), 36);
  await ui('for(const t of state.tabs.slice(1))send("close",t.id)');
  await wait(
    "close many",
    'state.tabs.length===1&&$("#tabs").children.length===1',
  );
  await click("nav [data-action=menu]");
  await wait("menu before theme", '!!$("#popup:popover-open")');
  await send("setting", "theme", "light");
  await wait(
    "dismiss on theme",
    '!$("#popup:popover-open")&&state.settings.theme==="light"',
  );
  await send("setting", "theme", "dark");
  await send("editBookmark");
  await wait("modal", '!!$("#bookmark-editor[open]")');
  key(w, "Escape");
  await wait("modal close", '!$("#bookmark-editor")');
  await send(
    "go",
    "http://127.0.0.1:" + server.address().port + "/long/path?test=yes",
  );
  const guest = () =>
    win.contentView.children.find((v) =>
      v.webContents.getURL().startsWith("http://127."),
    )?.webContents;
  await until("web loaded", () => guest() && !guest().isLoading());
  await wait("favicon", '!!$(".tab.active img.tabicon")');
  const site = guest();
  await site.executeJavaScript("window.marker=73");
  const layerOpen = async () => {
    // While it loads, the layer is one transparent pixel, see src/layer.ts.
    await until(
      "menu layer",
      () => menu()?.getVisible() && menu().getBounds().width > 1,
    );
    const v = menu(),
      box = v.getBounds(),
      [a, b] = win.getContentSize();
    assert(
      box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= a &&
        box.y + box.height <= b &&
        box.width >= 200 &&
        box.height >= 38,
      JSON.stringify(box),
    );
    assert.equal(
      await v.webContents.executeJavaScript("typeof window.hls"),
      "undefined",
    );
    return v.webContents;
  };
  const detached = () => until("remove layer", () => !menu());
  mouse(site, 1120, 480, "right");
  let overlay = await layerOpen();
  if (out)
    fs.writeFileSync(
      path.join(out, "guest-context.png"),
      (await overlay.capturePage()).toPNG(),
    );
  if (process.env.HLS_UI_CRASH) {
    const old = overlay.id;
    overlay.forcefullyCrashRenderer();
    await detached();
    mouse(site, 1120, 480, "right");
    overlay = await layerOpen();
    assert.notEqual(overlay.id, old);
    assert.equal(await site.executeJavaScript("window.marker"), 73);
    console.log("PASS recovery after induced menu renderer crash");
  }
  key(overlay, "Escape");
  await detached();
  await click("nav [data-action=menu]");
  overlay = await layerOpen();
  await overlay.executeJavaScript(
    'document.querySelector("[aria-haspopup]").click()',
  );
  await until("zoom submenu", () =>
    overlay.executeJavaScript('document.body.innerText.includes("Увеличить")'),
  );
  key(overlay, "Left");
  await until("parent menu", () =>
    overlay.executeJavaScript('!!document.querySelector("[aria-haspopup]")'),
  );
  mouse(site, 250, 240);
  await detached();
  assert.equal(await site.executeJavaScript("window.marker"), 73);
  await click("#scheme");
  overlay = await layerOpen();
  if (out)
    fs.writeFileSync(
      path.join(out, "guest-permissions.png"),
      (await overlay.capturePage()).toPNG(),
    );
  await resize(1140, 680);
  await detached();
  await click("#smart-connect");
  await wait("smart above site", 'drawer.key==="smart"');
  mouse(site, 300, 225);
  await wait("outside panel", '$("#drawer").hidden');
  await ui('$("#engine").focus()');
  key(w, "Down");
  overlay = await layerOpen();
  await until("engine choices", () =>
    overlay.executeJavaScript(
      'document.querySelectorAll("[role=menuitemradio]").length>=4',
    ),
  );
  key(overlay, "Escape");
  await detached();
  w.focus();
  await ui(
    '$("#url").focus();$("#url").value="holding";$("#url").setSelectionRange(1,4)',
  );
  const [x, y] = await ui(
    '(()=>{const r=$("#url").getBoundingClientRect();return [Math.round(r.x+12),Math.round(r.y+8)]})()',
  );
  mouse(w, x, y, "right");
  overlay = await layerOpen();
  key(overlay, "End");
  key(overlay, "Enter");
  await detached();
  await wait(
    "select all in shell",
    'document.activeElement===$("#url")&&$("#url").selectionStart===0&&$("#url").selectionEnd===7',
  );
  await ui('$("#url").blur()');
  console.log("PASS editing, drag, grouped tabs, drop-downs and outside click");
  await ui(
    '$(".tab.active").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,clientX:100,clientY:30}))',
  );
  overlay = await layerOpen();
  key(overlay, "W", ["control"]);
  await detached();
  await wait("closed via accelerator", "!current.url");
  await send("recent");
  await wait("recent", '!!$("#popup:popover-open img")');
  assert.equal(
    await ui('$("#popup button span").textContent'),
    "Локальная страница",
  );
  await capture("recent");
  await click("#popup button");
  await until("restored page", () => guest() && !guest().isLoading());
  console.log("PASS guest, island, tabs, modal, context menus, recent");
  const count = () =>
    ui(
      '({nodes:document.querySelectorAll("*").length,menus:document.querySelectorAll("#popup").length,ghosts:document.querySelectorAll(".ghost,.active-line").length})',
    );
  const metrics = () => {
    const m = app.getAppMetrics();
    return {
      cpu: +m.reduce((a, b) => a + b.cpu.percentCPUUsage, 0).toFixed(3),
      ram: +(m.reduce((a, b) => a + b.memory.workingSetSize, 0) / 1024).toFixed(
        2,
      ),
      gpuProcessCPU: m.find((x) => x.type === "GPU")?.cpu.percentCPUUsage,
      renderers: webContents.getAllWebContents().length,
    };
  };
  async function cycle(n) {
    for (let i = 0; i < n; i++) {
      await click("#scheme");
      const view = await layerOpen();
      key(view, "Escape");
      await detached();
      await click("#smart-connect");
      await wait("panel", 'drawer.key==="smart"');
      await click("#smart-connect");
      await wait("closed", '$("#drawer").hidden');
    }
  }
  await cycle(2);
  await pause(400);
  const before = await count();
  metrics();
  await pause(600);
  console.log("MEASURE warm", metrics(), before);
  for (let i = 0; i < 3; i++) {
    await cycle(10);
    console.log("MEASURE cycle", (i + 1) * 10, metrics(), await count());
  }
  await pause(5500);
  console.log(
    "MEASURE retired",
    metrics(),
    await count(),
    app.getGPUFeatureStatus().gpu_compositing,
  );
  assert.deepEqual(await count(), before);
  assert(
    !webContents
      .getAllWebContents()
      .some((c) => c.getURL().endsWith("/menu.html")),
  );
}
app
  .whenReady()
  .then(run)
  .then(() => {
    assert.deepEqual(errors, []);
    server.close();
    app.exit(0);
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
