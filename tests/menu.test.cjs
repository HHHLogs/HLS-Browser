const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

async function play(answers, change = {}) {
  const { menu, items } = await import("../scripts/menu.mjs");
  const before = { ...items },
    lines = [];
  Object.assign(items, change);
  try {
    await menu(
      async () => answers.shift(),
      (line) => lines.push(line),
    );
  } finally {
    Object.assign(items, before);
  }
  return lines.join("\n");
}
test("the menu names every action in Russian and leaves on zero", async () => {
  const text = await play(["0"]);
  for (const line of text.split("\n").filter((l) => /^\s+\d\./.test(l)))
    assert.match(line, /^ {2}\d\. [А-Я]/);
  assert.match(text, /1\. Запустить браузер/);
  assert.match(text, /0\. Выход/);
});
test("a wrong key, a failure and an ended input are survived", async () => {
  assert.match(await play(["99", "0"]), /Такого пункта нет/);
  assert.match(await play(["toString", "0"]), /Такого пункта нет/);
  const ok = { 1: { title: "Да", run: async () => "Всё хорошо" } };
  const text = await play([" 1 ", "", "0"], ok);
  assert.match(text, /ГОТОВО\. Всё хорошо/);
  assert.equal(text.match(/0\. Выход/g).length, 2, "back to the menu");
  const bad = {
    1: {
      title: "Нет",
      run() {
        throw Error("сломалось");
      },
    },
  };
  assert.match(await play(["1", "", "0"], bad), /НЕ ПОЛУЧИЛОСЬ.*сломалось/s);
  await play([undefined]);
  await play(["1", undefined], ok);
});
test("an item can ask the owner and print on its way", async () => {
  const talk = {
    1: {
      title: "Разговор",
      async run({ ask, print }) {
        print("Вопрос будет один");
        return "Ответ: " + (await ask("Да или нет? "));
      },
    },
  };
  const text = await play(["1", "да", "", "0"], talk);
  assert.match(text, /Вопрос будет один[^]*ГОТОВО\. Ответ: да/);
});
test("the release is one item of the menu", async () => {
  const { items, menu } = await import("../scripts/menu.mjs");
  assert.match(items[10].title, /Выпустить/);
  const lines = [];
  const answers = ["11", "0"];
  await menu(
    async () => answers.shift(),
    (line) => lines.push(line),
  );
  assert.match(lines.join("\n"), / {2}10\. Выпустить/);
  assert.match(lines.join("\n"), /от 0 до 10/);
});
test("run.bat is readable by cmd.exe", () => {
  const raw = readFileSync(join(__dirname, "../run.bat"));
  assert.ok(raw.every((byte) => byte < 128));
  const text = raw.toString("latin1");
  assert.equal(text.match(/\n/g).length, text.match(/\r\n/g).length);
  const labels = [...text.matchAll(/^:(\w+)/gm)].map((m) => m[1]);
  for (const [, target] of text.matchAll(/goto (\w+)/g))
    assert.ok(labels.includes(target), target);
  assert.doesNotMatch(text, /::/);
  assert.ok(text.trimEnd().includes("pause"));
});
