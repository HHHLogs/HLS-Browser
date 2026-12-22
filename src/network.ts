import { ResolverChecks } from "./resolvers";
import { net, type Session } from "electron";
import { Diagnostics, Recovery } from "./connect";
import { ServiceMetrics } from "./service-metrics";
import { SmartAutoController } from "./smart-auto";
import type { Profile } from "./settings";

// One instance per Chromium partition. Only aggregate regular profiles persist.
export class NetworkEngine {
  readonly checks: ResolverChecks;
  readonly diagnostics: Diagnostics;
  readonly metrics: ServiceMetrics;
  readonly smart: SmartAutoController;
  readonly recovery = new Recovery(() => this.online && net.isOnline());
  online = net.isOnline();
  event = "initial";
  constructor(
    session: Session,
    private notify: () => void,
    private profile: Profile,
    private ephemeral: boolean,
    finished?: (id: number) => void,
  ) {
    this.checks = new ResolverChecks(session, notify);
    this.diagnostics = new Diagnostics(session);
    this.smart = new SmartAutoController(
      session,
      profile,
      this.diagnostics,
      notify,
      ephemeral,
      () => this.checks.state().running,
    );
    this.metrics = new ServiceMetrics(
      session,
      (issue) => this.smart.failure(issue),
      finished,
    );
    this.configure();
  }
  configure() {
    const s = this.profile.settings;
    this.metrics.configure(s.connectEnabled, s.videoDiagnostics, s.turboMode);
    if (!s.connectEnabled) {
      this.checks.stop(true);
      this.recovery.cancel();
    }
    this.smart.signal(this.online);
    this.notify();
  }
  signal(reason: string) {
    const before = this.online;
    this.online =
      reason !== "offline" && reason !== "suspend" && net.isOnline();
    this.event = this.online ? (!before ? "restored" : reason) : "offline";
    if (!this.online || reason === "change") this.metrics.interrupt();
    this.smart.signal(this.online);
    this.checks.stop(true);
    this.recovery.connection(!this.online);
    this.notify();
  }
  async diagnose() {
    if (this.online !== net.isOnline()) this.signal("change");
    await this.smart.run();
  }
  state() {
    const { results, checkedAt } = this.diagnostics;
    const { phase, reason, route, busy } = this.smart;
    const s = this.profile.settings;
    return {
      online: this.online,
      event: this.event,
      results,
      busy,
      checkedAt,
      phase,
      reason,
      route,
      enabled: s.connectEnabled,
      auto: s.smartAuto,
      video: s.videoDiagnostics,
      profiles: this.ephemeral ? [] : this.profile.networkProfiles,
    };
  }
  dispose() {
    this.checks.stop(true);
    this.recovery.cancel();
    this.metrics.dispose();
    this.smart.dispose();
  }
}
