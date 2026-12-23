const test = require("node:test");
const assert = require("node:assert/strict");
const { passwordFile } = require("../dist/password-csv");
const read = (text) => passwordFile.read(Buffer.from(text));

test("files of Chrome, Edge, Yandex and Firefox are understood", () => {
  const shop = { origin: "https://shop.example", login: "ann", secret: "p1" };
  for (const text of [
    "name,url,username,password,note\nshop,https://shop.example/login,ann,p1,\n",
    "\ufeffurl,username,password,comment,tags\r\nhttps://shop.example/,ann,p1,,\r\n",
    '"url","username","password","httpRealm"\n"https://shop.example","ann","p1",\n',
    "Сайт;Логин;Пароль\nshop.example;ann;p1",
    "URL\tLogin\tPassword\nhttps://shop.example\tann\tp1",
  ])
    assert.deepEqual(read(text), { items: [shop], skipped: 0 }, text);
});

test("quotes, commas, line breaks and spaces inside a password are kept", () => {
  const { items } = read(
    'url,username,password\nhttps://a.example,"ann, b","p""1,\n;x "\n\nhttps://b.example,b, c \n',
  );
  assert.deepEqual(
    items.map((x) => [x.login, x.secret]),
    [
      ["ann, b", 'p"1,\n;x '],
      ["b", " c "],
    ],
  );
});

test("records that cannot be used are counted, not lost silently", () => {
  const { items, skipped } = read(
    [
      "url,username,password",
      "android://hash@com.app/,ann,p",
      "http://plain.example/,ann,p",
      "https://a.example,ann,",
      "https://a.example,,p",
      "https://a.example",
      "http://localhost:8080/x,dev,p",
      "https://a.example,ann," + "x".repeat(5000),
      "https://a.example," + "x".repeat(400) + ",p",
    ].join("\n"),
  );
  assert.deepEqual(items, [
    // Sites are opened with encryption first, so this one moves there too.
    { origin: "https://plain.example", login: "ann", secret: "p" },
    { origin: "https://a.example", login: "(без логина)", secret: "p" },
    { origin: "http://localhost:8080", login: "dev", secret: "p" },
  ]);
  assert.equal(skipped, 5);
});

test("Russian letters are read in every usual encoding", () => {
  const text = "url,username,password\nhttps://a.example,Анна,пароль\n";
  const wide = Buffer.from("\ufeff" + text, "utf16le");
  const letters = Buffer.from(
    [...text].map((c) => {
      const code = c.charCodeAt(0);
      return code < 128 ? code : code - 0x350;
    }),
  );
  for (const bytes of [Buffer.from(text), wide, letters])
    assert.deepEqual(passwordFile.read(bytes).items, [
      { origin: "https://a.example", login: "Анна", secret: "пароль" },
    ]);
});

test("a wrong file is named, never guessed", () => {
  const refuse = (bytes, reason) =>
    assert.throws(() => passwordFile.read(Buffer.from(bytes)), {
      message: reason,
    });
  refuse("PK\x03\x04rest", "zip");
  refuse("a,b,c\n1,2,3", "format");
  refuse("", "format");
  refuse("url,username\nhttps://a.example,ann", "format");
  refuse([0x89, 0x50, 0x00, 0x01], "text");
});
