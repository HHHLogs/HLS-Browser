import path from "node:path";
import { BrowserWindow, WebContentsView, type WebContents } from "electron";
import { restorable } from "./privacy";
import { eligiblePage, idleDocument, inactiveMs } from "./memory";
import { watchRenderer } from "./responsiveness";
import { connectionLabel, explain, noEncryption } from "./security";
import { connection, dangerous, threat } from "./shield";
import { calm } from "./calm";
import { webRtcPolicy } from "./startup-policy";
import { guardPopups } from "./user-gesture";
import { TabSleep, due, excluded, visitPages } from "./sleep";
import { PageTranslation, detect } from "./translate";
import { category } from "./connect";
import { zoomFor } from "./zoom";
import { trail, type Trail } from "./trail";
import { Workspace } from "./workspace";
import { pageTitle, remember } from "./library";
import { iconList } from "./site-icons";
import type { TabIconList } from "./tab-icons";
import { Folders, type FolderList } from "./folders";
import type { ForeignTab } from "./snss";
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
  options?: (TabOptions & { page: Page; title?: string })[];
  // Folders of the window in their order, the empty ones as well.
  folders?: string[];
};
type Tab = TabOptions & {
  id: number;
  page: Page;
  url: string;
  title: string;
  error: string;
  view?: WebContentsView;
  sleep?: TabSleep;
  translation?: PageTranslation;
  firstPage?: Page;
  sleeping?: boolean;
  inactiveSince?: number;
  safeGet?: string;
  opener?: number;
  blocked?: string;
  // Advertising and tracking requests stopped on the current page.
  stopped?: number;
  localReported?: boolean;
  // The address without encryption that the user may still open.
  plain?: string;
  resume?: { direction: "back" | "forward"; trail: Trail };
};
type Closed = Omit<Tab, "view" | "error"> & {
  index: number;
  trail?: Trail;
};

