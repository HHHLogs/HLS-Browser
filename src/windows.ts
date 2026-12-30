import { translator } from "./translate";
import { DownloadBubble } from "./download-bubble";
import { BrowserTray, type TrayAction } from "./tray";
import { installCertificatePolicy } from "./certificates";
import { SecurityDesk } from "./security-desk";
import { RootWatch } from "./root-watch";
import { readRoots } from "./windows-roots";
import { CrashBudget, watchRenderer } from "./responsiveness";
import { BrowserMenus } from "./menus";
import {
  connectionState,
  connectVisible,
  readServiceTabs,
} from "./network-panel";
import { updateCommand } from "./update-commands";
import { record } from "./profile-data";
import { Rules } from "./filters";
import { compileApart, download, ListFolder } from "./list-files";
import { ListUpdates } from "./list-updates";
import { bindAutofill } from "./autofill";
import type { Offer } from "./login-offers";
import { ProfileKey } from "./profile-key";
import { Tidy } from "./tidy";
import { loadRules, protection } from "./shield";
import { providers, resolverOptions } from "./connect";
import { DnsGuard } from "./dns-guard";
import { checkEndpoint } from "./resolvers";
import { DeepSleepController, type Phase } from "./sleep";
import { Vault } from "./vault";
import { ToolDesk, type Shot } from "./tool-desk";
import { SecretClipboard } from "./secret-clipboard";
import { pageShot, windowShot } from "./shots";
import { MenuHost, type MenuItem } from "./menu";
import { IslandView } from "./island-view";
import { createUpdater } from "./update-windows";
import { type Updates } from "./updates";
import { shortcut } from "./shortcuts";
import { suggestions, type Suggestion } from "./suggestions";
import { SuggestionView } from "./suggestion-view";
import { clearSiteData, clearSitesData } from "./site-data";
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
  ClipboardItem,
  shell,
  ipcMain,
  net,
  powerMonitor,
  safeStorage,
  Menu,
  type WebContents,
} from "electron";
import { totalmem } from "node:os";
import path from "node:path";
import { address, web, engines } from "./navigation";
import { Context } from "./sessions";

