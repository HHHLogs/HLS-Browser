// Folders of tabs, a long strip and icons of sites, in a real window.
const { app, BrowserWindow, webContents } = require("electron");
const { setTimeout: pause } = require("node:timers/promises");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");
const [root, phase] = process.argv.slice(2);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
app.commandLine.appendSwitch("force-prefers-reduced-motion");
process.on("uncaughtException", (error) => {
  console.error(error);
  app.exit(1);
});
function png(side, color, noise = 0) {
  const row = Buffer.concat([Buffer.alloc(1), Buffer.alloc(side * 4)]);
  const rows = Buffer.concat(
    Array.from({ length: side }, () => {
      const line = Buffer.from(row);
      for (let x = 0; x < side; x++)
        line.set(
          [...color, 255].map((v, i) =>
            i === 1 && noise ? Math.floor(Math.random() * 255) : v,
          ),
          1 + x * 4,
        );
      return line;
    }),
  );
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const size = Buffer.alloc(4),
      sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const heavy = png(400, [200, 0, 0], 1);
assert(heavy.length > 40000);
const asked = [];
const icons = {
  "/small.png": png(16, [0, 0, 250]),
  "/other.png": png(16, [0, 250, 0]),
  "/heavy.png": heavy,
};
const http = require("node:http");
// Another program on this computer. A page must not reach it by its icon.
const local = http.createServer((req, res) => {
  asked.push("LOCAL " + req.url);
  res.end(png(16, [1, 1, 1]));
});
const server = http.createServer((req, res) => {
  asked.push(req.url);
  if (icons[req.url]) return res.end(icons[req.url]);
  if (req.url === "/moved.png") {
    res.writeHead(302, { Location: "/other.png" });
    return res.end();
  }
  if (req.url === "/thief.png") {
    res.writeHead(302, {
      Location: "http://127.0.0.1:" + local.address().port + "/secret",
    });
    return res.end();
  }
  if (req.url === "/drawing.svg") {
    res.setHeader("Content-Type", "image/svg+xml");
    return res.end(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle cx="4" cy="4" r="4" fill="#f80"/></svg>',
    );
  }
  res.setHeader("Content-Type", "text/html;charset=utf-8");
  const icon = new URL(req.url, "http://x").searchParams.get("icon");
  res.end(
    "<title>Page " +
      req.url.split("?")[0] +
      "</title>" +
      (icon ? '<link rel="icon" href="/' + icon + '">' : "") +
      '<body style="margin:0"><a href="/child" target="_blank" style="display:block;height:300px">open</a>',
  );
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
    win.setSize(1300, 800);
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
    const strip = () =>
      ui(
        '[...document.querySelectorAll("#tabs .tab > span")].map(n=>n.textContent)',
      );
    const chips = () =>
      ui(
        '[...document.querySelectorAll("#folder-chips .folder")].map(n=>n.innerText.replace(/\\s+/g," ").trim()+(n.classList.contains("active")?"*":""))',
      );
    const shows = (what, read, expected) =>
      until(what, async () => {
        try {
          assert.deepEqual(await read(), expected);
          return true;
        } catch {
          return false;
        }
      }).catch(async (error) => {
        console.error(what, await read(), "instead of", expected);
        throw error;
      });
    const click = (selector) =>
      ui(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const titled = (title) =>
      until(title, () => ui(`current?.title===${JSON.stringify(title)}`));
    const menuRows = () =>
      until("a menu", async () => {
        const rows = await ui(
          '[...document.querySelectorAll("#popup:popover-open button")].map(n=>n.innerText.trim())',
        );
        return rows.length && rows;
      });
    const pick = async (label) => {
      await menuRows();
      await ui(
        `[...document.querySelectorAll("#popup button")].find(n=>n.innerText.trim().startsWith(${JSON.stringify(label)})).click()`,
      );
    };
    const name = async (text) => {
      await until("the question", () =>
        ui('!!document.querySelector("#confirm input")'),
      );
      const before = await ui('document.querySelector("#confirm input").value');
      await ui(
        `(()=>{const n=document.querySelector("#confirm input");n.value=${JSON.stringify(text)};document.querySelector("#confirm .primary").click()})()`,
      );
      return before;
    };

    if (phase === "foldersRestart") {
      await until("the shell", () => ui("!!state"));
      await shows("the folders came back", chips, [
        "2",
        "Рынок 3*",
        "Пустая 0",
      ]);
      assert.equal((await strip()).length, 3);
      await click('.folder[data-folder="Пустая"]');
      await shows("an empty folder opens with a new tab", strip, [
        "Новая вкладка",
      ]);
      await shows("and is not empty now", chips, ["2", "Рынок 3", "Пустая 1*"]);
      console.log("PASS folders after a restart");
      return app.exit(0);
    }

    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    await new Promise((done) => local.listen(0, "127.0.0.1", done));
    const base = "http://127.0.0.1:" + server.address().port;
    await until("welcome", () =>
      ui('!!document.querySelector("[data-move=skip]")'),
    );
    await click("[data-move=skip]");
    await until("start", () => ui('!document.querySelector("#welcome").open'));

    // Icons.
    const icon = () =>
      ui(
        '(async()=>{const n=document.querySelector(".tab.active img.tabicon");if(!n?.src)return;const i=new Image();i.src=n.src;await i.decode();const c=document.createElement("canvas");c.width=c.height=1;const p=c.getContext("2d");p.drawImage(i,i.naturalWidth/2,i.naturalHeight/2,1,1,0,0,1,1);const [r,,b]=p.getImageData(0,0,1,1).data;return {kind:n.src.slice(0,21),size:i.naturalWidth,red:r,blue:b,length:n.src.length}})()',
      );
    // Until its own icon arrives, a tab shows the one kept for the site.
    const open = async (path, own) => {
      await send("go", base + path);
      await titled("Page " + path.split("?")[0]);
      return until("the icon of " + path, async () => {
        const found = await icon();
        return found && own(found) && found;
      });
    };
    await open("/sheet?icon=small.png", (i) => i.blue === 250);
    await send("new");
    await open("/text?icon=moved.png", (i) => i.blue === 0);
    const firstTab = await ui(
      'document.querySelector("#tabs .tab:first-child img.tabicon").src',
    );
    assert.notEqual(
      firstTab,
      await ui('document.querySelector(".tab.active img.tabicon").src'),
      "two services of one site keep their own icons",
    );
    await send("new");
    const drawn = await open("/drawing?icon=drawing.svg", (i) => i.red > 230);
    assert.deepEqual([drawn.kind, drawn.size], ["data:image/png;base64", 64]);
    assert(drawn.red > 230 && drawn.blue < 20, JSON.stringify(drawn));
    await send("new");
    const small = await open("/heavy?icon=heavy.png", (i) => i.red === 200);
    assert.equal(small.size, 64);
    assert(small.length < 44000);
    await send("new");
    await send("go", base + "/thief?icon=thief.png");
    await titled("Page /thief");
    await until("the icon was asked for", () => asked.includes("/thief.png"));
    await pause(500);
    assert(!asked.some((a) => a.startsWith("LOCAL")), asked.join());
    await shot("icons");
    console.log("PASS icons of every kind, none from this computer");
    await send("close");
    await shows("four tabs", strip, [
      "Page /sheet",
      "Page /text",
      "Page /drawing",
      "Page /heavy",
    ]);

    // Folders.
    assert.equal(
      await ui('document.querySelector("#folder-chips").hidden'),
      true,
    );
    await click("#folder-new");
    assert.equal(await name("Биржа"), "");
    await shows("a folder with a new tab", chips, ["4", "Биржа 1*"]);
    await shows("only its tabs are seen", strip, ["Новая вкладка"]);
    await send("go", base + "/stocks?icon=small.png");
    await titled("Page /stocks");
    const guest = await until("the page", () =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes("/stocks")),
    );
    await until("loaded", () => !guest.isLoading());
    for (const type of ["mouseDown", "mouseUp"])
      guest.sendInputEvent({
        type,
        x: 60,
        y: 60,
        button: "left",
        clickCount: 1,
      });
    await titled("Page /child");
    await shows("a link stays in the folder of its page", chips, [
      "4",
      "Биржа 2*",
    ]);
    await shot("folder");
    await click(".folder:first-child");
    await titled("Page /heavy");
    await shows("back to the other tabs", chips, ["4*", "Биржа 2"]);

    // Drag a tab into the folder.
    await ui(`(()=>{
      const from=document.querySelector("#tabs .tab:nth-child(2)"),to=document.querySelector('.folder[data-folder="Биржа"]');
      const dataTransfer=new DataTransfer();
      const fire=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      fire(from,"dragstart");fire(to,"dragover");fire(to,"drop");fire(from,"dragend");
    })()`);
    await shows("the tab went to the folder", chips, ["3*", "Биржа 3"]);
    await shows("the others stayed", strip, [
      "Page /sheet",
      "Page /drawing",
      "Page /heavy",
    ]);
    await titled("Page /heavy");

    // Menus open over the shell when no page is shown.
    await click('.folder[data-folder="Биржа"]');
    await titled("Page /child");
    await send("new");
    await titled("Новая вкладка");
    await click(".folder.active");
    assert.match((await menuRows()).join("|"), /Переименовать папку…\|/);
    await shot("folder-menu");
    await pick("Переименовать");
    assert.equal(await name("Рынок"), "Биржа");
    await shows("the new name", chips, ["3", "Рынок 4*"]);
    await send("close");
    await click("#folder-new");
    await name("Пустая");
    await shows("the second folder", chips, ["3", "Рынок 3", "Пустая 1*"]);
    await send("close");
    await shows("an empty folder stays", chips, ["3*", "Рынок 3", "Пустая 0"]);
    await send(
      "select",
      await ui("state.tabs.find(t=>t.title.includes('drawing')).id"),
    );
    await titled("Page /drawing");
    await send("close");
    await shows("closed", chips, ["2*", "Рынок 3", "Пустая 0"]);
    await click('.folder[data-folder="Рынок"]');
    await titled("Page /child");
    console.log("PASS folders are made, filled, renamed and left empty");

    // A long strip.
    await click("#folder-new");
    await name("Много");
    await ui('for(let i=0;i<39;i++)window.hls.send("new")');
    await shows("forty tabs", async () => (await strip()).length, 40);
    const seen = (selector) =>
      ui(
        `(()=>{const b=document.querySelector("#tabs").getBoundingClientRect(),n=document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();return !!n&&n.left>=b.left-1&&n.right<=b.right+1})()`,
      );
    const shownNow = (id) => ui(`!document.querySelector("${id}").hidden`);
    await until("the open tab is in sight", () => seen(".tab.active"));
    assert.equal(await shownNow("#tabs-back"), true);
    assert.equal(await shownNow("#tabs-on"), false);
    assert.equal(await seen(".tab:first-child"), false);
    const width = await ui(
      'document.querySelector(".tab:not(.active)").offsetWidth',
    );
    assert(width >= 60 && width <= 80, "narrow, but recognisable: " + width);
    await shot("many");
    for (let i = 0; i < 12 && !(await seen(".tab:first-child")); i++) {
      await click("#tabs-back");
      await pause(120);
    }
    assert.equal(await seen(".tab:first-child"), true);
    await until(
      "the end of the way",
      async () => !(await shownNow("#tabs-back")),
    );
    assert.equal(await shownNow("#tabs-on"), true);
    // Something changes in the strip: the place in it must not.
    await send("mute", await ui("state.active"));
    await until("muted", () => ui("current.muted"));
    await pause(200);
    assert.equal(await seen(".tab:first-child"), true, "the strip stays put");
    await click("#tabs-all");
    const rows = await menuRows();
    assert(rows.includes("Page /sheet") && rows.includes("Много"));
    await shot("all-tabs");
    await pick("Page /sheet");
    await titled("Page /sheet");
    await shows("its folder opened too", async () => (await chips())[0], "2*");
    console.log("PASS a long strip");

    await send("groupDelete", "Много");
    await until("the question", () =>
      ui('!!document.querySelector("#confirm")'),
    );
    assert.match(
      await ui('document.querySelector("#confirm").innerText'),
      /Удалить папку «Много» и закрыть её вкладки: 40\?/,
    );
    await click("#confirm .primary");
    await shows("the folder is gone", chips, ["2*", "Рынок 3", "Пустая 0"]);
    await click('.folder[data-folder="Рынок"]');
    await shows("ready for a restart", chips, ["2", "Рынок 3*", "Пустая 0"]);
    await pause(900);
    app.quit();
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
