// Writes a session journal the way Chromium does it. For tests.
const bytes = (...numbers) => {
  const b = Buffer.alloc(numbers.length * 4);
  numbers.forEach((n, i) => b.writeInt32LE(n, i * 4));
  return b;
};
const padded = (b) =>
  Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
const text8 = (s) => {
  const b = Buffer.from(s);
  return Buffer.concat([bytes(b.length), padded(b)]);
};
const text16 = (s) =>
  Buffer.concat([bytes(s.length), padded(Buffer.from(s, "utf16le"))]);
const pickle = (...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([bytes(body.length), body]);
};
function record(id, body) {
  const head = Buffer.alloc(3);
  head.writeUInt16LE(body.length + 1);
  head[2] = id;
  return Buffer.concat([head, body]);
}
const token = (high, low) => {
  const b = Buffer.alloc(16);
  b.writeBigUInt64LE(high);
  b.writeBigUInt64LE(low, 8);
  return b;
};
module.exports = {
  bytes,
  record,
  head: (version = 1) => Buffer.concat([Buffer.from("SNSS"), bytes(version)]),
  window: (window, tab) => record(0, bytes(window, tab)),
  place: (tab, index) => record(2, bytes(tab, index)),
  page: (tab, index, url, title) =>
    record(
      6,
      // The state of the page, the kind of the transition and more follow.
      pickle(
        bytes(tab, index),
        text8(url),
        text16(title),
        text8("state"),
        bytes(1),
      ),
    ),
  selected: (tab, index) => record(7, bytes(tab, index)),
  pinned: (tab, on) => record(12, bytes(tab, on ? 1 : 0)),
  closedTab: (tab) => record(16, bytes(tab, 0, 1, 1)),
  closedWindow: (window) => record(17, bytes(window, 0, 1, 1)),
  pruned: (tab, index, count) => record(24, bytes(tab, index, count)),
  group: (tab, high, low) =>
    record(
      25,
      Buffer.concat([
        bytes(tab, 0),
        token(high ?? 0n, low ?? 0n),
        bytes(high === undefined ? 0 : 1, 0),
      ]),
    ),
  groupName: (high, low, name) =>
    record(27, pickle(token(high, low), text16(name), bytes(1))),
};
