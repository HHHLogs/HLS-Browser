// Moving tabs and bookmarks from Yandex Browser in a real window. The other
// browser is a folder with files written by the test.
const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { mkdirSync, writeFileSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const j = require("./session-journal.cjs");
const [root] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
const server = require("node:http").createServer((req, res) => {
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  res.end("<title>Page " + req.url + "</title>");
});
process.env.LOCALAPPDATA = join(root, "local");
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
    const other = join(
      process.env.LOCALAPPDATA,
      "Yandex/YandexBrowser/User Data/Default",
    );
    const win = await until("window", () => BrowserWindow.getAllWindows()[0]);
    const ui = (code) => win.webContents.executeJavaScript(code, true);
    const rows = () => ui('document.querySelector("#move-rows")?.innerText');
    const press = (label) =>
      ui(
        `[...document.querySelectorAll("#move-rows button")].find((b)=>b.innerText.trim()===${JSON.stringify(label)}).click()`,
      );
    const says = (text) =>
      until(text, async () => (await rows())?.includes(text));
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await ui('document.querySelector("[data-move=skip]").click()');
    await until("start", () => ui('!document.querySelector("#welcome").open'));
    await ui('window.hls.send("settings")');
    await says("Найти браузеры");
    await press("Найти браузеры");
    await says("не найдены");

    mkdirSync(join(other, "Sessions"), { recursive: true });
    writeFileSync(
      join(other, "Sessions", "Session_13442415476939404"),
      Buffer.concat([
        j.head(102),
        ...["one", "two", "three"].flatMap((name, i) => [
          j.window(1, 10 + i),
          j.page(10 + i, 0, base + "/" + name, "Вкладка " + name),
          j.place(10 + i, i),
        ]),
        j.pinned(12, true),
      ]),
    );
    writeFileSync(
      join(other, "Bookmarks"),
      JSON.stringify({
        roots: {
          bookmark_bar: {
            type: "folder",
            children: [
              {
                type: "folder",
                name: "Работа",
                children: [
                  { type: "url", name: "Почта", url: "https://mail.example/" },
                ],
              },
            ],
          },
        },
      }),
    );
    await press("Найти браузеры");
    await says("Яндекс Браузер · Default");
    if (process.env.HLS_SHOTS) {
      await ui(
        'document.querySelector("#move-rows").scrollIntoView({block:"center"})',
      );
      await pause(500);
      writeFileSync(
        join(process.env.HLS_SHOTS, "move.png"),
        (await win.webContents.capturePage()).toPNG(),
      );
    }
    const pages = webContents.getAllWebContents().length;
    await press("Вкладки");
    await says("Перенесено вкладок: 3");
    const tabs = await until("tabs", async () => {
      const list = await ui("state.tabs.map((t)=>[t.title,t.pinned])");
      // The start page and the settings are open too.
      return list.length === 5 && list;
    });
    assert.deepEqual(tabs[0], ["Вкладка three", true]);
    assert.equal(webContents.getAllWebContents().length, pages, "asleep");
    await press("Вкладки");
    await says("Всё это у вас уже есть");
    await ui(
      'window.hls.send("select",state.tabs.find((t)=>t.title==="Вкладка two").id)',
    );
    await until("the page opens", () =>
      webContents.getAllWebContents().some((w) => w.getURL() === base + "/two"),
    );
    console.log("PASS tabs of another browser open on demand");

    await ui('window.hls.send("settings")');
    await says("Яндекс Браузер · Default");
    await press("Закладки");
    await says("Перенесено закладок: 1");
    await ui('window.hls.send("bookmarks")');
    await until("the bookmark", () =>
      ui(
        'document.querySelector("main").innerText.includes("Почта")||document.querySelector("main").innerText.includes("Работа")',
      ),
    );
    rmSync(join(other, "Bookmarks"));
    await ui('window.hls.send("settings")');
    await says("Яндекс Браузер · Default");
    await press("Закладки");
    await says("Переносить нечего");
    console.log("PASS bookmarks of another browser keep their folders");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
