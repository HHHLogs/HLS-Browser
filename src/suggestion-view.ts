import { BrowserWindow, WebContentsView } from "electron";
import path from "node:path";
import type { Suggestion } from "./suggestions";

// Native Chromium pages are above the shell. Attach a sandboxed list only
// while completing an address over a web page. Never resize or reload the page.
export class SuggestionView {
  private view?: WebContentsView;
  private loaded = false;
  private pending?: {
    rows: Suggestion[];
    token: number;
    theme: string;
    language: string;
    engine: string;
    selected: number;
  };
  private retire?: NodeJS.Timeout;
  private bounds?: Electron.Rectangle;
  constructor(private win: BrowserWindow) {}
  show(
    data: NonNullable<SuggestionView["pending"]>,
    left: number,
    width: number,
  ) {
    const [w, h] = this.win.getContentSize();
    if (!Number.isFinite(left) || !Number.isFinite(width) || !data.rows.length)
      return this.hide();
    clearTimeout(this.retire);
    this.retire = undefined;
    const size = Math.min(w - 16, Math.max(Math.round(width), 422));
    this.bounds = {
      x: Math.max(8, Math.min(w - size - 8, Math.round(left))),
      y: 89,
      width: size,
      height: Math.min(h - 100, 14 + data.rows.length * 46),
    };
    this.pending = data;
    if (!this.view) {
      const v = (this.view = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, "suggestion-preload.js"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          navigateOnDragDrop: false,
        },
      }));
      v.setBackgroundColor("#00000000");
      v.setVisible(false);
      const contents = v.webContents;
      contents.setWindowOpenHandler(() => ({ action: "deny" }));
      contents.on("will-navigate", (e) => e.preventDefault());
      contents.ipc.on("pick", (event, token, index, newTab) => {
        if (
          this.view === v &&
          event.senderFrame === contents.mainFrame &&
          this.pending?.token === token &&
          Number.isInteger(index) &&
          this.pending?.rows[index]
        ) {
          this.win.webContents.send("ui", "suggestionPick", {
            token,
            index,
            newTab: newTab === true,
          });
        }
      });
      contents.on("render-process-gone", () => {
        if (v === this.view) this.dispose();
      });
      void contents
        .loadFile(path.join(__dirname, "../ui/suggestions.html"))
        .then(() => {
          if (this.view === v) {
            this.loaded = true;
            this.paint();
          }
        })
        .catch(() => {
          if (this.view === v) this.dispose();
        });
    }
    this.paint();
  }
  private paint() {
    if (!this.loaded || !this.pending || !this.view || !this.bounds) return;
    this.view.setBounds(this.bounds);
    this.view.webContents.send("results", this.pending);
    if (!this.view.getVisible()) {
      this.win.contentView.addChildView(this.view);
      this.view.setVisible(true);
    }
  }
  hide() {
    this.pending = undefined;
    if (!this.view) return;
    if (this.view.getVisible()) {
      this.view.setVisible(false);
      if (!this.win.isDestroyed())
        this.win.contentView.removeChildView(this.view);
    }
    if (!this.retire) this.retire = setTimeout(() => this.dispose(), 6000);
  }
  dispose() {
    clearTimeout(this.retire);
    this.retire = undefined;
    const v = this.view;
    if (!v) return;
    this.view = undefined;
    this.pending = undefined;
    this.loaded = false;
    if (v.getVisible() && !this.win.isDestroyed())
      this.win.contentView.removeChildView(v);
    if (!v.webContents.isDestroyed()) v.webContents.close();
  }
}
