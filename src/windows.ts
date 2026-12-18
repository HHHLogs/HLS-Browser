import { ExtensionManager } from "./extensions";
import { defaultHome, changeHome } from "./home";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  powerMonitor,
  Menu,
  type WebContents,
} from "electron";
import { totalmem } from "node:os";
import path from "node:path";
import { address, web, engines } from "./navigation";
import { Context } from "./sessions";
import { permissions } from "./permissions";
import { Tabs } from "./tabs";
import { requestDefaultBrowser } from "./default-browser";
import { change, Profile, systemLanguage } from "./settings";
import { toggle, remember } from "./library";

import { NightModeController, nightDefaults } from "./night";
let addons: ExtensionManager;
let night: NightModeController;
let softwareGraphics = false;
const windows = new Set<Browser>();
let regular: Context;
let exiting = false;
let wizard: Browser | undefined;
const pendingLinks: string[] = [];
export function openExternalLink(url?: string) {
  let browser = wizard ?? [...windows].find((b) => !b.ctx.incognito);
  if (url) pendingLinks.push(url);
  if (!browser && regular && !exiting && pendingLinks.length)
    browser = new Browser(regular);
  if (!browser) return;
  if (browser.win.isMinimized()) browser.win.restore();
  browser.win.focus();
  if (!wizard)
    for (const link of pendingLinks.splice(0)) browser.tabs.add(link);
}
function privateContext(source: Profile) {
  const profile = new Profile();
  profile.welcomeStep = null;
  profile.settings = {
    ...source.settings,
    saveHistory: false,
    restore: false,
    turbo: false,
    ask: true,
  };
  return new Context(profile, true);
}
function snapshot() {
  if (exiting) return;
  const open = [...windows].filter((b) => !b.ctx.incognito && b.tabs.active);
  if (open.length) {
    regular.profile.windows = regular.profile.settings.restore
      ? open.map((b) => b.save())
      : [];
    regular.profile.schedule();
  }
}
export async function launch() {
  const profile = new Profile(
    path.join(app.getPath("userData"), "profile.json"),
  );
  profile.settings.language = systemLanguage(
    app.getPreferredSystemLanguages()[0] || app.getLocale(),
  );
  await profile.load();
  regular = new Context(profile);
  addons = new ExtensionManager(regular.session, profile);
  await addons.restore();
  softwareGraphics = !!app
    .getGPUFeatureStatus()
    .gpu_compositing?.includes("disabled");
  night = new NightModeController(profile.settings, () => {
    profile.schedule();
    // Only update shell state. Rebuilding a page here would discard input and scroll.
    for (const browser of windows) browser.render();
  });
  night.check();
  powerMonitor.on("resume", () => night.check());
  Menu.setApplicationMenu(null);
  ipcMain.on("command", (e, action, ...args) => {
    const b = [...windows].find((b) => b.win.webContents === e.sender);
    if (b && e.senderFrame === e.sender.mainFrame && typeof action === "string")
      b.run(action, ...args);
  });
  app.on("before-quit", (e) => {
    if (exiting) return;
    e.preventDefault();
    snapshot();
    night.stop();
    exiting = true;
    void profile.flush().then(
      () => app.quit(),
      () => app.quit(),
    );
  });
  app.on("window-all-closed", () => app.quit());
  const saved = profile.settings.restore ? profile.windows : [];
  if (saved.length) for (const state of saved) new Browser(regular, state);
  else new Browser(regular);
  if (pendingLinks.length || wizard) openExternalLink();
}

