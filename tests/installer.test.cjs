// The real installer script, built by the real NSIS around a toy program.
// HLSPROBE keeps it in the folder of the installer file itself: it never sees
// the installed browser, the registry or the shortcuts.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const root = join(__dirname, "..");
const makensis = [
  "D:/tools/nsis/makensis.exe",
  "C:/Program Files (x86)/NSIS/makensis.exe",
  "C:/Program Files/NSIS/makensis.exe",
].find(fs.existsSync);
const options = { skip: makensis ? false : "нет NSIS", concurrency: true };

const compile = (...args) => {
  const result = spawnSync(makensis, ["/V2", ...args], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
};
// Writes its name next to itself: that is how the start is noticed.
function toy(file, name) {
  const script = file + ".nsi";
  fs.writeFileSync(
    script,
    `Unicode True\nOutFile "${file}"\nSilentInstall silent\nRequestExecutionLevel user\nSection\nFileOpen $0 "$EXEDIR\\started.txt" a\nFileSeek $0 0 END\nFileWrite $0 "${name};"\nFileClose $0\nSectionEnd\n`,
  );
  compile(script);
  fs.rmSync(script);
}
let made;
function installers() {
  if (made) return made;
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-installer-"));
  made = { dir };
  const program = join(dir, "release/HLS Browser-win32-x64");
  for (const name of [
    "scripts",
    "ui/generated",
    "release/HLS Browser-win32-x64/resources/deep",
    "release/HLS Browser-win32-x64/locales",
  ])
    fs.mkdirSync(join(dir, name), { recursive: true });
  fs.copyFileSync(
    join(root, "scripts/installer.nsi"),
    join(dir, "scripts/installer.nsi"),
  );
  fs.copyFileSync(
    join(makensis, "../Contrib/Graphics/Icons/modern-install.ico"),
    join(dir, "ui/generated/app.ico"),
  );
  fs.writeFileSync(join(dir, "release/uninstall-files.nsh"), "");
  for (const version of ["0.1.8", "0.1.9"]) {
    toy(join(program, "HLS Browser.exe"), version);
    fs.writeFileSync(join(program, "resources/app.asar"), "code " + version);
    fs.writeFileSync(join(program, "resources/deep/a.txt"), version);
    fs.writeFileSync(join(program, "locales/ru.pak"), "ru " + version);
    fs.writeFileSync(join(program, "version"), version);
    if (version === "0.1.9")
      fs.writeFileSync(join(program, "added.dll"), "only in the new one");
    compile(
      "/DHLSPROBE",
      "/DHLSVERSION=" + version + "-alpha",
      "/DHLSBUILD=mark-" + version,
      join(dir, "scripts/installer.nsi"),
    );
    made[version] = join(dir, version + ".exe");
    fs.renameSync(
      join(dir, "release/HLS-Browser-Setup-x64.exe"),
      made[version],
    );
  }
  return made;
}
test.after(() => {
  if (made)
    fs.rmSync(made.dir, { recursive: true, force: true, maxRetries: 9 });
});
// Every check has its own folder: the installer is copied there and installs
// next to itself.
async function place(t) {
  t.dir = fs.mkdtempSync(join(tmpdir(), "hls-installed-"));
  t.after(() =>
    fs.rmSync(t.dir, { recursive: true, force: true, maxRetries: 9 }),
  );
  t.program = join(t.dir, "probe");
  t.read = (name) => fs.readFileSync(join(t.program, name), "utf8");
}
async function setup(t, version, ...args) {
  const file = join(t.dir, version + ".exe");
  fs.copyFileSync(installers()[version], file);
  const child = spawn(file, args, { cwd: t.dir });
  const timer = setTimeout(() => child.kill(), 60000);
  const [code] = await once(child, "exit");
  clearTimeout(timer);
  return code;
}
async function started(t) {
  for (let i = 0; i < 100; i++) {
    if (fs.existsSync(join(t.program, "started.txt"))) break;
    await wait(100);
  }
  await wait(300);
  return t.read("started.txt");
}
const clean = (t) =>
  assert.deepEqual(
    fs.readdirSync(t.dir).filter((name) => !name.endsWith(".exe")),
    ["probe"],
    "nothing is left over",
  );

test("installer", options, async (t) => {
  await t.test("a new installation", async (t) => {
    await place(t);
    assert.equal(await setup(t, "0.1.8", "/S"), 0);
    assert.equal(t.read("resources/app.asar"), "code 0.1.8");
    assert.ok(fs.existsSync(join(t.program, "Uninstall.exe")));
    clean(t);
    await wait(500);
    assert.ok(!fs.existsSync(join(t.program, "started.txt")));
  });
  await t.test(
    "an update without a single click starts the new version",
    async (t) => {
      await place(t);
      await setup(t, "0.1.8", "/S");
      fs.writeFileSync(join(t.program, "моё.txt"), "file of the user");
      // Without /S: the window with the progress closes itself.
      assert.equal(await setup(t, "0.1.9", "/HLSUPDATE"), 0);
      assert.equal(await started(t), "0.1.9;");
      for (const [name, text] of [
        ["resources/app.asar", "code 0.1.9"],
        ["resources/deep/a.txt", "0.1.9"],
        ["locales/ru.pak", "ru 0.1.9"],
        ["version", "0.1.9"],
        ["added.dll", "only in the new one"],
        ["моё.txt", "file of the user"],
      ])
        assert.equal(t.read(name), text);
      clean(t);
    },
  );
  await t.test(
    "a busy file: the previous version stays whole and starts",
    async (t) => {
      await place(t);
      await setup(t, "0.1.8", "/S");
      const holder = spawn(
        process.execPath,
        ["-e", "setInterval(()=>{},999)"],
        {
          cwd: join(t.program, "resources"),
        },
      );
      await once(holder, "spawn");
      await wait(500);
      const code = await setup(t, "0.1.9", "/S", "/HLSUPDATE");
      holder.kill();
      await once(holder, "exit");
      assert.notEqual(code, 0);
      assert.equal(await started(t), "0.1.8;");
      for (const [name, text] of [
        ["resources/app.asar", "code 0.1.8"],
        ["resources/deep/a.txt", "0.1.8"],
        ["locales/ru.pak", "ru 0.1.8"],
        ["version", "0.1.8"],
      ])
        assert.equal(t.read(name), text);
      clean(t);
      // The next attempt succeeds.
      fs.rmSync(join(t.program, "started.txt"));
      assert.equal(await setup(t, "0.1.9", "/S", "/HLSUPDATE"), 0);
      assert.equal(await started(t), "0.1.9;");
    },
  );
  await t.test("the installer waits for the browser to close", async (t) => {
    await place(t);
    await setup(t, "0.1.8", "/S");
    const browser = spawn(process.execPath, ["-e", "setTimeout(()=>{},4000)"], {
      cwd: join(t.program, "resources"),
    });
    await once(browser, "spawn");
    let closed = false;
    browser.once("exit", () => (closed = true));
    const pid = "/HLSPID=" + browser.pid;
    assert.equal(await setup(t, "0.1.9", "/S", pid, "/HLSUPDATE"), 0);
    assert.ok(closed);
    assert.equal(t.read("version"), "0.1.9");
  });
  await t.test("the file tells its version and build", async () => {
    const { office } = await import("../scripts/release-wizard.mjs");
    const { inspect } = office({});
    assert.deepEqual(inspect(installers()["0.1.9"]), {
      publisher: "",
      version: "0.1.9-alpha",
      build: "mark-0.1.9",
    });
  });
});
