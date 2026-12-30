// The public site with the update: what is generated, sent and checked.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { execFileSync } = require("node:child_process");
const { createHash, generateKeyPairSync } = require("node:crypto");
const pages = () => import("../scripts/release-pages.mjs");
const site = () => import("../scripts/site.mjs");

const sha = (data) => createHash("sha256").update(data).digest("hex");
const pair = generateKeyPairSync("ed25519");
const key = pair.privateKey.export({ type: "pkcs8", format: "pem" });
function folder(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-pages-"));
  t.after(() =>
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }),
  );
  return dir;
}
function project(t, installer = "installer") {
  const root = folder(t);
  for (const dir of ["src", "release", "ui/generated"])
    fs.mkdirSync(join(root, dir), { recursive: true });
  fs.cpSync(join(__dirname, "../site"), join(root, "site"), {
    recursive: true,
  });
  const open = pair.publicKey.export({ type: "spki", format: "pem" });
  fs.writeFileSync(join(root, "src/update-key.ts"), "`" + open + "`;\n");
  fs.writeFileSync(join(root, "ui/generated/app.png"), "icon");
  fs.writeFileSync(join(root, "ui/landscape.png"), "picture");
  fs.writeFileSync(join(root, "package.json"), '{"version":"0.1.9-alpha"}');
  fs.writeFileSync(
    join(root, "CHANGELOG.md"),
    "# История\n\n## 0.1.9 Alpha · 2026-12-24\n\n### Новое\n\n- Быстрее & лучше.\n",
  );
  fs.writeFileSync(join(root, "release/HLS-Browser-Setup-x64.exe"), installer);
  return root;
}
const read = (...parts) => fs.readFileSync(join(...parts), "utf8");

test("the site carries a signed description and the installer in parts", async (t) => {
  const { makePages } = await site();
  const { readManifest } = await import("../scripts/server-package.mjs");
  const { trusted } = await import("../scripts/release-key.mjs");
  const root = project(t);
  const dir = join(root, "release/pages");
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir, "build-000000000000.part00"), "older");
  const release = await makePages({
    root,
    key,
    revision: "main",
    publisher: "Рога & Копыта",
  });
  const hash = sha("installer");
  assert.deepEqual(release, {
    target: "win32-x64",
    version: "0.1.9-alpha",
    size: 9,
    sha256: hash,
  });
  const part = "build-" + hash.slice(0, 12) + ".part00";
  assert.deepEqual(
    fs.readdirSync(dir).sort(),
    [
      ".nojekyll",
      "SHA256.txt",
      "app.png",
      part,
      "changelog.html",
      "download.js",
      "index.html",
      "landscape.png",
      "style.css",
      "update.json",
    ].sort(),
  );
  assert.equal(read(dir, part), "installer");
  assert.deepEqual(
    readManifest(fs.readFileSync(join(dir, "update.json")), trusted(root)),
    release,
  );
  assert.match(read(dir, "index.html"), /подписан.*Рога &amp; Копыта/s);
  assert.match(read(dir, "changelog.html"), /Быстрее &amp; лучше/);
  assert.ok(!fs.existsSync(join(root, "release/site")));
});
test("without a key there is only a preview, honestly unsigned", async (t) => {
  const { makePages } = await site();
  const root = project(t);
  await makePages({ root, revision: "main", single: true });
  assert.ok(!fs.existsSync(join(root, "release/pages/update.json")));
  assert.match(read(root, "release/site/index.html"), /без цифровой подписи/);
  assert.equal(
    read(root, "release/site/HLS-Browser-Setup-x64.exe"),
    "installer",
  );
});
test("a key that the browser does not trust stops the release", async (t) => {
  const { makePages } = await site();
  const root = project(t);
  const stranger = generateKeyPairSync("ed25519").privateKey;
  await assert.rejects(
    makePages({
      root,
      revision: "main",
      key: stranger.export({ type: "pkcs8", format: "pem" }),
    }),
    /Подпись/,
  );
  assert.ok(!fs.existsSync(join(root, "release/pages/update.json")));
});
test("an empty installer or a wrong changelog stops the release", async (t) => {
  const { makePages } = await site();
  await assert.rejects(
    makePages({ root: project(t, ""), key, revision: "main" }),
    /Empty installer/,
  );
  const root = project(t);
  fs.writeFileSync(join(root, "package.json"), '{"version":"0.2.0"}');
  await assert.rejects(
    makePages({ root, key, revision: "main" }),
    /Changelog version/,
  );
});

