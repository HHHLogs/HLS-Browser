// Checks the packaged program itself, not the sources. Works in a throwaway
// profile: node tests/release-check.cjs
const { spawn, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { connect } = require("node:net");
const { join, resolve } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { DatabaseSync } = require("node:sqlite");
const { Worker } = require("node:worker_threads");
const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");

const dir = resolve(__dirname, "../release/HLS Browser-win32-x64");
const exe = join(dir, "HLS Browser.exe");
// Next to the package, so that hard links can replace a copy of it.
const temp = fs.mkdtempSync(join(dir, "../check-"));
const started = new Set();
function start(program, args, env = {}) {
  const child = spawn(program, args, {
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.text = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => (child.text += data));
  child.done = new Promise((done) => child.on("close", done));
  started.add(child);
  child.on("close", () => started.delete(child));
  return child;
}
const ended = (child, ms) =>
  Promise.race([child.done.then(() => true), wait(ms, false)]);
// Asks the windows of this process tree to close, as a user would.
const close = (child, ...force) =>
  spawnSync("taskkill", ["/PID", String(child.pid), "/T", ...force]);
async function until(condition, what, ms = 40000) {
  for (const limit = Date.now() + ms; Date.now() < limit; await wait(150))
    if (await condition()) return;
  throw Error("Timed out: " + what);
}
const log = (profile) => {
  try {
    const logs = join(profile, "logs");
    return fs
      .readdirSync(logs)
      .map((f) => fs.readFileSync(join(logs, f), "utf8"))
      .join("");
  } catch {
    return "";
  }
};
// Waiting longer does not help a program that could not start: says why.
const healthy = (profile) =>
  assert.doesNotMatch(log(profile), /startup failed/, "the program starts");
// Processes of this check only: they all carry its throwaway profile.
const processes = (profile) =>
  spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='HLS Browser.exe'\" | Where-Object { $_.CommandLine -like '*" +
        profile.replaceAll("'", "''") +
        "*' } | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine -match '--type=')\" }",
    ],
    { encoding: "utf8" },
  )
    .stdout.trim()
    .split(/\s*\n/)
    .filter(Boolean);
test.after(async () => {
  for (const child of started) close(child, "/F");
  for (let list; (list = processes(temp)).length; await wait(300))
    for (const line of list)
      spawnSync("taskkill", ["/PID", line.split(" ")[0], "/F"]);
  await wait(500);
  // On a busy computer Windows frees the files later than the process ends.
  fs.rmSync(temp, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 100,
  });
});

