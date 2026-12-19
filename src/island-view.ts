import { WebContentsView, type BrowserWindow } from "electron";
import path from "node:path";
import type { Settings } from "./settings";

// A page is a native view above the shell. Mount only the overlapping strip
// above that view. It is a separate sandbox and never injects code in a site.
export class IslandView {
  private layer?: WebContentsView;
  private parent?: WebContentsView;
  private ready = false;
  private last = "";
  private retire?: NodeJS.Timeout;
  constructor(
    private win: BrowserWindow,
    private pick: (id: string) => void,
  ) {}
  private create() {
    const view = (this.layer = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, "island-preload.js"),
      },
    }));
    view.setBackgroundColor("#00000000");
    const w = view.webContents;

    w.setWindowOpenHandler(() => ({ action: "deny" }));
    w.on("will-navigate", (event) => event.preventDefault());
    w.ipc.on("island-action", (event, id) => {
      if (
        view === this.layer &&
        this.parent &&
        event.senderFrame === w.mainFrame &&
        [
          "history",
          "downloads",
          "bookmarks",
          "settings",
          "menu",
          "overview",
          "home",
          "connect",
          "themes",
        ].includes(id)
      )
        this.pick(id);
    });
    w.on("render-process-gone", () => {
      if (view === this.layer) this.dispose();
    });
    w.on("dom-ready", () => {
      if (view !== this.layer) return;
      this.ready = true;
      if (this.last) w.send("paint", JSON.parse(this.last));
    });
    void w
      .loadFile(path.join(__dirname, "../ui/generated/island.html"))
      .catch(() => {
        if (view === this.layer) this.dispose();
      });
    return view;
  }
  sync(
    guest: WebContentsView | undefined,
    settings: Settings,
    offset: number,
    total: number,
  ) {
    if (!guest || (settings.collapsed && !this.parent)) {
      this.detach();
      return;
    }
    const view = this.layer ?? this.create();
    const height = Math.min(total - 52, 64 + (settings.home ? 9 : 8) * 43);
    const config = {
      height,
      offset: offset - 45,
      home: settings.home,
      language: settings.language,
      theme: settings.nightModeEnabled ? "night" : settings.theme,
      turbo: settings.turboMode,
      accent: settings.accent,
      collapsed: settings.collapsed,
    };
    if (this.parent !== guest) {
      this.detach();
      this.parent = guest;
      this.win.contentView.addChildView(view, 1);
    }
    if (!config.collapsed) {
      clearTimeout(this.retire);
      this.retire = undefined;
    } else if (!this.retire) {
      this.retire = setTimeout(
        () => {
          this.retire = undefined;
          this.detach();
        },
        config.turbo ? 0 : 610,
      );
    }
    const data = JSON.stringify(config);
    if (data === this.last) return;
    this.last = data;
    view.setBounds({
      x: 8,
      y: offset,
      width: 48,
      height: Math.max(1, height - config.offset - 8),
    });
    if (this.ready) view.webContents.send("paint", config);
  }
  private detach() {
    if (!this.parent || !this.layer) return;
    if (!this.win.isDestroyed())
      this.win.contentView.removeChildView(this.layer);
    this.parent = undefined;
    this.last = "";
    clearTimeout(this.retire);
    this.retire = setTimeout(() => this.dispose(), 5000);
  }
  dispose() {
    this.detach();
    clearTimeout(this.retire);
    this.retire = undefined;
    const view = this.layer;
    this.layer = undefined;
    this.ready = false;
    if (view?.webContents && !view.webContents.isDestroyed())
      view.webContents.close();
  }
}
