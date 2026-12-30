// The secret key that signs updates: kept on this computer, never in the project.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { generateKeyPairSync, sign, verify } = require("node:crypto");
const load = () => import("../scripts/release-key.mjs");

const xor = (data) => Buffer.from(data.map((b) => b ^ 85));
const cipher = { protect: xor, unprotect: xor };
function folder(t) {
  const dir = fs.mkdtempSync(join(tmpdir(), "hls-key-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const pem = () =>
  generateKeyPairSync("ed25519").privateKey.export({
    type: "pkcs8",
    format: "pem",
  });

test("the key is kept encrypted and comes back the same", async (t) => {
  const { KeyStore, publicPart } = await load();
  const dir = join(folder(t), "new");
  const store = new KeyStore(dir, cipher);
  assert.equal(store.load(), null);
  const key = pem();
  store.save(key);
  const [file] = fs.readdirSync(dir);
  assert.doesNotMatch(fs.readFileSync(join(dir, file), "latin1"), /PRIVATE/);
  assert.equal(new KeyStore(dir, cipher).load(), key);
  const text = Buffer.from("payload");
  assert.ok(
    verify(null, text, publicPart(key), sign(null, text, store.load())),
  );
});
test("a replaced key is not lost: the previous one stays next to it", async (t) => {
  const { KeyStore } = await load();
  const dir = folder(t);
  const store = new KeyStore(dir, cipher);
  const [first, second] = [pem(), pem()];
  store.save(first);
  store.save(first);
  assert.equal(fs.readdirSync(dir).length, 1);
  store.save(second);
  assert.equal(store.load(), second);
  const kept = fs.readdirSync(dir).filter((name) => /old/.test(name));
  assert.equal(kept.length, 1);
  assert.equal(xor(fs.readFileSync(join(dir, kept[0]))).toString(), first);
});
test("a key of another Windows account is explained in words", async (t) => {
  const { KeyStore } = await load();
  const dir = folder(t);
  new KeyStore(dir, cipher).save(pem());
  const foreign = {
    ...cipher,
    unprotect() {
      throw Error("0x8009000B");
    },
  };
  assert.throws(
    () => new KeyStore(dir, foreign).load(),
    /другой учётной записью/,
  );
});
test("only an Ed25519 private key is accepted", async (t) => {
  const { readKey } = await load();
  const dir = folder(t);
  const file = join(dir, "key.pem");
  const key = pem();
  fs.writeFileSync(file, key);
  assert.equal(readKey(file), key);
  fs.writeFileSync(file, "просто текст");
  assert.throws(() => readKey(file), /не ключ обновлений/);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  fs.writeFileSync(file, rsa.export({ type: "pkcs8", format: "pem" }));
  assert.throws(() => readKey(file), /не ключ обновлений/);
});
test("the browser learns the public part only", async (t) => {
  const { trusted, trust, publicPart, newKey } = await load();
  const root = folder(t);
  fs.mkdirSync(join(root, "src"));
  const file = join(root, "src/update-key.ts");
  fs.copyFileSync(join(__dirname, "../src/update-key.ts"), file);
  const key = newKey();
  assert.notEqual(trusted(root), publicPart(key));
  trust(root, publicPart(key));
  assert.equal(trusted(root), publicPart(key));
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /^\/\/ Public verification key/);
  assert.match(text, /export const updateKey = `-----BEGIN PUBLIC KEY-----/);
  assert.doesNotMatch(text, /PRIVATE/);
});
test("Windows itself encrypts and decrypts the key", async (t) => {
  if (process.platform !== "win32")
    return t.skip("Requires Windows PowerShell and Windows APIs");
  const { windowsCipher } = await load();
  const data = Buffer.from("секрет");
  const hidden = windowsCipher.protect(data);
  assert.ok(!hidden.includes(data));
  assert.deepEqual(windowsCipher.unprotect(hidden), data);
});
