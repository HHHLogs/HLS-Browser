const test = require("node:test");
const assert = require("node:assert/strict");
const { ShellPainter } = require("../dist/icon-painter");

function setup() {
  const sent = [],
    timers = [];
  const painter = new ShellPainter(
    (id, image) => sent.push([id, image]),
    (run) => timers.push(run),
  );
  return { painter, sent, timers };
}
const small = "data:image/png;base64,AAAA";

test("the shell draws a picture and answers with a small one", async () => {
  const { painter, sent } = setup();
  const [first, second] = [painter.paint("ONE"), painter.paint("TWO")];
  assert.deepEqual(sent, [
    [1, "ONE"],
    [2, "TWO"],
  ]);
  painter.answer(2, small);
  painter.answer(1, small + "BB");
  assert.equal(await first, small + "BB");
  assert.equal(await second, small);
});
test("only a small PNG is taken for an answer", async () => {
  for (const wrong of [
    undefined,
    5,
    "",
    "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,<script>",
    small + "A".repeat(44000),
  ]) {
    const { painter } = setup();
    const result = painter.paint("ONE");
    painter.answer(1, wrong);
    assert.equal(await result, undefined);
  }
});
test("a shell that keeps silent is not waited for", async () => {
  const { painter, timers } = setup();
  const result = painter.paint("ONE");
  timers[0]();
  assert.equal(await result, undefined);
  painter.answer(1, small);
  painter.answer("x", small);
});
