import { readFile, rename, writeFile } from "node:fs/promises";
import { compareRoots, type StoreItem } from "./windows-roots";

export interface RootStore {
  read(): Promise<StoreItem[]>;
}
// Remembers fingerprints of the roots Windows trusts and tells about new ones.
export class RootWatch {
  list: StoreItem[] = [];
  added: string[] = [];
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  constructor(
    private file: string,
    private store: RootStore,
    private notify: (fresh: StoreItem[]) => void,
  ) {}
  // After a failure the next look comes sooner: a new root must not wait for
  // hours because the computer was busy.
  start(first = 90_000, every = 6 * 3600_000, again = 15 * 60_000) {
    this.stop();
    const next = (delay: number) => {
      this.timer = setTimeout(() => {
        void this.check()
          .then(
            () => every,
            (e) => {
              console.warn("Windows root check failed", e);
              return again;
            },
          )
          .then((pause) => this.timer && next(pause));
      }, delay);
      this.timer.unref();
    };
    next(first);
  }
  stop() {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
  // Repeated clicks share one check.
  check() {
    return (this.running ??= this.run().finally(() => {
      this.running = undefined;
    }));
  }
  private async known(): Promise<string[] | undefined> {
    try {
      const list = JSON.parse(await readFile(this.file, "utf8"));
      return Array.isArray(list)
        ? list.filter((x) => typeof x === "string")
        : undefined;
    } catch {
      return undefined;
    }
  }
  private async run() {
    const list = await this.store.read();
    const { known, added } = compareRoots(await this.known(), list);
    this.list = list;
    this.added.push(...added.map((c) => c.sha256));
    if (!known.length) return;
    await writeFile(this.file + ".tmp", JSON.stringify(known));
    await rename(this.file + ".tmp", this.file);
    if (added.length) this.notify(added);
  }
}
