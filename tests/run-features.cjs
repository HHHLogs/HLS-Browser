const { spawnSync } = require("node:child_process");
const { mkdtempSync, rmSync } = require("node:fs");
const path = require("node:path");
const root = mkdtempSync(
  path.join(require("node:os").tmpdir(), "hls-features-"),
);
try {
  const child = spawnSync(
    require("electron"),
    [path.join(__dirname, "features.cjs"), root],
    { timeout: 150000, stdio: "inherit" },
  );
  if (child.status !== 0)
    throw child.error || Error("Electron feature checks failed");
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}
