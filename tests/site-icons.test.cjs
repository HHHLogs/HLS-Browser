const test = require("node:test");
const assert = require("node:assert/strict");
const {
  allowedIcon,
  iconChoices,
  IconFinder,
  iconList,
} = require("../dist/site-icons");

const png = (extra = 0, side = 32) =>
  new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]),
      Buffer.from("IHDR"),
      Buffer.from([0, 0, side >> 8, side & 255, 0, 0, side >> 8, side & 255]),
      Buffer.from([8, 6, 0, 0, 0]),
      Buffer.alloc(extra),
    ]),
  );
const url = (data) =>
  "data:image/png;base64," + Buffer.from(data).toString("base64");
const page = "https://shop.example/a";

test("an icon may lie on another site, but not on this computer", () => {
  for (const icon of [
    "https://shop.example/favicon.ico",
    "https://cdn.example/i.png",
    "https://cdn.example:8443/i.png",
  ])
    assert.equal(allowedIcon(icon, page), true, icon);
  for (const icon of [
    // Without encryption anybody on the way can replace the picture.
    "http://cdn.example/i.png",
    "https://127.0.0.1/i.png",
    "https://192.168.1.1/i.png",
    "https://router/i.png",
    "https://nas.local/i.png",
    "https://[::1]/i.png",
    "https://user:secret@cdn.example/i.png",
    "file:///C:/i.png",
    "chrome://favicon/x",
    "ftp://cdn.example/i.png",
    "nonsense",
    "",
  ])
    assert.equal(allowedIcon(icon, page), false, icon);
});
test("a page without encryption and a local program show their own icon", () => {
  assert.equal(
    allowedIcon("http://old.example/i.png", "http://old.example/"),
    true,
  );
  assert.equal(
    allowedIcon("https://cdn.example/i.png", "http://old.example/"),
    true,
  );
  assert.equal(
    allowedIcon("http://127.0.0.1:81/i.png", "http://127.0.0.1:81/a"),
    true,
  );
  assert.equal(
    allowedIcon("http://127.0.0.1:82/i.png", "http://127.0.0.1:81/a"),
    false,
  );
  assert.equal(allowedIcon("https://cdn.example/i.png", "nonsense"), false);
});
test("a page may send anything instead of a list of icons", () => {
  assert.deepEqual(iconList(["a", 5, null, {}, "b"]), ["a", "b"]);
  assert.equal(iconList(Array(90).fill("a")).length, 20);
  for (const wrong of ["text", 7, { length: 3 }, undefined])
    assert.deepEqual(iconList(wrong), []);
});
test("a few different addresses are tried, in the order of the page", () => {
  const many = Array.from({ length: 20 }, (_, i) => "https://cdn.example/" + i);
  assert.deepEqual(iconChoices(page, many), many.slice(0, 6));
  assert.deepEqual(
    iconChoices(page, [
      "http://cdn.example/x",
      "https://cdn.example/a",
      "https://cdn.example/a",
      "data:image/png;base64,AAAA",
      "data:text/html,hello",
      "data:image/png;base64," + "A".repeat(800000),
    ]),
    ["https://cdn.example/a", "data:image/png;base64,AAAA"],
  );
  assert.deepEqual(iconChoices(page, []), []);
});

