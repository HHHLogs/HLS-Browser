import { createHash } from "node:crypto";
import { DeepSleepController, type Phase } from "./sleep";
import { Vault, loginOrigin, generatedPassword, fillLogin } from "./vault";
import { translator, language, detect } from "./translate";
import { existsSync } from "node:fs";
import { loadShield, connection } from "./shield";
import { MenuHost, type MenuItem } from "./menu";
import { providerGroups } from "./resolvers";
import { resolverOptions, serviceFor } from "./connect";
import { IslandView } from "./island-view";
import { createUpdater, startInstaller } from "./update-windows";
import { changesUrl, type Updates } from "./updates";
import { shortcut } from "./shortcuts";
import { suggestions, type Suggestion } from "./suggestions";
import { SuggestionView } from "./suggestion-view";
import { clearSiteData } from "./site-data";
import { changeZoom } from "./zoom";
import { exportPage, pageMenu } from "./page-actions";
import { Fullscreen } from "./fullscreen";
import { ExtensionManager } from "./extensions";
import { defaultHome, changeHome, wallpapers } from "./home";
import {
  app,
  BrowserWindow,
  dialog,
  clipboard,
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
import { appearance, change, Profile, systemLanguage } from "./settings";
import { type Link, remember, pageTitle } from "./library";
import {
  unbookmarkedTabs,
  saveFolder,
  bookmarkStrip,
  folders,
  removeBookmark,
  saveBookmark,
} from "./bookmarks";

import { NightModeController, nightDefaults } from "./night";
let addons: ExtensionManager;
let night: NightModeController;
let updater: Updates | undefined;
let softwareGraphics = false;
const windows = new Set<Browser>();
let regular: Context;
let vault: Vault;
let vaultPath: string;
function expireClipboard(expected: string) {
  return setTimeout(() => {
    void clipboard
      .readText()
      .then((value) => {
        if (createHash("sha256").update(value).digest("hex") === expected)
          return clipboard.clear();
      })
      .catch(() => {});
  }, 30000);
}
let clipboardTimer: NodeJS.Timeout | undefined;
let sweepTimer: NodeJS.Timeout | undefined;
const deep = new DeepSleepController(
  () => [...windows],
  (value) => {
    if (value) {
      snapshot();
      vault.lock();
      clearInterval(sweepTimer);
    } else {
      startSweep();
      if (pendingLinks.length) setImmediate(() => openExternalLink());
    }
    for (const ctx of contexts()) {
      const { network } = ctx;
      network.smart.paused = value;
      if (value) {
        network.smart.cancel();
        network.checks.stop(true);
        network.recovery.cancel();
      } else network.configure();
    }
  },
);
function startSweep() {
  clearInterval(sweepTimer);
  sweepTimer = setInterval(() => {
    if (!deep.active)
      for (const b of windows) for (const tabs of b.spaces()) void tabs.sweep();
  }, 30000);
  sweepTimer.unref();
}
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
  if (deep.active) return;
  if (!wizard)
    for (const link of pendingLinks.splice(0)) browser.tabs.add(link);
}
function privateContext(source: Profile) {
  const profile = new Profile();
  profile.welcomeStep = null;
  profile.settings = {
    ...source.settings,
    smartAuto: false,
    videoDiagnostics: false,
    dnsBackup: "",
    saveHistory: false,
    restore: false,
    turbo: false,
    ask: true,
  };
  return new Context(profile, true);
}
let memorySample = { time: 0, used: 0 };
function snapshot() {
  if (exiting) return;
  const open = [...windows].filter((b) => !b.base.incognito && b.tabs.active);
  if (open.length) {
    // Loading, audio and title events do not usually change persisted tab data.
    const { windows: saved, settings } = regular.profile;
    if (
      settings.restore
        ? saved.length === open.length &&
          open.every((b, i) => b.matches(saved[i]))
        : !saved.length
    )
      return;
    regular.profile.windows = regular.profile.settings.restore
      ? open.map((b) => b.save())
      : [];
    regular.profile.schedule();
  }
}
function contexts() {
  return new Set([regular, ...[...windows].flatMap((b) => [b.base, b.ctx])]);
}
let networkTimer: NodeJS.Timeout | undefined;
function networkSignal(reason: string) {
  clearTimeout(networkTimer);
  const update = () => {
    for (const ctx of contexts()) ctx.network.signal(reason);
  };
  if (reason === "change") networkTimer = setTimeout(update, 400);
  else update();
}
export async function launch() {
  const profile = new Profile(
    path.join(app.getPath("userData"), "profile.json"),
  );
  profile.settings.language = systemLanguage(
    app.getPreferredSystemLanguages()[0] || app.getLocale(),
  );
  await Promise.all([profile.load(), loadShield()]);
  // Must precede updates, extension startup and session restore. No fallback
  // to the default "automatic" policy if a strict configuration is rejected.
  app.configureHostResolver(resolverOptions(profile.settings));
  updater = createUpdater((state) => {
    for (const b of windows)
      if (!b.ctx.incognito) b.send("updateStatus", state);
  });
  if (updater) {
    await updater.clean();
    updater.schedule(profile.settings.checkUpdates);
  }
  vaultPath = path.join(app.getPath("userData"), "vault.bin");
  vault = new Vault(vaultPath, (id) => {
    for (const b of windows)
      if (!b.win.isDestroyed() && b.win.id === id) b.send("vaultLocked");
  });
  startSweep();
  powerMonitor.on("lock-screen", () => vault.lock());
  powerMonitor.on("suspend", () => vault.lock());
  regular = new Context(profile);
  regular.network.smart.apply = (dnsProvider) => {
    app.configureHostResolver(
      resolverOptions({ ...profile.settings, secureDns: true, dnsProvider }),
    );
    for (const ctx of contexts()) {
      void ctx.session.clearHostResolverCache().catch(() => {});
      if (ctx !== regular)
        queueMicrotask(() => {
          if (!exiting) ctx.network.signal("dns");
        });
    }
  };
  addons = new ExtensionManager(regular.session, profile);
  await addons.restore();
  softwareGraphics = !!app
    .getGPUFeatureStatus()
    .gpu_compositing?.includes("disabled");
  night = new NightModeController(profile.settings, () => {
    profile.schedule();
    // Only update shell state. Rebuilding a page here would discard input and scroll.
    for (const browser of windows) {
      browser.tabs.layout();
      browser.render();
    }
  });
  night.check();
  powerMonitor.on("suspend", () => networkSignal("suspend"));
  powerMonitor.on("resume", () => {
    night.check();
    networkSignal("resume");
  });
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
    vault.lock();
    clearInterval(sweepTimer);
    night.stop();
    updater?.stop();
    clearTimeout(networkTimer);
    for (const ctx of contexts()) {
      ctx.network.dispose();
    }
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
  private shellMenu = false;
  private shellDialog = false;
  private menus = new MenuHost(
    this.win,
    () => {
      const { settings: s } = this.ctx.profile;
      return {
        owner: this.tabs.active.id,
        source:
          this.tabs.active.error || this.tabs.covered
            ? undefined
            : this.tabs.current,
        appearance: {
          theme: this.inPixel
            ? "pixel"
            : regular.profile.settings.nightModeEnabled
              ? "night"
              : s.theme,
          turbo: s.turboMode,
          language: s.language,
          accent: s.accent,
          font: s.font,
        },
      };
    },
    (input) => {
      const cmd = shortcut(input, this.tabs.finding);
      if (!cmd || cmd === "escape") return false;
      this.menus.hide(true);
      if (typeof cmd === "number")
        this.tabs.select(
          this.tabs.items[cmd === 9 ? this.tabs.items.length - 1 : cmd - 1],
        );
      else this.run(cmd);
      return true;
    },
  );
  private fullscreen = new Fullscreen(this.win, (origin) =>
    this.send("fullscreen", origin),
  );
  private addressList = new SuggestionView(this.win);
  private choices?: { token: number; rows: Suggestion[]; tab: number };
  private dismissSuggestions() {
    this.addressList.hide();
    if (this.choices) this.send("dismissSuggestions");
    this.choices = undefined;
  }
  tabs: Tabs;
  private standard: Tabs;
  private rail = new IslandView(this.win, (id) => {
    if (!this.inPixel && !this.base.profile.settings.collapsed) {
      this.win.webContents.focus();
      this.send("railClick", id);
    }
  });
  private pixel?: Tabs;
  get ctx() {
    return this.tabs.ctx;
  }
  private createTabs(ctx: Context, pixel: boolean) {
    let pending = false;
    const space = new Tabs(
      this.win,
      ctx,
      (w) => this.bind(w),
      () => {
        if (pending) return;
        pending = true;
        setImmediate(() => {
          pending = false;
          if (!windows.has(this)) return;
          if (!pixel) snapshot();
          if (this.tabs === space) this.render();
        });
      },
      pixel,
      pixel
        ? undefined
        : (v, y, h) => this.rail.sync(v, ctx.profile.settings, y, h),
    );
    return space;
  }
  spaces() {
    return this.pixel ? [this.standard, this.pixel] : [this.standard];
  }
  private tool?: { name: string; tab: number; url?: string; selection: string };
  private closeOnWake = false;
  private shellShot?: string;
  private shot?: {
    image: string;
    x: number;
    y: number;
    width: number;
    height: number;
  };
  private closeTool() {
    if (!this.tool) return;
    if (this.tool.name === "vault") vault.lock(this.win.id);
    this.tool = undefined;
    this.send("toolDismiss");
    this.tabs.covered = false;
    this.tabs.layout();
  }
  private async capture() {
    const view = this.tabs.active.view;
    if (!view || this.tabs.active.error || !view.getVisible()) return;
    let timer: NodeJS.Timeout | undefined;
    try {
      const frame = await Promise.race([
        view.webContents.capturePage(),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), 600);
        }),
      ]);
      if (!frame || frame.isEmpty() || view !== this.tabs.active.view) return;
      const [w, h] = this.win.getContentSize(),
        b = view.getBounds();
      const image = frame.resize({
        width: Math.min(frame.getSize().width, 1200),
        quality: "good",
      });
      return {
        image: "data:image/jpeg;base64," + image.toJPEG(78).toString("base64"),
        x: b.x / w,
        y: b.y / h,
        width: b.width / w,
        height: b.height / h,
      };
    } catch {
      return;
    } finally {
      clearTimeout(timer);
    }
  }
  private async openTool(name: string, selection = "") {
    if (
      !["sleep", "vault", "translate", "shield"].includes(name) ||
      typeof selection !== "string" ||
      this.pendingDialog ||
      this.editing ||
      deep.active
    )
      return;
    const { active: t, current: w } = this.tabs;
    if (name === "translate" && (!w || t.error || !web(w.getURL()))) return;
    this.menus.hide();
    this.dismissSuggestions();
    const tool = (this.tool = {
      name,
      tab: t.id,
      url: w?.getURL(),
      selection: selection.slice(0, 12000),
    });
    const shot = await this.capture();
    if (this.tool !== tool || deep.active || this.win.isDestroyed()) return;
    this.tabs.covered = true;
    this.tabs.layout();
    this.win.webContents.focus();
    this.send("toolOpen", {
      name,
      shot,
      created: existsSync(vaultPath),
      origin: loginOrigin(tool.url ?? ""),
      site: !t.error && w ? connection(w.getURL()) : undefined,
      counts: this.ctx.shield.counts,
      translated: t.translation?.translated,
      selected: !!tool.selection,
    });
    if (name === "translate" && w) {
      const from = tool.selection
        ? language(tool.selection)
        : await detect(w).catch(() => "");
      if (this.tool === tool) this.send("detected", from);
    }
  }
  private async vaultAction(action: string, value: any) {
    const tool = this.tool,
      id = this.win.id;
    const privateMode = this.ctx.incognito;
    try {
      if (action === "lock") return vault.lock(id);
      if (action === "unlock" || action === "create") {
        if (privateMode && action === "create") return;
        await vault.unlock(id, value, action === "create");
      } else if (action === "save" || action === "delete") {
        if (privateMode) throw Error("private");
        await vault.update(id, value, action === "delete");
      } else if (action === "generate" && vault.open(id) && !privateMode)
        return this.send("generated", generatedPassword());
      else if (action === "fill" || action === "copy") {
        const entry = vault.entry(id, value);
        if (action === "copy" && !privateMode) {
          await clipboard.writeText(entry.secret);
          clearTimeout(clipboardTimer);
          clipboardTimer = expireClipboard(
            createHash("sha256").update(entry.secret).digest("hex"),
          );
          clipboardTimer.unref();
          return this.send("vaultMessage", "Пароль скопирован на 30 секунд");
        }
        const page = this.tabs.current;
        if (
          action !== "fill" ||
          !page ||
          page.getURL() !== tool?.url ||
          !(await fillLogin(page, entry))
        )
          throw Error("form");
        if (this.tool === tool) this.closeTool();
        return;
      } else return;
      if (this.tool !== tool || !vault.open(id)) return;
      const entries = vault
        .list(id)
        .filter(
          (e) => !privateMode || e.origin === loginOrigin(tool?.url ?? ""),
        );
      this.send("vaultList", entries);
    } catch {
      if (this.tool === tool)
        this.send(
          "vaultMessage",
          action === "fill"
            ? "Нет подходящей формы входа с тем же источником"
            : action === "unlock"
              ? "Неверный мастер-пароль или повреждённое хранилище"
              : "Проверьте данные и доступ к хранилищу",
        );
    }
  }
  private async translateAction(action: string, options: any) {
    const tool = this.tool,
      tab = this.tabs.active,
      translation = tab.translation;
    if (!tool || !translation || tool.url !== this.tabs.current?.getURL())
      return;
    try {
      if (action === "restore") {
        await translation.restore();
        if (this.tool === tool) this.closeTool();
        return;
      }
      const { from, to } = options;
      if (
        !["ru", "en"].includes(from) ||
        !["ru", "en"].includes(to) ||
        from === to
      )
        throw Error("pair");
      change(this.ctx.profile.settings, "translationTarget", to);
      this.ctx.update();
      if (tool.selection) {
        const [text] = await translator.translate([tool.selection], from, to);
        if (this.tool === tool) this.send("translationText", text);
      } else {
        await translation.begin(from, to);
        if (this.tool === tool) {
          this.closeTool();
          this.send("notice", "HLS Translate · Перевод страницы…");
        }
      }
    } catch {
      if (this.tool === tool) this.send("translationStatus", "error");
    }
  }
  blocked() {
    return (
      wizard === this ||
      !!this.pendingDialog ||
      !!this.editing ||
      !!this.tool ||
      this.shellDialog ||
      this.tabs.covered
    );
  }
  async protected() {
    for (const tabs of this.spaces()) {
      if (tabs.ctx.downloads.summary.count) return true;
      for (const t of tabs.items)
        if (t.sleep && (await t.sleep.protected())) return true;
    }
    return false;
  }
  instant() {
    return this.ctx.profile.settings.turboMode || this.win.isMinimized();
  }
  fullyFrozen() {
    return this.spaces().every((space) =>
      space.items.every((t) => !t.view || t.error || t.sleep?.frozen),
    );
  }
  async prepare(all: boolean) {
    this.fullscreen.stop();
    this.dismissSuggestions();
    this.menus.hide();
    let timer: NodeJS.Timeout | undefined;
    const [view, shell] = await Promise.all([
      this.capture(),
      Promise.race([
        this.win.capturePage().catch(() => undefined),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), 800);
        }),
      ]),
    ]).finally(() => clearTimeout(timer));
    this.shot = view;
    if (shell && !shell.isEmpty())
      this.shellShot =
        "data:image/jpeg;base64," +
        shell
          .resize({ width: Math.min(1600, shell.getSize().width) })
          .toJPEG(83)
          .toString("base64");
    if (this.win.isDestroyed()) return;
    this.win.webContents.focus();
    await Promise.all(this.spaces().map((tabs) => tabs.prepare(all)));
  }
  sleepPhase(phase: Phase) {
    this.send("deepPhase", { phase, shot: this.shot, shell: this.shellShot });
    this.shellShot = undefined;
    this.shot = undefined;
    if (phase === "Sleeping" && this.closeOnWake)
      setImmediate(() => deep.wake());
    if (phase === "Awake") {
      this.render();
      this.tabs.current?.focus();
      if (this.closeOnWake) {
        this.closeOnWake = false;
        setImmediate(() => {
          if (!this.win.isDestroyed()) this.win.close();
        });
      }
    }
  }
  async resume() {
    await Promise.all(this.spaces().map((tabs) => tabs.resume()));
  }
  private get inPixel() {
    return this.tabs === this.pixel;
  }
  matches(saved: Profile["windows"][number]) {
    return this.standard.matches(saved);
  }
  save() {
    return this.standard.save();
  }

  // Pixel owns a fresh memory partition and profile on each entry. Only
  // Standard can survive the switch or participate in session restoration.
  private destroyPixel() {
    const space = this.pixel;
    if (!space) return;
    this.pixel = undefined;
    space.ctx.listeners.delete(this.refresh);
    space.clearClosed();
    for (const tab of space.items.splice(0)) space.dispose(tab);
    space.ctx.dispose();
  }
  private switchSpace(animated: boolean) {
    this.dismissSuggestions();
    this.addressList.dispose();
    this.panel = "";
    this.settingsTarget = undefined;
    this.ctx.listeners.delete(this.refresh);
    this.tabs.suspend();
    if (this.inPixel) {
      this.tabs = this.standard;
      this.destroyPixel();
      this.standard.syncZoom();
    } else {
      const context = privateContext(this.base.profile);
      context.profile.settings.bookmarkBar = false;
      this.pixel = this.createTabs(context, true);
      this.tabs = this.pixel;
    }
    this.ctx.listeners.add(this.refresh);
    this.tabs.covered = animated;
    this.tabs.activate();
    this.send("icons", this.ctx.profile.icons);
    this.refresh();
    this.send("switched");
    snapshot();
  }
  private panel = "";
  private settingsTarget?: {
    tab: number;
    topic: "scrollConnect" | "scrollAddons" | "scrollPrivacy" | "scrollUpdate";
  };
  private resumePage = false;
  private panelData() {
    const p = this.ctx.profile;
    const key = this.panel;
    const items =
      key === "settings"
        ? p.grants
        : key === "downloads"
          ? this.ctx.downloads.list()
          : key === "bookmarks" || key === "history"
            ? p[key]
            : [];
    this.send("panelData", { key, items });
  }
  private editing?: { original?: Link; batch?: Link[] };
  private editBookmark(original?: Link, batch?: Link[]) {
    this.menus.hide();
    this.dismissSuggestions();
    this.editing = { original, batch };
    this.tabs.covered = true;
    this.tabs.layout();
    this.win.webContents.focus();
    this.send("bookmarkEditor", {
      original,
      count: batch?.length,
      folders: folders(this.ctx.profile.bookmarks),
    });
  }
  private finishBookmark() {
    this.editing = undefined;
    this.send("closeBookmark");
    this.tabs.covered = false;
    this.tabs.layout();
  }
  private bookmarkMenu(link: Link) {
    const commands = [
      ["Открыть в новой вкладке", "openLink"],
      ["Открыть в фоновой вкладке", "openBackground"],
      ["Открыть в новом окне", "openWindow"],
      ["Открыть в приватном окне", "openPrivate"],
      ["Копировать ссылку", "copyUrl"],
      ["Изменить закладку", "editBookmark"],
    ];
    this.menus.open(
      commands.map(([label, action]) => ({
        label: this.tr(label),
        click: () => this.run(action, link.url),
      })),
    );
  }
  private folderMenu(folder: string) {
    const links = this.ctx.profile.bookmarks.filter((l) => l.folder === folder);
    if (!links.length) return;
    const items: MenuItem[] = links.slice(0, 100).map((link) => ({
      label: link.title.slice(0, 90),
      click: () => this.run("go", link.url),
    }));
    items.push(
      { type: "separator" },
      {
        label:
          this.tr("Открыть все в новых вкладках") + " (" + links.length + ")",
        click: () => this.run("openFolder", folder),
      },
      { label: this.tr("Все закладки"), click: () => this.run("bookmarks") },
    );
    this.menus.open(items);
  }
  private confirmedClose = false;
  private pendingDialog?: (accepted: boolean) => void;
  private ask(message: string, confirm = "Удалить") {
    if (this.pendingDialog || this.editing) return Promise.resolve(false);
    this.menus.hide();
    this.fullscreen.stop();
    this.dismissSuggestions();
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
    readonly base: Context,
    saved?: Profile["windows"][number],
  ) {
    const { win } = this,
      w = win.webContents;
    const ctx = base;
    this.standard = this.createTabs(ctx, false);
    this.tabs = this.standard;
    if (!ctx.incognito && ctx.profile.welcomeStep !== null && !wizard)
      wizard = this;
    windows.add(this);
    ctx.listeners.add(this.refresh);
    this.bind(w);
    w.setWindowOpenHandler(() => ({ action: "deny" }));
    w.on("will-navigate", (e) => e.preventDefault());
    w.on("context-menu", (_, p) => {
      if (!p.isEditable) return;
      this.menus.open(
        [
          {
            label: this.tr("Отменить ввод"),
            enabled: p.editFlags.canUndo,
            click: () => w.undo(),
          },
          {
            label: this.tr("Повторить ввод"),
            enabled: p.editFlags.canRedo,
            click: () => w.redo(),
          },
          { type: "separator" },
          {
            label: this.tr("Вырезать"),
            enabled: p.editFlags.canCut,
            click: () => w.cut(),
          },
          {
            label: this.tr("Копировать"),
            enabled: p.editFlags.canCopy,
            click: () => w.copy(),
          },
          {
            label: this.tr("Вставить"),
            enabled: p.editFlags.canPaste,
            click: () => w.paste(),
          },
          {
            label: this.tr("Выделить всё"),
            enabled: p.editFlags.canSelectAll,
            click: () => w.selectAll(),
          },
        ],
        { x: p.x, y: p.y },
        w,
      );
    });
    w.on("did-finish-load", () => this.send("icons", this.ctx.profile.icons));
    w.on("render-process-gone", () => {
      this.closeTool();
      vault.lock(this.win.id);
      this.shellMenu = this.shellDialog = false;
      this.addressList.dispose();
      this.pendingDialog?.(false);
      this.editing = undefined;
      if (!win.isDestroyed() && !exiting) w.reload();
    });
    win.on("resize", () => {
      this.dismissSuggestions();
      this.tabs.layout();
    });
    win.on("restore", () => this.tabs.active?.translation?.poll());
    win.on("minimize", () => {
      this.tabs.active?.translation?.pause();
      vault.lock(win.id);
    });
    win.on("blur", () => this.dismissSuggestions());
    win.on("closed", () => this.addressList.dispose());
    win.on("maximize", () => this.render());
    win.on("unmaximize", () => this.render());
    win.on("close", (event) => {
      if (deep.active && !exiting) {
        event.preventDefault();
        this.closeOnWake = true;
        deep.wake();
        return;
      }
      this.closeTool();
      const hasTransfers =
        ((ctx.incognito ||
          ![...windows].some((b) => b !== this && b.base === ctx)) &&
          ctx.downloads.summary.count > 0) ||
        !!this.pixel?.ctx.downloads.summary.count;
      if (
        !exiting &&
        !this.confirmedClose &&
        (hasTransfers ||
          this.standard.items.length + (this.pixel?.items.length ?? 0) > 1) &&
        wizard !== this
      ) {
        event.preventDefault();
        void this.ask(
          hasTransfers
            ? "При закрытии окна текущие загрузки прервутся. Закрыть окно?"
            : "Закрыть все вкладки этого окна?",
          "Закрыть",
        ).then((ok) => {
          if (ok && !win.isDestroyed()) {
            this.confirmedClose = true;
            win.close();
          }
        });
        return;
      }
      this.pendingDialog?.(false);
      this.fullscreen.stop();
      snapshot();
      if (wizard === this) wizard = undefined;
      windows.delete(this);
      ctx.listeners.delete(this.refresh);
      this.rail.dispose();
      this.destroyPixel();
      for (const tab of this.standard.items) this.standard.dispose(tab);
      ctx.dispose();
      snapshot();
    });
    void w.loadFile(path.join(__dirname, "../ui/index.html"));
    this.standard.restore(saved);
    if (wizard === this && this.tabs.active?.url) this.tabs.add();
    else this.tabs.activate();
  }
  send(topic: string, data: unknown = null) {
    if (
      !this.win.isDestroyed() &&
      !this.win.webContents.isDestroyed() &&
      !this.win.webContents.isCrashed()
    )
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
    if (
      this.tool &&
      (this.tool.tab !== this.tabs.active.id ||
        this.tool.url !== this.tabs.current?.getURL())
    )
      this.closeTool();
    this.menus.sync();
    this.fullscreen.check(this.tabs);
    this.send("state", {
      ...this.tabs.state(),
      pixel: this.inPixel,
      wallpaper: this.inPixel ? "auto" : p.studio.wallpaper,
      extensions: incognito ? [] : addons.list(),
      welcomeStep: wizard === this ? p.welcomeStep : null,
      incognito,
      max: this.win.isMaximized(),
      siteZoom:
        t.page === "settings" || this.panel === "settings" ? p.siteZoom : {},
      marked: p.bookmarks.some((b) => b.url === t.url),
      settings: incognito
        ? { ...p.settings, ...night.sharedSettings() }
        : p.settings,
      engines: Object.keys(engines),
      directory: p.settings.directory || app.getPath("downloads"),
      version: app.getVersion(),
      connect: this.connectionState(),
      update: incognito ? undefined : updater?.state,
      chromium: process.versions.chrome,
      softwareGraphics,
    });
  }
  private connectionState() {
    const { secureDns, dnsProvider } = regular.profile.settings;
    const show = !this.ctx.incognito && this.connectVisible();
    return {
      secureDns,
      dnsProvider: regular.network.smart.trial ?? dnsProvider,
      dnsBackup: this.ctx.incognito ? "" : regular.profile.settings.dnsBackup,
      trial: !!regular.network.smart.trial,
      ...this.ctx.network.state(),
      groups: show ? providerGroups : undefined,
      checks: show ? this.ctx.network.checks.state() : undefined,
    };
  }
  private connectVisible() {
    const t = this.tabs.active;
    return (
      this.panel === "smart" ||
      this.panel === "smartDetails" ||
      this.panel === "connect" ||
      this.panel === "settings" ||
      (t && !t.url && t.page === "settings")
    );
  }
  private async readServiceTabs() {
    const space = this.tabs;
    const active = space.active;
    // At most one snapshot per service. Prefer the tab that opened Settings.
    const seen = new Set<string>();
    const pages = [...space.items]
      .reverse()
      .sort(
        (a, b) =>
          2 * (Number(b === active) - Number(a === active)) +
          Number(b.id === active.opener) -
          Number(a.id === active.opener),
      )
      .flatMap((t) => {
        const service = serviceFor(t.url);
        if (!service || seen.has(service) || !t.view || t.error) return [];
        seen.add(service);
        return [t.view.webContents];
      });
    const samples = await Promise.all(
      pages.map(async (w) => {
        const item = await space.ctx.network.metrics.read(w);
        if (!item || w.isDestroyed()) return;
        const pid = w.getOSProcessId();
        const cpu =
          item.service === "youtube" && item.player
            ? app.getAppMetrics().find((m) => m.pid === pid)?.cpu
                .percentCPUUsage
            : undefined;
        return { ...item, cpu };
      }),
    );
    if (
      this.tabs === space &&
      this.connectVisible() &&
      active === space.active &&
      !this.win.isDestroyed()
    )
      this.send("serviceSamples", samples.filter(Boolean));
  }
  private reportTransfers() {
    const report = this.ctx.downloads.summary;
    const { count, progress, paused } = report;
    this.win.setProgressBar(count ? (progress ?? 2) : -1, {
      mode: !count
        ? "none"
        : paused
          ? "paused"
          : progress === null
            ? "indeterminate"
            : "normal",
    });
    this.send("transferProgress", report);
  }
  refresh = (page?: string, origin?: string) => {
    if (this.win.isDestroyed() || this.win.webContents.isDestroyed()) return;
    if (page === "blockedDownload")
      return this.send("notice", "HLS Shield · Опасная загрузка заблокирована");
    if (page === "connect") {
      this.send("connectionState", this.connectionState());
      return;
    }
    if (page === "icon" && origin) {
      this.send("icon", { origin, image: this.ctx.profile.icons[origin] });
      return;
    }
    if (page === "downloads" || !page) this.reportTransfers();
    if (page === "downloads") {
      if (this.panel === "downloads" || this.tabs.active?.page === "downloads")
        this.send("transfers", this.ctx.downloads.list());
      return;
    }
    if (page === "zoom") {
      this.tabs.syncZoom();
      this.render();
      page = "settings";
    }
    if (
      page === "island" &&
      this.ctx.profile.settings.collapsed &&
      this.panel
    ) {
      this.panel = "";
      this.panelData();
    }
    if (page === "island") {
      this.tabs.layout();
      return this.send("island", !this.ctx.profile.settings.collapsed);
    }
    if (
      page === "history" &&
      !this.tabs.active?.url &&
      this.tabs.active?.page === "home"
    ) {
      if (this.panel === page) this.panelData();
      const config = this.ctx.profile.studio;
      if (!config.layout.includes("recent") || config.hidden.includes("recent"))
        return;
      page = "home";
    }
    if (page && this.tabs.active?.page !== page) {
      if (this.panel === page) this.panelData();
      return;
    }
    this.tabs.layout();
    this.render();
    if (!page && this.ctx.profile.settings.bookmarkBar)
      this.send("bookmarkStrip", bookmarkStrip(this.ctx.profile));
    if (
      this.panel &&
      (!page ||
        this.panel === page ||
        (this.panel === "themes" && page === "home"))
    )
      this.panelData();
    const t = this.tabs.active;
    if (!t || t.url) return;
    const p = this.ctx.profile;
    this.send("data", {
      page: t.page,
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
            ? this.ctx.downloads.list()
            : t.page === "home"
              ? this.inPixel
                ? p.pixelShortcuts
                : p.shortcuts
              : p[t.page],
    });
  };
  bind(w: WebContents) {
    if (w !== this.win.webContents) {
      this.fullscreen.bind(w, () => this.tabs);
      this.ctx.fullscreen.set(w, async (origin) => {
        const ready = () =>
          windows.has(this) &&
          !w.isDestroyed() &&
          !this.win.isMinimized() &&
          this.tabs.current === w &&
          !this.tabs.covered &&
          !this.tabs.active.error &&
          wizard !== this;
        if (!ready() || !w.isFocused() || this.fullscreen.active) return false;
        const initial = w.getURL();
        const ok = await this.ask(
          this.tr(
            "Разрешить сайту открыть страницу на весь экран? Для выхода нажмите Esc.",
          ) +
            "\n" +
            origin,
          "Разрешить один раз",
        );
        if (!ready() || w.getURL() !== initial) return false;
        if (!ok) {
          w.focus();
          this.send(
            "notice",
            "Полный экран отклонён. Для нового запроса обновите страницу.",
          );
          return false;
        }
        w.focus();
        return true;
      });
      w.on("focus", () => {
        if (this.tabs.current !== w) return;
        if (!this.choices) this.send("dismissSuggestions");
        this.dismissSuggestions();
      });
      w.on("zoom-changed", (_, direction) => {
        if (this.tabs.current === w) this.run(direction);
      });
      w.on("context-menu", (_, params) => {
        if (this.tabs.current !== w || this.tabs.covered) return;
        const bounds = this.tabs.active.view?.getBounds();
        if (!bounds) return;
        this.menus.open(
          pageMenu(w, params, this.ctx.profile, (action, value) => {
            if (this.tabs.current === w) this.run(action, value);
          }),
          { x: bounds.x + (params.x || 0), y: bounds.y + (params.y || 0) },
        );
      });
    }
    w.on("before-mouse-event", (_, input) => {
      if (input.type !== "mouseDown") return;
      if (this.menus.external) this.menus.hide();
      if (w === this.tabs.current && this.panel === "smart")
        this.run("panel", "");
    });
    w.on("before-input-event", (e, i) => {
      if (deep.active || this.tool) return;
      if (i.type !== "keyDown" || this.pendingDialog || this.editing) return;
      const cmd = shortcut(i, this.tabs.finding);
      if (!cmd) return;
      if (
        w === this.win.webContents &&
        (this.shellDialog || (cmd === "escape" && this.shellMenu))
      )
        return;
      if (this.menus.active) {
        this.menus.hide(true);
        if (cmd === "escape") {
          e.preventDefault();
          return;
        }
      }
      if (cmd === "escape" && this.choices && w === this.win.webContents)
        return;
      if (
        cmd === "fullscreen" ||
        (cmd === "escape" && this.fullscreen.active)
      ) {
        e.preventDefault();
        if (!i.isAutoRepeat) {
          this.dismissSuggestions();
          this.fullscreen.toggle(this.tabs);
        }
        return;
      }
      if (wizard === this) return;
      e.preventDefault();
      if (typeof cmd === "number") {
        this.fullscreen.stop();
        this.tabs.select(
          this.tabs.items[cmd === 9 ? this.tabs.items.length - 1 : cmd - 1],
        );
      } else this.run(cmd);
    });
  }
  menu() {
    const items = [
      ["new", "Новая вкладка", "Ctrl+T"],
      ...(!this.inPixel ? [["window", "Новое окно", "Ctrl+N"]] : []),
      ["private", "Приватное окно", "Ctrl+Shift+N"],
      ["reopen", "Открыть закрытую вкладку", "Ctrl+Shift+T"],
      ...(this.tabs.recentlyClosed().length
        ? [["recent", "Недавно закрытые", ""]]
        : []),
      ["history", "История", "Ctrl+H"],
      ["bookmarks", "Закладки", "Ctrl+Shift+O"],
      ...(this.tabs.items.some((v) => v.url && !v.error)
        ? [["bookmarkAll", "Сохранить вкладки в папку", "Ctrl+Shift+D"]]
        : []),
      [
        "bookmarkBar",
        this.ctx.profile.settings.bookmarkBar
          ? "Скрыть панель закладок"
          : "Показать панель закладок",
        "Ctrl+Shift+B",
      ],
      ["downloads", "Загрузки", "Ctrl+J"],
      ...(this.tabs.current || this.tabs.active.page !== "home"
        ? [["find", "Найти на странице", "Ctrl+F"]]
        : []),
      ...(this.tabs.current && !this.tabs.active.error
        ? [
            ["savePage", "Сохранить страницу", "Ctrl+S"],
            ["pdf", "Сохранить как PDF", "Ctrl+Shift+P"],
            ["print", "Печать", "Ctrl+P"],
          ]
        : []),
      ...(!this.ctx.incognito ? [["addonSettings", "Расширения", ""]] : []),
      ["connectSettings", "HLS Connect", ""],
      ["settings", "Настройки", "Ctrl+,"],
    ];
    if (!this.tabs.current) {
      this.send(
        "nightMenu",
        items.map(([action, label, shortcut]) => [
          this.tr(label),
          action,
          shortcut,
        ]),
      );
      return;
    }
    const list: MenuItem[] = items.map(([action, label, accelerator]) => ({
      label: this.tr(label),
      accelerator: accelerator || undefined,
      enabled: action !== "find" || !this.tabs.active.error,
      click: () => this.run(action),
    }));
    if (this.tabs.current && !this.tabs.active.error)
      list.splice(
        list.findIndex((i) => i.accelerator === "Ctrl+F"),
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
    this.menus.open(list);
  }
  private siteItems(origin: string): MenuItem[] {
    const p = this.ctx.profile;
    const secure = origin.startsWith("https:");
    const options: MenuItem[] = permissions.map((key, i) => ({
      type: "checkbox",
      enabled: secure,
      label: this.tr(["Уведомления", "Камера и микрофон", "Геолокация"][i]),
      checked: secure && !!p.grants[origin]?.includes(key),
      click: () => {
        if (!secure) return;
        const list = new Set(p.grants[origin]);
        if (!list.has(key)) list.add(key);
        else list.delete(key);
        if (list.size) p.grants[origin] = [...list];
        else delete p.grants[origin];
        this.ctx.update("settings");
        this.send("notice", "Обновите страницу для применения разрешений");
      },
    }));
    return [
      { label: origin, enabled: false },
      {
        label: this.tr(secure ? "Соединение по HTTPS" : "Не защищено"),
        enabled: false,
      },
      { type: "separator" },
      ...options,
      {
        label: this.tr("Сбросить разрешения"),
        enabled: !!p.grants[origin]?.length,
        click: () => this.run("revoke", origin),
      },
      { type: "separator" },
      {
        label: this.tr("Удалить данные этого сайта"),
        click: () => this.run("clearSite", origin),
      },
      {
        label: this.tr("Конфиденциальность и безопасность"),
        click: () => this.run("privacy"),
      },
    ];
  }
  siteMenu(): MenuItem {
    const url = web(this.tabs.current?.getURL() || "");
    const enabled =
      !!url && url === this.tabs.active.url && !this.tabs.active.error;
    return {
      label: this.tr("Информация о сайте"),
      enabled,
      submenu: enabled ? this.siteItems(new URL(url).origin) : [],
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
    if (deep.active) {
      if (action === "sleepAck") deep.ack(this, a);
      if (action === "wake") deep.wake();
      if (action === "ready") {
        this.refresh();
        this.sleepPhase(deep.phase);
      }
      if (!["min", "max", "quit"].includes(action)) return;
    }
    if (action === "shellDialog") {
      this.shellDialog = a === true;
      return;
    }
    if (action === "shellMenu") {
      this.shellMenu = a === true;
      return;
    }
    if (action === "menuAnchor") return this.menus.position(a);
    if (action === "menuChoice") return this.menus.pick(a, b);

    if (
      [
        "close",
        "select",
        "switchSpace",
        "new",
        "panel",
        "focus",
        "go",
        "goNew",
        "reload",
        "back",
        "forward",
        "fullscreen",
      ].includes(action)
    )
      this.menus.hide();
    if (action === "networkSignal") {
      if (["online", "offline", "change"].includes(a)) networkSignal(a);
      return;
    }
    if (
      this.fullscreen.active &&
      ![
        "memory",
        "in",
        "out",
        "reset",
        "panelWidth",
        "serviceSamples",
        "hideSuggestions",
        "setting",
        "openBackground",
      ].includes(action)
    )
      this.fullscreen.stop();
    const tab = x.items.find((v) => v.id === a);
    const s = p.settings;
    const studioKey = this.inPixel ? "pixelStudio" : "studio",
      linksKey = this.inPixel ? "pixelShortcuts" : "shortcuts";
    if (
      action === "switchSpace" &&
      (this.pendingDialog || this.editing || wizard === this)
    )
      return this.send("switched");
    if (this.editing) {
      const original = this.editing.original;
      if (action === "saveBookmark") {
        const error = this.editing.batch
          ? saveFolder(p, this.editing.batch, a?.folder)
          : saveBookmark(p, original, a);
        if (error) return this.send("bookmarkError", error);
      } else if (action === "deleteBookmark" && original) {
        if (!p.bookmarks.includes(original))
          return this.send("bookmarkError", "Закладка изменена в другом окне");
        removeBookmark(p, original.url);
      } else if (action !== "cancelBookmark") return;
      this.finishBookmark();
      if (action !== "cancelBookmark") ctx.update();
      return;
    }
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
        "memory",
      ].includes(action)
    )
      return;
    if (action === "toolClose") return this.closeTool();
    if (action === "vault" && this.tool?.name === "vault")
      return this.vaultAction(a, b);
    if (
      action === "translate" &&
      (a === "run" || a === "restore") &&
      this.tool?.name === "translate"
    )
      return this.translateAction(a, b);
    if (action === "deepSleep") {
      this.closeTool();
      if ([...windows].some((w) => w.blocked()))
        return this.send(
          "notice",
          "Сначала закройте открытые диалоги во всех окнах",
        );
      const full = s.deepSleepAll;
      const result = await deep.enter(
        () =>
          this.ask(
            full
              ? "Усыпить все вкладки, включая исключения Smart Sleep? Видео и музыка будут приостановлены. Звонки и фоновые операции могут прерваться. Загрузки файлов продолжатся."
              : "Вкладки с загрузками, медиапотоками, формами или другими активными задачами останутся работать. Усыпить остальные?",
            "Продолжить",
          ),
        full,
      );
      if (result === false)
        this.send(
          "notice",
          "Не удалось усыпить все вкладки. Глубокий сон отменён.",
        );
      return;
    }
    if (action === "tool" || action === "translateText") {
      if (this.tool) this.closeTool();
      return this.openTool(
        action === "translateText" ? "translate" : a,
        action === "translateText" ? a : "",
      );
    }
    if (action === "tabSleep" && tab) {
      if (tab.sleep?.frozen) await tab.sleep.wake();
      else if (!(await x.sleepTab(tab.id)))
        this.send("notice", "Вкладка активна, защищена или занята");
      return;
    }
    if (
      this.tool &&
      ![
        "setting",
        "min",
        "max",
        "quit",
        "memory",
        "networkSignal",
        "hideSuggestions",
        "panelWidth",
      ].includes(action)
    )
      this.closeTool();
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
      case "exitFullscreen":
        return;
      case "siteInfo":
        if (!w || t.error || !web(t.url) || w.getURL() !== t.url) return;
        return this.menus.open(this.siteItems(new URL(t.url).origin));
      case "clearSite": {
        if (
          !w ||
          t.error ||
          !web(t.url) ||
          w.getURL() !== t.url ||
          new URL(t.url).origin !== a
        )
          return;
        const prompt =
          this.tr(
            "Удалить данные этого сайта и cookies связанного домена? Может потребоваться повторный вход.",
          ) +
          "\n" +
          a;
        if (!(await this.ask(prompt))) return;
        await clearSiteData(ctx.session, a);
        this.send("notice", "Данные удалены");
        return;
      }
      case "updateCheck":
        if (!ctx.incognito) await updater?.check();
        return;
      case "updateChanges":
        if (!ctx.incognito && updater) x.add(changesUrl);
        return;
      case "updateDownload":
        if (!ctx.incognito) await updater?.download();
        return;
      case "updateCancel":
        if (!ctx.incognito) updater?.cancel();
        return;
      case "updateInstall": {
        if (ctx.incognito || !updater?.ready || exiting) return;
        const busy = () =>
          [...windows].some(
            (b) =>
              b.base.downloads.summary.count > 0 ||
              b.ctx.downloads.summary.count > 0,
          );
        const warning =
          "Дождитесь завершения загрузок во всех окнах перед установкой.";
        if (busy()) return this.send("notice", warning);
        if (
          !(await this.ask(
            "Браузер закроет все окна и запустит установщик. Сохраните изменения на страницах. Приватные вкладки будут закрыты. Продолжить?",
            "Закрыть и установить",
          ))
        )
          return;
        await updater.install(async (file) => {
          snapshot();
          await regular.profile.flush();
          if (exiting || !windows.has(this)) return false;
          if (busy()) {
            this.send("notice", warning);
            return false;
          }
          await startInstaller(file);
          return true;
        });
        return;
      }
      case "resetNetwork":
        if (
          ctx.incognito ||
          !this.connectVisible() ||
          a !== undefined ||
          b !== undefined
        )
          return;
        ctx.network.smart.cancel();
        p.networkProfiles = [];
        return ctx.update();
      case "dnsCheckAll":
        if (!s.connectEnabled || ctx.network.smart.busy) return;
        if (ctx.incognito || !this.connectVisible()) return;
        if (a === "stop") {
          ctx.network.checks.stop();
          for (const fn of ctx.listeners) fn("connect");
        } else if (a === "start") await ctx.network.checks.run();
        return;
      case "connectCheck":
        if (a === undefined && b === undefined && this.connectVisible())
          await ctx.network.diagnose();
        return;
      case "serviceSamples":
        if (
          a === undefined &&
          b === undefined &&
          s.connectEnabled &&
          this.connectVisible()
        )
          await this.readServiceTabs();
        return;
      case "connectSettings":
      case "updateSettings":
      case "privacy":
      case "addonSettings": {
        if (action === "updateSettings" && (ctx.incognito || !updater)) return;
        if (action === "addonSettings" && ctx.incognito) return;
        if (this.panel) {
          this.panel = "";
          this.panelData();
        }
        const topic =
          action === "connectSettings"
            ? "scrollConnect"
            : action === "updateSettings"
              ? "scrollUpdate"
              : action === "privacy"
                ? "scrollPrivacy"
                : "scrollAddons";
        if (!t.url && t.page === "settings") return this.send(topic);
        // Wait for this specific tab's first data paint. Sending an extra
        // refresh here would immediately discard the focused control.
        const target = x.add("", "settings");
        this.settingsTarget = { tab: target.id, topic };
        return;
      }
      case "addonMenu": {
        if (ctx.incognito) return;
        const items: MenuItem[] = addons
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
        return this.menus.open(items);
      }
      case "addon": {
        if (ctx.incognito) return;
        try {
          await addons.command(win, a, b, (name) =>
            this.ask(this.tr("Удалить расширение?") + "\n" + name),
          );
        } catch (error) {
          if (!win.isDestroyed())
            await this.ask(
              this.tr("Не удалось загрузить или изменить расширение") +
                "\n" +
                this.tr(
                  "Проверьте manifest.json, совместимость с Manifest V3 и отсутствие дубликатов.",
                ),
              "OK",
            );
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
        this.menus.dispose();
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
      case "translationError":
        return this.send("notice", "Не удалось перевести текст");
      case "featureMenu":
        this.menus.open([
          {
            label: "Smart Sleep",
            glyph: "moon",
            click: () => this.run("tool", "sleep"),
          },
          {
            label: "HLS Vault",
            glyph: "lock-keyhole",
            click: () => this.run("tool", "vault"),
          },
          {
            label: "HLS Translate",
            glyph: "languages",
            enabled: !!w && !t.error,
            click: () => this.run("tool", "translate"),
          },
          {
            label: "HLS Shield",
            glyph: "shield-check",
            click: () => this.run("tool", "shield"),
          },
          { type: "separator" },
          {
            label: "HLS Deep Sleep",
            glyph: "bed-double",
            click: () => this.run("deepSleep"),
          },
        ]);
        return;
      case "ready":
        if (!this.resumePage) x.covered = false;
        if (!this.panel) x.panelWidth = 0;
        // After a shell reload there may be no exit animation to acknowledge.
        this.dismissWelcome();
        this.refresh();
        if (this.settingsTarget?.tab === t.id)
          this.send(this.settingsTarget.topic);
        this.settingsTarget = undefined;
        return;
      case "menu":
        this.dismissSuggestions();
        return this.menu();
      case "engineMenu":
        return this.menus.open(
          Object.keys(engines).map((name) => ({
            type: "radio",
            checked: s.engine === name,
            label: this.tr(name),
            click: () => this.run("setting", "engine", name),
          })),
        );
      case "min":
        return win.minimize();
      case "max":
        return win.isMaximized() ? win.unmaximize() : win.maximize();
      case "quit":
        return win.close();
      case "window":
        if (this.inPixel) return x.add();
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
        return x.reopen(a);
      case "recent": {
        const entries = x.recentlyClosed();
        if (entries.length)
          this.menus.open(
            entries.map(({ id, title, image, glyph }) => ({
              image,
              glyph,
              label: title.slice(0, 90),
              click: () => x.reopen(id),
            })),
          );
        return;
      }
      case "moveLeft":
      case "moveRight": {
        const adjacent =
          x.items[x.items.indexOf(t) + (action === "moveLeft" ? -1 : 1)];
        if (adjacent) x.move(t.id, adjacent.id);
        snapshot();
        return this.render();
      }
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
        const now = Date.now();
        if (now - memorySample.time >= 2000)
          memorySample = {
            time: now,
            used:
              app
                .getAppMetrics()
                .reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024,
          };
        return this.send("memory", {
          used: memorySample.used,
          total: totalmem() / 1048576,
        });
      }
      case "background": {
        const link = p[linksKey].find((l) => l.url === a);
        if (link)
          x.add(link.url, "home", false).title = pageTitle(
            link.url,
            link.title,
          );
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
        this.menus.open(
          x.items.map((item) => ({
            label: item.url
              ? pageTitle(item.url, item.title)
              : this.tr(item.title),
            image: item.url
              ? this.ctx.profile.icons[new URL(item.url).origin]
              : undefined,
            type: "radio" as const,
            checked: item === x.active,
            click: () => x.select(item),
          })),
        );
        return;
      case "copyTab":
        if (tab && web(tab.url)) clipboard.writeText(tab.url);
        return;
      case "duplicate":
        if (tab) x.duplicate(tab);
        return;
      case "others":
      case "right": {
        if (!tab) return;
        const batch = x.candidates(tab, action);
        if (
          !batch.length ||
          (batch.length > 1 &&
            !(await this.ask(
              action === "others"
                ? "Закрыть остальные незакреплённые вкладки?"
                : "Закрыть незакреплённые вкладки справа?",
              "Закрыть",
            )))
        )
          return;
        if (!x.items.includes(tab)) return;
        if (batch.includes(x.active)) x.select(tab);
        for (const other of batch.reverse())
          if (x.items.includes(other) && !other.pinned) x.close(other);
        return;
      }
      case "tabMenu":
        if (tab)
          this.menus.open([
            ...(tab.view && tab !== t && !tab.error
              ? [
                  {
                    label: this.tr(
                      tab.sleep?.frozen
                        ? "Разбудить вкладку"
                        : "Усыпить вкладку",
                    ),
                    glyph: "moon",
                    click: () => this.run("tabSleep", tab.id),
                  },
                ]
              : []),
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
              label: this.tr("Копировать адрес страницы"),
              enabled: !!web(tab.url),
              click: () => this.run("copyTab", tab.id),
            },
            {
              label: this.tr("Закрыть вкладки справа"),
              enabled: x.candidates(tab, "right").length > 0,
              click: () => this.run("right", tab.id),
            },
            {
              label: this.tr("Закрыть остальные"),
              enabled: x.candidates(tab, "others").length > 0,
              click: () => this.run("others", tab.id),
            },
            { label: this.tr("Закрыть вкладку"), click: () => x.close(tab) },
          ]);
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
      case "openWindow":
      case "openPrivate": {
        if (typeof a !== "string" || !web(a)) return;
        if (this.inPixel) return x.add(a);
        const destination = new Browser(
          action === "openPrivate" || ctx.incognito
            ? privateContext(p)
            : regular,
        );
        return destination.tabs.load(destination.tabs.active, a);
      }
      case "openBackground":
        if (typeof a === "string" && web(a)) x.add(a, "home", false);
        return;
      case "openLink":
        if (typeof a === "string" && web(a)) {
          x.add(a);
          return;
        }
        return;
      case "suggest": {
        if (typeof a !== "string" || !Number.isSafeInteger(b)) return;
        const rows = suggestions(p, this.inPixel, a);
        this.choices = { token: b, rows, tab: t.id };
        return this.send("suggestions", this.choices);
      }
      case "placeSuggestions": {
        if (
          this.choices?.token !== a ||
          !this.choices ||
          this.choices.tab !== t.id ||
          !w ||
          t.error ||
          !b ||
          !Number.isInteger(b.selected) ||
          !this.choices.rows[b.selected]
        )
          return;
        return this.addressList.show(
          {
            ...this.choices,
            selected: b.selected,
            language: s.language,
            theme: this.inPixel
              ? "pixel"
              : regular.profile.settings.nightModeEnabled
                ? "night"
                : s.theme,
            engine: s.engine,
          },
          b.left,
          b.width,
        );
      }
      case "hideSuggestions":
        this.choices = undefined;
        return this.addressList.hide();
      case "goNew":
      case "go": {
        const url = typeof a === "string" && address(a, s.engine);
        if (!url)
          return this.send(
            "notice",
            "Введите адрес HTTP(S) или поисковый запрос",
          );
        x.find(false);
        if (action === "goNew") return x.add(url);
        return x.load(t, url);
      }
      case "back":
      case "forward":
        return x.navigate(action);
      case "trail":
        if (a === "back" || a === "forward")
          x.historyMenu(a, (items) => this.menus.open(items));
        return;
      case "reload":
        if (t.error) x.load(t, t.url);
        else if (w?.isLoadingMainFrame()) w.stop();
        else w?.reload();
        return;
      case "hard":
        return w?.reloadIgnoringCache();
      case "pdf":
      case "savePage":
      case "print":
        if (w && !t.error && w.getURL() === t.url) {
          try {
            if (await exportPage(win, w, p, action))
              this.send("notice", "Страница сохранена");
          } catch {
            if (!win.isDestroyed())
              await this.ask(
                action === "print"
                  ? "Не удалось напечатать страницу"
                  : "Не удалось сохранить страницу. Проверьте путь и расширение файла.",
                "OK",
              );
          }
        }
        return;
      case "forgetZoom":
        if (typeof a === "string" && Object.hasOwn(p.siteZoom, a)) {
          delete p.siteZoom[a];
          ctx.update("zoom");
        }
        return;
      case "in":
      case "out":
      case "reset":
        if (w && !t.error && web(w.getURL())) {
          changeZoom(p, w.getURL(), action);
          ctx.update("zoom");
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
      case "findPrevious":
      case "findNext":
        if (x.finding) this.send("repeatFind", action === "findNext" ? 1 : -1);
        return;
      case "find":
        win.webContents.focus();
        if (!w) return this.send("focusFilter");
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
        if (!t.url || t.error) return this.run("bookmarks");
        if (web(t.url)) {
          const existing = p.bookmarks.find((link) => link.url === t.url);
          if (existing) return this.editBookmark(existing);
          const error = saveBookmark(p, undefined, {
            url: t.url,
            title: t.title,
          });
          this.send("notice", error || "Закладка добавлена");
        }
        break;
      case "bookmarkAll": {
        const batch = unbookmarkedTabs(p.bookmarks, x.items);
        if (!batch.length)
          return this.send("notice", "Нет новых сайтов для сохранения");
        return this.editBookmark(undefined, batch);
      }
      case "bookmarkBar":
        s.bookmarkBar = !s.bookmarkBar;
        break;
      case "editBookmark":
      case "bookmarkMenu": {
        if (a === undefined && action === "editBookmark")
          return this.editBookmark();
        const link = p.bookmarks.find((l) => l.url === a);
        if (!link) return;
        return action === "editBookmark"
          ? this.editBookmark(link)
          : this.bookmarkMenu(link);
      }
      case "folderMenu":
        if (typeof a === "string" && a) this.folderMenu(a);
        return;
      case "openFolder": {
        if (typeof a !== "string" || !a) return;
        const links = p.bookmarks.filter((l) => l.folder === a);
        if (
          links.length > 8 &&
          !(await this.ask(
            "Открыть все сайты этой папки в новых вкладках?",
            "Открыть",
          ))
        )
          return;
        if (win.isDestroyed()) return;
        for (const link of links) x.add(link.url, "home", false);
        if (links.length)
          this.send("notice", "Закладки открыты в фоновых вкладках");
        return;
      }
      case "copyUrl":
        if (typeof a === "string" && web(a)) clipboard.writeText(a);
        return;
      case "appearance":
        if (this.inPixel || this.panel !== "themes") return;
        if (a === "reset") {
          Object.assign(s, appearance);
          p.studio.wallpaper = "auto";
        } else if (a === "preset" && wallpapers.includes(b?.wallpaper)) {
          changeHome(p.studio, "wallpaper", b.wallpaper);
          change(s, "accent", b.accent);
        } else if (a === "wallpaper") changeHome(p.studio, "wallpaper", b);
        else if (typeof a === "string" && Object.hasOwn(appearance, a))
          change(s, a, b);
        else return;
        return ctx.update();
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
            if (key === "bookmarks") removeBookmark(p, b);
            else p[key] = p[key].filter((l) => l.url !== b);
            if (web(b)) {
              const origin = new URL(b).origin;
              if (
                ![p.history, p.bookmarks, p.shortcuts, p.pixelShortcuts].some(
                  (list) =>
                    list.some((link) => new URL(link.url).origin === origin),
                )
              ) {
                delete p.icons[origin];
                ctx.update("icon", origin);
              }
            }
          }
        }
        break;
      case "download": {
        const error = await ctx.downloads.act(a, b);
        if (error) this.send("notice", error);
        return;
      }
      case "clearDownloads":
        if (
          await this.ask(
            "Очистить список завершённых загрузок? Файлы останутся на диске.",
            "Очистить",
          )
        )
          ctx.downloads.clearFinished();
        return;
      case "panel":
        if (
          this.inPixel &&
          a &&
          !["studio", "smart", "smartDetails"].includes(a)
        )
          return;
        if (
          ![
            "",
            "history",
            "bookmarks",
            "downloads",
            "settings",
            "extensions",
            "overview",
            "themes",
            "connect",
            "smart",
            "smartDetails",
            "studio",
          ].includes(a)
        )
          return;
        this.panel = a;
        if (["settings", "connect", "smart", "smartDetails"].includes(a))
          this.render();
        this.panelData();
        return;
      case "panelWidth":
        if (Number.isInteger(a) && a >= 0 && a <= 700) {
          x.panelWidth = a;
          x.layout();
        }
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
        if (
          [
            "connectEnabled",
            "smartAuto",
            "videoDiagnostics",
            "dnsBackup",
          ].includes(a)
        ) {
          if (wizard === this || !this.connectVisible()) return;
          if (
            a === "dnsBackup"
              ? ctx.incognito || typeof b !== "string" || b === s.dnsProvider
              : typeof b !== "boolean"
          )
            return;
          const previous = s[a as keyof typeof s];
          change(s, a, b);
          if (previous === s[a as keyof typeof s]) return;
          if (a === "videoDiagnostics")
            ctx.network.metrics.configure(
              s.connectEnabled,
              s.videoDiagnostics,
              s.turboMode,
            );
          else ctx.network.configure();
          return ctx.update();
        }
        if (a === "secureDns" || a === "dnsProvider") {
          if (ctx.incognito || wizard === this) return;
          const candidate = { ...s };
          change(candidate, a, b);
          if (
            candidate[a as "secureDns" | "dnsProvider"] ===
            s[a as "secureDns" | "dnsProvider"]
          )
            return;
          try {
            ctx.network.smart.cancel();
            app.configureHostResolver(resolverOptions(candidate));
          } catch {
            this.send(
              "notice",
              "Не удалось изменить DNS. Сохранены предыдущие настройки.",
            );
            return this.refresh();
          }
          change(s, a, b);
          if (s.dnsBackup === s.dnsProvider) s.dnsBackup = "";
          for (const context of contexts()) {
            void context.session.clearHostResolverCache().catch(() => {});
            context.network.signal("dns");
          }
          ctx.update();
          return;
        }
        if (a === "autoRecover" && b === false) ctx.network.recovery.cancel();
        if (typeof a === "string" && Object.hasOwn(nightDefaults, a)) {
          if (!this.inPixel && wizard !== this) night.set(a, b);
          return;
        }
        if (a === "checkUpdates") {
          if (
            !updater ||
            ctx.incognito ||
            wizard === this ||
            typeof b !== "boolean"
          )
            return;
          updater.schedule(b);
        }
        change(s, a, b);
        if (a === "sleepExcept" || a === "smartSleep")
          for (const window of windows)
            for (const space of window.spaces())
              if (space.ctx === ctx)
                for (const item of space.items)
                  if (item.sleep?.frozen) void item.sleep.wake();
        if (a === "turboMode")
          ctx.network.metrics.configure(
            s.connectEnabled,
            s.videoDiagnostics,
            s.turboMode,
          );
        if (a === "zoom") return ctx.update("zoom");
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
        if (typeof a === "string" && Object.hasOwn(p.grants, a)) {
          delete p.grants[a];
          this.send("notice", "Обновите страницу для применения разрешений");
        }
        break;
      case "clear":
        if (!["history", "cookies", "cache"].includes(a)) return;
        if (
          !(await this.ask(
            a === "history"
              ? "Очистить всю историю посещений?"
              : a === "cookies"
                ? "Удалить все cookies? Может потребоваться повторный вход."
                : "Очистить кеш браузера?",
          ))
        )
          return;
        if (a === "history") {
          for (const browser of windows)
            if (browser.ctx === ctx) {
              browser.tabs.clearClosed();
              browser.dismissSuggestions();
              browser.send("icons", {});
            }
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
