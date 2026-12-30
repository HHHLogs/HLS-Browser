// Local, repeatable working-set and CPU measurements. Each page records its
// own timer count on freeze/resume so a "sleeping" badge alone cannot pass.
const { app, BrowserWindow, webContents } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");
const root = process.argv[2];
assert(root && fs.readdirSync(root).length === 0);
app.setPath("userData", root);
app.setPath("sessionData", root);
app.getPreferredSystemLanguages = () => ["ru-RU"];
const count = Number(process.env.HLS_TABS || 20);
const seconds = Number(process.env.HLS_SAMPLE || 35);
const cycles = Number(process.env.HLS_CYCLES || 10);
const baseline = process.argv[3] === "reference";
assert(Number.isInteger(count) && count > 0 && count <= 64);
assert(Number.isFinite(seconds) && seconds >= 3 && seconds <= 600);
assert(Number.isInteger(cycles) && cycles >= 0 && cycles <= 100);
fs.writeFileSync(
  path.join(root, "profile.json"),
  JSON.stringify({
    welcomeStep: null,
    settings: {
      checkUpdates: false,
      updateLists: false,
      closeToTray: true,
      smartAuto: false,
      ask: false,
      directory: root,
      turboMode: false,
      persistence: !baseline,
    },
  }),
);
let tabs,
  writes = 0,
  sweeps = 0;
const { Tabs } = require("../dist/tabs");
const { Storage } = require("../dist/storage");
function hook(proto, method, callback) {
  const fn = proto[method];
  proto[method] = function (...args) {
    callback(this);
    return fn.apply(this, args);
  };
}
hook(Tabs.prototype, "activate", (t) => (tabs = t));
hook(Storage.prototype, "write", () => writes++);
hook(Tabs.prototype, "sweep", () => sweeps++);
let loads = 0;
const server = require("node:http").createServer((req, res) => {
  if (!/^\/tab\d+$/.test(req.url)) {
    res.writeHead(404);
    res.end();
    return;
  }
  loads++;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.end(`<!doctype html><title>Local ${req.url}</title>
 <body><p>Local document ${req.url}</p>
 <script>
 const data=new Uint8Array(2**21).fill(1);
 let iterations=0, before, resumes=0, bad=false;
 document.addEventListener("freeze",()=>{before=iterations});
 document.addEventListener("resume",()=>{resumes++;bad ||= before!==iterations;});
 setInterval(()=>{const stop=performance.now()+2;while(performance.now()<stop){};iterations++},100);
 window.statusCheck=()=>({iterations,resumes,bad,marker:data[0]});
 </script>`);
});
require("../dist/main");
const log = (state, data) =>
  console.log("HLS_POWER " + JSON.stringify({ state, ...data }));
