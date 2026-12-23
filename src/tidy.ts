import { setTimeout as pause } from "node:timers/promises";
import type { Profile } from "./settings";
import { active } from "./transfer";

export interface Tidying {
  // Removes what is older than the owner wants to keep. Tells what changed.
  expire(now?: number): string[];
  // Forgets what the owner does not want to keep between two starts.
  leave(): Promise<void>;
}
export type Traces = Pick<
  Profile,
  "settings" | "history" | "icons" | "bookmarks" | "shortcuts" | "transfers"
>;
const day = 86400000;

export class Tidy implements Tidying {
  constructor(
    private profile: Traces,
    private sites: () => Promise<unknown>,
    // The browser closes even if Chromium does not answer.
    private patience = 8000,
  ) {}
  expire(now = Date.now()) {
    const { historyDays } = this.profile.settings;
    return historyDays ? this.keep(now - historyDays * day) : [];
  }
  async leave() {
    const { exitHistory, exitSites } = this.profile.settings;
    if (exitHistory) this.keep(Infinity);
    if (exitSites)
      await Promise.race([
        this.sites().catch((e) => console.error("Sites were not cleared", e)),
        pause(this.patience, undefined, { ref: false }),
      ]);
  }
  private keep(since: number) {
    const p = this.profile,
      changed: string[] = [];
    const history = p.history.filter((link) => (link.time ?? 0) >= since);
    if (history.length < p.history.length) {
      p.history = history;
      changed.push("history");
    }
    const transfers = p.transfers.filter(
      (t) => active(t) || (t.started ?? 0) >= since,
    );
    if (transfers.length < p.transfers.length) {
      p.transfers = transfers;
      changed.push("downloads");
    }
    // An icon tells that the site was visited.
    const known = new Set(
      [p.history, p.bookmarks, p.shortcuts]
        .flat()
        .map((link) => new URL(link.url).origin),
    );
    for (const origin of Object.keys(p.icons))
      if (!known.has(origin)) {
        delete p.icons[origin];
        if (!changed.includes("icon")) changed.push("icon");
      }
    return changed;
  }
}
