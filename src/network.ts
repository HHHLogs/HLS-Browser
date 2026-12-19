import { ResolverChecks } from "./resolvers";
import { net, type Session } from "electron";
import { Diagnostics, Recovery } from "./connect";
import { ServiceMetrics } from "./service-metrics";

// One instance per Chromium partition. Results are never included in Profile.
export class NetworkEngine {
  readonly checks: ResolverChecks;
  readonly diagnostics: Diagnostics;
  readonly metrics: ServiceMetrics;
  readonly recovery = new Recovery(() => this.online && net.isOnline());
  online = net.isOnline();
  event = "initial";
  constructor(
    session: Session,
    private notify: () => void,
  ) {
    this.checks = new ResolverChecks(session, notify);
    this.diagnostics = new Diagnostics(session);
    this.metrics = new ServiceMetrics(session);
  }
  signal(reason: string) {
    const before = this.online;
    this.online =
      reason !== "offline" && reason !== "suspend" && net.isOnline();
    this.event = this.online ? (!before ? "restored" : reason) : "offline";
    if (!this.online || reason === "change") this.metrics.interrupt();
    this.diagnostics.reset();
    if (reason !== "dns") this.checks.stop(true);
    this.recovery.connection(!this.online);
    this.notify();
  }
  async diagnose() {
    if (this.diagnostics.busy) return;
    if (this.online !== net.isOnline()) this.signal("change");
    const finished = this.diagnostics.check();
    this.notify();
    await finished;
    this.notify();
  }
  state() {
    const { results, busy, checkedAt } = this.diagnostics;
    return { online: this.online, event: this.event, results, busy, checkedAt };
  }
  dispose() {
    this.checks.stop(true);
    this.recovery.cancel();
    this.metrics.dispose();
    this.diagnostics.reset();
  }
}
