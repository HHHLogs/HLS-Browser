import { NetworkEngine } from "./network";
import { session, app } from "electron";
import { randomUUID } from "node:crypto";
import { Downloads } from "./downloads";
import { Profile } from "./settings";
import { allowed, fullscreenOrigin, sanitizedClipboard } from "./permissions";
import { AdPlaces } from "./ad-places";
import path from "node:path";
import { SiteDisguise } from "./disguise";
import { SiteLogins } from "./http-login";
import { LoginOffers } from "./login-offers";
import { HttpsFirst } from "./https-first";
import { adRules, Shield } from "./shield";
import { TrustGuard, type TrustEvent } from "./trust-guard";
import { installShield, type Raw, type Stopped } from "./session-shield";
import type { GestureLog } from "./user-gesture";

// The browser's own windows never need permissions, devices or downloads.
// Electron allows everything in a session that has no handlers.
export function lockDown(s: Electron.Session) {
  s.setPermissionCheckHandler(() => false);
  s.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  s.setDevicePermissionHandler(() => false);
  s.on("will-download", (e) => e.preventDefault());
}

export class Context {
  readonly session;
  // Unfinished requests that must not be interrupted by sleep: id, page.
  readonly busyRequests = new Map<number, number>();
  // A completed request or download can make just its own page eligible.
  // No per-page polling and no additional webRequest handlers.
  readonly afterActivity = new Map<number, () => void>();
  readonly downloads;
  readonly network;
  fullscreen = new WeakMap<
    Electron.WebContents,
    (origin: string) => Promise<boolean>
  >();
  gestures = new WeakMap<Electron.WebContents, GestureLog>();
  readonly shield = new Shield();
  readonly places: AdPlaces;
  readonly encrypted;
  readonly disguise;
  readonly logins;
  readonly siteLogins = new SiteLogins();
  readonly trust: TrustGuard;
  // Protected sites that answered with a foreign certificate.
  readonly refused = new Set<string>();
  onTrust: (event: TrustEvent) => void = () => {};
  private unshield: () => void;
  // Tells a tab what was stopped on its page.
  stopped = new WeakMap<
    Electron.WebContents,
    (reason: Stopped, url: string) => void
  >();
  listeners = new Set<(page?: string, origin?: string) => void>();
  constructor(
    readonly profile: Profile,
    readonly incognito = false,
  ) {
    const s = (this.session = session.fromPartition(
      incognito ? randomUUID() : "persist:hls",
      incognito ? { cache: false } : undefined,
    ));
    const copying = (
      wc: Electron.WebContents | null,
      p: string,
      url: string,
      main: boolean,
    ) => sanitizedClipboard(p, url, main, wc, wc && this.gestures.get(wc));
    s.setPermissionCheckHandler(
      (wc, p, url, d) =>
        copying(wc, p, url, d.isMainFrame) ||
        allowed(profile.grants, url, p, wc?.getURL()),
    );
    s.setPermissionRequestHandler((wc, p, cb, d) => {
      if (!wc || wc.isDestroyed()) return cb(false);
      if (p === "fullscreen") {
        const prompt = this.fullscreen.get(wc);
        const origin = fullscreenOrigin(
          d.requestingUrl,
          wc.getURL(),
          d.isMainFrame,
        );
        if (!origin || !prompt) return cb(false);
        void prompt(origin).then(cb, () => cb(false));
        return;
      }
      cb(
        copying(wc, p, d.requestingUrl, d.isMainFrame) ||
          (d.isMainFrame &&
            allowed(profile.grants, d.requestingUrl, p, wc.getURL())),
      );
    });
    this.trust = new TrustGuard(profile.guarded, (event) => {
      if (event.kind === "blocked") this.refused.add(event.host);
      this.onTrust(event);
    });
    s.setCertificateVerifyProc((request, answer) =>
      answer(this.trust.check(request)),
    );
    this.places = new AdPlaces(
      adRules,
      (url) =>
        profile.settings.adblock &&
        !profile.grants[new URL(url).origin]?.includes("unshielded"),
    );
    this.disguise = new SiteDisguise(
      (origin) =>
        profile.settings.disguise &&
        !profile.grants[origin]?.includes("undisguised"),
      () => profile.settings.blockTrackers,
    );
    this.logins = new LoginOffers(
      profile.logins,
      () => !incognito && profile.settings.savePasswords,
      () => this.update(),
    );
    s.registerPreloadScript({
      type: "frame",
      id: "icons",
      filePath: path.join(__dirname, "icon-preload.js"),
    });
    if (!incognito)
      s.registerPreloadScript({
        type: "frame",
        id: "sign-in",
        filePath: path.join(__dirname, "login-preload.js"),
      });
    this.encrypted = new HttpsFirst(() => profile.settings.httpsFirst);
    this.unshield = installShield(
      s,
      profile,
      this.shield,
      this.trust,
      this.encrypted,
      (raw, reason) => this.watched(raw, reason),
    );
    this.network = new NetworkEngine(
      s,
      () => {
        for (const fn of this.listeners) fn("connect");
      },
      profile,
      incognito,
      (id) => {
        const owner = this.busyRequests.get(id);
        if (owner !== undefined) {
          this.busyRequests.delete(id);
          this.afterActivity.get(owner)?.();
        }
      },
    );
    s.setDevicePermissionHandler(() => false);
    s.setDownloadPath(app.getPath("downloads"));
    this.downloads = new Downloads(
      s,
      profile,
      this.shield,
      () => {
        for (const fn of this.listeners) fn("blockedDownload");
      },
      (id) => {
        if (id) this.afterActivity.get(id)?.();
        else for (const notify of this.afterActivity.values()) notify();
      },
    );
  }
  // Every decision of the shield passes here once.
  private watched(raw: Raw, reason?: Stopped) {
    if (reason) {
      if (raw.resourceType === "media")
        this.network.metrics.blocked(raw.webContentsId);
      if (raw.webContents) this.stopped.get(raw.webContents)?.(reason, raw.url);
    } else if (
      raw.webContentsId &&
      (!["GET", "HEAD", "OPTIONS"].includes(raw.method) ||
        raw.resourceType === "xhr")
    )
      this.busyRequests.set(raw.id, raw.webContentsId);
  }
  update(page?: string, origin?: string) {
    this.profile.schedule(page);
    for (const fn of this.listeners) fn(page, origin);
  }
  dispose() {
    if (this.incognito) {
      this.network.dispose();
      this.afterActivity.clear();
      this.downloads.dispose();
      this.session.removeAllListeners("will-download");
      this.unshield();
      this.session.setCertificateVerifyProc(null);
      this.trust.forget();
      this.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
      this.session.setPermissionCheckHandler(() => false);
      this.listeners.clear();
      const s = this.session;
      void Promise.allSettled([
        s.clearData(),
        s.clearCache(),
        s.clearAuthCache(),
        s.clearHostResolverCache(),
        s.closeAllConnections(),
      ]);
    }
  }
}
