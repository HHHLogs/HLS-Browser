const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { spawnSync } = require("node:child_process");
const { createHash, generateKeyPairSync, sign } = require("node:crypto");

const load = () => import("../scripts/server-package.mjs");
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const key = publicKey.export({ type: "spki", format: "pem" });
const sha = (data) => createHash("sha256").update(data).digest("hex");
const manifest = (release, by = privateKey) => {
  const payload = JSON.stringify(release);
  const signature = sign(null, Buffer.from(payload), by).toString("base64");
  return Buffer.from(JSON.stringify({ payload, signature }));
};

// A small project: the real page and server files, invented installers.
function project(t, { published = "installer of 0.1.6", change = {} } = {}) {
  const root = fs.mkdtempSync(join(tmpdir(), "hls-package-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(join(__dirname, "../deploy"), join(root, "deploy"), {
    recursive: true,
  });
  fs.mkdirSync(join(root, "src"));
  fs.writeFileSync(join(root, "src/update-key.ts"), "`" + key + "`");
  fs.writeFileSync(join(root, "package.json"), '{"version":"0.1.7-alpha"}');
  const data = Buffer.from(published);
  const release = {
    target: "win32-x64",
    version: "0.1.6-alpha",
    size: data.length,
    sha256: sha(data),
    ...change,
  };
  const name = "build-" + sha(data).slice(0, 12) + ".part";
  const files = {
    "update.json": manifest(release),
    [name + "00"]: data.subarray(0, 5),
    [name + "01"]: data.subarray(5),
    "build-000000000000.part00": Buffer.from("old"),
  };
  const lines = [];
  const tools = {
    git([command, ...rest]) {
      if (command === "fetch") return Buffer.alloc(0);
      if (command === "ls-tree")
        return Buffer.from(Object.keys(files).reverse().join("\n"));
      return files[rest.at(-1).split(":")[1]];
    },
    zip: (from, to) => fs.writeFileSync(to, fs.readdirSync(from).join()),
    log: (line) => lines.push(line),
    // As with the real releases: 0.1.6 was not signed.
    publisher: (file) =>
      fs.readFileSync(file, "utf8").includes("unsigned") ||
      fs.readFileSync(file).equals(data)
        ? ""
        : "Рога & <Копыта>",
  };
  return { root, tools, files, lines, data };
}
const local = (root, text, age = 0) => {
  const program = join(root, "release/HLS Browser-win32-x64/HLS Browser.exe");
  fs.mkdirSync(join(program, ".."), { recursive: true });
  fs.writeFileSync(program, "program");
  const file = join(root, "release/HLS-Browser-Setup-x64.exe");
  fs.writeFileSync(file, text);
  // Set both: the clock of the disk is finer than Date.now().
  const now = Date.now() / 1000;
  fs.utimesSync(program, now - 60, now - 60);
  fs.utimesSync(file, now - age, now - age);
};

