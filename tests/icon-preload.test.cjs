const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const code = readFileSync(require.resolve("../dist/icon-preload"), "utf8");

function page(links, framed = false) {
  const sent = [];
  let ready;
  const window = {};
  window.top = framed ? {} : window;
  vm.runInNewContext(code, {
    exports: {},
    require: (name) => (
      assert.equal(name, "electron"),
      { ipcRenderer: { send: (...args) => sent.push(args) } }
    ),
    window,
    document: {
      addEventListener: (name, run) => (
        assert.equal(name, "DOMContentLoaded"),
        (ready = run)
      ),
      querySelectorAll: (rule) => (
        assert.equal(rule, 'link[rel~="icon" i]'),
        links.map((href) => ({ href }))
      ),
    },
  });
  return { sent, ready };
}
test("a page names its icons as soon as it is read", () => {
  const { sent, ready } = page(["https://cdn.example/a", "", "b"]);
  assert.deepEqual(sent, []);
  ready();
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [
    ["icons", ["https://cdn.example/a", "b"]],
  ]);
});
test("a page without icons and a frame inside a page stay silent", () => {
  const { sent, ready } = page([]);
  ready();
  assert.deepEqual(sent, []);
  assert.equal(page(["a"], true).ready, undefined);
});
