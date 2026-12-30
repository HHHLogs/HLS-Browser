// Which version is released next and what the changelog says about it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const load = () => import("../scripts/release-version.mjs");

const log = (...parts) => ["# История изменений", ...parts, ""].join("\n\n");
const draft = "## В разработке\n\n### Папки\n\n- Вкладки по папкам.";
const old = "## 0.1.8 Alpha · 2026-12-23\n\n### Трей\n\n- Окно в трее.";

test("a version that nobody has yet is released as it is", async () => {
  const { plan } = await load();
  assert.deepEqual(plan("0.1.8-alpha", "0.1.6-alpha", log(old)), {
    version: "0.1.8-alpha",
    notes: ["Окно в трее."],
    ready: true,
  });
});
test("new notes never end up under an already described version", async () => {
  const { plan } = await load();
  assert.deepEqual(plan("0.1.8-alpha", "0.1.6-alpha", log(draft, old)), {
    version: "0.1.9-alpha",
    notes: ["Вкладки по папкам."],
    ready: false,
  });
});
test("a published version is followed by the next one", async () => {
  const { plan } = await load();
  const next = plan("0.1.8-alpha", "0.1.8-alpha", log(old));
  assert.deepEqual(next, { version: "0.1.9-alpha", notes: [], ready: false });
  // The project may be behind what is published.
  assert.equal(
    plan("0.1.8-alpha", "0.1.12-alpha", log(old)).version,
    "0.1.13-alpha",
  );
  assert.equal(plan("0.2.0", "0.1.12-alpha", log(draft, old)).version, "0.2.0");
  assert.equal(plan("1.0.0", "1.0.0", log(old)).version, "1.0.1");
});
test("the first release does not need a published one", async () => {
  const { plan } = await load();
  assert.equal(plan("0.1.0", "", log(draft)).version, "0.1.0");
});
test("draft notes move under the version and the date", async () => {
  const { roll } = await load();
  assert.equal(
    roll(log(draft, old), "0.1.9-alpha", "2026-12-24"),
    log(
      "## 0.1.9 Alpha · 2026-12-24\n\n### Папки\n\n- Вкладки по папкам.",
      old,
    ),
  );
  // Windows line ends stay.
  const windows = roll(
    log(draft, old).replaceAll("\n", "\r\n"),
    "0.1.9-alpha",
    "2026-12-24",
  );
  assert.match(windows, /^## 0\.1\.9 Alpha · 2026-12-24\r$/m);
  assert.doesNotMatch(windows, /[^\r]\n/);
});
test("without notes the owner's words go in, an empty draft is replaced", async () => {
  const { roll } = await load();
  const expected = log(
    "## 0.1.9 Alpha · 2026-12-24\n\n### Изменения\n\n- Стало быстрее.",
    old,
  );
  assert.equal(
    roll(log(old), "0.1.9-alpha", "2026-12-24", "Стало быстрее."),
    expected,
  );
  assert.equal(
    roll(
      log("## В разработке", old),
      "0.1.9-alpha",
      "2026-12-24",
      "Стало быстрее.",
    ),
    expected,
  );
  assert.equal(
    roll("# История изменений\n", "0.1.0", "2026-12-24", "Первая."),
    "# История изменений\n\n## 0.1.0 · 2026-12-24\n\n### Изменения\n\n- Первая.\n",
  );
});
test("the version changes in both package files and nowhere else", async (t) => {
  const { saveVersion } = await load();
  const root = fs.mkdtempSync(join(tmpdir(), "hls-version-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const pkg =
    '{\r\n  "name": "hls-browser",\r\n  "version": "0.1.8-alpha",\r\n  "x": { "version": "0.1.8-alpha" }\r\n}\r\n';
  const lock =
    '{\n  "name": "hls-browser",\n  "version": "0.1.8-alpha",\n  "packages": {\n    "": {\n      "name": "hls-browser",\n      "version": "0.1.8-alpha"\n    },\n    "node_modules/a": {\n      "version": "0.1.8-alpha"\n    }\n  }\n}\n';
  fs.writeFileSync(join(root, "package.json"), pkg);
  fs.writeFileSync(join(root, "package-lock.json"), lock);
  saveVersion(root, "0.1.9-alpha");
  assert.equal(
    fs.readFileSync(join(root, "package.json"), "utf8"),
    pkg.replace("0.1.8", "0.1.9"),
  );
  assert.equal(
    fs.readFileSync(join(root, "package-lock.json"), "utf8"),
    lock.replace("0.1.8", "0.1.9").replace("0.1.8", "0.1.9"),
  );
  fs.writeFileSync(join(root, "package.json"), "{}");
  assert.throws(() => saveVersion(root, "0.2.0"), /package\.json/);
});
