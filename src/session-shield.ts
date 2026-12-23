import type { Session, WebContents } from "electron";
import type { EncryptedFirst } from "./https-first";
import { LocalGuard, type RequestDetails } from "./local-network";
import type { Profile } from "./settings";
import { withoutMarks, type Reason, type Shield } from "./shield";

export type Stopped = Reason | "local";
export type Raw = {
  id: number;
  url: string;
  method: string;
  resourceType: string;
  initiatorOrigin?: string;
  webContents?: WebContents;
  webContentsId?: number;
};
const everything = { urls: ["<all_urls>"] };
const unshielded = {
  adblock: false,
  blockTrackers: false,
  blockCookies: false,
};

function describe(raw: Raw): RequestDetails {
  const page = raw.webContents;
  return {
    url: raw.url,
    method: raw.method,
    resourceType: raw.resourceType,
    initiatorOrigin: raw.initiatorOrigin,
    top:
      raw.resourceType === "mainFrame"
        ? raw.url
        : page && !page.isDestroyed()
          ? page.getURL()
          : "",
  };
}

// The single place that decides about every request of a session. Electron keeps
// one listener per event, so the rules cannot be split between modules.
export function installShield(
  session: Session,
  profile: Pick<Profile, "grants" | "settings">,
  shield: Shield,
  trust: { httpsOnly(url: string): string },
  encrypted: Pick<EncryptedFirst, "step">,
  report: (raw: Raw, reason?: Stopped) => void,
) {
  const local = new LocalGuard(async (host) => {
    // With a proxy the name must not be looked up past it.
    if ((await session.resolveProxy("http://" + host)) !== "DIRECT") return [];
    const { endpoints } = await session.resolveHost(host);
    return endpoints.map((e) => e.address);
  });
  const granted = ({ top, initiatorOrigin }: RequestDetails, key: string) => {
    const origin = URL.parse(top)?.origin ?? initiatorOrigin ?? "";
    return !!profile.grants[origin]?.includes(key);
  };
  const prefs = (d: RequestDetails) =>
    d.initiatorOrigin?.startsWith("chrome-extension:") ||
    granted(d, "unshielded")
      ? unshielded
      : profile.settings;

  session.webRequest.onBeforeRequest(everything, (raw, answer) => {
    const d = describe(raw);
    const stop = (reason: Stopped) => {
      report(raw, reason);
      answer({ cancel: true });
    };
    const reason = shield.decide(d, prefs(d));
    if (reason) return stop(reason);
    const next = () => {
      const secure = d.resourceType === "mainFrame" && trust.httpsOnly(d.url);
      if (secure) return answer({ redirectURL: secure });
      // A sent form is not repeated at another address.
      if (d.resourceType === "mainFrame" && d.method === "GET") {
        const { redirect, stop } = encrypted.step(raw.webContentsId, d.url);
        if (stop) return answer({ cancel: true });
        if (redirect) return answer({ redirectURL: redirect });
      }
      const clean =
        d.resourceType === "mainFrame" &&
        d.method === "GET" &&
        profile.settings.blockTrackers &&
        withoutMarks(d.url);
      report(raw);
      answer(clean ? { redirectURL: clean } : {});
    };
    if (d.initiatorOrigin !== undefined && granted(d, "localPrograms"))
      return next();
    const blocked = local.blocks(d);
    if (typeof blocked === "boolean") blocked ? stop("local") : next();
    else void blocked.then((yes) => (yes ? stop("local") : next()));
  });
  session.webRequest.onBeforeSendHeaders(everything, (raw, answer) => {
    const d = describe(raw);
    const wishes = prefs(d);
    const kept = shield.requestHeaders(d, raw.requestHeaders, wishes);
    const requestHeaders = wishes.blockTrackers
      ? // "Do not sell or share my data", a wish with legal force in places.
        { ...(kept ?? raw.requestHeaders), "Sec-GPC": "1" }
      : kept;
    answer(requestHeaders ? { requestHeaders } : {});
  });
  session.webRequest.onHeadersReceived(everything, (raw, answer) => {
    const d = describe(raw);
    const responseHeaders = shield.responseHeaders(
      d,
      raw.responseHeaders,
      prefs(d),
    );
    answer(responseHeaders ? { responseHeaders } : {});
  });
  return () => {
    session.webRequest.onBeforeRequest(null);
    session.webRequest.onBeforeSendHeaders(null);
    session.webRequest.onHeadersReceived(null);
  };
}
