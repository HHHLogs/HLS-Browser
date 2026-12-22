const test = require("node:test");
const assert = require("node:assert/strict");
const { get } = require("node:https");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const localTLS = require("./local-tls.cjs");
test("loopback TLS rejects an untrusted CA and a hostname mismatch; explicit per-request test CA succeeds", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "hls-loopback-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { cert, server, url, requests } = await localTLS(root);
  t.after(() => server.close());
  const request = (options) =>
    new Promise((resolve, reject) => {
      get(
        url,
        { ...options, agent: false, signal: AbortSignal.timeout(5000) },
        (r) => {
          r.resume();
          resolve(r.statusCode);
        },
      ).on("error", reject);
    });
  await assert.rejects(request({}), { code: "DEPTH_ZERO_SELF_SIGNED_CERT" });
  await assert.rejects(request({ ca: cert, servername: "wrong.example" }), {
    code: "ERR_TLS_CERT_ALTNAME_INVALID",
  });
  assert.equal(requests(), 0);
  assert.equal(await request({ ca: cert }), 200);
  assert.equal(requests(), 1);
});
