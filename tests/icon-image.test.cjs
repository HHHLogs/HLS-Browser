const test = require("node:test");
const assert = require("node:assert/strict");
const { recognise } = require("../dist/icon-image");

const bytes = (...parts) =>
  new Uint8Array(
    Buffer.concat(
      parts.map((p) =>
        typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p),
      ),
    ),
  );
const be32 = (n) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const le32 = (n) => be32(n).reverse();
const le16 = (n) => [n & 255, n >> 8];
const png = (w, h, extra = 0) =>
  bytes(
    [0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10],
    be32(13),
    "IHDR",
    be32(w),
    be32(h),
    [8, 6, 0, 0, 0],
    new Uint8Array(extra),
  );
const bmp = (w, h, extra = 0) =>
  bytes(le32(40), le32(w), le32(h * 2), new Uint8Array(28 + extra));
// An icon file with the given pictures inside.
function ico(...entries) {
  let offset = 6 + entries.length * 16;
  const heads = entries.map(({ side, data }) => {
    const head = bytes(
      [side & 255, side & 255, 0, 0],
      le16(1),
      le16(32),
      le32(data.length),
      le32(offset),
    );
    offset += data.length;
    return head;
  });
  return bytes(
    [0, 0, 1, 0],
    le16(entries.length),
    ...heads,
    ...entries.map((e) => e.data),
  );
}
const seen = (data) => {
  const p = recognise(data);
  return p && [p.type, p.width, p.height];
};
const svg = (text) => new Uint8Array(Buffer.from(text));

test("pictures are recognised by their bytes and give their size", () => {
  assert.deepEqual(seen(png(32, 16)), ["png", 32, 16]);
  assert.deepEqual(seen(bytes("GIF89a", le16(16), le16(18), [0, 0, 0])), [
    "gif",
    16,
    18,
  ]);
  const jpeg = bytes([
    0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xff, 0xc0, 0, 11, 8, 0, 48, 0,
    64, 1, 1, 1, 1,
  ]);
  assert.deepEqual(seen(jpeg), ["jpeg", 64, 48]);
  const webp = (kind, body) =>
    bytes("RIFF", le32(30), "WEBP", kind, le32(10), body);
  assert.deepEqual(seen(webp("VP8X", [0, 0, 0, 0, 63, 0, 0, 31, 0, 0])), [
    "webp",
    64,
    32,
  ]);
  // 14 bits of width and of height, one less than the real ones.
  const packed = 47 | (23 << 14);
  assert.deepEqual(seen(webp("VP8L", [0x2f, ...le32(packed), 0, 0, 0, 0, 0])), [
    "webp",
    48,
    24,
  ]);
  assert.deepEqual(seen(webp("VP8 ", [0, 0, 0, 0x9d, 1, 0x2a, 40, 0, 20, 0])), [
    "webp",
    40,
    20,
  ]);
});
test("damaged and unknown data is not a picture", () => {
  const webp = (kind, body) =>
    bytes("RIFF", le32(30), "WEBP", kind, le32(10), body);
  for (const data of [
    bytes([]),
    bytes("<html><body>Not found</body></html>"),
    bytes("MZ this is a program"),
    png(32, 32).slice(0, 20),
    png(0, 32),
    bytes("GIF89a"),
    bytes([0xff, 0xd8, 0xff, 0xd9]),
    bytes([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0, 0, 0, 0]),
    bytes([0xff, 0xd8, 0xff, 0xe0, 0xff, 0xff]),
    bytes([0xff, 0xd8, 0xff, 0xda, 0, 4, 0, 0, 0, 0, 0, 0]),
    bytes([0xff, 0xd8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    bytes([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8]),
    webp("ALPH", new Uint8Array(10)),
    webp("VP8L", new Uint8Array(10)),
    webp("VP8 ", new Uint8Array(10)),
    webp("VP8X", [0]),
    ico(),
    ico({
      side: 16,
      data: bytes("nonsense nonsense nonsense nonsense nonsense"),
    }),
    ico({ side: 16, data: bmp(16, 16) }).slice(0, 40),
    bytes([0, 0, 1, 0, 5, 0]),
  ])
    assert.equal(
      recognise(data),
      undefined,
      Buffer.from(data).toString("latin1").slice(0, 30),
    );
});
test("a picture that would take too much memory is refused", () => {
  assert.deepEqual(seen(png(2048, 2048)), ["png", 2048, 2048]);
  assert.equal(recognise(png(2049, 16)), undefined);
  assert.equal(recognise(png(16, 30000)), undefined);
  // The size inside the icon file and the one of the picture may differ.
  assert.equal(
    recognise(ico({ side: 16, data: png(20000, 20000, 40) })),
    undefined,
  );
  assert.equal(
    recognise(ico({ side: 16, data: bmp(20000, 20000) })),
    undefined,
  );
});
test("only the fitting picture is taken out of an icon file", () => {
  const file = ico(
    { side: 16, data: bmp(16, 16, 100) },
    { side: 256, data: png(256, 256, 90000) },
    { side: 48, data: bmp(48, 48, 300) },
    { side: 32, data: bmp(32, 32, 200) },
  );
  const p = recognise(file);
  assert.deepEqual([p.type, p.width, p.height], ["x-icon", 32, 32]);
  assert.equal(p.bytes.length, 22 + 40 + 200 + 0);
  // What is left is an icon file with one picture, and it reads the same.
  assert.deepEqual(seen(p.bytes), ["x-icon", 32, 32]);
  assert.deepEqual(recognise(p.bytes).bytes, p.bytes);
  const modern = recognise(ico({ side: 256, data: png(256, 256, 40) }));
  assert.deepEqual([modern.type, modern.width], ["png", 256]);
  assert.deepEqual(modern.bytes, png(256, 256, 40));
  assert.deepEqual(
    seen(ico({ side: 16, data: bmp(16, 16) }, { side: 24, data: bmp(24, 24) })),
    ["x-icon", 24, 24],
  );
});
test("a simple drawing is accepted as SVG", () => {
  for (const text of [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M0 0h16v16z"/></svg>',
    '\ufeff<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">\n<svg width="1" height="1"/>',
    '<svg><style>path{fill:#000}@media (prefers-color-scheme:dark){path{fill:#fff}}</style><defs><linearGradient id="a"/></defs><path fill="url(#a)"/></svg>',
  ])
    assert.deepEqual(seen(svg(text)), ["svg+xml", 64, 64], text);
});
test("a drawing that can hang the browser or call somebody is refused", () => {
  const wrap = (body) => svg("<svg>" + body + "</svg>");
  for (const data of [
    svg('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>'),
    wrap("<script>1</script>"),
    wrap('<image href="https://spy.example/x.png"/>'),
    wrap(
      '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>',
    ),
    wrap('<filter id="f"><feTurbulence numOctaves="99"/></filter>'),
    wrap('<animate attributeName="x" dur="1ms"/>'),
    wrap("<style>@import url(https://spy.example/a.css);</style>"),
    wrap("<style>path{animation:a 1ms infinite}</style>"),
    wrap('<path fill="url(https://spy.example/x)"/>'),
    wrap('<path fill="url( &quot;https://spy.example/x&quot;)"/>'),
    // Every copy holds two copies of the next one.
    wrap('<use href="#a"/>'.repeat(17)),
    wrap('<path mask="url(#a)"/>'.repeat(17)),
    svg("<svgfoo></svgfoo>"),
    svg("text <svg></svg>"),
  ])
    assert.equal(
      recognise(data),
      undefined,
      Buffer.from(data).toString().slice(0, 70),
    );
  assert(recognise(wrap('<use href="#a"/>'.repeat(16))));
});
