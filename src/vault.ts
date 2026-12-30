import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { copyFile, readFile, writeFile, rename, rm } from "node:fs/promises";
import type { WebContents } from "electron";
import {
  contact,
  generatorDefaults,
  generatorSettings,
  type Personal,
} from "./autofill-data";
export { generatedPassword } from "./autofill-data";
import { derive } from "./password-box";

type Entry = { id: string; origin: string; login: string; secret: string };
const version = Buffer.from("HLSV1");
export function loginOrigin(value: string) {
  const url = typeof value === "string" && URL.parse(value);
  if (!url || url.username || url.password) return "";
  return url.protocol === "https:" ||
    (url.protocol === "http:" &&
      ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    ? url.origin
    : "";
}
function emptyExtras() {
  return {
    profiles: [] as Personal[],
    autofill: false,
    contacts: true,
    generator: generatorDefaults,
  };
}
type Extras = ReturnType<typeof emptyExtras>;
type Opened = { key: Buffer; salt: Buffer; data: Entry[]; extras: Extras };
async function decrypt(raw: Buffer, master: string): Promise<Opened> {
  if (
    !raw.subarray(0, 5).equals(version) ||
    raw.length < 51 ||
    raw.length > 8 * 1024 * 1024
  )
    throw Error("invalid");
  const salt = raw.subarray(5, 21);
  const key = await derive(master, salt);
  try {
    const cipher = createDecipheriv("aes-256-gcm", key, raw.subarray(21, 33));
    cipher.setAAD(version);
    cipher.setAuthTag(raw.subarray(33, 49));
    const text = Buffer.concat([
      cipher.update(raw.subarray(49)),
      cipher.final(),
    ]);
    try {
      const decoded = JSON.parse(text.toString());
      // The original encrypted payload was a bare array.
      const data = Array.isArray(decoded) ? decoded : decoded.entries;
      const extras = emptyExtras();
      if (!Array.isArray(decoded)) {
        extras.profiles = decoded.profiles.map((p: Personal) => {
          if (typeof p.id !== "string") throw Error("profile");
          return { ...contact(p), id: p.id };
        });
        extras.autofill = decoded.autofill === true;
        extras.contacts = decoded.contacts === true;
        extras.generator = generatorSettings(decoded.generator);
      }
      if (!Array.isArray(data)) throw Error("invalid");
      return { key, salt, data, extras };
    } finally {
      text.fill(0);
    }
  } catch (e) {
    key.fill(0);
    throw e;
  }
}
// A copy may come from another computer and have another master password.
export async function readVault(file: string, master: string) {
  return (await readBackup(file, master)).data;
}
export async function readBackup(file: string, master: string) {
  const { key, data, extras } = await decrypt(await readFile(file), master);
  key.fill(0);
  return { data, profiles: extras.profiles };
}
// A record in the form it is stored in, or nothing when it is not usable.
function checked(input: Partial<Entry>) {
  const origin = loginOrigin(input.origin ?? ""),
    { login, secret } = input;
  return origin &&
    origin.length <= 512 &&
    typeof login === "string" &&
    login.trim() &&
    login.length <= 320 &&
    typeof secret === "string" &&
    secret &&
    secret.length <= 4096
    ? { origin, login, secret }
    : undefined;
}

// One unlocked UI owner. Listing never returns stored passwords to the shell.
export class Vault {
  private owner?: number;
  private key?: Buffer;
  private salt?: Buffer;
  private entries: Entry[] = [];
  private extras = emptyExtras();
  private timer?: NodeJS.Timeout;
  private epoch = 0;
  private busy = false;
  constructor(
    private file: string,
    private expired: (owner: number) => void,
    private idleMs = 180000,
  ) {}
  private touch() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.lock(), this.idleMs);
    this.timer.unref();
  }
  lock(owner?: number) {
    if (owner !== undefined && this.owner !== owner) return;
    this.epoch++;
    clearTimeout(this.timer);
    const old = this.owner;
    this.key?.fill(0);
    this.key = undefined;
    this.salt = undefined;
    this.entries = [];
    this.extras = emptyExtras();
    this.owner = undefined;
    if (old !== undefined) this.expired(old);
  }
  open(id: number) {
    return this.owner === id && !!this.key;
  }
  private assert(id: number) {
    if (!this.open(id)) throw Error("locked");
    this.touch();
  }
  async verify(id: number, master: string) {
    this.assert(id);
    if (this.busy) throw Error("busy");
    this.busy = true;
    const epoch = this.epoch;
    let candidate: Buffer | undefined;
    try {
      candidate = await derive(master, this.salt!);
      return (
        epoch === this.epoch &&
        this.open(id) &&
        timingSafeEqual(this.key!, candidate)
      );
    } finally {
      candidate?.fill(0);
      this.busy = false;
    }
  }
  canFill(id: number) {
    return this.open(id) && this.extras.autofill;
  }
  options(id: number) {
    this.assert(id);
    return structuredClone(this.extras);
  }
  accounts(id: number, origin: string) {
    if (!this.open(id)) return [];
    return this.entries
      .filter((e) => e.origin === origin)
      .map(({ id, login }) => ({ id, login }));
  }
  async configure(
    id: number,
    action: "preferences" | "profile" | "removeProfile",
    input: Record<string, unknown>,
  ) {
    this.assert(id);
    if (this.busy) throw Error("busy");
    const extras = { ...this.extras };
    if (action === "preferences") {
      extras.generator = generatorSettings(input.generator);
      extras.autofill = input.autofill === true;
      extras.contacts = input.contacts === true;
    } else {
      const existing = extras.profiles.find((p) => p.id === input.id);
      if ((input.id || action === "removeProfile") && !existing)
        throw Error("missing");
      extras.profiles = extras.profiles.filter((p) => p !== existing);
      if (action === "profile") {
        const item = contact(input);
        if (extras.profiles.length >= 100) throw Error("capacity");
        extras.profiles.push({ ...item, id: existing?.id ?? randomUUID() });
      }
    }
    await this.replace(id, this.entries, extras);
  }
  list(id: number) {
    this.assert(id);
    const counts = new Map<string, number>();
    for (const e of this.entries)
      counts.set(e.secret, (counts.get(e.secret) ?? 0) + 1);
    return this.entries.map(({ secret, ...item }) => ({
      ...item,
      reused: counts.get(secret)! > 1,
    }));
  }
  entry(id: number, uuid: string) {
    this.assert(id);
    const item = this.entries.find((e) => e.id === uuid);
    if (!item) throw Error("missing");
    return { ...item };
  }
  async unlock(id: number, master: string, create: boolean) {
    if (this.busy) throw Error("busy");
    this.busy = true;
    this.lock();
    this.owner = id;
    const epoch = this.epoch;
    let key: Buffer | undefined;
    try {
      const fresh = randomBytes(16);
      const opened: Opened = create
        ? {
            salt: fresh,
            key: await derive(master, fresh),
            data: [],
            extras: emptyExtras(),
          }
        : await decrypt(await readFile(this.file), master);
      const { data } = opened;
      key = opened.key;
      if (epoch !== this.epoch) throw Error("locked");
      this.key = key;
      this.salt = opened.salt;
      this.extras = opened.extras;
      if (create) await this.write(data, true);
      if (epoch !== this.epoch) throw Error("locked");
      this.entries = data;
      this.touch();
    } catch {
      key?.fill(0);
      this.lock(id);
      throw Error("unlock");
    } finally {
      this.busy = false;
    }
  }
  async update(id: number, input: Partial<Entry>, remove = false) {
    this.assert(id);
    if (this.busy) throw Error("busy");
    const prior = this.entries.find((e) => e.id === input.id);
    if ((input.id || remove) && !prior) throw Error("missing");
    const entries = this.entries.filter((e) => e !== prior);
    if (!remove) {
      if (
        prior &&
        loginOrigin(input.origin ?? "") !== prior.origin &&
        !input.secret
      )
        throw Error("origin");
      const item = checked({ ...input, secret: input.secret || prior?.secret });
      if (!item) throw Error("invalid");
      if (
        entries.some((e) => e.origin === item.origin && e.login === item.login)
      )
        throw Error("duplicate");
      entries.push({ id: prior?.id ?? randomUUID(), ...item });
    }
    await this.replace(id, entries);
  }
  // Many records at once. One that differs from the stored password replaces
  // it only when the user has just signed in with it.
  async add(
    id: number,
    items: Partial<Entry>[],
    replace = false,
    profiles: Personal[] = [],
  ) {
    this.assert(id);
    if (this.busy) throw Error("busy");
    const result = { added: 0, same: 0, different: 0 };
    const name = (e: { origin: string; login: string }) =>
      e.origin + "\n" + e.login;
    const entries = [...this.entries];
    const places = new Map(entries.map((e, i) => [name(e), i]));
    for (const input of items) {
      const item = checked(input);
      if (!item) throw Error("invalid");
      const place = places.get(name(item)) ?? entries.length,
        prior = entries.at(place);
      if (prior?.secret === item.secret) result.same++;
      else {
        result[prior ? "different" : "added"]++;
        if (!prior || replace)
          entries[place] = { id: prior?.id ?? randomUUID(), ...item };
        places.set(name(item), place);
      }
    }
    const extras = { ...this.extras, profiles: [...this.extras.profiles] };
    for (const profile of profiles) {
      const item = contact(profile);
      if (
        extras.profiles.some(
          (p) => JSON.stringify(contact(p)) === JSON.stringify(item),
        )
      )
        continue;
      if (extras.profiles.length >= 100) throw Error("capacity");
      extras.profiles.push({ ...item, id: randomUUID() });
    }
    await this.replace(id, entries, extras);
    return result;
  }
  // The copy is the same encrypted file.
  async copyTo(target: string) {
    await copyFile(this.file, target);
  }
  private async replace(id: number, entries: Entry[], extras = this.extras) {
    this.busy = true;
    try {
      await this.write(entries, false, extras);
      this.assert(id);
      this.entries = entries;
      this.extras = extras;
    } finally {
      this.busy = false;
    }
  }
  private async write(data: Entry[], create: boolean, extras = this.extras) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key!, iv);
    cipher.setAAD(version);
    const body = Buffer.concat([
      cipher.update(JSON.stringify({ entries: data, ...extras }), "utf8"),
      cipher.final(),
    ]);
    const output = Buffer.concat([
      version,
      this.salt!,
      iv,
      cipher.getAuthTag(),
      body,
    ]);
    if (output.length > 8 * 1024 * 1024) throw Error("capacity");
    const file = create ? this.file : this.file + "." + randomUUID() + ".tmp";
    // Flushed before the rename: after a power loss the old or the new vault
    // is on disk, never an empty file.
    await writeFile(file, output, { mode: 0o600, flag: "wx", flush: true });
    if (!create)
      try {
        await rename(file, this.file);
      } finally {
        await rm(file, { force: true });
      }
  }
}

