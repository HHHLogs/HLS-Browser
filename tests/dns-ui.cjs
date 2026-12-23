// Encrypted DNS that turns on by itself, in a real window. The answers of the
// services are played by the test: nothing goes to the internet.
const { app, BrowserWindow } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const [root] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.test ~NOTFOUND");
// The browser must act as it does for the user, except for the lists.
app.commandLine.removeSwitch("disable-background-networking");
require("../dist/list-updates").ListUpdates.prototype.schedule = () => {};
const applied = [];
app.configureHostResolver = (options) => applied.push(options);
const working = new Set(["https://dns.quad9.net/dns-query"]);
const asked = [];
require("../dist/resolvers").checkEndpoint = async (_, template) => {
  asked.push(template);
  return working.has(template);
};
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
require("../dist/main");
async function until(what, condition) {
  for (let n = 0; n < 250; n++) {
    const found = await condition();
    if (found) return found;
    await pause(60);
  }
  throw Error("Timed out: " + what);
}
app
  .whenReady()
  .then(async () => {
    const win = await until("window", () => BrowserWindow.getAllWindows()[0]);
    const ui = (code) => win.webContents.executeJavaScript(code, true);
    const send = (...args) =>
      ui("window.hls.send(" + args.map((a) => JSON.stringify(a)).join() + ")");
    const mode = () => applied.at(-1).secureDnsMode;
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await ui('document.querySelector("[data-move=skip]").click()');
    await until("start", () => ui('!document.querySelector("#welcome").open'));
    await until("encrypted DNS", () => ui("state.connect.secureDns"));
    assert.equal(mode(), "secure");
    assert.deepEqual(applied.at(-1).secureDnsServers, [...working]);
    assert.equal(asked.length, 2, "the third service is not asked");
    assert.equal(await ui("state.connect.dnsProvider"), "Quad9");
    console.log("PASS encrypted DNS turns on with a service that answers");

    const page = () =>
      ui('document.querySelector(".page-error")?.innerText ?? ""');
    await send("go", "https://office.test/");
    await until("the explanation", async () =>
      (await page()).includes("Попробовать обычный DNS"),
    );
    if (process.env.HLS_SHOTS) {
      await pause(400);
      writeFileSync(
        join(process.env.HLS_SHOTS, "dns.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    }
    await ui(
      `[...document.querySelectorAll(".page-error button")].find((b)=>b.innerText.trim()==="Попробовать обычный DNS").click()`,
    );
    await until("the system answers", () => mode() === "off");
    await until("the state", () => ui("!state.connect.secureDns"));
    assert.equal(await ui("state.settings.secureDns"), true, "until restart");
    console.log("PASS a page may be tried with regular DNS");

    await send("settings");
    await until("the settings", () => ui('!!$("#setting-secureDns")'));
    await send("setting", "secureDns", false);
    await until("the choice", () => ui("state.connect.dnsChosen"));
    await send("setting", "secureDns", true);
    await until("strict again", () => ui("state.connect.secureDns"));
    working.clear();
    const before = asked.length;
    await send("networkSignal", "change");
    await pause(900);
    assert.equal(asked.length, before);
    assert.equal(mode(), "secure");
    console.log("PASS the user's choice is never changed");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
