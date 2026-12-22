import { Shield } from "./shield";
import { NetworkEngine } from "./network";
import { session, app } from "electron";
import { randomUUID } from "node:crypto";
import { Downloads } from "./downloads";
import { Profile } from "./settings";
import { allowed, fullscreenOrigin } from "./permissions";

export class Context {
  readonly session;
  readonly shield = new Shield();
  readonly busyRequests = new Map<number, number>();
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
    // Electron allows one listener per event. Shield and AdBlock decide together.
    s.webRequest.onBeforeRequest(
      { urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
      (d, cb) => {
        const reason = this.shield.decide(
          d.url,
          d.resourceType,
          profile.settings,
          d.webContents && !d.webContents.isDestroyed()
            ? d.webContents.getURL()
            : undefined,
        );
        if (reason && d.resourceType === "media")
          this.network.metrics.blocked(d.webContentsId);
        if (
          !reason &&
          d.webContentsId &&
          (!["GET", "HEAD", "OPTIONS"].includes(d.method) ||
            d.resourceType === "xhr")
        )
          this.busyRequests.set(d.id, d.webContentsId);
        cb({ cancel: !!reason });
      },
    );
    this.network = new NetworkEngine(
      s,
      () => {
        for (const fn of this.listeners) fn("connect");
      },
      profile,
      incognito,
      (id) => this.busyRequests.delete(id),
    );
    s.setDevicePermissionHandler(() => false);
    s.setDownloadPath(app.getPath("downloads"));
    this.downloads = new Downloads(
      s,
      profile,
      () => this.update("downloads"),
      this.shield,
      () => {
        for (const fn of this.listeners) fn("blockedDownload");
      },
    );
  }
  update(page?: string, origin?: string) {
    this.profile.schedule();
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
