import { app, shell, type DownloadItem, type Session } from "electron";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import type { Profile } from "./settings";
import { safeFilename } from "./filenames";
import { active, publishDownload, summary, type Transfer } from "./transfer";
export class Downloads {
  private running = new Map<
    string,
    { item: DownloadItem; owner: number; row: Transfer }
  >();
  private observers = new Set<
    (startedBy?: number, progressOnly?: boolean) => void
  >();
  subscribe(
    handler: (startedBy?: number, progressOnly?: boolean) => void,
    visible: boolean,
  ) {
    if (visible) this.observers.add(handler);
    else this.observers.delete(handler);
    if (!this.observers.size) {
      clearTimeout(this.pending);
      this.pending = undefined;
    }
  }
  private receivedThisSession = false;
  private nextReport = 0;
  private pending?: NodeJS.Timeout;

  // One coalesced UI update across concurrent transfers. An ordinary byte
  // counter change doesn't schedule a database transaction.
  private report(persist: boolean, startedBy?: number) {
    if (persist) this.profile.schedule("downloads");
    if (!this.observers.size) return;
    const now = performance.now();
    if (!persist && now < this.nextReport) {
      this.pending ??= setTimeout(
        () => {
          this.pending = undefined;
          this.report(false);
        },
        Math.ceil(this.nextReport - now),
      );
      return;
    }
    clearTimeout(this.pending);
    this.pending = undefined;
    this.nextReport = now + 400;
    for (const notify of this.observers) notify(startedBy, !persist);
  }
  protects(page: number) {
    for (const { owner } of this.running.values())
      if (!owner || owner === page) return true;
    return false;
  }
  constructor(
    s: Session,
    private profile: Profile,
    private shield: import("./shield").Shield,
    private warning: () => void,
    private settled: (owner: number) => void = () => {},
  ) {
    s.on("will-download", (event, item, source) => {
      if (this.shield.download([...item.getURLChain(), item.getURL()])) {
        event.preventDefault();
        this.warning();
        return;
      }
      const id = randomUUID();
      const { directory, ask } = profile.settings;
      const dir = directory || app.getPath("downloads");
      const name = safeFilename(path.basename(item.getFilename()));
      if (ask) item.setSaveDialogOptions({ defaultPath: path.join(dir, name) });
      else item.setSavePath(path.join(dir, id + "-" + name));
      const t: Transfer = {
        id,
        name,
        status: "progressing",
        received: 0,
        total: item.getTotalBytes(),
        path: "",
        host: URL.parse(item.getURL())?.hostname,
        started: Date.now(),
      };
      profile.transfers.unshift(t);
      const owner = source?.id ?? 0;
      this.running.set(id, { item, owner, row: t });
      let announce = ask;
      this.report(true, ask ? undefined : owner);
      const report = () => {
        t.received = item.getReceivedBytes();
        t.total = item.getTotalBytes();
      };
      item.on("updated", (_, state) => {
        report();
        t.status =
          item.isPaused() || state === "interrupted" ? "paused" : "progressing";
        t.speed = t.status === "paused" ? 0 : item.getCurrentBytesPerSecond();
        if (announce && item.getSavePath()) {
          announce = false;
          this.report(true, owner);
        } else this.report(false);
      });
      item.once("done", async (_, status) => {
        report();
        // The native item is no longer usable while the final file is published.
        this.running.delete(id);
        delete t.speed;
        const saved = item.getSavePath();
        if (status === "completed" && saved) {
          t.path = ask ? saved : await publishDownload(saved, name);
          t.name = path.basename(t.path);
        }
        t.status = status;
        if (!announce || status !== "cancelled")
          this.receivedThisSession = true;
        this.settled(owner);
        let finished = 0;
        profile.transfers = profile.transfers.filter(
          (row) => active(row) || ++finished <= 1000,
        );
        this.report(
          true,
          announce && status === "completed" ? owner : undefined,
        );
      });
    });
  }
  list() {
    return this.profile.transfers.map(({ path, ...item }) => item);
  }
  progress() {
    return Array.from(
      this.running.values(),
      ({ row: { path, ...item } }) => item,
    );
  }
  recent() {
    const activeRows: Omit<Transfer, "path">[] = [];
    // Iteration order is the start order. Copy only the visible rows.
    let skip = this.running.size - 4;
    for (const { row } of this.running.values()) {
      if (skip-- > 0) continue;
      const { path, ...rest } = row;
      activeRows.unshift(rest);
    }
    for (const item of this.profile.transfers) {
      if (activeRows.length === 4) break;
      if (!active(item)) {
        const { path, ...rest } = item;
        activeRows.push(rest);
      }
    }
    return activeRows;
  }
  get summary() {
    const running = Array.from(this.running.values(), (entry) => entry.row);
    const solo = running.length === 1 ? running[0] : undefined;
    return {
      ...summary(running),
      recent: this.receivedThisSession && this.profile.transfers.length > 0,
      timing: solo
        ? { received: solo.received, total: solo.total, speed: solo.speed }
        : undefined,
    };
  }
  clearFinished() {
    this.profile.transfers = this.profile.transfers.filter(active);
    this.report(true);
  }
  async act(id: string, action: string) {
    const entry = this.running.get(id);
    const item = entry?.item;
    const t = entry?.row ?? this.profile.transfers.find((t) => t.id === id);
    if (!t) return;
    if (item) {
      if (action === "cancel") {
        item.cancel(); // The done event reports the final state.
        return;
      }
      if (action === "pause" && t.status === "progressing") {
        item.pause();
        t.status = "paused";
        t.speed = 0;
      } else if (action === "resume" && t.status === "paused") {
        if (!item.canResume() && !item.isPaused())
          return "Не удалось возобновить загрузку";
        item.resume();
        t.status = "progressing";
      } else return;
    } else if (!active(t)) {
      if (action === "show" && t.status === "completed" && t.path) {
        try {
          await access(t.path);
          shell.showItemInFolder(t.path);
        } catch {
          return "Файл перемещён или удалён";
        }
      }
      if (action !== "remove") return;
      this.profile.transfers = this.profile.transfers.filter((x) => x !== t);
    } else return;
    this.report(true);
  }
  dispose() {
    clearTimeout(this.pending);
    this.observers.clear();
    for (const { item } of this.running.values()) item.cancel();
  }
}
