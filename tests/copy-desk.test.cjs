const test = require("node:test");
const assert = require("node:assert/strict");
const { CopyDesk } = require("../dist/copy-desk");

function setup({ answer, file, restored, fails, restart } = {}) {
  const steps = [];
  const act = async (...step) => {
    steps.push(step);
    if (fails) throw fails;
  };
  const host = {
    profile: { name: "profile" },
    tr: (text) => text,
    prompt: async (question) => (
      steps.push(["prompt", question.fields.length]),
      answer
    ),
    ask: async (message, ...buttons) => (
      steps.push(["ask", message, ...buttons]),
      restart
    ),
    notice: (text) => steps.push(["notice", text]),
    pickFile: async (kind) => (assert.equal(kind, "profile"), file),
    placeCopy: async (kind) => (assert.equal(kind, "profile"), file),
    snapshot: () => steps.push(["snapshot"]),
    changed: () => steps.push(["changed"]),
    restart: () => steps.push(["restart"]),
  };
  const desk = new CopyDesk(host, {
    save: (name, password, profile) =>
      act("save", name, password, profile === host.profile),
    restore: async (name, password, target) => {
      await act("restore", name, password, target === host);
      return restored;
    },
  });
  return { desk, steps };
}
const password = "fixture-phrase-12";

test("a copy is saved with the password entered twice", async () => {
  const { desk, steps } = setup({ answer: [password, password], file: "a" });
  await desk.save();
  assert.deepEqual(steps, [
    ["prompt", 2],
    ["snapshot"],
    ["save", "a", password, true],
    ["notice", "Копия профиля сохранена"],
  ]);
});
test("nothing is saved when the user stops or makes a mistake", async () => {
  for (const [options, text] of [
    [{}, undefined],
    [{ answer: [password, password] }, undefined],
    [{ answer: [password, "other"], file: "a" }, /не совпадают/],
    [{ answer: ["short", "short"], file: "a" }, /12 символов/],
  ]) {
    const { desk, steps } = setup(options);
    await desk.save();
    assert(!steps.some(([name]) => name === "save"));
    if (text) assert.match(steps.at(-1)[1], text);
  }
  const full = setup({
    answer: [password, password],
    file: "a",
    fails: Error("ENOSPC"),
  });
  await full.desk.save();
  assert.match(full.steps.at(-1)[1], /Не удалось сохранить/);
});
test("after a restore the user sees what has come and may restart", async () => {
  const run = async (vault, restart) => {
    const { desk, steps } = setup({
      answer: [password],
      file: "a",
      restored: { tabs: 3, bookmarks: 5, vault },
      restart,
    });
    await desk.restore();
    assert.deepEqual(steps[1], ["restore", "a", password, true]);
    assert.deepEqual(steps[2], ["changed"]);
    const [, message, ...buttons] = steps[3];
    assert.deepEqual(buttons, ["Перезапустить", "Позже"]);
    assert.match(message, /вкладок: 3\n.*закладок: 5\n/);
    assert.equal(steps[4]?.[0], restart ? "restart" : undefined);
    return message;
  };
  assert.match(await run("added", true), /мастер-пароль прежний/);
  assert.match(await run("aside", false), /лежит рядом/);
  assert.doesNotMatch(await run("same", false), /ранилище/);
  assert.doesNotMatch(await run("none", false), /ранилище/);
});
test("a wrong file or password is named", async () => {
  for (const [options, text] of [
    [
      { file: "a", answer: [password], fails: Error("invalid") },
      /не копия профиля/,
    ],
    [
      { file: "a", answer: [password], fails: Error("auth") },
      /Неверный пароль/,
    ],
    [{ file: "a" }, undefined],
    [{}, undefined],
  ]) {
    const { desk, steps } = setup(options);
    await desk.restore();
    assert(!steps.some(([name]) => name === "changed" || name === "ask"));
    if (text) assert.match(steps.at(-1)[1], text);
  }
});
