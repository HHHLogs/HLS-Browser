// The archive for the computer that holds the signing certificate.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");
const checkBatch = require("./batch.cjs");
const root = join(__dirname, "..");
const load = () => import("../scripts/sign-package.mjs");

function project(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-sign-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ["deploy/sign", "scripts/installer.nsi"])
    fs.cpSync(join(root, name), join(dir, name), { recursive: true });
  const program = join(dir, "release/HLS Browser-win32-x64");
  fs.mkdirSync(join(program, "resources/dist"), { recursive: true });
  fs.writeFileSync(join(program, "HLS Browser.exe"), "program");
  fs.writeFileSync(join(program, "resources/dist/a.js"), "1");
  fs.writeFileSync(join(program, "resources/app.asar"), "code");
  fs.mkdirSync(join(dir, "ui/generated"), { recursive: true });
  fs.writeFileSync(join(dir, "ui/generated/app.ico"), "icon");
  fs.writeFileSync(join(dir, "package.json"), '{"version":"0.1.7-alpha"}');
  const nsis = join(dir, "tools/nsis");
  fs.mkdirSync(join(nsis, "Bin"), { recursive: true });
  fs.writeFileSync(join(nsis, "makensis.exe"), "nsis");
  const packed = {};
  const tools = {
    nsisFolders: [join(dir, "nowhere"), nsis],
    zip(from, to) {
      for (const f of fs.readdirSync(from, {
        recursive: true,
        withFileTypes: true,
      }))
        if (f.isFile()) {
          const file = join(f.parentPath, f.name);
          packed[file.slice(from.length + 1).replaceAll("\\", "/")] =
            fs.readFileSync(file);
        }
      fs.writeFileSync(to, "zip");
    },
  };
  return { dir, tools, packed, program };
}

