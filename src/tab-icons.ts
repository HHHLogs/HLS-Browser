import type { Link } from "./library";
import type { SiteIcons } from "./site-icons";

// Icons of sites that outlive their tabs.
export interface IconStore {
  // Only sites the user keeps in the history, bookmarks or shortcuts.
  wanted(origin: string): boolean;
  known(origin: string): boolean;
  keep(origin: string, image: string): void;
}
export interface TabIconList {
  // The page has named its icons.
  named(tab: number, page: string, icons: string[]): Promise<void>;
  // The tab shows another address now.
  moved(tab: number, page: string): void;
  closed(tab: number): void;
  // For a shell that has just been loaded.
  all(): Record<string, string>;
}

type Seen = {
  origin: string;
  // What the page has asked for last, so as not to look for it twice.
  asked: string;
  image?: string;
  busy?: boolean;
  next?: { page: string; icons: string[] };
};
const site = (page: string) => {
  const url = URL.parse(page);
  return url && /^https?:$/.test(url.protocol) ? url.origin : "";
};
const nameOf = (tab: number) => "tab" + tab;

export class TabIcons implements TabIconList {
  private tabs = new Map<number, Seen>();
  // One address can hold several services with different icons, such as tables
  // and documents. The one kept for the site changes once in a session.
  private renewed = new Set<string>();
  constructor(
    private readonly finder: SiteIcons,
    private readonly store: IconStore,
    private readonly show: (name: string, image?: string) => void,
    // Between two searches for a page that keeps changing its icon.
    private readonly rest: () => Promise<void>,
  ) {}
  async named(tab: number, page: string, icons: string[]) {
    const origin = site(page);
    if (!origin) return;
    this.moved(tab, page);
    const seen: Seen = this.tabs.get(tab) ?? { origin, asked: "" };
    this.tabs.set(tab, seen);
    const asked = icons.join("\n");
    if (seen.asked === asked) return;
    seen.asked = asked;
    seen.next = { page, icons };
    if (seen.busy) return;
    seen.busy = true;
    while (seen.next && this.tabs.get(tab) === seen) {
      const { next } = seen;
      seen.next = undefined;
      const image = await this.finder
        .find(next.page, next.icons)
        .catch(() => undefined);
      if (this.tabs.get(tab) === seen) this.found(tab, seen, image);
      await this.rest();
    }
    seen.busy = false;
  }
  private found(tab: number, seen: Seen, image?: string) {
    if (!image) {
      // The next opening of the page is a new attempt.
      if (!seen.next) seen.asked = "";
      return;
    }
    const { origin } = seen;
    if (image !== seen.image) this.show(nameOf(tab), (seen.image = image));
    if (
      this.store.wanted(origin) &&
      !(this.renewed.has(origin) && this.store.known(origin))
    ) {
      this.renewed.add(origin);
      this.store.keep(origin, image);
    }
  }
  moved(tab: number, page: string) {
    if (this.tabs.get(tab)?.origin !== site(page)) this.closed(tab);
  }
  closed(tab: number) {
    const image = this.tabs.get(tab)?.image;
    this.tabs.delete(tab);
    if (image) this.show(nameOf(tab));
  }
  all() {
    return Object.fromEntries(
      [...this.tabs].flatMap(([tab, { image }]) =>
        image ? [[nameOf(tab), image]] : [],
      ),
    );
  }
}

type Known = {
  readonly incognito: boolean;
  readonly profile: {
    icons: Record<string, string>;
    history: Link[];
    bookmarks: Link[];
    shortcuts: Link[];
    pixelShortcuts: Link[];
  };
  update(scope: string, origin: string): void;
};
const most = 128;
export class ProfileIcons implements IconStore {
  constructor(private readonly ctx: Known) {}
  wanted(origin: string) {
    const { incognito, profile: p } = this.ctx;
    return (
      !incognito &&
      [p.history, p.shortcuts, p.pixelShortcuts, p.bookmarks].some((list) =>
        list.some((link) => site(link.url) === origin),
      )
    );
  }
  known(origin: string) {
    return Object.hasOwn(this.ctx.profile.icons, origin);
  }
  keep(origin: string, image: string) {
    const { icons } = this.ctx.profile;
    if (icons[origin] === image) return;
    // The latest go last, and the oldest one gives way to them.
    delete icons[origin];
    icons[origin] = image;
    const [oldest, ...rest] = Object.keys(icons);
    if (rest.length >= most) {
      delete icons[oldest];
      this.ctx.update("icon", oldest);
    }
    this.ctx.update("icon", origin);
  }
}
