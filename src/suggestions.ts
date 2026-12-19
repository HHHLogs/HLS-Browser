import { domainToUnicode } from "node:url";
import { directAddress, web } from "./navigation";
import type { Link } from "./library";
import type { Profile } from "./settings";

export type Suggestion = {
  source: "search" | "visit" | "bookmarks" | "shortcuts" | "history";
  title: string;
  url: string;
};

const fold = (s: string) => s.normalize("NFKC").toLowerCase();
const limit = 5;

// Reuse folded strings across keystrokes without keeping deleted history alive.
// Chromium can update a title in place after the initial navigation.
function index(entry: Link) {
  const href = fold(entry.url);
  const title = fold(entry.title || "");
  const host = href.replace(/^https?:\/\/(?:www\.)?/, "").split(/[/?#]/, 1)[0];
  const unicode = host.includes("xn--")
    ? domainToUnicode(host.split(":")[0])
    : "";
  return { raw: entry.url, label: entry.title, href, title, host, unicode };
}
const cache = new WeakMap<Link, ReturnType<typeof index>>();
function fields(entry: Link) {
  const old = cache.get(entry);
  if (old && old.raw === entry.url && old.label === entry.title) return old;
  const row = index(entry);
  cache.set(entry, row);
  return row;
}

// Rank only local records. The query goes to the selected engine on submit.
export function suggestions(
  profile: Profile,
  pixel: boolean,
  value: string,
): Suggestion[] {
  const input = value.trim();
  if (!input || input.length > 512 || !profile.settings.suggest) return [];
  const direct = directAddress(input);
  if (direct === "") return [];
  const first: Suggestion = {
    source: direct ? "visit" : "search",
    title: input,
    url: direct || "",
  };
  const query = fold(input);
  const terms = query.split(/\s+/).slice(0, 8);
  const ranks: Suggestion[][] = [[], [], []];
  const seen = new Set<string>(direct ? [direct] : []);
  function include(
    source: "bookmarks" | "shortcuts" | "history",
    links: Link[],
  ) {
    for (const entry of links) {
      if (ranks[0].length === limit) return;
      if (seen.has(entry.url) || entry.url.length > 8192) continue;
      const { title, host, href, unicode } = fields(entry);
      if (
        !terms.every(
          (term) =>
            title.includes(term) ||
            href.includes(term) ||
            unicode.includes(term),
        )
      )
        continue;
      const rank =
        host.startsWith(query) ||
        href.startsWith(query) ||
        unicode.startsWith(query)
          ? 0
          : title.startsWith(query)
            ? 1
            : 2;
      if (ranks[rank].length === limit || !web(entry.url)) continue;
      seen.add(entry.url);
      ranks[rank].push({ source, title: entry.title || host, url: entry.url });
    }
  }
  include("bookmarks", profile.bookmarks);
  include("shortcuts", pixel ? profile.pixelShortcuts : profile.shortcuts);
  if (profile.settings.saveHistory) include("history", profile.history);
  return [first, ...ranks.flat().slice(0, limit)];
}