test("the archive has everything to sign and to build the installer", async (t) => {
  const { pack } = await load();
  const { dir, tools, packed } = project(t);
  const result = await pack(dir, tools);
  assert.equal(result.version, "0.1.7 Alpha");
  assert.equal(result.file, join(dir, "release", "HLS-Sign.zip"));
  assert.ok(fs.existsSync(result.file));
  assert.deepEqual(Object.keys(packed).sort(), [
    "kit.json",
    "nsis/makensis.exe",
    "release/HLS Browser-win32-x64/HLS Browser.exe",
    "release/HLS Browser-win32-x64/resources/app.asar",
    "release/HLS Browser-win32-x64/resources/dist/a.js",
    "release/uninstall-files.nsh",
    "scripts/installer.nsi",
    "scripts/sign.ps1",
    "sign.bat",
    "ui/generated/app.ico",
    "Как подписать.txt",
  ]);
  const { buildId } = await load();
  assert.match(buildId(dir), /^[0-9a-f]{12}$/);
  assert.deepEqual(JSON.parse(packed["kit.json"]), {
    version: "0.1.7-alpha",
    build: buildId(dir),
    returnTo: join(dir, "release"),
  });
  assert.ok(
    packed["Как подписать.txt"].toString().includes(join(dir, "release")),
  );
  assert.doesNotMatch(packed["Как подписать.txt"].toString(), /{{/);
  // A second copy of the program would take half a gigabyte for nothing.
  assert.ok(!fs.existsSync(join(dir, "release/sign")));
});
test("every build has its own mark, signing does not change it", async (t) => {
  const { buildId } = await load();
  const { dir, program } = project(t);
  const before = buildId(dir);
  fs.appendFileSync(join(program, "HLS Browser.exe"), " signed");
  assert.equal(buildId(dir), before);
  fs.appendFileSync(join(program, "resources/app.asar"), " changed");
  assert.notEqual(buildId(dir), before);
  fs.rmSync(program, { recursive: true });
  assert.equal(buildId(dir), null);
});
test("Windows can read the files of the archive", async (t) => {
  const { pack } = await load();
  const { dir, tools, packed } = project(t);
  await pack(dir, tools);
  for (const [file, marked] of [
    ["sign.bat", false],
    ["Как подписать.txt", true],
    ["scripts/sign.ps1", true],
    ["scripts/installer.nsi", true],
  ]) {
    const text = packed[file].toString("utf8");
    assert.equal(text.startsWith("\uFEFF"), marked, file);
    assert.doesNotMatch(text.slice(1), /\uFEFF|[^\r]\n/, file);
  }
});
test("nothing is packed without the program or without NSIS", async (t) => {
  const { pack } = await load();
  const { dir, tools, program } = project(t);
  await assert.rejects(pack(dir, { ...tools, nsisFolders: [] }), /NSIS/);
  fs.rmSync(program, { recursive: true });
  await assert.rejects(pack(dir, tools), /пункт 4/);
  assert.ok(!fs.existsSync(join(dir, "release/HLS-Sign.zip")));
});
test("a failed archive leaves no working copy", async (t) => {
  const { build } = await load();
  const { dir, tools } = project(t);
  tools.zip = () => {
    throw Error("диск заполнен");
  };
  await assert.rejects(build(dir, tools), /диск заполнен/);
  assert.ok(!fs.existsSync(join(dir, "release/sign")));
  const [log] = fs.readdirSync(join(dir, "release/logs"));
  assert.match(log, /^sign-package-\d{4}-\d\d-\d\d\.log$/);
  assert.match(
    fs.readFileSync(join(dir, "release/logs", log), "utf8"),
    / ERROR .*диск заполнен/,
  );
});
test("the menu says where the archive is and what to do", async (t) => {
  const { build } = await load();
  const { dir, tools } = project(t);
  const answer = await build(dir, tools);
  assert.match(answer, /0\.1\.7 Alpha/);
  assert.match(answer, /HLS-Sign\.zip/);
  assert.match(answer, /sign\.bat/);
});
test("the real tools look for NSIS in the usual places", async () => {
  const { tools } = await load();
  assert.ok(tools.nsisFolders.length > 1);
  assert.equal(typeof tools.zip, "function");
});
test("the uninstaller removes files first, then folders from the inside", async (t) => {
  const { uninstallList } = await import("../scripts/uninstall-list.mjs");
  const { program } = project(t);
  assert.deepEqual((await uninstallList(program)).split("\n"), [
    'Delete "$INSTDIR\\resources\\dist\\a.js"',
    'Delete "$INSTDIR\\resources\\app.asar"',
    'Delete "$INSTDIR\\HLS Browser.exe"',
    'RMDir "$INSTDIR\\resources\\dist"',
    'RMDir "$INSTDIR\\resources"',
  ]);
});
test("the installer script is readable by NSIS on Windows", () => {
  const text = fs.readFileSync(join(root, "scripts/installer.nsi"), "utf8");
  // Without the mark NSIS on Windows reads Russian text in the old encoding.
  assert.ok(text.startsWith("\uFEFF"));
  // File /r on Windows does not find anything by a path with forward slashes.
  assert.match(text, /File \/r "\.\.\\release\\HLS Browser-win32-x64\\\*"/);
});
test("the helper signs, builds and explains", (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-sign-ps-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const marked = (from, name) => {
    const text = fs.readFileSync(from, "utf8").replace(/^\uFEFF/, "");
    fs.writeFileSync(join(dir, name), "\uFEFF" + text);
    return join(dir, name);
  };
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      marked(join(__dirname, "sign.tests.ps1"), "tests.ps1"),
      "-Script",
      marked(join(root, "deploy/sign/scripts/sign.ps1"), "sign.ps1"),
    ],
    { encoding: "utf8", timeout: 100000 },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.match(/^ok - /gm).length >= 12, result.stdout);
});
test("sign.bat is readable by cmd.exe", () =>
  checkBatch(
    join(root, "deploy/sign/sign.bat"),
    join(root, "deploy/sign/scripts/sign.ps1"),
  ));
