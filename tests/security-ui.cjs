// The security centre in a real window with a real TLS server.
const { app, BrowserWindow, clipboard } = require("electron");
const assert = require("node:assert/strict");
const { createServer } = require("node:https");
const { mkdirSync, writeFileSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const localAuthority = require("./local-authority.cjs");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
// The test authority is not installed in Windows, so its verdict is presented
// to the browser as "trusted because of a local root". The browser's own
// refusal reaches Chromium unchanged.
app.on("session-created", (created) => {
  const install = created.setCertificateVerifyProc.bind(created);
  created.setCertificateVerifyProc = (proc) =>
    install(
      proc &&
        ((request, answer) => {
          if (request.hostname !== "127.0.0.1" || request.errorCode !== -202)
            return proc(request, answer);
          proc({ ...request, errorCode: 0 }, (code) =>
            answer(code === -3 ? 0 : code),
          );
        }),
    );
});
// Without this an early error would wait in a dialog.
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
// The user's clipboard must survive the test.
let copied = "";
clipboard.writeText = async (text) => void (copied = text);
require("../dist/main");
async function until(condition, what, tries = 200) {
  for (let n = 0; n < tries; n++) {
    if (await condition()) return;
    await wait(70);
  }
  throw Error("Timed out: " + what);
}
app
  .whenReady()
  .then(async () => {
    const dir = join(root, "authority");
    let ca;
    if (phase === "guard") {
      mkdirSync(dir);
      ca = await localAuthority(dir, ["127.0.0.1"]);
      writeFileSync(join(dir, "ca.json"), JSON.stringify(ca));
    } else ca = JSON.parse(readFileSync(join(dir, "ca.json"), "utf8"));
    const genuine = {
      key: ca.site.key,
      cert: ca.site.pem + ca.sub.pem + ca.root.pem,
    };
    const forged = {
      key: ca.forged.key,
      cert: ca.forged.pem + ca.twinRoot.pem,
    };
    let visits = 0;
    const server = createServer(
      phase === "guard" ? genuine : forged,
      (_, res) => {
        visits++;
        res.setHeader("connection", "close");
        res.end("<title>Bank</title>OK");
      },
    );
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const url = "https://127.0.0.1:" + server.address().port + "/";
    await until(() => BrowserWindow.getAllWindows().length > 0, "window");
    const win = BrowserWindow.getAllWindows()[0];
    const ui = (code) => win.webContents.executeJavaScript(code, true);
    const text = (selector) =>
      ui(
        "document.querySelector(" +
          JSON.stringify(selector) +
          ")?.innerText ?? ''",
      );
    const shot = async (name) => {
      if (!process.env.HLS_SHOTS) return;
      await wait(500);
      writeFileSync(
        join(process.env.HLS_SHOTS, name + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    };
    const go = (address) =>
      ui('window.hls.send("go",' + JSON.stringify(address) + ")");
    await until(() => ui('typeof current !== "undefined"'), "interface");
    if (phase === "guard") {
      await until(
        () => ui('!!document.querySelector("[data-move=skip]")'),
        "welcome",
      );
      await ui('document.querySelector("[data-move=skip]").click()');
      await until(
        () => ui('!document.querySelector("#welcome").open'),
        "start",
      );
      assert.equal(win.getTitle(), "HLS Browser");

      await go(url);
      await until(
        async () => (await text("#scheme")) === "HTTPS · свой ЦС",
        "local authority in the address bar",
      );
      await ui('drawer.select("security")');
      await until(
        async () => /Test Sub CA/.test(await text(".security")),
        "certificate chain",
      );
      const panel = await text(".security");
      assert.match(panel, /Сертификат выдан центром с этого компьютера/);
      assert.match(panel, /TLS 1\.3/);
      assert.match(panel, /Test Root CA/);
      assert.equal(
        await ui('document.querySelectorAll(".security-cert").length'),
        3,
      );
      await shot("security-site");
      await ui(
        'document.querySelector(".security-cert summary").click(); document.querySelector(".security-cert button").click()',
      );
      await until(() => copied, "copied fingerprint");
      assert.equal(
        copied,
        new (require("node:crypto").X509Certificate)(ca.site.pem)
          .fingerprint256,
      );
      await shot("security-certificate");

      await ui('document.querySelector("#protect-site").click()');
      await until(
        () => ui("securityReport?.site?.guarded === true"),
        "protection on",
      );
      // An ordinary visit still works, and an unencrypted address is replaced.
      const before = visits;
      await go(url);
      await until(() => visits > before, "protected visit");
      if (process.platform === "win32") {
        await ui('window.hls.send("authorities")');
        // Windows needs 3–17 seconds here on a busy computer. The browser gives
        // it 60 and then says that it failed.
        await until(
          async () => {
            if (
              await ui(
                'document.querySelector("output").textContent.includes("хранилище Windows")',
              )
            )
              throw Error("The browser could not read the Windows store");
            return ui("securityReport?.checked");
          },
          "Windows certificates",
          900,
        );
        await shot("security-windows");
      } else {
        // readRoots intentionally returns [] on non-Windows hosts. The
        // assertion for the protected site below still runs everywhere.
        assert.deepEqual(
          await require("../dist/windows-roots").readRoots(),
          [],
        );
        console.log("SKIP Windows certificate store (non-Windows host)");
      }
      server.setSecureContext(forged);
      const served = visits;
      await go(url + "login");
      await until(() => ui("!!current?.error"), "refusal");
      assert.match(await ui("current.error"), /чужим сертификатом/);
      assert.equal(await text("#scheme"), "Чужой сертификат");
      assert.equal(visits, served, "nothing reaches the impostor");
      await until(
        async () => /Страница не открыта/.test(await text(".security")),
        "explanation",
      );
      await shot("security-refused");
      console.log("PASS a replaced certificate of a protected site is refused");
    } else {
      await go(url);
      await until(
        async () => /чужим сертификатом/.test(await ui('current?.error ?? ""')),
        "refusal after restart",
      );
      assert.equal(visits, 0);
      console.log("PASS site protection survives a restart");
    }
    server.close();
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
