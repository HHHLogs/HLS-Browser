const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
// Chromium stops a window that another window covers completely. The checks
// must not depend on what the person opens meanwhile.
const covered = "--disable-backgrounding-occluded-windows";
// The checks never ask the internet for fresh protection lists.
const quiet = "--disable-background-networking";
function run(script, phases) {
  const root = mkdtempSync(path.join(tmpdir(), "hls-test-"));
  try {
    for (const phase of phases) {
      const child = spawnSync(
        require("electron"),
        [script, root, phase, covered, quiet],
        {
          stdio: "inherit",
          // Only against a hang: every step inside has a limit of its own.
          // On a busy computer an ordinary launch takes up to 72 seconds.
          timeout: 160000,
        },
      );
      if (child.error) throw child.error;
      if (child.status !== 0) throw Error("Smoke failed: " + phase);
    }
  } finally {
    rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 200,
    });
  }
}
if (process.argv.includes("--tray")) {
  run("tests/tray.cjs", ["tray"]);
  process.exit(0);
}
if (process.argv.includes("--tls")) {
  run("tests/tls-ui.cjs", ["tls"]);
  process.exit(0);
}
run("tests/night.cjs", ["night", "nightRestart"]);
run("tests/welcome.cjs", ["partial", "resume", "done"]);
run("tests/smoke.cjs", ["browse", "restart"]);
run("tests/studio.cjs", ["studio", "restore"]);
run("tests/pixel.cjs", ["pixel", "pixelReduced"]);
run("tests/extensions.cjs", ["install", "disabled", "restore", "removed"]);
run("tests/everyday.cjs", ["daily", "dailyRestart"]);
run("tests/update-ui.cjs", ["update", "updateRestart"]);
run("tests/personal.cjs", ["look", "lookRestore"]);
run("tests/connect-ui.cjs", ["connect", "connectRestart"]);
run("tests/security-ui.cjs", ["guard", "guardRestart"]);
run("tests/plain-ui.cjs", ["plain"]);
run("tests/disguise-ui.cjs", ["disguise"]);
run("tests/login-ui.cjs", ["login"]);
run("tests/move-ui.cjs", ["move"]);
run("tests/comfort-ui.cjs", ["comfort"]);
run("tests/folders-ui.cjs", ["folders", "foldersRestart"]);
run("tests/dns-ui.cjs", ["dns"]);
