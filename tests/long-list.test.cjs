const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function stage() {
  const watchers = [];
  class Node {
    children = [];
    append(...nodes) {
      for (const n of nodes) {
        n.parent?.children.splice(n.parent.children.indexOf(n), 1);
        n.parent = this;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = undefined;
    }
  }
  class IntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      watchers.push(this);
    }
    observe(node) {
      this.node = node;
    }
    unobserve() {
      this.node = undefined;
    }
    disconnect() {
      this.node = undefined;
      this.closed = true;
    }
  }
  const context = vm.createContext({
    IntersectionObserver,
    document: { createElement: () => new Node() },
  });
  vm.runInContext(
    readFileSync(join(__dirname, "../ui/long-list.js"), "utf8"),
    context,
  );
  const card = new Node();
  const build = (value) => Object.assign(new Node(), { value });
  const rows = () =>
    card.children.map((n) => n.value).filter((v) => v !== undefined);
  // The end of the list comes into view.
  const reach = (visible = true) => {
    const w = watchers.at(-1);
    if (w.node) w.callback([{ isIntersecting: visible }]);
  };
  const show = (items, shown) => context.longList(card, items, build, shown);
  return { show, card, rows, reach, watchers };
}
const numbers = (n) => Array.from({ length: n }, (_, i) => i);

test("a short list is drawn whole and nothing is watched", () => {
  const { show, rows, card, watchers } = stage();
  show(numbers(100));
  assert.deepEqual(rows(), numbers(100));
  assert.equal(card.children.length, 100);
  assert(watchers.every((w) => !w.node));
  show([]);
  assert.equal(card.children.length, 0);
});
test("a long list grows in order when its end is reached", () => {
  const { show, rows, reach, card, watchers } = stage();
  show(numbers(250));
  assert.deepEqual(rows(), numbers(100));
  reach(false);
  assert.equal(rows().length, 100);
  reach();
  assert.deepEqual(rows(), numbers(200));
  reach();
  assert.deepEqual(rows(), numbers(250));
  assert.equal(card.children.length, 250);
  assert.equal(watchers.at(-1).closed, true);
});
test("a redrawn list keeps what was already shown and drops the old watcher", () => {
  const { show, rows, watchers } = stage();
  show(numbers(900), 340);
  assert.equal(rows().length, 400);
  const before = watchers.at(-1);
  show(numbers(900));
  assert.equal(before.closed, true);
  assert.equal(rows().length, 100);
});
