import { providers, type Provider } from "./resolvers";
import type { Route } from "./services";
export interface NetworkProfile {
  version: 1;
  provider: Provider | null;
  route: Route;
  checkedAt: number;
  latencyMs: number;
  successes: number;
  failures: number;
}
// Rebuild a strict schema on read AND write. A profile is not a network identity.
export function profilesFrom(raw: unknown): NetworkProfile[] {
  if (!Array.isArray(raw)) return [];
  const saved: NetworkProfile[] = [];
  for (const item of raw) {
    if (!item || item.version !== 1) continue;
    const { provider, route, checkedAt, latencyMs, successes, failures } = item;
    if (
      provider !== null &&
      !(typeof provider === "string" && Object.hasOwn(providers, provider))
    )
      continue;
    if (
      !["direct", "configured", "mixed", "unknown"].includes(route) ||
      ![checkedAt, latencyMs, successes, failures].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      ) ||
      !successes ||
      checkedAt > Date.now() + 60000 ||
      latencyMs > 60000
    )
      continue;
    saved.push({
      version: 1,
      provider,
      route,
      checkedAt,
      latencyMs,
      successes,
      failures,
    });
    if (saved.length === 5) break;
  }
  return saved;
}
