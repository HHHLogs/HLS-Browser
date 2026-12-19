// Run after node scripts/site.mjs. Serve the generated files under the same
// subdirectory as Pages, with no external network requests.
const { app, BrowserWindow } = require("electron");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:http");
const {
  createReadStream,
  readFileSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const dir = mkdtempSync(join(tmpdir(), "hls-site-"));
app.setPath("userData", dir);
app.enableSandbox();
const build = join(__dirname, "..", "release");
const entries = readFileSync(join(__dirname, "..", "CHANGELOG.md"), "utf8")
  .split("\n")
  .filter((s) => s.startsWith("- "))
  .map((s) => s.slice(2));
let broken = false;
const server = createServer((req, res) => {
  const [, kind, name] = req.url.split("?")[0].split("/");
  if (!["site", "pages"].includes(kind)) return res.writeHead(404).end();
  const root = join(build, kind);
  const file = name || "index.html";
  if (!readdirSync(root).includes(file)) return res.writeHead(404).end();
  const type =
    {
      html: "text/html; charset=utf-8",
      png: "image/png",
      css: "text/css",
      js: "text/javascript",
    }[file.split(".").pop()] || "application/octet-stream";
  res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
  if (broken && file.includes(".part")) return res.end("tampered");
  createReadStream(join(root, file)).pipe(res);
});
async function digest(file) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
async function run() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const w = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const ui = (js) => w.webContents.executeJavaScript(js, true);
  const filename = "HLS-Browser-Setup-x64.exe";
  const hash = await digest(join(build, filename));
  const download = join(dir, "download.exe");
  let count = 0;
  w.webContents.session.on("will-download", (_, item) => {
    assert(!broken);
    assert.equal(item.getFilename(), filename);
    item.setSavePath(download);
    item.once("done", (_, state) => {
      assert.equal(state, "completed");
      count++;
    });
  });
  const navigate = async (selector) => {
    const loaded = once(w.webContents, "did-finish-load");
    await ui(
      "document.querySelector(" + JSON.stringify(selector) + ").click()",
    );
    await loaded;
  };
  for (const kind of ["pages", "site"]) {
    assert.equal(
      readFileSync(join(build, kind, "SHA256.txt"), "utf8").trim(),
      hash + "  " + filename,
    );
    await w.loadURL(
      "http://127.0.0.1:" + server.address().port + "/" + kind + "/",
    );
    await navigate(".changes");
    assert(w.webContents.getURL().endsWith("/changelog.html"));
    assert.deepEqual(
      await ui('[...document.querySelectorAll("li")].map(e=>e.textContent)'),
      entries,
    );
    assert(
      await ui(
        '[...document.querySelectorAll("aside a")].every(a=>document.querySelector(a.hash))',
      ),
    );
    const dates = await ui(
      '[...document.querySelectorAll("article time")].map(e=>e.dateTime)',
    );
    const expected = [
      ...readFileSync(join(__dirname, "..", "CHANGELOG.md"), "utf8").matchAll(
        /^## (.+) · (\d{4}-\d{2}-\d{2})$/gm,
      ),
    ];
    assert.deepEqual(dates, [...new Set(expected.map((m) => m[2]))]);
    assert.equal(
      await ui('document.querySelectorAll("aside a").length'),
      dates.length,
    );
    assert.deepEqual(
      await ui(
        '[...document.querySelectorAll("article h2")].map(n=>n.firstChild.textContent)',
      ),
      expected.map((m) => m[1]),
    );
    assert.equal(
      await ui('document.querySelectorAll("article h2 span").length'),
      1,
    );
    for (const width of [1280, 375, 320]) {
      w.setContentSize(width, 800);
      await delay(120);
      assert(await ui("document.documentElement.scrollWidth<=innerWidth"));
      if (process.env.HLS_SITE_CAPTURES && kind === "pages")
        writeFileSync(
          join(process.env.HLS_SITE_CAPTURES, "log-" + width + ".png"),
          (await w.capturePage()).toPNG(),
        );
    }
    await navigate("nav .action");
    assert(await ui("document.documentElement.scrollWidth<=innerWidth"));
    if (kind === "pages") {
      broken = true;
      await ui('document.querySelector(".action").click()');
      for (
        let i = 0;
        i < 120 && (await ui('document.querySelector("button").disabled'));
        i++
      )
        await delay(50);
      assert.equal(count, 0);
      assert(
        await ui(
          'document.querySelector("[role=status]").textContent.includes("Ошибка")',
        ),
      );
      broken = false;
      console.log("PASS damaged installer refused");
    }
    const before = count;
    await ui('document.querySelector(".action").click()');
    for (let i = 0; i < 400 && count === before; i++) await delay(100);
    assert.equal(count, before + 1);
    assert.equal(await digest(download), hash);
    rmSync(download);
    console.log("PASS", kind, "changelog, layout and download", hash);
  }
}
const watchdog = setTimeout(() => app.exit(1), 100000);
app
  .whenReady()
  .then(run)
  .then(() => {
    clearTimeout(watchdog);
    server.close();
    app.quit();
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
app.on("quit", () =>
  rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }),
);
