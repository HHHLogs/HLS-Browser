import { BrowserWindow, WebContentsView, type WebContents } from "electron";
import path from "node:path";
import { awaken } from "./layer";

export interface MenuItem {
  label?: string;
  accelerator?: string;
  type?: "separator" | "checkbox" | "radio";
  enabled?: boolean;
  checked?: boolean;
  image?: string;
  glyph?: string;
  submenu?: MenuItem[];
  click?: () => void;
}
type Position = { x: number; y: number; right?: boolean };
export type Appearance = {
  theme: string;
  turbo: boolean;
  language: string;
  accent: string;
  font: string;
};
type Row = Omit<MenuItem, "click" | "submenu"> & {
  index: number;
  submenu?: Row[];
};

// Callbacks and the authority to act on a page never leave the browser process.
// The surface above a guest has only two capabilities: report size and pick a row.
export class MenuHost {
  private sequence = 0;
  private pending?: {
    token: number;
    actions: MenuItem["click"][];
    source?: WebContents;
    location: string;
    owner: number;
    appearance: Appearance;
    rows: Row[];
    position: Position;
    focus?: WebContents;
    placed?: boolean;
  };
  private layer?: WebContentsView;
  private loaded = false;
  private retire?: NodeJS.Timeout;
  private anchor: Position = { x: 12, y: 90 };
  constructor(
    private win: BrowserWindow,
    private context: () => {
      owner: number;
      source?: WebContents;
      appearance: Appearance;
    },
    private shortcut: (input: Electron.Input) => boolean,
  ) {
    win.on("blur", () => this.hide());
    win.on("resize", () => this.hide());
    win.on("closed", () => this.dispose());
    win.webContents.on("render-process-gone", () => this.dispose());
  }
  get external() {
    return !!this.pending?.source;
  }
  get active() {
    return !!this.pending;
  }
  position(input: unknown) {
    const { x, y, right } = (input ?? {}) as Partial<Position>;
    if (Number.isFinite(x) && Number.isFinite(y))
      this.anchor = { x: x!, y: y!, right: right === true };
  }
  open(items: MenuItem[], position = this.anchor, focus?: WebContents) {
    this.hide();
    if (!items.length || this.win.isDestroyed()) return;
    const actions: MenuItem["click"][] = [];
    const map = (items: MenuItem[]): Row[] =>
      items.map(({ click, submenu, ...row }) => {
        const index =
          actions.push(row.enabled === false || submenu ? undefined : click) -
          1;
        return {
          ...row,
          index,
          submenu: submenu?.length ? map(submenu) : undefined,
        };
      });
    const { source, owner, appearance } = this.context();
    const token = ++this.sequence,
      rows = map(items);
    this.pending = {
      token,
      actions,
      source,
      owner,
      appearance,
      rows,
      position,
      focus,
      location: source?.getURL() ?? "",
    };
    if (!source) {
      this.win.webContents.send("ui", "menuModel", { token, rows, position });
      return;
    }
    clearTimeout(this.retire);
    awaken(this.win, this.layer ?? this.createLayer());
    this.paint();
  }
  private createLayer() {
    const view = (this.layer = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        navigateOnDragDrop: false,
        preload: path.join(__dirname, "menu-preload.js"),
      },
    }));
    view.setBackgroundColor("#00000000");
    const wc = view.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("before-input-event", (event, input) => {
      if (
        input.type === "keyDown" &&
        view === this.layer &&
        this.pending?.source &&
        this.shortcut(input)
      )
        event.preventDefault();
    });
    wc.on("will-navigate", (e) => e.preventDefault());
    wc.ipc.on("menu-size", (e, token, width, height) => {
      const m = this.pending;
      if (
        view !== this.layer ||
        e.senderFrame !== wc.mainFrame ||
        !m?.source ||
        m.token !== token ||
        !Number.isFinite(height) ||
        !Number.isFinite(width)
      )
        return;
      if (!this.valid()) return this.hide();
      const [w, h] = this.win.getContentSize();
      const { x, y, right } = m.position;
      width = Math.min(w - 12, 360, Math.max(180, Math.ceil(width)));
      height = Math.min(h - 12, Math.max(38, Math.ceil(height)));
      view.setBounds({
        width,
        height,
        x: Math.max(
          6,
          Math.min(w - width - 6, Math.round(x) - (right ? width : 0)),
        ),
        y: Math.max(6, Math.min(h - height - 6, Math.round(y))),
      });
      if (!m.placed) {
        m.placed = true;
        // Again on top: the page could have opened other layers meanwhile.
        this.win.contentView.addChildView(view);
        wc.focus();
      }
    });
    wc.ipc.on("menu-pick", (e, token, index) => {
      if (
        view === this.layer &&
        e.senderFrame === wc.mainFrame &&
        this.pending?.source
      )
        this.pick(token, index);
    });
    wc.on("render-process-gone", () => {
      if (view === this.layer) this.dispose();
    });
    void wc
      .loadFile(path.join(__dirname, "../ui/menu.html"))
      .then(() => {
        if (view !== this.layer) return;
        this.loaded = true;
        this.paint();
      })
      .catch(() => {
        if (view === this.layer) this.dispose();
      });
    return view;
  }
  private paint() {
    const m = this.pending;
    if (!this.loaded || !m?.source || !this.layer) return;
    const { token, rows, appearance } = m;
    this.layer.webContents.send("menu-show", { token, rows, ...appearance });
  }
  private valid() {
    const m = this.pending;
    if (!m || this.win.isDestroyed()) return false;
    const c = this.context();
    return (
      c.owner === m.owner &&
      c.source === m.source &&
      (!c.source ||
        (!c.source.isDestroyed() && c.source.getURL() === m.location))
    );
  }
  sync() {
    if (!this.pending) return;
    if (
      !this.valid() ||
      JSON.stringify(this.pending.appearance) !==
        JSON.stringify(this.context().appearance)
    )
      this.hide();
  }
  pick(token: unknown, index: unknown) {
    const m = this.pending;
    if (!m || m.token !== token || !Number.isInteger(index)) return;
    const action = this.valid() ? m.actions[Number(index)] : undefined;
    this.hide(true);
    action?.();
  }
  hide(restore = false) {
    const m = this.pending;
    if (!m) return;
    this.pending = undefined;
    if (!m.source) {
      if (
        !this.win.isDestroyed() &&
        !this.win.webContents.isDestroyed() &&
        !this.win.webContents.isCrashed()
      )
        this.win.webContents.send("ui", "menuDismiss", m.token);
      return;
    }
    if (this.layer) {
      const v = this.layer;
      v.setVisible(false);
      if (!this.win.isDestroyed()) this.win.contentView.removeChildView(v);
      if (!v.webContents.isDestroyed() && !v.webContents.isCrashed())
        v.webContents.send("menu-hide");
      clearTimeout(this.retire);
      this.retire = setTimeout(() => {
        if (!this.external) this.releaseLayer();
      }, 4000);
      this.retire.unref();
    }
    const target = m.focus ?? m.source;
    if (restore && !this.win.isDestroyed() && !target.isDestroyed())
      target.focus();
  }
  dispose() {
    this.hide();
    this.releaseLayer();
  }
  private releaseLayer() {
    clearTimeout(this.retire);
    const layer = this.layer;
    this.layer = undefined;
    this.loaded = false;
    if (layer && !layer.webContents.isDestroyed()) layer.webContents.close();
  }
}
