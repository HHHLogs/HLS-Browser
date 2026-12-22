const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { TabSleep } = require("../dist/sleep");

function setup({
  grants = {},
  except = "",
  url = "https://desk.example/a",
} = {}) {
  const steps = [];
  const debug = Object.assign(new EventEmitter(), {
    attached: false,
    isAttached: () => debug.attached,
    attach: () => {
      debug.attached = true;
      steps.push("attach");
    },
    detach: () => {
      debug.attached = false;
      steps.push("detach");
    },
    sendCommand: async (name, { state }) => {
      assert.equal(name, "Page.setWebLifecycleState");
      if (debug.fails?.(state)) throw Error("not allowed");
      steps.push(state);
    },
  });
  const flags = {};
  const page = Object.assign(new EventEmitter(), {
    id: 4,
    debugger: debug,
    getURL: () => url,
    executeJavaScriptInIsolatedWorld: async (world) => {
      assert.equal(world, 1016, "the page never sees the question");
      if (page.answer instanceof Error) throw page.answer;
      return page.answer ?? false;
    },
  });
  for (const name of [
    "isDestroyed",
    "isCrashed",
    "isLoading",
    "isCurrentlyAudible",
    "isBeingCaptured",
  ])
    page[name] = () => !!flags[name];
  const ctx = {
    downloads: { summary: { count: 0 } },
    busyRequests: new Map(),
    profile: { grants, settings: { sleepExcept: except } },
  };
  const seen = [],
    raised = [];
  page.getOSProcessId = () => 70;
  // Records what the page is asked to do while its process is hurried.
  const attention = {
    during: async (process, work) => {
      raised.push([process.pid(), process.shown(70)]);
      return work();
    },
  };
  const sleep = new TabSleep(
    page,
    ctx,
    () => seen.push(sleep.frozen),
    (pid) => pid === 70 && !!flags.shown,
    attention,
  );
  return { sleep, page, ctx, flags, steps, seen, debug, raised };
}
const yes = () => true;

test("a quiet page is frozen and comes back without a reload", async () => {
  const { sleep, steps, seen } = setup();
  assert.equal(await sleep.freeze(false, yes), true);
  assert.equal(sleep.frozen, true);
  assert.equal(await sleep.freeze(true, yes), true, "already asleep");
  assert.equal(await sleep.protected(), false);
  await sleep.wake();
  await sleep.wake();
  assert.equal(sleep.frozen, false);
  assert.deepEqual(steps, ["attach", "frozen", "active", "detach"]);
  assert.deepEqual(seen, [true, false]);
});
test("work, calls and permissions of the owner keep a page awake", async () => {
  const awake = async (options, change = () => {}) => {
    const s = setup(options);
    change(s);
    assert.equal(await s.sleep.protected(), true);
    assert.equal(await s.sleep.freeze(false, yes), false);
    assert(!s.steps.includes("frozen"));
  };
  for (const flag of [
    "isDestroyed",
    "isCrashed",
    "isLoading",
    "isCurrentlyAudible",
    "isBeingCaptured",
  ])
    await awake({}, ({ flags }) => (flags[flag] = true));
  await awake({}, ({ page }) => (page.answer = true));
  await awake({}, ({ page }) => (page.answer = Error("no answer")));
  await awake({}, ({ page }) => page.emit("media-started-playing"));
  await awake({}, ({ ctx }) => (ctx.downloads.summary.count = 1));
  await awake({}, ({ ctx }) => ctx.busyRequests.set(9, 4));
  await awake({}, ({ debug }) => (debug.attached = true));
  await awake({ url: "file:///C:/a.html" });
  await awake({ url: "broken" });
  await awake({ except: "desk.example" });
  // Notifications, the camera or the signing program are useless when frozen.
  for (const key of ["notifications", "media", "geolocation", "localPrograms"])
    await awake({ grants: { "https://desk.example": [key] } });
});
test("the page is hurried for the question, for falling asleep and for waking", async () => {
  const { sleep, raised, flags } = setup();
  await sleep.freeze(false, yes);
  assert.deepEqual(raised, [
    [70, false],
    [70, false],
  ]);
  flags.shown = true;
  await sleep.wake();
  assert.deepEqual(raised[2], [70, true]);
  let pid;
  const gone = setup();
  gone.page.executeJavaScriptInIsolatedWorld = async () => {
    gone.flags.isDestroyed = true;
    return false;
  };
  gone.sleep.attention.during = async (process, work) => {
    await work();
    pid = process.pid();
    return false;
  };
  assert.equal(await gone.sleep.freeze(false, yes), false);
  assert.equal(pid, 0, "a closed page has no process");
});
test("showing advertising is not a reason to stay awake, nor are other tabs", async () => {
  const { sleep, ctx, page } = setup({
    grants: {
      "https://desk.example": ["unshielded"],
      "https://other.example": ["notifications"],
    },
  });
  ctx.busyRequests.set(9, 5);
  page.emit("media-started-playing");
  page.emit("media-paused");
  assert.equal(await sleep.freeze(false, yes), true);
});
test("opening the tab while it falls asleep wins", async () => {
  const { sleep, steps } = setup();
  const falling = sleep.freeze(false, yes);
  await sleep.wake();
  assert.equal(await falling, false);
  assert.equal(sleep.frozen, false);
  assert(!steps.includes("frozen"));
  let calls = 0;
  const late = setup();
  // The third question is asked when the page is already frozen.
  assert.equal(await late.sleep.freeze(false, () => ++calls < 3), false);
  assert.deepEqual(late.steps, ["attach", "frozen", "active", "detach"]);
});
test("a refusal of Chromium or foreign developer tools never leaves a page stuck", async () => {
  const refused = setup();
  refused.debug.fails = (state) => state === "frozen";
  assert.equal(await refused.sleep.freeze(false, yes), false);
  assert.equal(refused.debug.attached, false);
  const { sleep, page, debug } = setup();
  await sleep.freeze(false, yes);
  debug.attached = false;
  debug.emit("detach");
  await new Promise(setImmediate);
  assert.equal(sleep.frozen, false);
  await sleep.freeze(false, yes);
  let once = true;
  debug.fails = () => once && !(once = false);
  await sleep.wake();
  assert.equal(sleep.frozen, false, "the second attempt");
  await sleep.freeze(false, yes);
  page.emit("did-start-navigation", { isMainFrame: true, url: "" });
  await new Promise(setImmediate);
  assert.equal(sleep.frozen, false, "a new page is awake");
});
