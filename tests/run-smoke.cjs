const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
// Chromium stops a window that another window covers completely. The checks
// must not depend on what the person opens meanwhile.
const covered = "--disable-backgrounding-occluded-windows";
// The checks never ask the internet for fresh protection lists.
const quiet = "--disable-background-networking";
// These synthetic names are mapped to the loopback fixture or ~NOTFOUND by
// their test, so an inherited HTTP proxy must never receive their requests.
function environment(phase) {
  const names =
    phase === "plain"
      ? "plain.test,typed.test,strict.test,free.test"
      : phase === "dns"
        ? "office.test"
        : "";
  if (!names) return process.env;
  const env = { ...process.env };
  for (const key of ["no_proxy", "NO_PROXY"])
    env[key] = [env[key], names].filter(Boolean).join(",");
  return env;
}
function run(script, phases, timeout = 160000) {
  const root = mkdtempSync(path.join(tmpdir(), "hls-test-"));
  try {
    for (const phase of phases) {
      const child = spawnSync(
        require("electron"),
        [
          script,
          root,
          phase,
          ...(script === "tests/power-bench.cjs" ? [] : [covered]),
          quiet,
        ],
        {
          stdio: "inherit",
          env: environment(phase),
          // Only against a hang: every step inside has a limit of its own.
          // On a busy computer an ordinary launch takes up to 72 seconds.
          timeout,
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
if (process.argv.includes("--power")) {
  const seconds = Math.min(
    600,
    Math.max(3, Number(process.env.HLS_SAMPLE) || 35),
  );
  const spans = process.env.HLS_STEADY ? 4 : 2;
  const timeout = 300000 + Math.ceil(seconds * spans * 1000);
  if (process.argv.includes("--compare"))
    run("tests/power-bench.cjs", ["reference"], timeout);
  run("tests/power-bench.cjs", ["power"], timeout);
  process.exit(0);
}
if (process.argv.includes("--background")) {
  run("tests/background-ui.cjs", ["persistence"]);
  run("tests/idle-activity.cjs", ["activity"]);
  run("tests/download-ui.cjs", ["downloads"]);
  run("tests/download-modes.cjs", ["modes"]);
  process.exit(0);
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
