import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { ListStore } from "./list-updates";
import { workerFolder } from "./storage";

const maximum = 16 * 1024 ** 2;

export class ListFolder implements ListStore {
  constructor(private folder: string) {}
  async read(name: string): Promise<Uint8Array | undefined> {
    try {
      return await readFile(path.join(this.folder, name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }
  async write(name: string, data: Uint8Array) {
    await mkdir(this.folder, { recursive: true });
    const file = path.join(this.folder, name),
      part = file + "." + randomUUID() + ".tmp";
    try {
      await writeFile(part, data, { mode: 0o600, flush: true });
      await rename(part, file);
    } finally {
      await rm(part, { force: true });
    }
  }
}

// Outside every browsing session: no cookies, no referrer, no redirects.
export async function download(
  url: string,
  signal: AbortSignal,
  limit = maximum,
) {
  const reply = await fetch(url, {
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (reply.status !== 200 || !reply.body) {
    await reply.body?.cancel();
    throw Error("The list is unavailable: " + reply.status);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of reply.body) {
    size += part.length;
    if (size > limit) throw Error("The list is too large");
    parts.push(part);
  }
  return Buffer.concat(parts).toString("utf8");
}

export function compileApart(texts: string[]) {
  return new Promise<Uint8Array>((resolve, reject) => {
    const worker = new Worker(path.join(workerFolder(), "list-worker.js"), {
      workerData: texts,
    });
    worker.once("message", resolve);
    worker.once("error", reject);
    // After an answer this changes nothing.
    worker.once("exit", () => reject(Error("The worker stopped")));
  });
}
