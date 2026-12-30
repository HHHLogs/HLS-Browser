import type { Contact } from "./autofill-data";
import { createHash } from "node:crypto";
import type { Login } from "./password-csv";
import { loginOrigin } from "./vault";

// Kept in the profile. The names of logins are not stored, only their marks.
export type LoginMemory = { known: string[]; never: string[] };
export interface PasswordOffers {
  // A page reports a sign-in. True when the user has to be asked.
  notice(tab: number, raw: unknown, origins: string[]): boolean;
  waiting(tab: number): { origin: string; login: string } | undefined;
  // Hands the password over once.
  take(tab: number): Login | undefined;
  drop(tab: number): void;
  // This password is in the vault already.
  remember(origin: string, login: string): void;
  never(tab: number): void;
}
export type Offer = Login & { profile?: Contact; update?: boolean };
const limit = 1000;
const mark = (origin: string, login: string) =>
  createHash("sha256")
    .update(origin + "\n" + login)
    .digest("base64url")
    .slice(0, 22);

export function forgetAccount(
  memory: LoginMemory,
  origin: string,
  login: string,
) {
  const old = mark(origin, login);
  memory.known = memory.known.filter((key) => key !== old);
}
export function loginMemory(raw: unknown): LoginMemory {
  const { known, never } = (raw ?? {}) as Record<string, unknown>;
  const list = (value: unknown, valid: (x: string) => boolean) =>
    (Array.isArray(value) ? value : [])
      .filter((x) => typeof x === "string" && valid(x))
      .slice(-limit) as string[];
  return {
    known: list(known, (x) => /^[\w-]{22}$/.test(x)),
    never: list(never, (x) => loginOrigin(x) === x),
  };
}

// Passwords wait for the answer in memory only and leave it after a while.
export class LoginOffers implements PasswordOffers {
  private offers = new Map<
    number,
    { item: Offer; timer: NodeJS.Timeout; deferred?: boolean }
  >();
  constructor(
    private memory: LoginMemory,
    private enabled: () => boolean,
    private changed: (tab: number) => void,
    private patience = 180000,
  ) {}
  notice(
    tab: number,
    raw: unknown,
    origins: string[],
    mode: "update" | "fresh" | "default" = "default",
  ) {
    if (!this.enabled() || typeof raw !== "object" || !raw) return false;
    const { origin, login, secret } = raw as Record<string, unknown>;
    if (
      typeof origin !== "string" ||
      !origins.includes(origin) ||
      loginOrigin(origin) !== origin ||
      typeof login !== "string" ||
      login.length > 320 ||
      typeof secret !== "string" ||
      // Shorter ones are card codes and codes from messages.
      secret.length < 6 ||
      secret.length > 4096 ||
      this.memory.never.includes(origin) ||
      (mode === "default" &&
        this.memory.known.includes(mark(origin, login.trim())))
    )
      return false;
    if (
      mode === "fresh" &&
      this.memory.known.includes(mark(origin, login.trim()))
    )
      mode = "update";
    return this.queue(tab, {
      origin,
      login: login.trim() || "(без логина)",
      secret,
      ...(mode === "update" ? { update: true } : {}),
    });
  }
  contact(tab: number, origin: string, profile: Contact) {
    if (
      !this.enabled() ||
      this.memory.never.includes(origin) ||
      !loginOrigin(origin)
    )
      return false;
    return this.queue(tab, {
      origin,
      login:
        profile.email ||
        profile.phone ||
        profile.first ||
        profile.address ||
        "",
      secret: "",
      profile,
    });
  }
  defer(tab: number) {
    const offer = this.offers.get(tab);
    if (offer) offer.deferred = true;
  }
  pendingOrigin(tab: number) {
    return this.offers.get(tab)?.item.origin;
  }
  resolve(tab: number, accepted: boolean) {
    const offer = this.offers.get(tab);
    if (!offer?.deferred) return false;
    if (accepted) offer.deferred = false;
    else this.drop(tab);
    return true;
  }
  preview(tab: number) {
    if (!this.waiting(tab)) return;
    return this.offers.get(tab)?.item.secret;
  }
  private queue(tab: number, item: Offer) {
    this.drop(tab);
    const timer = setTimeout(() => {
      this.drop(tab);
      this.changed(tab);
    }, this.patience);
    timer.unref();

    this.offers.set(tab, { item, timer });
    return true;
  }
  waiting(tab: number) {
    if (this.offers.get(tab)?.deferred) return;
    const item = this.offers.get(tab)?.item;
    return (
      item && {
        origin: item.origin,
        login: item.login,
        ...(item.update ? { update: true } : {}),
        ...(item.profile ? { contact: true } : {}),
      }
    );
  }
  take(tab: number) {
    if (!this.waiting(tab)) return;
    const item = this.offers.get(tab)?.item;
    this.drop(tab);
    return item;
  }
  drop(tab: number) {
    clearTimeout(this.offers.get(tab)?.timer);
    this.offers.delete(tab);
  }
  remember(origin: string, login: string) {
    this.put(this.memory.known, mark(origin, login));
  }
  never(tab: number) {
    const item = this.take(tab);
    if (item) this.put(this.memory.never, item.origin);
  }
  private put(list: string[], value: string) {
    if (list.includes(value)) return;
    list.push(value);
    if (list.length > limit) list.shift();
  }
}