async function until(label, fn, timeout = 15000) {
  const end = performance.now() + timeout;
  do {
    if (await fn()) return;
    await delay(25);
  } while (performance.now() < end);
  throw Error("Timeout: " + label);
}
const frozen = () => tabs.items.filter((t) => t.sleep?.frozen).length;
const mib = (n) => Math.round(n / 1024);
function sample() {
  const metrics = app.getAppMetrics();
  const cpu = (p) => p.cpu.percentCPUUsage;
  if (process.env.HLS_POWER_DETAIL) {
    const guests = new Set(
      tabs.items.map((t) => t.view.webContents.getOSProcessId()),
    );
    const groups = {};
    for (const p of metrics) {
      const name = guests.has(p.pid) ? "guests" : p.type;
      groups[name] = (groups[name] || 0) + cpu(p);
    }
    console.log("HLS_CPU", JSON.stringify(groups));
  }
  const sum = (fn) => metrics.reduce((n, p) => n + fn(p), 0);
  const linuxTotals = [];
  if (process.platform === "linux") {
    try {
      for (const p of metrics) {
        const list = fs.readFileSync(
          "/proc/" + p.pid + "/smaps_rollup",
          "utf8",
        );
        linuxTotals.push(Number(/^Pss:\s+(\d+)/m.exec(list)[1]));
      }
    } catch {} // Optional on Linux, not available with every sandbox.
  }
  return {
    cpu: +sum(cpu).toFixed(3),
    gpuProcessCpu: +sum((p) => (p.type === "GPU" ? cpu(p) : 0)).toFixed(3),
    workingSetMiB: mib(sum((p) => p.memory.workingSetSize)),
    pssMiB:
      linuxTotals.length === metrics.length
        ? mib(linuxTotals.reduce((s, v) => s + v, 0))
        : undefined,
    processes: metrics.length,
    views: webContents.getAllWebContents().length,
    frozen: frozen(),
  };
}
async function measure(state, s) {
  await delay(2500);
  const w = writes,
    k = sweeps;
  app.getAppMetrics();
  const t = performance.now();
  await delay(s * 1000);
  const result = sample();
  log(state, {
    ...result,
    ms: Math.round(performance.now() - t),
    writes: writes - w,
    sweeps: sweeps - k,
  });
}
async function run() {
  await app.whenReady();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + server.address().port;
  await until(
    "window",
    () => tabs?.active && BrowserWindow.getAllWindows().length > 0,
  );
  const win = BrowserWindow.getAllWindows()[0];
  const ui = (code) => win.webContents.executeJavaScript(code, true);
  const send = (...args) => ui("send(..." + JSON.stringify(args) + ")");
  await until("home", () => ui('!!document.querySelector(".start")'));
  for (let n = 0; n < count; n++) {
    const url = base + "/tab" + n;
    if (n) await send("new");
    await send("go", url);
    await until(
      "tab " + n,
      () => tabs.current?.getURL() === url && !tabs.current.isLoading(),
    );
  }
  const original = tabs.items.map((t) => t.view.webContents.id);
  const verify = async () => {
    assert.deepEqual(
      tabs.items.map((t) => t.view.webContents.id),
      original,
    );
    assert.equal(loads, count);
    const flags = await Promise.all(
      tabs.items.map((t) =>
        t.view.webContents.executeJavaScript("statusCheck()"),
      ),
    );
    for (const flag of flags) {
      assert.equal(flag.marker, 1);
      assert(!flag.bad);
    }
    return flags;
  };
  const restore = async () => {
    const start = performance.now();
    win.show();
    win.focus();
    await until("active tab", () => !tabs.active.sleep.frozen);
    await tabs.current.executeJavaScript("statusCheck()");
    const activeMs = performance.now() - start;
    await until("all tabs", () => !frozen());
    return {
      activeMs: Math.round(activeMs),
      allMs: Math.round(performance.now() - start),
    };
  };
  assert.equal(tabs.ctx.profile.settings.persistence, !baseline);
  log("launch", {
    count,
    seconds,
    cycles: baseline ? 0 : cycles,
    persistence: !baseline,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  });
  await measure("visible", 6);
  win.close();
  await until("tray", () => !win.isVisible());
  await measure("tray", seconds);
  if (process.env.HLS_STEADY) await measure("tray-steady", seconds);
  if (!baseline) assert.equal(frozen(), count);
  else if (seconds * (process.env.HLS_STEADY ? 2 : 1) < 800)
    assert.equal(frozen(), 0);
  log("show", await restore());
  const flags = await verify();
  if (!baseline) assert(flags.every((f) => f.resumes === 1));
  await delay(1500);
  await send("deepSleep");
  await until("deep sleep", () =>
    ui('document.querySelector("#deep")?.dataset.phase==="Sleeping"'),
  );
  assert.equal(frozen(), count);
  await measure("deep", seconds);
  if (process.env.HLS_STEADY) await measure("deep-steady", seconds);
  const wakeStart = performance.now();
  await send("wake");
  await until("wake", () => !tabs.deep && !frozen());
  await until("interactive", () => ui("!document.querySelector('#deep')"));
  log("wake", { allMs: Math.round(performance.now() - wakeStart) });
  const resumed = await verify();
  for (const [i, flag] of resumed.entries())
    assert.equal(flag.resumes, flags[i].resumes + 1);
  if (!baseline && cycles) {
    const timings = [];
    const before = sample();
    for (let n = 0; n < cycles; n++) {
      win.close();
      await until("hidden", () => !win.isVisible());
      if (n % 3 === 0) await delay(70);
      else await until("asleep", () => frozen() === count);
      timings.push((await restore()).activeMs);
      await delay(150);
    }
    await delay(2000);
    const after = sample();
    await verify();
    const middle = timings.slice().sort((a, b) => a - b)[
      Math.floor(cycles / 2)
    ];
    log("cycles", {
      cycles,
      activeMedianMs: middle,
      activeMaxMs: Math.max(...timings),
      before,
      after,
    });
    assert(after.views <= before.views);
    assert.equal(
      tabs.items.filter((t) => t.view.webContents.debugger.isAttached()).length,
      0,
    );
  }
  log("complete", { loads, documents: original.length });
  app.exit(0);
}
run().catch((error) => {
  console.error(error);
  app.exit(1);
});
