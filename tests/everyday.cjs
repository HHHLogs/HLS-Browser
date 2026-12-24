const { app, BrowserWindow, dialog } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { ready, savedKey, savedProfile } = require("./saved-profile.cjs");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.setPath("downloads", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
const requests = [];
let transferBody;
const server = require("node:http").createServer((req, res) => {
  requests.push(req.url);
  if (req.url === "/file") {
    res.writeHead(200, {
      "content-disposition": 'attachment; filename="atlas.txt"',
      "content-type": "text/plain",
      "content-length": 262144,
    });
    res.write(Buffer.alloc(65536, 65));
    transferBody = () => res.end(Buffer.alloc(196608, 66));
    return;
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  const title =
    req.url === "/one"
      ? "Атлас звёздного неба"
      : req.url === "/two"
        ? "Планеты"
        : "Библиотека";
  res.end(
    "<!doctype html><title>" +
      title +
      "</title><h1>" +
      title +
      '</h1><a id="link" href="/two">Next</a><p>Orion, Orion, Orion</p>',
  );
});
const errors = [];
app.on("web-contents-created", (_, w) =>
  w.on("console-message", (d) => {
    if (d.level === "error") {
      console.error(d.message);
      errors.push(d.message);
    }
  }),
);
require("../dist/main");
async function check(label, test) {
  for (let i = 0; i < 130; i++) {
    if (await test()) {
      console.log("PASS", label);
      return;
    }
    await pause(60);
  }
  throw Error("Timeout: " + label);
}
function key(w, keyCode, modifiers = []) {
  for (const type of ["keyDown", "keyUp"])
    w.sendInputEvent({ keyCode, modifiers, type });
}
async function run() {
  await ready;
  const persisted = phase === "dailyRestart" ? savedProfile(root) : null;
  const port = persisted ? Number(new URL(persisted.bookmarks[0].url).port) : 0;
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  await check("window", () => BrowserWindow.getAllWindows().length);
  const win = BrowserWindow.getAllWindows()[0],
    w = win.webContents;
  const ui = (code) => w.executeJavaScript(code, true);
  const wait = (label, code) => check(label, () => ui(code));
  const send = (...args) =>
    ui("window.hls.send(..." + JSON.stringify(args) + ")");
  const click = (s) =>
    ui("document.querySelector(" + JSON.stringify(s) + ").click()");
  const dropdown = () =>
    win.contentView.children.find((v) =>
      v.webContents.getURL().endsWith("/suggestions.html"),
    );
  const guest = () => win.contentView.children[0]?.webContents;
  const page = async (name) =>
    check(
      "document " + name,
      () =>
        guest()?.getURL() === base + name &&
        !guest().isLoading() &&
        ui(
          'typeof current!=="undefined"&&current?.url===' +
            JSON.stringify(base + name) +
            "&&!current.loading",
        ),
    );
  const go = async (name) => {
    await send("go", base + name);
    await page(name);
  };
  if (persisted) {
    await page("/two");
    await wait(
      "restart restores zoom, edited bookmark, pins, group and mute",
      'state.marked&&state.zoom===110&&current.pinned&&current.muted&&current.group==="Stars"',
    );
    await wait(
      "stored folder bar",
      '!$("#bookmarks-bar").hidden&&$(".bookmark-scroll")?.innerText.includes("Астрономия")',
    );
    assert.equal(win.contentView.children[0].getBounds().y, 124);
    assert.equal(persisted.bookmarks[0].title, "Космос");
    assert.equal(persisted.transfers, undefined);
    const loaded = new (require("../dist/settings").Profile)(
      path.join(root, "profile.json"),
      savedKey(root),
    );
    await loaded.load();
    assert.equal(loaded.transfers.length, 0);
    const first = guest();
    await send("window");
    const findOther = () =>
      BrowserWindow.getAllWindows().find((w) => w !== win);
    await check("second regular window", findOther);
    const second = findOther();
    const secondUI = (code) => second.webContents.executeJavaScript(code, true);
    await check("bookmarks shared between windows", () =>
      secondUI(
        'document.querySelector(".bookmark-scroll")?.innerText.includes("Все сайты")',
      ),
    );
    await secondUI('send("go",' + JSON.stringify(base + "/one") + ")");
    await check("new window reads site zoom", () =>
      secondUI(
        "!current.loading&&current.url.endsWith('/one')&&state.zoom===110",
      ),
    );
    await secondUI('send("in")');
    await wait("cross-window zoom update", "state.zoom===120");
    assert.equal(Math.round(first.zoomFactor * 100), 120);
    await send("setting", "language", "en");
    await check("bar in English", () =>
      secondUI('$("#bookmarks-bar").innerText.includes("All bookmarks")'),
    );
    await secondUI('send("bookmarkBar")');
    await wait("bar disabled in all windows", '$("#bookmarks-bar").hidden');
    await send("bookmarkBar");
    await check("bar restored in second window", () =>
      secondUI('!$("#bookmarks-bar").hidden'),
    );
    second.close();
    await check("second window closed", () => second.isDestroyed());
    await click("header .logo");
    await wait(
      "Pixel space without personal bookmarks",
      'state.pixel&&state.incognito&&!!$(".start")&&$("#bookmarks-bar").hidden',
    );
    await go("/one");
    await wait("Pixel starts with isolated zoom", "state.zoom===100");
    assert.equal(win.contentView.children[0].getBounds().x, 0);
    assert.equal(win.contentView.children[0].getBounds().y, 92);
    const pixelPage = guest();
    win.focus();
    key(pixelPage, "L", ["control"]);
    await wait(
      "Ctrl+L in Pixel",
      'document.activeElement===$("#url")&&document.hasFocus()',
    );
    await w.insertText("Космос");
    await wait(
      "Pixel excludes personal completions",
      '!$("#suggestions").hidden&&$("#suggestions").children.length===1',
    );
    await check("Pixel native suggestion overlay", async () =>
      win.contentView.children[1]?.webContents.executeJavaScript(
        'document.documentElement.dataset.theme==="pixel"&&!document.body.innerText.includes("Bookmarks")',
      ),
    );
    key(w, "Escape");
    await check("native layer released after escape", () => !dropdown());
    await click("header .logo");
    await page("/two");
    assert.equal(guest().id, first.id);
    assert(pixelPage.isDestroyed());
    await send("private");
    await check("private window", findOther);
    const privateWin = findOther();
    const pv = (code) => privateWin.webContents.executeJavaScript(code, true);
    await check("private window ready", () =>
      pv('!!document.querySelector(".start")'),
    );
    assert(!(await pv('$("#bookmarks-bar").innerText.includes("Астрономия")')));
    privateWin.focus();
    await pv('$("#url").focus()');
    await privateWin.webContents.insertText("Космос");
    await check("private suggestions exclude public data", () =>
      pv('!$("#suggestions").hidden&&$("#suggestions").children.length===1'),
    );
    await pv('send("go",' + JSON.stringify(base + "/two") + ")");
    await check("private origin starts at default zoom", () =>
      pv(
        'current.url.endsWith("/two")&&!current.loading&&state.zoom===100&&!state.marked',
      ),
    );
    assert.notEqual(
      privateWin.contentView.children[0].webContents.session,
      first.session,
    );
    privateWin.close();
    await check("private data discarded", () => privateWin.isDestroyed());
    win.focus();
    await send("setting", "suggest", false);
    await wait("turn off completions", "!state.settings.suggest");
    await ui('$("#url").focus();$("#url").select()');
    await w.insertText("Космос");
    assert(await ui('$("#suggestions").hidden&&$("#url").value==="Космос"'));
    assert(!dropdown());
    assert.deepEqual(errors, [], "after restart");
    return;
  }
  await wait("ready", '!!document.querySelector(".start")');
  await click("[data-move=skip]");
  await wait("welcome skipped", '!$("#welcome").open');
  await go("/one");
  await go("/two");
  const contents = guest();
  const type = async (text) => {
    await ui('$("#url").focus();$("#url").select()');
    await w.insertText(text);
    await wait(
      "local completions",
      '!$("#suggestions").hidden&&$("#suggestions").children.length>1',
    );
  };
  const before = win.contentView.children[0].getBounds();
  const total = requests.length;
  await type("Атлас");
  await check("native layer over web page", () => !!dropdown());
  const view = dropdown().webContents;
  await check("rendered history row", () =>
    view.executeJavaScript('document.body.innerText.includes("звёздного")'),
  );
  assert.deepEqual(win.contentView.children[0].getBounds(), before);
  assert.equal(requests.length, total);
  assert.equal(
    await view.executeJavaScript("typeof require+typeof window.hls"),
    "undefinedundefined",
  );
  key(w, "Down");
  await wait(
    "arrow selects first history result",
    '$("#url").value.endsWith("/one")',
  );
  key(w, "Escape");
  await wait(
    "escape keeps typed input",
    '$("#url").value==="Атлас"&&$("#suggestions").hidden',
  );
  await check("overlay removed", () => !dropdown());
  assert.equal(guest().id, contents.id);
  await type("Атлас");
  await check("second show", () => !!dropdown());
  await pause(150);
  for (const type of ["mouseDown", "mouseUp"])
    view.sendInputEvent({ type, x: 45, y: 74, button: "left", clickCount: 1 });
  await page("/one");
  await check("click closes dropdown", () => !dropdown());
  await send("new");
  await wait("fresh tab", '!!$(".start")');
  await type("Планеты");
  key(w, "Down");
  key(w, "Return", ["alt"]);
  await page("/two");
  await wait("Alt+Enter creates tab", "state.tabs.length===3");
  await send("select", 1);
  await page("/one");
  await send("group", 1, "Stars");
  await wait("other tabs stay in view", "current.id!==1&&!current.group");
  await send("groupOpen", "Stars");
  await wait("folder opened", 'current.id===1&&current.group==="Stars"');
  await send("pin", 1);
  await send("mute", 1);
  await send("back");
  await page("/two");
  await send("close");
  await wait("tab closed", "state.tabs.length===2");
  key(w, "T", ["control", "shift"]);
  await page("/two");
  await wait(
    "undo position and attributes",
    'current.pinned&&current.muted&&current.group==="Stars"&&state.tabs[0].id===current.id&&state.back&&state.forward',
  );
  assert.equal(guest().isAudioMuted(), true);
  await send("forward");
  await page("/one");
  await send("duplicate", await ui("state.active"));
  await wait(
    "duplicate next to original",
    "state.tabs.length===4&&state.tabs[1].id===state.active&&state.back&&!current.pinned",
  );
  await send("back");
  await page("/two");
  await send("back");
  await page("/one");
  await send("back");
  await wait(
    "back to internal page",
    '!!$(".start")&&state.forward&&!state.back',
  );
  await send("forward");
  await page("/one");
  await send("forward");
  await page("/two");
  await send("home");
  await wait("home preserves back", '!!$(".start")&&state.back');
  await send("back");
  await page("/two");
  // Tabs outside the open folder are not touched.
  await send("right", await ui("state.active"));
  await pause(120);
  assert.equal(await ui("state.tabs.length"), 4);
  for (const id of await ui("state.tabs.filter(t=>!t.group).map(t=>t.id)"))
    await send("group", id, "Stars");
  await wait("one folder", 'state.tabs.every(t=>t.group==="Stars")');
  await send("right", await ui("state.active"));
  await wait("bulk close confirmation", '!!$("#confirm[open]")');
  await click("#confirm .primary");
  await wait(
    "close to the right protects original",
    "state.tabs.length===2&&state.tabs[0].pinned",
  );
  await send("others", await ui("state.active"));
  await pause(120);
  assert.equal(await ui("state.tabs.length"), 2);
  await send("find");
  await ui(
    '$("#needle").value="Orion";$("#needle").dispatchEvent(new Event("input"))',
  );
  await wait("first find", '$("#matches").textContent==="1 / 3"');
  key(w, "F3");
  await wait("find next", '$("#matches").textContent==="2 / 3"');
  key(w, "F3", ["shift"]);
  await wait("find previous", '$("#matches").textContent==="1 / 3"');
  await send("endFind");
  await send("in");
  await wait("custom site zoom", "state.zoom===110");
  assert.equal(Math.round(guest().zoomFactor * 100), 110);
  await send("select", await ui("state.tabs[0].id"));
  await wait("shared site zoom", "current.pinned&&state.zoom===110");
  await send("reload");
  await page("/one");
  await wait("zoom survives reload", "state.zoom===110");
  await send("setting", "zoom", 125);
  await send("reset");
  await wait(
    "zoom resets to user default",
    "state.zoom===125&&$('#zoom').hidden",
  );
  await send("setting", "zoom", 100);
  await wait("default zoom is applied immediately", "state.zoom===100");
  const out = (ext) => path.join(root, "saved." + ext);
  dialog.showSaveDialog = async (_, options) => {
    const ext = options.filters[0].extensions[0];
    assert.equal(path.extname(options.defaultPath), "." + ext);
    return { canceled: false, filePath: out(ext) };
  };
  const saved = async (ext, signature) =>
    check(
      "real " + ext,
      () =>
        fs.existsSync(out(ext)) &&
        fs.readFileSync(out(ext), "latin1").includes(signature),
    );
  key(guest(), "P", ["control", "shift"]);
  await saved("pdf", "%PDF-");
  assert(fs.readFileSync(out("pdf"), "latin1").includes("%%EOF"));
  key(guest(), "S", ["control"]);
  await saved("mhtml", "multipart/related");
  assert(fs.readFileSync(out("mhtml"), "latin1").includes("Orion"));
  const menuView = () =>
    win.contentView.children.find((view) =>
      view.webContents.getURL().endsWith("/menu.html"),
    );
  const menuRead = async (code) =>
    menuView()?.webContents.executeJavaScript(code, true);
  const menuClick = async (label) => {
    await check("menu action " + label, () =>
      menuRead(
        'Array.from(document.querySelectorAll("#popup button")).some(btn=>btn.querySelector("span").textContent===' +
          JSON.stringify(label) +
          ")",
      ),
    );
    await menuRead(
      'Array.from(document.querySelectorAll("#popup button")).find(btn=>btn.querySelector("span").textContent===' +
        JSON.stringify(label) +
        ").click()",
    );
    await check("menu detached", () => !menuView());
  };
  await ui(
    '$("#back").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}))',
  );
  await menuClick("Планеты");
  await page("/two");
  guest().emit(
    "context-menu",
    {},
    {
      selectionText: "Orion",
      linkURL: base + "/one",
      isEditable: false,
      mediaType: "none",
      editFlags: { canCopy: true, canSelectAll: true },
    },
  );
  await check("selection search", () =>
    menuRead(
      'document.querySelector("#popup").textContent.includes("Искать в")',
    ),
  );
  await menuClick("Открыть в фоновой вкладке");
  await wait(
    "context menu creates inactive tab",
    "state.tabs.length===3&&current.pinned&&state.tabs[2].url.endsWith('/one')",
  );

  const live = guest(),
    webTop = win.contentView.children[0].getBounds().y;
  key(live, "D", ["control"]);
  await wait("save current page", "state.marked");
  key(live, "B", ["control", "shift"]);
  await wait(
    "bookmarks bar enabled",
    '!$("#bookmarks-bar").hidden&&$(".bookmark-scroll")?.innerText.includes("Планеты")',
  );
  assert.equal(win.contentView.children[0].getBounds().y, webTop + 32);
  await click("#bookmark");
  await wait("edit existing bookmark", '$("#bookmark-editor")?.open');
  assert.equal(win.contentView.children[0].getVisible(), false);
  const fill = (data) =>
    ui(
      '(()=>{const form=$("#bookmark-editor form");for(const [k,v] of Object.entries(' +
        JSON.stringify(data) +
        "))form.elements.namedItem(k).value=v;form.requestSubmit()})()",
    );
  await fill({ url: "file:///abc.html" });
  await wait(
    "invalid bookmark refused",
    '$("#bookmark-editor [role=alert]").textContent.includes("адрес")',
  );
  await fill({ title: "Космос", url: base + "/two", folder: "Астрономия" });
  await wait(
    "folder button on bar",
    '!$("#bookmark-editor")&&$(".bookmark-scroll")?.innerText.includes("Астрономия")',
  );
  assert(win.contentView.children[0].getVisible());
  assert.equal(guest().id, live.id);
  await click("#bookmark");
  await wait(
    "edit again",
    '$("#bookmark-editor input[name=title]")?.value==="Космос"',
  );
  key(w, "Escape");
  await wait("cancel editor", '!$("#bookmark-editor")');
  await send("bookmarks");
  await wait(
    "saved bookmark in library",
    '!!$("main .visit")&&$("main .visit").textContent.includes("Космос")',
  );
  // Thousands of entries open at once and appear while scrolling.
  await ui(`{
    const box = el("div");
    box.id = "long";
    box.style = "position:fixed;inset:0;overflow:auto;z-index:99";
    const from = performance.now();
    box.append(library("history", Array.from({ length: 5000 }, (_, i) => ({
      url: "https://long.example/" + i, title: "Запись " + i, time: 1e12 + i,
    }))));
    document.body.append(box);
    box.offsetHeight;
    window.longMs = performance.now() - from;
  }`);
  const long = "#long .visit";
  const drawn = () => ui(`document.querySelectorAll("${long}").length`);
  console.log("5000 entries opened in", Math.round(await ui("longMs")), "ms");
  assert((await drawn()) < 500);
  for (let i = 0; i < 4; i++) {
    const before = await drawn();
    await ui('$("#long").scrollTop = $("#long").scrollHeight');
    await wait(
      "list grows while scrolling",
      `document.querySelectorAll("${long}").length>${before}`,
    );
  }
  assert.equal(
    await ui(`[...document.querySelectorAll("${long}")].every(
      (n, i) => n.dataset.tip === undefined
        ? n.title.endsWith("/" + i)
        : n.dataset.tip.endsWith("/" + i))`),
    true,
  );
  await ui('$("#long").remove()');
  key(w, "F", ["control"]);
  await wait(
    "Ctrl+F focuses bookmark search",
    'document.activeElement===$("main .filter")',
  );
  await click("main .new-bookmark");
  await wait("new bookmark editor", '$("#bookmark-editor")?.open');
  await fill({ title: "Дубликат", url: base + "/two" });
  await wait(
    "duplicate refused",
    '$("#bookmark-editor [role=alert]").textContent.includes("уже есть")',
  );
  await fill({ title: "Атлас", url: base + "/one", folder: "Астрономия" });
  await wait(
    "second in folder",
    'document.querySelectorAll("main .visit").length===2',
  );
  await ui(
    '$(".bookmark-folders").value="Астрономия";$(".bookmark-folders").dispatchEvent(new Event("change"))',
  );
  const startCount = await ui("state.tabs.length");
  await click("main .library-filters button");
  await wait(
    "folder opens in background",
    "state.tabs.length===" + (startCount + 2) + "&&current.page==='bookmarks'",
  );
  await ui(
    '$(".filter").value="Атлас";$(".filter").dispatchEvent(new Event("input"))',
  );
  await wait(
    "filter matches title",
    'document.querySelectorAll(".visit").length===1&&$(".visit").dataset.tip.endsWith("/one")',
  );
  await click(".row button[data-tip='Изменить закладку']");
  await wait("edit from library", '$("#bookmark-editor")?.open');
  await fill({ title: "Новый атлас" });
  await wait(
    "folder and filter retained",
    '$(".bookmark-folders").value==="Астрономия"&&$(".filter").value==="Атлас"&&$(".visit")?.textContent.includes("Новый атлас")',
  );
  await click(".row button[data-tip='Удалить']");
  await wait("remove from list", '!$("main .visit")');
  await send("select", await ui("state.tabs[0].id"));
  await page("/two");
  assert.equal(guest().id, live.id);
  key(guest(), "B", ["control", "shift"]);
  await wait("bookmarks bar disabled", '$("#bookmarks-bar").hidden');
  assert.equal(win.contentView.children[0].getBounds().y, webTop);

  await send("setting", "ask", false);
  await wait("automatic download destination", "!state.settings.ask");
  const file = path.join(root, "atlas.txt"),
    copy = path.join(root, "atlas (1).txt");
  fs.writeFileSync(file, "existing");
  guest().downloadURL(base + "/file");
  await wait(
    "toolbar shows transfer",
    '!$("#download-progress").hidden&&!!$("#download-progress progress")',
  );
  key(guest(), "J", ["control"]);
  await wait(
    "manager displays live transfer",
    '$(".transfer-info")?.innerText.includes("atlas.txt")&&!!$("main progress")',
  );
  await click("[data-download=pause]");
  await wait(
    "download paused",
    '!!$("[data-download=resume]")&&$("[data-transfer]").dataset.status==="paused"',
  );
  // Otherwise the window goes to the tray and the download continues.
  await send("setting", "closeToTray", false);
  await wait("tray switched off", "state.settings.closeToTray===false");
  win.close();
  await wait(
    "warn before interrupting download",
    '$("#confirm")?.textContent.includes("загрузки")',
  );
  await ui('$("#confirm button:not(.primary)").click()');
  await wait("keep downloading", '!$("#confirm")?.open');
  await click("[data-download=resume]");
  await wait("download resumed", '!!$("[data-download=pause]")');
  transferBody();
  await wait(
    "download completes",
    '$("#download-progress").hidden&&!!$("[data-download=show]")&&$(".transfer-info").innerText.includes("atlas (1).txt")',
  );
  assert.equal(fs.readFileSync(file, "utf8"), "existing");
  assert.equal(fs.statSync(copy).size, 262144);
  assert.equal(fs.readFileSync(copy)[65535], 65);
  assert.equal(fs.readFileSync(copy)[65536], 66);
  live.downloadURL(base + "/file");
  await wait(
    "second download",
    'document.querySelectorAll("[data-transfer]").length===2',
  );
  await click(".clear-downloads");
  await wait("clear log confirmation", '!!$("#confirm[open]")');
  await click("#confirm .primary");
  await wait(
    "active download preserved",
    'document.querySelectorAll("[data-transfer]").length===1&&!!$("[data-download=cancel]")&&!$("#download-progress").hidden',
  );
  assert(fs.existsSync(copy));
  await click("[data-download=cancel]");
  await wait(
    "cancel download",
    '$("[data-transfer]")?.dataset.status==="cancelled"&&$("#download-progress").hidden',
  );
  await click("[data-download=remove]");
  await wait("clear cancelled download", '!$("[data-transfer]")');
  await send("close");
  await page("/two");

  assert.equal(guest().id, live.id);
  await live.executeJavaScript(
    'localStorage.setItem("check","stored"); document.cookie="scope=one; Path=/"',
  );
  const other = "http://localhost:" + server.address().port;
  await live.session.cookies.set({
    url: other,
    name: "separate",
    value: "two",
  });
  const clearSite = async () => {
    await click("#scheme");
    await check("site menu for current origin", () =>
      menuRead(
        'document.querySelector("#popup").textContent.includes(' +
          JSON.stringify(base) +
          ")",
      ),
    );
    assert.deepEqual(
      await menuRead(
        'Array.from(document.querySelectorAll("[role=menuitemcheckbox]"),btn=>[btn.querySelector("span").textContent,btn.disabled])',
      ),
      [
        ["Уведомления", true],
        ["Камера и микрофон", true],
        ["Геолокация", true],
        ["Доступ к программам на этом компьютере", true],
        ["Разрешить рекламу и счётчики", true],
        ["Показывать настоящие приметы компьютера", true],
      ],
    );
    await menuClick("Удалить данные этого сайта");
  };
  await clearSite();
  await wait(
    "confirm site data removal",
    '$("#confirm")?.innerText.includes(' + JSON.stringify(base) + ")",
  );
  await click("#confirm button:not(.primary)");
  await wait("discard site removal", '!$("#confirm")');
  assert.equal(
    await live.executeJavaScript('localStorage.getItem("check")'),
    "stored",
  );
  await clearSite();
  await wait("confirm for correct host", '!!$("#confirm[open]")');
  await click("#confirm .primary");
  await check(
    "site storage cleared",
    async () =>
      !(await live.session.cookies.get({ url: base })).length &&
      !(await live.executeJavaScript('localStorage.getItem("check")')),
  );
  assert.equal((await live.session.cookies.get({ url: other })).length, 1);
  key(live, "Delete", ["control", "shift"]);
  await wait(
    "privacy shortcut",
    'document.activeElement?.id==="setting-adblock"',
  );
  key(w, "F", ["control"]);
  await wait(
    "Ctrl+F focuses settings search",
    'document.activeElement===$("main .settings-filter")',
  );
  await w.insertText("панель закладок");
  await wait(
    "filter settings by label",
    'document.querySelectorAll("main .card:not([hidden])").length===1&&!!$("#setting-bookmarkBar").offsetWidth',
  );
  await ui('$("#setting-bookmarkBar").focus()');
  await click("#setting-bookmarkBar");
  await wait(
    "bar from settings",
    'state.settings.bookmarkBar&&!$("#bookmarks-bar").hidden',
  );
  await wait(
    "settings query retained after change",
    '$(".settings-filter").value==="панель закладок"&&document.activeElement.id==="setting-bookmarkBar"',
  );
  key(w, "Delete", ["control", "shift"]);
  await wait(
    "privacy shortcut clears filter",
    'document.activeElement?.id==="setting-adblock"&&$(".settings-filter").value===""',
  );
  await send("close");
  await page("/two");
  await send("in");
  await wait("persist site zoom", "state.zoom===110");

  const normal = win.contentView.children[0].getBounds();
  const requestFullscreen = async () => {
    live.focus();
    await live.executeJavaScript(
      "void document.body.requestFullscreen().catch(()=>{})",
      true,
    );
    await wait(
      "fullscreen consent for this page",
      '$("#confirm")?.textContent.includes(' + JSON.stringify(base) + ")",
    );
  };
  await requestFullscreen();
  await click("#confirm button:not(.primary)");
  await wait("fullscreen refused", '!$("#confirm")');
  assert.equal(win.isFullScreen(), false);
  assert.equal(
    await live.executeJavaScript("!!document.fullscreenElement"),
    false,
  );
  await wait(
    "denial explains retry",
    '$("output").textContent.includes("обновите страницу")',
  );
  // Electron suppresses another fullscreen request by a denied document.
  await new Promise((resolve) => {
    live.once("did-finish-load", resolve);
    live.reload();
  });
  await page("/two");
  await requestFullscreen();
  await click("#confirm .primary");
  const full = () => live.executeJavaScript("!!document.fullscreenElement");
  await check(
    "HTML fullscreen with visible origin",
    () =>
      win.isFullScreen() &&
      ui(
        '!$("#fullscreen-strip").hidden&&$("#fullscreen-strip span").innerText===' +
          JSON.stringify(base),
      ),
  );
  await check("fullscreen element active", full);
  await check("guest uses entire window", () => {
    const r = win.contentView.children[0].getBounds();
    return (
      r.x === 0 &&
      r.y === 0 &&
      r.width === win.getContentSize()[0] &&
      r.height === win.getContentSize()[1]
    );
  });
  key(live, "Escape");
  await check(
    "Esc restores original bounds",
    async () =>
      !win.isFullScreen() &&
      !(await full()) &&
      win.contentView.children[0].getBounds().y === normal.y,
  );
  assert.deepEqual(win.contentView.children[0].getBounds(), normal);
  key(live, "F11");
  await check(
    "F11 immersive page",
    () => win.isFullScreen() && win.contentView.children[0].getBounds().x === 0,
  );
  key(live, "F11");
  await check(
    "F11 restores browser",
    () =>
      !win.isFullScreen() &&
      win.contentView.children[0].getBounds().x === normal.x,
  );
  await requestFullscreen();
  await click("#confirm .primary");
  await check(
    "new consent on next request",
    () => win.isFullScreen() && full(),
  );
  key(live, "T", ["control"]);
  await wait(
    "new tab returns chrome",
    '$("#fullscreen-strip").hidden&&!!$(".start")',
  );
  await check(
    "underlying player exited fullscreen",
    async () => !win.isFullScreen() && !(await full()),
  );
  await send("close");
  await page("/two");
  assert.equal(guest().id, live.id);

  key(live, "D", ["control", "shift"]);
  await wait(
    "save tabs to folder",
    '$("#bookmark-editor .batch-count")?.textContent.endsWith("1")',
  );
  await fill({ folder: "Все сайты" });
  await wait(
    "new folder, original folder intact",
    '!$("#bookmark-editor")&&$(".bookmark-scroll").innerText.includes("Все сайты")&&$(".bookmark-scroll").innerText.includes("Астрономия")',
  );
  key(live, "D", ["control", "shift"]);
  await wait(
    "no duplicates on repeat",
    '$("output").textContent.includes("Нет новых сайтов")',
  );

  assert.deepEqual(errors, []);
}
app
  .whenReady()
  .then(run)
  .then(() => {
    server.close();
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
