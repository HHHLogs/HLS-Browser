const { app, BrowserWindow } = require("electron");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { createServer } = require("node:http");
const assert = require("node:assert/strict");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
// Explicit in both cases: remote desktop asks Windows programs not to animate.
app.commandLine.appendSwitch(
  phase === "nightRestart"
    ? "force-prefers-reduced-motion"
    : "force-prefers-no-reduced-motion",
);
require("../dist/main");
const profile = () => JSON.parse(readFileSync(path.join(root, "profile.json")));
async function until(fn, label) {
  for (let i = 0; i < 140; i++) {
    if (await fn()) {
      console.log("PASS", label);
      return;
    }
    await wait(60);
  }
  throw Error("Timeout: " + label);
}
const run = (win) => (code) => win.webContents.executeJavaScript(code, true);
async function test() {
  await until(() => BrowserWindow.getAllWindows().length, "night window");
  const win = BrowserWindow.getAllWindows()[0];
  const ui = run(win);
  const expect = (code, label) => until(() => ui(code), label);
  const click = (selector) =>
    ui("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const set = (key, value) =>
    ui(`{
 const control=document.getElementById("setting-${key}")
 control.value=${JSON.stringify(value)}
 control.dispatchEvent(new Event("change"))
 }`);
  const idle = (theme) =>
    expect(
      `document.documentElement.dataset.theme==="${theme}" && themeTransition.transitionState==="idle"&&!document.querySelector("#night-fx")&&!document.documentElement.dataset.transition`,
      "settled " + theme,
    );
  await expect('!!document.querySelector(".tab")', "shell ready");
  if (phase === "nightRestart") {
    await idle("night");
    assert.equal(profile().settings.theme, "light");
    assert.equal(profile().settings.nightModeActivation, "manual");
    assert.equal(profile().settings.nightEnd, "08:13");
    assert(await ui('matchMedia("(prefers-reduced-motion: reduce)").matches'));
    await click("#night");
    await idle("light");
    await click("[data-action=settings]");
    await expect(
      '!!document.querySelector(".restart-welcome")',
      "settings after restart",
    );
    await click("#night");
    await idle("night");
    await click(".restart-welcome");
    await expect(
      'document.querySelector("#welcome").open && document.documentElement.dataset.theme==="light"',
      "welcome retains base theme",
    );
    await click("[data-move=skip]");
    await expect('!document.querySelector("#welcome").open', "leave wizard");
    await idle("night");
    return;
  }
  await expect('!!document.querySelector("[data-move=skip]")', "wizard");
  await click("[data-move=skip]");
  await expect('!document.querySelector("#welcome").open', "skip");
  await idle("dark");
  assert.equal(await ui("state.settings.nightModeActivation"), "manual");
  await click("#collapse");
  await expect(
    'document.querySelector("#island").dataset.phase==="closed"',
    "collapsed",
  );
  await ui('document.querySelector(".search input").value="keep draft"');
  await click("#night");
  await expect(
    'themeTransition.flight?.progress>.15 && themeTransition.flight.progress<.95 && document.querySelector("#night-fx").width>0',
    "animated entry",
  );
  await idle("night");
  assert.equal(
    await ui('document.querySelector(".search input").value'),
    "keep draft",
  );
  assert.equal(
    await ui(
      'getComputedStyle(document.querySelector(".start"),"::before").backgroundImage',
    ),
    "none",
  );
  assert.equal(
    await ui('document.querySelector("#island").dataset.phase'),
    "closed",
  );
  await click("nav [data-action=menu]");
  await expect(
    'document.querySelector("#popup").matches(":popover-open") && document.querySelectorAll("#popup button").length>=6',
    "graphite menu",
  );
  await ui('document.querySelector("#popup").hidePopover()');
  await click("#collapse");
  await expect(
    'document.querySelector("#island").dataset.phase==="open"',
    "night island opens",
  );
  await click("#night");
  await expect(
    'themeTransition.transitionState==="exiting" && themeTransition.flight?.progress>.1',
    "animated return",
  );
  await idle("dark");
  const mouse = async () => {
    const [x, y] = await ui(
      '(()=>{const r=document.querySelector("#night").getBoundingClientRect();return [Math.round(r.x+20),Math.round(r.y+18)]})()',
    );
    for (const type of ["mouseDown", "mouseUp"])
      win.webContents.sendInputEvent({
        type,
        x,
        y,
        button: "left",
        clickCount: 1,
      });
  };
  await mouse();
  await expect(
    "themeTransition.flight?.progress>.16",
    "real pointer activation",
  );
  await mouse();
  await idle("dark");
  await ui('for(let i=0;i<5;i++)document.querySelector("#night").click()');
  await expect(
    'themeTransition.enabled && document.querySelectorAll("#night-fx").length===1',
    "single flight after rapid toggles",
  );
  win.setSize(840, 600);
  await idle("night");
  await click("[data-action=settings]");
  await expect(
    '!!document.querySelector("#setting-nightStart")',
    "night settings",
  );
  await click("#setting-nightAnimations");
  await expect("!state.settings.nightAnimations", "disable effects");
  await click("#setting-nightModeEnabled");
  await idle("dark");
  await set("theme", "light");
  await idle("light");
  await set("nightEnd", "08:13");
  await expect('state.settings.nightEnd==="08:13"', "end time");
  const now = new Date();
  const time = (shift) =>
    new Date(now.getTime() + shift * 60000).toTimeString().slice(0, 5);
  await set("nightStart", time(-3) === "08:13" ? time(-4) : time(-3));
  await set("nightEnd", time(4));
  await click("#setting-nightAnimations");
  await click("#setting-nightModeActivation");
  await expect(
    'themeTransition.transitionState==="entering"',
    "animated schedule",
  );
  await idle("night");
  await click("#setting-nightAnimations");
  await set("nightStart", time(2));
  await idle("light");
  await click("#setting-nightModeActivation");
  await expect('state.settings.nightModeActivation==="manual"', "unschedule");
  if (time(2) === "08:13") await set("nightStart", "19:30");
  await set("nightEnd", "08:13");
  await click("#night");
  await idle("night");
  await click("#night");
  await idle("light");
  await click("#setting-nightAnimations");
  await expect("state.settings.nightAnimations", "enable animation");
  await click("#home");
  await expect('!!document.querySelector(".search")', "light home");
  await click("#night");
  await idle("night");
  await click("#night");
  await idle("light");
  assert(
    await ui(
      'getComputedStyle(document.querySelector(".start"),"::before").backgroundImage.includes("morning.png")',
    ),
  );
  const server = createServer((req, res) =>
    res.end('<title>Night guest</title><input id="draft" />'),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await ui(
      'window.hls.send("go","http://127.0.0.1:' + server.address().port + '/")',
    );
    await until(
      () =>
        win.contentView.children[0]?.webContents.getTitle() === "Night guest",
      "external guest",
    );
    const guest = win.contentView.children[0].webContents;
    await guest.executeJavaScript(
      'document.querySelector("input").value="intact"',
    );
    await ui('window.hls.send("window")');
    await until(
      () => BrowserWindow.getAllWindows().length === 2,
      "second window",
    );
    const other = BrowserWindow.getAllWindows().find((w) => w !== win);
    await until(
      () => run(other)('document.documentElement.dataset.theme==="light"'),
      "second window base",
    );
    await click("#night");
    await idle("night");
    await until(
      () =>
        run(other)(
          'document.documentElement.dataset.theme==="night" && !document.querySelector("#night-fx")',
        ),
      "synchronized",
    );
    assert.equal(win.contentView.children[0].webContents, guest);
    assert.equal(
      await guest.executeJavaScript('document.querySelector("input").value'),
      "intact",
    );
    assert.equal(
      await guest.executeJavaScript(
        "getComputedStyle(document.documentElement).filter",
      ),
      "none",
    );
    other.close();
    await click("#home");
    await expect('!!document.querySelector(".search")', "home after guest");
  } finally {
    server.close();
  }
}
app
  .whenReady()
  .then(test)
  .then(() => app.quit())
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
