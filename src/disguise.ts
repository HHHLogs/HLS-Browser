import { createHmac, randomBytes } from "node:crypto";
import type { Disguise } from "./disguise-preload";
import { web } from "./navigation";

export interface Disguises {
  // The site in the address bar. Nothing when the page stays as it is.
  plan(site: unknown): Disguise | undefined;
}
// Every site sees its own invented computer. It stays the same until the
// browser is closed: a computer that changes on each page alarms the banks.
export class SiteDisguise implements Disguises {
  private secret = randomBytes(32);
  constructor(
    private enabled: (origin: string) => boolean,
    private privacy: () => boolean,
  ) {}
  plan(site: unknown): Disguise | undefined {
    if (typeof site !== "string" || !web(site)) return;
    const { origin, hostname } = new URL(site);
    const seed = this.enabled(origin)
      ? createHmac("sha256", this.secret)
          .update(hostname)
          .digest()
          .readUInt32LE() | 1
      : 0;
    const privacy = this.privacy();
    return seed || privacy ? { seed: seed >>> 0, privacy } : undefined;
  }
}
