const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { createServer } = require("node:http");
const assert = require("node:assert/strict");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
// Explicit in both cases: remote desktop asks Windows programs not to animate.
app.commandLine.appendSwitch(
  phase === "pixelReduced"
    ? "force-prefers-reduced-motion"
    : "force-prefers-no-reduced-motion",
);
const server = createServer((req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end("<title>Page " + req.url + "</title><input>");
});
require("../dist/main");
async function run() {
  while (!BrowserWindow.getAllWindows().length) await pause(50);
  const win = BrowserWindow.getAllWindows()[0];
  win.setBounds({ x: 0, y: 0, width: 1110, height: 690 });
  const w = win.webContents;
  const errors = [];
  w.on("console-message", (d) => {
    if (d.level === "error") {
      errors.push(d.message);
      console.error(d.message);
    }
  });
  const ui = (code) => w.executeJavaScript(code, true);
  const click = (selector) =>
    ui("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const send = (...args) =>
    ui("window.hls.send(..." + JSON.stringify(args) + ")");
  const check = async (label, code) => {
    for (let i = 0; i < 130; i++) {
      if (await ui(code)) {
        console.log("PASS", label);
        return;
      }
      await pause(65);
    }
    throw Error(label + " " + code);
  };
  const settled = (on) =>
    check(
      on ? "Pixel workspace" : "normal workspace",
      "state.pixel===" + on + "&&!pixelSwitch.flight&&!pixelSwitch.pending",
    );
  await check("shell loaded", '!!document.querySelector(".start")');
  if (phase === "pixelReduced") {
    await settled(false);
    const profile = require("node:fs").readFileSync(
      require("node:path").join(root, "profile.json"),
      "utf8",
    );
    assert(
      !profile.includes("/pixel") &&
        !profile.includes("inPixel") &&
        !profile.includes("pixelStudio") &&
        !profile.includes("secret-private"),
    );
    await check(
      "restore Standard",
      'state.tabs.length===2 && state.tabs[0].group==="Study" && !$(".home-clock") && state.settings.nightModeEnabled && document.documentElement.dataset.theme==="night"',
    );
    assert.deepEqual(errors, []);
    return;
  }
  await check("welcome", '!!$("[data-move=skip]")');
  await click("[data-move=skip]");
  await check("welcome closed", '!$("#welcome").open');
  await pause(450);
  const dimensions = () =>
    ui(`["header", "nav", ".tab", "#address", ".search", ".tile button", ".ram", "#adblock"].map(selector => {
    const node = $(selector);
    return [selector, node.offsetHeight, getComputedStyle(node).fontSize,
      [".tab", ".search", ".tile button"].includes(selector) ? node.offsetWidth : null];
  })`);
  const standardDimensions = await dimensions();
  await send("group", 1, "Study");
  await click("#rail [data-action=history]");
  await check("drawer open before switch", 'drawer.key==="history"');
  await click(".logo");
  await check(
    "matrix transition",
    '!!pixelSwitch.flight && !!$("#pixel-flight")',
  );
  await settled(true);
  await check(
    "separate home, no rail",
    'state.tabs.length===1 && state.active<0 && !$("#island").offsetWidth && $("#drawer").hidden && !!$(".pixel-sky") && !!$(".orbit")&& !$(".ambient")',
  );
  await ui("document.fonts.ready");
  assert.deepEqual(await dimensions(), standardDimensions);
  console.log("PASS Pixel matches Standard control sizes");
  assert(await ui('document.fonts.check("16px Pixelify","Новая вкладка")'));
  await ui(
    '$("#new").dispatchEvent(new PointerEvent("pointerover",{bubbles:true}))',
  );
  await check("button contour", '!!$("#new .running-edge")');
  await ui(
    '$("#new").dispatchEvent(new PointerEvent("pointerout",{bubbles:true}))',
  );
  assert(
    await ui(`(() => {
    const before = main.clientHeight;
    $("#new").dispatchEvent(new PointerEvent("pointerdown", {bubbles:true, clientX:330, clientY:24}));
    return before > 400 && main.clientHeight === before &&
      getComputedStyle($(".pixel-burst")).position === "fixed" && pixels.sparks.length > 0;
  })()`),
  );
  console.log("PASS particle canvas preserves layout");
  await click("nav [data-action=menu]");
  await check("pixel menu", '!!$("#popup:popover-open")');
  await ui('$("#popup").hidePopover()');
  await click("#new");
  await check("new tab animation", '!!$(".tab.assemble")');
  await click(".tab.active button");
  await check("tab burst", '!!$(".disperse") || pixels.sparks.length>0');
  await click(".logo");
  await check(
    "star transition",
    '!!pixelSwitch.flight && document.documentElement.dataset.shifting==="leave"',
  );
  await settled(false);
  await check(
    "rail and original tab",
    'state.active===1 && !!$("#island").offsetWidth && state.tabs[0].group==="Study" && !$(".pixel-sky")',
  );
  await click(".logo");
  await check("toggle in flight", "!!pixelSwitch.flight&&state.pixel");
  await click("#turbo");
  await check(
    "Turbo cancels animation",
    'effects.turbo && !pixelSwitch.flight&&!$(".pixel-sky")&&!$("#pixel-flight")&&!pixels.frame',
  );
  await ui('for(let i=0;i<6;i++)$(".logo").click()');
  await settled(true);
  if (!(await ui("effects.turbo"))) await click("#turbo");
  await check("temporary Turbo enabled", "effects.turbo");
  await ui(
    '$("#new").dispatchEvent(new PointerEvent("pointerover",{bubbles:true}))',
  );
  assert.equal(await ui('!!$(".running-edge")'), false);
  await click("#studio");
  await check("pixel editor", '!!$("[data-option=pixelDensity]")');
  await ui(
    'const slider=$("[data-option=pixelDensity]");slider.value=43;slider.dispatchEvent(new Event("change"))',
  );
  await check("density stored", "state.settings.pixelDensity===43");
  await click("[data-name=clock] button");
  await check("clock added", '!!$(".home-clock")');
  await click(".drawer-close");
  await ui('$(".search input").value="Pixel draft"');
  await click(".logo");
  await settled(false);
  await check(
    "independent widgets",
    '!$(".home-clock")&&!$(".search input").value',
  );
  await click("#night");
  await check(
    "normal night",
    'document.documentElement.dataset.theme==="night"',
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  async function page(name) {
    await send("new");
    await send("go", base + "/" + name);
    await check(
      "page " + name,
      'current.title==="Page /' + name + '"&&!current.loading',
    );
    const guest = webContents
      .getAllWebContents()
      .find((g) => g.getURL() === base + "/" + name);
    assert(guest);
    await guest.executeJavaScript("window.kept=" + JSON.stringify(name));
    return guest;
  }
  const normal = await page("normal");
  assert.equal(win.contentView.children[0].getBounds().x, 0);
  await click(".logo");
  await settled(true);
  await check(
    "fresh private home",
    'state.incognito && !$(".search input").value && !$(".home-clock") && state.settings.pixelDensity===70 && document.documentElement.dataset.theme==="pixel"',
  );
  const guest = await page("pixel");
  const isolated = guest.session;
  assert(!isolated.isPersistent());
  assert.notEqual(isolated, normal.session);
  await guest.executeJavaScript(
    'localStorage.secret="secret-private";document.cookie="session=secret-private"',
  );
  assert.equal(
    await normal.executeJavaScript("localStorage.secret"),
    undefined,
  );
  assert.equal((await isolated.cookies.get({ name: "session" })).length, 1);
  console.log("PASS isolated Pixel cookie jar and storage");
  assert.equal(win.contentView.children[0].getBounds().x, 0);
  for (const [width, height] of [
    [1520, 910],
    [1110, 690],
  ]) {
    win.setSize(width, height);
    await check("viewport resized", "innerWidth===" + width);
    const bounds = win.contentView.children[0].getBounds();
    assert.equal(
      bounds.y,
      await ui('Math.round($("nav").getBoundingClientRect().bottom)'),
    );
    assert.equal(bounds.width, width);
    assert.equal(bounds.height + bounds.y, height);
  }
  const id = await ui("state.active");
  await send("group", id, "Work");
  await send("pin", id);
  await send("mute", id);
  await check(
    "pin, group and mute",
    'state.tabs[0].pinned &&state.tabs[0].muted && state.tabs[0].group==="Work"',
  );
  assert(guest.isAudioMuted());
  await click(".logo");
  await settled(false);
  assert.equal(win.contentView.children[0].webContents.id, normal.id);
  assert.equal(await normal.executeJavaScript("window.kept"), "normal");
  await send("select", 1);
  await click(".logo");
  await settled(true);
  assert(guest.isDestroyed());
  await check(
    "Pixel session discarded",
    'state.tabs.length===1 && !state.tabs[0].pinned && !state.tabs[0].group && !$(".home-clock")',
  );
  await send("reopen");
  await pause(100);
  assert.equal(await ui("state.tabs.length"), 1);
  assert.equal((await isolated.cookies.get({})).length, 0);
  const fresh = await page("pixel");
  assert.notEqual(fresh.session, isolated);
  assert.equal(await fresh.executeJavaScript("localStorage.secret"), undefined);
  assert.equal(await fresh.executeJavaScript("document.cookie"), "");
  await send("select", -1);
  await check("return home", '!!$(".search")');
  await send("studio", "notes", "secret-private");
  await send("shortcut", base + "/secret-private", "private");
  await check("matrix restored", '!!$(".pixel-sky")&&pixels.drops.length===79');
  win.hide();
  await check("hidden sky stopped", "!pixels.frame&&!pixels.sky");
  win.show();
  await check(
    "one visible layer",
    'document.querySelectorAll(".pixel-sky").length===1',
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
