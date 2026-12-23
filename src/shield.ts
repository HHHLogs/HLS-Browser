import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";
import { domainToUnicode } from "node:url";
import { Rules, type RuleSet } from "./filters";
import type { HostTarget, RuleTarget } from "./list-sources";
import type { ListUser } from "./list-updates";
import type { RequestDetails } from "./local-network";
import type { Settings } from "./settings";

// Advertising and counters that the bundled lists miss.
const ads = new Set([
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adnxs.com",
  "adsrvr.org",
  "ads.yahoo.com",
  "adfox.ru",
  "ads.vk.com",
  "ads.adfox.ru",
  "yabs.yandex.ru",
]);
const counters = new Set([
  "connect.facebook.net",
  "mc.yandex.com",
  "mc.webvisor.org",
  "mc.webvisor.com",
]);
const kinds = ["phishing", "ransomware", "tracking"] as const;
type Kind = (typeof kinds)[number];
export type Reason = Kind | "ads";
type Prefs = Pick<Settings, "adblock" | "blockTrackers" | "blockCookies">;

const tables = new Map<Kind, string>();
export async function loadShield(directory = path.join(__dirname, "shield")) {
  for (const kind of kinds)
    tables.set(
      kind,
      await readFile(path.join(directory, kind + ".txt"), "utf8"),
    );
}
// Fresh lists of dangerous sites are added to the shipped ones. Fresh rules
// about advertising replace the shipped rules.
const added = new Map<HostTarget, string>();
const rules = new Map<RuleTarget, RuleSet>();
export const protection: ListUser = {
  useRules: (target, set) => void rules.set(target, set),
  useHosts: (target, hosts) => void added.set(target, hosts),
};
export const adRules = () => rules.get("ads");
export async function loadRules(
  ready = new Set<string>(),
  directory = path.join(__dirname, "shield"),
) {
  for (const target of ["ads", "privacy"] as const)
    if (!ready.has(target))
      rules.set(
        target,
        new Rules(await readFile(path.join(directory, target + ".bin"))),
      );
}
// Sorted ASCII hosts. Keep one compact string per table, shared by all windows.
function contains(list: string, host: string) {
  let low = 0,
    high = list.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const start = mid ? list.lastIndexOf("\n", mid - 1) + 1 : 0;
    const end = list.indexOf("\n", mid);
    const value = list.slice(start, end < 0 ? list.length : end);
    if (host === value) return true;
    if (value < host) low = end < 0 ? high : end + 1;
    else high = start;
  }
  return false;
}
// The host itself and every parent with at least two labels.
function family(hostname: string) {
  const labels = hostname.toLowerCase().replace(/\.$/, "").split(".");
  // A name of one word stands for itself, never for a whole zone like "com".
  if (labels.length === 1) return labels;
  return labels.slice(0, -1).map((_, i) => labels.slice(i).join("."));
}
const mentions = (list: string | undefined, hostname: string) =>
  !!list && family(hostname).some((host) => contains(list, host));
export function listed(kind: Kind, hostname: string) {
  return mentions(tables.get(kind), hostname);
}

export function threat(hostname: string) {
  if (listed("phishing", hostname) || mentions(added.get("phishing"), hostname))
    return "phishing";
  if (
    listed("ransomware", hostname) ||
    mentions(added.get("malware"), hostname)
  )
    return "ransomware";
}
export function dangerous(url: string) {
  return !!threat(URL.parse(url)?.hostname ?? "");
}

// What the address itself says. A word that mixes Latin with Cyrillic or Greek
// letters looks like a known name and leads elsewhere.
export function connection(url: string) {
  const u = URL.parse(url);
  if (!u || !["http:", "https:"].includes(u.protocol)) return;
  const suspicious = domainToUnicode(u.hostname)
    .split(".")
    .some(
      (label) =>
        /[a-z]/i.test(label) &&
        /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(label),
    );
  return { origin: u.origin, https: u.protocol === "https:", suspicious };
}

// Suffixes under which different people register names. Not the complete
// public list, only the common cases; a missing one merely keeps a cookie.
const shared =
  /^(com|co|org|net|gov|edu|ac|msk|spb|or|ne|go)\.[a-z]{2}$|^(github|gitlab|vercel|netlify|pages|workers|herokuapp|blogspot|appspot|web|firebaseapp|narod|ucoz)\.(io|app|dev|com|ru)$/;
