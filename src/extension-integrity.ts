import { createHash } from "node:crypto";
import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";

// Hash names, lengths and content in deterministic order. Reapply import limits
// on every load, before handing the directory to Chromium.
export async function extensionDigest(root: string, signal?: AbortSignal) {
  const hash = createHash("sha256");
  let left = 128 * 1024 * 1024,
    count = 5000;
  async function visit(name: string, depth: number) {
    signal?.throwIfAborted();
    if (depth > 32 || --count < 0) throw Error("Extension limits exceeded");
    const file = path.join(root, name);
    const info = await lstat(file);
    if (info.isDirectory()) {
      for (const child of (await readdir(file)).sort())
        await visit(name ? name + "/" + child : child, depth + 1);
    } else if (info.isFile() && (left -= info.size) >= 0) {
      const bytes = await readFile(file, { signal });
      if (bytes.length !== info.size) throw Error("File changed");
      hash.update(JSON.stringify([name, bytes.length])).update(bytes);
    } else throw Error("Unsafe extension entry");
  }
  await visit("", 0);
  return hash.digest("hex");
}
