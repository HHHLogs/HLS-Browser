import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";

// Turns text into a form that only this Windows user can read back. The label
// says what the text is, so that one record cannot take the place of another.
export interface TextSeal {
  seal(text: string, label: string): string;
  // Throws SyntaxError when the text is damaged or belongs to another key.
  open(sealed: string, label: string): string;
  // The same name always gives the same mark, the mark never gives the name.
  mark(name: string): string;
}
const prefix = "s1.";
export const isSealed = (text: string) => text.startsWith(prefix);

// AES-256-GCM: 12 bytes of a fresh start, 16 bytes of proof, then the text.
export class Sealed implements TextSeal {
  private key: Buffer;
  constructor(key: Uint8Array) {
    if (key.length !== 32) throw Error("A key of 32 bytes is required");
    this.key = Buffer.from(key);
  }
  seal(text: string, label: string) {
    const start = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, start);
    cipher.setAAD(Buffer.from(label));
    const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    const all = Buffer.concat([start, cipher.getAuthTag(), body]);
    return prefix + all.toString("base64");
  }
  open(sealed: string, label: string) {
    const all = Buffer.from(sealed.slice(prefix.length), "base64");
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        all.subarray(0, 12),
        { authTagLength: 16 },
      );
      decipher.setAAD(Buffer.from(label));
      decipher.setAuthTag(all.subarray(12, 28));
      return (
        decipher.update(all.subarray(28), undefined, "utf8") +
        decipher.final("utf8")
      );
    } catch {
      throw new SyntaxError("The record cannot be opened");
    }
  }
  mark(name: string) {
    return createHmac("sha256", this.key).update(name).digest("base64url");
  }
}
