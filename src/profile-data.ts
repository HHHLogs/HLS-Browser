import { readFile, writeFile, rename } from "node:fs/promises";
import { folderName, Folders } from "./folders";
import { web } from "./navigation";
import { exemptions, permissions } from "./permissions";
import type { TextSeal } from "./sealed";
import { pageTitle, type Link } from "./library";
import type { SavedSpace } from "./tabs";
import type { Guarded } from "./trust-guard";
import type { Transfer } from "./transfer";

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function links(items: unknown): Link[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item) => {
    if (
      !record(item) ||
      typeof item.url !== "string" ||
      item.url.length > 8192 ||
      !web(item.url)
    )
      return [];
    return [
      {
        url: item.url,
        title:
          typeof item.title === "string"
            ? item.title.slice(0, 300)
            : pageTitle(item.url),
        ...(typeof item.time === "number" ? { time: item.time } : {}),
        ...(typeof item.folder === "string"
          ? { folder: item.folder.slice(0, 60) }
          : {}),
      },
    ];
  });
}
export function windows(items: unknown): SavedSpace[] {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 50).flatMap((item) => {
    if (!record(item) || !Array.isArray(item.urls)) return [];
    const urls: string[] = item.urls
      .slice(0, 2000)
      .map((u) => (typeof u === "string" && u.length <= 8192 ? web(u) : ""));
    if (!urls.length) return [];
    const index =
      typeof item.index === "number" &&
      Number.isInteger(item.index) &&
      item.index >= 0 &&
      item.index < urls.length
        ? item.index
        : 0;
    const options = Array.isArray(item.options)
      ? item.options.slice(0, urls.length).map((o) => {
          const entry = record(o) ? o : {};
          return {
            pinned: entry.pinned === true,
            muted: entry.muted === true,
            group: folderName(entry.group),
            page:
              entry.page === "settings" ||
              entry.page === "bookmarks" ||
              entry.page === "downloads" ||
              entry.page === "history"
                ? entry.page
                : "home",
            ...(typeof entry.title === "string"
              ? { title: entry.title.slice(0, 300) }
              : {}),
          };
        })
      : undefined;
    const { names } = new Folders(item.folders);
    return [
      {
        urls,
        index,
        ...(options ? { options } : {}),
        ...(names.length ? { folders: [...names] } : {}),
      } as SavedSpace,
    ];
  });
}
export function grants(input: unknown) {
  const result: Record<string, string[]> = {};
  if (record(input))
    for (const [origin, list] of Object.entries(input)) {
      if (
        Array.isArray(list) &&
        web(origin) &&
        origin.startsWith("https://") &&
        new URL(origin).origin === origin
      ) {
        const picked = [...permissions, ...exemptions].filter((key) =>
          list.includes(key),
        );
        if (picked.length) result[origin] = picked;
      }
    }
  return result;
}
export function guarded(input: unknown): Guarded {
  const result: Guarded = {};
  for (const [host, entry] of Object.entries(record(input) ? input : {})) {
    if (!record(entry) || typeof entry.root !== "string") continue;
    if (URL.parse("https://" + host)?.hostname !== host) continue;
    result[host] = {
      root: entry.root.slice(0, 200),
      since: typeof entry.since === "number" ? entry.since : 0,
      ...(typeof entry.local === "string" &&
      /^([\dA-F]{2}:){31}[\dA-F]{2}$/.test(entry.local)
        ? { local: entry.local }
        : {}),
    };
  }
  return result;
}
export function icons(input: unknown): Record<string, string> {
  return Object.fromEntries(
    Object.entries(record(input) ? input : {})
      .filter(
        ([origin, data]) =>
          web(origin) &&
          new URL(origin).origin === origin &&
          typeof data === "string" &&
          data.length <= 44000 &&
          /^data:image\/(png|x-icon|vnd.microsoft.icon|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(
            data,
          ),
      )
      .slice(-128),
  ) as Record<string, string>;
}
export function transfers(input: unknown): Transfer[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter(record)
    .slice(0, 1000)
    .map((t) => ({
      id: typeof t.id === "string" ? t.id : "",
      name: typeof t.name === "string" ? t.name : "",
      path: typeof t.path === "string" ? t.path : "",
      received: typeof t.received === "number" ? t.received : 0,
      total: typeof t.total === "number" ? t.total : 0,
      ...(typeof t.started === "number" ? { started: t.started } : {}),
      ...(typeof t.host === "string" ? { host: t.host } : {}),
      status:
        t.status === "completed" || t.status === "cancelled"
          ? t.status
          : "interrupted",
    }));
}

export type SavedProfile = Record<string, unknown> & {
  settings: Record<string, unknown>;
};
async function parse(file: string, seal?: TextSeal): Promise<SavedProfile> {
  let object: unknown = JSON.parse(await readFile(file, "utf8"));
  if (record(object) && typeof object.sealed === "string") {
    // Closed for another user, or Windows cannot open its keys now.
    if (!seal) throw new SyntaxError("The profile is closed");
    object = JSON.parse(seal.open(object.sealed, "profile"));
  }
  if (!record(object) || !record(object.settings))
    throw new SyntaxError("Invalid profile format");
  return { ...object, settings: object.settings };
}
export async function loadSnapshot(file: string, seal?: TextSeal) {
  let damaged = false;
  for (const name of [file, file + ".bak"]) {
    try {
      return { data: await parse(name, seal), recovered: name !== file };
    } catch (error) {
      if (error instanceof SyntaxError) damaged = true;
      else if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  if (damaged)
    await rename(file, file + ".damaged-" + Date.now()).catch((err) => {
      if (err.code !== "ENOENT") throw err;
    });
  return { data: undefined, recovered: damaged };
}
async function atomic(file: string, text: string) {
  await writeFile(file + ".tmp", text, { mode: 0o600, flush: true });
  await rename(file + ".tmp", file);
}
export async function saveSnapshot(
  file: string,
  data: Record<string, unknown>,
  seal?: TextSeal,
) {
  // Recovery never resurrects permissions, auto-loaded code or browsing records.
  const backup = {
    ...data,
    siteZoom: {},
    grants: {},
    windows: [],
    history: [],
    transfers: [],
    icons: {},
    addons: [],
  };
  const text = (value: Record<string, unknown>) =>
    seal
      ? JSON.stringify({
          storage: value.storage,
          sealed: seal.seal(JSON.stringify(value), "profile"),
        })
      : JSON.stringify(value);
  await atomic(file, text(data));
  await atomic(file + ".bak", text(backup));
}
