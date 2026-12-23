const { app, dialog, BrowserWindow, session } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
const src = path.join(root, "fixture");
let consent = 0,
  prompts = [];
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [src] });
dialog.showMessageBox = async (_, opts) => {
  prompts.push(opts);
  return { response: consent };
};
const server = require("node:http").createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end("<title>Fixture</title><body>Fixture</body>");
});
if (phase === "install") {
  // A slow disk: a refused extension must not swallow the next click.
  const { Profile } = require("../dist/settings"),
    { flush } = Profile.prototype;
  Profile.prototype.flush = async function (...args) {
    await pause(700);
    return flush.apply(this, args);
  };
}
require("../dist/main");
async function check(label, fn) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) {
      console.log("PASS", label);
      return;
    }
    await pause(60);
  }
  throw Error(label);
}
async function run() {
  await check("window", () => BrowserWindow.getAllWindows().length);
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const wait = (label, code) => check(label, () => ui(code));
  const click = (s) =>
    ui("document.querySelector(" + JSON.stringify(s) + ").click()");
  const action = (name) => click('[data-addon="' + name + '"]');
  const installed = () =>
    session.fromPartition("persist:hls").extensions.getAllExtensions();
  if (phase === "removed")
    await wait(
      "restored settings",
      '!!document.querySelector(".settings-page")',
    );
  else await wait("home", '!!document.querySelector(".start")');
  if (phase === "install") {
    await click("[data-move=skip]");
    await wait("welcome closed", '!$("#welcome").open');
    await click("#rail [data-icon=puzzle]");
    await wait("manager", '!!$("[data-addon=install]")');
    fs.mkdirSync(src);
    const file = (name, value) => fs.writeFileSync(path.join(src, name), value);
    file("manifest.json", "{}");
    await action("install");
    await wait(
      "reject invalid manifest",
      '$("#confirm")?.innerText.includes("manifest.json")',
    );
    await click("#confirm .primary");
    await wait("dismiss error", '!$("#confirm")');
    file(
      "manifest.json",
      JSON.stringify({
        manifest_version: 3,
        name: "HLS Fixture",
        version: "1.0",
        permissions: ["storage"],
        background: { service_worker: "worker.js" },
        content_scripts: [
          {
            matches: ["http://127.0.0.1/*"],
            js: ["content.js"],
            css: ["test.css"],
          },
        ],
        action: { default_popup: "panel.html" },
        options_page: "options.html",
      }),
    );
    file(
      "worker.js",
      'chrome.runtime.onMessage.addListener((msg, sender, respond)=>{if(msg==="ping")respond("yes")})',
    );
    file(
      "content.js",
      'chrome.runtime.sendMessage("ping").then(ok=>chrome.storage.local.set({ok})).then(()=>document.body.id="injected")',
    );
    file("test.css", "body{color:rgb(12, 34, 56)}");
    file("panel.html", '<body><script src="popup.js"></script></body>');
    file(
      "popup.js",
      'chrome.storage.local.get("ok").then(v=>document.title=v.ok||"fresh")',
    );
    file("options.html", "<title>Options</title>");
    await action("install");
    await check(
      "permission disclosure",
      () =>
        prompts[0]?.detail.includes("storage") &&
        prompts[0].detail.includes("http://127.0.0.1/*"),
    );
    await pause(180);
    assert.equal(installed().length, 0);
    consent = 1;
    await action("install");
    await wait(
      "installed, toolbar enabled",
      '!!$("[data-addon=disable]")&&!$("#addons").hidden',
    );
    assert.equal(installed().length, 1);
    await action("install");
    await wait(
      "reject duplicate",
      '$("#confirm")?.innerText.includes("manifest.json")',
    );
    await click("#confirm .primary");
    await wait("dismiss error", '!$("#confirm")');
    fs.rmSync(src, { recursive: true });
    await click(".drawer-close");
  } else {
    if (phase === "removed") {
      assert.equal(await ui("state.extensions.length"), 0);
      assert.equal(installed().length, 0);
      console.log("PASS removal persisted");
      return;
    }
    await wait("restored registry", "state.extensions.length===1");
    assert.equal(installed().length, phase === "restore" ? 1 : 0);
  }
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port + "/";
  async function page(enabled) {
    await ui('send("new"); send("go",' + JSON.stringify(url) + ")");
    const guest = () =>
      win.contentView.children.find((v) => v.webContents.getURL() === url)
        ?.webContents;
    await check("HTTP document", () => guest() && !guest().isLoading());
    if (enabled) {
      await check("content script + CSS + storage", () =>
        guest().executeJavaScript(
          'document.body.id==="injected"&&getComputedStyle(document.body).color==="rgb(12, 34, 56)"',
        ),
      );
      // Windows starves a process of low priority while the processor is busy,
      // and the background worker of an extension then never starts.
      const slow = app.getAppMetrics().filter(({ pid }) => {
        try {
          return os.getPriority(pid) > 0;
        } catch {
          return false; // It has just ended.
        }
      });
      assert.deepEqual(
        slow.map((m) => m.type),
        [],
      );
      console.log("PASS every page process has the normal priority");
    } else {
      await pause(500);
      assert.equal(await guest().executeJavaScript("document.body.id"), "");
      console.log("PASS disabled on new document");
    }
    await ui('send("close")');
    await wait("home again", '!!$(".start")');
  }
  const manage = async () => {
    await ui('send("addonSettings")');
    // The closing drawer can briefly contain a second install button.
    await wait(
      "settings management",
      '!!$("main .settings-page [data-addon=install]")',
    );
    await wait(
      "manager scrolled into view",
      '$("main .settings-page [data-addon=install]")?.getBoundingClientRect().bottom <= innerHeight',
    );
  };
  if (phase === "install") {
    await page(true);
    await manage();
    for (const [name, title] of [
      ["popup", "yes"],
      ["options", "Options"],
    ]) {
      await action(name);
      const child = () => win.getChildWindows()[0];
      await check(
        name,
        () => child()?.isVisible() && child().getTitle() === title,
      );
      assert.equal(
        await child().webContents.executeJavaScript(
          "typeof require + typeof window.hls",
        ),
        "undefinedundefined",
      );
      child().close();
    }
    await action("disable");
    await wait("disable", '!!$("[data-addon=enable]")');
    assert.equal(installed().length, 0);
    await ui('send("close")');
    await page(false);
  } else if (phase === "disabled") {
    await manage();
    await action("enable");
    await wait("enable", '!!$("[data-addon=disable]")');
    await ui('send("close")');
    await page(true);
  } else {
    await ui('send("setting","turboMode",true)');
    await wait("turbo", "effects.turbo");
    await click(".logo");
    await wait("Pixel", "state.pixel&&!pixelSwitch.pending");
    await wait(
      "Pixel isolation",
      "state.incognito&&state.extensions.length===0",
    );
    await page(false);
    await click(".logo");
    await wait(
      "regular extensions restored",
      "!state.pixel&&!pixelSwitch.pending&&state.extensions.length===1",
    );
    await page(true);
    await manage();
    await ui('send("private")');
    await check(
      "private window",
      () => BrowserWindow.getAllWindows().length === 2,
    );
    const priv = BrowserWindow.getAllWindows().find((w) => w !== win);
    await check("private isolation", () =>
      priv.webContents.executeJavaScript(
        'typeof state!=="undefined"&&state?.incognito&&state.extensions.length===0',
      ),
    );
    await priv.webContents.executeJavaScript(
      'send("go",' + JSON.stringify(url) + ")",
    );
    await check("private document", () =>
      priv.contentView.children.some(
        (v) => v.webContents.getURL() === url && !v.webContents.isLoading(),
      ),
    );
    await pause(400);
    assert.equal(
      await priv.contentView.children[0].webContents.executeJavaScript(
        "document.body.id",
      ),
      "",
    );
    priv.close();
    await action("remove");
    await wait(
      "removal confirmation",
      '$("#confirm")?.innerText.includes("HLS Fixture")',
    );
    await click("#confirm button:not(.primary)");
    await wait("cancel removal", '!$("#confirm")');
    assert.equal(installed().length, 1);
    await action("remove");
    await wait("confirm removal", '!!$("#confirm[open]")');
    await click("#confirm .primary");
    await wait("removed", "state.extensions.length===0");
    assert.equal(installed().length, 0);
    assert.deepEqual(fs.readdirSync(path.join(root, "hls-extensions")), []);
  }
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
