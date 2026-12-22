import { dialog, type BrowserWindow, type WebContents } from "electron";

export class CrashBudget {
  private times: number[] = [];
  allow(now = Date.now()) {
    this.times = this.times.filter((t) => now - t < 60000);
    if (this.times.length >= 3) return false;
    this.times.push(now);
    return true;
  }
}

export function watchRenderer(
  win: BrowserWindow,
  w: WebContents,
  tr: (s: string) => string,
  current: () => boolean,
  restart: () => void,
  close: () => void,
) {
  let prompt = false;
  let epoch = 0;
  w.on("responsive", () => epoch++);
  w.on("render-process-gone", () => epoch++);
  w.on("unresponsive", async () => {
    if (prompt || win.isDestroyed() || !current()) return;
    const token = ++epoch;
    prompt = true;
    try {
      const { response } = await dialog.showMessageBox(win, {
        type: "warning",
        message: tr(
          "Интерфейс не отвечает. Несохранённые изменения могут быть потеряны.",
        ),
        buttons: [tr("Подождать"), tr("Перезапустить"), tr("Закрыть")],
        cancelId: 0,
        defaultId: 0,
      });
      if (token !== epoch || win.isDestroyed() || w.isDestroyed() || !current())
        return;
      if (response === 1) restart();
      if (response === 2) close();
    } catch {
      console.warn("Renderer recovery unavailable");
    } finally {
      prompt = false;
    }
  });
}
