const test = require("node:test");
const assert = require("node:assert/strict");
const { sessionJournal } = require("../dist/snss");
const j = require("./session-journal.cjs");
const read = (...parts) => sessionJournal.tabs(Buffer.concat(parts));
const plain = (url, title = "") => ({ url, title, pinned: false, group: "" });

test("open tabs are read in the order of the window", () => {
  assert.deepEqual(
    read(
      j.head(),
      j.window(1, 10),
      j.page(10, 0, "https://a.example/", "Первая"),
      j.place(10, 1),
      j.window(1, 11),
      j.page(11, 0, "https://b.example/", "B"),
      j.place(11, 0),
      // The second window follows the first one.
      j.window(2, 20),
      j.page(20, 0, "https://c.example/", "C"),
      j.place(20, 0),
    ),
    [
      plain("https://b.example/", "B"),
      plain("https://a.example/", "Первая"),
      plain("https://c.example/", "C"),
    ],
  );
});
test("the journal of Yandex Browser has its own version", () => {
  assert.deepEqual(
    read(
      j.head(102),
      j.window(1, 10),
      j.page(10, 0, "https://a.example/", "A"),
      j.record(255, Buffer.alloc(0)),
      j.record(100, j.bytes(10, 1)),
    ),
    [plain("https://a.example/", "A")],
  );
  assert.throws(() => read(j.head(103)), /format/);
});
test("a tab shows the page it was on, not the last one in its history", () => {
  const visited = [
    j.head(3),
    j.window(1, 10),
    j.page(10, 0, "https://a.example/1", "1"),
    j.page(10, 1, "https://a.example/2", "2"),
    j.page(10, 2, "https://a.example/3", "3"),
  ];
  assert.deepEqual(read(...visited), [plain("https://a.example/3", "3")]);
  assert.deepEqual(read(...visited, j.selected(10, 1)), [
    plain("https://a.example/2", "2"),
  ]);
  // The rest of the history is dropped when the user goes elsewhere.
  assert.deepEqual(read(...visited, j.pruned(10, 1, 2)), [
    plain("https://a.example/1", "1"),
  ]);
  // The oldest pages are dropped from the beginning, the rest move.
  assert.deepEqual(
    read(...visited, j.selected(10, 2), j.pruned(10, 0, 2), j.selected(10, 0)),
    [plain("https://a.example/3", "3")],
  );
  // The selected page is unknown: the nearest one is better than nothing.
  assert.deepEqual(read(...visited, j.selected(10, 9)), [
    plain("https://a.example/3", "3"),
  ]);
});
test("closed tabs and windows are left out", () => {
  assert.deepEqual(
    read(
      j.head(),
      j.window(1, 10),
      j.page(10, 0, "https://a.example/", "A"),
      j.window(1, 11),
      j.page(11, 0, "https://b.example/", "B"),
      j.closedTab(10),
      j.window(2, 20),
      j.page(20, 0, "https://c.example/", "C"),
      j.closedWindow(2),
    ),
    [plain("https://b.example/", "B")],
  );
});
test("pinned tabs and named groups keep their marks", () => {
  assert.deepEqual(
    read(
      j.head(),
      j.window(1, 10),
      j.page(10, 0, "https://a.example/", "A"),
      j.pinned(10, true),
      j.window(1, 11),
      j.page(11, 0, "https://b.example/", "B"),
      j.group(11, 7n, 9n),
      j.groupName(7n, 9n, "Работа"),
      j.window(1, 12),
      j.page(12, 0, "https://c.example/", "C"),
      j.group(12, 7n, 9n),
      j.group(12),
      j.window(1, 13),
      j.page(13, 0, "https://d.example/", "D"),
      j.group(13, 1n, 1n),
    ),
    [
      { url: "https://a.example/", title: "A", pinned: true, group: "" },
      { url: "https://b.example/", title: "B", pinned: false, group: "Работа" },
      plain("https://c.example/", "C"),
      plain("https://d.example/", "D"),
    ],
  );
});
test("only sites are taken", () => {
  assert.deepEqual(
    read(
      j.head(),
      ...[
        "browser://newtab/",
        "file:///C:/secret.txt",
        "javascript:alert(1)",
        "not an address",
        "http://plain.example/",
      ].flatMap((url, i) => [j.window(1, 10 + i), j.page(10 + i, 0, url, "x")]),
      // A tab without pages.
      j.window(1, 30),
    ),
    [plain("http://plain.example/", "x")],
  );
});
test("a torn or unknown record does not spoil the rest", () => {
  const good = [
    j.head(),
    j.window(1, 10),
    j.page(10, 0, "https://a.example/", "A"),
  ];
  const expected = [plain("https://a.example/", "A")];
  // The browser was stopped in the middle of a record.
  const torn = j.page(10, 1, "https://b.example/", "B");
  for (const size of [1, 2, 9, 20, torn.length - 1])
    assert.deepEqual(read(...good, torn.subarray(0, size)), expected);
  assert.deepEqual(
    read(
      ...good,
      j.record(99, Buffer.from("future")),
      j.record(6, Buffer.from([1, 2])),
      j.record(6, j.bytes(4, 10, 0, 5000)),
      j.record(6, j.bytes(4, 10, 0, -1)),
      j.record(0, Buffer.alloc(3)),
      j.record(27, Buffer.alloc(8)),
      Buffer.from([0, 0]),
    ),
    expected,
  );
});
test("a foreign or encrypted file is refused", () => {
  assert.throws(() => read(Buffer.from("SQLite format 3")), /format/);
  assert.throws(() => read(Buffer.from("SN")), /format/);
  assert.throws(() => read(j.head(2)), /format/);
  assert.throws(() => read(j.head(4)), /format/);
  assert.deepEqual(read(j.head()), []);
});
