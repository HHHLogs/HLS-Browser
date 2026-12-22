const { app, BrowserWindow, session } = require("electron");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
// Explicit in both cases: remote desktop asks Windows programs not to animate.
app.commandLine.appendSwitch(
  phase === "done"
    ? "force-prefers-reduced-motion"
    : "force-prefers-no-reduced-motion",
);
// Never alter host defaults from an automated test.
let requests = 0;
require("../dist/default-browser").requestDefaultBrowser = async () => {
  requests++;
  return requests === 1 ? "failed" : "settings";
};
require("../dist/main");
const profile = () =>
  JSON.parse(readFileSync(path.join(root, "profile.json"), "utf8"));
async function until(check, description) {
  for (let i = 0; i < 180; i++) {
    if (await check()) {
      console.log("PASS", description);
      return;
    }
    await wait(50);
  }
  throw Error("timeout: " + description);
}

async function test() {
  await until(() => BrowserWindow.getAllWindows().length, "window " + phase);
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const expect = (code, label) => until(() => ui(code), label);
  const click = (selector) =>
    ui("document.querySelector(" + JSON.stringify(selector) + ").click()");
  const step = (i) =>
    expect(
      "!!document.querySelector('#welcome[open][data-step=\"" + i + "\"]')",
      "welcome step " + i,
    );
  const move = async (i, action = "next") => {
    await click("#welcome [data-move=" + action + "]");
    if (i !== null) await step(i);
    else
      await expect(
        '!document.querySelector("#welcome").open && !!document.querySelector(".search input")',
        "usable home",
      );
  };
  const choose = async (value) => {
    const selector = '#welcome [data-value="' + value + '"]';
    await click(selector);
    await expect(
      "document.querySelector(" +
        JSON.stringify(selector) +
        ').getAttribute("aria-pressed")==="true"',
      value,
    );
  };
  await expect(
    'document.body && !document.body.classList.contains("booting") && !!document.querySelector(".tab")',
    "shell ready",
  );
  if (phase === "partial") {
    await step(0);
    assert(
      await ui(
        'document.documentElement.lang==="ru" && document.documentElement.dataset.theme==="dark"',
      ),
    );
    await move(1);
    await choose("en");
    assert.equal(
      await ui('document.querySelector("#welcome-title").textContent'),
      "Choose your language",
    );
    await move(2);
    await expect(
      'document.querySelectorAll(".options-engine img").length===4 && [...document.querySelectorAll(".options-engine img")].every(i=>i.naturalWidth>0)',
      "four local engine logos",
    );
    for (const engine of ["Яндекс", "Bing", "Google", "DuckDuckGo"])
      await choose(engine);
    await move(1, "back");
    await move(2);
    await move(3);
    assert.equal(
      await ui('document.querySelectorAll(".mini-browser").length'),
      2,
    );
    await choose("light");
    await until(
      () => profile().welcomeStep === 3 && profile().settings.theme === "light",
      "checkpoint before forced exit",
    );
    return;
  }
  assert(
    await ui(
      'document.documentElement.lang==="en" && document.documentElement.dataset.theme==="light"',
    ),
  );
  assert.equal(
    await ui('document.querySelector("#engine").value'),
    "DuckDuckGo",
  );
  if (phase === "resume") {
    await step(3);
    await choose("dark");
    assert(
      await ui(
        'getComputedStyle(document.querySelector(".start"),"::before").backgroundImage.includes("landscape.png")',
      ),
    );
    await choose("light");
    assert(
      await ui(
        'getComputedStyle(document.querySelector(".start"),"::before").backgroundImage.includes("morning.png")',
      ),
    );
    win.setSize(740, 490);
    await move(4);
    await expect(
      'document.querySelector(".welcome-center").scrollWidth<=innerWidth',
      "minimum window width",
    );
    for (const key of ["adblock", "turbo", "saveHistory"]) {
      await click(".welcome-privacy [data-key=" + key + "]");
      await expect(
        'document.querySelector(".welcome-privacy [data-key=' +
          key +
          ']").getAttribute("aria-checked")==="' +
          (key === "turbo") +
          '"',
        key,
      );
    }
    await move(5);
    await move(6);
    assert.equal(requests, 0);
    await move(5, "back");
    await click("#make-default");
    await expect(
      'document.querySelector("#welcome [role=status]").innerText.includes("Could not")',
      "OS failure message",
    );
    await click("#make-default");
    await expect(
      'document.querySelector("#welcome [role=status]").innerText.includes("Choose HLS")',
      "explicit OS action (stub)",
    );
    assert.equal(requests, 2);
    await move(6);
    await move(null, "finish");
    assert.equal(profile().welcomeStep, null);
    return;
  }
  assert.equal(await ui('document.querySelector("#welcome").open'), false);
  assert.equal(profile().settings.saveHistory, false);
  assert.equal(profile().settings.adblock, false);
  assert.equal(profile().settings.turbo, true);
  await click("[data-action=settings]");
  await expect('!!document.querySelector(".restart-welcome")', "settings");
  await click(".restart-welcome");
  await step(0);
  await move(null, "skip");
  assert.equal(profile().welcomeStep, null);
  // Capture the two real requests before they leave the local test process.
  const searches = [];
  session
    .fromPartition("persist:hls")
    .webRequest.onBeforeRequest(
      { urls: ["https://duckduckgo.com/*"] },
      (details, cb) => {
        searches.push(details.url);
        cb({ cancel: true });
      },
    );
  for (const [form, input, query] of [
    [".search", ".search input", "home search"],
    ["#address", "#url", "address search"],
  ]) {
    await ui(
      'document.querySelector("' +
        input +
        '").value="' +
        query +
        '";document.querySelector("' +
        form +
        '").requestSubmit()',
    );
    await until(
      () =>
        searches.includes(
          "https://duckduckgo.com/?q=" + encodeURIComponent(query),
        ),
      query,
    );
    await click("#home");
    await expect(
      '!!document.querySelector(".search input")',
      "home after search",
    );
  }
  assert.equal(requests, 0);
  const server = require("node:http").createServer((req, res) =>
    res.end("<title>Local welcome test</title>"),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await click("[data-action=settings]");
    await expect(
      '!!document.querySelector(".restart-welcome")',
      "reopen settings",
    );
    await click(".restart-welcome");
    await step(0);
    const link = "http://127.0.0.1:" + server.address().port + "/";
    require("../dist/windows").openExternalLink(link);
    assert.equal(win.contentView.children.length, 0);
    await click("#welcome [data-move=skip]");
    await until(
      () =>
        win.contentView.children[0]?.webContents.getTitle() ===
        "Local welcome test",
      "external link waits for welcome",
    );
    await until(
      () => profile().windows[0]?.urls.includes(link),
      "open tabs saved",
    );
    assert.equal(profile().history, undefined);
    const loaded = new (require("../dist/settings").Profile)(
      path.join(root, "profile.json"),
    );
    await loaded.load();
    assert.equal(loaded.history.length, 0);
  } finally {
    server.close();
  }
}
app
  .whenReady()
  .then(test)
  .then(() => {
    // Bypass the normal before-quit flush for the interruption check.
    if (phase === "partial") app.exit(0);
    else app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