// Only after a user selects a credential. Recheck the document in the isolated
// world immediately before filling. Never inspect other frames or submit.
export async function fillLogin(page: WebContents, entry: Entry) {
  if (
    !entry.origin ||
    loginOrigin(page.getURL()) !== entry.origin ||
    page.isLoadingMainFrame()
  )
    return false;
  return page.executeJavaScriptInIsolatedWorld(1017, [
    {
      code: `(({origin,login,secret})=>{
 if(location.origin!==origin||window!==top||!isSecureContext)return false;
 const usable=e=>{
 if(!(e instanceof HTMLInputElement)||e.disabled||e.readOnly||e.closest('[hidden],[inert],[aria-hidden=true],fieldset:disabled')||!e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
 const r=e.getBoundingClientRect();
 return r.width>=8&&r.height>=8&&!/one-time-code|cc-|otp|captcha|passcode|verification|cvv|cvc|2fa|однораз|sms/i.test([e.autocomplete,e.name,e.id,e.placeholder,e.ariaLabel].join(" "));
 };
 const pass=Array.from(document.querySelectorAll('input[type=password]')).filter(usable);
 if(pass.length!==1||/new-password/.test(pass[0].autocomplete))return false;
 const pwd=pass[0],form=pwd.form;
 if(!form||new URL(form.action).origin!==origin||form.method!=='post')return false;
 const fields=Array.from(form.elements);
 if(fields.some(e=>e.hasAttribute("formmethod")&&e.formMethod!=="post"||e.hasAttribute("formaction")&&new URL(e.formAction).origin!==origin))return false;
 const user=fields.find(e=>usable(e)&&["text","email","tel"].includes(e.type)&&e.autocomplete==="username")||fields.find(e=>usable(e)&&["text","email","tel"].includes(e.type));
 if(!user||user===pwd)return false;
 user.value=login;pwd.value=secret;
 for(const el of [user,pwd])for(const event of ["input","change"])el.dispatchEvent(new Event(event,{bubbles:true}));
 return true;
 })(${JSON.stringify(entry)})`,
    },
  ]);
}