function site(hostname: string) {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isIP(host.replace(/^\[|\]$/g, ""))) return host;
  const labels = host.split(".");
  return labels
    .slice(shared.test(labels.slice(-2).join(".")) ? -3 : -2)
    .join(".");
}
// One company, one login, several names.
const owners = [
  [
    "google.com",
    "google.ru",
    "youtube.com",
    "gstatic.com",
    "googleapis.com",
    "googleusercontent.com",
    "youtube-nocookie.com",
  ],
  [
    "yandex.ru",
    "yandex.com",
    "ya.ru",
    "yandex.net",
    "yastatic.net",
    "kinopoisk.ru",
    "dzen.ru",
  ],
  ["vk.com", "vk.ru", "mail.ru", "ok.ru", "userapi.com", "vkvideo.ru"],
  ["sberbank.ru", "sber.ru", "sberbank.com"],
  ["tbank.ru", "tinkoff.ru", "t-static.ru"],
  [
    "microsoft.com",
    "live.com",
    "microsoftonline.com",
    "office.com",
    "office365.com",
    "msauth.net",
  ],
].map((names) => new Set(names));
export function sameSite(a: string, b: string) {
  const [one, two] = [site(a), site(b)];
  return one === two || owners.some((set) => set.has(one) && set.has(two));
}

export class Shield {
  counts: Record<Reason | "downloads", number> = {
    ads: 0,
    tracking: 0,
    phishing: 0,
    ransomware: 0,
    downloads: 0,
  };
  private allowed = new Set<string>();
  // Until the browser is closed: a falsely listed site must stay reachable.
  allow(url: string) {
    const target = URL.parse(url);
    if (target) this.allowed.add(target.hostname);
  }
  private classify(details: RequestDetails, prefs: Prefs): Reason | undefined {
    const { url, resourceType, top } = details;
    const target = URL.parse(url);
    if (!target || this.allowed.has(target.hostname)) return;
    const host = target.hostname;
    const danger = threat(host);
    if (danger) return danger;
    if (resourceType === "mainFrame") return;
    // These know the advertising of the site itself, too.
    if (prefs.blockTrackers && rules.get("privacy")?.blocks(details))
      return "tracking";
    if (prefs.adblock && rules.get("ads")?.blocks(details)) return "ads";
    const page = URL.parse(top)?.hostname;
    if (page === host) return;
    const parents = family(host);
    if (prefs.adblock && parents.some((name) => ads.has(name))) return "ads";
    if (
      prefs.blockTrackers &&
      (parents.some((name) => counters.has(name)) ||
        listed("tracking", host) ||
        (resourceType === "ping" && !!page && !sameSite(page, host)))
    )
      return "tracking";
  }
  decide(details: RequestDetails, prefs: Prefs) {
    const reason = this.classify(details, prefs);
    if (reason) this.counts[reason]++;
    return reason;
  }
  // The whole redirect chain: a file often comes from another address.
  download(urls: string[]) {
    const blocked = urls.some((url) => {
      const host = URL.parse(url)?.hostname ?? "";
      return !this.allowed.has(host) && !!threat(host);
    });
    if (blocked) this.counts.downloads++;
    return blocked;
  }
  private foreign(details: RequestDetails, prefs: Prefs) {
    if (!prefs.blockCookies || details.resourceType === "mainFrame")
      return false;
    const page = URL.parse(details.top || details.initiatorOrigin || ""),
      target = URL.parse(details.url);
    return !!page && !!target && !sameSite(page.hostname, target.hostname);
  }
  // Both return nothing when the headers stay as they are.
  requestHeaders(
    details: RequestDetails,
    headers: Record<string, string>,
    prefs: Prefs,
  ) {
    const kept = Object.entries(headers).filter(
      ([key]) => !/^cookie$/i.test(key),
    );
    if (kept.length === Object.keys(headers).length) return;
    if (this.foreign(details, prefs)) return Object.fromEntries(kept);
  }
  responseHeaders(
    details: RequestDetails,
    headers: Record<string, string[]> | undefined,
    prefs: Prefs,
  ) {
    const key = Object.keys(headers ?? {}).find((k) => /^set-cookie$/i.test(k));
    if (!headers || !key || !this.foreign(details, prefs)) return;
    const { [key]: cookies, ...rest } = headers;
    // Partitioned cookies are tied to the page and cannot follow the user.
    const own = cookies.filter((c) => /;\s*partitioned\s*(;|$)/i.test(c));
    return own.length ? { ...rest, [key]: own } : rest;
  }
}

const marks =
  /^(utm_\w+|yclid|ysclid|gclid|gbraid|wbraid|dclid|fbclid|msclkid|twclid|ttclid|igshid|mc_eid|_openstat|rb_clickid|vero_id|_hsenc|_hsmi)$/i;
// The address without tracking marks, or nothing when there are none.
export function withoutMarks(url: string) {
  const start = url.indexOf("?");
  if (start < 0 || !URL.canParse(url)) return "";
  const end = url.indexOf("#", start);
  const parts = url.slice(start + 1, end < 0 ? undefined : end).split("&");
  const kept = parts.filter((part) => !marks.test(part.split("=", 1)[0]));
  if (kept.length === parts.length) return "";
  return (
    url.slice(0, start) +
    (kept.length ? "?" + kept.join("&") : "") +
    (end < 0 ? "" : url.slice(end))
  );
}

// Electron's own string names the program and its exact version. It is rare
// enough to recognise one person on every site.
export function browserAgent(chrome: string) {
  return (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
    chrome.split(".")[0] +
    ".0.0.0 Safari/537.36"
  );
}
