const { app, BrowserWindow } = require("electron");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const localTLS = require("./local-tls.cjs");
const root = process.argv[2];
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
require("../dist/main");
async function until(condition) {
  for (let n = 0; n < 150; n++) {
    if (await condition()) return;
    await wait(70);
  }
  throw Error("Timed out waiting for the TLS smoke test");
}
app
  .whenReady()
  .then(async () => {
    const { server, url, requests } = await localTLS(root);
    try {
      await until(() => BrowserWindow.getAllWindows().length > 0);
      const w = BrowserWindow.getAllWindows()[0].webContents;
      const ui = (code) => w.executeJavaScript(code, true);
      await until(() => ui('!!document.querySelector("[data-move=skip]")'));
      await ui('document.querySelector("[data-move=skip]").click()');
      await until(() => ui('!document.querySelector("#welcome").open'));
      await ui('window.hls.send("go",' + JSON.stringify(url) + ")");
      await until(() => ui("!!current?.error"));
      assert.match(await ui("current.error"), /ERR_CERT_/);
      assert(
        await ui(
          'document.querySelector("#scheme").classList.contains("failed")',
        ),
      );
      assert.notEqual(
        await ui('document.querySelector("#scheme").textContent'),
        "HTTPS",
      );
      assert.equal(requests(), 0);
      console.log(
        "PASS HLS rejects the untrusted local server and shows an error",
      );
    } finally {
      server.close();
    }
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
