const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { mkdtemp, readdir, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { ListFolder, compileApart, download } = require("../dist/list-files");
const { Rules } = require("../dist/filters");

test("lists survive on the disk without leftovers", async () => {
  const root = await mkdtemp(join(tmpdir(), "hls-lists-"));
  try {
    const store = new ListFolder(join(root, "lists"));
    assert.equal(await store.read("ads"), undefined);
    await store.write("ads", Buffer.from("one"));
    await store.write("ads", Buffer.from("two"));
    assert.equal(Buffer.from(await store.read("ads")).toString(), "two");
    assert.deepEqual(await readdir(join(root, "lists")), ["ads"]);
    await assert.rejects(store.read("bad\0name"));
    await assert.rejects(store.write("missing/ads", Buffer.from("x")));
  } finally {
    await rm(root, { recursive: true });
  }
});

test("a list is asked for without cookies, redirects or endless answers", async () => {
  const seen = [];
  const server = http.createServer((q, r) => {
    seen.push(q.headers);
    if (q.url === "/moved")
      return r.writeHead(302, { location: "/list" }).end();
    if (q.url === "/missing") return r.writeHead(404).end("no");
    if (q.url === "/slow") return r.write("a");
    r.end("[Adblock]\n||реклама.example^");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = "http://127.0.0.1:" + server.address().port;
  const { signal } = new AbortController();
  try {
    assert.equal(
      await download(base + "/list", signal),
      "[Adblock]\n||реклама.example^",
    );
    assert.equal(seen[0].cookie, undefined);
    assert.equal(seen[0].referer, undefined);
    assert.doesNotMatch(JSON.stringify(seen[0]), /hls/i);
    await assert.rejects(download(base + "/moved", signal));
    await assert.rejects(download(base + "/missing", signal), /404/);
    await assert.rejects(download(base + "/list", signal, 10), /too large/);
    await assert.rejects(download(base + "/slow", AbortSignal.timeout(200)));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("rules are compiled in a separate thread", async () => {
  const bytes = await compileApart(["||ads.example^", "##.ad"]);
  const rules = new Rules(bytes);
  const request = {
    url: "https://ads.example/a.js",
    resourceType: "script",
    top: "https://x.example/",
  };
  assert.equal(rules.blocks(request), true);
  await assert.rejects(compileApart(null));
});
