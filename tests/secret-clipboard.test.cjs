const test = require("node:test");
const assert = require("node:assert/strict");
const { inspect } = require("node:util");
const { setTimeout: pause } = require("node:timers/promises");
const { SecretClipboard, secretParts } = require("../dist/secret-clipboard");

class Item {
  constructor(parts) {
    this.parts = parts;
  }
}
function setup(lifetime) {
  const board = {
    text: "",
    cleared: 0,
    write: async ([item]) => {
      board.item = item;
      board.text = item.parts["text/plain"];
    },
    readText: async () => board.text,
    clear: () => {
      board.cleared++;
      board.text = "";
    },
  };
  return { board, secrets: new SecretClipboard(board, Item, lifetime) };
}
const secret = "fixture-only-7319";

test("a copied password carries the marks that keep it out of Windows history and cloud", async () => {
  const parts = secretParts(secret);
  assert.equal(parts["text/plain"], secret);
  for (const name of [
    "ExcludeClipboardContentFromMonitorProcessing",
    "CanIncludeInClipboardHistory",
    "CanUploadToCloudClipboard",
  ]) {
    const mark = parts[`electron application/osclipboard;format="${name}"`];
    // Windows reads a DWORD here; zero means "no".
    assert.deepEqual(
      new Uint8Array(await mark.arrayBuffer()),
      new Uint8Array(4),
      name,
    );
  }
  const { board, secrets } = setup();
  await secrets.copy(secret);
  assert.deepEqual(Object.keys(board.item.parts), Object.keys(parts));
  await secrets.clear();
});
test("the password disappears after its time, and at once on exit", async () => {
  const quick = setup(20);
  await quick.secrets.copy(secret);
  await pause(80);
  assert.equal(quick.board.text, "");
  assert.equal(quick.board.cleared, 1);
  const slow = setup(60000);
  await slow.secrets.copy(secret);
  await slow.secrets.clear();
  assert.equal(slow.board.text, "");
  // Nothing is left to do the second time.
  await slow.secrets.clear();
  assert.equal(slow.board.cleared, 1);
});
test("what the user copied later is never erased, and the secret is not kept", async () => {
  const { board, secrets } = setup(60000);
  await secrets.copy(secret);
  // The board of this test remembers what was written, the real one does not.
  const kept = { ...secrets, board: undefined };
  assert(!inspect(kept, { depth: 6 }).includes(secret));
  board.text = "a recipe";
  await secrets.clear();
  assert.equal(board.text, "a recipe");
  await secrets.copy(secret);
  board.readText = async () => {
    throw Error("clipboard is busy");
  };
  await secrets.clear();
  assert.equal(board.cleared, 0);
});
