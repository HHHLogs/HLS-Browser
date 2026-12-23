import type { WebContents } from "electron";
import { explain } from "./security";
import { readTransport, siteReport, storeReport } from "./security-center";
import type { TrustEvent, TrustGuard } from "./trust-guard";
import type { StoreItem } from "./windows-roots";

// What the security centre needs from a window, its profile and the system.
export interface DeskContext {
  readonly incognito: boolean;
  readonly trust: TrustGuard;
  readonly refused: Set<string>;
  readonly profile: { schedule(): void };
}
export interface DeskWindow {
  readonly win: { isDestroyed(): boolean };
  readonly tabs: {
    readonly active: { url: string; error: string; stopped?: number };
    readonly current?: WebContents;
  };
  readonly ctx: DeskContext;
  readonly securityOpen: boolean;
  readonly tr: (text: string) => string;
  openSecurity(): void;
  send(topic: string, data?: unknown): void;
}
export interface DeskRoots {
  readonly list: StoreItem[];
  readonly added: string[];
  check(): Promise<void>;
}
const news: Record<TrustEvent["kind"], string> = {
  local:
    "Сертификат сайта выдан центром, который установлен на этом компьютере. Так работают антивирусы и рабочие сети, но так же выглядит перехват",
  changed: "У защищённого сайта сменился центр сертификации",
  blocked: "Соединение остановлено: защищённый сайт ответил чужим сертификатом",
};

// Fills the security centre and tells windows about changes of trust.
export class SecurityDesk {
  constructor(
    private readonly windows: Iterable<DeskWindow>,
    private readonly roots: DeskRoots,
    private readonly copy: (text: string) => Promise<void>,
    private readonly transport = readTransport,
  ) {}
  announce(ctx: DeskContext, event: TrustEvent) {
    for (const b of this.windows)
      if (b.ctx === ctx)
        b.send(
          "notice",
          b.tr(news[event.kind]) + ": " + event.host + " · " + event.root,
        );
  }
  announceRoots(fresh: StoreItem[]) {
    const names = fresh
      .map((c) => c.name)
      .join(", ")
      .slice(0, 200);
    for (const b of this.windows)
      b.send(
        "notice",
        b.tr("В Windows появился новый корневой сертификат") + ": " + names,
      );
  }
  // Answers with the data of the page that is active when the answer is ready.
  async refresh(host: DeskWindow) {
    if (!host.securityOpen) return;
    const t = host.tabs.active,
      w = host.tabs.current,
      url = t.url;
    const settled =
      !!w && !w.isDestroyed() && !w.isLoadingMainFrame() && w.getURL() === url;
    const transport =
      settled && !t.error && url.startsWith("https:")
        ? await this.transport(w)
        : undefined;
    if (host.win.isDestroyed() || host.tabs.active !== t || t.url !== url)
      return;
    host.send("security", {
      site: siteReport(
        {
          url,
          error: host.tr(t.error),
          explain: host.tr(explain(t.error)),
        },
        transport,
        host.ctx.trust,
        !host.ctx.incognito,
      ),
      stopped: t.stopped ?? 0,
      store: storeReport(this.roots.list, this.roots.added),
      checked: !!this.roots.list.length,
    });
  }
  private open(host: DeskWindow) {
    host.openSecurity();
    return this.refresh(host);
  }
  async command(action: string, host: DeskWindow, a: unknown, b: unknown) {
    switch (action) {
      case "authorities":
        void this.roots.check().then(
          () => this.refresh(host),
          () => host.send("notice", "Не удалось прочитать хранилище Windows"),
        );
        return this.open(host);
      case "certificate":
        return this.open(host);
      case "securityRefresh":
        return this.refresh(host);
      case "protectSite": {
        const { ctx } = host,
          site = URL.parse(host.tabs.active.url)?.hostname;
        if (ctx.incognito || !site || site !== a) return;
        if (ctx.trust.protect(site, b === true)) {
          ctx.refused.delete(site);
          ctx.profile.schedule();
        }
        return this.refresh(host);
      }
      case "copyFingerprint":
        if (typeof a !== "string" || !/^([\dA-F]{2}:){31}[\dA-F]{2}$/.test(a))
          return;
        await this.copy(a);
        host.send("notice", "Отпечаток скопирован");
    }
  }
}
