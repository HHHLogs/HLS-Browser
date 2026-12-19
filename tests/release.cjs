// End-to-end check for signed Pages output. Stream the real chunks locally,
// stopping at the boundary where Windows would start the verified EXE.
const { Updates, readManifest } = require("../dist/updates");
const { version } = require("../package.json");
const { mkdtemp, readFile, rm, stat } = require("node:fs/promises");
const { createReadStream } = require("node:fs");
const { Readable } = require("node:stream");
const { join, basename } = require("node:path");
const { tmpdir } = require("node:os");
const assert = require("node:assert/strict");
const { test } = require("node:test");
test("signed Pages distribution matches package and streams through the HLS updater", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "hls-feed-"));
  t.after(() => rm(dir, { force: true, recursive: true }));
  const pages = join(__dirname, "../release/pages");
  const info = readManifest(await readFile(join(pages, "update.json")));
  assert.equal(info.version, version);
  const checksum = await readFile(join(pages, "SHA256.txt"), "utf8");
  assert.equal(checksum.split(" ")[0], info.sha256);
  const calls = [];
  t.mock.method(global, "fetch", async (url, options) => {
    assert.equal(url, "https://hhhlogs.github.io/HLS-Browser/" + basename(url));
    assert.equal(options.redirect, "error");
    calls.push(url);
    return new Response(
      Readable.toWeb(createReadStream(join(pages, basename(url)))),
    );
  });
  const current = new Updates(version, dir, () => {});
  await current.check();
  assert.equal(current.state.phase, "current");
  const older = new Updates("0.1.0-alpha", dir, () => {});
  await older.check();
  assert.equal(older.state.phase, "available");
  assert.equal(calls.length, 2);
  await older.download();
  assert.equal(older.state.phase, "ready");
  assert.equal(calls.length, 2 + Math.ceil(info.size / (32 * 1024 ** 2)));
  let verified = false;
  await older.install(async (file) => {
    verified = (await stat(file)).size === info.size;
    return false;
  });
  assert(verified);
});
