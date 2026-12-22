import { NetworkEngine } from "./network";
import { session, app } from "electron";
import { randomUUID } from "node:crypto";
import { Downloads } from "./downloads";
import { Profile } from "./settings";
import { allowed, fullscreenOrigin, sanitizedClipboard } from "./permissions";
import { Shield } from "./shield";
import { TrustGuard, type TrustEvent } from "./trust-guard";
import { installShield, type Stopped } from "./session-shield";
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
  readonly downloads;
  readonly network;
  fullscreen = new WeakMap<
    Electron.WebContents,
    (origin: string) => Promise<boolean>
  >();
  gestures = new WeakMap<Electron.WebContents, GestureLog>();
  readonly shield = new Shield();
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
    this.unshield = installShield(
      s,
      profile,
      this.shield,
      this.trust,
      (page, reason, url) => page && this.stopped.get(page)?.(reason, url),
    );
    this.network = new NetworkEngine(s, () => {
      for (const fn of this.listeners) fn("connect");
    });
    s.setDevicePermissionHandler(() => false);
    s.setDownloadPath(app.getPath("downloads"));
    this.downloads = new Downloads(s, profile, () => this.update("downloads"));
  }
  update(page?: string, origin?: string) {
    this.profile.schedule(page);
    for (const fn of this.listeners) fn(page, origin);
  }
  dispose() {
    if (this.incognito) {
      this.network.dispose();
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
