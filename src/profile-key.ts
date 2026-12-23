import { randomBytes } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";

// The Windows protection of the current user, as Electron offers it.
export type SystemBox = {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(text: string): Promise<Buffer>;
  // Windows may ask to close the text again with a newer key of its own.
  decryptStringAsync(
    sealed: Buffer,
  ): Promise<{ result: string; shouldReEncrypt: boolean }>;
};
export interface KeyHolder {
  // Nothing when Windows cannot protect the key: the profile then stays open.
  obtain(): Promise<Uint8Array | undefined>;
}
const missing = (e: unknown) =>
  (e as NodeJS.ErrnoException).code === "ENOENT"
    ? undefined
    : Promise.reject(e);

// The key of the profile lies next to it, closed by Windows for this user.
export class ProfileKey implements KeyHolder {
  constructor(
    private file: string,
    private box: SystemBox,
  ) {}
  async obtain(): Promise<Uint8Array | undefined> {
    if (!(await this.box.isAsyncEncryptionAvailable())) return;
    const names = [this.file, this.file + ".bak"];
    const damaged: string[] = [];
    for (const name of names) {
      // A file that is busy now is an error: a new key would close the old
      // profile for good.
      const bytes = await readFile(name).catch(missing);
      if (!bytes) continue;
      const { key, stale } = await this.unwrap(bytes);
      if (key) {
        if (stale) for (const each of names) await this.put(each, key);
        else if (name !== this.file) await this.put(this.file, key);
        return key;
      }
      damaged.push(name);
    }
    for (const name of damaged)
      await rename(name, name.replace(/\.bak$/, "") + ".damaged-" + Date.now());
    const key = randomBytes(32);
    for (const name of names) await this.put(name, key);
    return key;
  }
  private async unwrap(bytes: Buffer) {
    try {
      const { result, shouldReEncrypt } =
        await this.box.decryptStringAsync(bytes);
      const key = Buffer.from(result, "base64");
      return key.length === 32 ? { key, stale: shouldReEncrypt } : {};
    } catch {
      return {};
    }
  }
  private async put(name: string, key: Buffer) {
    const closed = await this.box.encryptStringAsync(key.toString("base64"));
    await writeFile(name + ".tmp", closed, { mode: 0o600, flush: true });
    await rename(name + ".tmp", name);
  }
}
