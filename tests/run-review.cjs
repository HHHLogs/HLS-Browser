const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { spawnSync } = require("node:child_process");
const output = process.env.HLS_UI_CAPTURES;
if (output) {
  fs.mkdirSync(output, { recursive: true });
  const fixtures = path.join(__dirname, "fixtures", "ui");
  if (fs.realpathSync(output) === fs.realpathSync(fixtures))
    throw Error("Capture directory must differ from visual fixtures");
}
for (const dpi of ["1", "1.25", "1.5", "1.75", "2"]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hls-ui-"));
  try {
    const result = spawnSync(
      require("electron"),
      // A window covered by another one must not stop, see run-smoke.cjs.
      [
        path.join(__dirname, "ui-review.cjs"),
        root,
        dpi,
        "--disable-backgrounding-occluded-windows",
        "--disable-background-networking",
      ],
      { timeout: 125000, stdio: "inherit" },
    );
    if (result.status !== 0) throw result.error || Error("DPI " + dpi);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
  }
}
