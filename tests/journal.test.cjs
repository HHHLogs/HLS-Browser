const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  mkdtemp,
  rm,
  readFile,
  readdir,
  writeFile,
  mkdir,
} = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir, homedir } = require("node:os");
const {
  FileJournal,
  recordConsole,
  recordProcesses,
  redact,
} = require("../dist/journal");

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "hls-journal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, "logs");
}
const at = (text) => () => new Date(text);

test("a line holds the time to milliseconds, the level and the event", async (t) => {
  const dir = await folder(t);
  const j = new FileJournal(dir, at("2026-12-22T09:05:03.007"));
  j.write("INFO", "Start", { version: "1.2" });
  j.write("ERROR", "Save failed", "disk full");
  j.write("WARN", "Alone");
  assert.equal(
    await readFile(join(dir, "2026-12-22.log"), "utf8"),
    [
      '2026-12-22 09:05:03.007 INFO  Start: {"version":"1.2"}',
      "2026-12-22 09:05:03.007 ERROR Save failed: disk full",
      "2026-12-22 09:05:03.007 WARN  Alone",
      "",
    ].join("\r\n"),
  );
});
test("addresses, keys, line breaks and the user's folder never reach the file", async (t) => {
  const dir = await folder(t);
  const j = new FileJournal(dir, at("2026-12-22T09:05:03"));
  const error = Error(
    "ERR_FAILED loading 'https://bank.test/pay?token=abc' at " +
      join(homedir(), "secret.txt") +
      "\r\nsecond",
  );
  j.write("ERROR", "Navigation", error);
  j.write("ERROR", "Key", "a".repeat(40));
  j.write("ERROR", "Long", "word ".repeat(5000));
  const cycle = {};
  cycle.self = cycle;
  j.write("ERROR", "Cycle", cycle);
  const text = await readFile(join(dir, "2026-12-22.log"), "utf8");
  for (const hidden of ["bank.test", "token", "abc", homedir(), "aaaaaaaa"])
    assert.ok(!text.includes(hidden), hidden);
  assert.ok(text.includes("<адрес>") && text.includes("<ключ>"));
  assert.ok(text.includes("~\\secret.txt") || text.includes("~/secret.txt"));
  assert.equal(text.trimEnd().split("\r\n").length, 4);
  assert.ok(text.length < 9000);
  assert.equal(redact("C:/Users/me/a", "C:\\Users\\me"), "~/a");
  assert.equal(
    redact("at run (file:///D:/app/dist/main.js:10:5)", "C:\\x"),
    "at run (main.js:10:5)",
  );
});
test("old files are removed, foreign files stay, a full file stops growing", async (t) => {
  const dir = await folder(t);
  await mkdir(dir);
  for (const name of ["2026-12-01.log", "2026-12-08.log", "notes.txt"])
    await writeFile(join(dir, name), "x");
  const j = new FileJournal(dir, at("2026-12-22T00:00:00"), {
    days: 14,
    bytes: 10,
  });
  j.write("INFO", "first line");
  j.write("INFO", "second line");
  assert.deepEqual((await readdir(dir)).sort(), [
    "2026-12-08.log",
    "2026-12-22.log",
    "notes.txt",
  ]);
  assert.ok(
    !(await readFile(join(dir, "2026-12-22.log"), "utf8")).includes("second"),
  );
});
test("an unavailable folder never breaks the browser", async (t) => {
  const dir = await folder(t);
  await writeFile(dir, "a file in place of the folder");
  new FileJournal(dir).write("ERROR", "ignored");
  assert.equal(await readFile(dir, "utf8"), "a file in place of the folder");
});
test("console failures are recorded and still printed", () => {
  const printed = [],
    lines = [];
  const target = {
    error: (...a) => printed.push(a),
    warn: (...a) => printed.push(a),
  };
  recordConsole(target, { write: (...a) => lines.push(a) });
  const e = Error("x");
  target.error("Profile save failed", e);
  target.warn("Extension unavailable", "Name");
  target.error(e);
  target.error("Two", 1, 2);
  assert.equal(printed.length, 4);
  assert.deepEqual(lines, [
    ["ERROR", "Profile save failed", e],
    ["WARN", "Extension unavailable", "Name"],
    ["ERROR", "Command failed", e],
    ["ERROR", "Two", [1, 2]],
  ]);
});
test("crashed and frozen processes are recorded, normal exits are not", () => {
  const app = new EventEmitter(),
    page = new EventEmitter(),
    lines = [];
  recordProcesses(app, { write: (...a) => lines.push(a) });
  app.emit("web-contents-created", {}, page);
  page.emit("unresponsive");
  app.emit("render-process-gone", {}, page, { reason: "crashed", exitCode: 5 });
  app.emit("render-process-gone", {}, page, { reason: "clean-exit" });
  app.emit(
    "child-process-gone",
    {},
    {
      type: "GPU",
      reason: "killed",
      exitCode: 1,
      name: "GPU",
    },
  );
  app.emit("child-process-gone", {}, { type: "Utility", reason: "clean-exit" });
  assert.deepEqual(
    lines.map(([level, event]) => [level, event]),
    [
      ["WARN", "Page stopped responding"],
      ["ERROR", "Page process ended"],
      ["ERROR", "Service process ended"],
    ],
  );
});
