import type { Session } from "electron";
import type { Profile } from "./settings";
import { Diagnostics, type Failure, type Results } from "./connect";
import { providers, checkEndpoint, type Provider } from "./resolvers";
import { routeFor, serviceIds, type Route } from "./services";

export type Phase =
  | "Disabled"
  | "Idle"
  | "Diagnosing"
  | "Evaluating"
  | "Connected"
  | "Degraded"
  | "Recovering"
  | "Limited"
  | "Error";
type Reason =
  | Failure
  | "partial"
  | "reverted"
  | "switched"
  | "unverified"
  | "noBackup"
  | "stale"
  | "ok"
  | "checking";
export function evaluate(results: Partial<Record<string, Results>>): {
  complete: boolean;
  latencyMs: number;
  dnsOutage: boolean;
  reason: Reason;
  successes: number;
} {
  const rows = Object.values(results).filter((x): x is Results => !!x);
  const failures = rows
    .flatMap((r) => [r.dns.error, r.https.error])
    .filter((x): x is Failure => !!x);
  const good = rows.filter(
    (r) =>
      !r.dns.error &&
      !r.https.error &&
      r.https.status !== undefined &&
      r.https.status >= 200 &&
      r.https.status < 300,
  );
  const complete = good.length === serviceIds.length;
  const latencyMs = Math.round(
    rows.reduce((total, r) => total + r.dns.ms, 0) / Math.max(1, rows.length),
  );
  const restricted = failures.find((f) =>
    ["tls", "blocked", "proxy", "offline"].includes(f),
  );
  const reason: Reason = complete
    ? "ok"
    : (restricted ?? failures.at(0) ?? "partial");
  // A slow answer, failed media stream or an HTTP error is not a reason to
  // replace a functioning resolver. Require independent failures on both hosts.
  const dnsOutage =
    !restricted &&
    rows.length === serviceIds.length &&
    rows.every(
      (r) =>
        (r.dns.error === "dns" || r.dns.error === "timeout") &&
        r.https.status === undefined,
    );
  return { complete, latencyMs, dnsOutage, reason, successes: good.length };
}

