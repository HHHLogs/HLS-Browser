import { providerGroups } from "./resolvers";
import { serviceFor } from "./connect";
import type { Tabs } from "./tabs";
import type { Settings } from "./settings";
export function connectionState(tabs: Tabs, panel: string, settings: Settings) {
  const { secureDns, dnsProvider } = settings;
  const show = !tabs.ctx.incognito && connectVisible(tabs, panel);
  return {
    secureDns,
    dnsProvider,
    ...tabs.ctx.network.state(),
    groups: show ? providerGroups : undefined,
    checks: show ? tabs.ctx.network.checks.state() : undefined,
  };
}
export function connectVisible(tabs: Tabs, panel: string) {
  const t = tabs.active;
  return (
    panel === "connect" ||
    panel === "settings" ||
    (t && !t.url && t.page === "settings")
  );
}
export async function readServiceTabs(
  space: Tabs,
  stillVisible: () => boolean,
  send: (topic: string, data: unknown) => void,
) {
  const active = space.active;
  // At most one snapshot per service. Prefer the tab that opened Settings.
  const seen = new Set<string>();
  const pages = [...space.items]
    .reverse()
    .sort(
      (a, b) => Number(b.id === active.opener) - Number(a.id === active.opener),
    )
    .flatMap((t) => {
      const service = serviceFor(t.url);
      if (!service || seen.has(service) || !t.view || t.error) return [];
      seen.add(service);
      return [t.view.webContents];
    });
  const samples = await Promise.all(
    pages.map((w) => space.ctx.network.metrics.read(w)),
  );
  if (stillVisible() && active === space.active)
    send("serviceSamples", samples.filter(Boolean));
}
