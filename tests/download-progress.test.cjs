const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { Downloads } = require("../dist/downloads");
function fixture(ask = false) {
  const session = new EventEmitter(),
    writes = [],
    updates = [];
  const profile = {
    settings: { directory: __dirname, ask },
    transfers: [],
    schedule: (key) => writes.push(key),
  };
  const files = new Downloads(session, profile, { download: () => false }, () =>
    assert.fail(),
  );
  const notify = (...args) => updates.push(args);
  files.subscribe(notify, true);
  function start(owner, name = "test.bin") {
    let target = "";
    const item = Object.assign(new EventEmitter(), {
      getURLChain: () => [],
      getURL: () => "https://example.org/file",
      getFilename: () => name,
      getReceivedBytes: () => item.bytes,
      getTotalBytes: () => 1024,
      isPaused: () => false,
      getCurrentBytesPerSecond: () => 40,
      setSaveDialogOptions: () => {},
      setSavePath: (p) => (target = p),
      getSavePath: () => target,
      cancel: () => item.emit("done", null, "cancelled"),
      bytes: 0,
    });
    session.emit(
      "will-download",
      null,
      item,
      owner === undefined ? undefined : { id: owner },
    );
    return item;
  }
  return { start, files, writes, updates, notify };
}
test("only the download owner stays awake, with conservative fallback for missing sources", () => {
  const { files, start } = fixture();
  const a = start(3),
    b = start(5);
  assert(files.protects(3));
  assert(!files.protects(6));
  a.cancel();
  assert(!files.protects(3));
  assert(files.protects(5));
  assert.equal(files.summary.count, 1);
  b.cancel();
  const c = start();
  assert(files.protects(6));
  c.cancel();
  assert.equal(files.summary.count, 0);
});
test("progress never schedules a profile write or a hidden-window timer", () => {
  const { start, files, writes, updates, notify } = fixture();
  const item = start(16);
  assert.deepEqual(updates, [[16, false]]);
  for (let n = 1; n <= 400; n++) {
    item.bytes = n;
    item.emit("updated", null, "progressing");
  }
  assert.equal(writes.length, 1);
  assert.equal(updates.length, 1);
  files.subscribe(notify, false);
  item.bytes = 401;
  item.emit("updated", null, "progressing");
  assert.equal(files.pending, undefined);
  assert.equal(files.progress()[0].received, 401);
  assert(!("path" in files.progress()[0]));
  item.cancel();
  assert.equal(updates.length, 1);
  assert.deepEqual(writes, ["downloads", "downloads"]);
});
test("native save dialog announces once after selecting a destination and never on cancellation", () => {
  const { start, files, updates } = fixture(true);
  start(2).cancel();
  const item = start(3);
  assert(!updates.some(([source]) => source !== undefined));
  item.setSavePath("chosen");
  item.emit("updated", null, "progressing");
  item.emit("updated", null, "progressing");
  assert.deepEqual(
    updates.filter(([source]) => source !== undefined),
    [[3, false]],
  );
  item.emit("done", null, "completed");
  assert.equal(files.recent()[0].name, "chosen");
  assert(!("path" in files.recent()[0]));
});
test("four recent items prioritize active files without exposing local paths", () => {
  const { start, files } = fixture();
  start(1, "first");
  for (let i = 0; i < 7; i++) start(2, "other" + i).cancel();
  assert.deepEqual(
    files.recent().map((t) => t.name),
    ["first", "other6", "other5", "other4"],
  );
  files.dispose();
});
test("only a real change is written and a cancelled save dialog stays quiet", async () => {
  const { start, writes, files } = fixture();
  const file = start(6);
  const id = files.progress()[0].id;
  for (const action of ["unknown", "remove", "show", "resume"])
    await files.act(id, action);
  assert.equal(writes.length, 1);
  file.bytes = 456;
  file.emit("updated", null, "progressing");
  assert.deepEqual(files.summary.timing, {
    total: 1024,
    received: 456,
    speed: 40,
  });
  await files.act(id, "cancel");
  assert.equal(writes.length, 2);
  assert(files.summary.recent);
  await files.act(id, "remove");
  assert.equal(writes.length, 3);
  assert.equal(files.summary.recent, false);
  const other = fixture(true);
  other.start(3).cancel();
  assert.equal(other.files.summary.recent, false);
});
test("recent is bounded and prioritizes newest concurrent items", () => {
  const { start, files } = fixture();
  for (let i = 0; i < 14; i++) start(4, "archive-" + i);
  assert.equal(files.summary.count, 14);
  assert.equal(files.summary.timing, undefined);
  assert.deepEqual(
    files.recent().map((t) => t.name),
    [13, 12, 11, 10].map((i) => "archive-" + i),
  );
  files.dispose();
});
test("timing waits for reliable totals and speed, uses minutes and hours, and never reports a negative ETA", () => {
  const path = require("node:path");
  const source = require("node:fs").readFileSync(
    path.join(__dirname, "../ui/downloads.js"),
    "utf8",
  );
  const { transferETA, transferSize, transferDate } =
    require("node:vm").runInNewContext(
      source + "\n;({transferETA,transferSize,transferDate})",
      {
        document: { documentElement: { lang: "ru" } },
        tr: (s) => s,
      },
    );
  assert.equal(transferSize(1024), "1 КБ");
  assert.equal(transferSize(1536), "1,5 КБ");
  assert.equal(transferDate(1e50), "");
  const sample = { received: 4, total: 100, speed: 3 };
  assert.equal(transferETA({ ...sample, total: 0 }), "Размер неизвестен");
  assert.equal(transferETA({ ...sample, speed: 0 }), "Оценка времени…");
  assert.equal(transferETA({ ...sample, received: 129 }), "Завершение…");
  assert.equal(transferETA(sample), "Осталось ≈ 32 сек");
  assert.equal(
    transferETA({ ...sample, total: 197 }),
    "Осталось ≈ 1 мин 5 сек",
  );
  assert.equal(transferETA({ ...sample, total: 10804 }), "Осталось ≈ 1 ч");
});