export class Tabs extends Workspace<Tab> {
  private seq = 0;
  private checking = false;
  async releaseIdle(now = Date.now()) {
    if (
      this.checking ||
      this.background ||
      this.deep ||
      !this.ctx.profile.settings.sleepTabs ||
      this.ctx.incognito
    )
      return;
    const eligible = (t: Tab) =>
      t !== this.active &&
      !t.pinned &&
      !t.error &&
      t.inactiveSince !== undefined &&
      now - t.inactiveSince >= inactiveMs &&
      t.safeGet === t.url &&
      restorable(t.url, true) &&
      !!t.view &&
      !this.ctx.downloads.protects(t.view.webContents.id) &&
      !this.ctx.profile.grants[new URL(t.url).origin]?.length &&
      eligiblePage(t.view.webContents, t.url);
    const t = this.items.find(eligible);
    const view = t?.view;
    if (!t || !view) return;
    this.checking = true;
    try {
      // A frozen page cannot answer whether it holds unsaved work.
      await t.sleep?.wake();
      if (
        (await idleDocument(view.webContents)) &&
        !this.background &&
        !this.deep &&
        this.ctx.profile.settings.sleepTabs &&
        t.view === view &&
        eligible(t)
      ) {
        this.dispose(t);
        t.sleeping = true;
        this.changed();
      }
    } finally {
      if (t.view === view && t !== this.active) t.inactiveSince = Date.now();
      this.checking = false;
    }
  }
  visible = true;
  deep = false;
  private background = false;
  private resuming = 0;
  private pendingQuiet = new Set<Tab>();
  private quietTimer?: NodeJS.Timeout;
  private cancelRetry() {
    clearTimeout(this.quietTimer);
    this.quietTimer = undefined;
    this.pendingQuiet.clear();
  }
  // A protected download, voice call or page load may finish hours after
  // the window went to sleep. Retry only the affected pages, once quiescent.
  private retryAfterActivity(t: Tab) {
    if (
      (!this.background && !this.deep) ||
      !t.sleep ||
      t.sleep.frozen ||
      t.error
    )
      return;
    this.pendingQuiet.add(t);
    if (this.quietTimer) return;
    this.quietTimer = setTimeout(() => {
      this.quietTimer = undefined;
      const ready = [...this.pendingQuiet];
      this.pendingQuiet.clear();
      void visitPages(ready, (t) => this.freezeQuiet(t));
    }, 1200);
    this.quietTimer.unref();
  }
  private async freezeQuiet(t: Tab) {
    const sleep = t.sleep;
    const deep = this.deep;
    if (!sleep || t.error || (!deep && !this.background)) return;
    await sleep.freeze(
      deep,
      () => {
        return (
          (deep ? this.deep : this.background && !this.deep) &&
          t.sleep === sleep &&
          !t.error
        );
      },
      false,
      "background",
    );
  }
  private async restorePages() {
    this.resuming++;
    const resume = async (t: Tab) => {
      const sleep = t.sleep;
      if (!sleep || this.deep) return;
      if (sleep.background) {
        if (this.background) return;
        const s = this.ctx.profile.settings;
        // Keep an already inactive page asleep once Smart Sleep is due.
        if (
          s.smartSleep &&
          (!this.visible || t !== this.active) &&
          due(sleep.since, s.sleepMinutes)
        ) {
          sleep.transferTo("smart");
          return;
        }
      } else if (!sleep.deep) return;
      const since = sleep.since;
      const keepAge = sleep.background && (!this.visible || t !== this.active);
      await sleep.wake();
      if (keepAge && (!this.visible || t !== this.active)) sleep.since = since;
    };
    try {
      // Service the active document before the background tabs.
      const first = this.active;
      if (first) await resume(first);
      await visitPages(
        this.items.filter((t) => t !== first),
        resume,
      );
    } finally {
      this.resuming--;
      if (
        !this.resuming &&
        !this.deep &&
        !this.background &&
        !this.win.isDestroyed()
      )
        this.changed();
    }
  }
  async setBackground(hidden: boolean) {
    const next = hidden && this.ctx.profile.settings.persistence;
    if (next === this.background) return;
    this.background = next;
    if (this.deep) return;
    if (!this.background) {
      this.cancelRetry();
      await this.restorePages();
      this.flushTitles();
      return;
    }
    await visitPages(this.items, (t) => this.freezeQuiet(t));
  }
  async sweep(now = Date.now()) {
    if (this.background) return;
    const settings = this.ctx.profile.settings;
    if (!settings.smartSleep || this.deep) return;
    for (const tab of this.items) {
      const sleep = tab.sleep;
      if (
        (!this.visible || tab !== this.active) &&
        sleep &&
        !sleep.frozen &&
        due(sleep.since, settings.sleepMinutes, now)
      )
        await this.sleepTab(tab.id, true);
    }
  }
  async sleepTab(id: number, auto = false) {
    const tab = this.items.find((t) => t.id === id);
    if (!tab?.sleep) return false;
    const sleep = tab.sleep;
    const eligible = () =>
      !this.deep &&
      (!auto || this.ctx.profile.settings.smartSleep) &&
      tab.sleep === sleep &&
      (!this.visible || tab !== this.active) &&
      !tab.error;
    return sleep.freeze(false, eligible, false, auto ? "smart" : "manual");
  }
  // A second window can change an exception while this window is minimized.
  // Reconcile only the affected tabs. Never undo a manual freeze en masse.
  async syncSleepRules() {
    const settings = this.ctx.profile.settings;
    if (this.deep) return;
    await visitPages(this.items, async (t) => {
      const sleep = t.sleep;
      if (!sleep || this.deep) return;
      const host = URL.parse(t.url)?.hostname;
      if (host && excluded(host, settings.sleepExcept)) {
        if (sleep.frozen && (sleep.smart || sleep.background))
          await sleep.wake();
      } else if (sleep.smart && !settings.smartSleep) {
        if (this.background) {
          sleep.transferTo("background");
        } else await sleep.wake();
      } else if (this.background) await this.freezeQuiet(t);
    });
  }
  async hasProtectedPage() {
    if (this.ctx.downloads.summary.count) return true;
    let found = false;
    await visitPages(this.items, async (t) => {
      if (!found && t.sleep && (await t.sleep.protected())) found = true;
    });
    return found;
  }
  async prepare(all = false) {
    this.deep = true;
    this.cancelRetry();
    this.covered = true;
    this.layout();
    for (const tab of this.items) tab.translation?.pause();
    await visitPages(this.items, async (tab) => {
      const sleep = tab.sleep;
      if (sleep && !tab.error)
        await sleep.freeze(true, () => this.deep && tab.sleep === sleep, all);
    });
  }
  async resume() {
    this.deep = false;
    if (!this.background) this.cancelRetry();
    await this.restorePages();
    this.covered = false;
    this.layout();
    if (this.background)
      void visitPages(this.items, (t) => this.freezeQuiet(t));
    if (!this.background) this.flushTitles();
    if (this.visible) this.active?.translation?.poll();
  }
  matches(saved?: SavedSpace) {
    if (
      !saved ||
      this.items.length !== saved.urls.length ||
      this.items[saved.index] !== this.active ||
      this.folders.names.join("\n") !== (saved.folders ?? []).join("\n")
    )
      return false;
    return this.items.every((tab, i) => {
      const options = saved.options?.[i];
      return (
        tab.url === saved.urls[i] &&
        options?.page === tab.page &&
        options.title === (tab.url ? tab.title : undefined) &&
        options.pinned === tab.pinned &&
        options.group === tab.group &&
        options.muted === tab.muted
      );
    });
  }
  save(): SavedSpace {
    const folders = [...this.folders.names];
    return {
      ...this.snapshot(),
      ...(folders.length ? { folders } : {}),
      options: this.items.map(({ pinned, group, muted, page, url, title }) => ({
        ...(url ? { title } : {}),
        pinned,
        group,
        muted,
        page,
      })),
    };
  }
  restore(saved?: SavedSpace) {
    if (!saved?.urls?.length) return;
    for (const name of saved.folders ?? []) this.folders.add(name);
    for (const [i, url] of saved.urls.entries()) {
      const meta = saved.options?.[i];
      const page = meta && Object.hasOwn(pages, meta.page) ? meta.page : "home";
      const tab = this.add(url, page, false, meta?.group ?? "");
      if (tab.url && meta?.title) tab.title = pageTitle(tab.url, meta.title);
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
    this.active?.translation?.pause();
    if (this.active?.sleep) this.active.sleep.since = Date.now();
    this.visible = false;
    this.panelWidth = 0;
    this.layout();
  }
  override move(id: number, target: number) {
    const from = this.items.find((t) => t.id === id),
      to = this.items.find((t) => t.id === target);
    if (from && to && from.pinned === to.pinned && from.group === to.group)
      super.move(id, target);
  }
  // The folder on the screen is the one of the open tab.
  get folder() {
    return this.active?.group ?? "";
  }
  get shown() {
    return this.within(this.folder);
  }
  // The neighbour of the open tab in the strip.
  beside(step: number, around = false) {
    const { shown } = this;
    const index = shown.indexOf(this.active) + step;
    return shown[around ? (index + shown.length) % shown.length : index];
  }
  // Ctrl+1 to Ctrl+8, and Ctrl+9 for the last tab of the strip.
  selectNumber(number: number) {
    const { shown } = this;
    this.select(shown[number === 9 ? shown.length - 1 : number - 1]);
  }
  private within(folder: string) {
    return this.items.filter((t) => t.group === folder);
  }
  open(folder: string) {
    if (folder && !this.folders.has(folder)) return;
    const tabs = this.within(folder);
    const last = this.folders.last(folder);
    if (tabs.length) this.select(tabs.find((t) => t.id === last) ?? tabs[0]);
    else this.add("", "home", true, folder);
  }
  // The tab that takes over from one that leaves the strip. A folder left
  // without tabs gives way to the tabs outside of folders.
  private replace(folder: string, index: number, opener?: number) {
    const rest = this.within(folder);
    if (!rest.length) return this.open("");
    this.select(
      rest.find((t) => t.id === opener) ??
        rest[Math.min(index, rest.length - 1)],
    );
  }
  private put(t: Tab, folder: unknown) {
    const from = t.group,
      index = this.within(from).indexOf(t),
      name = this.folders.add(folder);
    if (name === from) return;
    const mates = this.within(name).filter((other) => !other.pinned);
    t.group = name;
    this.items.splice(this.items.indexOf(t), 1);
    const place = t.pinned
      ? this.items.filter((other) => other.pinned).length
      : mates.length
        ? this.items.indexOf(mates[mates.length - 1]) + 1
        : this.items.length;
    this.items.splice(place, 0, t);
    if (t !== this.active) return;
    // The user stays with the other tabs and follows only the last one.
    if (this.within(from).length) this.replace(from, index);
    else this.folders.keep(name, t.id);
  }
  // Returns the name of the new folder, which may have got a number.
  addFolder(name: unknown, tab?: Tab) {
    const folder = this.folders.create(name);
    if (!folder) return "";
    if (tab) {
      this.put(tab, folder);
      this.select(tab);
    } else this.open(folder);
    return folder;
  }
  renameFolder(from: string, to: unknown) {
    const name = this.folders.rename(from, to);
    for (const t of [...this.items, ...this.closed])
      if (t.group === from) t.group = name;
    this.changed();
    return name;
  }
  moveFolder(name: string, target: string) {
    this.folders.move(name, target);
    this.changed();
  }
  // The folder goes, its tabs stay.
  dissolveFolder(name: string) {
    if (!name) return;
    for (const t of [...this.items, ...this.closed])
      if (t.group === name) t.group = "";
    this.folders.remove(name);
    if (this.active) this.folders.keep("", this.active.id);
    this.changed();
  }
  // Closes the tabs of a folder and leaves the folder. Pinned tabs stay.
  emptyFolder(name: string) {
    if (name) this.closeAll(this.within(name).filter((t) => !t.pinned));
  }
  removeFolder(name: string) {
    if (!name) return;
    this.closeAll(this.within(name));
    this.folders.remove(name);
    this.changed();
  }
  // Leaves first, so that none of the closing pages is loaded on the way.
  private closeAll(tabs: Tab[]) {
    if (tabs.includes(this.active)) {
      const rest = this.shown.filter((t) => !tabs.includes(t));
      if (rest.length) this.select(rest[0]);
      else this.open("");
    }
    for (const t of tabs) this.close(t);
  }
  organize(t: Tab, action: string, value: unknown) {
    if (action === "mute") {
      t.muted = !t.muted;
      t.view?.webContents.setAudioMuted(t.muted);
    } else if (action === "pin") {
      this.items.splice(this.items.indexOf(t), 1);
      t.pinned = !t.pinned;
      this.items.splice(this.items.filter((item) => item.pinned).length, 0, t);
    } else if (action === "group" && typeof value === "string")
      this.put(t, value);
    this.changed();
  }
  private onScreen?: WebContentsView;
  private closed: Closed[] = [];
  private snapshotTab(t: Tab): Closed {
    const { id, url, title, page, pinned, muted, group, firstPage, resume } = t;
    const history = t.view?.webContents?.navigationHistory;
    return {
      id,
      url,
      title,
      page,
      pinned,
      muted,
      group,
      firstPage,
      resume,
      index: this.items.indexOf(t),
      trail:
        history && !t.error && t.view?.webContents.getURL() === url
          ? trail(history)
          : undefined,
    };
  }
  clearClosed() {
    this.closed = [];
    for (const t of this.items) t.resume = undefined;
  }
  recentlyClosed() {
    return this.closed.map(({ id, url, title, page }) => ({
      id,
      url,
      title: url
        ? pageTitle(url, title)
        : this.ctx.profile.translate(pages[page]),
      image: url ? this.ctx.profile.icons[new URL(url).origin] : undefined,
      glyph: url
        ? "globe"
        : {
            home: "house",
            settings: "settings",
            downloads: "download",
            bookmarks: "bookmark",
            history: "clock",
          }[page],
    }));
  }
  finding = false;
  covered = false;
  fullscreenInset?: number;
  panelWidth = 0;
  constructor(
    readonly win: BrowserWindow,
    readonly ctx: Context,
    readonly bind: (w: WebContents) => void,
    readonly changed: () => void,
    readonly pixel = false,
    private overlay?: (
      guest: WebContentsView | undefined,
      offset: number,
      total: number,
    ) => void,
    readonly icons?: TabIconList,
    readonly folders: FolderList = new Folders(),
  ) {
    super();
  }
  get current() {
    return this.active?.view?.webContents;
  }
  // A password of this tab that waits for the user's answer.
  get offer() {
    const page = this.current;
    return page && !page.isDestroyed()
      ? this.ctx.logins.waiting(page.id)
      : undefined;
  }
  answerOffer(answer: "take" | "drop" | "never") {
    const page = this.current;
    if (!page) return;
    const login = this.ctx.logins[answer](page.id);
    this.layout();
    this.changed();
    return login || undefined;
  }
  // Older sessions have URLs only. Resolve labels without waking sleeping tabs.
  private knownTitle(url: string) {
    const p = this.ctx.profile;
    for (const list of [
      p.bookmarks,
      p.history,
      this.pixel ? p.pixelShortcuts : p.shortcuts,
    ]) {
      const title = list.find((item) => item.url === url)?.title;
      if (title) return pageTitle(url, title);
    }
    return pageTitle(url);
  }
  // A new tab opens in the folder that is on the screen.
  add(
    url = "",
    page: Page = "home",
    select = true,
    folder: unknown = this.folder,
  ) {
    const address = web(url);
    const t: Tab = {
      id: this.pixel ? -++this.seq : ++this.seq,
      opener: select ? this.active?.id : undefined,
      pinned: false,
      group: this.folders.add(folder),
      muted: false,
      page,
      url: address,
      title: address ? this.knownTitle(address) : pages[page],
      error: "",
    };
    this.items.push(t);
    if (select) this.select(t);
    else if (this.active) this.changed();
    return t;
  }
  // Tabs of another browser. Each one loads when the user opens it.
  adopt(list: ForeignTab[]) {
    const open = new Set(this.items.map((t) => t.url));
    let count = 0;
    for (const { url, title, pinned, group } of list) {
      const address = web(url);
      if (!address || open.has(address)) continue;
      open.add(address);
      count++;
      const tab = this.add(address, "home", false, group);
      tab.title = pageTitle(address, title);
      if (pinned) this.organize(tab, "pin", undefined);
    }
    return count;
  }
  select(t: Tab) {
    if (!t || !this.items.includes(t)) return;
    this.find(false);
    if (this.active && this.active !== t) {
      this.active.inactiveSince = Date.now();
      this.active.translation?.pause();
      if (this.active.sleep) this.active.sleep.since = Date.now();
    }
    this.active = t;
    this.folders.keep(t.group, t.id);
    t.inactiveSince = undefined;
    if (!this.deep) void t.sleep?.wake().then(() => t.translation?.poll());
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
    if (this.onScreen !== view) {
      if (this.onScreen) {
        this.onScreen.setVisible(false);
        this.win.contentView.removeChildView(this.onScreen);
      }
      if (view) this.win.contentView.addChildView(view, 0);
      this.onScreen = view;
    }
    const [width, height] = this.win.getContentSize();
    view?.setVisible(!this.covered && !this.deep);
    const x =
      this.fullscreenInset !== undefined
        ? 0
        : Math.min(this.panelWidth, width - 200);
    const y =
      this.fullscreenInset ??
      92 +
        (this.ctx.profile.settings.bookmarkBar ? 32 : 0) +
        (this.finding ? 36 : 0) +
        (this.offer ? 40 : 0);
    this.overlay?.(
      !x && !this.covered && !this.deep && this.fullscreenInset === undefined
        ? view
        : undefined,
      y,
      height,
    );
    view?.setBounds({
      x,
      y,
      width: width - x,
      height: Math.max(1, height - y),
    });
  }
  close(t: Tab) {
    if (!this.items.includes(t)) return;
    const index = this.within(t.group).indexOf(t);
    this.closed.unshift(this.snapshotTab(t));
    this.closed.length = Math.min(20, this.closed.length);
    this.items.splice(this.items.indexOf(t), 1);
    this.icons?.closed(t.id);
    if (this.active === t) this.replace(t.group, index, t.opener);
    this.dispose(t);
    this.changed();
  }
  // A site may close the window it has opened, as sign-in pages do. Chromium
  // destroys the page, and its tab must go as well. A tab that was given a new
  // page or left by the browser itself has another view by now.
  vanished(t: Tab, view: WebContentsView) {
    if (t.view !== view || this.win.isDestroyed()) return;
    this.dispose(t);
    this.close(t);
  }
  private restoreTab(record: Closed, duplicate = false) {
    const { url, page, title, group, muted, firstPage, resume, trail, index } =
      record;
    const pinned = !duplicate && record.pinned;
    const pinCount = this.items.filter((t) => t.pinned).length;
    const t = this.add(url, page, false, group);
    this.items.pop();
    const position = pinned
      ? Math.min(index, pinCount)
      : Math.max(index + Number(duplicate), pinCount);
    this.items.splice(position, 0, t);
    Object.assign(t, { pinned, muted, title, firstPage, resume });
    if (url && trail && trail.entries.length > 1) this.load(t, url, trail);
    this.select(t);
  }
  reopen(id?: number) {
    const index =
      id === undefined ? 0 : this.closed.findIndex((t) => t.id === id);
    if (this.closed[index]) this.restoreTab(this.closed.splice(index, 1)[0]);
  }
  duplicate(t: Tab) {
    this.restoreTab(this.snapshotTab(t), true);
  }
  candidates(t: Tab, side: "others" | "right") {
    const index = this.items.indexOf(t);
    if (index < 0) return [];
    return this.items.filter(
      (other, i) =>
        !other.pinned &&
        other !== t &&
        other.group === t.group &&
        (side === "others" || i > index),
    );
  }
  dispose(t: Tab) {
    const view = t.view,
      // A destroyed page leaves its view empty.
      page = view?.webContents?.isDestroyed() === false && view.webContents;
    if (page) this.ctx.network.recovery.cancel(page.id);
    if (this.pendingQuiet.delete(t) && !this.pendingQuiet.size)
      this.cancelRetry();
    t.sleep = undefined;
    t.translation?.pause();
    t.translation = undefined;
    t.view = undefined;
    if (this.onScreen === view && view) {
      this.overlay?.(undefined, 0, 0);
      this.win.contentView.removeChildView(view);
      this.onScreen = undefined;
    }
    if (page) page.close({ waitForBeforeUnload: false });
  }
  private internal(page: Page, direction: "back" | "forward") {
    this.find(false);
    const t = this.active;
    const saved = t.view && trail(t.view.webContents.navigationHistory);
    if (saved) t.resume = { direction, trail: saved };
    this.dispose(t);
    this.icons?.moved(t.id, "");
    Object.assign(t, { page, url: "", title: pages[page], error: "" });
    this.win.webContents.focus();
    this.changed();
  }
  home() {
    if (this.active.url || this.active.page !== "home")
      this.internal("home", "back");
  }
  navigate(direction: "back" | "forward") {
    const t = this.active,
      h = this.current?.navigationHistory;
    if (direction === "back" && h?.canGoBack()) return h.goBack();
    if (direction === "forward" && h?.canGoForward()) return h.goForward();
    if (t.resume?.direction === direction) {
      const saved = t.resume.trail;
      return this.load(t, saved.entries[saved.index].url, saved);
    }
    if (t.url && direction === "back" && t.firstPage)
      this.internal(t.firstPage, "forward");
  }
  historyMenu(
    direction: "back" | "forward",
    show: (items: import("./menu").MenuItem[]) => void,
  ) {
    const h = this.current?.navigationHistory;
    if (!h) return this.navigate(direction);
    const delta = direction === "back" ? -1 : 1;
    const items: import("./menu").MenuItem[] = [];
    for (
      let i = h.getActiveIndex() + delta;
      i >= 0 && i < h.length() && items.length < 15;
      i += delta
    ) {
      const entry = h.getEntryAtIndex(i);
      if (!entry || !web(entry.url)) continue;
      const { url, title } = entry;
      items.push({
        label: pageTitle(url, title).slice(0, 80),
        image: this.ctx.profile.icons[new URL(url).origin],
        glyph: "globe",
        click: () => {
          if (
            this.current?.navigationHistory === h &&
            h.getEntryAtIndex(i)?.url === url
          )
            h.goToIndex(i);
        },
      });
    }
    if (!items.length) return this.navigate(direction);
    show(items);
  }
  load(t: Tab, url: string, saved?: Trail, attempt = 0) {
    if (!web(url)) return;
    if (!t.url && !saved) t.firstPage = t.page;
    t.resume = undefined;
    t.sleeping = false;
    t.safeGet = undefined;
    if (t.view?.webContents.isCrashed()) this.dispose(t);
    if (!t.view) t.view = this.create(t);
    t.error = "";
    if (t.url !== url) t.title = this.knownTitle(url);
    t.url = url;
    this.icons?.moved(t.id, url);
    const w = t.view.webContents;
    const { recovery } = this.ctx.network;
    recovery.cancel(w.id);
    const navigation = saved
      ? w.navigationHistory.restore(saved)
      : w.loadURL(url);
    void navigation.then(
      () => {
        if (
          !saved &&
          t.view?.webContents === w &&
          !w.isDestroyed() &&
          t.url === url &&
          w.getURL() === url
        )
          t.safeGet = url;
      },
      (e) => {
        if (t.view?.webContents !== w || w.isDestroyed() || t.url !== url)
          return;
        // loadURL is our own GET. Never replay a form, redirect, history entry,
        // or navigation initiated inside a page. did-fail-load may have fired first.
        if (
          !saved &&
          !t.plain &&
          this.ctx.profile.settings.connectEnabled &&
          this.ctx.profile.settings.autoRecover &&
          this.visible &&
          t === this.active
        ) {
          recovery.schedule(w.id, e.code, attempt, () => {
            if (
              this.visible &&
              this.active === t &&
              t.view?.webContents === w &&
              !w.isDestroyed() &&
              !w.isCrashed() &&
              !w.isLoadingMainFrame() &&
              t.error &&
              t.url === url &&
              this.ctx.profile.settings.connectEnabled &&
              this.ctx.profile.settings.autoRecover
            )
              this.load(t, url, undefined, attempt + 1);
          });
        }
        if (t.error) return;
        if (e.code === "ERR_ABORTED") {
          if (web(w.getURL())) {
            t.url = w.getURL();
            t.title = pageTitle(t.url, w.getTitle());
            this.changed();
          } else if (!w.isLoading()) this.fail(t, "Загрузка остановлена");
        } else this.fail(t, e.code || "Ошибка соединения");
      },
    );
    if (this.visible && t === this.active) {
      this.layout();
      w.focus();
    }
    this.changed();
  }
  fail(t: Tab, error: string) {
    // Only when the request itself was stopped. A listed site opened at the
    // owner's own risk can fail for an ordinary reason.
    const reason =
      /^(-20|ERR_BLOCKED_BY_CLIENT)$/.test(error) &&
      threat(URL.parse(t.url)?.hostname ?? "");
    t.error = reason
      ? reason === "phishing"
        ? "HLS Shield · Адрес в списке фишинга"
        : "HLS Shield · Источник вредоносных программ"
      : error;
    if (t === this.active) this.layout();
    this.changed();
  }
  syncZoom() {
    for (const t of this.items) {
      const guest = t.view?.webContents;
      if (
        guest &&
        !guest.isDestroyed() &&
        !guest.isCrashed() &&
        web(guest.getURL())
      )
        guest.zoomFactor = zoomFor(this.ctx.profile, guest.getURL()) / 100;
    }
  }
  // Some pages change their title many times a second, in every open tab.
  private titleDirty = false;
  private historyDirty = false;
  private flushTitles() {
    if (
      !this.titleDirty ||
      this.win.isDestroyed() ||
      this.background ||
      this.deep
    )
      return;
    this.titleDirty = false;
    if (this.historyDirty) {
      this.historyDirty = false;
      this.ctx.update("history");
    }
    this.changed();
  }
  private retitled = calm(() => this.flushTitles(), 250);
  private notice(text: string) {
    this.win.webContents.send("ui", "notice", this.ctx.profile.translate(text));
  }
  create(t: Tab) {
    const view = new WebContentsView({
      webPreferences: {
        session: this.ctx.session,
        zoomMode: "isolated",
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true,
        navigateOnDragDrop: false,
        // Frames need the disguise too. The sandbox keeps Node away from it.
        nodeIntegrationInSubFrames: true,
        preload: path.join(__dirname, "disguise-preload.js"),
      },
    });
    const w = view.webContents;
    w.ipc.on("disguise", (event, site) => {
      event.returnValue = this.ctx.disguise.plan(site);
    });
    const contentsId = w.id;
    w.once("destroyed", () => {
      this.ctx.afterActivity.delete(contentsId);
      for (const [key, id] of this.ctx.busyRequests)
        if (id === contentsId) this.ctx.busyRequests.delete(key);
      this.ctx.network.recovery.cancel(contentsId);
      this.ctx.encrypted.begin(contentsId);
      this.ctx.logins.drop(contentsId);
      this.ctx.siteLogins.begin(contentsId);
      clearTimeout(silence);
      this.vanished(t, view);
    });
    // Some old sites do not even refuse encryption, they keep silent.
    let silence: NodeJS.Timeout | undefined;
    const unencrypted = (error: string) => {
      const plain = this.ctx.encrypted.refused(contentsId, error);
      if (!plain) return false;
      t.plain = plain;
      t.url = plain;
      this.fail(t, noEncryption);
      return true;
    };
    this.bind(w);
    this.ctx.network.metrics.bind(w);
    this.ctx.places.bind(w);
    // Where the page is going to: it may ask for a login before it opens.
    let heading = "";
    w.on("did-redirect-navigation", (e) => {
      if (e.isMainFrame) heading = e.url;
    });
    w.on("login", (event, { url }, server, answer) => {
      const shown = [heading, w.getURL()];
      if (
        !valid() ||
        !this.ctx.siteLogins.ask(contentsId, { url, ...server }, shown, answer)
      )
        return;
      event.preventDefault();
      // The site has answered. Now it waits for the user.
      clearTimeout(silence);
      sync();
    });
    w.on("did-start-navigation", (e) => {
      if (e.isMainFrame) t.safeGet = undefined;
      if (e.isMainFrame && !e.isSameDocument) {
        heading = e.url;
        this.ctx.siteLogins.begin(contentsId);
        sync();
        t.blocked = undefined;
        t.stopped = 0;
        t.localReported = false;
        this.ctx.network.recovery.cancel(w.id);
        this.ctx.encrypted.begin(w.id);
        t.plain = "";
        clearTimeout(silence);
        silence = setTimeout(() => {
          if (valid() && !t.error && unencrypted("ERR_TIMED_OUT")) w.stop();
        }, 12000);
      }
    });
    w.setAudioMuted(t.muted);
    const valid = () =>
      t.view === view && !w.isDestroyed() && !this.win.isDestroyed();
    watchRenderer(
      this.win,
      w,
      (s) => this.ctx.profile.translate(s),
      () => valid() && this.active === t && this.visible && !this.covered,
      () => {
        this.dispose(t);
        this.load(t, t.url);
      },
      () => this.close(t),
    );
    const sync = () => {
      if (valid()) this.changed();
    };
    const sleep = (t.sleep = new TabSleep(w, this.ctx, () => {
      // The foreground refresh at the end of a batch includes every badge.
      if (!this.deep && !this.background && !this.resuming) sync();
    }));
    this.ctx.afterActivity.set(contentsId, () => {
      if (sleep.waitingForIO && valid()) this.retryAfterActivity(t);
    });
    w.on("media-paused", () => {
      if (valid()) this.retryAfterActivity(t);
    });
    t.translation = new PageTranslation(
      w,
      () =>
        valid() &&
        this.visible &&
        this.active === t &&
        !this.deep &&
        !this.background &&
        !t.sleep?.frozen &&
        this.win.isVisible() &&
        !this.win.isMinimized(),
      (status) => {
        if (valid() && this.active === t && this.visible)
          this.win.webContents.send("ui", "translationStatus", status);
      },
    );
    w.setWebRTCIPHandlingPolicy(webRtcPolicy);
    this.ctx.stopped.set(w, (reason) => {
      if (!valid()) return;
      if (reason === "ads" || reason === "tracking")
        t.stopped = (t.stopped ?? 0) + 1;
      if (reason === "local" && !t.localReported) {
        t.localReported = true;
        if (t === this.active && this.visible)
          this.notice(
            "Сайт пытался обратиться к программе на вашем компьютере или в домашней сети. Доступ закрыт, разрешить его можно в меню сайта.",
          );
      }
    });
    this.ctx.gestures.set(
      w,
      guardPopups(
        w,
        (url, background) => {
          if (valid()) this.add(url, "home", !background, t.group);
        },
        (url) => {
          if (!valid()) return;
          t.blocked = url;
          if (t === this.active && this.visible)
            this.notice(
              "Сайт пытался открыть новую вкладку без вашего нажатия. Она заблокирована.",
            );
        },
      ),
    );
    w.on("will-navigate", (e) => {
      if (!web(e.url)) e.preventDefault();
    });
    w.on("will-redirect", (e) => {
      if (e.isMainFrame && !web(e.url)) e.preventDefault();
    });
    w.on("audio-state-changed", () => {
      if (valid() && !w.isCurrentlyAudible()) this.retryAfterActivity(t);
      sync();
    });
    w.on("did-start-loading", sync);
    w.on("did-stop-loading", () => {
      // A cancelled navigation or attachment may leave the old document visible.
      if (!valid()) return;
      this.retryAfterActivity(t);
      if (!t.error && web(w.getURL())) {
        t.url = w.getURL();
        t.title = pageTitle(t.url, w.getTitle());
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
        this.historyDirty = true;
      }
    };
    w.on("page-favicon-updated", (_, icons) => {
      if (valid() && web(t.url)) void this.icons?.named(t.id, t.url, icons);
    });
    // The same list, but earlier: see icon-preload.ts.
    w.ipc.on("icons", (event, found) => {
      const icons = iconList(found),
        url = w.getURL();
      if (event.senderFrame !== w.mainFrame || !icons.length) return;
      if (valid() && t.url === url && !t.error)
        void this.icons?.named(t.id, url, icons);
    });
    w.on("page-title-updated", (_, title) => {
      if (valid() && web(t.url) && w.getURL() === t.url && !t.error) {
        const next = pageTitle(t.url, title);
        if (t.title === next) return;
        t.title = next;
        updateTitle();
        this.titleDirty = true;
        if (!this.background && !this.deep) this.retitled();
      }
    });
    const visited = (url: string, sameDocument = false) => {
      if (!valid() || !web(url)) return;
      // At commit getTitle() can still belong to the previous document.
      if (sameDocument) t.title = pageTitle(url, w.getTitle());
      else if (t.url !== url) t.title = this.knownTitle(url);
      t.url = url;
      t.error = "";
      this.icons?.moved(t.id, url);
      if (!this.ctx.incognito && this.ctx.profile.settings.saveHistory) {
        remember(this.ctx.profile.history, {
          url,
          title: pageTitle(url, t.title),
          time: Date.now(),
        });
        this.ctx.update("history");
      }
      if (t === this.active) this.layout();
      sync();
    };
    w.on("did-navigate", (_, url) => {
      clearTimeout(silence);
      if (valid()) w.setZoomFactor(zoomFor(this.ctx.profile, url) / 100);
      visited(url);
    });
    w.on("did-navigate-in-page", (_, url, main) => {
      if (main) visited(url, true);
    });
    w.on("did-finish-load", () => {
      const options = profile.settings;
      if (!valid() || !web(w.getURL()) || this.deep || t.error) return;
      if (
        connection(w.getURL())?.suspicious &&
        this.visible &&
        this.active === t
      )
        this.win.webContents.send(
          "ui",
          "notice",
          profile.translate(
            "HLS Shield · Смешение алфавитов в адресе. Проверьте домен.",
          ),
        );
      if (options.translateLanguages || options.translateSites) {
        const here = w.getURL();
        void detect(w)
          .then((from) => {
            const to = options.translationTarget;
            if (
              valid() &&
              w.getURL() === here &&
              from &&
              from !== to &&
              (to === "en" || to === "ru") &&
              (options.translateLanguages.split(",").includes(from) ||
                options.translateSites
                  .split(",")
                  .includes(new URL(here).hostname))
            )
              return t.translation?.begin(from, to);
          })
          .catch(() => {
            if (valid())
              this.win.webContents.send("ui", "translationStatus", "error");
          });
      }
    });
    w.on("did-finish-load", () => {
      if (!valid() || !web(t.url) || t.error || w.getURL() !== t.url) return;
      t.title = pageTitle(t.url, w.getTitle());
      updateTitle();
      if (this.historyDirty) {
        this.titleDirty = true;
        if (!this.background && !this.deep) this.retitled();
      }
      sync();
    });
    w.on("did-fail-load", (_, code, reason, url, main) => {
      if (!valid() || !main || code === -3) return;
      clearTimeout(silence);
      if (unencrypted(reason)) return;
      if (reason === "ERR_NETWORK_CHANGED") this.ctx.network.signal("change");
      else this.ctx.network.smart.failure(category(reason));
      if (web(url) && t.url !== url) {
        t.url = url;
        t.title = this.knownTitle(url);
      }
      this.fail(
        t,
        this.ctx.refused.has(URL.parse(url)?.hostname ?? "")
          ? "Защищённый сайт ответил чужим сертификатом. Соединение остановлено."
          : reason || String(code),
      );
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
      back:
        h?.canGoBack() ||
        !!(this.active.url && this.active.firstPage) ||
        this.active.resume?.direction === "back",
      forward: h?.canGoForward() || this.active.resume?.direction === "forward",
      zoom: Math.round((w?.zoomFactor || 1) * 100),
      finding: this.finding,
      offer: this.offer,
      folder: this.folder,
      folders: [...this.folders.names],
      tabs: this.items.map(
        ({
          id,
          page,
          url,
          title,
          error,
          view,
          group,
          pinned,
          muted,
          sleep,
          sleeping,
        }) => ({
          sleeping: !!sleep?.frozen || !!sleeping,
          loaded: !!view,
          group,
          pinned,
          muted,
          id,
          page,
          url,
          title: url ? title : this.ctx.profile.translate(pages[page]),
          error: this.ctx.profile.translate(error),
          explain: this.ctx.profile.translate(explain(error)),
          danger: !!error && dangerous(url),
          plain: error === noEncryption,
          connection: this.ctx.profile.translate(
            connectionLabel(
              url,
              error,
              !!view?.webContents.isLoadingMainFrame(),
              !!view && view.webContents.getURL() === url,
              this.ctx.trust.seen(URL.parse(url)?.hostname ?? ""),
            ),
          ),
          loading: view?.webContents.isLoadingMainFrame(),
          audible: view?.webContents.isCurrentlyAudible() ?? false,
        }),
      ),
    };
  }
}
