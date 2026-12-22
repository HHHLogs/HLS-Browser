const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");

test("pictures are redrawn only when a source changes or a result is lost", async (t) => {
  const { fresh } = await import("../scripts/fresh.mjs");
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-fresh-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const [stamp, source, result] = ["stamp", "in", "out"].map((n) =>
    join(dir, n),
  );
  let runs = 0;
  const work = async () => {
    runs++;
    fs.writeFileSync(result, "drawn");
  };
  const build = (job = work) => fresh(stamp, [source], [result], job);

  fs.writeFileSync(source, "one");
  assert.equal(await build(), true);
  assert.equal(await build(), false);
  assert.equal(runs, 1);

  fs.writeFileSync(source, "two");
  assert.equal(await build(), true);

  fs.rmSync(result);
  assert.equal(await build(), true);
  assert.equal(runs, 3);

  // A failed run must not be remembered as a finished one.
  fs.writeFileSync(source, "three");
  await assert.rejects(
    build(async () => {
      throw Error("disk");
    }),
    /disk/,
  );
  assert.equal(await build(), true);
  assert.equal(runs, 4);
});
