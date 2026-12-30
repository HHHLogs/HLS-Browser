import {
  WebContentsView,
  type BrowserWindow,
  type WebContents,
} from "electron";
import path from "node:path";
import type { Downloads } from "./downloads";
import { awaken } from "./layer";
import type { Appearance } from "./menu";

type Data = Appearance & { rows: ReturnType<Downloads["recent"]> };

// A transient child surface, never a new application window. It receives
// only public transfer metadata and cannot pick paths or open executables.
export class DownloadBubble {
  private view?: WebContentsView;
  private timer?: NodeJS.Timeout;
  private ready = false;
  private automatic = false;
  private hovering = false;
  private data?: Data;
  private right = 0;
  private height = 0;
  constructor(
    private win: BrowserWindow,
    private action: (id: string, action: string) => void,
    private restoreFocus: () => void,
    private shortcuts: (w: WebContents) => void,
  ) {}
  get open() {
    return !!this.view;
  }
  syncAppearance(appearance: Appearance) {
    const old = this.data;
    if (!old) return;
    if (
      old.theme !== appearance.theme ||
      old.language !== appearance.language ||
      old.accent !== appearance.accent ||
      old.turbo !== appearance.turbo ||
      old.font !== appearance.font
    )
      this.update({ ...appearance, rows: old.rows });
  }
  private timeout() {
    clearTimeout(this.timer);
    if (this.automatic && !this.hovering)
      this.timer = setTimeout(() => this.close(true), 8500);
  }
  show(data: Data, anchor?: number) {
    if (!data.rows.length) return this.close();
    if (!this.view) {
      this.automatic = anchor === undefined;
      this.hovering = false;
      this.right = anchor ?? this.win.getContentSize()[0] - 76;
      const v = (this.view = new WebContentsView({
        webPreferences: {
          preload: path.join(__dirname, "download-preload.js"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          navigateOnDragDrop: false,
        },
      }));
      v.setBackgroundColor("#00000000");
      const w = v.webContents;
      this.shortcuts(w);
      w.setWindowOpenHandler(() => ({ action: "deny" }));
      w.on("will-navigate", (e) => e.preventDefault());
      w.on("render-process-gone", () => {
        if (v === this.view) this.close();
      });
      w.ipc.on("transfer", (event, action, id) => {
        if (this.view !== v || event.senderFrame !== w.mainFrame) return;
        if (action === "enter" || action === "leave") {
          this.hovering = action === "enter";
          this.timeout();
          return;
        }
        if (action === "close") return this.close(true);
        if (action === "all") {
          this.close();
          return this.action("", action);
        }
        if (
          !["pause", "resume", "cancel", "show", "remove"].includes(action) ||
          !this.data?.rows.some((item) => item.id === id)
        )
          return;
        this.action(id, action);
      });
      awaken(this.win, v);
      this.win.webContents.send("ui", "downloadOpen", true);
      void w
        .loadFile(path.join(__dirname, "../ui/download-bubble.html"))
        .then(() => {
          if (this.view !== v) return;
          this.ready = true;
          this.paint();
          if (!this.automatic) w.focus();
        })
        .catch(() => {
          if (this.view === v) this.close();
        });
    }
    this.timeout();
    this.update(data);
  }
  update(data: Data) {
    if (!data.rows.length) return this.close();
    this.data = data;
    this.paint();
  }
  private paint() {
    if (!this.ready || !this.view || !this.data) return;
    const [w, h] = this.win.getContentSize(),
      width = Math.min(w - 16, 376);
    // Keep complete rows above the fixed footer, even at minimum height.
    const rows = Math.max(1, Math.floor((h - 101 - 88) / 90));
    const height = Math.min(
      h - 101,
      88 + Math.min(rows, this.data.rows.length) * 90,
    );
    if (height !== this.height) {
      this.height = height;
      this.view.setBounds({
        x: Math.max(8, Math.min(w - width - 8, Math.round(this.right) - width)),
        y: 91,
        width,
        height,
      });
    }
    this.view.webContents.send("transfers", this.data);
  }
  close(restore = false) {
    const v = this.view;
    if (!v) return;
    clearTimeout(this.timer);
    const focused =
      restore && !v.webContents.isDestroyed() && v.webContents.isFocused();
    this.view = undefined;
    this.height = 0;
    this.data = undefined;
    this.ready = false;
    if (!this.win.isDestroyed()) {
      this.win.contentView.removeChildView(v);
      if (!this.win.webContents.isDestroyed())
        this.win.webContents.send("ui", "downloadOpen", false);
    }
    if (!v.webContents.isDestroyed()) v.webContents.close();
    if (focused && !this.win.isDestroyed() && this.win.isFocused())
      this.restoreFocus();
  }
}
