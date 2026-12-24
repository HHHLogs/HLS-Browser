import { Tray, Menu } from "electron";
import path from "node:path";

export type TrayAction =
  "show" | "new" | "pixel" | "private" | "downloads" | "sleep" | "exit";

// System tray menus must work even with every BrowserWindow hidden.
export class BrowserTray {
  private icon?: Tray;
  constructor(private act: (action: TrayAction) => void) {}
  get available() {
    return !!this.icon && !this.icon.isDestroyed();
  }
  dispose() {
    this.icon?.destroy();
    this.icon = undefined;
  }
  configure(enabled: boolean, english: boolean, asleep: boolean) {
    if (!enabled) {
      this.dispose();
      return;
    }
    try {
      if (!this.available) {
        this.icon = new Tray(
          path.join(
            __dirname,
            "../ui/generated",
            process.platform === "win32" ? "app.ico" : "app.png",
          ),
        );
        this.icon.on("click", () => this.act("show"));
      }
      const item = (
        id: TrayAction,
        ru: string,
        en: string,
        enabled = true,
      ) => ({
        id,
        label: english ? en : ru,
        enabled,
        click: () => this.act(id),
      });
      const menu = Menu.buildFromTemplate([
        item("show", "Открыть HLS Browser", "Open HLS Browser"),
        item("new", "Новая вкладка", "New tab", !asleep),
        item(
          "pixel",
          "Pixel Mode (инкогнито)",
          "Pixel Mode (incognito)",
          !asleep,
        ),
        item("private", "Приватное окно", "Private window", !asleep),
        item("downloads", "Загрузки", "Downloads", !asleep),
        { type: "separator" },
        asleep
          ? item("sleep", "Разбудить браузер", "Wake browser")
          : item("sleep", "Усыпить браузер", "Put browser to sleep"),
        item("exit", "Выйти из HLS Browser", "Quit HLS Browser"),
      ]);
      this.icon!.setToolTip(
        asleep ? "HLS Browser · Deep Sleep" : "HLS Browser",
      );
      this.icon!.setContextMenu(menu);
    } catch (error) {
      this.dispose();
      console.error("Tray unavailable", error);
    }
  }
}