// A real Git with a local "GitHub": nothing leaves this computer. It is made
// once and copied, because starting Git is slow on Windows.
const git = (work) => {
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: join(work, "none"),
    GIT_CONFIG_NOSYSTEM: "1",
  };
  return (args, options = {}) =>
    execFileSync("git", args, { cwd: work, env, stdio: "pipe", ...options });
};
let sample;
test.after(() => sample && fs.rmSync(sample, { recursive: true, force: true }));
function remote(t) {
  if (!sample) {
    sample = fs.mkdtempSync(join(tmpdir(), "hls-git-"));
    fs.mkdirSync(join(sample, "work"));
    const run = git(join(sample, "work"));
    run(["init", "-q", "--bare", "../github"]);
    run(["init", "-q", "-b", "main"]);
    fs.appendFileSync(
      join(sample, "work/.git/config"),
      "[user]\n\tname = Owner\n\temail = owner@example.test\n" +
        "[core]\n\tautocrlf = true\n" +
        '[remote "origin"]\n\turl = ../github\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n',
    );
    fs.writeFileSync(join(sample, "work/code.txt"), "code");
    run(["add", "."]);
    run(["commit", "-q", "-m", "code"]);
    run(["push", "-q", "origin", "main"]);
  }
  const dir = folder(t);
  fs.cpSync(sample, dir, { recursive: true });
  const work = join(dir, "work");
  fs.writeFileSync(join(work, "code.txt"), "unfinished");
  return { dir, work, git: git(work) };
}
function output(dir, version, text) {
  const release = { version, size: text.length, sha256: sha(text) };
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    join(dir, "update.json"),
    JSON.stringify({ payload: JSON.stringify(release), signature: "x" }),
  );
  fs.writeFileSync(join(dir, "index.html"), "a\nb\r\n" + version);
  fs.writeFileSync(
    join(dir, "build-" + release.sha256.slice(0, 12) + ".part00"),
    text,
  );
  return release;
}
test("releases replace each other, the previous installer stays for a while", async (t) => {
  const { publish, published } = await pages();
  const { dir, git } = remote(t);
  const out = join(dir, "pages");
  assert.equal(published(git), null);
  const names = () =>
    git(["ls-tree", "--name-only", "origin/gh-pages"])
      .toString()
      .trim()
      .split("\n");
  const part = (text) => "build-" + sha(text).slice(0, 12) + ".part00";
  for (const [version, text] of [
    ["0.1.7-alpha", "one"],
    ["0.1.8-alpha", "two"],
    ["0.1.9-alpha", "three"],
  ]) {
    const release = output(out, version, text);
    assert.equal(publish({ folder: out, release, git }), true);
    assert.deepEqual(published(git), release);
  }
  assert.deepEqual(
    names().sort(),
    ["index.html", part("two"), part("three"), "update.json"].sort(),
  );
  // The bytes are sent as they are, without Windows line end conversion.
  assert.equal(
    git(["cat-file", "blob", "origin/gh-pages:index.html"]).toString(),
    "a\nb\r\n0.1.9-alpha",
  );
  const log = git(["log", "--format=%s", "origin/gh-pages"]).toString();
  assert.deepEqual(log.trim().split("\n"), [
    "Publish HLS Browser 0.1.9 Alpha",
    "Publish HLS Browser 0.1.8 Alpha",
    "Publish HLS Browser 0.1.7 Alpha",
  ]);
  // The owner's branch and unfinished work are not touched.
  assert.equal(git(["branch", "--show-current"]).toString().trim(), "main");
  assert.equal(git(["status", "--porcelain"]).toString(), " M code.txt\n");
});
test("the same release is not sent twice", async (t) => {
  const { publish } = await pages();
  const { dir, git } = remote(t);
  const out = join(dir, "pages");
  const release = output(out, "0.1.9-alpha", "one");
  assert.equal(publish({ folder: out, release, git }), true);
  assert.equal(publish({ folder: out, release, git }), false);
});
test("a refused push is explained and nothing looks published", async (t) => {
  const { publish, published } = await pages();
  const { dir, git } = remote(t);
  const out = join(dir, "pages");
  const release = output(out, "0.1.9-alpha", "one");
  const refusing = (args, options) => {
    if (args[0] === "push") throw Error("denied");
    return git(args, options);
  };
  assert.throws(
    () => publish({ folder: out, release, git: refusing }),
    /GitHub не принял.*denied/s,
  );
  assert.equal(published(git), null);
});
test("without the internet the last known release is used", async (t) => {
  const { publish, published } = await pages();
  const { dir, git } = remote(t);
  const out = join(dir, "pages");
  const release = output(out, "0.1.9-alpha", "one");
  publish({ folder: out, release, git });
  const offline = (args, options) => {
    if (args[0] === "fetch") throw Error("no network");
    return git(args, options);
  };
  assert.deepEqual(published(offline), release);
});
test("the source link leads to code that GitHub has", async (t) => {
  const { revision } = await pages();
  const { git, work } = remote(t);
  const head = git(["rev-parse", "HEAD"]).toString().trim();
  git(["fetch", "-q", "origin"]);
  assert.equal(revision(git), head);
  fs.writeFileSync(join(work, "code.txt"), "local only");
  git(["commit", "-q", "-am", "local"]);
  assert.equal(revision(git), "main");
});