test("the page shows only what the offered version can do", async () => {
  const { fill } = await load();
  const page =
    "a<!--since 0.1.7-->new<!--/since--><!--until 0.1.7-->old<!--/until--> {{version}}";
  assert.equal(fill(page, { version: "0.1.6 Alpha" }), "aold 0.1.6 Alpha");
  assert.equal(fill(page, { version: "0.1.7 Alpha" }), "anew 0.1.7 Alpha");
  assert.equal(fill(page, { version: "0.2.0" }), "anew 0.2.0");
  assert.throws(() => fill("{{typo}}", { version: "1.0.0" }), /typo/);
  assert.throws(
    () => fill("<!--since 0.1.7-->x", { version: "1.0.0" }),
    /since/,
  );
});
test("versions are compared as numbers", async () => {
  const { newer } = await load();
  assert.equal(newer("0.1.10-alpha", "0.1.9-alpha"), true);
  assert.equal(newer("0.1.7-alpha", "0.1.7-alpha"), false);
  assert.equal(newer("0.1.6", "0.2.0"), false);
});
test("only a release signed by the project is accepted", async () => {
  const { readManifest } = await load();
  const release = { version: "1.0.0" };
  assert.deepEqual(readManifest(manifest(release), key), release);
  const stranger = generateKeyPairSync("ed25519").privateKey;
  assert.throws(
    () => readManifest(manifest(release, stranger), key),
    /Подпись/,
  );
});
test("the published installer becomes a complete site", async (t) => {
  const { pack } = await load();
  const { root, tools, data } = project(t);
  const result = await pack(root, tools);
  assert.equal(result.version, "0.1.6 Alpha");
  assert.equal(result.file, join(root, "release", "HLS-Site-server.zip"));
  const www = join(root, "release/server-site/www");
  const installer =
    "download/" + sha(data).slice(0, 12) + "/HLS-Browser-Setup-x64.exe";
  assert.deepEqual(fs.readFileSync(join(www, installer)), data);
  assert.equal(
    fs.readFileSync(join(www, "SHA256.txt"), "utf8"),
    sha(data) + "  HLS-Browser-Setup-x64.exe\n",
  );
  const html = fs.readFileSync(join(www, "index.html"), "utf8");
  assert.equal(
    html.match(new RegExp('href="' + installer + '"', "g")).length,
    2,
  );
  assert.ok(html.includes(sha(data)) && html.includes("0.1.6 Alpha"));
  assert.doesNotMatch(html, /{{|<!--|Яндекс/, "0.1.6 cannot move from Yandex");
});
test("every file the pages mention is in the package", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  await pack(root, tools);
  const www = join(root, "release/server-site/www");
  for (const page of ["index.html", "404.html", "style.css"]) {
    const text = fs.readFileSync(join(www, page), "utf8");
    const links = [
      ...text.matchAll(/(?:href|src)="([^"]+)"|url\(([^)]+)\)/g),
    ].map((m) => (m[1] ?? m[2]).replace(/^\//, ""));
    for (const link of links) {
      if (/^https:/.test(link)) continue;
      const [file, id] = link.split("#");
      const target = join(www, file || "index.html");
      assert.ok(fs.existsSync(target), page + ": " + link);
      if (id)
        assert.match(
          fs.readFileSync(file ? target : join(www, page), "utf8"),
          new RegExp('id="' + id + '"'),
          link,
        );
    }
  }
});
test("Windows can read the server files", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  await pack(root, tools);
  const site = join(root, "release/server-site");
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  for (const [file, marked] of [
    ["server.bat", false],
    ["Как установить.txt", true],
    ["scripts/server-setup.ps1", true],
  ]) {
    const raw = fs.readFileSync(join(site, file));
    assert.equal(raw.subarray(0, 3).equals(bom), marked, file);
    assert.doesNotMatch(raw.toString("utf8"), /[^\r]\n/, file);
    assert.doesNotMatch(raw.toString("utf8").slice(1), /\uFEFF/, file);
  }
});
test("a newer installer built here goes before the published one", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  local(root, "installer of 0.1.7");
  const { version } = await pack(root, tools);
  assert.equal(version, "0.1.7 Alpha");
  const html = fs.readFileSync(
    join(root, "release/server-site/www/index.html"),
    "utf8",
  );
  assert.match(html, /Яндекс/);
  assert.ok(html.includes(sha("installer of 0.1.7")));
});
test("the page names the publisher Windows will show", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  const page = () =>
    fs.readFileSync(join(root, "release/server-site/www/index.html"), "utf8");
  await pack(root, tools);
  assert.match(page(), /нет цифровой подписи/);
  assert.doesNotMatch(page(), /здател/);
  local(root, "installer of 0.1.7");
  await pack(root, tools);
  assert.doesNotMatch(page(), /нет цифровой подписи|{{|<!--/);
  assert.ok(page().includes("Рога &amp; &lt;Копыта&gt;"));
});
test("a small archive goes along, without the installer", async (t) => {
  const { pack } = await load();
  const { root, tools, data } = project(t);
  const contents = {};
  tools.zip = (from, to) => {
    contents[to] = fs.readdirSync(from, { recursive: true }).map(String);
    fs.writeFileSync(to, "");
  };
  const { file, update } = await pack(root, tools);
  assert.equal(update, join(root, "release", "HLS-Site-update.zip"));
  const setup = join(
    "www/download",
    sha(data).slice(0, 12),
    "HLS-Browser-Setup-x64.exe",
  );
  assert.ok(contents[file].includes(setup));
  assert.deepEqual(
    contents[file].filter((name) => !contents[update].includes(name)).sort(),
    [join("www/download"), join(setup, ".."), setup],
    "only the installer is missing",
  );
  assert.deepEqual(
    contents[update].filter((name) => !contents[file].includes(name)),
    [],
  );
  assert.ok(!fs.existsSync(join(root, "release/server-update")));
});
test("the pages, the menu and the helper name one address", async (t) => {
  const { pack, domain } = await load();
  const { root, tools } = project(t);
  await pack(root, tools);
  const read = (name) =>
    fs.readFileSync(join(root, "release/server-site", name), "utf8");
  assert.equal(domain, "hlsbrowser.site");
  assert.ok(read("www/index.html").includes(`href="https://${domain}/"`));
  assert.ok(read("scripts/server-setup.ps1").includes(`$Domain = '${domain}'`));
  for (const name of ["www/index.html", "server.bat"])
    assert.doesNotMatch(read(name), /robot-qlua/, name);
  for (const name of ["server.bat", "Как установить.txt"])
    assert.ok(read(name).includes("https://" + domain), name);
});
test("a new installer without a signature is not offered", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  local(root, "unsigned installer of 0.1.7");
  await assert.rejects(pack(root, tools), /не подписан[^]*пункт 9/);
});
test("an installer older than the program is not offered", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  local(root, "forgotten", 3600);
  await assert.rejects(pack(root, tools), /старее/);
});
test("an installer without the program next to it is accepted", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  local(root, "installer of 0.1.7");
  fs.rmSync(join(root, "release/HLS Browser-win32-x64"), { recursive: true });
  assert.equal((await pack(root, tools)).version, "0.1.7 Alpha");
});
test("a damaged release stops the build", async (t) => {
  const { pack } = await load();
  for (const change of [{ size: 1 }, { sha256: sha("other") }]) {
    const { root, tools } = project(t, { change });
    await assert.rejects(pack(root, tools), /повреждён/);
  }
});
test("without the network the saved release is used", async (t) => {
  const { pack } = await load();
  const { root, tools, lines } = project(t);
  const { git } = tools;
  tools.git = (args) => {
    if (args[0] === "fetch") throw Error("offline");
    return git(args);
  };
  await pack(root, tools);
  assert.ok(lines.some((l) => /GitHub/.test(l)));
});
test("a second build leaves nothing from the first", async (t) => {
  const { pack } = await load();
  const { root, tools } = project(t);
  await pack(root, tools);
  local(root, "installer of 0.1.7");
  await pack(root, tools);
  assert.deepEqual(
    fs.readdirSync(join(root, "release/server-site/www/download")),
    [sha("installer of 0.1.7").slice(0, 12)],
  );
});
test("the menu gets a readable answer and a log is written", async (t) => {
  const { build } = await load();
  const { root, tools } = project(t);
  const answer = await build(root, tools);
  assert.match(answer, /HLS-Site-server\.zip/);
  assert.match(answer, /HLS-Site-update\.zip/);
  assert.match(answer, /0\.1\.6 Alpha/);
  const [log] = fs.readdirSync(join(root, "release/logs"));
  assert.match(log, /^server-package-\d{4}-\d\d-\d\d\.log$/);
  const text = fs.readFileSync(join(root, "release/logs", log), "utf8");
  assert.match(text, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} INFO /);
  tools.zip = () => {
    throw Error("диск заполнен");
  };
  await assert.rejects(build(root, tools), /диск заполнен/);
  assert.match(
    fs.readFileSync(join(root, "release/logs", log), "utf8"),
    / ERROR .*диск заполнен/,
  );
});
test("the real check of a signature trusts only Windows", async (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const { tools } = await load();
  // Part of Windows, signed by Microsoft inside the file.
  const signed = join(
    process.env.SystemRoot,
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  assert.match(tools.publisher(signed), /^Microsoft/);
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-publisher-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const plain = join(dir, "it's [plain].exe");
  fs.writeFileSync(plain, "no signature");
  assert.equal(tools.publisher(plain), "");
});
test("real git and real zip work", async (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const { tools } = await load();
  const root = fs.mkdtempSync(join(tmpdir(), "hls-zip-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  assert.match(tools.git(["--version"]).toString(), /git version/);
  assert.throws(() => tools.git(["no-such-command"]), /git/);
  const from = join(root, "что внутри"),
    to = join(root, "a.zip");
  fs.mkdirSync(join(from, "scripts"), { recursive: true });
  fs.writeFileSync(join(from, "Как установить.txt"), "да");
  fs.writeFileSync(join(from, "scripts/a.ps1"), "1");
  fs.writeFileSync(to, "the old archive is replaced");
  tools.zip(from, to);
  // Not the tar of Git: it takes the letter of the disk for a computer.
  const tar = join(process.env.SystemRoot, "System32/tar.exe");
  const list = spawnSync(tar, ["-tf", to]);
  assert.equal(list.status, 0);
  assert.match(list.stdout.toString("latin1"), /scripts[\\/]a\.ps1/);
});
