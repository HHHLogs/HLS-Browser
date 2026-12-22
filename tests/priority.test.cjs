const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const os = require("node:os");
const { PageAttention } = require("../dist/priority");

// Windows gives a hidden page the lowest priority. While other programs keep
// the processor busy, its answer was up to eight seconds late.
const idle = 19;
function setup(before = idle) {
  const values = new Map([[7, before]]),
    calls = [];
  const system = {
    get: (pid) => {
      if (system.fails === "get") throw Error("no process");
      return values.get(pid);
    },
    set: (pid, value) => {
      if (system.fails === "set") throw Error("refused");
      calls.push([pid, value]);
      values.set(pid, value);
    },
  };
  const page = { pid: () => 7, shown: () => false };
  return { attention: new PageAttention(system), system, values, calls, page };
}
function step() {
  let done;
  const promise = new Promise((resolve) => (done = resolve));
  return { promise, done };
}

test("a hidden page answers at the normal priority and returns to its own", async () => {
  const { attention, values, calls, page } = setup();
  const seen = await attention.during(page, async () => values.get(7));
  assert.equal(seen, 0);
  assert.deepEqual(calls, [
    [7, 0],
    [7, idle],
  ]);
});
test("a page without an answer returns to its priority as well", async () => {
  const { attention, values, page } = setup();
  await assert.rejects(
    attention.during(page, async () => {
      throw Error("timeout");
    }),
    /timeout/,
  );
  assert.equal(values.get(7), idle);
});
test("a page with the normal or a higher priority is left alone", async () => {
  for (const before of [0, -7]) {
    const { attention, calls, page } = setup(before);
    assert.equal(await attention.during(page, async () => "yes"), "yes");
    assert.deepEqual(calls, []);
  }
});
test("two questions to one process lower it only after the second answer", async () => {
  const { attention, values, calls, page } = setup();
  const first = step(),
    second = step();
  const one = attention.during(page, () => first.promise),
    two = attention.during(page, () => second.promise);
  first.done();
  await one;
  assert.equal(values.get(7), 0);
  second.done();
  await two;
  assert.equal(values.get(7), idle);
  assert.equal(calls.length, 2);
  await attention.during(page, async () => {});
  assert.equal(calls.length, 4, "the next question starts from the beginning");
});
test("a page opened meanwhile stays fast", async () => {
  const { attention, values, page } = setup();
  await attention.during(page, async () => {
    page.shown = (pid) => pid === 7;
  });
  assert.equal(values.get(7), 0);
});
test("a number that no longer belongs to the page is never touched", async () => {
  const gone = setup();
  await gone.attention.during(gone.page, async () => {
    gone.page.pid = () => 0;
  });
  assert.deepEqual(gone.calls, [[7, 0]]);
  // Zero would mean the browser itself.
  const none = setup();
  none.page.pid = () => 0;
  none.system.get = () => assert.fail("the browser itself");
  assert.equal(await none.attention.during(none.page, async () => 1), 1);
  assert.deepEqual(none.calls, []);
});
test("a refusal of Windows does not cancel the question", async () => {
  for (const fails of ["get", "set"]) {
    const { attention, system, page } = setup();
    system.fails = fails;
    assert.equal(await attention.during(page, async () => "yes"), "yes");
  }
  const late = setup();
  await late.attention.during(late.page, async () => {
    late.system.fails = "set";
  });
});
test("a closed page never spoils the answer of another one", async () => {
  const { attention, page } = setup();
  page.shown = () => {
    throw Error("the page is closed");
  };
  assert.equal(await attention.during(page, async () => "yes"), "yes");
});
test("the real priority of a real process changes and returns", async () => {
  const child = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)"]);
  await once(child, "spawn");
  try {
    os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW);
    const before = os.getPriority(child.pid);
    assert(before > 0);
    const page = { pid: () => child.pid, shown: () => false };
    const during = await new PageAttention().during(page, async () =>
      os.getPriority(child.pid),
    );
    assert.equal(during, 0);
    // Raising is allowed to everyone on Windows only.
    assert.equal(os.getPriority(child.pid), before);
  } finally {
    child.kill();
  }
});
