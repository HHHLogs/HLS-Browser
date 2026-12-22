import { readFile } from "node:fs/promises";
import path from "node:path";
import { domainToUnicode } from "node:url";
import type { Settings } from "./settings";

const ads = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adnxs.com",
  "adsrvr.org",
  "ads.yahoo.com",
];
const kinds = ["phishing", "ransomware", "tracking"] as const;
type Kind = (typeof kinds)[number];
const tables = new Map<Kind, string>();
export async function loadShield(directory = path.join(__dirname, "shield")) {
  await Promise.all(
    kinds.map(async (kind) => {
      tables.set(
        kind,
        await readFile(path.join(directory, kind + ".txt"), "utf8"),
      );
    }),
  );
}
// Sorted ASCII hosts. Keep one compact string per table, shared between contexts.
function listed(kind: Kind, host: string) {
  const list = tables.get(kind);
  if (!list) return false;
  let low = 0,
    high = list.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const start = list.lastIndexOf("\n", mid - 1) + 1;
    const end = list.indexOf("\n", mid);
    const value = list.slice(start, end < 0 ? list.length : end);
    if (host === value) return true;
    if (value < host) low = end < 0 ? high : end + 1;
    else high = start;
  }
  return false;
}
export function threat(host: string) {
  host = host.toLowerCase().replace(/\.$/, "");
  if (listed("phishing", host)) return "phishing";
  if (listed("ransomware", host)) return "ransomware";
}
export function connection(url: string) {
  const u = URL.parse(url);
  if (!u || !["http:", "https:"].includes(u.protocol)) return;
  const name = u.hostname;
  const suspicious = domainToUnicode(name)
    .split(".")
    .some(
      (label) =>
        /[a-z]/i.test(label) &&
        /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(label),
    );
  return { origin: u.origin, https: u.protocol === "https:", suspicious };
}
export class Shield {
  counts = { ads: 0, tracking: 0, phishing: 0, ransomware: 0, downloads: 0 };
  decide(url: string, type: string, prefs: Settings, firstParty?: string) {
    const target = URL.parse(url);
    if (!target) return;
    const host = target.hostname.replace(/\.$/, "");
    let reason: Kind | "ads" | undefined = threat(host);
    if (!reason && type !== "mainFrame") {
      if (ads.some((d) => host === d || host.endsWith("." + d))) {
        if (prefs.adblock) reason = "ads";
      } else if (
        prefs.blockTrackers &&
        firstParty &&
        URL.parse(firstParty)?.hostname !== host &&
        listed("tracking", host)
      )
        reason = "tracking";
    }
    if (reason) this.counts[reason]++;
    return reason;
  }
  download(urls: string[]) {
    const blocked = urls.some((u) => threat(URL.parse(u)?.hostname ?? ""));
    if (blocked) this.counts.downloads++;
    return blocked;
  }
}