function setup(files, painted = "data:image/png;base64,SMALL") {
  const asked = [],
    drawn = [];
  const finder = new IconFinder(
    {
      download: async (address, from) => {
        asked.push(address);
        assert.equal(from, page);
        const file = files[address];
        if (file instanceof Error) throw file;
        return file;
      },
    },
    { paint: async (image) => (drawn.push(image), painted) },
  );
  return { finder, asked, drawn };
}
test("the first small picture is taken as it is", async () => {
  const { finder, asked, drawn } = setup({
    "https://cdn.example/gone": undefined,
    "https://cdn.example/broken": new Error("no network"),
    "https://cdn.example/text": new Uint8Array(Buffer.from("404")),
    "https://cdn.example/icon": png(),
    "https://cdn.example/other": png(5),
  });
  const list = ["gone", "broken", "text", "icon", "other"].map(
    (name) => "https://cdn.example/" + name,
  );
  assert.equal(await finder.find(page, list), url(png()));
  assert.deepEqual(asked, list.slice(0, 4));
  assert.deepEqual(drawn, []);
});
test("a heavy picture or a drawing is redrawn when nothing smaller is there", async () => {
  const heavy = png(40000),
    drawing = new Uint8Array(Buffer.from("<svg></svg>"));
  const files = {
    "https://cdn.example/heavy": heavy,
    "https://cdn.example/svg": drawing,
    "https://cdn.example/icon": png(),
  };
  const [big, svg, icon] = Object.keys(files);
  let { finder, drawn } = setup(files);
  assert.equal(await finder.find(page, [big, svg, icon]), url(png()));
  assert.deepEqual(drawn, []);
  ({ finder, drawn } = setup(files));
  assert.equal(
    await finder.find(page, [big, svg]),
    "data:image/png;base64,SMALL",
  );
  assert.deepEqual(drawn, [url(heavy)]);
  ({ finder, drawn } = setup(files));
  await finder.find(page, [svg]);
  assert.deepEqual(drawn, [
    "data:image/svg+xml;base64," + Buffer.from(drawing).toString("base64"),
  ]);
  // Few bytes, many pixels: the shell would hold all of them.
  ({ finder, drawn } = setup({ [big]: png(0, 1500) }));
  await finder.find(page, [big]);
  assert.equal(drawn.length, 1);
  ({ finder } = setup(files, null));
  assert.equal(await finder.find(page, [svg]), undefined);
});
test("a picture of 16 points gives way to a sharper one", async () => {
  const [tiny, less, sharp, svg] = ["16", "24", "32", "svg"].map(
    (name) => "https://cdn.example/" + name,
  );
  const files = {
    [tiny]: png(0, 16),
    [less]: png(0, 24),
    [sharp]: png(),
    [svg]: new Uint8Array(Buffer.from("<svg></svg>")),
  };
  const found = (list, painted) =>
    setup(files, painted).finder.find(page, list);
  assert.equal(await found([tiny, sharp]), url(png()));
  assert.equal(await found([tiny, svg]), "data:image/png;base64,SMALL");
  assert.equal(await found([tiny, svg], null), url(png(0, 16)));
  assert.equal(await found([tiny, less]), url(png(0, 24)));
  assert.equal(await found([less, tiny]), url(png(0, 24)));
});
test("an animated picture becomes a still one", async () => {
  const gif = new Uint8Array(Buffer.from("GIF89a\x10\0\x10\0\0\0\0", "latin1"));
  const { finder, drawn } = setup({ "https://cdn.example/a": gif });
  await finder.find(page, ["https://cdn.example/a"]);
  assert.equal(drawn.length, 1);
});
test("a picture inside the page is checked in the same way", async () => {
  const { finder, asked, drawn } = setup({});
  assert.equal(await finder.find(page, [url(png())]), url(png()));
  assert.equal(
    await finder.find(page, [
      "data:image/svg+xml," + encodeURIComponent("<svg></svg>"),
    ]),
    "data:image/png;base64,SMALL",
  );
  assert.equal(drawn.length, 1);
  for (const broken of [
    "data:image/svg+xml,<svg><script>1</script></svg>",
    "data:image/svg+xml,%E0%A4%A",
    "data:image/png",
  ])
    assert.equal(await finder.find(page, [broken]), undefined, broken);
  assert.deepEqual(asked, []);
});
test("the same icon is not downloaded again and again", async () => {
  const files = Object.fromEntries(
    Array.from({ length: 130 }, (_, i) => ["https://cdn.example/" + i, png(i)]),
  );
  const { finder, asked } = setup(files);
  const list = Object.keys(files);
  await finder.find(page, [list[0]]);
  await finder.find(page, [list[0]]);
  assert.equal(asked.length, 1);
  for (const address of list) await finder.find(page, [address]);
  assert.equal(asked.length, 130);
  // The memory is limited: the oldest ones are forgotten.
  await finder.find(page, [list[0]]);
  assert.equal(asked.length, 131);
  await finder.find(page, [list[129]]);
  assert.equal(asked.length, 131);
});
test("a failure is not remembered", async () => {
  const files = {};
  const { finder, asked } = setup(files);
  assert.equal(await finder.find(page, ["https://cdn.example/a"]), undefined);
  files["https://cdn.example/a"] = png();
  assert.equal(await finder.find(page, ["https://cdn.example/a"]), url(png()));
  assert.equal(asked.length, 2);
});
