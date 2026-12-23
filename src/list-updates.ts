import {
  lists,
  vital,
  vitalRequests,
  type HostTarget,
  type RuleTarget,
  type Source,
} from "./list-sources";
import { harmless, type RuleSet } from "./filters";

export interface ListStore {
  read(name: string): Promise<Uint8Array | undefined>;
  write(name: string, data: Uint8Array): Promise<void>;
}
export interface ListTools {
  // The whole text of a list, or an error.
  fetch(url: string, signal: AbortSignal): Promise<string>;
  compile(texts: string[]): Promise<Uint8Array>;
  open(rules: Uint8Array): RuleSet;
}
// Whoever uses the lists replaces the old ones at once.
export interface ListUser {
  useRules(target: RuleTarget, rules: RuleSet): void;
  useHosts(target: HostTarget, hosts: string): void;
}
export type ListState = { phase: "idle" | "checking" | "failed"; time: number };
const day = 24 * 3600_000;
const settling = 60_000;

const protectedName = (host: string) =>
  vital.some((name) => name === host || name.endsWith("." + host));
// Sorted, one host a line: the form in which src/shield.ts searches.
export function hostTable(text: string, least: number) {
  const hosts = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const words = line.split("#", 1)[0].trim().toLowerCase().split(/\s+/);
    const host = words.at(-1)!;
    if (
      words.length <= 2 &&
      host.length <= 253 &&
      /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(host) &&
      !protectedName(host)
    )
      hosts.add(host);
  }
  if (hosts.size < least) throw Error("The list is too short");
  return [...hosts].sort().join("\n");
}
function checkedRules(text: string, least: number) {
  if (!text.startsWith("[Adblock")) throw Error("Not a list of rules");
  if (text.split(/\r?\n/).filter(harmless).length < least)
    throw Error("The list is too short");
  return text;
}
export function closesVital(rules: RuleSet) {
  return vitalRequests.some(([url, top]) =>
    rules.blocks({
      url,
      top,
      initiatorOrigin: top,
      method: "GET",
      resourceType: "script",
    }),
  );
}

// Fresh protection lists between releases. A failed or suspicious answer
// leaves the previous list in place, so protection never becomes weaker.
export class ListUpdates {
  state: ListState = { phase: "idle", time: 0 };
  private timers: NodeJS.Timeout[] = [];
  private lifetime = new AbortController();
  constructor(
    private store: ListStore,
    private tools: ListTools,
    private user: ListUser,
    private notify: () => void,
    private sources: Record<string, Source> = lists,
    private now: () => number = Date.now,
  ) {}
  private get groups() {
    return Map.groupBy(Object.values(this.sources), (s) => s.target);
  }
  private use(target: Source["target"], data: Uint8Array, sources: Source[]) {
    if (sources[0].kind === "rules")
      this.user.useRules(target as RuleTarget, this.tools.open(data));
    else
      this.user.useHosts(
        target as HostTarget,
        hostTable(Buffer.from(data).toString(), sources[0].least),
      );
  }
  // Before the first page. Returns what was taken from the disk.
  async restore() {
    const restored = new Set<string>();
    for (const [target, sources] of this.groups) {
      const data = await this.store.read(target).catch(() => undefined);
      if (!data) continue;
      try {
        this.use(target, data, sources);
        restored.add(target);
      } catch {
        // Damaged, or compiled by another version. The shipped list remains.
      }
    }
    const saved = await this.store.read("time").catch(() => undefined);
    const time = Number(saved && Buffer.from(saved).toString());
    this.state.time =
      restored.size === this.groups.size && time > 0 && time <= this.now()
        ? time
        : 0;
    return restored;
  }
  schedule(enabled: boolean) {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    if (!enabled || this.lifetime.signal.aborted) return;
    const tick = () => {
      if (this.now() - this.state.time >= day) void this.check();
    };
    this.timers = [setTimeout(tick, settling), setInterval(tick, 3600_000)];
    for (const timer of this.timers) timer.unref();
  }
  stop() {
    this.schedule(false);
    this.lifetime.abort();
  }
  private publish(state: ListState) {
    this.state = state;
    if (!this.lifetime.signal.aborted) this.notify();
  }
  async check() {
    if (this.state.phase === "checking" || this.lifetime.signal.aborted) return;
    const { time } = this.state;
    this.publish({ phase: "checking", time });
    const results = await Promise.allSettled(
      [...this.groups].map((group) => this.refresh(...group)),
    );
    const failed = results.some((r) => r.status === "rejected");
    if (!failed)
      await this.store
        .write("time", Buffer.from(String(this.now())))
        .catch(() => {});
    this.publish(
      failed ? { phase: "failed", time } : { phase: "idle", time: this.now() },
    );
  }
  private async refresh(target: Source["target"], sources: Source[]) {
    const { signal } = this.lifetime;
    const texts = await Promise.all(
      sources.map(async ({ url, kind, least }) => {
        const text = await this.tools.fetch(
          url,
          AbortSignal.any([signal, AbortSignal.timeout(120_000)]),
        );
        return (kind === "rules" ? checkedRules : hostTable)(text, least);
      }),
    );
    const data =
      sources[0].kind === "rules"
        ? await this.tools.compile(texts)
        : Buffer.from(texts.join("\n"));
    signal.throwIfAborted();
    if (sources[0].kind === "rules" && closesVital(this.tools.open(data)))
      throw Error("The list closes an important site");
    await this.store.write(target, data);
    signal.throwIfAborted();
    this.use(target, data, sources);
  }
}
