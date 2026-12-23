const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { dirname, join, resolve } = require("node:path");

const dist = resolve(__dirname, "../dist");
const folder = (t, files) => {
  const root = fs.mkdtempSync(join(tmpdir(), "hls-bundle-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(dirname(join(root, name)), { recursive: true });
    fs.writeFileSync(join(root, name), text);
  }
  return root;
};
const load = (text) => {
  const module = { exports: {} };
  const refuse = (name) => assert.fail("asked for " + name);
  new Function("module", "exports", "require", text)(
    module,
    module.exports,
    refuse,
  );
  return module.exports;
};

test("a library and everything it needs become one file", async (t) => {
  const { bundle } = await import("../scripts/bundle.mjs");
  const root = folder(t, {
    "main.js": `"use strict";
      const { twice } = require("tool"), again = require('tool');
      exports.answer = twice(21);
      exports.same = again.twice === twice;
      exports.own = this === exports;
      exports.runs = globalThis.hlsBundleRuns;`,
    "node_modules/tool/package.json": '{"name":"tool","main":"./lib/index.js"}',
    "node_modules/tool/lib/index.js": `
      globalThis.hlsBundleRuns = (globalThis.hlsBundleRuns ?? 0) + 1;
      module.exports = { twice: require("./sum").twice };`,
    "node_modules/tool/lib/sum.js": "exports.twice = (n) => n + n; // the end",
  });
  t.after(() => delete globalThis.hlsBundleRuns);
  const { text, files } = await bundle(join(root, "main.js"));
  assert.deepEqual(load(text), { answer: 42, same: true, own: true, runs: 1 });
  assert.deepEqual(
    files.map((f) => f.slice(fs.realpathSync(root).length + 1)),
    [
      "main.js",
      join("node_modules", "tool", "lib", "index.js"),
      join("node_modules", "tool", "lib", "sum.js"),
    ],
  );
});
test("files that need each other work as in Node", async (t) => {
  const { bundle } = await import("../scripts/bundle.mjs");
  const root = folder(t, {
    "a.js": `exports.early = 1; exports.seen = require("./b").seen; exports.late = 2;`,
    "b.js": `exports.seen = Object.keys(require("./a")).join();`,
  });
  assert.deepEqual(load((await bundle(join(root, "a.js"))).text), {
    early: 1,
    seen: "early",
    late: 2,
  });
});
test("what cannot be put into the file stops the build", async (t) => {
  const { bundle } = await import("../scripts/bundle.mjs");
  const root = folder(t, {
    "missing.js": `require("./nowhere")`,
    "system.js": `require("node:fs")`,
    "hidden.js": `const name = "./x"; require(name)`,
    "later.js": `import("./x.js")`,
    "data.js": `require("./data.json")`,
    "data.json": "{}",
  });
  for (const name of ["missing", "system", "hidden", "later", "data"])
    await assert.rejects(bundle(join(root, name + ".js")), Error, name);
});
test("the program needs nothing from outside of its folder", () => {
  // This one answers its own calls. Alone, without any library around it.
  const joined = join("vendor", "adblocker.js");
  const engine = load(fs.readFileSync(join(dist, joined), "utf8"));
  assert.equal(typeof engine.FiltersEngine.parse, "function");
  const files = fs
    .readdirSync(dist, { recursive: true })
    .filter((f) => /\.c?js$/.test(f) && f !== joined)
    .map((f) => join(dist, f));
  const outside = [];
  for (const file of files)
    for (const [, , name] of fs
      .readFileSync(file, "utf8")
      .matchAll(/\brequire\((["'`])([^"'`]+)\1\)/g)) {
      if (/^(node:|electron$)/.test(name)) continue;
      const near = resolve(dirname(file), name);
      if (!name.startsWith(".") || ![near, near + ".js"].some(fs.existsSync))
        outside.push(file.slice(dist.length + 1) + " needs " + name);
    }
  assert.ok(files.length > 40);
  assert.deepEqual(outside, []);
});
