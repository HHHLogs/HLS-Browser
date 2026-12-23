import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt,
} from "node:crypto";

// Closes bytes with a password that the user remembers.
export interface PasswordBox {
  seal(plain: Buffer, password: string): Promise<Buffer>;
  // Throws "master" for an impossible password, "invalid" for another file and
  // an error of the cipher for a wrong password or a damaged file.
  open(closed: Buffer, password: string): Promise<Buffer>;
}

export function derive(password: string, salt: Buffer) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 512
  )
    throw Error("master");
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (e, b) => (e ? reject(e) : resolve(b)),
    ),
  );
}

// The mark, 16 bytes of salt, 12 of nonce, 16 of the tag and the content.
export class FileBox implements PasswordBox {
  private readonly mark: Buffer;
  constructor(
    mark: string,
    private readonly largest: number,
  ) {
    this.mark = Buffer.from(mark);
  }
  async seal(plain: Buffer, password: string) {
    if (plain.length > this.largest) throw Error("invalid");
    const salt = randomBytes(16),
      nonce = randomBytes(12);
    const key = await derive(password, salt);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    key.fill(0);
    cipher.setAAD(this.mark);
    const content = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([
      this.mark,
      salt,
      nonce,
      cipher.getAuthTag(),
      content,
    ]);
  }
  async open(closed: Buffer, password: string) {
    const start = this.mark.length,
      at = start + 44;
    if (
      closed.length < at ||
      closed.length - at > this.largest ||
      !closed.subarray(0, start).equals(this.mark)
    )
      throw Error("invalid");
    const key = await derive(password, closed.subarray(start, start + 16));
    const cipher = createDecipheriv(
      "aes-256-gcm",
      key,
      closed.subarray(start + 16, start + 28),
    );
    key.fill(0);
    cipher.setAAD(this.mark);
    cipher.setAuthTag(closed.subarray(start + 28, at));
    return Buffer.concat([cipher.update(closed.subarray(at)), cipher.final()]);
  }
}
