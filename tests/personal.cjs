const { app, BrowserWindow } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const [dir, phase] = process.argv.slice(2);
app.setPath("userData", dir);
app.setPath("sessionData", dir);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
require("../dist/main");
async function run() {
  while (!BrowserWindow.getAllWindows().length) await pause(30);
  const win = BrowserWindow.getAllWindows()[0],
    w = win.webContents;
  const ui = (s) => w.executeJavaScript(s, true);
  w.on("console-message", (d) => {
    if (d.level === "error") console.error(d.message);
  });
  const click = (s) =>
    ui("document.querySelector(" + JSON.stringify(s) + ").click()");
  async function check(label, code) {
    for (let i = 0; i < 140; i++) {
      if (await ui(code)) {
        console.log("PASS", label);
        return;
      }
      await pause(50);
    }
    throw Error(label + " " + code);
  }
  async function capture(name) {
    if (!process.env.HLS_SITE_CAPTURES) return;
    await pause(300);
    writeFileSync(
      join(process.env.HLS_SITE_CAPTURES, name + ".png"),
      (await win.capturePage()).toPNG(),
    );
  }
  await check("new tab", '!!document.querySelector(".start")');
  if (phase === "lookRestore") {
    await check(
      "saved wallpaper, font, tab and search style",
      'state.settings.tabStyle==="pill"&&state.settings.searchStyle==="soft"&&state.settings.font==="humanist"&&state.wallpaper==="iris"',
    );
    await check(
      "saved position",
      'homeData.config.positions.search[0]>.72 && $(".hero-value")?.textContent.includes(":")',
    );
    await click("#studio");
    await check("grid action", '!!$(".use-grid")');
    await click(".use-grid");
    await check("grid restored", '!$(".positioned")');
    await click(".drawer-close");
    await click("#rail [data-action=themes]");
    await check("reset action", '!!$(".reset-look")');
    await click(".reset-look");
    await check(
      "theme reset",
      'state.wallpaper==="auto"&&state.settings.tabStyle==="standard"&&state.settings.font==="system"',
    );
    return;
  }
  await click("[data-move=skip]");
  await check("ready", '!$("#welcome").open');
  await click("#rail [data-action=themes]");
  await check(
    "gallery thumbnails",
    'document.querySelectorAll(".scenes img").length===6 && Array.from(document.querySelectorAll(".scenes img")).every(i=>i.naturalWidth)',
  );
  for (const id of ["jade", "rose", "amber", "iris"]) {
    await click("[data-scene=" + id + "]");
    await check(
      "theme " + id,
      'state.wallpaper==="' +
        id +
        '"&&getComputedStyle($(".start"),"::before").backgroundImage.includes("' +
        id +
        '.webp")',
    );
    await ui(
      'new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img.width);img.onerror=reject;img.src="generated/' +
        id +
        '.webp"})',
    );
  }
  for (const [key, value] of [
    ["tabStyle", "pill"],
    ["searchStyle", "soft"],
    ["font", "humanist"],
  ]) {
    await ui(
      '(()=>{const e=$("[data-choice=' +
        key +
        ']");e.value="' +
        value +
        '";e.dispatchEvent(new Event("change"))})()',
    );
    await check("apply " + key, "state.settings." + key + '==="' + value + '"');
  }
  await capture("themes-gallery");
  await click(".drawer-close");
  await click(".start h1");
  await check(
    "logo becomes clock",
    '$(".hero-value")?.textContent.includes(":")',
  );
  await click(".start h1");
  await check("clock becomes date", '!!$(".hero-date")?.textContent');
  await click(".start h1");
  await check("logo restored", '!!$(".start h1 img")');
  await click(".start h1");
  await check("clock", '!!$(".hero-value")');
  await click("#studio");
  await check("placement button", '!!$(".move-widgets")');
  await click(".move-widgets");
  await check("full editor", '!!$(".placing")&&$("#drawer").hidden');
  const pos = await ui(
    '(()=>{const r=$(".search").getBoundingClientRect();return {x:Math.round(r.left+45),y:Math.round(r.top+14)}})()',
  );
  const mouse = (type, point) =>
    w.sendInputEvent({ type, button: "left", clickCount: 1, ...point });
  mouse("mouseMove", pos);
  mouse("mouseDown", pos);
  await check("pointer captured", '!!$(".search.moving")');
  mouse("mouseMove", { x: 750, y: 470, modifiers: ["leftButtonDown"] });
  await pause(120);
  mouse("mouseUp", { x: 750, y: 470 });
  await check(
    "widget moved",
    'parseFloat($(".search").style.left)>72&&!$(".moving")',
  );
  await capture("placement");
  await click(".placement-tools .primary");
  await check(
    "coordinates applied",
    'homeData.config.positions.search?.[0]>.72 && !$(".placing")',
  );
  win.setContentSize(740, 490);
  await check(
    "contained at minimum size",
    'innerWidth===740 && [...document.querySelectorAll("[data-module]")].every(b=>{const r=b.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth+1&&r.bottom<=innerHeight+1})',
  );
  win.setContentSize(1260, 820);
  await check("expanded", "innerWidth===1260");
  await click("#night");
  await check(
    "preserve night",
    'document.documentElement.dataset.theme==="night" && getComputedStyle($(".start"),"::before").backgroundImage==="none"',
  );
  await click("#night");
  await check(
    "restore custom scene",
    'document.documentElement.dataset.theme==="dark"&&getComputedStyle($(".start"),"::before").backgroundImage.includes("iris.webp")',
  );
  await click(".logo");
  await check(
    "isolated Pixel home",
    'state.pixel&&!$(".hero-value")&&!$(".positioned")',
  );
  await click(".logo");
  await check(
    "restore standard editor settings",
    '!!$(".hero-value")&&!!$(".positioned")',
  );
  assert.equal(await ui("state.settings.tabStyle"), "pill");
}
app
  .whenReady()
  .then(run)
  .then(() => app.quit())
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
