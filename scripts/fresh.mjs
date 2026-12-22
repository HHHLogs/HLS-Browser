// Skips work whose sources have not changed since the last successful run.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";

export async function fresh(stamp, inputs, outputs, work) {
  const hash = createHash("sha256");
  for (const file of inputs) hash.update(file).update(await readFile(file));
  const now = hash.digest("hex");
  const before = await readFile(stamp, "utf8").catch(() => "");
  if (before === now && outputs.every((file) => existsSync(file))) return false;
  await work();
  await writeFile(stamp, now);
  return true;
}
