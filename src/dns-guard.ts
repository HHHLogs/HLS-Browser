import type { Provider } from "./resolvers";

export type DnsSettings = {
  secureDns: boolean;
  dnsProvider: Provider;
  // The user has decided about encrypted DNS. The browser does not interfere.
  dnsChosen: boolean;
};
export interface DnsHost {
  online(): boolean;
  // Asks this service for the address of example.com.
  check(provider: Provider): Promise<boolean>;
  // For the whole browser. Without a provider the system resolves the names.
  apply(provider?: Provider): void;
  // Encryption was on, and now no service answers.
  lost(): void;
}
// Keeps DNS encrypted by default without leaving the user offline.
export interface EncryptedDns {
  readonly active: boolean;
  // At the start and after a change of the network.
  review(): Promise<void>;
  // The user prefers a page to encryption until the browser restarts.
  pause(): void;
  chosen(): void;
}
// Large services without a record of the visitor in their public policy. They
// are asked one by one, so that most of them never hear of this browser.
const order: Provider[] = ["Cloudflare", "Quad9", "AdGuard DNS", "DNS.SB"];

export class DnsGuard implements EncryptedDns {
  private paused = false;
  private running?: Promise<void>;
  constructor(
    private readonly settings: DnsSettings,
    private readonly host: DnsHost,
  ) {}
  get active() {
    return this.settings.secureDns && !this.paused;
  }
  review() {
    this.running ??= this.search().finally(() => (this.running = undefined));
    return this.running;
  }
  pause() {
    this.paused = true;
    this.host.apply();
  }
  chosen() {
    this.paused = false;
    this.settings.dnsChosen = true;
  }
  private get idle() {
    return this.settings.dnsChosen || this.paused || !this.host.online();
  }
  private async search() {
    if (this.idle) return;
    const { settings, host } = this,
      { dnsProvider: current, secureDns: before } = settings;
    if (before) {
      if ((await host.check(current)) || (await host.check(current))) return;
      if (this.idle) return;
      settings.secureDns = false;
      host.apply();
    }
    const others = order.filter((name) => name !== current);
    for (const name of before ? others : [current, ...others]) {
      const answers = await host.check(name);
      if (this.idle) return;
      if (!answers) continue;
      settings.dnsProvider = name;
      settings.secureDns = true;
      return host.apply(name);
    }
    if (before) host.lost();
  }
}
