// The menu item that leads a release from the code to the users.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const load = () => import("../scripts/release-wizard.mjs");
const keyTools = () => import("../scripts/release-key.mjs");

const setup = "release/HLS-Browser-Setup-x64.exe";
const kit = "release/HLS-Sign.zip";
const section = "## 0.1.8 Alpha · 2026-12-23\n\n### Трей\n\n- Окно в трее.\n";
const draft = "## В разработке\n\n### Папки\n\n- Вкладки по папкам.\n\n";
const plain = { protect: (b) => b, unprotect: (b) => b };

// The outside world: answers of the owner, invented builds and signatures.
async function world(
  t,
  { changelog = draft + section, out = "0.1.6-alpha" } = {},
) {
  const { KeyStore, newKey, publicPart, trust } = await keyTools();
  const root = fs.mkdtempSync(join(tmpdir(), "hls-release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ["src", "release", "ui/generated"])
    fs.mkdirSync(join(root, dir), { recursive: true });
  const write = (name, text) => fs.writeFileSync(join(root, name), text);
  const read = (name) => fs.readFileSync(join(root, name), "utf8");
  fs.cpSync(join(__dirname, "../site"), join(root, "site"), {
    recursive: true,
  });
  fs.copyFileSync(
    join(__dirname, "../src/update-key.ts"),
    join(root, "src/update-key.ts"),
  );
  write("src/main.ts", "code");
  write("ui/generated/app.png", "icon");
  write("ui/landscape.png", "picture");
  write("package.json", '{\n  "version": "0.1.8-alpha"\n}\n');
  write(
    "package-lock.json",
    '{\n  "version": "0.1.8-alpha",\n  "packages": {\n    "": {\n      "version": "0.1.8-alpha"\n    }\n  }\n}\n',
  );
  write("CHANGELOG.md", "# История\n\n" + changelog);
  const pem = newKey();
  trust(root, publicPart(pem));
  const keys = new KeyStore(join(root, "secret"), plain);
  keys.save(pem);

  const w = {
    root,
    write,
    read,
    pem,
    keys,
    said: [],
    questions: [],
    answers: [],
    shown: [],
    built: 0,
    kits: 0,
    sent: [],
    live: true,
    naps: 0,
    released: out ? { version: out, size: 1, sha256: "0".repeat(64) } : null,
    program: null,
    // The other computer: what appears in the folder while we wait.
    deliveries: [],
  };
  const versionNow = () => JSON.parse(read("package.json")).version;
  w.sign = (change = {}) =>
    write(
      setup,
      JSON.stringify({
        publisher: "LIVE INVEST LLC",
        version: versionNow(),
        build: w.program,
        ...change,
      }),
    );
  w.office = {
    ask: async (question) => {
      w.questions.push(question);
      if (!w.answers.length) throw Error("лишний вопрос: " + question);
      const next = w.answers.shift();
      return typeof next === "function" ? next() : next;
    },
    say: (line) => w.said.push(line),
    keys,
    pickKey: () => w.picked?.shift() ?? "",
    pickFolder: () => w.folders?.shift() ?? "",
    dirty: () => Boolean(w.dirty),
    build() {
      w.built++;
      w.program = "build-" + w.built;
    },
    programBuild: () => w.program,
    async kit() {
      w.kits++;
      write(kit, "kit");
    },
    inspect: (file) => JSON.parse(fs.readFileSync(file, "utf8")),
    show: (file) => w.shown.push(file),
    sleep: async () => {
      if (++w.naps > 50) throw Error("ждём слишком долго");
      w.deliveries.shift()?.();
    },
    now: () => w.time ?? new Date(),
    github: {
      published: () => w.released,
      revision: () => "main",
      publish({ folder, release }) {
        w.sent.push({ files: fs.readdirSync(folder), release });
        w.released = release;
        return true;
      },
      waitLive: async () => w.live,
    },
    serverArchive: async () => "Архив сайта собран.",
  };
  w.run = async () => (await load()).release(root, w.office);
  w.text = () => w.said.join("\n");
  return w;
}

test("from the code to the users with two answers", async (t) => {
  const w = await world(t);
  w.answers = ["1", "1"];
  w.deliveries = [null, () => w.sign()];
  const answer = await w.run();
  assert.equal(w.built, 1);
  assert.equal(w.kits, 1);
  assert.equal(w.sent.length, 1);
  const [{ files, release }] = w.sent;
  assert.equal(release.version, "0.1.9-alpha");
  assert.ok(files.includes("update.json"));
  assert.match(w.read("package.json"), /0\.1\.9-alpha/);
  assert.equal(w.read("package-lock.json").match(/0\.1\.9-alpha/g).length, 2);
  assert.match(
    w.read("CHANGELOG.md"),
    /## 0\.1\.9 Alpha · \d{4}-\d\d-\d\d\n\n### Папки/,
  );
  assert.match(w.text(), /0\.1\.6 Alpha/);
  assert.match(w.text(), /Вкладки по папкам/);
  assert.match(w.questions.at(-1), /Опубликовать/);
  assert.match(w.text(), /LIVE INVEST LLC/);
  assert.match(answer, /0\.1\.9 Alpha.*доступна/s);
  assert.match(answer, /Архив сайта собран/);
  assert.deepEqual(w.shown, [join(w.root, kit)]);
  // Two hundred megabytes that nobody needs any more.
  assert.ok(!fs.existsSync(join(w.root, "release/pages")));
});
test("a closed window is not a lost release", async (t) => {
  const w = await world(t);
  w.answers = ["1"];
  w.deliveries = [
    () => {
      throw Error("окно закрыли");
    },
  ];
  await assert.rejects(w.run(), /окно закрыли/);
  // The next day: no questions about the version, no second build or archive.
  w.sign();
  w.answers = ["1"];
  const answer = await w.run();
  assert.equal(w.built, 1);
  assert.equal(w.kits, 1);
  assert.equal(w.sent[0].release.version, "0.1.9-alpha");
  assert.match(answer, /доступна/);
});
test("waiting for the signature goes on after a return, the archive is shown again", async (t) => {
  const w = await world(t);
  w.answers = ["1"];
  w.deliveries = [
    () => {
      throw Error("окно закрыли");
    },
  ];
  await assert.rejects(w.run());
  w.answers = ["1"];
  w.deliveries = [() => w.sign()];
  await w.run();
  assert.equal(w.kits, 1);
  assert.equal(w.shown.length, 2);
});
test("only the right signed installer goes out", async (t) => {
  const w = await world(t);
  w.answers = ["1", "1"];
  // An installer of the previous release is lying in the folder.
  w.sign();
  w.deliveries = [
    () => w.sign({ publisher: "" }),
    null,
    null,
    () => w.sign({ version: "0.1.7-alpha!" }),
    null,
    null,
    () => w.sign({ build: "another-build" }),
    null,
    null,
    () => w.sign(),
  ];
  await w.run();
  assert.equal(w.sent.length, 1);
  assert.match(w.text(), /не подписан/);
  assert.match(w.text(), /другой версии/);
  assert.match(w.text(), /другой сборки/);
  assert.equal(w.text().match(/не подписан/g).length, 1, "said once");
});
test("a file that is still being copied is not judged", async (t) => {
  const w = await world(t);
  w.answers = ["1", "1"];
  w.deliveries = [
    () => w.write(setup, "{"),
    () => w.write(setup, '{"half'),
    () => w.sign(),
  ];
  await w.run();
  assert.equal(w.sent.length, 1);
});
test("a file that Windows cannot read is not a reason to stop", async (t) => {
  const w = await world(t);
  w.answers = ["1", "1"];
  w.deliveries = [() => w.write(setup, "{"), null, null, () => w.sign()];
  await w.run();
  assert.match(w.text(), /не подписан/);
  assert.equal(w.sent.length, 1);
});
test("nothing changes until the owner agrees", async (t) => {
  const w = await world(t);
  const before = w.read("CHANGELOG.md");
  w.answers = ["0"];
  assert.match(await w.run(), /Ничего не изменилось/);
  assert.equal(w.read("CHANGELOG.md"), before);
  assert.equal(w.built, 0);
  w.answers = [undefined];
  assert.match(await w.run(), /Ничего не изменилось/);
});
test("a refusal before publishing keeps everything ready", async (t) => {
  const w = await world(t);
  w.answers = ["1", "0"];
  w.deliveries = [() => w.sign()];
  assert.match(await w.run(), /не опубликована/);
  assert.equal(w.sent.length, 0);
  w.answers = ["что", "1"];
  await w.run();
  assert.equal(w.sent.length, 1);
  assert.equal(w.built, 1);
});
test("without notes the owner writes one line or agrees with the usual one", async (t) => {
  const w = await world(t, { changelog: section, out: "0.1.8-alpha" });
  w.answers = ["2", "Быстрее открываются вкладки", "1", "1"];
  w.deliveries = [() => w.sign()];
  await w.run();
  assert.match(w.read("CHANGELOG.md"), /- Быстрее открываются вкладки\n/);
  const other = await world(t, { changelog: section, out: "0.1.8-alpha" });
  other.answers = ["2", "", "1", "1"];
  other.deliveries = [() => other.sign()];
  await other.run();
  assert.match(other.read("CHANGELOG.md"), /- Исправления и улучшения\.\n/);
});
test("a published version can be checked again without a new release", async (t) => {
  const w = await world(t, { changelog: section, out: "0.1.8-alpha" });
  w.answers = ["1"];
  assert.match(await w.run(), /0\.1\.8 Alpha.*доступна/s);
  w.live = false;
  w.answers = ["1"];
  assert.match(await w.run(), /ещё не показал/);
  w.answers = ["0"];
  assert.match(await w.run(), /Ничего не изменилось/);
  assert.equal(w.built, 0);
});
test("the very first release has nothing to compare with", async (t) => {
  const w = await world(t, { out: "", changelog: section });
  w.answers = ["1", "1"];
  w.deliveries = [() => w.sign()];
  await w.run();
  assert.equal(w.sent[0].release.version, "0.1.8-alpha");
});
test("code changed after the build: the owner decides", async (t) => {
  const w = await world(t);
  w.answers = ["1", "0"];
  w.deliveries = [() => w.sign()];
  await w.run();
  const later = Date.now() / 1000 + 60;
  fs.utimesSync(join(w.root, "src/main.ts"), later, later);
  w.answers = ["2", "0"];
  await w.run();
  assert.equal(w.built, 1);
  w.time = new Date(Date.now() + 120000);
  w.answers = ["1", "0"];
  w.deliveries = [() => w.sign()];
  await w.run();
  assert.equal(w.built, 2);
  assert.equal(w.kits, 2);
  w.answers = ["0"];
  await w.run();
  assert.equal(w.built, 2);
});
test("unfinished work in Git is mentioned", async (t) => {
  const w = await world(t);
  w.dirty = true;
  w.answers = ["0"];
  await w.run();
  assert.match(w.text(), /несохранённые в Git/);
});
test("a trouble with the server archive does not hide the release", async (t) => {
  const w = await world(t);
  w.office.serverArchive = async () => {
    throw Error("нет места");
  };
  w.answers = ["1", "1"];
  w.deliveries = [() => w.sign()];
  const answer = await w.run();
  assert.match(answer, /доступна/);
  assert.match(answer, /пункт 8.*нет места/s);
});

test("the existing key is chosen in a window once", async (t) => {
  const { publicPart, trusted } = await keyTools();
  const w = await world(t);
  fs.rmSync(join(w.root, "secret"), { recursive: true });
  const { newKey } = await keyTools();
  w.write("text.pem", "не ключ");
  w.write("other.pem", newKey());
  w.write("right.pem", w.pem);
  w.picked = ["", "text.pem", "other.pem", "right.pem"].map(
    (name) => name && join(w.root, name),
  );
  w.answers = ["1", "1", "1", "1", "1", "1"];
  w.deliveries = [() => w.sign()];
  await w.run();
  assert.match(w.text(), /не ключ обновлений/);
  assert.match(w.text(), /другой ключ/);
  assert.equal(w.keys.load(), w.pem);
  assert.equal(trusted(w.root), publicPart(w.pem));
  assert.doesNotMatch(w.text() + w.questions.join(), /PRIVATE/);
});
test("a new key needs a warning and a copy outside the project", async (t) => {
  const { publicPart, trusted } = await keyTools();
  const w = await world(t);
  fs.rmSync(join(w.root, "secret"), { recursive: true });
  const stick = fs.mkdtempSync(join(tmpdir(), "hls-stick-"));
  t.after(() => fs.rmSync(stick, { recursive: true, force: true }));
  w.folders = ["", join(w.root, "release"), stick];
  w.answers = [
    "2",
    "0", // changed my mind
    "2",
    "1",
    "1", // no folder chosen: choose again
    "1", // the folder of the project: choose again
    "1",
    "1",
  ];
  w.deliveries = [() => w.sign()];
  await w.run();
  const [copy] = fs.readdirSync(stick);
  assert.match(copy, /\.pem$/);
  assert.equal(fs.readFileSync(join(stick, copy), "utf8"), w.keys.load());
  assert.notEqual(w.keys.load(), w.pem);
  assert.equal(trusted(w.root), publicPart(w.keys.load()));
  assert.match(w.questions.join("\n"), /один раз/);
  assert.match(w.text(), /папка проекта/);
  assert.equal(w.sent.length, 1);
});
test("a copy of the new key can be refused knowingly", async (t) => {
  const w = await world(t);
  fs.rmSync(join(w.root, "secret"), { recursive: true });
  w.folders = [""];
  w.answers = ["2", "1", "2", "0"];
  await w.run();
  assert.ok(w.keys.load());
  assert.match(w.questions.join("\n"), /без копии/i);
});
test("without a key the release does not start", async (t) => {
  const w = await world(t);
  fs.rmSync(join(w.root, "secret"), { recursive: true });
  w.answers = ["0"];
  assert.match(await w.run(), /Ничего не изменилось/);
  assert.equal(w.built, 0);
});
test("another branch with an old key gets the saved one", async (t) => {
  const { newKey, publicPart, trust, trusted } = await keyTools();
  const w = await world(t);
  trust(w.root, publicPart(newKey()));
  w.answers = ["0"];
  await w.run();
  assert.equal(trusted(w.root), publicPart(w.pem));
});

test("the log tells the story without secrets", async (t) => {
  const { build } = await load();
  const w = await world(t);
  w.answers = ["1", "1"];
  w.deliveries = [() => w.sign()];
  await build(w.office, w.root);
  const [name] = fs.readdirSync(join(w.root, "release/logs"));
  assert.match(name, /^release-\d{4}-\d\d-\d\d\.log$/);
  const log = w.read("release/logs/" + name);
  assert.match(log, /INFO .*0\.1\.9 Alpha/);
  assert.doesNotMatch(log, /PRIVATE/);
  w.office.github.published = () => {
    throw Error("неожиданно");
  };
  await assert.rejects(build(w.office, w.root), /неожиданно/);
  assert.match(w.read("release/logs/" + name), /ERROR .*неожиданно/);
});
test("the real tools are complete", async (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const { office } = await load();
  const names =
    "ask say keys pickKey pickFolder dirty build programBuild kit inspect show sleep now github serverArchive";
  const real = office({ ask() {}, say() {}, build() {} });
  for (const name of names.split(" ")) assert.ok(real[name], name);
  assert.ok(real.now() instanceof Date);
  assert.equal(typeof real.dirty(), "boolean");
  // An ordinary signed Windows program.
  const info = real.inspect(process.env.SystemRoot + "\\explorer.exe");
  assert.match(info.publisher, /Microsoft/);
  assert.ok(info.version);
});
