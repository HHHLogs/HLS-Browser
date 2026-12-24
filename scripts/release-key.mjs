// The secret key that signs updates. The browser accepts only what is signed
// with it. Kept outside the project, encrypted for this Windows account.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
} from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { powershell } from "./package-tools.mjs";

/**
 * @typedef {object} Cipher
 * @property {(data: Buffer) => Buffer} protect
 * @property {(data: Buffer) => Buffer} unprotect
 */

const convert = (verb) => (data) =>
  Buffer.from(
    powershell(
      "Add-Type -AssemblyName System.Security;" +
        "[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::" +
        verb +
        "([Convert]::FromBase64String($env:HLS_DATA), $null, 'CurrentUser'))",
      { HLS_DATA: data.toString("base64") },
      "Windows не обработала ключ.",
    ).toString(),
    "base64",
  );
/** DPAPI: only the same Windows account on the same computer can decrypt. @type {Cipher} */
export const windowsCipher = {
  protect: convert("Protect"),
  unprotect: convert("Unprotect"),
};

export class KeyStore {
  /** @param {string} folder @param {Cipher} cipher */
  constructor(folder, cipher) {
    this.folder = folder;
    this.file = path.join(folder, "update-key.bin");
    this.cipher = cipher;
  }
  /** @returns {string|null} the private key in PEM */
  load() {
    if (!existsSync(this.file)) return null;
    try {
      return this.cipher.unprotect(readFileSync(this.file)).toString();
    } catch {
      throw Error(
        "Ключ обновлений сохранён под другой учётной записью Windows и здесь не открывается. Войдите под прежней записью или уберите файл " +
          this.file +
          " и выберите копию ключа.",
      );
    }
  }
  save(pem) {
    mkdirSync(this.folder, { recursive: true });
    if (existsSync(this.file)) {
      if (this.load() === pem) return;
      renameSync(
        this.file,
        path.join(this.folder, "update-key-old-" + Date.now() + ".bin"),
      );
    }
    writeFileSync(this.file, this.cipher.protect(Buffer.from(pem)));
  }
}

export const newKey = () =>
  generateKeyPairSync("ed25519").privateKey.export({
    type: "pkcs8",
    format: "pem",
  });
/** Reads a key chosen by the owner. */
export function readKey(file) {
  const pem = readFileSync(file, "utf8");
  let type;
  try {
    type = createPrivateKey(pem).asymmetricKeyType;
  } catch {}
  if (type !== "ed25519")
    throw Error(
      "Это не ключ обновлений: " + file + ". Нужен файл с расширением .pem.",
    );
  return pem;
}
export const publicPart = (pem) =>
  createPublicKey(pem).export({ type: "spki", format: "pem" });

const embedded = (root) => path.join(root, "src/update-key.ts");
const block = /-----BEGIN PUBLIC KEY-----[^`]+/;
/** The public key built into the browser. */
export const trusted = (root) =>
  readFileSync(embedded(root), "utf8").match(block)[0].replaceAll("\r\n", "\n");
export function trust(root, publicPem) {
  const text = readFileSync(embedded(root), "utf8");
  writeFileSync(
    embedded(root),
    text.replace(block, () => publicPem),
  );
}
