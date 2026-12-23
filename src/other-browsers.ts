import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { Link } from "./library";
import { sessionJournal, type ForeignTab } from "./snss";

export type Found = {
  // Names the browser and its profile in later requests.
  id: string;
  browser: string;
  profile: string;
};
export interface DiskReader {
  names(folder: string): Promise<string[]>;
  read(file: string): Promise<Buffer>;
}
const largest = 64 * 1024 * 1024;
export const localDisk: DiskReader = {
  names: (folder) => readdir(folder),
  async read(file) {
    if ((await stat(file)).size > largest) throw Error("format");
    return readFile(file);
  },
};
// Errors: "busy" (that browser is running), "missing" (nothing to take).
export interface BrowserImport {
  find(): Promise<Found[]>;
  tabs(id: string): Promise<ForeignTab[]>;
  bookmarks(id: string): Promise<Link[]>;
}

const browsers = [
  {
    key: "yandex",
    name: "Яндекс Браузер",
    folder: ["Yandex", "YandexBrowser", "User Data"],
  },
  {
    key: "chrome",
    name: "Google Chrome",
    folder: ["Google", "Chrome", "User Data"],
  },
  {
    key: "edge",
    name: "Microsoft Edge",
    folder: ["Microsoft", "Edge", "User Data"],
  },
];
const profileFolder = /^(Default|Profile \d{1,4})$/;

const node = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? { ...value } : {};

export function readBookmarks(text: string): Link[] {
  let roots: Record<string, unknown> = {};
  try {
    roots = node(node(JSON.parse(text)).roots);
  } catch {
    // Reported below.
  }
  if (!Object.keys(roots).length) throw Error("format");
  const links: Link[] = [];
  const collect = (value: unknown, folders: string[]) => {
    const { type, name, url, children } = node(value),
      title = typeof name === "string" ? name : "";
    if (type === "url") {
      if (typeof url !== "string" || !/^https?:/i.test(url)) return;
      links.push({
        url,
        title,
        ...(folders.length ? { folder: folders.join(" / ") } : {}),
      });
    } else if (Array.isArray(children) && folders.length < 50)
      for (const child of children)
        collect(
          child,
          node(child).type === "folder"
            ? [...folders, String(node(child).name ?? "")]
            : folders,
        );
  };
  for (const root of Object.values(roots)) collect(root, []);
  return links;
}

export class OtherBrowsers implements BrowserImport {
  constructor(
    private readonly root: string,
    private readonly disk: DiskReader,
  ) {}
  async find() {
    const found: Found[] = [];
    for (const { key, name, folder } of browsers) {
      const place = path.join(this.root, ...folder);
      const names = await this.disk.names(place).catch(() => []);
      const profiles = names.filter((n) => profileFolder.test(n)).sort();
      if (!profiles.length) continue;
      const titles = await this.titles(place);
      for (const profile of profiles) {
        const title = node(titles[profile]).name;
        found.push({
          id: key + "/" + profile,
          browser: name,
          profile: typeof title === "string" && title ? title : profile,
        });
      }
    }
    return found;
  }
  async tabs(id: string) {
    const folder = path.join(this.place(id), "Sessions");
    const names = await this.disk.names(folder).catch(() => []);
    // The number in the name is the time of the start.
    const journals = names
      .filter((name) => /^Session_\d+$/.test(name))
      .sort((a, b) => Number(b.slice(8)) - Number(a.slice(8)));
    for (const name of journals) {
      const journal = await this.read(path.join(folder, name));
      try {
        const tabs = sessionJournal.tabs(journal);
        if (tabs.length) return tabs;
      } catch {
        // Damaged: the session before it is the last one that is known.
      }
    }
    throw Error("missing");
  }
  async bookmarks(id: string) {
    const file = path.join(this.place(id), "Bookmarks");
    return readBookmarks((await this.read(file)).toString("utf8"));
  }
  private place(id: unknown) {
    const [key, profile, ...rest] = String(id).split("/");
    const browser = browsers.find((b) => b.key === key);
    if (!browser || rest.length || !profileFolder.test(profile ?? ""))
      throw Error("missing");
    return path.join(this.root, ...browser.folder, profile);
  }
  private async titles(place: string): Promise<Record<string, unknown>> {
    try {
      const state = await this.disk.read(path.join(place, "Local State"));
      const { profile } = JSON.parse(state.toString("utf8"));
      return profile.info_cache ?? {};
    } catch {
      return {};
    }
  }
  private async read(file: string) {
    try {
      return await this.disk.read(file);
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === "ENOENT") throw Error("missing");
      if (["EBUSY", "EPERM", "EACCES"].includes(code ?? ""))
        throw Error("busy");
      throw error;
    }
  }
}
