import { link, unlink } from "node:fs/promises";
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

// Automatic downloads start at an unpredictable name. Claim the final name
// atomically without overwriting an existing file or racing a second transfer.
// Keep the original file (including OS security metadata) on other file systems.
export async function publishDownload(source: string, name: string) {
  const { name: base, ext } = path.parse(name);
  for (let i = 0; i < 1000; i++) {
    const dest = path.join(
      path.dirname(source),
      i === 0 ? name : base + " (" + i + ")" + ext,
    );
    try {
      await link(source, dest);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      return source;
    }
    await unlink(source).catch(() => {});
    return dest;
  }
  return source;
}
