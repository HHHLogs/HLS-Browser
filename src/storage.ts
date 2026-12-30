import { Worker } from "node:worker_threads";
import path from "node:path";
import { profilesFrom } from "./network-profile";
import type { Profile } from "./settings";
import type { loadSnapshot } from "./profile-data";

export type Snapshot = Pick<
  Profile,
  | "welcomeStep"
  | "addons"
  | "siteZoom"
  | "studio"
  | "settings"
  | "bookmarks"
  | "shortcuts"
  | "grants"
  | "guarded"
  | "logins"
  | "networkProfiles"
  | "windows"
> &
  Partial<Pick<Profile, "history" | "transfers">> & {
    icons?: { reset: boolean; set: Record<string, string>; remove: string[] };
  };
export type StorageJob = {
  file: string;
  snapshot?: Snapshot;
  key?: Uint8Array;
};
// The layout of the profile: 1 is readable by anyone, 2 is encrypted.
export const layout = (key?: Uint8Array) => (key ? 2 : 1);
export type StorageReply = { error?: string; value?: unknown };

// Threads start from real files, never from the archive of the program.
export function workerFolder() {
  return path.basename(path.dirname(__dirname)) === "app.asar" &&
    "electron" in process.versions
    ? path.resolve(__dirname, "../../app.asar.unpacked/dist")
    : __dirname;
}

// Serialized by Profile.pending. Open the database only during a transaction,
// so an idle worker holds no file handles and cannot delay exit.
export class Storage {
  constructor(private key?: Uint8Array) {}
  private worker?: Worker;
  private active = false;
  private resting = false;
  private retire?: NodeJS.Timeout;

  // The disk snapshot and icon delta live outside the worker. Let its JS
  // heap go once all windows are asleep, never halfway through a transaction.
  setResting(value: boolean) {
    if (value === this.resting) return;
    this.resting = value;
    if (value) this.trimLater();
    else {
      clearTimeout(this.retire);
      this.retire = undefined;
    }
  }
  private trimLater() {
    if (!this.resting || this.active || this.retire || !this.worker) return;
    this.retire = setTimeout(() => {
      this.retire = undefined;
      if (!this.resting || this.active) return;
      const old = this.worker;
      this.worker = undefined;
      if (old) void old.terminate();
    }, 5000);
    this.retire.unref();
  }
  private previous?: Profile["icons"];
  private request<T>(job: StorageJob) {
    return new Promise<T>((resolve, reject) => {
      const w = (this.worker ??= new Worker(
        path.join(workerFolder(), "storage-worker.js"),
      ));
      clearTimeout(this.retire);
      this.retire = undefined;
      this.active = true;
      w.ref();
      const finish = () => {
        clearTimeout(deadline);
        w.off("message", done);
        w.off("error", failed);
        w.off("exit", exit);
        w.unref();
        this.active = false;
        this.trimLater();
      };
      const failed = (err: Error) => {
        finish();
        this.worker = undefined;
        void w.terminate();
        reject(err);
      };
      const exit = () => failed(Error("Profile worker stopped"));
      const done = (reply: { error?: string; value: T }) => {
        finish();
        if (reply.error) reject(Error(reply.error));
        else resolve(reply.value);
      };
      const deadline = setTimeout(
        () => failed(Error("Profile storage timeout")),
        20000,
      );
      w.once("message", done);
      w.once("error", failed);
      w.once("exit", exit);
      try {
        w.postMessage({ ...job, key: this.key });
      } catch (e) {
        failed(e as Error);
      }
    });
  }
  async load(file: string) {
    this.previous = undefined;
    const result = await this.request<Awaited<ReturnType<typeof loadSnapshot>>>(
      { file },
    );
    if (result.data?.storage === layout(this.key) && !result.recovered)
      this.previous = { ...(result.data.icons as Profile["icons"]) };
    return result;
  }
  async write(file: string, p: Profile, delta: Set<string>) {
    if ((await this.send(file, p, delta)) !== "damaged") return;
    this.previous = undefined;
    await this.send(file, p, delta);
  }
  private async send(file: string, p: Profile, delta: Set<string>) {
    const previous = this.previous;
    const snapshot: Snapshot = {
      welcomeStep: p.welcomeStep,
      addons: p.addons,
      siteZoom: p.siteZoom,
      studio: p.studio,
      settings: p.settings,
      bookmarks: p.bookmarks,
      shortcuts: p.shortcuts,
      grants: p.grants,
      guarded: p.guarded,
      logins: p.logins,
      networkProfiles: profilesFrom(p.networkProfiles),
      windows: p.windows,
    };
    if (!previous || delta.has("history")) snapshot.history = p.history;
    if (!previous || delta.has("downloads")) snapshot.transfers = p.transfers;
    const icons = { ...p.icons };
    const set = Object.fromEntries(
      Object.entries(icons).filter(([key, value]) => previous?.[key] !== value),
    );
    const remove = Object.keys(previous ?? {}).filter(
      (key) => !Object.hasOwn(icons, key),
    );
    if (!previous || remove.length || Object.keys(set).length)
      snapshot.icons = { reset: !previous, set, remove };
    const outcome = await this.request<"damaged" | undefined>({
      file,
      snapshot,
    });
    this.previous = icons;
    return outcome;
  }
}
