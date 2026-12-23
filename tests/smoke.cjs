const { app, BrowserWindow, webContents } = require("electron");
const { readFileSync, readdirSync } = require("node:fs");

const path = require("node:path");
const assert = require("node:assert/strict");
const { ready, savedProfile } = require("./saved-profile.cjs");
const { createServer } = require("node:http");
const { setTimeout: wait } = require("node:timers/promises");
const [root, phase] = process.argv.slice(2);
// Explicit in both cases: remote desktop asks Windows programs not to animate.
app.commandLine.appendSwitch(
  phase === "restart"
    ? "force-prefers-reduced-motion"
    : "force-prefers-no-reduced-motion",
);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.setPath("downloads", root);
app.getPreferredSystemLanguages = () => [
  phase === "browse" ? "ru-RU" : "en-US",
];
require("../dist/main");
const server = createServer((req, res) => {
  if (req.url === "/icon.png") {
    res.setHeader("Content-Type", "image/png");
    res.end(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2gAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
  } else if (req.url === "/file") {
    res.setHeader("Content-Disposition", 'attachment; filename="sample.txt"');
    res.end("HLS test file");
  } else {
    res.setHeader("Content-Type", "text/html");
    res.end(
      "<title>Test " +
        req.url +
        '</title><link rel="icon" href="/icon.png"><h1>HLS marker</h1><a href="/two">Next</a><a id="file" href="/file">Download</a>',
    );
  }
});
async function until(check, step) {
  for (let i = 0; i < 120; i++) {
    if (await check()) {
      console.log("PASS", step);
      return;
    }
    await wait(50);
  }
  throw Error("timeout: " + step);
}
const run = (w) => (code) => w.webContents.executeJavaScript(code, true);
async function test() {
  await ready;
  const port =
    phase === "restart"
      ? Number(new URL(savedProfile(root).windows[0].urls[1]).port)
      : 0;
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  await until(() => BrowserWindow.getAllWindows().length, "window");
  const win = BrowserWindow.getAllWindows()[0],
    ui = run(win);
  if (phase === "browse") {
    await until(
      () => ui('!!document.querySelector("#welcome[open] [data-move=skip]")'),
      "clean profile",
    );
    await ui('document.querySelector("#welcome [data-move=skip]").click()');
    await until(
      () => ui('!document.querySelector("#welcome").open'),
      "skip wizard",
    );
  } else {
    await until(
      () =>
        ui(
          '!document.body.classList.contains("booting") && !document.querySelector("#welcome").open && document.documentElement.lang==="ru"',
        ),
      "skip remembered across restart",
    );
  }
  const toggle = () => ui('document.querySelector("#collapse").click()');
  const islandAt = (phase) =>
    ui(
      'document.querySelector("#island").dataset.phase === ' +
        JSON.stringify(phase),
    );
  if (phase === "restart") {
    await until(
      () =>
        ui(
          'document.querySelectorAll(".tab").length===2 && document.querySelector("#home").hidden && !!document.querySelector(".remove")',
        ),
      "restart settings, shortcut and tab count",
    );
    assert.equal(win.contentView.children.length, 0);
    await until(
      () =>
        ui('$(".tab:last-child > span").textContent==="Сохранённый заголовок"'),
      "unloaded tab title survives restart",
    );
    assert.equal(win.contentView.children.length, 0);
    assert(await ui('matchMedia("(prefers-reduced-motion: reduce)").matches'));
    await toggle();
    await until(() => islandAt("closed"), "reduced motion collapse");
    await toggle();
    await until(() => islandAt("open"), "reduced motion expand");
    await ui('document.querySelector(".tab:last-child").click()');
    await until(
      () => ui('document.querySelector("#url").value.endsWith("/restored")'),
      "lazy restore",
    );
    await until(
      () =>
        win.contentView.children[0]?.webContents.getTitle() ===
        "Test /restored",
      "restored document loaded",
    );
    return;
  }
  await until(() => ui('!!document.querySelector(".search")'), "home");
  await until(() => islandAt("open"), "island initial state");
  const original = win.getContentSize();
  await toggle();
  if (!(await ui('matchMedia("(prefers-reduced-motion: reduce)").matches'))) {
    await until(
      () =>
        ui(
          'document.querySelector("#island").dataset.phase === "closing" && document.querySelector("#drop").getBBox().height < 380',
        ),
      "contracting drop",
    );
  }
  win.setContentSize(740, 490);
  await toggle();
  await until(() => islandAt("open"), "reverse while resizing");
  await until(
    () =>
      ui(`[...document.querySelectorAll('#rail button')].every(button=>{
    const r=button.getBoundingClientRect()
    return r.bottom<innerHeight && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button
  })`),
    "island controls fit at minimum size",
  );
  await ui('for(let i=0;i<11;i++)document.querySelector("#collapse").click()');
  await until(() => islandAt("closed"), "rapid toggles settle closed");
  assert(
    await ui(
      'document.querySelector("#rail").inert && document.querySelector("#collapse").ariaExpanded==="false"',
    ),
  );
  win.setContentSize(...original);
  await toggle();
  await until(() => islandAt("open"), "island opens after rapid toggles");
  const cmd = (name, ...args) =>
    ui("window.hls.send(..." + JSON.stringify([name, ...args]) + ")");
  await until(
    () =>
      ui(
        'document.querySelector(".logo img").naturalWidth===256 && document.querySelector(".start img").naturalWidth>0 && document.querySelector("progress").value>0',
      ),
    "branding and memory",
  );
  await ui('document.querySelector("#turbo").click()');
  await until(
    () => ui('document.querySelector("#turbo").ariaPressed==="true"'),
    "Turbo toggle",
  );
  await ui('document.querySelector("#adblock").click()');
  await until(
    () => ui('document.querySelector("#adblock").ariaPressed==="false"'),
    "AdBlock toggle",
  );
  await ui('document.querySelector("#new").click()');
  await until(
    () => ui('document.querySelectorAll(".tab").length===2'),
    "new tab",
  );
  await ui(`{
 const [a,b]=document.querySelectorAll('.tab')
 const dataTransfer=new DataTransfer()
 b.dispatchEvent(new DragEvent('dragstart',{dataTransfer}))
 a.dispatchEvent(new DragEvent('drop',{dataTransfer}))
}`);
  await until(
    () => ui('document.querySelector(".tab").classList.contains("active")'),
    "move tab",
  );
  await cmd("shortcut", base, "Local");
  await until(
    () =>
      ui(
        'document.querySelector(".tile button").dataset.tip.startsWith("Local")',
      ),
    "shortcut",
  );
  await ui('document.querySelector(".tile button").click()');
  await until(
    () =>
      ui(
        'document.querySelector("#url").value.endsWith("/") && !document.querySelector(".loading")',
      ),
    "open",
  );
  const guest = webContents
    .getAllWebContents()
    .find((w) => w.getURL() === base + "/");
  assert(guest);
  await guest.executeJavaScript("window.islandMarker = 'still loaded'");
  await until(
    () =>
      ui(
        '!!document.querySelector("#tabs .active img.site.tabicon")?.naturalWidth',
      ),
    "live tab same-origin favicon",
  );
  assert.equal(
    await guest.executeJavaScript("window.islandMarker"),
    "still loaded",
  );
  await guest.executeJavaScript('document.title="Самая новая запись"');
  await until(
    () => ui('$(".tab.active > span").textContent==="Самая новая запись"'),
    "dynamic page title",
  );
  await guest.executeJavaScript("document.title=location.href");
  await until(
    () =>
      ui(
        '$(".tab.active > span").textContent==="127.0.0.1" && $("#url").value.includes("http://")',
      ),
    "URL placeholder shortened only in tab",
  );
  await guest.executeJavaScript('document.title="Test /"');
  await until(
    () => ui('$(".tab.active > span").textContent==="Test /"'),
    "title after placeholder",
  );
  const originalCount = await ui("state.tabs.length");
  for (const action of [
    "history",
    "bookmarks",
    "downloads",
    "connect",
    "menu",
    "settings",
    "settings",
  ]) {
    const open = await ui("drawer.key!==" + JSON.stringify(action));
    await ui(
      'document.querySelector("#rail [data-action=' + action + ']").click()',
    );

    await until(
      () =>
        ui(
          "drawer.key===" +
            JSON.stringify(
              open ? (action === "menu" ? "extensions" : action) : "",
            ),
        ),
      "panel " + action,
    );
    if (action === "history") {
      await until(
        () =>
          ui(
            '!!document.querySelector("#drawer .visit img.site") && document.querySelector("#drawer .visit").textContent.includes("Test /")',
          ),
        "page title and same-origin favicon",
      );
      assert(win.contentView.children[0].getBounds().x > 300);
    }
    assert.equal(await ui("state.tabs.length"), originalCount);
  }
  await until(
    () => win.contentView.children[0].getBounds().x === 0,
    "drawer released space",
  );
  assert.equal(win.contentView.children[0].getBounds().y, 92);
  assert.equal(win.contentView.children[0].getBounds().x, 0);
  await ui('document.querySelector("#collapse").click()');
  await until(
    () => win.contentView.children[0].getBounds().x === 0,
    "collapsed rail",
  );
  await ui('document.querySelector("#collapse").click()');
  await until(
    () => win.contentView.children[0].getBounds().x === 0,
    "expanded rail",
  );
  await until(() => islandAt("open"), "island open over live page");
  const rail = () => win.contentView.children[1]?.webContents;
  await until(
    () =>
      rail() &&
      !rail().isLoading() &&
      rail().executeJavaScript(
        'document.querySelector("#island")?.dataset.phase==="open"',
      ),
    "native island above page",
  );
  await rail().executeJavaScript(
    'document.querySelector("[data-action=themes]").click()',
  );
  await until(
    () => ui('drawer.key==="themes"&&!!$(".scenes")'),
    "native theme control",
  );
  await ui('$(".drawer-close").click()');
  await until(
    () => win.contentView.children[0].getBounds().x === 0,
    "release themes",
  );

  await until(
    () =>
      rail() &&
      !rail().isLoading() &&
      rail().executeJavaScript(
        'document.querySelector("#island")?.dataset.phase==="open"',
      ),
    "native rail returned",
  );
  await rail().executeJavaScript(
    'document.querySelector("[data-action=connect]").click()',
  );
  await until(
    () =>
      ui(
        'drawer.key==="connect" && $("#drawer #setting-dnsProvider")?.length===27 && $("#drawer .connect-check")',
      ),
    "native island opens DNS catalog on page",
  );
  await ui('$(".drawer-close").click()');
  await until(
    () => win.contentView.children[0].getBounds().x === 0,
    "close Connect",
  );
  assert.equal(win.contentView.children[0].webContents.id, guest.id);
  assert.equal(
    await guest.executeJavaScript("window.islandMarker"),
    "still loaded",
  );
  assert.equal(
    await guest.executeJavaScript(
      "typeof window.hls + typeof require + typeof process",
    ),
    "undefinedundefinedundefined",
  );
  await guest.executeJavaScript(
    'document.cookie="hls=yes";document.querySelector("a").click()',
    true,
  );
  await until(
    () =>
      ui(
        '!document.querySelector("#back").disabled && document.querySelector("#url").value.endsWith("two")',
      ),
    "link",
  );
  await cmd("back");
  await until(
    () => guest.getURL() === base + "/" && !guest.isLoading(),
    "back",
  );
  await cmd("forward");
  await until(
    () => guest.getURL() === base + "/two" && !guest.isLoading(),
    "forward",
  );
  await cmd("bookmark");
  await until(
    () => ui('document.querySelector("#bookmark").textContent==="★"'),
    "bookmark",
  );
  await cmd("in");
  await until(() => guest.zoomFactor > 1, "zoom");
  await cmd("find");
  await cmd("text", "marker", 0);
  await until(
    () => ui('document.querySelector("#matches").textContent==="1 / 1"'),
    "find",
  );
  await cmd("endFind");
  await cmd("private");
  await until(
    () => BrowserWindow.getAllWindows().length === 2,
    "private window",
  );
  const priv = BrowserWindow.getAllWindows().find((w) => w !== win);
  await until(
    () => run(priv)('!!document.querySelector(".search")'),
    "private home",
  );
  await run(priv)('window.hls.send("go",' + JSON.stringify(base) + ")");
  await until(
    () => priv.contentView.children[0]?.webContents.getURL() === base + "/",
    "private page",
  );
  const other = priv.contentView.children[0].webContents;
  assert.equal(other.session.isPersistent(), false);
  assert.equal((await other.session.cookies.get({ url: base })).length, 0);
  assert.equal((await guest.session.cookies.get({ url: base })).length, 1);
  priv.close();
  await cmd("clear", "cookies");
  await until(
    () => ui('!!document.querySelector("#confirm[open]")'),
    "custom confirmation",
  );
  await ui('document.querySelector("#confirm .primary").click()');
  await until(
    async () => !(await guest.session.cookies.get({ url: base })).length,
    "clear cookies",
  );
  await ui('document.querySelector("output").hidden=true');
  await cmd("clear", "cache");
  await until(
    () => ui('!!document.querySelector("#confirm[open]")'),
    "custom confirmation",
  );
  await ui('document.querySelector("#confirm .primary").click()');
  await until(
    () => ui('!document.querySelector("output").hidden'),
    "clear cache returned",
  );
  await cmd("setting", "ask", false);
  await guest.executeJavaScript('document.querySelector("#file").click()');
  await until(
    () => readdirSync(root).some((n) => n.endsWith("sample.txt")),
    "download",
  );
  assert.equal(
    readFileSync(
      path.join(
        root,
        readdirSync(root).find((n) => n.endsWith("sample.txt")),
      ),
      "utf8",
    ),
    "HLS test file",
  );
  await cmd("downloads");
  await until(
    () => ui('document.body.innerText.includes("Скачано")'),
    "downloads manager",
  );
  await cmd("history");
  await until(() => ui('document.body.innerText.includes("/two")'), "history");
  await cmd("settings");
  await until(
    () => ui('!!document.querySelector("#setting-engine")'),
    "settings",
  );
  await ui('document.querySelector("#setting-home").click()');
  await until(
    () => ui('document.querySelector("#home").hidden'),
    "toggle home",
  );
  await until(() => {
    try {
      return savedProfile(root).settings.home === false;
    } catch {
      return false;
    }
  }, "profile written");
  await cmd("close", 2);
  await until(() => guest.isDestroyed(), "closed guest disposed");
  await cmd("go", base + "/restored");
  await until(
    () =>
      win.contentView.children[0]?.webContents.getURL() === base + "/restored",
    "restoration target",
  );
  const target = win.contentView.children[0].webContents;
  // Chromium itself reports a crash after 5–15 seconds when the processor is
  // busy, in an empty Electron too. The notice still has the usual limit.
  const gone = new Promise((resolve) =>
    target.once("render-process-gone", () => resolve(true)),
  );
  target.forcefullyCrashRenderer();
  if (!(await Promise.race([gone, wait(60000, false)])))
    throw Error("timeout: crash event");
  await until(
    () => ui('document.body.innerText.includes("Процесс страницы")'),
    "crash notice",
  );
  await cmd("reload");
  await until(
    () =>
      win.contentView.children[0]?.webContents.getURL() ===
        base + "/restored" &&
      !win.contentView.children[0].webContents.isLoading(),
    "recover",
  );
  const recovered = win.contentView.children[0].webContents;
  // A sign-in page closes the window that the site has opened for it.
  const opened = await ui("state.tabs.length");
  await recovered.executeJavaScript(
    `document.body.innerHTML='<button style="position:fixed;inset:0;width:100%;height:100%" onclick="window.open(location.origin+\\'/signed-in\\')">Sign in</button>'`,
  );
  recovered.focus();
  for (const type of ["mouseDown", "mouseUp"])
    recovered.sendInputEvent({
      type,
      x: 90,
      y: 90,
      button: "left",
      clickCount: 1,
    });
  const signIn = () =>
    webContents
      .getAllWebContents()
      .find((w) => w.getURL() === base + "/signed-in" && !w.isLoading());
  await until(() => !!signIn(), "sign-in window");
  await until(
    async () => (await ui("state.tabs.length")) === opened + 1,
    "sign-in tab",
  );
  signIn()
    .executeJavaScript("window.close()")
    .catch(() => {});
  await until(
    async () => (await ui("state.tabs.length")) === opened,
    "a page that closed itself leaves no tab",
  );
  await until(
    () => ui(`current.url===${JSON.stringify(base + "/restored")}`),
    "the site that opened it is shown again",
  );
  await recovered.executeJavaScript('document.title="Сохранённый заголовок"');
  await until(
    () => ui('current.title==="Сохранённый заголовок"'),
    "session title change",
  );
  recovered.sendInputEvent({
    type: "keyDown",
    keyCode: "T",
    modifiers: ["control"],
  });
  recovered.sendInputEvent({
    type: "keyUp",
    keyCode: "T",
    modifiers: ["control"],
  });
  await until(
    () => ui('!!document.querySelector(".search")'),
    "Ctrl+T from guest",
  );
  await cmd("go", "http://127.0.0.1:1/");
  await until(
    () => ui('document.body.innerText.includes("Не удалось открыть")'),
    "failed navigation",
  );
  await cmd("close");
  await cmd("select", 1);
  await until(() => ui('!!document.querySelector(".search")'), "back to home");
  await cmd("close", 3);
  await cmd("close", 4);

  await until(
    () =>
      ui(
        'document.querySelectorAll(".tab").length===2 && document.querySelector(".tab").classList.contains("active")',
      ),
    "final workspace",
  );
  console.log("Smoke OK");
}
app.on("web-contents-created", (_, w) =>
  w.on("console-message", (d) => {
    if (d.level === "error") console.error(d.message);
  }),
);
app
  .whenReady()
  .then(test)
  .then(() => {
    server.close();
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
// Only against a hang: every step above has a limit of its own. On a busy
// computer all of them together may need more than 35 seconds.
setTimeout(() => {
  console.error("Smoke timed out");
  app.exit(1);
}, 150000);
