import type { ConfigureHostResolverOptions, Session } from "electron";

import { providers, type Provider } from "./resolvers";
import { adapters, serviceIds, type Service } from "./services";
export { serviceFor, type Service } from "./services";
export { providers, type Provider };
export const connectDefaults = {
  connectEnabled: true,
  smartAuto: false,
  videoDiagnostics: false,
  dnsBackup: "" as Provider | "",
  secureDns: false,
  dnsProvider: "Cloudflare" as Provider,
  // Until the user decides, DNS is encrypted whenever a service answers.
  dnsChosen: false,
  autoRecover: true,
};
export function resolverOptions({
  secureDns,
  dnsProvider,
}: Pick<
  typeof connectDefaults,
  "secureDns" | "dnsProvider"
>): ConfigureHostResolverOptions {
  if (!Object.hasOwn(providers, dnsProvider))
    throw Error("Unknown DNS provider");
  return {
    enableHappyEyeballs: true,
    enableBuiltInResolver: secureDns || process.platform === "darwin",
    secureDnsMode: secureDns ? "secure" : "off",
    secureDnsServers: secureDns ? [providers[dnsProvider]] : [],
  };
}
export function category(error: unknown) {
  // Never pass exception messages (possibly containing a URL) to the UI.
  const code = error instanceof Error ? error.message : String(error);
  if (
    /ERR_(TUNNEL_CONNECTION_FAILED|PROXY_CONNECTION_FAILED|NO_SUPPORTED_PROXIES)/.test(
      code,
    )
  )
    return "proxy";
  if (/ERR_(CERT_|SSL_|BAD_SSL|TLS_)/.test(code)) return "tls";
  if (/ERR_(BLOCKED|ACCESS_DENIED|ABORTED|UNSAFE|PROXY_AUTH)/.test(code))
    return "blocked";
  if (/ERR_INTERNET_DISCONNECTED/.test(code)) return "offline";
  if (/ERR_NETWORK_CHANGED/.test(code)) return "changed";
  if (/ERR_(DNS_|NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED)/.test(code))
    return "dns";
  if (/ERR_(CONNECTION_TIMED_OUT|TIMED_OUT)/.test(code)) return "timeout";
  if (
    /ERR_(CONNECTION_(RESET|CLOSED|ABORTED)|ADDRESS_UNREACHABLE|QUIC_PROTOCOL_ERROR)/.test(
      code,
    )
  )
    return "transport";
  return "other";
}
export type Failure = ReturnType<typeof category>;
export type Probe = { ms: number; error?: Failure; status?: number };
export type Results = { dns: Probe; https: Probe };
type Transport = Pick<Session, "resolveHost" | "fetch">;
async function timeProbe(
  signal: AbortSignal,
  task: () => Promise<number | undefined>,
): Promise<Probe> {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  let abort!: () => void;
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(Error("ERR_TIMED_OUT"));
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    if (signal.aborted) abort();
    const status = await Promise.race([stopped, task()]);
    return { ms: elapsed(), status };
  } catch (e) {
    return { ms: elapsed(), error: signal.aborted ? "timeout" : category(e) };
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

// Manual or explicitly opted-in Smart Auto checks only. No cookies, referrer, credentials, page data or redirect hops.
export class Diagnostics {
  results: Partial<Record<Service, Results>> = {};
  checkedAt?: number;
  private active?: AbortController;
  get busy() {
    return !!this.active;
  }
  constructor(
    private session: Transport,
    private deadline = 8000,
  ) {}
  reset() {
    this.active?.abort();
    this.active = undefined;
    this.results = {};
    this.checkedAt = undefined;
  }
  async check() {
    if (this.active) return;
    const controller = (this.active = new AbortController());
    const signal = controller.signal;
    const timeout = setTimeout(() => controller.abort(), this.deadline);
    try {
      const checkHost = async (service: Service) => {
        const host = adapters[service].host;
        const [dns, https] = await Promise.all([
          timeProbe(signal, async () => {
            const reply = await this.session.resolveHost(host, {
              cacheUsage: "disallowed",
              secureDnsPolicy: "allow",
            });
            if (!reply.endpoints.length) throw Error("ERR_NAME_NOT_RESOLVED");
            return undefined;
          }),
          timeProbe(signal, async () => {
            const r = await this.session.fetch("https://" + host + "/", {
              method: "HEAD",
              redirect: "manual",
              credentials: "omit",
              cache: "no-store",
              referrerPolicy: "no-referrer",
              signal,
            });
            return r.status;
          }),
        ]);
        return { dns, https };
      };
      const entries: Partial<Record<Service, Results>> = {};
      for (let i = 0; i < serviceIds.length && !signal.aborted; i += 2) {
        await Promise.all(
          serviceIds.slice(i, i + 2).map(async (id) => {
            entries[id] = await checkHost(id);
          }),
        );
      }
      if (this.active === controller) {
        this.results = entries;
        this.checkedAt = Date.now();
      }
    } finally {
      clearTimeout(timeout);
      if (this.active === controller) this.active = undefined;
    }
  }
}

type Job = { retry: () => void; due: number; expires: number };
// Only browser-initiated GET navigations rejected by loadURL enter this queue.
// No timers on healthy connections, one timer per session during an outage.
export class Recovery {
  private timer?: NodeJS.Timeout;
  private jobs = new Map<number, Job>();
  private suspended = false;
  constructor(
    private online: () => boolean,
    private delays = [1500, 5000],
    private lifetime = 90000,
  ) {}
  schedule(id: number, error: string, attempt: number, retry: () => void) {
    this.cancel(id);
    if (
      attempt >= this.delays.length ||
      !["offline", "changed", "dns", "timeout", "transport"].includes(
        category(error),
      )
    )
      return;
    const now = Date.now();
    this.jobs.set(id, {
      retry,
      due: now + this.delays[attempt],
      expires: now + this.lifetime,
    });
    this.arm();
  }
  cancel(id?: number) {
    if (id === undefined) this.jobs.clear();
    else if (!this.jobs.delete(id)) return;
    this.arm();
  }
  connection(suspended = false) {
    this.suspended = suspended;
    if (!suspended && this.online())
      for (const job of this.jobs.values())
        job.due = Math.min(job.due, Date.now() + 400);
    this.arm();
  }
  get pending() {
    return this.jobs.size;
  }
  private arm() {
    clearTimeout(this.timer);
    if (!this.jobs.size) return;
    const online = !this.suspended && this.online();
    let next = Infinity;
    for (const job of this.jobs.values())
      next = Math.min(next, job.expires, online ? job.due : Infinity);
    this.timer = setTimeout(
      () => {
        const now = Date.now(),
          ready = !this.suspended && this.online();
        for (const [id, job] of this.jobs) {
          if (now >= job.expires) this.jobs.delete(id);
          else if (ready && now >= job.due) {
            this.jobs.delete(id);
            job.retry();
          }
        }
        this.arm();
      },
      Math.max(1, next - Date.now()),
    );
    this.timer.unref();
  }
}
