import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scrypt,
} from "node:crypto";
import { readFile, writeFile, rename, rm } from "node:fs/promises";
import type { WebContents } from "electron";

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
function derive(password: string, salt: Buffer) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    password.length > 512
  )
    throw Error("master");
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      32,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
      (e, b) => (e ? reject(e) : resolve(b)),
    ),
  );
}
export function generatedPassword() {
  return randomBytes(21).toString("base64url") + "!";
}

// One unlocked UI owner. Listing never returns stored passwords to the shell.
export class Vault {
  private owner?: number;
  private key?: Buffer;
  private salt?: Buffer;
  private entries: Entry[] = [];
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
      const raw = create ? null : await readFile(this.file);
      if (
        raw &&
        (!raw.subarray(0, 5).equals(version) ||
          raw.length < 51 ||
          raw.length > 8 * 1024 * 1024)
      )
        throw Error("invalid");
      const salt = raw ? raw.subarray(5, 21) : randomBytes(16);
      key = await derive(master, salt);
      if (epoch !== this.epoch) throw Error("locked");
      let data: Entry[] = [];
      if (raw) {
        const decrypt = createDecipheriv(
          "aes-256-gcm",
          key,
          raw.subarray(21, 33),
        );
        decrypt.setAAD(version);
        decrypt.setAuthTag(raw.subarray(33, 49));
        const text = Buffer.concat([
          decrypt.update(raw.subarray(49)),
          decrypt.final(),
        ]);
        try {
          data = JSON.parse(text.toString());
        } finally {
          text.fill(0);
        }
        if (!Array.isArray(data)) throw Error("invalid");
      }
      this.key = key;
      this.salt = salt;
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
      const origin = loginOrigin(input.origin ?? ""),
        login = input.login,
        secret = input.secret || prior?.secret;
      if (prior && origin !== prior.origin && !input.secret)
        throw Error("origin");
      if (
        !origin ||
        origin.length > 512 ||
        typeof login !== "string" ||
        !login.trim() ||
        login.length > 320 ||
        typeof secret !== "string" ||
        !secret ||
        secret.length > 4096
      )
        throw Error("invalid");
      entries.push({ id: prior?.id ?? randomUUID(), origin, login, secret });
    }
    this.busy = true;
    try {
      await this.write(entries, false);
      this.assert(id);
      this.entries = entries;
    } finally {
      this.busy = false;
    }
  }
  private async write(data: Entry[], create: boolean) {
    const iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key!, iv);
    cipher.setAAD(version);
    const body = Buffer.concat([
      cipher.update(JSON.stringify(data), "utf8"),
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
 const usable=e=>e instanceof HTMLInputElement&&!e.disabled&&!e.readOnly&&e.checkVisibility({checkOpacity:true,checkVisibilityCSS:true});
 const pass=Array.from(document.querySelectorAll('input[type=password]')).filter(usable);
 if(pass.length!==1||pass[0].autocomplete==='new-password')return false;
 const pwd=pass[0],form=pwd.form;
 if(!form||new URL(form.action).origin!==origin||form.method!=='post')return false;
 const fields=Array.from(form.elements);
 if(fields.some(e=>e.hasAttribute("formaction")&&new URL(e.formAction).origin!==origin))return false;
 const user=fields.find(e=>usable(e)&&e.autocomplete==="username")||fields.find(e=>usable(e)&&["text","email","tel"].includes(e.type));
 if(!user||user===pwd)return false;
 user.value=login;pwd.value=secret;
 for(const el of [user,pwd])for(const event of ["input","change"])el.dispatchEvent(new Event(event,{bubbles:true}));
 return true;
 })(${JSON.stringify(entry)})`,
    },
  ]);
}
