import type { WebContents } from "electron";
import type { Places, RuleSet } from "./filters";
import { web } from "./navigation";

export type AdPage = Pick<
  WebContents,
  | "on"
  | "once"
  | "getURL"
  | "isDestroyed"
  | "insertCSS"
  | "executeJavaScriptInIsolatedWorld"
>;
export interface PlaceHider {
  bind(page: AdPage): void;
}
const limit = 5000;
// Reads names only: no text, no form and no address leaves the page.
const collect = `(()=>{
 const classes=new Set(),ids=new Set();
 for(const e of document.querySelectorAll("[class],[id]")){
  if(e.id&&typeof e.id==="string")ids.add(e.id);
  for(const c of e.classList)classes.add(c);
  if(classes.size>${limit}||ids.size>${limit})break;
 }
 return {classes:[...classes],ids:[...ids]};
})()`;
export function cleanPlaces(raw: unknown): Places {
  const { classes, ids } = (raw ?? {}) as Record<keyof Places, unknown>;
  const names = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .filter((x) => typeof x === "string" && x.length > 0 && x.length <= 200)
      .slice(0, limit);
  return { classes: names(classes), ids: names(ids) };
}

// Removes the empty places left by stopped advertising and the advertising
// that a site serves itself. Only selectors from the lists reach the page.
export class AdPlaces implements PlaceHider {
  constructor(
    private rules: () => Pick<RuleSet, "styles" | "stylesFor"> | undefined,
    private enabled: (url: string) => boolean,
    // Many sites add places after loading.
    private later = [1500, 5000],
  ) {}
  bind(page: AdPage) {
    let visit = 0;
    let known = new Set<string>();
    let timers: NodeJS.Timeout[] = [];
    const active = () => {
      if (page.isDestroyed()) return;
      const url = page.getURL();
      return web(url) && this.enabled(url) ? this.rules() : undefined;
    };
    const hide = (css: string) => {
      if (css) void page.insertCSS(css, { cssOrigin: "user" }).catch(() => {});
    };
    const fresh = (kind: string, names: string[]) =>
      names.filter((name) => {
        const key = kind + name;
        return !known.has(key) && known.add(key);
      });
    const scan = async () => {
      const rules = active(),
        now = visit;
      if (!rules) return;
      const raw = await page
        .executeJavaScriptInIsolatedWorld(1018, [{ code: collect }])
        .catch(() => undefined);
      if (now !== visit || page.isDestroyed()) return;
      const found = cleanPlaces(raw);
      const classes = fresh(".", found.classes),
        ids = fresh("#", found.ids);
      if (classes.length || ids.length)
        hide(rules.stylesFor(page.getURL(), { classes, ids }));
    };
    const stop = () => {
      visit++;
      for (const timer of timers) clearTimeout(timer);
      timers = [];
    };
    page.on("did-navigate", () => {
      stop();
      known = new Set();
      hide(active()?.styles(page.getURL()) ?? "");
    });
    page.on("dom-ready", () => {
      void scan();
      timers = this.later.map((ms) => setTimeout(() => void scan(), ms));
    });
    page.on("did-finish-load", () => void scan());
    page.on("did-navigate-in-page", (_event, _url, main) => {
      if (main) void scan();
    });
    page.once("destroyed", stop);
  }
}
