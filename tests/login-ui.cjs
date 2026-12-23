// Saving passwords in a real window: a sign-in, the question under the address
// bar, the vault, a file of another browser and a copy.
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
const secret = "fixture-Pw-only-77",
  master = "fixture-phrase-only-77";
const server = require("node:http").createServer((req, res) => {
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  if (req.url === "/in") return res.end("<title>Inside</title>Welcome");
  res.end(
    `<!doctype html><title>Sign in</title><form method="post" action="/in"><input name="u" autocomplete="username"><input name="p" type="password"><button>In</button></form>`,
  );
});
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
let chosen;
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [chosen] });
dialog.showSaveDialog = async () => ({ canceled: false, filePath: chosen });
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
    const shot = async (name) => {
      if (!process.env.HLS_SHOTS) return;
      await pause(500);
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
    const page = (url) =>
      until(url, () =>
        webContents
          .getAllWebContents()
          .find((w) => w.getURL() === url && !w.isLoading()),
      );
    const signIn = async (login) => {
      await ui('window.hls.send("go",' + JSON.stringify(base + "/") + ")");
      const w = await page(base + "/");
      await w.executeJavaScript(
        `document.forms[0].u.value=${JSON.stringify(login)};document.forms[0].p.value=${JSON.stringify(secret)};document.forms[0].querySelector("button").click()`,
        true,
      );
      await page(base + "/in");
    };
    const strip = () =>
      ui(
        'document.querySelector("#offer").hidden?"":document.querySelector("#offer").innerText',
      );
    const press = (action) =>
      ui(`document.querySelector("#offer [data-action=${action}]").click()`);
    const button = (label) =>
      ui(
        `[...document.querySelectorAll("#feature button")].find((b)=>b.innerText.trim()===${JSON.stringify(label)}).click()`,
      );
    const tool = (text) =>
      until(text, () =>
        ui(
          `document.querySelector("#feature")?.innerText.includes(${JSON.stringify(text)})`,
        ),
      );
    const type = (values) =>
      ui(
        `document.querySelectorAll("#feature input[type=password]").forEach((n,i)=>n.value=${JSON.stringify(values)}[i]);document.querySelector("#feature form").requestSubmit()`,
      );

    await signIn("ann");
    const question = await until("the question", strip);
    assert.match(
      question,
      /Сохранить пароль в HLS Vault\?.*127\.0\.0\.1.*ann/s,
    );
    // The side panel does not cover the question.
    assert(
      await ui(
        '(()=>{const r=document.querySelector("#offer span").getBoundingClientRect();return !!document.elementFromPoint(r.left+2,r.top+r.height/2)?.closest("#offer")})()',
      ),
    );
    // The page moves down and stays usable.
    assert.equal(win.contentView.children[0].getBounds().y, 132);
    await shot("offer");
    await press("offerSave");
    await tool("После входа будет сохранён пароль");
    await type([master, master]);
    await tool("Пароль сохранён");
    await tool("ann");
    await until("the strip is gone", async () => !(await strip()));
    await shot("vault");
    console.log("PASS a password is saved after a sign-in");

    chosen = join(root, "passwords.csv");
    writeFileSync(
      chosen,
      "url,username,password,comment,tags\nhttps://shop.example/,bob,imported-Pw-1,,\n",
    );
    await button("Импорт паролей из файла");
    await tool("Добавлено записей: 1");
    await tool("https://shop.example");
    await shot("imported");
    await button("Удалить файл безвозвратно");
    await until("the file is deleted", () => !existsSync(chosen));
    chosen = join(root, "copy.hlsvault");
    await button("Сохранить копию");
    await tool("Копия сохранена");
    assert(!readFileSync(chosen).includes(secret));
    await button("Восстановить из копии");
    await tool("copy.hlsvault");
    await type([master]);
    await tool("Уже были в хранилище: 2");
    console.log("PASS import, copy and restore");

    await ui('window.hls.send("toolClose")');
    await signIn("ann");
    await pause(700);
    assert.equal(await strip(), "", "this password is in the vault already");
    await signIn("carl");
    await until("another login", strip);
    await press("offerNever");
    await until("answer", async () => !(await strip()));
    assert.equal(win.contentView.children[0].getBounds().y, 92);
    await signIn("dora");
    await pause(700);
    assert.equal(await strip(), "", "the user refused for this site");
    assert(!(await ui("JSON.stringify(state)")).includes(secret));
    console.log("PASS known logins and refused sites are left alone");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