test("the package carries only the program", async () => {
  const asar = await import("@electron/asar");
  const files = asar
    .listPackage(join(dir, "resources/app.asar"))
    .map((f) => f.replaceAll("\\", "/"));
  assert.ok(files.includes("/dist/main.js"));
  const extra = files.filter((f) =>
    /\.(ts|map|pem|key|cjs|log|db|vcxproj|sln)$|(^|\/)(tests?|scripts|docs|node_modules|\.git)(\/|$)|\.test\./i.test(
      f,
    ),
  );
  // The translator thread is a part of the program, every other .cjs is a test.
  const translator = "/dist/lingua/worker.cjs";
  assert.deepEqual(extra, [translator]);
  assert.deepEqual(
    fs.readFileSync(join(dir, "resources/app.asar.unpacked", translator)),
    fs.readFileSync(resolve(__dirname, ".." + translator)),
  );
  assert.ok(files.some((f) => /^\/dist\/shield\/.*NOTICE/i.test(f)));
  assert.ok(!fs.existsSync(join(dir, "resources/default_app.asar")));
});
test("the package translates with its own models", async (t) => {
  // Threads start from real files, so this folder lies next to the archive.
  const lingua = join(dir, "resources/app.asar.unpacked/dist/lingua");
  const model = {};
  for (const pair of ["en-ru", "ru-en"]) {
    const manifest = JSON.parse(
      fs.readFileSync(join(lingua, pair + "-manifest.json"), "utf8"),
    );
    for (const key of ["model", "lex", "vocab"]) {
      const bytes = fs.readFileSync(join(lingua, pair + "." + key));
      const hash = createHash("sha256").update(bytes).digest("hex");
      assert.equal(hash, manifest.files[key].sha256, pair + "." + key);
      if (pair === "en-ru") model[key] = bytes;
    }
  }
  const worker = new Worker(join(lingua, "worker.cjs"));
  t.after(() => worker.terminate());
  const call = async (id, name, ...args) => {
    worker.postMessage({ id, name, args });
    const [answer] = await once(worker, "message");
    assert.equal(answer.id, id);
    assert.equal(answer.error, undefined);
    return answer.result;
  };
  const pair = { from: "en", to: "ru" };
  await call(1, "initialize", { cacheSize: 0 });
  await call(2, "loadTranslationModel", pair, {
    model: model.model,
    shortlist: model.lex,
    vocabs: [model.vocab],
  });
  const [{ target }] = await call(3, "translate", {
    models: [pair],
    texts: [{ text: "Good morning", html: false }],
  });
  assert.match(target.text, /[а-я]{3}/i);
});
test("the program is locked against misuse", async () => {
  const { getCurrentFuseWire, FuseV1Options } = await import("@electron/fuses");
  const { fuses } = await import("../scripts/harden.mjs");
  const wire = await getCurrentFuseWire(exe);
  for (const [option, on] of Object.entries(fuses))
    assert.equal(
      wire[option],
      (on ? "1" : "0").charCodeAt(0),
      FuseV1Options[option],
    );
});
test("it cannot run a foreign script under its own name", async () => {
  const mark = join(temp, "foreign.txt"),
    script = join(temp, "foreign.js");
  fs.writeFileSync(
    script,
    `require("fs").writeFileSync(${JSON.stringify(mark)}, "ran")`,
  );
  const profile = join(temp, "foreign");
  const child = start(exe, [script, "--user-data-dir=" + profile], {
    ELECTRON_RUN_AS_NODE: "1",
    NODE_OPTIONS: "--require=" + script.replaceAll("\\", "/"),
  });
  await until(() => {
    healthy(profile);
    return /Start/.test(log(profile));
  }, "ordinary start");
  assert.equal(fs.existsSync(mark), false);
  close(child, "/F");
  await ended(child, 10000);
});
test("saved cookies are encrypted, dangerous switches are dropped, exit is clean", async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push(req.headers["user-agent"]);
    res.setHeader("set-cookie", "hlsprobe=PLAINTEXT-SECRET; Max-Age=9999");
    res.end("<title>probe</title>");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const profile = join(temp, "cookies"),
    port = 9333;
  // One restored tab: closing several would rightly ask for confirmation.
  fs.mkdirSync(profile);
  fs.writeFileSync(
    join(profile, "profile.json"),
    JSON.stringify({
      // Otherwise the last window goes to the tray and the program stays.
      settings: { restore: true, closeToTray: false },
      welcomeStep: null,
      windows: [
        { urls: ["http://127.0.0.1:" + server.address().port + "/"], index: 0 },
      ],
    }),
  );
  start(exe, [
    "--user-data-dir=" + profile,
    "--remote-debugging-port=" + port,
    "--inspect=" + (port + 1),
  ]);
  await until(() => {
    healthy(profile);
    return seen.length;
  }, "the page");
  assert.doesNotMatch(seen[0], /Electron|HLS/i);
  assert.match(log(profile), /Restarting without unsafe switches/);
  for (const n of [port, port + 1])
    assert.equal(
      await new Promise((done) => {
        const s = connect(n, "127.0.0.1", () => (s.destroy(), done("open")));
        s.on("error", () => done("closed"));
      }),
      "closed",
    );
  const list = () => processes(profile);
  // The database is written after a delay or on exit.
  const main = list().find((line) => / False$/.test(line));
  assert.ok(main, "main process");
  await wait(1500);
  const at = Date.now();
  spawnSync("taskkill", ["/PID", main.split(" ")[0]]);
  await until(() => list().length === 0, "all processes gone", 20000);
  t.diagnostic("closed in " + (Date.now() - at) + " ms");
  assert.match(log(profile), /Exit/);
  const file = fs
    .readdirSync(profile, { recursive: true })
    .find((f) => /(^|[\\/])Cookies$/.test(f) && /hls/.test(f));
  const raw = fs.readFileSync(join(profile, file));
  assert.equal(raw.includes("PLAINTEXT-SECRET"), false);
  const db = new DatabaseSync(join(profile, file), { readOnly: true });
  const row = db
    .prepare("select value, encrypted_value from cookies where name = ?")
    .get("hlsprobe");
  db.close();
  assert.ok(row, "the cookie is saved");
  assert.equal(row.value, "");
  assert.match(Buffer.from(row.encrypted_value).toString("latin1"), /^v1\d/);
});
test("a modified package does not start", async () => {
  // Hard links: a copy of the program without copying 250 MB.
  const copy = join(temp, "copy");
  for (const f of fs.readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    const from = join(f.parentPath, f.name),
      to = join(copy, from.slice(dir.length));
    if (f.isDirectory()) fs.mkdirSync(to, { recursive: true });
    else {
      fs.mkdirSync(join(to, ".."), { recursive: true });
      if (f.name === "app.asar") fs.copyFileSync(from, to);
      else fs.linkSync(from, to);
    }
  }
  const archive = join(copy, "resources/app.asar");
  const data = fs.readFileSync(archive);
  const place = data.indexOf("Restarting without unsafe switches");
  assert.ok(place > 0);
  data.write("X", place);
  fs.writeFileSync(archive, data);
  const profile = join(temp, "modified");
  const child = start(join(copy, "HLS Browser.exe"), [
    "--user-data-dir=" + profile,
  ]);
  const gone = await ended(child, 15000);
  if (!gone) close(child, "/F");
  await ended(child, 10000);
  assert.equal(gone, true, "it stopped by itself");
  assert.doesNotMatch(log(profile), /Start/);
});