export class Browser {
  win = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 740,
    minHeight: 490,
    frame: false,
    backgroundColor: "#040c17",
    icon: path.join(
      __dirname,
      "../ui/generated/",
      process.platform === "win32" ? "app.ico" : "app.png",
    ),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      navigateOnDragDrop: false,
    },
  });
  tabs: Tabs;
  private standard: Tabs;
  private pixel: Tabs;
  private get inPixel() {
    return this.tabs === this.pixel;
  }
  save() {
    return {
      ...this.standard.save(),
      ...(this.pixel.items.length
        ? { pixel: this.pixel.save(), inPixel: this.inPixel }
        : {}),
    };
  }
  // Only the active set may attach native child views. Inactive sets
  // retain their actual Chromium documents and navigation stacks.
  private switchSpace(animated: boolean) {
    this.panel = "";
    this.tabs.suspend();
    this.tabs = this.inPixel ? this.standard : this.pixel;
    this.tabs.covered = animated;
    this.tabs.setSidebarWidth(
      this.inPixel || this.ctx.profile.settings.collapsed ? 0 : 64,
    );
    this.tabs.activate();
    this.refresh();
    this.send("switched");
    snapshot();
  }
  private panel = "";
  private resumePage = false;
  private panelData() {
    const p = this.ctx.profile;
    const key = this.panel;
    const items =
      key === "settings"
        ? p.grants
        : key === "downloads"
          ? p.transfers
          : key === "bookmarks" || key === "history"
            ? p[key]
            : [];
    this.send("panelData", { key, items, icons: p.icons });
  }
  private confirmedClose = false;
  private pendingDialog?: (accepted: boolean) => void;
  private ask(message: string, confirm = "Удалить") {
    if (this.pendingDialog) return Promise.resolve(false);
    this.tabs.covered = true;
    this.tabs.layout();
    this.win.webContents.focus();
    return new Promise<boolean>((resolve) => {
      this.pendingDialog = (value) => {
        this.pendingDialog = undefined;
        this.tabs.covered = false;
        this.tabs.layout();
        resolve(value);
      };
      this.send("dialog", {
        message: this.tr(message),
        confirm: this.tr(confirm),
      });
    });
  }
  private get tr() {
    return (text: string) => this.ctx.profile.translate(text);
  }
  private dismissWelcome() {
    if (wizard !== this || this.ctx.profile.welcomeStep !== null) return;
    wizard = undefined;
    if (pendingLinks.length) openExternalLink();
  }
  private async moveWelcome(step: number | null) {
    const profile = this.ctx.profile;
    const previous = profile.welcomeStep;
    profile.welcomeStep = step;
    try {
      await profile.flush();
    } catch {
      profile.welcomeStep = previous;
      if (previous === null) {
        wizard = undefined;
        this.send(
          "notice",
          "Не удалось сохранить настройки. Проверьте доступ к профилю и повторите попытку.",
        );
      } else this.send("welcomeError");
      return;
    }
    if (!windows.has(this)) return;
    if (step === null) {
      if (this.resumePage) {
        this.resumePage = false;
        this.tabs.covered = false;
      } else this.tabs.home();
      this.refresh();
    } else this.render();
  }
  constructor(
    readonly ctx: Context,
    saved?: Profile["windows"][number],
  ) {
    const { win } = this,
      w = win.webContents;
    // Collapse repeated title/loading events before serializing tab state.
    let pending = false;
    const create = (pixel: boolean) =>
      new Tabs(
        win,
        ctx,
        (w) => this.bind(w),
        () => {
          if (pending) return;
          pending = true;
          setImmediate(() => {
            pending = false;
            if (windows.has(this)) {
              snapshot();
              this.render();
            }
          });
        },
        pixel,
      );
    this.standard = create(false);
    this.pixel = create(true);
    this.tabs = this.standard;
    this.pixel.visible = false;
    if (!ctx.incognito && ctx.profile.welcomeStep !== null && !wizard)
      wizard = this;
    windows.add(this);
    ctx.listeners.add(this.refresh);
    this.bind(w);
    w.setWindowOpenHandler(() => ({ action: "deny" }));
    w.on("will-navigate", (e) => e.preventDefault());
    w.on("context-menu", (_, p) => {
      if (p.isEditable)
        Menu.buildFromTemplate([
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ]).popup({ window: win });
    });
    w.on("render-process-gone", () => {
      this.pendingDialog?.(false);
      if (!win.isDestroyed() && !exiting) w.reload();
    });
    win.on("resize", () => this.tabs.layout());
    win.on("maximize", () => this.render());
    win.on("unmaximize", () => this.render());
    win.on("close", (event) => {
      if (
        !exiting &&
        !this.confirmedClose &&
        this.standard.items.length + this.pixel.items.length > 1 &&
        wizard !== this
      ) {
        event.preventDefault();
        void this.ask("Закрыть все вкладки этого окна?", "Закрыть").then(
          (ok) => {
            if (ok && !win.isDestroyed()) {
              this.confirmedClose = true;
              win.close();
            }
          },
        );
        return;
      }
      snapshot();
      if (wizard === this) wizard = undefined;
      windows.delete(this);
      ctx.listeners.delete(this.refresh);
      for (const space of [this.standard, this.pixel])
        for (const tab of space.items) space.dispose(tab);
      ctx.dispose();
      snapshot();
    });
    void w.loadFile(path.join(__dirname, "../ui/index.html"));
    this.standard.restore(saved);
    this.pixel.restore(saved?.pixel);
    if (saved?.inPixel && wizard !== this && this.pixel.active) {
      this.standard.visible = false;
      this.tabs = this.pixel;
    }
    if (wizard === this && this.tabs.active?.url) this.tabs.add();
    else this.tabs.activate();
  }
  send(topic: string, data: unknown = null) {
    if (!this.win.isDestroyed())
      this.win.webContents.send(
        "ui",
        topic,
        topic === "notice" && typeof data === "string" ? this.tr(data) : data,
      );
  }
  render() {
    if (!this.tabs.active || this.win.isDestroyed()) return;
    const { profile: p, incognito } = this.ctx,
      t = this.tabs.active;
    this.send("state", {
      ...this.tabs.state(),
      pixel: this.inPixel,
      extensions: incognito ? [] : addons.list(),
      welcomeStep: wizard === this ? p.welcomeStep : null,
      incognito,
      max: this.win.isMaximized(),
      marked: p.bookmarks.some((b) => b.url === t.url),
      settings: incognito
        ? { ...p.settings, ...night.sharedSettings() }
        : p.settings,
      engines: Object.keys(engines),
      directory: p.settings.directory || app.getPath("downloads"),
      version: app.getVersion(),
      chromium: process.versions.chrome,
      softwareGraphics,
    });
  }
  refresh = (page?: string) => {
    if (
      page === "island" &&
      this.ctx.profile.settings.collapsed &&
      this.panel
    ) {
      this.panel = "";
      this.panelData();
    }
    if (page === "island")
      return this.send("island", !this.ctx.profile.settings.collapsed);
    if (
      page === "history" &&
      !this.tabs.active?.url &&
      this.tabs.active?.page === "home"
    ) {
      if (this.panel === page) this.panelData();
      page = "home";
    }
    if (page && this.tabs.active?.page !== page) {
      if (this.panel === page) this.panelData();
      return;
    }
    this.tabs.layout();
    this.render();
    if (this.panel && (!page || this.panel === page)) this.panelData();
    const t = this.tabs.active;
    if (!t || t.url) return;
    const p = this.ctx.profile;
    this.send("data", {
      page: t.page,
      icons: p.icons,
      home:
        t.page === "home"
          ? {
              config: this.inPixel ? p.pixelStudio : p.studio,
              bookmarks: p.bookmarks,
              recent: p.history.slice(0, 6),
            }
          : undefined,
      items:
        t.page === "settings"
          ? p.grants
          : t.page === "downloads"
            ? p.transfers
            : t.page === "home"
              ? this.inPixel
                ? p.pixelShortcuts
                : p.shortcuts
              : p[t.page],
    });
  };
  bind(w: WebContents) {
    w.on("before-input-event", (e, i) => {
      if (i.type !== "keyDown" || this.pendingDialog) return;
      const k = i.key.toLowerCase();
      if (k === "f11") {
        e.preventDefault();
        this.win.setFullScreen(!this.win.isFullScreen());
        return;
      }
      if (wizard === this) return;
      const keys: Record<string, string> = {
        t: "new",
        n: "window",
        w: "close",
        l: "focus",
        r: "reload",
        h: "history",
        j: "downloads",
        d: "bookmark",
        f: "find",
        "+": "in",
        "=": "in",
        "-": "out",
        "0": "reset",
        tab: "next",
        ",": "settings",
      };
      const shift: Record<string, string> = {
        t: "reopen",
        n: "private",
        o: "bookmarks",
        tab: "prev",
        "+": "in",
        r: "hard",
      };
      const cmd =
        i.control || i.meta
          ? (i.shift ? shift : keys)[k]
          : i.alt
            ? (
                {
                  arrowleft: "back",
                  arrowright: "forward",
                  home: "home",
                } as Record<string, string>
              )[k]
            : k === "f5"
              ? "reload"
              : k === "escape"
                ? "escape"
                : k === "f3"
                  ? "find"
                  : "";
      if (cmd) {
        e.preventDefault();
        this.run(cmd);
      } else if ((i.control || i.meta) && /^[1-9]$/.test(k)) {
        e.preventDefault();
        this.tabs.select(
          this.tabs.items[
            k === "9" ? this.tabs.items.length - 1 : Number(k) - 1
          ],
        );
      }
    });
  }
  menu() {
    const items = [
      ["new", "Новая вкладка", "Ctrl+T"],
      ["window", "Новое окно", "Ctrl+N"],
      ["private", "Приватное окно", "Ctrl+Shift+N"],
      ["reopen", "Открыть закрытую вкладку", "Ctrl+Shift+T"],
      ["history", "История", "Ctrl+H"],
      ["bookmarks", "Закладки", "Ctrl+Shift+O"],
      ["downloads", "Загрузки", "Ctrl+J"],
      ["find", "Найти на странице", "Ctrl+F"],
      ...(!this.ctx.incognito ? [["addonSettings", "Расширения", ""]] : []),
      ["settings", "Настройки", "Ctrl+,"],
    ];
    if (
      !this.tabs.current &&
      (this.inPixel || regular.profile.settings.nightModeEnabled)
    ) {
      this.send(
        "nightMenu",
        items
          .filter(([action]) => action !== "find")
          .map(([action, label, shortcut]) => [
            this.tr(label),
            action,
            shortcut,
          ]),
      );
      return;
    }
    const list: Electron.MenuItemConstructorOptions[] = items.map(
      ([action, label, accelerator]) => ({
        label: this.tr(label),
        accelerator: accelerator || undefined,
        enabled: action !== "find" || !!this.tabs.current,
        click: () => this.run(action),
      }),
    );
    if (this.tabs.current)
      list.splice(
        7,
        0,
        {
          label: this.tr("Масштаб") + " · " + this.tabs.state().zoom + "%",
          submenu: ["Увеличить", "Уменьшить", "Сбросить"].map((label, i) => ({
            label: this.tr(label),
            click: () => this.run(["in", "out", "reset"][i]),
          })),
        },
        this.siteMenu(),
      );
    Menu.buildFromTemplate(list).popup({ window: this.win });
  }
  siteMenu(): Electron.MenuItemConstructorOptions {
    const origin = new URL(this.tabs.active.url).origin;
    const p = this.ctx.profile;
    return {
      label: this.tr("Разрешения") + " · " + origin,
      enabled: origin.startsWith("https:"),
      submenu: permissions.map((key, i) => ({
        type: "checkbox",
        label: this.tr(["Уведомления", "Камера и микрофон", "Геолокация"][i]),
        checked: p.grants[origin]?.includes(key),
        click: (item) => {
          const list = new Set(p.grants[origin]);
          if (item.checked) list.add(key);
          else list.delete(key);
          if (list.size) p.grants[origin] = [...list];
          else delete p.grants[origin];
          this.ctx.update();
        },
      })),
    };
  }
  run(action: string, a?: any, b?: any) {
    this.command(action, a, b).catch((e) => {
      console.error(e);
      void this.ask("Не удалось выполнить действие", "OK");
    });
  }
  async command(action: string, a?: any, b?: any) {
    const { tabs: x, win, ctx } = this,
      { profile: p } = ctx,
      t = x.active,
      w = x.current;
    const tab = x.items.find((v) => v.id === a);
    const s = p.settings;
    const studioKey = this.inPixel ? "pixelStudio" : "studio",
      linksKey = this.inPixel ? "pixelShortcuts" : "shortcuts";
    if (action === "switchSpace" && (this.pendingDialog || wizard === this))
      return this.send("switched");
    if (this.pendingDialog) {
      if (action === "answer") this.pendingDialog(a === true);
      return;
    }
    if (
      wizard === this &&
      ![
        "ready",
        "welcomeClosed",
        "min",
        "max",
        "quit",
        "welcome",
        "defaultBrowser",
        "setting",
        "islandWidth",
        "memory",
      ].includes(action)
    )
      return;
    if (action === "welcome" && !ctx.incognito) {
      if (
        !this.inPixel &&
        a === "restart" &&
        ((t.page === "settings" && !t.url) || this.panel === "settings")
      ) {
        if (wizard) return wizard.win.focus();
        wizard = this;
        if (this.panel) {
          this.resumePage = true;
          this.panel = "";
          x.covered = true;
          x.panelWidth = 0;
          x.layout();
          this.panelData();
        }
        return this.moveWelcome(0);
      }
      if (wizard !== this || p.welcomeStep === null || b !== p.welcomeStep)
        return;
      if (a === "skip" || (a === "finish" && b === 6))
        return this.moveWelcome(null);
      if (a === "next" && b < 6) return this.moveWelcome(b + 1);
      if (a === "back" && b > 0) return this.moveWelcome(b - 1);
      return;
    }
    if (action === "defaultBrowser" && wizard === this && p.welcomeStep === 5) {
      const result = await requestDefaultBrowser().catch(() => "failed");
      return this.send("defaultResult", result);
    }
    switch (action) {
      case "addonSettings":
        if (ctx.incognito) return;
        x.add("", "settings");
        this.refresh();
        this.send("scrollAddons");
        return;
      case "addonMenu": {
        if (ctx.incognito) return;
        const items: Electron.MenuItemConstructorOptions[] = addons
          .list()
          .filter((e) => e.popup)
          .map((e) => ({
            label: e.name,
            click: () => this.run("addon", "popup", e.folder),
          }));
        items.push({
          label: this.tr("Управление расширениями"),
          click: () => this.run("addonSettings"),
        });
        return Menu.buildFromTemplate(items).popup({ window: win });
      }
      case "addon": {
        if (ctx.incognito) return;
        try {
          await addons.command(win, a, b);
        } catch (error) {
          if (!win.isDestroyed())
            await dialog.showMessageBox(win, {
              type: "error",
              message: this.tr("Не удалось загрузить или изменить расширение"),
              detail: this.tr(
                "Проверьте manifest.json, совместимость с Manifest V3 и отсутствие дубликатов.",
              ),
            });
        }
        for (const browser of windows)
          if (!browser.ctx.incognito) {
            browser.render();
            if (browser.panel === "extensions" || browser.panel === "settings")
              browser.panelData();
            if (browser.tabs.active?.page === "settings")
              browser.refresh("settings");
          }
        return;
      }
      case "switchSpace":
        return this.switchSpace(a === true && !s.turboMode);
      case "spaceReady":
        if (!this.resumePage) {
          x.covered = false;
          x.layout();
        }
        return;
      case "pin":
      case "mute":
      case "group":
        if (tab) x.organize(tab, action, b);
        return;
      case "welcomeClosed":
        return this.dismissWelcome();
      case "ready":
        if (!this.resumePage) x.covered = false;
        if (!this.panel) x.panelWidth = 0;
        // After a shell reload there may be no exit animation to acknowledge.
        this.dismissWelcome();
        return this.refresh();
      case "menu":
        return this.menu();
      case "min":
        return win.minimize();
      case "max":
        return win.isMaximized() ? win.unmaximize() : win.maximize();
      case "quit":
        return win.close();
      case "window":
        return new Browser(ctx.incognito ? privateContext(p) : regular);
      case "private":
        return new Browser(privateContext(p));
      case "new":
        x.add();
        this.render();
        return this.send("focus");
      case "close":
        return x.close(a === undefined ? t : tab!);
      case "select":
        return x.select(tab!);
      case "reopen":
        return x.reopen();
      case "move":
        x.move(a, b);
        snapshot();
        return this.render();
      case "next":
      case "prev":
        return x.select(
          x.items[
            (x.items.indexOf(t) +
              (action === "next" ? 1 : -1) +
              x.items.length) %
              x.items.length
          ],
        );
      case "memory": {
        const used =
          app
            .getAppMetrics()
            .reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024;
        return this.send("memory", { used, total: totalmem() / 1048576 });
      }
      case "background": {
        const link = p[linksKey].find((l) => l.url === a);
        if (link) x.add(link.url, "home", false).title = link.title;
        return;
      }
      case "warm":
        if (
          s.turbo &&
          typeof a === "string" &&
          web(a) &&
          a.startsWith("https://") &&
          p[linksKey].some((l) => l.url === a)
        )
          ctx.session.preconnect({ url: a, numSockets: 1 });
        return;
      case "overview":
        Menu.buildFromTemplate(
          x.items.map((item) => ({
            label: (item.url ? item.title : this.tr(item.title)).replaceAll(
              "&",
              "&&",
            ),
            type: "radio" as const,
            checked: item === x.active,
            click: () => x.select(item),
          })),
        ).popup({ window: win });
        return;
      case "duplicate":
        if (tab) x.add(tab.url, tab.page);
        return;
      case "others":
        if (
          x.items.length > 2 &&
          !(await this.ask("Закрыть остальные вкладки?", "Закрыть"))
        )
          return;
        if (tab) {
          x.select(tab);
          for (const other of [...x.items]) if (other !== tab) x.close(other);
        }
        return;
      case "tabMenu":
        if (tab)
          Menu.buildFromTemplate([
            {
              label: this.tr(tab.pinned ? "Открепить" : "Закрепить"),
              click: () => this.run("pin", tab.id),
            },
            {
              label: this.tr(tab.muted ? "Включить звук" : "Выключить звук"),
              click: () => this.run("mute", tab.id),
            },
            {
              label: this.tr("Группа"),
              submenu: [...new Set(x.items.map((i) => i.group).filter(Boolean))]
                .map((group) => ({
                  label: group,
                  click: () => this.run("group", tab.id, group),
                }))
                .concat([
                  {
                    label: this.tr("Новая группа"),
                    click: () =>
                      this.run(
                        "group",
                        tab.id,
                        this.tr("Группа") +
                          " " +
                          tab.id.toString().replace("-", ""),
                      ),
                  },
                  {
                    label: this.tr("Без группы"),
                    click: () => this.run("group", tab.id, ""),
                  },
                ]),
            },
            {
              label: this.tr("Дублировать"),
              click: () => this.run("duplicate", tab.id),
            },
            {
              label: this.tr("Закрыть остальные"),
              click: () => this.run("others", tab.id),
            },
            { label: this.tr("Закрыть вкладку"), click: () => x.close(tab) },
          ]).popup({ window: win });
        return;
      case "focus":
        win.webContents.focus();
        return this.send("focus");
      case "home":
        if (this.panel) {
          this.panel = "";
          this.panelData();
        }
        return x.home();
      case "history":
      case "settings":
      case "bookmarks":
      case "downloads":
        return x.add("", action);
      case "openLink":
        if (typeof a === "string" && web(a)) {
          x.add(a);
          return;
        }
        return;
      case "go": {
        const url = typeof a === "string" && address(a, s.engine);
        if (!url)
          return this.send(
            "notice",
            "Введите адрес HTTP(S) или поисковый запрос",
          );
        x.find(false);
        return x.load(t, url);
      }
      case "back":
        if (w?.navigationHistory.canGoBack()) w.navigationHistory.goBack();
        return;
      case "forward":
        if (w?.navigationHistory.canGoForward())
          w.navigationHistory.goForward();
        return;
      case "reload":
        if (t.error) x.load(t, t.url);
        else if (w?.isLoadingMainFrame()) w.stop();
        else w?.reload();
        return;
      case "hard":
        return w?.reloadIgnoringCache();
      case "in":
      case "out":
      case "reset":
        if (w) {
          w.zoomFactor =
            action === "reset"
              ? s.zoom / 100
              : Math.min(
                  3,
                  Math.max(0.5, w.zoomFactor + (action === "in" ? 0.1 : -0.1)),
                );
          this.render();
        }
        return;
      case "escape":
        if (this.panel) {
          this.panel = "";
          return this.panelData();
        }
        if (!x.finding) {
          if (w?.isLoading()) w.stop();
          w?.focus();
          this.send("escape");
          return;
        }
      case "endFind":
        x.find(false);
        this.render();
        w?.focus();
        return;
      case "find":
        if (w && !t.error) {
          x.find(true);
          this.render();
          this.send("find");
        }
        return;
      case "text":
        if (typeof a === "string" && a)
          w?.findInPage(a, { forward: b !== -1, findNext: b === 0 });
        else w?.stopFindInPage("clearSelection");
        return;
      case "bookmark":
        if (!t.error && web(t.url))
          toggle(p.bookmarks, { url: t.url, title: t.title });
        break;
      case "wallpaperError":
        return this.ask(
          "Не удалось сохранить фон. Выберите PNG, JPEG или WebP до 20 МБ.",
          "OK",
        );
      case "studio":
        if (t.url || t.page !== "home") return;
        if (a === "reset") {
          p[studioKey] = {
            ...defaultHome(),
            notes: p[studioKey].notes,
            tasks: p[studioKey].tasks,
            pins: p[studioKey].pins,
          };
          if (this.inPixel) {
            s.pixelDensity = 70;
            s.pixelIntensity = 80;
            s.pixelReduced = false;
          } else s.ambient = s.trail = true;
        } else if (a === "reorder") {
          if (!Array.isArray(b) || b.length !== 2) return;
          const [from, to] = b;
          if (
            ![from, to].every(
              (i) => Number.isInteger(i) && i >= 0 && i < p[linksKey].length,
            )
          )
            return;
          p[linksKey].splice(to, 0, p[linksKey].splice(from, 1)[0]);
        } else changeHome(p[studioKey], a, b);
        if (a === "notes") {
          p.schedule();
          for (const browser of windows)
            if (
              browser !== this &&
              browser.ctx === ctx &&
              browser.inPixel === this.inPixel
            )
              browser.send("notes", p[studioKey].notes);
          return;
        }
        return ctx.update("home");
      case "shortcut": {
        const url =
          typeof a === "string"
            ? web(/^https?:\/\//i.test(a) ? a : "https://" + a)
            : "";
        if (!url) return this.send("notice", "Проверьте адрес сайта");
        remember(
          p[linksKey],
          { url, title: String(b || new URL(url).hostname).slice(0, 60) },
          24,
        );
        break;
      }
      case "remove":
        {
          const key: string = a === "shortcuts" ? linksKey : a;
          if (key === "history" || key === "bookmarks" || key === linksKey) {
            p[key] = p[key].filter((l) => l.url !== b);
            if (web(b)) {
              const origin = new URL(b).origin;
              if (
                ![p.history, p.bookmarks, p.shortcuts, p.pixelShortcuts].some(
                  (list) =>
                    list.some((link) => new URL(link.url).origin === origin),
                )
              )
                delete p.icons[origin];
            }
          }
        }
        break;
      case "download":
        return ctx.downloads.act(a, b);
      case "panel":
        if (this.inPixel && a && a !== "studio") return;
        if (
          ![
            "",
            "history",
            "bookmarks",
            "downloads",
            "settings",
            "extensions",
            "overview",
            "studio",
          ].includes(a)
        )
          return;
        this.panel = a;
        this.panelData();
        return;
      case "panelWidth":
        if (Number.isInteger(a) && a >= 0 && a <= 700) {
          x.panelWidth = a;
          x.layout();
        }
        return;
      case "islandWidth":
        if (!this.inPixel) x.setSidebarWidth(a);
        return;
      case "toggleIsland":
        if (this.inPixel) return;
        s.collapsed = !s.collapsed;
        return ctx.update("island");
      case "toggleNight":
        if (this.inPixel) return;
        return night.set(
          "nightModeEnabled",
          !regular.profile.settings.nightModeEnabled,
        );
      case "setting":
        if (typeof a === "string" && Object.hasOwn(nightDefaults, a)) {
          if (wizard !== this) night.set(a, b);
          return;
        }
        change(s, a, b);
        if (wizard === this)
          void p.flush().catch(() => this.send("welcomeError"));
        snapshot();
        break;
      case "directory": {
        const result = await dialog.showOpenDialog(win, {
          properties: ["openDirectory", "createDirectory"],
        });
        if (!result.canceled) s.directory = result.filePaths[0];
        break;
      }
      case "revoke":
        if (typeof a === "string") delete p.grants[a];
        break;
      case "clear":
        if (!["history", "cookies", "cache"].includes(a)) return;
        if (
          !(await this.ask(
            a === "history"
              ? "Очистить всю историю посещений?"
              : a === "cookies"
                ? "Удалить cookies и данные сайтов? Может потребоваться повторный вход."
                : "Очистить кеш браузера?",
          ))
        )
          return;
        if (a === "history") {
          p.history = [];
          p.icons = {};
        }
        if (a === "cookies")
          await ctx.session.clearStorageData({ storages: ["cookies"] });
        if (a === "cache") await ctx.session.clearCache();
        this.send("notice", "Данные удалены");
        break;
      default:
        return;
    }
    ctx.update();
  }
}
