// Fixed destinations only. Never accept a diagnostic target from a renderer.
export const adapters = {
  youtube: {
    host: "www.youtube.com",
    pages: ["www.youtube.com", "youtube.com", "m.youtube.com"],
    requests: ["https://*.youtube.com/*", "https://*.googlevideo.com/*"],
  },
  telegram: {
    host: "web.telegram.org",
    pages: ["web.telegram.org"],
    requests: ["https://*.telegram.org/*", "wss://*.telegram.org/*"],
  },
} as const;
export type Service = keyof typeof adapters;
export const serviceIds = Object.keys(adapters) as Service[];
export function serviceFor(url: string): Service | undefined {
  const u = URL.parse(url);
  if (!u || u.protocol !== "https:" || u.port) return;
  return serviceIds.find((id) =>
    (adapters[id].pages as readonly string[]).includes(u.hostname),
  );
}
export type Route = "unknown" | "direct" | "configured" | "mixed";
export async function routeFor(
  transport: Pick<Electron.Session, "resolveProxy">,
  signal: AbortSignal,
): Promise<Route> {
  // Ask the existing Chromium policy. Never expose a PAC URL, host or credentials.
  if (signal.aborted || typeof transport.resolveProxy !== "function")
    return "unknown";
  let timer: NodeJS.Timeout | undefined;
  let finish!: () => void;
  const end = new Promise<"unknown">((resolve) => {
    finish = () => resolve("unknown");
    timer = setTimeout(finish, 2000);
    signal.addEventListener("abort", finish, { once: true });
  });
  try {
    const modes = await Promise.race([
      end,
      Promise.all(
        serviceIds.map(async (id) => {
          const value = await transport.resolveProxy(
            "https://" + adapters[id].host + "/",
          );
          const first = value.split(";")[0].trim();
          return first === "DIRECT"
            ? "direct"
            : /^(PROXY|HTTPS?|SOCKS[45]?|QUIC) /i.test(first)
              ? "configured"
              : "unknown";
        }),
      ),
    ]);
    if (modes === "unknown" || modes.includes("unknown")) return "unknown";
    return modes.every((m) => m === modes[0]) ? modes[0] : "mixed";
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", finish);
  }
}
