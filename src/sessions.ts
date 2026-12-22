import { NetworkEngine } from "./network";
import { session, app } from "electron";
import { randomUUID } from "node:crypto";
import { Downloads } from "./downloads";
import { Profile } from "./settings";
import { allowed, fullscreenOrigin } from "./permissions";

export class Context {
  readonly session;
  readonly downloads;
  readonly network;
  fullscreen = new WeakMap<
    Electron.WebContents,
    (origin: string) => Promise<boolean>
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
    s.setPermissionCheckHandler((wc, p, url) =>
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
        d.isMainFrame &&
          allowed(profile.grants, d.requestingUrl, p, wc.getURL()),
      );
    });
    const adHosts = [
      "doubleclick.net",
      "googlesyndication.com",
      "googleadservices.com",
      "adnxs.com",
      "adsrvr.org",
      "ads.yahoo.com",
    ];
    s.webRequest.onBeforeRequest(
      { urls: adHosts.map((host) => "*://*." + host + "/*") },
      (details, cb) => {
        cb({
          cancel:
            profile.settings.adblock && details.resourceType !== "mainFrame",
        });
      },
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
      this.session.webRequest.onBeforeRequest(null);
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
