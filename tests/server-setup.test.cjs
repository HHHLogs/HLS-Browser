// The menu of the download site on the server: the batch file and its helper.
const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { spawnSync } = require("node:child_process");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const checkBatch = require("./batch.cjs");
const server = join(__dirname, "../deploy/server");

test("the helper installs, updates, removes and rolls back", (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const dir = mkdtempSync(join(tmpdir(), "hls-setup-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Windows PowerShell reads Russian text only with a mark, as in the package.
  const marked = (from, name) => {
    writeFileSync(join(dir, name), "\uFEFF" + readFileSync(from, "utf8"));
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
      marked(join(__dirname, "server-setup.tests.ps1"), "tests.ps1"),
      "-Script",
      marked(join(server, "scripts/server-setup.ps1"), "server-setup.ps1"),
    ],
    { encoding: "utf8", timeout: 100000 },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(result.stdout.match(/^ok - /gm).length > 20);
});
test("server.bat is readable by cmd.exe", () =>
  checkBatch(
    join(server, "server.bat"),
    join(server, "scripts/server-setup.ps1"),
  ));
