// Run via node. Each child launches the real shell with a new local profile.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { setTimeout: pause } = require("node:timers/promises");
if (!process.versions.electron) {
  for (const mode of ["disabled", "manual", "diagnosing", "stable", "turbo"]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "hls-bench-"));
    try {
      const run = require("node:child_process").spawnSync(
        require("electron"),
        [__filename, root, mode],
        { stdio: "inherit", timeout: 25000 },
      );
      if (run.status !== 0) throw run.error || Error(mode);
    } finally {
      fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 });
    }
  }
} else {
  const { app, session, BrowserWindow } = require("electron");
  const [root, mode] = process.argv.slice(2);
  app.setPath("userData", root);
  app.setPath("sessionData", root);
  const { SmartAutoController } = require("../dist/smart-auto");
  let controller;
  const schedule = SmartAutoController.prototype.schedule;
  SmartAutoController.prototype.schedule = function (...args) {
    controller = this;
    return schedule.apply(this, args);
  };
  let requests = 0,
    dns = 0,
    bytes = 0;
  const server = require("node:http").createServer(async (req, res) => {
    requests++;

    res.setHeader("Content-Length", "0");
    res.setHeader("Connection", "close");
    if (mode === "diagnosing") await pause(4700);

    res.end();
  });
  server.on("connection", (socket) =>
    socket.once("close", () => {
      bytes += socket.bytesRead + socket.bytesWritten;
    }),
  );
  app.whenReady().then(async () => {
    await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
    const s = session.fromPartition("persist:hls");
    const original = s.fetch.bind(s),
      resolve = s.resolveHost.bind(s);
    s.resolveProxy = async () => "DIRECT";
    s.resolveHost = (_, opt) => {
      dns++;
      return resolve("localhost", opt);
    };
    s.fetch = (_, opt) =>
      original("http://127.0.0.1:" + server.address().port + "/", opt);
  });
  const { Profile } = require("../dist/settings");
  const profile = new Profile(path.join(root, "profile.json"));
  profile.welcomeStep = null;
  Object.assign(profile.settings, {
    checkUpdates: false,
    ambient: false,
    connectEnabled: mode !== "disabled",
    smartAuto: ["diagnosing", "stable", "turbo"].includes(mode),
    turboMode: mode === "turbo",
  });
  fs.writeFileSync(path.join(root, "profile.json"), JSON.stringify(profile));
  require("../dist/main");
  app
    .whenReady()
    .then(async () => {
      let win;
      for (;;) {
        win = BrowserWindow.getAllWindows()[0];
        if (
          win &&
          (await win.webContents
            .executeJavaScript('!!document.querySelector("#tabs .active")')
            .catch(() => false))
        )
          break;
        await pause(25);
      }
      const startup = Math.round(process.uptime() * 1000);
      await pause(2000);
      const phase = controller?.phase || "Disabled";
      if (
        (mode === "diagnosing" && phase !== "Diagnosing") ||
        (["stable", "turbo"].includes(mode) && phase !== "Connected")
      )
        throw Error("Unexpected phase " + phase);
      const initial = requests;
      app.getAppMetrics();
      const samples = [];
      for (let n = 0; n < 5; n++) {
        await pause(320);
        const m = app.getAppMetrics();
        samples.push([
          m.reduce((sum, x) => sum + x.cpu.percentCPUUsage, 0),
          m.reduce((sum, x) => sum + x.memory.workingSetSize, 0) / 1024,
          m.find((x) => x.type === "GPU")?.cpu.percentCPUUsage || 0,
          controller?.pending || 0,
        ]);
      }
      const means = samples[0].map(
        (_, i) =>
          +(samples.reduce((a, v) => a + v[i], 0) / samples.length).toFixed(3),
      );
      if (mode === "diagnosing") await pause(2500);
      await pause(300);
      console.log(
        "BENCH",
        JSON.stringify({
          mode,
          phase,
          startup,
          requests,
          dns,
          bytes,
          additional: requests - initial,
          means,
          graphics: app.getGPUFeatureStatus().gpu_compositing,
        }),
      );
      server.close();
      app.quit();
    })
    .catch((e) => {
      console.error(e);
      app.exit(1);
    });
}
