import { directAddress } from "./navigation";
import { pageTitle, type Link } from "./library";
import type { Profile } from "./settings";

type Library = Pick<Profile, "bookmarks" | "studio" | "pixelStudio">;

const field = (s: unknown, n: number) =>
  typeof s === "string"
    ? s
        .replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, " ")
        .trim()
        .slice(0, n)
        .toWellFormed()
    : "";

// Capture URLs when the dialog opens so redirects cannot silently change the set.
export function unbookmarkedTabs(
  bookmarks: Link[],
  tabs: (Link & { error?: string })[],
) {
  const seen = new Set(bookmarks.map((l) => l.url));
  const links: Link[] = [];
  for (const tab of tabs) {
    if (tab.error || !tab.url || seen.has(tab.url)) continue;
    const url = directAddress(tab.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    links.push({ url, title: pageTitle(url, tab.title) });
  }
  return links;
}

export function saveFolder(profile: Library, tabs: Link[], raw: unknown) {
  const folder = field(raw, 60);
  if (!folder) return "Укажите название папки";
  const fresh = unbookmarkedTabs(profile.bookmarks, tabs);
  for (const link of fresh)
    profile.bookmarks.push({
      ...link,
      title: field(link.title, 300) || new URL(link.url).hostname,
      folder,
    });
  return "";
}

// Bookmarks of another browser keep their folders. Returns how many were new.
export function adoptBookmarks(
  profile: Pick<Library, "bookmarks">,
  links: Link[],
) {
  const places = new Map<string, string>();
  for (const { url, folder } of links) {
    const address = directAddress(url);
    if (address && !places.has(address)) places.set(address, field(folder, 60));
  }
  const fresh = unbookmarkedTabs(profile.bookmarks, links);
  for (const { url, title } of fresh) {
    const folder = places.get(url);
    profile.bookmarks.push({
      url,
      title: field(title, 300),
      ...(folder ? { folder } : {}),
    });
  }
  return fresh.length;
}

export function folders(items: Link[]) {
  return [...new Set(items.map((l) => l.folder || "").filter(Boolean))].sort(
    (a, b) => a.localeCompare(b),
  );
}

function replacePins(profile: Library, original: string, next?: string) {
  for (const home of [profile.studio, profile.pixelStudio]) {
    home.pins = [
      ...new Set(
        home.pins
          .map((url) => (url === original ? next || "" : url))
          .filter(Boolean),
      ),
    ];
  }
}

export function removeBookmark(profile: Library, url: string) {
  profile.bookmarks = profile.bookmarks.filter((l) => l.url !== url);
  replacePins(profile, url);
}

// Retain object identity until commit. A second window can remove or edit
// the same bookmark while this dialog is open.
export function saveBookmark(
  profile: Library,
  original: Link | undefined,
  edit: Partial<Link>,
) {
  const links = profile.bookmarks;
  const index = original ? links.indexOf(original) : links.length;
  if (index < 0) return "Закладка изменена в другом окне";
  const raw = typeof edit?.url === "string" ? edit.url.trim() : "";
  const url = directAddress(raw);
  if (!url) return "Проверьте адрес сайта";
  if (links.some((link) => link !== original && link.url === url))
    return "Этот адрес уже есть в закладках";
  const title = field(edit.title, 300) || new URL(url).hostname;
  const folder = field(edit.folder, 60);
  links[index] = { url, title, ...(folder ? { folder } : {}) };
  if (original && original.url !== url) replacePins(profile, original.url, url);
  return "";
}

export function bookmarkStrip(profile: Pick<Profile, "bookmarks">) {
  const groups = new Set<string>();
  const entries: ({ folder: string } | { title: string; url: string })[] = [];
  for (const l of profile.bookmarks) {
    if (l.folder) {
      if (groups.has(l.folder)) continue;
      groups.add(l.folder);
      entries.push({ folder: l.folder });
    } else entries.push({ url: l.url, title: l.title });
    // Longer collections remain reachable from the manager.
    if (entries.length >= 40) break;
  }
  return entries;
}
