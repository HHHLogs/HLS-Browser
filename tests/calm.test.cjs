const test = require("node:test");
const assert = require("node:assert/strict");
const { calm } = require("../dist/calm");

test("a flood of calls becomes a steady trickle and the last one counts", () => {
  let time = 0,
    runs = 0;
  const queue = [];
  const call = calm(
    () => runs++,
    250,
    () => time,
    { set: (run, ms) => queue.push([time + ms, run]) },
  );
  call();
  assert.equal(runs, 1, "the first call is immediate");
  for (; time < 1000; time += 10) {
    while (queue[0]?.[0] <= time) queue.shift()[1]();
    call();
  }
  assert.equal(runs, 4);
  assert.equal(queue.length, 1);
  time = queue[0][0];
  queue.shift()[1]();
  assert.equal(runs, 5);
  time += 1000;
  call();
  assert.equal(runs, 6, "after a pause it is immediate again");
});
test("the ordinary clock works too", async () => {
  let runs = 0;
  const call = calm(() => runs++, 20);
  call();
  call();
  assert.equal(runs, 1);
  await new Promise((done) => setTimeout(done, 60));
  assert.equal(runs, 2);
});
