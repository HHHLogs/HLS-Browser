import { link, open, rename, unlink } from "node:fs/promises";
import path from "node:path";

export type Transfer = {
  id: string;
  name: string;
  status: "progressing" | "paused" | "completed" | "cancelled" | "interrupted";
  received: number;
  total: number;
  path: string;
  host?: string;
  started?: number;
  speed?: number;
};
export function active(t: Transfer) {
  return t.status === "paused" || t.status === "progressing";
}
export function summary(items: Transfer[]) {
  const running = items.filter(active);
  const known = running.length > 0 && running.every((t) => t.total > 0);
  const total = running.reduce((sum, t) => sum + t.total, 0);
  const received = running.reduce((sum, t) => sum + t.received, 0);
  return {
    count: running.length,
    progress: known ? Math.min(1, Math.max(0, received / total)) : null,
    paused: running.length > 0 && running.every((t) => t.status === "paused"),
  };
}

const code = (e: unknown) => (e as NodeJS.ErrnoException).code;

// Reserve a free name with an empty file, then replace that reservation.
// Used where hard links are unavailable (FAT32, exFAT, some network folders).
async function reserveAndMove(source: string, dest: string) {
  await (await open(dest, "wx")).close();
  try {
    await rename(source, dest);
  } catch (e) {
    await unlink(dest).catch(() => {});
    throw e;
  }
}

// Automatic downloads start at an unpredictable name. Claim the final name
// atomically without overwriting an existing file or racing a second transfer.
// Both ways keep the original file, including its Mark of the Web. If the
// folder refuses every way, the finished file stays under its staged name.
export async function publishDownload(source: string, name: string) {
  const { name: base, ext } = path.parse(name);
  let links = true;
  for (let i = 0; i < 1000; i++) {
    const dest = path.join(
      path.dirname(source),
      i === 0 ? name : base + " (" + i + ")" + ext,
    );
    if (links)
      try {
        await link(source, dest);
        await unlink(source).catch(() => {});
        return dest;
      } catch (e) {
        if (code(e) === "EEXIST") continue;
        links = false;
      }
    try {
      await reserveAndMove(source, dest);
      return dest;
    } catch (e) {
      if (code(e) !== "EEXIST") return source;
    }
  }
  return source;
}
