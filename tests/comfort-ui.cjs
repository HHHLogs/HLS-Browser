// A site that asks for a login by a window of the browser, the search over
// tabs and a copy of the whole profile, in a real window.
const { app, BrowserWindow, webContents, dialog } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const [root] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
const good = "Basic " + Buffer.from("admin:right").toString("base64");
const server = require("node:http").createServer((req, res) => {
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  if (req.url === "/router" && req.headers.authorization !== good) {
    res.statusCode = 401;
    res.setHeader("WWW-Authenticate", 'Basic realm="Call +7 000 to sign in"');
    return res.end("<title>Refused</title>");
  }
  res.end("<title>Page " + req.url + "</title>");
});
let chosen;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: chosen });
let restarted = 0;
app.relaunch = () => restarted++;
const { quit } = app;
app.quit = () => {};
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
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const base = "http://127.0.0.1:" + server.address().port;
    const win = await until("window", () => BrowserWindow.getAllWindows()[0]);
    const ui = (code) => win.webContents.executeJavaScript(code, true);
    const send = (...args) =>
      ui("window.hls.send(" + args.map((a) => JSON.stringify(a)).join() + ")");
    const shot = async (name) => {
      if (!process.env.HLS_SHOTS) return;
      await pause(400);
      writeFileSync(
        join(process.env.HLS_SHOTS, name + ".png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    };
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await ui('document.querySelector("[data-move=skip]").click()');
    await until("start", () => ui('!document.querySelector("#welcome").open'));
    const question = () =>
      ui('document.querySelector("#confirm")?.innerText ?? ""');
    const asks = (text) =>
      until(text, async () => (await question()).includes(text));
    const type = async (...values) => {
      await ui(
        `document.querySelectorAll("#confirm input").forEach((n,i)=>n.value=${JSON.stringify(values)}[i]);document.querySelector("#confirm .primary").click()`,
      );
    };
    const titled = (title) =>
      until(title, () => ui(`current?.title===${JSON.stringify(title)}`));

    await send("go", base + "/router");
    await asks("Сайт просит войти:\n127.0.0.1");
    const first = await question();
    assert(!first.includes("+7 000"), "the site cannot write into the window");
    assert(!first.includes("Неверный"));
    await shot("http-login");
    await type("admin", "wrong");
    await asks("Неверный логин или пароль");
    await type("admin", "right");
    await titled("Page /router");
    assert.equal(await question(), "");
    console.log("PASS a site that asks for a login opens");

    await send("new");
    await send("go", base + "/shares");
    await titled("Page /shares");
    await send("new");
    await send("go", base + "/gone");
    await titled("Page /gone");
    await send("close");
    await until("closed", () => ui("state.tabs.length===2"));
    win.webContents.focus();
    for (const type of ["keyDown", "keyUp"])
      win.webContents.sendInputEvent({
        type,
        keyCode: "A",
        modifiers: ["control", "shift"],
      });
    await until("the search has the focus", () =>
      ui('document.activeElement?.matches("#drawer .filter")'),
    );
    const found = () => ui('document.querySelector("#drawer").innerText');
    assert.match(await found(), /Недавно закрытые\s+Page \/gone/);
    await shot("tab-search");
    await ui(
      '(()=>{const n=document.querySelector("#drawer .filter");n.value="router";n.oninput()})()',
    );
    assert.doesNotMatch(await found(), /shares|gone/);
    await ui(
      'document.querySelector("#drawer .filter").onkeydown({key:"Enter"})',
    );
    await titled("Page /router");
    console.log("PASS tabs are found by a word");

    const password = "fixture-phrase-only-31";
    chosen = join(root, "all.hlsprofile");
    await send("copySave");
    await asks("Копия профиля");
    await shot("copy");
    await type(password, password);
    await until("the copy", () => existsSync(chosen));
    assert(!readFileSync(chosen).includes("/router"));
    await until("the notice", () =>
      ui('document.querySelector("output").innerText.includes("сохранена")'),
    );
    while ((await ui("state.tabs.length")) > 1) {
      const before = await ui("state.tabs.length");
      await send("close");
      await until("one tab less", () => ui("state.tabs.length<" + before));
    }
    await send("copyRestore");
    await asks("Восстановление из копии");
    await type(password);
    await asks("Профиль восстановлен");
    assert.match(await question(), /Перенесено вкладок: 1/);
    assert.equal(await ui("state.tabs.length"), 2);
    await shot("restored");
    await ui('document.querySelector("#confirm .primary").click()');
    await until("restart", () => restarted);
    console.log("PASS a copy of the profile brings the tabs back");
    app.quit = quit;
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
