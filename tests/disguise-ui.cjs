// What a real page learns about the computer, with the disguise and without.
const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const assert = require("node:assert/strict");
const [root] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
const wishes = [];
const page = `<!doctype html><title>Mask</title><script>
const early = [navigator.hardwareConcurrency, navigator.deviceMemory];
function look() {
  const c = document.createElement("canvas"), x = c.getContext("2d");
  x.fillStyle = "#f60"; x.fillRect(0, 0, 200, 60);
  x.fillStyle = "#069"; x.font = "16px Arial"; x.fillText("Fjord", 4, 30);
  const frame = document.createElement("iframe");
  document.body.append(frame);
  return {
    early, drawing: c.toDataURL(), again: c.toDataURL(),
    point: [...x.getImageData(100, 50, 1, 1).data],
    blank: frame.contentWindow.navigator.hardwareConcurrency,
    window: screen.width === outerWidth && screen.height === outerHeight,
    wish: navigator.globalPrivacyControl === true, framed: window.framed,
    node: typeof require + typeof process,
  };
}
onmessage = (e) => (window.framed = e.data);
</script><body><iframe src="/frame"></iframe>`;
const server = require("node:http").createServer((req, res) => {
  wishes.push(req.headers["sec-gpc"]);
  res.setHeader("Content-Type", "text/html");
  res.end(
    req.url === "/frame"
      ? "<script>parent.postMessage([navigator.hardwareConcurrency, typeof require], '*')</script>"
      : page,
  );
});
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
require("../dist/main");
async function until(what, condition) {
  for (let n = 0; n < 200; n++) {
    const found = await condition();
    if (found) return found;
    await pause(60);
  }
  throw Error("Timed out: " + what);
}
app
  .whenReady()
  .then(async () => {
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address();
    const win = await until("window", () => BrowserWindow.getAllWindows()[0]);
    const ui = (code) => win.webContents.executeJavaScript(code, true);
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await ui('document.querySelector("[data-move=skip]").click()');
    await until("start", () => ui('!document.querySelector("#welcome").open'));
    const see = async (url) => {
      await ui('window.hls.send("go",' + JSON.stringify(url) + ")");
      const w = await until(url, () =>
        webContents
          .getAllWebContents()
          .find((x) => x.getURL() === url && !x.isLoading()),
      );
      await until("frame", () => w.executeJavaScript("!!window.framed"));
      return w.executeJavaScript("look()");
    };
    const first = await see("http://127.0.0.1:" + port + "/");
    assert.deepEqual(first.early, [8, 8], "before the scripts of the page");
    assert.deepEqual(first.framed, [8, "undefined"]);
    assert.equal(first.blank, 8);
    assert.equal(first.window, true);
    assert.equal(first.wish, true);
    assert.equal(first.node, "undefinedundefined");
    assert.equal(first.again, first.drawing);
    assert.deepEqual(first.point, [255, 102, 0, 255], "an exact colour");
    const second = await see("http://localhost:" + port + "/");
    assert.notEqual(second.drawing, first.drawing);
    console.log("PASS two sites see two ordinary computers");

    await ui('window.hls.send("setting","disguise",false)');
    const real = await see("http://127.0.0.1:" + port + "/real");
    assert.equal(real.early[0], require("node:os").cpus().length);
    assert.notEqual(real.drawing, first.drawing);
    assert.equal(real.wish, true, "the wish belongs to another switch");
    assert(wishes.every((value) => value === "1"));
    await ui('window.hls.send("setting","blockTrackers",false)');
    const open = await see("http://127.0.0.1:" + port + "/open");
    assert.equal(open.wish, false);
    assert.equal(wishes.at(-1), undefined);
    console.log("PASS switches");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
