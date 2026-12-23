import { app } from "electron";
import { providerGroups } from "./resolvers";
import { serviceFor } from "./connect";
import type { Context } from "./sessions";
import type { Tabs } from "./tabs";
// The resolver is one for the whole browser, so its state comes from the
// regular profile even in a private window.
export function connectionState(
  tabs: Tabs,
  panel: string,
  regular: Context,
  secureDns: boolean,
) {
  const { dnsProvider, dnsBackup, dnsChosen } = regular.profile.settings;
  const { trial } = regular.network.smart;
  const show = !tabs.ctx.incognito && connectVisible(tabs, panel);
  return {
    secureDns,
    dnsChosen,
    dnsProvider: trial ?? dnsProvider,
    dnsBackup: tabs.ctx.incognito ? "" : dnsBackup,
    trial: !!trial,
    ...tabs.ctx.network.state(),
    groups: show ? providerGroups : undefined,
    checks: show ? tabs.ctx.network.checks.state() : undefined,
  };
}
export function connectVisible(tabs: Tabs, panel: string) {
  const t = tabs.active;
  return (
    ["smart", "smartDetails", "connect", "settings"].includes(panel) ||
    (t && !t.url && t.page === "settings")
  );
}
export async function readServiceTabs(
  space: Tabs,
  stillVisible: () => boolean,
  send: (topic: string, data: unknown) => void,
) {
  const active = space.active;
  // At most one snapshot per service. Prefer the open tab, then the one that
  // opened Settings.
  const seen = new Set<string>();
  const pages = [...space.items]
    .reverse()
    .sort(
      (a, b) =>
        2 * (Number(b === active) - Number(a === active)) +
        Number(b.id === active.opener) -
        Number(a.id === active.opener),
    )
    .flatMap((t) => {
      const service = serviceFor(t.url);
      if (!service || seen.has(service) || !t.view || t.error) return [];
      seen.add(service);
      return [t.view.webContents];
    });
  const samples = await Promise.all(
    pages.map(async (w) => {
      const item = await space.ctx.network.metrics.read(w);
      if (!item || w.isDestroyed()) return;
      const pid = w.getOSProcessId();
      const cpu =
        item.service === "youtube" && item.player
          ? app.getAppMetrics().find((m) => m.pid === pid)?.cpu.percentCPUUsage
          : undefined;
      return { ...item, cpu };
    }),
  );
  if (stillVisible() && active === space.active)
    send("serviceSamples", samples.filter(Boolean));
}
