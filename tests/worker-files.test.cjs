// Threads start from real files, so the package keeps them out of its archive
// together with everything they load. The list is made from the code itself.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { once } = require("node:events");
const { Worker } = require("node:worker_threads");
const dist = join(__dirname, "../dist");
const list = async (...args) =>
  (await import("../scripts/worker-files.mjs")).workerFiles(...args);

function folder(t, files) {
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-threads-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files))
    fs.writeFileSync(join(dir, name), text);
  return dir;
}

test("a thread brings everything it loads, directly or not", async (t) => {
  const dir = folder(t, {
    "thread.js":
      'const fs = require("node:fs"); const a = require("./near"); require("./vendor/big.js");',
    "near.js": 'require("./far"); require("./thread"); require("electron");',
    "far.js": "exports.x = 1;",
    "other.js": 'require("./near");',
  });
  assert.deepEqual(await list(dir, ["thread"]), ["thread", "near", "far"]);
});
test("a file that is not built is named", async (t) => {
  const dir = folder(t, { "thread.js": 'require("./lost");' });
  await assert.rejects(list(dir, ["thread"]), /lost\.js/);
});
test("the threads of the browser start from their files alone", async (t) => {
  const { threads } = await import("../scripts/worker-files.mjs");
  const names = await list(dist, threads);
  assert.ok(names.includes("folders"));
  const dir = folder(t, {});
  for (const name of names)
    fs.copyFileSync(join(dist, name + ".js"), join(dir, name + ".js"));
  fs.cpSync(join(dist, "vendor"), join(dir, "vendor"), { recursive: true });
  for (const name of threads) {
    const worker = new Worker(
      `require(${JSON.stringify(join(dir, name + ".js"))}); require("node:worker_threads").parentPort.postMessage("loaded");`,
      { eval: true, workerData: [] },
    );
    // A missing module comes as an error and fails the check.
    await once(worker, "message");
    await worker.terminate();
  }
});
test("every thread in the code is known to the package", async () => {
  const { threads } = await import("../scripts/worker-files.mjs");
  const src = join(__dirname, "../src");
  const used = fs
    .readdirSync(src, { recursive: true })
    .filter((name) => name.endsWith(".ts"))
    .flatMap((name) => [
      ...fs
        .readFileSync(join(src, name), "utf8")
        .matchAll(/workerFolder\(\), "([\w-]+)\.js"/g),
    ])
    .map((found) => found[1]);
  assert.deepEqual(used.sort(), [...threads].sort());
});
