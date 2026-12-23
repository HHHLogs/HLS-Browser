import type { WebContents } from "electron";
import {
  describeChain,
  russianRoot,
  verdict,
  type CertInfo,
  type Verdict,
} from "./cert-info";
import type { TrustGuard } from "./trust-guard";
import type { StoreItem } from "./windows-roots";

export type Transport = {
  protocol: string;
  cipher: string;
  keyExchange: string;
};
// One light request to the same site, sent only when the user opens the panel:
// Chromium names the encryption only for requests it watches. Never touches a
// page whose developer tools are already in use.
export async function readTransport(
  page: WebContents,
  wait = 2500,
): Promise<Transport | undefined> {
  const debug = page.debugger,
    origin = URL.parse(page.getURL())?.origin + "/";
  if (debug.isAttached()) return;
  let timer: NodeJS.Timeout | undefined;
  let receive: (e: unknown, method: string, data: unknown) => void = () => {};
  try {
    debug.attach("1.3");
    return await new Promise<Transport | undefined>((resolve, reject) => {
      timer = setTimeout(() => resolve(undefined), wait);
      receive = (_, __, data) => {
        const { response, redirectResponse } = data as Record<
          string,
          { url?: string; securityDetails?: Record<string, unknown> }
        >;
        const answer = response ?? redirectResponse;
        const details = answer?.url === origin && answer.securityDetails;
        if (!details) return;
        const protocol = String(details.protocol ?? "");
        resolve({
          // QUIC always carries TLS 1.3 inside.
          protocol: protocol === "QUIC" ? "TLS 1.3 (QUIC)" : protocol,
          cipher: String(details.cipher ?? ""),
          keyExchange: String(
            details.keyExchangeGroup || details.keyExchange || "",
          ),
        });
      };
      debug.on("message", receive);
      ask(debug, origin).catch(reject);
    });
  } catch {
    return;
  } finally {
    clearTimeout(timer);
    if (!page.isDestroyed()) {
      debug.removeListener("message", receive);
      if (debug.isAttached()) debug.detach();
    }
  }
}
async function ask(debug: WebContents["debugger"], origin: string) {
  await debug.sendCommand("Network.enable");
  const { frameTree } = await debug.sendCommand("Page.getFrameTree");
  // An isolated world: the page neither sees nor alters this code.
  const { executionContextId } = await debug.sendCommand(
    "Page.createIsolatedWorld",
    { frameId: frameTree.frame.id, worldName: "hls-security" },
  );
  await debug.sendCommand("Runtime.evaluate", {
    contextId: executionContextId,
    expression: `void fetch(${JSON.stringify(origin)}, { method: "HEAD", cache: "no-store", redirect: "manual" }).catch(() => {})`,
  });
}

export type SiteReport = {
  host: string;
  verdict: Verdict;
  error: string;
  explain: string;
  root: string;
  chain: CertInfo[];
  transport?: Transport;
  guarded: boolean;
  protectable: boolean;
};
export function siteReport(
  page: { url: string; error: string; explain?: string },
  transport: Transport | undefined,
  trust: Pick<TrustGuard, "seen" | "protects" | "rejected">,
  persistent: boolean,
  now = Date.now(),
): SiteReport | undefined {
  const url = URL.parse(page.url);
  if (!url) return;
  const seen = trust.seen(url.hostname);
  const secure = url.protocol === "https:";
  const chain = secure
    ? describeChain(
        (page.error ? trust.rejected(url.hostname) : seen?.chain) ?? [],
        now,
      )
    : [];
  const guarded = trust.protects(url.hostname);
  return {
    host: url.hostname,
    error: page.error,
    explain: page.explain ?? "",
    verdict: verdict({
      secure,
      error: page.error,
      known: seen?.known,
      russian: seen?.sha256 === russianRoot,
    }),
    root: seen?.root ?? "",
    chain,
    ...(transport && !page.error ? { transport } : {}),
    guarded,
    // A private window must not write the site into the profile.
    protectable: persistent && secure && (guarded || (!!seen && !page.error)),
  };
}

const order = { expired: 0, future: 1, soon: 2, valid: 3 };
export function storeReport(list: StoreItem[], added: string[]) {
  return {
    russian: list
      .filter((c) => c.genuine !== undefined)
      .sort((a, b) => order[a.state] - order[b.state] || a.to - b.to),
    added: list.filter((c) => added.includes(c.sha256)),
    total: list.filter((c) => c.store === "Root").length,
  };
}
