// Use a temporary release key and a local response fixture. Never start an EXE.
const { app, BrowserWindow } = require("electron");
const { generateKeyPairSync, createHash, sign } = require("node:crypto");
const { join } = require("node:path");
const { readFileSync, rmSync } = require("node:fs");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { Updates } = require("../dist/updates");
const host = require("../dist/update-windows");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const file = Buffer.from("test installer");
const payload = JSON.stringify({
  target: "win32-x64",
  version: "0.1.2-alpha",
  size: file.length,
  sha256: createHash("sha256").update(file).digest("hex"),
});
const manifest = JSON.stringify({
  payload,
  signature: sign(null, Buffer.from(payload), privateKey).toString("base64"),
});
let requests = 0,
  launches = 0;
global.fetch = async (url, options) => {
  requests++;
  assert(url.startsWith("https://hhhlogs.github.io/HLS-Browser/"));
  assert.equal(options.redirect, "error");
  return new Response(url.endsWith("update.json") ? manifest : file);
};
host.createUpdater = (notify) =>
  new Updates("0.1.1-alpha", join(root, "updates"), notify, publicKey);
host.startInstaller = async (path) => {
  assert.deepEqual(readFileSync(path), file);
  launches++;
  throw Error("simulated Windows launch failure");
};
// The second phase starts without the update downloaded by the first one.
if (phase === "updateRestart")
  rmSync(join(root, "updates"), { recursive: true, force: true });
require("../dist/main");
async function run() {
  async function wait(label, test) {
    for (let i = 0; i < 140; i++) {
      if (await test()) {
        console.log("PASS", label);
        return;
      }
      await pause(50);
    }
    console.error(
      requests,
      await ui(
        'JSON.stringify([state.update,state.welcomeStep,$("#update-badge").outerHTML,$("#welcome").open])',
      ),
    );
    throw Error("timeout " + label);
  }
  await wait("update window", () => BrowserWindow.getAllWindows().length);
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const ready = (label, code) => wait(label, () => ui(code));
  const click = (selector) => ui("$(" + JSON.stringify(selector) + ").click()");
  await ready(
    "shell update state",
    'typeof state!=="undefined"&&!!state?.update',
  );
  if (phase === "updateRestart") {
    await ready(
      "manual update preference persisted",
      '!state.settings.checkUpdates && state.update.phase==="idle" && $("#update-badge").hidden',
    );
    assert.equal(requests, 0);
    await ready("restored settings tab", 'current.page==="settings"');
    await ready("manual update control", '!!$(".update-row button")');
    await click(".update-row button");
    await ready("manual update notifies", '!$("#update-badge").hidden');
    assert.equal(requests, 1);
    await ready(
      "nothing is downloaded without a click",
      '$(".update-row")?.textContent.includes("Download")',
    );
    await click(".update-row button");
    await ready(
      "explicit download then install option",
      '$(".update-row")?.textContent.includes("Install")',
    );
    assert.equal(requests, 2);
    assert.equal(launches, 0);
    return;
  }
  await ready(
    "update hidden during welcome",
    '$("#welcome").open && $("#update-badge").hidden',
  );
  await click("[data-move=skip]");
  await ready(
    "the update downloads itself on startup",
    '!$("#update-badge").hidden && $("#update-badge").ariaLabel.includes("0.1.2-alpha") && $("#update-badge").textContent.includes("Установить")',
  );
  assert.equal(requests, 2);
  assert.equal(launches, 0);
  await click("#update-badge");
  await ready(
    "badge opens about section",
    '$(".update-row")?.textContent.includes("Установить") && $(".update-row").getBoundingClientRect().bottom<=innerHeight',
  );
  await click("#setting-checkUpdates");
  await ready("disable automatic checks", "!state.settings.checkUpdates");
  const second = async (action, condition) => {
    await ui('send("' + action + '")');
    const other = () => BrowserWindow.getAllWindows().find((b) => b !== win);
    await wait(
      action + " notification state",
      async () =>
        other() &&
        !other().webContents.isLoading() &&
        other().webContents.executeJavaScript(
          'typeof state!=="undefined" && !!state && (' + condition + ")",
        ),
    );
    return other();
  };
  const incognito = await second(
    "private",
    'state.incognito && !state.update && $("#update-badge").hidden',
  );
  incognito.close();
  await wait("private closed", () => incognito.isDestroyed());
  const regular = await second(
    "window",
    '!state.incognito && !$("#update-badge").hidden',
  );
  await wait("second window sees completed download", () =>
    regular.webContents.executeJavaScript('state.update.phase==="ready"'),
  );
  regular.close();
  await wait("second window closed", () => regular.isDestroyed());
  const proto = require("../dist/downloads").Downloads.prototype;
  const original = Object.getOwnPropertyDescriptor(proto, "summary");
  Object.defineProperty(proto, "summary", {
    get: () => ({ count: 1 }),
    configurable: true,
  });
  await click(".update-row button");
  await ready(
    "active download prevents installation",
    '$("output").textContent.includes("Дождитесь") && !$("#confirm")',
  );
  Object.defineProperty(proto, "summary", original);
  await click(".update-row button");
  await ready("installation needs confirmation", '$("#confirm")?.open');
  await click("#confirm button");
  await ready(
    "cancel leaves app running",
    '!$("#confirm")&&state.update.phase==="ready"',
  );
  assert.equal(launches, 0);
  await click(".update-row button");
  await ready("can confirm again", '$("#confirm")?.open');
  await click("#confirm .primary");
  await ready(
    "launch failure keeps tabs and retry option",
    'state.tabs.length===2&&$(".update-row").textContent.includes("Повторить установку")',
  );
  assert.equal(launches, 1);
  await ui('send("setting","language","en")');
  await ready(
    "translated updates",
    '$(".update-row")?.textContent.includes("Retry installation")',
  );
  win.setContentSize(740, 490);
  await ready(
    "badge fits minimum width",
    'innerWidth===740&&$("nav").scrollWidth<=innerWidth',
  );
}
app
  .whenReady()
  .then(run)
  .then(() => app.quit())
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
