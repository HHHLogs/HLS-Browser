const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

function load(document = {}) {
  const context = vm.createContext({ document });
  vm.runInContext(
    readFileSync(join(__dirname, "../ui/icon-tone.js"), "utf8"),
    context,
  );
  return context;
}
// Points of the given colours, each repeated.
const paint = (...parts) =>
  parts.flatMap(([count, ...color]) => Array(count).fill(color).flat());
const nothing = [40, 0, 0, 0, 0];

test("an icon of one dark or light tone would be lost on a tab", () => {
  const { iconTone } = load();
  assert.equal(iconTone(paint(nothing, [60, 36, 41, 46, 255])), "dark");
  assert.equal(iconTone(paint(nothing, [60, 250, 250, 255, 255])), "light");
  // A few points of another colour do not make it visible.
  assert.equal(
    iconTone(paint(nothing, [57, 0, 0, 0, 255], [3, 255, 0, 0, 255])),
    "dark",
  );
});
test("an icon with colours or with its own background is left alone", () => {
  const { iconTone } = load();
  assert.equal(iconTone(paint(nothing, [60, 255, 80, 0, 255])), "");
  assert.equal(
    iconTone(paint(nothing, [30, 0, 0, 0, 255], [30, 255, 255, 255, 255])),
    "",
  );
  assert.equal(iconTone(paint([100, 0, 0, 0, 255])), "");
  assert.equal(iconTone(paint([100, 0, 0, 0, 10])), "");
});
test("a picture is measured once and marked everywhere", () => {
  let drawn = 0;
  const context = load({
    createElement: () => ({
      getContext: () => ({
        drawImage: () => drawn++,
        getImageData: () => ({
          data: paint(nothing, [60, 0, 0, 0, 255]),
        }),
      }),
    }),
  });
  const image = (src) => ({ src, dataset: {} });
  const [first, second] = [image("A"), image("A")];
  context.markTone(first);
  context.markTone(second);
  assert.equal(first.dataset.tone, "dark");
  assert.equal(second.dataset.tone, "dark");
  assert.equal(drawn, 1);
  for (let i = 0; i < 300; i++) context.markTone(image("B" + i));
  context.markTone(image("A"));
  assert.equal(drawn, 302, "the memory of pictures is limited");
});
