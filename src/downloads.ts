import { app, shell, type DownloadItem, type Session } from "electron";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import path from "node:path";
import type { Profile } from "./settings";
import { safeFilename } from "./filenames";
import { active, publishDownload, summary, type Transfer } from "./transfer";
export class Downloads {
  private live = new Map<string, DownloadItem>();
  constructor(
    s: Session,
    private profile: Profile,
    private update: () => void,
    private shield: import("./shield").Shield,
    private warning: () => void,
  ) {
    s.on("will-download", (event, item) => {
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
      this.live.set(id, item);
      update();
      let last = 0;
      const report = () => {
        t.received = item.getReceivedBytes();
        t.total = item.getTotalBytes();
      };
      item.on("updated", (_, state) => {
        report();
        t.status =
          item.isPaused() || state === "interrupted" ? "paused" : "progressing";
        t.speed = t.status === "paused" ? 0 : item.getCurrentBytesPerSecond();
        if (Date.now() - last > 300) {
          last = Date.now();
          update();
        }
      });
      item.once("done", async (_, status) => {
        report();
        this.live.delete(id);
        delete t.speed;
        const saved = item.getSavePath();
        if (status === "completed" && saved) {
          t.path = ask ? saved : await publishDownload(saved, name);
          t.name = path.basename(t.path);
        }
        t.status = status;
        let finished = 0;
        profile.transfers = profile.transfers.filter(
          (row) => active(row) || ++finished <= 1000,
        );
        update();
      });
    });
  }
  list() {
    return this.profile.transfers.map(({ path, ...item }) => item);
  }
  get summary() {
    return summary(this.profile.transfers);
  }
  clearFinished() {
    this.profile.transfers = this.profile.transfers.filter(active);
    this.update();
  }
  async act(id: string, action: string) {
    const item = this.live.get(id);
    const t = this.profile.transfers.find((t) => t.id === id);
    if (!t) return;
    if (item) {
      if (action === "cancel") item.cancel();
      if (action === "pause") {
        item.pause();
        t.status = "paused";
        t.speed = 0;
      }
      if (action === "resume") {
        if (!item.canResume() && !item.isPaused())
          return "Не удалось возобновить загрузку";
        item.resume();
        t.status = "progressing";
      }
    } else if (!active(t)) {
      if (action === "show" && t.status === "completed" && t.path) {
        try {
          await access(t.path);
          shell.showItemInFolder(t.path);
        } catch {
          return "Файл перемещён или удалён";
        }
      }
      if (action === "remove")
        this.profile.transfers = this.profile.transfers.filter((x) => x !== t);
    }
    this.update();
  }
  dispose() {
    for (const item of this.live.values()) item.cancel();
  }
}
