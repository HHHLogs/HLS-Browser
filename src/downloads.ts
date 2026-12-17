import { app, shell, type DownloadItem, type Session } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Profile } from "./settings";
export type Transfer = {
  id: string;
  name: string;
  status: string;
  received: number;
  total: number;
  path: string;
};
export class Downloads {
  private live = new Map<string, DownloadItem>();
  constructor(
    s: Session,
    private profile: Profile,
    private update: () => void,
  ) {
    s.on("will-download", (_, item) => {
      const id = randomUUID();
      const { directory, ask } = profile.settings;
      const dir = directory || app.getPath("downloads");
      const name =
        path
          .basename(item.getFilename())
          .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_") || "download";
      if (ask) item.setSaveDialogOptions({ defaultPath: path.join(dir, name) });
      else item.setSavePath(path.join(dir, id.slice(0, 8) + "-" + name));
      const t: Transfer = {
        id,
        name,
        status: "progressing",
        received: 0,
        total: item.getTotalBytes(),
        path: "",
      };
      profile.transfers.unshift(t);
      this.live.set(id, item);
      update();
      let last = 0;
      item.on("updated", () => {
        t.received = item.getReceivedBytes();
        t.total = item.getTotalBytes();
        t.status = item.isPaused() ? "paused" : "progressing";
        if (Date.now() - last > 300) {
          last = Date.now();
          update();
        }
      });
      item.once("done", (_, status) => {
        t.status = status;
        t.path = item.getSavePath();
        t.received = item.getReceivedBytes();
        this.live.delete(id);
        update();
      });
    });
  }
  act(id: string, action: string) {
    const item = this.live.get(id);
    const t = this.profile.transfers.find((t) => t.id === id);
    if (!t) return;
    if (item) {
      if (action === "cancel") item.cancel();
      if (action === "pause") {
        item.pause();
        t.status = "paused";
      }
      if (action === "resume" && item.canResume()) {
        item.resume();
        t.status = "progressing";
      }
    } else {
      if (action === "show" && t.status === "completed" && t.path)
        shell.showItemInFolder(t.path);
      if (action === "remove")
        this.profile.transfers = this.profile.transfers.filter((x) => x !== t);
    }
    this.update();
  }
  dispose() {
    for (const item of this.live.values()) item.cancel();
  }
}