test("the release counts as out only when users can download all of it", async () => {
  const { waitLive, address } = await pages();
  const size = 32 * 1024 ** 2 + 5;
  const release = { version: "0.1.9-alpha", size, sha256: "ab".repeat(32) };
  const feed = (sha256) =>
    JSON.stringify({ payload: JSON.stringify({ sha256 }), signature: "x" });
  const state = { feed: "", parts: 0, failing: false };
  const asked = [];
  const fetch = async (url, options = {}) => {
    asked.push(url);
    if (state.failing) throw Error("offline");
    if (url.endsWith("update.json")) return new Response(state.feed);
    assert.equal(options.method, "HEAD");
    const index = Number(url.slice(-2));
    if (index >= state.parts) return new Response(null, { status: 404 });
    // GitHub compresses on the way unless asked not to: another length.
    const plain = options.headers?.["accept-encoding"] === "identity";
    const length = (index ? 5 : 32 * 1024 ** 2) - (plain ? 0 : 1);
    return new Response(null, {
      headers: { "content-length": String(length) },
    });
  };
  const steps = [
    () => (state.failing = true),
    () => Object.assign(state, { failing: false, feed: feed("cd".repeat(32)) }),
    () => Object.assign(state, { feed: feed(release.sha256), parts: 1 }),
    () => (state.parts = 2),
  ];
  const sleep = async () => steps.shift()?.();
  assert.equal(await waitLive(release, { fetch, sleep, tries: 9 }), true);
  assert.equal(steps.length, 0);
  assert.ok(asked.every((url) => url.startsWith(address)));
  state.parts = 0;
  assert.equal(await waitLive(release, { fetch, sleep, tries: 2 }), false);
});
test("the browser asks the same address that is checked here", async () => {
  const { address } = await pages();
  const text = fs.readFileSync(join(__dirname, "../src/updates.ts"), "utf8");
  assert.ok(text.includes('const base = "' + address + '"'));
});
