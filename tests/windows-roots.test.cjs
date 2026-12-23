const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, rm } = require("node:fs/promises");
const { setTimeout: wait } = require("node:timers/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { parseRoots, powershell, readRoots } = require("../dist/windows-roots");
const { RootWatch } = require("../dist/root-watch");

// What RootWatch remembers and announces is checked in security-center.test.cjs.
const windows = { skip: process.platform !== "win32" };
let dir, file;
test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "hls-roots-"));
  file = join(dir, "roots.json");
});
test.afterEach(() => rm(dir, { recursive: true, force: true }));

async function until(condition) {
  for (const limit = Date.now() + 20000; Date.now() < limit; await wait(5))
    if (condition()) return;
  throw Error("Timed out");
}

// PowerShell passes line after line slowly: on a busy computer 549 roots took
// it longer than the browser waits. The whole answer has to leave at once.
test("the Windows store is answered in one piece", windows, async () => {
  let script = "";
  const none = await readRoots(async (text) => {
    script = text;
    return "";
  });
  assert.deepEqual(none, []);
  const text = await powershell(`
$out=[Console]::Out; $kept=[IO.StringWriter]::new(); [Console]::SetOut($kept)
$lines=@(& { ${script} })
[Console]::SetOut($out)
$out.Write([string]$lines.Count+[char]10+$kept.ToString())`);
  const [lines, ...answer] = text.split("\n");
  assert.equal(lines, "0", "lines sent one by one");
  const list = parseRoots(answer.join("\n"));
  assert(list.length, "every Windows has roots of its own");
  assert(list.every((c) => c.name && c.sha256));
});

test(
  "a store that cannot be read is an error, not an empty list",
  windows,
  async () => {
    await assert.rejects(
      readRoots(() => Promise.reject(Error("busy"))),
      /busy/,
    );
    await assert.rejects(powershell("exit 3"));
  },
);

test("a failed check is repeated soon, a successful one is not", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  let reads = 0;
  const read = async () => {
    if (++reads < 3) throw Error("busy");
    return [{ sha256: "A", name: "A", store: "Root" }];
  };
  const watch = new RootWatch(file, { read }, () => {});
  const hour = 3600_000;
  watch.start(1, hour, 1);
  await until(() => watch.list.length);
  await wait(60);
  assert.equal(reads, 3);
  assert.equal(warn.mock.callCount(), 2);
  watch.stop();
});

test("nothing is repeated after the watch has stopped", async (t) => {
  t.mock.method(console, "warn", () => {});
  let reads = 0,
    fail;
  const read = () => {
    reads++;
    return new Promise((_, reject) => (fail = reject));
  };
  const watch = new RootWatch(file, { read }, () => {});
  watch.start(1, 1, 1);
  await until(() => reads);
  watch.stop();
  fail(Error("closed"));
  await wait(60);
  assert.equal(reads, 1);
});
