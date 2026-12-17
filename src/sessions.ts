import { session, app } from "electron";
import { randomUUID } from "node:crypto";
import { Downloads } from "./downloads";
import { Profile } from "./settings";
import { allowed } from "./permissions";

export class Context {
  readonly session;
  readonly downloads;
  listeners = new Set<(page?: string) => void>();
  constructor(
    readonly profile: Profile,
    readonly incognito = false,
  ) {
    const s = (this.session = session.fromPartition(
      incognito ? randomUUID() : "persist:hls",
    ));
    s.setPermissionCheckHandler((wc, p, url) =>
      allowed(profile.grants, url, p, wc?.getURL()),
    );
    s.setPermissionRequestHandler((wc, p, cb, d) =>
      cb(
        d.isMainFrame &&
          allowed(profile.grants, d.requestingUrl, p, wc.getURL()),
      ),
    );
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
    s.setDevicePermissionHandler(() => false);
    s.setDownloadPath(app.getPath("downloads"));
    this.downloads = new Downloads(s, profile, () => this.update("downloads"));
  }
  update(page?: string) {
    this.profile.schedule();
    for (const fn of this.listeners) fn(page);
  }
  dispose() {
    if (this.incognito) {
      this.downloads.dispose();
      this.session.removeAllListeners("will-download");
      this.session.webRequest.onBeforeRequest(null);
      this.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
      this.session.setPermissionCheckHandler(() => false);
      void this.session.clearData().catch(console.error);
    }
  }
}
