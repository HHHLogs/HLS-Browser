import {
  BrowserWindow,
  Menu,
  WebContentsView,
  clipboard,
  type WebContents,
} from "electron";
import { Workspace } from "./workspace";
import { favicon, pageTitle, remember } from "./library";
import { web } from "./navigation";
import type { Context } from "./sessions";

export const pages = {
  home: "Новая вкладка",
  settings: "Настройки",
  history: "История",
  bookmarks: "Закладки",
  downloads: "Загрузки",
};
type Page = keyof typeof pages;
type TabOptions = { pinned: boolean; group: string; muted: boolean };
export type SavedSpace = {
  urls: string[];
  index: number;
  options?: (TabOptions & { page: Page })[];
};
type Tab = TabOptions & {
  id: number;
  page: Page;
  url: string;
  title: string;
  error: string;
  view?: WebContentsView;
};
const SIDEBAR_WIDTH = 64;
export class Tabs extends Workspace<Tab> {
  private seq = 0;
  visible = true;
  save(): SavedSpace {
    return {
      ...this.snapshot(),
      options: this.items.map(({ pinned, group, muted, page }) => ({
        pinned,
        group,
        muted,
        page,
      })),
    };
  }
  restore(saved?: SavedSpace) {
    if (!saved?.urls?.length) return;
    for (const [i, url] of saved.urls.entries()) {
      const meta = saved.options?.[i];
      const page = meta && Object.hasOwn(pages, meta.page) ? meta.page : "home";
      const tab = this.add(url, page, false);
      tab.group =
        typeof meta?.group === "string" ? meta.group.slice(0, 24) : "";
      tab.pinned = meta?.pinned === true;
      tab.muted = meta?.muted === true;
    }
    this.active = this.items[saved.index] || this.items[0];
  }
  activate() {
    this.visible = true;
    if (!this.active) this.add();
    else this.select(this.active);
  }
  suspend() {
    this.visible = false;
    this.panelWidth = 0;
    this.layout();
  }
  override move(id: number, target: number) {
    const from = this.items.find((t) => t.id === id),
      to = this.items.find((t) => t.id === target);
    if (from && to && from.pinned === to.pinned) super.move(id, target);
  }
  organize(t: Tab, action: string, value: unknown) {
    if (action === "mute") {
      t.muted = !t.muted;
      t.view?.webContents.setAudioMuted(t.muted);
    } else if (action === "pin") {
      this.items.splice(this.items.indexOf(t), 1);
      t.pinned = !t.pinned;
      this.items.splice(this.items.filter((item) => item.pinned).length, 0, t);
    } else if (action === "group" && typeof value === "string") {
      t.group = value.trim().slice(0, 24);
      const last = this.items.findLast(
        (item) =>
          item !== t && item.group === t.group && item.pinned === t.pinned,
      );
      if (t.group && last) {
        this.items.splice(this.items.indexOf(t), 1);
        this.items.splice(this.items.indexOf(last) + 1, 0, t);
      }
    }
    this.changed();
  }
  private shown?: WebContentsView;
  private closed: string[] = [];
  finding = false;
  covered = false;
  panelWidth = 0;
  private sidebarWidth: number;
  setSidebarWidth(width: number) {
    if (
      !Number.isInteger(width) ||
      width < 0 ||
      width > SIDEBAR_WIDTH ||
      width === this.sidebarWidth
    )
      return;
    this.sidebarWidth = width;
    if (this.shown) this.layout();
  }
  constructor(
    readonly win: BrowserWindow,
    readonly ctx: Context,
    readonly bind: (w: WebContents) => void,
    readonly changed: () => void,
    readonly pixel = false,
  ) {
    super();
    this.sidebarWidth =
      pixel || ctx.profile.settings.collapsed ? 0 : SIDEBAR_WIDTH;
  }
  get current() {
    return this.active?.view?.webContents;
  }
  add(url = "", page: Page = "home", select = true) {
    const t: Tab = {
      id: this.pixel ? -++this.seq : ++this.seq,
      pinned: false,
      group: "",
      muted: false,
      page,
      url: web(url),
      title: web(url) || pages[page],
      error: "",
    };
    this.items.push(t);
    if (select) this.select(t);
    else if (this.active) this.changed();
    return t;
  }
  select(t: Tab) {
    if (!t) return;
    this.find(false);
    this.active = t;
    if (!this.visible) {
      this.changed();
      return;
    }
    if (t.url && !t.view) this.load(t, t.url);
    this.layout();
    if (t.view && !t.error) t.view.webContents.focus();
    else this.win.webContents.focus();
    this.changed();
  }
  layout() {
    const view =
      !this.visible || this.active?.error ? undefined : this.active?.view;
    if (this.shown !== view) {
      if (this.shown) this.win.contentView.removeChildView(this.shown);
      if (view) this.win.contentView.addChildView(view);
      this.shown = view;
    }
    const [width, height] = this.win.getContentSize();
    view?.setVisible(!this.covered);
    const x = Math.max(
      this.sidebarWidth,
      Math.min(this.panelWidth, width - 200),
    );
    // Match the responsive header and toolbar in pixel.css, in CSS pixels.
    const chromeHeight = this.pixel
      ? Math.round(
          Math.min(69, Math.max(45, height * 0.073)) +
            Math.min(71, Math.max(47, height * 0.075)),
        )
      : 92;
    const y = chromeHeight + (this.finding ? 36 : 0);
    view?.setBounds({
      x,
      y,
      width: width - x,
      height: Math.max(1, height - y),
    });
  }
  close(t: Tab) {
    if (!t) return;
    this.closed.unshift(t.url);
    this.closed.length = Math.min(20, this.closed.length);
    const i = this.items.indexOf(t);
    this.items.splice(i, 1);
    if (this.active === t) {
      if (this.items.length)
        this.select(this.items[Math.min(i, this.items.length - 1)]);
      else this.add();
    }
    this.dispose(t);
    this.changed();
  }
  reopen() {
    if (this.closed.length) this.add(this.closed.shift());
  }
  dispose(t: Tab) {
    const view = t.view;
    t.view = undefined;
    if (this.shown === view && view) {
      this.win.contentView.removeChildView(view);
      this.shown = undefined;
    }
    if (view && !view.webContents.isDestroyed())
      view.webContents.close({ waitForBeforeUnload: false });
  }
  home() {
    this.find(false);
    const t = this.active;
    this.dispose(t);
    Object.assign(t, { page: "home", url: "", title: pages.home, error: "" });
    this.win.webContents.focus();
    this.changed();
  }
  load(t: Tab, url: string) {
    if (!web(url)) return;
    if (t.view?.webContents.isCrashed()) this.dispose(t);
    if (!t.view) t.view = this.create(t);
    t.error = "";
    t.url = url;
    t.title = url;
    const w = t.view.webContents;
    void w.loadURL(url).catch((e) => {
      if (t.view?.webContents !== w || t.url !== url || t.error) return;
      if (e.code === "ERR_ABORTED") {
        if (web(w.getURL())) {
          t.url = w.getURL();
          t.title = w.getTitle().slice(0, 300) || t.url;
          this.changed();
        } else if (!w.isLoading()) this.fail(t, "Загрузка остановлена");
      } else this.fail(t, e.code || "Ошибка соединения");
    });
    if (this.visible && t === this.active) {
      this.layout();
      w.focus();
    }
    this.changed();
  }
  fail(t: Tab, error: string) {
    t.error = error;
    if (t === this.active) this.layout();
    this.changed();
  }
  create(t: Tab) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.ctx.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        navigateOnDragDrop: false,
      },
    });
    const w = view.webContents;
    this.bind(w);
    w.setAudioMuted(t.muted);
    const valid = () => t.view === view && !w.isDestroyed();
    const sync = () => {
      if (valid()) this.changed();
    };
    w.setWindowOpenHandler(({ url, disposition }) => {
      if (valid() && web(url))
        this.add(url, "home", disposition !== "background-tab");
      return { action: "deny" };
    });
    w.on("will-navigate", (e) => {
      if (!web(e.url)) e.preventDefault();
    });
    w.on("will-redirect", (e) => {
      if (e.isMainFrame && !web(e.url)) e.preventDefault();
    });
    w.on("did-start-loading", sync);
    w.on("did-stop-loading", () => {
      // A cancelled navigation or attachment may leave the old document visible.
      if (!valid()) return;
      if (!t.error && web(w.getURL())) {
        t.url = w.getURL();
        t.title = w.getTitle().slice(0, 300) || t.url;
      }
      sync();
    });
    const profile = this.ctx.profile;
    const updateTitle = () => {
      if (!profile.settings.saveHistory || !web(t.url)) return;
      const entry = profile.history.find((l) => l.url === t.url);
      const title = pageTitle(t.url, t.title);
      if (entry && entry.title !== title) {
        entry.title = title;
        this.ctx.update("history");
      }
    };
    w.on("page-favicon-updated", (_, icons) => {
      if (!valid() || !web(t.url) || this.ctx.incognito) return;
      const url = t.url,
        origin = new URL(url).origin;
      const wanted = () =>
        [
          profile.history,
          profile.shortcuts,
          profile.pixelShortcuts,
          profile.bookmarks,
        ].some((list) =>
          list.some((link) => new URL(link.url).origin === origin),
        );
      if (profile.icons[origin] || !wanted()) return;
      void favicon(w.session, url, icons)
        .then((image) => {
          if (!image || !valid() || !wanted()) return;
          profile.icons[origin] = image;
          const keys = Object.keys(profile.icons);
          if (keys.length > 128) delete profile.icons[keys[0]];
          this.ctx.update("history");
        })
        .catch(() => {});
    });
    w.on("page-title-updated", (_, title) => {
      if (valid()) {
        t.title = title.slice(0, 300) || t.url;
        updateTitle();
        sync();
      }
    });
    const visited = (url: string) => {
      if (!valid() || !web(url)) return;
      t.url = url;
      t.error = "";
      t.title = w.getTitle().slice(0, 300) || url;
      if (!this.ctx.incognito && this.ctx.profile.settings.saveHistory) {
        remember(this.ctx.profile.history, {
          url,
          title: pageTitle(url, t.title),
          time: Date.now(),
        });
      }
      if (t === this.active) this.layout();
      sync();
    };
    w.on("did-navigate", (_, url) => {
      w.setZoomFactor(this.ctx.profile.settings.zoom / 100);
      visited(url);
    });
    w.on("did-navigate-in-page", (_, url, main) => {
      if (main) visited(url);
    });
    w.on("did-finish-load", () => {
      if (!valid()) return;
      t.title = w.getTitle().slice(0, 300) || t.url;
      updateTitle();
      sync();
    });
    w.on("did-fail-load", (_, code, reason, url, main) => {
      if (!valid() || !main || code === -3) return;
      if (web(url)) t.url = url;
      this.fail(t, reason || String(code));
    });
    w.on("render-process-gone", (_, d) => {
      if (valid())
        this.fail(
          t,
          this.ctx.profile.translate("Процесс страницы завершён") +
            " (" +
            d.reason +
            ")",
        );
    });
    w.on("found-in-page", (_, r) => {
      if (this.visible && valid() && t === this.active && this.finding)
        this.win.webContents.send(
          "ui",
          "matches",
          r.activeMatchOrdinal + " / " + r.matches,
        );
    });
    w.on("context-menu", (_, p) => {
      const h = w.navigationHistory;
      const menu: Electron.MenuItemConstructorOptions[] = [
        {
          label: this.ctx.profile.translate("Назад"),
          enabled: h.canGoBack(),
          click: () => h.goBack(),
        },
        {
          label: this.ctx.profile.translate("Вперёд"),
          enabled: h.canGoForward(),
          click: () => h.goForward(),
        },
        {
          label: this.ctx.profile.translate("Обновить"),
          click: () => w.reload(),
        },
      ];
      if (web(p.linkURL))
        menu.push(
          {
            label: this.ctx.profile.translate("Открыть в новой вкладке"),
            click: () => this.add(p.linkURL),
          },
          {
            label: this.ctx.profile.translate("Копировать ссылку"),
            click: () => clipboard.writeText(p.linkURL),
          },
        );
      if (p.selectionText)
        menu.push({
          label: this.ctx.profile.translate("Копировать"),
          click: () => w.copy(),
        });
      if (p.isEditable)
        menu.push(
          {
            label: this.ctx.profile.translate("Вырезать"),
            click: () => w.cut(),
          },
          {
            label: this.ctx.profile.translate("Вставить"),
            click: () => w.paste(),
          },
        );
      menu.push({
        label: this.ctx.profile.translate("Выделить всё"),
        click: () => w.selectAll(),
      });
      Menu.buildFromTemplate(menu).popup({ window: this.win });
    });
    return view;
  }
  find(show: boolean) {
    if (!show && this.finding) this.current?.stopFindInPage("clearSelection");
    this.finding = show && !!this.current;
    this.layout();
    if (this.finding) this.win.webContents.focus();
  }
  state() {
    const w = this.current,
      h = w?.navigationHistory;
    return {
      active: this.active.id,
      back: h?.canGoBack(),
      forward: h?.canGoForward(),
      zoom: Math.round((w?.zoomFactor || 1) * 100),
      finding: this.finding,
      tabs: this.items.map(
        ({ id, page, url, title, error, view, group, pinned, muted }) => ({
          group,
          pinned,
          muted,
          id,
          page,
          url,
          title: url ? title : this.ctx.profile.translate(pages[page]),
          error: this.ctx.profile.translate(error),
          loading: view?.webContents.isLoadingMainFrame(),
        }),
      ),
    };
  }
}
