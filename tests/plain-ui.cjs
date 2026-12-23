// Sites without encryption in a real window: a question instead of a silent
// plain connection. The names lead to a server on this computer.
const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const [root] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
app.commandLine.appendSwitch("host-resolver-rules", "MAP *.test 127.0.0.1");
const seen = [];
const server = require("node:http").createServer((req, res) => {
  seen.push(req.method + " " + req.headers.host.split(":")[0] + req.url);
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  res.end(
    '<!doctype html><title>Plain</title><form method="post" action="/sent"><button>Send</button></form>',
  );
});
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
require("../dist/main");
async function until(what, condition) {
  for (let n = 0; n < 200; n++) {
    if (await condition()) return;
    await pause(60);
  }
  throw Error("Timed out: " + what);
}
app
  .whenReady()
  .then(async () => {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const at = (name) => name + ":" + server.address().port + "/";
    await until("window", () => BrowserWindow.getAllWindows().length);
    const ui = (code) =>
      BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(
        code,
        true,
      );
    const go = (text) =>
      ui('window.hls.send("go",' + JSON.stringify(text) + ")");
    const click = (label) =>
      ui(
        "[...document.querySelectorAll('.page-error button')].find((b) => b.textContent.includes(" +
          JSON.stringify(label) +
          ")).click()",
      );
    const shown = () =>
      ui("document.querySelector('.page-error')?.innerText ?? ''");
    const page = () =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().startsWith("http://") && !w.isLoading());
    await until("interface", () => ui('typeof current !== "undefined"'));
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await ui('document.querySelector("[data-move=skip]").click()');
    await until("start", () => ui('!document.querySelector("#welcome").open'));

    await go("http://" + at("plain.test"));
    await until("the question", async () =>
      (await shown()).includes("без шифрования"),
    );
    assert.deepEqual(seen, [], "nothing was sent without encryption");
    assert.equal(await ui("current.connection"), "Не защищено");
    assert.equal(await ui("current.url"), "http://" + at("plain.test"));
    await click("Открыть без шифрования");
    await until("the plain site", () => page()?.getTitle() === "Plain");
    assert.deepEqual(seen.slice(0, 1), ["GET plain.test/"]);
    console.log("PASS a plain site is opened only after a question");

    // A form of an opened site arrives once.
    await page().executeJavaScript("document.forms[0].submit()");
    await until("the form", () => seen.includes("POST plain.test/sent"));
    assert.equal(seen.filter((line) => line.startsWith("POST")).length, 1);
    console.log("PASS a form is sent once");

    // A name typed without a scheme gets the same choice.
    seen.length = 0;
    await go(at("typed.test"));
    await until("the second question", async () =>
      (await ui("current.url")).startsWith("http://typed.test"),
    );
    assert((await shown()).includes("Открыть без шифрования"));
    assert.deepEqual(seen, []);
    // An address with encryption is never downgraded.
    await go("https://" + at("strict.test"));
    await until("an ordinary error", async () => /ERR_SSL/.test(await shown()));
    assert(!(await shown()).includes("Открыть без шифрования"));
    console.log("PASS typed names and strict addresses");

    // Devices at home have no certificates and open at once.
    seen.length = 0;
    await go("http://" + at("127.0.0.1"));
    await until("a local page", () => seen.includes("GET 127.0.0.1/"));
    // The user may switch the protection off.
    await ui('window.hls.send("setting","httpsFirst",false)');
    await go("http://" + at("free.test"));
    await until("without protection", () => seen.includes("GET free.test/"));
    await until("its page", () => page()?.getURL().includes("free.test"));
    console.log("PASS local devices and the switch");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