export class SmartAutoController {
  phase: Phase = "Idle";
  reason: Reason = "unverified";
  route: Route = "unknown";
  private job?: AbortController;
  private timer?: NodeJS.Timeout;
  private lastAttempt = 0;
  private lastSwitch = 0;
  private changedTo?: Provider;
  private lastFailure = 0;
  private link = true;
  private disposed = false;
  // Set only on the regular session. Browser-wide policy stays strict during
  // a trial, and the old setting stays on disk until verification succeeds.
  apply?: (provider: Provider) => void;
  constructor(
    private session: Pick<Session, "fetch" | "resolveProxy">,
    private profile: Profile,
    readonly diagnostics: Diagnostics,
    private notify: () => void,
    private ephemeral = false,
    private comparing = () => false,
  ) {
    this.phase = this.enabled ? "Idle" : "Disabled";
  }
  paused = false;
  get enabled() {
    const s = this.profile.settings;
    return !this.paused && s.connectEnabled && s.smartAuto;
  }
  get busy() {
    return !!this.job;
  }
  get pending() {
    return Number(!!this.timer) + Number(this.busy);
  }
  get trial() {
    return this.changedTo;
  }
  private set(phase: Phase, reason: Reason) {
    this.phase = phase;
    this.reason = reason;
    this.notify();
  }
  private revert() {
    if (!this.changedTo) return;
    const trial = this.changedTo;
    this.changedTo = undefined;
    try {
      this.apply!(this.profile.settings.dnsProvider);
    } catch {
      // Keep reporting the last applied policy until an explicit retry succeeds.
      this.changedTo = trial;
      this.set("Error", "other");
    }
  }
  cancel() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.job?.abort();
    this.job = undefined;
    this.revert();
    if (this.changedTo) return;
    this.diagnostics.reset();
    this.phase = this.enabled ? "Idle" : "Disabled";
    this.reason = "unverified";
    this.route = "unknown";
  }
  dispose() {
    this.disposed = true;
    this.cancel();
  }
  signal(online: boolean) {
    this.link = online;
    this.cancel();
    if (this.changedTo) return;
    this.reason = this.lastAttempt ? "stale" : "unverified";
    if (!this.enabled) return;
    if (!online) {
      this.set("Limited", "offline");
      return;
    }
    this.schedule(1200);
  }
  schedule(delay = 0) {
    if (this.disposed || !this.enabled || !this.link || this.job || this.timer)
      return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.enabled) void this.run();
    }, delay);
    this.timer.unref();
  }
  failure(issue: Failure) {
    if (
      !this.enabled ||
      this.disposed ||
      !this.link ||
      this.job ||
      issue === "blocked"
    )
      return;
    const now = Date.now();
    if (now - this.lastFailure < 5000) return;
    this.lastFailure = now;
    this.set("Degraded", issue);
    if (!["dns", "changed", "timeout", "transport", "offline"].includes(issue))
      return;
    const cooldown = this.profile.settings.turboMode ? 300000 : 60000;
    if (now - this.lastAttempt >= cooldown) this.schedule(1500);
  }
  private save(ok: boolean, latencyMs: number) {
    if (this.ephemeral) return;
    const s = this.profile.settings;
    const provider = s.secureDns ? s.dnsProvider : null;
    const rows = this.profile.networkProfiles;
    const old = rows.find(
      (r) => r.provider === provider && r.route === this.route,
    );
    if (!ok) {
      if (old) {
        old.failures++;
        this.profile.schedule();
      }
      return;
    }
    this.profile.networkProfiles = [
      {
        version: 1 as const,
        provider,
        route: this.route,
        checkedAt: Date.now(),
        latencyMs,
        successes: (old?.successes ?? 0) + 1,
        failures: old?.failures ?? 0,
      },
      ...rows.filter((r) => r !== old),
    ].slice(0, 5);
    this.profile.schedule();
  }
  private async reliable(provider: Provider, signal: AbortSignal) {
    const times: number[] = [];
    for (let i = 0; i < 2; i++) {
      if (signal.aborted) return false;
      const start = performance.now();
      const success = await checkEndpoint(
        this.session,
        providers[provider],
        AbortSignal.any([signal, AbortSignal.timeout(4500)]),
      ).catch(() => false);
      if (!success || signal.aborted) return false;
      times.push(performance.now() - start);
    }
    // Reject a consistently slow or highly variable candidate before trying
    // it on the process-wide resolver. No probing of unrelated providers.
    const history = this.profile.networkProfiles.find(
      (r) => r.provider === provider && r.route === this.route,
    );
    const previousRisk =
      history && Date.now() - history.checkedAt < 86400000
        ? history.failures / (history.failures + history.successes)
        : 0;
    return (
      Math.max(...times) < 3500 &&
      Math.abs(times[1] - times[0]) < 2200 &&
      previousRisk < 0.8
    );
  }
  async run() {
    if (
      this.disposed ||
      this.job ||
      this.changedTo ||
      this.comparing() ||
      !this.profile.settings.connectEnabled
    )
      return;
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.link) {
      this.set("Limited", "offline");
      return;
    }
    const job = (this.job = new AbortController()),
      signal = job.signal;
    const s = this.profile.settings;
    this.lastAttempt = Date.now();
    try {
      this.set("Diagnosing", "checking");
      const route = await routeFor(this.session, signal);
      if (signal.aborted) return;
      this.route = route;
      const measure = async () => {
        const task = this.diagnostics.check();
        this.notify();
        await task;
        return evaluate(this.diagnostics.results);
      };
      const initial = await measure();
      if (signal.aborted) return;
      this.set("Evaluating", initial.reason);
      this.save(initial.complete, initial.latencyMs);
      if (initial.complete) {
        this.set("Connected", "ok");
        return;
      }
      const backup = s.dnsBackup;
      if (
        this.route !== "direct" ||
        !this.enabled ||
        !initial.dnsOutage ||
        !s.secureDns ||
        this.ephemeral ||
        !this.apply ||
        !backup ||
        backup === s.dnsProvider ||
        Date.now() - this.lastSwitch < 600000
      ) {
        this.set(initial.successes ? "Degraded" : "Limited", initial.reason);
        return;
      }
      this.set("Recovering", "checking");
      if (!(await this.reliable(backup, signal))) {
        if (!signal.aborted) this.set("Limited", "noBackup");
        return;
      }
      if (signal.aborted) return;
      // Require a second failed pair before applying a backup, then verify
      // twice against actual service origins before committing.
      const before = await measure();
      if (signal.aborted) return;
      if (!before.dnsOutage) {
        this.save(before.complete, before.latencyMs);
        this.set(before.complete ? "Connected" : "Degraded", before.reason);
        return;
      }
      this.lastSwitch = Date.now();
      const previous = s.dnsProvider;
      this.apply(backup);
      this.changedTo = backup;
      for (let i = 0; i < 2; i++) {
        const verified = await measure();
        if (signal.aborted) return;
        if (!verified.complete || verified.latencyMs > 3500) {
          this.revert();
          if (this.changedTo) return;
          this.diagnostics.reset();
          this.set("Limited", "reverted");
          return;
        }
      }
      this.changedTo = undefined;
      s.dnsProvider = backup;
      s.dnsBackup = previous;
      this.save(true, evaluate(this.diagnostics.results).latencyMs);
      this.set("Connected", "switched");
    } catch {
      if (!signal.aborted) {
        try {
          this.revert();
        } finally {
          this.set("Error", "other");
        }
      }
    } finally {
      if (this.job === job) {
        this.job = undefined;
        this.notify();
      }
    }
  }
}
