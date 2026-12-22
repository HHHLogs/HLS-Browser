import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export type Level = "INFO" | "WARN" | "ERROR";
export interface Journal {
  write(level: Level, event: string, detail?: unknown): void;
}

// The journal explains failures. It must not tell which sites were open, so
// every address is removed whole, and long random strings are treated as keys.
export function redact(text: string, home = homedir()) {
  return text
    .replaceAll(home, "~")
    .replaceAll(home.replaceAll("\\", "/"), "~")
    .replace(/\bfile:\/\/\S*?(?=[\w.-]+:\d+:\d+)/g, "")
    .replace(/\b[a-z][\w+.-]{1,30}:\/\/[^\s'"<>]*/gi, "<адрес>")
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, "<ключ>")
    .replace(/[\r\n]+\s*/g, " | ")
    .slice(0, 4000);
}
function describe(detail: unknown) {
  if (detail === undefined) return "";
  if (detail instanceof Error) return ": " + (detail.stack || detail.message);
  if (typeof detail === "string") return ": " + detail;
  try {
    return ": " + JSON.stringify(detail);
  } catch {
    return ": " + String(detail);
  }
}
const two = (n: number) => String(n).padStart(2, "0");
const day = (t: Date) =>
  t.getFullYear() + "-" + two(t.getMonth() + 1) + "-" + two(t.getDate());

export class FileJournal implements Journal {
  private cleaned = "";
  constructor(
    readonly dir: string,
    private clock = () => new Date(),
    private limits = { days: 14, bytes: 2 * 1024 * 1024 },
  ) {}
  // Rare events only, written at once so that a crash cannot lose them.
  // A full or read-only disk must never disturb the browser itself.
  write(level: Level, event: string, detail?: unknown) {
    try {
      const now = this.clock(),
        today = day(now),
        file = path.join(this.dir, today + ".log");
      if (this.cleaned !== today) {
        mkdirSync(this.dir, { recursive: true });
        this.clean(now);
        this.cleaned = today;
      }
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
      if (size > this.limits.bytes) return;
      const time =
        [now.getHours(), now.getMinutes(), now.getSeconds()]
          .map(two)
          .join(":") +
        "." +
        String(now.getMilliseconds()).padStart(3, "0");
      appendFileSync(
        file,
        today +
          " " +
          time +
          " " +
          level.padEnd(5) +
          " " +
          redact(event + describe(detail)) +
          "\r\n",
      );
    } catch {}
  }
  private clean(now: Date) {
    const oldest = new Date(now);
    oldest.setDate(oldest.getDate() - this.limits.days);
    for (const name of readdirSync(this.dir))
      if (/^\d{4}-\d\d-\d\d\.log$/.test(name) && name < day(oldest))
        unlinkSync(path.join(this.dir, name));
  }
}

// Modules report failures through console. Keep that output and record it.
export function recordConsole(
  target: Pick<Console, "error" | "warn">,
  journal: Journal,
) {
  for (const [key, level] of [
    ["error", "ERROR"],
    ["warn", "WARN"],
  ] as const) {
    const original = target[key].bind(target);
    target[key] = (...args: unknown[]) => {
      original(...args);
      const [first, ...rest] = args;
      if (typeof first === "string")
        journal.write(level, first, rest.length > 1 ? rest : rest[0]);
      else journal.write(level, "Command failed", first);
    };
  }
}

type Emitter = {
  on(event: string, listener: (...args: any[]) => void): unknown;
};
export function recordProcesses(app: Emitter, journal: Journal) {
  app.on("render-process-gone", (_, _page, { reason, exitCode }) => {
    if (reason !== "clean-exit")
      journal.write("ERROR", "Page process ended", { reason, exitCode });
  });
  app.on("child-process-gone", (_, { type, reason, exitCode, name }) => {
    if (reason !== "clean-exit")
      journal.write("ERROR", "Service process ended", {
        type,
        reason,
        exitCode,
        name,
      });
  });
  app.on("web-contents-created", (_, page: Emitter) =>
    page.on("unresponsive", () =>
      journal.write("WARN", "Page stopped responding"),
    ),
  );
}