import { Tabs } from "./tabs";
import { requestDefaultBrowser } from "./default-browser";
import { appearance, change, Profile, systemLanguage } from "./settings";
import { type Link, remember, pageTitle } from "./library";
import { CopyDesk, type Prompt } from "./copy-desk";
import { FolderDesk } from "./folder-desk";
import { ShellPainter } from "./icon-painter";
import { NetIconSource } from "./icon-source";
import { IconFinder } from "./site-icons";
import { ProfileIcons, TabIcons } from "./tab-icons";
import { Migration } from "./migration";
import { ProfileCopy } from "./profile-copy";
import { localDisk, OtherBrowsers } from "./other-browsers";
import {
  adoptBookmarks,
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
let desk: SecurityDesk | undefined;
let updater: Updates | undefined;
let tidy: Tidy;
let lists: ListUpdates;
let dns: DnsGuard;
// Chromium's own switch for "no requests that nobody asked for".
const quiet = () => app.commandLine.hasSwitch("disable-background-networking");
const refreshLists = (enabled: boolean) => lists.schedule(enabled && !quiet());
const reviewDns = () => {
  if (!quiet()) void dns.review();
};
function resolverChanged() {
  for (const context of contexts()) {
    void context.session.clearHostResolverCache().catch(() => {});
    context.network.signal("dns");
  }
}
let softwareGraphics = false;
let screenLocked = false;
const windows = new Set<Browser>();
let regular: Context;
let vault: Vault;
let vaultPath: string;
const secrets = new SecretClipboard(clipboard, ClipboardItem);
let sweepTimer: NodeJS.Timeout | undefined;
const deep = new DeepSleepController(
  () => [...windows],
  (value) => {
    if (value) {
      snapshot();
      vault.lock();
      translator.releaseIdle();
    } else {
      if (pendingLinks.length) setImmediate(() => openExternalLink());
    }
    updatePower();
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
function updatePower() {
  if (exiting) return;
  const open = [...windows];
  const hidden = open.every((b) => b.isInBackground);
  regular.profile.setResting(deep.active || hidden);
  // Privacy expiry keeps its normal cadence. Persistence itself is event
  // driven, so no 30-second wakeups for a fully hidden, quiet profile.
  const maintenance =
    regular.profile.settings.historyDays !== 0 ||
    open.some((browser) =>
      browser.spaces().some((tabs) => {
        const s = tabs.ctx.profile.settings;
        return (
          (!browser.isInBackground || !s.persistence) &&
          (s.smartSleep || s.sleepTabs)
        );
      }),
    );
  if (deep.active || !maintenance || !open.length) {
    clearInterval(sweepTimer);
    sweepTimer = undefined;
    return;
  }
  if (sweepTimer) return;
  let sweepCount = 0;
  sweepTimer = setInterval(() => {
    for (const scope of tidy.expire()) regular.update(scope);
    sweepCount++;
    if (!deep.active)
      for (const b of windows)
        for (const tabs of b.spaces()) {
          if (b.isInBackground && tabs.ctx.profile.settings.persistence)
            continue;
          void tabs.sweep();
          if (sweepCount % 2 === 0)
            void tabs
              .releaseIdle()
              .catch(() => console.warn("Tab suspension failed"));
        }
  }, 30000);
  sweepTimer.unref();
}
let exiting = false;
let wizard: Browser | undefined;
const pendingLinks: string[] = [];
let recent: Browser | undefined;
const tray = new BrowserTray((action) => {
  if (exiting) return;
  const target =
    wizard ??
    recent ??
    [...windows].find((b) => !b.base.incognito) ??
    [...windows][0];
  if (target)
    void target
      .trayAction(action)
      .catch((e) => console.error("Tray action failed", e));
});
function syncTray() {
  if (exiting) return;
  const s = regular.profile.settings;
  const wasAvailable = tray.available;
  tray.configure(s.closeToTray, s.language === "en", deep.active);
  if (wasAvailable && !tray.available)
    for (const b of windows)
      if (!b.win.isVisible() && !b.win.isMinimized()) b.win.show();
}
export function openExternalLink(url?: string) {
  let browser = wizard ?? [...windows].find((b) => !b.ctx.incognito);
  if (url) pendingLinks.push(url);
  if (!browser && regular && !exiting && pendingLinks.length)
    browser = new Browser(regular);
  if (!browser) return;
  if (browser.win.isMinimized()) browser.win.restore();
  if (tray.available && !browser.win.isVisible()) browser.win.show();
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
  // Protection chosen for a site holds in private windows too.
  Object.assign(profile.guarded, source.guarded);
  const context = new Context(profile, true);
  context.onTrust = (event) => desk?.announce(context, event);
  return context;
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
    // Another network may close the way to the service, or open it.
    if (reason !== "offline" && reason !== "suspend") reviewDns();
  };
  if (reason === "change") networkTimer = setTimeout(update, 400);
  else update();
}
export async function launch() {
  const folder = app.getPath("userData");
  const profile = new Profile(
    path.join(folder, "profile.json"),
    await new ProfileKey(
      path.join(folder, "profile.key"),
      safeStorage,
    ).obtain(),
  );
  profile.settings.language = systemLanguage(
    app.getPreferredSystemLanguages()[0] || app.getLocale(),
  );
  await profile.load();
  if (profile.recovered)
    await dialog.showMessageBox({
      type: "warning",
      message: profile.translate(
        "Профиль повреждён. Проверьте восстановленные настройки и разрешения сайтов.",
      ),
    });
  // Must precede updates, extension startup and session restore. No fallback
  // to the default "automatic" policy if a strict configuration is rejected.
  app.configureHostResolver(resolverOptions(profile.settings));
  lists = new ListUpdates(
    new ListFolder(path.join(app.getPath("userData"), "lists")),
    {
      fetch: download,
      compile: compileApart,
      open: (bytes) => new Rules(bytes),
    },
    protection,
    () => {
      for (const b of windows) b.send("listStatus", lists.state);
    },
  );
  // Before the first page. Other protections work without the lists.
  await loadRules(await lists.restore()).catch((e) =>
    console.error("Advertising rules are unavailable", e),
  );
  refreshLists(profile.settings.updateLists);
  updater = createUpdater((state) => {
    for (const b of windows)
      if (!b.ctx.incognito) b.send("updateStatus", state);
  });
  if (updater) {
    await updater.restore();
    updater.schedule(profile.settings.checkUpdates);
  }
  installCertificatePolicy((page) => {
    if (page.isDestroyed()) return;
    const b = [...windows].find(
      (b) =>
        b.tabs.current === page &&
        !b.win.isDestroyed() &&
        b.win.isFocused() &&
        !b.tabs.covered &&
        wizard !== b,
    );
    if (b) return { win: b.win, tr: (s) => b.ctx.profile.translate(s) };
  });
  vaultPath = path.join(app.getPath("userData"), "vault.bin");
  vault = new Vault(vaultPath, (id) => {
    for (const b of windows)
      if (!b.win.isDestroyed() && b.win.id === id) {
        b.menus.hide();
        b.send("vaultLocked");
      }
  });
  powerMonitor.on("lock-screen", () => {
    vault.lock();
    screenLocked = true;
    for (const window of windows) window.syncScreen();
  });
  powerMonitor.on("unlock-screen", () => {
    screenLocked = false;
    for (const window of windows) window.syncScreen();
  });
  powerMonitor.on("suspend", () => vault.lock());
  regular = new Context(profile);
  tidy = new Tidy(profile, async () => {
    await clearSitesData(regular.session);
    await regular.session.clearCache();
  });
  // Again at the start: the last time the browser could have been killed.
  await tidy.leave();
  tidy.expire();
  regular.onTrust = (event) => {
    desk?.announce(regular, event);
    if (event.kind === "changed") profile.schedule();
  };
  const roots = new RootWatch(
    path.join(app.getPath("userData"), "windows-roots.json"),
    { read: readRoots },
    (fresh) => desk?.announceRoots(fresh),
  );
  desk = new SecurityDesk(windows, roots, async (text) =>
    clipboard.writeText(text),
  );
  if (process.platform === "win32") roots.start();
  dns = new DnsGuard(profile.settings, {
    online: () => net.isOnline(),
    check: (provider) =>
      checkEndpoint(
        regular.session,
        providers[provider],
        AbortSignal.timeout(5000),
      ).catch(() => false),
    apply: (provider) => {
      const { settings } = profile;
      app.configureHostResolver(
        resolverOptions({
          secureDns: !!provider,
          dnsProvider: provider ?? settings.dnsProvider,
        }),
      );
      if (settings.dnsBackup === settings.dnsProvider) settings.dnsBackup = "";
      resolverChanged();
      regular.update();
    },
    lost: () => {
      for (const b of windows)
        b.send(
          "notice",
          "Зашифрованный DNS сейчас недоступен. Имена сайтов видит ваш провайдер.",
        );
    },
  });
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
  ipcMain.on("command", (e, action: unknown, ...args: unknown[]) => {
    const b = [...windows].find(
      (b) => !b.win.isDestroyed() && b.win.webContents === e.sender,
    );
    if (b && e.senderFrame === e.sender.mainFrame && typeof action === "string")
      b.run(action, args[0], args[1]);
  });
  app.on("before-quit", (e) => {
    if (exiting) return;
    e.preventDefault();
    snapshot();
    vault.lock();
    clearInterval(sweepTimer);
    night.stop();
    roots.stop();
    updater?.stop();
    clearTimeout(networkTimer);
    for (const ctx of contexts()) {
      ctx.network.dispose();
    }
    exiting = true;
    tray.dispose();
    const close = async () => {
      await tidy.leave();
      await profile.flush();
    };
    void Promise.allSettled([close(), secrets.clear()]).then(() => app.quit());
  });
  app.on("window-all-closed", () => app.quit());
  const saved = profile.settings.restore ? profile.windows : [];
  if (saved.length) for (const state of saved) new Browser(regular, state);
  else new Browser(regular);
  syncTray();
  if (pendingLinks.length || wizard) openExternalLink();
  reviewDns();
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
  private bubble = new DownloadBubble(
    this.win,
    (id, action) => {
      if (action === "all") this.run("downloads");
      else this.run("download", id, action);
    },
    () => {
      this.win.webContents.focus();
      this.send("downloadFocus");
    },
    (w) => this.bindShortcuts(w),
  );
  private transferData() {
    return { ...this.overlayAppearance(), rows: this.ctx.downloads.recent() };
  }
  private overlayAppearance() {
    const s = this.ctx.profile.settings;
    return {
      accent: s.accent,
      font: s.font,
      theme: this.inPixel
        ? "pixel"
        : regular.profile.settings.nightModeEnabled
          ? "night"
          : s.theme,
      language: s.language,
      turbo: s.turboMode,
    };
  }
  private shellMenu = false;
  private shellDialog = false;
  readonly menus = new MenuHost(
    this.win,
    () => ({
      owner: this.tabs.active.id,
      source:
        this.tabs.active.error || this.tabs.covered
          ? undefined
          : this.tabs.current,
      appearance: this.overlayAppearance(),
    }),
    (input) => {
      const cmd = shortcut(input, this.tabs.finding);
      if (!cmd || cmd === "escape") return false;
      this.menus.hide(true);
      if (typeof cmd === "number") this.tabs.selectNumber(cmd);
      else this.run(cmd);
      return true;
    },
  );
  readonly folderDesk = new FolderDesk<Tabs["items"][number]>({
    tabs: () => this.tabs,
    tr: (text) => this.tr(text),
    prompt: (question) => this.prompt(question),
    ask: (...content) => this.ask(...content),
    menu: (items) => this.menus.open(items),
    row: ({ url, title }) => ({
      label: url ? pageTitle(url, title) : this.tr(title),
      image: url ? this.ctx.profile.icons[new URL(url).origin] : undefined,
      glyph: "globe",
    }),
  });
  private lists = new BrowserMenus(this);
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
      this.bubble.close();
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
      (w) => {
        this.bind(w);
        bindAutofill(w, ctx, vault, {
          id: this.win.id,
          ready: () =>
            !this.win.isDestroyed() &&
            this.win.isFocused() &&
            !this.occupied &&
            !this.tabs.covered &&
            !this.tabs.active.error &&
            this.tabs.current === w &&
            !this.fullscreen.active,
          refresh: () => {
            if (!this.win.isDestroyed() && this.tabs.current === w) {
              this.tabs.layout();
              this.render();
            }
          },
          menu: (rows, x, y) => {
            const bounds = this.tabs.active.view?.getBounds();
            if (bounds)
              this.menus.open(
                rows,
                {
                  x: bounds.x + x * w.zoomFactor,
                  y: bounds.y + y * w.zoomFactor,
                },
                w,
              );
          },
          unlock: () => this.run("tool", "vault"),
        });
      },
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
        : (v, y, h) => {
            if (!this.backgrounded)
              this.rail.sync(v, ctx.profile.settings, y, h);
          },
      new TabIcons(
        new IconFinder(new NetIconSource(ctx.session), this.painter),
        new ProfileIcons(ctx),
        (origin, image) => {
          if (this.tabs === space) this.send("icon", { origin, image });
        },
        () => new Promise((done) => setTimeout(done, 1000)),
      ),
    );
    return space;
  }
  private painter = new ShellPainter(
    (id, image) => this.send("paintIcon", { id, image }),
    (run) => setTimeout(run, 4000),
  );
  private sendIcons() {
    this.send("icons", {
      ...this.ctx.profile.icons,
      ...this.tabs.icons?.all(),
    });
  }
  spaces() {
    return this.pixel ? [this.standard, this.pixel] : [this.standard];
  }
  private tools = new ToolDesk(this, vault, vaultPath, secrets);
  private migration = new Migration(
    new OtherBrowsers(process.env.LOCALAPPDATA || "", localDisk),
    {
      openTabs: (tabs) => this.tabs.adopt(tabs),
      addBookmarks: (links) => {
        const count = adoptBookmarks(this.ctx.profile, links);
        if (count) this.ctx.update("bookmarks");
        return count;
      },
      report: (state) => this.send("moveState", state),
    },
  );
  private copies = new CopyDesk(
    {
      profile: regular.profile,
      tr: (text) => this.tr(text),
      prompt: (question) => this.prompt(question),
      ask: (...content) => this.ask(...content),
      notice: (text) => this.send("notice", text),
      pickFile: (kind) => this.pickFile(kind),
      placeCopy: (kind) => this.placeCopy(kind),
      openTabs: (tabs) => this.standard.adopt(tabs),
      snapshot,
      changed: () => {
        for (const scope of ["history", "bookmarks"]) regular.update(scope);
        regular.update();
      },
      restart: () => {
        // A link from the first start must not open once more.
        app.relaunch({
          args: process.argv.slice(1).filter((arg) => !web(arg)),
        });
        app.quit();
      },
    },
    new ProfileCopy(vaultPath),
  );
  private exitAfterWake = false;
  async trayAction(action: TrayAction) {
    const win = this.win;
    if (win.isDestroyed()) return;
    if (action === "exit") {
      if ([...contexts()].some((ctx) => ctx.downloads.summary.count)) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        if (deep.active) {
          this.exitAfterWake = true;
          deep.wake();
          return;
        }
        if (
          !(await this.ask(
            "Выход прервёт текущие загрузки. Выйти из браузера?",
            "Выйти",
          ))
        )
          return;
      }
      app.quit();
      return;
    }
    if (
      action === "sleep" &&
      !deep.active &&
      !wizard &&
      !win.isVisible() &&
      !this.blocked()
    ) {
      await this.command("deepSleep");
      if (deep.active && !win.isDestroyed()) win.hide();
      return;
    }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (action === "show" || wizard) return;
    if (deep.active) {
      if (action === "sleep") deep.wake();
      return;
    }
    if (this.blocked()) return;
    if (action === "pixel") {
      if (!this.inPixel) this.run("switchSpace", false);
    } else this.run(action === "sleep" ? "deepSleep" : action);
  }
  private closeOnWake = false;
  private shellShot?: string;
  private shot?: Shot;
  get occupied() {
    return !!this.pendingDialog || !!this.editing || deep.active;
  }
  makeRoom() {
    this.bubble.close();
    this.menus.hide();
    this.dismissSuggestions();
  }
  capture() {
    return pageShot(this.win, this.tabs);
  }
  rememberLogin(origin: string, login: string) {
    if (this.ctx.incognito) return;
    this.ctx.logins.remember(origin, login);
    this.ctx.profile.schedule();
  }
  async pickFile(kind: "passwords" | "copy" | "profile") {
    const [title, name, ...extensions] = {
      passwords: [
        "Выберите файл с паролями из другого браузера",
        "CSV, TXT",
        "csv",
        "txt",
      ],
      copy: ["Выберите копию хранилища", "HLS Vault", "hlsvault", "bin"],
      profile: ["Выберите копию профиля", "HLS Browser", "hlsprofile"],
    }[kind];
    const { canceled, filePaths } = await dialog.showOpenDialog(this.win, {
      title: this.tr(title),
      filters: [{ name, extensions }],
      properties: ["openFile"],
    });
    return canceled ? undefined : filePaths[0];
  }
  async placeCopy(kind: "vault" | "profile" = "vault") {
    const [title, name] =
      kind === "vault"
        ? ["Куда сохранить копию хранилища", "HLS Vault"]
        : ["Куда сохранить копию профиля", "HLS Browser"];
    const { canceled, filePath } = await dialog.showSaveDialog(this.win, {
      title: this.tr(title),
      defaultPath: path.join(
        app.getPath("documents"),
        name + " " + new Date().toISOString().slice(0, 10) + ".hls" + kind,
      ),
      filters: [{ name, extensions: ["hls" + kind] }],
      properties: ["showOverwriteConfirmation"],
    });
    return canceled ? undefined : filePath;
  }
  rememberLanguage(to: string) {
    change(this.ctx.profile.settings, "translationTarget", to);
    this.ctx.update();
  }
  blocked() {
    return (
      wizard === this ||
      !!this.pendingDialog ||
      !!this.editing ||
      !!this.tools.name ||
      this.shellDialog ||
      this.tabs.covered
    );
  }
  async protected() {
    for (const tabs of this.spaces())
      if (await tabs.hasProtectedPage()) return true;
    return false;
  }
  instant() {
    return (
      this.ctx.profile.settings.turboMode ||
      this.win.isMinimized() ||
      !this.win.isVisible()
    );
  }
  fullyFrozen() {
    return this.spaces().every((space) =>
      space.items.every((t) => !t.view || t.error || t.sleep?.frozen),
    );
  }
  async prepare(all: boolean) {
    this.ctx.downloads.subscribe(this.refreshDownloads, false);
    this.fullscreen.stop();
    this.makeRoom();
    if (!this.backgrounded)
      [this.shot, this.shellShot] = await Promise.all([
        this.capture(),
        windowShot(this.win),
      ]);
    if (this.win.isDestroyed()) return;
    this.win.webContents.focus();
    await Promise.all(this.spaces().map((tabs) => tabs.prepare(all)));
    this.releaseOverlays();
  }
  sleepPhase(phase: Phase) {
    if (phase === "Sleeping" || phase === "Awake") {
      if (windows.values().next().value === this) syncTray();
      if (this.exitAfterWake) {
        if (phase === "Sleeping") setImmediate(() => deep.wake());
        else {
          this.exitAfterWake = false;
          setImmediate(() => void this.trayAction("exit"));
        }
      }
    }
    this.send("deepPhase", { phase, shot: this.shot, shell: this.shellShot });
    this.shellShot = undefined;
    this.shot = undefined;
    if (phase === "Sleeping" && this.closeOnWake)
      setImmediate(() => deep.wake());
    if (phase === "Awake") {
      this.ctx.downloads.subscribe(this.refreshDownloads, !this.backgrounded);
      this.render();
      this.refresh("downloads");
      if (!this.backgrounded) this.tabs.current?.focus();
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
  get inPixel() {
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
    this.bubble.close();
    vault.lock(this.win.id);
    this.dismissSuggestions();
    this.addressList.dispose();
    this.panel = "";
    this.settingsTarget = undefined;
    this.ctx.downloads.subscribe(this.refreshDownloads, false);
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
    this.ctx.downloads.subscribe(this.refreshDownloads, !this.backgrounded);
    this.ctx.listeners.add(this.refresh);
    this.tabs.covered = animated;
    this.tabs.activate();
    this.sendIcons();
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
            : key === "overview"
              ? this.elsewhere()
              : [];
    this.send("panelData", { key, items });
  }
  // Tabs of other windows and those closed not long ago.
  private elsewhere() {
    const others = [...windows].filter(
      (b) =>
        b !== this &&
        b.ctx.incognito === this.ctx.incognito &&
        !b.win.isDestroyed(),
    );
    return {
      others: others.flatMap((b) =>
        b.tabs.items.map(({ id, title, url }) => ({
          id,
          title,
          url,
          window: b.win.id,
        })),
      ),
      closed: this.tabs.recentlyClosed(),
    };
  }
  get securityOpen() {
    return this.panel === "security";
  }
  openSecurity() {
    this.panel = "security";
    this.panelData();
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
  private confirmedClose = false;
  private pendingDialog?: (accepted: boolean, values?: unknown) => void;
  private async ask(message: string, confirm = "Удалить", cancel?: string) {
    return !!(await this.question({
      message: this.tr(message),
      confirm: this.tr(confirm),
      cancel: cancel && this.tr(cancel),
    }));
  }
  private prompt({ message, note, fields, confirm }: Prompt) {
    return this.question({
      message: this.tr(message),
      note: note && this.tr(note),
      confirm: this.tr(confirm),
      fields: fields.map(({ label, ...rest }) => ({
        ...rest,
        label: this.tr(label),
      })),
    });
  }
  // What the user has typed, or nothing after a refusal.
  private question(content: {
    message: string;
    confirm: string;
    cancel?: string;
    note?: string;
    fields?: Prompt["fields"];
  }) {
    if (this.pendingDialog || this.editing) return Promise.resolve(undefined);
    this.menus.hide();
    this.fullscreen.stop();
    this.dismissSuggestions();
    this.tabs.covered = true;
    this.tabs.layout();
    this.win.webContents.focus();
    return new Promise<string[] | undefined>((resolve) => {
      this.pendingDialog = (accepted, values) => {
        this.pendingDialog = undefined;
        this.tabs.covered = false;
        this.tabs.layout();
        const typed = Array.isArray(values) ? values : [];
        resolve(
          accepted
            ? (content.fields ?? []).map((_, i) => String(typed[i] ?? ""))
            : undefined,
        );
      };
      this.send("dialog", content);
    });
  }
  private loginAsked = 0;
  // The page of the active tab may be waiting for a login.
  private async askLogin() {
    const page = this.tabs.current,
      { siteLogins } = this.ctx;
    const asked =
      page && !page.isDestroyed() ? siteLogins.waiting(page.id) : undefined;
    if (this.loginAsked) {
      // The site does not wait any more.
      if (asked?.id !== this.loginAsked) this.send("dialogClose");
      return;
    }
    if (!asked || this.blocked() || this.tools.name) return;
    this.loginAsked = asked.id;
    const typed = await this.prompt({
      message:
        this.tr(
          asked.proxy ? "Прокси-сервер просит войти:" : "Сайт просит войти:",
        ) +
        "\n" +
        asked.host,
      note: [
        ...(asked.again ? ["Неверный логин или пароль."] : []),
        ...(asked.safe
          ? []
          : [
              "Соединение не защищено: логин и пароль могут прочитать по пути.",
            ]),
      ]
        .map(this.tr)
        .join(" "),
      fields: [{ label: "Логин", text: true }, { label: "Пароль" }],
      confirm: "Войти",
    });
    this.loginAsked = 0;
    siteLogins.answer(asked.id, typed && [typed[0], typed[1]]);
    this.render();
  }
  get tr() {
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
  // Hiding a window keeps its documents alive. Deep Sleep and manual freezes
  // keep their own ownership, so showing a window cannot undo either one.
  private backgrounded = false;
  get isInBackground() {
    return this.backgrounded;
  }
  private idleTimer?: NodeJS.Timeout;
  private releaseOverlays() {
    this.addressList.dispose();
    this.rail.dispose();
    this.menus.dispose();
  }
  syncScreen() {
    if (screenLocked) this.backgroundWindow();
    else this.foregroundWindow();
  }
  private backgroundWindow = () => {
    if (!windows.has(this) || this.backgrounded) return;
    this.backgrounded = true;
    updatePower();
    this.ctx.downloads.subscribe(this.refreshDownloads, false);
    this.send("background", true);
    this.tabs.active?.translation?.pause();
    this.makeRoom();
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(
      () => {
        if (!this.backgrounded || this.win.isDestroyed()) return;
        this.releaseOverlays();
        if ([...windows].every((b) => b.backgrounded)) translator.releaseIdle();
        for (const space of this.spaces()) void space.setBackground(true);
      },
      this.win.isMinimized() ? 1500 : 250,
    );
  };
  private foregroundWindow = () => {
    if (screenLocked) return this.backgroundWindow();
    if (this.win.isMinimized() || !this.win.isVisible()) return;
    clearTimeout(this.idleTimer);
    if (this.backgrounded) {
      this.backgrounded = false;
      updatePower();
      this.ctx.downloads.subscribe(this.refreshDownloads, !deep.active);
      this.send("background", false);
      this.tabs.layout();
      this.render();
      this.refresh("downloads");
      for (const space of this.spaces())
        void space.setBackground(false).then(() => {
          if (!this.win.isDestroyed() && space === this.tabs)
            space.active?.translation?.poll();
        });
    } else this.tabs.active?.translation?.poll();
  };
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
    updatePower();
    win.on("focus", () => {
      if (!ctx.incognito) recent = this;
    });
    win.on("show", this.foregroundWindow);
    win.on("hide", this.backgroundWindow);
    ctx.downloads.subscribe(this.refreshDownloads, true);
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
    w.on("did-finish-load", () => this.sendIcons());
    const crashes = new CrashBudget();
    watchRenderer(
      win,
      w,
      this.tr,
      () => !exiting,
      () => w.forcefullyCrashRenderer(),
      () => {
        this.confirmedClose = true;
        win.close();
      },
    );
    w.on("render-process-gone", () => {
      this.tools.close();
      vault.lock(this.win.id);
      this.shellMenu = this.shellDialog = false;
      this.addressList.dispose();
      this.pendingDialog?.(false);
      this.editing = undefined;
      if (win.isDestroyed() || exiting) return;
      if (crashes.allow()) return w.reload();
      this.tabs.covered = true;
      this.tabs.layout();
      void dialog
        .showMessageBox(win, {
          type: "error",
          message: this.tr(
            "Интерфейс несколько раз завершился с ошибкой. Повторить запуск?",
          ),
          buttons: [this.tr("Закрыть"), this.tr("Перезапустить")],
          defaultId: 0,
          cancelId: 0,
        })
        .then(({ response }) => {
          if (win.isDestroyed() || exiting) return;
          if (response === 1) return w.reload();
          this.confirmedClose = true;
          win.close();
        })
        .catch(() => {
          if (!win.isDestroyed()) {
            this.confirmedClose = true;
            win.close();
          }
        });
    });
    win.on("resize", () => {
      this.bubble.close();
      this.dismissSuggestions();
      this.tabs.layout();
    });
    win.on("restore", this.foregroundWindow);
    win.on("minimize", () => {
      this.backgroundWindow();
      vault.lock(win.id);
    });
    win.on("blur", () => {
      this.dismissSuggestions();
      this.bubble.close();
    });
    const ownerId = win.id;
    win.on("closed", () => {
      clearTimeout(this.idleTimer);
      this.bubble.close();
      vault.lock(ownerId);
      this.addressList.dispose();
    });
    win.on("maximize", () => this.render());
    win.on("unmaximize", () => this.render());
    win.on("close", (event) => {
      const toTray =
        !exiting &&
        tray.available &&
        !ctx.incognito &&
        wizard !== this &&
        ![...windows].some((b) => b !== this && b.base === ctx);
      if (toTray && !this.inPixel && !this.confirmedClose) {
        event.preventDefault();
        this.tools.close();
        vault.lock(win.id);
        this.makeRoom();
        this.fullscreen.stop();
        this.tabs.active?.translation?.pause();
        snapshot();
        recent = this;
        win.hide();
        return;
      }
      if (deep.active && !exiting) {
        event.preventDefault();
        this.closeOnWake = true;
        deep.wake();
        return;
      }
      this.tools.close();
      const hasTransfers =
        (!toTray &&
          (ctx.incognito ||
            ![...windows].some((b) => b !== this && b.base === ctx)) &&
          ctx.downloads.summary.count > 0) ||
        !!this.pixel?.ctx.downloads.summary.count;
      if (
        !exiting &&
        !this.confirmedClose &&
        (hasTransfers ||
          (!toTray &&
            this.standard.items.length + (this.pixel?.items.length ?? 0) >
              1)) &&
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
      if (toTray && this.inPixel) {
        event.preventDefault();
        this.confirmedClose = false;
        this.pendingDialog?.(false);
        this.makeRoom();
        this.fullscreen.stop();
        this.switchSpace(false);
        this.tabs.active?.translation?.pause();
        vault.lock(win.id);
        recent = this;
        win.hide();
        return;
      }
      if (recent === this) recent = undefined;
      this.pendingDialog?.(false);
      this.fullscreen.stop();
      snapshot();
      if (wizard === this) wizard = undefined;
      windows.delete(this);
      updatePower();
      ctx.downloads.subscribe(this.refreshDownloads, false);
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
  private connectionState() {
    return connectionState(this.tabs, this.panel, regular, dns.active);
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
    if (this.backgrounded || !this.tabs.active || this.win.isDestroyed())
      return;
    const { profile: p, incognito } = this.ctx,
      t = this.tabs.active;
    this.tools.sync();
    this.menus.sync();
    if (this.bubble.open) {
      if (this.blocked() || this.menus.active) this.bubble.close();
      else this.bubble.syncAppearance(this.overlayAppearance());
    }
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
      lists: lists.state,
      chromium: process.versions.chrome,
      softwareGraphics,
    });
    void this.askLogin();
  }
  private refreshDownloads = (startedBy?: number, progressOnly = false) => {
    if (
      this.backgrounded ||
      deep.active ||
      this.win.isDestroyed() ||
      this.win.webContents.isDestroyed()
    )
      return;
    this.reportTransfers();
    const manager =
      this.panel === "downloads" || this.tabs.active?.page === "downloads";
    if (manager) {
      if (progressOnly)
        this.send("transferDelta", this.ctx.downloads.progress());
      else this.send("transfers", this.ctx.downloads.list());
    }
    const source =
      startedBy !== undefined &&
      (startedBy === 0
        ? this.win.isFocused()
        : this.tabs.items.some((t) => t.view?.webContents.id === startedBy));
    if (
      source &&
      !manager &&
      !this.blocked() &&
      !this.fullscreen.active &&
      !this.menus.active &&
      !this.choices &&
      !this.shellMenu
    ) {
      this.bubble.show(this.transferData());
    } else if (this.bubble.open) this.bubble.update(this.transferData());
  };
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
      if (this.backgrounded || deep.active) return;
      this.send("connectionState", this.connectionState());
      return;
    }
    if (page === "icon" && origin) {
      this.send("icon", { origin, image: this.ctx.profile.icons[origin] });
      return;
    }
    if (page === "downloads") return this.refreshDownloads();
    if (!page && !this.backgrounded && !deep.active) this.reportTransfers();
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
      if (w !== this.win.webContents) this.bubble.close();
      if (this.menus.external) this.menus.hide();
      if (w === this.tabs.current && this.panel === "smart")
        this.run("panel", "");
    });
    this.bindShortcuts(w);
  }
  // The transient download surface gets key handling only. It is neither
  // a navigable document nor another privileged browser shell.
  private bindShortcuts(w: WebContents) {
    w.on("before-input-event", (e, i) => {
      if (deep.active || this.tools.name) return;
      if (i.type !== "keyDown" || this.pendingDialog || this.editing) return;
      const cmd = shortcut(i, this.tabs.finding);
      if (!cmd) return;
      if (
        w === this.win.webContents &&
        (this.shellDialog || (cmd === "escape" && this.shellMenu))
      )
        return;
      if (this.bubble.open) {
        this.bubble.close(cmd === "escape");
        if (cmd === "escape") {
          e.preventDefault();
          return;
        }
      }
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
        this.tabs.selectNumber(cmd);
      } else this.run(cmd);
    });
  }
  run(action: string, a?: unknown, b?: unknown) {
    this.command(action, a, b).catch((e) => {
      console.error(e);
      void this.ask("Не удалось выполнить действие", "OK");
    });
  }
  async command(action: string, a?: unknown, b?: unknown) {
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
    if (action === "downloadClose") return this.bubble.close();
    if (action === "downloadToggle") {
      if (this.bubble.open) return this.bubble.close();
      if (
        this.backgrounded ||
        this.blocked() ||
        this.fullscreen.active ||
        typeof a !== "number" ||
        !Number.isFinite(a)
      )
        return;
      this.makeRoom();
      return this.bubble.show(this.transferData(), a);
    }
    if (
      ["downloads", "tool", "menu", "menuAnchor"].includes(action) ||
      ((action === "shellDialog" || action === "shellMenu") && a === true)
    )
      this.bubble.close();
    if (action === "shellDialog") {
      this.shellDialog = a === true;
      return;
    }
    if (action === "shellMenu") {
      this.shellMenu = a === true;
      return;
    }
    if (action === "iconPainted") return this.painter.answer(a, b);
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
    ) {
      this.bubble.close();
      this.menus.hide();
    }
    if (action === "networkSignal") {
      if (typeof a === "string" && ["online", "offline", "change"].includes(a))
        networkSignal(a);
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
        if (!record(a)) return;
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
      if (action === "answer") this.pendingDialog(a === true, b);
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
    if (action === "toolClose") return this.tools.close();
    if (action === "vault") return this.tools.vaultCommand(a, b);
    if (action === "translate") return this.tools.translateCommand(a, b);
    if (action === "tool") return this.tools.open(a);
    if (action === "translateText") return this.tools.open("translate", a);
    if (action === "deepSleep") {
      this.tools.close();
      if ([...windows].some((w) => w.blocked()))
        return this.send(
          "notice",
          "Сначала закройте открытые диалоги во всех окнах",
        );
      const full = s.deepSleepAll;
      const result = await deep.enter(() => {
        if (!win.isVisible()) {
          win.show();
          win.focus();
        }
        return this.ask(
          full
            ? "Усыпить все вкладки, включая исключения Smart Sleep? Видео и музыка будут приостановлены. Звонки и фоновые операции могут прерваться. Загрузки файлов продолжатся."
            : "Вкладки с загрузками, медиапотоками, формами или другими активными задачами останутся работать. Усыпить остальные?",
          "Продолжить",
        );
      }, full);
      if (result === false)
        this.send(
          "notice",
          "Не удалось усыпить все вкладки. Глубокий сон отменён.",
        );
      return;
    }
    if (action === "tabSleep" && tab) {
      if (tab.sleep?.frozen) await tab.sleep.wake();
      else if (!(await x.sleepTab(tab.id)))
        this.send("notice", "Вкладка активна, защищена или занята");
      return;
    }
    if (
      this.tools.name &&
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
      this.tools.close();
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
      case "authorities":
      case "certificate":
      case "securityRefresh":
      case "protectSite":
      case "copyFingerprint":
        return desk?.command(action, this, a, b);
      case "siteInfo":
        if (
          !w ||
          w.isLoadingMainFrame() ||
          t.error ||
          !web(t.url) ||
          w.getURL() !== t.url
        )
          return;
        return this.menus.open(this.lists.siteItems(new URL(t.url).origin));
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
      case "updateChanges":
      case "updateDownload":
      case "updateCancel":
      case "updateInstall":
        return updateCommand(
          action,
          this,
          updater,
          windows,
          () => exiting,
          snapshot,
          (...args) => this.ask(...args),
        );
      case "resetNetwork":
        if (
          ctx.incognito ||
          !connectVisible(x, this.panel) ||
          a !== undefined ||
          b !== undefined
        )
          return;
        ctx.network.smart.cancel();
        p.networkProfiles = [];
        return ctx.update();
      case "dnsCheckAll":
        if (!s.connectEnabled || ctx.network.smart.busy) return;
        if (ctx.incognito || !connectVisible(this.tabs, this.panel)) return;
        if (a === "stop") {
          ctx.network.checks.stop();
          for (const fn of ctx.listeners) fn("connect");
        } else if (a === "start") await ctx.network.checks.run();
        return;
      case "connectCheck":
        if (a === undefined && b === undefined && connectVisible(x, this.panel))
          await ctx.network.diagnose();
        return;
      case "serviceSamples":
        if (
          a === undefined &&
          b === undefined &&
          s.connectEnabled &&
          connectVisible(x, this.panel)
        )
          await readServiceTabs(
            x,
            () =>
              this.tabs === x &&
              connectVisible(x, this.panel) &&
              !win.isDestroyed(),
            (topic, data) => this.send(topic, data),
          );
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
          if (
            typeof a !== "string" ||
            (a !== "install" && typeof b !== "string")
          )
            return;
          await addons.command(win, a, typeof b === "string" ? b : "", (name) =>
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
      case "overview":
      case "groupNew":
      case "groupChoose":
      case "groupList":
      case "groupOpen":
      case "groupActions":
      case "groupMove":
      case "groupDissolve":
      case "groupRename":
      case "groupEmpty":
      case "groupDelete":
        await this.folderDesk.run(action, a, b);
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
        if (this.backgrounded) this.send("background", true);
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
        return this.lists.menu();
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
        if (a === undefined || typeof a === "number") x.reopen(a);
        return;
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
        const adjacent = x.beside(action === "moveLeft" ? -1 : 1);
        if (adjacent) x.move(t.id, adjacent.id);
        snapshot();
        return this.render();
      }
      case "move":
        if (typeof a !== "number" || typeof b !== "number") return;
        x.move(a, b);
        snapshot();
        return this.render();
      case "next":
      case "prev":
        return x.select(x.beside(action === "next" ? 1 : -1, true)!);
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
        if (tab) this.lists.tab(x, tab);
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
      case "refreshLists":
        if (!ctx.incognito) await lists.check();
        return;
      case "tabSearch":
        if (this.inPixel) return;
        this.panel = "overview";
        this.panelData();
        win.webContents.focus();
        return this.send("focusFilter");
      case "showTab": {
        const owner = [...windows].find(
          (o) => o.win.id === a && o.ctx.incognito === ctx.incognito,
        );
        const found = owner?.tabs.items.find((item) => item.id === b);
        if (!owner || !found) return;
        if (owner.win.isMinimized()) owner.win.restore();
        owner.win.focus();
        return owner.tabs.select(found);
      }
      case "copySave":
        if (!ctx.incognito) await this.copies.save();
        return;
      case "copyRestore":
        if (!ctx.incognito) await this.copies.restore();
        return;
      case "moveFind":
        if (!ctx.incognito) await this.migration.find();
        return;
      case "moveTake":
        if (!ctx.incognito) await this.migration.take(a, b);
        return;
      case "openLogs": {
        const logs = path.join(app.getPath("userData"), "logs");
        // A folder only: nothing from the page or profile can be launched.
        if (await shell.openPath(logs)) this.send("notice", "Журнал пока пуст");
        return;
      }
      case "openDangerous":
        if (
          t.url === a &&
          t.error &&
          (await this.ask(
            "Сайт находится в списке мошеннических или вредоносных. Открыть его?",
            "Открыть всё равно",
          )) &&
          x.active === t &&
          t.url === a
        ) {
          ctx.shield.allow(a);
          x.load(t, a);
        }
        return;
      case "offerReveal":
        if (w && x.offer && !ctx.incognito)
          this.send("offerSecret", ctx.logins.preview(w.id));
        return;
      case "offerSave": {
        const login = x.answerOffer("take") as Offer | undefined;
        if (login) await this.tools.save(login);
        return;
      }
      case "offerLater":
        x.answerOffer("drop");
        return;
      case "offerNever":
        x.answerOffer("never");
        ctx.profile.schedule();
        return;
      case "systemDns":
        // Until the restart: the address asks for it, not the user's taste.
        dns.pause();
        ctx.update();
        w?.reload();
        if (!w && t.url) x.load(t, t.url);
        return;
      case "openPlain":
        if (t.plain && t.plain === a && t.url === a && t.error) {
          ctx.encrypted.allow(a);
          x.load(t, a);
        }
        return;
      case "openBlocked":
        if (t.blocked && t.blocked === a) {
          t.blocked = undefined;
          x.add(a);
        }
        return;
      case "openLink":
        if (typeof a === "string" && web(a)) {
          x.add(a);
          return;
        }
        return;
      case "suggest": {
        if (
          typeof a !== "string" ||
          typeof b !== "number" ||
          !Number.isSafeInteger(b)
        )
          return;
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
          !record(b) ||
          typeof b.selected !== "number" ||
          typeof b.left !== "number" ||
          typeof b.width !== "number" ||
          !Number.isInteger(b.selected) ||
          !this.choices.rows[b.selected]
        )
          return;
        return this.addressList.show(
          {
            ...this.choices,
            selected: b.selected,
            language: s.language,
            theme: this.overlayAppearance().theme,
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
        if (!/^\s*https?:/i.test(a)) ctx.encrypted.typed(url);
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
          : this.lists.bookmarkMenu(link);
      }
      case "folderMenu":
        if (typeof a === "string" && a) this.lists.folderMenu(a);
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
        } else if (
          a === "preset" &&
          record(b) &&
          typeof b.wallpaper === "string" &&
          wallpapers.includes(b.wallpaper)
        ) {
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
        if (typeof a !== "string") return;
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
          if (typeof a !== "string" || typeof b !== "string") return;
          const key: string = a === "shortcuts" ? linksKey : a;
          if (key === "history" || key === "bookmarks" || key === linksKey) {
            if (key === "bookmarks") removeBookmark(p, b);
            else p[key] = p[key].filter((l) => l.url !== b);
            if (key === "history") p.schedule("history");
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
        if (typeof a !== "string" || typeof b !== "string") return;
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
        if (typeof a !== "string") return;
        if (
          this.inPixel &&
          a &&
          !["studio", "security", "smart", "smartDetails"].includes(a)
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
            "security",
          ].includes(a)
        )
          return;
        this.panel = a;
        if (["settings", "connect", "smart", "smartDetails"].includes(a))
          this.render();
        this.panelData();
        if (a === "security") await desk?.refresh(this);
        return;
      case "panelWidth":
        if (
          typeof a === "number" &&
          Number.isInteger(a) &&
          a >= 0 &&
          a <= 700
        ) {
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
        if (typeof a !== "string") return;
        if (
          [
            "connectEnabled",
            "smartAuto",
            "videoDiagnostics",
            "dnsBackup",
          ].includes(a)
        ) {
          if (wizard === this || !connectVisible(x, this.panel)) return;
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
          dns.chosen();
          if (s.dnsBackup === s.dnsProvider) s.dnsBackup = "";
          resolverChanged();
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
        if (a === "updateLists") {
          if (ctx.incognito || typeof b !== "boolean") return;
          refreshLists(b);
        }
        change(s, a, b);
        if (ctx === regular && (a === "language" || a === "closeToTray")) {
          syncTray();
          if (s.closeToTray && !tray.available) {
            s.closeToTray = false;
            this.send("notice", "Системный трей недоступен");
          }
        }
        if (
          ["historyDays", "persistence", "smartSleep", "sleepTabs"].includes(a)
        )
          updatePower();
        if (a === "historyDays" && !ctx.incognito)
          for (const scope of tidy.expire()) ctx.update(scope);
        if (a === "persistence")
          for (const browser of windows)
            for (const space of browser.spaces())
              if (space.ctx === ctx)
                void space.setBackground(browser.backgrounded);
        if (a === "sleepExcept" || a === "smartSleep")
          for (const window of windows)
            for (const space of window.spaces())
              if (space.ctx === ctx) void space.syncSleepRules();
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
        if (
          typeof a !== "string" ||
          !["history", "cookies", "cache"].includes(a)
        )
          return;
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
          for (const browser of windows) {
            if (browser.base === ctx && browser.ctx !== ctx)
              browser.standard.clearClosed();
            if (browser.ctx === ctx) {
              browser.tabs.clearClosed();
              browser.dismissSuggestions();
            }
          }
          p.history = [];
          ctx.trust.forget();
          p.icons = {};
          for (const browser of windows)
            if (browser.ctx === ctx) browser.sendIcons();
          await p.flush();
        }
        if (a === "cookies") await clearSitesData(ctx.session);
        if (a === "cache") await ctx.session.clearCache();
        this.send("notice", "Данные удалены");
        break;
      default:
        return;
    }
    ctx.update();
  }
}
