// Visual Studio launches this file directly in Electron, before HLS takes its lock.
const fs = require("node:fs");
const path = require("node:path");
if (!process.versions.electron || !path.isAbsolute(process.env.LOCALAPPDATA || "")) {
  throw new Error("Use Electron on Windows with LOCALAPPDATA set.");
}

const { app, dialog } = require("electron");
const mode = process.argv[2] || "main";
if (!["main", "manual", "recovery", "migration"].includes(mode)) {
  throw new Error("Unknown HLS test profile.");
}

const name = mode === "manual" ? "main" : mode;
const root = path.join(process.env.LOCALAPPDATA, "HLS-QA", "security-015", name);
const downloads = path.join(root, "Downloads");
const seed = mode === "migration" && !fs.existsSync(root);
fs.mkdirSync(downloads, { recursive: true });
if (seed) {
  const profile = {
    settings: { engine: "Bing" },
    history: [{ url: "https://example.org/", title: "HLS migration test" }],
  };
  fs.writeFileSync(path.join(root, "profile.json"), JSON.stringify(profile), {
    flag: "wx",
  });
}
app.setPath("userData", root);
app.setPath("sessionData", root);
app.setPath("downloads", downloads);
console.log("HLS QA profile:", app.getPath("userData"));
require("../dist/main.js");

// Only Manual needs test pages. Serve fixed synthetic data on IPv4 loopback.
if (mode === "manual" && app.hasSingleInstanceLock()) {
  let number = 0;
  const server = require("node:http").createServer((req, res) => {
    if (req.headers.host !== "127.0.0.1:8787" || req.method !== "GET") {
      res.writeHead(403).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    if (req.url === "/file") {
      res.setHeader("Content-Disposition", "attachment; filename=hls-qa.txt");
      return res.end("HLS QA " + ++number);
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      req.url === "/form"
        ? "<input placeholder='QA'>"
        : "<title>HLS QA</title><h1>HLS QA</h1><a href='/file'>Download</a>",
    );
  });
  server.on("error", (err) => {
    dialog.showErrorBox("HLS QA", "127.0.0.1:8787 — " + err.message);
    app.quit();
  });
  app.once("will-quit", () => server.close());
  server.listen(8787, "127.0.0.1");
}
