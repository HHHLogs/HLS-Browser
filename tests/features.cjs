// Local-only Electron integration tests. No real account, model service or
// third-party page is used. Pass an empty temporary directory as argv[2].
const { app, BrowserWindow } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const root = process.argv[2],
  out = process.env.HLS_FEATURE_CAPTURES;
assert(root && fs.readdirSync(root).length === 0);
if (out) fs.mkdirSync(out, { recursive: true });
if (["1.25", "1.5", "1.75", "2"].includes(process.env.HLS_FEATURE_DPI))
  app.commandLine.appendSwitch(
    "force-device-scale-factor",
    process.env.HLS_FEATURE_DPI,
  );
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
const profile = new (require("../dist/settings").Profile)();
profile.welcomeStep = null;
Object.assign(profile.settings, {
  checkUpdates: false,
  nightAnimations: false,
  ask: false,
  directory: root,
  turboMode: true,
});
// Only the saved fields. The running object also holds its storage worker.
fs.writeFileSync(
  path.join(root, "profile.json"),
  JSON.stringify({ welcomeStep: null, settings: profile.settings }),
);
const errors = [];
app.on("web-contents-created", (_, wc) =>
  wc.on("console-message", (d) => {
    if (
      d.level === "error" &&
      !d.message.startsWith("Failed to load resource")
    ) {
      errors.push(d.message);
      console.error("CONSOLE", d.message);
    }
  }),
);
const { Tabs } = require("../dist/tabs");
let tabs;
const original = Tabs.prototype.activate;
Tabs.prototype.activate = function () {
  tabs = this;
  return original.call(this);
};
require("../dist/main");
let download;
const server = require("node:http").createServer((req, res) => {
  if (req.url === "/file") {
    download = res;
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment; filename=sleep.txt",
      "Content-Length": "65539",
    });
    res.write(Buffer.alloc(65536, 65));
    return;
  }
  if (req.url === "/promo-banner.js") return res.end("window.promo='loaded'");
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  if (req.url === "/advert")
    return res.end(`<!doctype html><title>Advert</title>
 <script>window.promo="blocked"</script><script src="/promo-banner.js"></script>
 <p id="text">Text</p><p id="one" class="sponsor-block">ad</p>
 <div class="own-ad"><b id="two">ad</b></div>`);
  res.end(`<!doctype html><html lang="en"><title>Library</title>
 <style>body{font:18px sans-serif;background:#eaf4ff;color:#122741;padding:10%}input,button{padding:10px}</style>
 <h1>Welcome to the library</h1><p id="text">This is a beautiful house.</p>
 <a href="/next">Read more</a><form method="post"><input autocomplete="username"><input type="password"><button>Submit</button></form>
 <script>window.ticks=0;window.freezes=0;window.resumes=0;document.addEventListener('freeze',()=>freezes++);document.addEventListener('resume',()=>resumes++);setInterval(()=>ticks++,30);</script></html>`);
});
const until = async (label, fn) => {
  for (let n = 0; n < 230; n++) {
    if (await fn()) return;
    await pause(50);
  }
  throw Error(label);
};
async function run() {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  await until("window", () => tabs && BrowserWindow.getAllWindows().length);
  const win = BrowserWindow.getAllWindows()[0],
    shell = win.webContents;
  win.setBounds({ x: 0, y: 0, width: 1100, height: 680 });
  const ui = (code) => shell.executeJavaScript(code, true);
  const wait = (label, code) => until(label, () => ui(code));
  const send = (...args) => ui("send(..." + JSON.stringify(args) + ")");
  const click = (selector) =>
    ui("document.querySelector(" + JSON.stringify(selector) + ").click()");
  async function shot(name, delay = 180) {
    if (!out) return;
    await pause(delay);
    fs.writeFileSync(
      path.join(out, name + ".png"),
      (await win.capturePage()).toPNG(),
    );
  }
  async function tool(name) {
    await send("tool", name);
    await wait(name, '$("#feature[open]")?.dataset.tool==="' + name + '"');
    assert(
      await ui(
        '(()=>{const d=$("#feature"),r=d.getBoundingClientRect();return r.x>=0&&r.y>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&d.scrollWidth<=d.clientWidth+1&&d.contains(document.activeElement)})()',
      ),
      name + " must fit and have focus",
    );
  }
  async function close() {
    await send("toolClose");
    await wait("closed", '!$("#feature")');
  }
  async function go(where) {
    await send("go", where);
    await until(
      "page",
      () =>
        tabs.current &&
        !tabs.current.isLoading() &&
        tabs.current.getURL() === where,
    );
    await wait("site title", 'current.title==="Library"');
  }
  await wait(
    "ready",
    'typeof state!=="undefined"&&state?.welcomeStep===null&&!!$(".start")',
  );
  await click("#hls-tools");
  await wait("menu", '!!$("#popup:popover-open")');
  await shot("tools");
  await click("#popup button");
  await wait("sleep settings", '!!$("#setting-smartSleep")');
  await ui(
    'const delay=$("#feature select");delay.value="5";delay.dispatchEvent(new Event("change"))',
  );
  await wait("delay", "state.settings.sleepMinutes===5");
  await shot("sleep");
  await close();
  await go(base + "/login");
  const page = tabs.current,
    first = tabs.active.id;
  const js = (s) => page.executeJavaScript(s);
  assert.equal(await js("typeof window.hls"), "undefined");
  await js(
    'window.keep=91;document.body.style.minHeight="2500px";window.scrollTo(0,191)',
  );
  await js(
    `window.video=document.body.appendChild(document.createElement("video"));video.muted=true;window.canvas=document.createElement("canvas");video.srcObject=canvas.captureStream(2);canvas.getContext("2d").fillRect(0,0,20,20);video.play()`,
  );
  const offset = await js("scrollY");
  assert(offset > 0);
  await send("new");
  await wait("background", "current.id!==" + first);
  assert.equal(await tabs.sleepTab(first), false);
  await js(
    "video.pause();video.srcObject.getTracks().forEach(t=>t.stop());video.remove()",
  );
  await pause(180);
  console.log("PASS live local video protected");
  await send("setting", "sleepExcept", "127.0.0.1");
  await tabs.sweep(Date.now() + 310000);
  assert(!tabs.items[0].sleep.frozen);
  await send("setting", "sleepExcept", "");
  await js('document.querySelector("input").value="draft"');
  assert.equal(await tabs.sleepTab(first), false);
  await js('document.querySelector("input").value=""');
  await tabs.sweep(Date.now() + 310000);
  assert(tabs.items[0].sleep.frozen, "real CDP freeze");
  await wait("badge", '!!$(".sleep-badge")');
  await shot("frozen");
  await pause(350);
  await send("select", first);
  await until("thaw", () => !tabs.active.sleep.frozen);
  assert.deepEqual(await js("[window.keep,scrollY,freezes,resumes]"), [
    91,
    offset,
    1,
    1,
  ]);
  await js("scrollTo(0,0)");
  console.log(
    "PASS automatic Smart Sleep, exception, draft, scroll, freeze/resume events",
  );
  await tool("shield");
  await shot("shield");
  await close();
  await tool("vault");
  await shot("vault");
  const secret = "fixture-Pw-only-8942",
    master = "fixture-phrase-only-9173";
  await send("vault", "create", master);
  await wait("unlocked", '!!$(".vault-results")');
  await send("vault", "save", { login: "reader", secret, origin: base });
  await wait("entry", '!!$(".vault-entry")');
  await shot("vault-open");
  await ui('$(".vault-entry button.primary").click()');
  await wait("filled", '!$("#feature")');
  assert(
    await js(
      'document.querySelector("input[type=password]").value===' +
        JSON.stringify(secret),
    ),
  );
  await js(
    'document.forms[0].reset();document.forms[0].action="https://example.invalid/submit"',
  );
  assert.equal(
    await require("../dist/vault").fillLogin(page, {
      origin: base,
      login: "reader",
      secret,
    }),
    false,
  );
  assert.equal(
    await js('document.querySelector("input[type=password]").value'),
    "",
  );
  await js('document.forms[0].removeAttribute("action")');
  await tool("vault");
  await wait("locked", '!!$("#feature input[type=password]")');
  await send("vault", "unlock", master);
  await wait("open again", '!!$(".vault-entry")');
  await send("vault", "lock");
  await wait("lock", '!$(".vault-entry")');
  await close();
  await js('document.querySelectorAll("input").forEach(n=>n.value="")');
  for (const name of ["profile.json", "vault.bin"]) {
    const raw = fs.readFileSync(path.join(root, name));
    assert(!raw.includes(secret) && !raw.includes(master));
  }
  console.log(
    "PASS encrypted storage, form fill, lock and no shell API on guest",
  );
  await tool("translate");
  await wait("language", '$("#feature select").value==="en"');
  await shot("translate");
  await click("#feature .primary");
  await until("translated", async () =>
    /[а-я]/i.test(await js('document.querySelector("h1").innerText')),
  );
  assert.equal(
    await js('document.querySelector("a").getAttribute("href")'),
    "/next",
  );
  assert.equal(
    await js('document.querySelector("button").innerText'),
    "Submit",
  );
  await js('document.querySelector("p").textContent="My name is Anna."');
  await until("dynamic", async () =>
    /[а-я]/i.test(await js('document.querySelector("p").innerText')),
  );
  if (out)
    fs.writeFileSync(
      path.join(out, "translated.png"),
      (await page.capturePage()).toPNG(),
    );
  await tool("translate");
  await send("translate", "restore");
  await wait("original", '!$("#feature")');
  assert.deepEqual(
    await js(
      '[document.querySelector("h1").innerText,document.querySelector("p").innerText]',
    ),
    ["Welcome to the library", "My name is Anna."],
  );
  page.emit(
    "context-menu",
    {},
    {
      selectionText: "Good morning",
      linkURL: "",
      srcURL: "",
      editFlags: {},
      x: 200,
      y: 170,
    },
  );
  const menu = () =>
    win.contentView.children.find((v) =>
      v.webContents.getURL().endsWith("/menu.html"),
    )?.webContents;
  const pick =
    'Array.from(document.querySelectorAll("#popup button")).find(b=>b.textContent==="Перевести")';
  await until("selection menu", () => menu()?.executeJavaScript("!!" + pick));
  await menu().executeJavaScript(pick + ".click()", true);
  await wait("selection", '$("#feature select")?.value==="en"');
  await click("#feature .primary");
  await wait(
    "selection translated",
    '/[а-я]/i.test($(".translation-result").innerText)',
  );
  await shot("selected");
  await close();
  console.log(
    "PASS real local Bergamot page, dynamic update, restore, selection",
  );
  const sleep = async () => {
    await send("deepSleep");
    await wait("sleep", '$("#deep")?.dataset.phase==="Sleeping"');
  };
  const wake = async () => {
    await click("#deep .primary");
    await wait("awake", '!$("#deep")');
  };
  page.downloadURL(base + "/file");
  await until(
    "download",
    () => download && tabs.ctx.downloads.summary.count === 1,
  );
  await send("deepSleep");
  await wait("warning", '!!$("#confirm[open]")');
  await click("#confirm .primary");
  await wait("protected", '$("#deep")?.dataset.phase==="Sleeping"');
  assert(!tabs.active.sleep.frozen);
  await wake();
  await send("settings");
  await wait("full sleep preference", '!!$("#setting-deepSleepAll")');
  assert.equal(await ui('$("#setting-deepSleepAll").checked'), false);
  await click("#setting-deepSleepAll");
  await wait("enabled", "state.settings.deepSleepAll");
  await send("close");
  await wait("first active", "current.id===" + first);
  await js('document.querySelector("input").value="draft"');
  await send("setting", "sleepExcept", "127.0.0.1");
  await send("new");
  await go(base + "/active");
  const media = tabs.current;
  await media.executeJavaScript(
    `window.video=document.body.appendChild(document.createElement("video"));video.muted=true;window.canvas=document.createElement("canvas");video.srcObject=canvas.captureStream(2);canvas.getContext("2d").fillRect(0,0,20,20);video.play()`,
  );
  await send("deepSleep");
  await wait(
    "full warning",
    '!!$("#confirm[open]")&&$("#confirm").textContent.includes("Звонки")',
  );
  await click("#confirm .primary");
  await wait("full deep", '$("#deep")?.dataset.phase==="Sleeping"');
  assert.equal(tabs.items.filter((t) => t.sleep?.frozen).length, 2);
  download.end("def");
  await until(
    "complete",
    () => tabs.ctx.profile.transfers[0].status === "completed",
  );
  assert.equal(
    fs.readFileSync(tabs.ctx.profile.transfers[0].path, "utf8").slice(-4),
    "Adef",
  );
  await wake();
  await until("media resumed", () => media.executeJavaScript("!video.paused"));
  assert.equal(await js('document.querySelector("input").value'), "draft");
  assert.equal(await js("window.freezes"), 2);
  await js('document.querySelector("input").value=""');
  await send("close");
  await wait("restore first", "current.id===" + first);
  await send("setting", "sleepExcept", "");
  await send("setting", "deepSleepAll", false);
  console.log(
    "PASS full sleep with draft, exception, media, download and resume",
  );
  await send("new");
  await go(base + "/second");
  const second = tabs.active.id;
  await send("setting", "translateSites", "127.0.0.1");
  await wait("site pref", 'state.settings.translateSites==="127.0.0.1"');
  await go(base + "/auto");
  await until("auto translation", async () =>
    /[а-я]/i.test(
      await tabs.current.executeJavaScript(
        "document.querySelector('h1').innerText",
      ),
    ),
  );
  await send("setting", "translateSites", "");
  await tool("translate");
  await send("translate", "restore");
  await wait("restored", '!$("#feature")');
  console.log("PASS auto-translation by host");
  // Let the idle model worker terminate before comparing the same two documents.
  await pause(12500);
  let size;
  const sample = async (label) => {
    app.getAppMetrics();
    await pause(label === "wake" ? 2250 : 3000);
    const m = app.getAppMetrics();
    console.log(
      "PERF",
      label,
      JSON.stringify({
        cpu: +m.reduce((n, x) => n + x.cpu.percentCPUUsage, 0).toFixed(2),
        ram: +(
          m.reduce((n, x) => n + x.memory.workingSetSize, 0) / 1024
        ).toFixed(2),
        gpuProcessCPU: +(
          m.find((x) => x.type === "GPU")?.cpu.percentCPUUsage || 0
        ).toFixed(2),
        gpu: app.getGPUFeatureStatus().gpu_compositing,
      }),
    );
  };
  // One press is enough on a busy computer as well.
  const nap = async (label) => {
    await send("tabSleep", first);
    await wait(label, "state.tabs[0].sleeping");
  };
  await send("setting", "turboMode", false);
  await wait("normal mode", "!state.settings.turboMode");
  await sample("normal");
  await nap("sleep tab");
  await sample("smart");
  await send("tabSleep", first);
  await wait("wake tab", "!state.tabs[0].sleeping");
  await send("setting", "turboMode", true);
  await wait("turbo mode", "state.settings.turboMode");
  await sample("turbo");
  await nap("both");
  await sample("both");
  await send("tabSleep", first);
  await wait("both awake", "!state.tabs[0].sleeping");
  await send("setting", "turboMode", false);
  await sleep();
  assert(tabs.active.sleep.frozen);
  await shot("deep");
  await sample("deep");
  await click("#deep .primary");
  await wait("wave", '$("#deep")?.dataset.phase==="WakingUp"');
  await Promise.all([sample("wake"), shot("wave", 1580)]);
  await wait("awake", '!$("#deep")');
  assert.equal(tabs.active.id, second);
  assert.equal(await js("window.keep"), 91);
  await send("setting", "turboMode", true);
  for (let n = 0; n < 7; n++) {
    await ui('for(let i=0;i<5;i++)send("deepSleep")');
    await wait("repeat sleep", '$("#deep")?.dataset.phase==="Sleeping"');
    assert(
      await ui(
        "!ambient.frame&&!pixels.frame&&!document.getAnimations().length",
      ),
    );
    if (!n) win.setContentSize(740, 490);
    await ui('for(let i=0;i<5;i++)send("wake")');
    await wait("repeat wake", '!$("#deep")');
    const count = await ui('document.querySelectorAll("*").length');
    if (n === 2) size = count;
    if (n > 2) assert.equal(count, size);
  }
  console.log("PASS all deep phases, repeated Turbo cycles, resize, DOM", size);
  await send("new");
  await send("toggleNight");
  await wait("night", 'document.documentElement.dataset.theme==="night"');
  await sleep();
  await shot("night");
  await wake();
  await click(".logo");
  await wait("pixel", "state.pixel&&!pixelSwitch.pending");
  await sleep();
  await shot("pixel");
  await wake();
  await tool("vault");
  await send("vault", "unlock", master);
  await wait("private vault", '!!$(".vault-results")&&!$(".vault-entry")');
  await close();
  await click(".logo");
  await wait("standard", "!state.pixel&&!pixelSwitch.pending");
  assert.equal(await js("window.keep"), 91);
  console.log("PASS night, Pixel, private vault origin isolation");
  // Synthetic lists exist only under the temporary profile of this test.
  const { loadRules, loadShield, protection } = require("../dist/shield");
  const { compile, Rules } = require("../dist/filters");
  for (const [key, value] of Object.entries({
    phishing: "127.0.0.2",
    ransomware: "127.0.0.3",
    tracking: "localhost",
  }))
    fs.writeFileSync(path.join(root, key + ".txt"), value);
  await loadShield(root);
  try {
    await send("select", first);
    await wait("source", "current.id===" + first);
    const counts = tabs.ctx.shield.counts,
      before = counts.tracking;
    const local = "http://localhost:" + server.address().port;
    await js(
      "fetch(" + JSON.stringify(local) + ",{mode:'no-cors'}).catch(()=>{})",
    );
    assert.equal(counts.tracking, before + 1);
    await send("new");
    await send("go", base.replace("127.0.0.1", "127.0.0.2") + "/threat");
    await until("shield warning", () => tabs.active.error?.includes("фишинга"));
    assert(counts.phishing > 0);
    await wait(
      "blocked UI",
      '$(".page-error button")?.textContent==="На главную"',
    );
    await shot("blocked");
    await click(".page-error button");
    await wait("safe home", "!!$('.start')");
    await tool("shield");
    shell.sendInputEvent({ type: "keyDown", keyCode: "Escape" });
    shell.sendInputEvent({ type: "keyUp", keyCode: "Escape" });
    await wait("Escape closes tool", '!$("#feature")');
    console.log("PASS controlled tracker and phishing blocks in Chromium");
    // Advertising: a request, a place on the page and a place added later.
    protection.useRules(
      "ads",
      new Rules(
        compile([
          "/promo-banner.",
          "##.sponsor-block",
          "###late-ad",
          "127.0.0.1##.own-ad > b",
        ]),
      ),
    );
    await send("go", base + "/advert");
    const page = () => tabs.current;
    await until("page with advertising", () =>
      page()?.getURL().endsWith("/advert"),
    );
    const seen = (id) =>
      page().executeJavaScript(
        "document.getElementById(" +
          JSON.stringify(id) +
          ")?.checkVisibility() ?? null",
      );
    await until("the place is hidden", async () => !(await seen("one")));
    await until("own advertising", async () => !(await seen("two")));
    assert.equal(await seen("text"), true);
    assert.equal(await page().executeJavaScript("window.promo"), "blocked");
    assert(counts.ads > 0);
    await page().executeJavaScript(
      'document.body.insertAdjacentHTML("beforeend","<p id=late-ad>ad</p>")',
    );
    await until("a late place", async () => (await seen("late-ad")) === false);
    // The owner allows advertising here: nothing is touched.
    const origin = new URL(base).origin;
    tabs.ctx.profile.grants[origin] = ["unshielded"];
    await send("reload");
    await until(
      "advertising is allowed",
      async () => (await seen("one")) === true,
    );
    assert.equal(await page().executeJavaScript("window.promo"), "loaded");
    delete tabs.ctx.profile.grants[origin];
    console.log("PASS advertising is stopped and its places are hidden");
  } finally {
    protection.useRules("ads", new Rules(compile([])));
    await loadShield();
    await loadRules();
  }
  await send("window");
  await until(
    "second window",
    () => BrowserWindow.getAllWindows().length === 2,
  );
  const other = BrowserWindow.getAllWindows().find((b) => b !== win);
  const readOther = (code) => other.webContents.executeJavaScript(code, true);
  await until("other ready", () =>
    readOther('!!document.querySelector(".start")').catch(() => false),
  );
  await sleep();
  await until("other sleeping", () =>
    readOther('document.querySelector("#deep")?.dataset.phase==="Sleeping"'),
  );
  await readOther('document.querySelector("#deep .primary").click()');
  await wait("wake both", '!$("#deep")');
  await until("other awake", () =>
    readOther('!document.querySelector("#deep")'),
  );
  await sleep();
  await readOther('document.querySelector("#deep [data-action=quit]").click()');
  await until("window close replays after wake", () => other.isDestroyed());
  await wait("first window remains awake", '!$("#deep")');
  assert.equal(await js("window.keep"), 91);
  console.log(
    "PASS two-window sleep, wake from second window and close while asleep",
  );
  assert.deepEqual(errors, []);
}
app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
