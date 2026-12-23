import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { adoptBookmarks } from "./bookmarks";
import { changeHome } from "./home";
import { loginMemory } from "./login-offers";
import { FileBox } from "./password-box";
import { change, Profile } from "./settings";
import type { ForeignTab } from "./snss";

export interface CopyTarget {
  readonly profile: Profile;
  openTabs(tabs: ForeignTab[]): number;
}
export type Restored = {
  tabs: number;
  bookmarks: number;
  // What happened to the passwords. "aside": this browser has a vault of its
  // own, so the one from the copy is put next to the file of the copy.
  vault: "none" | "added" | "same" | "aside";
};
// One file with everything the browser remembers, closed with a password.
export interface ProfileCopies {
  save(file: string, password: string, profile: Profile): Promise<void>;
  // Nothing changes when the password or the file is wrong.
  restore(
    file: string,
    password: string,
    target: CopyTarget,
  ): Promise<Restored>;
}

const box = new FileBox("HLSP1", 64 * 1024 * 1024);
// Icons, the list of downloads and extensions stay: they are of no use without
// the files of this computer.
const fields = [
  "settings",
  "bookmarks",
  "shortcuts",
  "studio",
  "grants",
  "guarded",
  "logins",
  "siteZoom",
  "networkProfiles",
  "history",
  "windows",
] as const;
export const asideName = (copy: string) =>
  path.join(path.dirname(copy), path.parse(copy).name + ".hlsvault");

async function optional(file: string) {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}
const unique = <T>(...lists: T[][]) => [...new Set(lists.flat())];

function foreignTabs({ windows }: Profile): ForeignTab[] {
  return windows.flatMap(({ urls, options }) =>
    urls.flatMap((url, i) => {
      const { title = "", pinned = false, group = "" } = options?.[i] ?? {};
      return url ? [{ url, title, pinned, group }] : [];
    }),
  );
}

export class ProfileCopy implements ProfileCopies {
  constructor(private readonly vault: string) {}
  async save(file: string, password: string, profile: Profile) {
    const { directory: _, ...settings } = profile.settings;
    const content = {
      profile: {
        ...Object.fromEntries(fields.map((key) => [key, profile[key]])),
        settings,
      },
      vault: (await optional(this.vault))?.toString("base64"),
    };
    const closed = await box.seal(
      Buffer.from(JSON.stringify(content)),
      password,
    );
    await writeFile(file, closed, { flush: true });
  }
  async restore(
    file: string,
    password: string,
    target: CopyTarget,
  ): Promise<Restored> {
    const content = JSON.parse(
      (await box.open(await readFile(file), password)).toString("utf8"),
    );
    if (!content?.profile?.settings) throw Error("invalid");
    // Goes through the same checks as the profile on the disk.
    const from = new Profile();
    from.fill(content.profile);
    const vault =
      typeof content.vault === "string"
        ? await this.passwords(Buffer.from(content.vault, "base64"), file)
        : "none";
    const { profile: to } = target;
    for (const [key, value] of Object.entries(from.settings))
      if (key !== "directory") change(to.settings, key, value);
    const bookmarks = adoptBookmarks(to, from.bookmarks);
    to.shortcuts = from.shortcuts;
    for (const [key, value] of Object.entries(from.studio))
      changeHome(to.studio, key, value);
    Object.assign(to.grants, from.grants);
    Object.assign(to.guarded, from.guarded);
    Object.assign(to.siteZoom, from.siteZoom);
    Object.assign(
      to.logins,
      loginMemory({
        known: unique(to.logins.known, from.logins.known),
        never: unique(to.logins.never, from.logins.never),
      }),
    );
    to.networkProfiles = from.networkProfiles;
    to.history = to.settings.saveHistory
      ? [...to.history, ...from.history]
          .sort((a, b) => (b.time ?? 0) - (a.time ?? 0))
          .filter(
            ({ url }, i, all) => all.findIndex((x) => x.url === url) === i,
          )
          .slice(0, 2000)
      : [];
    return { tabs: target.openTabs(foreignTabs(from)), bookmarks, vault };
  }
  private async passwords(saved: Buffer, copy: string) {
    const own = await optional(this.vault);
    if (own?.equals(saved)) return "same" as const;
    await writeFile(own ? asideName(copy) : this.vault, saved, { flush: true });
    return own ? ("aside" as const) : ("added" as const);
  }
}
